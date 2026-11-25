// Road surface generation for terrain.js: carriageways, junction fills with rounded kerb corners, raised sidewalks
// (y = SIDEWALK_Y) with kerb stones, medians, the Altıyol roundabout (elevated edges: terrainBridge.js), dead-end caps and every road marking
// (centre / lane / edge lines, stop lines, zebra crossings, parking bays). Also emits the kerb / median colliders.
//
// API: buildRoads(layout, b /* builder */, col /* colliders */) → { ends }    (ends[edgeId][0|1].trim = junction set-back)
import { M } from './terrainBuild.js';
import { LAYER as L, tintOf } from './terrainMaterial.js';

export const SIDEWALK_Y = 0.15;
const TAU = Math.PI * 2;
const KERB_W = 0.22;
const MARK_Y = 0.012;
const SEG_MAX = 100;                 // long roads are cut into pieces so chunks stay compact
const RB_TRIM = 6.9;                 // arm set-back at the roundabout (outer pavement edge)

const MAT = {
  asphalt: M(L.asphalt, { wet: 1, tint: [0.92, 0.92, 0.95] }),
  worn: M(L.asphalt, { wet: 1, tint: [1.2, 1.18, 1.14] }),
  cobble: M(L.cobble, { wet: 0.75, tint: [0.8, 0.78, 0.76] }),
  walk: M(L.sidewalk, { wet: 0.6, tint: tintOf(L.sidewalk, 150, 146, 140) }),
  walkOld: M(L.sidewalk, { wet: 0.6, tint: tintOf(L.sidewalk, 160, 146, 128) }),
  kerb: M(L.concrete, { wet: 0.5, tint: tintOf(L.concrete, 176, 174, 168) }),
  median: M(L.concrete, { wet: 0.5, tint: tintOf(L.concrete, 150, 148, 143) }),
  grass: M(L.grass, { tint: tintOf(L.grass, 84, 116, 50), wet: 0.3 }),
  dirt: M(L.dirt, { wet: 0.45, tint: tintOf(L.dirt, 126, 104, 80) }),     // unpaved tracks (edge.unpaved: Parkur Yolu)
};
const paint = (layer, tint) => M(layer, { bias: 0, paint: true, tint, wet: 0.6 });
const WHITE = [0.86, 0.86, 0.83], YELLOW = [0.92, 0.66, 0.1];

function roadLayer(e) {
  if (e.unpaved) return 'dirt';
  if (e.district === 'eski_carsi' && (e.kind === 'alley' || e.width <= 6.5)) return 'cobble';
  if (e.kind === 'service') return 'worn';
  return 'asphalt';
}

function prepare(layout) {
  const { nodes, edges } = layout;
  const mkEnd = () => ({ trim: 0, ext: { 1: null, [-1]: null }, junction: false, signal: false });
  const ends = edges.map(() => [mkEnd(), mkEnd()]);
  const juncs = [];
  for (const n of nodes) {
    if (n.y > 0) continue;                              // elevated bends: terrainBridge.js
    const arms = n.edges.map((id) => {
      const e = edges[id], w = e.a === n.id ? 0 : 1, o = w ? -1 : 1;
      const dx = e.dirX * o, dz = e.dirZ * o;
      return { e, w, dx, dz, px: -dz, pz: dx, ang: Math.atan2(dz, dx), h: e.width * 0.5, s: e.sidewalk, len: e.length, end: ends[id][w], trim: 0 };
    }).sort((p, q) => p.ang - q.ang || p.e.id - q.e.id);
    if (n.kind === 'roundabout') {
      for (const a of arms) if (!a.e.ring) { a.end.trim = RB_TRIM; a.end.ext[1] = RB_TRIM; a.end.ext[-1] = RB_TRIM; }
      continue;
    }
    const k = arms.length;
    for (const a of arms) { a.end.junction = k >= 3; a.end.signal = !!n.signal; }
    const corners = [];
    if (k >= 2) {
      for (let i = 0; i < k; i++) {
        const u = arms[i], v = arms[(i + 1) % k];
        let phi = v.ang - u.ang; if (phi <= 1e-9) phi += TAU;
        const sin = Math.sin(phi), cos = Math.cos(phi);
        const c = { kind: 'straight', rho: 0, cx: 0, cz: 0, ox: 0, oz: 0 };
        const hu = u.h, hv = v.h, su = u.h + u.s, sv = v.h + v.s;
        if (Math.abs(sin) < 0.12 && cos < 0) {
          c.cx = n.x + (u.px * hu - v.px * hv) * 0.5; c.cz = n.z + (u.pz * hu - v.pz * hv) * 0.5;
          c.ox = n.x + (u.px * su - v.px * sv) * 0.5; c.oz = n.z + (u.pz * su - v.pz * sv) * 0.5;
        } else {
          const sn = Math.abs(sin) < 0.2 ? 0.2 * Math.sign(sin || 1) : sin;
          c.kind = sin > 0 ? 'convex' : 'reflex';
          let mx = (hv * u.dx + hu * v.dx) / sn, mz = (hv * u.dz + hu * v.dz) / sn;
          let qx = (sv * u.dx + su * v.dx) / sn, qz = (sv * u.dz + su * v.dz) / sn;
          if (c.kind === 'reflex') {
            const lim = 2.2 * Math.max(su, sv), m = Math.hypot(qx, qz);
            if (m > lim) { const f = lim / m; mx *= f; mz *= f; qx *= f; qz *= f; }
          } else if (k >= 3) c.rho = Math.max(0, Math.min(2.5, u.len * 0.2, v.len * 0.2));
          c.cx = n.x + mx; c.cz = n.z + mz; c.ox = n.x + qx; c.oz = n.z + qz;
        }
        c.tI = (c.cx - n.x) * u.dx + (c.cz - n.z) * u.dz; c.tJ = (c.cx - n.x) * v.dx + (c.cz - n.z) * v.dz;
        const tIo = (c.ox - n.x) * u.dx + (c.oz - n.z) * u.dz, tJo = (c.ox - n.x) * v.dx + (c.oz - n.z) * v.dz;
        u.trim = Math.max(u.trim, c.tI + c.rho); v.trim = Math.max(v.trim, c.tJ + c.rho);
        u.end.ext[1] = c.kind === 'convex' ? c.tI + c.rho * 0.5 : c.kind === 'reflex' ? Math.min(0, tIo) : 0;
        v.end.ext[-1] = c.kind === 'convex' ? c.tJ + c.rho * 0.5 : c.kind === 'reflex' ? Math.min(0, tJo) : 0;
        corners.push(c);
      }
    }
    for (const a of arms) { a.trim = Math.max(0, Math.min(a.trim, a.len * 0.45)); a.end.trim = a.trim; }
    juncs.push({ n, arms, corners });
  }
  return { ends, juncs };
}

export function buildRoads(layout, b, col) {
  const { nodes, edges } = layout;
  const { ends, juncs } = prepare(layout);
  const Y = SIDEWALK_Y;
  const matOf = (e) => MAT[roadLayer(e)];
  const walkOf = (e) => (e.district === 'eski_carsi' ? MAT.walkOld : MAT.walk);

  // ------------------------------------------------------------ junctions
  for (const { n, arms, corners } of juncs) {
    const k = arms.length;
    const cut = (a, sgn, off = 0, y = 0) => [n.x + a.dx * a.trim + a.px * sgn * (a.h + off), y, n.z + a.dz * a.trim + a.pz * sgn * (a.h + off)];
    if (k === 1) {
      const a = arms[0];
      if (n.end === 'culdesac' && a.s > 0) {
        const s = a.s, w = a.h + s, wk = walkOf(a.e);
        const P = (t, lat, y) => [n.x + a.dx * t + a.px * lat, y, n.z + a.dz * t + a.pz * lat];
        b.quad(P(-s, -w, Y), P(-s, w, Y), P(0, w, Y), P(0, -w, Y), wk);
        b.quad(P(0, -a.h, 0), P(0, a.h, 0), P(0, a.h, Y), P(0, -a.h, Y), MAT.kerb, [a.dx, 0, a.dz]);
        b.quad(P(-s, -w, 0), P(-s, w, 0), P(-s, w, Y), P(-s, -w, Y), MAT.kerb, [-a.dx, 0, -a.dz]);
        col.seg(n.x - a.dx * s * 0.5 - a.px * w, n.z - a.dz * s * 0.5 - a.pz * w, n.x - a.dx * s * 0.5 + a.px * w, n.z - a.dz * s * 0.5 + a.pz * w, s * 0.5);
      }
      continue;
    }
    let main = arms[0]; for (const a of arms) if (a.e.rank > main.e.rank || (a.e.rank === main.e.rank && a.h > main.h)) main = a;
    const road = matOf(main.e);
    const poly = [];
    for (let i = 0; i < k; i++) {
      const u = arms[i], v = arms[(i + 1) % k], c = corners[i];
      const A0 = cut(u, 1), B0 = cut(v, -1);
      const K = [];                                    // kerb line from arm u to arm v (y = 0)
      if (c.kind === 'convex' && c.rho > 0.05) {
        const a1 = [c.cx + u.dx * c.rho, 0, c.cz + u.dz * c.rho], b1 = [c.cx + v.dx * c.rho, 0, c.cz + v.dz * c.rho];
        for (let j = 0; j <= 5; j++) { const t = j / 5, w0 = (1 - t) * (1 - t), w1 = 2 * t * (1 - t), w2 = t * t; K.push([a1[0] * w0 + c.cx * w1 + b1[0] * w2, 0, a1[2] * w0 + c.cz * w1 + b1[2] * w2]); }
      } else K.push([c.cx, 0, c.cz]);
      poly.push(cut(u, -1), A0, ...K);
      if (!(u.s > 0 || v.s > 0)) continue;
      // sidewalk corner piece
      const full = [...(u.s > 0 ? [A0] : []), ...K, ...(v.s > 0 ? [B0] : [])];
      const O = [c.ox, Y, c.oz];
      const A0o = cut(u, 1, u.s, Y), B0o = cut(v, -1, v.s, Y);
      const inner = full.map((p, idx) => {
        let dx, dz;
        if (idx === 0 && u.s > 0) { dx = u.px; dz = u.pz; } else if (idx === full.length - 1 && v.s > 0) { dx = -v.px; dz = -v.pz; }
        else { dx = c.ox - p[0]; dz = c.oz - p[2]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
        const kw = Math.min(KERB_W, Math.hypot(c.ox - p[0], c.oz - p[2]) * 0.6);
        return [p[0] + dx * kw, Y, p[2] + dz * kw];
      });
      const wk = u.s > 0 ? walkOf(u.e) : walkOf(v.e);
      for (let j = 0; j + 1 < full.length; j++) {
        const p = full[j], q = full[j + 1];
        const hint = [n.x - (p[0] + q[0]) * 0.5, 0, n.z - (p[2] + q[2]) * 0.5];
        b.quad(p, q, [q[0], Y, q[2]], [p[0], Y, p[2]], MAT.kerb, hint);
        b.quad([p[0], Y, p[2]], [q[0], Y, q[2]], inner[j + 1], inner[j], MAT.kerb);
      }
      b.fan(O, [...(u.s > 0 ? [A0o] : []), ...inner, ...(v.s > 0 ? [B0o] : [])], wk, false);
      const outer = [...(u.s > 0 ? [A0o] : []), O, ...(v.s > 0 ? [B0o] : [])];
      for (let j = 0; j + 1 < outer.length; j++) {
        const p = outer[j], q = outer[j + 1];
        b.quad([p[0], 0, p[2]], [q[0], 0, q[2]], q, p, MAT.kerb, [(p[0] + q[0]) * 0.5 - n.x, 0, (p[2] + q[2]) * 0.5 - n.z]);
      }
    }
    b.fan([n.x, 0, n.z], poly, road, true);
  }

  // ------------------------------------------------------------ roundabout
  const ringNodes = nodes.filter((n) => n.kind === 'roundabout');
  if (ringNodes.length) {
    let cx = 0, cz = 0; for (const n of ringNodes) { cx += n.x; cz += n.z; }
    cx /= ringNodes.length; cz /= ringNodes.length;
    // ring nodes are not evenly spaced: recover the true centre from the layout area
    const area = layout.areas.find((a) => a.id === 'roundabout');
    if (area) { cx = area.x; cz = area.z; }
    const R = Math.hypot(ringNodes[0].x - cx, ringNodes[0].z - cz);
    const ringEdge = edges.find((e) => e.ring), hw = ringEdge ? ringEdge.width * 0.5 : 3.6, sw = ringEdge ? ringEdge.sidewalk : 3;
    const r0 = R - hw, r1 = R + hw, r2 = r1 + sw, N = 48;
    const P = (r, a, y) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    const ringPts = (r, y) => { const o = []; for (let i = 0; i < N; i++) o.push(P(r, (i / N) * TAU, y)); return o; };
    b.fan([cx, 0, cz], ringPts(r1 + 0.3, 0), MAT.asphalt, true);
    b.fan([cx, Y, cz], ringPts(r0 - 0.5, Y), MAT.grass, true);
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * TAU, a1 = ((i + 1) / N) * TAU;
      b.quad(P(r0 - 0.5, a0, Y), P(r0 - 0.5, a1, Y), P(r0, a1, Y), P(r0, a0, Y), MAT.kerb);
      b.quad(P(r0, a0, 0), P(r0, a1, 0), P(r0, a1, Y), P(r0, a0, Y), MAT.kerb, [Math.cos(a0), 0, Math.sin(a0)]);
    }
    col.box({ x: cx, y: Y - 0.25, z: cz, hx: r0 * 0.72, hy: 0.25, hz: r0 * 0.72 });
    col.box({ x: cx, y: Y - 0.25, z: cz, hx: r0 * 0.72, hy: 0.25, hz: r0 * 0.72, yaw: Math.PI / 4 });
    // arms: fill the gap to the arm body and leave openings in the outer pavement
    const gaps = [];
    for (const n of ringNodes) for (const id of n.edges) {
      const e = edges[id]; if (e.ring) continue;
      const o = e.a === n.id ? 1 : -1, dx = e.dirX * o, dz = e.dirZ * o, h = e.width * 0.5 + 0.7;
      const Q = (t, lat) => [n.x + dx * t - dz * lat, 0, n.z + dz * t + dx * lat];
      b.quad(Q(1, -h), Q(1, h), Q(RB_TRIM, h), Q(RB_TRIM, -h), matOf(e));
      gaps.push({ a: Math.atan2(n.z - cz, n.x - cx), half: Math.asin(Math.min(0.9, (e.width * 0.5) / r1)) });
    }
    gaps.sort((p, q) => p.a - q.a);
    for (let i = 0; i < gaps.length; i++) {
      const g0 = gaps[i], g1 = gaps[(i + 1) % gaps.length];
      const from = g0.a + g0.half; let to = g1.a - g1.half; if (to <= from) to += TAU;
      const steps = Math.max(1, Math.ceil((to - from) / (TAU / N)));
      for (let s = 0; s < steps; s++) {
        const a0 = from + ((to - from) * s) / steps, a1 = from + ((to - from) * (s + 1)) / steps, am = (a0 + a1) * 0.5;
        const out = [Math.cos(am), 0, Math.sin(am)];
        b.quad(P(r1, a0, 0), P(r1, a1, 0), P(r1, a1, Y), P(r1, a0, Y), MAT.kerb, [-out[0], 0, -out[2]]);
        b.quad(P(r1, a0, Y), P(r1, a1, Y), P(r1 + KERB_W, a1, Y), P(r1 + KERB_W, a0, Y), MAT.kerb);
        b.quad(P(r1 + KERB_W, a0, Y), P(r1 + KERB_W, a1, Y), P(r2, a1, Y), P(r2, a0, Y), MAT.walk);
        b.quad(P(r2, a0, 0), P(r2, a1, 0), P(r2, a1, Y), P(r2, a0, Y), MAT.kerb, out);
      }
      const csteps = Math.max(1, Math.ceil((to - from) / 0.42)), rm = (r1 + r2) * 0.5;
      for (let s = 0; s < csteps; s++) {
        const a0 = from + ((to - from) * s) / csteps, a1 = from + ((to - from) * (s + 1)) / csteps;
        col.seg(cx + Math.cos(a0) * rm, cz + Math.sin(a0) * rm, cx + Math.cos(a1) * rm, cz + Math.sin(a1) * rm, sw * 0.5);
      }
    }
    // markings
    const wp = paint(L.asphalt, WHITE);
    const arc = (r, a0, a1, w) => b.quad(P(r - w, a0, MARK_Y), P(r - w, a1, MARK_Y), P(r + w, a1, MARK_Y), P(r + w, a0, MARK_Y), wp);
    for (let i = 0; i < N; i++) { arc(r0 + 0.35, (i / N) * TAU, ((i + 1) / N) * TAU, 0.07); if (i % 2 === 0) arc(R, (i / N) * TAU, ((i + 0.9) / N) * TAU, 0.06); }
  }

  // ------------------------------------------------------------ edge bodies
  for (const e of edges) {
    if (e.ring || e.ya > 0 || e.yb > 0) continue;        // the elevated expressway is built by terrainBridge.js
    const E0 = ends[e.id][0], E1 = ends[e.id][1];
    const tA = E0.trim, tB = e.length - E1.trim;
    const px = -e.dirZ, pz = e.dirX, h = e.width * 0.5;
    const P = (s, lat, y = 0) => [e.ax + e.dirX * s + px * lat, y, e.az + e.dirZ * s + pz * lat];
    const road = matOf(e), cobble = road === MAT.cobble;
    if (tB - tA > 0.05) {
      const pieces = Math.max(1, Math.ceil((tB - tA) / SEG_MAX));
      for (let i = 0; i < pieces; i++) {
        const s0 = tA + ((tB - tA) * i) / pieces, s1 = tA + ((tB - tA) * (i + 1)) / pieces;
        b.quad(P(s0, -h), P(s1, -h), P(s1, h), P(s0, h), road);
        if (e.sidewalk > 0) {
          const wk = walkOf(e), o = h + e.sidewalk;
          for (const sd of [1, -1]) {
            b.quad(P(s0, sd * h), P(s1, sd * h), P(s1, sd * h, Y), P(s0, sd * h, Y), MAT.kerb, [-px * sd, 0, -pz * sd]);
            b.quad(P(s0, sd * h, Y), P(s1, sd * h, Y), P(s1, sd * (h + KERB_W), Y), P(s0, sd * (h + KERB_W), Y), MAT.kerb);
            b.quad(P(s0, sd * (h + KERB_W), Y), P(s1, sd * (h + KERB_W), Y), P(s1, sd * o, Y), P(s0, sd * o, Y), wk);
            b.quad(P(s0, sd * o), P(s1, sd * o), P(s1, sd * o, Y), P(s0, sd * o, Y), MAT.kerb, [px * sd, 0, pz * sd]);
          }
        }
      }
    }
    // kerb colliders (edge side +1 = right of a→b = arm +p at a, arm −p at b)
    if (e.sidewalk > 0) {
      for (const sd of [1, -1]) {
        const xa = E0.ext[sd], xb = E1.ext[-sd];
        const s0 = xa === null ? (nodes[e.a].end === 'culdesac' ? 0 : tA) : xa, s1 = e.length - (xb === null ? (nodes[e.b].end === 'culdesac' ? 0 : E1.trim) : xb);
        const lat = sd * (h + e.sidewalk * 0.5);
        if (s1 - s0 > 0.4) col.seg(e.ax + e.dirX * s0 + px * lat, e.az + e.dirZ * s0 + pz * lat, e.ax + e.dirX * s1 + px * lat, e.az + e.dirZ * s1 + pz * lat, e.sidewalk * 0.5);
      }
    }
    // median
    const gapA = E0.junction ? 4.6 : 0, gapB = E1.junction ? 4.6 : 0;
    const m0 = tA + gapA, m1 = tB - gapB;
    if (e.median > 0 && m1 - m0 > 2) {
      const mh = e.median * 0.5, green = e.median >= 3.5;
      const pieces = Math.max(1, Math.ceil((m1 - m0) / SEG_MAX));
      for (let i = 0; i < pieces; i++) {
        const s0 = m0 + ((m1 - m0) * i) / pieces, s1 = m0 + ((m1 - m0) * (i + 1)) / pieces;
        for (const sd of [1, -1]) {
          b.quad(P(s0, sd * mh), P(s1, sd * mh), P(s1, sd * mh, Y), P(s0, sd * mh, Y), MAT.kerb, [px * sd, 0, pz * sd]);
          if (green) b.quad(P(s0, sd * mh, Y), P(s1, sd * mh, Y), P(s1, sd * (mh - KERB_W), Y), P(s0, sd * (mh - KERB_W), Y), MAT.kerb);
        }
        const ih = green ? mh - KERB_W : mh;
        b.quad(P(s0, -ih, Y), P(s1, -ih, Y), P(s1, ih, Y), P(s0, ih, Y), green ? MAT.grass : MAT.median);
      }
      b.quad(P(m0, -mh), P(m0, mh), P(m0, mh, Y), P(m0, -mh, Y), MAT.kerb, [-e.dirX, 0, -e.dirZ]);
      b.quad(P(m1, -mh), P(m1, mh), P(m1, mh, Y), P(m1, -mh, Y), MAT.kerb, [e.dirX, 0, e.dirZ]);
      col.seg(e.ax + e.dirX * m0, e.az + e.dirZ * m0, e.ax + e.dirX * m1, e.az + e.dirZ * m1, mh);
      if (e.kind === 'expressway') {                   // concrete crash barrier
        const c = P((m0 + m1) * 0.5, 0, Y + 0.4);
        b.box(c[0], c[1], c[2], e.dirX, e.dirZ, (m1 - m0) * 0.5, 0.4, 0.28, MAT.median, 'tse');
        col.box({ x: c[0], y: 0.5, z: c[2], hx: 0.28, hy: 0.5, hz: (m1 - m0) * 0.5, yaw: e.yaw });
      }
    }
    if (cobble || e.unpaved || tB - tA < 3) continue;

    // -------------------------------------------------------- markings
    const layer = L.asphalt;
    const wp = paint(layer, WHITE), yp = paint(layer, YELLOW);
    const line = (s0, s1, lat, w, m) => { if (s1 - s0 > 0.2) b.quad(P(s0, lat - w * 0.5, MARK_Y), P(s1, lat - w * 0.5, MARK_Y), P(s1, lat + w * 0.5, MARK_Y), P(s0, lat + w * 0.5, MARK_Y), m); };
    const solid = (s0, s1, lat, w, m) => { const n = Math.max(1, Math.ceil((s1 - s0) / SEG_MAX)); for (let i = 0; i < n; i++) line(s0 + ((s1 - s0) * i) / n, s0 + ((s1 - s0) * (i + 1)) / n, lat, w, m); };
    const dashed = (s0, s1, lat, w, on, off, m) => { for (let s = s0 + off * 0.5; s + on <= s1; s += on + off) line(s, s + on, lat, w, m); };
    const zA = E0.junction && E0.signal, zB = E1.junction && E1.signal;
    const l0 = tA + (E0.junction ? (zA ? 3.9 : 0.8) : 0), l1 = tB - (E1.junction ? (zB ? 3.9 : 0.8) : 0);
    const park = e.parking === 'both' ? [1, -1] : e.parking === 'right' ? [1] : e.parking === 'left' ? [-1] : [];
    const big = e.rank >= 4 || e.kind === 'bridge';
    if (l1 - l0 > 4) {
      if (e.median > 0) { solid(l0 + (E0.junction ? 0.7 : 0), l1 - (E1.junction ? 0.7 : 0), e.median * 0.5 + 0.3, 0.12, yp); solid(l0 + (E0.junction ? 0.7 : 0), l1 - (E1.junction ? 0.7 : 0), -e.median * 0.5 - 0.3, 0.12, yp); }
      else if (!e.oneWay) {
        if (e.lanes >= 2) { solid(l0, l1, 0.12, 0.11, yp); solid(l0, l1, -0.12, 0.11, yp); }
        else if (e.width >= 6.5 || e.rank >= 2) dashed(l0, l1, 0, 0.12, 3, 4.5, wp);
      }
      for (let i = 1; i < e.lanes; i++) {
        if (e.oneWay) dashed(l0, l1, (i - e.lanes * 0.5) * e.laneWidth, 0.12, 3, 6, wp);
        else { const lat = e.median * 0.5 + i * e.laneWidth; dashed(l0, l1, lat, 0.12, 3, 6, wp); dashed(l0, l1, -lat, 0.12, 3, 6, wp); }
      }
      if (big || (e.kind === 'service' && e.lanes >= 2)) {
        const inset = e.kind === 'expressway' ? 0.9 : 0.3;
        for (const sd of [1, -1]) if (!park.includes(sd)) solid(l0, l1, sd * (h - inset), 0.12, wp);
      }
      for (const sd of park) {
        const lat = sd * (h - 2.2);
        const p0 = Math.max(l0, nodes[e.a].radius + 8.6), p1 = Math.min(l1, e.length - nodes[e.b].radius - 8.6);
        if (p1 - p0 < 6) continue;
        solid(p0, p1, lat, 0.1, wp);
        for (let s = p0; s <= p1 + 0.01; s += 6.2) b.quad(P(s - 0.05, lat, MARK_Y), P(s + 0.05, lat, MARK_Y), P(s + 0.05, sd * (h - 0.05), MARK_Y), P(s - 0.05, sd * (h - 0.05), MARK_Y), wp);
      }
    }
    // stop lines + zebra crossings at junction ends
    for (const w of [0, 1]) {
      const E = w ? E1 : E0; if (!E.junction) continue;
      const T = (t) => (w ? e.length - t : t);          // distance from this node → s along a→b
      const top = nodes[w ? e.b : e.a].edges.reduce((r, id) => Math.max(r, edges[id].rank), 0);
      const zebra = E.signal && e.sidewalk > 0;
      if (zebra) {
        const z0 = E.trim - 0.2, z1 = E.trim + 2.8;
        for (let lat = -h + 0.45; lat + 0.5 <= h - 0.3; lat += 1.0) {
          const sa = Math.min(T(z0), T(z1)), sb = Math.max(T(z0), T(z1));
          b.quad(P(sa, lat, MARK_Y), P(sb, lat, MARK_Y), P(sb, lat + 0.5, MARK_Y), P(sa, lat + 0.5, MARK_Y), wp);
        }
      }
      if (E.signal || e.rank < top) {
        const t0 = E.trim + (zebra ? 3.25 : 0.25), t1 = t0 + 0.4;
        // arriving traffic drives towards this node: at b it uses the right side of a→b, at a the left side
        const sd = w ? 1 : -1;
        const from = e.oneWay ? -h : e.median * 0.5 + (e.median > 0 ? 0.2 : 0.06), to = h - (park.includes(sd) ? 2.2 : 0.25);
        if (e.oneWay && !w) continue;
        const sa = Math.min(T(t0), T(t1)), sb = Math.max(T(t0), T(t1));
        if (e.oneWay) b.quad(P(sa, -h + 0.25, MARK_Y), P(sb, -h + 0.25, MARK_Y), P(sb, h - 0.25, MARK_Y), P(sa, h - 0.25, MARK_Y), wp);
        else b.quad(P(sa, sd * from, MARK_Y), P(sb, sd * from, MARK_Y), P(sb, sd * to, MARK_Y), P(sa, sd * to, MARK_Y), wp);
      }
    }
  }
  return { ends };
}
