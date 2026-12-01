
// Anticipation analysis: reach probabilities + price paths for lower rq thresholds.
import { loadDataset } from './sim.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);

const series = new Map<string, { slot: number; price: number; rq: number }[]>();
for (const b of ds.batches)
  for (const e of b.events) {
    if (e.event !== 'TradeEvent') continue;
    let a = series.get(e.mint);
    if (!a) { a = []; series.set(e.mint, a); }
    a.push({ slot: b.slot, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), rq: Number(e.real_quote_reserves) });
  }

const THs = [0.3e9, 0.4e9, 0.45e9, 0.5e9, 0.7e9];
const LAM = 1e9;
for (const TH of THs) {
  const crossers: { mint: string; i: number }[] = [];
  for (const [mint, a] of series) {
    const i = a.findIndex(t => t.rq >= TH);
    if (i >= 0 && (i === 0 || a[i - 1].rq < TH)) crossers.push({ mint, i });
  }
  // reach probability: fraction of TH-crossers that reach next TH
  const next = THs[THs.indexOf(TH) + 1];
  let reach = 0;
  if (next !== undefined) {
    for (const c of crossers) {
      const a = series.get(c.mint)!;
      if (a.some(t => t.rq >= next)) reach++;
    }
    console.log(`TH=${TH / LAM} SOL: n=${crossers.length}  reach ${next / LAM} SOL: ${(100 * reach / crossers.length).toFixed(1)}%`);
  } else {
    console.log(`TH=${TH / LAM} SOL: n=${crossers.length}`);
  }
  // price path by trade index, normalized to crossing price
  const K = 8;
  const acc: number[] = new Array(K + 1).fill(0);
  let n = 0;
  for (const c of crossers) {
    const a = series.get(c.mint)!;
    const p0 = a[c.i].price;
    if (!(p0 > 0)) continue;
    n++;
    for (let k = 0; k <= K; k++) {
      const j = c.i + k;
      acc[k] += (j < a.length ? a[j].price : a[a.length - 1].price) / p0;
    }
  }
  console.log(`  price path: ` + acc.map(v => (v / n).toFixed(3)).join(' '));
  // max/min after crossing (whole life), and at +2..+6 trades
  let maxA = 0, minA = 0, mx2 = 0;
  for (const c of crossers) {
    const a = series.get(c.mint)!;
    const p0 = a[c.i].price;
    if (!(p0 > 0)) continue;
    let mx = 0, mn = Infinity;
    for (let j = c.i + 1; j < a.length; j++) { mx = Math.max(mx, a[j].price); mn = Math.min(mn, a[j].price); }
    if (mx > 0) { maxA += mx / p0; minA += mn / p0; }
    const j2 = Math.min(c.i + 3, a.length - 1);
    mx2 += a[j2].price / p0;
  }
  console.log(`  maxAfter avg ${(maxA / n).toFixed(2)}  minAfter avg ${(minA / n).toFixed(2)}  px@+3trades avg ${(mx2 / n).toFixed(3)}`);
}
