// Moody Istanbul building pass: a fixed set of street / close / aerial views (buildings only, flat test ground),
// day / dusk / night. Run: node tools/harness.mjs tests/harness/moody_views.js --mobile --quality potato --seconds 900 --name moody_<tag>_potato
import { setupBuildings } from './building_common.js';
import { districtAt } from '../../src/world/layoutCity.js';
const s = await setupBuildings();
const { game, layout } = s;
const out = [];
const keyOf = (x, z) => { try { return districtAt(x, z).key; } catch (e) { return '?'; } };
function streetIn(key, opts = {}) {
  let best = null, bs = -1;
  for (const e of layout.edges) {
    if (e.length < 50 || e.kind === 'expressway' || e.kind === 'bridge') continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (keyOf(mx, mz) !== key) continue;
    let n = 0; for (const b of layout.buildings) if (Math.abs(b.x - mx) < 50 && Math.abs(b.z - mz) < 50) n++;
    if (n > bs) { bs = n; best = e; }
  }
  if (!best) return null;
  const e = best, t = opts.t ?? 0.2, side = opts.side ?? 0.3, h = opts.h ?? 1.8;
  const px = e.ax + e.dirX * e.length * t - e.dirZ * e.width * side, pz = e.az + e.dirZ * e.length * t + e.dirX * e.width * side;
  s.cam(px, h, pz, px + e.dirX * 40 + (opts.turn || 0) * -e.dirZ * 40, opts.ly ?? 8, pz + e.dirZ * 40 + (opts.turn || 0) * e.dirX * 40);
  return e;
}
const only = (new URLSearchParams(location.search).get('views') || '').split(',').filter(Boolean);
const want = (n) => !only.length || only.some((o) => n.startsWith(o));
const hours = { day: 11.5, dusk: 19.6, night: 22 };
for (const [key, o] of [['beyoglu', { turn: 0.3 }], ['fatih', { turn: 0.25 }], ['kadikoy', { turn: 0.3 }], ['uskudar', { turn: 0.3 }]]) {
  if (!want(key)) continue;
  if (!streetIn(key, o)) continue;
  for (const [hn, h] of Object.entries(hours)) if (key === 'beyoglu' || hn === 'day') out.push(await s.shot(`${key}_street_${hn}`, h));
}
const B = layout.buildings;
const sel = [
  ['apt', B.find((b) => b.style === 'apartment' && b.floors >= 6 && b.district === 'merkez')],
  ['old', B.find((b) => b.style === 'oldtown' && b.floors === 3)],
  ['shop', B.find((b) => b.style === 'shop' && b.floors >= 3)],
  ['villa', B.find((b) => b.style === 'villa' && b.floors >= 2)],
];
for (const [n, b] of sel) {
  if (!b || !want('close')) continue;
  const dist = Math.max(14, b.height * 0.9);
  s.front(b, dist, 1.7, dist * 0.35, b.height * 0.45);
  out.push(await s.shot('close_' + n + '_day', 10.5));
  if (n === 'apt' || n === 'old') out.push(await s.shot('close_' + n + '_night', 22));
}
// Galata Kulesi
const gal = layout.landmarks.find((l) => l.type === 'galata_tower');
if (gal && want('galata')) {
  s.cam(gal.x + 60, 4, gal.z + 70, gal.x, 30, gal.z); out.push(await s.shot('galata_close_day', 15));
  out.push(await s.shot('galata_close_night', 21.5));
  s.cam(gal.x + 420, 60, gal.z + 380, gal.x, 20, gal.z); out.push(await s.shot('galata_far_day', 15));
}
for (const key of ['beyoglu', 'fatih', 'kadikoy']) {
  if (!want('aerial')) continue;
  const list = B.filter((b) => keyOf(b.x, b.z) === key); if (!list.length) continue;
  let cx = 0, cz = 0; for (const b of list) { cx += b.x; cz += b.z; } cx /= list.length; cz /= list.length;
  s.cam(cx - 84, 90, cz + 140, cx, 0, cz);
  out.push(await s.shot(key + '_aerial_day', 14));
  if (key === 'beyoglu') out.push(await s.shot(key + '_aerial_dusk', 19.6));
}
window.__harnessResult = { quality: game.quality.name, stats: { tri: s.buildings.stats.triangles, mid: s.buildings.stats.midTriangles, far: s.buildings.stats.farTriangles, photo: s.buildings.stats.photo }, views: out, errors: game.errors.map((e) => String(e.system + ':' + (e.error || e.message || e))).slice(0, 5) };
window.__harnessDone = true;
