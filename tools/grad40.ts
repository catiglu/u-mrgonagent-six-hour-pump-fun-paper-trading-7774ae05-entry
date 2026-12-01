// Graduation-momentum strategy: buy coins whose real quote reserves cross 40 SOL,
// accumulate while strong, stop out at 28 SOL. Graduation pays at 85 SOL.
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';
import { LAMPORTS_PER_SOL } from '../vendor/makefun-bot.ts';

const kit = process.argv[2];
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pump-fun-replay', 'dev', ds.sha256));

const ENTRY = 40n * LAMPORTS_PER_SOL / 1n;       // rq >= 40 SOL
const STOP = 28n * LAMPORTS_PER_SOL;             // rq <= 28 SOL -> exit
const TARGET = BigInt(process.argv[3] ?? '1500000000'); // SOL per position (default 1.5)
const MAX_POS = 5;

const prevRq = new Map<string, bigint>();
const spentOn = new Map<string, bigint>();

const r = simulate(ds, hello, {
  onBatch: (st, _batch) => {
    const orders: any[] = [];
    // stop out
    for (const [mint, h] of st.positions) {
      const c = st.curves.get(mint);
      if (!c || c.complete) continue;
      if (c.real_quote_reserves <= STOP) {
        orders.push({ side: 'sell', mint, token_amount: h.token_amount, max_slippage_bps: 500 });
      }
    }
    // entries / accumulation
    const openCount = st.positions.size;
    for (const [mint, c] of st.curves) {
      if (c.complete) continue;
      const rq = c.real_quote_reserves;
      const prev = prevRq.get(mint);
      prevRq.set(mint, rq);
      if (rq < ENTRY) continue;
      if (st.positions.has(mint)) {
        // accumulate up to target
        const spent = spentOn.get(mint) ?? 0n;
        if (spent >= TARGET) continue;
        const room = TARGET - spent;
        const cap = st.maxBuyLamports(mint);
        if (cap <= 0n) continue;
        const q = room < cap ? room : cap;
        if (q * 100n < LAMPORTS_PER_SOL / 100n) continue; // skip dust
        orders.push({ side: 'buy', mint, quote_lamports: q, max_slippage_bps: 500 });
        spentOn.set(mint, spent + q);
      } else {
        if (openCount + orders.filter(o => o.side === 'buy' && !st.positions.has(o.mint)).length >= MAX_POS) continue;
        // fresh entry only on a clean cross or continued strength
        if (prev !== undefined && prev < ENTRY) {
          const cap = st.maxBuyLamports(mint);
          if (cap <= 0n) continue;
          const q = TARGET < cap ? TARGET : cap;
          orders.push({ side: 'buy', mint, quote_lamports: q, max_slippage_bps: 500 });
          spentOn.set(mint, q);
        }
      }
    }
    // reset spent tracking for closed positions
    for (const mint of [...spentOn.keys()]) if (!st.positions.has(mint) && !st.pending.has(`b_${mint}`)) spentOn.delete(mint);
    return orders.slice(0, 16);
  },
});

const sol = (l: bigint) => Number(l) / 1e9;
console.log(JSON.stringify({
  net: sol(r.netPnl), trips: r.trips.length,
  wins: r.trips.filter((t: any) => t.pnl > 0n).length,
  rej: r.rejected, fail: r.failed, dd: r.maxDrawdown,
}));
