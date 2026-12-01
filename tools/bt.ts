// node tools/bt.ts <strategy.ts> <kit> [params json] [--trips]
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';
const stratPath = process.argv[2];
const kit = process.argv[3];
const overrides = process.argv[4] !== undefined && process.argv[4].startsWith('{') ? JSON.parse(process.argv[4]) : {};
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(stratPath).href);
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const r = simulate(ds, hello, mod.createStrategy({ ...mod.DEFAULT_PARAMS, ...overrides }));
const sol = (x: bigint) => (Number(x) / 1e9).toFixed(6);
console.log(`net ${sol(r.netPnl)} SOL  fills ${r.fills}  coins ${r.mints}  trips ${r.trips.length}  wins ${r.trips.filter((t) => t.pnl > 0n).length}  dd ${r.maxDrawdown.toFixed(4)}  rejected ${r.rejected} ${JSON.stringify(r.rejectReasons)}  failed ${r.failed}`);
if (process.argv.includes('--trips')) for (const t of r.trips) console.log(`  ${t.mint.slice(0,8)} pnl ${sol(t.pnl)} buy@${t.buySlot} sell@${t.sellSlot}`);
