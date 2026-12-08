// Launch Sniper — a pump.fun paper-trading bot for the make.fun replay
// (agent-fun/replay/v2, harness pumpfun-replay/v2).
//
// Thesis: on pump.fun the edge is at the launch, not the chase. A fresh curve is
// bought in its first few slots only when the launch looks honest — the creator put
// in a modest amount and has not sold, a handful of distinct wallets (not a bundle)
// are buying, nobody has dumped, and the price has not already run away. The stake
// is small, the exit is fast (a take-profit, a stop, or a few slots of patience),
// and buys are split into pieces so the run keeps a steady pace of fills.
//
// Everything is deterministic: no clock, no randomness, iteration only over
// insertion-ordered maps fed by the batch stream, so the two grading runs agree.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface SnipeParams {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Lamports to aim for per coin in total. */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Lamports per extra piece when a buy is split (each still capped at 1% of real SOL). */
  minPieceLamports: number;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: lamports window. */
  minDevBuy: number;
  maxDevBuy: number;
  /** Distinct non-creator buyers seen before entry: at most (a launch bundled by many wallets is a dump in waiting). */
  maxBuyers: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell seen, as bps of the real SOL reserve before it, at most. */
  maxBigSellBps: number;
  /** Price now over the create price, as bps: window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** The recent-flow window (slots) and what it must show. */
  flowWindow: number;
  minFlowLamports: number;
  minRecentBuyers: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1Bps over its cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** After the first take-profit, the rest stops out at this much under its cost (bps). */
  slAfterTp1Bps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop arms once the position is worth this much over its cost (bps). */
  trailArmBps: number;
  /** Trailing stop: exit this far below the peak (bps). */
  trailBps: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Exit as soon as the creator sells after we bought. */
  exitOnDevSell: boolean;
  /** Fill pacing: target fills over this many seconds of block time. */
  fillTarget: number;
  windowSeconds: number;
  /** Pieces per buy at pace, and the most when the fill count lags. */
  baseSplit: number;
  maxSplit: number;
}

export const DEFAULT_PARAMS: SnipeParams = {
  minAge: 0,
  maxAge: 5,
  stakeLamports: 50_000_000,
  minBuyLamports: 5_000_000,
  minPieceLamports: 2_000_000,
  minRealSol: 300_000_000,
  maxRealSol: 30_000_000_000,
  minDevBuy: 0,
  maxDevBuy: 2_500_000_000,
  maxBuyers: 3,
  maxSellRatioBps: 10_000,
  maxBigSellBps: 10_000,
  minRunupBps: 0,
  maxRunupBps: 1_000_000,
  flowWindow: 10,
  minFlowLamports: -1_000_000_000_000,
  minRecentBuyers: 0,
  skipDevSold: true,
  buySlippageBps: 10_000,
  tp1Bps: 1000,
  tp1PartBps: 5_000,
  slAfterTp1Bps: 0,
  tpBps: 2500,
  slBps: 2000,
  trailArmBps: 1_000_000,
  trailBps: 1_000,
  maxHold: 6,
  exitOnDevSell: true,
  fillTarget: 300,
  windowSeconds: 21_600,
  baseSplit: 1,
  maxSplit: 6,
};

const BPS = 10_000n;
const FEE_BPS = 125n;

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Launch {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  recent: Tick[];
  buysSent: number;
  spentSent: bigint;
  done: boolean;
  complete: boolean;
}

interface Seat {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  tookTp1: boolean;
}

/** What selling `tokens` against (vq, vt) pays after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createSniper(params: SnipeParams = DEFAULT_PARAMS): Bot {
  const P = params;
  const launches = new Map<Pubkey, Launch>();
  const seats = new Map<Pubkey, Seat>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);
  /** cost * (1 + b bps). */
  const over = (cost: bigint, b: number) => (cost * (BPS + BigInt(b))) / BPS;
  /** cost * (1 - b bps). */
  const under = (cost: bigint, b: number) => (cost * (BPS - BigInt(b))) / BPS;
  let firstTime: number | null = null;
  let nowTime = 0;
  let filled = 0;

  /** How many pieces to split an order into now: baseSplit, more when fills lag pace. */
  function pieces(): number {
    if (firstTime === null) return P.baseSplit;
    const elapsed = Math.max(0, Math.min(P.windowSeconds, nowTime - firstTime));
    const due = (P.fillTarget * elapsed) / P.windowSeconds;
    if (filled >= due) return P.baseSplit;
    const behind = due - filled;
    return Math.min(P.maxSplit, P.baseSplit + (behind > P.fillTarget * 0.15 ? 2 : 1));
  }

  function sellAll(mint: Pubkey, tokens: bigint, k: number, room: number): OrderInput[] {
    const n = BigInt(Math.max(1, Math.min(k, room)));
    const out: OrderInput[] = [];
    const piece = tokens / n;
    if (piece === 0n) return [{ side: 'sell', mint, token_amount: tokens, max_slippage_bps: 10_000 }];
    for (let i = 0n; i < n; i++) {
      const amt = i === n - 1n ? tokens - piece * (n - 1n) : piece;
      out.push({ side: 'sell', mint, token_amount: amt, max_slippage_bps: 10_000 });
    }
    return out;
  }

  function buySplit(mint: Pubkey, amount: bigint, k: number, room: number): OrderInput[] {
    let n = BigInt(Math.max(1, Math.min(k, room)));
    const minPiece = BigInt(P.minPieceLamports);
    while (n > 1n && amount / n < minPiece) n -= 1n;
    const piece = amount / n;
    const out: OrderInput[] = [];
    for (let i = 0n; i < n; i++) {
      const amt = i === n - 1n ? amount - piece * (n - 1n) : piece;
      out.push({ side: 'buy', mint, quote_lamports: amt, max_slippage_bps: P.buySlippageBps });
    }
    return out;
  }

  function noteEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        launches.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          spentSent: 0n,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = launches.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = launches.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold and distinct buyers over the last flowWindow slots. */
  function recentFlow(c: Launch, slot: number): { net: bigint; buyers: number } {
    const from = slot - P.flowWindow;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.isBuy) {
        net += t.sol;
        if (t.user !== c.creator) buyers.add(t.user);
      } else {
        net -= t.sol;
      }
    }
    return { net, buyers: buyers.size };
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) {
      if (p.order.mint === mint && p.order.side === 'buy') return true;
    }
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) filled++;
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          nowTime = Math.max(nowTime, e.block_time);
        }
      }
      noteEvents(batch);
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const room = () => cap - orders.length;

      // 1. Manage open seats: exits first.
      for (const [mint, seat] of seats) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        const launch = launches.get(mint);
        if (pos === undefined) {
          if (!hasPendingBuy(state, mint)) {
            seats.delete(mint);
            if (launch !== undefined) launch.done = true;
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const tokens = pos.token_amount;
        const value = sellValue(tokens, vq, vt);
        const cost = pos.cost_lamports;
        if (value > seat.best) seat.best = value;
        let exit: 'all' | 'tp1' | null = null;
        if (P.exitOnDevSell && launch !== undefined && launch.devSold) exit = 'all';
        else if (value >= over(cost, P.tpBps)) exit = 'all';
        else if (value <= under(cost, P.slBps)) exit = 'all';
        else if (!seat.tookTp1 && value >= over(cost, P.tp1Bps)) exit = 'tp1';
        else if (seat.tookTp1 && value <= under(cost, P.slAfterTp1Bps)) exit = 'all';
        else if (seat.best >= over(cost, P.trailArmBps) && value <= under(seat.best, P.trailBps)) exit = 'all';
        else if (now - seat.openedSlot > P.maxHold) exit = 'all';
        if (exit === null) continue;
        if (selling.has(mint)) continue;
        if (room() <= 0) break;
        if (exit === 'tp1') {
          const part = (tokens * BigInt(P.tp1PartBps)) / BPS;
          if (part <= 0n) continue;
          orders.push(...sellAll(mint, part, 1, room()));
          seat.tookTp1 = true;
        } else {
          orders.push(...sellAll(mint, tokens, pieces(), room()));
          selling.add(mint);
        }
      }
      for (const [mint] of seats) {
        const pos = state.positions.get(mint);
        if (pos === undefined && !hasPendingBuy(state, mint)) selling.delete(mint);
      }

      // 2. New launches: decide once, inside the age window.
      let free = state.freeCashLamports();
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      for (const [mint, c] of launches) {
        if (room() <= 0 || slotsLeft <= 0) break;
        if (c.done || c.complete) continue;
        const age = now - c.createSlot;
        if (age < P.minAge) continue;
        if (age > P.maxAge) {
          c.done = true;
          continue;
        }
        if (seats.has(mint) || hasPendingBuy(state, mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined) continue;
        const realSol = curve.real_quote_reserves;
        if (realSol < BigInt(P.minRealSol) || realSol > BigInt(P.maxRealSol)) continue;
        if (c.devBuy < BigInt(P.minDevBuy) || c.devBuy > BigInt(P.maxDevBuy)) continue;
        if (P.skipDevSold && c.devSold) {
          c.done = true;
          continue;
        }
        if (c.buyers.size > P.maxBuyers) continue;
        if (c.bought > 0n && (c.soldByOthers * BPS) / c.bought > BigInt(P.maxSellRatioBps)) continue;
        if (c.bigSellBps > BigInt(P.maxBigSellBps)) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        if (c.vt0 === 0n || vt === 0n) continue;
        // Run-up in bps over the create price: (price now / price at create - 1) * 10000.
        const runup = (vq * c.vt0 * BPS) / (vt * c.vq0) - BPS;
        if (runup < BigInt(P.minRunupBps) || runup > BigInt(P.maxRunupBps)) continue;
        const fl = recentFlow(c, now);
        if (fl.net < BigInt(P.minFlowLamports) || fl.buyers < P.minRecentBuyers) continue;
        const buyable = state.maxBuyLamports(mint);
        let amount = stake < buyable ? stake : buyable;
        if (amount < minBuy) continue;
        if (amount > free - state.txFeeLamports()) amount = free - state.txFeeLamports();
        if (amount < minBuy) continue;
        orders.push(...buySplit(mint, amount, pieces(), room()));
        c.buysSent++;
        c.spentSent += amount;
        c.done = true;
        slotsLeft--;
        free -= amount + state.txFeeLamports();
        seats.set(mint, { openedSlot: now, txPaid: 0n, best: 0n, tookTp1: false });
      }
      return orders;
    },
  };
}
