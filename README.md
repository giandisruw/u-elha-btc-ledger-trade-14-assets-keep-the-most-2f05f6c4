# BTC Ledger Bot v2 — Trade 14 Assets, Keep the Most BTC

A patient trend-following bot for the
[BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
competition on [make.fun](https://make.fun/). It trades ETH, SOL and RAY
against BTC on 15-minute candles, entering only on confirmed multi-asset
uptrends and cutting exposure fast on reversals. Version 2 slows the EMA
pair to 16/32 candles (v1 used 12/32): it stays flat through choppy
markets and enters only the real rally. See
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
| This bot (v2) | 1.076279 | 2.10% | 1,053,703,280,341 | 4 |
| v1 (EMA 12/32) | 1.059304 | 2.09% | 1,037,115,301,617 | 6 |
| Momentum baseline | 0.787967 | 21.20% | 620,892,344,722 | 440 |
| Hold baseline | 1.000000 | 0.00% | 1,000,000,000,000 | 0 (no prize) |

This bot: 0 of 864 decisions rejected, grader's second execution
reproduced the run byte for byte. Stress tests: time-reversed window
final 0.996 BTC (v1: 0.985); mirrored downtrend final 0.979 BTC,
worst drawdown 2.13% (v1: 0.977, 2.29%); choppy first half final
1.000 BTC with no trades (v1: 0.993, one false entry).

Practice scores do not count toward the final places; the final window
is 11–14 Dec 2026.

## Layout

- `main.ts` — the bot (entrypoint)
- `STRATEGY.md` — how it decides
- `LICENSE` — MIT
