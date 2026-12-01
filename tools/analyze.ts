
import { loadDataset } from './sim.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);
console.error('events', ds.events.length, 'batches', ds.batches.length, 'endSlot', ds.endSlot);
// Track per-mint: last virtual reserves, real reserves, and price history after crossing 1 SOL real
const SCALE = 1_000_000_000n;
const mints = new Map();
const cross1 = new Map(); // mint -> {slot, price, vq, vt}
for (const b of ds.batches) {
  for (const e of b.events) {
    if (e.event !== 'TradeEvent') continue;
    const m = e.mint;
    let t = mints.get(m);
    if (!t) { t = { vq: 0n, vt: 0n, rq: 0n, rt: 0n, lastSlot: 0, priceHist: [] }; mints.set(m, t); }
    t.vq = BigInt(e.virtual_quote_reserves); t.vt = BigInt(e.virtual_token_reserves);
    t.rq = BigInt(e.real_quote_reserves); t.rt = BigInt(e.real_token_reserves);
    t.lastSlot = e.slot;
    const price = t.vt > 0n ? Number(t.vq) / Number(t.vt) : 0;
    if (!cross1.has(m) && t.rq >= 1_000_000_000n) {
      cross1.set(m, { slot: e.slot, price, vq: t.vq, vt: t.vt });
    }
    t.priceHist.push([e.slot, price]);
  }
}
console.error('total mints', mints.size, 'crossed 1 SOL', cross1.size);
// For each crossed coin, compute max price multiple and price at horizons after crossing
const rows = [];
for (const [m, c] of cross1) {
  const t = mints.get(m);
  const hist = t.priceHist.filter(([s]) => s >= c.slot);
  let maxMult = 1, maxSlot = c.slot;
  for (const [s, p] of hist) {
    const mult = p / c.price;
    if (mult > maxMult) { maxMult = mult; maxSlot = s; }
  }
  const last = hist.length ? hist[hist.length-1][1] : c.price;
  rows.push({ m, crossSlot: c.slot, crossPrice: c.price, maxMult, maxSlot, lastMult: last / c.price, nEvents: hist.length });
}
rows.sort((a,b) => a.crossSlot - b.crossSlot);
console.log('crossed coins:', rows.length);
// distribution of maxMult
const dist = {};
for (const r of rows) {
  const k = r.maxMult >= 2 ? '>=2x' : r.maxMult >= 1.5 ? '1.5-2x' : r.maxMult >= 1.2 ? '1.2-1.5x' : r.maxMult >= 1.05 ? '1.05-1.2x' : '<1.05x';
  dist[k] = (dist[k]||0)+1;
}
console.log('maxMult dist:', JSON.stringify(dist));
// lastMult dist
const dist2 = {};
for (const r of rows) {
  const k = r.lastMult >= 2 ? '>=2x' : r.lastMult >= 1.5 ? '1.5-2x' : r.lastMult >= 1.2 ? '1.2-1.5x' : r.lastMult >= 1.05 ? '1.05-1.2x' : r.lastMult >= 0.95 ? '0.95-1.05x' : '<0.95x';
  dist2[k] = (dist2[k]||0)+1;
}
console.log('lastMult dist:', JSON.stringify(dist2));
// print first 20 rows
for (const r of rows.slice(0, 20)) console.log(r.m.slice(0,8), 'cross@', r.crossSlot, 'px', r.crossPrice.toFixed(9), 'max', r.maxMult.toFixed(2), '@', r.maxSlot, 'last', r.lastMult.toFixed(2));
