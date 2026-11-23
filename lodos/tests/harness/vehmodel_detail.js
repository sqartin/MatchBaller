// Close-ups and state checks: wheels + lamps, dusk/night with every lamp on, LOD1 line-up from 80 m, damage 0 / 0.5 / 1.
//   node tools/harness.mjs tests/harness/vehmodel_detail.js --seconds 150            (add ?night via NIGHT below)
import { showroom, IDS, THREE } from './vehmodel_common.js';
const NIGHT = /night/.test(window.__MODE || '') || window.__NIGHT === true;
const s = await showroom({ night: NIGHT });
const out = {};
if (!NIGHT) {
  // --- close-ups
  const a = s.spawn('sport', 0, 0, 0), bm = s.spawn('sedan', 4, 0, 0), c = s.spawn('muscle', -4, 0, 0);
  s.look([3.4, 0.75, 3.6], [0.55, 0.45, 1.3], 30); await s.shot('close_wheel_front');
  s.look([-1.6, 0.9, 5.2], [-2.2, 0.55, 2.2], 34); await s.shot('close_lamps_front');
  s.look([2.2, 1.0, -5.0], [2.0, 0.7, -2.2], 40); await s.shot('close_lamps_rear');
  for (const m of [a, bm, c]) m.group.visible = false;
  // --- damage 0 / 0.5 / 1
  const d = [0, 0.5, 1].map((dmg, i) => { const m = s.spawn('sedan', (i - 1) * 5.4, 0, 0.75, 0x2a5f93); m.setDamage(dmg); m.setLights({ head: 1, brake: 1, time: 0 }); return m; });
  s.look([0, 2.4, 15], [0, 0.6, 0], 30); await s.shot('damage_0_05_1');
  d.forEach((m) => { m.dispose(); });
  // --- LOD1 line-up from 80 m
  const all = IDS.map((id, i) => { const m = s.spawn(id, (i - 5) * 6.2, 0, 0.75); m.setLOD(1); return m; });
  s.look([0, 6, 80], [0, 1, 0], 26); await s.shot('lod1_80m');
  s.look([0, 3, 80], [0, 1, 0], 7); await s.shot('lod1_80m_zoom');
  all.forEach((m) => m.setLOD(0));
  s.look([0, 3, 80], [0, 1, 0], 7); await s.shot('lod0_80m_zoom');
  out.lod = 'ok';
} else {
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
