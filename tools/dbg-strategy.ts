// cross-ride v2: buy coins as real reserves cross a threshold and capture the
// short post-crossing momentum spike, then exit quickly.
//
// Dataset facts (tools/grad.ts, tools/grad2.ts on the dev window):
//  - price is roughly flat while real reserves grow, then spikes ~+7%/trade
//    for ~5 trades right after the 0.3-0.5 SOL crossing (avg path 1.00 1.07
//    1.13 1.19 1.25 1.35), then plateaus and reverts (minAfter avg 0.86).
//  - only ~3% of coins that cross 0.3 SOL fail to reach 0.5 SOL.
//  - 2-slot latency costs roughly one trade of move, so the entry lands ~+7%
//    and the remaining edge is the tail of the spike.
//  - round-trip cost is ~2.5% (125 bps fee each side) + tx fees, so the target
//    must be small and the exit fast: v1's +50% target never filled (20% win
//    rate, net -0.98 SOL).

export interface Params {
  /** SOL spent per buy, curve fees included. */
  stakeSol: number;
  /** Buy when real quote reserves first cross this many SOL. */
  entryRqSol: number;
  /** Sell when price >= entry * (1 + targetBps/10000). */
  targetBps: number;
  /** Sell when price <= entry * (1 - stopBps/10000). */
  stopBps: number;
  /** Time stop: sell after this many slots since the buy filled. */
  maxHoldSlots: number;
  /** Accept fills up to this much worse than the decision-time price. */
  maxSlippageBps: number;
  /** Max simultaneous positions (harness caps at 5). */
  maxPositions: number;
  /** Buy only within this many slots of the crossing (momentum is short). */
  freshSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeSol: 0.02,
  entryRqSol: 0.5,
  targetBps: 600,
  stopBps: 800,
  maxHoldSlots: 40,
  maxSlippageBps: 800,
  maxPositions: 5,
  freshSlots: 5,
};

const BPS = 10_000n;

interface Ride {
  mint: string;
  entrySlot: number;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const stake = BigInt(Math.round(p.stakeSol * 1e9));
  const entryRq = BigInt(Math.round(p.entryRqSol * 1e9));

  // mints we already bought (or tried to); never re-enter
  const done = new Set<string>();
  // mint -> ride state (only filled buys)
  const rides = new Map<string, Ride>();
  // mints with a buy pending (cleared on fill/reject/fail)
  const pendingBuy = new Set<string>();
  // mint -> real_quote_reserves as of the previous batch (crossing detection)
  const lastRq = new Map<string, bigint>();
  // mint -> slot when it crossed above the threshold (buy candidates)
  const queue = new Map<string, number>();

  return {
    onBatch(state: any, batch: any): any[] {
      const orders: any[] = [];
      const slot = state.slot;

      // 1. fold fills in: record entries, clear pending flags
      for (const f of batch.fills ?? []) {
        if (f.status === 'filled' && f.side === 'buy') rides.set(f.mint, { mint: f.mint, entrySlot: f.slot });
        if (f.side === 'buy') pendingBuy.delete(f.mint);
        if (f.status === 'filled' && f.side === 'sell') rides.delete(f.mint);
      }

      // 2. exits first (free positions and cash for new entries)
      for (const [mint, r] of rides) {
        if ((globalThis as any).__dbg) (globalThis as any).__dbg(state, mint, r, slot);
        const c = state.curves.get(mint);
        const pos = state.positions.get(mint);
        if (c === undefined || pos === undefined || pos.token_amount <= 0n) { rides.delete(mint); continue; }
        // effective entry price: what we paid per token (fees included)
        const entryPrice = (pos.cost_lamports * BPS) / pos.token_amount;
        if (entryPrice <= 0n) { rides.delete(mint); continue; }
        const px = (c.virtual_quote_reserves * BPS) / c.virtual_token_reserves;
        const up = (px * BPS) / entryPrice; // >=10000 means in profit
        const held = slot - r.entrySlot;
        const hitTarget = up >= BPS + BigInt(p.targetBps);
        const hitStop = up <= BPS - BigInt(p.stopBps);
        const hitTime = held >= p.maxHoldSlots;
        if (hitTarget || hitStop || hitTime || c.complete) {
          orders.push({ side: 'sell', client_id: state.clientId(), mint, token_amount: pos.token_amount, max_slippage_bps: p.maxSlippageBps });
        }
      }

      // 3. entries: coins whose real reserves just crossed above the threshold.
      // The post-crossing momentum spike lasts only a handful of trades, so
      // candidates are bought while fresh and skipped once they go stale.
      const now = slot;
      for (const [mint, c] of state.curves) {
        if (c.complete) { lastRq.delete(mint); queue.delete(mint); continue; }
        const rq = c.real_quote_reserves;
        const prev = lastRq.get(mint) ?? 0n;
        if (rq >= entryRq && prev < entryRq && !done.has(mint) && !pendingBuy.has(mint) && !rides.has(mint)) {
          queue.set(mint, now);
        }
        lastRq.set(mint, rq);
      }

      if (state.committedPositionCount() < p.maxPositions && state.freeCashLamports() >= stake + state.txFeeLamports()) {
        const fresh = [...queue.entries()]
          .filter(([mint, s]) => now - s <= p.freshSlots && !done.has(mint) && !pendingBuy.has(mint) && !rides.has(mint))
          .sort((a, b) => a[1] - b[1]);
        for (const [mint] of fresh) {
          if (state.committedPositionCount() >= p.maxPositions) break;
          if (state.freeCashLamports() < stake + state.txFeeLamports()) break;
          const cap = state.maxBuyLamports(mint);
          if (cap < stake) { done.add(mint); queue.delete(mint); continue; }
          orders.push({ side: 'buy', client_id: state.clientId(), mint, quote_lamports: stake, max_slippage_bps: p.maxSlippageBps });
          pendingBuy.add(mint);
          done.add(mint);
          queue.delete(mint);
        }
      }

      return orders;
    },
  };
}
