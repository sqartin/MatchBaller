// Showroom of the downloaded / new vehicles (Yıldırım EV GLB, Kartal / Serçe bikes, Yunus jet ski, Lodos 23, Çektiri):
// close-ups by day (or night with lamps on: window.__NIGHT), LOD1 view, triangle / draw-call stats per type.
//   node tools/harness.mjs tests/harness/vehx_show.js --seconds 120 --width 1280 --height 720
import { showroom, VEHICLE_DEFS, vehicleModelStats, THREE } from './vehmodel_common.js';
import { loadVehicleAssets } from '../../src/entities/vehicleModelExtra.js';
import { resetVehicleType } from '../../src/entities/vehicleModels.js';
import { createVehicleGlow } from '../../src/fx/vehicleGlow.js';

const night = !!window.__NIGHT || /night/.test(location.search);
const s = await showroom({ night });
const ids = await loadVehicleAssets(s.game);
for (const d of Object.values(VEHICLE_DEFS)) if (d.glb && ids.includes(d.glb)) resetVehicleType(d.id);
const ONLY = (window.__IDS || 'yildirim,kartal,serce,yunus,lodos23,cektiri').split(',');
const COLORS = window.__COLORS || { yildirim: 0xa8201c, kartal: 0xa8201c, serce: 0x2a5f93, yunus: 0xe2601c, lodos23: 0x14284a, cektiri: 0x2a5f93 };
const base = s.info();
const stats = {};
const glow = night ? createVehicleGlow(s.game) : null;
for (const id of ONLY) {
  const def = VEHICLE_DEFS[id];
  const m = s.spawn(id, 0, 0, 0, COLORS[id]);
  if (def.kind === 'boat') m.group.position.y = 0.0;
  const L = def.length, H = def.height;
  if (night) m.setLights({ head: 1, brake: 1, time: 0 });
  // fake vehicle record for the glow pass
  const fake = { alive: true, group: m.group, position: m.group.position, _lod: 0, model: m, _lamp: { head: night ? 1 : 0, brake: night ? 1 : 0, indL: 0, indR: 0 } };
  const d = Math.max(L * 1.15, 3.2);
  s.look([d * 0.75, H * 0.9 + 0.5, d * 0.95], [0, H * 0.45, 0], 34);
  glow?.update([fake], 1, 0);
  const a = s.info();
  await s.shot(`${id}_f34`);
  s.look([-d * 0.8, H * 0.8 + 0.6, -d * 0.9], [0, H * 0.45, 0], 34);
  glow?.update([fake], 1, 0);
  await s.shot(`${id}_r34`);
  if (!night) {
    s.look([d * 1.4, H * 0.55, 0.01], [0, H * 0.45, 0], 30); await s.shot(`${id}_side`);
    if (window.__ENDS) {
      s.look([0.01, H * 0.6, L / 2 + 3.2], [0, H * 0.45, 0], 34); await s.shot(`${id}_front`);
      s.look([0.01, H * 0.7, -L / 2 - 3.2], [0, H * 0.5, 0], 34); await s.shot(`${id}_rear`);
    }
    s.look([0.01, d * 1.6, 0], [0, 0, 0], 34); await s.shot(`${id}_top`);
    m.setLOD(1); s.look([d * 0.75, H * 0.9 + 0.5, d * 0.95], [0, H * 0.45, 0], 34); const f = s.info(); await s.shot(`${id}_lod1`); m.setLOD(0);
    stats[id] = { ...vehicleModelStats(def), calls0: a.calls - base.calls, calls1: f.calls - base.calls, tris0: a.tris - base.tris, tris1: f.tris - base.tris };
  } else stats[id] = { calls: a.calls - base.calls };
  if (!night && (def.kind === 'bike' || def.body === 'jetski')) { m.setRider(true); s.look([d * 0.75, H * 0.9 + 0.5, d * 0.95], [0, H * 0.45, 0], 34); await s.shot(`${id}_rider`); m.setRider(false); }
  m.dispose();
}
window.__harnessResult = { loaded: ids, stats, errors: s.game.errors.map(String) };
window.__harnessDone = true;
void THREE;
