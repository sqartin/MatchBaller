// Dusk / night check: head, tail, brake, reverse, indicator, siren and taxi-sign lamps + fake headlight pools.
//   node tools/harness.mjs tests/harness/vehmodel_night.js --seconds 120
import { showroom } from './vehmodel_common.js';
const s = await showroom({ night: true });
const out = {};
{

  const ids = ['police', 'taxi', 'super', 'pickup'];
  const ms = ids.map((id, i) => s.spawn(id, (i - 1.5) * 5.6, 0, 0));
  const lights = (t, o = {}) => ms.forEach((m) => m.setLights({ head: 1, brake: 1, reverse: 0, indicatorL: 1, indicatorR: 0, siren: true, time: t, ...o }));
  ms.forEach((m) => { m.group.rotation.y = 0.6; });
  lights(0.05); s.look([0, 2.6, 22], [0, 0.6, 2], 30); await s.shot('night_front');
  ms.forEach((m) => { m.group.rotation.y = Math.PI - 0.6; });
  lights(0.3, { reverse: 1 }); s.look([0, 2.6, 22], [0, 0.6, 0], 30); await s.shot('night_rear');
  out.night = 'ok';
}
window.__harnessResult = { ...out, errors: s.game.errors.length };
window.__harnessDone = true;
