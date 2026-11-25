// Tree geometry generator for tools/bake-trees.mjs (build time, node). Species skeletons (trunk → limbs → twigs as
// tapered bark tubes) dressed with photographed leaf-spray cards from assets/trees/atlas.png (tools/bake-tree-textures.py).
// Every species has variants (seeds) and two mesh LODs: near (~1–2.5k triangles, twigs + many cards) and mid (limbs
// only, fewer / bigger cards). Output per mesh: { position, normal, uv, data (ao, sway, tileU, tileV), index, info }.
//   data.zw = atlas origin of a bark tile (uv then tiles inside it: shader fract) or -1 = uv is an atlas uv (cards).
//   normals of cards point away from the crown centre (soft volumetric lighting instead of flat cards).
import * as THREE from 'three';

export const ATLAS_GRID = 4;     // 4×4 cells (must match tools/bake-tree-textures.py CELLS)
const C = 1 / ATLAS_GRID;
// atlas cells: (col, row from the top, w, h)
const CELLS = {
  oak: [0, 0], beech: [1, 0], plane: [2, 0], olive: [3, 0], pine: [0, 1], cypress: [1, 1], shrub: [2, 1], grass: [3, 1], palm: [0, 2, 2, 1],
  bark_oak: [2, 2], bark_beech: [3, 2], bark_plane: [0, 3], bark_olive: [1, 3], bark_pine: [2, 3], bark_palm: [3, 3],
};
/** uv rect of a cell: [u0, v0, du, dv] (v up, three flipY convention) */
function cellRect(name) {
  const c = CELLS[name], w = c[2] || 1, h = c[3] || 1;
  return [c[0] * C, 1 - (c[1] + h) * C, w * C, h * C];
}

function rngOf(seed) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, range: (a0, b0) => a0 + (b0 - a0) * next(), pick: (arr) => arr[Math.floor(next() * arr.length)] };
}

class MeshBuilder {
  constructor() { this.p = []; this.n = []; this.uv = []; this.d = []; this.idx = []; }
  get count() { return this.p.length / 3; }
  vert(p, n, u, v, ao, sway, tile) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v);
    this.d.push(ao, sway, tile ? tile[0] : -1, tile ? tile[1] : -1);
    return this.count - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build(info) {
    return { position: new Float32Array(this.p), normal: new Float32Array(this.n), uv: new Float32Array(this.uv), data: new Float32Array(this.d), index: this.count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), info };
  }
}

const _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const BARK_M = 0.9;       // one bark tile covers ~0.9 m

/** Tapered tube along points[] with radii[]; `seg` sides. sway(y) → sway weight; ao(y, i) → ambient occlusion. */
function tube(mb, pts, radii, seg, barkTile, sway, ao) {
  const rings = [];
  let len = 0;
  let prevN = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    _t.subVectors(b, a).normalize();
    if (!prevN) { prevN = new THREE.Vector3(); prevN.copy(Math.abs(_t.y) < 0.95 ? _up : new THREE.Vector3(1, 0, 0)).cross(_t).normalize(); }
    else { prevN.sub(_q.copy(_t).multiplyScalar(prevN.dot(_t))).normalize(); }
    _b.crossVectors(_t, prevN).normalize();
    if (i > 0) len += pts[i].distanceTo(pts[i - 1]);
    const r = radii[i], uRep = Math.max(1, Math.round((2 * Math.PI * radii[0]) / BARK_M));
    const ring = [];
    for (let j = 0; j <= seg; j++) {
      const an = (j / seg) * Math.PI * 2;
      _n.copy(prevN).multiplyScalar(Math.cos(an)).addScaledVector(_b, Math.sin(an));
      _p.copy(pts[i]).addScaledVector(_n, r);
      ring.push(mb.vert(_p, _n, (j / seg) * uRep, len / BARK_M, ao(pts[i].y, i / (pts.length - 1)), sway(pts[i].y), barkTile));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = rings[i][j], b = rings[i][j + 1], c = rings[i + 1][j + 1], d = rings[i + 1][j];
    mb.tri(a, b, c); mb.tri(a, c, d);
  }
}

/** Curved branch polyline: from `o` along `dir`, length L, n sections, bending toward `bend` (vector) + gnarl noise. */
function branchPts(rng, o, dir, L, n, bend, gnarl) {
  const pts = [o.clone()], d = dir.clone().normalize(), p = o.clone();
  for (let i = 1; i <= n; i++) {
    d.addScaledVector(bend, 1 / n).add(_q.set(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).multiplyScalar(gnarl)).normalize();
    p.addScaledVector(d, L / n);
    pts.push(p.clone());
  }
  return pts;
}
const radiiOf = (n, r0, r1) => Array.from({ length: n + 1 }, (_, i) => r0 + (r1 - r0) * Math.pow(i / n, 0.85));

/** One leaf-spray card: stem at `base`, growing along `upv`, facing `face` (⟂ upv); normal = `nrm`. */
function card(mb, base, upv, face, w, h, rect, nrm, ao, sway, flip) {
  const right = _q.crossVectors(upv, face).normalize().clone();
  const [u0, v0, du, dv] = rect;
  const corners = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
  const ids = corners.map(([x, y]) => {
    _p.copy(base).addScaledVector(right, x * w).addScaledVector(upv, y * h);
    const u = flip ? 1 - (x + 0.5) : x + 0.5;
    return mb.vert(_p, nrm, u0 + u * du, v0 + y * dv, ao * (0.82 + 0.18 * y), sway * (0.6 + 0.4 * y), null);
  });
  mb.tri(ids[0], ids[1], ids[2]); mb.tri(ids[0], ids[2], ids[3]);
}

function randUnit(rng, v = new THREE.Vector3()) {
  const z = rng.range(-1, 1), a = rng.range(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
  return v.set(r * Math.cos(a), z, r * Math.sin(a));
}

// -------------------------------------------------------------------------------------------- species
/** broadleaf / pine crown: trunk, limbs, twigs; cards around twig points inside an ellipsoid crown envelope */
const CROWN = {
  oak: { H: 9, th: 2.4, r0: 0.34, cy: 5.9, rx: 4.2, ry: 3.1, limbs: [4, 6], limbEl: [0.35, 0.8], twigs: [3, 5], cards: [240, 52], size: 1.9, gnarl: 0.22, bark: 'bark_oak', leaf: 'oak', upBias: 0.45 },
  beech: { H: 11.5, th: 3.4, r0: 0.28, cy: 7.4, rx: 3.3, ry: 4.1, limbs: [4, 5], limbEl: [0.75, 1.15], twigs: [3, 5], cards: [240, 52], size: 1.9, gnarl: 0.12, bark: 'bark_beech', leaf: 'beech', upBias: 0.5 },
  plane: { H: 11, th: 3.0, r0: 0.32, cy: 7.0, rx: 4.0, ry: 3.6, limbs: [3, 5], limbEl: [0.6, 1.0], twigs: [3, 5], cards: [220, 48], size: 2.1, gnarl: 0.16, bark: 'bark_plane', leaf: 'plane', upBias: 0.45 },
  olive: { H: 4.8, th: 1.1, r0: 0.3, cy: 3.2, rx: 2.5, ry: 1.5, limbs: [2, 4], limbEl: [0.45, 0.9], twigs: [2, 4], cards: [170, 36], size: 1.25, gnarl: 0.35, bark: 'bark_olive', leaf: 'olive', upBias: 0.3 },
  pine: { H: 10.5, th: 5.8, r0: 0.27, cy: 8.8, rx: 4.0, ry: 1.8, limbs: [4, 6], limbEl: [0.3, 0.65], twigs: [2, 4], cards: [260, 54], size: 1.8, gnarl: 0.1, bark: 'bark_pine', leaf: 'pine', upBias: 1.4, lean: 0.05 },
};

function crownTree(sp, seed, lod) {
  const P = CROWN[sp], rng = rngOf(seed * 7919 + sp.length * 131), mb = new MeshBuilder();
  const k = rng.range(0.9, 1.1), H = P.H * k, cy = P.cy * k, rx = P.rx * rng.range(0.85, 1.12), ry = P.ry * rng.range(0.9, 1.1), rz = rx * rng.range(0.85, 1.05);
  const barkTile = cellRect(P.bark).slice(0, 2), leafRect = cellRect(P.leaf);
  const swayY = (y) => Math.min(0.9, Math.pow(Math.max(0, y) / H, 2) * 0.55);
  const aoBark = (y) => Math.min(1, 0.65 + 0.35 * Math.min(1, y / 1.2)) * (y > cy - ry ? 0.8 : 1);
  const near = lod === 0;
  // trunk (with a slight lean / curve), continuing as a leader into the crown
  const lean = new THREE.Vector3(rng.range(-1, 1), 0, rng.range(-1, 1)).normalize().multiplyScalar((P.lean || 0.04) + rng.range(0, 0.05));
  const trunkTop = cy + ry * (sp === 'pine' ? 0.1 : 0.35);
  const tn = near ? 7 : 4;
  const trunk = branchPts(rng, new THREE.Vector3(0, 0, 0), new THREE.Vector3(lean.x, 1, lean.z), trunkTop, tn, new THREE.Vector3(-lean.x * 0.5, 0, -lean.z * 0.5), P.gnarl * 0.25);
  const tr = radiiOf(tn, P.r0 * k, P.r0 * k * 0.25);
  tr[0] *= 1.25;                                  // root flare
  tube(mb, trunk, tr, near ? 9 : 5, barkTile, swayY, aoBark);
  const at = (pts, t) => { const f = t * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)); return pts[i].clone().lerp(pts[i + 1], f - i); };
  const anchors = [];
  const nl = Math.round(rng.range(P.limbs[0], P.limbs[1] + 0.99));
  const a0 = rng.range(0, Math.PI * 2);
  for (let l = 0; l < nl; l++) {
    const az = a0 + (l / nl) * Math.PI * 2 + rng.range(-0.35, 0.35);
    const el = rng.range(P.limbEl[0], P.limbEl[1]);
    const t0 = (P.th * k) / trunkTop + rng.range(0, sp === 'pine' ? 0.15 : 0.3) * (1 - (P.th * k) / trunkTop);
    const o = at(trunk, Math.min(0.95, t0));
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    // reach ~85 % of the envelope in that direction
    const tgt = new THREE.Vector3(cy, 0, 0);
    const L = Math.min(Math.hypot(rx * Math.cos(az), rz * Math.sin(az)) * 0.95 / Math.max(0.35, Math.cos(el)), Math.max(1.5, (cy + ry * 0.8 - o.y) / Math.max(0.3, Math.sin(el))));
    const ln = near ? 5 : 3;
    const limb = branchPts(rng, o, dir, L * rng.range(0.8, 1.0), ln, new THREE.Vector3(0, P.upBias * 0.5, 0), P.gnarl);
    void tgt;
    tube(mb, limb, radiiOf(ln, tr[Math.round(t0 * tn)] * rng.range(0.55, 0.7), 0.03 * k), near ? 6 : 3, barkTile, swayY, aoBark);
    anchors.push(limb[limb.length - 1], at(limb, 0.75));
    const nt = Math.round(rng.range(P.twigs[0], P.twigs[1] + 0.99));
    for (let t = 0; t < nt; t++) {
      const tt = rng.range(0.35, 0.92), oo = at(limb, tt);
      const dd = dir.clone().add(randUnit(rng).multiplyScalar(0.9)).add(new THREE.Vector3(0, P.upBias * 0.3, 0)).normalize();
      const twL = L * rng.range(0.3, 0.5);
      const tw = branchPts(rng, oo, dd, twL, 3, new THREE.Vector3(0, P.upBias * 0.3, 0), P.gnarl * 1.2);
      if (near) tube(mb, tw, radiiOf(3, 0.045 * k, 0.015), 4, barkTile, swayY, aoBark);
      anchors.push(tw[1], tw[2], tw[3]);
    }
  }
  // crown cards: around anchors, pushed to the envelope shell, facing outward
  const nCards = P.cards[lod], size = P.size * k * (near ? 1 : 2.0);
  const ctr = new THREE.Vector3(0, cy, 0);
  const out = new THREE.Vector3(), upv = new THREE.Vector3(), face = new THREE.Vector3(), base = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let i = 0; i < nCards; i++) {
    const a = anchors[Math.floor(rng.next() * anchors.length)];
    base.copy(a).add(randUnit(rng, _p).multiplyScalar(rng.range(0, 0.9)));
    // ellipsoid-normalised radius: pull points that are too far in outward, too far out back in
    out.set((base.x - ctr.x) / rx, (base.y - ctr.y) / ry, (base.z - ctr.z) / rz);
    let rr = out.length();
    if (rr < 1e-3) { randUnit(rng, out); rr = 0.5; }
    const want = Math.min(1.0, Math.max(rng.range(0.55, 0.95), rr));
    out.multiplyScalar(want / rr);
    base.set(ctr.x + out.x * rx, ctr.y + out.y * ry, ctr.z + out.z * rz);
    if (base.y < P.th * k + 0.6) base.y = P.th * k + 0.6 + rng.range(0, 0.5);
    nrm.set(out.x / rx, out.y / ry * 0.85 + 0.45, out.z / rz).normalize();
    upv.copy(nrm).multiplyScalar(0.75).add(_q.set(0, P.upBias * 0.6, 0)).add(randUnit(rng, _p).multiplyScalar(0.55)).normalize();
    face.copy(randUnit(rng, _p)).sub(_q.copy(upv).multiplyScalar(_p.dot(upv))).normalize();
    // inner cards darker (self shadowing), lower cards a little darker too
    const ao = (0.6 + 0.4 * Math.min(1, want)) * (0.82 + 0.18 * Math.min(1, Math.max(0, (base.y - (cy - ry)) / (2 * ry))));
    base.addScaledVector(upv, -size * 0.25);
    card(mb, base, upv, face, size, size, leafRect, nrm, ao, 0.75 + 0.25 * want, rng.next() < 0.5);
  }
  return mb.build({ height: H, trunkR: P.r0 * k, crownR: Math.max(rx, rz) });
}

function cypressTree(seed, lod) {
  const rng = rngOf(seed * 104729 + 7), mb = new MeshBuilder(), near = lod === 0;
  const H = 9.5 * rng.range(0.9, 1.1), R = 0.62 * rng.range(0.85, 1.15), barkTile = cellRect('bark_pine').slice(0, 2), rect = cellRect('cypress');
  const prof = (y) => { const t = y / H; return t < 0.12 ? R * (0.6 + 0.4 * t / 0.12) : R * Math.pow(Math.max(0, 1 - (t - 0.12) / 0.88), 0.8) * (1 - 0.15 * Math.sin(t * 9)); };
  const swayY = (y) => Math.min(1, Math.pow(Math.max(0, y) / H, 2) * 0.9);
  const trunk = branchPts(rng, new THREE.Vector3(), new THREE.Vector3(rng.range(-0.03, 0.03), 1, rng.range(-0.03, 0.03)), H * 0.8, near ? 4 : 2, new THREE.Vector3(), 0.02);
  tube(mb, trunk, radiiOf(trunk.length - 1, 0.17, 0.04), near ? 7 : 5, barkTile, swayY, (y) => 0.6 + 0.4 * Math.min(1, y));
  const n = near ? 230 : 60, size = near ? 1.05 : 1.8;
  const base = new THREE.Vector3(), upv = new THREE.Vector3(), face = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const y = 0.5 + Math.pow(rng.next(), 1.15) * (H - 1.3);
    const a = rng.range(0, Math.PI * 2), rr = prof(y) * rng.range(0.6, 1.0);
    base.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    nrm.set(Math.cos(a), 0.35, Math.sin(a)).normalize();
    upv.set(Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35).add(randUnit(rng, _p).multiplyScalar(0.2)).normalize();
    face.set(-Math.sin(a), 0, Math.cos(a)).add(randUnit(rng, _p).multiplyScalar(0.5));
    face.sub(_q.copy(upv).multiplyScalar(face.dot(upv))).normalize();
    const ao = 0.55 + 0.45 * (rr / Math.max(0.01, prof(y)));
    base.y -= size * 0.3;
    card(mb, base, upv, face, size * 0.8, size, rect, nrm, ao, 0.8, rng.next() < 0.5);
  }
  return mb.build({ height: H, trunkR: 0.17, crownR: R });
}

function palmTree(seed, lod) {
  const rng = rngOf(seed * 15485863 + 3), mb = new MeshBuilder(), near = lod === 0;
  const H = 7.6 * rng.range(0.85, 1.15), barkTile = cellRect('bark_palm').slice(0, 2), rect = cellRect('palm');
  const swayY = (y) => Math.min(1, Math.pow(Math.max(0, y) / H, 2) * 0.45);
  const leanDir = new THREE.Vector3(rng.range(-1, 1), 0, rng.range(-1, 1)).normalize();
  const lean = rng.range(0.06, 0.2);
  const tn = near ? 8 : 4;
  const trunk = branchPts(rng, new THREE.Vector3(), new THREE.Vector3(leanDir.x * lean, 1, leanDir.z * lean), H, tn, new THREE.Vector3(-leanDir.x * lean * 0.6, 0, -leanDir.z * lean * 0.6), 0.01);
  const radii = radiiOf(tn, 0.27, 0.21); radii[0] = 0.36;
  tube(mb, trunk, radii, near ? 9 : 6, barkTile, swayY, (y) => 0.7 + 0.3 * Math.min(1, y / 1.5));
  const top = trunk[trunk.length - 1];
  const nf = near ? 28 : 14, ns = near ? 6 : 3;
  const [u0, v0, du, dv] = rect;
  const p = new THREE.Vector3(), d = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let f = 0; f < nf; f++) {
    const az = f * 2.39996 + rng.range(-0.2, 0.2);
    const age = f / nf;                       // 0 = young (up), 1 = old (drooping)
    const el = 1.0 - age * 1.45 + rng.range(-0.1, 0.1);
    const L = rng.range(3.0, 3.7) * (age < 0.15 ? 0.8 : 1), W = L * 0.62;
    d.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    side.set(-Math.sin(az), 0, Math.cos(az));
    p.copy(top).addScaledVector(d, 0.15);
    const rows = [];
    for (let s = 0; s <= ns; s++) {
      const t = s / ns;
      // the frond arches: direction rotates downward along its length
      const droop = t * t * (0.9 + age * 0.6);
      const dd = _q.copy(d).addScaledVector(_up, -droop).normalize().clone();
      if (s > 0) p.addScaledVector(dd, L / ns);
      up.crossVectors(side, dd).normalize();
      if (up.y < 0) up.negate();
      nrm.copy(up).multiplyScalar(0.7).addScaledVector(dd, 0.2).add(_q.set(0, 0.4, 0)).normalize();
      const sw = 0.4 + 0.6 * t, ao = 0.6 + 0.4 * Math.min(1, t * 2);
      const fold = near ? 0.1 : 0;          // V-shaped fold along the rachis
      const L0 = p.clone().addScaledVector(side, -W / 2).addScaledVector(up, -W * fold), M = p.clone(), R0 = p.clone().addScaledVector(side, W / 2).addScaledVector(up, -W * fold);
      const u = u0 + t * du;
      rows.push(near
        ? [mb.vert(L0, nrm, u, v0, ao, sw, null), mb.vert(M, nrm, u, v0 + dv * 0.5, ao, sw, null), mb.vert(R0, nrm, u, v0 + dv, ao, sw, null)]
        : [mb.vert(L0, nrm, u, v0, ao, sw, null), mb.vert(R0, nrm, u, v0 + dv, ao, sw, null)]);
    }
    for (let s = 0; s < ns; s++) for (let c = 0; c < rows[s].length - 1; c++) {
      const a = rows[s][c], b = rows[s][c + 1], cc = rows[s + 1][c + 1], dd2 = rows[s + 1][c];
      mb.tri(a, b, cc); mb.tri(a, cc, dd2);
    }
  }
  return mb.build({ height: H + 1.2, trunkR: 0.27, crownR: 3.2 });
}

function shrubTree(seed, lod) {
  const rng = rngOf(seed * 7727 + 11), mb = new MeshBuilder(), near = lod === 0;
  const R = 0.75 * rng.range(0.85, 1.15), Ry = 0.62 * rng.range(0.85, 1.15), rect = cellRect('shrub');
  const n = near ? 44 : 14, size = near ? 0.85 : 1.25;
  const base = new THREE.Vector3(), upv = new THREE.Vector3(), face = new THREE.Vector3(), nrm = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    randUnit(rng, o); o.y = Math.abs(o.y) * 0.9 + 0.1; o.normalize();
    const rr = rng.range(0.35, 0.85);
    base.set(o.x * R * rr, Math.max(0, o.y * Ry * rr + Ry * 0.2), o.z * R * rr);
    nrm.copy(o);
    upv.copy(o).add(_q.set(0, 0.6, 0)).add(randUnit(rng, _p).multiplyScalar(0.4)).normalize();
    face.copy(randUnit(rng, _p)).sub(_q.copy(upv).multiplyScalar(_p.dot(upv))).normalize();
    base.addScaledVector(upv, -size * 0.35);
    card(mb, base, upv, face, size, size, rect, nrm, 0.55 + 0.45 * rr, 0.5, rng.next() < 0.5);
  }
  return mb.build({ height: Ry * 1.6, trunkR: 0, crownR: R });
}

export const SPECIES = ['oak', 'beech', 'plane', 'olive', 'pine', 'cypress', 'palm', 'shrub'];
/** → { position, normal, uv, data, index, info } for species / variant / lod (0 near, 1 mid) */
export function generateTree(sp, variant, lod) {
  if (sp === 'cypress') return cypressTree(variant + 1, lod);
  if (sp === 'palm') return palmTree(variant + 1, lod);
  if (sp === 'shrub') return shrubTree(variant + 1, lod);
  return crownTree(sp, variant + 1, lod);
}
