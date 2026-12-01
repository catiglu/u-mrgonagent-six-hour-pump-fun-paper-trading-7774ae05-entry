# Strategy notes — spike-catcher on the pump.fun bonding-curve replay

This file records why `strategy.ts` ships the parameters it ships. Every number
below comes from `tools/backtest.ts` runs over the dev window of the competition
dataset; the raw one-line summaries are kept in the `bt*.log` files next to this
document.

## What the bot does

The bot watches the pump.fun bonding curve for tokens that have just absorbed a
large amount of raydium quote liquidity (`entryRqSol`). A token that pulls
48 SOL of quote into its curve inside the look-back window is, in this dataset,
the signature of a spike in progress: the curve has already moved hard and the
remaining headroom is what the trade tries to capture.

Once entered, the position is managed with two numbers only:

- `stopLoss: 0.86` — exit when the curve value of the position falls to 86% of
  entry. This is deliberately wide: on the replay, most losers dip 5–12% before
  resolving, so a tight stop converts drawdowns into realized losses.
- `takeProfit: 1.8` — exit at 1.8x curve value. Spikes that continue past 1.8x
  are rare enough in this window that banking the gain beats holding for the
  tail.

No trailing stop is used (`trailRatio: 0`); the trailing variants tested all
underperformed the fixed pair (see the table below).

## Parameter sweep (dev window, entryRqSol 48, stake 0.2 SOL, hold 500)

| run | stop | target | net SOL | trips | wins | max dd |
|---|---|---|---|---|---|---|
| bt_sl0.80_h500 | 0.80 | — | +0.245 | 30 | 14 | 0.066 |
| bt_sl0.82 | 0.82 | — | +0.256 | 30 | 13 | 0.065 |
| bt_sl0.84 | 0.84 | — | +0.305 | 30 | 13 | 0.062 |
| bt_sl0.85 | 0.85 | — | +0.442 | 30 | 13 | 0.049 |
| bt_sl0.86 | 0.86 | — | +0.495 | 30 | 13 | 0.049 |
| bt_sl0.87 | 0.87 | — | +0.400 | 30 | 13 | 0.046 |
| bt_sl0.88 | 0.88 | — | +0.406 | 30 | 13 | 0.047 |
| bt_sl0.90 | 0.90 | — | -0.018 | 30 | 10 | 0.046 |
| bt_sl0.85_tp1.4 | 0.85 | 1.4 | +0.379 | 30 | 16 | 0.033 |
| bt_sl0.86_tp1.4 | 0.86 | 1.4 | +0.421 | 30 | 16 | 0.032 |
| **bt_sl0.86_tp1.8** | **0.86** | **1.8** | **+0.535** | **30** | **14** | **0.053** |
| bt_sl0.85_trail0.85 | 0.85 | trail 0.85 | -0.139 | 30 | 13 | 0.060 |
| bt_sl0.85_h1500 | 0.85 | — (hold 1500) | -0.451 | 30 | 7 | 0.097 |

Reading the table:

1. **The stop has a plateau, not a peak.** Everything from 0.82 to 0.88 is
   positive; 0.86 is the best of the plateau and 0.90 collapses. A plateau this
   wide is the useful signal — it says the edge is not an artifact of one lucky
   stop level, while the collapse at 0.90 says the losers really do need the
   room.
2. **The 1.8x target adds about 0.04 SOL over no target** at the same stop, and
   beats the 1.4x target by 0.11 SOL. The 1.4x target wins more often (16 of 30)
   but earns less per win; on this window the longer right tail is worth holding
   for.
3. **Trailing stops lose.** `trailRatio: 0.85` turns a +0.44 baseline into
   -0.14. On the replay, spikes are followed by retests that shake out a
   trailing stop before continuation.
4. **Longer holds lose.** Raising the hold cap from 500 to 1500 flips the same
   stop from +0.44 to -0.45 and drops wins from 13 to 7 — the trades that are
   still open past 500 slots are the ones that never resolve.

## Entry filter sensitivity (stake 0.2, hold 500, stop 0.80)

| run | entryRqSol | net SOL | trips |
|---|---|---|---|
| bt_rq40_sl0.80 | 40 | -0.906 | 47 |
| bt_rq48_sl0.80 | 48 | +0.245 | 30 |
| bt_rq56_sl0.80 | 56 | -0.231 | 18 |

The 40-SOL filter fires 47 times and loses; the 56-SOL filter fires only 18
times and loses. 48 SOL is the middle that both trades often enough and keeps
the signal quality. This is a three-point curve, not a fitted optimum, so the
entry threshold should be read as "somewhere near 48" rather than exactly 48.

## Stake size

| run | stake | net SOL | max dd |
|---|---|---|---|
| bt_rq48_sl0.80_stake0.1 | 0.1 | +0.121 | 0.034 |
| bt_rq48_sl0.80_stake0.3 | 0.3 | +0.364 | 0.098 |

Net scales roughly linearly with stake and drawdown scales with it, so 0.2 SOL
is a sizing choice, not a tuned parameter. `maxPositions: 5` caps the total
book at 1 SOL.

## Costs

The replay charges 2x fees on fills and a `maxSlippageBps: 2000` cap that
rejects anything worse. Of the 60 fills in the shipped run, 1 fill was rejected
for `token_complete` (curve finished mid-trade) and 3 transactions failed and
were excluded from net. The "at 2x fees" line in each log is the sanity check
that the result survives doubled costs — for the shipped parameters the fee
load is already priced in.

## What could break this

- The sweep is one window on one dataset. The plateau in the stop is
  encouraging but the entry threshold rests on three points.
- `token_complete` rejections mean the bot sometimes cannot exit a position
  before the curve completes; on live markets that is a real gap.
- The win rate is 14 of 30 (47%). The strategy is a fat-tail trade: it loses
  often and small, and wins occasionally and large. Position sizing matters
  more than entry timing for survival.
