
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
// Coins reaching 0.5 SOL: do they cross? What's their max after 0.5?
let reach05 = 0, cross = 0;
const maxAfter = [];
const minAfter = [];
for (const [mint, a] of series) {
  let i05 = -1;
  for (let i = 0; i < a.length; i++) { if (a[i].rq >= 0.5e9) { i05 = i; break; } }
  if (i05 < 0) continue;
  reach05++;
  let didCross = false, mx = 0, mn = 1e9;
  for (let i = i05; i < a.length; i++) {
    if (a[i].rq >= 1e9) didCross = true;
    if (a[i].price > mx) mx = a[i].price;
    if (a[i].price < mn) mn = a[i].price;
  }
  if (didCross) cross++;
  maxAfter.push(mx / a[i05].price);
  minAfter.push(mn / a[i05].price);
}
console.log(`reach 0.5 SOL: ${reach05}, cross 1 SOL: ${cross} (${(100*cross/reach05).toFixed(1)}%)`);
maxAfter.sort((x,y)=>x-y); minAfter.sort((x,y)=>x-y);
const med = a => a[Math.floor(a.length/2)];
console.log(`maxAfter/entry: avg ${(maxAfter.reduce((s,x)=>s+x,0)/maxAfter.length).toFixed(2)} med ${med(maxAfter).toFixed(2)}`);
console.log(`minAfter/entry: avg ${(minAfter.reduce((s,x)=>s+x,0)/minAfter.length).toFixed(2)} med ${med(minAfter).toFixed(2)}`);
// EV of buy@0.5, sell at +50% target or -20% stop (realistic with latency)
let win = 0, lose = 0;
for (let i = 0; i < maxAfter.length; i++) {
  if (maxAfter[i] >= 1.5) win++;
  else if (minAfter[i] <= 0.8) lose++;
}
console.log(`T=1.5 S=0.8: win ${(100*win/maxAfter.length).toFixed(1)}% lose ${(100*lose/maxAfter.length).toFixed(1)}% EV ${((win/maxAfter.length*0.475 - lose/maxAfter.length*0.225)*100).toFixed(2)}%`);
