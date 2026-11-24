// Mission context `m`: everything a mission script (`async run(m)`) touches. Every awaitable is abort-safe: when the
// mission fails / is aborted each pending await rejects with a MissionAbort, and everything created through `m`
// (vehicles, npcs, pickups, markers, blips, timers, listeners, world tweaks) is undone by m._cleanup().
// Waits are driven by the missions system's update (game time), never by wall-clock timers.
//
// m.game, m.def, m.isRetry, m.player, m.cast { 'Speaker name': npc }      (speakers turn + gesture while talking)
// Geometry   m.poi(name) · m.point(poiName | {x,z} | entity) → {x,z,yaw} · m.offset(p, right, forward) · m.groundY(x,z)
//            m.along(from, to, metres) → point on the road route · m.dist(a, b)
// Flow       m.wait(sec) · m.until(fn, { solve? }) · m.frame() · m.every(fn(dt)) → off · m.on(event, fn) · m.onCleanup(fn)
// Story      m.title() · m.objective(text|null) · m.notify(text) · m.dialogue(lines, { cast? }) · m.say(who, text)
//            m.aside(asyncFn) · m.banner(opts) · m.phone(lines) · m.cutscene(shots) · m.intro(shots) (skipped on retry) · m.fade(alpha, sec)       (cutscene.js)
// Goals      m.blip(target, { type, marker, color, radius, route, label, next }) → { remove() }
//            m.reach(target, radius, { onFoot, inVehicle (true | Vehicle), stop, marker, when, text }) · m.enter(vehicle, text)
//            m.timer(sec, label, { reason }) → { remaining, add(s), set(s), stop() } · m.counter(label, valueOrNull)
//            m.failIf(fn, reason) → off · m.fail(reason)
// World      m.spawnVehicle(type, where, { yaw, color, mode, plate, health, critical, locked, driver }) · m.driver(vehicle)
//            m.spawnNpc({ preset, name, team, at, yaw, weapon, health, accuracy, behavior, critical, vehicle, seat })
//            m.hostiles(npcs) → { list, alive(), attack(target), untilDead() } · m.spawnPickup(type, where, opts)
//            m.setTime(h, pause?) · m.setWeather(type, sec) · m.density(traffic, peds) · m.music(cue) · m.reserve(poiName)
//            m.wanted { level, set(n), lock(b), cap(n), suppress(b), untilClear() }
// Player     m.putPlayer(where) · m.seatPlayer(vehicle) · m.freeze(bool) · m.give(weapon, ammo) · m.bonus(money)
// Tests      every goal carries a `solve` used by game.missions.debug (see missions.js).
import { createActors } from './actors.js';
import { installCutscenes } from './cutscene.js';

export class MissionAbort extends Error {
  constructor(kind, reason) { super(reason || kind); this.kind = kind; this.reason = reason || ''; this.isMissionAbort = true; }
}

const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const noop = () => {};
const quiet = (p) => { p.catch(noop); return p; };
const NO_HUD = { setVisible: noop, setObjective: noop, setTimer: noop, setCounter: noop };

export function createContext(game, def, opts) {
  const pilot = opts.pilot;
  const actors = createActors(game);
  const waiters = [], tickers = [], fails = [], timers = [], cleanups = [], handles = [];
  const vehicles = [], npcs = [], pickups = [];
  let ended = null, lastFade = 0, pilotT = 0, bonus = 0;
  const saved = {}, lastCounter = ['', null];

  const sys = (name) => (real(game[name]) ? game[name] : null);
  const hud = () => { const ui = sys('ui'); return ui && ui.hud ? ui.hud : NO_HUD; };
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('missions', 'cleanup', err); return undefined; } };

  // ------------------------------------------------------------------ awaitables
  function waiter(tick, solve, kind) {
    if (ended) return quiet(Promise.reject(ended));
    return quiet(new Promise((resolve, reject) => { waiters.push({ tick, solve: solve || null, kind: kind || 'goal', resolve, reject }); }));
  }
  /** Wrap a foreign promise (ui.subtitle, ui.fade …) so it rejects on abort. */
  function guard(promise) {
    let done = false;
    Promise.resolve(promise).then(() => { done = true; }, () => { done = true; });
    return waiter(() => done, null, 'ext');
  }
  function end(err) {
    if (ended) return;
    ended = err;
    const list = waiters.splice(0);
    for (const w of list) w.reject(err);
    if (err && err.kind === 'fail' && m._onFail) m._onFail(err);
  }
  function fail(reason) { end(new MissionAbort('fail', reason || 'Görev başarısız.')); }

  // ------------------------------------------------------------------ geometry
  function groundY(x, z) {
    const w = game.world;
    if (!w) return 0;
    const f = typeof w.surfaceY === 'function' ? w.surfaceY : w.heightAt;
    return num(typeof f === 'function' ? safe(() => f(x, z)) : 0);
  }
  function poi(name) {
    const w = game.world;
    const p = w && typeof w.poi === 'function' ? safe(() => w.poi(name)) : null;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) return { x: p.x, z: p.z, yaw: num(p.yaw), name };
    const pp = game.player && game.player.position;
    return { x: num(pp && pp.x), z: num(pp && pp.z), yaw: 0, name };
  }
  function point(t) {
    if (typeof t === 'string') return poi(t);
    if (Array.isArray(t)) return { x: t[0], z: t[t.length > 2 ? 2 : 1], yaw: 0 };
    if (t && t.position) return { x: t.position.x, z: t.position.z, yaw: num(t.yaw) };
    return { x: num(t && t.x), z: num(t && t.z), yaw: num(t && t.yaw) };
  }
  /** `right` metres to the right of p's heading (kerb POIs: toward the building), `forward` metres ahead. */
  function offset(p, right = 0, forward = 0) {
    const q = point(p), s = Math.sin(q.yaw), c = Math.cos(q.yaw);
    return { x: q.x - c * right + s * forward, z: q.z + s * right + c * forward, yaw: q.yaw };
  }
  // allocation-free coordinate readers for per-frame checks (strings resolve through the POI table)
  const xz = (t) => (typeof t === 'string' ? game.world.poi(t) || game.player.position : t && t.position ? t.position : t);
  const dist = (a, b) => { const p = xz(a), q = xz(b); return Math.hypot(p.x - q.x, p.z - q.z); };
  function along(from, to, metres) {
    const a = point(from), b = point(to), nav = game.world && game.world.nav;
    let path = null;
    try { if (nav && nav.findPath) path = nav.findPath(a, b); } catch (e) { path = null; }
    if (!path || path.length < 2) path = [a, b];
    let left = metres;
    for (let i = 0; i < path.length - 1; i++) {
      const p = path[i], q = path[i + 1], d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d >= left && d > 0.01) { const k = left / d; return { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, yaw: Math.atan2(q.x - p.x, q.z - p.z) }; }
      left -= d;
    }
    const n = path.length, p = path[n - 2], q = path[n - 1];
    return { x: q.x, z: q.z, yaw: Math.atan2(q.x - p.x, q.z - p.z) };
  }

  // ------------------------------------------------------------------ player helpers
  const player = game.player;
  function seatPlayer(vehicle) {
    if (!vehicle || player.vehicle === vehicle) return;
    if (player.inVehicle) player.exitVehicle({ instant: true, silent: true });
    player.enterVehicle(vehicle, { instant: true });
  }
  function putPlayer(where, o = {}) {
    const p = point(where);
    if (player.inVehicle && !o.keepVehicle) player.exitVehicle({ instant: true, silent: true });
    if (player.inVehicle && player.vehicle) player.vehicle.teleport(p.x, groundY(p.x, p.z) + 0.5, p.z, num(o.yaw, p.yaw));
    else player.teleport(p.x, groundY(p.x, p.z), p.z, num(o.yaw, p.yaw));
    const cam = sys('cameraRig'); if (cam && cam.snap) cam.snap(true);
  }

  // ------------------------------------------------------------------ blips / markers
  function blip(target, o = {}) {
    const ui = sys('ui'), markers = sys('markers');
    const isEntity = !!(target && target.position);
    const p = isEntity ? null : point(target);
    const h = { blip: null, marker: null, remove() { if (h.blip) safe(() => h.blip.remove()); if (h.marker) safe(() => h.marker.remove()); h.blip = h.marker = null; const i = handles.indexOf(h); if (i >= 0) handles.splice(i, 1); } };
    if (ui && ui.blips) h.blip = safe(() => ui.blips.add({ target: isEntity ? target : { x: p.x, z: p.z }, type: o.type || 'objective', color: o.color, label: o.label, route: o.route !== false && !isEntity, tag: 'mission' })) || null;
    const type = o.marker === undefined ? (isEntity ? 'arrow' : 'beacon') : o.marker;
    if (markers && type) {
      const spec = { type, color: o.color, radius: o.radius || 3, tag: 'mission', height: o.height };
      if (isEntity) spec.target = target; else spec.position = { x: p.x, y: groundY(p.x, p.z), z: p.z };
      if (o.next) { const n = point(o.next); spec.next = { x: n.x, y: groundY(n.x, n.z), z: n.z }; }
      h.marker = safe(() => markers.add(spec)) || null;
    }
    handles.push(h);
    return h;
  }

  // ------------------------------------------------------------------ the context
  const m = {
    game, def, player, isRetry: !!opts.retry, cast: {},
    get ended() { return !!ended; },
    poi, point, offset, groundY, dist, along, sys,
    // ---- flow
    wait(sec) { let t = sec; return waiter((dt) => { t -= dt; return t <= 0 || pilot.fast; }, null, 'wait'); },
    frame() { let n = 0; return waiter(() => n++ > 0, null, 'wait'); },
    until(fn, o = {}) { return waiter(fn, o.solve, 'goal'); },
    every(fn) { tickers.push(fn); return () => { const i = tickers.indexOf(fn); if (i >= 0) tickers.splice(i, 1); }; },
    on(name, fn) { const off = game.events.on(name, (e) => { if (!ended) fn(e); }); cleanups.push(off); return off; },
    onCleanup(fn) { cleanups.push(fn); },
    failIf(fn, reason) { const f = { fn, reason }; fails.push(f); return () => { const i = fails.indexOf(f); if (i >= 0) fails.splice(i, 1); }; },
    fail,
    // ---- story
    title() {
      const ui = sys('ui');
      if (ui) safe(() => ui.banner({ kind: 'title', title: def.title, subtitle: def.giver || '', seconds: 3.6 }));
      return m.wait(2.6);
    },
    objective(text) {
      hud().setObjective(text || null);
      game.events.emit('mission:objective', { text: text || null });
      if (text) safe(() => game.audio.play('objective'));
    },
    notify(text, seconds) { const ui = sys('ui'); if (ui) safe(() => ui.notify(text, { seconds: seconds || 5 })); },
    music(cue) { safe(() => game.audio.music(cue)); },
    /** Run an async side routine (banter while driving …); its abort rejection is swallowed. */
    aside(fn) { return quiet(fn()); },
    banner(o) { const ui = sys('ui'); if (!ui) return m.frame(); const p = ui.banner(o); return pilot.fast ? m.frame() : guard(p); },
    // ---- goals
    blip,
    counter(label, value) { if (value === undefined) value = null; if (label === lastCounter[0] && value === lastCounter[1]) return; lastCounter[0] = label; lastCounter[1] = value; hud().setCounter(label, value); },
    timer(sec, label, o = {}) {
      const t = { remaining: sec, label: label || 'Süre', reason: o.reason || 'Süre doldu.', sync: 0, on: true,
        add(s) { t.remaining += s; t.sync = 0; }, set(s) { t.remaining = s; t.sync = 0; },
        stop() { if (!t.on) return; t.on = false; const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); hud().setTimer(t.label, null); } };
      timers.push(t);
      return t;
    },
    reach(target, radius = 4, o = {}) {
      const isEntity = !!(target && target.position);
      const h = o.marker === null && o.blip === false ? null : blip(target, { marker: o.marker === undefined ? (isEntity ? 'arrow' : 'beacon') : o.marker, radius, type: o.type, color: o.color, next: o.next, label: o.label });
      if (o.text) m.objective(o.text);
      const need = o.inVehicle && o.inVehicle !== true ? o.inVehicle : null;
      let warned = 0;
      const done = () => {
        if (dist(player.position, target) > radius) return false;
        if (o.onFoot && player.inVehicle) return false;
        if (o.inVehicle && !player.inVehicle) return false;
        if (need && player.vehicle !== need) return false;
        if (o.stop && player.inVehicle && Math.abs(num(player.vehicle.speed)) > o.stop) return false;
        if (o.when && !o.when()) { if (o.whenText && game.time.elapsed - warned > 6) { warned = game.time.elapsed; m.notify(o.whenText); } return false; }
        return true;
      };
      const solve = () => {
        const walking = o.onFoot || (!need && !player.inVehicle);
        const t = !isEntity ? point(target) : walking ? offset(target, 2.4, 0) : offset(target, 0, -(o.solveBehind || 14));
        if (o.onFoot) { if (player.inVehicle) player.exitVehicle({ instant: true, silent: true }); }
        else if (need) seatPlayer(need);
        if (player.inVehicle && player.vehicle) player.vehicle.teleport(t.x, groundY(t.x, t.z) + 0.5, t.z, t.yaw);
        else if (!o.inVehicle) player.teleport(t.x, groundY(t.x, t.z), t.z, t.yaw);
      };
      return waiter(done, solve, 'goal').then(() => { if (h) h.remove(); safe(() => game.audio.play('checkpoint')); });
    },
    enter(vehicle, text) {
      const h = blip(vehicle, { type: 'vehicle', marker: 'arrow', height: num(vehicle.def && vehicle.def.height, 1.5) + 0.9 });
      if (text) m.objective(text);
      return waiter(() => player.vehicle === vehicle, () => seatPlayer(vehicle), 'goal').then(() => h.remove());
    },
    // ---- world
    spawnVehicle(type, where, o = {}) {
      const vs = sys('vehicles');
      if (!vs) throw new MissionAbort('fail', 'Araç sistemi hazır değil.');
      const p = point(where), pos = { x: p.x, y: groundY(p.x, p.z), z: p.z };
      const tr = sys('traffic'); if (tr) safe(() => tr.clearArea(pos, 7));
      const v = vs.spawn(type, { position: [p.x, pos.y + 0.6, p.z], yaw: num(o.yaw, p.yaw), color: o.color, mode: o.mode || 'parked', plate: o.plate });
      if (!v) throw new MissionAbort('fail', 'Araç yerleştirilemedi.');
      vehicles.push(v);
      if (o.health) { v.maxHealth = o.health; v.health = o.health; }
      if (o.locked) v.locked = true;
      if (o.critical) m.failIf(() => v.alive === false, o.critical);
      if (o.driver) m.spawnNpc({ ...o.driver, at: p, vehicle: v, seat: 0 });
      return v;
    },
    driver(vehicle) {
      if (vehicle.mode === 'parked') vehicle.setMode('physics');
      return actors.driver(vehicle);
    },
    spawnNpc(o) {
      const p = point(o.at), y = groundY(p.x, p.z);
      const pd = sys('peds'); if (pd) safe(() => pd.clearArea({ x: p.x, y, z: p.z }, 3));
      const n = actors.npc({ preset: o.preset, name: o.name, team: o.team || 'ally', position: [p.x, y, p.z], yaw: num(o.yaw, p.yaw), weapon: o.weapon, health: o.health, accuracy: o.accuracy, behavior: o.behavior || 'idle', tag: 'mission' })
        || { character: null, alive: false, team: o.team, setBehavior: noop, attack: noop, follow: noop, goTo: noop, patrol: noop, enterVehicle: noop, exitVehicle: noop, remove: noop, onDeath: null };
      npcs.push(n);
      if (o.vehicle && n.character) safe(() => n.enterVehicle(o.vehicle, num(o.seat, 1)));
      if (o.critical) m.failIf(() => !!n.character && n.alive === false, o.critical);
      if (o.name) m.cast[o.name] = n;
      return n;
    },
    hostiles(list, o = {}) {
      const blips = new Map();
      if (o.blips !== false) for (const n of list) if (n.character) blips.set(n, blip(n.character, { type: 'enemy', marker: o.marker === undefined ? 'arrow' : o.marker, color: 0xff5a5f, height: 2.25 }));
      const g = {
        list,
        alive() { let c = 0; for (const n of list) if (n.alive) c++; return c; },
        attack(target) { for (const n of list) if (n.alive) safe(() => n.attack(target || player.character || player)); },
        untilDead() {
          return waiter(() => g.alive() === 0, () => { for (const n of list) if (n.alive && n.character) n.character.kill({ source: player.character, type: 'bullet' }); }, 'goal');
        },
      };
      const off = m.every(() => { for (const [n, h] of blips) if (!n.alive) { h.remove(); blips.delete(n); } if (!blips.size) off(); });
      return g;
    },
    spawnPickup(type, where, o = {}) {
      const ps = sys('pickups'); if (!ps) return null;
      const p = point(where);
      const pk = safe(() => ps.spawn(type, { x: p.x, y: groundY(p.x, p.z), z: p.z }, { ...o, tag: 'mission' })) || null;
      if (pk) pickups.push(pk);
      return pk;
    },
    setTime(h, pause) {
      const sky = sys('sky'); if (!sky) return;
      safe(() => sky.setTime(h));
      if (pause !== undefined) { if (saved.timePaused === undefined) saved.timePaused = !!sky.timePaused; safe(() => sky.setTimePaused(!!pause)); }
    },
    setWeather(type, sec) { const sky = sys('sky'); if (sky) safe(() => sky.setWeather(type, sec === undefined ? 8 : sec)); },
    density(traffic, peds) {
      const tr = sys('traffic'), pd = sys('peds');
      if (tr && typeof traffic === 'number') { if (saved.traffic === undefined) saved.traffic = num(tr.density, 1); safe(() => tr.setDensity(traffic)); }
      if (pd && typeof peds === 'number') { if (saved.peds === undefined) saved.peds = num(pd.density, 1); safe(() => pd.setDensity(peds)); }
    },
    reserve(name) { opts.reserved.add(name); },
    wanted: {
      get level() { const w = sys('wanted'); return w ? num(w.level) : 0; },
      get state() { const w = sys('wanted'); return w ? w.state : 'none'; },
      set(n) { const w = sys('wanted'); if (w) safe(() => { w.lock(false); w.setLevel(n); }); },
      lock(b) { const w = sys('wanted'); if (w) safe(() => w.lock(!!b)); },
      cap(n) { const w = sys('wanted'); if (w) { if (saved.maxLevel === undefined) saved.maxLevel = num(w.maxLevel, 5); w.maxLevel = n; } },
      suppress(b) { const w = sys('wanted'); if (w) { if (saved.suppressed === undefined) saved.suppressed = !!w.suppressed; w.suppressed = !!b; } },
      clear() { const w = sys('wanted'); if (w) safe(() => { w.lock(false); w.clear(); }); },
      untilClear() {
        if (!sys('wanted')) return m.wait(4);
        return waiter(() => m.wanted.level === 0, () => m.wanted.clear(), 'goal');
      },
    },
    // ---- player
    putPlayer, seatPlayer,
    freeze(b) { player.frozen = !!b; },
    give(weapon, ammo) {
      const inv = player.inventory;
      if (inv && typeof inv.give === 'function') safe(() => { inv.give(weapon, ammo); inv.select(weapon); });
    },
    bonus(n) { bonus += n; safe(() => player.addMoney(n)); },
    get bonusTotal() { return bonus; },

    // ------------------------------------------------------------------ driven by missions.js
    _update(dt) {
      if (ended) return;
      actors.update(dt);
      for (let i = tickers.length - 1; i >= 0 && !ended; i--) { const f = tickers[i]; if (f) f(dt); }
      for (let i = 0; i < fails.length && !ended; i++) if (fails[i].fn()) fail(fails[i].reason);
      for (let i = timers.length - 1; i >= 0 && !ended; i--) {
        const t = timers[i];
        t.remaining -= dt; t.sync -= dt;
        if (t.sync <= 0) { t.sync = 1; hud().setTimer(t.label, Math.max(0, t.remaining)); }
        if (t.remaining <= 0) { t.stop(); fail(t.reason); }
      }
      for (let i = waiters.length - 1; i >= 0 && !ended; i--) {
        const w = waiters[i];
        let r;
        try { r = w.tick(dt); } catch (err) { waiters.splice(waiters.indexOf(w), 1); w.reject(err); continue; }
        if (r) { const j = waiters.indexOf(w); if (j >= 0) waiters.splice(j, 1); w.resolve(r === true ? undefined : r); }
      }
      if (pilot.on && !ended) { pilotT -= dt; if (pilotT <= 0) { pilotT = 0.2; m._solve(); } }
    },
    /** Test pilot: run the debug shortcut of every pending goal. Returns how many goals were pushed. */
    _solve() {
      let n = 0;
      for (const w of waiters.slice()) if (w.solve && !ended) { try { w.solve(); n++; } catch (err) { if (game._report) game._report('missions', 'debug.solve', err); } }
      return n;
    },
    _pending() { return waiters.map((w) => w.kind); },
    _timers: timers,
    _end: end,
    _npcDied(character) { actors.died(character); },
    /** Undo everything. keepPlayerVehicle: leave the car the player sits in (mission passed). Returns the kept vehicle. */
    _cleanup(keepPlayerVehicle) {
      if (!ended) end(new MissionAbort('abort', ''));
      let kept = null;
      for (let i = cleanups.length - 1; i >= 0; i--) safe(cleanups[i]);
      cleanups.length = 0; tickers.length = 0; fails.length = 0;
      for (const t of timers.slice()) t.stop();
      for (const h of handles.slice()) h.remove();
      const ui = sys('ui'), markers = sys('markers');
      if (ui && ui.blips) safe(() => ui.blips.clear('mission'));
      if (markers) safe(() => markers.clear('mission'));
      hud().setObjective(null); hud().setCounter('', null); hud().setTimer('', null); hud().setVisible(true);
      game.events.emit('mission:objective', { text: null });
      const pv = player.vehicle;
      for (const n of npcs) safe(() => n.remove());
      const ns = sys('npcs'); if (ns) safe(() => ns.clear('mission'));
      for (const v of vehicles) {
        actors.releaseDriver(v);
        if (v === pv && keepPlayerVehicle && v.alive !== false) { kept = v; continue; }
        if (v === pv) safe(() => player.exitVehicle({ instant: true, silent: true }));
        safe(() => game.vehicles.despawn(v));
      }
      actors.dispose();
      for (const p of pickups) safe(() => p.remove());
      const ps = sys('pickups'); if (ps) safe(() => ps.clear('mission'));
      npcs.length = 0; vehicles.length = 0; pickups.length = 0;
      const w = sys('wanted');
      if (w) safe(() => { w.lock(false); if (saved.maxLevel !== undefined) w.maxLevel = saved.maxLevel; if (saved.suppressed !== undefined) w.suppressed = saved.suppressed; });
      const tr = sys('traffic'), pd = sys('peds'), sky = sys('sky');
      if (tr && saved.traffic !== undefined) safe(() => tr.setDensity(saved.traffic));
      if (pd && saved.peds !== undefined) safe(() => pd.setDensity(saved.peds));
      if (sky && saved.timePaused !== undefined) safe(() => sky.setTimePaused(saved.timePaused));
      player.frozen = false;
      if (ui && lastFade > 0) safe(() => ui.fade(0, 0.4));
      safe(() => game.audio.music(null));
      opts.reserved.clear();
      return kept;
    },
  };

  installCutscenes(m, { waiter, guard, quiet, sys, hud, pilot, safe, setFade: (a) => { lastFade = a; }, isEnded: () => !!ended });
  return m;
}
