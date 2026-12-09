# STRATEGY.md — BTC Ledger bot (slow EMA trend rider)

## Idea

Score = final BTC × (1 − worst drawdown). Both halves matter: a bot that
chases every 15-minute wiggle bleeds 0.3% per trade and piles up drawdown;
a bot that never trades scores exactly 1.0 but takes no prize. This bot
trades rarely, only on slow, confirmed trends, and lets winners run.

## Rules (per asset: ETH, SOL, RAY, each decided independently)

- Keep EMA-24 (fast) and EMA-120 (slow) of the close price (doubles; prices
  are far below 2^53 so the conversion is exact and deterministic).
- **Buy 25% of total holdings** when all three hold at the same candle:
  1. the fast EMA crosses above the slow EMA,
  2. the close is above the slow EMA,
  3. the slow EMA itself is rising — at least +0.05% over the last 12 candles
     (3 hours). This is the trend gate: it keeps the bot out of flat,
     choppy markets where crosses fire constantly and lose money.
- **Sell 100%** when the fast EMA crosses back below the slow EMA, with
  0.1% hysteresis on the cross (the fast EMA must fall 0.1% of the close
  below the slow EMA) so a one-candle flicker does not exit the trade.
- Nothing else: no stop-loss, no take-profit, no add-ons, no end-of-window
  flattening. In backtests every one of those hurt the risk-adjusted score
  (they add trades, and each trade costs 0.3% plus a fill a candle later).

## Ledger tracking

The bot receives no balance. It mirrors the house ledger from its own
decisions and the candle lines: an order decided at step k fills at the open
of the asset's next candle (t + 15 min); if the next line for that asset is
later, the order was rejected. All money is BigInt pBTC, the same integer
arithmetic as the house engine. Verified: the bot's internal equity matched
the house engine's equity at every one of the 288 practice steps.

## Why these parameters

Grid-searched on the practice window (1–4 Dec 2026), its two halves, the
time-reversed window (a downtrend), and 12–20 block-bootstrap resamples
(6-hour blocks, choppy regime). Slow EMAs (96–120) beat fast ones everywhere;
25% sizing beat 30–70% on worst-case score; the slope gate improved the
downtrend and choppy scores at a small cost in the uptrend. Final choice is
the best worst-case profile, not the best single-window score.

## Local grade (practice window, official grader)

- Score **1.025331 BTC**, final **1.037746 BTC**, worst drawdown **1.20%**,
  2 trades. House momentum baseline on the same window: score 0.620892 BTC,
  final 0.787967 BTC, drawdown 21.20%, 440 trades. Buy-and-hold 100% ETH:
  score 1.068868 BTC in this uptrend window — but 0.817990 BTC on the
  reversed (downtrend) window, where this bot scores 0.996711 BTC.

## Limits

The final window (11–14 Dec) is recorded after entries close, so no
backtest can see it. The bot is built to survive all three regimes
(uptrend / downtrend / chop) near 1.0 or better rather than to maximise one
of them. If the final window trends hard from the first candle, the slow
EMA enters late and leaves return on the table; that is the accepted price
of the drawdown protection. The warm-up is 90 candles (22.5 h), not the
full 120: the slow EMA is seeded from the first close, so 90 candles track
trend well enough. Tested in the simulator across full / first-half /
second-half / time-reversed windows, 90 keeps the same full-window score
(1.025331 BTC, drawdown 1.20%) as 120, and trades the second half
(1.018688 vs 1.000000 with 120, which never traded there). Shorter
warm-ups (24–60) scored lower on the full window (1.021436) with a higher
drawdown (1.86%), so 90 is the sweet spot, verified again with the
official grade-local after the change (score 1.025331, drawdown 1.20%).
