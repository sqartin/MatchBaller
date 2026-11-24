// peds — ambient pedestrians around the player. See ARCHITECTURE.md ("peds").
// A budget of game.quality.pedsMax × density civilians lives on the pedestrian graph (world.nav walk nodes / edges)
// inside a ring around the player: spawned out of view, recycled (the Character objects are pooled) beyond it.
// They stroll with individual pace and a keep-right offset, pause (phone, looking around), chat in small groups,
// wait at zebra crossings (signals + approaching cars), steer around each other and the player, dodge fast
// vehicles, flee / cower from gunfire, explosions and hit-and-runs. Far ones run without physics bodies.
//
// API beyond the contract
//   count                     living pedestrians right now;  target → current budget
//   stats { live, corpses, parked, spawned, recycled, thinkMs }
//   stateOf(character) → 'walk'|'pause'|'talk'|'wait'|'flee'|'cower'|'dodge'|'down'|'dead'|null     (debug / tests)
//   onCrossing(character) → bool    currently walking a zebra crossing;  edgeOf(character) → walk edge|null
//   panic(position, radius, seconds = 10)   everybody inside flees from the point (a few cower instead)
//   clearArea(position, radius)     removes them and keeps the area free of new spawns for 6 s
//   dispose()
// Notes
//   Bodies: only pedestrians within ~26 m of the player (60 m while the player is shooting / aiming) or next to a
//   moving vehicle carry a physics body, so distant ones cannot be shot or run over — they are out of gameplay reach.
//   Body-less pedestrians are lifted (visual only) onto world.surfaceY, because the characters module grounds them on
//   world.heightAt, which is the road level under raised sidewalks.
//   Explosions are detected through 'vehicle:destroyed' and explosion damage (combat.explode emits no event).
import * as THREE from 'three';
import { RNG } from '../core/rng.js';

const WALK = 1.6, RUN = 5.2;
const SPAWN_MIN = 38, SPAWN_MAX = 84, VISIBLE_MIN = 58, DESPAWN = 104, FAR = 72;
const PHYS_R = 26, PHYS_R_COMBAT = 60;
const MAX_CORPSES = 5, CORPSE_TIME = 26, MAX_PARKED = 4;
const S_WALK = 0, S_PAUSE = 1, S_TALK = 2, S_WAIT = 3, S_FLEE = 4, S_COWER = 5, S_DODGE = 6, S_DOWN = 7, S_DEAD = 8, S_PARKED = 9;
const STATE_NAMES = ['walk', 'pause', 'talk', 'wait', 'flee', 'cower', 'dodge', 'down', 'dead', null];
const PRESETS = ['civilian', 'tourist', 'worker'];
const MIX = {
  kordon: [0.45, 0.5, 0.05], liman: [0.25, 0.05, 0.7], sanayi: [0.3, 0, 0.7], merkez: [0.75, 0.15, 0.1],
  eski_carsi: [0.55, 0.35, 0.1], yamaclar: [0.8, 0.12, 0.08], default: [0.7, 0.15, 0.15],
};

const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _pt = new THREE.Vector3();
const _focus = { x: 0, z: 0 };
const _au = { position: null, volume: 1, pitch: 1 };
const _thr = { nx: 0, nz: 0, speed: 0, x: 0, z: 0, near: false };
const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);

function segDist2(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t - px, z = az + dz * t - pz;
  return x * x + z * z;
}

export function createPeds(game) {
  const rng = game.rng && game.rng.fork ? game.rng.fork(7717) : new RNG(7717);
  const peds = [];            // every record (active + parked)
  const list = [];            // active Characters (contract)
  const offs = [];
  const stats = { live: 0, corpses: 0, parked: 0, spawned: 0, recycled: 0, thinkMs: 0 };
  let px = 0, pz = 0, lastPx = NaN, lastPz = NaN;
  let nextSpawn = 0, fillUntil = -1, lastScream = -10, lastBlast = -10, combatUntil = -1, trimAt = 0;
  const zone = { x: 0, z: 0, r2: 0, until: -1 };

  const ok = (s) => !!s && !s.isStub;
  const navOf = () => { const w = game.world; return ok(w) && w.nav && w.nav.walkNodes ? w.nav : null; };
  const stateOfRec = (p) => p.state;

  // ------------------------------------------------------------------ records
  function record(c) {
    const p = {
      c, state: S_PARKED, from: -1, to: -1, edge: null, tx: 0, tz: 0, lat: 0.4, pace: WALK, run: RUN,
      until: 0, next: 0, last: 0, farT: 0, phys: false, physHold: 0, nerve: 0.3, dodgeAt: 0, frozen: false,
      hx: 0, hz: 0, ax: 0, az: 0, ux: 0, uz: 0, len: 0, lookT: 0, look: false, waitT: 0, stuck: 0, stuckN: 0, lastD: 0, vis: false,
    };
    peds.push(p);
    return p;
  }
  function recOf(c) { for (let i = 0; i < peds.length; i++) if (peds[i].c === c) return peds[i]; return null; }
  function unlist(c) { const i = list.indexOf(c); if (i >= 0) list.splice(i, 1); }
  function resetChar(c) { c.move(0, 0, 0); c.setPose(null); c.face(null); if (c.lookAt) c.lookAt(null); }

  function park(p) {
    const c = p.c;
    unlist(c);
    stats.recycled++;
    let parked = 0;
    for (let i = 0; i < peds.length; i++) if (peds[i].state === S_PARKED) parked++;
    if (parked >= MAX_PARKED || !c.alive) { destroy(p); return; }
    resetChar(c);
    if (p.phys) { c.setPhysics(false); p.phys = false; }
    c.setVisible(false);
    p.state = S_PARKED;
  }
  function destroy(p) {
    const i = peds.indexOf(p);
    if (i >= 0) peds.splice(i, 1);
    unlist(p.c);
    const chars = game.characters;
    if (ok(chars)) chars.remove(p.c);
  }

  // ------------------------------------------------------------------ graph walking
  function setTarget(p, nav) {
    const A = nav.walkNodes[p.from], B = nav.walkNodes[p.to];
    if (!B) return;
    let lat = 0, rx = 0, rz = 0;
    if (A && p.edge) {
      const dx = B.x - A.x, dz = B.z - A.z, l = Math.hypot(dx, dz) || 1;
      rx = -dz / l; rz = dx / l;                                   // right-hand side of the travel direction
      const room = num(p.edge.width, 2) * 0.5 - 0.45;
      lat = Math.max(0, Math.min(p.lat, p.edge.kind === 'crossing' ? 0.25 : room));
    }
    p.tx = B.x + rx * lat; p.tz = B.z + rz * lat;
    // offset centre line to follow (narrow sidewalks: never cut across the kerb towards the far end)
    p.len = 0;
    if (A && p.edge) {
      p.ax = A.x + rx * lat; p.az = A.z + rz * lat;
      p.len = Math.hypot(p.tx - p.ax, p.tz - p.az);
      if (p.len > 0.01) { p.ux = (p.tx - p.ax) / p.len; p.uz = (p.tz - p.az) / p.len; } else p.len = 0;
    }
    p.lastD = Infinity; p.stuck = 0;
  }

  function canCross(p, nav, t) {
    const e = p.edge, A = nav.walkNodes[p.from];
    const mx = (e.ax + e.bx) * 0.5, mz = (e.az + e.bz) * 0.5;
    let clear = true;
    const vs = game.vehicles;
    if (ok(vs) && vs.list) {
      for (let i = 0; i < vs.list.length; i++) {
        const v = vs.list[i], vel = v.velocity;
        if (!vel) continue;
        const s2 = vel.x * vel.x + vel.z * vel.z;
        if (s2 < 9) continue;
        const dx = mx - v.position.x, dz = mz - v.position.z, d2 = dx * dx + dz * dz;
        const reach = 8 + Math.sqrt(s2) * 1.6;
        if (d2 < reach * reach && dx * vel.x + dz * vel.z > 0) { clear = false; break; }
      }
    }
    const waited = t - p.waitT;
    const signalled = A && A.road >= 0 && e.road >= 0 && nav.signalOf && nav.signalOf(A.road);
    if (signalled) {
      const red = nav.signalState(A.road, e.road, t) === 'red';   // traffic over the crossed arm is held
      return red && (clear || waited > 4);
    }
    return clear;
  }

  function begin(p, nav, e, other, t) {
    p.from = p.to; p.to = other; p.edge = e;
    setTarget(p, nav);
    if (e.kind === 'crossing' && p.state !== S_FLEE) {
      p.waitT = t;
      if (!canCross(p, nav, t)) {
        p.state = S_WAIT;
        p.c.move(0, 0, 0);
        p.c.face(Math.atan2(p.tx - p.c.position.x, p.tz - p.c.position.z));
      }
    }
  }

  /** Next edge at the node just reached. Fleeing: the one leading away from the threat; else weighted random. */
  function arrive(p, nav, t, noCrossing) {
    const node = nav.walkNodes[p.to];
    if (!node || !node.edges.length) { park(p); return; }
    const flee = p.state === S_FLEE;
    const pos = p.c.position;
    let best = null, bestOther = -1, bestW = -Infinity, back = null;
    for (let i = 0; i < node.edges.length; i++) {
      const e = nav.walkEdges[node.edges[i]], o = e.a === node.id ? e.b : e.a;
      if (o === p.from) { back = e; if (!flee) continue; }
      if (noCrossing && e.kind === 'crossing') continue;
      const O = nav.walkNodes[o];
      let w;
      if (flee) {
        const dx = O.x - node.x, dz = O.z - node.z, l = Math.hypot(dx, dz) || 1;
        const ax = pos.x - p.hx, az = pos.z - p.hz, al = Math.hypot(ax, az) || 1;
        w = (dx * ax + dz * az) / (l * al) + rng.next() * 0.3;
      } else {
        w = rng.next() * (e.kind === 'crossing' ? 0.55 : e.kind === 'sidewalk' ? 1 : 1.25);
        if (game.world.isWater && game.world.isWater(O.x, O.z)) w = -1;
      }
      if (w > bestW) { bestW = w; best = e; bestOther = o; }
    }
    if (!best) { if (!back) { park(p); return; } best = back; bestOther = p.from; }
    if (!flee && !noCrossing && rng.chance(0.1)) pause(p, t, rng.range(2, 7));
    begin(p, nav, best, bestOther, t);
  }

  function pause(p, t, seconds) {
    const c = p.c;
    p.state = S_PAUSE; p.until = t + seconds;
    c.move(0, 0, 0);
    const r = rng.next();
    p.look = r > 0.45;
    p.lookT = t + rng.range(0.6, 1.6);
    c.setPose(r < 0.45 ? 'phone' : null);
  }
  function resume(p) {
    resetChar(p.c);
    p.state = S_WALK; p.lastD = Infinity; p.stuck = 0;
  }

  function steer(p, nav, t, speed, dtT, near) {
    const c = p.c, pos = c.position;
    let dx = p.tx - pos.x, dz = p.tz - pos.z;
    const d = Math.hypot(dx, dz);
    if (d < Math.max(0.45, speed * dtT * 0.7 + 0.2)) { arrive(p, nav, t, false); return; }
    if (p.len > 0 && d > 2.5) {
      const along = Math.min(p.len, (pos.x - p.ax) * p.ux + (pos.z - p.az) * p.uz + 2.5);
      dx = p.ax + p.ux * along - pos.x; dz = p.az + p.uz * along - pos.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
    } else { dx /= d; dz /= d; }
    let slow = 1;
    if (p.edge && p.edge.kind === 'crossing') slow = 1.25;
    if (near) {
      // light steering around other pedestrians and the player: pass on the right, queue behind slower walkers
      let sx = 0, sz = 0;
      const pl = ok(game.player) ? game.player.character : null;
      for (let i = -1; i < peds.length; i++) {
        const oc = i < 0 ? pl : peds[i].c;
        if (!oc || oc === c || (i >= 0 && peds[i].state >= S_DEAD)) continue;
        const ox = oc.position.x - pos.x, oz = oc.position.z - pos.z, o2 = ox * ox + oz * oz;
        if (o2 > 3.6 || o2 < 1e-4) continue;
        const od = Math.sqrt(o2), ahead = (ox * dx + oz * dz) / od;
        if (ahead < 0.2) continue;
        const k = (1 - od / 1.9) * 0.9;
        const side = ox * -dz + oz * dx;                            // > 0: the other one is to my right
        const sgn = side > 0.12 ? -1 : 1;
        sx += -dz * sgn * k; sz += dx * sgn * k;
        const ov = oc.velocity;
        if (od < 1.1 && ahead > 0.75 && ov.x * dx + ov.z * dz > 0.3 && p.state === S_WALK) slow = Math.min(slow, 0.55);
      }
      dx += sx; dz += sz;
    }
    c.move(dx, dz, speed * slow);
    // progress watchdog (blocked by a parked car, a prop, a crowd)
    if (p.lastD - d < speed * dtT * 0.25) p.stuck += dtT; else p.stuck = Math.max(0, p.stuck - dtT);
    p.lastD = d;
    if (p.stuck > 2.5) {
      p.stuck = 0; p.stuckN++;
      if (p.stuckN >= 3 && !p.vis) { park(p); return; }
      const f = p.from; p.from = p.to; p.to = f >= 0 ? f : p.to;
      setTarget(p, nav);
    }
  }

  // ------------------------------------------------------------------ reactions
  function scream(c, t, chance) {
    if (t - lastScream < 0.45 || !rng.chance(chance)) return;
    lastScream = t;
    const a = game.audio;
    if (!ok(a) || !a.play) return;
    _au.position = c.position; _au.volume = rng.range(0.7, 1); _au.pitch = rng.range(0.85, 1.25);
    a.play('ped_scream', _au);
  }

  function flee(p, t, hx, hz, seconds, noCower) {
    const c = p.c;
    if (p.state >= S_DOWN || !c.alive) { p.hx = hx; p.hz = hz; return; }
    p.hx = hx; p.hz = hz;
    if (p.state === S_FLEE || p.state === S_COWER) { p.until = Math.max(p.until, t + seconds); return; }
    resetChar(c);
    p.dodgeAt = 0;
    if (!noCower && rng.chance(0.15)) {
      p.state = S_COWER; p.until = t + seconds * rng.range(0.6, 1);
      c.setPose('cower');
      scream(c, t, 0.4);
      return;
    }
    p.state = S_FLEE; p.until = t + seconds * rng.range(0.85, 1.2);
    p.run = RUN * rng.range(0.82, 1.06);
    p.next = Math.min(p.next, t + rng.range(0.03, 0.3));           // staggered start
    scream(c, t, 0.55);
    const nav = navOf();
    if (!nav) return;
    // run towards whichever end of the current edge leads away from the threat
    const A = nav.walkNodes[p.from], B = nav.walkNodes[p.to], pos = c.position;
    if (A && B) {
      const ax = pos.x - hx, az = pos.z - hz;
      if ((A.x - pos.x) * ax + (A.z - pos.z) * az > (B.x - pos.x) * ax + (B.z - pos.z) * az) { p.from = B.id; p.to = A.id; }
    }
    setTarget(p, nav);
  }

  function panic(position, radius, seconds = 10) {
    if (!position) return;
    const t = game.time.elapsed, r2 = radius * radius;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (p.state >= S_DEAD) continue;
      const dx = p.c.position.x - position.x, dz = p.c.position.z - position.z;
      if (dx * dx + dz * dz <= r2) flee(p, t, position.x, position.z, seconds, false);
    }
  }

  /** Fast vehicles heading at the pedestrian → _thr (dodge direction); also flags any moving vehicle nearby. */
  function scanVehicles(pos) {
    _thr.near = false;
    const vs = game.vehicles;
    if (!ok(vs) || !vs.list) return false;
    let found = false;
    for (let i = 0; i < vs.list.length; i++) {
      const v = vs.list[i], vel = v.velocity;
      if (!vel || !v.position) continue;
      const s2 = vel.x * vel.x + vel.z * vel.z;
      if (s2 < 2.25) continue;
      const dx = pos.x - v.position.x, dz = pos.z - v.position.z, d2 = dx * dx + dz * dz;
      const sp = Math.sqrt(s2);
      const reach = 14 + sp * 1.2;
      if (d2 > reach * reach) continue;
      _thr.near = true;
      if (sp < 4.5 || found) continue;
      const ux = vel.x / sp, uz = vel.z / sp;
      const ahead = dx * ux + dz * uz;
      if (ahead < -1 || ahead > sp * 0.9 + 2) continue;
      const lat = dx * uz - dz * ux;
      const half = (v.def && v.def.width ? v.def.width : 1.8) * 0.5 + 0.8;
      if (Math.abs(lat) > half) continue;
      const sgn = lat >= 0 ? 1 : -1;
      _thr.nx = uz * sgn; _thr.nz = -ux * sgn; _thr.speed = sp; _thr.x = v.position.x; _thr.z = v.position.z;
      found = true;
    }
    return found;
  }

  function die(p, t) {
    p.state = S_DEAD; p.until = t + CORPSE_TIME;
    let corpses = 0, oldest = null;
    for (let i = 0; i < peds.length; i++) {
      const q = peds[i];
      if (q.state !== S_DEAD) continue;
      corpses++;
      if (q !== p && (!oldest || q.until < oldest.until)) oldest = q;
    }
    if (corpses > MAX_CORPSES && oldest) destroy(oldest);
  }

  // ------------------------------------------------------------------ think (staggered, 3–10 Hz per pedestrian)
  function think(p, nav, t) {
    const c = p.c, pos = c.position;
    const dtT = Math.min(0.5, Math.max(0.016, t - p.last));
    p.last = t;
    const dx = pos.x - px, dz = pos.z - pz, d2 = dx * dx + dz * dz;
    const near = d2 < 2025;
    p.next = t + (near ? 0.1 : 0.3);
    if (!c.alive) { die(p, t); return; }
    const st = c.state;
    if (st === 'ragdoll') {
      if (p.state !== S_DOWN) { p.state = S_DOWN; p.hx = pos.x - Math.sin(c.yaw); p.hz = pos.z - Math.cos(c.yaw); c.setPose(null); c.face(null); c.move(0, 0, 0); }
      return;
    }
    if (p.state === S_DOWN) { p.state = S_WALK; flee(p, t, p.hx, p.hz, 8, true); }

    _pt.set(pos.x, pos.y + 1, pos.z);
    p.vis = _frustum.containsPoint(_pt);
    if (d2 > DESPAWN * DESPAWN) { park(p); return; }
    if (d2 > FAR * FAR && !p.vis) { p.farT += dtT; if (p.farT > 3) { park(p); return; } } else p.farT = 0;

    const threat = scanVehicles(pos);
    const physR = t < combatUntil ? PHYS_R_COMBAT : PHYS_R;
    if (d2 < physR * physR || _thr.near) {
      if (!p.phys) { c.setPhysics(true); p.phys = true; }
      p.physHold = t + 1.5;
    } else if (p.phys && t > p.physHold && d2 > (physR + 6) * (physR + 6)) { c.setPhysics(false); p.phys = false; }

    if (threat && p.state !== S_DODGE && p.state !== S_COWER) {
      if (p.dodgeAt === 0) {
        p.dodgeAt = t + p.nerve * (p.state === S_TALK || p.state === S_PAUSE ? 2.4 : 1);
        p.frozen = rng.chance(0.2);
      }
      if (t >= p.dodgeAt && !p.frozen) {
        resetChar(c);
        p.state = S_DODGE; p.until = t + 0.55; p.hx = _thr.x; p.hz = _thr.z;
        p.frozen = _thr.speed > 10;                                 // reused: flee afterwards
        c.move(_thr.nx, _thr.nz, RUN * 1.15);
        if (rng.chance(0.35)) c.jump();
        scream(c, t, 0.3);
        p.next = t + 0.1;
        return;
      }
    } else if (!threat && p.dodgeAt !== 0 && t > p.dodgeAt + 1.2) p.dodgeAt = 0;

    switch (p.state) {
      case S_WALK: steer(p, nav, t, p.pace, dtT, near); break;
      case S_FLEE:
        if (t > p.until) { p.state = S_WALK; steer(p, nav, t, p.pace, dtT, near); } else steer(p, nav, t, p.run, dtT, near);
        break;
      case S_WAIT:
        if (canCross(p, nav, t)) { c.face(null); p.state = S_WALK; }
        else if (t - p.waitT > 14) {                                 // give up: take another way
          const far = p.to; p.to = p.from; p.from = far;
          c.face(null); p.state = S_WALK;
          arrive(p, nav, t, true);
        }
        break;
      case S_PAUSE:
        if (t > p.until) resume(p);
        else if (p.look && t > p.lookT) { c.face(c.yaw + rng.range(-1.3, 1.3)); p.lookT = t + rng.range(1, 2.6); }
        break;
      case S_TALK:
        if (t > p.until) resume(p);
        break;
      case S_COWER:
        if (t > p.until) resume(p);
        break;
      case S_DODGE:
        if (t > p.until) {
          p.dodgeAt = 0;
          if (p.frozen) { p.frozen = false; p.state = S_WALK; flee(p, t, p.hx, p.hz, 5, true); }
          else { p.state = S_PAUSE; p.until = t + rng.range(0.8, 1.8); p.look = false; c.move(0, 0, 0); c.face(Math.atan2(p.hx - pos.x, p.hz - pos.z)); }
        }
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ spawning
  function pickPreset(x, z) {
    const w = game.world;
    const d = w.districtAt ? w.districtAt(x, z) : null;
    const mix = (d && MIX[d.id]) || MIX.default;
    const r = rng.next();
    return r < mix[0] ? 0 : r < mix[0] + mix[1] ? 1 : 2;
  }

  function acquire(x, z, yaw) {
    const k = pickPreset(x, z), preset = PRESETS[k];
    const w = game.world;
    const y = num(w.heightAt ? w.heightAt(x, z) : 0);
    let p = null;
    for (let i = 0; i < peds.length; i++) if (peds[i].state === S_PARKED && peds[i].c.preset === preset && peds[i].c.alive) { p = peds[i]; break; }
    if (p) {
      p.c.teleport(x, y, z, yaw);
      p.c.setVisible(true);
    } else {
      const c = game.characters.create({ preset, seed: rng.int(1, 0x3fffffff), position: [x, y, z], yaw, physics: false, kind: 'ped', team: 'civilian' });
      if (!c) return null;
      p = record(c);
      stats.spawned++;
    }
    p.phys = false; p.farT = 0; p.dodgeAt = 0; p.frozen = false; p.stuck = 0; p.stuckN = 0; p.lastD = Infinity;
    p.pace = WALK * rng.range(0.78, 1.22) * (k === 1 ? 0.9 : 1);
    p.lat = rng.range(0.15, 1.1);
    p.nerve = rng.range(0.12, 0.75);
    p.state = S_WALK;
    p.last = game.time.elapsed; p.next = p.last + rng.range(0, 0.3);
    list.push(p.c);
    return p;
  }

  function trySpawn(nav, t, room) {
    const fill = t < fillUntil;
    const pt = nav.randomSidewalkPoint(_focus, fill ? 14 : SPAWN_MIN, SPAWN_MAX, rng);
    if (!pt) return 0;
    const x = pt.x, z = pt.z, w = game.world;
    const dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
    if (d2 < (fill ? 144 : SPAWN_MIN * SPAWN_MIN * 0.8) || d2 > (DESPAWN - 8) * (DESPAWN - 8)) return 0;
    if (t < zone.until && (x - zone.x) * (x - zone.x) + (z - zone.z) * (z - zone.z) < zone.r2) return 0;
    if ((w.isWater && w.isWater(x, z)) || (w.isRoad && w.isRoad(x, z))) return 0;
    _pt.set(x, 1, z);
    if (_frustum.containsPoint(_pt) && d2 < (fill ? 28 * 28 : VISIBLE_MIN * VISIBLE_MIN)) return 0;
    for (let i = 0; i < peds.length; i++) {
      const q = peds[i];
      if (q.state === S_PARKED) continue;
      const qx = q.c.position.x - x, qz = q.c.position.z - z;
      if (qx * qx + qz * qz < 9) return 0;
    }
    // which edge is the point on?
    const node = nav.walkNodes[pt.node];
    if (!node) return 0;
    let edge = null, bd = 4;
    for (let i = 0; i < node.edges.length; i++) {
      const e = nav.walkEdges[node.edges[i]], d = segDist2(x, z, e.ax, e.az, e.bx, e.bz);
      if (d < bd) { bd = d; edge = e; }
    }
    if (!edge) return 0;
    const other = edge.a === node.id ? edge.b : edge.a;
    const forward = rng.chance(0.5);
    const from = forward ? other : node.id, to = forward ? node.id : other;
    const T = nav.walkNodes[to];
    const yaw = Math.atan2(T.x - x, T.z - z);

    const group = room >= 2 && num(edge.width, 2) >= 2.4 && rng.chance(0.2) ? (room >= 3 && rng.chance(0.4) ? 3 : 2) : 1;
    let made = 0;
    const until = t + rng.range(14, 50), a0 = rng.range(0, Math.PI * 2);
    for (let g = 0; g < group; g++) {
      let sx = x, sz = z, syaw = yaw;
      if (group > 1) {
        const a = a0 + (g / group) * Math.PI * 2, r = group === 2 ? 0.5 : 0.62;
        sx = x + Math.sin(a) * r; sz = z + Math.cos(a) * r; syaw = a + Math.PI;
        if (w.isRoad && w.isRoad(sx, sz)) continue;
      }
      const p = acquire(sx, sz, syaw);
      if (!p) break;
      p.from = from; p.to = to; p.edge = edge;
      setTarget(p, nav);
      if (group > 1) { p.state = S_TALK; p.until = until + g * rng.range(0.3, 1.5); p.c.face(syaw); p.c.setPose('talk'); }
      made++;
    }
    return made;
  }

  // ------------------------------------------------------------------ system
  function removeAll() {
    for (let i = peds.length - 1; i >= 0; i--) destroy(peds[i]);
    peds.length = 0; list.length = 0;
  }

  const sys = {
    name: 'peds',
    enabled: true,
    density: 1,
    list, stats,
    get count() { return stats.live; },
    get target() { return sys.enabled ? Math.max(0, Math.round(num(game.quality && game.quality.pedsMax, 10) * sys.density)) : 0; },

    setDensity(d) { sys.density = Math.max(0, Math.min(2, num(d, 1))); },
    setEnabled(on) {
      on = !!on;
      if (sys.enabled === on) return;
      sys.enabled = on;
      if (!on) removeAll(); else fillUntil = game.time.elapsed + 1.5;
    },
    clearArea(position, radius) {
      if (!position) return;
      const r = num(radius, 20), r2 = r * r;
      for (let i = peds.length - 1; i >= 0; i--) {
        const p = peds[i];
        if (p.state === S_PARKED) continue;
        const dx = p.c.position.x - position.x, dz = p.c.position.z - position.z;
        if (dx * dx + dz * dz <= r2) destroy(p);
      }
      zone.x = position.x; zone.z = position.z; zone.r2 = r2; zone.until = game.time.elapsed + 6;
    },
    panic,
    stateOf(c) { const p = recOf(c); return p ? STATE_NAMES[stateOfRec(p)] : null; },
    edgeOf(c) { const p = recOf(c); return p ? p.edge : null; },
    onCrossing(c) { const p = recOf(c); return !!p && !!p.edge && p.edge.kind === 'crossing' && p.state !== S_WAIT; },

    init() {
      const ev = game.events;
      offs.push(ev.on('combat:shot', (e) => {
        if (!e || !e.position || !sys.enabled) return;
        const pl = game.player;
        if (e.owner && ok(pl) && (e.owner === pl || e.owner === pl.character)) combatUntil = game.time.elapsed + 6;
        panic(e.position, num(e.noise, 45) || 45, 9 + rng.next() * 5);
      }));
      offs.push(ev.on('character:hitByVehicle', (e) => {
        if (!e || !e.character) return;
        const p = recOf(e.character), v = e.vehicle;
        if (p && v && v.position) { p.hx = v.position.x; p.hz = v.position.z; }
        if (p || e.character.kind === 'ped') panic(e.character.position, 14, 6);
      }));
      offs.push(ev.on('character:damaged', (e) => {
        if (!e || !e.character || !sys.enabled) return;
        const t = game.time.elapsed, info = e.info, c = e.character;
        if (info && info.type === 'explosion') { if (t - lastBlast > 0.5) { lastBlast = t; panic(c.position, 40, 12); } return; }
        const p = recOf(c);
        if (!p || !info || info.type === 'vehicle' || info.type === 'fall') return;
        const src = info.source && info.source.position ? info.source.position : c.position;
        flee(p, t, src.x, src.z, 12, true);
        panic(c.position, 10, 8);
      }));
      offs.push(ev.on('vehicle:destroyed', (e) => { if (e && e.vehicle && e.vehicle.position && sys.enabled) panic(e.vehicle.position, 45, 12); }));
      offs.push(ev.on('character:removed', (e) => {
        if (!e) return;
        const p = recOf(e.character);
        if (p) { const i = peds.indexOf(p); if (i >= 0) peds.splice(i, 1); unlist(p.c); }
      }));
    },

    update(dt) {
      if (!sys.enabled || !(dt > 0)) return;
      const nav = navOf();
      if (!nav || !ok(game.characters)) return;
      const t0 = now(), t = game.time.elapsed;
      // focus: the player (or the camera), led along its velocity so fast driving meets people ahead
      const pl = game.player, cam = game.camera;
      let vx = 0, vz = 0;
      if (ok(pl) && pl.position) { px = pl.position.x; pz = pl.position.z; if (pl.velocity) { vx = num(pl.velocity.x); vz = num(pl.velocity.z); } if (pl.aiming) combatUntil = t + 3; }
      else { px = cam.position.x; pz = cam.position.z; }
      if (!(px === px && pz === pz)) return;
      if (!(lastPx === lastPx) || (px - lastPx) * (px - lastPx) + (pz - lastPz) * (pz - lastPz) > 3600) fillUntil = t + 1.5;   // first frame / teleport
      lastPx = px; lastPz = pz;
      const lead = Math.min(1, 40 / (Math.hypot(vx, vz) * 1.6 + 1e-3));
      _focus.x = px + vx * 1.6 * lead; _focus.z = pz + vz * 1.6 * lead;
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);

      const surf = typeof game.world.surfaceY === 'function' ? game.world.surfaceY : null;
      let live = 0, corpses = 0, parked = 0;
      for (let i = peds.length - 1; i >= 0; i--) {
        const p = peds[i];
        if (p.state === S_PARKED) { parked++; continue; }
        if (p.state === S_DEAD) {
          const dx = p.c.position.x - px, dz = p.c.position.z - pz;
          if (t > p.until || dx * dx + dz * dz > DESPAWN * DESPAWN) destroy(p); else corpses++;
          continue;
        }
        if (t >= p.next) think(p, nav, t);
        if (p.state < S_DEAD) live++;
        // body-less characters stand on world.heightAt; lift the visual onto the raised sidewalk surface
        if (surf && !p.phys && p.state < S_DOWN && p.c.onGround) {
          const g = p.c.group.position, y = surf(g.x, g.z);
          if (y === y && y > g.y) g.y = y;
        }
      }
      stats.live = live; stats.corpses = corpses; stats.parked = parked;

      const target = sys.target;
      if (live < target && t >= nextSpawn) {
        const fill = t < fillUntil;
        const tries = fill ? 4 : 1;
        for (let k = 0; k < tries && stats.live < target; k++) stats.live += trySpawn(nav, t, target - stats.live);
        nextSpawn = t + (fill ? 0 : 0.12);
      } else if (live > target && t >= trimAt) {
        // budget went down (density / quality): retire the farthest one, one per half second
        trimAt = t + 0.5;
        let far = null, fd = -1;
        for (let i = 0; i < peds.length; i++) {
          const p = peds[i];
          if (p.state >= S_DEAD) continue;
          const dx = p.c.position.x - px, dz = p.c.position.z - pz, d2 = dx * dx + dz * dz;
          if (d2 > fd) { fd = d2; far = p; }
        }
        if (far && (!far.vis || fd > 900)) park(far);
      }
      stats.thinkMs += (now() - t0 - stats.thinkMs) * 0.05;
    },

    dispose() {
      for (const off of offs) { if (typeof off === 'function') off(); }
      offs.length = 0;
      removeAll();
    },
  };
  return sys;
}
