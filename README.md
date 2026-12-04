# BTC Ledger Bot — Trade 14 Assets, Keep the Most BTC

A patient trend-following bot for the
[BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
competition on [make.fun](https://make.fun/). It trades ETH, SOL and RAY
against BTC on 15-minute candles, entering only on confirmed multi-asset
uptrends and cutting exposure fast on reversals. See
[STRATEGY.md](STRATEGY.md) for how it decides.

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/giandisruw/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/giandisruw/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

## Run

```sh
node main.ts < candles.jsonl
```

One JSON candle per line on stdin, one decision per line on stdout
(`{"action":"hold"}` / `{"action":"buy","pct":N}` /
`{"action":"sell","pct":N}`). Node 22, standard library only, no
network, deterministic.

## Practice-window results (kit grader, `grade-local --driver process`, 1–4 Dec 2026)

| Entry | Final BTC | Worst drawdown | Score (pBTC) | Trades |
|---|---:|---:|---:|---:|
| This bot | 1.059304 | 2.09% | 1,037,115,301,617 | 6 |
| Momentum baseline | 0.787967 | 21.20% | 620,892,344,722 | 440 |
| Hold baseline | 1.000000 | 0.00% | 1,000,000,000,000 | 0 (no prize) |

This bot: 0 of 864 decisions rejected, fees 0.0122 BTC, grader's
second execution reproduced the run byte for byte. Downtrend stress
test (mirrored practice window, −9%): final 0.977 BTC, worst
drawdown 2.29%, score 0.955 BTC, 4 trades.

Practice scores do not count toward the final places; the final window
is 11–14 Dec 2026.

## Layout

- `main.ts` — the bot (entrypoint)
- `STRATEGY.md` — how it decides
- `LICENSE` — MIT
