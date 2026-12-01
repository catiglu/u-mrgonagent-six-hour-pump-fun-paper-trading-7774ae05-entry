
import { loadDataset } from './sim.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);
const series = new Map();
for (const b of ds.batches) {
  for (const e of b.events) {
    if (e.event !== 'TradeEvent') continue;
    let a = series.get(e.mint);
    if (!a) { a = []; series.set(e.mint, a); }
    a.push({ slot: b.slot, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), rq: Number(e.real_quote_reserves) });
  }
}
// Build per-mint: entry@cross+2, maxAfter, minAfter
const rows = [];
for (const [mint, a] of series) {
  let crossSlot = -1;
  for (const s of a) { if (s.rq >= 1e9) { crossSlot = s.slot; break; } }
  if (crossSlot < 0) continue;
  let entry = 0, maxAfter = 0, minAfter = 1e9;
  for (const s of a) {
    if (s.slot >= crossSlot + 2 && entry === 0) entry = s.price;
    if (s.slot >= crossSlot + 2) {
      if (s.price > maxAfter) maxAfter = s.price;
      if (s.price < minAfter) minAfter = s.price;
    }
  }
  if (entry === 0) continue;
  rows.push({ entry, maxAfter, minAfter });
}
console.log(`n=${rows.length}`);
for (const T of [1.15, 1.2, 1.3, 1.5]) {
  for (const S of [0.85, 0.9, 0.95]) {
    let win = 0, lose = 0;
    for (const r of rows) {
      if (r.maxAfter >= r.entry * T) win++;
      else if (r.minAfter <= r.entry * S) lose++;
    }
    const wr = win / rows.length;
    const ev = wr * (T - 1 - 0.025) - (1 - wr) * (1 - S + 0.025);
    console.log(`T=${T} S=${S}: win ${(wr*100).toFixed(1)}% EV ${(ev*100).toFixed(2)}%`);
  }
}
