// Building variety pass: one close 3/4 view per new massing / roof / ground-floor type (day), a night street with café
// spill light + a crane, and the variety counts.   node tools/harness.mjs tests/harness/building_var_close.js --seconds 900
import { setupBuildings } from './building_common.js';
const s = await setupBuildings();
const { game, layout, buildings } = s;
const out = [];
const P = (b) => buildings.plan(b) || {};
const find = (f, skip = 0) => layout.buildings.filter((b) => { const p = P(b); return p.v && f(b, p.v, p); })[skip];
const shot = async (label, b, dist, h, side, hour = 11.5) => {
  if (!b) return;
  const e = P(b).eb || b;
  s.front(b, dist ?? Math.max(16, e.height * 0.8), h ?? Math.max(8, e.height * 0.7), side ?? (e.w * 0.6 + 10), e.height * 0.4);
  out.push(Object.assign(await s.shot(label, hour), { id: b.id, v: P(b).v, floors: e.floors }));
};
await shot('L_apartment', find((b, v) => v.mass === 'L' && b.style === 'apartment'));
await shot('split_infill', find((b, v) => v.mass === 'split'), undefined, 4, 6);
await shot('corner_round', find((b, v) => v.mass === 'corner' && v.round && b.style !== 'apartment'));
await shot('corner_chamfer', find((b, v) => v.mass === 'corner' && !v.round && b.style === 'apartment'), undefined, 3);
await shot('site_crane', find((b, v) => v.mass === 'site'), 45, 18, 20);
await shot('court_office', find((b, v) => v.mass === 'court'), 40, 45, 30);
await shot('mansard', find((b, v) => v.mass === 'rect' && v.roof === 'mansard' && b.style === 'apartment'));
await shot('setback2', find((b, v) => v.mass === 'rect' && v.setback === 2 && b.style === 'apartment'));
await shot('cafe', find((b, v) => v.mass === 'rect' && v.gf === 'cafe' && b.style === 'apartment'), 12, 2, 4);
await shot('mosaic_white', find((b, v, p) => v.mass === 'rect' && (v.clad === 'mosaic' || v.clad === 'ceramic') && b.style === 'apartment'), 18, 3);
await shot('ext_roof', find((b, v) => v.mass === 'rect' && v.roof === 'ext' && b.style === 'apartment'), 25, 30, 10);
await shot('atasehir_white', find((b, v, p) => p.zone === 'atasehir' && b.style === 'apartment'), 30, 35, 10);
await shot('cafe_night', find((b, v) => v.mass === 'rect' && v.gf === 'cafe' && b.style === 'apartment', 1), 12, 2, 4, 21.5);
await shot('site_night', find((b, v) => v.mass === 'site'), 60, 10, 20, 21.5);
window.__harnessResult = { stats: buildings.stats, views: out.map((o) => ({ label: o.label, id: o.id, floors: o.floors, mass: o.v && o.v.mass, roof: o.v && o.v.roof, gf: o.v && o.v.gf, clad: o.v && o.v.clad, tris: o.tris })), errors: game.errors.map((e) => String(e.system + ':' + (e.error || e.message || e))).slice(0, 5) };
window.__harnessDone = true;
