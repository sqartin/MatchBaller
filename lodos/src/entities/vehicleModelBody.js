// Body shell generator for the procedural vehicles (entities/vehicleModels.js).
// createShape(def, style)  → analytic description of the body: a 15-point half cross-section ("ring") for any station z,
//                            surface queries (surfX, topY) and projectors used to place details on the surface.
// buildShell(shape, sinks, lod) → lofts the rings into the paint / glass / detail builders with smooth normals per
//                            smoothing group, real wheel-arch cut-outs with dark wells and flared lips, a pickup bed,
//                            and an inner headliner so the cabin is closed when seen through the glass.
// Surface patch helpers (patchEnd / patchSide / patchTop) drape decal-like patches over the analytic surface.
// Build-time only.
import { pchip, plerp, clamp, lerp, sstep, smax, lin } from './vehicleModelGeo.js';
import { ATLAS } from './vehicleModelAtlas.js';

export const NP = 15;
// ring point indices (x ≥ 0 half, from the floor centre round to the roof centre)
const I_B1 = 1, I_B2 = 2, I_R0 = 3, I_S = 7, I_L = 8, I_G1 = 9, I_G2 = 10, I_E = 11, I_T2 = 12, I_T1 = 13, I_T0 = 14;
const RAD = Math.PI / 180;

/** Detail-mesh vertex materials: [linear rgb, metalness, roughness]. */
export const MAT = {
  plastic: [lin(0x16171a), 0, 0.6], gloss: [lin(0x08080a), 0.3, 0.14], chrome: [lin(0xe9ebee), 1, 0.07], rubber: [lin(0x0c0c0d), 0, 0.92],
  liner: [lin(0x070708), 0, 1], under: [lin(0x0b0b0c), 0, 0.95], housing: [lin(0x23262a), 0.9, 0.22], seam: [lin(0x040405), 0, 0.8],
  cabin: [lin(0x121315), 0, 0.95], steel: [lin(0x8a8f96), 0.9, 0.35], white: [[1, 1, 1], 0, 0.5], glass: [lin(0x0a0e13), 0.85, 0.08],
  paint: [[1, 1, 1], 0.45, 0.38],
};
/** Set the detail builder's vertex state: material preset, optional light id and paint mask. */
export function setMat(b, m, light = 0, mask = 0) {
  b.col(m[0]); b.aux(m[1], m[2], light, mask); b.setUV(ATLAS.white.u, ATLAS.white.v);
  return b;
}

const asc = (k) => k.slice().sort((a, b) => a[0] - b[0]);

export function createShape(def, st) {
  const F = st.F, R = st.bodyRear !== undefined ? st.bodyRear : st.R;
  const hwFull = (st.cabWidth || def.width) / 2;
  const bottomF = pchip(st.bottom), beltF = pchip(st.belt), deckF = pchip(st.deck), roofF = pchip(st.roof);
  const planF = pchip(st.plan), ledgeF = pchip(st.ledge), crownF = pchip(st.crown);
  const up = asc(st.upMap);
  const upF = plerp(up), downF = plerp(asc(up.map((k) => [k[1], k[0]])));
  const gz0 = up[0][0], gz1 = up[up.length - 1][0];
  const nl = st.nose.len, np = st.nose.pow, tl = st.tail.len, tp = st.tail.pow;
  const noseLean = plerp(st.nose.lean), tailLean = plerp(st.tail.lean);
  const hub = def.wheelRadius, Ra = hub + st.archGap;
  const xin = def.track / 2 - def.wheelWidth / 2 - 0.1;
  const arches = [st.fa, st.ra].filter((za) => za - Ra > R + 0.04 && za + Ra < F - 0.04);
  const bed = st.bed || null;
  const tm = st.tm;

  const noseU = (z) => clamp((z - (F - nl)) / nl, 0, 1);
  const tailU = (z) => clamp((R + tl - z) / tl, 0, 1);
  const endF = (z) => {
    const un = noseU(z), ut = tailU(z);
    let f = 1;
    if (un > 0) f *= Math.pow(Math.max(0, 1 - Math.pow(un, np)), 1 / np);
    if (ut > 0) f *= Math.pow(Math.max(0, 1 - Math.pow(ut, tp)), 1 / tp);
    return f;
  };
  /** Fore-aft shear of the nose / tail faces as a function of height. */
  const zShift = (z, y) => {
    const un = noseU(z), ut = tailU(z);
    return (un > 0 ? noseLean(y) * un * un : 0) + (ut > 0 ? tailLean(y) * ut * ut : 0);
  };
  const archAt = (z) => {
    for (let i = 0; i < arches.length; i++) if (Math.abs(z - arches[i]) <= Ra + 1e-6) return arches[i];
    return null;
  };
  const beltE = (z) => {
    let bl = beltF(z);
    for (let i = 0; i < arches.length; i++) {
      const dz = z - arches[i], rr = Ra + 0.04;
      if (Math.abs(dz) < rr) bl = smax(bl, hub + Math.sqrt(rr * rr - dz * dz), 0.02);
    }
    return bl;
  };
  const inBed = (z) => !!bed && z <= bed.z0 && z >= bed.z1;
  const inCabin = (z) => z > gz0 && z < gz1;
  /** Height of the greenhouse above the virtual deck at lower-body station z. */
  const rise = (z) => (inCabin(z) ? Math.max(0, roofF(upF(z)) - Math.max(deckF(z), beltE(z))) : 0);

  const info = { p: 0, zu: 0, arch: false, bed: false, xs: 0, belt: 0, top: 0 };
  /**
   * Half cross-section at station z → out[NP * 3] (x, y, z per point). `cut` = apply wheel-arch / bed cut-outs.
   * Also fills shape.info (presence of the greenhouse, mapped roof station, flags).
   */
  function ring(z, out, cut = true) {
    const ef = endF(z), hw = hwFull * planF(z) * ef;
    const yb = bottomF(z), bl = beltE(z);
    const tuck = st.tuck * ef, lean = st.lean * ef;
    const sx = (y) => {
      const s = clamp((y - yb) / (bl - yb), 0, 1);
      const d = s < tm ? tuck * ((tm - s) / tm) * ((tm - s) / tm) : lean * ((s - tm) / (1 - tm)) * ((s - tm) / (1 - tm));
      return Math.max(0, hw - d);
    };
    const za = cut ? archAt(z) : null;
    let y0;
    out[0] = 0; out[1] = yb; out[2] = z;
    if (za !== null && hw > xin + 0.1) {
      const dz = z - za, yA = Math.max(yb + 0.01, hub + Math.sqrt(Math.max(0, Ra * Ra - dz * dz)));
      const fl = st.flare * (0.4 + 0.6 * Math.sqrt(Math.max(0, 1 - (dz * dz) / (Ra * Ra))));
      out[3] = xin; out[4] = yb; out[6] = xin; out[7] = yA; out[9] = sx(yA) + fl; out[10] = yA;
      y0 = yA;
      const a1 = st.cladding ? 0.075 : (bl - y0) * 0.3;
      const ys = [y0 + a1, lerp(y0, bl, 0.62), lerp(y0, bl, 0.87)];
      for (let k = 0; k < 3; k++) { out[12 + k * 3] = sx(ys[k]) + fl * (1 - sstep(0, st.flareW, ys[k] - yA)); out[13 + k * 3] = ys[k]; }
      info.arch = true;
    } else {
      const x0 = sx(yb);
      out[3] = x0 * 0.55; out[4] = yb; out[6] = Math.max(0, x0 - 0.035 * ef); out[7] = yb; out[9] = x0; out[10] = yb + 0.014 * ef;
      y0 = out[10];
      const a1 = st.cladding ? 0.075 : (bl - y0) * 0.3;
      const ys = [y0 + a1, lerp(y0, bl, 0.62), lerp(y0, bl, 0.87)];
      for (let k = 0; k < 3; k++) { out[12 + k * 3] = sx(ys[k]); out[13 + k * 3] = ys[k]; }
      info.arch = false;
    }
    const xs = sx(bl);
    out[I_S * 3] = xs; out[I_S * 3 + 1] = bl;
    for (let k = 0; k <= I_S; k++) out[k * 3 + 2] = z + zShift(z, out[k * 3 + 1]);

    const cab = inCabin(z), zu = cab ? upF(z) : z;
    const dk = deckF(z), top = cab ? Math.max(roofF(zu), dk) : dk;
    info.zu = zu; info.xs = xs; info.belt = bl; info.top = top; info.bed = false;
    if (cut && inBed(z)) {
      const xw = Math.max(0, xs - bed.wall), fy = bed.floor;
      const X = [xw, xw, xw, xw * 0.78, xw * 0.52, xw * 0.26, 0], Y = [bl, lerp(bl, fy, 0.5), fy + 0.015, fy, fy, fy, fy];
      for (let k = 0; k < 7; k++) { const o = (I_L + k) * 3; out[o] = X[k]; out[o + 1] = Y[k]; out[o + 2] = z; }
      info.p = 0; info.bed = true;
      return out;
    }
    const p = sstep(0, 0.07, top - Math.max(dk, bl));
    info.p = p;
    // hood / deck layout
    const HQ = [0.955, 0.9, 0.83, 0.72, 0.5, 0.26, 0];
    // cabin layout
    const led = Math.min(ledgeF(z) * ef, 0.35 * xs), xL = xs - led - 0.01 * ef, yL = bl + 0.015;
    const gh = Math.max(0, top - yL), cd = crownF(zu) * gh, yV = top - cd;
    const xV = Math.max(Math.min(st.roofMinW * hwFull * ef, xL), xL - st.tumble * (yV - yL));
    const xE = Math.max(0, xV - st.rc * ef);
    const roofY = (x) => top - cd * (xV > 1e-6 ? (x / xV) * (x / xV) : 0);
    const CX = [xL, lerp(xL, xV, 0.45), lerp(xL, xV, 0.88), xE, xE * 0.84, xE * 0.42, 0];
    const CY = [yL, lerp(yL, yV, 0.45), lerp(yL, yV, 0.88), roofY(xE), roofY(xE * 0.84), roofY(xE * 0.42), top];
    const TZ = [0, 0.45, 0.88, 1, 1, 1, 1];
    for (let k = 0; k < 7; k++) {
      const q = HQ[k], hx = xs * q, hy = top + (bl - top) * q * q * q;
      const o = (I_L + k) * 3;
      const y = lerp(hy, CY[k], p);
      out[o] = lerp(hx, CX[k], p); out[o + 1] = y;
      const zz = z + (zu - z) * TZ[k];
      out[o + 2] = zz + zShift(z, y);
    }
    return out;
  }

  const tmp = new Float64Array(NP * 3);
  // perf: endPoint() bisects with surfX (15 sections per call, thousands of calls per vehicle type) and the bisection
  // stations repeat between calls — sections are cached by station (exact key) with the info flags ring() would leave
  const secCache = new Map();
  /** Outer half-width of the body at station z and height y (−1 when y is outside the section). */
  function surfX(z, y) {
    let e = secCache.get(z);
    if (e === undefined) {
      ring(z, tmp, true);
      e = { r: tmp.slice(I_B1 * 3), p: info.p, zu: info.zu, arch: info.arch, bed: info.bed, xs: info.xs, belt: info.belt, top: info.top };
      if (secCache.size > 4096) secCache.clear();
      secCache.set(z, e);
    } else { info.p = e.p; info.zu = e.zu; info.arch = e.arch; info.bed = e.bed; info.xs = e.xs; info.belt = e.belt; info.top = e.top; }
    const T = e.r;
    let best = -1;
    for (let k = 0; k < NP - 1 - I_B1; k++) {
      const y0 = T[k * 3 + 1], y1 = T[k * 3 + 4];
      if ((y0 - y) * (y1 - y) > 0 || y0 === y1) continue;
      const x = T[k * 3] + (T[k * 3 + 3] - T[k * 3]) * (y - y0) / (y1 - y0);
      if (x > best) best = x;
    }
    return best;
  }
  /** Height of the upper surface (hood / roof / deck) at lower station z and lateral offset x ≥ 0. */
  function topY(z, x) {
    ring(z, tmp, false);
    let best = -1e9;
    for (let k = I_S; k < NP - 1; k++) {
      const x0 = tmp[k * 3], x1 = tmp[k * 3 + 3];
      if (x > x0 + 1e-9 || x < x1 - 1e-9) continue;
      const y = x0 - x1 < 1e-9 ? Math.max(tmp[k * 3 + 1], tmp[k * 3 + 4]) : tmp[k * 3 + 1] + (tmp[k * 3 + 4] - tmp[k * 3 + 1]) * (x0 - x) / (x0 - x1);
      if (y > best) best = y;
    }
    return best > -1e8 ? best : tmp[I_S * 3 + 1];
  }
  /** Roof-edge half width / roof height helpers at an UPPER (roof) station. */
  function roofAt(zu, out) {
    ring(downF(zu), tmp, false);
    out.xE = tmp[I_E * 3]; out.yE = tmp[I_E * 3 + 1]; out.top = tmp[I_T0 * 3 + 1]; out.xG = tmp[I_G2 * 3];
    return out;
  }

  const pivotN = F - st.nose.pivot, pivotT = R + st.tail.pivot;
  /**
   * Radial projector: the surface point at plan angle a (radians from the centre line, sign = side) and height y on the
   * nose (end = 1) or the tail (end = −1).
   */
  function endPoint(end, a, y, out) {
    const aa = Math.abs(a), zp = end > 0 ? pivotN : pivotT;
    let lo = zp, hi = end > 0 ? F : R, X = 0, zA = hi;
    for (let i = 0; i < 15; i++) {
      const mid = (lo + hi) / 2;
      X = Math.max(0, surfX(mid, y));
      zA = mid + zShift(mid, y);
      if (Math.atan2(X, end * (zA - zp)) > aa) lo = mid; else hi = mid;
    }
    // on a blunt (near-flat) end the section width jumps within a fraction of a millimetre: stay on the requested ray
    if (aa < 1.5) X = Math.min(X, Math.max(0, Math.tan(aa) * end * (zA - zp)));
    out.x = (a < 0 ? -1 : 1) * X; out.y = y; out.z = zA; out.zs = (lo + hi) / 2;
    return out;
  }

  return {
    def, st, F, R, hwFull, hub, Ra, xin, arches, bed, gz0, gz1, info,
    bottomF, beltF: beltE, deckF, roofF, upF, downF, endF, zShift, rise, inCabin, inBed, archAt,
    ring, surfX, topY, roofAt, endPoint, nl, tl,
  };
}

// ------------------------------------------------------------------------------------------------ stations
function buildStations(sh, lod) {
  const { F, R, st, arches, Ra, bed } = sh;
  const list = [];
  const add = (z, hard = false) => { if (z >= R - 1e-9 && z <= F + 1e-9) list.push({ z, hard }); };
  const th = lod ? [35, 65] : [12, 24, 36, 48, 60, 70, 79, 85.5];
  add(F, true); add(R, true);
  add(F - sh.nl); add(R + sh.tl);
  for (const t of th) {
    const s = Math.sin(t * RAD);
    add(F - sh.nl + sh.nl * Math.pow(s, 2 / st.nose.pow), true);
    add(R + sh.tl - sh.tl * Math.pow(s, 2 / st.tail.pow), true);
  }
  if (lod) {
    for (const k of st.upMap) add(k[0]);
    add(st.header); add(sh.downF(st.rearHeader));
  } else {
    for (const z of st.stations) add(z);
    for (const za of arches) {
      for (let k = 0; k <= 8; k++) add(za + Ra * Math.cos((k / 8) * Math.PI), true);
      add(za + Ra + 0.012, true); add(za - Ra - 0.012, true);
    }
    if (bed) { add(bed.z0, true); add(bed.z0 + 0.004, true); add(bed.z1, true); add(bed.z1 - 0.004, true); }
    // side glass starts where the greenhouse has fully risen out of the hood / deck
    for (const dir of [-1, 1]) {
      let z = dir < 0 ? sh.gz1 : sh.gz0;
      for (let i = 0; i < 60; i++) { z += dir * 0.01; if (sh.rise(z) >= 0.072) { add(z); break; } }
    }
  }
  list.sort((a, b) => a.z - b.z);
  const out = [];
  for (const s of list) {
    const last = out[out.length - 1];
    if (!last) { out.push(s); continue; }
    const d = s.z - last.z;
    if (d < 0.002) { if (s.hard) last.hard = true; continue; }
    if (d < 0.022) {
      if (s.hard && last.hard) { out.push(s); continue; }
      if (s.hard) { out[out.length - 1] = s; continue; }
      continue;
    }
    out.push(s);
  }
  // fill long gaps (measured on the body and on the raked roof)
  const maxStep = lod ? 0.85 : 0.3;
  const zs = [];
  for (let i = 0; i < out.length; i++) {
    zs.push(out[i].z);
    if (i === out.length - 1) break;
    const a = out[i].z, b = out[i + 1].z;
    const span = Math.max(b - a, sh.inCabin((a + b) / 2) ? Math.abs(sh.upF(b) - sh.upF(a)) : 0);
    const n = Math.ceil(span / maxStep - 1e-6);
    for (let k = 1; k < n; k++) zs.push(a + (b - a) * k / n);
  }
  return zs;
}

// ------------------------------------------------------------------------------------------------ shell
const G_BODY = 0, G_WELL = 1, G_UNDER = 2, G_BED = 3;
const inRanges = (ranges, z) => { for (const r of ranges) if (z <= Math.max(r[0], r[1]) && z >= Math.min(r[0], r[1])) return true; return false; };

/**
 * @param sh     shape from createShape
 * @param sinks  { paint: GeoBuilder (colour = tone), glass: GeoBuilder, det: GeoBuilder (detail layout) }.
 *               For lod 1 pass only { det }: everything is merged into the detail-layout builder.
 * @param {0|1} lod
 * @returns {{stations: number[]}}
 */
export function buildShell(sh, sinks, lod) {
  const st = sh.st;
  const zs = buildStations(sh, lod);
  const n = zs.length;
  const P = new Float64Array(n * NP * 3);
  const flags = new Uint8Array(n);            // 1 arch, 2 bed
  const pres = new Float32Array(n), zus = new Float32Array(n);
  const row = new Float64Array(NP * 3);
  for (let i = 0; i < n; i++) {
    sh.ring(zs[i], row, !lod);
    P.set(row, i * NP * 3);
    flags[i] = (sh.info.arch ? 1 : 0) | (sh.info.bed ? 2 : 0);
    pres[i] = sh.info.p; zus[i] = sh.info.zu;
  }
  const j0 = lod ? I_R0 : 0;
  const tone2 = st.tone2 ? lin(st.tone2) : [1, 1, 1];
  // classification: [sink code, smoothing group]
  const C_PAINT = 0, C_TONE = 1, C_GLASS = 2, C_LINER = 3, C_UNDER = 4, C_CLAD = 5, C_BED = 6;
  const cls = new Uint8Array((n - 1) * (NP - 1)), grp = new Uint8Array((n - 1) * (NP - 1));
  for (let i = 0; i < n - 1; i++) {
    const zc = (zs[i] + zs[i + 1]) / 2, zuc = (zus[i] + zus[i + 1]) / 2;
    const archQ = (flags[i] & 1) || (flags[i + 1] & 1), bedQ = (flags[i] & 2) || (flags[i + 1] & 2);
    const risen = Math.min(pres[i], pres[i + 1]) > 0.9;
    const sideGlass = risen && inRanges(st.sideGlass, zc);
    const topGlass = (pres[i] > 0.02 || pres[i + 1] > 0.02) && inRanges(st.topGlass, zuc);
    for (let j = 0; j < NP - 1; j++) {
      let c = C_PAINT, g = G_BODY;
      if (j < I_R0) { if (archQ) { c = C_LINER; g = G_WELL; } else { c = C_UNDER; g = G_UNDER; } }
      else if (j < I_S) { if (st.cladding && j === I_R0) c = C_CLAD; else if (st.tone && st.tone(zc)) c = C_TONE; }
      else if (bedQ && j >= I_L) { c = C_BED; g = G_BED; }
      else if (j === I_L || j === I_G1) { if (sideGlass) c = C_GLASS; }
      else if (j >= I_T2) { if (topGlass) c = C_GLASS; }
      cls[i * (NP - 1) + j] = c; grp[i * (NP - 1) + j] = g;
    }
  }
  // normals per smoothing group
  const N = new Float64Array(4 * n * NP * 3);
  const pi = (i, j) => (i * NP + j) * 3;
  for (let i = 0; i < n - 1; i++) for (let j = j0; j < NP - 1; j++) {
    const a = pi(i, j), b = pi(i, j + 1), c = pi(i + 1, j + 1), d = pi(i + 1, j);
    const ux = P[c] - P[a], uy = P[c + 1] - P[a + 1], uz = P[c + 2] - P[a + 2];
    const vx = P[d] - P[b], vy = P[d + 1] - P[b + 1], vz = P[d + 2] - P[b + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const g = grp[i * (NP - 1) + j] * n * NP * 3;
    for (const o of [a, b, c, d]) { N[g + o] += nx; N[g + o + 1] += ny; N[g + o + 2] += nz; }
  }

  const caches = new Map();
  const vertex = (b, cacheId, i, j, g, side, flipN) => {
    const o = pi(i, j);
    const x = P[o], centre = x < 1e-6;
    const key = ((((i * NP + j) * 4 + g) * 2 + (centre || side > 0 ? 0 : 1)) * 2 + (flipN ? 1 : 0)) * 16 + cacheId;
    let id = caches.get(key);
    if (id !== undefined) return id;
    const go = g * n * NP * 3 + o;
    let nx = centre ? 0 : N[go] * side, ny = N[go + 1], nz = N[go + 2];
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
    if (flipN) { nx = -nx; ny = -ny; nz = -nz; }
    id = b.vert(centre ? 0 : x * side, P[o + 1], P[o + 2], nx, ny, nz);
    caches.set(key, id);
    return id;
  };
  const det = sinks.det, paint = lod ? det : sinks.paint, glass = lod ? det : sinks.glass;
  const state = (c) => {
    switch (c) {
      case C_PAINT: if (lod) setMat(det, MAT.paint, 0, 1); else paint.color(1, 1, 1); return paint;
      case C_TONE: if (lod) { setMat(det, MAT.paint, 0, 1); det.col(tone2); } else paint.col(tone2); return paint;
      case C_GLASS: if (lod) setMat(det, MAT.glass); return glass;
      case C_LINER: setMat(det, MAT.liner); return det;
      case C_UNDER: setMat(det, MAT.under); return det;
      case C_CLAD: setMat(det, MAT.plastic); return det;
      default: setMat(det, MAT.plastic); return det;
    }
  };
  for (let i = 0; i < n - 1; i++) for (let j = j0; j < NP - 1; j++) {
    const k = i * (NP - 1) + j, c = cls[k], g = grp[k];
    // skip quads collapsed onto the centre line
    if (P[pi(i, j)] < 1e-6 && P[pi(i, j + 1)] < 1e-6 && P[pi(i + 1, j)] < 1e-6 && P[pi(i + 1, j + 1)] < 1e-6) continue;
    const b = state(c);
    const cid = b === det ? c : b === glass ? 10 : c === C_TONE ? 11 : 0;   // one vertex cache per sink (ids are builder-local); two-tone edge stays crisp
    for (const side of [1, -1]) {
      const va = vertex(b, cid, i, j, g, side, false), vb = vertex(b, cid, i, j + 1, g, side, false);
      const vc = vertex(b, cid, i + 1, j + 1, g, side, false), vd = vertex(b, cid, i + 1, j, g, side, false);
      if (side > 0) b.quad(va, vb, vc, vd); else b.quad(va, vd, vc, vb);
    }
    // headliner / inner pillar faces so the cabin is closed behind the glass
    if (!lod && c !== C_GLASS && j >= I_L && g === G_BODY && pres[i] > 0.5 && pres[i + 1] > 0.5) {
      setMat(det, MAT.cabin);
      for (const side of [1, -1]) {
        const va = vertex(det, 9, i, j, g, side, true), vb = vertex(det, 9, i, j + 1, g, side, true);
        const vc = vertex(det, 9, i + 1, j + 1, g, side, true), vd = vertex(det, 9, i + 1, j, g, side, true);
        if (side > 0) det.quad(va, vd, vc, vb); else det.quad(va, vb, vc, vd);
      }
    }
  }
  return { stations: zs };
}

// ------------------------------------------------------------------------------------------------ surface patches
const _o = { x: 0, y: 0, z: 0, zs: 0 };
const val = (f, t, v) => (typeof f === 'function' ? f(t, v) : f);

/**
 * Patch on the nose (end 1) / tail (end −1) between plan angles aIn..aOut (degrees, absolute) and heights y0(t)..y1(t)
 * (t = 0 at aIn, 1 at aOut). side: 1 left, −1 right, 0 = one patch across the centre from −aOut to aOut (t = |a| / aOut).
 * o: { offset, nu, nv, uv: rect, light/ state: fn(t, v), edge }
 */
export function patchEnd(sh, b, end, side, aIn, aOut, y0, y1, o = {}) {
  const span = side === 0 ? aOut * 2 : aOut - aIn;
  const nu = o.nu || clamp(Math.ceil(span / 8), 1, 14), nv = o.nv || 1;
  const uv = o.uv || null;
  const tOf = (u) => (side === 0 ? Math.abs(2 * u - 1) : side > 0 ? u : 1 - u);
  const aOf = (u) => (side === 0 ? lerp(-aOut, aOut, u) : side > 0 ? lerp(aIn, aOut, u) : lerp(-aOut, -aIn, u)) * RAD;
  return b.patch(nu, nv, (u, v, out) => {
    const t = tOf(u);
    const ya = val(y0, t), yb = val(y1, t);
    sh.endPoint(end, aOf(u), lerp(ya, yb, v), _o);
    out.x = _o.x; out.y = _o.y; out.z = _o.z;
  }, {
    offset: o.offset === undefined ? 0.007 : o.offset, flip: end < 0, edge: o.edge || 0,
    state: uv || o.state ? (u, v) => {
      if (uv) { const uu = end < 0 ? 1 - u : u; b.setUV(lerp(uv.u0, uv.u1, uu), lerp(uv.v0, uv.v1, v)); }
      if (o.state) o.state(tOf(u), v);
    } : null,
  });
}

/**
 * Patch on the body side. fn(u, v, zy) writes zy[0] = station z, zy[1] = height. side: 1 left (+X), −1 right.
 * uv: text reads front-to-rear correctly on both sides when the patch runs from the rear (u = 0) to the front (u = 1).
 */
export function patchSideFn(sh, b, side, fn, nu, nv, o = {}) {
  const zy = [0, 0], uv = o.uv || null;
  return b.patch(nu, nv, (u, v, out) => {
    fn(u, v, zy);
    const x = Math.max(0, sh.surfX(zy[0], zy[1]));
    out.x = side * x; out.y = zy[1]; out.z = zy[0] + sh.zShift(zy[0], zy[1]);
  }, {
    offset: o.offset === undefined ? 0.006 : o.offset, flip: side > 0, edge: o.edge || 0,
    state: uv ? (u, v) => { const uu = side > 0 ? 1 - u : u; b.setUV(lerp(uv.u0, uv.u1, uu), lerp(uv.v0, uv.v1, v)); } : null,
  });
}
export function patchSide(sh, b, side, zA, zB, y0, y1, o = {}) {
  const nu = o.nu || clamp(Math.ceil(Math.abs(zB - zA) / 0.22), 1, 24);
  return patchSideFn(sh, b, side, (u, v, zy) => { zy[0] = lerp(zA, zB, u); zy[1] = lerp(val(y0, u), val(y1, u), v); }, nu, o.nv || 1, o);
}

/** Patch on the upper surface. fn(u, v, xz) writes xz[0] = x, xz[1] = z (lower-body station; pass o.roof for roof stations). */
export function patchTopFn(sh, b, fn, nu, nv, o = {}) {
  const xz = [0, 0], uv = o.uv || null;
  return b.patch(nu, nv, (u, v, out) => {
    fn(u, v, xz);
    const zl = o.roof ? sh.downF(xz[1]) : xz[1];
    out.x = xz[0]; out.y = sh.topY(zl, Math.abs(xz[0])); out.z = xz[1];
  }, {
    offset: o.offset === undefined ? 0.006 : o.offset, flip: !!o.flip, edge: o.edge || 0,
    state: uv ? (u, v) => b.setUV(lerp(uv.u0, uv.u1, u), lerp(uv.v0, uv.v1, v)) : null,
  });
}
/** Rectangle on the upper surface from (x0, zFront) to (x1, zRear), x0 < x1, zFront > zRear. */
export function patchTop(sh, b, x0, x1, zFront, zRear, o = {}) {
  const nu = o.nu || clamp(Math.ceil((x1 - x0) / 0.25), 1, 8), nv = o.nv || clamp(Math.ceil((zFront - zRear) / 0.25), 1, 16);
  return patchTopFn(sh, b, (u, v, xz) => { xz[0] = lerp(x0, x1, u); xz[1] = lerp(zFront, zRear, v); }, nu, nv, o);
}

/** Thin strip along a polyline on the body side ([[z, y], ...]). */
export function seamSide(sh, b, side, pts, w = 0.007, o = {}) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1];
    const dz = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dz, dy) || 1;
    const pz = (-dy / l) * w / 2, py = (dz / l) * w / 2;
    patchSideFn(sh, b, side, (u, v, zy) => {
      zy[0] = lerp(a[0], c[0], u) + pz * (2 * v - 1); zy[1] = lerp(a[1], c[1], u) + py * (2 * v - 1);
    }, clamp(Math.ceil(l / 0.16), 1, 10), 1, { offset: o.offset === undefined ? 0.004 : o.offset });
  }
}
