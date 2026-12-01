// ride-the-curve v3: buy mature coins (real quote reserves past a threshold) and
// ride them with a trailing stop on real quote reserves until the curve completes
// (graduation payout at ~85 SOL of real reserves) or the trend breaks.
//
// Dataset facts (path backtest on the dev window, 1123 traded coins, 35 completed):
//   - price is a deterministic function of real quote reserves rq on this curve
//     family: price ~ (rq + 30 SOL)^2 / K, so trailing on rq == trailing on price
//     without any per-coin scaling.
//   - only 35/1123 coins (3.1%) reach graduation (rq = 85.01 SOL); holding to
//     graduation from a low rq is negative EV (most coins die on the curve and
//     the final flatten is at the death state).
//   - entering at high rq (>= 48 SOL) and exiting on a wide stop (price <=
//     0.86 * entry) or a generous target (price >= 1.8 * entry) turned the
//     ride positive on the dev window: net +0.535 SOL over 30 round trips
//     (47% win rate, max drawdown 5.3%), still +0.367 SOL at 2x fees. The
//     wide stop survives the curve's noise (a tight stop bleeds to death:
//     stop 0.75 or tighter is negative), and the generous target lets the
//     few runners pay for the many slow deaths.
//   - round-trip cost is ~2.5% (125 bps fee each side) + tx fees, so the stop
//     must be wide enough to survive noise (0.7 on rq ~ -25% on price).

export interface Params {
  /** SOL spent per buy, curve fees included. */
  stakeSol: number;
  /** Buy when real quote reserves first cross this many SOL. */
  entryRqSol: number;
  /** Sell when rq <= peakRqSinceEntry * trailRatio (trailing stop on rq). */
  trailRatio: number;
  /** Time stop: sell after this many slots since the buy filled. */
  maxHoldSlots: number;
  /** Take profit: sell when price >= entry price * takeProfit (1 + gain). */
  takeProfit: number;
  /** Stop loss: sell when price <= entry price * stopLoss (1 - loss). */
  stopLoss: number;
  /** Time stop: sell after this many trades on the mint since entry. */
  maxHoldTrades: number;
  /** Accept fills up to this much worse than the decision-time price. */
  maxSlippageBps: number;
  /** Max simultaneous positions (harness caps at 5). */
  maxPositions: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeSol: 0.2,
  entryRqSol: 48,
  trailRatio: 0,
  maxHoldSlots: 0,
  takeProfit: 1.8,
  stopLoss: 0.86,
  maxHoldTrades: 500,
  maxSlippageBps: 2000,
  maxPositions: 5,
};

interface Ride {
  mint: string;
  entrySlot: number;
  peakRq: bigint;
  /** Price (vq * 1e6 / vt) right after the entry fill. */
  entryPrice: bigint;
  entryTrades: number;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const p = { ...DEFAULT_PARAMS, ...params };
  const stake = BigInt(Math.round(p.stakeSol * 1e9));
  const entryRq = BigInt(Math.round(p.entryRqSol * 1e9));
  const trailNum = BigInt(Math.round(p.trailRatio * 1000));
  const tpNum = BigInt(Math.round(p.takeProfit * 1000));
  const slNum = BigInt(Math.round(p.stopLoss * 1000));

  // mints we already bought (or tried to); never re-enter
  const done = new Set<string>();
  // mint -> ride state (only filled buys)
  const rides = new Map<string, Ride>();
  // mints with a buy pending (cleared on fill/reject/fail)
  const pendingBuy = new Set<string>();
  // mints with a sell pending (avoid duplicate sell orders)
  const pendingSell = new Set<string>();
  // mint -> real_quote_reserves as of the previous batch (crossing detection)
  const lastRq = new Map<string, bigint>();

  return {
    onBatch(state: any, batch: any): any[] {
      const orders: any[] = [];
      const slot = state.slot;

      // 1. fold fills in: record entries, clear pending flags
      for (const f of batch.fills ?? []) {
        if (f.status === 'filled' && f.side === 'buy') {
          const c = state.curves.get(f.mint);
          rides.set(f.mint, {
            mint: f.mint, entrySlot: f.slot,
            peakRq: c?.real_quote_reserves ?? entryRq,
            entryPrice: c ? (c.virtual_quote_reserves * 1000000n) / c.virtual_token_reserves : 0n,
            entryTrades: c?.trades ?? 0,
          });
        }
        if (f.side === 'buy') pendingBuy.delete(f.mint);
        if (f.side === 'sell') { pendingSell.delete(f.mint); if (f.status === 'filled') rides.delete(f.mint); }
      }

      // 2. exits first (free positions and cash for new entries)
      for (const [mint, r] of rides) {
        if (pendingSell.has(mint)) continue;
        const c = state.curves.get(mint);
        const pos = state.positions.get(mint);
        if (c === undefined || pos === undefined || pos.token_amount <= 0n) { rides.delete(mint); continue; }
        // graduation: the engine force-closes at the completing trade's state,
        // so no explicit exit is needed (and the mint stops trading anyway).
        if (c.complete) { rides.delete(mint); continue; }
        const rq = c.real_quote_reserves;
        if (rq > r.peakRq) r.peakRq = rq;
        // price ratio vs entry, in fixed point (price = vq * 1e6 / vt)
        const price = (c.virtual_quote_reserves * 1000000n) / c.virtual_token_reserves;
        const hitTp = p.takeProfit > 0 && r.entryPrice > 0n && price * 1000n >= r.entryPrice * tpNum;
        const hitSl = r.entryPrice > 0n && price * 1000n <= r.entryPrice * slNum;
        // trailing stop disabled when trailRatio <= 0 (pure hold to graduation)
        const hitTrail = p.trailRatio > 0 && rq <= (r.peakRq * trailNum) / 1000n;
        const hitTimeSlots = p.maxHoldSlots > 0 && slot - r.entrySlot >= p.maxHoldSlots;
        const hitTimeTrades = p.maxHoldTrades > 0 && c.trades - r.entryTrades >= p.maxHoldTrades;
        if (hitTp || hitSl || hitTrail || hitTimeSlots || hitTimeTrades) {
          orders.push({ side: 'sell', client_id: state.clientId(), mint, token_amount: pos.token_amount, max_slippage_bps: p.maxSlippageBps });
          pendingSell.add(mint);
        }
      }

      // 3. entries: coins whose real reserves just crossed above the threshold.
      for (const [mint, c] of state.curves) {
        if (c.complete) { lastRq.delete(mint); continue; }
        const rq = c.real_quote_reserves;
        const prev = lastRq.get(mint) ?? 0n;
        lastRq.set(mint, rq);
        if (rq < entryRq || prev >= entryRq) continue;
        if (done.has(mint) || pendingBuy.has(mint) || rides.has(mint)) continue;
        if (state.committedPositionCount() >= p.maxPositions) continue;
        if (state.freeCashLamports() < stake + state.txFeeLamports()) continue;
        // order size cap: 100 bps of the real reserve at decision time
        const cap = state.maxBuyLamports(mint);
        const size = cap < stake ? cap : stake;
        if (size <= 0n) continue;
        orders.push({ side: 'buy', client_id: state.clientId(), mint, quote_lamports: size, max_slippage_bps: p.maxSlippageBps });
        pendingBuy.add(mint);
        done.add(mint);
      }

      return orders;
    },
  };
}
