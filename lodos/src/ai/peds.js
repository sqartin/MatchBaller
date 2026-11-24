// peds — ambient pedestrians around the player. See ARCHITECTURE.md ("peds").
// A budget of game.quality.pedsMax × density (fewer at night and in the rain) civilians lives on the pedestrian
// graph (world.nav walk nodes / edges) inside a ring around the player: spawned out of view, recycled (the Character
// objects are pooled) beyond it.
//
// Ambient life: they stroll with individual pace and a keep-right offset, pause (phone, looking around), chat in
// small groups, look into shop windows (downtown sidewalks), sit on free benches (world.props.find('bench') when the
// real props exist), wait at zebra crossings (signals + approaching cars), steer around each other and the player,
// stop for slow vehicles crossing their way and jump aside from fast ones. Rain: they hurry and do not linger.
//
// Perception: every reaction goes through a sight cone (≈200°, distance-limited, one static ray for far events) or
// hearing (radius by loudness). Reactions
//   killing / death seen or heard → scream and flee from the killer (walk graph only, never onto a crossing while
//     fleeing; trapped ones cower), a few cower; far witnesses film / stare with the phone, then leave
//   body on the ground found → scream + walk-run away, stare / film, or call it in
//   gunshot → flee inside 0.75 × weapon noise (the whole noise radius once shots repeat), startle + look / film /
//     flee in the outer band
//   the player AIMS at someone (camera aim ray or lock-on) → hands up / back away facing him / run
//   the player holds a drawn firearm nearby → nervous: look at him, keep 5 m away, hurry, break off chats
//   reckless driving at them → jump aside;  car crash nearby → look, approach a little, carry on
//   burning vehicle / explosion → flee;  panic spreads to calm people nearby within a second (2 hops)
// Reporting: a witness of a crime by the player (murder, gunfire, assault, aiming at them) may phone the police
//   (pose 'phone') 3–7 s later once a safe distance away — unless the player threatens them (aims at them, comes
//   close with a gun, shoots) which aborts the call. Only crimes game.wanted does not know about yet are called in
//   (a silent killing, a body found later, a threat) — once per incident.
//   With the call queue of game.wanted (wanted.reports / 'wanted:report'): the caller is registered through
//   wanted.crime(kind, { position, reporter: character }) and wanted times the call; every call wanted queues for
//   one of our pedestrians (its own witnesses included) is acted out by that pedestrian, a threatened caller drops it
//   (wanted.cancelReport(character) when that API exists). Older wanted (no queue): the finished call reports itself
//   (wanted.crime(kind, { position, always: true }) at level 0, otherwise wanted.add(half the points) +
//   wanted.reportSighting(position)). Either way 'peds:report' { character, kind, position } is emitted when one of
//   our pedestrians completed a call.
//
// API beyond the contract
//   count                     living pedestrians right now;  target → current budget
//   stats { live, corpses, parked, spawned, recycled, thinkMs, reports, bodies, cowered, trapped (cornered → cower) }
//   stateOf(character) → 'walk'|'pause'|'talk'|'wait'|'flee'|'cower'|'dodge'|'look'|'film'|'phone'|'handsup'|
//                        'backaway'|'sit'|'shop'|'down'|'dead'|null     (debug / tests)
//   onCrossing(character) → bool    currently walking a zebra crossing;  edgeOf(character) → walk edge|null
//   panic(position, radius, seconds = 10)   everybody inside flees from the point (a few cower instead)
//   clearArea(position, radius)     removes them and keeps the area free of new spawns for 6 s
//   dispose()
//   Events: 'peds:report' { character, kind, position } (a witness finished a police call)
// Notes
//   Bodies: pedestrians within ~26 m of the player (40 m while he holds a firearm, 60 m while shooting / aiming,
//   plus everybody inside the aim cone up to the weapon range — bodies appear the moment the player aims) or next to
//   a moving vehicle carry a physics body; distant ones are out of gameplay reach.
//   Body-less pedestrians are lifted (visual only) onto world.surfaceY, because the characters module grounds them on
//   world.heightAt, which is the road level under raised sidewalks.
//   Corpses stay ≥ 26 s and are removed once out of view (hard limit 70 s, at most 5).
//   Explosions are detected through 'vehicle:destroyed', explosion damage and an optional 'combat:explosion'
//   { position, radius } event.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { GROUPS } from '../core/config.js';
import { WEAPONS } from '../gameplay/combatWeapons.js';

const WALK = 1.6, RUN = 5.2;
const SPAWN_MIN = 38, SPAWN_MAX = 84, VISIBLE_MIN = 58, DESPAWN = 104, FAR = 72;
const PHYS_R = 26, PHYS_R_ARMED = 40, PHYS_R_COMBAT = 60;
const MAX_CORPSES = 5, CORPSE_TIME = 26, CORPSE_HARD = 70, MAX_PARKED = 4;
const S_WALK = 0, S_PAUSE = 1, S_TALK = 2, S_WAIT = 3, S_FLEE = 4, S_COWER = 5, S_DODGE = 6, S_LOOK = 7, S_FILM = 8,
  S_PHONE = 9, S_HANDS = 10, S_BACK = 11, S_SIT = 12, S_SHOP = 13, S_DOWN = 14, S_DEAD = 15, S_PARKED = 16;
const STATE_NAMES = ['walk', 'pause', 'talk', 'wait', 'flee', 'cower', 'dodge', 'look', 'film', 'phone', 'handsup', 'backaway', 'sit', 'shop', 'down', 'dead', null];
const CALM = [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0];   // ambient states (no alarm yet)
const PRESETS = ['civilian', 'tourist', 'worker'];
const MIX = {
  kordon: [0.45, 0.5, 0.05], liman: [0.25, 0.05, 0.7], sanayi: [0.3, 0, 0.7], merkez: [0.75, 0.15, 0.1],
  eski_carsi: [0.55, 0.35, 0.1], yamaclar: [0.8, 0.12, 0.08], default: [0.7, 0.15, 0.15],
};
const SHOP_DISTRICTS = { merkez: 1, eski_carsi: 1, kordon: 0.5, liman: 0.2 };
const REPORT_POINTS = { murder: 14, gunfire: 4, assault: 5, gangKill: 6 };
const SIGHT_COS = -0.17;                                               // ≈ 200° field of view

const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _pt = new THREE.Vector3();
const _ao = new THREE.Vector3(), _ad = new THREE.Vector3(), _ra = new THREE.Vector3(), _rb = new THREE.Vector3();
const _focus = { x: 0, z: 0 };
const _au = { position: null, volume: 1, pitch: 1 };
const _thr = { nx: 0, nz: 0, speed: 0, x: 0, z: 0, near: false, fire: null, fireD2: 0, slowX: 0, slowZ: 0, slow: false };
const _rayOpts = { mask: GROUPS.STATIC };
const _repPos = new THREE.Vector3();
const _repEvt = { character: null, kind: '', position: _repPos };
const _crimeOpts = { position: null, always: true };
const _addOpts = { position: null, min: 0 };
const _callOpts = { position: null, reporter: null, always: false };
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
  const stats = { live: 0, corpses: 0, parked: 0, spawned: 0, recycled: 0, thinkMs: 0, reports: 0, bodies: 0, cowered: 0, trapped: 0 };
  let px = 0, pz = 0, lastPx = NaN, lastPz = NaN;
  let nextSpawn = 0, fillUntil = -1, lastScream = -10, lastBlast = -10, combatUntil = -1, trimAt = 0, lastCrash = -10;
  let lastShotT = -10, lastShotX = 0, lastShotZ = 0, shotRun = 0, rays = 0;
  const zone = { x: 0, z: 0, r2: 0, until: -1 };
  // player threat state, refreshed every frame
  const P = { char: null, foot: false, armed: false, aim: false, range: 0, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0, lock: null };
  const corpses = [];         // { c, x, z, t, byPlayer, kind }
  const incidents = [];       // { kind, x, z, t, reported }
  const benches = new Set();  // bench indices in use

  const ok = (s) => !!s && !s.isStub;
  const navOf = () => { const w = game.world; return ok(w) && w.nav && w.nav.walkNodes ? w.nav : null; };
  const isPlayerEnt = (e) => { const pl = game.player; return !!e && ok(pl) && (e === pl || e === pl.character || e.kind === 'player' || (e.kind === 'vehicle' && e === pl.vehicle)); };
  const posOf = (e) => (e && e.position && typeof e.position.x === 'number' ? e.position : null);

  // ------------------------------------------------------------------ records
  function record(c) {
    const p = {
      c, state: S_PARKED, from: -1, to: -1, edge: null, tx: 0, tz: 0, lat: 0.4, pace: WALK, run: RUN,
      until: 0, next: 0, last: 0, farT: 0, phys: false, physHold: 0, nerve: 0.3, dodgeAt: 0, frozen: false,
      hx: 0, hz: 0, ax: 0, az: 0, ux: 0, uz: 0, len: 0, lookT: 0, look: false, waitT: 0, stuck: 0, stuckN: 0, lastD: 0, vis: false,
      thr: null, gen: 0, panicT: -10, shaken: -10, nervous: -10, aimedT: -10, threatT: -10, inc: null, reportAt: 0, wcall: false,
      after: 0, gx: 0, gz: 0, gd: 0, hurry: 1, bench: -1, bodySeen: null, nextBody: 0, lookPt: new THREE.Vector3(),
    };
    peds.push(p);
    return p;
  }
  function recOf(c) { for (let i = 0; i < peds.length; i++) if (peds[i].c === c) return peds[i]; return null; }
  function unlist(c) { const i = list.indexOf(c); if (i >= 0) list.splice(i, 1); }
  function freeBench(p) { if (p.bench >= 0) { benches.delete(p.bench); p.bench = -1; } }
  function resetChar(c) { c.move(0, 0, 0); c.setPose(null); c.face(null); if (c.lookAt) c.lookAt(null); }

  function park(p) {
    const c = p.c;
    unlist(c);
    freeBench(p);
    stats.recycled++;
    let parked = 0;
    for (let i = 0; i < peds.length; i++) if (peds[i].state === S_PARKED) parked++;
    if (parked >= MAX_PARKED || !c.alive) { destroy(p); return; }
    resetChar(c);
    if (p.phys) { c.setPhysics(false); p.phys = false; }
    c.setVisible(false);
    p.state = S_PARKED; p.inc = null; p.thr = null; p.wcall = false;
  }
  function destroy(p) {
    const i = peds.indexOf(p);
    if (i >= 0) peds.splice(i, 1);
    unlist(p.c);
    freeBench(p);
    const chars = game.characters;
    if (ok(chars)) chars.remove(p.c);
  }

  // ------------------------------------------------------------------ perception
  /** Can pedestrian p notice something at (x, z)? hear: radius heard all round; sight: seen inside the cone. */
  function perceives(p, x, z, hear, sight) {
    const c = p.c, pos = c.position;
    const dx = x - pos.x, dz = z - pos.z, d2 = dx * dx + dz * dz;
    if (d2 <= hear * hear) return true;
    if (d2 > sight * sight) return false;
    const d = Math.sqrt(d2) || 1;
    if ((dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw)) / d < SIGHT_COS) return false;
    if (d < 12) return true;
    const ph = game.physics;
    if (!ok(ph) || !ph.raycast || rays >= 8) return true;
    rays++;
    _ra.set(pos.x, pos.y + 1.6, pos.z); _rb.set(x, pos.y + 1.0, z);
    const hit = ph.raycast(_ra, _rb, _rayOpts);
    return !hit || hit.distance > d - 1.2;
  }

  // ------------------------------------------------------------------ graph walking
  function setTarget(p, nav, latOverride) {
    const A = nav.walkNodes[p.from], B = nav.walkNodes[p.to];
    if (!B) return;
    let lat = 0, rx = 0, rz = 0;
    if (A && p.edge) {
      const dx = B.x - A.x, dz = B.z - A.z, l = Math.hypot(dx, dz) || 1;
      rx = -dz / l; rz = dx / l;                                   // right-hand side of the travel direction
      const room = num(p.edge.width, 2) * 0.5 - 0.45;
      lat = Math.max(0, Math.min(latOverride !== undefined ? latOverride : p.lat, p.edge.kind === 'crossing' ? 0.25 : room));
      // a path / sidewalk that borders the carriageway: keep to the side away from the traffic
      const w = game.world;
      if (lat > 0 && p.edge.kind !== 'crossing' && w.isRoad) {
        const mx = (A.x + B.x) * 0.5, mz = (A.z + B.z) * 0.5;
        if (w.isRoad(mx + rx * (lat + 0.4), mz + rz * (lat + 0.4))) {
          if (!w.isRoad(mx - rx * (lat + 0.4), mz - rz * (lat + 0.4))) { rx = -rx; rz = -rz; } else lat = 0;
        }
      }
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

  /** Next edge at the node just reached. Fleeing / shaken: away from the threat, never a crossing; else weighted random. */
  function arrive(p, nav, t, noCrossing) {
    const node = nav.walkNodes[p.to];
    if (!node || !node.edges.length) { park(p); return; }
    const flee = p.state === S_FLEE;
    const away = flee || t < p.shaken;
    if (flee) noCrossing = true;
    const pos = p.c.position;
    let best = null, bestOther = -1, bestW = -Infinity, back = null;
    const ax0 = pos.x - p.hx, az0 = pos.z - p.hz, al = Math.hypot(ax0, az0) || 1;
    for (let i = 0; i < node.edges.length; i++) {
      const e = nav.walkEdges[node.edges[i]], o = e.a === node.id ? e.b : e.a;
      if (o === p.from) { back = e; if (!flee) continue; }
      if (noCrossing && e.kind === 'crossing') continue;
      const O = nav.walkNodes[o];
      if (game.world.isWater && game.world.isWater(O.x, O.z)) continue;
      let w;
      if (away) {
        const dx = O.x - node.x, dz = O.z - node.z, l = Math.hypot(dx, dz) || 1;
        w = (dx * ax0 + dz * az0) / (l * al) + rng.next() * 0.3;
        if (o === p.from) w -= 0.35;
      } else {
        w = rng.next() * (e.kind === 'crossing' ? 0.55 : e.kind === 'sidewalk' ? 1 : 1.25);
      }
      if (w > bestW) { bestW = w; best = e; bestOther = o; }
    }
    if (flee && best && bestW < -0.45 && al < 7) {
      // every way leads back towards the threat: hide where we are
      p.state = S_COWER; p.until = Math.max(p.until, t + rng.range(4, 8)); stats.trapped++;
      resetChar(p.c); p.c.setPose('cower');
      return;
    }
    if (!best) {
      if (!back) { park(p); return; }
      best = back; bestOther = p.from;
    }
    begin(p, nav, best, bestOther, t);
    if (!flee && !noCrossing && t >= p.shaken && p.state === S_WALK) ambient(p, nav, t);
  }

  // ------------------------------------------------------------------ ambient activities
  function rainy() { const s = game.sky; return ok(s) && num(s.rain) > 0.3; }
  function night() { const s = game.sky; return ok(s) ? num(s.nightFactor) : 0; }

  function pause(p, t, seconds) {
    const c = p.c;
    p.state = S_PAUSE; p.until = t + seconds;
    c.move(0, 0, 0);
    const r = rng.next();
    p.look = r > 0.45;
    p.lookT = t + rng.range(0.6, 1.6);
    c.setPose(r < 0.45 ? 'phone' : null);
  }

  /** At a node: maybe pause, look into a shop window or sit on a nearby bench. */
  function ambient(p, nav, t) {
    if (rainy() || t < p.nervous) return;
    const nf = night();
    const r = rng.next();
    if (r < 0.09) { pause(p, t, rng.range(2, 7)); return; }
    const pos = p.c.position, w = game.world;
    // bench
    if (r < 0.14 && nf < 0.6) {
      const props = w.props;
      if (props && typeof props.find === 'function') {
        let b = null;
        try { b = props.find('bench', pos.x, pos.z, 9); } catch (err) { b = null; }
        if (b && !benches.has(b.index) && !(w.isRoad && w.isRoad(b.x, b.z))) {
          p.bench = b.index; benches.add(b.index);
          p.gx = b.x; p.gz = b.z; p.gd = 0;
          p.state = S_SIT; p.after = 0; p.until = t + 12; p.lookT = 0;   // after 0 = walking to it
          return;
        }
      }
    }
    // shop window
    const e = p.edge;
    if (r < 0.26 && nf < 0.75 && e && e.kind === 'sidewalk' && e.road >= 0) {
      const d = w.districtAt ? w.districtAt(pos.x, pos.z) : null;
      const k = (d && SHOP_DISTRICTS[d.id]) || 0;
      if (k > 0 && rng.chance(k)) {
        const re = w.layout && w.layout.edges ? w.layout.edges[e.road] : null;
        if (re) {
          // outward = from the road centre line across the sidewalk towards the facades
          const rx = re.bx - re.ax, rz = re.bz - re.az, rl = Math.hypot(rx, rz) || 1;
          let ox = -rz / rl, oz = rx / rl;
          if ((pos.x - re.ax) * ox + (pos.z - re.az) * oz < 0) { ox = -ox; oz = -oz; }
          const mx = (e.ax + e.bx) * 0.5, mz = (e.az + e.bz) * 0.5;
          const off = Math.max(0, num(e.width, 2) * 0.5 - 0.4);
          // the point on the outer kerb line next to where we are
          const ux = e.bx - e.ax, uz = e.bz - e.az, ul = Math.hypot(ux, uz) || 1;
          const along = (pos.x - mx) * ux / ul + (pos.z - mz) * uz / ul;
          const cx = mx + ux / ul * along, cz = mz + uz / ul * along;
          // the sidewalk centre line runs along the road at a known distance: keep inside the sidewalk
          const sx = cx + ox * off, sz = cz + oz * off;
          if (!(w.isRoad && w.isRoad(sx, sz)) && !(w.isWater && w.isWater(sx, sz))) {
            p.gx = sx; p.gz = sz; p.hx = ox; p.hz = oz;       // hx/hz reused: window direction
            p.state = S_SHOP; p.after = 0; p.until = t + 6;
            return;
          }
        }
      }
    }
    // no bench / shop front here: sometimes just stop for a moment
    if (r < 0.26 && rng.chance(0.25)) pause(p, t, rng.range(1.5, 5));
  }

  function resume(p) {
    resetChar(p.c);
    freeBench(p);
    p.state = S_WALK; p.lastD = Infinity; p.stuck = 0;
  }

  /** Walk (no graph) towards (x, z); false when the next step would leave the sidewalk. */
  function stepTo(p, x, z, speed, stopAt) {
    const c = p.c, pos = c.position, w = game.world;
    const dx = x - pos.x, dz = z - pos.z, d = Math.hypot(dx, dz);
    if (d <= stopAt) { c.move(0, 0, 0); return true; }
    const nx = pos.x + dx / d * 0.9, nz = pos.z + dz / d * 0.9;
    if ((w.isRoad && w.isRoad(nx, nz) && !(w.isRoad(pos.x, pos.z))) || (w.isWater && w.isWater(nx, nz))) { c.move(0, 0, 0); return true; }
    c.move(dx, dz, speed);
    return false;
  }

  function steer(p, nav, t, speed, dtT, near) {
    const c = p.c, pos = c.position;
    let dx = p.tx - pos.x, dz = p.tz - pos.z;
    const d = Math.hypot(dx, dz);
    // running: take the corner early (inside line) instead of overshooting towards the kerb
    if (d < Math.max(0.45, speed * dtT * 0.7 + 0.2, speed > 3 && p.edge && p.edge.kind !== 'crossing' ? 1.1 : 0)) { arrive(p, nav, t, false); return; }
    if (p.len > 0 && d > 2.5) {
      const along = Math.min(p.len, (pos.x - p.ax) * p.ux + (pos.z - p.az) * p.uz + 2.5);
      dx = p.ax + p.ux * along - pos.x; dz = p.az + p.uz * along - pos.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
    } else { dx /= d; dz /= d; }
    let slow = 1;
    if (p.edge && p.edge.kind === 'crossing') slow = 1.25;
    else if (speed > 3 && d < 3.4) slow = Math.max(0.35, d / 3.4);   // running: brake for the corner (no overshoot into the street)
    // a slow vehicle crossing the way (driveway, parking manoeuvre): let it pass
    if (_thr.slow && p.state === S_WALK) {
      const vx = _thr.slowX - pos.x, vz = _thr.slowZ - pos.z, vl = Math.hypot(vx, vz) || 1;
      if ((vx * dx + vz * dz) / vl > 0.35) slow = 0;
    }
    const pl = P.char;
    const nervous = t < p.nervous && pl;
    if (near) {
      // light steering around other pedestrians and the player: pass on the right, queue behind slower walkers
      let sx = 0, sz = 0;
      for (let i = -1; i < peds.length; i++) {
        const oc = i < 0 ? pl : peds[i].c;
        if (!oc || oc === c || (i >= 0 && peds[i].state >= S_DOWN)) continue;
        const ox = oc.position.x - pos.x, oz = oc.position.z - pos.z, o2 = ox * ox + oz * oz;
        const keep = i < 0 && nervous ? 25 : 3.6;
        if (o2 > keep || o2 < 1e-4) continue;
        const od = Math.sqrt(o2), ahead = (ox * dx + oz * dz) / od;
        if (i < 0 && nervous) {
          // keep a distance from the armed player: veer away (and pass him wide)
          const k = (1 - od / 5) * 1.6;
          sx -= ox / od * k; sz -= oz / od * k;
          continue;
        }
        if (ahead < 0.2) continue;
        const k = (1 - od / 1.9) * 0.9;
        const side = ox * -dz + oz * dx;                            // > 0: the other one is to my right
        const sgn = side > 0.12 ? -1 : 1;
        sx += -dz * sgn * k; sz += dx * sgn * k;
        const ov = oc.velocity;
        if (od < 1.1 && ahead > 0.75 && ov.x * dx + ov.z * dz > 0.3 && p.state === S_WALK) slow = Math.min(slow, 0.55);
      }
      if (p.state === S_FLEE) { sx *= 0.45; sz *= 0.45; }           // running people file behind each other
      dx += sx; dz += sz;
    }
    // stay inside the sidewalk band (crowds and capsules push each other towards the kerb)
    const e = p.edge;
    if (e && e.kind !== 'crossing') {
      let ex = e.bx - e.ax, ez = e.bz - e.az;
      const el = Math.hypot(ex, ez);
      if (el > 0.5) {
        ex /= el; ez /= el;
        const nx = -ez, nz = ex;                                    // edge normal
        const lat = (pos.x - e.ax) * nx + (pos.z - e.az) * nz;
        const room = Math.max(0.2, num(e.width, 2) * 0.5 - 0.35);
        const out = (dx * nx + dz * nz) * (lat >= 0 ? 1 : -1);      // > 0: heading further out
        if (Math.abs(lat) > room * 0.8 && out > 0) { const k = (lat >= 0 ? 1 : -1) * out; dx -= nx * k; dz -= nz * k; }
        if (Math.abs(lat) > room) { const k = Math.min(1.5, (Math.abs(lat) - room) * 3) * (lat >= 0 ? 1 : -1); dx -= nx * k; dz -= nz * k; }
      }
    }
    // about to step onto the carriageway (corner of a wide path / plaza, crowd push): back to the centre line
    if (e && e.kind !== 'crossing') {
      const w = game.world;
      if (w.isRoad && w.isRoad(pos.x + dx * 0.7, pos.z + dz * 0.7) && !w.isRoad(pos.x, pos.z)) {
        const ex = e.bx - e.ax, ez = e.bz - e.az, l2 = ex * ex + ez * ez || 1;
        let u = ((pos.x - e.ax) * ex + (pos.z - e.az) * ez) / l2;
        u = Math.max(0, Math.min(1, u + (p.to === e.b ? 1.5 : -1.5) / Math.sqrt(l2)));
        const cx = e.ax + ex * u - pos.x, cz = e.az + ez * u - pos.z, cl = Math.hypot(cx, cz);
        if (cl > 0.05) { dx = cx / cl; dz = cz / cl; }
      }
    }
    if (nervous && slow > 0) slow *= 1.25;
    c.move(dx, dz, speed * slow);
    // progress watchdog (blocked by a parked car, a prop, a crowd)
    if (slow > 0) {
      if (p.lastD - d < speed * dtT * 0.25) p.stuck += dtT; else p.stuck = Math.max(0, p.stuck - dtT);
    }
    p.lastD = d;
    if (p.stuck > 2.5) {
      p.stuck = 0; p.stuckN++;
      if (p.stuckN >= 3 && !p.vis) { park(p); return; }
      if (p.stuckN >= 5) { p.stuckN = 0; arrive(p, nav, t, true); return; }   // visible and still stuck: another way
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

  /** Run away from (hx, hz) along the walk graph. gen: contagion hop (0 = saw / heard it directly). */
  function flee(p, t, hx, hz, seconds, noCower, gen = 0, cowerChance = 0.15, threat = null) {
    const c = p.c;
    if (p.state >= S_DOWN || !c.alive) { p.hx = hx; p.hz = hz; return; }
    p.hx = hx; p.hz = hz;
    if (threat) p.thr = threat;
    if (p.state === S_FLEE || p.state === S_COWER) {
      p.until = Math.max(p.until, t + seconds);
      if (gen < p.gen) p.gen = gen;
      if (p.state === S_FLEE) p.run = Math.max(p.run, RUN * 0.82);
      return;
    }
    resetChar(c);
    freeBench(p);
    p.dodgeAt = 0; p.gen = gen; p.panicT = t;
    if (!noCower && rng.chance(cowerChance)) {
      stats.cowered++;
      p.state = S_COWER; p.until = t + seconds * rng.range(0.6, 1);
      c.setPose('cower');
      scream(c, t, 0.4);
      return;
    }
    p.state = S_FLEE; p.until = t + seconds * rng.range(0.85, 1.2);
    p.run = RUN * rng.range(0.82, 1.06);
    p.next = Math.min(p.next, t + rng.range(0.03, 0.3));           // staggered start
    scream(c, t, gen === 0 ? 0.55 : 0.25);
    turnAway(p, hx, hz);
  }

  /** Head for whichever end of the current edge leads away from (hx, hz). */
  function turnAway(p, hx, hz) {
    const nav = navOf();
    if (!nav) return;
    const A = nav.walkNodes[p.from], B = nav.walkNodes[p.to], pos = p.c.position, w = game.world;
    if (A && B) {
      const ax = pos.x - hx, az = pos.z - hz;
      let toA = (A.x - pos.x) * ax + (A.z - pos.z) * az > (B.x - pos.x) * ax + (B.z - pos.z) * az;
      // waiting at / about to step onto a crossing from the kerb: stay on this side of the street
      if (p.edge && p.edge.kind === 'crossing' && !(w.isRoad && w.isRoad(pos.x, pos.z))) toA = true;
      if (toA) { p.from = B.id; p.to = A.id; }
    }
    setTarget(p, nav);
  }

  /** Walk away briskly (no scream, no running) — after filming, finding a body, a crash, a scare. */
  function leave(p, t, hx, hz, mul = 1.35) {
    const c = p.c;
    if (p.state >= S_DOWN || !c.alive) return;
    resetChar(c); freeBench(p);
    p.hx = hx; p.hz = hz; p.shaken = t + 20; p.hurry = mul;
    p.state = S_WALK; p.thr = null;
    turnAway(p, hx, hz);
  }

  function panic(position, radius, seconds = 10) {
    if (!position) return;
    const t = game.time.elapsed, r2 = radius * radius;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (p.state >= S_DOWN) continue;
      const dx = p.c.position.x - position.x, dz = p.c.position.z - position.z;
      if (dx * dx + dz * dz <= r2) flee(p, t, position.x, position.z, seconds, false);
    }
  }

  function startLook(p, t, x, z, seconds, approach, after) {
    const c = p.c;
    resetChar(c); freeBench(p);
    p.state = S_LOOK; p.until = t + seconds; p.after = after; p.gx = x; p.gz = z; p.gd = approach;
    c.face(Math.atan2(x - c.position.x, z - c.position.z));
    p.lookPt.set(x, c.position.y + 1.1, z);
    if (c.lookAt) c.lookAt(p.lookPt);
  }
  function startFilm(p, t, x, z, seconds) {
    const c = p.c;
    resetChar(c); freeBench(p);
    p.state = S_FILM; p.until = t + seconds; p.gx = x; p.gz = z;
    c.face(Math.atan2(x - c.position.x, z - c.position.z));
    c.setPose('phone');
  }

  // ---- incidents & police calls
  function incident(kind, x, z, t) {
    for (let i = 0; i < incidents.length; i++) {
      const q = incidents[i];
      if (q.kind === kind && t - q.t < 12 && (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < 900) { q.t = t; return q; }
    }
    if (incidents.length >= 6) incidents.shift();
    const q = { kind, x, z, t, reported: false };
    incidents.push(q);
    return q;
  }
  function witnessOf(p, inc, chance, t) {
    if (!inc || inc.reported || p.inc === inc || !rng.chance(chance)) return;
    p.inc = inc; p.reportAt = t + rng.range(3, 7);
  }
  /** game.wanted runs its own civilian call queue (reports + 'wanted:report'): pedestrians act the calls out. */
  function queueing() { const w = game.wanted; return ok(w) && Array.isArray(w.reports) && typeof w.crime === 'function'; }
  function startCall(p, inc) {
    const w = game.wanted;
    _repPos.set(inc.x, 0, inc.z);
    _callOpts.position = _repPos; _callOpts.reporter = p.c;
    let okc = false;
    try { okc = !!w.crime(inc.kind, _callOpts); } catch (err) { game._report && game._report('peds', 'call', err); }
    _callOpts.reporter = null;
    inc.reported = true;
    if (okc) { p.wcall = true; p.gx = inc.x; p.gz = inc.z; }
    return okc;
  }
  function cancelCall(p) {
    p.wcall = false;
    const w = game.wanted;
    if (ok(w) && typeof w.cancelReport === 'function') { try { w.cancelReport(p.c); } catch (err) { /* optional API */ } }
  }
  function onWantedReport(e) {
    if (!e || !e.witness) return;
    const p = recOf(e.witness);
    if (!p || p.state >= S_DOWN) return;
    const t = game.time.elapsed, wp = e.witness.position;
    if (e.state === 'calling') {
      // wanted picked this pedestrian as the caller: act it out as soon as it is safe
      p.wcall = true;
      if (!p.inc) { const pl = P.char; p.inc = incident(e.kind || 'assault', pl ? pl.position.x : wp.x, pl ? pl.position.z : wp.z, t); }
      p.inc.reported = true;
      p.reportAt = Math.min(p.reportAt, t + 0.3);
      if (p.state === S_PHONE) p.until = t + 1;
      p.next = Math.min(p.next, t + 0.1);
    } else {
      const was = p.wcall;
      p.wcall = false;
      if (e.state === 'reported' && was) {
        stats.reports++;
        _repEvt.character = p.c; _repEvt.kind = e.kind || (p.inc && p.inc.kind) || ''; _repPos.set(p.gx, 0, p.gz);
        game.events.emit('peds:report', _repEvt);
      }
      if (p.state === S_PHONE) { const gx = p.inc ? p.inc.x : wp.x, gz = p.inc ? p.inc.z : wp.z; p.inc = null; leave(p, t, gx, gz, 1.4); }
      else p.inc = null;
    }
  }
  /** wanted registered a crime (a cop saw it, or a call is queued): local incidents of that kind there are known. */
  function onWantedCrime(e) {
    const pl = P.char || (ok(game.player) ? game.player.character : null);
    if (!e || !pl) return;
    for (let i = 0; i < incidents.length; i++) {
      const q = incidents[i];
      if ((q.x - pl.position.x) ** 2 + (q.z - pl.position.z) ** 2 < 2500) q.reported = true;
    }
  }

  function report(p, inc) {
    if (!inc || inc.reported) return;
    inc.reported = true;
    stats.reports++;
    const w = game.wanted;
    if (ok(w)) {
      _repPos.set(inc.x, 0, inc.z);
      try {
        let done = false;
        if (num(w.level) === 0 && typeof w.crime === 'function') { _crimeOpts.position = _repPos; done = !!w.crime(inc.kind, _crimeOpts); }
        if (!done && typeof w.add === 'function') {
          _addOpts.position = _repPos; _addOpts.min = inc.kind === 'murder' ? 1 : 0;
          w.add((REPORT_POINTS[inc.kind] || 4) * (num(w.level) === 0 ? 1 : 0.5), 'phoneReport', _addOpts);
        }
        if (typeof w.reportSighting === 'function') w.reportSighting(_repPos);
      } catch (err) { game._report && game._report('peds', 'report', err); }
    }
    _repEvt.character = p.c; _repEvt.kind = inc.kind; _repPos.set(inc.x, 0, inc.z);
    game.events.emit('peds:report', _repEvt);
  }

  /** The player is threatening this pedestrian right now (aims at them / armed and close). */
  function threatened(p, t) {
    if (t - p.aimedT < 0.4) return true;
    const pl = P.char;
    if (!pl || !P.armed) return false;
    const dx = pl.position.x - p.c.position.x, dz = pl.position.z - p.c.position.z;
    return dx * dx + dz * dz < 64;
  }

  /** Fast vehicles heading at the pedestrian → _thr (dodge direction); flags moving vehicles, fires and slow cars. */
  function scanVehicles(pos, fwdX, fwdZ) {
    _thr.near = false; _thr.fire = null; _thr.slow = false;
    const vs = game.vehicles;
    if (!ok(vs) || !vs.list) return false;
    let found = false, slowD = 25;
    for (let i = 0; i < vs.list.length; i++) {
      const v = vs.list[i], vel = v.velocity;
      if (!vel || !v.position) continue;
      const dx = pos.x - v.position.x, dz = pos.z - v.position.z, d2 = dx * dx + dz * dz;
      if (v.onFire && v.alive !== false && d2 < 900 && (!_thr.fire || d2 < _thr.fireD2)) { _thr.fire = v; _thr.fireD2 = d2; }
      const s2 = vel.x * vel.x + vel.z * vel.z;
      if (s2 < 2.25) {
        if (s2 > 0.25 && d2 < slowD) { slowD = d2; _thr.slow = true; _thr.slowX = v.position.x; _thr.slowZ = v.position.z; }
        continue;
      }
      const sp = Math.sqrt(s2);
      const reach = 14 + sp * 1.2;
      if (d2 > reach * reach) continue;
      _thr.near = true;
      if (sp < 4.5) {
        if (d2 < slowD && dx * fwdX + dz * fwdZ < 0) { slowD = d2; _thr.slow = true; _thr.slowX = v.position.x; _thr.slowZ = v.position.z; }
        continue;
      }
      if (found) continue;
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
    resetChar(p.c); freeBench(p); p.inc = null;
    let n = 0, oldest = null;
    for (let i = 0; i < peds.length; i++) {
      const q = peds[i];
      if (q.state !== S_DEAD) continue;
      n++;
      if (q !== p && (!oldest || q.until < oldest.until)) oldest = q;
    }
    if (n > MAX_CORPSES && oldest) destroy(oldest);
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
      if (p.state !== S_DOWN) { p.state = S_DOWN; freeBench(p); p.hx = pos.x - Math.sin(c.yaw); p.hz = pos.z - Math.cos(c.yaw); c.setPose(null); c.face(null); c.move(0, 0, 0); }
      return;
    }
    if (p.state === S_DOWN) { p.state = S_WALK; flee(p, t, p.hx, p.hz, 8, true); }

    _pt.set(pos.x, pos.y + 1, pos.z);
    p.vis = _frustum.containsPoint(_pt);
    if (d2 > DESPAWN * DESPAWN) { park(p); return; }
    if (d2 > FAR * FAR && !p.vis) { p.farT += dtT; if (p.farT > 3) { park(p); return; } } else p.farT = 0;

    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const threat = scanVehicles(pos, fx, fz);
    const physR = t < combatUntil ? PHYS_R_COMBAT : P.armed ? PHYS_R_ARMED : PHYS_R;
    if (d2 < physR * physR || _thr.near) {
      if (!p.phys) { c.setPhysics(true); p.phys = true; }
      p.physHold = Math.max(p.physHold, t + 1.5);
    } else if (p.phys && t > p.physHold && d2 > (physR + 6) * (physR + 6)) { c.setPhysics(false); p.phys = false; }

    const calm = CALM[p.state] === 1;
    if (threat && p.state !== S_DODGE && p.state !== S_COWER) {
      if (p.dodgeAt === 0) {
        p.dodgeAt = t + p.nerve * (p.state === S_TALK || p.state === S_PAUSE || p.state === S_SIT || p.state === S_SHOP ? 2.4 : 1);
        p.frozen = rng.chance(0.2);
      }
      if (t >= p.dodgeAt && !p.frozen) {
        resetChar(c); freeBench(p);
        p.state = S_DODGE; p.until = t + 0.55; p.hx = _thr.x; p.hz = _thr.z;
        p.frozen = _thr.speed > 10;                                 // reused: flee afterwards
        c.move(_thr.nx, _thr.nz, RUN * 1.15);
        if (rng.chance(0.35)) c.jump();
        scream(c, t, 0.3);
        p.next = t + 0.1;
        return;
      }
    } else if (!threat && p.dodgeAt !== 0 && t > p.dodgeAt + 1.2) p.dodgeAt = 0;

    // burning vehicle close by
    if (_thr.fire && p.state !== S_FLEE && p.state !== S_COWER && p.state !== S_DODGE) {
      const fp = _thr.fire.position;
      if (_thr.fireD2 < 256) { flee(p, t, fp.x, fp.z, 7, true, 0, 0, null); return; }
      if (calm && rng.chance(0.3) && perceives(p, fp.x, fp.z, 0, 30)) { if (rng.chance(0.5)) startFilm(p, t, fp.x, fp.z, rng.range(4, 8)); else startLook(p, t, fp.x, fp.z, rng.range(3, 6), 0, 2); return; }
    }

    // the player aims at me
    if (t - p.aimedT < 0.35 && p.state !== S_HANDS && p.state !== S_BACK && p.state !== S_FLEE && p.state !== S_COWER && p.state !== S_DODGE && P.char) {
      const pp = P.char.position, dd = Math.hypot(pp.x - pos.x, pp.z - pos.z);
      p.threatT = t; p.thr = P.char;
      if (p.state === S_PHONE || p.wcall) { p.inc = null; if (p.wcall) cancelCall(p); }   // caught on the phone: the call is off
      else if (!p.inc && dd < 20 && rng.chance(0.35)) { p.inc = incident('assault', pp.x, pp.z, t); p.reportAt = t + rng.range(4, 8); }
      resetChar(c); freeBench(p);
      const r = rng.next() * (0.6 + p.nerve);
      if (dd < 11 && r < 0.55) { p.state = S_HANDS; p.until = t + 1.2; c.face(Math.atan2(pp.x - pos.x, pp.z - pos.z)); c.setPose('hands_up'); scream(c, t, 0.2); }
      else if (dd < 18 && r < 0.85) { p.state = S_BACK; p.until = t + rng.range(2, 3.5); }
      else flee(p, t, pp.x, pp.z, 10, true, 0, 0, P.char);
      return;
    }

    // calm: armed player close by, a body on the ground, panic around me
    if (calm) {
      const pl = P.char;
      if (pl && P.armed && P.foot) {
        const ox = pl.position.x - pos.x, oz = pl.position.z - pos.z, o2 = ox * ox + oz * oz;
        if (o2 < 100 && perceives(p, pl.position.x, pl.position.z, 3, 10)) {
          if (t >= p.nervous) {
            if (c.lookAt) c.lookAt(pl.position);
            if (p.state !== S_WALK && p.state !== S_WAIT) { resume(p); if (c.lookAt) c.lookAt(pl.position); }
          }
          p.nervous = t + 2.5;
        }
      }
      if (p.nervous > 0 && t >= p.nervous) { p.nervous = 0; if (c.lookAt) c.lookAt(null); }
      if (t >= p.nextBody) {
        p.nextBody = t + 0.5;
        for (let i = 0; i < corpses.length; i++) {
          const b = corpses[i];
          if (b === p.bodySeen) continue;
          const bx = b.x - pos.x, bz = b.z - pos.z;
          if (bx * bx + bz * bz > 196 || !perceives(p, b.x, b.z, 2.5, 14)) continue;
          p.bodySeen = b;
          if (b.byPlayer) witnessOf(p, incident(b.kind, b.x, b.z, t), 0.35, t);
          const r = rng.next();
          if (r < 0.5) { scream(c, t, 0.6); leave(p, t, b.x, b.z, 2.2); }
          else if (r < 0.8) startFilm(p, t, b.x, b.z, rng.range(3, 6));
          else { startLook(p, t, b.x, b.z, rng.range(2, 4), 0, 2); }
          return;
        }
      }
      // contagion: people running and screaming nearby
      for (let i = 0; i < peds.length; i++) {
        const q = peds[i];
        if (q === p || q.state !== S_FLEE || q.gen >= 2 || t - q.panicT < 0.3 || t - q.panicT > 6) continue;
        const qx = q.c.position.x - pos.x, qz = q.c.position.z - pos.z, q2 = qx * qx + qz * qz;
        // people running past (9 m) or the first ones screaming (16 m)
        if (q2 > (q.gen === 0 && t - q.panicT < 3 ? 256 : 81)) continue;
        flee(p, t, q.hx, q.hz, Math.max(4, (q.until - t) * 0.7), false, q.gen + 1, 0.04, q.thr);
        return;
      }
    }

    // a pending police call
    if (p.inc && t >= p.reportAt && p.state !== S_PHONE && p.state !== S_HANDS && p.state !== S_BACK && p.state !== S_DODGE) {
      if (!p.wcall && (p.inc.reported || t - p.inc.t > 40)) p.inc = null;
      else if (threatened(p, t) || t - p.threatT < 3) p.reportAt = t + 2;
      else {
        const thx = p.inc.x - pos.x, thz = p.inc.z - pos.z, pl = P.char;
        const plD2 = pl ? (pl.position.x - pos.x) ** 2 + (pl.position.z - pos.z) ** 2 : 1e9;
        if ((thx * thx + thz * thz > 400 || p.state === S_FILM || p.state === S_COWER || p.wcall) && plD2 > 144) {
          resetChar(c); freeBench(p);
          p.state = S_PHONE; p.until = t + rng.range(3, 5);
          c.face(Math.atan2(-thx, -thz));
          c.setPose('phone');
          // with the call queue of game.wanted: this pedestrian becomes the caller (wanted times the call)
          if (!p.wcall && queueing()) { if (!startCall(p, p.inc)) { p.inc = null; leave(p, t, thx + pos.x, thz + pos.z, 1.4); } }
          return;
        }
        p.reportAt = t + 1;
      }
    }

    switch (p.state) {
      case S_WALK: {
        const hurry = Math.max(rainy() ? 1.3 : 1, t < p.shaken ? p.hurry : 1);
        steer(p, nav, t, p.pace * hurry, dtT, near);
        break;
      }
      case S_FLEE:
        if (p.thr && p.thr.alive !== false && posOf(p.thr)) {
          const tp = p.thr.position, tx = tp.x - pos.x, tz = tp.z - pos.z;
          if (tx * tx + tz * tz < 3600) { p.hx = tp.x; p.hz = tp.z; if (tx * tx + tz * tz < 625 && p.gen === 0) p.until = Math.max(p.until, t + 1); }
        }
        if (t > p.until) { p.state = S_WALK; p.shaken = t + 20; p.hurry = 1.25; p.thr = null; if (c.lookAt) c.lookAt(null); steer(p, nav, t, p.pace * 1.25, dtT, near); }
        else steer(p, nav, t, p.run, dtT, near);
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
        if (t > p.until) {
          if (P.char && t - p.aimedT < 1) { p.until = t + 1; break; }
          leave(p, t, p.hx, p.hz, 1.5);
        }
        break;
      case S_DODGE:
        if (t > p.until) {
          p.dodgeAt = 0;
          if (p.frozen) { p.frozen = false; p.state = S_WALK; flee(p, t, p.hx, p.hz, 5, true); }
          else { p.state = S_PAUSE; p.until = t + rng.range(0.8, 1.8); p.look = false; c.move(0, 0, 0); c.face(Math.atan2(p.hx - pos.x, p.hz - pos.z)); }
        }
        break;
      case S_LOOK: {
        // curious / startled: face it, maybe approach a little (staying on the sidewalk), then the follow-up
        if (p.lookPt) p.lookPt.set(p.gx, pos.y + 1.1, p.gz);
        if (p.gd > 0) {
          const arrived = stepTo(p, p.gx, p.gz, WALK * 0.8, p.gd);
          c.face(arrived ? Math.atan2(p.gx - pos.x, p.gz - pos.z) : null);
        }
        if (t > p.until) {
          const after = p.after;
          resetChar(c);
          if (after === 1) flee(p, t, p.gx, p.gz, 9, false, 0, 0.1);
          else if (after === 3) startFilm(p, t, p.gx, p.gz, rng.range(4, 8));
          else if (after === 2) leave(p, t, p.gx, p.gz, 1.4);
          else { p.state = S_WALK; p.lastD = Infinity; }
        }
        break;
      }
      case S_FILM: {
        c.face(Math.atan2(p.gx - pos.x, p.gz - pos.z));
        const pl = P.char;
        const close = pl && P.armed && (pl.position.x - pos.x) ** 2 + (pl.position.z - pos.z) ** 2 < 196;
        if (close) { scream(c, t, 0.4); flee(p, t, pl.position.x, pl.position.z, 8, true, 0, 0, pl); }
        else if (t > p.until) leave(p, t, p.gx, p.gz, 1.4);
        break;
      }
      case S_PHONE:
        c.move(0, 0, 0);
        if (threatened(p, t) || (!p.inc && !p.wcall)) {
          if (p.wcall) cancelCall(p);
          p.inc = null; resetChar(c);
          const pl = P.char;
          if (pl) flee(p, t, pl.position.x, pl.position.z, 8, false, 0, 0.3, pl); else resume(p);
        } else if (p.wcall) {
          if (t > p.until + 12) { p.wcall = false; p.inc = null; leave(p, t, p.gx, p.gz, 1.4); }   // wanted never answered
        } else if (t > p.until) {
          const inc = p.inc; p.inc = null;
          report(p, inc);
          leave(p, t, inc.x, inc.z, 1.4);
        }
        break;
      case S_HANDS: {
        const pl = P.char;
        c.move(0, 0, 0);
        if (pl) c.face(Math.atan2(pl.position.x - pos.x, pl.position.z - pos.z));
        if (t - p.aimedT < 0.4) p.until = t + rng.range(0.8, 1.6);
        else if (t > p.until) { resetChar(c); if (pl) flee(p, t, pl.position.x, pl.position.z, 10, true, 0, 0, pl); else resume(p); }
        break;
      }
      case S_BACK: {
        const pl = P.char;
        if (!pl) { resume(p); break; }
        const bx = pos.x - pl.position.x, bz = pos.z - pl.position.z, bl = Math.hypot(bx, bz) || 1;
        c.face(Math.atan2(-bx, -bz));
        if (t - p.aimedT < 0.4) p.until = Math.max(p.until, t + 0.6);
        const w = game.world, nx = pos.x + bx / bl * 1.2, nz = pos.z + bz / bl * 1.2;
        if ((w.isRoad && w.isRoad(nx, nz)) || (w.isWater && w.isWater(nx, nz))) c.move(0, 0, 0); else c.move(bx, bz, WALK * 0.9);
        if (t > p.until || bl > 16) { resetChar(c); flee(p, t, pl.position.x, pl.position.z, 9, true, 0, 0, pl); }
        break;
      }
      case S_SIT:
        if (p.after === 0) {                                         // walking to the bench
          if (stepTo(p, p.gx, p.gz, WALK * 0.9, 0.55) || t > p.until) {
            p.after = 1; p.until = t + rng.range(12, 35);
            c.move(0, 0, 0);
            const r = nav.nearestRoad ? nav.nearestRoad(pos.x, pos.z, 25) : null;
            c.face(r ? Math.atan2(r.x - pos.x, r.z - pos.z) : c.yaw);
            c.setPose('sit');
          }
        } else if (t > p.until || rainy()) resume(p);
        break;
      case S_SHOP:
        if (p.after === 0) {
          if (stepTo(p, p.gx, p.gz, WALK * 0.8, 0.3) || t > p.until) {
            p.after = 1; p.until = t + rng.range(3, 9);
            c.move(0, 0, 0); c.face(Math.atan2(p.hx, p.hz));
          }
        } else if (t > p.until) resume(p);
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------------ the player as a threat (every frame)
  function updatePlayer(t) {
    const pl = game.player;
    P.char = null; P.armed = false; P.aim = false; P.foot = false; P.lock = null;
    if (!ok(pl) || !pl.character || pl.alive === false) return;
    const ch = pl.character;
    P.char = ch; P.foot = !pl.inVehicle && !ch.vehicle;
    const inv = pl.inventory, w = inv && WEAPONS[inv.current];
    P.armed = P.foot && !!w && !w.melee;
    if (!P.armed) return;
    P.range = Math.min(120, num(w.range, 50));
    P.lock = pl.lockTarget || null;
    if (!pl.aiming && !P.lock) return;
    P.aim = true;
    combatUntil = Math.max(combatUntil, t + 3);
    const rig = game.cameraRig;
    if (pl.aiming && ok(rig) && typeof rig.aimRay === 'function') {
      rig.aimRay(_ao, _ad);
    } else {
      _ao.set(ch.position.x, ch.position.y + 1.45, ch.position.z);
      _ad.set(Math.sin(ch.yaw), 0, Math.cos(ch.yaw));
    }
    const l = _ad.length() || 1;
    P.ox = _ao.x; P.oy = _ao.y; P.oz = _ao.z; P.dx = _ad.x / l; P.dy = _ad.y / l; P.dz = _ad.z / l;
  }
  /** Is the player aiming at this pedestrian (inside the weapon range)? Gives them a body right away. */
  function aimCheck(p, t) {
    const c = p.c;
    if (P.lock === c) { p.aimedT = t; } else {
      const vx = c.position.x - P.ox, vy = c.position.y + 1.2 - P.oy, vz = c.position.z - P.oz;
      const along = vx * P.dx + vy * P.dy + vz * P.dz;
      if (along < 0.5 || along > P.range + 8) return;
      const ex = vx - P.dx * along, ey = vy - P.dy * along, ez = vz - P.dz * along;
      const lim = 0.9 + along * 0.035;
      if (ex * ex + ey * ey + ez * ez > lim * lim) return;
      if (along < 35) p.aimedT = t;
    }
    if (!p.phys && c.alive) { c.setPhysics(true); p.phys = true; }
    p.physHold = t + 2.5;
    if (t >= p.next - 0.05) return;
    if (CALM[p.state] === 1 || p.state === S_PHONE || p.state === S_FILM || p.state === S_LOOK) p.next = Math.min(p.next, t + 0.08);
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
    p.state = S_WALK; p.thr = null; p.inc = null; p.gen = 0; p.shaken = -10; p.nervous = -10; p.aimedT = -10; p.threatT = -10;
    p.bodySeen = null; p.bench = -1; p.panicT = -10;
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
    // no spawning next to a fresh body
    for (let i = 0; i < corpses.length; i++) { const b = corpses[i]; if ((b.x - x) * (b.x - x) + (b.z - z) * (b.z - z) < 900) return 0; }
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

    const social = !rainy() && night() < 0.7;
    const group = social && room >= 2 && num(edge.width, 2) >= 2.4 && rng.chance(0.2) ? (room >= 3 && rng.chance(0.4) ? 3 : 2) : 1;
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

  // ------------------------------------------------------------------ events
  function onShot(e) {
    if (!e || !e.position || !sys.enabled) return;
    const t = game.time.elapsed;
    const byPlayer = isPlayerEnt(e.owner);
    if (byPlayer) combatUntil = t + 6;
    const noise = num(e.noise, 45) || 45;
    const sx = e.position.x, sz = e.position.z;
    if (t - lastShotT < 2.5 && (sx - lastShotX) ** 2 + (sz - lastShotZ) ** 2 < 900) shotRun++; else shotRun = 1;
    lastShotT = t; lastShotX = sx; lastShotZ = sz;
    const r1 = shotRun >= 2 ? noise : noise * 0.75, r2 = noise;
    const thr = e.owner && posOf(e.owner) ? e.owner : null;
    const inc = byPlayer ? incident('gunfire', sx, sz, t) : null;
    rays = 0;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (p.state >= S_DOWN) continue;
      const dx = p.c.position.x - sx, dz = p.c.position.z - sz, d2 = dx * dx + dz * dz;
      if (d2 > r2 * r2) continue;
      if (byPlayer) { p.threatT = t; if (p.state === S_PHONE) { p.inc = null; if (p.wcall) cancelCall(p); } }
      if (d2 <= r1 * r1) {
        flee(p, t, sx, sz, 9 + rng.next() * 5, false, 0, d2 < 100 ? 0.05 : 0.02, thr);
        if (inc && p.state !== S_PHONE) witnessOf(p, inc, 0.2, t);
      } else if (CALM[p.state] === 1) {
        const r = rng.next();
        startLook(p, t, sx, sz, rng.range(0.6, 1.6), 0, r < 0.55 ? 1 : r < 0.8 && d2 > 625 ? 3 : 2);
        if (inc) witnessOf(p, inc, 0.15, t);
      }
    }
  }

  function onDied(e) {
    if (!e || !e.character || !sys.enabled) return;
    const v = e.character, info = e.info, t = game.time.elapsed;
    if (v.kind === 'vehicle') return;
    const killer = info && info.source && posOf(info.source) ? info.source : null;
    const src = killer;
    const byPlayer = !!src && isPlayerEnt(src);
    const vx = v.position.x, vz = v.position.z;
    const kind = v.team === 'gang' ? 'gangKill' : v.team === 'police' ? '' : 'murder';
    // the body stays on the ground for others to find
    if (corpses.length >= 8) corpses.shift();
    corpses.push({ c: v, x: vx, z: vz, t, byPlayer: byPlayer && !!kind, kind: kind || 'murder' });
    const inc = byPlayer && kind ? incident(kind, vx, vz, t) : null;
    const hx = killer ? killer.position.x : vx, hz = killer ? killer.position.z : vz;
    rays = 0;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (p.state >= S_DOWN || p.c === v) continue;
      const pos = p.c.position;
      const dx = pos.x - vx, dz = pos.z - vz, d2 = dx * dx + dz * dz;
      if (d2 > 2025) continue;
      if (!perceives(p, vx, vz, 20, 45)) continue;                // the scream / the shot carries ~20 m all round
      p.bodySeen = corpses[corpses.length - 1];
      if (d2 < 900 || !CALM[p.state]) {
        flee(p, t, hx, hz, 11 + rng.next() * 5, false, 0, 0.03, killer);
        if (inc) witnessOf(p, inc, d2 < 625 ? 0.45 : 0.3, t);
      } else if (rng.chance(0.45)) {
        startFilm(p, t, vx, vz, rng.range(4, 9));
        if (inc) witnessOf(p, inc, 0.5, t);
      } else flee(p, t, hx, hz, 9, true, 0, 0, killer);
    }
  }

  function onDamaged(e) {
    if (!e || !e.character || !sys.enabled) return;
    const t = game.time.elapsed, info = e.info, c = e.character;
    if (info && info.type === 'explosion') { if (t - lastBlast > 0.5) { lastBlast = t; panic(c.position, 40, 12); } return; }
    const p = recOf(c);
    if (!info || info.type === 'vehicle' || info.type === 'fall') return;
    const s = info.source && posOf(info.source) ? info.source : null;
    const src = s ? s.position : c.position;
    if (p && c.alive) {
      flee(p, t, src.x, src.z, 12, true, 0, 0, s);
      if (s && isPlayerEnt(s)) { const inc = incident('assault', src.x, src.z, t); if (!p.inc) { p.inc = inc; p.reportAt = t + rng.range(4, 7); } }
    }
    // people around see / hear the attack
    rays = 0;
    for (let i = 0; i < peds.length; i++) {
      const q = peds[i];
      if (q === p || q.state >= S_DOWN) continue;
      const dx = q.c.position.x - c.position.x, dz = q.c.position.z - c.position.z;
      if (dx * dx + dz * dz > 400 || !perceives(q, c.position.x, c.position.z, 8, 20)) continue;
      flee(q, t, src.x, src.z, 8, false, 1, 0.03, s);
    }
  }

  function onCrash(e) {
    if (!e || !sys.enabled || num(e.speed) < 7 || !e.point) return;
    const t = game.time.elapsed;
    if (t - lastCrash < 1) return;
    lastCrash = t;
    const x = e.point.x, z = e.point.z, hard = e.speed > 14;
    rays = 0;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (!CALM[p.state]) continue;
      const dx = p.c.position.x - x, dz = p.c.position.z - z, d2 = dx * dx + dz * dz;
      if (d2 > 1225 || !perceives(p, x, z, 18, 35)) continue;
      if (d2 < 36) { flee(p, t, x, z, 4, true, 1, 0); continue; }
      const r = rng.next();
      if (r < 0.75) startLook(p, t, x, z, rng.range(3, 7), r < 0.35 ? Math.max(6, Math.sqrt(d2) - 3) : 0, hard && r > 0.6 ? 3 : 0);
    }
  }

  // ------------------------------------------------------------------ system
  function removeAll() {
    for (let i = peds.length - 1; i >= 0; i--) destroy(peds[i]);
    peds.length = 0; list.length = 0; benches.clear();
  }

  const sys = {
    name: 'peds',
    enabled: true,
    density: 1,
    list, stats,
    get count() { return stats.live; },
    get target() {
      if (!sys.enabled) return 0;
      const base = num(game.quality && game.quality.pedsMax, 10) * sys.density;
      const mul = (1 - 0.55 * night()) * (rainy() ? 0.7 : 1);
      return Math.max(0, Math.round(base * mul));
    },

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
    stateOf(c) { const p = recOf(c); return p ? STATE_NAMES[p.state] : null; },
    edgeOf(c) { const p = recOf(c); return p ? p.edge : null; },
    onCrossing(c) { const p = recOf(c); return !!p && !!p.edge && p.edge.kind === 'crossing' && p.state !== S_WAIT; },

    init() {
      const ev = game.events;
      offs.push(ev.on('combat:shot', onShot));
      offs.push(ev.on('character:died', onDied));
      offs.push(ev.on('character:damaged', onDamaged));
      offs.push(ev.on('vehicle:collision', onCrash));
      offs.push(ev.on('character:hitByVehicle', (e) => {
        if (!e || !e.character) return;
        const p = recOf(e.character), v = e.vehicle;
        if (p && v && v.position) { p.hx = v.position.x; p.hz = v.position.z; }
        if (p || e.character.kind === 'ped') panic(e.character.position, 14, 6);
      }));
      offs.push(ev.on('vehicle:destroyed', (e) => { if (e && e.vehicle && e.vehicle.position && sys.enabled) panic(e.vehicle.position, 45, 12); }));
      offs.push(ev.on('combat:explosion', (e) => {
        if (!e || !e.position || !sys.enabled) return;
        const t = game.time.elapsed;
        if (t - lastBlast > 0.3) { lastBlast = t; panic(e.position, Math.max(30, num(e.radius, 7) * 6), 12); }
      }));
      offs.push(ev.on('character:removed', (e) => {
        if (!e) return;
        for (let i = corpses.length - 1; i >= 0; i--) if (corpses[i].c === e.character) corpses.splice(i, 1);
        const p = recOf(e.character);
        if (p) { const i = peds.indexOf(p); if (i >= 0) peds.splice(i, 1); unlist(p.c); freeBench(p); }
      }));
      offs.push(ev.on('flow:newGame', () => { corpses.length = 0; incidents.length = 0; }));
      offs.push(ev.on('wanted:report', onWantedReport));
      offs.push(ev.on('wanted:crime', onWantedCrime));
    },

    update(dt) {
      if (!sys.enabled || !(dt > 0)) return;
      const nav = navOf();
      if (!nav || !ok(game.characters)) return;
      const t0 = now(), t = game.time.elapsed;
      rays = 0;
      // focus: the player (or the camera), led along its velocity so fast driving meets people ahead
      const pl = game.player, cam = game.camera;
      let vx = 0, vz = 0;
      if (ok(pl) && pl.position) { px = pl.position.x; pz = pl.position.z; if (pl.velocity) { vx = num(pl.velocity.x); vz = num(pl.velocity.z); } }
      else { px = cam.position.x; pz = cam.position.z; }
      if (!(px === px && pz === pz)) return;
      updatePlayer(t);
      if (!(lastPx === lastPx) || (px - lastPx) * (px - lastPx) + (pz - lastPz) * (pz - lastPz) > 3600) fillUntil = t + 1.5;   // first frame / teleport
      lastPx = px; lastPz = pz;
      const lead = Math.min(1, 40 / (Math.hypot(vx, vz) * 1.6 + 1e-3));
      _focus.x = px + vx * 1.6 * lead; _focus.z = pz + vz * 1.6 * lead;
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);

      // stale bodies (revived / far / old)
      for (let i = corpses.length - 1; i >= 0; i--) {
        const b = corpses[i];
        if (b.c.alive || t - b.t > 90 || (b.x - px) * (b.x - px) + (b.z - pz) * (b.z - pz) > DESPAWN * DESPAWN * 1.5) corpses.splice(i, 1);
      }

      const surf = typeof game.world.surfaceY === 'function' ? game.world.surfaceY : null;
      let live = 0, dead = 0, parked = 0, bodies = 0;
      for (let i = peds.length - 1; i >= 0; i--) {
        const p = peds[i];
        if (p.state === S_PARKED) { parked++; continue; }
        if (p.state === S_DEAD) {
          const dx = p.c.position.x - px, dz = p.c.position.z - pz, d2 = dx * dx + dz * dz;
          if (t > p.until) {
            // remove once nobody looks (or it is far), never later than the hard limit
            _pt.set(p.c.position.x, p.c.position.y + 0.4, p.c.position.z);
            if (!_frustum.containsPoint(_pt) || d2 > 1600 || t > p.until + CORPSE_HARD - CORPSE_TIME) { destroy(p); continue; }
          }
          if (d2 > DESPAWN * DESPAWN) { destroy(p); continue; }
          dead++;
          continue;
        }
        if (P.aim && p.state < S_DOWN) aimCheck(p, t);
        if (t >= p.next) think(p, nav, t);
        if (p.state < S_DEAD) live++;
        if (p.phys) bodies++;
        // body-less characters stand on world.heightAt; lift the visual onto the raised sidewalk surface
        if (surf && !p.phys && p.state < S_DOWN && p.c.onGround) {
          const g = p.c.group.position, y = surf(g.x, g.z);
          if (y === y && y > g.y) g.y = y;
        }
      }
      stats.live = live; stats.corpses = dead; stats.parked = parked; stats.bodies = bodies;

      const target = sys.target;
      if (live < target && t >= nextSpawn) {
        const fill = t < fillUntil;
        const tries = fill ? 4 : 1;
        for (let k = 0; k < tries && stats.live < target; k++) stats.live += trySpawn(nav, t, target - stats.live);
        nextSpawn = t + (fill ? 0 : 0.12);
      } else if (live > target && t >= trimAt) {
        // budget went down (density / quality / night / rain): retire the farthest calm one, one per half second
        trimAt = t + 0.5;
        let far = null, fd = -1;
        for (let i = 0; i < peds.length; i++) {
          const p = peds[i];
          if (p.state >= S_DOWN || !CALM[p.state]) continue;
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
      corpses.length = 0; incidents.length = 0;
    },
  };
  return sys;
}
