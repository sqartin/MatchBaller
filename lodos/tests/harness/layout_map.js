// 2D plan of the generated city: roads by kind, buildings by district / height, water, beach, areas, landmarks, POIs,
// signals, parking, one A* route and one pedestrian path. Whole-city shot + a zoomed crop per district.
//   node tools/harness.mjs tests/harness/layout_map.js --width 1600 --height 1400 --seconds 60 --shots 0
import { generateLayout, layoutHash } from '../../src/world/layout.js';
import { createNav } from '../../src/world/nav.js';
import { rectCorners } from '../../src/world/layoutGeom.js';

const layout = generateLayout();
const nav = createNav(layout);
const W = window.innerWidth, H = window.innerHeight;
const canvas = document.createElement('canvas');
canvas.width = W; canvas.height = H;
canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
document.body.appendChild(canvas);
const g = canvas.getContext('2d');

const ROAD = { expressway: '#e8a33a', avenue: '#f4f0e6', boulevard: '#fff6d8', street: '#d9d6cc', alley: '#b9b4a6', bridge: '#c9b28a', service: '#a9adb0' };
const DISTRICT = { merkez: [96, 132, 190], eski_carsi: [196, 98, 70], kordon: [238, 190, 110], liman: [120, 130, 140], sanayi: [150, 128, 104], yamaclar: [232, 226, 210] };
const AREA = { runway: '#2b2d30', taxiway: '#3a3c40', apron: '#8d8f93', airfield: '#7fae62', helipad: '#c9c9c9', motor_pool: '#55595f', firing_range: '#a0805a', parade_ground: '#bdb7a8', military: '#6b7a4a', beach: '#ecd9a0', promenade: '#d8cdb8', island: '#7da35e', quay: '#b6b2a8', container_yard: '#7d8791', parking: '#5a6068', truck_park: '#5a6068', plaza: '#d6c7a8', park: '#6fa558', stadium: '#b9b9a4', scrapyard: '#8a6e4f', tank_farm: '#93805f', garden: '#86b06a', woods: '#4f7d3a' };

function draw(view, title) {
  const scale = Math.min(W / (view.maxX - view.minX), H / (view.maxZ - view.minZ));
  const ox = (W - (view.maxX - view.minX) * scale) * 0.5 - view.minX * scale, oz = (H - (view.maxZ - view.minZ) * scale) * 0.5 - view.minZ * scale;
  const X = (x) => x * scale + ox, Z = (z) => z * scale + oz;
  const poly = (pts, fill, stroke) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1])))); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.stroke(); } };
  const detail = scale > 1.6;
  g.setTransform(1, 0, 0, 1, 0, 0); g.lineCap = 'round'; g.lineJoin = 'round';
  g.fillStyle = '#39424a'; g.fillRect(0, 0, W, H);
  // land by district (coarse raster), then water
  const step = detail ? 6 : 10;
  for (let z = view.minZ; z < view.maxZ; z += step) for (let x = view.minX; x < view.maxX; x += step) {
    const s = layout.surfaceAt(x + step / 2, z + step / 2);
    g.fillStyle = s === 'water' ? (layout.waterDepthAt(x + step / 2, z + step / 2) > 2 ? '#2f6f93' : '#4f9bb8') : s === 'sand' ? '#ecd9a0' : s === 'grass' ? '#93b27a' : s === 'dirt' ? '#a8977c' : s === 'asphalt' ? '#7d8188' : '#c9c4b8';
    g.fillRect(X(x), Z(z), step * scale + 1, step * scale + 1);
  }
  const BIG = { airfield: 0, military: 0, woods: 1 };
  for (const a of layout.areas.slice().sort((p, q) => (BIG[p.type] ?? 2) - (BIG[q.type] ?? 2))) {
    const c = AREA[a.type] || '#f0f';
    if (a.shape === 'rect') poly(rectCorners(a), c, '#00000030');
    else if (a.shape === 'circle') { g.beginPath(); g.arc(X(a.x), Z(a.z), a.radius * scale, 0, 7); g.fillStyle = c; g.fill(); }
    else poly(a.points, c + 'cc');
  }
  for (const d of layout.decks) poly(rectCorners(d), '#b08d5e', '#5d4630');
  // sidewalks, then carriageways
  for (const e of layout.edges) if (e.sidewalk > 0) { g.strokeStyle = '#a7a39a'; g.lineWidth = (e.width + e.sidewalk * 2) * scale; g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); }
  for (const e of layout.edges) { g.strokeStyle = '#3a3d42'; g.lineWidth = Math.max(1, e.width * scale); g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); }
  for (const e of layout.edges) {
    g.strokeStyle = ROAD[e.kind]; g.lineWidth = Math.max(0.6, (detail ? 0.5 : 2.2) * scale * (e.kind === 'expressway' ? 1.6 : 1)); g.setLineDash(e.oneWay ? [4, 4] : []);
    g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke();
  }
  g.setLineDash([]);
  if (detail) {
    for (const p of layout.parkingSpots) { g.save(); g.translate(X(p.x), Z(p.z)); g.rotate(-p.yaw); g.fillStyle = p.kind === 'lot' ? '#9fc0e8' : '#c6d8f0'; g.fillRect(-1 * scale, -2.5 * scale, 2 * scale, 5 * scale); g.restore(); }
    g.lineWidth = 1;
    for (const e of layout.walk.edges) { g.strokeStyle = e.kind === 'crossing' ? '#ffffff' : e.kind === 'sidewalk' ? '#ff7bd5' : '#ffd24a'; g.beginPath(); g.moveTo(X(e.ax), Z(e.az)); g.lineTo(X(e.bx), Z(e.bz)); g.stroke(); }
  }
  for (const b of layout.buildings) {
    const c = DISTRICT[b.district], k = 0.55 + Math.min(1, b.height / 110) * 0.6;
    poly(rectCorners(b), `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`, b.poi ? '#ff2a2a' : '#00000066');
    if (detail) { g.strokeStyle = '#000'; g.beginPath(); g.moveTo(X(b.x), Z(b.z)); g.lineTo(X(b.x + Math.sin(b.yaw) * b.d * 0.5), Z(b.z + Math.cos(b.yaw) * b.d * 0.5)); g.stroke(); }
  }
  for (const n of layout.nodes) {
    if (n.signal) { g.fillStyle = '#34e06b'; g.beginPath(); g.arc(X(n.x), Z(n.z), Math.max(2.5, 2.2 * scale), 0, 7); g.fill(); }
    else if (n.kind === 'end') { g.fillStyle = n.end === 'tunnel' ? '#000' : '#ff6a00'; g.fillRect(X(n.x) - 4, Z(n.z) - 4, 8, 8); }
  }
  for (const l of layout.landmarks) { g.strokeStyle = '#fff'; g.fillStyle = '#b3123c'; g.lineWidth = 1.5; g.beginPath(); g.arc(X(l.x), Z(l.z), Math.max(3, l.radius * scale * (l.type === 'stadium' ? 0.6 : 1)), 0, 7); g.fill(); g.stroke(); }
  // sample routes
  const route = nav.findPath(layout.poi('ferry_pier'), layout.poi('baron_villa'));
  g.strokeStyle = '#00e5ff'; g.lineWidth = 3; g.beginPath(); route.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); g.stroke();
  const walk = layout.poi('clock_square') && layout.poi('hospital') ? nav.walkPath(layout.poi('clock_square'), layout.poi('hospital')) : [];
  g.strokeStyle = '#ff00c8'; g.lineWidth = 3; g.setLineDash([6, 5]); g.beginPath(); walk.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); g.stroke(); g.setLineDash([]);
  // labels
  g.font = `600 ${detail ? 13 : 11}px sans-serif`; g.textBaseline = 'middle';
  for (const p of layout.pois) {
    const pk = p.type === 'package', race = p.type === 'race';
    g.fillStyle = pk ? '#ffe600' : race ? '#ff7a00' : '#ff2a2a'; g.strokeStyle = '#000'; g.lineWidth = 1;
    g.beginPath(); g.arc(X(p.x), Z(p.z), pk ? 3.5 : 5, 0, 7); g.fill(); g.stroke();
    if (!pk || detail) {
      g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(X(p.x), Z(p.z)); g.lineTo(X(p.x) + Math.sin(p.yaw) * 12, Z(p.z) + Math.cos(p.yaw) * 12); g.stroke();
      g.lineWidth = 3; g.strokeStyle = '#000'; g.strokeText(p.name, X(p.x) + 7, Z(p.z) - 8); g.fillStyle = '#fff'; g.fillText(p.name, X(p.x) + 7, Z(p.z) - 8);
    }
  }
  if (detail) {
    g.font = '500 11px sans-serif'; const seen = new Set();
    for (const e of layout.edges) {
      if (e.length < 60 || seen.has(e.name + Math.round(e.ax / 300) + Math.round(e.az / 300))) continue; seen.add(e.name + Math.round(e.ax / 300) + Math.round(e.az / 300));
      g.lineWidth = 3; g.strokeStyle = '#000'; g.fillStyle = '#ffe9a8';
      g.strokeText(e.name, X((e.ax + e.bx) / 2) + 4, Z((e.az + e.bz) / 2)); g.fillText(e.name, X((e.ax + e.bx) / 2) + 4, Z((e.az + e.bz) / 2));
    }
  }
  g.font = '700 20px sans-serif'; g.lineWidth = 4; g.strokeStyle = '#000'; g.fillStyle = '#fff';
  g.strokeText(title, 14, 20); g.fillText(title, 14, 20);
  return { route: Math.round(nav.pathLength(route)), walk: Math.round(nav.pathLength(walk)) };
}

const B0 = layout.bounds;
const only = (window.__MAP_VIEWS || new URLSearchParams(location.search).get('views') || '').split(',').filter(Boolean);
const ALL = {
  city: { minX: B0.minX - 10, maxX: B0.maxX + 10, minZ: B0.minZ - 10, maxZ: B0.maxZ + 10 },
  core: { minX: -1450, maxX: 1400, minZ: -1400, maxZ: 1100 },
  west: { minX: -3810, maxX: -1200, minZ: -1410, maxZ: 760 },
  east: { minX: 1150, maxX: 3360, minZ: -1410, maxZ: 1000 },
  airport: { minX: -3800, maxX: -2050, minZ: 40, maxZ: 700 },
  military: { minX: 2380, maxX: 3350, minZ: -1200, maxZ: -500 },
  kagithane: { minX: -2460, maxX: -1240, minZ: -1200, maxZ: -420 },
  umraniye_atasehir: { minX: 1180, maxX: 2460, minZ: -420, maxZ: 760 },
  peninsula_yenikapi: { minX: -1450, maxX: -100, minZ: 100, maxZ: 1100 },
  beylerbeyi_uskudar: { minX: 120, maxX: 1400, minZ: -800, maxZ: 180 },
  port_kadikoy_moda: { minX: 220, maxX: 1100, minZ: 150, maxZ: 800 },
  north_avrupa: { minX: -3810, maxX: 0, minZ: -3600, maxZ: -1300 },
  north_anadolu: { minX: -100, maxX: 3360, minZ: -3600, maxZ: -1300 },
  buyukdere: { minX: -1300, maxX: -300, minZ: -3350, maxZ: -2200 },
  south: { minX: 1200, maxX: 3360, minZ: 800, maxZ: 3200 },
};
const VIEWS = only.length ? Object.fromEntries(only.map((k) => [k, ALL[k]])) : ALL;
let lengths = null;
for (const [name, view] of Object.entries(VIEWS)) {
  lengths = draw(view, `İstanbul — ${name}`);
  await window.__shot(name);
}
window.__harnessResult = { stats: layout.stats, warnings: layout.warnings, hash: layoutHash(layout), sampleRouteM: lengths.route, sampleWalkM: lengths.walk };
window.__harnessDone = true;
