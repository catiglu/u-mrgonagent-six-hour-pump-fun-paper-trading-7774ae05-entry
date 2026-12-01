// Graduation threshold + price path shape around rq crossings.
import { loadDataset } from './sim.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);

// per-mint trade series
const series = new Map<string, { slot: number; price: number; rq: number; rt: number }[]>();
let completes = 0;
const rqAtComplete: number[] = [];
const priceAtComplete: number[] = [];
for (const b of ds.batches) {
  for (const e of b.events) {
    if (e.event === 'TradeEvent') {
      let a = series.get(e.mint);
      if (!a) { a = []; series.set(e.mint, a); }
      a.push({ slot: b.slot, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), rq: Number(e.real_quote_reserves), rt: Number(e.real_token_reserves) });
    } else if (e.event !== 'CreateEvent') {
      completes++;
      const a = series.get(e.mint);
      if (a && a.length > 0) { rqAtComplete.push(a[a.length - 1].rq); priceAtComplete.push(a[a.length - 1].price); }
    }
  }
}
console.log(`completes=${completes} mints=${series.size}`);
rqAtComplete.sort((x, y) => x - y);
console.log(`rq at complete: min ${rqAtComplete[0]?.toFixed(2)} med ${rqAtComplete[Math.floor(rqAtComplete.length / 2)]?.toFixed(2)} max ${rqAtComplete[rqAtComplete.length - 1]?.toFixed(2)}`);

// price path around rq thresholds: for each threshold, avg price at t-2,t-1,t0,t+1,t+2 (trade-index based)
for (const TH of [0.5e9, 0.8e9, 0.9e9, 0.95e9]) {
  const rel: number[][] = [];
  for (const [, a] of series) {
    let i0 = -1;
    for (let i = 0; i < a.length; i++) { if (a[i].rq >= TH) { i0 = i; break; } }
    if (i0 < 0) continue;
    const r: number[] = [];
    for (let d = -3; d <= 6; d++) {
      const j = i0 + d;
      r.push(j >= 0 && j < a.length ? a[j].price / a[i0].price : NaN);
    }
    rel.push(r);
  }
  const n = rel.length;
  let line = `TH=${TH / 1e9} SOL n=${n}: `;
  for (let d = -3; d <= 6; d++) {
    const vals = rel.map(r => r[d + 3]).filter(v => !isNaN(v));
    const med = vals.sort((x, y) => x - y)[Math.floor(vals.length / 2)];
    line += `t${d >= 0 ? '+' : ''}${d}=${med.toFixed(3)} `;
  }
  console.log(line);
}

// how long (slots) from 0.9 SOL to 1.0 SOL crossing, and from 1.0 to complete
let dur1 = 0, n1 = 0, dur2 = 0, n2 = 0;
const completeSet = new Map<string, number>();
for (const b of ds.batches) for (const e of b.events) if (e.event !== 'TradeEvent' && e.event !== 'CreateEvent') completeSet.set(e.mint, b.slot);
for (const [mint, a] of series) {
  let i09 = -1, i10 = -1;
  for (let i = 0; i < a.length; i++) {
    if (i09 < 0 && a[i].rq >= 0.9e9) i09 = i;
    if (i10 < 0 && a[i].rq >= 1e9) { i10 = i; break; }
  }
  if (i09 >= 0 && i10 >= 0) { dur1 += a[i10].slot - a[i09].slot; n1++; }
  const cs = completeSet.get(mint);
  if (i10 >= 0 && cs !== undefined) { dur2 += cs - a[i10].slot; n2++; }
}
console.log(`0.9->1.0 SOL: med slots ${n1 ? dur1 / n1 : 'n/a'} (n=${n1}); 1.0->complete: ${n2 ? (dur2 / n2).toFixed(0) : 'n/a'} slots (n=${n2})`);
