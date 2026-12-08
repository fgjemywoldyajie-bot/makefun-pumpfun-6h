# Launch Sniper — pumpfun-6h entry

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/fgjemywoldyajie-bot/makefun-pumpfun-6h/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/fgjemywoldyajie-bot/makefun-pumpfun-6h/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

make.fun bounty entry for @jemy-woldy-ajie — [Bounty page](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8).

A paper-trading bot for the "Pump.fun 6H Paper Bot Sprint" ($2, free entry, top 3
share the prize). It trades 10 SOL of paper money on a live 6-hour pump.fun replay,
ranked by net PnL. No real funds are traded.

## The idea

On pump.fun the edge is at the launch, not the chase. A fresh curve is bought in
its first few slots only when the launch looks honest:

- the creator put in a modest amount and has not sold,
- a handful of distinct wallets (not a bundle) are buying,
- nobody has dumped a big sell,
- the price has not already run away.

The stake is small (0.1 SOL per coin), the exit is fast — a take-profit, a stop
loss, a partial take-profit with a trailing stop, or a few slots of patience — and
buys are split into pieces so the run keeps a steady pace of fills (the guardrails
want round trips on 20+ coins).

## Files

- `main.ts` — entrypoint: runs the sniper with default parameters.
- `strategy.ts` — the strategy (see `STRATEGY.md` for the full write-up).
- `vendor/makefun-bot.ts` — the kit's replay SDK, byte-identical to the kit.
- `LICENSE` — MIT.
- `.makefun/owner.json` — proves the repository belongs to the linked wallet.

## Local validation

Graded on the kit's dev window with the kit's own local simulator (a port of the
replay engine): see `STRATEGY.md` for the numbers. Run the kit check with
`node cli/makefun.mjs check` from the kit directory before submitting.
