// Scratch entry for investigating one scenario step by step (edit freely while tuning).
import { bootRig, buildStations, run, setControls, reset, r2 } from './vehphys_lib.js';
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';
const rig = await bootRig(); buildStations(rig);
const { game } = rig;
const out = {};
for (const id of (new URLSearchParams(location.search).get('types') || 'sport,police,hatch').split(',')) {
  const def = VEHICLE_DEFS[id];
  const v = game.vehicles.spawn(id, { position: [0, 0, 0] });
  reset(game, v, 600, 240);
  v.body.velocity.set(0, 0, def.topSpeed / 3.6);
  const log = [];
  let hits = 0; const off = game.events.on('vehicle:collision', (e) => { if (e.vehicle === v || true) { hits++; log.push(`  hit s${r2(e.speed, 1)} n${r2(e.normal.x, 1)},${r2(e.normal.y, 1)},${r2(e.normal.z, 1)} static${e.other.type === 2}`); } });
  run(game, 1.6, (t) => { setControls(v, 1); const b = v.body; const f = b.position.z + def.length / 2 - v.handling.comZ; if (f > 290 && log.length < 60) log.push(`t${r2(t)} front${r2(f)} y${r2(b.position.y)} vz${r2(b.velocity.z, 1)} vy${r2(b.velocity.y, 1)} wx${r2(b.angularVelocity.x, 1)} ccd${v.sim._ccd} hp${v.health | 0}`); });
  off();
  out[id] = log;
  game.vehicles.despawn(v);
}
window.__harnessResult = out;
window.__harnessDone = true;
