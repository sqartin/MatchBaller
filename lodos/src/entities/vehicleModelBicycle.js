// Procedural bicycles (vehicleDefs kind 'bike' + pedal: true; bodies 'citybike' Kumru, 'bmx' Çekirge, 'mtb' Karaca).
// Same type record as vehicleModelExtra.procBike (detail-shader layout: paint = the tinted frame tubes / fenders, det =
// everything else), so paint, wear, LODs, lamps work like on every vehicle. Thin real geometry: butted frame tubes,
// 28–36 laced spokes per wheel (crossing flanges), tyres (knobby on the MTB), rims, hubs, disc rotors, chain runs,
// cassette, derailleur, brakes, bars / stem / grips, saddle; city bike: step-through frame, fenders, rack, wicker
// basket, chain guard, lamps; BMX: riser bars with crossbar, axle pegs, gyro-less; MTB: suspension fork, flat bars.
// The crank set (chainring, arms, pedals) is NOT in the type: it turns with the pedalling, see crankGeometry() —
// gameplay/gearBicycle.js adds it to each bicycle's group at type.bike.bb.
//
// API
//   bicycleType(def) → type | null          (body 'citybike' | 'bmx' | 'mtb')
//   BIKE_GEO[body] → { bb: [y, z], saddle: [y, z], bars: [x, y, z], crankR, reach, tilt }   rider geometry (gear.js pose)
//   crankGeometry(body, lo) → BufferGeometry  (position / normal / color) around the bottom bracket, axis X; the left
//                                             crank points up at angle 0
import * as THREE from 'three';
import { GeoBuilder, lin } from './vehicleModelGeo.js';
import { MAT, setMat } from './vehicleModelBody.js';
import { LIGHT } from './vehicleModelMaterials.js';

const DET = { uv: true, aux: { name: 'aux', size: 4 } };
const TAU = Math.PI * 2;
const m3 = (c, metal = 0, rough = 0.6) => [c, metal, rough];
const C = {
  black: lin(0x111214), dark: lin(0x24262a), alu: lin(0xb9bec4), chrome: lin(0xdde1e5), rubber: lin(0x101011), tan: lin(0x7a5a3a),
  brown: lin(0x5a3820), wicker: lin(0x9c7444), wickerD: lin(0x6e4e2c), cream: lin(0xe8e0cc), red: lin(0xb0160f), amber: lin(0xff8a12),
  lamp: lin(0xf2f0e6), gold: lin(0xc9a04a), chain: lin(0x4a4d52), gum: lin(0x5b4128),
};

// rider / frame geometry per body (model space: +Z forward, y up; x = 0 plane)
export const BIKE_GEO = {
  citybike: { bb: [0.3, -0.06], saddle: [0.905, -0.3], bars: [0.3, 1.04, 0.16], crankR: 0.17, reach: 1, tilt: 0.12 },
  bmx: { bb: [0.29, -0.05], saddle: [0.72, -0.27], bars: [0.33, 0.96, 0.24], crankR: 0.175, reach: 0.55, tilt: 0.3 },
  mtb: { bb: [0.33, -0.08], saddle: [0.935, -0.31], bars: [0.38, 1.03, 0.36], crankR: 0.17, reach: 0.25, tilt: 0.38 },
};

const tris = (g) => (g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0);
const tube = (b, a, c, r, seg = 8, r1 = r) => b.cyl(a[0], a[1], a[2], c[0], c[1], c[2], r, r1, seg);
const mid = (a, c, t = 0.5) => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];

/** Curved band (fender) around the axle at (cy, cz): angles from +Z towards +Y, both faces. */
function arcBand(b, cy, cz, r, hw, a0, a1, n) {
  for (let i = 0; i < n; i++) {
    const t0 = a0 + (a1 - a0) * (i / n), t1 = a0 + (a1 - a0) * ((i + 1) / n);
    const y0 = cy + Math.sin(t0) * r, z0 = cz + Math.cos(t0) * r, y1 = cy + Math.sin(t1) * r, z1 = cz + Math.cos(t1) * r;
    b.quadFlat(-hw, y0, z0, hw, y0, z0, hw, y1, z1, -hw, y1, z1);        // outside
    b.quadFlat(-hw, y1 - 0.004, z1, hw, y1 - 0.004, z1, hw, y0 - 0.004, z0, -hw, y0 - 0.004, z0);   // inside
  }
}

/** Wheel around the origin (axis X): tyre, rim, hub, laced spokes, optional knobs / disc rotor. */
function buildWheelGeo(b, o, lo) {
  const R = o.R, tw = o.tw, rimR = R - tw * 0.95;
  const seg = lo ? 10 : o.knobby ? 28 : 32;
  setMat(b, MAT.rubber);
  b.torus(0, 0, 0, 0, 1, 0, 0, 0, 1, R - tw / 2, tw / 2, seg, lo ? 4 : 6);
  if (o.wall && !lo) { setMat(b, m3(C.gum, 0, 0.85)); b.torus(0, 0, 0, 0, 1, 0, 0, 0, 1, R - tw * 0.82, tw * 0.3, seg, 4); }
  if (o.knobby && !lo) {
    setMat(b, MAT.rubber);
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * TAU, c = Math.cos(a), s = Math.sin(a), rr = R - 0.004;
      b.transform(new THREE.Matrix4().makeRotationX(-a).setPosition(0, s * rr, c * rr));
      b.box(i & 1 ? 0.018 : -0.018, 0, 0, 0.022, 0.016, 0.02);
      b.transform(null);
    }
  }
  // rim (box section) + braking track
  setMat(b, m3(o.rimC || C.alu, 0.85, 0.3));
  b.torus(0, 0, 0, 0, 1, 0, 0, 0, 1, rimR, lo ? 0.012 : 0.011, lo ? 10 : seg, lo ? 3 : 5);
  if (lo) return;
  // hub shell + flanges + axle
  setMat(b, m3(C.alu, 0.9, 0.3));
  b.cyl(-0.05, 0, 0, 0.05, 0, 0, 0.018, 0.018, 10, true, true);
  b.cyl(-0.036, 0, 0, -0.032, 0, 0, 0.03, 0.03, 10, true, true);
  b.cyl(0.032, 0, 0, 0.036, 0, 0, 0.03, 0.03, 10, true, true);
  setMat(b, m3(C.dark, 0.6, 0.4)); b.cyl(-0.075, 0, 0, 0.075, 0, 0, 0.006, 0.006, 6);
  // spokes: two-cross lacing, alternating flanges, tangential at the hub
  setMat(b, m3(o.spokeC || C.chrome, 0.95, 0.25));
  const n = o.spokes;
  for (let i = 0; i < n; i++) {
    const side = i & 1 ? 1 : -1, ah = (i / n) * TAU, cross = (side * ((i >> 1) & 1 ? 1 : -1)) * (TAU / n) * 2.5;
    const ar = ah + cross;
    b.cyl(side * 0.034, Math.sin(ah) * 0.028, Math.cos(ah) * 0.028, side * 0.008, Math.sin(ar) * (rimR - 0.008), Math.cos(ar) * (rimR - 0.008), 0.0026, 0.0026, 3);
  }
  if (o.disc) {
    setMat(b, m3(C.chrome, 1, 0.22));
    b.discX(-0.045, 0.08, 18, -1, 0, 0, 0.045); b.discX(-0.043, 0.08, 18, 1, 0, 0, 0.045);
    setMat(b, m3(C.dark, 0.6, 0.4)); b.cyl(-0.046, 0, 0, -0.038, 0, 0, 0.046, 0.046, 6, true, false);
  }
}

/** Saddle: tapered padded shell (nose forward) on rails. */
function saddle(b, y, z, w, len, col) {
  setMat(b, m3(col, 0, 0.7));
  b.taperBox(0, y, z - len * 0.1, w, 0.055, len * 0.55, 0.85, 1, 0, 0);
  b.taperBox(0, y + 0.004, z + len * 0.28, w * 0.36, 0.045, len * 0.4, 0.6, 1, 0, 0);
  b.ellipsoid(0, y + 0.022, z - len * 0.16, w * 0.5, 0.025, len * 0.3, 10, 4);
  setMat(b, m3(C.alu, 0.9, 0.35));
  for (const s of [1, -1]) b.cyl(s * 0.03, y - 0.04, z - len * 0.3, s * 0.02, y - 0.035, z + len * 0.35, 0.004, 0.004, 4);
}

function frame(style, b, P, lo, def) {
  const R = def.wheelRadius, hw = def.wheelBase / 2;
  const G = BIKE_GEO[style];
  const RA = [0, R, -hw], FA = [0, R, hw], BB = [0, G.bb[0], G.bb[1]];
  const seg = lo ? 4 : 8;
  // geometry per style
  let ST, HT, HB, TT0 = null;
  if (style === 'citybike') { ST = [0, 0.8, -0.27]; HT = [0, 0.86, 0.35]; HB = [0, 0.64, 0.4]; }
  else if (style === 'bmx') { ST = [0, 0.6, -0.22]; HT = [0, 0.7, 0.3]; HB = [0, 0.55, 0.34]; }
  else { ST = [0, 0.78, -0.27]; HT = [0, 0.93, 0.37]; HB = [0, 0.77, 0.43]; TT0 = [0, 0.74, -0.25]; }
  const tr = style === 'mtb' ? 0.024 : style === 'bmx' ? 0.021 : 0.019;
  // ---- frame tubes (paint)
  const pb = P.paint;
  const pt = () => { if (pb.AUX) setMat(pb, MAT.paint, 0, 1); else pb.color(1, 1, 1); return pb; };
  tube(pt(), HB, HT, tr * 1.25, seg);                                          // head tube
  tube(pt(), BB, ST, tr * 0.95, seg);                                          // seat tube
  if (style === 'citybike') {
    // step-through: a swooping down tube + a low twin tube
    const k = [0, 0.4, 0.14];
    tube(pt(), HB, k, tr * 1.1, seg); tube(pt(), k, BB, tr * 1.1, seg);
    const k2 = [0, 0.52, 0.2];
    tube(pt(), mid(HB, HT, 0.6), k2, tr * 0.8, seg); tube(pt(), k2, mid(BB, ST, 0.35), tr * 0.8, seg);
  } else {
    tube(pt(), HB, BB, tr * 1.25, seg, tr * 1.1);                              // down tube
    tube(pt(), TT0 || mid(BB, ST, 0.92), mid(HB, HT, 0.75), tr * 0.95, seg);   // top tube
  }
  for (const s of [1, -1]) {
    tube(pt(), [s * 0.025, BB[1], BB[2] - 0.02], [s * 0.065, RA[1], RA[2]], tr * 0.65, seg, tr * 0.5);   // chainstays
    tube(pt(), [s * 0.02, ST[1] - 0.03, ST[2] - 0.01], [s * 0.065, RA[1] + 0.02, RA[2] + 0.01], tr * 0.55, seg, tr * 0.45);   // seatstays
  }
  // dropouts
  setMat(P.det, m3(C.dark, 0.7, 0.4));
  for (const s of [1, -1]) P.det.box(s * 0.066, RA[1] + 0.01, RA[2] + 0.02, 0.008, 0.05, 0.06);
  // ---- fork
  if (style === 'mtb') {
    setMat(P.det, m3(C.black, 0.4, 0.45)); P.det.box(0, HB[1] - 0.03, HB[2] + 0.02, 0.15, 0.04, 0.07);           // crown
    for (const s of [1, -1]) {
      const top = [s * 0.055, HB[1] - 0.03, HB[2] + 0.02], low = [s * 0.06, R + 0.18, hw - 0.02];
      setMat(P.det, m3(C.gold, 0.9, 0.2)); tube(P.det, top, low, 0.016, seg);                                // stanchions
      setMat(P.det, m3(C.black, 0.3, 0.5)); tube(P.det, mid(top, low, 0.55), [s * 0.062, R, hw], 0.021, seg); // lowers
    }
    setMat(P.det, m3(C.black, 0.3, 0.5)); P.det.cyl(-0.06, R + 0.2, hw + 0.03, 0.06, R + 0.2, hw + 0.03, 0.012, 0.012, 6);   // arch
  } else {
    for (const s of [1, -1]) {
      tube(pt(), [s * 0.03, HB[1] - 0.02, HB[2] + 0.01], [s * 0.055, (HB[1] + R) * 0.5, (HB[2] + hw) * 0.5 + 0.02], tr * 0.75, seg);
      tube(pt(), [s * 0.055, (HB[1] + R) * 0.5, (HB[2] + hw) * 0.5 + 0.02], [s * 0.058, R, hw], tr * 0.62, seg, tr * 0.5);
    }
    pt().box(0, HB[1] - 0.025, HB[2] + 0.01, 0.1, 0.035, 0.05);              // fork crown
  }
  // ---- seat post + saddle
  const S = [0, G.saddle[0], G.saddle[1]];
  setMat(P.det, m3(style === 'mtb' ? C.black : C.alu, 0.85, 0.3));
  tube(P.det, ST, [0, S[1] - 0.05, S[2] + 0.02], 0.0135, seg);
  if (style === 'mtb' && !lo) { setMat(P.det, m3(C.dark, 0.4, 0.4)); P.det.cyl(0, ST[1] + 0.02, ST[2] - 0.004, 0, ST[1] + 0.05, ST[2] - 0.012, 0.017, 0.017, 8); }   // dropper collar
  saddle(P.det, S[1], S[2] + 0.02, style === 'citybike' ? 0.2 : 0.14, style === 'citybike' ? 0.26 : 0.27, style === 'citybike' ? C.brown : C.black);
  if (style === 'citybike' && !lo) { setMat(P.det, m3(C.chrome, 1, 0.2)); for (const s of [1, -1]) P.det.torus(s * 0.05, S[1] - 0.045, S[2] - 0.08, 0, 1, 0, 0, 0, 1, 0.022, 0.004, 8, 3); }   // springs
  // ---- stem + bars + grips + levers
  const BAR = G.bars, bz = BAR[2], by = BAR[1], bw = BAR[0];
  setMat(P.det, m3(style === 'citybike' ? C.chrome : C.black, 0.85, 0.3));
  if (style === 'citybike') {
    const sTop = [0, by + 0.02, HT[2] - 0.02];
    tube(P.det, HT, sTop, 0.014, seg); tube(P.det, sTop, [0, by + 0.02, sTop[2] + 0.06], 0.013, seg);
    // swept-back bar: centre forward, ends swept back to the grips
    const c0 = [0, by + 0.02, sTop[2] + 0.06];
    for (const s of [1, -1]) {
      const e1 = [s * 0.2, by + 0.03, c0[2] + 0.02], e2 = [s * bw, by, bz];
      tube(P.det, c0, e1, 0.011, seg); tube(P.det, e1, e2, 0.011, seg);
      setMat(P.det, m3(C.brown, 0, 0.8)); tube(P.det, e2, [s * (bw + 0.02), by, bz - 0.12], 0.017, seg); setMat(P.det, m3(C.chrome, 0.85, 0.3));
    }
  } else if (style === 'bmx') {
    const sTop = [0, HT[1] + 0.07, HT[2] - 0.01];
    tube(P.det, HT, sTop, 0.016, seg);
    P.det.box(0, sTop[1], sTop[2] + 0.02, 0.06, 0.05, 0.07);                 // top-load stem
    for (const s of [1, -1]) {
      tube(P.det, [s * 0.04, sTop[1], sTop[2] + 0.03], [s * (bw - 0.05), by, bz], 0.011, seg);   // risers
      setMat(P.det, m3(C.black, 0, 0.8)); tube(P.det, [s * (bw - 0.07), by, bz], [s * (bw + 0.04), by, bz], 0.017, seg); setMat(P.det, m3(C.black, 0.85, 0.3));
    }
    tube(P.det, [-(bw - 0.05), by, bz], [bw - 0.05, by, bz], 0.011, seg);  // bar
    tube(P.det, [-0.17, by - 0.1, bz + 0.02], [0.17, by - 0.1, bz + 0.02], 0.009, seg);   // crossbar
  } else {
    const sTop = [0, HT[1] + 0.05, HT[2] - 0.005];
    tube(P.det, HT, sTop, 0.016, seg);
    tube(P.det, sTop, [0, by, bz], 0.017, seg);                               // short stem
    tube(P.det, [-bw + 0.04, by, bz], [bw - 0.04, by, bz], 0.0115, seg);
    setMat(P.det, m3(C.black, 0, 0.85));
    for (const s of [1, -1]) tube(P.det, [s * (bw - 0.1), by, bz], [s * (bw + 0.02), by, bz], 0.017, seg);
  }
  if (!lo) {
    setMat(P.det, m3(C.dark, 0.6, 0.4));
    for (const s of [1, -1]) tube(P.det, [s * (bw - 0.09), by + 0.01, bz + 0.005], [s * (bw - 0.03), by - 0.02, bz + 0.09], 0.006, 4);   // levers
    // cables: bars → frame
    setMat(P.det, m3(C.black, 0, 0.7));
    tube(P.det, [0.1, by - 0.01, bz], [0.03, HB[1] + 0.02, HB[2] - 0.04], 0.0035, 3);
    tube(P.det, [-0.1, by - 0.01, bz], [-0.03, (HB[1] + BB[1]) / 2, (HB[2] + BB[2]) / 2 + 0.03], 0.0035, 3);
  }
  // ---- drivetrain (static part): chain runs, rear cog / cassette, derailleur
  const ringR = style === 'bmx' ? 0.1 : style === 'mtb' ? 0.085 : 0.1, cogR = style === 'mtb' ? 0.06 : style === 'bmx' ? 0.042 : 0.045;
  setMat(P.det, m3(C.chain, 0.9, 0.45));
  const cx = -0.05;
  P.det.box(cx, (BB[1] + ringR + RA[1] + cogR) / 2, (BB[2] + RA[2]) / 2, 0.008, 0.01, Math.hypot(BB[2] - RA[2], ringR - cogR) + 0.01);
  P.det.box(cx, (BB[1] - ringR + RA[1] - cogR) / 2, (BB[2] + RA[2]) / 2, 0.008, 0.01, Math.hypot(BB[2] - RA[2], ringR - cogR) + 0.01);
  setMat(P.det, m3(C.alu, 0.9, 0.3));
  if (style === 'mtb' && !lo) {
    for (let i = 0; i < 6; i++) { const r = cogR - i * 0.007; P.det.discX(cx + 0.012 - i * 0.004, r, 14, -1, RA[1], RA[2], 0.02); }
    setMat(P.det, m3(C.black, 0.6, 0.4));
    P.det.box(-0.065, RA[1] - 0.08, RA[2] + 0.02, 0.016, 0.1, 0.04);       // derailleur cage
  } else P.det.discX(cx, cogR, lo ? 8 : 14, -1, RA[1], RA[2], 0.015);
  // ---- brakes
  if (!lo) {
    setMat(P.det, m3(C.dark, 0.7, 0.35));
    if (style === 'mtb') { P.det.box(-0.06, R + 0.07, hw - 0.05, 0.03, 0.05, 0.06); P.det.box(-0.06, RA[1] + 0.07, RA[2] + 0.06, 0.03, 0.05, 0.06); }
    else { P.det.box(0, R + def.wheelRadius * 0.95 + 0.03, hw - 0.04, 0.12, 0.02, 0.03); if (style === 'bmx') P.det.box(0, ST[1] - 0.12, RA[2] + 0.2, 0.12, 0.02, 0.03); }
  }
  // ---- style extras
  if (style === 'citybike') {
    // fenders (paint), rack, basket, chain guard, kickstand, lamps
    arcBand(pt(), R, hw, R + 0.03, 0.03, 0.15, Math.PI * 0.95, lo ? 4 : 9);
    arcBand(pt(), R, -hw, R + 0.03, 0.03, Math.PI * 0.05, Math.PI * 0.85, lo ? 4 : 9);
    setMat(P.det, m3(C.chrome, 0.95, 0.25));
    const rackY = 0.82;
    for (const s of [1, -1]) {
      tube(P.det, [s * 0.07, rackY, -0.28], [s * 0.07, rackY, RA[2] - 0.12], 0.006, 4);
      tube(P.det, [s * 0.07, rackY, RA[2] - 0.08], [s * 0.066, RA[1] + 0.02, RA[2]], 0.006, 4);
      tube(P.det, [s * 0.07, rackY, -0.3], [s * 0.02, ST[1] - 0.03, ST[2] - 0.01], 0.005, 4);
    }
    for (let i = 0; i < (lo ? 2 : 5); i++) { const z = -0.3 - i * ((-0.3 - (RA[2] - 0.12)) / 4) * -1; tube(P.det, [-0.07, rackY, z], [0.07, rackY, z], 0.005, 4); }
    // wicker basket on the bars
    const kz = HT[2] + 0.19, ky = by - 0.13;
    setMat(P.det, m3(C.wicker, 0, 0.9)); P.det.taperBox(0, ky, kz, 0.3, 0.22, 0.24, 1.08, 1.08, 0, 0, false);
    if (!lo) {
      setMat(P.det, m3(C.wickerD, 0, 0.95));
      for (let i = 0; i < 4; i++) P.det.box(0, ky - 0.08 + i * 0.055, kz, 0.31 + i * 0.006, 0.012, 0.245 + i * 0.006);
      setMat(P.det, m3(C.wicker, 0, 0.9)); P.det.box(0, ky + 0.115, kz, 0.335, 0.02, 0.265);
      setMat(P.det, m3(C.chrome, 0.95, 0.25)); tube(P.det, [0.1, ky - 0.11, kz - 0.1], [0.04, R + 0.22, hw - 0.05], 0.005, 4); tube(P.det, [-0.1, ky - 0.11, kz - 0.1], [-0.04, R + 0.22, hw - 0.05], 0.005, 4);
    }
    // chain guard
    pt().taperBox(-0.075, BB[1] + 0.06, (BB[2] + RA[2]) / 2 + 0.03, 0.012, 0.08, Math.abs(BB[2] - RA[2]) * 0.82, 1, 1, 0, 0, false);
    setMat(P.det, m3(C.dark, 0.7, 0.4)); tube(P.det, [0.06, BB[1] - 0.02, BB[2] - 0.12], [0.16, 0.02, BB[2] - 0.2], 0.008, 4);   // kickstand
    setMat(P.det, m3(C.lamp, 0.2, 0.1), LIGHT.head); P.det.ellipsoid(0, HT[1] - 0.06, HT[2] + 0.08, 0.035, 0.035, 0.03, lo ? 6 : 10, lo ? 3 : 5);
    setMat(P.det, m3(C.red, 0.1, 0.3), LIGHT.tail); P.det.box(0, rackY - 0.03, RA[2] - 0.14, 0.07, 0.035, 0.02);
  } else if (style === 'bmx') {
    setMat(P.det, m3(C.chrome, 0.95, 0.2));
    for (const z of [hw, -hw]) for (const s of [1, -1]) P.det.cyl(s * 0.07, R, z, s * 0.16, R, z, 0.019, 0.019, lo ? 6 : 10, false, true);   // pegs
    setMat(P.det, m3(C.red, 0.1, 0.3), LIGHT.tail); P.det.box(0, ST[1] + 0.02, ST[2] - 0.06, 0.04, 0.02, 0.01);
  } else {
    setMat(P.det, m3(C.lamp, 0.2, 0.1), LIGHT.head); P.det.cyl(0, by - 0.01, bz + 0.03, 0, by - 0.01, bz + 0.07, 0.02, 0.022, 8, false, true);
    setMat(P.det, m3(C.red, 0.1, 0.3), LIGHT.tail); P.det.box(0, ST[1] + 0.06, ST[2] - 0.03, 0.035, 0.05, 0.015);
    if (!lo) { pt().box(0, (BB[1] + HB[1]) / 2 + 0.05, (BB[2] + HB[2]) / 2 + 0.02, 0.05, 0.06, 0.02); }   // bottle cage boss
  }
  return { S, BAR, BB, RA };
}

const WHEELS = {
  citybike: { tw: 0.04, spokes: 36, wall: true },
  bmx: { tw: 0.056, spokes: 36, rimC: lin(0x202226), spokeC: lin(0xdde1e5) },
  mtb: { tw: 0.062, spokes: 32, knobby: true, disc: true, rimC: lin(0x18191b), spokeC: lin(0x2a2c30) },
};

export function bicycleType(def) {
  const style = def && BIKE_GEO[def.body] ? def.body : null;
  if (!style) return null;
  const mk = (far) => (far ? { paint: null, glass: null, det: new GeoBuilder(DET) } : { paint: new GeoBuilder(), glass: new GeoBuilder(), det: new GeoBuilder(DET) });
  const S = mk(false), Fb = mk(true);
  Fb.paint = Fb.det; Fb.glass = Fb.det;
  setMat(Fb.det, MAT.paint, 0, 1);
  let info = null;
  for (const [sink, lo] of [[S, 0], [Fb, 1]]) {
    if (sink.paint.AUX) setMat(sink.paint, MAT.paint, 0, 1); else sink.paint.color(1, 1, 1);
    const r = frame(style, sink, sink, lo, def);
    if (!lo) info = r;
  }
  const wo = { R: def.wheelRadius, ...WHEELS[style] };
  const wF = new GeoBuilder(DET), wR = new GeoBuilder(DET);
  buildWheelGeo(wF, wo, 0); buildWheelGeo(wR, wo, 0);
  // far: both wheels as simple rings into the far mesh
  for (const z of [def.wheelBase / 2, -def.wheelBase / 2]) {
    Fb.det.transform(new THREE.Matrix4().makeTranslation(0, def.wheelRadius, z));
    buildWheelGeo(Fb.det, wo, 1);
    Fb.det.transform(null);
  }
  const geos = { paintGeo: S.paint.build(), glassGeo: S.glass.build(), detGeo: S.det.build() };
  const G = BIKE_GEO[style];
  const seats = [new THREE.Vector3(0, G.saddle[0] + 0.03, G.saddle[1] - 0.02)];
  const BB = info.BB;
  const headY = style === 'citybike' ? 0.8 : 0.9, headZ = style === 'citybike' ? 0.43 : G.bars[2] + 0.07;
  const anchors = {
    headlights: style === 'bmx' ? [] : [new THREE.Vector3(0, headY, headZ)],
    taillights: [new THREE.Vector3(0, style === 'citybike' ? 0.79 : 0.66, style === 'citybike' ? -def.wheelBase / 2 - 0.14 : -0.33)],
    exhaust: [], engine: new THREE.Vector3(0, BB[1], BB[2]), siren: null,
    seats, headroom: [2.4], bars: new THREE.Vector3(G.bars[0], G.bars[1], G.bars[2]), pegs: new THREE.Vector3(0.1, BB[1], BB[2]),
  };
  const wheelGeoF = wF.build(), wheelGeoR = wR.build(), farGeo = Fb.det.build();
  return {
    id: def.id, st: { F: def.length / 2, R: -def.length / 2 }, ...geos, wheelGeo: null, wheelGeoF, wheelGeoR, farGeo,
    wheelMode: 'bike', riderGeo: null, anchors, castDetail: true, bike: { style, bb: BB },
    tris0: tris(geos.paintGeo) + tris(geos.glassGeo) + tris(geos.detGeo) + tris(wheelGeoF) + tris(wheelGeoR), tris1: tris(farGeo),
  };
}

/** Crank set around the bottom bracket (origin, axis X): chainring on the right (−X), two arms, pedals. */
export function crankGeometry(style, lo = false) {
  const b = new GeoBuilder();
  const G = BIKE_GEO[style] || BIKE_GEO.citybike, L = G.crankR;
  const ringR = style === 'bmx' ? 0.1 : style === 'mtb' ? 0.085 : 0.1;
  const seg = lo ? 10 : 24;
  const col = (c) => b.color(c[0], c[1], c[2]);
  // chainring (+ teeth ring) on the drive side (−X = the rider's right)
  col(style === 'mtb' ? C.dark : C.alu);
  b.discX(-0.05, ringR, seg, -1, 0, 0, ringR * 0.72); b.discX(-0.044, ringR, seg, 1, 0, 0, ringR * 0.72);
  col(C.chain); b.torus(-0.047, 0, 0, 0, 1, 0, 0, 0, 1, ringR + 0.002, 0.004, seg, 3);
  col(style === 'mtb' ? C.dark : C.alu);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.4; b.cyl(-0.047, 0, 0, -0.047, Math.sin(a) * ringR * 0.75, Math.cos(a) * ringR * 0.75, 0.008, 0.008, 4); }
  // spindle + arms: left arm up (angle 0 = +Y), right arm down
  col(C.dark); b.cyl(-0.07, 0, 0, 0.07, 0, 0, 0.012, 0.012, 6);
  col(style === 'citybike' ? C.alu : C.black);
  b.cyl(0.07, 0, 0, 0.075, L, 0, 0.012, 0.01, 6, true, true);
  b.cyl(-0.07, 0, 0, -0.075, -L, 0, 0.012, 0.01, 6, true, true);
  // pedals (platforms with pins look) on spindles
  for (const s of [1, -1]) {
    const x = s * 0.13, y = s * L;
    col(C.dark); b.cyl(s * 0.075, y, 0, x, y, 0, 0.006, 0.006, 4);
    col(style === 'bmx' ? C.red : C.black); b.box(x, y, 0, 0.09, 0.018, 0.085);
    if (!lo) { col(C.chrome); b.box(x, y + 0.011, 0.035, 0.08, 0.004, 0.006); b.box(x, y + 0.011, -0.035, 0.08, 0.004, 0.006); }
  }
  return b.build();
}
