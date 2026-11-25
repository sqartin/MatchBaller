// wanted — the heat / wanted-level model. See ARCHITECTURE.md ("wanted").
// Crimes add heat; heat thresholds give the level 0..5. A crime only counts when somebody saw or heard it:
//   · a cop (patrols included) within sight (COP_SIGHT m with line of sight, or earshot) → counts at once, double;
//   · a civilian witness phones the police: after REPORT_DELAY s the crime is reported (stars + last known position)
//     unless the witness is killed or scared off first (the player walks up to them with a gun drawn, or hurts them).
//     While the police are already in pursuit, civilian-witnessed crimes count at once.
//   · attacks on the police themselves always count.
// Each crime kind has a `cap`: the highest level it can push the heat to on its own (gunfire → 3, a cop killed → 5 …),
// so 5 stars need severe crimes (killing several cops, blowing things up, downing the helicopter).
// Pursuit escalation: every ESCALATE[level] s of continued pursuit (cops see the player) the level rises by one, up to 4.
// While a cop sees the player (or is very close) the state is 'pursuit'; out of sight it turns to 'search', a
// timer scaled by the level runs down and the level clears. Being spotted again returns to 'pursuit'.
//
// API beyond the contract
//   heat                      accumulated crime points (read-only);  THRESHOLDS, SEARCH_TIME, CRIME (exported tuning)
//   add(points, reason, { position?, force? }) → bool    false when ignored (suppressed / locked / no points)
//   crime(kind, { position?, victim?, always?, reporter? }) → bool  a CRIME table entry with the witness test (missions may
//                             use it); reporter = a civilian who saw it and will phone it in (e.g. a carjacked driver)
//   setLevel(n)               clamps to maxLevel; works while locked / suppressed (scripted levels)
//   lock(bool) / locked       frozen: crimes are ignored AND the level never cools down
//   lastKnownPosition         Vector3 (live): where the police last saw / heard of the player
//   searchProgress            0..1 elapsed share of the search timer (0 outside 'search');  searchTimeLeft (s)
//   seen                      a cop has the player in sight right now
//   timeSinceShot             seconds since the player last fired (police use it for the arrest rule)
//   reportSighting(position?) lets police / missions force "the player was seen now"
//   reset()                   silent clear (no sound), also runs on 'flow:newGame' / 'flow:respawned' / 'flow:menu'
//   pursuitTime               seconds of pursuit at the current level;  escalation 0..1 progress to the next time step
//   reports                   live array of pending civilian calls { witness, kind, points, t, delay, position }
//   ESCALATE, REPORT_DELAY, COP_SIGHT (exported tuning)
//   holdMin(level, seconds)   minimum-level floor (restricted areas, e.g. the military base): the level cannot drop below
//                             `level` (search expiry, clear(), maxLevel aside) until `seconds` have run out; calling it again
//                             keeps the longer of the two timers, so calling it every frame while inside an area holds the
//                             floor there and for `seconds` after leaving. holdMin(0) drops it; reset() (respawn / new game)
//                             drops it too. The search timer keeps running under the floor, so an evaded search ends the
//                             moment the floor expires.
//   holdLevel, holdTime       current floor level (0 = none) and seconds left
//   dispose()
//   violent                   bool: the police know of a violent crime (shooting, killing, armed assault, running people
//                             over, attacking the police, explosions) in the current wanted episode (cleared at level 0).
//                             police.js uses it: violent → officers shoot on sight; otherwise they try to arrest.
//   timeSinceViolent          seconds since the police learnt of the last violent crime (999 when none)
//   VIOLENT                   { kind: true } the violent crime kinds; crime() opts.violent (bool) overrides it per call
//                             (fist fights count as 'assault' but are not violent → arrest, not gunfire)
//   markViolent()             police / missions: the player resisted (drew a gun on officers…) → violent from now on
// Events: 'wanted:changed' { level, prev }, 'wanted:state' { state },
//         'wanted:crime' { reason, points, witnessed: 'cop'|'civilian'|'victim', violent, witness (Character|null: the cop
//                          who saw it when witnessed === 'cop'), position (Vector3, reused) },
//         'wanted:report' { state: 'calling'|'reported'|'cancelled', witness, kind } (payload reused),
//         'wanted:escalated' { level } (time-based step).
// Audio: 'wanted_up' on a level-up, 'wanted_clear' when the search ends; music 'chase' while pursued at level ≥ 2
// ('tension' while searched), the previous score cue is restored afterwards.
import * as THREE from 'three';

export const THRESHOLDS = Object.freeze([0, 10, 30, 60, 100, 150]);
/** Seconds out of sight until the level clears, by level. */
export const SEARCH_TIME = Object.freeze([0, 20, 26, 34, 44, 55]);
/** Seconds of continued pursuit before the level steps up by one (index = current level; 0 = never). */
export const ESCALATE = Object.freeze([0, 60, 70, 80, 0, 0]);
/** A civilian witness needs this long (random in the range) to call the police. */
export const REPORT_DELAY = Object.freeze([3, 6.5]);
/** Cops notice crimes this far away when they have a line of sight. */
export const COP_SIGHT = 70;
/** points, witness radius (m), per-kind cooldown (s), minimum level it forces when it counts, highest level it can reach alone. */
export const CRIME = Object.freeze({
  gunfire:        { points: 4,  radius: 55, cooldown: 0.35, min: 0, cap: 3 },
  assault:        { points: 5,  radius: 35, cooldown: 0.5,  min: 0, cap: 3 },
  hitAndRun:      { points: 7,  radius: 40, cooldown: 0.4,  min: 0, cap: 3 },
  murder:         { points: 14, radius: 45, cooldown: 0,    min: 1, cap: 4 },
  gangKill:       { points: 6,  radius: 45, cooldown: 0,    min: 0, cap: 3 },
  carTheft:       { points: 10, radius: 35, cooldown: 1,    min: 1, cap: 3 },
  vehicleDestroyed: { points: 12, radius: 60, cooldown: 0.5, min: 1, cap: 4 },
  explosion:      { points: 20, radius: 90, cooldown: 1,    min: 2, cap: 5 },
  propertyDamage: { points: 1.5, radius: 25, cooldown: 1.5, min: 0, cap: 2 },
  copAssault:     { points: 12, radius: 0,  cooldown: 0.6,  min: 1, cap: 4 },
  copRam:         { points: 8,  radius: 0,  cooldown: 2,    min: 1, cap: 4 },
  copCarShot:     { points: 5,  radius: 0,  cooldown: 0.6,  min: 1, cap: 4 },
  copKill:        { points: 35, radius: 0,  cooldown: 0,    min: 2, cap: 5 },
  copCarTheft:    { points: 25, radius: 0,  cooldown: 0,    min: 2, cap: 4 },
  copAirDown:     { points: 80, radius: 0,  cooldown: 0,    min: 4, cap: 5 },     // police helicopter shot down
  armorDown:      { points: 60, radius: 0,  cooldown: 0,    min: 4, cap: 5 },     // police armour destroyed
});
/** Crimes the police answer with gunfire (the rest: chase + arrest unless the player resists). */
export const VIOLENT = Object.freeze({
  gunfire: true, assault: true, hitAndRun: true, murder: true, gangKill: true, vehicleDestroyed: true, explosion: true,
  copAssault: true, copRam: true, copCarShot: true, copKill: true, copAirDown: true, armorDown: true,
});

const SIGHT_FOOT = 60, SIGHT_VEHICLE = 85, CLOSE = 14;
const SIGHT_INTERVAL = 0.2, GRACE = 2.5, MAX_RAYS = 3;
const MAX_REPORTS = 6, SCARE_DIST = 6, REPORT_MERGE = 30;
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
  const evCrime = { reason: '', points: 0, witnessed: '', violent: false, witness: null, position: new THREE.Vector3() };
  let violent = false, sinceViolent = 999;
  const evReport = { state: '', witness: null, kind: '' };
  const evEsc = { level: 0 };
  const reports = [];                 // live pending calls (pooled objects below)
  const reportPool = [];
  for (let i = 0; i < MAX_REPORTS; i++) reportPool.push({ witness: null, kind: '', points: 0, min: 0, cap: 5, t: 0, delay: 0, violent: false, position: new THREE.Vector3() });
  let lastWitness = null, pursuitT = 0, notifyT = 0;

  let heat = 0, level = 0, state = 'none', maxLevel = 5;
  let locked = false, suppressed = false;
  let holdLvl = 0, holdT = 0;          // minimum-level floor (holdMin)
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

  /** 'cop' | 'civilian' | '' — who noticed something happening at `pos` within `radius` (cops: up to COP_SIGHT with a
   *  line of sight). The (first) witness character is left in lastWitness. */
  function witness(pos, radius, victim) {
    lastWitness = null;
    const list = chars();
    if (!list || !pos) return '';
    const r2 = radius * radius, rc = Math.max(radius, COP_SIGHT), rc2 = rc * rc;
    // cops first, with their own ray budget (a crowd of pedestrians must not use up the rays before an officer is tested)
    let rays = 0;
    for (let i = 0; i < list.length; i++) {
      const ch = list[i];
      if (!ch || ch.team !== 'police' || ch.alive === false || ch === victim || isPlayer(ch)) continue;
      const p = posOf(ch);
      if (!p) continue;
      const dx = p.x - pos.x, dz = p.z - pos.z, d2 = dx * dx + dz * dz;
      if (d2 > rc2) continue;
      // earshot (half the radius, at least 12 m) needs no line of sight; beyond that the officer has to see it
      if (d2 > Math.max(r2 * 0.25, 144)) { if (rays >= 8) continue; rays++; if (!los(p, pos)) continue; }
      lastWitness = ch; return 'cop';
    }
    let civ = null;
    rays = 0;
    for (let i = 0; i < list.length && !civ; i++) {
      const ch = list[i];
      if (!ch || ch.team !== 'civilian' || ch.alive === false || ch === victim || isPlayer(ch)) continue;
      const p = posOf(ch);
      if (!p) continue;
      const dx = p.x - pos.x, dz = p.z - pos.z, d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      if (d2 > r2 * 0.25) { if (rays >= 6) continue; rays++; if (!los(p, pos)) continue; }
      civ = ch;
    }
    lastWitness = civ;
    return civ ? 'civilian' : '';
  }

  // ------------------------------------------------------------------ civilian phone calls
  function emitReport(state, r) {
    evReport.state = state; evReport.witness = r ? r.witness : null; evReport.kind = r ? r.kind : '';
    events.emit('wanted:report', evReport);
    evReport.witness = null;
  }
  function queueReport(kind, def, pts, who, position, minLvl, viol) {
    // merge into a call that is already being made (same witness, or nearby)
    for (let i = 0; i < reports.length; i++) {
      const r = reports[i];
      if (r.witness === who || r.position.distanceToSquared(position) < REPORT_MERGE * REPORT_MERGE) {
        r.points += pts; if (minLvl > r.min) r.min = minLvl; if (def.cap > r.cap) r.cap = def.cap; if (viol) r.violent = true;
        if (CRIME[kind].points > CRIME[r.kind].points) r.kind = kind;
        return true;
      }
    }
    const r = reportPool.pop();
    if (!r) return false;
    r.witness = who; r.kind = kind; r.points = pts; r.min = minLvl; r.cap = def.cap; r.t = 0; r.violent = !!viol;
    r.delay = REPORT_DELAY[0] + game.rng.next() * (REPORT_DELAY[1] - REPORT_DELAY[0]);
    r.position.set(position.x, num(position.y), position.z);
    reports.push(r);
    emitReport('calling', r);
    const ui = game.ui;
    if (notifyT <= 0 && real(ui) && typeof ui.notify === 'function') { notifyT = 8; ui.notify('Bir tanık polisi arıyor!', { icon: 'police', seconds: 3 }); }
    return true;
  }
  function dropReport(i, state) {
    const r = reports[i];
    reports.splice(i, 1);
    if (state) emitReport(state, r);
    r.witness = null;
    reportPool.push(r);
  }
  function scared(w) {
    const p = player(), pp = playerPos();
    if (!p || !pp || !w.position) return false;
    const inv = p.inventory, armed = !!inv && inv.current && inv.current !== 'fist';
    if (!armed || p.inVehicle) return false;
    const dx = w.position.x - pp.x, dz = w.position.z - pp.z;
    return dx * dx + dz * dz < SCARE_DIST * SCARE_DIST;
  }
  function updateReports(dt) {
    for (let i = reports.length - 1; i >= 0; i--) {
      const r = reports[i], w = r.witness;
      if (suppressed || locked) { dropReport(i, 'cancelled'); continue; }
      if (!w || w.alive === false || w.state === 'dead' || scared(w)) { dropReport(i, 'cancelled'); continue; }
      r.t += dt;
      if (r.t < r.delay) continue;
      _opts.position = r.position; _opts.min = r.min; _opts.cap = r.cap; _opts.force = false;
      if (add(r.points, r.kind, _opts) && r.violent) markViolent();
      _opts.position = null;
      dropReport(i, 'reported');
    }
  }
  function cancelReportsBy(ch) {
    for (let i = reports.length - 1; i >= 0; i--) if (reports[i].witness === ch) dropReport(i, 'cancelled');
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
    if (holdT > 0 && next < level && next < holdLvl) next = Math.min(level, Math.max(next, Math.min(holdLvl, maxLevel)));
    if (next === level) return;
    const prev = level;
    level = next;
    pursuitT = 0;
    if (level === 0) {
      heat = 0; seen = false; violent = false;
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
    const cap = opts && opts.cap >= 1 && opts.cap < 5 ? opts.cap : 5;
    const room = cap < 5 ? Math.max(heat, THRESHOLDS[cap + 1] - 0.5) : THRESHOLDS[5] + 40;
    heat = Math.min(room, heat + points);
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
    const reporter = opts && opts.reporter && opts.reporter.alive !== false ? opts.reporter : null;
    const viol = opts && typeof opts.violent === 'boolean' ? opts.violent : !!VIOLENT[kind];
    let who = opts && opts.always ? 'victim' : '';
    let wch = null;
    if (!who || def.radius > 0 || reporter) {
      const w = def.radius > 0 || reporter ? witness(pos, Math.max(def.radius, 1), opts && opts.victim) : '';
      if (w === 'cop' || !who) { who = w; wch = lastWitness; }
      if (who !== 'cop' && reporter) { who = 'civilian'; wch = reporter; }
    }
    if (!who) return false;
    cooldowns[kind] = def.cooldown;
    const pts = def.points * (who === 'cop' ? 2 : 1);
    let ok;
    // a crime the police know about always means at least one star (they come looking), minor mischief excepted
    const minLvl = Math.max(def.min, def.points >= 4 ? 1 : 0);
    if (who === 'civilian' && wch && !(level > 0 && state === 'pursuit')) ok = queueReport(kind, def, pts, wch, pos, minLvl, viol);
    else {
      _opts.position = playerPos(); _opts.min = minLvl; _opts.cap = def.cap; _opts.force = false;
      ok = add(pts, kind, _opts);
      if (ok && viol && level > 0) markViolent();
    }
    evCrime.reason = kind; evCrime.points = pts; evCrime.witnessed = who; evCrime.violent = viol;
    evCrime.witness = who === 'cop' ? wch : null;
    evCrime.position.set(pos.x, num(pos.y), pos.z);
    events.emit('wanted:crime', evCrime);
    evCrime.witness = null;
    return ok;
  }
  const _opts = { position: null, min: 0, cap: 5, force: false };
  const _copts = { position: null, victim: null, always: false, reporter: null, violent: undefined };
  function commit(kind, position, victim, always, reporter, viol) {
    _copts.position = position || null; _copts.victim = victim || null; _copts.always = !!always; _copts.reporter = reporter || null;
    _copts.violent = typeof viol === 'boolean' ? viol : undefined;
    const r = crime(kind, _copts);
    _copts.reporter = null; _copts.victim = null; _copts.violent = undefined;
    return r;
  }
  function markViolent() { violent = true; sinceViolent = 0; }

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
    heat = 0; seen = false; sinceSeen = 0; sinceShot = 999; downed = false; lastPoliceCar = null; pursuitT = 0;
    violent = false; sinceViolent = 999;
    holdLvl = 0; holdT = 0;
    while (reports.length) dropReport(reports.length - 1, '');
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
    else if (t.team === 'civilian') {
      if (reports.length) cancelReportsBy(t);        // hurting a caller ends the call (they run / drop the phone)
      commit('assault', t.position, t, false, null, e.weapon !== 'fist');      // a fist fight: arrest, not gunfire
    }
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
    else if (e.victim) commit('carTheft', e.vehicle.position, null, false, e.victim);   // the driver thrown out calls the police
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
    get violent() { return violent && level > 0; },
    get timeSinceViolent() { return sinceViolent; },
    VIOLENT,
    markViolent() { if (level > 0) markViolent(); },
    lastKnownPosition: lastKnown,
    get searchProgress() { return state === 'search' && searchDur > 0 ? Math.min(1, searchT / searchDur) : 0; },
    get searchTimeLeft() { return state === 'search' ? Math.max(0, searchDur - searchT) : 0; },
    get pursuitTime() { return pursuitT; },
    get escalation() { const e = ESCALATE[level]; return e > 0 && level < maxLevel ? Math.min(1, pursuitT / e) : 0; },
    reports, ESCALATE, REPORT_DELAY, COP_SIGHT,

    setLevel(n) {
      n = Math.max(0, Math.min(maxLevel, Math.round(num(n))));
      if (n === 0) { wanted.clear(); return; }
      heat = THRESHOLDS[n];
      if (n !== level) applyLevel(n, false);
      noticed(null);
    },
    add, crime,
    clear() { if (level !== 0) applyLevel(0, false); else { heat = 0; setState('none'); } },
    holdMin(n, seconds) {
      n = Math.max(0, Math.min(5, Math.round(num(n))));
      const s = Math.max(0, num(seconds));
      if (n <= 0 || s <= 0) { holdLvl = 0; holdT = 0; return; }
      if (n > holdLvl || holdT <= 0) holdLvl = n;
      if (s > holdT) holdT = s;
    },
    get holdLevel() { return holdT > 0 ? holdLvl : 0; },
    get holdTime() { return holdT; },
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
      if (sinceViolent < 999) sinceViolent += dt;
      if (notifyT > 0) notifyT -= dt;
      for (const k in cooldowns) if (cooldowns[k] > 0) cooldowns[k] -= dt;
      if (reports.length) updateReports(dt);
      if (holdT > 0) { holdT -= dt; if (holdT <= 0) { holdT = 0; holdLvl = 0; } }
      if (level === 0) return;
      sightT -= dt;
      if (sightT <= 0) {
        sightT = SIGHT_INTERVAL;
        const p = player();
        seen = !(p && (p.busted || p.wasted)) && scanSight();
        if (seen) noticed(null);
      }
      if (state === 'pursuit' && sinceSeen < GRACE && !locked && !suppressed) {
        // time-based escalation: the longer the chase goes on, the heavier the response (up to 4 stars)
        const e = ESCALATE[level];
        if (e > 0 && level < Math.min(4, maxLevel)) {
          pursuitT += dt;
          if (pursuitT >= e) {
            const next = level + 1;
            heat = Math.max(heat, THRESHOLDS[next]);
            applyLevel(next, false);
            evEsc.level = level; events.emit('wanted:escalated', evEsc);
          }
        }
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
