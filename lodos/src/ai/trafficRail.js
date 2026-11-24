// Traffic rails: the cheap lane-following simulation behind traffic.js. Every rail car has a lane position
// (edge, dirSign, lane, s) or sits on a junction arc (aiDriverPath.js geometry) and is posed through
// vehicle.setKinematic(). Per frame, per car: exact along-path gap to the leading rail car, car-following speed,
// stop-line logic (signals, junction reservation with sampled-arc conflict tests, priority / yield with patience,
// keep-the-box-clear), arc speed limits; foreign obstacles (physics vehicles, characters) are sensed every 3rd frame.
//
//   createRails(game) → { cars, add(vehicle, edge, dirSign, lane, s, speed) → car, remove(car), step(dt, nav),
//                         laneFree(edge, dirSign, lane, s, margin) → bool, of(vehicle) → car|null }
//   car: { vehicle, phase (0 lane, 1 arc), edge, dir, lane, s, v, x, z, yaw, node, committed, done (drove into a
//          tunnel / gate: recycle me), blockT (s blocked by a foreign obstacle), obPlayer, stillT (s standing), hold (s, set by traffic) }
import { clamp } from '../core/util.js';
import { makeArcRecord, makeArc, arcPoint, lanePoint, laneStartS, laneEndS, endNodeOf } from './aiDriverPath.js';

const S = 9;                    // samples per arc
const S0 = 2.2;                 // standstill bumper gap
const B = 2.8;                  // comfortable deceleration
const CONFLICT = 2.7;           // arc centre lines closer than this conflict (m)
const SENSE_EVERY = 3;
const _p = { x: 0, z: 0, yaw: 0 };

function makeCar() {
  return {
    vehicle: null, phase: 0, edge: null, dir: 1, lane: 0, s: 0, sEnd: 0, v: 0, node: -1,
    nEdge: null, nDir: 1, nLane: 0, nTurn: 'straight', nStart: 0, sink: false, done: false, wrongLane: false,
    fEdge: null, fDir: 1, fLane: 0,
    arc: makeArcRecord(), arcV: 99, d: 0, samples: new Float32Array(S * 2),
    committed: false, waitT: 0, patience: 4, desire: 1, accel: 2.4, halfL: 2.3, halfW: 0.95,
    x: 0, z: 0, yaw: 0, slot: 0,
    obGap: 99, obV: 0, obPlayer: false, obVehicle: false, arcBlock: 99, blockT: 0, stillT: 0, hold: 0,
    hornNext: 0, hornOff: 0, hornOn: false, heldT: 0,
  };
}

export function createRails(game) {
  const cars = [], pool = [], byVehicle = new Map();
  let nav = null, frame = 0, slotN = 0;

  function prio(e) { return e.ring ? 10 : e.rank; }

  function pickNext(c) {
    const node = endNodeOf(c.edge, c.dir), nd = nav.nodes[node];
    c.node = node; c.nEdge = null; c.sink = false; c.committed = false; c.waitT = 0; c.wrongLane = false;
    c.sEnd = laneEndS(nav, c.edge, c.dir);
    c.patience = 2.5 + game.rng.next() * 3.5;
    if (nd.kind === 'end' && (nd.end === 'tunnel' || nd.end === 'barrier')) { c.sink = true; c.sEnd = c.edge.length - 2; return; }
    const exits = nav.nextEdges(node, c.edge.id);
    let pick = null, best = -Infinity;
    for (let k = 0; k < exits.length; k++) {
      const x = exits[k], far = nav.nodes[x.node];
      let w = x.turn === 'uturn' ? 0.004 : x.turn === 'straight' ? 3 : 1.3;
      if (far.kind === 'end' && far.end !== 'tunnel') w *= 0.03;
      if (x.edge.kind === 'service' || x.edge.kind === 'alley') w *= 0.35;
      if (x.edge.ring && c.edge.ring) w *= 0.6;                      // leave the roundabout sooner rather than later
      // turn from the proper lane: inner lane left, outer lane right (anything else only when there is no other way)
      if (c.edge.lanes > 1 && ((x.turn === 'right' && c.lane !== c.edge.lanes - 1) || (x.turn === 'left' && c.lane !== 0))) w *= 0.0005;
      const score = Math.log(w) - Math.log(1 - game.rng.next() * 0.999);
      if (score > best) { best = score; pick = x; }
    }
    if (!pick) { c.sink = true; return; }
    const ne = pick.edge;
    let nl = Math.min(c.lane, ne.lanes - 1);
    if (ne.lanes > c.edge.lanes && pick.turn === 'straight' && game.rng.next() < 0.5) nl = ne.lanes - 1;
    c.wrongLane = c.edge.lanes > 1 && ((pick.turn === 'right' && c.lane !== c.edge.lanes - 1) || (pick.turn === 'left' && c.lane !== 0));
    if (pick.turn === 'right' && !c.wrongLane) nl = ne.lanes - 1;
    c.nEdge = ne; c.nDir = pick.dirSign; c.nLane = nl; c.nTurn = pick.turn;
    c.nStart = laneStartS(nav, ne, pick.dirSign);
    makeArc(nav, c.edge, c.dir, c.lane, ne, pick.dirSign, nl, c.arc);
    for (let k = 0; k < S; k++) { arcPoint(c.arc, k / (S - 1), _p); c.samples[k * 2] = _p.x; c.samples[k * 2 + 1] = _p.z; }
    const r = c.arc.len / Math.max(Math.abs(c.arc.angle), 0.05);
    c.arcV = clamp(Math.sqrt(2.3 * r), 2.6, Math.min(c.edge.speedLimit, ne.speedLimit) * 1.05);
  }

  function arcsConflict(a, b, bFrom) {
    const sa = a.samples, sb = b.samples;
    for (let i = 0; i < S; i++) {
      const x = sa[i * 2], z = sa[i * 2 + 1];
      for (let j = bFrom; j < S; j++) {
        const dx = x - sb[j * 2], dz = z - sb[j * 2 + 1];
        if (dx * dx + dz * dz < CONFLICT * CONFLICT) return true;
      }
    }
    return false;
  }

  /** May car c (on its lane, not committed) enter the junction right now? */
  function canEnter(c, T) {
    const node = c.node, nd = nav.nodes[node];
    if (c.sink) return true;
    if (!c.nEdge) return false;
    const signalled = nd.signal;
    if (signalled) {
      const now = game.time.elapsed;
      if (nav.signalState(node, c.edge.id, now) !== 'green') return false;
      if (nav.signalState(node, c.edge.id, now + Math.min(6, T / Math.max(c.v, 2.5) + 0.4)) === 'red') return false;      // would arrive on red
    }
    if (c.arcBlock < 90) return false;
    const pm = prio(c.edge), dx = c.edge.dirX * c.dir, dz = c.edge.dirZ * c.dir;
    for (let k = 0; k < cars.length; k++) {
      const o = cars[k];
      if (o === c) continue;
      // turning across the neighbouring lane of my own approach: only when nobody stands at its stop line
      if (c.wrongLane && o.phase === 0 && o.edge === c.edge && o.dir === c.dir && o.lane !== c.lane && o.sEnd - o.s < 12) return false;
      if (o.phase === 0 && o.edge === c.nEdge && o.dir === c.nDir && o.lane === c.nLane) {
        if (o.v < 3 && o.s - c.nStart - o.halfL - c.halfL * 2 - 2.5 < 0) return false;          // keep the box clear
        continue;
      }
      if (o.node !== node || !o.nEdge) continue;
      const same = o.phase === 1 ? (o.fEdge === c.edge && o.fDir === c.dir && o.fLane === c.lane) : (o.edge === c.edge && o.dir === c.dir && o.lane === c.lane);
      if (o.phase === 1 || o.committed) {
        if (same) { if (o.v < 1 && o.phase === 1 && o.nEdge === c.nEdge && o.nLane === c.nLane) return false; continue; }
        const from = o.phase === 1 ? clamp(Math.floor((o.d - o.halfL - 1) / o.arc.len * (S - 1)), 0, S - 1) : 0;
        if (arcsConflict(c, o, from)) return false;
      } else if (!same && c.waitT < c.patience) {
        // somebody else is about to arrive: who goes first?
        const To = o.sEnd - o.s;
        if (To > o.v * 3 + 7 || (signalled && c.nTurn !== 'left')) continue;
        const po = prio(o.edge);
        let yields = po > pm;
        if (po === pm) {
          const ox = o.edge.dirX * o.dir, oz = o.edge.dirZ * o.dir;
          if (c.nTurn === 'left' && o.nTurn !== 'left') yields = true;
          else if (!(o.nTurn === 'left' && c.nTurn !== 'left') && !signalled) yields = (-ox * dz + oz * dx) < -0.3 || ((-ox * dz + oz * dx) < 0.3 && To < T - 1);
        }
        if (yields && arcsConflict(c, o, 0)) return false;
      }
    }
    return true;
  }

  /** Bumper gap + speed of the rail car ahead on c's path. */
  let leadV = 0;
  function leaderGap(c) {
    let gap = 999; leadV = 0;
    const onLane = c.phase === 0, T = onLane ? c.sEnd - c.s : c.arc.len - c.d;
    for (let k = 0; k < cars.length; k++) {
      const o = cars[k];
      if (o === c) continue;
      let g = -1;
      if (onLane) {
        if (o.phase === 0) {
          if (o.edge === c.edge && o.dir === c.dir && o.lane === c.lane) { if (o.s > c.s) g = o.s - c.s; }
          else if (c.nEdge && o.edge === c.nEdge && o.dir === c.nDir && o.lane === c.nLane && (c.committed || T < 40)) g = T + c.arc.len + (o.s - c.nStart);
        } else if (o.fEdge === c.edge && o.fDir === c.dir && o.fLane === c.lane) g = T + o.d;
      } else if (o.phase === 1) {
        if (o.fEdge === c.fEdge && o.fDir === c.fDir && o.fLane === c.fLane && o.node === c.node && o.d > c.d) g = o.d - c.d;
      } else if (o.edge === c.nEdge && o.dir === c.nDir && o.lane === c.nLane) g = T + (o.s - c.nStart);
      if (g < 0) continue;
      g -= c.halfL + o.halfL;
      if (g < gap) { gap = g; leadV = o.v; }
    }
    return gap;
  }

  let probeCar = null, probeFrom = -1, probeHit = 99;
  /** Is (ox, oz) within rad of the rest of probeCar's junction arc? Records the arc distance of the first blocked sample. */
  function probe(ox, oz, rad) {
    const c = probeCar, sm = c.samples;
    for (let j = 0; j < S; j++) {
      const along = j / (S - 1) * c.arc.len;
      if (along < probeFrom) continue;
      const dx = ox - sm[j * 2], dz = oz - sm[j * 2 + 1];
      if (dx * dx + dz * dz < rad * rad) { if (along < probeHit) probeHit = along; return; }
    }
  }

  /** Physics vehicles / characters in the way (every 3rd frame). */
  function sense(c) {
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const range = c.phase === 0 ? clamp(c.v * c.v / (2 * B) + 10, 12, 48) : 9;
    let gap = 99, ov = 0, isPlayer = false, isVeh = false;
    const nearArc = c.nEdge && (c.phase === 1 || c.sEnd - c.s < 32);
    probeCar = c; probeFrom = c.phase === 1 ? c.d + c.halfL * 0.5 : -1; probeHit = 99;
    const list = game.vehicles.list;
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      if (o === c.vehicle || o.mode === 'kinematic' || !o.position) continue;
      const rx = o.position.x - c.x, rz = o.position.z - c.z;
      if (rx > 60 || rx < -60 || rz > 60 || rz < -60) continue;
      const ol = o.def ? o.def.length * 0.5 : 2.3, ow = o.def ? o.def.width * 0.5 : 0.95;
      if (nearArc && o.mode !== 'parked') probe(o.position.x, o.position.z, (ol + ow) * 0.5 + c.halfW + 0.3);
      const ahead = rx * fx + rz * fz;
      if (ahead < 0.3 || ahead > range + 6) continue;
      const lat = -rx * fz + rz * fx;
      const of = o.forward, al = of ? Math.abs(of.x * fx + of.z * fz) : 1;
      const oAlong = ol * al + ow * (1 - al), oSide = ow * al + ol * (1 - al);
      if (Math.abs(lat) > c.halfW + oSide + (o.mode === 'parked' ? 0.1 : 0.35)) continue;
      const g = ahead - c.halfL - oAlong;
      if (g < gap) { gap = g; ov = o.velocity ? Math.max(0, o.velocity.x * fx + o.velocity.z * fz) : 0; isPlayer = !!o.isPlayerVehicle; isVeh = true; }
    }
    const chars = game.characters.list;
    if (Array.isArray(chars)) {
      const cr = Math.min(range, 26);
      for (let k = 0; k < chars.length; k++) {
        const o = chars[k];
        if (!o || !o.position || o.vehicle || o.alive === false) continue;
        const rx = o.position.x - c.x, rz = o.position.z - c.z;
        if (rx > 40 || rx < -40 || rz > 40 || rz < -40) continue;
        if (nearArc) probe(o.position.x, o.position.z, c.halfW + 0.9);
        const ahead = rx * fx + rz * fz;
        if (ahead < 0.3 || ahead > cr + 2) continue;
        const lat = -rx * fz + rz * fx;
        if (Math.abs(lat) > c.halfW + 0.7) continue;
        const g = ahead - c.halfL - 0.4;
        if (g < gap) { gap = g; ov = 0; isPlayer = o.kind === 'player'; isVeh = false; }
      }
    }
    c.obGap = gap; c.obV = ov; c.obPlayer = isPlayer; c.obVehicle = isVeh; c.arcBlock = probeHit;
  }

  function pose(c) {
    if (c.phase === 0) lanePoint(nav, c.edge, c.dir, c.lane, c.s, _p);
    else { _p.yaw = c.yaw; arcPoint(c.arc, clamp(c.d / c.arc.len, 0, 1), _p); }
    c.x = _p.x; c.z = _p.z; c.yaw = _p.yaw;
  }

  function stepCar(c, dt) {
    const onLane = c.phase === 0;
    const T = onLane ? c.sEnd - c.s : c.arc.len - c.d;
    let vt = (onLane ? c.edge.speedLimit : Math.min(c.arcV, c.edge.speedLimit)) * c.desire;
    if (!onLane && c.arcV < vt) vt = c.arcV;
    let hard = false;
    // leader
    const gap = leaderGap(c);
    if (gap < 900) {
      const g = gap - S0;
      const vs = Math.min(Math.sqrt(leadV * leadV + 2 * B * Math.max(0, g)), Math.max(0, g) / 0.9 + leadV);
      if (vs < vt) { vt = vs; if (g < c.v * c.v / (2 * 4.2) - leadV * leadV / (2 * 4.2)) hard = true; }
    }
    // foreign obstacle
    if (c.obGap < 90) {
      c.obGap -= Math.max(0, c.v - c.obV) * dt;
      const g = c.obGap - S0 - 0.6;
      const vs = Math.sqrt(c.obV * c.obV * 0.8 + 2 * B * Math.max(0, g));
      if (vs < vt) { vt = vs; if (g < c.v * c.v / (2 * 4.2)) hard = true; }
    }
    if (!onLane && c.arcBlock < 90) {
      const g = c.arcBlock - c.d - c.halfL - 2.4;
      const vs = Math.sqrt(2 * B * Math.max(0, g));
      if (vs < vt) { vt = vs; hard = hard || g < 2; }
    }
    // junction ahead
    let waitingAtLine = false;
    if (onLane) {
      if (c.nEdge) { const va = Math.sqrt(c.arcV * c.arcV + 2 * 1.7 * Math.max(0, T)); if (va < vt) vt = va; }
      if (!c.committed && !c.sink) {
        const need = c.v * c.v / (2 * B) + c.halfL + 2.5;
        if (T < need + 12) {
          const ok = c.hold <= 0 && canEnter(c, T);
          if (ok && T < need && vt > 1.2) c.committed = true;        // (not while crawling behind a queue: the light may turn)
          else if (!ok) {
            const D = T - c.halfL - 0.7;
            const vs = D > 0.05 ? Math.sqrt(2 * B * D) : 0;
            if (vs < vt) { vt = vs; if (D < c.v * c.v / (2 * 4.2)) hard = true; }
            waitingAtLine = D < 2.5;
          }
        }
      }
    }
    if (c.hold > 0) { c.hold -= dt; vt = 0; }
    // integrate
    if (vt > c.v) c.v = Math.min(vt, c.v + c.accel * dt);
    else c.v = Math.max(vt, c.v - (hard ? 9.5 : 4.4) * dt);
    if (c.v < 0.04 && vt < 0.04) c.v = 0;
    if (c.v < 0.3) { c.stillT += dt; if (waitingAtLine) c.waitT += dt; } else c.stillT = 0;
    if (c.v < 0.5 && c.obGap < 6 && !waitingAtLine) c.blockT += dt; else if (c.v > 2) c.blockT = 0;
    const adv = c.v * dt;
    if (onLane) {
      c.s += adv;
      if (c.s >= c.sEnd) {
        if (c.sink) { c.done = true; c.s = c.sEnd; c.v = Math.min(c.v, 8); }
        else if (!c.nEdge || !c.committed) { c.s = c.sEnd - 0.01; c.v = 0; if (!c.nEdge) pickNext(c); }
        else { c.phase = 1; c.d = c.s - c.sEnd; c.fEdge = c.edge; c.fDir = c.dir; c.fLane = c.lane; }
      }
    } else {
      c.d += adv;
      if (c.d >= c.arc.len) {
        const over = c.d - c.arc.len;
        c.edge = c.nEdge; c.dir = c.nDir; c.lane = c.nLane; c.s = c.nStart + over; c.phase = 0; c.arcBlock = 99;
        pickNext(c);
      }
    }
    pose(c);
    const veh = c.vehicle;
    veh.setKinematic(c.x, c.z, c.yaw, c.v);
    const L = veh.lights;
    if (L) L.indicators = c.nEdge && (c.phase === 1 || T < 38) && (c.nTurn === 'left' || c.nTurn === 'right') ? c.nTurn : null;
  }

  const rails = {
    cars,
    of: (vehicle) => byVehicle.get(vehicle) || null,

    add(vehicle, edge, dirSign, lane, s, speed, navRef) {
      nav = navRef || nav;
      const c = pool.pop() || makeCar();
      const def = vehicle.def || {};
      c.vehicle = vehicle; c.phase = 0; c.edge = edge; c.dir = dirSign; c.lane = Math.min(lane, edge.lanes - 1); c.s = s; c.v = speed;
      c.done = false; c.d = 0; c.fEdge = null; c.hold = 0;
      c.halfL = (def.length || 4.6) * 0.5; c.halfW = (def.width || 1.9) * 0.5;
      c.desire = 0.84 + game.rng.next() * 0.2; c.accel = 1.5 + 1.5 * (def.accel || 0.6);
      c.obGap = 99; c.obV = 0; c.obPlayer = false; c.obVehicle = false; c.arcBlock = 99; c.blockT = 0; c.stillT = 0;
      c.hornNext = 0; c.hornOff = 0; c.hornOn = false; c.heldT = 0;
      c.slot = slotN++ % SENSE_EVERY;
      pickNext(c);
      pose(c);
      cars.push(c); byVehicle.set(vehicle, c);
      return c;
    },

    remove(c) {
      const i = cars.indexOf(c);
      if (i < 0) return;
      cars.splice(i, 1);
      byVehicle.delete(c.vehicle);
      c.vehicle = null; c.edge = c.nEdge = c.fEdge = null;
      pool.push(c);
    },

    /** No rail car within `margin` metres of lane position s (spawn clearance). */
    laneFree(edge, dirSign, lane, s, margin) {
      for (let k = 0; k < cars.length; k++) {
        const o = cars[k];
        if (o.phase === 0 && o.edge === edge && o.dir === dirSign && o.lane === lane && Math.abs(o.s - s) < margin) return false;
        // cars about to arrive on this lane from the junction behind
        if (o.nEdge === edge && o.nDir === dirSign && o.nLane === lane && (o.phase === 1 || o.committed)) {
          const back = o.phase === 1 ? o.arc.len - o.d : o.sEnd - o.s + o.arc.len;
          if (s - o.nStart + back < margin + 6) return false;
        }
      }
      return true;
    },

    step(dt, navRef) {
      nav = navRef;
      frame++;
      for (let k = 0; k < cars.length; k++) {
        const c = cars[k];
        if (c.vehicle.mode !== 'kinematic') continue;       // knocked off the rail: traffic.js deals with it
        if ((frame + c.slot) % SENSE_EVERY === 0) sense(c);
        stepCar(c, dt);
      }
    },
  };
  return rails;
}
