// Lane / junction geometry shared by the AI driver brain (aiDrivers.js) and the traffic rails (trafficRail.js),
// plus PathBuf: the preallocated polyline with a speed plan that the brain follows.
//
// Model: a vehicle travels an edge in direction dirSign on lane `lane`; `s` = metres from the edge start in the
// travel direction. The drivable lane part runs from laneStartS() to laneEndS() (the stop line); the junction box
// in between two edges is crossed on a quadratic Bezier arc that is tangent to both lanes.
//
//   junctionInset(nav, edge, nodeId) → m       laneStartS / laneEndS(nav, edge, dirSign) → s
//   startNodeOf / endNodeOf(edge, dirSign) → node id
//   lanePoint(nav, edge, dirSign, lane, s, out {x,z,yaw}) → out      (includes laneShift(edge), see below)
//   arcBetween(x0,z0,yaw0, x2,z2,yaw2, arc) / makeArc(nav, eA,dA,lA, eB,dB,lB, arc) → arc { x0,z0,x1,z1,x2,z2,len,angle }
//   arcPoint(arc, u 0..1, out {x,z,yaw}) → out          angle: signed turn, + = right (as nav.nextEdges)
//   PathBuf(capacity): n, x[], z[], lim[] (speed cap), v[] (planned speed), node[] (stop-line node id | −1),
//       edge[] (edge id of the lane leg the point ENDS, −1 on arcs / free points), lane[] (dirSign·(lane+1))
//       clear(), push(x, z, lim, node, edge, lane) → bool, dropFront(k), plan(aLat, aBrake, endSpeed)
import { clamp } from '../core/util.js';

const _a = { x: 0, z: 0, yaw: 0 }, _b = { x: 0, z: 0, yaw: 0 };

export const startNodeOf = (edge, dirSign) => (dirSign > 0 ? edge.a : edge.b);
export const endNodeOf = (edge, dirSign) => (dirSign > 0 ? edge.b : edge.a);

/** Distance from a node along an edge at which its junction box ends. */
export function junctionInset(nav, edge, nodeId) {
  const n = nav.nodes[nodeId];
  const r = n.kind === 'end' ? Math.max(n.radius, 5) : n.kind === 'bend' ? Math.max(n.radius, 6) : n.radius;
  return Math.min(r, edge.length * 0.42);
}
export const laneStartS = (nav, edge, dirSign) => junctionInset(nav, edge, startNodeOf(edge, dirSign));
export const laneEndS = (nav, edge, dirSign) => edge.length - junctionInset(nav, edge, endNodeOf(edge, dirSign));

/**
 * Roads with a parking strip on ONE side keep their lanes symmetric about the centre line in nav.laneCenter, which
 * leaves the kerb-side lane overlapping the parked cars: both lanes move this far away from the strip (m, to the
 * right of a→b; negative = left).
 */
export const laneShift = (edge) => (edge.oneWay ? 0 : edge.parking === 'right' ? -0.5 : edge.parking === 'left' ? 0.5 : 0);

export function lanePoint(nav, edge, dirSign, lane, s, out) {
  const t = clamp(s / edge.length, 0, 1);
  nav.laneCenter(edge, dirSign, lane, dirSign > 0 ? t : 1 - t, out);
  const sh = laneShift(edge);
  if (sh) { out.x -= edge.dirZ * sh; out.z += edge.dirX * sh; }
  return out;
}

export function makeArcRecord() { return { x0: 0, z0: 0, x1: 0, z1: 0, x2: 0, z2: 0, len: 0, angle: 0 }; }

export function arcBetween(x0, z0, yaw0, x2, z2, yaw2, arc) {
  const ax = Math.sin(yaw0), az = Math.cos(yaw0), bx = Math.sin(yaw2), bz = Math.cos(yaw2);
  const dx = x2 - x0, dz = z2 - z0, chord = Math.hypot(dx, dz);
  const cross = ax * bz - az * bx, dot = ax * bx + az * bz;
  let cx = (x0 + x2) * 0.5, cz = (z0 + z2) * 0.5;
  if (dot < -0.6) {                                   // U-turn: hairpin bulging forward
    const k = Math.max(chord * 0.9, 5);
    cx += ax * k; cz += az * k;
  } else if (Math.abs(cross) > 0.15) {
    const t0 = (dx * bz - dz * bx) / cross, t2 = (ax * dz - az * dx) / cross;
    if (t0 > 0.3 && t2 > 0.3 && t0 < chord * 1.6 && t2 < chord * 1.6) { cx = x0 + ax * t0; cz = z0 + az * t0; }
  }
  arc.x0 = x0; arc.z0 = z0; arc.x1 = cx; arc.z1 = cz; arc.x2 = x2; arc.z2 = z2;
  arc.angle = Math.atan2(cross, dot);
  let len = 0, px = x0, pz = z0;
  for (let i = 1; i <= 8; i++) {
    const u = i / 8, w = 1 - u;
    const x = w * w * x0 + 2 * w * u * cx + u * u * x2, z = w * w * z0 + 2 * w * u * cz + u * u * z2;
    len += Math.hypot(x - px, z - pz); px = x; pz = z;
  }
  arc.len = Math.max(len, 0.01);
  return arc;
}

export function makeArc(nav, eA, dA, lA, eB, dB, lB, arc) {
  lanePoint(nav, eA, dA, lA, laneEndS(nav, eA, dA), _a);
  lanePoint(nav, eB, dB, lB, laneStartS(nav, eB, dB), _b);
  return arcBetween(_a.x, _a.z, _a.yaw, _b.x, _b.z, _b.yaw, arc);
}

export function arcPoint(arc, u, out) {
  const w = 1 - u;
  out.x = w * w * arc.x0 + 2 * w * u * arc.x1 + u * u * arc.x2;
  out.z = w * w * arc.z0 + 2 * w * u * arc.z1 + u * u * arc.z2;
  const tx = w * (arc.x1 - arc.x0) + u * (arc.x2 - arc.x1), tz = w * (arc.z1 - arc.z0) + u * (arc.z2 - arc.z1);
  if (tx * tx + tz * tz > 1e-8) out.yaw = Math.atan2(tx, tz);
  return out;
}

export class PathBuf {
  constructor(capacity = 640) {
    this.cap = capacity; this.n = 0;
    this.x = new Float32Array(capacity); this.z = new Float32Array(capacity);
    this.lim = new Float32Array(capacity); this.v = new Float32Array(capacity);
    this.node = new Int16Array(capacity); this.edge = new Int16Array(capacity); this.lane = new Int8Array(capacity);
  }
  clear() { this.n = 0; }
  push(x, z, lim, node = -1, edge = -1, lane = 0) {
    const i = this.n;
    if (i >= this.cap || !(x === x && z === z)) return false;
    if (i > 0 && Math.abs(this.x[i - 1] - x) + Math.abs(this.z[i - 1] - z) < 0.05) {      // merge duplicates, keep the metadata
      if (node >= 0) this.node[i - 1] = node;
      if (edge >= 0) { this.edge[i - 1] = edge; this.lane[i - 1] = lane; }
      if (lim < this.lim[i - 1]) this.lim[i - 1] = lim;
      return true;
    }
    this.x[i] = x; this.z[i] = z; this.lim[i] = lim; this.v[i] = lim; this.node[i] = node; this.edge[i] = edge; this.lane[i] = lane;
    this.n = i + 1;
    return true;
  }
  dropFront(k) {
    if (k <= 0) return;
    if (k >= this.n) { this.n = 0; return; }
    this.x.copyWithin(0, k, this.n); this.z.copyWithin(0, k, this.n); this.lim.copyWithin(0, k, this.n); this.v.copyWithin(0, k, this.n);
    this.node.copyWithin(0, k, this.n); this.edge.copyWithin(0, k, this.n); this.lane.copyWithin(0, k, this.n);
    this.n -= k;
  }
  /** Corner speeds from the polyline's curvature, then a backward pass so every point can be reached by braking with aBrake. */
  plan(aLat, aBrake, endSpeed) {
    const n = this.n, x = this.x, z = this.z, v = this.v, lim = this.lim;
    if (!n) return;
    for (let i = 0; i < n; i++) {
      let vm = lim[i];
      if (i > 0 && i < n - 1) {
        const ax = x[i] - x[i - 1], az = z[i] - z[i - 1], bx = x[i + 1] - x[i], bz = z[i + 1] - z[i];
        const l1 = Math.hypot(ax, az), l2 = Math.hypot(bx, bz);
        if (l1 > 0.01 && l2 > 0.01) {
          const th = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
          if (th > 0.03) {
            const r = Math.min(l1, l2, 14) * 0.5 / Math.tan(Math.min(th, 3) * 0.5);
            const vc = Math.sqrt(aLat * Math.max(r, 2.2));
            if (vc < vm) vm = vc;
          }
        }
      }
      v[i] = vm;
    }
    if (endSpeed < v[n - 1]) v[n - 1] = endSpeed;
    for (let i = n - 2; i >= 0; i--) {
      const d = Math.hypot(x[i + 1] - x[i], z[i + 1] - z[i]);
      const vb = Math.sqrt(v[i + 1] * v[i + 1] + 2 * aBrake * d);
      if (vb < v[i]) v[i] = vb;
    }
  }
}
