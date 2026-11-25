// Istanbul districts: street-level + aerial views by district KEY (old town, Beyoğlu, residential, Levent, Bosphorus shore,
// outskirts), day + night, and per-chunk triangle numbers (near / mid / far). Run with --name building_ist_before|after.
//   Entries: building_ist_all.js (streets + aerials), building_ist_close.js (close-ups per style). cfg: { only: [keys],
//   close: bool, streets: bool, aerial: bool }
import { setupBuildings } from './building_common.js';
import { districtAt } from '../../src/world/layoutCity.js';
export async function run(cfg = {}) {
const s = await setupBuildings();
const { game, layout } = s;
const out = [];
const keyOf = (x, z) => { try { return districtAt(x, z).key; } catch (e) { return '?'; } };

/** Busiest street of a district key (most buildings within 50 m), eye height, looking along it. */
function streetIn(key, opts = {}) {
  let best = null, bs = -1;
  for (const e of layout.edges) {
    if (e.length < 50 || e.kind === 'expressway' || e.kind === 'bridge') continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (keyOf(mx, mz) !== key) continue;
    let n = 0;
    for (const b of layout.buildings) if (Math.abs(b.x - mx) < 50 && Math.abs(b.z - mz) < 50) n += opts.style && b.style === opts.style ? 3 : 1;
    if (n > bs) { bs = n; best = e; }
  }
  if (!best) return null;
  const e = best, t = opts.t ?? 0.2, side = opts.side ?? 0.3, h = opts.h ?? 1.8;
  const px = e.ax + e.dirX * e.length * t - e.dirZ * e.width * side, pz = e.az + e.dirZ * e.length * t + e.dirX * e.width * side;
  s.cam(px, h, pz, px + e.dirX * 40 + (opts.turn || 0) * -e.dirZ * 40, opts.ly ?? 8, pz + e.dirZ * 40 + (opts.turn || 0) * e.dirX * 40);
  return e;
}
function aerialOver(key, height = 90, back = 140) {
  const list = layout.buildings.filter((b) => keyOf(b.x, b.z) === key);
  if (!list.length) return false;
  let cx = 0, cz = 0; for (const b of list) { cx += b.x; cz += b.z; } cx /= list.length; cz /= list.length;
  s.cam(cx - back * 0.6, height, cz + back, cx, 0, cz);
  return true;
}

const VIEWS = cfg.views || [
  ['fatih', { turn: 0.25 }], ['beyoglu', { turn: 0.3 }], ['besiktas', { turn: 0.3 }], ['kadikoy', { turn: 0.3 }],
  ['levent', { style: 'tower', ly: 30 }], ['bebek', { turn: 0.3 }], ['beylerbeyi', { turn: 0.4 }], ['hasanpasa', { turn: 0.3 }], ['uskudar', { turn: 0.3 }],
];
const only = cfg.only || null;
const nightOnly = !!cfg.nightOnly;
if (cfg.streets !== false) for (const [key, o] of VIEWS) {
  if (only && !only.includes(key)) continue;
  if (!streetIn(key, o)) continue;
  if (!nightOnly) out.push(await s.shot(key + '_street_day', 11.5));
  if (!cfg.noNight) out.push(await s.shot(key + '_street_night', 21.8));
}
if (cfg.aerial !== false) {
  for (const key of cfg.aerials || ['fatih', 'beyoglu', 'levent', 'kadikoy', 'hasanpasa']) {
    if (!aerialOver(key)) continue;
    out.push(await s.shot(key + '_aerial_day', 14));
    if (!cfg.noNight && (key === 'beyoglu' || key === 'levent')) out.push(await s.shot(key + '_aerial_night', 22));
  }
}
if (cfg.close) {
  const B = layout.buildings;
  const pickB = (f) => B.find(f);
  const sel = [
    ['apt', pickB((b) => b.style === 'apartment' && b.floors >= 6 && b.district === 'merkez')],
    ['old', pickB((b) => b.style === 'oldtown' && b.floors === 3)],
    ['shop', pickB((b) => b.style === 'shop' && b.floors >= 3)],
    ['villa', pickB((b) => b.style === 'villa' && b.floors >= 2)],
    ['tower', B.filter((b) => b.style === 'tower').sort((a, b2) => b2.height - a.height)[2]],
    ['warehouse', pickB((b) => b.style === 'warehouse' && !b.poi)],
    ['workshop', pickB((b) => b.style === 'workshop' && !b.poi)],
    ['apt_low', pickB((b) => b.style === 'apartment' && b.district === 'sanayi')],
  ];
  for (const [n, b] of sel) {
    if (!b) continue;
    const dist = b.style === 'tower' ? 60 : Math.max(14, b.height * 0.9);
    s.front(b, dist, 1.7, dist * 0.35, b.style === 'tower' ? b.height * 0.4 : b.height * 0.45);
    out.push(await s.shot('close_' + n + '_day', 10.5));
    out.push(await s.shot('close_' + n + '_night', 22));
  }
}
// per-chunk triangle numbers
const per = { near: [], mid: [], far: [] };
for (const c of s.buildings.chunks) for (const k of ['near', 'mid', 'far']) per[k].push(c[k].geometry.index.count / 3);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const chunkTris = Object.fromEntries(Object.entries(per).map(([k, a]) => [k, { total: sum(a), avg: Math.round(sum(a) / Math.max(1, a.length)), max: Math.max(0, ...a) }]));
const max = out.reduce((m, o) => ({ calls: Math.max(m.calls, o.calls), tris: Math.max(m.tris, o.tris) }), { calls: 0, tris: 0 });
window.__harnessResult = { quality: game.quality.name, stats: s.buildings.stats, chunkTris, max, views: out, errors: game.errors.map((e) => String(e.system + ':' + (e.error || e.message || e))).slice(0, 5) };
window.__harnessDone = true;
}
