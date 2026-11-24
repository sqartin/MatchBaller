// npcs — scripted / combat actors for missions, gangs, allies and police. See ARCHITECTURE.md ("npcs").
// Each Npc wraps one Character plus a combat inventory and runs a small staggered state machine (thinking at
// ~5 Hz, aiming / trigger work per frame only while engaged).
//
// Behaviours: idle · guard (hold a post, scan, engage hostiles seen inside `sight` / heard) · patrol (loop points) ·
// attack (close to firing distance, strafe, fire bursts, chase the last seen position) · follow (stay near a
// principal, ride along in its vehicle, fight whoever shoots at it) · flee · cower. goTo() is a temporary trip that
// returns to the previous standing behaviour on arrival.
//
// API beyond the contract
//   spawn(opts) extra options: sight (m, 40), leash (m a guard may leave its post, 25), hold (bool: never move in
//       combat), keepBody (bool: the corpse is not auto-removed after 45 s), seed.
//   Npc: inventory, accuracy (0..1, writable), behavior (current name), target (Character|null), tag, name,
//        position (live), busy (goTo / entering a vehicle in progress), stats { shots, hits }.
//        setBehavior(name, params): guard { position?, yaw?, sight?, leash?, hold? } · patrol { points, run? } ·
//        attack { target } · follow { target, distance? } · flee { from? } (entity or point).
//        onDeath(npc, info) is called once.
//   system: count (alive), stats { thinkMs }, npcOf(character) → Npc|null, alert(position, radius), dispose().
// Rules
//   Hostility comes from combat.isHostile (police vs player only while wanted); anybody who wounds an NPC or its
//   principal becomes its enemy unless on the same side (player + ally count as one side).
//   Accuracy drives three things: the cone (spreadMul = 1 + 5·(1 − a)²), a slow aim wander and how quickly the aim
//   point catches up with a moving target; reaction time and burst pauses shrink with it too.
//   NPCs aim at character.chest(). Seated NPCs do not shoot (no drive-by).
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { GROUPS } from '../core/config.js';
import { WEAPONS } from '../gameplay/combatWeapons.js';

const WALK = 1.6, RUN = 5.2;
const THINK = 0.2, THINK_COMBAT = 0.14;
const CORPSE_TIME = 45;
const HOSTILE = { gang: ['player', 'police', 'ally'], police: ['gang'], ally: ['gang'], player: ['gang'] };
const STANDING = { idle: 1, guard: 1, cower: 1, patrol: 1, follow: 1 };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _tc = new THREE.Vector3();
const _ray = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBody: null };
const _hn = new THREE.Vector3();
const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const ok = (s) => !!s && !s.isStub;

export function createNpcs(game) {
  const rng = game.rng && game.rng.fork ? game.rng.fork(9091) : new RNG(9091);
  const list = [];
  const byChar = new WeakMap();
  const offs = [];
  const stats = { thinkMs: 0 };

  const charOf = (e) => (e && e.character && e.character.position ? e.character : e);
  const friendly = (n, e) => !!e && (e.team === n.team || (n.team === 'ally' && e.team === 'player') || (n.team === 'player' && e.team === 'ally'));
  function hostileTo(n, ch) {
    if (!ch || ch === n.character) return false;
    if (ch === n.provoked) return true;
    const cb = game.combat;
    if (ok(cb) && cb.isHostile) return cb.isHostile(n.character, ch);
    const h = HOSTILE[n.team];
    return !!h && h.indexOf(ch.team) >= 0;
  }
  const valid = (e) => !!e && e.alive !== false && !!e.position;

  // ------------------------------------------------------------------ movement
  function blocked(n, dx, dz, len) {
    const ph = game.physics, p = n.character.position;
    if (!ok(ph)) return false;
    _a.set(p.x, p.y + 0.75, p.z); _b.set(p.x + dx * len, p.y + 0.75, p.z + dz * len);
    _ray.ignoreBody = n.character.body || null;
    const hit = ph.raycast(_a, _b, _ray);
    _ray.ignoreBody = null;
    if (!hit) return false;
    _hn.copy(hit.normal);
    const e = hit.entity;
    return !e || (!(n.nearDoor && e === n.vehicleGoal) && e !== n.target && !(n.target && e === n.target.vehicle));
  }

  /** Straight-line steering with obstacle probing. Returns the distance left. */
  function moveTo(n, x, z, speed, t) {
    const c = n.character, p = c.position;
    let dx = x - p.x, dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) { c.move(0, 0, 0); return d; }
    dx /= d; dz /= d;
    if (t >= n.probeAt) {
      n.probeAt = t + 0.24;
      if (t >= n.devUntil) n.dev = 0;
      if (blocked(n, dx, dz, Math.min(d, 1.5))) {
        // slide along the obstacle: tangent of the hit surface, same side until that way is blocked too
        let nx = _hn.x, nz = _hn.z;
        const nl = Math.hypot(nx, nz);
        if (nl < 0.3) { nx = -dx; nz = -dz; } else { nx /= nl; nz /= nl; }
        let tx = -nz * n.side, tz = nx * n.side;
        if (n.dev === 0 && tx * dx + tz * dz < -0.2 && !blocked(n, -tx, -tz, 1.5)) { n.side = -n.side; tx = -tx; tz = -tz; }
        else if (blocked(n, tx, tz, 1.5)) { n.side = -n.side; tx = -tx; tz = -tz; }
        n.devX = tx + nx * 0.18; n.devZ = tz + nz * 0.18;
        n.dev = 1; n.devUntil = t + 0.55;
      }
      // progress watchdog → walk-graph route for long detours
      if (n.lastD - d < speed * 0.05) n.stuck += 0.24; else n.stuck = Math.max(0, n.stuck - 0.24);
      n.lastD = d;
    }
    if (n.dev !== 0) { dx = n.devX; dz = n.devZ; }
    c.move(dx, dz, speed);
    return d;
  }

  function route(n, x, z) {
    const nav = ok(game.world) ? game.world.nav : null, p = n.character.position;
    n.path = null; n.pathI = 0;
    if (!nav || !nav.walkPath) return;
    const path = nav.walkPath(p, { x, z });
    if (path && path.length > 1) n.path = path;
  }

  /** Trip to (x, z) using the walk graph when far or stuck. Returns the distance left to the goal. */
  function travel(n, x, z, speed, t) {
    const p = n.character.position;
    const d = Math.hypot(x - p.x, z - p.z);
    if (n.path) {
      const w = n.path[n.pathI];
      if (!w || d < 14) n.path = null;
      else {
        if (moveTo(n, w.x, w.z, speed, t) < 1.6) n.pathI++;
        if (n.stuck > 4) { n.stuck = 0; n.pathI++; }
        return d;
      }
    }
    if (n.stuck > 2.5 && d > 12) { n.stuck = 0; route(n, x, z); }
    moveTo(n, x, z, speed, t);
    return d;
  }

  function stop(n) { n.character.move(0, 0, 0); }

  // ------------------------------------------------------------------ combat
  function acquire(n, tg, t) {
    if (n.target === tg) return;
    const c = n.character;
    n.target = tg; n.threat = null;
    n.seenT = t; n.los = false;
    n.reactAt = t + 0.35 + (1 - n.accuracy) * 0.9 + rng.next() * 0.25;
    n.burst = 0; n.pauseUntil = 0; n.strafeUntil = 0;
    const m = (1 - n.accuracy) * 1.6;
    (tg.chest ? tg.chest(n.aim) : n.aim.copy(tg.position).setY(tg.position.y + 1.2));
    n.aim.x += rng.range(-m, m); n.aim.y += rng.range(-m, m) * 0.5; n.aim.z += rng.range(-m, m);
    c.setPose(null);
    n.next = Math.min(n.next, t + 0.05);
  }
  function disengage(n) {
    const c = n.character;
    n.target = null; n.los = false;
    c.setAim(false); c.face(null); stop(n);
    if (n.behavior === 'attack') n.behavior = n.base === 'attack' ? 'guard' : n.base;
    n.path = null;
  }

  function newBurst(n, w) {
    n.burst = w.pellets > 1 ? 1 : w.auto ? rng.int(3, 6) : rng.int(1, 3);
  }

  /** Per frame while engaged: track the target, face it and work the trigger. */
  function aimAndFire(n, dt, t) {
    const c = n.character, tg = n.target, cb = game.combat;
    if (!valid(tg) || !c.alive || c.vehicle) return;
    if (tg.chest) tg.chest(_tc); else _tc.copy(tg.position).setY(tg.position.y + 1.2);
    const k = 1 - Math.exp(-(2 + 14 * n.accuracy) * dt);
    n.aim.x += (_tc.x - n.aim.x) * k; n.aim.y += (_tc.y - n.aim.y) * k; n.aim.z += (_tc.z - n.aim.z) * k;
    const p = c.position;
    c.muzzle(_o);
    const mx = _o.x - p.x, mz = _o.z - p.z;
    if (!(mx * mx + mz * mz < 2.2) || !(_o.y > p.y + 0.5 && _o.y < p.y + 2.2)) _o.set(p.x, p.y + 1.4, p.z);
    let dx = n.aim.x - _o.x, dy = n.aim.y - _o.y, dz = n.aim.z - _o.z;
    const flat = Math.hypot(n.aim.x - p.x, n.aim.z - p.z);
    const yaw = Math.atan2(n.aim.x - p.x, n.aim.z - p.z);
    c.face(yaw);
    c.setAim(true, Math.atan2(n.aim.y - (p.y + 1.4), flat || 1));
    if (!n.los || t < n.reactAt || t < n.pauseUntil || !ok(cb)) return;
    const inv = n.inventory, w = inv ? WEAPONS[inv.current] : null;
    if (!w) return;
    if (w.melee) { if (flat < 1.35) cb.melee(c); return; }
    if (flat > w.range * 0.9 || flat < 0.3) return;
    // slow aim wander (accuracy) on top of the weapon cone
    const amp = (1 - n.accuracy) * 0.045 * flat;
    const sx = Math.sin(t * 1.7 + n.phase) * amp, sy = Math.sin(t * 2.3 + n.phase * 2) * amp * 0.5;
    dx += Math.cos(yaw) * sx; dz += -Math.sin(yaw) * sx; dy += sy;
    _d.set(dx, dy, dz);
    n.fireOpts.spreadMul = 1 + 5 * (1 - n.accuracy) * (1 - n.accuracy);
    if (cb.fire(c, _o, _d, n.fireOpts)) {
      n.stats.shots++;
      if (--n.burst <= 0) {
        newBurst(n, w);
        n.pauseUntil = t + (0.45 + rng.next() * 0.6) * (1.5 - n.accuracy);
      } else if (!w.auto) n.pauseUntil = t + 0.2 + rng.next() * 0.25 * (1.5 - n.accuracy);
    }
  }

  /** Think step while a target is set. */
  function engage(n, t) {
    const c = n.character, tg = n.target, p = c.position;
    if (!valid(tg) || friendly(n, tg) && tg !== n.provoked) { disengage(n); return; }
    const tp = tg.position;
    const dx = tp.x - p.x, dz = tp.z - p.z, d = Math.hypot(dx, dz);
    if (d > 130) { disengage(n); return; }
    // line of sight (eyes → chest), vehicles the target sits in do not block
    const ph = game.physics;
    let los = true;
    if (ok(ph)) {
      _a.set(p.x, p.y + 1.55, p.z); _b.set(tp.x, tp.y + 1.15, tp.z);
      _ray.ignoreBody = c.body || null;
      const hit = ph.raycast(_a, _b, _ray);
      _ray.ignoreBody = null;
      los = !hit || hit.entity === tg || (tg.vehicle && hit.entity === tg.vehicle) || hit.distance > d - 0.7;
    }
    n.los = los;
    if (los) { n.seenT = t; n.lx = tp.x; n.lz = tp.z; }
    else if (t - n.seenT > 14 && n.base !== 'attack') { disengage(n); return; }
    if (n.burst <= 0) { const w0 = n.inventory && WEAPONS[n.inventory.current]; if (w0) newBurst(n, w0); }

    const w = n.inventory ? WEAPONS[n.inventory.current] : WEAPONS.fist;
    const melee = !w || w.melee;
    const pref = melee ? 1.0 : Math.max(6, Math.min(22, w.range * 0.35));
    const ux = d > 1e-3 ? dx / d : 0, uz = d > 1e-3 ? dz / d : 0;
    if (n.hold) { stop(n); return; }
    let leashed = false;
    if (n.base === 'guard' && n.leash > 0) leashed = Math.hypot(p.x - n.post.x, p.z - n.post.z) > n.leash;
    if (n.base === 'follow' && valid(n.principal)) leashed = Math.hypot(p.x - n.principal.position.x, p.z - n.principal.position.z) > 30;
    if (!los) {
      if (leashed) stop(n); else travel(n, d < 8 ? tp.x : n.lx, d < 8 ? tp.z : n.lz, RUN, t);
    } else if (d > pref * 1.2 && !leashed) {
      moveTo(n, tp.x, tp.z, melee || d > pref * 1.8 ? RUN : RUN * 0.7, t);
    } else if (!melee && d < pref * 0.45) {
      if (blocked(n, -ux, -uz, 1.4)) stop(n); else c.move(-ux, -uz, WALK * 1.4);
    } else if (melee) {
      stop(n);
    } else {
      if (t > n.strafeUntil) {
        n.strafeDir = rng.chance(0.3) ? 0 : rng.sign();
        n.strafeUntil = t + rng.range(0.7, 1.8);
      }
      if (n.strafeDir !== 0) {
        const sx = -uz * n.strafeDir, sz = ux * n.strafeDir;
        if (blocked(n, sx, sz, 1.3)) { n.strafeDir = -n.strafeDir; stop(n); } else c.move(sx, sz, WALK * 1.15);
      } else stop(n);
    }
  }

  /** Look for hostiles (guards, patrols, followers). One line-of-sight ray at most. */
  function scan(n, t) {
    const c = n.character, p = c.position, chars = game.characters;
    if (valid(n.threat) && !friendly(n, n.threat)) { n.provoked = n.provoked || n.threat; acquire(n, n.threat, t); return true; }
    n.threat = null;
    if (!ok(chars) || n.behavior === 'idle' || n.behavior === 'cower' || n.behavior === 'flee') return false;
    const alerted = t < n.alertUntil;
    const sight = n.sight * (alerted ? 1.4 : 1), s2 = sight * sight;
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    let best = null, bd = s2;
    const l = chars.list;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === c || !ch.alive || !hostileTo(n, ch)) continue;
      const dx = ch.position.x - p.x, dz = ch.position.z - p.z, d2 = dx * dx + dz * dz;
      if (d2 >= bd) continue;
      if (n.behavior === 'follow') {
        // allies stay calm until somebody is actually fighting
        const o = byChar.get(ch);
        if (ch !== n.provoked && !(o && o.target) && d2 > 64) continue;
      }
      if (!alerted && d2 > 81 && dx * fx + dz * fz < 0.3 * Math.sqrt(d2)) continue;
      best = ch; bd = d2;
    }
    if (!best) return false;
    const ph = game.physics;
    if (ok(ph)) {
      _a.set(p.x, p.y + 1.55, p.z); _b.set(best.position.x, best.position.y + 1.15, best.position.z);
      _ray.ignoreBody = c.body || null;
      const hit = ph.raycast(_a, _b, _ray);
      _ray.ignoreBody = null;
      if (hit && hit.entity !== best && !(best.vehicle && hit.entity === best.vehicle) && hit.distance < Math.sqrt(bd) - 0.7) return false;
    }
    acquire(n, best, t);
    return true;
  }

  // ------------------------------------------------------------------ vehicles
  function freeSeat(v) {
    const count = num(v.seatCount, (v.def && v.def.seats) || 2);
    for (let s = 1; s < count; s++) {
      let taken = false;
      const occ = v.occupants || [];
      for (let i = 0; i < occ.length; i++) if (occ[i] && occ[i].seat === s) { taken = true; break; }
      if (!taken) return s;
    }
    return -1;
  }
  function boarding(n, t) {
    const c = n.character, v = n.vehicleGoal;
    if (!v || v.alive === false || !v.position) { n.vehicleGoal = null; return; }
    const seat = n.seatGoal >= 0 ? n.seatGoal : freeSeat(v);
    if (seat < 0) { n.vehicleGoal = null; stop(n); return; }
    if (typeof v.doorPosition === 'function') v.doorPosition(seat % 2 === 0 ? 'left' : 'right', _o); else _o.copy(v.position);
    n.nearDoor = Math.hypot(_o.x - c.position.x, _o.z - c.position.z) < 2.4;
    const tx = _o.x, tz = _o.z;
    const d = moveTo(n, tx, tz, RUN, t);
    n.nearDoor = false;
    const vs = v.velocity ? Math.hypot(v.velocity.x, v.velocity.z) : 0;
    if (d < 1.3 + vs * 0.3 || (t - n.boardT > 9 && d < 8)) {
      stop(n);
      n.vehicleGoal = null;
      if (c.enterVehicle(v, seat) !== false && c.vehicle) {
        c.setAim(false); c.face(null);
        if (n.inventory && n.inventory.setHolstered) n.inventory.setHolstered(true);
      }
    }
  }
  function leaveVehicle(n) {
    const c = n.character;
    n.vehicleGoal = null;
    if (!c.vehicle) return false;
    const side = c.seat % 2 === 0 ? 'left' : 'right';
    c.exitVehicle(side);
    if (n.inventory && n.inventory.setHolstered) n.inventory.setHolstered(false);
    n.riding = false;
    return true;
  }

  // ------------------------------------------------------------------ behaviours
  function think(n, t) {
    const c = n.character, p = c.position;
    n.next = t + (n.target ? THINK_COMBAT : THINK) * (0.9 + rng.next() * 0.2);
    const st = c.state;
    if (st === 'ragdoll') return;
    if (c.vehicle) {
      if (n.behavior === 'follow' && n.riding) {
        const pr = n.principal;
        if (!valid(pr) || !pr.vehicle || pr.vehicle !== c.vehicle) leaveVehicle(n);
      }
      return;
    }
    if (n.vehicleGoal) { boarding(n, t); return; }

    if (n.behavior === 'flee') {
      const f = n.fleeFrom && n.fleeFrom.position ? n.fleeFrom.position : n.fleeFrom;
      if (!f) { stop(n); return; }
      let dx = p.x - f.x, dz = p.z - f.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d > 70) { stop(n); return; }
      dx /= d; dz /= d;
      moveTo(n, p.x + dx * 6, p.z + dz * 6, RUN, t);
      return;
    }
    if (n.behavior === 'cower') { stop(n); return; }

    if (n.behavior === 'goto') {
      const dest = n.dest, d = travel(n, dest.x, dest.z, n.run ? RUN : WALK, t);
      if (d < (n.run ? 1.1 : 0.6)) {
        stop(n);
        n.behavior = n.after; n.path = null;
        if (n.behavior === 'guard') { n.post.x = p.x; n.post.z = p.z; n.post.yaw = c.yaw; }
        const fn = n.onArrive; n.onArrive = null;
        if (typeof fn === 'function') { try { fn(n); } catch (err) { game._report && game._report('npcs', 'onArrive', err); } }
      }
      return;
    }

    if (n.target) { engage(n, t); return; }
    if (scan(n, t)) return;

    switch (n.behavior) {
      case 'attack':                                   // explicit target is gone: keep watch
        n.behavior = n.base === 'attack' ? 'guard' : n.base;
        break;
      case 'guard': {
        const d = Math.hypot(n.post.x - p.x, n.post.z - p.z);
        if (d > 1.2) { c.face(null); travel(n, n.post.x, n.post.z, d > 12 ? RUN : WALK, t); }
        else {
          stop(n);
          c.face(t < n.alertUntil ? n.alertYaw : n.post.yaw + Math.sin(t * 0.45 + n.phase) * 0.85);
        }
        break;
      }
      case 'patrol': {
        const pts = n.points;
        if (!pts || !pts.length) { stop(n); break; }
        if (t < n.waitUntil) { stop(n); if (t < n.alertUntil) c.face(n.alertYaw); break; }
        c.face(null);
        const w = pts[n.pointI % pts.length];
        if (travel(n, w.x, w.z, n.run ? RUN : WALK, t) < 0.8) { n.pointI = (n.pointI + 1) % pts.length; n.waitUntil = t + rng.range(1.2, 3); }
        break;
      }
      case 'follow': {
        const pr = n.principal;
        if (!valid(pr)) { stop(n); break; }
        if (pr.vehicle && pr.vehicle.alive !== false) {
          if (freeSeat(pr.vehicle) >= 0) { n.vehicleGoal = pr.vehicle; n.seatGoal = -1; n.boardT = t; n.riding = true; boarding(n, t); break; }
        }
        const pp = pr.position, d = Math.hypot(pp.x - p.x, pp.z - p.z);
        c.face(null);
        if (d > n.followDist * 1.5 || (n.moving && d > n.followDist)) {
          n.moving = true;
          travel(n, pp.x, pp.z, d > n.followDist + 5 ? RUN : WALK * 1.25, t);
        } else { n.moving = false; stop(n); }
        break;
      }
      default: stop(n); break;
    }
  }

  // ------------------------------------------------------------------ Npc
  function makeNpc(c, o) {
    const cb = game.combat;
    const n = {
      character: c, team: c.team, tag: o.tag || null, name: c.name,
      accuracy: Math.max(0, Math.min(1, num(o.accuracy, 0.5))),
      inventory: null, behavior: 'idle', base: 'idle', target: null, onDeath: null,
      stats: { shots: 0, hits: 0 },
      // internals
      threat: null, provoked: null, principal: null, followDist: 3.5, moving: false, riding: false,
      post: { x: c.position.x, z: c.position.z, yaw: c.yaw }, sight: num(o.sight, 40), leash: num(o.leash, 25), hold: !!o.hold,
      keepBody: !!o.keepBody, points: null, pointI: 0, waitUntil: 0, run: false,
      dest: { x: 0, z: 0 }, after: 'idle', onArrive: null, path: null, pathI: 0,
      vehicleGoal: null, nearDoor: false, seatGoal: -1, boardT: 0, fleeFrom: null,
      next: 0, probeAt: 0, dev: 0, devX: 0, devZ: 0, devUntil: 0, side: rng.sign(), stuck: 0, lastD: Infinity,
      los: false, seenT: 0, lx: 0, lz: 0, reactAt: 0, burst: 0, pauseUntil: 0, strafeDir: 0, strafeUntil: 0,
      aim: new THREE.Vector3(), phase: rng.range(0, 6.28), alertUntil: 0, alertYaw: 0, deadAt: -1, removed: false,
      fireOpts: { inventory: null, spreadMul: 1 },

      get alive() { return !n.removed && c.alive; },
      get position() { return c.position; },
      get busy() { return n.behavior === 'goto' || !!n.vehicleGoal; },

      setBehavior(name, params) {
        const q = params || {};
        if (n.removed) return n;
        c.setPose(null);
        if (n.target && name !== 'attack') disengage(n);
        n.path = null; n.stuck = 0; n.vehicleGoal = null; n.onArrive = null;
        switch (name) {
          case 'guard':
            if (q.position) { n.post.x = num(q.position.x, c.position.x); n.post.z = num(q.position.z, c.position.z); } else { n.post.x = c.position.x; n.post.z = c.position.z; }
            n.post.yaw = num(q.yaw, c.yaw);
            if (q.sight > 0) n.sight = q.sight;
            if (q.leash >= 0) n.leash = q.leash;
            if (q.hold !== undefined) n.hold = !!q.hold;
            break;
          case 'patrol':
            n.points = [];
            if (Array.isArray(q.points)) for (const w of q.points) n.points.push(Array.isArray(w) ? { x: num(w[0]), z: num(w[w.length - 1]) } : { x: num(w.x), z: num(w.z) });
            n.pointI = 0; n.waitUntil = 0; n.run = !!q.run;
            break;
          case 'attack': {
            const tg = charOf(q.target);
            if (valid(tg)) { n.provoked = tg; acquire(n, tg, game.time.elapsed); }
            if (n.base === 'idle' || n.base === 'cower' || n.base === 'flee') n.base = 'guard';
            n.post.x = c.position.x; n.post.z = c.position.z;
            n.behavior = 'attack';
            return n;
          }
          case 'follow':
            n.principal = q.target || (ok(game.player) ? game.player : null);
            n.followDist = Math.max(1.5, num(q.distance, 3.5));
            break;
          case 'flee':
            n.fleeFrom = q.from || n.fleeFrom || n.provoked || (ok(game.player) ? game.player : null);
            c.setAim(false); c.face(null);
            break;
          case 'cower':
            c.setAim(false); c.face(null); stop(n); c.setPose('cower');
            break;
          case 'idle': stop(n); c.face(null); break;
          default: return n;
        }
        n.behavior = name; n.base = name;
        n.next = 0;
        return n;
      },
      attack(target) { return n.setBehavior('attack', { target }); },
      follow(target, distance) { return n.setBehavior('follow', { target, distance }); },
      patrol(points) { return n.setBehavior('patrol', { points }); },
      goTo(point, opts) {
        if (n.removed || !point) return n;
        const q = opts || {};
        if (c.vehicle) leaveVehicle(n);
        if (n.target) disengage(n);
        c.setPose(null); c.face(null);
        n.dest.x = num(Array.isArray(point) ? point[0] : point.x); n.dest.z = num(Array.isArray(point) ? point[point.length - 1] : point.z);
        n.run = !!q.run; n.onArrive = q.onArrive || null;
        if (n.behavior !== 'goto') n.after = STANDING[n.base] && n.base !== 'patrol' && n.base !== 'follow' ? n.base : 'idle';
        if (n.after === 'cower') n.after = 'idle';
        n.behavior = 'goto'; n.vehicleGoal = null; n.stuck = 0; n.lastD = Infinity; n.path = null;
        if (Math.hypot(n.dest.x - c.position.x, n.dest.z - c.position.z) > 45) route(n, n.dest.x, n.dest.z);
        n.next = 0;
        return n;
      },
      enterVehicle(vehicle, seat) {
        if (n.removed || !vehicle || vehicle.isStub || !c.alive) return false;
        if (c.vehicle === vehicle) return true;
        if (c.vehicle) leaveVehicle(n);
        if (n.target) disengage(n);
        c.setPose(null);
        n.vehicleGoal = vehicle; n.seatGoal = seat >= 0 ? seat | 0 : -1; n.boardT = game.time.elapsed; n.riding = false;
        n.next = 0;
        return true;
      },
      exitVehicle() { return leaveVehicle(n); },
      remove() {
        if (n.removed) return;
        n.removed = true;
        const i = list.indexOf(n);
        if (i >= 0) list.splice(i, 1);
        byChar.delete(c);
        if (n.inventory && n.inventory.dispose) { try { n.inventory.dispose(); } catch (err) { /* already gone */ } }
        if (ok(game.characters)) game.characters.remove(c);
      },
    };
    if (ok(cb) && cb.createInventory) {
      const inv = cb.createInventory(c);
      const w = o.weapon && WEAPONS[o.weapon] ? o.weapon : 'fist';
      if (w !== 'fist') { inv.give(w, WEAPONS[w].mag * 4); inv.infiniteReserve = true; inv.select(w); }
      n.inventory = inv; n.fireOpts.inventory = inv;
    }
    return n;
  }

  function onDied(e) {
    const n = e && byChar.get(e.character);
    if (!n || n.deadAt >= 0) return;
    n.deadAt = game.time.elapsed;
    n.target = null; n.vehicleGoal = null;
    const fn = n.onDeath;
    if (typeof fn === 'function') { try { fn(n, e.info || null); } catch (err) { game._report && game._report('npcs', 'onDeath', err); } }
  }

  function alert(position, radius, owner) {
    const t = game.time.elapsed, r2 = radius * radius;
    const src = charOf(owner);
    for (let i = 0; i < list.length; i++) {
      const n = list[i], c = n.character;
      if (!c.alive || c === src || n.behavior === 'idle' || n.behavior === 'cower' || n.behavior === 'goto' || n.behavior === 'flee') continue;
      const dx = position.x - c.position.x, dz = position.z - c.position.z;
      if (dx * dx + dz * dz > r2) continue;
      if (src && friendly(n, src)) continue;
      if (src && !n.target && hostileTo(n, src) && src.alive !== false) n.threat = src;
      n.alertUntil = t + 6; n.alertYaw = Math.atan2(dx, dz);
    }
  }

  const sys = {
    name: 'npcs',
    list, stats,
    get count() { let k = 0; for (let i = 0; i < list.length; i++) if (list[i].character.alive) k++; return k; },
    npcOf(character) { return byChar.get(character) || null; },
    alert(position, radius) { if (position) alert(position, num(radius, 30), null); },

    spawn(o = {}) {
      const chars = game.characters;
      if (!ok(chars)) return null;
      const team = o.team || 'gang';
      const pos = o.position || [0, 0, 0];
      const c = chars.create({
        preset: o.preset || 'civilian', seed: o.seed, name: o.name, team, position: pos, yaw: num(o.yaw),
        health: o.health, kind: team === 'police' ? 'cop' : 'npc', physics: true,
      });
      if (!c) return null;
      const n = makeNpc(c, o);
      byChar.set(c, n);
      list.push(n);
      n.next = game.time.elapsed + rng.next() * THINK;
      const b = o.behavior || 'idle';
      if (b !== 'idle') n.setBehavior(b, o.params || o);
      n.next = game.time.elapsed + rng.next() * THINK;
      return n;
    },
    clear(tag) {
      for (let i = list.length - 1; i >= 0; i--) if (tag === undefined || tag === null || list[i].tag === tag) list[i].remove();
    },

    init() {
      const ev = game.events;
      offs.push(ev.on('character:died', onDied));
      offs.push(ev.on('combat:shot', (e) => { if (e && e.position) alert(e.position, num(e.noise, 45) || 45, e.owner); }));
      offs.push(ev.on('combat:hit', (e) => { const n = e && byChar.get(e.owner); if (n && e.target && e.target.kind !== 'vehicle' && e.target.kind !== 'prop') n.stats.hits++; }));
      offs.push(ev.on('character:damaged', (e) => {
        if (!e || !e.character || !e.info) return;
        const src = charOf(e.info.source), v = e.character;
        if (!valid(src) || src === v || src.kind === 'vehicle') return;
        const n = byChar.get(v);
        if (n && v.alive && !friendly(n, src)) {
          n.provoked = src; n.fleeFrom = src;
          const armed = n.inventory && n.inventory.current !== 'fist';
          if (n.behavior === 'idle' && armed) n.base = n.behavior = 'guard';
          if (n.behavior !== 'cower' && n.behavior !== 'flee' && n.behavior !== 'goto' && n.behavior !== 'idle') {
            if (!n.target || !n.los) { n.target = null; n.threat = src; n.next = 0; }
          }
        }
        // bodyguards: whoever wounds the principal becomes the enemy
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          if (f.base !== 'follow' || !f.principal || f.target || f === n) continue;
          if (charOf(f.principal) === v && !friendly(f, src)) { f.provoked = src; f.threat = src; }
        }
      }));
      offs.push(ev.on('character:removed', (e) => { const n = e && byChar.get(e.character); if (n && !n.removed) { n.removed = true; const i = list.indexOf(n); if (i >= 0) list.splice(i, 1); } }));
      offs.push(ev.on('vehicle:despawned', (e) => { if (!e) return; for (let i = 0; i < list.length; i++) if (list[i].vehicleGoal === e.vehicle) list[i].vehicleGoal = null; }));
    },

    update(dt) {
      if (!(dt > 0)) return;
      const t0 = now(), t = game.time.elapsed;
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i], c = n.character;
        if (!c.alive) {
          if (n.deadAt < 0) onDied({ character: c, info: null });
          if (!n.keepBody && t > n.deadAt + CORPSE_TIME) n.remove();
          continue;
        }
        if (t >= n.next) think(n, t);
        if (n.target) aimAndFire(n, dt, t);
      }
      stats.thinkMs += (now() - t0 - stats.thinkMs) * 0.05;
    },

    dispose() {
      for (const off of offs) { if (typeof off === 'function') off(); }
      offs.length = 0;
      sys.clear();
    },
  };
  return sys;
}
