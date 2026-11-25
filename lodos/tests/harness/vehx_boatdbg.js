// Debug: each boat type in open water and next to the quay, full throttle, speed log.
import * as THREE from 'three';
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game, R, run, drive, release, putFoot, closeMenus } = Q;
game.setMode('play'); closeMenus();
game.traffic?.setEnabled?.(false); game.peds?.setEnabled?.(false); game.police?.setEnabled?.(false);
const out = {};
for (const [id, x, z] of [['cektiri', -160, -200], ['cektiri', -216, -183], ['yunus', -216, -183], ['lodos23', -160, -190]]) {
  putFoot(-227, -200, 0); await run(0.2);
  const v = game.vehicles.spawn(id, { position: [x, -0.5, z], yaw: Math.PI });
  game.player.enterVehicle(v, { instant: true });
  drive({ throttle: 1 });
  const log = [];
  for (let i = 0; i < 5; i++) { await run(1); log.push([+v.speed.toFixed(2), +v.position.y.toFixed(2), v.sim.submerged, +v.body.velocity.length().toFixed(2), +v.sim._thr.toFixed(2)]); }
  out[id + '@' + x] = log;
  release(); game.player.exitVehicle({ instant: true }); game.vehicles.despawn(v);
}
R.notes = out;
Q.finish();
