// Belgrad Ormanı additions to the layout (wave 3): the OFF-ROAD PARKURU — a 620 × 620 m relief (heightfield) inside the
// forest with hills, bowls, kicker ramps, a whoops section and a muddy stream crossing —, its trailhead car park
// (parked SUVs / pickups, signs) and the forest walking trails / picnic clearings. Pure, deterministic data + queries.
//
// The relief is DEFINED ON A GRID (OFFROAD.step = 4 m): heights are sampled from an analytic function at the grid
// vertices and every query interpolates the two triangles of a cell exactly like the render mesh (terrainOffroad.js)
// and the physics heightfield (cannon-es Heightfield, same diagonal: (i, j) → (i + 1, j + 1)). So layout.heightAt,
// the visible ground and the colliders agree to the millimetre. The relief blends to y = 0 within EDGE m of the rect.
//
// API
//   OFFROAD { name, x0, z0, x1, z1, step, nx, nz (vertices per axis), cx, cz, edge }
//   TRAILHEAD { x, z, w, d, yaw }   the dirt car park east of the relief (flat, y = 0), entered by the 'Parkur Yolu'
//   FOREST_TRAILS [[x, z]...]       walking trails (2.4 m dirt strips, trees keep clear); FOREST_CLEARINGS [{ x, z, r }]
//   createRelief() → relief {
//     meta (JSON-able: name, bounds, step, nx, nz, minY, maxY, track (loop polyline), stream (polyline), ramps, signs,
//           trailhead), heights Float32Array (nx·nz, row-major j·nx + i, j along +z), surf Uint8Array (0 grass, 1 dirt,
//           2 rock, 3 mud), inside(x, z), heightAt(x, z) (0 outside), surfaceAt(x, z) → 'dirt'|'grass'|null (outside),
//           trackDist(x, z), streamDist(x, z), slopeAt(x, z) }
//   SURF = { grass 0, dirt 1, rock 2, mud 3 }
import { distSqToSeg } from './layoutGeom.js';

export const OFFROAD = Object.freeze({ name: 'Off-Road Parkuru', x0: -3260, z0: -2360, x1: -2640, z1: -1740, step: 4, nx: 156, nz: 156, cx: -2950, cz: -2050, edge: 46 });
export const TRAILHEAD = Object.freeze({ x: -2612, z: -1960, w: 44, d: 60, yaw: 0 });
export const SURF = Object.freeze({ grass: 0, dirt: 1, rock: 2, mud: 3 });

// park-local coordinates (u, v) = (x − cx, z − cz)
const TRACK = [[300, 90], [230, 80], [160, 20], [150, -60], [180, -200], [60, -255], [-80, -225], [-200, -250], [-255, -120], [-235, 30], [-250, 180],
  [-120, 250], [0, 205], [90, 240], [205, 185], [255, 120], [230, 80]];
const CROSS = [[150, -60], [40, -50], [-60, -20], [-140, 5], [-235, 30]];
const HILLS = [[-150, -150, 13, 44], [-245, -60, 8, 34], [0, 215, 7.5, 30], [190, -130, 10, 38], [95, 120, 6, 40], [-150, 120, 5.5, 46], [230, -260, 6, 36]];
const BOWLS = [[40, -125, -3, 28], [-60, 120, -2.6, 30], [120, 30, -1.8, 24]];
// kicker ramps: centre (u, v), heading (yaw of travel), height, run-up length, landing length, half width
const RAMPS = [[-10, -240, 0, 2.3, 13, 6, 6], [-185, 215, 0, 2.1, 12, 6, 6], [-100, -8, 0, 1.8, 11, 5, 5.5]];
const BUMPS = [...HILLS, ...BOWLS];
const WHOOPS = { a: [150, -60], b: [180, -200], s0: 18, s1: 120, amp: 0.55, wave: 16, half: 9 };
const STREAM = { depth: 1.5, r: 6, u0: -40, amp: 50, k: 0.011, ph: 0.5 };

export const FOREST_TRAILS = Object.freeze([
  // Bent yolu: from the trailhead south-east through the forest between the park and Bahçeköy Yolu
  [[-2596, -1992], [-2560, -2110], [-2470, -2245], [-2380, -2330], [-2320, -2240], [-2330, -2110], [-2395, -2010], [-2440, -1905], [-2420, -1780], [-2330, -1700]],
  // west of the park: round the relief, back to the Bent loop north of it
  [[-2470, -2245], [-2560, -2400], [-2700, -2430], [-2900, -2450], [-3150, -2440], [-3330, -2380], [-3440, -2250], [-3500, -2050], [-3430, -1860], [-3300, -1700]],
  // Belgrad Ormanı east block (between Bahçeköy Yolu and Kilyos / Bahçeköy Caddesi)
  [[-2135, -1720], [-1960, -1790], [-1800, -1700], [-1620, -1790], [-1460, -1950], [-1590, -2075], [-1840, -2040], [-1990, -1950], [-2160, -1990]],
]);
export const FOREST_CLEARINGS = Object.freeze([{ x: -2440, z: -2205, r: 20 }, { x: -3470, z: -2000, r: 18 }, { x: -1720, z: -1745, r: 20 }, { x: -1620, z: -2050, r: 15 }]);

const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
function polyDist2(u, v, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) { const d = distSqToSeg(u, v, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]); if (d < best) best = d; }
  return best;
}
function nearPoly(u, v, pts, d2) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (u < Math.min(a[0], b[0]) - 8 || u > Math.max(a[0], b[0]) + 8 || v < Math.min(a[1], b[1]) - 8 || v > Math.max(a[1], b[1]) + 8) continue;
    if (distSqToSeg(u, v, a[0], a[1], b[0], b[1]) < d2) return true;
  }
  return false;
}
const streamU = (v) => STREAM.u0 + STREAM.amp * Math.sin(v * STREAM.k + STREAM.ph);
/** Horizontal distance (approx.) from (u, v) to the stream centre line. */
function streamD(u, v) {
  const du = u - streamU(v), slope = STREAM.amp * STREAM.k * Math.cos(v * STREAM.k + STREAM.ph);
  return Math.abs(du) / Math.sqrt(1 + slope * slope);
}

/** Analytic relief in park coordinates (before the edge blend). */
function rawHeight(u, v) {
  let h = 2.0 * Math.sin(u * 0.021 + 0.4) * Math.cos(v * 0.017 - 0.3) + 1.2 * Math.sin((u + v) * 0.031 + 1.1) + 0.7 * Math.sin(u * 0.052 - v * 0.045 + 2.3);
  for (let i = 0; i < BUMPS.length; i++) { const q = BUMPS[i], du = u - q[0], dv = v - q[1], d2 = (du * du + dv * dv) / (q[3] * q[3]); if (d2 < 9) h += q[2] * Math.exp(-d2); }
  for (let i = 0; i < RAMPS.length; i++) {
    const q = RAMPS[i], H = q[3], up = q[4], down = q[5], hw = q[6];
    const fx = Math.sin(q[2]), fz = Math.cos(q[2]), du = u - q[0], dv = v - q[1], s = du * fx + dv * fz, l = Math.abs(du * fz - dv * fx);
    if (s < -up || s > down || l > hw + 3) continue;
    const prof = s < 0 ? (s + up) / up : 1 - s / down;
    h += H * prof * (1 - sm((l - hw) / 3));
  }
  {
    const W = WHOOPS, ax = W.b[0] - W.a[0], az = W.b[1] - W.a[1], L = Math.hypot(ax, az), dx = ax / L, dz = az / L;
    const s = (u - W.a[0]) * dx + (v - W.a[1]) * dz, l = Math.abs((u - W.a[0]) * dz - (v - W.a[1]) * dx);
    if (s > W.s0 && s < W.s1 && l < W.half + 4) h += W.amp * Math.sin(((s - W.s0) / W.wave) * Math.PI * 2) * (1 - sm((l - W.half) / 4)) * sm((s - W.s0) / 10) * sm((W.s1 - s) / 10);
  }
  const sd = streamD(u, v);
  if (sd < STREAM.r * 3) h -= STREAM.depth * Math.exp(-(sd / STREAM.r) * (sd / STREAM.r)) * sm((290 - Math.abs(v)) / 40);
  return h;
}

export function createRelief() {
  const O = OFFROAD, N = O.nx, S = O.step;
  const heights = new Float32Array(N * O.nz), surf = new Uint8Array(N * O.nz);
  const blend = (x, z) => sm(Math.min(x - O.x0, O.x1 - x, z - O.z0, O.z1 - z) / O.edge);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < O.nz; j++) for (let i = 0; i < N; i++) {
    const x = O.x0 + i * S, z = O.z0 + j * S;
    // lifted, with a soft floor above y = 0: the city's sea plane (y = −0.5) must never show through a dip, and the
    // sea-bed collider floor (y = −4) stays far below
    let r = rawHeight(x - O.cx, z - O.cz) + 2.6;
    if (r < 0.6) r = 0.6 * Math.exp((r - 0.6) / 0.6);
    const h = Math.round(r * blend(x, z) * 1000) / 1000;
    heights[j * N + i] = h; if (h < minY) minY = h; if (h > maxY) maxY = h;
  }
  const H = (i, j) => heights[(j < 0 ? 0 : j >= O.nz ? O.nz - 1 : j) * N + (i < 0 ? 0 : i >= N ? N - 1 : i)];
  for (let j = 0; j < O.nz; j++) for (let i = 0; i < N; i++) {
    const x = O.x0 + i * S, z = O.z0 + j * S, u = x - O.cx, v = z - O.cz;
    const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * S), gz = (H(i, j + 1) - H(i, j - 1)) / (2 * S), slope = Math.hypot(gx, gz);
    const sd = streamD(u, v);
    const patch = Math.sin(u * 0.09 + Math.sin(v * 0.05) * 2) * Math.sin(v * 0.083 + 1.7) > 0.55;
    const inner = Math.min(x - O.x0, O.x1 - x, z - O.z0, O.z1 - z) > 14;
    let t = SURF.grass;
    if (inner && sd < 6.5 && Math.abs(v) < 280) t = SURF.mud;
    else if (slope > 0.29) t = SURF.rock;
    else if ((inner && patch) || nearPoly(u, v, TRACK, 49) || nearPoly(u, v, CROSS, 49)) t = SURF.dirt;
    surf[j * N + i] = t;
  }
  const inside = (x, z) => x > O.x0 && x < O.x1 && z > O.z0 && z < O.z1;
  /** Exact surface height (same triangles as the mesh / heightfield). */
  function heightAt(x, z) {
    if (!(x > O.x0 && x < O.x1 && z > O.z0 && z < O.z1)) return 0;
    const fx0 = (x - O.x0) / S, fz0 = (z - O.z0) / S;
    let i = Math.floor(fx0), j = Math.floor(fz0);
    if (i > N - 2) i = N - 2; if (j > O.nz - 2) j = O.nz - 2;
    const fx = fx0 - i, fz = fz0 - j, k = j * N + i;
    const h00 = heights[k], h10 = heights[k + 1], h01 = heights[k + N], h11 = heights[k + N + 1];
    return fx < fz ? h00 + (h11 - h01) * fx + (h01 - h00) * fz : h00 + (h10 - h00) * fx + (h11 - h10) * fz;
  }
  function surfAt(x, z) {
    const i = Math.round((x - O.x0) / S), j = Math.round((z - O.z0) / S);
    return surf[(j < 0 ? 0 : j >= O.nz ? O.nz - 1 : j) * N + (i < 0 ? 0 : i >= N ? N - 1 : i)];
  }
  const surfaceAt = (x, z) => (inside(x, z) ? (surfAt(x, z) === SURF.grass ? 'grass' : 'dirt') : null);
  const trackDist = (x, z) => Math.sqrt(Math.min(polyDist2(x - O.cx, z - O.cz, TRACK), polyDist2(x - O.cx, z - O.cz, CROSS)));
  const streamDist = (x, z) => streamD(x - O.cx, z - O.cz);
  function slopeAt(x, z) { const e = 2; return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e); }
  const w = (pts) => pts.map(([u, v]) => [Math.round((u + O.cx) * 100) / 100, Math.round((v + O.cz) * 100) / 100]);
  const streamPts = []; for (let v = -285; v <= 285; v += 10) streamPts.push([streamU(v), v]);
  const T = TRAILHEAD;
  const meta = {
    name: O.name, x0: O.x0, z0: O.z0, x1: O.x1, z1: O.z1, step: S, nx: N, nz: O.nz, minY: Math.round(minY * 100) / 100, maxY: Math.round(maxY * 100) / 100,
    track: w(TRACK), cross: w(CROSS), stream: w(streamPts), ramps: RAMPS.map(([u, v, yaw, h]) => ({ x: u + O.cx, z: v + O.cz, yaw, height: h })),
    trailhead: { x: T.x, z: T.z, w: T.w, d: T.d, yaw: T.yaw, entry: { x: O.x1 + 6, z: O.cz + 90 } },
    // "OFF-ROAD PARKURU" signs (yaw = the side the text faces)
    signs: [{ x: -2205, z: -1909, yaw: Math.PI / 2, main: true }, { x: T.x + T.w / 2 + 3, z: T.z + T.d / 2 - 6, yaw: Math.PI / 2 }, { x: O.x1 + 4, z: O.cz + 80, yaw: Math.PI / 2 }],
  };
  return { meta, heights, surf, inside, heightAt, surfaceAt, surfAt, trackDist, streamDist, slopeAt, stream: { u: streamU, depth: STREAM.depth } };
}
