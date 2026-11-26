// Minimap helper: nautical "chart" renderer of the city (shared by the radar's offscreen chart and the full map's
// vector mode), the palette, and the cached icon sprites for blips and static points of interest.
//   readColors(root) → theme colours resolved from the CSS tokens (with fallbacks)
//   drawCity(ctx, data, decks, px, detail)      ctx transform must already map world metres (x, z) → pixels;
//                                               px = metres per device pixel (keeps thin roads visible)
//   buildChart(data, decks, scale) → { canvas, scale, x0, z0, w, h }      pre-rendered once (world metres → chart px)
//   sprite(kind, color) → 48 px canvas (cached)   kinds: BLIP types, 'poi:<glyph>', 'north', 'player'
//   BLIP_TYPES, POI_STYLE / POI_ORDER (legacy square POI glyphs; the maps now use minimapIcons.js badges)
export const SPRITE = 48;

export const PAL = {
  sea: '#0c1a26', seaGlow: 'rgba(120, 160, 190, 0.06)', coast: 'rgba(236, 229, 216, 0.28)',
  land: '#1b1e22', building: 'rgba(236, 229, 216, 0.10)', deck: '#4b4f55',
  park: '#1f2f25', beach: '#4a4536', promenade: '#2b2e33', plaza: '#2b2e33', yard: '#25282d', stadium: '#24342a',
  casing: '#0a0c0f',
  roadMinor: '#4f5359', roadStreet: '#7a7d82', roadMajor: '#b2b0aa', roadExpress: '#d8c49a',
  landmark: '#e2a640', ink: '#07080b',
};

const AREA_COLOR = {
  beach: PAL.beach, promenade: PAL.promenade, plaza: PAL.plaza, park: PAL.park, garden: PAL.park, woods: PAL.park, stadium: PAL.stadium,
  quay: PAL.yard, container_yard: PAL.yard, truck_park: PAL.yard, parking: PAL.yard, scrapyard: PAL.yard, tank_farm: PAL.yard,
};
// draw order + colour + minimum width in device pixels
const ROAD_PASSES = [
  ['alley', PAL.roadMinor, 0.7], ['service', PAL.roadMinor, 0.8], ['street', PAL.roadStreet, 1.0], ['bridge', PAL.roadStreet, 1.0],
  ['avenue', PAL.roadMajor, 1.5], ['boulevard', PAL.roadMajor, 1.6], ['expressway', PAL.roadExpress, 2.0],
];

export function readColors(root) {
  const c = { sun: '#e2a640', sea: '#3fc9bb', coral: '#e0464b', money: '#8fd07f', police: '#4d8dff', text: '#ece5d8', muted: '#9a958c', ink: '#07080b', health: '#6cc27d' };
  try {
    const cs = root ? getComputedStyle(root) : null;
    if (cs) for (const k in c) { const v = cs.getPropertyValue('--' + k).trim(); if (v) c[k] = v; }
  } catch (e) { /* fallbacks stay */ }
  c.mission = '#f3d28a'; c.vehicle = '#b9a6ff'; c.pickup = '#e79bbf';
  return c;
}

export const BLIP_TYPES = ['objective', 'enemy', 'friend', 'vehicle', 'mission', 'shop', 'police', 'pickup', 'safehouse'];
/** Colour key (in readColors) per blip type. */
export const BLIP_COLOR = { objective: 'sun', enemy: 'coral', friend: 'health', vehicle: 'vehicle', mission: 'mission', shop: 'text', police: 'police', pickup: 'pickup', safehouse: 'money' };
/** Draw priority (higher = on top). */
export const BLIP_RANK = { pickup: 0, shop: 1, vehicle: 2, safehouse: 3, police: 4, friend: 5, enemy: 6, mission: 7, objective: 8 };

export const POI_STYLE = {
  safehouse: { glyph: 'house', color: 'money', label: 'Güvenli ev' },
  garage: { glyph: 'wrench', color: 'sun', label: 'Tamirhane' },
  respray: { glyph: 'drop', color: 'pickup', label: 'Oto boya' },
  shop: { glyph: 'cross', color: 'text', label: 'Silah bayii' },
  hospital: { glyph: 'plus', color: 'coral', label: 'Hastane' },
  police: { glyph: 'shield', color: 'police', label: 'Emniyet' },
  workshop: { glyph: 'anchor', color: 'sea', label: 'Marina' },
  start: { glyph: 'ferry', color: 'text', label: 'Vapur iskelesi' },
  race: { glyph: 'flag', color: 'mission', label: 'Yarış' },
};
export const POI_ORDER = ['safehouse', 'garage', 'respray', 'shop', 'hospital', 'police', 'workshop', 'start', 'race'];

// ---------------------------------------------------------------------------------------------------------- city
function tracePoly(ctx, pts) {
  if (!pts || pts.length < 3) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
/** Oriented rect: w along local X = (cos yaw, −sin yaw), d along local Z = (sin yaw, cos yaw). */
function traceRect(ctx, x, z, w, d, yaw) {
  const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0), hw = w * 0.5, hd = d * 0.5;
  const ux = c * hw, uz = -s * hw, vx = s * hd, vz = c * hd;
  ctx.moveTo(x - ux - vx, z - uz - vz);
  ctx.lineTo(x + ux - vx, z + uz - vz);
  ctx.lineTo(x + ux + vx, z + uz + vz);
  ctx.lineTo(x - ux + vx, z - uz + vz);
  ctx.closePath();
}
const ok = (v) => typeof v === 'number' && v === v;

export function drawCity(ctx, data, decks, px, detail) {
  const g = drawCitySteps(ctx, data, decks, px, detail);
  while (!g.next().done) { /* drain */ }
}

/** drawCity as a generator: yields between batches so the chart can be built across frames (perf, wave 3). */
export function* drawCitySteps(ctx, data, decks, px, detail) {
  const b = data.bounds;
  if (!b) return;
  const water = Array.isArray(data.water) ? data.water : [];
  const islands = Array.isArray(data.islands) ? data.islands : [];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // land, sea, shallow-water glow along every shore
  ctx.fillStyle = PAL.land;
  ctx.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
  ctx.beginPath();
  for (const p of water) tracePoly(ctx, p);
  ctx.fillStyle = PAL.sea;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  for (const p of water) tracePoly(ctx, p);
  for (const p of islands) tracePoly(ctx, p);
  ctx.strokeStyle = PAL.seaGlow;
  ctx.lineWidth = 90; ctx.stroke();
  ctx.lineWidth = 36; ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  for (const p of islands) tracePoly(ctx, p);
  ctx.fillStyle = PAL.land;
  ctx.fill();

  // surface areas
  const areas = Array.isArray(data.areas) ? data.areas : [];
  let nAreas = 0;
  yield;
  for (const a of areas) {
    const col = AREA_COLOR[a.type];
    if (!col) continue;
    ctx.beginPath();
    if (a.shape === 'poly') tracePoly(ctx, a.points);
    else if (a.shape === 'circle' && ok(a.radius)) ctx.arc(a.x, a.z, a.radius, 0, Math.PI * 2);
    else if (ok(a.w) && ok(a.d)) traceRect(ctx, a.x, a.z, a.w, a.d, a.yaw);
    ctx.fillStyle = col;
    ctx.fill();
    if ((++nAreas & 15) === 0) yield;
  }
  yield;

  // coast line
  ctx.beginPath();
  for (const p of water) tracePoly(ctx, p);
  for (const p of islands) tracePoly(ctx, p);
  ctx.strokeStyle = PAL.coast;
  ctx.lineWidth = Math.max(1.6, 1.1 * px);
  ctx.stroke();

  // piers, jetties, the causeway
  if (Array.isArray(decks) && decks.length) {
    ctx.beginPath();
    for (const d of decks) if (ok(d.x) && ok(d.w)) traceRect(ctx, d.x, d.z, Math.max(d.w, 2.2 * px), Math.max(d.d, 2.2 * px), d.yaw);
    ctx.fillStyle = PAL.deck;
    ctx.fill();
  }

  // building footprints (subtle)
  if (detail && Array.isArray(data.blocks)) {
    // batches of 250 footprints (a fill each; same opaque colour, so batching does not change the pixels; one batch is
    // ≈ 15 ms of path work on a weak phone — 1500 made 90 ms long tasks right after the start)
    const bl = data.blocks;
    ctx.fillStyle = PAL.building;
    for (let i0 = 0; i0 < bl.length; i0 += 250) {
      ctx.beginPath();
      const i1 = Math.min(bl.length, i0 + 250);
      for (let i = i0; i < i1; i++) { const k = bl[i]; traceRect(ctx, k.x, k.z, k.w, k.d, k.yaw); }
      ctx.fill();
      yield;
    }
  }

  // roads: one dark casing pass, then one stroke per (kind, width) group
  const roads = Array.isArray(data.roads) ? data.roads : [];
  ctx.lineCap = 'round';
  ctx.strokeStyle = PAL.casing;
  strokeRoads(ctx, roads, null, 1, px * 1.6 + 1.5, px * 2.2);
  yield;
  for (const pass of ROAD_PASSES) {
    ctx.strokeStyle = pass[1];
    strokeRoads(ctx, roads, pass[0], 0.78, 0, pass[2] * px);
    yield;
  }

  // landmarks: amber diamonds, the lighthouse gets a ring
  const lms = Array.isArray(data.landmarks) ? data.landmarks : [];
  const r = Math.max(5, 2.6 * px);
  ctx.fillStyle = PAL.landmark;
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = Math.max(1.2, 0.8 * px);
  for (const l of lms) {
    if (l.type === 'billboard' || l.type === 'gate' || l.type === 'oil_tank' || l.type === 'crane') continue;
    ctx.beginPath();
    ctx.moveTo(l.x, l.z - r); ctx.lineTo(l.x + r, l.z); ctx.lineTo(l.x, l.z + r); ctx.lineTo(l.x - r, l.z); ctx.closePath();
    ctx.fill(); ctx.stroke();
    if (l.type === 'lighthouse') {
      ctx.save();
      ctx.beginPath(); ctx.arc(l.x, l.z, r * 2.3, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(226, 166, 64, 0.55)'; ctx.stroke();
      ctx.restore();
    }
  }
}

function strokeRoads(ctx, roads, kind, mul, add, min) {
  // roads come in few distinct widths: batch each width into one path
  let done = 0, guard = 0;
  let cur = -1;
  while (done < roads.length && guard++ < 24) {
    let next = Infinity;
    ctx.beginPath();
    let any = false;
    for (const r of roads) {
      if (kind && r.kind !== kind) continue;
      const w = r.width;
      if (w <= cur) continue;
      if (next === Infinity || w < next) {
        if (w < next) { next = w; ctx.beginPath(); any = false; }
      }
      if (w === next) { ctx.moveTo(r.ax, r.az); ctx.lineTo(r.bx, r.bz); any = true; }
    }
    if (!any || next === Infinity) break;
    ctx.lineWidth = Math.max(next * mul + add, min);
    ctx.stroke();
    cur = next;
    done++;
  }
}

export function buildChart(data, decks, scale) {
  const job = buildChartJob(data, decks, scale);
  while (!job.step(1e9)) { /* drain */ }
  return job.chart;
}

/**
 * Time-sliced chart build (perf, wave 3: the city chart is 0.5 s of canvas work on a desktop at boot, seconds on a
 * phone). job.step(ms) works for about `ms` milliseconds and returns true once done; job.chart is the finished chart.
 */
export function buildChartJob(data, decks, scale) {
  const b = data.bounds;
  const w = Math.max(2, Math.ceil((b.maxX - b.minX) * scale)), h = Math.max(2, Math.ceil((b.maxZ - b.minZ) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.setTransform(scale, 0, 0, scale, -b.minX * scale, -b.minZ * scale);
  const gen = drawCitySteps(ctx, data, decks, 1 / scale, true);
  const job = {
    chart: { canvas, scale, x0: b.minX, z0: b.minZ, w, h },
    done: false,
    step(ms) {
      if (job.done) return true;
      const t0 = performance.now();
      do { if (gen.next().done) { job.done = true; return true; } } while (performance.now() - t0 < ms);
      return false;
    },
  };
  return job;
}

// ---------------------------------------------------------------------------------------------------------- sprites
const sprites = new Map();
const INK = 'rgba(4, 12, 20, 0.92)';

function shape(ctx, kind) {
  // unit space: centre 0,0, extent about ±1
  ctx.beginPath();
  switch (kind) {
    case 'objective': ctx.arc(0, 0, 0.86, 0, Math.PI * 2); break;
    case 'friend': ctx.arc(0, 0, 0.7, 0, Math.PI * 2); break;
    case 'enemy': ctx.moveTo(-0.86, -0.7); ctx.lineTo(0.86, -0.7); ctx.lineTo(0, 0.86); ctx.closePath(); break;
    case 'mission': ctx.moveTo(0, -0.95); ctx.lineTo(0.95, 0); ctx.lineTo(0, 0.95); ctx.lineTo(-0.95, 0); ctx.closePath(); break;
    case 'vehicle': ctx.roundRect(-0.52, -0.9, 1.04, 1.8, 0.3); break;
    case 'shop': ctx.roundRect(-0.76, -0.76, 1.52, 1.52, 0.2); break;
    case 'pickup':
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, r = i % 2 ? 0.34 : 0.9; if (i) ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r); else ctx.moveTo(0, -r); }
      ctx.closePath(); break;
    case 'safehouse': case 'house':
      ctx.moveTo(0, -0.92); ctx.lineTo(0.94, -0.1); ctx.lineTo(0.66, -0.1); ctx.lineTo(0.66, 0.82); ctx.lineTo(-0.66, 0.82); ctx.lineTo(-0.66, -0.1); ctx.lineTo(-0.94, -0.1); ctx.closePath(); break;
    case 'police': case 'shield':
      ctx.moveTo(0, -0.92); ctx.lineTo(0.8, -0.62); ctx.lineTo(0.8, 0.05); ctx.quadraticCurveTo(0.7, 0.66, 0, 0.94); ctx.quadraticCurveTo(-0.7, 0.66, -0.8, 0.05); ctx.lineTo(-0.8, -0.62); ctx.closePath(); break;
    case 'drop': ctx.moveTo(0, -0.92); ctx.bezierCurveTo(0.2, -0.4, 0.74, 0, 0.74, 0.34); ctx.arc(0, 0.3, 0.74, 0.05, Math.PI - 0.05); ctx.bezierCurveTo(-0.74, 0, -0.2, -0.4, 0, -0.92); break;
    case 'plus': ctx.rect(-0.28, -0.84, 0.56, 1.68); ctx.rect(-0.84, -0.28, 1.68, 0.56); break;
    case 'ferry': ctx.moveTo(-0.95, 0.1); ctx.lineTo(0.95, 0.1); ctx.lineTo(0.62, 0.74); ctx.lineTo(-0.62, 0.74); ctx.closePath(); ctx.rect(-0.5, -0.42, 1.0, 0.4); ctx.rect(-0.1, -0.86, 0.34, 0.36); break;
    case 'flag': ctx.rect(-0.7, -0.9, 0.2, 1.8); ctx.moveTo(-0.5, -0.86); ctx.lineTo(0.82, -0.5); ctx.lineTo(-0.5, 0.02); ctx.closePath(); break;
    default: ctx.arc(0, 0, 0.7, 0, Math.PI * 2);
  }
}

function strokeGlyph(ctx, kind, color) {
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 0.3;
  ctx.beginPath();
  if (kind === 'wrench') {
    ctx.moveTo(-0.66, 0.66); ctx.lineTo(0.18, -0.18);
    ctx.stroke();
    ctx.beginPath(); ctx.lineWidth = 0.28; ctx.arc(0.42, -0.42, 0.36, Math.PI * 0.05, Math.PI * 1.45);
  } else if (kind === 'cross') {
    ctx.lineWidth = 0.22; ctx.arc(0, 0, 0.56, 0, Math.PI * 2);
    ctx.moveTo(0, -0.95); ctx.lineTo(0, -0.3); ctx.moveTo(0, 0.95); ctx.lineTo(0, 0.3);
    ctx.moveTo(-0.95, 0); ctx.lineTo(-0.3, 0); ctx.moveTo(0.95, 0); ctx.lineTo(0.3, 0);
  } else if (kind === 'anchor') {
    ctx.lineWidth = 0.24; ctx.arc(0, -0.66, 0.2, 0, Math.PI * 2);
    ctx.moveTo(0, -0.46); ctx.lineTo(0, 0.82); ctx.moveTo(-0.42, -0.14); ctx.lineTo(0.42, -0.14);
    ctx.moveTo(-0.74, 0.2); ctx.quadraticCurveTo(-0.6, 0.82, 0, 0.82); ctx.quadraticCurveTo(0.6, 0.82, 0.74, 0.2);
  }
  ctx.stroke();
}

function makeSprite(kind, color) {
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE;
  const ctx = c.getContext('2d');
  const u = SPRITE / 2;
  ctx.translate(u, u);
  if (kind === 'player') {
    ctx.scale(u * 0.8, u * 0.8);
    ctx.beginPath(); ctx.moveTo(0, -1); ctx.lineTo(0.78, 0.86); ctx.lineTo(0, 0.42); ctx.lineTo(-0.78, 0.86); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineWidth = 0.36; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = color; ctx.fill();
    return c;
  }
  if (kind === 'north') {
    ctx.scale(u * 0.84, u * 0.84);
    ctx.beginPath(); ctx.arc(0, 0, 0.92, 0, Math.PI * 2); ctx.fillStyle = INK; ctx.fill();
    ctx.lineWidth = 0.1; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = color; ctx.font = `700 1.3px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('K', 0, 0.08);
    return c;
  }
  if (kind.startsWith('poi:')) {
    const g = kind.slice(4);
    ctx.scale(u * 0.9, u * 0.9);
    ctx.beginPath(); ctx.roundRect(-0.94, -0.94, 1.88, 1.88, 0.42);
    ctx.fillStyle = INK; ctx.fill();
    ctx.lineWidth = 0.13; ctx.strokeStyle = color; ctx.stroke();
    ctx.scale(0.62, 0.62);
    if (g === 'wrench' || g === 'cross' || g === 'anchor') strokeGlyph(ctx, g, color);
    else { shape(ctx, g); ctx.fillStyle = color; ctx.fill(); }
    return c;
  }
  // blip: solid shape, dark outline, small dark core mark for the mission-critical ones
  ctx.scale(u * 0.74, u * 0.74);
  shape(ctx, kind);
  ctx.lineJoin = 'round'; ctx.lineWidth = 0.42; ctx.strokeStyle = INK; ctx.stroke();
  ctx.fillStyle = color; ctx.fill();
  ctx.fillStyle = INK;
  if (kind === 'objective') { ctx.beginPath(); ctx.arc(0, 0, 0.34, 0, Math.PI * 2); ctx.fill(); }
  else if (kind === 'mission') { ctx.beginPath(); ctx.rect(-0.11, -0.52, 0.22, 0.6); ctx.rect(-0.11, 0.24, 0.22, 0.22); ctx.fill(); }
  else if (kind === 'vehicle') { ctx.beginPath(); ctx.rect(-0.32, -0.5, 0.64, 0.34); ctx.fill(); }
  else if (kind === 'shop') { ctx.beginPath(); ctx.lineWidth = 0.2; ctx.arc(0, -0.1, 0.34, Math.PI, 0); ctx.stroke(); }
  else if (kind === 'safehouse') { ctx.beginPath(); ctx.rect(-0.17, 0.26, 0.34, 0.56); ctx.fill(); }
  else if (kind === 'police') { ctx.beginPath(); ctx.arc(0, -0.05, 0.26, 0, Math.PI * 2); ctx.fill(); }
  return c;
}

export function sprite(kind, color) {
  const key = kind + '|' + color;
  let s = sprites.get(key);
  if (!s) {
    if (sprites.size > 96) sprites.clear();
    s = makeSprite(kind, color);
    sprites.set(key, s);
  }
  return s;
}
