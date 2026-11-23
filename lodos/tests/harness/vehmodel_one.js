// Quick close turntable (front 3/4, rear 3/4, side) of the types listed in TYPES.
//   node tools/harness.mjs tests/harness/vehmodel_one.js --seconds 60
import { showroom, VEHICLE_DEFS } from './vehmodel_common.js';
const TYPES = ['van', 'pickup'];
const s = await showroom();
const res = {};
let x = 0;
for (const id of TYPES) {
  const def = VEHICLE_DEFS[id];
  const m = s.spawn(id, x, 0, 0);
  const L = def.length;
  s.look([x + L * 1.25, 1.5, L * 1.15], [x, 0.6, 0], 30); await s.shot(id + '_f34');
  s.look([x - L * 1.25, 1.6, -L * 1.15], [x, 0.6, 0], 30); await s.shot(id + '_r34');
  s.look([x + L * 2.1, 0.9, 0], [x, 0.65, 0], 24); await s.shot(id + '_side');
  res[id] = m.anchors.headlights[0].toArray().map((v) => +v.toFixed(2));
  x += 12;
}
window.__harnessResult = { buildMs: +s.buildMs.toFixed(1), res, errors: s.game.errors.length };
window.__harnessDone = true;
