// Procedural geometry of the LODOS (İstanbul) landmarks. Each builder returns a merged BufferGeometry (propGeo.js Geo:
// vertex colours + "aux" = night glow 0..1) in the landmark's LOCAL frame: origin on the ground at the landmark
// position, +Y up, local +Z = the landmark's yaw direction. Sizes follow layout.landmarks (size = height).
import * as THREE from 'three';
import { Geo } from './propGeo.js';

const TAU = Math.PI * 2;
/** Masonry aux (landmarks.js shader): aux ≤ −1 draws coursed ashlar + weathering on the vertex colour; the night glow
 *  rides on top (aux = −1 − glow). */
export const STONE_AUX = (glow = 0) => -1 - glow;
const STONE = 0xcbbf9f, WHITE = 0xf1eee6, RED = 0xb8322a, DARK = 0x2b2f33, STEEL = 0x8b9197, GLASS = 0xffe2a6;

// ------------------------------------------------------------------------------------------------ lighthouse (32 m)
export const LIGHTHOUSE = { lampY: 27.2, radius: 3.6 };
export function buildLighthouse() {
  const g = new Geo();
  g.cyl(5.2, 5.8, 1.6, 10, 0, 0, 0, 0x9c9584).cyl(4.3, 4.6, 0.6, 10, 0, 1.6, 0, 0xb5ae9b);
  const bands = 6, y0 = 2.2, H = 21.6;
  for (let i = 0; i < bands; i++) {
    const t0 = i / bands, t1 = (i + 1) / bands, r0 = 3.5 - 1.25 * t0, r1 = 3.5 - 1.25 * t1;
    g.cyl(r1, r0, H / bands, 14, 0, y0 + t0 * H, 0, i % 2 ? RED : WHITE);
  }
  g.box(1.2, 2.3, 0.3, 0, 3.3, 3.42, 0x3b2a1e);
  for (let i = 0; i < 3; i++) g.box(0.5, 0.9, 0.2, 0, 8.5 + i * 5.2, 3.0 - i * 0.3, 0x1c2630, { aux: 0.5 });
  g.cyl(3.5, 2.6, 0.5, 14, 0, 23.8, 0, DARK).cyl(3.5, 3.5, 0.12, 14, 0, 24.3, 0, 0x555a5e);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU; g.box(0.06, 1.0, 0.06, Math.cos(a) * 3.35, 24.9, Math.sin(a) * 3.35, DARK); }
  g.cyl(3.4, 3.4, 0.07, 14, 0, 25.4, 0, DARK, { open: true });
  g.cyl(1.9, 2.1, 1.0, 12, 0, 24.4, 0, WHITE).cyl(1.75, 1.75, 2.9, 10, 0, 25.4, 0, GLASS, { aux: 1 });
  for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; g.box(0.09, 2.9, 0.09, Math.cos(a) * 1.78, 26.85, Math.sin(a) * 1.78, DARK); }
  g.cyl(0.25, 2.25, 2.1, 12, 0, 28.3, 0, RED).cyl(0.2, 0.3, 0.5, 6, 0, 30.4, 0, DARK).cyl(0.03, 0.03, 1.2, 4, 0, 30.9, 0, DARK);
  // keeper's house
  g.box(7, 3.4, 5.2, -7.6, 1.7, 0.5, WHITE).box(1.0, 2.0, 0.2, -6.2, 1.0, 3.12, 0x3b2a1e);
  for (const x of [-9.6, -8.0]) g.box(0.9, 1.0, 0.2, x, 2.0, 3.12, 0x1c2630, { aux: 0.8 });
  g.strip([[-11.3, 3.4, -2.3], [-11.3, 5.3, 0.5], [-11.3, 3.4, 3.3]], [[-3.9, 3.4, -2.3], [-3.9, 5.3, 0.5], [-3.9, 3.4, 3.3]], 0xa8472f);
  g.box(0.7, 1.4, 0.7, -9.5, 5.2, -0.6, 0x9c9584);
  return g.build();
}
/** Two opposite additive light cones (unit brightness at the lamp, fading to nothing), axis along ±Z, origin at the lamp. */
export function buildBeam(length = 120) {
  const g = new Geo();
  for (const s of [1, -1]) {
    const c = new THREE.CylinderGeometry(7.5, 0.5, length, 10, 1, true); c.rotateX(s * Math.PI / 2); c.translate(0, 0, s * (length / 2 + 1));
    g.add(c, 0, 0, 0, 0xfff2cf);
  }
  const geo = g.build(), P = geo.attributes.position, C = geo.attributes.color;
  for (let i = 0; i < P.count; i++) { const k = Math.pow(Math.max(0, 1 - Math.abs(P.getZ(i)) / (length + 1)), 1.6); C.setXYZ(i, k, k * 0.95, k * 0.8); }
  return geo;
}

// ------------------------------------------------------------------------------------------------ clock tower (28 m)
export const CLOCK = { dialY: 19.6, dialR: 1.75, half: 2.42 };
export function buildClockTower() {
  const g = new Geo();
  g.box(8, 0.5, 8, 0, 0.25, 0, 0xa59c86).box(6.6, 0.5, 6.6, 0, 0.75, 0, 0xb3aa93).box(5.4, 2.6, 5.4, 0, 2.3, 0, 0xbfb394);
  g.box(4.4, 12.4, 4.4, 0, 9.8, 0, STONE);
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.box(0.6, 15, 0.6, x * 2.2, 8.5, z * 2.2, 0xb9ad8c);
  g.box(5.6, 0.5, 5.6, 0, 16.2, 0, 0xa59c86).box(6.4, 0.25, 6.4, 0, 16.55, 0, 0x8f8672);
  for (let s = 0; s < 4; s++) {
    const a = s * Math.PI / 2, sx = Math.sin(a), cx = Math.cos(a);
    g.box(1.3, 2.6, 0.25, sx * 2.62, 2.5, cx * 2.62, 0x33261c, { ry: a });
    for (const y of [7, 11.5]) g.box(0.6, 1.6, 0.2, sx * 2.22, y, cx * 2.22, 0x1c2630, { ry: a, aux: s % 2 ? 0.7 : 0 });
    for (let i = -3; i <= 3; i++) g.box(0.1, 0.9, 0.1, sx * 3.1 + cx * i * 0.95, 17.1, cx * 3.1 - sx * i * 0.95, DARK);
    g.box(6.3, 0.1, 0.1, sx * 3.1, 17.55, cx * 3.1, DARK, { ry: a });
  }
  g.box(4.8, 4.6, 4.8, 0, 19.2, 0, 0xd6caa8).box(5.5, 0.4, 5.5, 0, 21.7, 0, 0xa59c86);
  g.cyl(0.2, 3.7, 4.6, 4, 0, 21.9, 0, 0x3f7d6b, { ry: Math.PI / 4 }).cyl(0.22, 0.22, 0.4, 6, 0, 26.4, 0, 0xc9a44c).cyl(0.03, 0.05, 1.3, 4, 0, 26.7, 0, 0xc9a44c);
  return g.build();
}
/** Four dial quads (uv 0..1), one per face. */
export function buildDials() {
  const g = new Geo(), s = CLOCK.dialR * 2;
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.quad(s, s, Math.sin(a) * CLOCK.half, CLOCK.dialY, Math.cos(a) * CLOCK.half, 0xffffff, { ry: a }); }
  return g.build();
}

// ------------------------------------------------------------------------------------------------ ferris wheel (46 m)
export const FERRIS = { radius: 19.5, hubY: 23.5, cabins: 18, half: 1.25 };
export function buildFerrisBase() {
  const g = new Geo(), F = FERRIS;
  g.box(30, 0.5, 9, 0, 0.25, 0, 0x7d8388);
  for (const z of [-3.1, 3.1]) {
    for (const x of [-10.5, 10.5]) g.beam([x, 0.5, z * 1.25], [0, F.hubY, z], 0.75, WHITE);
    g.beam([-5.2, 12, z * 1.12], [5.2, 12, z * 1.12], 0.4, WHITE);
  }
  g.cyl(0.9, 0.9, 7.4, 10, 0, F.hubY, -3.7, 0xd9412f, { rx: Math.PI / 2 });
  g.box(5, 3, 3.4, -11.5, 2, 7.2, 0xf2c230).box(5.6, 0.3, 4, -11.5, 3.65, 7.2, 0xd9412f).box(3.4, 1.3, 0.1, -11.5, 2.2, 8.92, 0x1c2630, { aux: 0.9 });
  g.box(9, 0.9, 3.2, 0, 0.95, 5.4, 0x8a5a36);
  return g.build();
}
export function buildFerrisWheel() {
  const g = new Geo(), F = FERRIS, N = 36, R = F.radius;
  const bulbs = [0xffe2a6, 0xff6fa5, 0x6fd8ff];
  for (const z of [-F.half, F.half]) {
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * TAU, a1 = ((i + 1) / N) * TAU;
      g.beam([Math.cos(a0) * R, Math.sin(a0) * R, z], [Math.cos(a1) * R, Math.sin(a1) * R, z], 0.26, WHITE);
      g.beam([Math.cos(a0) * R * 0.62, Math.sin(a0) * R * 0.62, z], [Math.cos(a1) * R * 0.62, Math.sin(a1) * R * 0.62, z], 0.14, WHITE);
      if (i % 2 === 0) g.beam([0, 0, z * 0.8], [Math.cos(a0) * R, Math.sin(a0) * R, z], 0.13, 0xe6e2d8);
      g.box(0.3, 0.3, 0.16, Math.cos(a0) * (R + 0.05), Math.sin(a0) * (R + 0.05), z + Math.sign(z) * 0.18, bulbs[i % 3], { aux: 1, rz: a0 });
    }
  }
  for (let i = 0; i < F.cabins; i++) { const a = (i / F.cabins) * TAU; g.beam([Math.cos(a) * R, Math.sin(a) * R, -F.half], [Math.cos(a) * R, Math.sin(a) * R, F.half], 0.18, 0xd9412f); }
  g.cyl(1.5, 1.5, 3.0, 12, 0, 0, -1.5, 0xf2c230, { rx: Math.PI / 2 });
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; g.box(0.5, 0.5, 0.2, Math.cos(a) * 1.9, Math.sin(a) * 1.9, 1.56, 0xffe2a6, { aux: 1 }); }
  return g.build();
}
/** Gondola hanging from a pivot at the origin (white so the instance colour tints it). */
export function buildGondola() {
  const g = new Geo();
  g.box(0.1, 0.8, 0.1, 0, -0.4, 0, STEEL).box(2.0, 0.14, 1.7, 0, -0.85, 0, 0xd8d4c8).box(1.9, 0.95, 1.6, 0, -2.5, 0, 0xffffff).box(2.0, 0.12, 1.7, 0, -3.02, 0, 0xbdb8aa);
  for (const [x, z] of [[-0.9, -0.75], [0.9, -0.75], [0.9, 0.75], [-0.9, 0.75]]) g.box(0.08, 1.2, 0.08, x, -1.45, z, 0xd8d4c8);
  g.box(1.5, 0.5, 0.05, 0, -1.6, 0.8, 0xffe2a6, { aux: 0.6 }).box(1.5, 0.5, 0.05, 0, -1.6, -0.8, 0xffe2a6, { aux: 0.6 });
  return g.build();
}

// ------------------------------------------------------------------------------------------------ quay crane (55 m)
export const CRANE = { legs: [[-9, -8], [9, -8], [9, 8], [-9, 8]], top: 55 };
/** Ship-to-shore gantry crane. Local +Z is the waterside (boom over the ship). White-ish so the instance colour paints it. */
export function buildCrane() {
  const g = new Geo(), C = 0xffffff, D = 0xc9c9c9, yT = 38;
  for (const [x, z] of CRANE.legs) g.box(1.5, yT, 1.5, x, yT / 2, z, C).box(2.6, 1.2, 4.2, x, 0.6, z, 0x30343a);
  for (const z of [-8, 8]) g.box(19.5, 1.3, 1.3, 0, 13, z, C).box(19.5, 1.5, 1.5, 0, yT, z, C).beam([-9, 13.6, z], [9, yT - 0.8, z], 0.7, D).beam([9, 13.6, z], [-9, yT - 0.8, z], 0.7, D);
  for (const x of [-9, 9]) g.box(1.3, 1.3, 17.5, x, 13, 0, C).box(1.3, 1.3, 17.5, x, yT, 0, C);
  // boom girder: landside −26 … waterside +46
  for (const x of [-3.2, 3.2]) g.box(1.1, 2.2, 72, x, yT + 2.2, 10, C);
  for (let z = -26; z <= 46; z += 8) g.box(7.5, 0.5, 0.5, 0, yT + 3.2, z, D);
  // A-frame + stays
  for (const x of [-3.2, 3.2]) {
    g.beam([x, yT + 3, 8], [x * 0.3, CRANE.top, 3], 1.0, C).beam([x, yT + 3, -8], [x * 0.3, CRANE.top, 3], 0.9, C);
    g.beam([x * 0.3, CRANE.top, 3], [x, yT + 3.4, 44], 0.3, D).beam([x * 0.3, CRANE.top, 3], [x, yT + 3.4, 24], 0.3, D).beam([x * 0.3, CRANE.top, 3], [x, yT + 3.4, -25], 0.3, D);
  }
  g.box(9.5, 5, 9, 0, yT + 6, -14, 0xe8e8e8).box(9.9, 0.4, 9.4, 0, yT + 8.7, -14, 0x8b9197);
  // trolley, cab, spreader
  g.box(6, 1.4, 5, 0, yT + 0.6, 26, 0x30343a).box(2.6, 2.4, 3, 2.2, yT - 1.9, 23.5, 0xe8e8e8).box(2.4, 1.0, 0.1, 2.2, yT - 1.9, 25.05, 0x1c2630, { aux: 0.9 });
  for (const [x, z] of [[-2.4, 23.5], [2.4, 23.5], [-2.4, 28.5], [2.4, 28.5]]) g.box(0.08, 16, 0.08, x * 0.6, yT - 8, z, 0x1b1b1b);
  g.box(6.4, 0.5, 2.7, 0, yT - 16.2, 26, 0xf2c230);
  // floodlights under the boom
  for (const z of [-4, 12, 30, 44]) g.box(1.2, 0.2, 0.8, 0, yT + 0.9, z, 0xfff0c8, { aux: 1 });
  return g.build();
}
/** Unit 20-ft container (6.06 × 2.59 × 2.44), origin at the base centre, long axis X. uv mapped for the rib texture. */
export function buildContainer() {
  const g = new THREE.BoxGeometry(6.06, 2.59, 2.44); g.translate(0, 1.295, 0);
  return g;
}

// ------------------------------------------------------------------------------------------------ radio tower (90 m)
export function buildRadioTower() {
  const g = new Geo(), H = 78, n = 10, half = (y) => 4.2 - 3.5 * Math.min(1, y / H);
  for (let i = 0; i < n; i++) {
    const y0 = (i / n) * H, y1 = ((i + 1) / n) * H, h0 = half(y0), h1 = half(y1), col = i % 2 ? WHITE : 0xc8372d;
    const c0 = [[-h0, -h0], [h0, -h0], [h0, h0], [-h0, h0]], c1 = [[-h1, -h1], [h1, -h1], [h1, h1], [-h1, h1]];
    for (let k = 0; k < 4; k++) {
      const a = c0[k], b = c1[k], a2 = c0[(k + 1) % 4], b2 = c1[(k + 1) % 4];
      g.beam([a[0], y0, a[1]], [b[0], y1, b[1]], 0.32, col).beam([a[0], y0, a[1]], [b2[0], y1, b2[1]], 0.14, col).beam([a2[0], y0, a2[1]], [b[0], y1, b[1]], 0.14, col).beam([b[0], y1, b[1]], [b2[0], y1, b2[1]], 0.16, col);
    }
  }
  for (const y of [42, 62]) { const h = half(y) + 1.1; g.box(h * 2, 0.2, h * 2, 0, y, 0, 0x555a5e); for (const s of [-1, 1]) g.box(h * 2, 0.9, 0.06, 0, y + 0.55, s * h, DARK).box(0.06, 0.9, h * 2, s * h, y + 0.55, 0, DARK); }
  for (const [y, a, r] of [[44, 0.6, 1.5], [46.5, 2.6, 1.2], [64, 4.2, 1.3], [66, 1.5, 0.9]]) { const d = half(y) + 0.9; g.cyl(r, r * 0.55, 0.5, 12, Math.sin(a) * d, y, Math.cos(a) * d, 0xe8e8e8, { rx: Math.PI / 2, ry: a }); }
  g.cyl(0.12, 0.3, 12, 6, 0, H, 0, 0xc8372d).box(6, 3, 4.5, 7.5, 1.5, 0, 0xb7b2a4).box(6.4, 0.3, 4.9, 7.5, 3.1, 0, 0x6a6f73).box(1, 2, 0.1, 7.5, 1, 2.3, 0x33261c);
  return g.build();
}

// ------------------------------------------------------------------------------------------------ oil tank (16 m, r 12)
export const TANK = { radius: 12, height: 14 };
export function buildOilTank(g, x, z, band) {
  const R = TANK.radius, H = TANK.height;
  g.cyl(R, R, H, 28, x, 0, z, 0xe9e6dc, { grad: [0.82, 1.03] }).cyl(R + 0.06, R + 0.06, 1.6, 28, x, H * 0.62, z, band, { open: true }).cyl(0.6, R, 1.9, 28, x, H, z, 0xd4d0c4);
  g.cyl(R + 0.5, R + 0.5, 0.35, 28, x, 0, z, 0x8d897d);
  for (let i = 0; i < 22; i++) { const a = 0.4 + i * 0.075, y = 0.6 + i * (H - 0.4) / 22; g.box(1.3, 0.12, 0.6, x + Math.cos(a) * (R + 0.7), y, z + Math.sin(a) * (R + 0.7), 0x595e62, { ry: -a }); }
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; g.box(0.07, 1.1, 0.07, x + Math.cos(a) * (R - 0.2), H + 0.55, z + Math.sin(a) * (R - 0.2), 0x595e62); }
  g.cyl(R - 0.2, R - 0.2, 0.07, 28, x, H + 1.05, z, 0x595e62, { open: true });
  return g;
}

// ------------------------------------------------------------------------------------------------ stadium (130 × 100 × 28)
export function buildStadium(w, d, h) {
  const g = new Geo(), N = 40, A = w / 2, B = d / 2, depth = 21;
  const pt = (i, inset, y) => { const a = (i / N) * TAU; return [Math.cos(a) * (A - inset), y, Math.sin(a) * (B - inset)]; };
  for (let i = 0; i < N; i++) {
    const j = i + 1, team = i % 2 ? 0x2d6fb8 : 0xe9eef2;
    g.strip([pt(i, 0, 0), pt(i, 0, h * 0.72)], [pt(j, 0, 0), pt(j, 0, h * 0.72)], 0xcfc9ba);                               // outer wall
    g.strip([pt(i, 0.05, h * 0.3), pt(i, 0.05, h * 0.42)], [pt(j, 0.05, h * 0.3), pt(j, 0.05, h * 0.42)].map((p) => p), i % 3 ? 0x25313c : 0xffe2a6, () => (i % 3 ? 0 : 0.7));
    g.strip([pt(i, 0, h * 0.72), pt(i, depth, 2.2)], [pt(j, 0, h * 0.72), pt(j, depth, 2.2)], team);                         // seats
    g.strip([pt(i, depth, 2.2), pt(i, depth, 0)], [pt(j, depth, 2.2), pt(j, depth, 0)], 0x9a9588);                          // pitch wall
    g.strip([pt(i, -1.5, h * 0.95), pt(i, 13, h * 0.86)], [pt(j, -1.5, h * 0.95), pt(j, 13, h * 0.86)], 0xf3f1ea);           // roof
    if (i % 2 === 0) g.beam(pt(i, 0, h * 0.72), pt(i, -1.2, h * 0.95), 0.5, 0x8b9197);
  }
  // pitch
  const pw = (A - depth) * 2 - 10, pd = (B - depth) * 2 - 8;
  g.box(pw + 8, 0.1, pd + 8, 0, 0.05, 0, 0x4d7a3a);
  for (let i = 0; i < 10; i++) g.box(pw / 10, 0.04, pd, -pw / 2 + (i + 0.5) * pw / 10, 0.12, 0, i % 2 ? 0x4f8a3c : 0x5b9a45);
  const line = 0xf4f4ee;
  g.box(pw, 0.03, 0.3, 0, 0.16, pd / 2, line).box(pw, 0.03, 0.3, 0, 0.16, -pd / 2, line).box(0.3, 0.03, pd, pw / 2, 0.16, 0, line).box(0.3, 0.03, pd, -pw / 2, 0.16, 0, line).box(0.3, 0.03, pd, 0, 0.16, 0, line);
  g.cyl(6, 6, 0.03, 20, 0, 0.15, 0, line, { open: true });
  for (const s of [-1, 1]) g.box(0.3, 0.03, pd * 0.45, s * (pw / 2 - 11), 0.16, 0, line).box(11, 0.03, 0.3, s * (pw / 2 - 5.5), 0.16, pd * 0.225, line).box(11, 0.03, 0.3, s * (pw / 2 - 5.5), 0.16, -pd * 0.225, line);
  // floodlight masts
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = sx * (A * 0.8), z = sz * (B * 0.86);
    g.cyl(0.35, 0.6, h * 1.25, 8, x, 0, z, 0x8b9197).box(5, 3, 0.5, x, h * 1.25 + 1, z, 0x3a3f44, { ry: Math.atan2(-x, -z) }).box(4.4, 2.4, 0.2, x - Math.sign(x) * 0.25, h * 1.25 + 1, z - Math.sign(z) * 0.25, 0xfff4d6, { ry: Math.atan2(-x, -z), aux: 1 });
  }
  return g.build();
}

// ------------------------------------------------------------------------------------------------ fountain
export function buildFountain(g, x, z, radius, height) {
  const R = radius - 0.6;
  g.cyl(R + 0.5, R + 0.7, 0.25, 24, x, 0, z, 0xb9b1a0).cyl(R, R + 0.2, 0.75, 24, x, 0.25, z, 0xd2cab6).cyl(R - 0.45, R - 0.45, 0.05, 24, x, 0.82, z, 0x4fa7b8, { aux: 0.25 });
  g.cyl(1.0, 1.4, 1.5, 10, x, 0.3, z, 0xc3bba7).cyl(2.3, 0.9, 0.5, 14, x, 1.8, z, 0xd2cab6).cyl(2.1, 2.1, 0.05, 14, x, 2.28, z, 0x5fb4c4, { aux: 0.25 });
  g.cyl(0.45, 0.6, height - 3.3, 8, x, 2.3, z, 0xc3bba7).cyl(1.1, 0.4, 0.35, 10, x, height - 1.0, z, 0xd2cab6).cyl(0.05, 0.22, 1.5, 6, x, height - 0.7, z, 0xdff3f7, { aux: 0.3 });
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; g.cyl(0.03, 0.14, 1.9, 5, x + Math.cos(a) * (R - 1.6), 0.8, z + Math.sin(a) * (R - 1.6), 0xdff3f7, { aux: 0.3, rz: Math.cos(a) * 0.35, rx: -Math.sin(a) * 0.35 }); }
  return g;
}

// ------------------------------------------------------------------------------------------------ port gate
/** Gantry across a road of the given width: local Z along the road, posts at ±gateHalf(width) on local X, booth beyond +X. */
export const GATE = { beamY: 6.3 };
export const gateHalf = (roadWidth) => roadWidth / 2 + 1.3;
export function buildGate(roadWidth) {
  const g = new Geo(), hx = gateHalf(roadWidth), BLUE = 0x2f4c66;
  for (const s of [-1, 1]) {
    g.box(1.1, 7.4, 1.1, s * hx, 3.7, 0, BLUE).box(1.7, 0.5, 1.7, s * hx, 0.25, 0, 0x8d897d).box(0.5, 1.1, 0.5, s * (hx - 0.95), 0.55, 0, 0xe8e2d0);
    const tip = [s * (hx - 0.95) - s * roadWidth * 0.12, 1.0 + roadWidth * 0.42, 0];
    g.beam([s * (hx - 0.95), 1.0, 0], tip, 0.16, 0xf4f4ee).beam([s * (hx - 0.95) - s * roadWidth * 0.04, 1.0 + roadWidth * 0.14, 0], [s * (hx - 0.95) - s * roadWidth * 0.08, 1.0 + roadWidth * 0.28, 0], 0.18, RED);
  }
  g.box(hx * 2 + 1.1, 1.5, 1.3, 0, GATE.beamY + 0.75, 0, BLUE).box(hx * 2 + 1.7, 0.2, 1.9, 0, GATE.beamY + 1.6, 0, 0x8b9197);
  for (const s of [-1, 1]) g.box(1.6, 0.16, 0.5, s * hx * 0.5, GATE.beamY - 0.1, 0, 0xfff0c8, { aux: 1 });
  g.box(3, 2.7, 3, hx + 2.7, 1.35, 0, 0xe8e2d0).box(3.5, 0.25, 3.5, hx + 2.7, 2.82, 0, BLUE).box(2.2, 1.0, 0.1, hx + 2.7, 1.7, 1.52, 0x1c2630, { aux: 0.9 }).box(0.1, 1.0, 2.2, hx + 1.18, 1.7, 0, 0x1c2630, { aux: 0.9 });
  return g.build();
}

// ------------------------------------------------------------------------------------------------ boats
export function buildYacht() {
  const g = new Geo();
  g.hull(11, 3.6, 1.5, 0, -0.45, 0, 0xf4f2ec).hull(10.6, 3.3, 0.12, 0, 1.05, 0, 0x9b6b3f);
  g.box(2.6, 1.1, 4.6, 0, 1.7, -0.6, 0xf4f2ec).box(2.62, 0.45, 4.2, 0, 1.85, -0.5, 0x1c2630, { aux: 0.5 }).box(2.2, 0.8, 2.4, 0, 2.6, -1.2, 0xf4f2ec).box(2.22, 0.35, 2.0, 0, 2.7, -1.1, 0x1c2630, { aux: 0.4 });
  g.box(2.5, 0.08, 2.9, 0, 3.05, -1.3, 0xe6e2d8).cyl(0.03, 0.03, 1.6, 4, 0, 3.05, -1.6, STEEL).box(0.12, 0.5, 9.2, 0, 0.35, 0.2, 0x1f3a5c);
  return g.build();
}
export function buildSailboat() {
  const g = new Geo();
  g.hull(9, 2.8, 1.3, 0, -0.45, 0, 0xf1eee6).hull(8.7, 2.55, 0.1, 0, 0.85, 0, 0xb58a58).box(0.1, 0.4, 7.6, 0, 0.3, 0.1, 0xb8322a);
  g.box(1.7, 0.6, 3.0, 0, 1.2, 0.2, 0xf1eee6).box(1.72, 0.22, 2.4, 0, 1.25, 0.3, 0x1c2630);
  g.cyl(0.07, 0.09, 11.5, 6, 0, 0.9, 1.0, 0xd9d6cc).beam([0, 2.3, 0.9], [0, 2.2, -3.4], 0.14, 0xd9d6cc).beam([0, 2.45, 0.8], [0, 2.35, -3.3], 0.3, 0xe9e4d4);
  g.beam([0, 12.3, 1.0], [0, 0.95, 4.3], 0.03, STEEL).beam([0, 12.3, 1.0], [0, 0.95, -4.3], 0.03, STEEL);
  return g.build();
}
/** Small wooden fishing boat; white parts take the instance colour. */
export function buildFishingBoat() {
  const g = new Geo();
  g.hull(7.2, 2.5, 1.2, 0, -0.4, 0, 0xffffff).hull(6.9, 2.25, 0.1, 0, 0.75, 0, 0xa9814f).box(0.12, 0.25, 6.3, 0, 0.7, 0, 0xf4f2ec);
  g.box(1.4, 1.5, 1.5, 0, 1.55, -1.3, 0xf4f2ec).box(1.42, 0.5, 1.2, 0, 1.85, -1.2, 0x1c2630, { aux: 0.5 }).box(1.7, 0.1, 1.9, 0, 2.35, -1.3, 0xffffff);
  g.cyl(0.04, 0.05, 3.2, 5, 0, 0.8, 1.2, 0x8a5a36).box(0.8, 0.5, 0.8, 0.4, 1.05, 0.2, 0x2d6fb8);
  return g.build();
}
/** Bay ferry, 46 m, bow +Z. */
export function buildFerry() {
  const g = new Geo();
  g.hull(46, 10.5, 3.6, 0, -1.0, 0, 0x1f3a5c).hull(45.6, 10.2, 0.5, 0, 2.6, 0, 0xf4f2ec).box(10.6, 0.25, 40, 0, 2.2, -1, 0xb8322a);
  for (const [y, len, wd] of [[3.1, 36, 9.2], [5.9, 30, 8.4]]) {
    g.box(wd, 2.6, len, 0, y + 1.3, -2, 0xf4f2ec);
    for (const s of [-1, 1]) for (let z = -len / 2 + 2; z < len / 2 - 1.5; z += 2.4) g.box(0.08, 1.0, 1.5, s * (wd / 2 + 0.02), y + 1.5, z - 2, 0x1c2630, { aux: (Math.round(z) % 3 ? 0.9 : 0.1) });
    g.box(wd + 0.8, 0.2, len + 1.5, 0, y + 2.7, -2, 0xd9d6cc);
  }
  g.box(6.4, 2.4, 5, 0, 10.0, 9, 0xf4f2ec).box(6.44, 1.0, 4.4, 0, 10.4, 9.4, 0x1c2630, { aux: 0.7 }).box(7.2, 0.2, 6, 0, 11.3, 9, 0xd9d6cc);
  g.cyl(1.25, 1.45, 4.2, 10, 0, 8.8, -6, 0xb8322a).cyl(1.28, 1.3, 0.8, 10, 0, 11.6, -6, 0x16181a).cyl(1.47, 1.47, 0.6, 10, 0, 10.2, -6, 0xf4f2ec, { open: true });
  g.cyl(0.06, 0.08, 4, 5, 0, 11.4, 9, STEEL);
  for (const s of [-1, 1]) for (const z of [-12, -2]) g.hull(4.2, 1.5, 0.7, s * 3.3, 8.9, z, 0xe8793a);
  return g.build();
}

// ------------------------------------------------------------------------------------------------ causeway towers
/** Two pylons with suspension cables for a deck of the given length (along X) and width, in the deck's local frame. */
export const BRIDGE = { towerH: 30, legW: 1.3 };
export function buildBridge(len, width) {
  const g = new Geo(), T = BRIDGE.towerH, hz = width / 2 + 0.75, xs = [-len * 0.22, len * 0.22], col = 0xe4dfd2;
  for (const x of xs) {
    for (const s of [-1, 1]) g.box(BRIDGE.legW + 0.5, 6, 1.9, x, -1, s * hz, 0x9c9584).box(BRIDGE.legW, T, 1.1, x, T / 2, s * hz * (1 - 0.0), col).cyl(0.35, 0.5, 0.8, 6, x, T, s * hz, 0xffe2a6, { aux: 1 });
    g.box(BRIDGE.legW * 0.8, 1.4, hz * 2, x, 9, 0, col).box(BRIDGE.legW * 0.8, 1.8, hz * 2, x, T - 2, 0, col).box(BRIDGE.legW * 0.6, 0.5, hz * 2, x, T - 5, 0, col);
  }
  const cab = 0x3d4347, seg = 12;
  for (const s of [-1, 1]) {
    const z = s * hz;
    const span = (x0, y0, x1, y1, sag) => {
      for (let i = 0; i < seg; i++) {
        const t0 = i / seg, t1 = (i + 1) / seg, f = (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t), z];
        g.beam(f(t0), f(t1), 0.22, cab);
        if (i > 0) { const p = f(t0); if (p[1] > 2.2) g.beam(p, [p[0], 1.1, z], 0.07, cab); }
      }
    };
    span(xs[0], T - 0.4, xs[1], T - 0.4, T - 5.5);
    span(-len / 2 + 4, 1.4, xs[0], T - 0.4, 3);
    span(xs[1], T - 0.4, len / 2 - 4, 1.4, 3);
  }
  return g.build();
}

// ================================================================================================ İstanbul landmarks
const LIMESTONE = 0xd8cfb8, LEAD = 0x66737c, GOLD = 0xd7b14a, WARM = 0xffd9a0;
/** Hemisphere (dome) of radius r sitting at height y, `seg` around; open bottom. */
function dome(g, r, x, y, z, color, o = {}) {
  const geo = new THREE.SphereGeometry(r, o.seg || 18, o.rings || 6, 0, TAU, 0, (o.theta || 0.5) * Math.PI);
  return g.add(geo, x, y, z, color, o);
}
/** Slender minaret of total height h (cone tip included) with `balconies` (şerefe) rings; base at y = 0. */
function minaret(g, x, z, h, r, balconies, night) {
  const shaft = h * 0.82, cone = h - shaft;
  g.box(r * 2.6, h * 0.08, r * 2.6, x, h * 0.04, z, LIMESTONE);
  g.cyl(r * 0.95, r * 1.05, shaft - h * 0.08, 10, x, h * 0.08, z, LIMESTONE, { aux: STONE_AUX(night * 0.25) });
  for (let i = 0; i < balconies; i++) {
    const y = shaft * (0.55 + (0.4 * (i + 1)) / (balconies + 0.5));
    g.cyl(r * 1.7, r * 1.25, 0.7, 10, x, y - 0.7, z, 0xcdc4ac).cyl(r * 1.75, r * 1.75, 0.9, 10, x, y, z, 0xe9e2cf, { open: true, aux: night });
  }
  g.cyl(0.05, r * 1.15, cone, 10, x, shaft, z, LEAD).cyl(0.06, 0.09, 1.6, 4, x, h, z, GOLD);
}
export const MOSQUE = { hallK: 2.3, bodyK: 0.85 };
/**
 * Domed mosque in its local frame (front / courtyard towards local +Z): square prayer hall, drum + central dome,
 * semi-domes on big mosques, corner turrets and small domes, 2–6 minarets, an arcaded courtyard with small domes,
 * a low wall with gates. Stone faces glow faintly at night (floodlit), the minaret balconies brightly.
 */
export function buildMosque(domeR, minarets, court) {
  const g = new Geo(), S = domeR * MOSQUE.hallK, Hb = domeR * MOSQUE.bodyK, big = domeR >= 13;
  const cw = court ? court[0] : S * 1.6, cd = court ? court[1] : S * 2.2, hallZ = -cd / 2 + S / 2 + 4, flood = 0.3;
  // prayer hall
  g.box(S + 1.2, 1.2, S + 1.2, 0, 0.6, hallZ, 0xc9bfa5);
  g.box(S, Hb, S, 0, 1.2 + Hb / 2, hallZ, LIMESTONE, { aux: STONE_AUX(flood) });
  for (let s = 0; s < 4; s++) {                                   // arched window rows
    const a = (s * Math.PI) / 2, sx = Math.sin(a), sz = Math.cos(a);
    for (let i = -2; i <= 2; i++) for (const y of [Hb * 0.35, Hb * 0.72]) g.box(S * 0.07, Hb * 0.18, 0.3, sx * (S / 2 + 0.05) + sz * i * S * 0.17, 1.2 + y, hallZ + sz * (S / 2 + 0.05) - sx * i * S * 0.17, 0x2a2e33, { ry: a, aux: 0.55 });
  }
  const top = 1.2 + Hb;
  // semi-domes and corner domes / turrets
  if (big) for (let s = 0; s < 4; s++) {
    const a = (s * Math.PI) / 2, sx = Math.sin(a), sz = Math.cos(a);
    g.cyl(domeR * 0.62, domeR * 0.62, domeR * 0.3, 12, sx * S * 0.3, top, hallZ + sz * S * 0.3, LIMESTONE, { aux: STONE_AUX(flood) });
    dome(g, domeR * 0.62, sx * S * 0.3, top + domeR * 0.3, hallZ + sz * S * 0.3, LEAD, { seg: 14, rings: 4 });
  }
  for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = cx * S * 0.4, z = hallZ + cz * S * 0.4;
    g.cyl(domeR * 0.2, domeR * 0.24, domeR * 0.55, 8, x, top, z, LIMESTONE, { aux: STONE_AUX(flood) });
    dome(g, domeR * 0.21, x, top + domeR * 0.55, z, LEAD, { seg: 8, rings: 3 });
    g.cyl(0.04, 0.07, 1.4, 4, x, top + domeR * 0.76, z, GOLD);
  }
  // drum with windows + the main dome + finial
  const drumH = domeR * 0.32, dy = top + (big ? domeR * 0.35 : 0);
  g.cyl(domeR * 1.02, domeR * 1.06, drumH + (big ? domeR * 0.35 : 0), 20, 0, top, hallZ, LIMESTONE, { aux: STONE_AUX(flood) });
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; g.box(domeR * 0.12, drumH * 0.6, 0.3, Math.sin(a) * domeR * 1.05, dy + drumH * 0.5, hallZ + Math.cos(a) * domeR * 1.05, 0x2a2e33, { ry: a, aux: 0.8 }); }
  dome(g, domeR, 0, dy + drumH, hallZ, LEAD, { seg: 20, rings: 7 });
  g.cyl(0.12, 0.3, domeR * 0.25, 6, 0, dy + drumH + domeR - 0.2, hallZ, GOLD).cyl(0.03, 0.05, domeR * 0.15, 4, 0, dy + drumH + domeR * 1.2, hallZ, GOLD);
  // courtyard: arcades on three sides with small domes, fountain (şadırvan) in the middle, wall + gates
  const c0 = hallZ + S / 2, c1 = cd / 2 - 1.5, cmz = (c0 + c1) / 2, aw = Math.min(cw - 4, S + 6), arc = 5;
  for (const [x0, z0, x1, z1] of [[-aw / 2, c0 + 2, aw / 2, c0 + 2], [-aw / 2, c1 - 2, aw / 2, c1 - 2], [-aw / 2, c0 + 2, -aw / 2, c1 - 2], [aw / 2, c0 + 2, aw / 2, c1 - 2]]) {
    if (z0 === c0 + 2 && z1 === c0 + 2) continue;                // the hall wall closes that side
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / arc)), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    g.box(Math.abs(ux) * len + Math.abs(uz) * arc, 5.2, Math.abs(uz) * len + Math.abs(ux) * arc, (x0 + x1) / 2, 2.6, (z0 + z1) / 2, 0xe1d9c4, { aux: STONE_AUX(flood * 0.6) });
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; dome(g, arc * 0.48, x0 + (x1 - x0) * t, 5.2, z0 + (z1 - z0) * t, LEAD, { seg: 8, rings: 3 }); }
  }
  g.cyl(2.6, 2.8, 2.2, 8, 0, 0, cmz, 0xcfc6ad).cyl(3.4, 0.4, 1.6, 8, 0, 3.6, cmz, LEAD).cyl(0.4, 0.4, 1.4, 8, 0, 2.2, cmz, 0xcfc6ad);
  const wallH = 3, gate = 7;
  for (const [x, z, w, d] of [[-cw / 2, 0, 0.8, cd], [cw / 2, 0, 0.8, cd], [-(cw / 4 + gate / 4), cd / 2, cw / 2 - gate / 2, 0.8], [cw / 4 + gate / 4, cd / 2, cw / 2 - gate / 2, 0.8], [-(cw / 4 + gate / 4), -cd / 2, cw / 2 - gate / 2, 0.8], [cw / 4 + gate / 4, -cd / 2, cw / 2 - gate / 2, 0.8]]) {
    g.box(w, wallH, d, x, wallH / 2, z, 0xcfc6ad, { aux: STONE_AUX() }).box(w + 0.3, 0.3, d + 0.3, x, wallH + 0.15, z, 0xb9af96);
  }
  // minarets
  const mh = domeR * (minarets >= 4 ? 4.1 : 3.4) + 8, mr = Math.max(1.0, domeR * 0.085), corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  let spots;
  if (minarets <= 2) spots = [[-(S / 2 + 2.5), hallZ + S / 2 + 1], [S / 2 + 2.5, hallZ + S / 2 + 1]];
  else spots = corners.map(([cx, cz]) => [cx * (S / 2 + 2.2), hallZ + cz * (S / 2 + 2.2)]);
  if (minarets >= 6) spots.push([-(aw / 2 + 2), c1 - 2], [aw / 2 + 2, c1 - 2]);
  spots.slice(0, minarets).forEach(([x, z], i) => minaret(g, x, z, mh * (minarets >= 4 && i >= 4 ? 0.85 : 1), mr, minarets >= 4 ? 3 : 2, 0.9));
  return { geometry: g.build(), hall: { z: hallZ, half: S / 2, height: top + drumH + domeR }, minarets: spots.slice(0, minarets).map(([x, z]) => ({ x, z, r: mr, h: mh })), court: { w: cw, d: cd, wallH, gate } };
}

/**
 * Galata Kulesi (≈ 70 m with the finial): rubble-stone shaft on a plinth, arched entrance with a small vaulted porch, slit windows in
 * staggered rows, string courses, a ring of corbels carrying the gallery (iron railing), the arcaded upper drum with
 * tall arched windows (lit at night), a moulded cornice and the steep lead cone with its finial.
 */
export function buildGalataTower() {
  const g = new Geo(), S = STONE_AUX(), SF = STONE_AUX(0.1), seg = 28;
  const SH = 0xb4ab97, SH_D = 0x9a917f, TRIM = 0xcdc3ad, WIN = 0x1d2226, LEADC = 0x4c555c;
  // plinth (two steps) and the shaft, slightly tapering
  g.cyl(9.7, 10.1, 1.2, seg, 0, 0, 0, SH_D, { aux: S }).cyl(9.25, 9.55, 2.4, seg, 0, 1.2, 0, SH_D, { aux: S });
  g.cyl(8.25, 8.75, 43.4, seg, 0, 3.6, 0, SH, { aux: SF });
  for (const [y, r] of [[3.4, 8.9], [17.2, 8.65], [31.0, 8.5]]) g.cyl(r, r, 0.45, seg, 0, y, 0, TRIM, { aux: S });   // string courses
  // entrance (local +Z): stone porch with an arched doorway
  g.box(5.6, 5.2, 2.4, 0, 2.6, 9.0, SH_D, { aux: S }).box(6.0, 0.4, 2.8, 0, 5.4, 9.0, TRIM, { aux: S });
  g.box(2.2, 3.0, 0.2, 0, 1.5, 10.25, WIN, { aux: 0.5 }).cyl(1.1, 1.1, 0.2, 10, 0, 3.0, 10.15, WIN, { rx: Math.PI / 2, aux: 0.5 });
  g.box(2.9, 0.35, 0.25, 0, 4.35, 10.3, TRIM, { aux: S });
  // slit windows with light stone lintels, staggered per level
  for (let k = 0; k < 5; k++) {
    const y = 8 + k * 7.2, n = 6, rr = 8.45 - k * 0.07;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + (k & 1) * (Math.PI / n) + 0.25;
      if (k === 0 && Math.abs(Math.sin(a)) < 0.3 && Math.cos(a) > 0) continue;          // keep the porch clear
      const sx = Math.sin(a), cz = Math.cos(a);
      g.box(0.85, 2.0, 0.3, sx * rr, y, cz * rr, WIN, { ry: a, aux: k > 2 ? 0.35 : 0.15 });
      g.box(1.35, 0.35, 0.35, sx * (rr + 0.05), y + 1.2, cz * (rr + 0.05), TRIM, { ry: a, aux: S });
      g.box(1.15, 0.18, 0.4, sx * (rr + 0.05), y - 1.08, cz * (rr + 0.05), TRIM, { ry: a, aux: S });
    }
  }
  // corbel ring under the gallery
  g.cyl(8.9, 8.35, 1.0, seg, 0, 45.6, 0, TRIM, { aux: S });
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; g.box(0.7, 1.5, 1.3, Math.sin(a) * 8.85, 46.3, Math.cos(a) * 8.85, SH, { ry: a, aux: S }); }
  g.cyl(9.75, 9.6, 0.55, seg, 0, 47.0, 0, TRIM, { aux: S });
  // gallery railing
  for (let i = 0; i < 36; i++) { const a = (i / 36) * TAU; g.box(0.07, 1.05, 0.07, Math.sin(a) * 9.55, 48.07, Math.cos(a) * 9.55, DARK); }
  g.cyl(9.58, 9.58, 0.07, seg, 0, 48.55, 0, DARK, { open: true }).cyl(9.58, 9.58, 0.05, seg, 0, 47.85, 0, DARK, { open: true });
  // upper drum: arcade of tall arched windows between piers
  g.cyl(7.55, 7.7, 7.8, seg, 0, 47.55, 0, 0xb3a994, { aux: SF });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + Math.PI / 16, sx = Math.sin(a), cz = Math.cos(a), r = 7.62;
    g.box(1.3, 3.6, 0.25, sx * r, 50.6, cz * r, GLASS, { ry: a, aux: 0.9 });
    g.cyl(0.65, 0.65, 0.25, 8, sx * (r - 0.12), 52.4, cz * (r - 0.12), GLASS, { rx: Math.PI / 2, ry: a, aux: 0.9 });
    g.box(1.7, 0.22, 0.4, sx * (r + 0.08), 48.7, cz * (r + 0.08), TRIM, { ry: a, aux: S });
  }
  g.cyl(7.9, 7.6, 0.5, seg, 0, 54.1, 0, TRIM, { aux: S }).cyl(8.15, 7.9, 0.45, seg, 0, 54.6, 0, TRIM, { aux: S });
  g.cyl(7.75, 7.75, 0.9, seg, 0, 55.05, 0, 0xb3a994, { aux: S });
  // lead cone, collar and finial
  g.cyl(8.3, 8.3, 0.3, seg, 0, 55.95, 0, LEADC);
  g.cyl(0.3, 8.1, 11.2, seg, 0, 56.25, 0, LEADC);
  g.cyl(0.16, 0.34, 1.3, 6, 0, 67.4, 0, GOLD).cyl(0.4, 0.4, 0.55, 8, 0, 68.1, 0, GOLD).cyl(0.03, 0.12, 1.5, 4, 0, 68.65, 0, GOLD);
  return g.build();
}

// ------------------------------------------------------------------------------------------------ Kız Kulesi
/**
 * Kız Kulesi site, in the ISLET frame (origin = islet centre on the paving, local +Z = west to the open strait,
 * local +X = south, local −Z = east to Üsküdar / the causeway, local −X = north to the landing jetty). Angles a are
 * measured like the Galata code: a point at angle a lies at (sin a, cos a) · r (a = 0 west, π east, −π/2 north).
 * Shared with world/landmarks.js (mesh + colliders + world-space site) and the gameplay side (door, top terrace).
 */
export const MAIDEN = Object.freeze({
  R: 15.9,                                                       // quay edge (paving radius ≈ R − 0.2)
  paveY: 0.045,
  bld: Object.freeze({ x0: -6.5, x1: 6.5, z0: -3.5, z1: 6, h: 5.6 }),
  tower: Object.freeze({ x: 0, z: 2.6, half: 3.2, top: 17 }),
  balcony: Object.freeze({ half: 4.6, y: 17.5 }),
  oct: Object.freeze({ r: 2.6, y1: 21.2 }),
  door: Object.freeze({ x: 0, z: -3.5 }),                         // ground-floor door (east façade), opens to local −Z
  hatch: Object.freeze({ x: 0, z: -0.65, r: 1.25 }),              // lantern-room door on the balcony ("Aşağı in")
  arrive: Object.freeze({ x: 1.5, z: -1.4, yaw: Math.PI }),       // where "Kuleye çık" puts Deniz (facing Üsküdar)
  gaps: Object.freeze([[Math.PI, 0.52], [-Math.PI / 2, 0.18], [0, 0.15]]),   // parapet openings: causeway, jetty, sea steps
  tables: Object.freeze([[10.4, -5.6], [11.6, -1.6], [10.6, 2.6]]),
  stop: Object.freeze({ x: -40.6, z: 0 }),                       // shuttle stop on the jetty head (local)
  boat: Object.freeze({ x: -46.0, z: 0, yaw: -Math.PI / 2 }),     // the moored shuttle launch, bow out (north)
});
const KK = { PAVE: 0xc4bdab, QUAY: 0x8f887a, PARA: 0xdad3c0, COPE: 0xe8e2d2, BLD: 0xe4dcc8, TOW: 0xebe4d3, TRIM: 0xf2ede0, PLINTH: 0xa99f8b,
  WIN: 0x1d2226, LIT: 0x6e5a3a, DOOR: 0x4a3424, LEADC: 0x56626b, ROCK: 0x6e695f, IRON: 0x24272a, CLOTH: 0xf3eee2, CANOPY: 0xb8322a };

/** Arched opening on a wall: rect w × h centred at (x, y, z) + half-disc top, facing angle a (normal (sin a, cos a)). */
function arch(g, x, y, z, a, w, h, color, aux, t = 0.16) {
  const nx = Math.sin(a), nz = Math.cos(a);
  g.box(w, h, t, x, y, z, color, { ry: a, aux });
  g.cyl(w / 2, w / 2, t, 8, x - nx * t / 2, y + h / 2, z - nz * t / 2, color, { rx: Math.PI / 2, ry: a, aux });
}
/** Window with a light stone surround and a sill. */
function archWin(g, x, y, z, a, w, h, glass, glow, S) {
  arch(g, x, y, z, a, w + 0.36, h + 0.18, KK.TRIM, S, 0.1);
  arch(g, x + Math.sin(a) * 0.02, y, z + Math.cos(a) * 0.02, a, w, h, glass, glow, 0.14);
  g.box(w + 0.5, 0.12, 0.3, x + Math.sin(a) * 0.08, y - h / 2 - 0.12, z + Math.cos(a) * 0.08, KK.TRIM, { ry: a, aux: S });
}

/** Small passenger launch (≈ 7.6 m), bow toward local +Z, waterline at y = 0 of its frame; parts placed by `put`. */
function launch(g, x, y, z, ry) {
  const c = Math.cos(ry), s = Math.sin(ry);
  const P = (bx, by, bz) => [x + bx * c + bz * s, y + by, z - bx * s + bz * c];
  const box = (w, h, d, bx, by, bz, col, aux = 0) => { const p = P(bx, by, bz); g.box(w, h, d, p[0], p[1], p[2], col, { ry, aux }); };
  const cyl = (rt, rb, h, bx, by, bz, col, aux = 0) => { const p = P(bx, by, bz); g.cyl(rt, rb, h, 6, p[0], p[1], p[2], col, { ry, aux }); };
  { const p = P(0, -0.75, 0); g.hull(7.6, 2.5, 1.15, p[0], p[1], p[2], 0xf2f0ea, { ry }); }
  { const p = P(0, 0.12, 0.05); g.hull(7.7, 2.58, 0.2, p[0], p[1], p[2], 0x1f4f8a, { ry }); }
  box(2.1, 0.06, 6.0, 0, 0.36, -0.35, 0x9a7650);
  box(1.9, 0.85, 1.0, 0, 0.8, 1.55, 0xf2f0ea); box(1.7, 0.4, 0.06, 0, 1.4, 1.1, 0x2a3a48, 0.3);
  for (const [bx, bz] of [[-0.95, -2.6], [0.95, -2.6], [-0.95, 0.9], [0.95, 0.9]]) cyl(0.04, 0.04, 1.65, bx, 0.39, bz, 0xd9d9d6);
  box(2.4, 0.09, 3.9, 0, 2.06, -0.85, 0x1f4f8a); box(2.42, 0.18, 0.06, 0, 1.97, 1.1, 0xf2f0ea);
  for (const sx of [-0.78, 0.78]) box(0.42, 0.4, 3.0, sx, 0.58, -0.9, 0x2e5f8f);
  box(0.25, 0.2, 0.25, 0, 2.2, -0.85, 0xffe2a6, 1);                                   // cabin lamp
  cyl(0.03, 0.03, 0.9, 0, 0.4, -3.55, 0xd9d9d6); box(0.5, 0.33, 0.02, 0.26, 1.12, -3.55, KK.CANOPY);   // stern flag
}

/** Stop sign face: white panel with a little blue tower-on-the-waves pictogram, both sides (plane ⟂ local X after ry). */
function stopSign(g, x, y, z, ry) {
  const c = Math.cos(ry), s = Math.sin(ry);
  g.box(0.78, 0.5, 0.07, x, y, z, 0xf2f0ea, { ry, aux: 0.4 });
  for (const f of [1, -1]) {
    const P = (bx, by) => [x + bx * c + f * 0.045 * s, y + by, z - bx * s + f * 0.045 * c];
    const b = (w, h, bx, by, col) => { const p = P(bx, by); g.box(w, h, 0.012, p[0], p[1], p[2], col, { ry, aux: 0.3 }); };
    b(0.1, 0.22, -0.12, 0.0, 0x1f4f8a); b(0.07, 0.06, -0.12, 0.14, 0x1f4f8a); b(0.3, 0.04, -0.07, -0.13, 0x1f4f8a);
    b(0.06, 0.04, 0.12, 0.04, 0xd61f26); b(0.2, 0.03, 0.12, -0.04, 0x1f4f8a); b(0.24, 0.03, 0.1, -0.13, 0x3aa0c8);
  }
}

/** The moored launch + a small stop sign post and lamp (Üsküdar side of the Kız Kulesi shuttle). Local origin = stop. */
export function buildShuttleStop(boatX = 4.2, boatZ = 0, boatYaw = 0) {
  const g = new Geo();
  launch(g, boatX, -0.5, boatZ, boatYaw);
  g.cyl(0.05, 0.06, 2.6, 6, -0.9, 0, 0, KK.IRON).box(0.9, 0.62, 0.06, -0.9, 2.3, 0, 0x1f4f8a);
  stopSign(g, -0.9, 2.3, 0, 0);
  g.cyl(0.05, 0.07, 3.1, 6, 1.2, 0, -1.4, KK.IRON).box(0.3, 0.38, 0.3, 1.2, 3.2, -1.4, 0xffe2a6, { aux: 1 });
  for (const bz of [-2.4, 2.4]) g.cyl(0.14, 0.17, 0.5, 8, 1.9, 0, bz, KK.IRON);
  return g.build();
}

/**
 * Kız Kulesi on its islet (islet frame, see MAIDEN): battered stone quay wall with a coping, paved top with a low
 * parapet (openings for the causeway, the landing jetty and the sea steps), rocks at the waterline, the two-storey
 * stone base building (arched windows, arched door, cornice, roof terrace), the square stone tower with quoins,
 * string courses and arched windows, a corbelled viewing balcony with an iron railing, the octagonal glazed lantern
 * room, the lead dome with its lit lantern, finial and flag, café tables with parasols, jetty bollards / lamps and
 * the moored shuttle launch. Masonry: STONE_AUX (floodlit at night); windows glow.
 */
export function buildMaidenTower() {
  const g = new Geo(), M = MAIDEN, B = M.bld, T = M.tower, tz = T.z;
  const S = STONE_AUX(0.05), ST = STONE_AUX(0.09), SQ = STONE_AUX(0.02);
  const inGap = (a) => M.gaps.some(([c, h]) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) < h);
  // ---- islet: quay wall, coping ring, paving, parapet, sea steps, rocks
  g.cyl(M.R + 0.05, M.R + 0.75, 1.8, 44, 0, -1.75, 0, KK.QUAY, { open: true, aux: SQ });
  { const r = new THREE.RingGeometry(M.R - 0.35, M.R + 0.12, 44, 1); r.rotateX(-Math.PI / 2); g.add(r, 0, 0.07, 0, KK.COPE, { aux: S }); }
  { const c = new THREE.CircleGeometry(M.R - 0.3, 44); c.rotateX(-Math.PI / 2); g.add(c, 0, M.paveY, 0, KK.PAVE); }
  { const r = new THREE.RingGeometry(8.9, 9.35, 36, 1); r.rotateX(-Math.PI / 2); g.add(r, 0, M.paveY + 0.008, 0, 0x9d9584); }
  const pr = M.R - 0.2, n = 44, chord = 2 * pr * Math.sin(Math.PI / n) + 0.04;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    if (inGap(a)) continue;
    const x = Math.sin(a) * pr, z = Math.cos(a) * pr;
    g.box(chord, 0.78, 0.38, x, 0.46, z, KK.PARA, { ry: a + Math.PI / 2, aux: S });
    g.box(chord + 0.02, 0.1, 0.5, x, 0.9, z, KK.COPE, { ry: a + Math.PI / 2, aux: S });
  }
  for (const [c, h] of M.gaps) {                                   // gate piers at every opening
    for (const s of [-1, 1]) { const a = c + s * (h + 0.02); g.box(0.6, 1.3, 0.6, Math.sin(a) * pr, 0.7, Math.cos(a) * pr, KK.TRIM, { ry: a, aux: S }); }
  }
  for (let k = 0; k < 4; k++) g.box(4.0, 0.3, 0.7, 0, -0.08 - k * 0.2, M.R + 0.25 + k * 0.6, KK.COPE, { aux: SQ });   // sea steps (west)
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * TAU + 0.11 * Math.sin(i * 7.1);
    if (inGap(a) || Math.abs(Math.atan2(Math.sin(a - 0), Math.cos(a))) < 0.3) continue;
    const r = M.R + 1.4 + 0.9 * Math.abs(Math.sin(i * 3.7)), s = 0.75 + 0.55 * Math.abs(Math.sin(i * 5.3));
    g.blob(s, Math.sin(a) * r, -0.55 + 0.15 * Math.sin(i), Math.cos(a) * r, i % 3 ? KK.ROCK : 0x807a6d, { sy: 0.6, jitter: 0.35 });
  }
  // ---- base building (restaurant hall): plinth, walls, cornice, roof terrace
  const bw = B.x1 - B.x0, bd = B.z1 - B.z0, bz = (B.z0 + B.z1) / 2;
  g.box(bw + 0.4, 0.5, bd + 0.4, 0, 0.25, bz, KK.PLINTH, { aux: S });
  g.box(bw, B.h - 0.5, bd, 0, 0.5 + (B.h - 0.5) / 2, bz, KK.BLD, { aux: S });
  g.box(bw + 0.5, 0.32, bd + 0.5, 0, B.h - 0.14, bz, KK.TRIM, { aux: S });
  g.box(bw - 0.2, 0.04, bd - 0.2, 0, B.h + 0.02, bz, 0x8f8b80);
  for (const s of [-1, 1]) { g.box(bw + 0.5, 0.55, 0.3, 0, B.h + 0.27, s > 0 ? B.z1 + 0.1 : B.z0 - 0.1, KK.BLD, { aux: S }); g.box(0.3, 0.55, bd + 0.5, s * (bw / 2 + 0.1), B.h + 0.27, bz, KK.BLD, { aux: S }); }
  g.box(bw + 0.2, 0.22, bd + 0.2, 0, 2.0 + 2.25, bz, KK.TRIM, { aux: S });    // string course over the arches
  const WIN_Y = 2.3, WGL = 1;
  for (const s of [-1, 1]) for (const z of [-2.1, 0.3, 2.7, 4.9]) archWin(g, s * (bw / 2 + 0.04), WIN_Y, z, s * Math.PI / 2, 1.1, 1.7, KK.LIT, WGL, S);
  for (const x of [-4.5, -1.5, 1.5, 4.5]) archWin(g, x, WIN_Y, B.z1 + 0.04, 0, 1.1, 1.7, KK.LIT, WGL, S);
  for (const x of [-5.0, -2.8, 2.8, 5.0]) archWin(g, x, WIN_Y, B.z0 - 0.04, Math.PI, 1.1, 1.7, KK.LIT, WGL, S);
  // arched door with a stone portal, steps and two wall lanterns
  const dz = B.z0;
  arch(g, 0, 1.75, dz - 0.12, Math.PI, 2.7, 2.6, KK.TRIM, S, 0.3);
  arch(g, 0, 1.7, dz - 0.26, Math.PI, 2.0, 2.4, KK.DOOR, 0.18, 0.12);
  g.box(0.04, 3.3, 0.06, 0, 1.95, dz - 0.33, 0x2a1d14);
  g.box(3.6, 0.16, 1.2, 0, 0.08 + M.paveY, dz - 0.6, KK.COPE, { aux: S });
  for (const s of [-1, 1]) { g.box(0.12, 0.5, 0.25, s * 1.85, 3.25, dz - 0.25, KK.IRON); g.box(0.3, 0.45, 0.3, s * 1.85, 3.0, dz - 0.45, 0xffd9a0, { aux: 1 }); }
  // ---- tower: shaft, quoins, string courses, arched windows
  const th = T.half * 2;
  g.box(th, T.top - 0.5, th, T.x, 0.5 + (T.top - 0.5) / 2, tz, KK.TOW, { aux: ST });
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.box(0.5, T.top - B.h, 0.5, T.x + sx * (T.half - 0.15), B.h + (T.top - B.h) / 2, tz + sz * (T.half - 0.15), KK.TRIM, { aux: ST });
  for (const y of [B.h + 0.15, 11.2, 16.75]) g.box(th + 0.3, 0.26, th + 0.3, T.x, y, tz, KK.TRIM, { aux: ST });
  for (const [a, x, z] of [[0, 0, tz + T.half], [Math.PI, 0, tz - T.half], [Math.PI / 2, T.half, tz], [-Math.PI / 2, -T.half, tz]]) {
    for (const y of [8.2, 13.6]) archWin(g, x + Math.sin(a) * 0.04, y, z + Math.cos(a) * 0.04, a, 0.95, 1.6, KK.WIN, y > 10 ? 0.55 : 0.35, ST);
  }
  // corbels + balcony slab + stone curb + iron railing
  const bh = M.balcony.half, by = M.balcony.y;
  for (let i = 0; i < 7; i++) {
    const t = -T.half + 0.4 + (i * (th - 0.8)) / 6;
    for (const [a, sx, sz] of [[0, 0, 1], [Math.PI, 0, -1], [Math.PI / 2, 1, 0], [-Math.PI / 2, -1, 0]]) {
      const cx = T.x + (sx ? sx * (T.half + 0.42) : t), cz = tz + (sz ? sz * (T.half + 0.42) : t);
      g.box(0.36, 0.62, 0.84, cx, by - 0.81, cz, KK.TRIM, { ry: a, aux: ST });
    }
  }
  g.box(bh * 2, 0.5, bh * 2, T.x, by - 0.25, tz, KK.TRIM, { aux: S });
  const ed = bh - 0.14, posts = 11;
  for (const [a, sx, sz] of [[0, 0, 1], [Math.PI, 0, -1], [Math.PI / 2, 1, 0], [-Math.PI / 2, -1, 0]]) {
    const cx = T.x + sx * ed, cz = tz + sz * ed;
    if (sx) g.box(0.28, 0.26, bh * 2, cx, by + 0.13, cz, KK.COPE, { aux: S }); else g.box(bh * 2, 0.26, 0.28, cx, by + 0.13, cz, KK.COPE, { aux: S });
    for (let i = 0; i <= posts; i++) {
      const t = -ed + (i * 2 * ed) / posts;
      g.box(0.05, 0.82, 0.05, sx ? cx : T.x + t, by + 0.67, sz ? cz : tz + t, KK.IRON);
    }
    if (sx) { g.box(0.07, 0.07, bh * 2, cx, by + 1.06, cz, KK.IRON); g.box(0.035, 0.035, bh * 2, cx, by + 0.62, cz, KK.IRON); }
    else { g.box(bh * 2, 0.07, 0.07, cx, by + 1.06, cz, KK.IRON); g.box(bh * 2, 0.035, 0.035, cx, by + 0.62, cz, KK.IRON); }
  }
  // octagonal lantern room: pilasters, glazed arched windows, a door on the east face (the stair to the café below)
  const O = M.oct, orr = O.r, oh = O.y1 - by, ap = orr * Math.cos(Math.PI / 8);
  g.cyl(orr, orr, oh, 8, T.x, by, tz, KK.TOW, { ry: Math.PI / 8, aux: ST });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU, sx = Math.sin(a), cz = Math.cos(a);
    const b = a + Math.PI / 8;
    g.box(0.3, oh, 0.3, T.x + Math.sin(b) * orr, by + oh / 2, tz + Math.cos(b) * orr, KK.TRIM, { ry: b, aux: ST });
    if (k === 4) arch(g, T.x + sx * (ap + 0.05), by + 1.1, tz + cz * (ap + 0.05), a, 1.05, 2.0, KK.DOOR, 0.25, 0.1);
    else archWin(g, T.x + sx * (ap + 0.03), by + 1.75, tz + cz * (ap + 0.03), a, 1.0, 1.55, KK.LIT, 1, ST);
  }
  g.cyl(orr + 0.42, orr + 0.1, 0.42, 8, T.x, O.y1, tz, KK.TRIM, { ry: Math.PI / 8, aux: ST });
  // lead dome, glazed lantern, finial, flag
  const dy = O.y1 + 0.42, dr = orr + 0.2;
  g.cyl(dr + 0.05, dr + 0.05, 0.25, 16, T.x, dy, tz, KK.LEADC);
  dome(g, dr, T.x, dy + 0.25, tz, KK.LEADC, { seg: 16, rings: 6, sy: 1.3 });
  const ly = dy + 0.25 + dr * 1.3 - 0.35;
  g.cyl(0.48, 0.48, 0.95, 8, T.x, ly, tz, GLASS, { aux: 1 });
  for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; g.box(0.06, 0.95, 0.06, T.x + Math.sin(a) * 0.5, ly + 0.47, tz + Math.cos(a) * 0.5, KK.LEADC); }
  g.cyl(0.06, 0.62, 0.7, 8, T.x, ly + 0.95, tz, KK.LEADC);
  g.cyl(0.03, 0.07, 0.55, 6, T.x, ly + 1.62, tz, GOLD).blob(0.13, T.x, ly + 2.2, tz, GOLD);
  const fy = ly + 2.25;
  g.cyl(0.03, 0.045, 3.0, 4, T.x, fy, tz, 0xdedede);
  { const fx = T.x + 0.82, fyc = fy + 2.45;
    g.quad(1.56, 1.04, fx, fyc, tz, 0xd61f26);
    for (const s of [1, -1]) {
      const zz = tz + s * 0.012, ry = s > 0 ? 0 : Math.PI;
      g.add(new THREE.CircleGeometry(0.26, 14), fx - 0.2, fyc, zz, 0xffffff, { ry });
      g.add(new THREE.CircleGeometry(0.21, 14), fx - 0.13, fyc, tz + s * 0.02, 0xd61f26, { ry });
      g.add(new THREE.CircleGeometry(0.075, 5), fx + 0.15, fyc, zz, 0xffffff, { ry });
    }
  }
  // ---- café terrace (south side): round tables, chairs, parasols
  for (const [x, z] of M.tables) {
    g.cyl(0.05, 0.08, 0.72, 6, x, M.paveY, z, KK.IRON).cyl(0.5, 0.5, 0.05, 12, x, M.paveY + 0.72, z, KK.CLOTH);
    for (const a of [0.6, 2.2, 3.8, 5.3]) { const cx = x + Math.sin(a) * 0.85, cz = z + Math.cos(a) * 0.85; g.box(0.42, 0.06, 0.42, cx, 0.47, cz, 0x7a5232, { ry: a }); g.box(0.42, 0.45, 0.05, cx + Math.sin(a) * 0.2, 0.72, cz + Math.cos(a) * 0.2, 0x7a5232, { ry: a }); g.cyl(0.02, 0.02, 0.45, 4, cx, M.paveY, cz, KK.IRON); }
    g.cyl(0.03, 0.03, 1.6, 4, x, M.paveY + 0.75, z, 0xd9d9d6).cyl(0.06, 1.45, 0.55, 8, x, 2.25, z, KK.CLOTH).cyl(1.47, 1.47, 0.14, 8, x, 2.14, z, KK.CANOPY, { open: true });
  }
  // ---- landing jetty dressing (the deck itself is a layout deck): bollards, lamps, shuttle launch
  for (const lx of [-20, -26, -32, -38.5]) for (const s of [-1, 1]) g.cyl(0.13, 0.16, 0.48, 8, lx, 0, s * 1.75, KK.IRON);
  for (const lx of [-17.5, -41.4]) { g.cyl(0.06, 0.08, 3.3, 6, lx, 0, 1.75, KK.IRON); g.box(0.32, 0.42, 0.32, lx, 3.45, 1.75, 0xffe2a6, { aux: 1 }); }
  g.cyl(0.05, 0.06, 2.5, 6, M.stop.x + 0.6, 0, -1.7, KK.IRON).box(0.9, 0.62, 0.06, M.stop.x + 0.6, 2.25, -1.7, 0x1f4f8a, { ry: Math.PI / 2 });
  stopSign(g, M.stop.x + 0.6, 2.25, -1.7, Math.PI / 2);
  launch(g, M.boat.x, -0.5, M.boat.z, M.boat.yaw);
  return g.build();
}

/** One Boğaz Köprüsü tower (two steel legs ±leg across the axis, portal beams) in its local frame (local X = across). */
export function buildBridgeTower(height, leg, deckY) {
  const g = new Geo(), col = 0xdedad0;
  for (const s of [-1, 1]) {
    g.box(5.2, 4, 7.5, s * leg, 2, 0, 0x9c9584);                            // footing
    g.add(new THREE.BoxGeometry(3.4, height - 4, 4.6), s * leg, 4 + (height - 4) / 2, 0, col, { aux: 0.22 });
    g.cyl(0.4, 0.5, 0.9, 6, s * leg, height, 0, 0xffe2a6, { aux: 1 });
  }
  for (const [y, h] of [[deckY - 3.2, 2.6], [height * 0.62, 2.2], [height - 2.2, 4.0]]) g.box(leg * 2, h, 3.6, 0, y, 0, col, { aux: 0.22 });
  return g.build();
}

/**
 * Main cables (parabolic main span, straight side spans down to the anchorages) and vertical hangers, in WORLD
 * coordinates. bridge = layout.bridges[0]; deckAt(x) = deck height.
 */
export function buildBridgeCables(bridge, deckAt, cableLat) {
  const g = new Geo(), T = bridge.towerHeight - 2.2, [xa, xb] = bridge.mainSpan, xm = (xa + xb) / 2, half = (xb - xa) / 2, z0 = bridge.z;
  const sag = (x) => { const t = (x - xm) / half; return deckAt(xm) + 2.5 + (T - deckAt(xm) - 2.5) * t * t; };
  for (const s of [-1, 1]) {
    const z = z0 + s * cableLat, seg = 30;
    for (let i = 0; i < seg; i++) {
      const x0 = xa + ((xb - xa) * i) / seg, x1 = xa + ((xb - xa) * (i + 1)) / seg;
      g.beam([x0, sag(x0), z], [x1, sag(x1), z], 0.8, 0xe8e4da, { aux: 0.9 });
    }
    for (let x = xa + 12; x < xb - 6; x += 12) { const y = sag(x); g.beam([x, y, z], [x, deckAt(x) + 0.5, z], 0.12, 0xe8e4da, { aux: 0.9 }); }
    for (const [xt, xan] of [[xa, bridge.anchors[0]], [xb, bridge.anchors[1]]]) {
      const ya = 8, n = 8;
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, f = (t) => [xt + (xan - xt) * t, T + (ya - T) * t - 6 * t * (1 - t), z0 + s * (cableLat + (ANCHOR_LAT - cableLat) * t)];
        g.beam(f(t0), f(t1), 0.8, 0xe8e4da, { aux: 0.9 });
      }
    }
  }
  return g.build();
}
/** Anchorage blocks of the main cables (local frame: X across the bridge axis, ground at y = 0). */
export const ANCHOR_LAT = 23;
export function buildAnchorage() {
  const g = new Geo();
  for (const s of [-1, 1]) g.box(11, 9, 16, s * ANCHOR_LAT, 4.5, 0, 0xb3ad9f, { aux: 0.15 }).box(9, 1.2, 14, s * ANCHOR_LAT, 9.6, 0, 0x9c9584);
  return g.build();
}

/** Çamlıca TV tower (≈ 220 m): tapering shaft, two observation pods, antenna mast. */
export function buildTvTower(h = 220) {
  const g = new Geo(), shaft = h * 0.72;
  g.cyl(9, 16, 10, 8, 0, 0, 0, 0xb9b5aa);
  g.cyl(4.2, 9.5, shaft - 10, 8, 0, 10, 0, 0xe7e4dc, { aux: 0.25 });
  for (const [y, r, hh] of [[shaft * 0.62, 11, 9], [shaft - 4, 13, 14]]) {
    g.cyl(r, r * 0.7, 3, 16, 0, y - 3, 0, 0xd8d4ca).cyl(r, r, hh, 16, 0, y, 0, 0x5e7f99, { aux: 0.9 }).cyl(r * 0.6, r, 3, 16, 0, y + hh, 0, 0xd8d4ca);
  }
  g.cyl(1.4, 3.2, h - shaft - 10, 6, 0, shaft + 13, 0, 0xc9c5bc).cyl(0.3, 0.6, 12, 4, 0, h - 12, 0, 0xb8322a);
  return g.build();
}

/** Kapalıçarşı: long low stone hall with rows of small lead domes and arched gates (local frame, w × d). */
export function buildBazaar(w, d) {
  const g = new Geo(), H = 8;
  g.box(w, H, d, 0, H / 2, 0, 0xd2c6a8, { aux: 0.2 });
  g.box(w + 1, 0.6, d + 1, 0, H + 0.3, 0, 0xb9ad8f);
  const nx = Math.max(2, Math.floor(w / 9)), nz = Math.max(1, Math.floor(d / 9));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = -w / 2 + (w / nx) * (i + 0.5), z = -d / 2 + (d / nz) * (j + 0.5);
    g.cyl(3.2, 3.4, 1.2, 8, x, H + 0.6, z, 0xc9bd9f);
    dome(g, 3.2, x, H + 1.8, z, LEAD, { seg: 8, rings: 3 });
  }
  for (const s of [-1, 1]) for (let i = -1; i <= 1; i++) g.box(4.2, 5.4, 0.4, i * w * 0.32, 2.7, s * (d / 2 + 0.1), 0x3b2a1e, { aux: 0.5 });
  for (const s of [-1, 1]) g.box(0.4, 5.4, 4.2, s * (w / 2 + 0.1), 2.7, 0, 0x3b2a1e, { aux: 0.5 });
  return g.build();
}
// ------------------------------------------------------------------------------------------------ fortresses
const FORT = 0xb9ad92, FORT_DARK = 0x9a8f78, FORT_TOP = 0xa89d84;
/**
 * A hisar (fortress) in its local frame (local +Z = towards the sea; lw = extent along local X, ld = along local Z).
 * kind 'rumeli': three great towers (two round with conical lead caps, one twelve-sided) joined by crenellated curtain
 * walls with three small towers and a gate on the sea side. kind 'anadolu': a square keep inside a small walled
 * enclosure with four round corner towers. Returns { geometry, walls: [{ ax, az, bx, bz, h, t }], towers: [{ x, z, r, h }] }
 * (local, for colliders). Stone faces glow faintly at night (floodlit).
 */
export function buildFortress(kind, lw, ld) {
  const g = new Geo(), walls = [], towers = [], flood = 0.25;
  const tower = (x, z, r, h, seg = 12, cap = true) => {
    g.cyl(r + 0.6, r + 1.0, 2.2, seg, x, 0, z, FORT_DARK, { aux: STONE_AUX() });
    g.cyl(r, r + 0.4, h - 2.2, seg, x, 2.2, z, FORT, { aux: STONE_AUX(flood) });
    g.cyl(r + 0.5, r + 0.5, 1.1, seg, x, h - 1.1, z, FORT_TOP);
    for (let i = 0; i < seg; i += 2) { const a = (i / seg) * TAU; g.box(1.2, 1.3, 0.9, x + Math.sin(a) * (r + 0.1), h + 0.65, z + Math.cos(a) * (r + 0.1), FORT_TOP, { ry: a }); }
    for (let k = 0; k < 3; k++) { const a = k * 2.1 + x * 0.1; g.box(0.5, 1.6, 0.3, x + Math.sin(a) * (r + 0.42), h * (0.45 + k * 0.15), z + Math.cos(a) * (r + 0.42), 0x2a2e33, { ry: a, aux: 0.5 }); }
    if (cap) g.cyl(0.15, r + 1.3, r * 1.25, seg, x, h, z, LEAD).cyl(0.05, 0.12, 1.6, 4, x, h + r * 1.25, z, GOLD);
    towers.push({ x, z, r: r + 0.4, h });
  };
  const wall = (ax, az, bx, bz, h, t = 3, gap = 0) => {
    const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, ry = Math.atan2(ux, uz);
    const parts = gap > 0 ? [[0, (L - gap) / 2], [(L + gap) / 2, L]] : [[0, L]];
    for (const [s0, s1] of parts) {
      const len = s1 - s0, mx = ax + ux * (s0 + s1) / 2, mz = az + uz * (s0 + s1) / 2;
      g.box(t, h, len, mx, h / 2, mz, FORT, { ry, aux: STONE_AUX(flood) }).box(t + 0.4, 0.5, len, mx, h + 0.25, mz, FORT_TOP, { ry });
      for (let s = s0 + 1.5; s < s1 - 1; s += 3) for (const side of [-1, 1]) g.box(0.5, 1.2, 1.4, ax + ux * s - uz * side * (t / 2 - 0.1), h + 1.1, az + uz * s + ux * side * (t / 2 - 0.1), FORT_TOP, { ry });
      walls.push({ ax: ax + ux * s0, az: az + uz * s0, bx: ax + ux * s1, bz: az + uz * s1, h, t });
    }
    if (gap > 0) {                                   // gate arch over the opening
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      g.box(t + 1.2, 2.2, gap + 2, mx, h - 1.1, mz, FORT_DARK, { ry });
    }
  };
  if (kind === 'rumeli') {
    const X = lw / 2, Z = ld / 2;
    const T1 = [-X * 0.78, Z * 0.62], T2 = [X * 0.74, Z * 0.58], T3 = [X * 0.06, -Z * 0.76];
    const S1 = [0, Z * 0.86], S2 = [X * 0.86, -Z * 0.12], S3 = [-X * 0.88, -Z * 0.18];
    const ring = [T1, S1, T2, S2, T3, S3];
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; wall(a[0], a[1], b[0], b[1], 11, 3.2, i === 0 ? 7 : 0); }
    tower(T1[0], T1[1], 10.5, 30, 14);
    tower(T2[0], T2[1], 11.5, 32, 12, false);
    g.cyl(11.8, 12.4, 1.6, 12, T2[0], 32, T2[1], FORT_DARK);
    tower(T3[0], T3[1], 9, 27, 14);
    for (const [x, z] of [S1, S2, S3]) tower(x, z, 4.2, 15, 10);
    // the small mosque minaret stump and a few inner ruins
    g.cyl(1.2, 1.4, 9, 10, -X * 0.15, 0, Z * 0.05, FORT).cyl(0.1, 1.5, 2.6, 10, -X * 0.15, 9, Z * 0.05, LEAD);
    g.box(14, 3, 5, X * 0.2, 1.5, Z * 0.15, FORT_DARK).box(5, 2.2, 8, -X * 0.4, 1.1, -Z * 0.2, FORT_DARK);
  } else {
    const X = lw / 2 - 3, Z = ld / 2 - 3;
    const C = [[-X, -Z], [X, -Z], [X, Z], [-X, Z]];
    for (let i = 0; i < 4; i++) { const a = C[i], b = C[(i + 1) % 4]; wall(a[0], a[1], b[0], b[1], 8, 2.6, i === 2 ? 6 : 0); }
    for (const [x, z] of C) tower(x, z, 3.6, 11, 10);
    // the keep (square donjon) with a pyramid lead roof
    g.box(11, 22, 11, 0, 11, -1, FORT, { aux: STONE_AUX(flood) }).box(12, 0.8, 12, 0, 22.4, -1, FORT_TOP);
    for (let i = -1; i <= 1; i++) for (const s of [-1, 1]) g.box(1.3, 1.3, 0.8, i * 4, 23.4, -1 + s * 5.6, FORT_TOP).box(0.8, 1.3, 1.3, s * 5.6, 23.4, -1 + i * 4, FORT_TOP);
    const roof = new THREE.ConeGeometry(7.6, 6, 4, 1); roof.rotateY(Math.PI / 4); roof.translate(0, 3, 0); g.add(roof, 0, 22.8, -1, LEAD);
    for (const y of [8, 15]) for (const s of [-1, 1]) g.box(0.6, 1.8, 0.3, 0, y, -1 + s * 5.6, 0x2a2e33, { aux: 0.6 });
    towers.push({ x: 0, z: -1, r: 6.2, h: 22 });
  }
  return { geometry: g.build(), walls, towers };
}
export { WARM };

// ------------------------------------------------------------------------------------------------ airport + military zone
/** Airport control tower (local frame; h = top of the cab roof): ops building, tapering shaft, glazed cab, mast. */
export function buildControlTower(h = 48) {
  const g = new Geo(), cabY = h - 8, CON = 0xd9d6cf;
  g.box(18, 9, 12, 0, 4.5, 0, 0xcfcbc2, { aux: 0.15 }).box(18.4, 0.4, 12.4, 0, 9.2, 0, 0x8b9197);
  for (const s of [-1, 1]) g.box(14, 1.4, 0.15, 0, 5.5, s * 6.05, 0x1c2630, { aux: 0.7 });
  g.cyl(2.9, 3.6, cabY - 2, 10, 0, 0, 0, CON, { aux: 0.12 });
  g.cyl(6.4, 3.2, 2, 12, 0, cabY - 2, 0, 0xbab6ad);
  g.cyl(6.6, 6.0, 4.6, 12, 0, cabY, 0, 0x3d6a86, { aux: 0.85 });
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; g.box(0.18, 4.6, 0.18, Math.cos(a) * 6.35, cabY + 2.3, Math.sin(a) * 6.35, DARK); }
  g.cyl(7.4, 6.8, 0.8, 12, 0, cabY + 4.6, 0, 0xe6e3dc).cyl(1.2, 1.6, 1.6, 8, 0, cabY + 5.4, 0, 0xbab6ad);
  g.cyl(0.12, 0.2, 6, 4, 0, cabY + 7, 0, STEEL).cyl(0.5, 0.5, 0.5, 6, 0, cabY + 13, 0, RED, { aux: 1 });
  g.box(2.4, 0.3, 0.3, 1.6, cabY + 9, 0, STEEL).box(0.6, 0.9, 0.6, 2.8, cabY + 9.4, 0, 0xf1eee6);   // radar
  return g.build();
}

/** Military watchtower (≈ 12 m): four steel legs, braced, cabin with windows and a searchlight, ladder. */
export function buildWatchtower(h = 12) {
  const g = new Geo(), P = h - 3.6, OLIVE = 0x5d6346, L = 1.7;
  for (const [x, z] of [[-L, -L], [L, -L], [L, L], [-L, L]]) g.beam([x * 1.25, 0, z * 1.25], [x, P, z], 0.22, STEEL);
  for (const y of [P * 0.33, P * 0.66]) for (const [a, b] of [[[-L, -L], [L, -L]], [[L, -L], [L, L]], [[L, L], [-L, L]], [[-L, L], [-L, -L]]]) g.beam([a[0] * 1.15, y, a[1] * 1.15], [b[0] * 1.15, y, b[1] * 1.15], 0.1, STEEL);
  g.box(4.6, 0.25, 4.6, 0, P, 0, 0x6d6a5c).box(3.8, 1.1, 3.8, 0, P + 0.68, 0, OLIVE);
  for (const [x, z] of [[-1.85, -1.85], [1.85, -1.85], [1.85, 1.85], [-1.85, 1.85]]) g.box(0.16, 2.2, 0.16, x, P + 2.2, z, OLIVE);
  for (const s of [-1, 1]) { g.box(3.5, 0.9, 0.06, 0, P + 1.9, s * 1.86, 0x1c2630, { aux: 0.5 }); g.box(0.06, 0.9, 3.5, s * 1.86, P + 1.9, 0, 0x1c2630, { aux: 0.5 }); }
  const roof = new THREE.ConeGeometry(3.4, 1.2, 4, 1); roof.rotateY(Math.PI / 4); roof.translate(0, 0.6, 0); g.add(roof, 0, P + 3.3, 0, OLIVE);
  g.cyl(0.3, 0.25, 0.5, 6, 1.6, P + 2.6, 1.6, 0xfff2cf, { aux: 1, rz: 0.6 });
  g.beam([0, 0, 2.6], [0, P, 1.9], 0.5, STEEL, { t2: 0.08 });
  return g.build();
}

/**
 * Fence along runs [{ ax, az, bx, bz }] (WORLD coordinates, built at the origin): posts every `post` m, `wires`
 * horizontal wires, optional razor-wire coil on top (military). Returns a geometry.
 */
export function buildFence(runs, { height = 2.6, post = 8, wires = 4, razor = false, color = 0x8f969b, mesh = 0xa9b0ad } = {}) {
  const g = new Geo();
  for (const f of runs) {
    const len = Math.hypot(f.bx - f.ax, f.bz - f.az); if (len < 0.5) continue;
    const dx = (f.bx - f.ax) / len, dz = (f.bz - f.az) / len, n = Math.max(1, Math.round(len / post));
    for (let i = 0; i <= n; i++) { const s = (len * i) / n; g.box(0.14, height, 0.14, f.ax + dx * s, height / 2, f.az + dz * s, color); }
    for (let s0 = 0; s0 < len - 0.01; s0 += 64) {
      const s1 = Math.min(len, s0 + 64), a = [f.ax + dx * s0, 0, f.az + dz * s0], b = [f.ax + dx * s1, 0, f.az + dz * s1];
      for (let k = 1; k <= wires; k++) { const y = (height * k) / (wires + 0.4); g.beam([a[0], y, a[2]], [b[0], y, b[2]], 0.05, 0x6f767b); }
      // mesh panel suggestion: a thin dark band low on the fence
      g.beam([a[0], height * 0.42, a[2]], [b[0], height * 0.42, b[2]], 0.03, mesh, { t2: height * 0.8 });
      if (razor) {
        const c = new THREE.CylinderGeometry(0.26, 0.26, s1 - s0, 6, 1, true); c.rotateX(Math.PI / 2);
        g.add(c, (a[0] + b[0]) / 2, height + 0.3, (a[2] + b[2]) / 2, 0x9aa0a4, { ry: Math.atan2(dx, dz) });
      }
    }
  }
  return g.build();
}

const PAINT = 0xf2f0e8, YELLOW = 0xe8c23a, TARMAC = 0x34373b, APRON = 0x9a9890;
/** 7-segment digit painted flat: centre (x, z), forward unit (fx, fz) = "up" of the glyph, size = glyph height. */
function paintDigit(g, ch, x, y, z, fx, fz, size) {
  const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' }[ch] || '';
  const rx = -fz, rz = fx, w = size * 0.55, t = size * 0.11, ry = Math.atan2(fx, fz);
  const put = (u, v, along) => { const px = x + rx * u + fx * v, pz = z + rz * u + fz * v; g.box(along ? t : w, 0.02, along ? size * 0.5 : t, px, y, pz, PAINT, { ry }); };
  for (const s of SEG) {
    if (s === 'a') put(0, size / 2, false); if (s === 'g') put(0, 0, false); if (s === 'd') put(0, -size / 2, false);
    if (s === 'b') put(w / 2, size / 4, true); if (s === 'c') put(w / 2, -size / 4, true);
    if (s === 'f') put(-w / 2, size / 4, true); if (s === 'e') put(-w / 2, -size / 4, true);
  }
}

/** Runway, taxiways, apron with paint, edge / threshold / approach lights — WORLD coordinates (build at the origin). */
export function buildAirfield(ap) {
  const g = new Geo(), R = ap.runway, Y = 0.05, fx = R.dirX, fz = R.dirZ, rx = -fz, rz = fx, ry = Math.atan2(fx, fz), M = R.markings;
  const at = (s, o) => [R.ax + fx * s + rx * o, R.az + fz * s + rz * o];
  const mark = (s, o, along, across, color = PAINT) => { const [x, z] = at(s, o); g.box(across, 0.02, along, x, Y + 0.012, z, color, { ry }); };
  // pavements
  { const [x, z] = at(R.length / 2, 0); g.box(R.width + 6, 0.1, R.length + 60, x, Y - 0.05, z, 0x2a2c30, { ry }); }
  for (const t of ap.taxiways) {
    const L = Math.hypot(t.bx - t.ax, t.bz - t.az), tr = Math.atan2(t.bx - t.ax, t.bz - t.az);
    g.box(t.width, 0.1, L + t.width, (t.ax + t.bx) / 2, Y - 0.06, (t.az + t.bz) / 2, TARMAC, { ry: tr });
    g.box(0.5, 0.02, L, (t.ax + t.bx) / 2, Y + 0.006, (t.az + t.bz) / 2, YELLOW, { ry: tr });
    for (const s of [-1, 1]) { const ox = Math.cos(tr) * s * (t.width / 2 - 1), oz = -Math.sin(tr) * s * (t.width / 2 - 1); g.box(0.3, 0.02, L, (t.ax + t.bx) / 2 + ox, Y + 0.006, (t.az + t.bz) / 2 + oz, YELLOW, { ry: tr }); }
  }
  g.box(ap.apron.w, 0.1, ap.apron.d, ap.apron.x, Y - 0.07, ap.apron.z, APRON);
  for (const p of ap.parkingSpots) {                  // lead-in lines + stop bar
    const px = Math.sin(p.yaw), pz = Math.cos(p.yaw);
    g.box(0.4, 0.02, p.size, p.x - px * p.size * 0.1, Y + 0.004, p.z - pz * p.size * 0.1, YELLOW, { ry: p.yaw });
    g.box(4, 0.02, 0.5, p.x + px * p.size * 0.4, Y + 0.004, p.z + pz * p.size * 0.4, YELLOW, { ry: p.yaw });
  }
  // runway paint: edge lines, centreline dashes, threshold piano keys, numbers, aiming points, touchdown zone bars
  for (const s of [-1, 1]) mark(R.length / 2, s * M.edgeLines.offset, R.length, M.edgeLines.width);
  for (let s = M.centreline.from; s < R.length - M.centreline.from; s += M.centreline.dash + M.centreline.gap) mark(s + M.centreline.dash / 2, 0, M.centreline.dash, M.centreline.width);
  for (const th of R.thresholds) {
    const a = th.end === 'a', base = (d) => (a ? d : R.length - d), dir = a ? 1 : -1;
    const k = M.thresholdStripes, pitch = (R.width - 6) / k.count;
    for (let i = 0; i < k.count; i++) { const o = -R.width / 2 + 3 + pitch * (i + 0.5); if (Math.abs(o) < pitch * 0.6) continue; mark(base(k.inset + k.length / 2), o, k.length, k.width); }
    mark(base(2), 0, 1.2, R.width - 2);                                   // threshold bar
    const [nx, nz] = at(base(M.numbers.inset + M.numbers.height / 2), 0), gx = fx * dir, gz = fz * dir, h = M.numbers.height;
    for (let i = 0; i < th.number.length; i++) { const u = (i - (th.number.length - 1) / 2) * h * 0.8; paintDigit(g, th.number[i], nx + -gz * u, Y + 0.014, nz + gx * u, gx, gz, h); }
    for (const s of [-1, 1]) mark(base(M.aimingPoints.at), s * (M.aimingPoints.offset + M.aimingPoints.width / 2), M.aimingPoints.length, M.aimingPoints.width);
    for (const d of M.touchdown.at) for (const s of [-1, 1]) for (const k2 of [0, 1]) mark(base(d), s * (M.touchdown.offset + k2 * 5), M.touchdown.length, M.touchdown.width);
    // threshold lights (green) across the runway end
    for (let o = -R.width / 2; o <= R.width / 2 + 0.01; o += 3) { const [x, z] = at(base(-1.5), o); g.box(0.4, 0.3, 0.4, x, 0.15, z, 0x2fe06b, { aux: 1 }); }
  }
  for (let s = 0; s <= R.length + 0.01; s += R.edgeLights.spacing) for (const o of [-1, 1]) { const [x, z] = at(s, o * R.edgeLights.offset); g.box(0.3, 0.45, 0.3, x, 0.22, z, 0xfff2cf, { aux: 1 }); }
  // approach lights: poles with a crossbar of lamps
  for (const l of R.approachLights) {
    g.cyl(0.12, 0.16, 2.8, 5, l.x, 0, l.z, STEEL);
    const L = l.bar; g.box(Math.abs(rx) * L + 0.25, 0.18, Math.abs(rz) * L + 0.25, l.x, 2.9, l.z, STEEL);
    for (let u = -L / 2; u <= L / 2 + 0.01; u += L / 4) g.box(0.4, 0.35, 0.4, l.x + rx * u, 3.15, l.z + rz * u, 0xfff2cf, { aux: 1 });
  }
  // windsock by the runway midpoint
  { const [x, z] = at(R.length * 0.5, R.width / 2 + 70); g.cyl(0.1, 0.14, 7, 5, x, 0, z, PAINT); g.cyl(0.25, 0.55, 3, 6, x + 1.6, 6.6, z, 0xe8602a, { rz: Math.PI / 2 + 0.2 }); }
  return g.build();
}

/** Military ground: helipad, motor pool, firing range (berm + targets), parade ground + flagpole — WORLD coordinates. */
export function buildMilitaryGround(mb) {
  const g = new Geo(), Y = 0.05;
  const h = mb.helipad;
  g.cyl(h.radius, h.radius, 0.1, 24, h.x, Y - 0.06, h.z, 0x9c9a92);
  g.cyl(h.radius - 0.6, h.radius - 0.6, 0.02, 24, h.x, Y + 0.04, h.z, YELLOW).cyl(h.radius - 1.4, h.radius - 1.4, 0.03, 24, h.x, Y + 0.045, h.z, 0x9c9a92);
  g.box(1.6, 0.03, 8, h.x - 2.4, Y + 0.06, h.z, PAINT).box(1.6, 0.03, 8, h.x + 2.4, Y + 0.06, h.z, PAINT).box(3.2, 0.03, 1.4, h.x, Y + 0.06, h.z, PAINT);
  const m = mb.motorPool;
  g.box(m.w, 0.1, m.d, m.x, Y - 0.06, m.z, 0x3b3e42);
  for (let x = m.x - m.w / 2 + 6; x < m.x + m.w / 2; x += 8) g.box(0.25, 0.02, 9, x, Y, m.z + m.d / 2 - 6, PAINT);
  const r = mb.range, OL = 0x7b6a4c;
  g.box(r.w, 0.1, r.d, r.x, Y - 0.07, r.z, 0x8a7553);
  g.box(10, 6, r.d + 8, r.x + r.w / 2 + 3, 3, r.z, OL);                                         // earth berm
  for (const t of r.targets) { g.box(0.12, 1.8, 0.12, t.x - 0.5, 0.9, t.z, 0x6d5a3a).box(0.12, 1.8, 0.12, t.x + 0.5, 0.9, t.z, 0x6d5a3a).box(0.1, 1.2, 1.0, t.x, 1.6, t.z, 0xe7e1cf, { ry: 0 }); }
  for (let z = r.z - r.d / 2 + 4; z < r.z + r.d / 2; z += 6) g.box(2.4, 1.1, 1.2, r.x - r.w / 2 + 6, 0.55, z, 0x7d7a6e);   // firing points
  const p = mb.parade;
  g.box(p.w, 0.1, p.d, p.x, Y - 0.06, p.z, 0xa7a297);
  g.cyl(0.12, 0.18, 14, 6, p.x, 0, p.z - p.d / 2 + 4, PAINT).box(0.05, 2.2, 3.4, p.x, 12.6, p.z - p.d / 2 + 5.8, RED);
  return g.build();
}

/**
 * Wind turbine tower (wave 3 fill, Black Sea plateau): tapered white steel tower `hub` m high, nacelle on top (facing
 * local +Z), red aviation-light box. The rotor is separate (buildRotor) so landmarks.js can spin it.
 */
export function buildWindTower(hub = 58) {
  const g = new Geo(), W = 0xeef0ee;
  g.cyl(4.2, 4.6, 1.2, 12, 0, 0, 0, 0xb8b4aa);
  g.cyl(1.25, 2.1, hub - 1.2, 12, 0, 1.2, 0, W, { grad: [0.86, 1.04] });
  g.box(2.6, 2.8, 7.2, 0, hub + 0.6, -0.9, W).cyl(1.1, 1.3, 1.6, 10, 0, hub + 0.8, 3.4, W, { rx: Math.PI / 2 });
  g.box(0.5, 0.35, 0.5, 0, hub + 2.2, -3.4, 0xd03020, { aux: 1 });
  return g.build();
}
/** Three-blade rotor (blades 26 m) in the local XY plane, hub at the origin, facing +Z. */
export function buildRotor(len = 26) {
  const g = new Geo(), W = 0xf3f4f2;
  g.cyl(0.9, 1.25, 2.2, 10, 0, 0, -0.4, W, { rx: Math.PI / 2 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2, sx = Math.sin(a), sy = Math.cos(a);
    g.beam([sx * 0.8, sy * 0.8, 0.4], [sx * len * 0.35, sy * len * 0.35, 0.4], 1.5, W, { t2: 0.4 });
    g.beam([sx * len * 0.35, sy * len * 0.35, 0.4], [sx * len, sy * len, 0.4], 0.7, W, { t2: 0.22 });
  }
  return g.build();
}
/** Power-line lattice pylon (`h` m): four legs tapering to a waist, two cross-arms with insulator strings. Arms along local X. */
export function buildPylon(h = 30) {
  const g = new Geo(), S = 0x7f868a, B = 3.2, top = 1.0, armY = [h * 0.72, h * 0.9];
  const leg = (sx, sz) => g.beam([sx * B, 0, sz * B], [sx * top, h, sz * top], 0.28, S);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) leg(sx, sz);
  for (const y of [h * 0.18, h * 0.38, h * 0.58]) {
    const w = B + (top - B) * (y / h);
    for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) g.beam([a[0] * w, y, a[1] * w], [b[0] * w, y, b[1] * w], 0.14, S);
    const w2 = B + (top - B) * ((y + h * 0.2) / h);
    for (const s of [-1, 1]) { g.beam([-w, y, s * w], [w2, y + h * 0.2, s * w2], 0.1, S); g.beam([s * w, y, -w], [s * w2, y + h * 0.2, w2], 0.1, S); }
  }
  armY.forEach((y, i) => {
    const L = i ? 6 : 8.5;
    g.beam([-L, y, 0], [L, y, 0], 0.3, S, { t2: 0.6 });
    for (const s of [-1, 1]) { g.beam([s * top, y - 2.2, 0], [s * L, y, 0], 0.14, S); g.cyl(0.18, 0.18, 1.8, 5, s * (L - 0.4), y - 1.8, 0, 0x9aa7b0); }
  });
  return g.build();
}
/** Sagging wires between consecutive pylons [{ x, y, z, yaw }] of one line (arm tips of buildPylon; world coordinates). */
export function buildWires(list, h = 30) {
  const g = new Geo(), C = 0x2a2d30, tips = [[-8.5 + 0.4, h * 0.72 - 1.8], [8.5 - 0.4, h * 0.72 - 1.8], [-6 + 0.4, h * 0.9 - 1.8], [6 - 0.4, h * 0.9 - 1.8]];
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1], span = Math.hypot(b.x - a.x, b.z - a.z);
    if (span > 560) continue;
    for (const [lx, ly] of tips) {
      const pa = [a.x + lx * Math.cos(a.yaw), a.y + ly, a.z - lx * Math.sin(a.yaw)], pb = [b.x + lx * Math.cos(b.yaw), b.y + ly, b.z - lx * Math.sin(b.yaw)];
      const N = 6; let prev = pa;
      for (let k = 1; k <= N; k++) {
        const t = k / N, sag = Math.sin(t * Math.PI) * span * 0.025;
        const p = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t - sag, pa[2] + (pb[2] - pa[2]) * t];
        g.beam(prev, p, 0.07, C); prev = p;
      }
    }
  }
  return g.build();
}
