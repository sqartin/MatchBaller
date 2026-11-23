// Geometry toolkit for the procedural vehicle models (entities/vehicleModels.js).
// - GeoBuilder: growable indexed mesh builder with a "current vertex state" (colour, uv, aux attribute, part tag,
//   optional transform) plus emitters for the primitives the car generator needs (boxes, lathes, tubes, patches).
// - pchip(): monotone cubic interpolation through knots (profile curves never overshoot).
// Build-time only: nothing in here runs per frame.
import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, v) => { let t = (v - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
/** Smooth maximum (k = blend width in the same unit as a / b). */
export const smax = (a, b, k) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k));

/**
 * Monotone cubic (Fritsch–Carlson) interpolant through knots [[x, y], ...] (x ascending). Clamped outside the range.
 * @returns {(x: number) => number}
 */
export function pchip(knots) {
  const n = knots.length;
  if (n === 1) { const y0 = knots[0][1]; return () => y0; }
  const xs = new Float64Array(n), ys = new Float64Array(n), d = new Float64Array(n), m = new Float64Array(n - 1);
  for (let i = 0; i < n; i++) { xs[i] = knots[i][0]; ys[i] = knots[i][1]; }
  for (let i = 0; i < n - 1; i++) m[i] = (ys[i + 1] - ys[i]) / Math.max(1e-9, xs[i + 1] - xs[i]);
  d[0] = m[0]; d[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) d[i] = 0;
    else {
      const h0 = xs[i] - xs[i - 1], h1 = xs[i + 1] - xs[i];
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      d[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    const h = xs[hi] - xs[lo], t = (x - xs[lo]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h * d[lo] + (-2 * t3 + 3 * t2) * ys[hi] + (t3 - t2) * h * d[hi];
  };
}

/** Piecewise-linear interpolant through knots [[x, y], ...] (x ascending), clamped. */
export function plerp(knots) {
  const n = knots.length;
  return (x) => {
    if (x <= knots[0][0]) return knots[0][1];
    if (x >= knots[n - 1][0]) return knots[n - 1][1];
    let i = 1;
    while (knots[i][0] < x) i++;
    const a = knots[i - 1], b = knots[i];
    return a[1] + (b[1] - a[1]) * (x - a[0]) / Math.max(1e-9, b[0] - a[0]);
  };
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

export class GeoBuilder {
  /**
   * @param {{colorSize?: 3|4, uv?: boolean, aux?: {name: string, size: number}|null}} [o]
   */
  constructor(o = {}) {
    this.colorSize = o.colorSize || 3;
    this.auxName = o.aux ? o.aux.name : null;
    this.auxSize = o.aux ? o.aux.size : 0;
    this.P = []; this.N = []; this.C = []; this.UV = o.uv ? [] : null; this.AUX = this.auxSize ? [] : null;
    this.I = []; this.TAG = [];
    this.count = 0;
    // current vertex state
    this.cr = 1; this.cg = 1; this.cb = 1; this.ca = 1;
    this.u = 0; this.v = 0;
    this.a0 = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.part = 0;
    this.xf = null; // THREE.Matrix4 applied to emitted vertices (rigid transforms only)
  }

  color(r, g, b, a = 1) { this.cr = r; this.cg = g; this.cb = b; this.ca = a; return this; }
  /** Colour from a linear-space [r, g, b] triple scaled by k. */
  col(c, k = 1) { this.cr = c[0] * k; this.cg = c[1] * k; this.cb = c[2] * k; return this; }
  aux(a0, a1 = 0, a2 = 0, a3 = 0) { this.a0 = a0; this.a1 = a1; this.a2 = a2; this.a3 = a3; return this; }
  setUV(u, v) { this.u = u; this.v = v; return this; }
  setPart(p) { this.part = p; return this; }
  transform(m) { this.xf = m; if (m) _nm.getNormalMatrix(m); return this; }

  vert(x, y, z, nx, ny, nz) {
    if (this.xf) {
      _v.set(x, y, z).applyMatrix4(this.xf); x = _v.x; y = _v.y; z = _v.z;
      _n.set(nx, ny, nz).applyMatrix3(_nm).normalize(); nx = _n.x; ny = _n.y; nz = _n.z;
    }
    this.P.push(x, y, z); this.N.push(nx, ny, nz);
    if (this.colorSize === 4) this.C.push(this.cr, this.cg, this.cb, this.ca); else this.C.push(this.cr, this.cg, this.cb);
    if (this.UV) this.UV.push(this.u, this.v);
    if (this.AUX) {
      const s = this.auxSize;
      this.AUX.push(this.a0); if (s > 1) this.AUX.push(this.a1); if (s > 2) this.AUX.push(this.a2); if (s > 3) this.AUX.push(this.a3);
    }
    this.TAG.push(this.part);
    return this.count++;
  }

  tri(a, b, c) { this.I.push(a, b, c); }
  quad(a, b, c, d) { this.I.push(a, b, c, a, c, d); }
  get triangles() { return this.I.length / 3; }

  /** Flat quad from four corner points (CCW seen from the front). */
  quadFlat(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz) {
    let nx = (by - ay) * (dz - az) - (bz - az) * (dy - ay);
    let ny = (bz - az) * (dx - ax) - (bx - ax) * (dz - az);
    let nz = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const a = this.vert(ax, ay, az, nx, ny, nz), b = this.vert(bx, by, bz, nx, ny, nz);
    const c = this.vert(cx, cy, cz, nx, ny, nz), d = this.vert(dx, dy, dz, nx, ny, nz);
    this.quad(a, b, c, d);
    return a;
  }

  /**
   * Axis-aligned box centred at (cx, cy, cz). `skip` is a bit mask of faces to omit: 1 +X, 2 −X, 4 +Y, 8 −Y, 16 +Z, 32 −Z.
   */
  box(cx, cy, cz, sx, sy, sz, skip = 0) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    if (!(skip & 1)) this.quadFlat(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1);
    if (!(skip & 2)) this.quadFlat(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0);
    if (!(skip & 4)) this.quadFlat(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0);
    if (!(skip & 8)) this.quadFlat(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1);
    if (!(skip & 16)) this.quadFlat(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    if (!(skip & 32)) this.quadFlat(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0);
  }

  /**
   * Box with a different size on the top face (trapezoid in X and/or Z) — seats, light bars, scoops.
   * Bottom face is sx × sz, top face is (sx * tx) × (sz * tz), top shifted by (ox, oz).
   */
  taperBox(cx, cy, cz, sx, sy, sz, tx = 1, tz = 1, ox = 0, oz = 0, skipBottom = true) {
    const y0 = cy - sy / 2, y1 = cy + sy / 2;
    const bx = sx / 2, bz = sz / 2, ux = (sx * tx) / 2, uz = (sz * tz) / 2;
    const b = [[cx - bx, y0, cz - bz], [cx + bx, y0, cz - bz], [cx + bx, y0, cz + bz], [cx - bx, y0, cz + bz]];
    const t = [[cx + ox - ux, y1, cz + oz - uz], [cx + ox + ux, y1, cz + oz - uz], [cx + ox + ux, y1, cz + oz + uz], [cx + ox - ux, y1, cz + oz + uz]];
    const q = (p0, p1, p2, p3) => this.quadFlat(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    q(t[3], t[2], t[1], t[0]);                       // top
    if (!skipBottom) q(b[0], b[1], b[2], b[3]);     // bottom
    q(b[3], b[2], t[2], t[3]);                       // +Z
    q(b[1], b[0], t[0], t[1]);                       // −Z
    q(b[2], b[1], t[1], t[2]);                       // +X
    q(b[0], b[3], t[3], t[0]);                       // −X
  }

  /**
   * Surface of revolution about the X axis. profile = [[x, r], ...]; smooth along the profile unless hard[i] is truthy
   * (profile point i is duplicated to make a crease). Winding faces away from the axis when the profile runs towards −X
   * (use flip to invert). Vertex state (colour / aux) may be changed per profile point through `paint(i)`.
   */
  lathe(profile, seg, { flip = false, paint = null, cx = 0, cy = 0, cz = 0 } = {}) {
    const n = profile.length;
    const rows = [];
    for (let i = 0; i < n; i++) {
      // profile tangent (averaged) → normal in the (x, r) plane
      const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], tr = b[1] - a[1];
      if (profile[i][2] === 'in') { tx = profile[i][0] - a[0]; tr = profile[i][1] - a[1]; }
      else if (profile[i][2] === 'out') { tx = b[0] - profile[i][0]; tr = b[1] - profile[i][1]; }
      const l = Math.hypot(tx, tr) || 1;
      let nx = -tr / l, nr = tx / l;          // rotate tangent by +90° : for a profile running towards −X this points outwards
      nx = -nx; nr = -nr;
      if (flip) { nx = -nx; nr = -nr; }
      if (paint) paint(i);
      const row = [];
      for (let s = 0; s <= seg; s++) {
        const ang = (s / seg) * Math.PI * 2, c = Math.cos(ang), sn = Math.sin(ang);
        row.push(this.vert(cx + profile[i][0], cy + profile[i][1] * c, cz + profile[i][1] * sn, nx, nr * c, nr * sn));
      }
      rows.push(row);
    }
    for (let i = 0; i < n - 1; i++) {
      if (profile[i][2] === 'in' && profile[i + 1][2] === 'out' && profile[i][0] === profile[i + 1][0] && profile[i][1] === profile[i + 1][1]) continue;
      for (let s = 0; s < seg; s++) {
        const a = rows[i][s], b = rows[i][s + 1], c = rows[i + 1][s + 1], d = rows[i + 1][s];
        if (flip) this.quad(a, b, c, d); else this.quad(a, d, c, b);
      }
    }
  }

  /** Disc (fan) perpendicular to X at x, facing +X (dir = 1) or −X (dir = −1). */
  discX(x, r, seg, dir = 1, cy = 0, cz = 0, r0 = 0) {
    if (r0 > 0) {
      let prevI = -1, prevO = -1;
      for (let s = 0; s <= seg; s++) {
        const ang = (s / seg) * Math.PI * 2, c = Math.cos(ang), sn = Math.sin(ang);
        const vi = this.vert(x, cy + r0 * c, cz + r0 * sn, dir, 0, 0), vo = this.vert(x, cy + r * c, cz + r * sn, dir, 0, 0);
        if (s > 0) { if (dir > 0) this.quad(prevI, prevO, vo, vi); else this.quad(prevI, vi, vo, prevO); }
        prevI = vi; prevO = vo;
      }
      return;
    }
    const c0 = this.vert(x, cy, cz, dir, 0, 0);
    let prev = -1;
    for (let s = 0; s <= seg; s++) {
      const ang = (s / seg) * Math.PI * 2;
      const v = this.vert(x, cy + r * Math.cos(ang), cz + r * Math.sin(ang), dir, 0, 0);
      if (s > 0) { if (dir > 0) this.tri(c0, prev, v); else this.tri(c0, v, prev); }
      prev = v;
    }
  }

  /**
   * Generic cylinder / cone between two points (smooth side, optional flat caps).
   */
  cyl(ax, ay, az, bx, by, bz, r0, r1, seg, capA = false, capB = false) {
    let dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
    // orthonormal frame
    let ux, uy, uz;
    if (Math.abs(dy) < 0.9) { ux = dz; uy = 0; uz = -dx; } else { ux = 0; uy = -dz; uz = dy; }
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    const slope = (r0 - r1) / len;
    let pa = -1, pb = -1;
    const ringA = [], ringB = [];
    for (let s = 0; s <= seg; s++) {
      const ang = (s / seg) * Math.PI * 2, c = Math.cos(ang), sn = Math.sin(ang);
      const rx = ux * c + vx * sn, ry = uy * c + vy * sn, rz = uz * c + vz * sn;
      let nx = rx + dx * slope, ny = ry + dy * slope, nz = rz + dz * slope;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const a = this.vert(ax + rx * r0, ay + ry * r0, az + rz * r0, nx, ny, nz);
      const b = this.vert(bx + rx * r1, by + ry * r1, bz + rz * r1, nx, ny, nz);
      if (s > 0) this.quad(pa, a, b, pb);
      pa = a; pb = b;
      if (s < seg) { ringA.push([ax + rx * r0, ay + ry * r0, az + rz * r0]); ringB.push([bx + rx * r1, by + ry * r1, bz + rz * r1]); }
    }
    if (capA && r0 > 0) {
      const c0 = this.vert(ax, ay, az, -dx, -dy, -dz);
      let first = -1, prev = -1;
      for (let s = 0; s < seg; s++) {
        const v = this.vert(ringA[s][0], ringA[s][1], ringA[s][2], -dx, -dy, -dz);
        if (s === 0) first = v; else this.tri(c0, v, prev);
        prev = v;
      }
      this.tri(c0, first, prev);
    }
    if (capB && r1 > 0) {
      const c0 = this.vert(bx, by, bz, dx, dy, dz);
      let first = -1, prev = -1;
      for (let s = 0; s < seg; s++) {
        const v = this.vert(ringB[s][0], ringB[s][1], ringB[s][2], dx, dy, dz);
        if (s === 0) first = v; else this.tri(c0, prev, v);
        prev = v;
      }
      this.tri(c0, prev, first);
    }
  }

  /** Torus in the plane spanned by unit vectors U and V around centre C (ring radius R, tube radius r). */
  torus(cx, cy, cz, ux, uy, uz, vx, vy, vz, R, r, seg, sides) {
    const wx = uy * vz - uz * vy, wy = uz * vx - ux * vz, wz = ux * vy - uy * vx;
    const rows = [];
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const ox = ux * ca + vx * sa, oy = uy * ca + vy * sa, oz = uz * ca + vz * sa;
      const row = [];
      for (let t = 0; t <= sides; t++) {
        const b = (t / sides) * Math.PI * 2, cb = Math.cos(b), sb = Math.sin(b);
        const nx = ox * cb + wx * sb, ny = oy * cb + wy * sb, nz = oz * cb + wz * sb;
        row.push(this.vert(cx + ox * R + nx * r, cy + oy * R + ny * r, cz + oz * R + nz * r, nx, ny, nz));
      }
      rows.push(row);
    }
    for (let s = 0; s < seg; s++) for (let t = 0; t < sides; t++) this.quad(rows[s][t], rows[s + 1][t], rows[s + 1][t + 1], rows[s][t + 1]);
  }

  /** Ellipsoid (UV sphere), smooth. */
  ellipsoid(cx, cy, cz, rx, ry, rz, seg, rings) {
    const rows = [];
    for (let i = 0; i <= rings; i++) {
      const th = (i / rings) * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      const row = [];
      for (let s = 0; s <= seg; s++) {
        const ph = (s / seg) * Math.PI * 2;
        const x = st * Math.cos(ph), y = ct, z = st * Math.sin(ph);
        let nx = x / rx, ny = y / ry, nz = z / rz; const l = Math.hypot(nx, ny, nz) || 1;
        row.push(this.vert(cx + x * rx, cy + y * ry, cz + z * rz, nx / l, ny / l, nz / l));
      }
      rows.push(row);
    }
    for (let i = 0; i < rings; i++) for (let s = 0; s < seg; s++) {
      if (i > 0) this.tri(rows[i][s], rows[i][s + 1], rows[i + 1][s]);
      if (i < rings - 1) this.tri(rows[i][s + 1], rows[i + 1][s + 1], rows[i + 1][s]);
    }
  }

  /**
   * Smooth patch from a sampler: fn(u, v, out) writes out.x/y/z for u, v in [0, 1] and may set this builder's vertex state.
   * Normals are derived from the patch itself (then optionally the whole patch is pushed along them by `offset`).
   * `edge` (0..) pulls the border rows/cols back by that distance along −normal so the patch looks like a raised panel.
   * @returns {number[]} vertex indices, row-major ((nu + 1) per row)
   */
  patch(nu, nv, fn, { offset = 0, flip = false, state = null, edge = 0 } = {}) {
    const w = nu + 1, h = nv + 1, cnt = w * h;
    const px = new Float32Array(cnt), py = new Float32Array(cnt), pz = new Float32Array(cnt);
    const out = _v;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      fn(i / nu, j / nv, out);
      const k = j * w + i; px[k] = out.x; py[k] = out.y; pz[k] = out.z;
    }
    const ids = new Array(cnt);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const i0 = Math.max(0, i - 1), i1 = Math.min(nu, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(nv, j + 1);
      const ax = px[j * w + i1] - px[j * w + i0], ay = py[j * w + i1] - py[j * w + i0], az = pz[j * w + i1] - pz[j * w + i0];
      const bx = px[j1 * w + i] - px[j0 * w + i], by = py[j1 * w + i] - py[j0 * w + i], bz = pz[j1 * w + i] - pz[j0 * w + i];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (flip) { nx = -nx; ny = -ny; nz = -nz; }
      const border = edge > 0 && (i === 0 || j === 0 || i === nu || j === nv);
      const off = border ? offset - edge : offset;
      if (state) state(i / nu, j / nv);
      ids[k] = this.vert(px[k] + nx * off, py[k] + ny * off, pz[k] + nz * off, nx, ny, nz);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = ids[j * w + i], b = ids[j * w + i + 1], c = ids[(j + 1) * w + i + 1], d = ids[(j + 1) * w + i];
      if (flip) this.quad(a, d, c, b); else this.quad(a, b, c, d);
    }
    return ids;
  }

  /** Append another builder with the same layout. */
  append(o) {
    const base = this.count;
    for (let i = 0; i < o.P.length; i++) this.P.push(o.P[i]);
    for (let i = 0; i < o.N.length; i++) this.N.push(o.N[i]);
    for (let i = 0; i < o.C.length; i++) this.C.push(o.C[i]);
    if (this.UV) for (let i = 0; i < o.UV.length; i++) this.UV.push(o.UV[i]);
    if (this.AUX) for (let i = 0; i < o.AUX.length; i++) this.AUX.push(o.AUX[i]);
    for (let i = 0; i < o.TAG.length; i++) this.TAG.push(o.TAG[i]);
    for (let i = 0; i < o.I.length; i++) this.I.push(o.I[i] + base);
    this.count += o.count;
  }

  /** @returns {THREE.BufferGeometry} (userData.tags = Uint8Array of per-vertex part ids) */
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.P), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.N), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.C), this.colorSize));
    if (this.UV) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.UV), 2));
    if (this.AUX) g.setAttribute(this.auxName, new THREE.BufferAttribute(new Float32Array(this.AUX), this.auxSize));
    g.setIndex(new THREE.BufferAttribute(this.count > 65535 ? new Uint32Array(this.I) : new Uint16Array(this.I), 1));
    g.userData.tags = new Uint8Array(this.TAG);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** sRGB hex → linear [r, g, b] (vertex colours are linear). */
export function lin(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}
