// Showroom for the rear-engine pair (akbaba_rs / akbaba_turbo): 3/4 front, 3/4 rear, side, top, triangle budgets vs
// the other sports cars, the Turbo's active spoiler raised (driven through setLights), and a night lamp check.
//   node tools/harness.mjs tests/harness/vehmodel_akbaba.js --seconds 400   (night set: vehmodel_akbaba_night.js)
import { showroom, VEHICLE_DEFS, vehicleModelStats } from './vehmodel_common.js';
const night = window.__akbabaNight === true;
const TYPES = ['akbaba_rs', 'akbaba_turbo'];
const s = await showroom({ night });
const res = { stats: {} };
for (const id of ['sport', 'super', ...TYPES]) res.stats[id] = vehicleModelStats(VEHICLE_DEFS[id]);
if (!night) {
  let x = 0;
  for (const id of TYPES) {
    const def = VEHICLE_DEFS[id];
    const m = s.spawn(id, x, 0, 0);
    const L = def.length;
    s.look([x + L * 1.2, 1.4, L * 1.1], [x, 0.55, 0], 30); await s.shot(id + '_f34');
    s.look([x - L * 1.2, 1.6, -L * 1.1], [x, 0.55, 0], 30); await s.shot(id + '_r34');
    s.look([x + L * 2.1, 0.75, 0], [x, 0.62, 0], 24); await s.shot(id + '_side');
    s.look([x + 0.01, L * 2.2, 0], [x, 0.4, 0], 30); await s.shot(id + '_top');
    s.look([x + 0.6, 1.1, L * 1.9], [x, 0.55, 0], 26); await s.shot(id + '_front');
    if (id === 'akbaba_turbo') {
      // drive the group at 200 km/h between setLights calls → spoiler rises
      for (let i = 0; i < 60; i++) { m.group.position.z += 55 / 30; m.setLights({ head: 0, brake: 0, time: i / 30 }); }
      m.group.position.z = 0; m.setLights({ head: 0, time: 2.0 });
      s.look([x - L * 1.2, 1.3, -L * 1.0], [x, 0.7, -1.2], 26); await s.shot(id + '_spoiler_up');
      for (let i = 0; i < 90; i++) m.setLights({ head: 0, time: 2.1 + i / 30 });
      res.spoilerDown = 'ok';
    }
    s.game.scene.remove(m.group); m.dispose();
    res[id] = { head: m.anchors.headlights[0].toArray().map((v) => +v.toFixed(2)), tail: m.anchors.taillights[0].toArray().map((v) => +v.toFixed(2)), exhaust: m.anchors.exhaust.length, seats: m.anchors.seats.map((p) => p.toArray().map((v) => +v.toFixed(2))), headroom: m.anchors.headroom.map((v) => +v.toFixed(2)) };
  }
  // line-up with the other sports cars for scale
  const ids = ['sport', 'akbaba_rs', 'akbaba_turbo', 'super'];
  const ms = ids.map((id, i) => s.spawn(id, (i - 1.5) * 3.0, 0, 0));
  s.look([10, 3.0, 10], [0, 0.5, 0], 34); await s.shot('lineup');
  ms.forEach((m) => { s.game.scene.remove(m.group); m.dispose(); });
} else {
  const ms = TYPES.map((id, i) => s.spawn(id, (i - 0.5) * 4.2, 0, 0));
  const lights = (t, o = {}) => ms.forEach((m) => m.setLights({ head: 1, brake: 1, reverse: 0, indicatorL: 1, indicatorR: 0, time: t, ...o }));
  ms.forEach((m) => { m.group.rotation.y = 0.55; });
  lights(0.05); s.look([0, 2.0, 14], [0, 0.55, 1], 30); await s.shot('night_front');
  ms.forEach((m) => { m.group.rotation.y = Math.PI - 0.55; });
  lights(0.3, { reverse: 1 }); s.look([0, 2.0, 14], [0, 0.55, 0], 30); await s.shot('night_rear');
}
res.calls = s.info();
window.__harnessResult = { ...res, errors: s.game.errors.length, errorList: s.game.errors.slice(0, 3).map(String) };
window.__harnessDone = true;
