// "No empty city": an occupancy raster of the generated city (roads + sidewalks, junction discs, the shore strip,
// areas, landmarks, decks, buildings) and a greedy vacant-rectangle finder; fillVacant turns every vacant lot of the
// paved districts AND of the outskirts into content that suits its district and position (recipes in
// layoutFillKinds.js: buildings, neighbourhood mosques, wind turbines, kind-tagged areas) and adds roadside billboards
// and power-line pylons. Used only by world/layout.js.
//
// Filled areas are ordinary layout.areas entries (shape 'rect', reserved: true) with `fill: true` and a `kind` (see
// layoutFillKinds.js) so consumers can treat them lightly (propPlace dresses them by kind, the walk graph skips them).
import { distSqToSeg, pointInPoly, round2 } from './layoutGeom.js';
import { offshore } from './layoutCoast.js';
import { createRecipes, createRoadIndex, frontOf } from './layoutFillKinds.js';

const CELL = 4;

/** Occupancy raster over the bounds: 1 = taken. */
export function createOccupancy(bounds) {
  const x0 = bounds.minX, z0 = bounds.minZ;
  const nx = Math.ceil((bounds.maxX - x0) / CELL), nz = Math.ceil((bounds.maxZ - z0) / CELL);
  const g = new Uint8Array(nx * nz);
  const cx = (i) => x0 + (i + 0.5) * CELL, cz = (j) => z0 + (j + 0.5) * CELL;
  const span = (a, b, n, o) => [Math.max(0, Math.floor((a - o) / CELL)), Math.min(n - 1, Math.floor((b - o) / CELL))];
  const occ = {
    nx, nz, x0, z0, cell: CELL, g, cx, cz,
    /** Mark every cell whose centre passes test(x, z) inside the box. */
    markBox(ax, az, bx, bz, test) {
      const [i0, i1] = span(ax, bx, nx, x0), [j0, j1] = span(az, bz, nz, z0);
      for (let j = j0; j <= j1; j++) { const z = cz(j); for (let i = i0; i <= i1; i++) { const k = j * nx + i; if (!g[k] && test(cx(i), z)) g[k] = 1; } }
    },
    markSeg(ax, az, bx, bz, half) {
      const h = half + CELL * 0.5, h2 = h * h;
      occ.markBox(Math.min(ax, bx) - h, Math.min(az, bz) - h, Math.max(ax, bx) + h, Math.max(az, bz) + h, (x, z) => distSqToSeg(x, z, ax, az, bx, bz) <= h2);
    },
    markCircle(x, z, r) { const r2 = (r + CELL * 0.5) ** 2; occ.markBox(x - r - CELL, z - r - CELL, x + r + CELL, z + r + CELL, (px, pz) => (px - x) ** 2 + (pz - z) ** 2 <= r2); },
    markRect(rc, grow) {
      const R = Math.hypot(rc.w, rc.d) * 0.5 + grow + CELL, c = Math.cos(rc.yaw || 0), s = Math.sin(rc.yaw || 0);
      const hw = rc.w * 0.5 + grow + CELL * 0.5, hd = rc.d * 0.5 + grow + CELL * 0.5;
      const [i0, i1] = span(rc.x - R, rc.x + R, nx, x0), [j0, j1] = span(rc.z - R, rc.z + R, nz, z0);
      for (let j = j0; j <= j1; j++) {
        const dz = cz(j) - rc.z;
        for (let i = i0; i <= i1; i++) { const dx = cx(i) - rc.x; if (Math.abs(dx * c - dz * s) <= hw && Math.abs(dx * s + dz * c) <= hd) g[j * nx + i] = 1; }
      }
    },
    markPoly(points) {
      let ax = Infinity, az = Infinity, bx = -Infinity, bz = -Infinity;
      for (const [x, z] of points) { ax = Math.min(ax, x); az = Math.min(az, z); bx = Math.max(bx, x); bz = Math.max(bz, z); }
      occ.markBox(ax - CELL, az - CELL, bx + CELL, bz + CELL, (x, z) => pointInPoly(x, z, points));
    },
    markArea(a, grow = 1) {
      if (a.shape === 'rect') occ.markRect(a, grow);
      else if (a.shape === 'circle') occ.markCircle(a.x, a.z, a.radius + grow);
      else if (a.points) occ.markPoly(a.points);
    },
  };
  return occ;
}

/** Marks everything that is not vacant land. shoreClear(x, z) = metres kept free inland of the waterline. */
export function markCity(occ, { edges, nodes, areas, landmarks, decks, buildings, shoreClear, margin = 12 }) {
  const { nx, nz, g, cx, cz } = occ;
  // the shore strip and the sea: coarse 8 × 8 cell blocks, refined near the waterline
  const B = 8, S = B * CELL;
  for (let bj = 0; bj < nz; bj += B) for (let bi = 0; bi < nx; bi += B) {
    const mx = cx(bi) + S * 0.5 - CELL * 0.5, mz = cz(bj) + S * 0.5 - CELL * 0.5, u = offshore(mx, mz);
    if (u < -(60 + S)) continue;
    const all = u > S;
    // band blocks: 4 × 4 cell sub-blocks first (offshore is ~1-Lipschitz; half diagonal 11.3 m, shoreClear 5 … 50 m)
    for (let sj = bj; sj < Math.min(nz, bj + B); sj += 4) for (let si = bi; si < Math.min(nx, bi + B); si += 4) {
      const su = all ? 1e9 : offshore(cx(si) + CELL * 1.5, cz(sj) + CELL * 1.5);
      if (su < -70) continue;
      const full = su > 8;
      for (let j = sj; j < Math.min(nz, sj + 4); j++) for (let i = si; i < Math.min(nx, si + 4); i++) {
        if (full) { g[j * nx + i] = 1; continue; }
        const x = cx(i), z = cz(j);
        if (offshore(x, z) > -shoreClear(x, z) - 2) g[j * nx + i] = 1;
      }
    }
  }
  // map margin
  const mc = Math.ceil(margin / CELL);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (i < mc || j < mc || i >= nx - mc || j >= nz - mc) g[j * nx + i] = 1;
  for (const e of edges) occ.markSeg(e.ax, e.az, e.bx, e.bz, e.width * 0.5 + e.sidewalk + (e.kind === 'expressway' ? 6 : 1.5));
  for (const n of nodes) { let r = 0; for (const id of n.edges) r = Math.max(r, edges[id].width * 0.5 + edges[id].sidewalk + 1.5); occ.markCircle(n.x, n.z, r); }
  for (const a of areas) occ.markArea(a, 1);
  for (const l of landmarks) occ.markCircle(l.x, l.z, l.radius + 2);
  for (const d of decks) occ.markRect(d, 2);
  for (const b of buildings) occ.markRect(b, 2.5);
}

/**
 * Greedy vacant-rectangle finder: scans the raster row by row and takes, at the first free cell of every vacant
 * region, the largest axis-aligned rectangle (≥ minSide, ≤ maxSide, aspect ≤ 3) — then marks it and goes on.
 * minSideAt(x, z) → minimum side (m) at that place (or 0 = leave vacant). Returns [{ x, z, w, d }] in metres.
 */
export function findVacant(occ, minSideAt, maxSide = 120) {
  const { nx, nz, g, cx, cz } = occ;
  const maxC = Math.floor(maxSide / CELL);
  const run = new Uint16Array(nx * nz);
  const rowRuns = (j, from, start) => {               // run lengths of row j, recomputed from column `from` leftwards
    let r = from + 1 < nx ? run[j * nx + from + 1] : 0;
    for (let i = from; i >= 0; i--) {
      const k = j * nx + i;
      if (g[k]) { run[k] = 0; r = 0; if (i < start) break; } else { r = Math.min(r + 1, 65535); run[k] = r; }
    }
  };
  for (let j = 0; j < nz; j++) rowRuns(j, nx - 1, 0);
  const out = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (g[k]) continue;
      const minS = minSideAt(cx(i), cz(j));
      if (!minS) continue;
      const minC = Math.ceil(minS / CELL);
      if (run[k] < minC) { i += Math.max(0, run[k] - 1); continue; }
      let w = Math.min(run[k], maxC), best = 0, bw = 0, bh = 0;
      for (let h = 1; h <= maxC && j + h - 1 < nz; h++) {
        const r = run[(j + h - 1) * nx + i];
        if (g[(j + h - 1) * nx + i]) break;
        w = Math.min(w, r);
        if (w < minC) break;
        if (h >= minC) {
          const ww = Math.min(w, h * 3), hh = Math.min(h, ww * 3), a = ww * hh;
          if (a > best) { best = a; bw = ww; bh = hh; }
        }
      }
      if (!best) continue;
      for (let jj = j; jj < j + bh; jj++) { for (let ii = i; ii < i + bw; ii++) g[jj * nx + ii] = 1; rowRuns(jj, i + bw - 1, i); }
      out.push({ x: occ.x0 + (i + bw / 2) * CELL, z: occ.z0 + (j + bh / 2) * CELL, w: bw * CELL, d: bh * CELL });
      i += bw - 1;
    }
  }
  return out;
}

export const FILL_MIN = { merkez: 16, eski_carsi: 14, kordon: 20, sanayi: 20, liman: 24, yamaclar: 0 };
// wave 3b ("İstanbul havası"): the vacant lots are packed with mahalle rows; new buildings ≤ FILL_CAP × the generated ones
// (far shells ~12 triangles each, near / mid meshes streamed per 200 m chunk, HLOD-merged: draw calls do not grow)
const FILL_CAP = 3.8;
const OUTSKIRTS_MIN = 22;
// power lines over the outskirts: [[x, z] …] polylines, a pylon every ~230 m where the ground is free
const PYLON_LINES = [
  [[-3760, -1292], [-1520, -1292]],                                   // Kemerburgaz, north of the Kuzey Otoyolu
  [[1480, -1292], [3320, -1292]],                                     // Çekmeköy
  [[2200, -1430], [2200, -3150]],                                     // through Polonezköy to the Black Sea
];

/**
 * Fills the vacant land (wave 3: "boş arazi kalmasın"): roadside billboards along the expressways and power-line pylons
 * first, then every vacant lot of the paved districts (min side FILL_MIN) and of the outskirts (yamaçlar, min side 34 m,
 * up to 160 m) gets a district / position recipe (layoutFillKinds.js): buildings, small mosques, wind turbines and
 * areas with a `kind`. New buildings ≤ 24 % of the city's. Pushes onto areas / buildings / landmarks; returns the number
 * of areas added.
 */
export function fillVacant({ occ, areas, buildings, landmarks, edges, districtAt, rng }) {
  const roads = createRoadIndex(edges);
  const cap = Math.round(buildings.length * FILL_CAP);
  const c = { areas, buildings, landmarks, districtAt, rng, roads, cap: 0, used: 0, n: 0, mosques: 30, mosqueNames: 0, turbines: 12, quarries: 3, pace: () => 1e9 };
  const recipes = createRecipes(c);
  roadside({ occ, edges, landmarks, districtAt });
  pylons({ occ, landmarks });
  const pass = (lots, cap1, fn) => {
    rng.shuffle(lots);
    c.cap = c.used + cap1; const u0 = c.used;
    lots.forEach((r0, i) => {
      c.pace = () => u0 + cap1 * (i + 1) / lots.length + 12;
      const r = { x0: r0.x - r0.w / 2 + 1, x1: r0.x + r0.w / 2 - 1, z0: r0.z - r0.d / 2 + 1, z1: r0.z + r0.d / 2 - 1 };
      const d = districtAt(r0.x, r0.z), [f, front] = frontOf(r, roads);
      fn(r, f, d, front);
    });
  };
  pass(findVacant(occ, (x, z) => FILL_MIN[districtAt(x, z).id] || 0), Math.round(cap * 0.84), recipes.urban);
  pass(findVacant(occ, (x, z) => (districtAt(x, z).id === 'yamaclar' ? OUTSKIRTS_MIN : 0), 160), cap - c.used, recipes.outskirts);
  return c.n;
}

/** Free (vacant) cells within radius r of (x, z)? */
function isFree(occ, x, z, r) {
  const { nx, nz, g, cell, x0, z0 } = occ;
  const i0 = Math.floor((x - r - x0) / cell), i1 = Math.floor((x + r - x0) / cell), j0 = Math.floor((z - r - z0) / cell), j1 = Math.floor((z + r - z0) / cell);
  if (i0 < 0 || j0 < 0 || i1 >= nx || j1 >= nz) return false;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (g[j * nx + i]) return false;
  return true;
}

/** Roadside billboards along the at-grade expressways (≤ 24, every ~420 m, alternating sides, facing the road). */
function roadside({ occ, edges, landmarks, districtAt }) {
  let n = 0, k = landmarks.filter((l) => l.type === 'billboard').length, acc = 200;
  for (const e of edges) {
    if (e.kind !== 'expressway' || e.ya > 0 || e.yb > 0 || n >= 24) continue;
    const rx = -e.dirZ, rz = e.dirX, off = e.width * 0.5 + e.sidewalk + 18;
    for (let s = 40; s < e.length - 40 && n < 24; s += 20) {
      if ((acc += 20) < 420) continue;
      const side = (n + k) % 2 ? 1 : -1;
      const x = e.ax + e.dirX * s + rx * side * off, z = e.az + e.dirZ * s + rz * side * off;
      if (districtAt(x, z).id === 'eski_carsi' || offshore(x, z) > -40 || !isFree(occ, x, z, 5)) continue;
      landmarks.push({ id: `billboard_${++k}`, type: 'billboard', name: 'Reklam Panosu', x: round2(x), z: round2(z), yaw: Math.round(Math.atan2(-side * rx, -side * rz) * 1000) / 1000, size: 14, radius: 3 });
      occ.markCircle(x, z, 6); n++; acc = 0;
    }
  }
}

/** Power-line pylons (landmark type 'pylon', line / index) on free ground along PYLON_LINES. */
function pylons({ occ, landmarks }) {
  let id = 0;
  PYLON_LINES.forEach((pts, line) => {
    let index = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let s = 0; s <= len; s += 230) {
        for (const o of [0, 15, -15, 30, -30, 45, -45]) {
          const t = Math.max(0, Math.min(len, s + o)), x = ax + dx * t, z = az + dz * t;
          if (!isFree(occ, x, z, 8)) continue;
          landmarks.push({ id: `pylon_${++id}`, type: 'pylon', name: 'Enerji Hattı Direği', x: round2(x), z: round2(z), yaw: Math.round(Math.atan2(dx, dz) * 1000) / 1000, size: 30, radius: 4, line, index: index++ });
          occ.markCircle(x, z, 8);
          break;
        }
      }
    }
  });
}
