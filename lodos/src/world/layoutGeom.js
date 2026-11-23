// Geometry helpers shared by the layout generator (world/layout*.js) and navigation (world/nav.js).
// Pure functions on plain numbers / arrays; no three.js, no DOM.
//
// Rect convention (buildings, rect areas, decks): centre (x, z), size w (local X) × d (local Z), rotation yaw about Y
// (yaw 0 → local +Z faces world +Z). World axes of a rect: localX = (cos yaw, −sin yaw), localZ = (sin yaw, cos yaw).

/** Squared distance from point to segment; also usable for the projection parameter via segParam(). */
export function distSqToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = ax + dx * t - px, ez = az + dz * t - pz;
  return ex * ex + ez * ez;
}

/** Clamped projection parameter (0..1) of a point on a segment. */
export function segParam(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Even-odd point in polygon; poly = [[x, z], ...]. */
export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Point inside an oriented rect { x, z, w, d, yaw } grown by `grow` metres. */
export function pointInRect(px, pz, r, grow = 0) {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  const dx = px - r.x, dz = pz - r.z;
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.abs(lx) <= r.w * 0.5 + grow && Math.abs(lz) <= r.d * 0.5 + grow;
}

/** Corner points [[x, z] × 4] of an oriented rect (counter-clockwise in the x/z plane). */
export function rectCorners(r, grow = 0) {
  const c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  const hw = r.w * 0.5 + grow, hd = r.d * 0.5 + grow;
  const out = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const lx = sx * hw, lz = sz * hd;
    out.push([r.x + lx * c + lz * s, r.z - lx * s + lz * c]);
  }
  return out;
}

/**
 * Separating-axis overlap test for two oriented boxes given as centre, unit axis (ux, uz) of the local X side and half extents.
 * `gap` > 0 demands that much clearance; touching boxes (gap 0) do not overlap.
 */
export function obbOverlap(ax, az, aux, auz, ahx, ahz, bx, bz, bux, buz, bhx, bhz, gap = 0) {
  const dx = bx - ax, dz = bz - az;
  const c = Math.abs(aux * bux + auz * buz), s = Math.abs(aux * buz - auz * bux);
  const eps = 1e-6 - gap;
  // axes of A: (aux, auz) and (−auz, aux)
  if (Math.abs(dx * aux + dz * auz) >= ahx + bhx * c + bhz * s + eps) return false;
  if (Math.abs(-dx * auz + dz * aux) >= ahz + bhx * s + bhz * c + eps) return false;
  // axes of B
  if (Math.abs(dx * bux + dz * buz) >= bhx + ahx * c + ahz * s + eps) return false;
  if (Math.abs(-dx * buz + dz * bux) >= bhz + ahx * s + ahz * c + eps) return false;
  return true;
}

/** Circle against oriented box (centre, unit axis of local X, half extents). */
export function circleObbOverlap(cx, cz, r, bx, bz, bux, buz, bhx, bhz) {
  const dx = cx - bx, dz = cz - bz;
  const lx = Math.abs(dx * bux + dz * buz) - bhx, lz = Math.abs(-dx * buz + dz * bux) - bhz;
  const ox = lx > 0 ? lx : 0, oz = lz > 0 ? lz : 0;
  return ox * ox + oz * oz < r * r;
}

/** Convex polygon against oriented box (SAT). poly = [[x, z], ...]. */
export function polyObbOverlap(poly, bx, bz, bux, buz, bhx, bhz) {
  // box axes
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const dx = poly[i][0] - bx, dz = poly[i][1] - bz;
    const u = dx * bux + dz * buz, v = -dx * buz + dz * bux;
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  if (minU >= bhx || maxU <= -bhx || minV >= bhz || maxV <= -bhz) return false;
  // polygon edge normals
  const cxs = [bx + bux * bhx - buz * bhz, bx + bux * bhx + buz * bhz, bx - bux * bhx + buz * bhz, bx - bux * bhx - buz * bhz];
  const czs = [bz + buz * bhx + bux * bhz, bz + buz * bhx - bux * bhz, bz - buz * bhx - bux * bhz, bz - buz * bhx + bux * bhz];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const nx = poly[i][1] - poly[j][1], nz = poly[j][0] - poly[i][0];
    let pMin = Infinity, pMax = -Infinity, bMin = Infinity, bMax = -Infinity;
    for (let k = 0; k < poly.length; k++) { const p = poly[k][0] * nx + poly[k][1] * nz; if (p < pMin) pMin = p; if (p > pMax) pMax = p; }
    for (let k = 0; k < 4; k++) { const p = cxs[k] * nx + czs[k] * nz; if (p < bMin) bMin = p; if (p > bMax) bMax = p; }
    if (bMin >= pMax || bMax <= pMin) return false;
  }
  return true;
}

/**
 * Intersection of segments A(a→b) and B(c→d) with an end tolerance of `tol` metres (so T-junctions that
 * stop a hair short still register). Returns null or { t, u } clamped to 0..1.
 */
export function segIntersect(ax, az, bx, bz, cx, cz, dx, dz, tol) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  const lr = Math.hypot(rx, rz), ls = Math.hypot(sx, sz);
  if (Math.abs(den) < 1e-9 * lr * ls + 1e-12 || Math.abs(den) / (lr * ls) < 0.05) return null; // parallel or nearly so
  const qx = cx - ax, qz = cz - az;
  const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
  const et = tol / lr, eu = tol / ls;
  if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) return null;
  return { t: t < 0 ? 0 : t > 1 ? 1 : t, u: u < 0 ? 0 : u > 1 ? 1 : u };
}

/**
 * Uniform grid over line segments (road edges, walk edges). Built once, queried allocation-free.
 * items: array of objects with ax, az, bx, bz; `pad` (number or item → number) widens every segment's footprint
 * (e.g. corridor half width).
 * Layout: cells[cellStart[c] .. cellStart[c + 1]) hold item indices.
 */
export function buildSegmentGrid(items, cell, pad = 0) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const s of items) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx);
    minZ = Math.min(minZ, s.az, s.bz); maxZ = Math.max(maxZ, s.az, s.bz);
  }
  if (!items.length) { minX = minZ = 0; maxX = maxZ = 1; }
  let maxPad = 0;
  if (typeof pad === 'function') { for (const s of items) maxPad = Math.max(maxPad, pad(s)); } else maxPad = pad;
  minX -= maxPad + 1; minZ -= maxPad + 1; maxX += maxPad + 1; maxZ += maxPad + 1;
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const counts = new Int32Array(nx * nz + 1);
  const visit = (fn) => {
    for (let i = 0; i < items.length; i++) {
      const s = items[i];
      const p = typeof pad === 'function' ? pad(s) : pad;
      const x0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - p - minX) / cell)), x1 = Math.min(nx - 1, Math.floor((Math.max(s.ax, s.bx) + p - minX) / cell));
      const z0 = Math.max(0, Math.floor((Math.min(s.az, s.bz) - p - minZ) / cell)), z1 = Math.min(nz - 1, Math.floor((Math.max(s.az, s.bz) + p - minZ) / cell));
      const p2 = (p + cell * 0.7072) * (p + cell * 0.7072);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          // skip cells the (padded) segment cannot reach: keeps diagonal segments from flooding their bounding box
          if (distSqToSeg(minX + (cx + 0.5) * cell, minZ + (cz + 0.5) * cell, s.ax, s.az, s.bx, s.bz) > p2) continue;
          fn(cz * nx + cx, i);
        }
      }
    }
  };
  visit((c) => { counts[c + 1]++; });
  for (let i = 0; i < nx * nz; i++) counts[i + 1] += counts[i];
  const cells = new Int32Array(counts[nx * nz]);
  const fill = counts.slice(0, nx * nz);
  visit((c, i) => { cells[fill[c]++] = i; });
  return { cell, minX, minZ, maxX, maxZ, nx, nz, cellStart: counts, cells };
}

/** Uniform grid over points ({ x, z }). Same storage layout as buildSegmentGrid. */
export function buildPointGrid(items, cell) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of items) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  if (!items.length) { minX = minZ = 0; maxX = maxZ = 1; }
  minX -= 1; minZ -= 1; maxX += 1; maxZ += 1;
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const counts = new Int32Array(nx * nz + 1);
  const cellOf = (p) => Math.min(nz - 1, Math.floor((p.z - minZ) / cell)) * nx + Math.min(nx - 1, Math.floor((p.x - minX) / cell));
  for (const p of items) counts[cellOf(p) + 1]++;
  for (let i = 0; i < nx * nz; i++) counts[i + 1] += counts[i];
  const cells = new Int32Array(items.length);
  const fill = counts.slice(0, nx * nz);
  for (let i = 0; i < items.length; i++) cells[fill[cellOf(items[i])]++] = i;
  return { cell, minX, minZ, maxX, maxZ, nx, nz, cellStart: counts, cells };
}

/** 32-bit FNV-1a of a string (layout fingerprint, per-item seeds). */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export const round2 = (v) => Math.round(v * 100) / 100;
export const round3 = (v) => Math.round(v * 1000) / 1000;
