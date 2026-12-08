# Launch Sniper — strategy notes

## Idea

Buy pump.fun launches in their first few slots, only when the launch looks
honest, and exit fast. Momentum-chasing mature curves loses on the dev window
(the kit's pilot momentum bot scores about −9.4 SOL there; a from-scratch
momentum variant scored about −3.8 SOL), while the launch-sniper archetype
lands near breakeven (the kit's pilot sniper: −0.49 SOL on one fail key).

## Entry (decided once, while age is 0–3 slots)

- Real SOL reserve in [0.3, 30] SOL.
- Creator's own buys at the create slot in [0, 2.5] SOL, and the creator has
  not sold.
- At most 3 distinct non-creator buyers so far (a launch bundled by many
  wallets is a dump in waiting).
- Sold-by-others / bought ≤ 100%, no single non-creator sell above 100% of the
  real reserve before it.
- Price run-up over the create price in [0, 10000] bps.
- Recent (10-slot) net flow ≥ −1 SOL and at least 0 recent buyers.

## Sizing and exits

- Stake 0.05 SOL per coin, split into pieces when the fill count lags its pace
  (target 300 fills over 6 h), each piece at least 0.002 SOL.
- Partial take-profit: sell half at +10%; full take-profit +25%, stop loss
  −20%, trailing stop arms at +100% (off by default), max hold 6 slots,
  exit at once if the creator sells after we bought.
- Buys are capped at 1% of the curve's real SOL reserve per batch (harness cap).

## Local validation (kit's dev window, kit's own simulator port)

Single fail-key runs and 4-key sweeps were run with the pilot's `tools/sim.ts`
/ `tools/sweep.ts` against the kit's dev dataset. Shipped settings
(stake 0.05 SOL, max age 5 slots, tp +25% / sl −20% / max hold 6 slots,
partial take-profit +10% for half):
mean −0.023 SOL over 4 fail keys (worst −0.029, 47–62 trips on 47–62 coins,
10 wins, max drawdown 0.010). For comparison on the same window: the kit's
pilot momentum bot scores about −9.4 SOL, its pilot sniper about −0.49 SOL on
one fail key, and a from-scratch momentum variant about −3.8 SOL.

The dev window is one small sample and the final window is fresh data, so the
shipped settings prefer flat regions of the grid over the single best cell
(e.g. max age 5 and 8 score identically; the partial take-profit and the
smaller stake help across the whole grid, not in one cell).
