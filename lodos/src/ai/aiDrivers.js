// aiDrivers — driver brains for full-physics vehicles (they only write vehicle.controls). See ARCHITECTURE.md ("aiDrivers").
// A brain follows a preallocated polyline (aiDriverPath.js PathBuf) with pure pursuit and a planned speed profile:
// lane centres + Bezier arcs through junctions for cruise / goto / flee / routed chase, a smoothed racing line for
// race, and a direct intercept when a chaser sees its target. Cheap per frame (projection + pursuit); obstacle
// sensing (vehicle / character corridor, 2 static rays) runs every 4th frame per driver, staggered; at most one
// route (A*) is planned per frame for the whole system. No per-frame allocations.
//
// API beyond the contract
//   system  list: Driver[], get(vehicle) → Driver|null, stats { drivers, plans, rays, maxPlanMs }
//   attach(vehicle, { maxSpeed? })    one brain per vehicle (re-attach returns the existing one)
//   Driver  vehicle, target, mode (= state), reversing, stuckCount, targetSpeed (m/s the brain wants right now), caught (chase / follow: touching distance),
//           targetDistance, checkpoint (next index), lap, lapTime (s, current lap), lastLapTime, raceTime
//           goto opts: + lane-free final approach to off-road points;  race opts: + radius (=10), laps (finish a loop after n laps)
//           chase opts: + onCatch(driver) (fires once per contact);  cruise opts: + obey (=true)
//           laneState(out) → out { edge, dirSign, lane, s, lateral, heading } | null   lane leg the car is on (traffic rejoin)
//           state values: 'idle' | 'cruise' | 'goto' | 'follow' | 'chase' | 'flee' | 'race' | 'stopped' | 'arrived' | 'finished'
import { GROUPS } from '../core/config.js';
import { clamp } from '../core/util.js';
import {
  PathBuf, makeArcRecord, arcBetween, arcPoint, lanePoint, laneStartS, laneEndS, endNodeOf,
} from './aiDriverPath.js';

const SENSE_EVERY = 4;
const STUCK_TIME = 1.3, REVERSE_TIME = 1.7;
const MAX_LEGS = 200, RAW_MAX = 700;

const _lp = { x: 0, z: 0, yaw: 0 }, _lq = { x: 0, z: 0, yaw: 0 }, _ap = { x: 0, z: 0, yaw: 0 };
const _arc = makeArcRecord();
const _from = { x: 0, y: 0, z: 0 }, _to = { x: 0, y: 0, z: 0 }, _pt = { x: 0, z: 0 }, _pt2 = { x: 0, z: 0 };
const _ray = { mask: GROUPS.STATIC, ignoreBody: null };
const legE = new Array(MAX_LEGS).fill(null), legD = new Int8Array(MAX_LEGS), legL = new Int8Array(MAX_LEGS);
const legS0 = new Float32Array(MAX_LEGS), legS1 = new Float32Array(MAX_LEGS);
const rawX = new Float32Array(RAW_MAX), rawZ = new Float32Array(RAW_MAX), rawW = new Float32Array(RAW_MAX);
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const noop = null;

class Driver {
  constructor(sys, vehicle, opts) {
    this.sys = sys; this.vehicle = vehicle; this.index = 0;
    this.buf = new PathBuf(640);
    this.mode = 'idle'; this.arrived = false; this.target = null;
    this.maxSpeedOpt = num(opts && opts.maxSpeed, 0);
    const def = vehicle.def || {}, H = vehicle.handling || {};
    this.halfL = num(def.length, 4.5) * 0.5; this.halfW = num(def.width, 1.9) * 0.5;
    this.wb = num(H.wheelBase, num(def.wheelBase, 2.7));
    const st = H.steer || {};
    this.lock = num(st.lock, 0.6); this.aRef = num(st.aRef, 9); this.allow = num(st.allow, 0.12);
    this.grip = num(def.grip, 1);
    this.top = num(def.topSpeed, 160) / 3.6;
    // follow state
    this.i = 0; this.cross = 0; this.aimX = 0; this.aimZ = 0; this.vPath = 0; this.endDist = 0;
    this.tE = null; this.tD = 1; this.tL = 0;                 // tail lane of a rolling lane path
    this.limScale = 1; this.vCap = 99; this.aLat = 3; this.aBrake = 4; this.obey = true; this.lookK = 0.55;
    this.needPlan = false; this.planAge = 0; this.partial = false;
    this.goal = { x: 0, z: 0 }; this.arriveRadius = 6; this.onArrive = noop;
    // targets
    this.aggression = 0.6; this.keep = 12; this.los = false; this.caught = false; this.onCatch = noop; this.targetDistance = Infinity;
    // race
    this.cps = null; this.loop = false; this.skill = 0.7; this.onCheckpoint = noop; this.onFinish = noop; this.cpRadius = 10;
    this.checkpoint = 0; this.lap = 0; this.laps = 0; this.lapEnd = 0; this.lapTime = 0; this.lastLapTime = 0; this.raceTime = 0;
    // sensing
    this.obsV = 99; this.obsGap = 99; this.avoid = 0; this.avoidT = 0; this.blockT = 0; this.wallV = 99;
    this.holdNode = -1; this.holdT = 0; this.senseN = 0;
    // stuck
    this.stuckT = 0; this.revT = 0; this.revSteer = 0; this.revDir = -1; this.stuckCount = 0; this.reversing = false; this.lastSteer = 0;
    this.targetSpeed = 0; this.turning = false; this.turnT = 0; this.keepPlan = false; this.maxThrottle = 1; this.lastStuck = -99; this.junctionBusy = false; this.waiting = false; this.lapStartIdx = 0;
  }

  get state() { return this.mode; }

  // ------------------------------------------------------------------ commands
  _reset(mode) {
    this.mode = mode; this.arrived = false; this.target = null; this.caught = false;
    this.buf.clear(); this.i = 0; this.needPlan = false; this.planAge = 0; this.partial = false;
    this.obsV = 99; this.avoid = 0; this.avoidT = 0; this.blockT = 0; this.wallV = 99; this.holdNode = -1; this.holdT = 0;
    this.stuckT = 0; this.revT = 0; this.reversing = false; this.vCap = this.maxSpeedOpt || this.top;
    this.tE = null; this.obey = true; this.cps = null; this.onArrive = noop; this.onCatch = noop; this.maxThrottle = 1;
  }
  _tune(cornerK, aBrake, limScale, lookK) {
    this.aLat = 7.5 * this.grip * cornerK; this.aBrake = aBrake; this.limScale = limScale; this.lookK = lookK;
  }

  cruise(o) {
    this._reset('cruise');
    this.obey = !(o && o.obey === false);
    this._tune(0.36, 3.6, 0.92, 0.6);
    if (o && o.speed > 0) this.vCap = o.speed;
    this.needPlan = true;
    return this;
  }
  goto(point, o) {
    this._reset('goto');
    if (!point) { this.mode = 'stopped'; return this; }
    this.goal.x = num(point.x); this.goal.z = num(point.z);
    this.obey = !(o && o.obey === false);
    this._tune(this.obey ? 0.42 : 0.72, this.obey ? 4.2 : 6.5, this.obey ? 1 : 1.9, 0.58);
    if (o && o.speed > 0) this.vCap = o.speed;
    this.arriveRadius = num(o && o.arriveRadius, 6); this.onArrive = (o && o.onArrive) || noop;
    this.needPlan = true;
    return this;
  }
  follow(target, o) {
    this._reset('follow'); this.target = target || null;
    this.obey = false; this.aggression = 0; this.keep = num(o && o.distance, 12);
    this._tune(0.7, 6.5, 1.8, 0.55);
    if (o && o.speed > 0) this.vCap = o.speed;
    this.needPlan = true;
    return this;
  }
  chase(target, o) {
    this._reset('chase'); this.target = target || null;
    this.obey = false; this.aggression = clamp(num(o && o.aggression, 0.6), 0, 1); this.keep = 9;
    this._tune(0.74 + 0.2 * this.aggression, 7.5, 2.4, 0.5);
    this.vCap = o && o.speed > 0 ? o.speed : (this.maxSpeedOpt || this.top * 0.85);
    this.onCatch = (o && o.onCatch) || noop;
    this.needPlan = true;
    return this;
  }
  flee(from, o) {
    this._reset('flee'); this.target = from || null;
    this.obey = false;
    this._tune(0.7, 6.5, 1.7, 0.55);
    if (o && o.speed > 0) this.vCap = o.speed;
    this.needPlan = true;
    return this;
  }
  race(checkpoints, o) {
    this._reset('race');
    if (!Array.isArray(checkpoints) || !checkpoints.length) { this.mode = 'stopped'; return this; }
    this.cps = checkpoints; this.loop = !!(o && o.loop); this.skill = clamp(num(o && o.skill, 0.7), 0, 1);
    this.onCheckpoint = (o && o.onCheckpoint) || noop; this.onFinish = (o && o.onFinish) || noop;
    this.cpRadius = num(o && o.radius, 10); this.laps = num(o && o.laps, 0);
    this.obey = false;
    const k = this.skill;
    this._tune(0.4 + 0.33 * k, 3.6 + 2.6 * k, 1, 0.5);
    this.maxThrottle = 0.62 + 0.38 * k;
    this.vCap = Math.min(this.maxSpeedOpt || this.top, this.top * (0.5 + 0.45 * k));
    this.checkpoint = 0; this.lap = 0; this.lapTime = 0; this.lastLapTime = 0; this.raceTime = 0;
    this.needPlan = true;
    return this;
  }
  stop() {
    const m = this.mode;
    this._reset(m === 'arrived' || m === 'finished' ? m : 'stopped');
    if (m === 'arrived') this.arrived = true;
    return this;
  }

  laneState(out) {
    const b = this.buf, i = this.i;
    if (b.n < 2 || i + 1 >= b.n || b.edge[i + 1] < 0) return null;
    const nav = this.sys.nav; if (!nav) return null;
    const e = nav.edges[b.edge[i + 1]], meta = b.lane[i + 1]; if (!e || !meta) return null;
    const v = this.vehicle, p = v.position, d = meta > 0 ? 1 : -1;
    const along = (p.x - e.ax) * e.dirX + (p.z - e.az) * e.dirZ;
    out.edge = e; out.dirSign = d; out.lane = Math.abs(meta) - 1; out.s = d > 0 ? along : e.length - along;
    out.lateral = this.cross;
    out.heading = Math.acos(clamp((v.forward.x * e.dirX + v.forward.z * e.dirZ) * d, -1, 1));
    return out;
  }

  // ------------------------------------------------------------------ path building
  _lim(edge) { return Math.min(edge.speedLimit * this.limScale, this.vCap); }

  /** Start a rolling lane path on the nearest road. away: entity to drive away from (flee) or null. */
  _anchor(away) {
    const nav = this.sys.nav, v = this.vehicle, p = v.position, b = this.buf;
    b.clear(); this.i = 0; this.tE = null;
    const r = nav.nearestRoad(p.x, p.z, 120);
    if (!r) return false;
    const e = r.edge, t = r.t;
    let d = v.forward.x * e.dirX + v.forward.z * e.dirZ >= 0 ? 1 : -1;
    if (away && away.position && !e.oneWay) {
      const ax = p.x - away.position.x, az = p.z - away.position.z;
      const dot = ax * e.dirX + az * e.dirZ;
      if (Math.abs(dot) > 4) d = dot > 0 ? 1 : -1;
    }
    if (e.oneWay) d = 1;
    let lane = 0, best = Infinity;
    for (let l = 0; l < e.lanes; l++) {
      nav.laneCenter(e, d, l, t, _lp);
      const dd = (_lp.x - p.x) * (_lp.x - p.x) + (_lp.z - p.z) * (_lp.z - p.z);
      if (dd < best) { best = dd; lane = l; }
    }
    const s = d > 0 ? t * e.length : (1 - t) * e.length, sEnd = laneEndS(nav, e, d), lim = this._lim(e);
    const s0 = s >= sEnd - 1 ? s : Math.min(s + Math.min(22, 5 + Math.abs(num(v.speed)) * 0.8), sEnd - 0.5);
    lanePoint(nav, e, d, lane, s0, _lp);
    b.push(p.x, p.z, lim);
    b.push(_lp.x, _lp.z, lim);
    lanePoint(nav, e, d, lane, Math.max(sEnd, s0 + 0.5), _lp);
    b.push(_lp.x, _lp.z, lim, endNodeOf(e, d), e.id, d * (lane + 1));
    this.tE = e; this.tD = d; this.tL = lane;
    return true;
  }

  /** Append the next junction arc + lane leg to a rolling lane path. */
  _extend() {
    const sys = this.sys, nav = sys.nav, b = this.buf, e = this.tE;
    if (!e || b.n > b.cap - 12) return false;
    const node = endNodeOf(e, this.tD), exits = nav.nextEdges(node, e.id);
    if (!exits.length) { this.tE = null; return false; }
    const rng = sys.game.rng, flee = this.mode === 'flee' && this.target && this.target.position;
    let pick = null, bestScore = -Infinity;
    const n0 = nav.nodes[node];
    for (let k = 0; k < exits.length; k++) {
      const x = exits[k], far = nav.nodes[x.node];
      let score;
      if (flee) {
        const tp = this.target.position, ax = n0.x - tp.x, az = n0.z - tp.z, al = Math.hypot(ax, az) || 1;
        score = (x.edge.dirX * x.dirSign * ax + x.edge.dirZ * x.dirSign * az) / al + rng.next() * 0.5 + x.edge.rank * 0.08;
        if (x.turn === 'uturn') score -= 1.2;
        if (far.kind === 'end') score -= 3;
      } else {
        const w = x.turn === 'uturn' ? 0.02 : far.kind === 'end' ? 0.03 : x.turn === 'straight' ? 3 : 1.4;
        score = Math.log(w) - Math.log(1 - rng.next() * 0.999);      // weighted random pick (Gumbel-ish)
      }
      if (score > bestScore) { bestScore = score; pick = x; }
    }
    const ne = pick.edge, nd = pick.dirSign, nl = Math.min(this.tL, ne.lanes - 1);
    const lim = this._lim(ne), limA = Math.min(lim, this._lim(e));
    lanePoint(nav, e, this.tD, this.tL, laneEndS(nav, e, this.tD), _lp);
    lanePoint(nav, ne, nd, nl, laneStartS(nav, ne, nd), _lq);
    arcBetween(_lp.x, _lp.z, _lp.yaw, _lq.x, _lq.z, _lq.yaw, _arc);
    for (let k = 1; k <= 5; k++) { arcPoint(_arc, k / 6, _ap); b.push(_ap.x, _ap.z, limA); }
    b.push(_lq.x, _lq.z, limA);
    lanePoint(nav, ne, nd, nl, laneEndS(nav, ne, nd), _lp);
    b.push(_lp.x, _lp.z, lim, endNodeOf(ne, nd), ne.id, nd * (nl + 1));
    this.tE = ne; this.tD = nd; this.tL = nl;
    return true;
  }

  _roll() {
    const b = this.buf;
    if (this.i > 48) { const k = this.i - 2; b.dropFront(k); this.i -= k; }
    let grew = false;
    for (let k = 0; k < 3 && this.tE && b.n - this.i < 16; k++) grew = this._extend() || grew;
    if (grew) b.plan(this.aLat, this.aBrake, this.tE ? 99 : 0);
  }

  /** Lane route over nav.findPath to (tx, tz). */
  _planRoute(tx, tz, endSpeed) {
    const sys = this.sys, nav = sys.nav, v = this.vehicle, p = v.position, b = this.buf;
    b.clear(); this.i = 0; this.partial = false; this.planAge = 0;
    // at speed, route from where the car can actually be after braking: no demands to turn round on the spot
    const sp = num(v.speed), run = sp > 2 ? clamp(sp * sp / (2 * this.aBrake) + 4, 8, 60) : 0;
    _pt.x = p.x; _pt.z = p.z; _pt2.x = tx; _pt2.z = tz;
    if (run > 0) {
      const fl = Math.hypot(v.forward.x, v.forward.z) || 1, qx = p.x + v.forward.x / fl * run, qz = p.z + v.forward.z / fl * run;
      const r = nav.nearestRoad(qx, qz, 9);
      if (r) { _pt.x = qx; _pt.z = qz; }
    }
    let moved = _pt.x !== p.x || _pt.z !== p.z;
    const t0 = performance.now();
    let n = 0, pts = null;
    for (let pass = 0; pass < 2; pass++) {
      pts = nav.findPath(_pt, _pt2);
      sys.stats.plans++;
      n = 0;
      for (let k = 0; k < pts.length - 1 && n < MAX_LEGS; k++) {
        const a = pts[k], c = pts[k + 1], dx = c.x - a.x, dz = c.z - a.z, len = Math.hypot(dx, dz);
        if (len < 0.6) continue;
        const r = nav.nearestRoad((a.x + c.x) * 0.5, (a.z + c.z) * 0.5, 30);
        if (!r) continue;
        const e = r.edge, d = dx * e.dirX + dz * e.dirZ >= 0 ? 1 : -1;
        const sa = (a.x - e.ax) * e.dirX + (a.z - e.az) * e.dirZ, sc = (c.x - e.ax) * e.dirX + (c.z - e.az) * e.dirZ;
        legE[n] = e; legD[n] = d; legS0[n] = d > 0 ? sa : e.length - sa; legS1[n] = d > 0 ? sc : e.length - sc; n++;
      }
      // the route turns back from the point ahead: plan from the car itself instead (no hairpin in the path)
      if (moved && n && (legE[0].dirX * v.forward.x + legE[0].dirZ * v.forward.z) * legD[0] < -0.2) { moved = false; _pt.x = p.x; _pt.z = p.z; } else break;
    }
    b.push(p.x, p.z, this.vCap);
    if (pts.length < 2) { b.push(tx, tz, Math.min(this.vCap, 12)); b.plan(this.aLat, this.aBrake, endSpeed); return; }
    for (let k = 0; k < n; k++) {
      const e = legE[k], d = legD[k];
      let lane = e.lanes - 1;
      if (k + 1 < n && e.lanes > 1) {
        const f = legE[k + 1], fd = legD[k + 1];
        const cr = e.dirX * d * f.dirZ * fd - e.dirZ * d * f.dirX * fd;
        if (cr < -0.5) lane = 0;                                    // left turn ahead: inner lane
      }
      legL[k] = lane;
    }
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      const e = legE[k], d = legD[k], lane = Math.min(legL[k], e.lanes - 1), lim = this._lim(e);
      const lead = moved ? 0 : Math.min(22, 5 + Math.abs(sp) * 0.8);      // join the lane ahead of the car, never abeam
      // (a car that starts inside the junction box is already past the stop line: never route it back to it)
      const s1 = k === n - 1 ? Math.max(legS1[k], legS0[k]) : k === 0 ? Math.max(laneEndS(nav, e, d), legS0[k]) : laneEndS(nav, e, d);
      const s0 = k === 0 ? Math.min(legS0[k] + lead, Math.max(legS0[k], s1 - 1)) : Math.min(laneStartS(nav, e, d), s1);
      legS1[k] = s1;
      lanePoint(nav, e, d, lane, s0, _lq);
      if (k > 0) {
        const pe = legE[k - 1], pd = legD[k - 1], limA = Math.min(lim, this._lim(pe));
        lanePoint(nav, pe, pd, Math.min(legL[k - 1], pe.lanes - 1), legS1[k - 1], _lp);
        arcBetween(_lp.x, _lp.z, _lp.yaw, _lq.x, _lq.z, _lq.yaw, _arc);
        for (let j = 1; j <= 5; j++) { arcPoint(_arc, j / 6, _ap); b.push(_ap.x, _ap.z, limA); }
        b.push(_lq.x, _lq.z, limA);
      } else b.push(_lq.x, _lq.z, lim);
      lanePoint(nav, e, d, lane, s1, _lp);
      ok = b.push(_lp.x, _lp.z, lim, k === n - 1 ? -1 : endNodeOf(e, d), e.id, d * (lane + 1));
    }
    if (!ok || b.n >= b.cap - 2) this.partial = true;
    else if (n) {
      const off = Math.hypot(tx - b.x[b.n - 1], tz - b.z[b.n - 1]);
      if (off > 3 && off < 80) b.push(tx, tz, Math.min(this.vCap, 9));
    }
    b.plan(this.aLat, this.aBrake, this.partial ? 99 : endSpeed);
    const ms = performance.now() - t0;
    if (ms > sys.stats.maxPlanMs) sys.stats.maxPlanMs = ms;
  }

  /** Racing line through the checkpoints: nav routes, corners filleted inside the road width. */
  _planRace() {
    const sys = this.sys, nav = sys.nav, cps = this.cps, b = this.buf, v = this.vehicle;
    b.clear(); this.i = 0;
    let n = 0;
    const add = (x, z, w) => {
      if (n >= RAW_MAX) return;
      if (n && Math.hypot(x - rawX[n - 1], z - rawZ[n - 1]) < 1.5) { rawW[n - 1] = Math.max(rawW[n - 1], w); return; }
      rawX[n] = x; rawZ[n] = z; rawW[n] = w; n++;
    };
    const link = (a, c) => {
      _pt.x = a.x; _pt.z = a.z; _pt2.x = c.x; _pt2.z = c.z;
      const pts = nav.findPath(_pt, _pt2);
      sys.stats.plans++;
      const direct = Math.hypot(c.x - a.x, c.z - a.z);
      if (pts.length < 2 || (direct < 70 && nav.pathLength(pts) > direct * 2.2 + 30)) { add(c.x, c.z, 6); return; }
      for (let k = 0; k < pts.length; k++) {
        const q = pts[k], m = pts[Math.min(k + 1, pts.length - 1)];
        const r = nav.nearestRoad((q.x + m.x) * 0.5, (q.z + m.z) * 0.5, 30);
        add(q.x, q.z, r ? r.edge.width * 0.5 : 4);
      }
      if (Math.hypot(c.x - rawX[n - 1], c.z - rawZ[n - 1]) > 4) add(c.x, c.z, 5);
    };
    add(v.position.x, v.position.z, 5);
    const first = this.checkpoint % cps.length;
    link(v.position, cps[first]);
    const lapStart = n - 1;
    const count = this.loop ? cps.length : cps.length - 1 - first;
    for (let k = 0; k < count; k++) link(cps[(first + k) % cps.length], cps[(first + k + 1) % cps.length]);
    const lapRawEnd = n - 1;
    if (this.loop) {                                               // overlap: a bit of the lap again so the look-ahead never runs out
      let extra = 0;
      for (let k = lapStart + 1; k < lapRawEnd && extra < 140 && n < RAW_MAX; k++) { extra += Math.hypot(rawX[k] - rawX[k - 1], rawZ[k] - rawZ[k - 1]); add(rawX[k], rawZ[k], rawW[k]); }
    }
    // fillets
    const lim = this.vCap, margin = 1.9 - 0.5 * this.skill;
    let lapStartIdx = 0; this.lapEnd = 0;
    for (let k = 0; k < n; k++) {
      if (k === lapStart) lapStartIdx = b.n;
      if (k === lapRawEnd) this.lapEnd = b.n;
      const x = rawX[k], z = rawZ[k];
      if (k === 0 || k === n - 1 || k === lapRawEnd || k === lapStart) { b.push(x, z, lim); continue; }
      const ax = x - rawX[k - 1], az = z - rawZ[k - 1], cx = rawX[k + 1] - x, cz = rawZ[k + 1] - z;
      const l1 = Math.hypot(ax, az), l2 = Math.hypot(cx, cz);
      const th = Math.abs(Math.atan2(ax * cz - az * cx, ax * cx + az * cz));
      if (th < 0.1 || l1 < 2 || l2 < 2) { b.push(x, z, lim); continue; }
      const dev = Math.max(0.8, rawW[k] - margin);
      const T = Math.min(0.46 * l1, 0.46 * l2, 2 * dev / Math.sin(Math.min(th, 3) * 0.5));
      const x0 = x - ax / l1 * T, z0 = z - az / l1 * T, x2 = x + cx / l2 * T, z2 = z + cz / l2 * T;
      for (let j = 0; j <= 6; j++) {
        const u = j / 6, w = 1 - u;
        b.push(w * w * x0 + 2 * w * u * x + u * u * x2, w * w * z0 + 2 * w * u * z + u * u * z2, lim);
      }
    }
    this.lapStartIdx = lapStartIdx;
    if (!this.loop) this.lapEnd = 0;
    b.plan(this.aLat, this.aBrake, this.loop ? 99 : this.vCap * 0.6);
  }

  // ------------------------------------------------------------------ following
  _track(look) {
    const b = this.buf, n = b.n, x = b.x, z = b.z, p = this.vehicle.position;
    if (n < 2) {
      this.aimX = n ? x[0] : p.x; this.aimZ = n ? z[0] : p.z; this.vPath = 0; this.endDist = n ? Math.hypot(x[0] - p.x, z[0] - p.z) : 0; this.cross = 0;
      return;
    }
    let i = this.i < n - 1 ? this.i : n - 2, t = 0;
    for (let k = 0; k < 16; k++) {
      const dx = x[i + 1] - x[i], dz = z[i + 1] - z[i], l2 = dx * dx + dz * dz;
      t = l2 > 1e-6 ? ((p.x - x[i]) * dx + (p.z - z[i]) * dz) / l2 : 1.01;
      if (t > 1 && i < n - 2) i++; else break;
    }
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    this.i = i;
    let cx = x[i] + (x[i + 1] - x[i]) * t, cz = z[i] + (z[i + 1] - z[i]) * t;
    this.cross = Math.hypot(p.x - cx, p.z - cz);
    const dNext = Math.hypot(x[i + 1] - cx, z[i + 1] - cz);
    this.vPath = Math.min(b.lim[i + 1], Math.sqrt(b.v[i + 1] * b.v[i + 1] + 2 * this.aBrake * dNext));
    let rem = look, j = i, total = 0, aimed = false;
    for (;;) {
      const ex = x[j + 1] - cx, ez = z[j + 1] - cz, l = Math.hypot(ex, ez);
      if (!aimed && (l >= rem || j >= n - 2)) {
        const f = l > 1e-4 ? Math.min(1, rem / l) : 1;
        this.aimX = cx + ex * f; this.aimZ = cz + ez * f; aimed = true;
      }
      total += l; rem -= l;
      if (j >= n - 2 || total > 400) break;
      cx = x[j + 1]; cz = z[j + 1]; j++;
    }
    this.endDist = total;
  }

  /** Stop lines ahead (signals, junction priority). Lowers vPath. */
  _stopLines(speed) {
    const b = this.buf, n = b.n, p = this.vehicle.position, sys = this.sys, nav = sys.nav;
    const horizon = speed * speed / (2 * this.aBrake) + 22;
    let d = 0, px = p.x, pz = p.z;
    for (let j = this.i + 1; j < n && d < horizon; j++) {
      d += Math.hypot(b.x[j] - px, b.z[j] - pz); px = b.x[j]; pz = b.z[j];
      const node = b.node[j];
      if (node < 0) continue;
      const D = d - this.halfL - 1;
      const nd = nav.nodes[node];
      let stop = false;
      if (nd.signal) {
        const st = nav.signalState(node, b.edge[j], sys.game.time.elapsed);
        stop = st === 'red' || (st === 'yellow' && D > speed * 2);      // only run a yellow that can be cleared in time
      } else if (nd.kind !== 'bend' && nd.kind !== 'end') {
        if (this.holdNode !== node) { this.holdNode = node; this.holdT = 0; }
        stop = this.junctionBusy && this.holdT < 4.5 && D > -1;
        const slow = Math.sqrt(64 + 2 * this.aBrake * Math.max(0, D));
        if (slow < this.vPath) this.vPath = slow;
      }
      if (stop) {
        const vs = D > 0.3 ? Math.sqrt(2 * this.aBrake * 0.8 * D) : 0;
        if (vs < this.vPath) this.vPath = vs;
        this.waiting = D < 3;
      }
      return;
    }
    this.holdNode = -1;
  }

  // ------------------------------------------------------------------ sensing (staggered)
  _sense(speed, fx, fz) {
    const sys = this.sys, game = sys.game, v = this.vehicle, p = v.position;
    const swerve = !this.obey || this.blockT > 6;
    const range = clamp(speed * speed / (2 * this.aBrake) + 9, 11, 60);
    let limit = 99, gapMin = 99, avoid = 0;
    const list = game.vehicles.list, tgt = this.target, ramming = this.mode === 'chase' && this.aggression >= 0.5;
    if (Array.isArray(list)) {
      for (let k = 0; k < list.length; k++) {
        const o = list[k];
        if (o === v || !o || !o.position) continue;
        if (o === tgt && ramming) continue;
        const rx = o.position.x - p.x, rz = o.position.z - p.z;
        if (rx > 70 || rx < -70 || rz > 70 || rz < -70) continue;
        const ahead = rx * fx + rz * fz;
        if (ahead < 0.5 || ahead > range + 8) continue;
        const lat = -rx * fz + rz * fx;
        const of = o.forward, al = of ? Math.abs(of.x * fx + of.z * fz) : 1;
        const ol = o.def ? o.def.length * 0.5 : 2.3, ow = o.def ? o.def.width * 0.5 : 0.95;
        const oAlong = ol * al + ow * (1 - al), oSide = ow * al + ol * (1 - al);
        const room = this.halfW + oSide + 0.45 - Math.abs(lat);
        if (room <= 0) continue;
        const gap = ahead - this.halfL - oAlong;
        const vo = o.velocity ? Math.max(0, o.velocity.x * fx + o.velocity.z * fz) : 0;
        let lim = Math.sqrt(2 * this.aBrake * 0.7 * Math.max(0, gap - 2.2)) + vo * 0.9;
        if (o === tgt) lim = Math.sqrt(2 * this.aBrake * Math.max(0, gap - 1.5)) + vo;       // never swerve round the car we are tailing
        else if (swerve) { lim += 5 + (this.blockT > 6 ? 0 : 3); if (gap < range) { const a = (lat >= 0 ? -1 : 1) * Math.min(3.4, room + 0.6); if (Math.abs(a) > Math.abs(avoid)) avoid = a; } }
        if (lim < limit) limit = lim;
        if (gap < gapMin) gapMin = gap;
      }
    }
    const chars = game.characters.list;
    if (Array.isArray(chars) && this.mode !== 'flee') {
      const cr = Math.min(range, 30);
      for (let k = 0; k < chars.length; k++) {
        const c = chars[k];
        if (!c || !c.position || c.alive === false || c.vehicle) continue;
        const rx = c.position.x - p.x, rz = c.position.z - p.z;
        const ahead = rx * fx + rz * fz;
        if (ahead < 0.5 || ahead > cr + 2) continue;
        const lat = -rx * fz + rz * fx;
        if (Math.abs(lat) > this.halfW + 0.75 || Math.abs(c.position.y - p.y) > 2.5) continue;
        if (this.mode === 'chase' && c !== tgt && this.aggression > 0.8) continue;
        const gap = ahead - this.halfL - 0.4;
        const lim = Math.sqrt(2 * this.aBrake * 0.7 * Math.max(0, gap - 2));
        if (lim < limit) limit = lim;
        if (gap < gapMin) gapMin = gap;
      }
    }
    // static rays: one along the aim direction, one alternating whisker
    let wall = 99;
    const physics = game.physics;
    if (typeof physics.raycast === 'function' && speed > 1.5) {
      let ax = this.aimX - p.x, az = this.aimZ - p.z; const al = Math.hypot(ax, az);
      if (al > 1) { ax = ax / al * 0.6 + fx * 0.4; az = az / al * 0.6 + fz * 0.4; } else { ax = fx; az = fz; }
      const nl = Math.hypot(ax, az) || 1; ax /= nl; az /= nl;
      const len = clamp(speed * 1.3 + 6, 8, 42), y = p.y + 0.75;
      _ray.ignoreBody = v.body || null;
      _from.x = p.x + fx * this.halfL * 0.6; _from.y = y; _from.z = p.z + fz * this.halfL * 0.6;
      _to.x = _from.x + ax * len; _to.y = y; _to.z = _from.z + az * len;
      let hit = physics.raycast(_from, _to, _ray);
      sys.stats.rays++;
      if (hit && hit.normal.y < 0.6) wall = Math.sqrt(2 * this.aBrake * 0.8 * Math.max(0, hit.distance - this.halfL * 0.4 - 2.5)) + 1.6;
      const side = (this.senseN++ & 1) ? 1 : -1, cs = Math.cos(0.5), sn = Math.sin(0.5) * side, wl = len * 0.55;
      // rotate (fx, fz) towards the right for side = +1
      const wx = fx * cs - fz * sn, wz = fz * cs + fx * sn;
      _to.x = _from.x + wx * wl; _to.z = _from.z + wz * wl;
      hit = physics.raycast(_from, _to, _ray);
      sys.stats.rays++;
      if (hit && hit.normal.y < 0.6) { const a = -side * (1 - hit.distance / wl) * 2.4; if (Math.abs(a) > Math.abs(avoid)) avoid = a; }
    }
    this.obsV = limit; this.obsGap = gapMin; this.avoidT = avoid; this.wallV = wall;
    // junction occupancy for the priority rule
    this.junctionBusy = false;
    if (this.obey && this.holdNode >= 0 && Array.isArray(list)) {
      const nd = sys.nav.nodes[this.holdNode], r = nd.radius + 2.5;
      for (let k = 0; k < list.length; k++) {
        const o = list[k];
        if (o === v || !o.position || Math.abs(num(o.speed)) < 1) continue;
        const dx = o.position.x - nd.x, dz = o.position.z - nd.z;
        if (dx * dx + dz * dz > r * r) continue;
        if ((o.position.x - p.x) * fx + (o.position.z - p.z) * fz < 0) continue;
        this.junctionBusy = true; break;
      }
    }
    // line of sight to the target
    if (tgt && tgt.position && (this.mode === 'chase' || this.mode === 'follow')) {
      const tp = tgt.position;
      _from.x = p.x; _from.y = p.y + 0.9; _from.z = p.z; _to.x = tp.x; _to.y = tp.y + 0.9; _to.z = tp.z;
      _ray.ignoreBody = v.body || null;
      const hit = typeof physics.raycast === 'function' ? physics.raycast(_from, _to, _ray) : null;
      sys.stats.rays++;
      this.los = !hit || hit.normal.y > 0.6;
    }
  }

  // ------------------------------------------------------------------ per-frame brain
  update(dt, heavy) {
    const v = this.vehicle, c = v.controls, mode = this.mode;
    if (mode === 'idle' || !c) return;
    if (v.alive === false || (v.mode && v.mode !== 'physics')) { this.reversing = false; return; }
    if (mode === 'stopped' || mode === 'arrived' || mode === 'finished') {
      c.throttle = 0; c.steer = 0; c.brake = 1; c.handbrake = Math.abs(num(v.speed)) < 1;
      return;
    }
    const sys = this.sys, nav = sys.nav, p = v.position;
    if (!nav || !(p.x === p.x && p.z === p.z)) { c.throttle = 0; c.brake = 1; return; }
    let fx = v.forward.x, fz = v.forward.z; const fl = Math.hypot(fx, fz);
    if (fl < 0.2) { c.throttle = 0; c.brake = 0; c.steer = 0; return; }       // on its nose / tail
    fx /= fl; fz /= fl;
    const speed = num(v.speed), aspeed = Math.abs(speed);
    this.planAge += dt;
    this.waiting = false;
    const tgt = this.target, tp = tgt && tgt.position;
    let vt = 0, direct = false;
    let look = clamp(3.2 + aspeed * this.lookK, 4.5, 34);
    if (this.turning && look < 15) look = 15;             // swinging round: aim beyond the turning circle or it never ends

    // ---- mode logic → aim point + target speed
    if (mode === 'cruise' || mode === 'flee') {
      if (this.needPlan || this.cross > 14 || (!this.tE && this.buf.n - this.i < 3 && this.planAge > 2)) {
        if (sys.takePlan()) { this._anchor(mode === 'flee' ? tgt : null); this.needPlan = false; this.planAge = 0; this.cross = 0; this._roll(); }
      } else this._roll();
      if (mode === 'flee' && heavy && tp && this.planAge > 2.5 && aspeed < 9) {
        const rx = tp.x - p.x, rz = tp.z - p.z, d = Math.hypot(rx, rz);
        if (d < 40 && rx * fx + rz * fz > d * 0.6) this.needPlan = true;         // heading for the threat: turn round
      }
      this._track(look);
      vt = this.vPath;
      if (this.buf.n - this.i < 3 && this.endDist < 4) vt = 0;
    } else if (mode === 'goto') {
      if ((this.needPlan || this.cross > 16) && sys.takePlan()) { this._planRoute(this.goal.x, this.goal.z, 0); this.needPlan = false; this.cross = 0; }
      this._track(look);
      vt = this.vPath;
      const gd = Math.hypot(this.goal.x - p.x, this.goal.z - p.z);
      if (this.partial && this.endDist < 120) this.needPlan = true;
      if (!this.needPlan && this.buf.n && (gd < this.arriveRadius || (this.endDist < 1.2 && !this.partial && gd < this.arriveRadius * 3))) {
        const cb = this.onArrive;
        this._reset('arrived'); this.arrived = true;
        if (cb) cb(this);
        return;
      }
    } else if (mode === 'chase' || mode === 'follow') {
      if (!tp || tgt.alive === false && mode === 'follow') { c.throttle = 0; c.brake = 1; return; }
      const rx = tp.x - p.x, rz = tp.z - p.z, dist = Math.hypot(rx, rz);
      this.targetDistance = dist;
      const tv = tgt.velocity, tvx = tv ? num(tv.x) : 0, tvz = tv ? num(tv.z) : 0, tspeed = Math.hypot(tvx, tvz);
      const reach = this.halfL + (tgt.def ? tgt.def.length * 0.5 : 0.5) + 2.2;
      const was = this.caught;
      this.caught = dist < reach;
      if (this.caught && !was && this.onCatch) this.onCatch(this);
      direct = this.los && dist < 95;
      if (direct) {
        const lead = clamp(dist / Math.max(10, aspeed), 0, 1.3);
        let ax = tp.x + tvx * lead, az = tp.z + tvz * lead;
        if (mode === 'chase' && this.aggression >= 0.5) {
          if (this.aggression < 0.75 && tspeed > 6 && dist < 34) { const k = (4 + tspeed * 0.25) / tspeed; ax += tvx * k; az += tvz * k; }   // box in: cut in front (higher aggression rams)
          vt = dist < 45 ? Math.min(this.vCap, tspeed + 7 + 14 * this.aggression) : this.vCap;      // hit hard, not at any speed
          if (this.caught && tspeed < 3) vt = this.aggression > 0.8 ? 4 : 0;                 // pinned: lean on it / hold
        } else {
          const along = (tvx * rx + tvz * rz) / (dist || 1);
          vt = clamp(Math.max(0, along) + (dist - reach - this.keep) * 0.7, 0, this.vCap);
        }
        this.aimX = ax; this.aimZ = az;
        this.buf.n = 0; this.needPlan = true;
      } else {
        // re-route only when the target has really moved on: frequent re-plans flip between equivalent grid routes
        const b = this.buf, stale = !b.n || this.planAge > 8 || b.n - this.i < 3 || Math.hypot(b.x[b.n - 1] - tp.x, b.z[b.n - 1] - tp.z) > Math.max(28, dist * 0.3);
        if ((this.needPlan || stale) && (this.planAge > 0.7 || !b.n) && (!this.turning || this.planAge > 6 || b.n < 2) && sys.takePlan()) { this._planRoute(tp.x, tp.z, 12); this.needPlan = false; }
        this._track(look);
        vt = this.vPath;
        if (this.aggression < 0.5) vt = Math.min(vt, Math.max(0, (this.endDist - this.keep) * 0.7 + tspeed));
      }
    } else if (mode === 'race') {
      if (this.needPlan) { if (!sys.takePlan()) { c.throttle = 0; c.brake = 1; return; } this._planRace(); this.needPlan = false; }
      this.lapTime += dt; this.raceTime += dt;
      const cps = this.cps, cp = cps[this.checkpoint % cps.length];
      if (cp && Math.hypot(cp.x - p.x, cp.z - p.z) < this.cpRadius) {
        const idx = this.checkpoint % cps.length;
        this.checkpoint++;
        if (this.onCheckpoint) this.onCheckpoint(idx, this);
        const lapDone = this.loop ? idx === cps.length - 1 : false;
        if (lapDone) { this.lap++; this.lastLapTime = this.lapTime; this.lapTime = 0; }
        if ((!this.loop && this.checkpoint >= cps.length) || (lapDone && this.laps > 0 && this.lap >= this.laps)) {
          const cb = this.onFinish;
          this.mode = 'finished'; this.buf.clear();
          if (cb) cb(this);
          return;
        }
      }
      if (this.loop && this.lapEnd > 0 && this.i >= this.lapEnd) this.i = this.lapStartIdx + (this.i - this.lapEnd);
      if (heavy && this.cross > 22) this._nearestIndex();
      this._track(look);
      vt = this.vPath;
      if (!this.loop && this.buf.n - this.i < 3 && this.endDist < 3) this.needPlan = true;       // missed a gate: route again
    }

    // ---- sensing
    if (heavy) this._sense(aspeed, fx, fz);
    if (this.obey && !direct) { this._stopLines(aspeed); if (this.vPath < vt) vt = this.vPath; }
    if (this.holdNode >= 0 && aspeed < 0.8) this.holdT += dt;
    this.avoid += (this.avoidT - this.avoid) * Math.min(1, dt * 5);
    if (this.obsV < vt) vt = this.obsV;
    if (this.wallV < vt) vt = this.wallV;
    if (this.obsV < 1 && aspeed < 0.6 && !this.waiting) this.blockT += dt; else if (this.obsGap > 8) this.blockT = 0;
    if (this.blockT > 6) vt = Math.min(Math.max(vt, 3), 4.5);
    if (vt > this.vCap) vt = this.vCap;

    // ---- steering (pure pursuit)
    const ax = this.aimX - fz * this.avoid, az = this.aimZ + fx * this.avoid;
    let rx = ax - p.x, rz = az - p.z;
    if (direct) {                                       // far aim points: turn onto the bearing at look-ahead range
      const rl = Math.hypot(rx, rz), want = look + 3;
      if (rl > want) { rx *= want / rl; rz *= want / rl; }
    }
    const ahead = rx * fx + rz * fz, lat = -rx * fz + rz * fx;
    let steer, turning = false;
    if (!(rx === rx && rz === rz)) { steer = 0; vt = 0; }
    else if (ahead < 0.8) { steer = lat >= 0 ? 1 : -1; if (Math.hypot(rx, rz) > 2) { vt = Math.min(vt, 5.5); turning = true; } }
    else {
      const k = 2 * lat / (ahead * ahead + lat * lat);
      const full = Math.min(this.lock, Math.atan(this.wb * this.aRef / (speed * speed + 1)) + this.allow);
      steer = clamp(Math.atan(this.wb * k) / full * 1.08, -1, 1);
      if (direct && Math.abs(k) > 1e-3) vt = Math.min(vt, Math.sqrt(this.aLat / Math.abs(k)) + 2.5);
      if (Math.abs(lat) > ahead) vt = Math.min(vt, 7);
    }

    this.turning = turning;                              // swinging round: do not re-route mid-turn

    // ---- stuck → reverse
    if (this.revT > 0) {
      this.revT -= dt;
      c.throttle = this.revDir * 0.85; c.brake = 0; c.steer = this.revSteer; c.handbrake = false;
      this.reversing = this.revDir < 0;
      if (this.revT <= 0) {
        this.stuckT = 0; this.reversing = false;
        if (this.keepPlan) this.keepPlan = false;
        else if (mode === 'goto' || mode === 'cruise' || mode === 'flee') this.needPlan = true;
        else if (mode === 'race') this._nearestIndex();
      }
      return;
    }
    // orbiting an aim point inside the turning circle: back up with opposite lock (a three-point turn)
    if (turning) this.turnT += dt; else this.turnT = 0;
    if (this.turnT > 3.4) {
      this.turnT = 0; this.revDir = -1; this.revT = 1.5; this.revSteer = -steer; this.keepPlan = true;
      return;
    }
    const pushing = vt > 1.5 && !(this.caught && mode === 'chase');
    if (pushing && aspeed < 0.7) this.stuckT += dt; else if (aspeed > 1.5) this.stuckT = 0;
    if (this.stuckT > STUCK_TIME) {
      this.stuckT = 0; this.stuckCount++;
      const now = sys.game.time.elapsed;
      this.revDir = this.revDir < 0 && now - this.lastStuck < 4 ? 1 : -1;      // stuck again right after backing up: push forward instead
      this.lastStuck = now;
      this.revT = REVERSE_TIME + (this.stuckCount % 3) * 0.3;
      this.revSteer = this.revDir < 0 ? -(steer >= 0 ? 1 : -1) * 0.9 : steer;
      this.wallV = 99;
    }

    // ---- pedals
    this.targetSpeed = vt;
    const err = vt - speed;
    if (vt < 0.4 && aspeed < 1.2) { c.throttle = 0; c.brake = 1; }
    else if (err > 0.3) { c.throttle = clamp(err * 0.55 + 0.12, 0, this.maxThrottle); c.brake = 0; }
    else if (err < -1) { c.throttle = 0; c.brake = clamp(-err * 0.3, 0.05, 1); }
    else { c.throttle = vt > 1 ? 0.08 : 0; c.brake = 0; }
    c.steer = steer; c.handbrake = false;
    this.lastSteer = steer;
    this.reversing = false;
  }

  _nearestIndex() {
    const b = this.buf, p = this.vehicle.position;
    let best = 0, bd = Infinity;
    for (let k = 0; k < b.n - 1; k++) {
      const d = (b.x[k] - p.x) * (b.x[k] - p.x) + (b.z[k] - p.z) * (b.z[k] - p.z);
      if (d < bd) { bd = d; best = k; }
    }
    this.i = best; this.cross = 0;
  }
}

export function createAiDrivers(game) {
  const list = [];
  const byVehicle = new Map();
  let frame = 0, planBudget = 1, off = null;

  const sys = {
    name: 'aiDrivers',
    game, list, nav: null,
    stats: { drivers: 0, plans: 0, rays: 0, maxPlanMs: 0 },

    init() {
      off = game.events.on('vehicle:despawned', (e) => { if (e && e.vehicle) sys.detach(e.vehicle); });
    },

    takePlan() { if (planBudget <= 0) return false; planBudget--; return true; },

    attach(vehicle, opts) {
      if (!vehicle || !vehicle.controls || !vehicle.position) return null;
      let d = byVehicle.get(vehicle);
      if (d) return d;
      d = new Driver(sys, vehicle, opts);
      d.index = list.length;
      list.push(d); byVehicle.set(vehicle, d);
      sys.stats.drivers = list.length;
      return d;
    },

    detach(vehicle) {
      const d = byVehicle.get(vehicle);
      if (!d) return;
      byVehicle.delete(vehicle);
      const i = list.indexOf(d);
      if (i >= 0) list.splice(i, 1);
      for (let k = 0; k < list.length; k++) list[k].index = k;
      d.mode = 'idle'; d.target = null; d.cps = null; d.onArrive = d.onCatch = d.onCheckpoint = d.onFinish = null;
      const c = vehicle.controls;
      if (c && !vehicle.isPlayerVehicle) { c.throttle = 0; c.steer = 0; c.brake = 0; c.handbrake = false; }
      sys.stats.drivers = list.length;
    },

    get(vehicle) { return byVehicle.get(vehicle) || null; },

    update(dt) {
      const w = game.world;
      sys.nav = w && w.nav && typeof w.nav.findPath === 'function' ? w.nav : null;
      frame++; planBudget = 1;
      if (!(dt > 0)) return;
      const n = list.length, start = n ? frame % n : 0;
      for (let k = 0; k < n; k++) {
        const d = list[(start + k) % n];          // rotate so the plan budget is shared fairly
        if (!d) continue;
        d.update(dt, (frame + d.index) % SENSE_EVERY === 0);
      }
    },

    dispose() {
      while (list.length) sys.detach(list[list.length - 1].vehicle);
      if (off) { off(); off = null; }
    },
  };
  return sys;
}
