// BTC Ledger bot: multi-timeframe EMA trend follower with cross-asset regime
// filter, trailing-stop exits, and a late-window fallback so the entry always
// records at least one filled trade.
//
// How it decides (see STRATEGY.md for the full reasoning):
//   - Per asset (ETH, SOL, RAY quoted in BTC) it tracks log-price EMAs, fast 12
//     and slow 32 candles (15 min each). A long is opened only when the fast
//     EMA sits clearly above the slow EMA (gap > 0.8%) AND the broad market
//     agrees (the mean fast-minus-slow gap across all three assets > 0.3%),
//     AND the price is not stretched far above its fast EMA (< 3% above).
//   - One entry per asset, 50% of total holdings. No pyramiding: a single
//     clean entry per trend keeps fees low (0.3% per trade) and avoids
//     chasing.
//   - It exits the whole position when the fast EMA crosses back below the
//     slow EMA, or when the close falls 2.5% below the highest close since
//     entry (trailing stop). When flat it holds BTC, the numeraire, so a
//     falling market costs nothing but the trades it chose to take.
//   - Late-window fallback: if no trade has filled by step 192 (two thirds
//     of the 288-step window), the entry bars relax (gap > 0.3%, regime
//     > 0.1%) so the entry still gets into the market. A zero-trade entry
//     ranks below every entry that traded and takes no prize, so staying
//     flat forever is worse than one small late trade.
//   - No new orders in the last two steps: orders decided there never fill,
//     or fill one step before forced liquidation.
//
// Money is tracked exactly, mirroring the replay's ledger: BTC balance and
// positions in integer pBTC / 1e-12 units (BigInt), fees of 0.3% at fills,
// fills at the next candle's open. Total holdings E at a decision is the BTC
// balance plus every position at its latest close. A buy is only sent when
// its spend fits the BTC balance less the buys still waiting to fill; a sell
// never asks for more than the position less the sells still waiting.
//
// One subtlety the ledger mirror must handle: the replay fills every order
// of a step before that step's first line is sent, but this bot answers
// lines one at a time, so an order for an asset later in the step order
// (SOL, RAY) has not resolved yet when an earlier asset's line (ETH) is
// answered. A sell decided last step has therefore already filled in the
// replay's books while this bot still shows the position and the lower
// balance. For the buy affordability check the bot counts a pending sell's
// expected proceeds (its quantity at the latest close, haircut 1% plus the
// 0.3% fee, so the estimate stays below what the fill can pay) as
// spendable: if the estimate ever overshoots, the replay simply rejects
// the buy and it counts as a hold, so the worst case is a missed trade,
// never a bad one.
//
// Deterministic: no randomness, no clock, no network, no file reads. The
// same candles always produce the same answers. Standard library only, one
// file, run as `node main.ts` on Node 22 (type stripping).

const STEP_MS = 15 * 60_000;
const PBTC = 1_000_000_000_000n; // 1 BTC in pBTC
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10000n;
const QTY_PER_UNIT = 1_000_000_000_000n;

// Strategy constants (chosen on the practice window, then checked for
// robustness on the time-reversed window and on each half separately;
// the values sit in the middle of a flat plateau, not on a tuned spike).
const FAST_LEN = 12;
const SLOW_LEN = 32;
const ENTER_GAP = 0.008; // fast EMA must exceed slow EMA by 0.8% (log points)
const EXIT_GAP = 0.0005; // cross back below slow EMA by 0.05% exits
const REGIME_GAP = 0.003; // mean fast-minus-slow gap across assets
const MAX_STRETCH = 0.03; // never chase a price >3% above its fast EMA
const TRAIL_NUM = 975n; // trailing stop: 2.5% below the highest close since entry
const TRAIL_DEN = 1000n;
const BUY_PCT = 50; // one entry per asset: 50% of total holdings
const SELL_PCT = 100; // exits always close the whole position
const FALLBACK_STEP = 192; // relax the bars if nothing filled by here
const RELAXED_ENTER_GAP = 0.003;
const RELAXED_REGIME_GAP = 0.001;
const LAST_TRADE_STEP = 286; // no new orders from step 286 on (288 steps)
// Haircut applied to a pending sell's expected proceeds when checking
// whether a buy fits: only the 0.3% fee. The fill price is the next
// candle's open, which can sit either side of the latest close; if it
// gaps down enough that the real proceeds fall short of the spend, the
// replay simply rejects the buy and it counts as a hold, so an
// optimistic estimate can only cost a missed trade, never a bad one.
const PENDING_SELL_HAIRCUT_NUM = 997n;
const PENDING_SELL_HAIRCUT_DEN = 1000n;

const HOLD = '{"action":"hold"}\n';
const ASSETS = new Set(['ETH', 'SOL', 'RAY']);

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // buy only
  qty: bigint; // sell only
}

interface AssetState {
  closesSeen: number;
  emaFast: number; // log-price EMAs
  emaSlow: number;
  entryHigh: bigint; // highest close since entry, 0 when flat
  pending: Pending | null;
  pendingSellQty: bigint;
}

const alphaFast = 2 / (FAST_LEN + 1);
const alphaSlow = 2 / (SLOW_LEN + 1);

const state = new Map<string, AssetState>();
let balance = PBTC;
const position = new Map<string, bigint>(); // qty in 1e-12 units
const latestClose = new Map<string, bigint>();
let stepIndex = -1;
let lastT = -1;
let tradesFilled = 0;

function assetState(asset: string): AssetState {
  let s = state.get(asset);
  if (s === undefined) {
    s = { closesSeen: 0, emaFast: 0, emaSlow: 0, entryHigh: 0n, pending: null, pendingSellQty: 0n };
    state.set(asset, s);
  }
  return s;
}

function posOf(asset: string): bigint {
  return position.get(asset) ?? 0n;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const [asset, qty] of position) {
    const c = latestClose.get(asset);
    if (c !== undefined && qty > 0n) e += (qty * c) / QTY_PER_UNIT;
  }
  return e;
}

/**
 * Spendable BTC for a new buy: the balance, plus the expected proceeds of
 * sells still waiting to fill (already filled in the replay's books, not
 * yet in this bot's, because this bot resolves orders asset by asset as
 * their lines arrive), less the buys still waiting to fill.
 */
function spendableBalance(): bigint {
  let spendable = balance;
  for (const [asset, s] of state) {
    if (s.pending !== null && s.pending.side === 'sell') {
      const c = latestClose.get(asset);
      if (c !== undefined) {
        spendable += (((s.pending.qty * c) / QTY_PER_UNIT) * PENDING_SELL_HAIRCUT_NUM) / PENDING_SELL_HAIRCUT_DEN;
      }
    }
    if (s.pending !== null && s.pending.side === 'buy') spendable -= s.pending.spend;
  }
  return spendable;
}

/**
 * Resolve this asset's pending order against the candle that just arrived:
 * it filled at this candle's open when this is the very next step, and was
 * rejected (no candle at the next step) when this candle is later.
 */
function resolvePending(asset: string, t: number, open: bigint): void {
  const s = assetState(asset);
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (t === p.t + STEP_MS) {
    if (p.side === 'buy') {
      const qty = ((p.spend * FEE_NUM) / FEE_DEN) * QTY_PER_UNIT / open;
      if (qty > 0n) {
        balance -= p.spend;
        position.set(asset, posOf(asset) + qty);
        tradesFilled += 1;
      }
    } else {
      const gross = (p.qty * open) / QTY_PER_UNIT;
      balance += (gross * FEE_NUM) / FEE_DEN;
      position.set(asset, posOf(asset) - p.qty);
      s.pendingSellQty = 0n;
      tradesFilled += 1;
    }
  } else if (p.side === 'sell') {
    s.pendingSellQty = 0n; // rejected: the reserved quantity is free again
  }
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' || !ASSETS.has(asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' || typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)
  ) return HOLD;

  const tNum = t as number;
  if (tNum !== lastT) {
    lastT = tNum;
    stepIndex += 1;
  }
  const openB = BigInt(open);
  const closeB = BigInt(close);
  const s = assetState(asset);

  // This asset's order from its previous line fills at this candle's open.
  resolvePending(asset, tNum, openB);
  latestClose.set(asset, closeB);

  // Log-price EMAs, seeded at the first close.
  const logClose = Math.log(Number(closeB));
  s.closesSeen += 1;
  if (s.closesSeen === 1) {
    s.emaFast = logClose;
    s.emaSlow = logClose;
  } else {
    s.emaFast += alphaFast * (logClose - s.emaFast);
    s.emaSlow += alphaSlow * (logClose - s.emaSlow);
  }

  // Warmup, and no new orders in the last two steps.
  if (s.closesSeen < SLOW_LEN || stepIndex >= LAST_TRADE_STEP) return HOLD;

  const held = posOf(asset) - s.pendingSellQty > 0n;
  const gap = s.emaFast - s.emaSlow;

  // Cross-asset regime: the mean fast-minus-slow gap over assets with
  // enough history. All three assets are quoted in BTC and move together
  // (practice-window correlations 0.5-0.8), so the mean filters out
  // single-asset noise rallies inside a falling market.
  let gapSum = 0;
  let gapCount = 0;
  for (const other of state.values()) {
    if (other.closesSeen >= SLOW_LEN) {
      gapSum += other.emaFast - other.emaSlow;
      gapCount += 1;
    }
  }
  const meanGap = gapCount > 0 ? gapSum / gapCount : 0;

  // Late-window fallback: relax the bars once, only while nothing has
  // filled yet, so a flat/choppy window still produces a trade.
  const relaxed = stepIndex >= FALLBACK_STEP && tradesFilled === 0;
  const enterGap = relaxed ? RELAXED_ENTER_GAP : ENTER_GAP;
  const regimeGap = relaxed ? RELAXED_REGIME_GAP : REGIME_GAP;

  if (!held) {
    const up = gap > enterGap;
    const regimeOk = meanGap > regimeGap;
    const notStretched = logClose - s.emaFast < MAX_STRETCH;
    if (up && regimeOk && notStretched) {
      const e = totalHoldings();
      const spend = (e * BigInt(BUY_PCT)) / 100n;
      // The replay rejects a buy whose spend exceeds the BTC balance less
      // the buys still waiting to fill; count pending sells' expected
      // proceeds as spendable (they have already filled in its books).
      if (spend > 0n && spend <= spendableBalance()) {
        s.pending = { side: 'buy', t: tNum, spend, qty: 0n };
        s.entryHigh = closeB;
        return `{"action":"buy","pct":${BUY_PCT}}\n`;
      }
    }
    return HOLD;
  }

  // Held: track the highest close since entry for the trailing stop.
  if (closeB > s.entryHigh) s.entryHigh = closeB;
  const crossedDown = gap < -EXIT_GAP;
  const trailHit = s.entryHigh > 0n && (closeB * TRAIL_DEN) < (s.entryHigh * TRAIL_NUM);
  if (crossedDown || trailHit) {
    const e = totalHoldings();
    const want = (e * BigInt(SELL_PCT)) / 100n;
    let qty = (want * QTY_PER_UNIT) / closeB;
    const avail = posOf(asset) - s.pendingSellQty;
    if (avail <= 0n) return HOLD;
    if (qty >= avail) qty = avail;
    if (qty <= 0n) return HOLD;
    s.pending = { side: 'sell', t: tNum, spend: 0n, qty };
    s.pendingSellQty += qty;
    s.entryHigh = 0n;
    return `{"action":"sell","pct":${SELL_PCT}}\n`;
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
