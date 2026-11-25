// Quick streaming smoke test: boot the full game, print streaming / physics stats, step a few seconds, one ready().
//   node tools/harness.mjs tests/harness/stream_smoke.js --seconds 300 --quality medium
import { bootQA } from './qa_common.js';
console.log('boot start');
const Q = await bootQA();
const { game } = Q;
const s = game.world.streaming;
console.log('booted', Q.R.bootMs, JSON.stringify(s && s.stats), JSON.stringify(game.physics.stats));
await Q.run(2);
console.log('ran', JSON.stringify(s && s.stats));
const p = game.world.poi('hospital') || game.world.pois[5];
const t0 = performance.now(); await s.ready(p.x, p.z); console.log('ready ms', Math.round(performance.now() - t0));
Q.finish();
