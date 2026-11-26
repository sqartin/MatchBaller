// Job vehicles showroom: 'ambulans' (Hamal pack + ambulance livery) and 'itfaiye' (procedural truck, fire livery).
//   node tools/harness.mjs tests/harness/jobs_vehicles.js --seconds 120 --width 1280 --height 720
import { showroom, VEHICLE_DEFS } from './vehmodel_common.js';
import { loadVehicleAssets } from '../../src/entities/vehicleModelExtra.js';
import { resetVehicleType } from '../../src/entities/vehicleModels.js';

const s = await showroom({});
const ids = await loadVehicleAssets(s.game);
for (const d of Object.values(VEHICLE_DEFS)) if (d.glb && ids.includes(d.glb)) resetVehicleType(d.id);
for (const id of ['ambulans', 'itfaiye']) {
  const def = VEHICLE_DEFS[id];
  const m = s.spawn(id, 0, 0, 0, id === 'ambulans' ? 0xf3f4f2 : 0xb3121a);
  m.setLights({ siren: true, time: 0.1 });
  const L = def.length, H = def.height, d = Math.max(L * 1.15, 3.2);
  s.look([d * 0.75, H * 0.9 + 0.5, d * 0.95], [0, H * 0.45, 0], 34); await s.shot(`${id}_f34`);
  s.look([-d * 1.1, H * 0.6 + 0.6, -d * 0.3], [0, H * 0.45, 0], 34); await s.shot(`${id}_r34`);
  if (m.group.parent) m.group.parent.remove(m.group);
}
window.__harnessResult = { ok: true };
window.__harnessDone = true;
