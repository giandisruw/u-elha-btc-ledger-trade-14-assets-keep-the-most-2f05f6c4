# Strategy

## Idea in one paragraph

This bot is a patient trend follower. It rides ETH, SOL and RAY only while
they are rising against BTC, holds BTC (the numeraire, so flat is safe)
while they are not, and cuts every position fast when the trend turns.
It trades rarely on purpose: each trade costs 0.3%, and the kit's momentum
baseline shows what happens when you trade every candle — 440 trades on
the practice window, final 0.788 BTC, score 0.621 BTC. This bot aims to
make a handful of clean entries instead.

## Signals

- **Per asset, log-price EMAs**: fast 12 candles, slow 32 candles
  (15 minutes each, so 3 h vs 8 h). Log prices keep the signals
  scale-free across assets whose BTC prices differ by orders of
  magnitude.
- **Entry**: open a long only when all three hold at once —
  1. the asset's fast EMA sits more than 0.8% above its slow EMA,
  2. the broad market agrees: the mean fast-minus-slow gap across all
     three assets is above 0.3% (the assets are quoted in BTC and move
     together — practice-window correlations 0.49–0.78 — so the mean
     filters out single-asset noise rallies inside a falling market),
  3. the price is not stretched: less than 3% above its fast EMA, so
     the bot never chases a spike top.
- **Size**: one entry per asset, 50% of total holdings. No pyramiding.
  With three assets the bot can reach near-full investment, but each
  position is opened once, so fees stay low.
- **Exit**: sell the whole position when the fast EMA crosses back
  below the slow EMA (by 0.05%), or when the close falls 2.5% below
  the highest close since entry (trailing stop). Exits are always
  100% — no partial exits that leave a bleeding remainder.
- **When flat**: hold BTC. In a falling market the bot simply does not
  trade, so its worst drawdown stays small and its score stays near
  1.0 instead of bleeding on counter-trend rallies.
- **Late-window fallback**: if no trade has filled by step 192 (two
  thirds of the 288-step window), the entry bars relax (asset gap
  0.3%, regime gap 0.1%). A zero-trade entry ranks below every entry
  that traded and takes no prize, so in a flat or choppy window one
  small late trade is worth more than a perfect-looking flat score.
- **End of window**: no new orders from step 286 on — orders decided
  there never fill, or fill one step before forced liquidation.

## Bookkeeping

The bot mirrors the replay's ledger exactly, in integer arithmetic:
BTC balance and positions in pBTC / 1e-12 units (BigInt), 0.3% fee at
fills, fills at the next candle's open. Total holdings at a decision is
the BTC balance plus every position at its latest close. A buy is only
sent when its spend fits the BTC balance less the buys still waiting
to fill; a sell never asks for more than the position less the sells
still waiting. A pending order is resolved when the asset's next line
arrives: filled at that candle's open, or rejected if the candle came
later than the next step.

One subtlety the mirror must handle: the replay fills every order of a
step before that step's first line is sent, but this bot answers lines
one at a time, so an order for an asset later in the step order (SOL,
RAY) has not resolved yet when an earlier asset's line (ETH) is
answered. A sell decided last step has therefore already filled in the
replay's books while this bot still shows the position and the lower
balance — without a correction, the bot wrongly refuses the next buy
for "insufficient BTC" and buys the wrong asset instead (found by
diffing the bot's decisions against a reference simulation: at step
255 the bot bought RAY where the reference bought SOL). For the buy
affordability check the bot therefore counts a pending sell's expected
proceeds (its quantity at the latest close, less only the 0.3% fee)
as spendable. If the next open gaps down enough that the real
proceeds fall short of the spend, the replay simply rejects the buy
and it counts as a hold — the worst case is a missed trade, never a
bad one. With this fix the bot's decisions match the reference
simulation exactly on all 864 practice lines.

## Robustness

The constants were picked on the practice window (1–4 Dec 2026, all
three assets +7% to +10% vs BTC) and then checked, not tuned, on the
time-reversed window (a −9% downtrend) and on each 36-hour half
separately. They sit in the middle of a flat plateau — entry gaps of
0.5%–1.0% combined with regime gaps of 0.3%–0.4% all score within
~0.005 of each other — rather than on a single tuned spike. The real
bot was also run on a mirrored downtrend (practice log-prices
reflected around their first close, so the window falls ~9% with
time running forward): 4 trades, final 0.977 BTC, worst drawdown
2.29%, score 0.955 BTC — small losses while still recording filled
trades, instead of the 4–8% bleed of looser variants. Without the
fallback the bot makes no trade at all in a downtrend (score 1.000
but prize-ineligible); the fallback trades are what keep it eligible.
The bot is deterministic: no randomness, no clock, no network, no
file reads — two runs on the same candles give byte-identical answers
(verified directly, and the kit grader's second execution reproduced
the run byte for byte). A full 864-line replay takes under half a
second, far inside the 300 s wall budget.
