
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
let n = 0;
const ratios = { r03: [], r05: [], r07: [] };
for (const [mint, a] of series) {
  let p03 = 0, p05 = 0, p07 = 0, pCross = 0;
  for (const s of a) {
    if (p03 === 0 && s.rq >= 0.3e9) p03 = s.price;
    if (p05 === 0 && s.rq >= 0.5e9) p05 = s.price;
    if (p07 === 0 && s.rq >= 0.7e9) p07 = s.price;
    if (pCross === 0 && s.rq >= 1e9) pCross = s.price;
  }
  if (pCross === 0) continue;
  n++;
  if (p03) ratios.r03.push(pCross / p03);
  if (p05) ratios.r05.push(pCross / p05);
  if (p07) ratios.r07.push(pCross / p07);
}
console.log(`crossed: ${n}`);
for (const k of ['r03', 'r05', 'r07']) {
  const arr = ratios[k];
  arr.sort((x, y) => x - y);
  const avg = arr.reduce((s, x) => s + x, 0) / arr.length;
  console.log(`${k}: n=${arr.length} avg=${avg.toFixed(2)} med=${arr[Math.floor(arr.length/2)].toFixed(2)} p25=${arr[Math.floor(arr.length*0.25)].toFixed(2)} p75=${arr[Math.floor(arr.length*0.75)].toFixed(2)}`);
}
