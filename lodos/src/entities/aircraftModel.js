// Procedural aircraft models for the 'aircraft' system. Original designs:
//   'marti'  — Martı: high-wing single-engine four-seat light plane, ~9.4 m span, white with red cowl / stripe / tail,
//              registration TC-LDS, wing struts, tricycle gear with wheel fairings, two-blade propeller.
//   'simsek' — Şimşek: small single-seat jet trainer, swept low wing, bubble canopy, grey with a red lightning stripe.
// Local frame: +Z forward, +Y up, +X LEFT, origin at the CG (wheels touch at y = −def.gearH).
//
//   buildAircraftModel(def) → {
//     group,                                  root (put it at the CG, quaternion = attitude)
//     setControls(pitch, roll, yaw)           control-surface deflection (−1..1, + = nose up / roll right / yaw right)
//     setEngine(rpm 0..1, dt)                 propeller spin + blur disc / jet exhaust glow
//     setLights(night 0..1, time)             nav lights (red left / green right / white tail), wing strobes, red beacon
//     setWreck()                              burnt look (after a crash), prop stopped
//     dispose()
//   }
// Cost: ≈ 9–11 draw calls by day (merged body / dark / glass / registration + moving surfaces), +5 glow sprites at night.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _c = new THREE.Color();

/** Strip uvs, make non-indexed, paint a flat vertex colour. */
function paint(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  geo.deleteAttribute('uv');
  const n = geo.attributes.position.count, col = new Float32Array(n * 3);
  _c.setHex(hex);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
/** Transform in place: translate, Euler XYZ rotate, scale. */
function xf(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
  _m.compose(_p, _q, _s);
  geo.applyMatrix4(_m);
  return geo;
}
const box = (w, h, d, hex, x, y, z, rx, ry, rz) => xf(paint(new THREE.BoxGeometry(w, h, d), hex), x, y, z, rx, ry, rz);
const cyl = (rt, rb, h, seg, hex) => paint(new THREE.CylinderGeometry(rt, rb, h, seg), hex);

/** Rod between two points (cylinder). */
function rod(a, b, r, hex, seg = 6) {
  const g = cyl(r, r, 1, seg, hex);
  const d = _p.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  g.scale(1, len, 1);
  _q.setFromUnitVectors(_s.set(0, 1, 0), d.normalize());
  _m.compose(_p.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _s.set(1, 1, 1));
  g.applyMatrix4(_m);
  return g;
}

/**
 * Lofted body through rounded-rectangle sections [z, halfW, halfH, yCentre]. colorAt(z, y, x) → hex per vertex.
 * Both ends are capped.
 */
function loft(sections, colorAt, seg = 16, exp = 2.6) {
  const ring = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    ring.push([Math.sign(c) * Math.pow(Math.abs(c), 2 / exp), Math.sign(s) * Math.pow(Math.abs(s), 2 / exp)]);
  }
  const pos = [], col = [], idx = [];
  for (const [z, hw, hh, yc] of sections) {
    for (const [rx, ry] of ring) {
      const x = rx * hw, y = yc + ry * hh;
      pos.push(x, y, z);
      _c.setHex(colorAt(z, y, x, ry)); col.push(_c.r, _c.g, _c.b);
    }
  }
  const S = sections.length;
  for (let k = 0; k < S - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i, b = k * seg + ((i + 1) % seg), c = a + seg, d = b + seg;
      idx.push(a, c, b, b, c, d);
    }
  }
  // caps (fan around the section centre)
  for (const [k, flip] of [[0, true], [S - 1, false]]) {
    const [z, , , yc] = sections[k];
    const ci = pos.length / 3;
    pos.push(0, yc, z);
    _c.setHex(colorAt(z, yc, 0, 0)); col.push(_c.r, _c.g, _c.b);
    for (let i = 0; i < seg; i++) {
      const a = k * seg + i, b = k * seg + ((i + 1) % seg);
      if (flip) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Flat polygon in the local YZ plane (pts [[z, y]]), extruded `thick` along X (centred). */
function finShape(pts, thick, hex) {
  const sh = new THREE.Shape();
  sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false });
  // shape X → world Z, shape Y → world Y, extrude Z → world X
  g.applyMatrix4(_m.set(0, 0, -1, thick / 2, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
  return paint(g, hex);
}
const mir = (pts, s) => (s > 0 ? pts : pts.map(([x, z]) => [-x, z]));
/** Flat polygon in the local XZ plane (pts [[x, z]]) with thickness along Y (centred). */
function planShape(pts, thick, hex) {
  const sh = new THREE.Shape();
  sh.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false });
  // shape X → X, shape Y → Z, extrude → Y
  g.applyMatrix4(_m.set(1, 0, 0, 0, 0, 0, -1, thick / 2, 0, 1, 0, 0, 0, 0, 0, 1));
  return paint(g, hex);
}

function regTexture(text) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const x = cv.getContext('2d');
  if (!x) return null;
  x.clearRect(0, 0, 256, 64);
  x.fillStyle = '#1b1f2a';
  x.font = 'bold 50px Arial, Helvetica, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 128, 35);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

let glowTex = null;
function glowTexture() {
  if (glowTex || typeof document === 'undefined') return glowTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const x = cv.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(cv);
  return glowTex;
}

const WHITE = 0xf2f3f0, RED = 0xc8202a, DARK = 0x24282d, GREY = 0x8a9097, TYRE = 0x16181a;
const NAV_RED = 0xff3030, NAV_GREEN = 0x30ff60, NAV_WHITE = 0xffffff;

export function buildAircraftModel(def) {
  const group = new THREE.Group();
  group.name = 'aircraft:' + def.id;
  const jet = def.kind === 'jet';
  const body = [], dark = [], glass = [];
  const mats = [];
  const mk = (m) => { mats.push(m); return m; };
  const bodyMat = mk(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12 }));
  const darkMat = mk(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0.2 }));
  const glassMat = mk(new THREE.MeshStandardMaterial({ color: 0x1c2b3a, roughness: 0.08, metalness: 0.6 }));
  const geos = [];
  const mesh = (g, m, shadow = true) => { geos.push(g); const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = false; return o; };
  const lowY = -def.gearH;
  const lights = [];   // [{ x, y, z, color, kind: 'nav'|'strobe'|'beacon' }]

  const moving = {};
  /** A control surface: geometry built around its hinge line (local origin), placed at the hinge. */
  function surface(name, g, x, y, z, rx = 0, ry = 0, rz = 0) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    pivot.rotation.set(rx, ry, rz);
    const inner = new THREE.Group();
    inner.add(mesh(g, bodyMat));
    pivot.add(inner);
    group.add(pivot);
    moving[name] = inner;
  }

  if (!jet) {
    // ------------------------------------------------------------------ Martı (high-wing prop)
    const secs = [
      [3.36, 0.36, 0.34, 0.12], [3.1, 0.5, 0.5, 0.14], [2.6, 0.56, 0.6, 0.2], [1.7, 0.6, 0.74, 0.3],
      [0.9, 0.6, 0.8, 0.34], [-0.4, 0.58, 0.78, 0.34], [-1.3, 0.5, 0.66, 0.36], [-2.4, 0.32, 0.46, 0.42],
      [-3.5, 0.18, 0.32, 0.5], [-4.3, 0.1, 0.24, 0.56],
    ];
    body.push(loft(secs, (z, y, x, ry) => {
      if (z > 2.2) return RED;                                    // cowl
      if (z < 1.9 && y > -0.02 && y < 0.17) return RED;          // cheat line
      if (z < 1.9 && y > 0.21 && y < 0.26) return 0x2a2e36;      // pin stripe
      if (ry < -0.85 && z < 0.9) return 0xd8dadb;                 // belly
      return WHITE;
    }));
    // windows: windscreen + side glass
    const ws = new THREE.PlaneGeometry(1.02, 0.78);
    ws.deleteAttribute('uv');
    xf(ws, 0, 0.86, 1.28, -0.95);
    glass.push(ws);
    for (const s of [1, -1]) {
      glass.push(xf(new THREE.BoxGeometry(0.03, 0.42, 1.25), s * 0.585, 0.77, 0.25, 0, s * 0.02, 0));
      glass.push(xf(new THREE.BoxGeometry(0.03, 0.34, 0.6), s * 0.53, 0.74, -0.85, 0, s * 0.12, 0));
    }
    // wing (two panels with dihedral), red tips, inboard flaps (fixed), struts
    const wy = 1.2, span = def.span / 2;
    for (const s of [1, -1]) {
      const panel = planShape(mir([[0.1, 0.95], [span - 0.15, 0.85], [span - 0.15, -0.42], [0.1, -0.42]], s), 0.16, WHITE);
      xf(panel, 0, wy, 0, 0, 0, s * 0.03);
      body.push(panel);
      body.push(box(0.32, 0.17, 1.38, RED, s * (span - 0.02), wy + (span - 0.02) * 0.03, 0.22, 0, 0, s * 0.03));
      body.push(box(2.0, 0.08, 0.3, WHITE, s * 1.5, wy - 0.03 + 1.5 * 0.03, -0.57, 0, 0, s * 0.03));
      dark.push(rod([s * 0.5, -0.32, 0.35], [s * 2.7, wy - 0.06 + 2.7 * 0.03, 0.32], 0.045, GREY));
      dark.push(rod([s * 0.5, -0.32, 0.25], [s * 2.6, wy - 0.06 + 2.6 * 0.03, -0.15], 0.035, GREY));
      // ailerons (hinge on the trailing edge, outer panel)
      const ail = box(1.9, 0.07, 0.34, WHITE, 0, 0, -0.17);
      surface(s > 0 ? 'ailL' : 'ailR', ail, s * 3.55, wy - 0.03 + 3.55 * 0.03, -0.43, 0, 0, s * 0.03);
      lights.push({ x: s * (span + 0.13), y: wy + span * 0.03, z: 0.35, color: s > 0 ? NAV_RED : NAV_GREEN, kind: 'nav' });
      lights.push({ x: s * (span + 0.12), y: wy + span * 0.03, z: -0.25, color: NAV_WHITE, kind: 'strobe' });
      body.push(box(0.08, 0.08, 0.12, s > 0 ? NAV_RED : NAV_GREEN, s * (span + 0.13), wy + span * 0.03, 0.35));
    }
    // cabin roof fairing under the wing root
    body.push(box(1.0, 0.16, 1.5, WHITE, 0, 1.08, 0.2));
    // tail: fin (red) + rudder, stabiliser + elevator
    body.push(finShape([[-3.0, 0.62], [-4.05, 0.62], [-4.2, 2.1], [-3.7, 2.1]], 0.1, RED));
    body.push(finShape([[-1.9, 0.82], [-3.05, 0.62], [-3.1, 0.82]], 0.08, WHITE));   // dorsal fillet
    surface('rudder', finShape([[0, 0.66], [-0.42, 0.7], [-0.38, 1.98], [0, 2.05]], 0.08, RED), 0, 0, -4.07);
    body.push(planShape([[0.12, -3.35], [1.75, -3.6], [1.75, -4.05], [0.12, -4.05]], 0.07, WHITE));
    body.push(planShape([[-0.12, -3.35], [-1.75, -3.6], [-1.75, -4.05], [-0.12, -4.05]], 0.07, WHITE));
    for (const s of [1, -1]) body.push(box(0.12, 0.08, 0.5, RED, s * 1.78, 0.55, -3.82));
    surface('elev', box(3.4, 0.06, 0.34, WHITE, 0, 0, -0.17), 0, 0.55, -4.06);
    body.push(box(0.06, 0.06, 0.1, NAV_WHITE, 0, 0.62, -4.5));
    lights.push({ x: 0, y: 0.62, z: -4.52, color: NAV_WHITE, kind: 'nav' });
    lights.push({ x: 0, y: 2.16, z: -3.95, color: NAV_RED, kind: 'beacon' });
    body.push(box(0.1, 0.08, 0.16, NAV_RED, 0, 2.14, -3.95));
    // landing gear: nose leg + main spring legs, wheels, fairings
    const wr = 0.25, wcy = lowY + wr;
    dark.push(rod([0, -0.2, 2.35], [0, wcy, 2.38], 0.05, GREY));
    for (const [x, z, s] of [[0, 2.38, 0], [1.1, -0.15, 1], [-1.1, -0.15, -1]]) {
      dark.push(xf(cyl(wr, wr, 0.15, 14, TYRE), x, wcy, z, 0, 0, Math.PI / 2));
      body.push(xf(paint(new THREE.SphereGeometry(1, 12, 8), WHITE), x, wcy + 0.04, z - 0.05, 0, 0, 0, 0.13, 0.3, 0.62));
      if (s) dark.push(rod([s * 0.45, -0.42, -0.1], [x, wcy + 0.05, z], 0.05, GREY));
    }
    // propeller: spinner + two blades (spin group) + blur disc
    const spin = new THREE.Group();
    spin.position.set(0, 0.12, 3.42);
    const spinner = xf(paint(new THREE.ConeGeometry(0.2, 0.42, 14), RED), 0, 0, 0.16, Math.PI / 2, 0, 0);
    spin.add(mesh(spinner, bodyMat));
    const blades = [];
    for (const s of [1, -1]) {
      const b = box(0.13, 0.86, 0.035, DARK, 0, s * 0.5, 0.02, 0, s * 0.18, 0);
      blades.push(b, box(0.135, 0.12, 0.04, 0xf0c020, 0, s * 0.89, 0.02));
    }
    const bladeMesh = mesh(mergeGeometries(blades), darkMat);
    spin.add(bladeMesh);
    group.add(spin);
    moving.spin = spin; moving.blades = bladeMesh;
    const blurMat = mk(new THREE.MeshBasicMaterial({ color: 0x2a2c30, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    const blur = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.97, 28), blurMat);
    geos.push(blur.geometry);
    blur.position.set(0, 0.12, 3.44);
    blur.visible = false;
    group.add(blur);
    moving.blur = blur; moving.blurMat = blurMat;
  } else {
    // ------------------------------------------------------------------ Şimşek (jet trainer)
    const BODY = 0xb9c0c6, STRIPE = 0xd0242e;
    const secs = [
      [4.75, 0.05, 0.05, 0.05], [4.3, 0.22, 0.22, 0.05], [3.4, 0.42, 0.42, 0.08], [2.2, 0.55, 0.55, 0.12],
      [0.8, 0.62, 0.6, 0.12], [-0.8, 0.66, 0.58, 0.1], [-2.6, 0.56, 0.5, 0.12], [-4.2, 0.42, 0.42, 0.18], [-4.85, 0.38, 0.38, 0.2],
    ];
    body.push(loft(secs, (z, y, x, ry) => {
      const zig = 0.05 + 0.12 * Math.abs(((z * 0.7) % 1 + 1) % 1 - 0.5);       // lightning zig-zag
      if (y > zig - 0.05 && y < zig + 0.09 && z < 3.2 && z > -4.0) return STRIPE;
      if (ry < -0.8) return 0x9aa1a7;
      return z > 4.1 ? 0x30343a : BODY;
    }));
    // canopy
    const can = xf(paint(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0xffffff), 0, 0.5, 1.6, 0, 0, 0, 0.42, 0.42, 1.25);
    can.deleteAttribute('color');
    glass.push(can);
    // swept wing, red tips
    for (const s of [1, -1]) {
      const w = planShape(mir([[0.4, 1.0], [def.span / 2, -0.9], [def.span / 2, -1.55], [0.4, -1.8]], s), 0.14, BODY);
      xf(w, 0, -0.18, 0, 0, 0, -s * 0.04);
      body.push(w);
      body.push(box(0.22, 0.16, 0.66, STRIPE, s * (def.span / 2 - 0.05), -0.18 - (def.span / 2) * 0.04, -1.22, 0, 0, -s * 0.04));
      const ail = box(1.4, 0.06, 0.3, BODY, 0, 0, -0.15);
      surface(s > 0 ? 'ailL' : 'ailR', ail, s * 2.9, -0.2 - 2.9 * 0.04, -1.48, 0, 0, -s * 0.04);
      lights.push({ x: s * (def.span / 2 + 0.12), y: -0.18 - (def.span / 2) * 0.04, z: -1.2, color: s > 0 ? NAV_RED : NAV_GREEN, kind: 'nav' });
      lights.push({ x: s * (def.span / 2 + 0.12), y: -0.18 - (def.span / 2) * 0.04, z: -1.5, color: NAV_WHITE, kind: 'strobe' });
      // intakes
      body.push(xf(paint(new THREE.CylinderGeometry(0.22, 0.26, 1.4, 12, 1, true), 0x5b6168), s * 0.62, 0.0, 1.1, Math.PI / 2, 0, 0));
    }
    body.push(finShape([[-2.6, 0.45], [-4.4, 0.45], [-4.9, 2.2], [-4.2, 2.2]], 0.1, BODY));
    body.push(finShape([[-3.6, 1.6], [-4.45, 1.62], [-4.6, 2.18], [-4.25, 2.18]], 0.11, STRIPE));
    surface('rudder', finShape([[0, 0.5], [-0.35, 0.55], [-0.3, 1.9], [0, 1.95]], 0.08, BODY), 0, 0.1, -4.45);
    for (const s of [1, -1]) {
      const st = planShape(mir([[0.2, -3.6], [1.9, -4.5], [1.9, -4.85], [0.2, -4.85]], s), 0.07, BODY);
      body.push(xf(st, 0, 0.3, 0));
    }
    surface('elev', box(3.6, 0.06, 0.3, BODY, 0, 0, -0.15), 0, 0.3, -4.85);
    body.push(box(0.06, 0.06, 0.1, NAV_WHITE, 0, 2.2, -4.95));
    lights.push({ x: 0, y: 2.2, z: -4.97, color: NAV_WHITE, kind: 'nav' });
    lights.push({ x: 0, y: -0.55, z: -1.0, color: NAV_RED, kind: 'beacon' });
    // gear
    const wr = 0.24, wcy = lowY + wr;
    for (const [x, z] of [[0, 3.1], [1.15, -1.0], [-1.15, -1.0]]) {
      dark.push(xf(cyl(wr, wr, 0.16, 14, TYRE), x, wcy, z, 0, 0, Math.PI / 2));
      dark.push(rod([x * 0.8, -0.4, z], [x, wcy, z], 0.05, GREY));
    }
    // exhaust nozzle + glow
    dark.push(xf(paint(new THREE.CylinderGeometry(0.3, 0.36, 0.4, 14, 1, true), 0x3a3d40), 0, 0.2, -5.0, Math.PI / 2, 0, 0));
    const glowMat = mk(new THREE.MeshBasicMaterial({ color: 0xff8a3a, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending }));
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.29, 16), glowMat);
    geos.push(glow.geometry);
    glow.position.set(0, 0.2, -5.12); glow.rotation.y = Math.PI;
    group.add(glow);
    moving.glow = glow; moving.glowMat = glowMat;
  }

  // ---- merged static meshes
  const bodyMesh = mesh(mergeGeometries(body), bodyMat);
  group.add(bodyMesh);
  const darkMesh = mesh(mergeGeometries(dark), darkMat);
  group.add(darkMesh);
  const glassMesh = mesh(mergeGeometries(glass.map((g) => { if (g.index) g = g.toNonIndexed(); if (g.attributes.uv) g.deleteAttribute('uv'); return g; })), glassMat, false);
  group.add(glassMesh);

  // ---- registration on both fuselage sides
  const tex = regTexture(def.reg || '');
  if (tex) {
    const regMat = mk(new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.3, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    const z0 = jet ? -2.2 : -1.95, hw = jet ? 0.6 : 0.43, y0 = jet ? 0.5 : 0.48, w = jet ? 1.6 : 1.5, taper = jet ? 0.06 : 0.17;
    for (const s of [1, -1]) {
      const g = new THREE.PlaneGeometry(w, w / 4);
      g.rotateY(s * Math.PI / 2 + s * taper);
      g.translate(s * (hw + 0.02), y0, z0);
      geos.push(g);
      const m = new THREE.Mesh(g, regMat);
      m.renderOrder = 2;
      group.add(m);
    }
  }

  // ---- lights: glow sprites (night only)
  const gTex = glowTexture();
  const sprites = [];
  for (const L of lights) {
    const m = mk(new THREE.SpriteMaterial({ map: gTex, color: L.color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
    const sp = new THREE.Sprite(m);
    sp.position.set(L.x, L.y, L.z);
    const size = L.kind === 'strobe' ? 2.4 : L.kind === 'beacon' ? 1.6 : 1.1;
    sp.scale.setScalar(size);
    sp.visible = false;
    sp.renderOrder = 3;
    group.add(sp);
    sprites.push({ sp, m, kind: L.kind, size, phase: L.kind === 'strobe' ? 0 : L.kind === 'beacon' ? 0.4 : 0 });
  }

  let propAngle = 0, wrecked = false, lastCtl = '';
  const api = {
    group,
    meshes: { body: bodyMesh, dark: darkMesh, glass: glassMesh },
    setControls(pitch, roll, yaw) {
      const key = (pitch * 50 | 0) + ',' + (roll * 50 | 0) + ',' + (yaw * 50 | 0);
      if (key === lastCtl) return;
      lastCtl = key;
      // elevator: trailing edge up for nose up (rotation about +X lifts the trailing edge (−Z) when negative)
      if (moving.elev) moving.elev.rotation.x = pitch * 0.38;
      // aileron on the side that goes down travels up; roll right = right wing (−X) down → right aileron up
      if (moving.ailL) moving.ailL.rotation.x = -roll * 0.32;
      if (moving.ailR) moving.ailR.rotation.x = roll * 0.32;
      if (moving.rudder) moving.rudder.rotation.y = yaw * 0.42;
    },
    setEngine(rpm, dt) {
      if (wrecked) return;
      if (moving.spin) {
        propAngle = (propAngle + rpm * 46 * dt) % (Math.PI * 2);
        moving.spin.rotation.z = propAngle;
        const blurOn = rpm > 0.25;
        moving.blades.visible = rpm < 0.45;
        moving.blur.visible = blurOn;
        if (blurOn) moving.blurMat.opacity = Math.min(0.42, (rpm - 0.25) * 1.2);
      }
      if (moving.glow) { moving.glowMat.opacity = 0.12 + rpm * 0.75; moving.glow.scale.setScalar(0.8 + rpm * 0.4); }
    },
    setLights(night, t) {
      const on = night > 0.2 && !wrecked;
      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i];
        if (!on) { if (s.sp.visible) s.sp.visible = false; continue; }
        let a;
        if (s.kind === 'nav') a = 0.85;
        else if (s.kind === 'strobe') { const ph = (t + s.phase) % 1.2; a = ph < 0.06 || (ph > 0.16 && ph < 0.22) ? 1 : 0; }
        else { const ph = (t + s.phase) % 1.0; a = ph < 0.18 ? 1 - ph / 0.18 : 0; }
        a *= Math.min(1, (night - 0.2) * 2.5);
        const vis = a > 0.02;
        if (s.sp.visible !== vis) s.sp.visible = vis;
        if (vis) s.m.opacity = a;
      }
    },
    setWreck() {
      if (wrecked) return;
      wrecked = true;
      bodyMat.color.setHex(0x3a3330); bodyMat.roughness = 0.95; bodyMat.metalness = 0;
      darkMat.color.setHex(0x55504c);
      glassMat.color.setHex(0x0b0b0b);
      if (moving.blur) moving.blur.visible = false;
      if (moving.blades) moving.blades.visible = true;
      if (moving.spin) moving.spin.rotation.z = 0.6;
      if (moving.glow) moving.glow.visible = false;
      for (const s of sprites) s.sp.visible = false;
    },
    dispose() {
      if (group.parent) group.parent.remove(group);
      for (const g of geos) g.dispose();
      for (const m of mats) { if (m.map && m.map !== glowTex) m.map.dispose(); m.dispose(); }
    },
  };
  return api;
}
