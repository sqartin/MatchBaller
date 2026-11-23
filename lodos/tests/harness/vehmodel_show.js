// Showroom: every vehicle type in front 3/4, rear 3/4, side and top views, plus triangles / draw calls per type per LOD
// and the total build time.   node tools/harness.mjs tests/harness/vehmodel_show.js --seconds 150 --width 1400 --height 420
import { showroom, IDS, VEHICLE_DEFS, vehicleModelStats } from './vehmodel_common.js';
const s = await showroom();
const GROUPS = [['hatch', 'sedan', 'taxi', 'police'], ['sport', 'muscle', 'super', 'suv'], ['pickup', 'van', 'truck']];
const models = {};
s.look([8, 3, 9], [0, 1, 0], 40);
const base = s.info();
const stats = {};
for (const id of IDS) {
  const m = s.spawn(id, 0, 0); models[id] = m;
  s.look([8, 3, 9], [0, 1, 0], 40);
  const a = s.info(); m.setLights({ head: 1, time: 0 }); const n = s.info(); m.setLights({ head: 0, time: 0 });
  m.setLOD(1); const f = s.info(); m.setLOD(0);
  const g = vehicleModelStats(VEHICLE_DEFS[id]);
  stats[id] = { tris0: g.lod0, calls0: a.calls - base.calls, callsNight: n.calls - base.calls, tris1: g.lod1, calls1: f.calls - base.calls };
  m.group.visible = false;
}
const only = (window.__VIEWS || 'f34,r34,side,top').split(',');
for (let gi = 0; gi < GROUPS.length; gi++) {
  const g = GROUPS[gi];
  const gap = gi === 2 ? 7.6 : 5.5, cx = ((g.length - 1) * gap) / 2;
  for (const id of IDS) models[id].group.visible = g.includes(id);
  g.forEach((id, i) => models[id].group.position.set(i * gap, 0, 0));
  const yaw = (a) => g.forEach((id) => { models[id].group.rotation.y = a; });
  const dist = 32, h = gi === 2 ? 3.4 : 2.6, ty = gi === 2 ? 1.25 : 0.62, fov = gi === 2 ? 13 : 11.5;
  if (only.includes('f34')) { yaw(0.7); s.look([cx, h, dist], [cx, ty, 0], fov); await s.shot(`g${gi}_front34`); }
  if (only.includes('r34')) { yaw(Math.PI - 0.7); s.look([cx, h, dist], [cx, ty, 0], fov); await s.shot(`g${gi}_rear34`); }
  if (only.includes('side')) { yaw(Math.PI / 2); s.look([cx, 1.1, dist], [cx, ty + 0.1, 0], fov); await s.shot(`g${gi}_side`); }
  if (only.includes('top')) { yaw(Math.PI / 2); s.look([cx, dist, 0.01], [cx, 0, 0], fov); await s.shot(`g${gi}_top`); }
}
window.__harnessResult = { buildMs: +s.buildMs.toFixed(1), stats, errors: s.game.errors.length };
window.__harnessDone = true;
