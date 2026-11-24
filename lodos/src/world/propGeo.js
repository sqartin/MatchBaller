// Procedural low-poly geometry for street furniture and vegetation (also the Geo builder shared with landmarks).
// Everything is merged into ONE BufferGeometry per prop: position, normal, color (vertex colours), uv and one float
// attribute "aux" (vegetation: wind-sway weight 0..1; atlas props: 1 = textured face, 0.5 = back of a textured face;
// landmarks: night glow 0..1).
// Conventions: origin at the base centre on the ground, +Y up, the prop's FRONT is local +Z, metres.
//
//   new Geo() .box(w,h,d, x,y,z, color, o) .cyl(rTop,rBot,h,seg, x,y,z, color, o) .blob(r, x,y,z, color, o)
//             .quad(w,h, x,y,z, color, o) .strip(left[], right[], color, auxFn) .beam(a, b, t, color, o)
//             .hull(L, B, H, x, y0, z, color, o) .build() → BufferGeometry
//       box / blob / quad are centred on (x,y,z); cyl stands on (x,y,z). o = { rx, ry, rz, sx, sy, sz, aux: number |
//       (x,y,z) → number, grad: [bottomMul, topMul], uv: [u0,v0,u1,v1], jitter }.
//   buildFurniture() → { name: BufferGeometry }     buildVegetation() → { name: BufferGeometry }
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color(), _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();
const _bq = new THREE.Quaternion(), _bd = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

export class Geo {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.uv = []; this.aux = []; this.idx = []; }

  /** Append a primitive geometry (disposed afterwards) transformed by o and tinted with `color`. */
  add(g, x, y, z, color, o = {}) {
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ');
    if (o.q) _q.copy(o.q); else _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(o.sx || 1, o.sy || 1, o.sz || 1));
    _nm.getNormalMatrix(_m);
    _c.set(color);
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, base = this.pos.length / 3;
    g.computeBoundingBox();
    const y0 = g.boundingBox.min.y, yr = Math.max(1e-6, g.boundingBox.max.y - y0);
    const aux = o.aux || 0, grad = o.grad, uv = o.uv, jit = o.jitter || 0;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i);
      const t = (_v.y - y0) / yr;
      if (jit) _v.multiplyScalar(1 + (hash3(Math.round(_v.x * 50), Math.round(_v.y * 50), Math.round(_v.z * 50)) - 0.5) * jit);
      _v.applyMatrix4(_m);
      _n.fromBufferAttribute(N, i).applyMatrix3(_nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z); this.nor.push(_n.x, _n.y, _n.z);
      const k = grad ? grad[0] + (grad[1] - grad[0]) * t : 1;
      this.col.push(_c.r * k, _c.g * k, _c.b * k);
      const u = U ? U.getX(i) : 0, w = U ? U.getY(i) : 0;
      if (uv) this.uv.push(uv[0] + (uv[2] - uv[0]) * u, uv[1] + (uv[3] - uv[1]) * w); else this.uv.push(u, w);
      this.aux.push(typeof aux === 'function' ? aux(_v.x, _v.y, _v.z) : aux);
    }
    if (g.index) { const I = g.index; for (let i = 0; i < I.count; i++) this.idx.push(base + I.getX(i)); }
    else for (let i = 0; i < P.count; i++) this.idx.push(base + i);
    g.dispose();
    return this;
  }
  box(w, h, d, x, y, z, color, o) { return this.add(new THREE.BoxGeometry(w, h, d), x, y, z, color, o); }
  cyl(rt, rb, h, seg, x, y, z, color, o) { const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!(o && o.open)); g.translate(0, h / 2, 0); return this.add(g, x, y, z, color, o); }
  /** Icosphere with spherical (smooth) normals whatever the detail, so even 20-triangle crowns shade softly. */
  blob(r, x, y, z, color, o) {
    const g = new THREE.IcosahedronGeometry(r, (o && o.detail) || 0), P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) { _v.fromBufferAttribute(P, i).normalize(); N.setXYZ(i, _v.x, _v.y, _v.z); }
    return this.add(g, x, y, z, color, o);
  }
  quad(w, h, x, y, z, color, o) { return this.add(new THREE.PlaneGeometry(w, h), x, y, z, color, o); }
  /** Square bar of thickness t (optionally t × t2) from point a to point b ([x,y,z]). */
  beam(a, b, t, color, o = {}) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz) || 1e-6;
    _bq.setFromUnitVectors(_up, _bd.set(dx / len, dy / len, dz / len));
    return this.add(new THREE.BoxGeometry(t, len, o.t2 || t), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, color, { ...o, q: _bq });
  }
  /** Boat hull: pointed bow towards +Z, length L, beam B, from y0 up to y0 + H, slightly narrower at the keel. */
  hull(L, B, H, x, y0, z, color, o) {
    const sh = new THREE.Shape(), hb = B / 2, hl = L / 2;
    sh.moveTo(-hb * 0.82, -hl); sh.lineTo(hb * 0.82, -hl); sh.lineTo(hb, -hl * 0.2); sh.quadraticCurveTo(hb * 0.9, hl * 0.6, 0, hl); sh.quadraticCurveTo(-hb * 0.9, hl * 0.6, -hb, -hl * 0.2); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: H, bevelEnabled: false, curveSegments: 4 });
    g.rotateX(Math.PI / 2); g.translate(0, H, 0);
    return this.add(g, x, y0, z, color, o);
  }
  /** Ribbon between two point lists ([x,y,z] each), normals facing up-ish; used for palm fronds, cables, awnings. */
  strip(left, right, color, auxFn) {
    _c.set(color);
    const base = this.pos.length / 3, n = left.length;
    for (let i = 0; i < n; i++) {
      for (const p of [left[i], right[i]]) {
        const a = left[Math.max(0, i - 1)], b2 = left[Math.min(n - 1, i + 1)];
        _v.set(b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]); _n.set(right[i][0] - left[i][0], right[i][1] - left[i][1], right[i][2] - left[i][2]).cross(_v).normalize();
        if (!(_n.lengthSq() > 0.5)) _n.set(0, 1, 0);
        this.pos.push(p[0], p[1], p[2]); this.nor.push(_n.x, _n.y, _n.z);
        const k = 0.8 + 0.25 * (i / (n - 1));
        this.col.push(_c.r * k, _c.g * k, _c.b * k); this.uv.push(0, 0);
        this.aux.push(auxFn ? auxFn(i / (n - 1)) : 0);
      }
      if (i < n - 1) { const a = base + i * 2; this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    return this;
  }
  get triangles() { return this.idx.length / 3; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(this.aux, 1));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ------------------------------------------------------------------------------------------------ street furniture
const IRON = 0x1d2023, STEEL = 0x8a9097, GALV = 0x9aa0a4, WOOD = 0x8a5a36, CONCRETE = 0xa9a79f, GREEN = 0x1f4d35;
export const LAMP_HEAD_Y = 3.33;       // lantern centre of the 3.87 m post lantern (matches the street_lamp_01 model)
export const TALL_LAMP = { height: 10, arm: 2.3 };

export function buildFurniture() {
  const out = {};
  // classic post lantern, 3.87 m (scaled per kind) — same silhouette as the photographic street_lamp_01
  let g = new Geo();
  g.cyl(0.11, 0.15, 0.5, 8, 0, 0, 0, IRON).cyl(0.045, 0.07, 2.55, 6, 0, 0.5, 0, IRON).cyl(0.09, 0.05, 0.1, 6, 0, 3.05, 0, IRON);
  g.box(0.6, 0.04, 0.05, 0, 2.75, 0, IRON);
  for (const [x, z] of [[-0.14, -0.14], [0.14, -0.14], [0.14, 0.14], [-0.14, 0.14]]) g.box(0.025, 0.4, 0.025, x, 3.33, z, IRON);
  g.cyl(0.04, 0.24, 0.22, 4, 0, 3.52, 0, IRON, { ry: Math.PI / 4 }).cyl(0.02, 0.03, 0.13, 4, 0, 3.74, 0, IRON);
  out.lamp = g.build();
  // modern double-arm mast for the expressway median
  g = new Geo();
  g.cyl(0.09, 0.16, TALL_LAMP.height, 8, 0, 0, 0, GALV).box(0.5, 0.5, 0.5, 0, 0.25, 0, CONCRETE);
  for (const s of [-1, 1]) g.box(TALL_LAMP.arm, 0.09, 0.09, s * TALL_LAMP.arm / 2, TALL_LAMP.height - 0.1, 0, GALV).box(0.85, 0.12, 0.34, s * (TALL_LAMP.arm + 0.2), TALL_LAMP.height - 0.12, 0, 0x5b6065);
  out.lampTall = g.build();
  // glowing lantern glass / LED panel (unit box, scaled per instance)
  out.glow = new Geo().box(1, 1, 1, 0, 0, 0, 0xffffff).build();
  // ground quad for light pools and blob shadows
  out.groundQuad = new Geo().quad(1, 1, 0, 0, 0, 0xffffff, { rx: -Math.PI / 2 }).build();
  // traffic light: kerb pole, low head, mast arm over the lane with a second head. Front (+Z) faces oncoming traffic, arm along −X.
  g = new Geo();
  g.cyl(0.07, 0.1, 5.6, 8, 0, 0, 0, 0x2b2f33).box(0.26, 0.5, 0.26, 0, 0.25, 0, 0x2b2f33).box(3.4, 0.09, 0.09, -1.7, 5.5, 0, 0x2b2f33);
  for (const [x, y] of TL_HEADS) g.box(0.34, 1.02, 0.26, x, y, 0.1, 0x15171a).box(0.44, 1.12, 0.03, x, y, -0.04, 0xd9b21c);
  out.tlPole = g.build();
  out.tlLens = new Geo().add(new THREE.CircleGeometry(0.115, 8), 0, 0, 0, 0xffffff).build();
  // bus shelter 3.6 × 2.5 × 1.5 (open towards +Z)
  g = new Geo();
  for (const x of [-1.7, 1.7]) g.box(0.08, 2.4, 0.08, x, 1.2, -0.65, STEEL).box(0.08, 2.4, 0.08, x, 1.2, 0.55, STEEL);
  g.box(3.8, 0.08, 1.7, 0, 2.44, 0, 0x30373d).box(3.4, 1.7, 0.04, 0, 1.35, -0.66, 0x86a9b8).box(2.2, 0.06, 0.4, -0.4, 0.5, -0.4, WOOD).box(0.05, 0.5, 0.36, -1.4, 0.25, -0.4, STEEL).box(0.05, 0.5, 0.36, 0.6, 0.25, -0.4, STEEL);
  g.box(0.04, 1.7, 1.2, -1.72, 1.35, -0.05, 0x86a9b8);
  out.busStop = g.build();
  // bench 1.7 m, faces +Z
  g = new Geo();
  for (const z of [-0.02, 0.13, 0.28]) g.box(1.7, 0.04, 0.12, 0, 0.45, z, WOOD);
  for (const y of [0.62, 0.8]) g.box(1.7, 0.12, 0.035, 0, y, -0.13, WOOD, { rx: -0.2 });
  for (const x of [-0.72, 0.72]) g.box(0.06, 0.45, 0.42, x, 0.225, 0.12, IRON).box(0.06, 0.5, 0.05, x, 0.68, -0.13, IRON, { rx: -0.2 });
  out.bench = g.build();
  // long concrete-and-timber seat 3.4 m (plazas)
  g = new Geo();
  g.box(3.4, 0.42, 0.55, 0, 0.21, 0, CONCRETE).box(3.3, 0.05, 0.6, 0, 0.45, 0, WOOD);
  out.seat = g.build();
  g = new Geo();
  g.cyl(0.27, 0.22, 0.8, 10, 0, 0.04, 0, 0x4e5459).cyl(0.29, 0.29, 0.07, 10, 0, 0.84, 0, 0x34383c).cyl(0.2, 0.2, 0.02, 10, 0, 0.9, 0, 0x101214);
  out.bin = g.build();
  g = new Geo();
  g.cyl(0.085, 0.085, 0.92, 8, 0, 0, 0, 0x2a2d30).cyl(0.09, 0.09, 0.1, 8, 0, 0.7, 0, 0xe8e2d0).cyl(0.02, 0.09, 0.06, 8, 0, 0.92, 0, 0x2a2d30);
  out.bollard = g.build();
  g = new Geo();
  g.cyl(0.11, 0.13, 0.55, 8, 0, 0, 0, 0xb3261e).cyl(0.02, 0.12, 0.14, 8, 0, 0.55, 0, 0xb3261e).cyl(0.15, 0.15, 0.05, 8, 0, 0.02, 0, 0x8c1c16);
  g.cyl(0.055, 0.055, 0.34, 6, -0.17, 0.4, 0, 0xb3261e, { rz: -Math.PI / 2 }).cyl(0.07, 0.07, 0.12, 6, 0, 0.33, 0.08, 0x8c1c16, { rx: Math.PI / 2 });
  out.hydrant = g.build();
  // concrete planter box with a clipped shrub
  g = new Geo();
  g.box(1.3, 0.55, 1.3, 0, 0.275, 0, CONCRETE).box(1.1, 0.04, 1.1, 0, 0.56, 0, 0x3a2c1e).blob(0.62, 0, 0.95, 0, 0x3f7d3a, { sy: 0.75, jitter: 0.25, grad: [0.6, 1.1] });
  out.planter = g.build();
  // clay pot 0.26 m (scaled ×2.6 per instance) — the plant is a separate shrub instance
  out.pot = new Geo().cyl(0.13, 0.085, 0.22, 10, 0, 0, 0, 0xb5673f).cyl(0.11, 0.11, 0.01, 10, 0, 0.2, 0, 0x2f241a).build();
  // café table and chair, beach parasol with two sunbeds, promenade parasol
  g = new Geo();
  g.cyl(0.36, 0.36, 0.035, 10, 0, 0.7, 0, 0xb98b56).cyl(0.03, 0.03, 0.7, 6, 0, 0, 0, IRON).cyl(0.22, 0.24, 0.03, 8, 0, 0, 0, IRON);
  out.table = g.build();
  g = new Geo();
  g.box(0.44, 0.04, 0.42, 0, 0.44, 0.02, 0xf2f0ea).box(0.44, 0.44, 0.04, 0, 0.67, -0.2, 0xf2f0ea, { rx: -0.14 });
  for (const [x, z] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.2], [0.19, 0.2]]) g.box(0.04, 0.44, 0.04, x, 0.22, z, 0xe4e1d8);
  out.chair = g.build();
  g = new Geo();
  g.cyl(0.025, 0.025, 2.35, 6, 0, 0, 0, 0xd8d4c8).cyl(0.04, 1.45, 0.5, 8, 0, 2.0, 0, 0xffffff, { open: true }).cyl(0.2, 0.26, 0.12, 8, 0, 0, 0, CONCRETE);
  out.parasol = g.build();
  g = new Geo();
  g.cyl(0.03, 0.03, 2.2, 6, 0, 0, 0, 0xc9b48a).cyl(0.05, 1.5, 0.55, 10, 0, 1.85, 0, 0xffffff, { open: true });
  for (const x of [-1.05, 1.05]) g.box(0.62, 0.07, 1.9, x, 0.28, 0.1, 0xf4f1e8).box(0.62, 0.07, 0.6, x, 0.44, -0.95, 0xf4f1e8, { rx: 0.6 }).box(0.5, 0.26, 0.05, x, 0.13, 0.8, 0xbfb59c).box(0.5, 0.26, 0.05, x, 0.13, -0.5, 0xbfb59c);
  out.beachSet = g.build();
  // iron fence panel 3 m × 1.9 m (along X)
  g = new Geo();
  g.box(0.09, 2.0, 0.09, -1.5, 1.0, 0, 0x2d3236).box(3, 0.05, 0.04, 0, 1.75, 0, 0x2d3236).box(3, 0.05, 0.04, 0, 0.25, 0, 0x2d3236);
  for (let i = 0; i < 7; i++) g.box(0.03, 1.85, 0.03, -1.5 + (i + 0.5) * 3 / 7, 0.95, 0, 0x3a4045);
  out.fence = g.build();
  // concrete road barrier 1.95 m (along X), red/white plastic variant by vertex colour stripes
  g = new Geo();
  g.box(1.95, 0.3, 0.55, 0, 0.15, 0, 0xb9b6ab).box(1.95, 0.75, 0.26, 0, 0.675, 0, 0xc4c1b6).box(0.5, 0.3, 0.27, -0.5, 0.8, 0, 0xc23a2b).box(0.5, 0.3, 0.27, 0.5, 0.8, 0, 0xc23a2b);
  out.barrier = g.build();
  g = new Geo();
  g.box(0.36, 0.035, 0.36, 0, 0.018, 0, 0x1b1b1b).cyl(0.03, 0.14, 0.68, 8, 0, 0.035, 0, 0xf06a12).cyl(0.075, 0.1, 0.16, 8, 0, 0.3, 0, 0xf4f4f0);
  out.cone = g.build();
  g = new Geo();
  g.box(0.52, 1.05, 0.42, 0, 0.6, 0, 0x7d8a87).box(0.56, 0.08, 0.46, 0, 0.04, 0, CONCRETE).box(0.56, 0.04, 0.46, 0, 1.14, 0, 0x687471).box(0.02, 0.8, 0.02, 0, 0.6, 0.215, 0x4f5957);
  out.ubox = g.build();
  out.barrelA = new Geo().cyl(0.27, 0.27, 0.88, 10, 0, 0, 0, 0x2f5f8f).cyl(0.285, 0.285, 0.03, 10, 0, 0.29, 0, 0x244a70).cyl(0.285, 0.285, 0.03, 10, 0, 0.58, 0, 0x244a70).build();
  out.barrelB = new Geo().cyl(0.3, 0.3, 0.93, 10, 0, 0, 0, 0x7a3b22).cyl(0.315, 0.315, 0.03, 10, 0, 0.3, 0, 0x5c2c19).cyl(0.315, 0.315, 0.03, 10, 0, 0.62, 0, 0x5c2c19).build();
  out.wbarrel = new Geo().cyl(0.3, 0.37, 0.45, 10, 0, 0, 0, 0x6b452a).cyl(0.37, 0.3, 0.45, 10, 0, 0.45, 0, 0x6b452a).cyl(0.375, 0.375, 0.04, 10, 0, 0.2, 0, 0x2b2b2b).cyl(0.375, 0.375, 0.04, 10, 0, 0.66, 0, 0x2b2b2b).build();
  g = new Geo();
  g.box(0.52, 0.46, 1.16, 0, 0.23, 0, 0x9b7446).box(0.54, 0.06, 1.18, 0, 0.06, 0, 0x7d5c36).box(0.54, 0.06, 1.18, 0, 0.4, 0, 0x7d5c36);
  out.crate = g.build();
  out.pcrate = new Geo().box(0.5, 0.25, 0.4, 0, 0.125, 0, 0xd0661c).box(0.46, 0.02, 0.36, 0, 0.245, 0, 0x7a3a10).build();
  out.tyre = new Geo().add(new THREE.TorusGeometry(0.22, 0.085, 6, 12), 0, 0.085, 0, 0x17181a, { rx: Math.PI / 2 }).build();
  out.bag = new Geo().blob(0.27, 0, 0.24, 0, 0x16181a, { sy: 0.95, jitter: 0.3 }).cyl(0.02, 0.07, 0.12, 5, 0, 0.45, 0, 0x16181a).build();
  // car under a grey tarpaulin, 4.3 m, long axis Z
  g = new Geo();
  g.box(1.72, 0.75, 4.25, 0, 0.42, 0, 0x565c60).box(1.5, 0.5, 2.2, 0, 1.05, -0.15, 0x60666a).box(1.6, 0.2, 1.0, 0, 0.82, 1.55, 0x5b6165, { rx: 0.12 });
  out.covcar = g.build();
  g = new Geo();
  g.box(0.8, 0.56, 0.3, 0, 0.3, 0, 0xd8d8d2).cyl(0.2, 0.2, 0.02, 10, 0.12, 0.3, 0.15, 0x3c4144, { rx: Math.PI / 2 }).box(0.7, 0.04, 0.34, 0, 0.02, 0, 0x4a4f52);
  out.aircon = g.build();
  out.seclight = new Geo().box(0.26, 0.2, 0.14, 0, 0.3, 0.1, 0x2b2e31, { rx: 0.5 }).box(0.12, 0.3, 0.1, 0, 0.3, -0.02, 0x2b2e31).build();
  return out;
}
/** Signal heads of the tlPole geometry: [x, y] of each head centre (z = +0.1); lenses red / yellow / green at y + 0.32 / 0 / − 0.32. */
export const TL_HEADS = [[0, 2.9], [-3.1, 5.0]];

// ------------------------------------------------------------------------------------------------ atlas props
/** Road sign: pole + 0.72 m plate at 2.3 m (front +Z textured, back grey with the same cut-out). */
export function buildSign() {
  const g = new Geo();
  g.cyl(0.035, 0.035, 2.7, 6, 0, 0, 0, GALV);
  g.quad(0.72, 0.72, 0, 2.32, 0.045, 0xffffff, { aux: 1 });
  g.quad(0.72, 0.72, 0, 2.32, 0.035, 0x8d9296, { aux: 0.5, ry: Math.PI, uv: [1, 0, 0, 1] });
  return g.build();
}
/** Roadside billboard: 12 × 6 m panel with its top at 14 m, catwalk and two lattice posts. */
export function buildBillboard() {
  const g = new Geo();
  for (const x of [-3.6, 3.6]) g.box(0.45, 8, 0.45, x, 4, -0.5, 0x4a5055).box(0.2, 6, 0.2, x, 11, -0.35, 0x4a5055);
  g.box(12.3, 6.3, 0.3, 0, 11, -0.16, 0x33383c).box(12.3, 0.08, 1.0, 0, 7.75, 0.45, 0x55595d);
  for (let i = 0; i < 4; i++) g.box(0.5, 0.16, 0.25, -4.5 + i * 3, 14.3, 0.7, 0x2b2e31);
  g.quad(12, 6, 0, 11, 0.0, 0xffffff, { aux: 1 });
  return g.build();
}
/** Illuminated poster panel ("raket") 1.25 × 1.85 m on a short foot; front +Z and back both show the poster. */
export function buildPoster() {
  const g = new Geo();
  g.box(1.4, 2.0, 0.16, 0, 1.55, 0, 0x2b2e31).box(0.3, 0.6, 0.12, 0, 0.3, 0, 0x2b2e31);
  g.quad(1.25, 1.85, 0, 1.55, 0.085, 0xffffff, { aux: 1 });
  g.quad(1.25, 1.85, 0, 1.55, -0.085, 0xffffff, { aux: 1, ry: Math.PI });
  return g.build();
}

// ------------------------------------------------------------------------------------------------ vegetation
const LEAF = 0x4c7a3f;
const sway = (h, k = 1) => (x, y) => Math.min(1, (y / h) * (y / h)) * k;

/** hi = true builds the close-up LOD (denser crowns and fronds). */
export function buildVegetation(hi = false) {
  const out = {}, D = hi ? 1 : 0, FR = hi ? 15 : 9, FS = hi ? 5 : 3, TS = hi ? 8 : 5;
  const lod = (list) => (hi ? list : list.slice(0, 3));
  // date palm ~8.5 m
  let g = new Geo();
  const H = 7.6, seg = hi ? 6 : 3;
  let px = 0;
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, lean = 0.5 * (t0 * t0), r0 = 0.24 - 0.09 * t0;
    g.cyl(r0 - 0.09 / seg, r0, H / seg + 0.02, TS, lean, t0 * H, 0, i % 2 ? 0x6e5a44 : 0x7c6850, { rz: -0.21 * t0, aux: sway(H, 0.35) });
    px = lean;
  }
  px = 0.5 + 0.12;
  g.blob(0.42, px, H + 0.05, 0, 0x5a4a34, { sy: 0.8, aux: 0.35 });
  for (let i = 0; i < FR; i++) {
    const a = (i / FR) * Math.PI * 2 + (i % 2) * 0.2, L = 3.0 + (i % 3) * 0.35, lift = 0.9 - (i % 2) * 0.55;
    const dx = Math.cos(a), dz = Math.sin(a), left = [], right = [];
    for (let k = 0; k <= FS; k++) {
      const t = k / FS, d = L * t, y = H + 0.15 + lift * Math.sin(t * 2.2) - 1.7 * t * t, w = (0.62 - 0.5 * t * t) * (k ? 1 : 0.3);
      left.push([px + dx * d - dz * w, y - (k ? 0.12 : 0), dz * d + dx * w]); right.push([px + dx * d + dz * w, y - (k ? 0.12 : 0), dz * d - dx * w]);
    }
    g.strip(left, right, i % 2 ? 0x3f6f33 : 0x527f3a, (t) => 0.35 + 0.65 * t);
  }
  out.palm = g.build();
  // stone pine (umbrella crown) ~8 m
  g = new Geo();
  g.cyl(0.13, 0.22, 5.4, 6, 0, 0, 0, 0x6a4f3a, { rz: 0.03, aux: sway(8, 0.5) });
  if (hi) g.cyl(0.06, 0.1, 1.6, 5, -0.1, 4.6, 0, 0x6a4f3a, { rz: 0.7, aux: 0.4 }).cyl(0.06, 0.1, 1.5, 5, -0.1, 4.7, 0, 0x6a4f3a, { rz: -0.75, aux: 0.4 });
  for (const [x, y, z, r] of lod([[0, 6.6, 0, 2.3], [-1.5, 6.1, 0.5, 1.7], [1.5, 6.2, -0.4, 1.8], [0.2, 6.3, 1.5, 1.5], [-0.3, 6.2, -1.5, 1.6]])) {
    g.blob(r, x, y, z, 0x3a6338, { sy: 0.48, jitter: 0.22, grad: [0.5, 1.15], aux: 0.75, detail: D });
  }
  out.pine = g.build();
  // Mediterranean cypress ~9 m
  g = new Geo();
  g.cyl(0.1, 0.13, 0.9, 5, 0, 0, 0, 0x55412f).cyl(0.75, 0.42, 1.6, 7, 0, 0.7, 0, 0x234c2c, { grad: [0.6, 0.85], aux: sway(9, 0.5) }).cyl(0.03, 0.75, 6.8, 7, 0, 2.3, 0, 0x234c2c, { grad: [0.85, 1.15], aux: sway(9, 1) });
  out.cypress = g.build();
  // olive ~4.5 m
  g = new Geo();
  g.cyl(0.2, 0.34, 1.3, 6, 0, 0, 0, 0x6b5a48, { rz: 0.12 });
  if (hi) g.cyl(0.1, 0.18, 1.3, 5, -0.15, 1.2, 0, 0x6b5a48, { rz: 0.55, aux: 0.2 }).cyl(0.1, 0.18, 1.3, 5, -0.15, 1.2, 0, 0x6b5a48, { rz: -0.5, ry: 0.8, aux: 0.2 });
  for (const [x, y, z, r] of lod([[-0.9, 3.0, 0.1, 1.35], [0.8, 3.1, 0.5, 1.3], [0.1, 3.5, -0.7, 1.4], [0, 2.6, 0.2, 1.1]])) g.blob(r, x, y, z, 0x76896a, { sy: 0.72, jitter: 0.28, grad: [0.5, 1.12], aux: 0.7, detail: D });
  out.olive = g.build();
  // plane tree ~9.5 m
  g = new Geo();
  g.cyl(0.19, 0.3, 4.2, 6, 0, 0, 0, 0x9a9484, { aux: sway(9.5, 0.4) });
  if (hi) g.cyl(0.08, 0.16, 2.4, 5, 0, 3.8, 0, 0x9a9484, { rz: 0.6, aux: 0.3 }).cyl(0.08, 0.16, 2.4, 5, 0, 3.8, 0, 0x9a9484, { rz: -0.6, ry: 1.0, aux: 0.3 }).cyl(0.08, 0.16, 2.2, 5, 0, 3.9, 0, 0x9a9484, { rx: 0.6, aux: 0.3 });
  for (const [x, y, z, r] of lod([[0, 7.4, 0, 2.4], [-1.9, 6.2, 0.4, 2.0], [1.8, 6.3, -0.7, 2.1], [0.3, 6.0, 1.9, 1.9], [-0.2, 6.1, -1.9, 1.9]])) g.blob(r, x, y, z, 0x5b8243, { sy: 0.85, jitter: 0.26, grad: [0.48, 1.15], aux: 0.8, detail: D });
  out.plane = g.build();
  // shrub ~1.1 m
  g = new Geo();
  for (const [x, y, z, r] of lod([[0, 0.5, 0, 0.62], [0.45, 0.4, 0.2, 0.45], [-0.4, 0.42, -0.25, 0.5]])) g.blob(r, x, y, z, LEAF, { sy: 0.85, jitter: 0.3, grad: [0.5, 1.1], aux: (px2, y2) => y2 * 0.25, detail: D });
  out.shrub = g.build();
  return out;
}
