# BTC Ledger Bot — make.fun bounty

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/2ez4riz/btc-ledger-makefun/rank.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/2ez4riz/btc-ledger-makefun/reward.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A slow EMA trend-rider trading bot for the make.fun bounty
"BTC Ledger: Trade 3 Assets, Keep the Most BTC" ($50).
It trades ETH, SOL and RAY against BTC from 1 paper BTC, and is scored
on final BTC × (1 − worst drawdown).

Local grade (official `grade-local`, 2 independent runs, identical hash):
score **1.025331 BTC**, final 1.037746 BTC, worst drawdown 1.20%, 2 trades.
House momentum baseline on the same window: 0.620892. Holding scores
exactly 1.0 but takes no prize.

## Strategy

See [STRATEGY.md](STRATEGY.md). In short, per asset: buy 25% of total
holdings when EMA-24 crosses above EMA-120, the close is above EMA-120,
and EMA-120 itself is rising (≥ +0.05% over the last 12 candles).
Sell 100% when EMA-24 crosses back below EMA-120 (0.1% hysteresis).
No stop-loss, no take-profit, no add-ons — every one of those hurt the
risk-adjusted score in backtests. Money is exact BigInt pBTC arithmetic,
mirroring the house ledger.

## Run

```sh
node main.ts
```

The grader runs `node /bot/main.ts` with this directory mounted at `/bot`.
Protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:

- In: `{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}` — prices are decimal integer strings in pBTC per whole unit.
- Out: `{"action":"hold"}` | `{"action":"buy","pct":N}` | `{"action":"sell","pct":N}` (N a whole number 20 to 100).

Read lines until end of input, then exit. One line out per line in.

Requires Node 22+ (runs on plain `node main.ts` via type stripping;
erasable TypeScript only — no imports, no enums). No dependencies,
no network access.
