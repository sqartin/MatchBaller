// Overview + one street view per district by day, golden hour and night; prints draw calls / triangles per view.
import { setupBuildings } from './building_common.js';
const s = await setupBuildings();
const { game } = s;
const out = [];
const only = new URLSearchParams(location.search).get('only');
s.cam(-380, 230, 620, -100, 0, 60); out.push(await s.shot('aerial_day', 13));
s.cam(-700, 60, 250, -200, 40, 0); out.push(await s.shot('skyline_golden', 19.0));
out.push(await s.shot('skyline_night', 22));
for (const d of ['merkez', 'eski_carsi', 'kordon', 'liman', 'sanayi', 'yamaclar']) {
  s.street(d);
  out.push(await s.shot(d + '_day', 13));
  out.push(await s.shot(d + '_golden', 18.9));
  out.push(await s.shot(d + '_night', 22));
}
s.street('merkez', { style: 'tower', ly: 25 }); out.push(await s.shot('towers_street_day', 15)); out.push(await s.shot('towers_street_night', 21));
const max = out.reduce((m, o) => ({ calls: Math.max(m.calls, o.calls), tris: Math.max(m.tris, o.tris) }), { calls: 0, tris: 0 });
window.__harnessResult = { quality: game.quality.name, stats: s.buildings.stats, max, errors: game.errors.map((e) => String(e.error || e.message || e)).slice(0, 5) };
window.__harnessDone = true;
