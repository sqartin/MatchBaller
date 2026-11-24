// wanted — the heat / wanted-level model. See ARCHITECTURE.md ("wanted").
// Crimes add heat; heat thresholds give the level 0..5. A crime only counts when somebody saw or heard it: a cop
// (always counts double) or a civilian within sight / earshot. Attacks on the police themselves always count.
// While a cop sees the player (or is very close) the state is 'pursuit'; out of sight it turns to 'search', a
// timer scaled by the level runs down and the level clears. Being spotted again returns to 'pursuit'.
//
// API beyond the contract
//   heat                      accumulated crime points (read-only);  THRESHOLDS, SEARCH_TIME, CRIME (exported tuning)
//   add(points, reason, { position?, force? }) → bool    false when ignored (suppressed / locked / no points)
//   crime(kind, { position?, victim?, always? }) → bool  a CRIME table entry with the witness test (missions may use it)
//   setLevel(n)               clamps to maxLevel; works while locked / suppressed (scripted levels)
//   lock(bool) / locked       frozen: crimes are ignored AND the level never cools down
//   lastKnownPosition         Vector3 (live): where the police last saw / heard of the player
//   searchProgress            0..1 elapsed share of the search timer (0 outside 'search');  searchTimeLeft (s)
//   seen                      a cop has the player in sight right now
//   timeSinceShot             seconds since the player last fired (police use it for the arrest rule)
//   reportSighting(position?) lets police / missions force "the player was seen now"
//   reset()                   silent clear (no sound), also runs on 'flow:newGame' / 'flow:respawned' / 'flow:menu'
//   dispose()
// Events: 'wanted:changed' { level, prev }, 'wanted:state' { state }, 'wanted:crime' { reason, points, witnessed: 'cop'|'civilian'|'victim' }.
// Audio: 'wanted_up' on a level-up, 'wanted_clear' when the search ends; music 'chase' while pursued at level ≥ 2
// ('tension' while searched), the previous score cue is restored afterwards.
import * as THREE from 'three';

export const THRESHOLDS = Object.freeze([0, 10, 30, 60, 100, 150]);
/** Seconds out of sight until the level clears, by level. */
export const SEARCH_TIME = Object.freeze([0, 12, 18, 26, 36, 48]);
/** points, witness radius (m), per-kind cooldown (s), minimum level it forces when it counts. */
export const CRIME = Object.freeze({
  gunfire:        { points: 4,  radius: 55, cooldown: 0.35, min: 0 },
  assault:        { points: 5,  radius: 35, cooldown: 0.5,  min: 0 },
  hitAndRun:      { points: 7,  radius: 40, cooldown: 0.4,  min: 0 },
  murder:         { points: 14, radius: 45, cooldown: 0,    min: 1 },
  gangKill:       { points: 6,  radius: 45, cooldown: 0,    min: 0 },
  carTheft:       { points: 10, radius: 35, cooldown: 1,    min: 1 },
  vehicleDestroyed: { points: 12, radius: 60, cooldown: 0.5, min: 1 },
  explosion:      { points: 20, radius: 90, cooldown: 1,    min: 2 },
  propertyDamage: { points: 1.5, radius: 25, cooldown: 1.5, min: 0 },
  copAssault:     { points: 12, radius: 0,  cooldown: 0.6,  min: 1 },
  copRam:         { points: 8,  radius: 0,  cooldown: 2,    min: 1 },
  copCarShot:     { points: 5,  radius: 0,  cooldown: 0.6,  min: 1 },
  copKill:        { points: 35, radius: 0,  cooldown: 0,    min: 2 },
  copCarTheft:    { points: 25, radius: 0,  cooldown: 0,    min: 2 },
});

const SIGHT_FOOT = 60, SIGHT_VEHICLE = 85, CLOSE = 14;
const SIGHT_INTERVAL = 0.2, GRACE = 2.5, MAX_RAYS = 3;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function createWanted(game) {
  const events = game.events;
  const offs = [];
  const cooldowns = {};
  for (const k in CRIME) cooldowns[k] = 0;
  const lastKnown = new THREE.Vector3();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3();
  const _rayOpts = { mask: 1 };
  const evChanged = { level: 0, prev: 0 };
  const evState = { state: 'none' };
  const evCrime = { reason: '', points: 0, witnessed: '' };

  let heat = 0, level = 0, state = 'none', maxLevel = 5;
  let locked = false, suppressed = false;
  let seen = false, sinceSeen = 0, searchT = 0, searchDur = 0;
  let sightT = 0, sightCursor = 0, sinceShot = 999;
  let musicMine = null, musicPrev = null, musicHeld = false;

  const real = (s) => !!s && !s.isStub;
  const player = () => game.player;
  function playerPos() {
    const p = player();
    const pos = p && p.position;
    return pos && Number.isFinite(pos.x) && Number.isFinite(pos.z) ? pos : null;
  }
  function isPlayer(e) {
    const p = player();
    if (!e || !p) return false;
    return e === p || e === p.character || e.kind === 'player' || (e.kind === 'vehicle' && (e === p.vehicle || e.isPlayerVehicle === true));
  }
  const isCopEntity = (e) => !!e && e.team === 'police';
  function chars() {
    const c = game.characters;
    return real(c) && Array.isArray(c.list) ? c.list : null;
  }
  const posOf = (ch) => (ch.vehicle && ch.vehicle.position) || ch.position;

  function los(from, to) {
    const ph = game.physics;
    if (!real(ph) || typeof ph.raycast !== 'function') return true;
    _a.set(from.x, num(from.y) + 1.5, from.z); _b.set(to.x, num(to.y) + 1.1, to.z);
    _rayOpts.mask = (ph.groups && ph.groups.STATIC) || 1;
    return !ph.raycast(_a, _b, _rayOpts);
  }

  /** 'cop' | 'civilian' | '' — who noticed something happening at `pos` within `radius`. */
  function witness(pos, radius, victim) {
    const list = chars();
    if (!list || !pos) return '';
    const r2 = radius * radius;
    let civ = false, rays = 0;
    for (let i = 0; i < list.length; i++) {
      const ch = list[i];
      if (!ch || ch.alive === false || ch === victim || isPlayer(ch)) continue;
      const cop = ch.team === 'police';
      if (!cop && (civ || ch.team !== 'civilian')) continue;
      const p = posOf(ch);
      if (!p) continue;
      const dx = p.x - pos.x, dz = p.z - pos.z, d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      // earshot (half the radius) needs no line of sight; beyond that the witness has to see it
      if (d2 > r2 * 0.25) { if (rays >= 6) continue; rays++; if (!los(p, pos)) continue; }
      if (cop) return 'cop';
      civ = true;
    }
    return civ ? 'civilian' : '';
  }

  function setState(next) {
    if (next === state) return;
    state = next;
    if (next !== 'search') { searchT = 0; searchDur = 0; }
    evState.state = next;
    events.emit('wanted:state', evState);
    syncMusic();
  }

  function syncMusic() {
    const audio = game.audio;
    if (!real(audio) || typeof audio.music !== 'function') return;
    const want = level >= 2 && state === 'pursuit' ? 'chase' : level >= 2 && state === 'search' ? 'tension' : null;
    if (want) {
      if (!musicHeld) { musicPrev = audio.cue === undefined ? null : audio.cue; musicHeld = true; }
      else if (audio.cue !== undefined && audio.cue !== musicMine) { musicPrev = audio.cue; }   // somebody else changed it
      if (musicMine !== want || audio.cue !== want) { musicMine = want; audio.music(want); }
    } else if (musicHeld) {
      const ours = audio.cue === undefined || audio.cue === musicMine;
      musicHeld = false; musicMine = null;
      if (ours) audio.music(musicPrev || null);
      musicPrev = null;
    }
  }

  function applyLevel(next, silent) {
    next = Math.max(0, Math.min(maxLevel, Math.round(num(next))));
    if (next === level) return;
    const prev = level;
    level = next;
    if (level === 0) {
      heat = 0; seen = false;
      setState('none');
    } else {
      if (prev === 0) {
        const pp = playerPos();
        if (pp) lastKnown.copy(pp);
        sinceSeen = 0;
        setState('pursuit');
      } else if (level > prev && state === 'search') { searchT = 0; searchDur = SEARCH_TIME[level]; }
      syncMusic();
    }
    if (!silent && real(game.audio)) {
      if (level > prev) game.audio.play('wanted_up');
      else if (level === 0) game.audio.play('wanted_clear');
    }
    evChanged.level = level; evChanged.prev = prev;
    events.emit('wanted:changed', evChanged);
  }

  function levelForHeat(h) {
    let l = 0;
    for (let i = 1; i < THRESHOLDS.length; i++) if (h >= THRESHOLDS[i]) l = i;
    return l;
  }

  function noticed(position) {
    const pp = position || playerPos();
    if (pp) lastKnown.set(pp.x, num(pp.y), pp.z);
    sinceSeen = 0;
    if (level > 0 && state !== 'pursuit') setState('pursuit');
  }

  function add(points, reason, opts) {
    points = num(points);
    if (points <= 0 || ((suppressed || locked) && !(opts && opts.force))) return false;
    heat = Math.min(THRESHOLDS[5] + 40, heat + points);
    const minLevel = opts && opts.min ? opts.min : 0;
    let next = Math.max(levelForHeat(heat), minLevel, level);
    next = Math.min(next, maxLevel);
    if (next > 0 && heat < THRESHOLDS[next]) heat = THRESHOLDS[next];
    if (next !== level) applyLevel(next, false);
    if (level > 0) noticed(opts && opts.position);
    return true;
  }

  function crime(kind, opts) {
    const def = CRIME[kind];
    if (!def || suppressed || locked) return false;
    if (cooldowns[kind] > 0) return false;
    const pos = (opts && opts.position) || playerPos();
    if (!pos) return false;
    let who = opts && opts.always ? 'victim' : '';
    if (!who || def.radius > 0) {
      const w = def.radius > 0 ? witness(pos, def.radius, opts && opts.victim) : '';
      if (w === 'cop' || !who) who = w;
    }
    if (!who) return false;
    cooldowns[kind] = def.cooldown;
    const pts = def.points * (who === 'cop' ? 2 : 1);
    _opts.position = playerPos(); _opts.min = def.min; _opts.force = false;
    const ok = add(pts, kind, _opts);
    evCrime.reason = kind; evCrime.points = pts; evCrime.witnessed = who;
    events.emit('wanted:crime', evCrime);
    return ok;
  }
  const _opts = { position: null, min: 0, force: false };
  const _copts = { position: null, victim: null, always: false };
  function commit(kind, position, victim, always) {
    _copts.position = position || null; _copts.victim = victim || null; _copts.always = !!always;
    return crime(kind, _copts);
  }

  // ------------------------------------------------------------------ sight
  function scanSight() {
    const pp = playerPos();
    const list = chars();
    if (!pp || !list || !list.length) return false;
    const p = player();
    const range = p && p.inVehicle ? SIGHT_VEHICLE : SIGHT_FOOT;
    const r2 = range * range, n = list.length;
    let rays = 0;
    for (let k = 0; k < n; k++) {
      const ch = list[(sightCursor + k) % n];
      if (!ch || ch.team !== 'police' || ch.alive === false) continue;
      const cp = posOf(ch);
      if (!cp) continue;
      const dx = cp.x - pp.x, dz = cp.z - pp.z, d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      if (d2 < CLOSE * CLOSE) return true;
      if (rays >= MAX_RAYS) { sightCursor = (sightCursor + k) % n; return false; }
      rays++;
      if (los(cp, pp)) return true;
    }
    sightCursor = 0;
    return false;
  }

  function reset() {
    const prev = level;
    heat = 0; seen = false; sinceSeen = 0; sinceShot = 999; downed = false; lastPoliceCar = null;
    for (const k in cooldowns) cooldowns[k] = 0;
    if (prev !== 0) applyLevel(0, true);
    else { setState('none'); syncMusic(); }
  }

  // ------------------------------------------------------------------ crime sources
  function onShot(e) {
    if (!e || !isPlayer(e.owner) || e.weapon === 'fist') return;
    sinceShot = 0;
    commit('gunfire', e.position, null, false);
  }
  function onHit(e) {
    if (!e || !isPlayer(e.owner) || !e.target || isPlayer(e.target)) return;
    const t = e.target;
    if (t.kind === 'vehicle') {
      if (isCopEntity(t)) commit('copCarShot', t.position, null, true);
      return;
    }
    if (isCopEntity(t)) commit('copAssault', t.position, null, true);
    else if (t.team === 'civilian') commit('assault', t.position, null, false);
  }
  function onKill(e) {
    if (!e || !isPlayer(e.owner) || !e.victim || isPlayer(e.victim)) return;
    const v = e.victim;
    if (v.kind === 'vehicle') {
      commit(e.weapon === 'explosion' ? 'explosion' : 'vehicleDestroyed', v.position, null, isCopEntity(v));
      return;
    }
    if (isCopEntity(v)) commit('copKill', v.position, v, true);
    else if (v.team === 'civilian') commit('murder', v.position, v, false);
    else if (v.team === 'gang') commit('gangKill', v.position, v, false);
  }
  function onRunOver(e) {
    if (!e || !e.character || !isPlayer(e.vehicle) || num(e.speed) < 3 || isPlayer(e.character)) return;
    const c = e.character;
    if (isCopEntity(c)) commit('copAssault', c.position, null, true);
    else if (c.team === 'civilian') commit('hitAndRun', c.position, null, false);
  }
  function onCarjack(e) {
    if (!e || !e.vehicle) return;
    if (isCopEntity(e.vehicle) || isCopEntity(e.victim)) commit('copCarTheft', e.vehicle.position, null, true);
    else if (e.victim) commit('carTheft', e.vehicle.position, null, true);   // the driver thrown out is the witness
    else commit('carTheft', e.vehicle.position, null, false);
  }
  function onCollision(e) {
    if (!e || num(e.speed) < 5) return;
    const a = e.vehicle, b = e.otherEntity;
    if (!a || !b || b.kind !== 'vehicle') return;
    const mine = isPlayer(a) ? a : isPlayer(b) ? b : null;
    const cop = mine === a ? b : a;
    if (!mine || !isCopEntity(cop) || !cop.driver) return;
    // only when the player drives into them: the player's velocity must point at the police car
    const v = mine.velocity, dx = cop.position.x - mine.position.x, dz = cop.position.z - mine.position.z;
    if (!v || v.x * dx + v.z * dz < 4 * Math.hypot(dx, dz)) return;
    commit('copRam', cop.position, null, true);
  }
  function onProp(e) {
    if (!e || !isPlayer(e.by) || num(e.speed, 5) < 4) return;
    commit('propertyDamage', e.position, null, false);
  }
  function onEnterVehicle(e) {
    // taking an empty parked police car is noticed too
    if (e && e.vehicle && isCopEntity(e.vehicle) && e.vehicle !== lastPoliceCar) { lastPoliceCar = e.vehicle; commit('copCarTheft', e.vehicle.position, null, false); }
  }
  let lastPoliceCar = null, downed = false;

  const wanted = {
    name: 'wanted',
    THRESHOLDS, SEARCH_TIME, CRIME,
    get level() { return level; },
    get heat() { return heat; },
    get state() { return state; },
    get locked() { return locked; },
    get maxLevel() { return maxLevel; },
    set maxLevel(v) {
      maxLevel = Math.max(0, Math.min(5, Math.round(num(v, 5))));
      if (level > maxLevel) { heat = Math.min(heat, THRESHOLDS[maxLevel]); applyLevel(maxLevel, true); }
    },
    get suppressed() { return suppressed; },
    set suppressed(v) { suppressed = !!v; },
    get seen() { return seen; },
    get timeSinceShot() { return sinceShot; },
    lastKnownPosition: lastKnown,
    get searchProgress() { return state === 'search' && searchDur > 0 ? Math.min(1, searchT / searchDur) : 0; },
    get searchTimeLeft() { return state === 'search' ? Math.max(0, searchDur - searchT) : 0; },

    setLevel(n) {
      n = Math.max(0, Math.min(maxLevel, Math.round(num(n))));
      if (n === 0) { wanted.clear(); return; }
      heat = THRESHOLDS[n];
      if (n !== level) applyLevel(n, false);
      noticed(null);
    },
    add, crime,
    clear() { if (level !== 0) applyLevel(0, false); else { heat = 0; setState('none'); } },
    lock(on) { locked = on !== false; },
    reportSighting(position) { if (level > 0) { seen = true; noticed(position || null); } },
    reset,

    init() {
      const on = (n, f) => offs.push(events.on(n, f));
      on('combat:shot', onShot); on('combat:hit', onHit); on('combat:kill', onKill);
      on('character:hitByVehicle', onRunOver); on('player:carjack', onCarjack);
      on('player:enterVehicle', onEnterVehicle);
      on('vehicle:collision', onCollision); on('prop:knocked', onProp);
      on('flow:newGame', reset); on('flow:respawned', reset); on('flow:menu', reset);
      on('player:wasted', () => { downed = true; seen = false; });
      on('player:busted', () => { downed = true; seen = false; });
      on('player:spawned', () => { if (downed) { downed = false; reset(); } });
    },

    update(dt) {
      dt = num(dt);
      if (dt <= 0) return;
      sinceShot += dt;
      for (const k in cooldowns) if (cooldowns[k] > 0) cooldowns[k] -= dt;
      if (level === 0) return;
      sightT -= dt;
      if (sightT <= 0) {
        sightT = SIGHT_INTERVAL;
        const p = player();
        seen = !(p && (p.busted || p.wasted)) && scanSight();
        if (seen) noticed(null);
      }
      if (seen) return;
      sinceSeen += dt;
      if (state === 'pursuit') {
        if (sinceSeen >= GRACE) { searchT = 0; searchDur = SEARCH_TIME[level]; setState('search'); }
      } else if (state === 'search' && !locked) {
        searchT += dt;
        if (searchT >= searchDur) applyLevel(0, false);
      }
    },

    dispose() {
      for (const off of offs) { if (typeof off === 'function') off(); }
      offs.length = 0;
      reset();
    },
  };
  return wanted;
}
