
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';
import { createStrategy, DEFAULT_PARAMS } from './dbg-strategy.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const inner = createStrategy(DEFAULT_PARAMS);
let n = 0;
(globalThis as any).__dbg = (state: any, mint: string, r: any, slot: number) => {
  n++;
  if (n > 40) return;
  const pos = state.positions.get(mint);
  const c = state.curves.get(mint);
  console.log(`    keys pos=${pos ? Object.keys(pos).join(',') : 'UNDEF'} cost=${pos ? pos.cost_lamports : '-'} tok=${pos ? pos.token_amount : '-'} cUndef=${c === undefined}`);
  const ep = pos ? (pos.cost_lamports * 10000n) / pos.token_amount : 0n;
  const px = c ? (c.virtual_quote_reserves * 10000n) / c.virtual_token_reserves : 0n;
  const up = ep > 0n ? (px * 10000n) / ep : 0n;
  console.log(`ride ${mint.slice(0,8)} slot=${slot} entrySlot=${r.entrySlot} held=${slot - r.entrySlot} up=${up} px=${px} ep=${ep}`);
};
const bot = { onHello: () => {}, onBatch: (s: any, b: any) => inner.onBatch(s, b) };
simulate(ds, hello, bot as any);
console.log('exit-loop iterations:', n);
