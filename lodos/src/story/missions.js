// missions — story mode. Missions are async scripts (story/data/*.js: `async run(m)`) driven by a context `m`
// (story/missionContext.js documents every helper). See ARCHITECTURE.md ("missions").
//
// Contract: list [{ id, title, giver, brief, reward, unlocked, done }], current, active, start(id), abort(), retry(),
//   progress { done } persisted under save key 'story'; events 'mission:started' { id, title },
//   'mission:passed' { id, title, reward }, 'mission:failed' { id, reason }, 'mission:objective' { text }.
// Beyond the contract:
//   start(id, { retry?, force? }) → bool    retry: skip the intro cutscene; force: ignore the unlock chain
//   launch(def, opts?) → bool               run a side script ({ id, title, reward?, start?, run }) with the same
//                                           machinery (activities' street races); events carry side: true
//   reset()                                 forget all progress (new game)
//   reserves(poiName) → bool                the running mission uses that POI (activities keep out of the way)
//   unlockedAfter(id) → bool                true once mission `id` is done
//   events 'mission:aborted' { id }
//   World: the next open mission shows a beacon + 'mission' blip at its start POI; walking / driving into it starts
//   it (not while wanted, dead, in a menu or already on a mission). A mission started from the menu far away from its
//   start (and every retry) fades and moves the player to the start POI.
//   Failing: 'player:wasted' / 'player:busted', critical vehicles / people, timers, script rules → cleanup,
//   'mission:failed', then ui.menus.showFailed (after flow's respawn sequence when the player died / was arrested).
//
// TEST SHORTCUTS — game.missions.debug (tests only; never called by the game itself)
//   autopilot(on = true, fast = true)   built-in test pilot: every 0.2 s pushes each pending goal to completion
//                                       (teleports the player / mission vehicle to the objective, seats the player,
//                                       kills mission enemies, wins races, clears wanted, skips cutscenes).
//                                       fast: waits end at once and dialogue lines are skipped.
//   solve() → n                         one such push by hand (n = goals that had a shortcut)
//   skip()                              skip the running cutscene / dialogue line
//   pending() → string[]                kinds of the pending awaits: 'goal' | 'wait' | 'ext' | 'cutscene'
//   timeLeft(sec)                       set every running mission timer to `sec`
//   setDone(ids), unlockAll()           write progress directly
//   state() → { id, pending, timers, starts }
import { createContext, MissionAbort } from './missionContext.js';
import { MISSIONS } from './data/index.js';

const SLOT = 'story';
const START_RADIUS = 3.2, REARM_RADIUS = 9, FAR = 45;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function createMissions(game) {
  const progress = { done: [] };
  const list = MISSIONS.map((d) => ({ id: d.id, title: d.title, giver: d.giver, brief: d.brief, reward: d.reward, unlocked: false, done: false }));
  const pilot = { on: false, fast: false };
  const reserved = new Set();
  const starts = [];                 // [{ id, x, z, marker, blip }]
  const kept = [];                   // mission vehicles left to the player after a pass
  let ctx = null, current = null, runId = 0, lastDef = null, pendingFail = null, armed = true, keptT = 0;
  let offs = [];

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('missions', 'hook', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);

  // ------------------------------------------------------------------ progress
  function refresh() {
    for (let i = 0; i < list.length; i++) {
      list[i].done = progress.done.includes(list[i].id);
      list[i].unlocked = i === 0 || progress.done.includes(list[i - 1].id);
    }
    placeStarts();
  }
  function load() {
    const d = safe(() => game.save.get(SLOT, null));
    progress.done = d && Array.isArray(d.done) ? d.done.filter((id) => MISSIONS.some((x) => x.id === id)) : [];
  }
  function persist() { safe(() => game.save.set(SLOT, { done: progress.done.slice() })); }

  // ------------------------------------------------------------------ world start markers
  function clearStarts() {
    for (const s of starts) { if (s.marker) safe(() => s.marker.remove()); if (s.blip) safe(() => s.blip.remove()); }
    starts.length = 0;
  }
  function placeStarts() {
    clearStarts();
    if (ctx || !real(game.world) || typeof game.world.poi !== 'function') return;
    for (let i = 0; i < list.length; i++) {
      const it = list[i], def = MISSIONS[i];
      if (!it.unlocked || it.done || !def.start) continue;
      const p = safe(() => game.world.poi(def.start));
      if (!p) continue;
      const y = num(safe(() => (game.world.surfaceY || game.world.heightAt)(p.x, p.z)));
      const s = { id: it.id, x: p.x, z: p.z, marker: null, blip: null };
      if (real(game.markers)) s.marker = safe(() => game.markers.add({ position: { x: p.x, y, z: p.z }, type: 'beacon', radius: 2.6, tag: 'mission-start' })) || null;
      const u = ui();
      if (u && u.blips) s.blip = safe(() => u.blips.add({ target: { x: p.x, z: p.z }, type: 'mission', label: it.title, tag: 'mission-start' })) || null;
      starts.push(s);
    }
  }

  // ------------------------------------------------------------------ lifecycle
  async function prelude(m, def, o) {
    const p = game.player;
    const sp = def.start ? m.poi(def.start) : null;
    if (sp && (o.retry || m.dist(p.position, sp) > FAR || p.alive === false)) {
      await m.fade(1, 0.35);
      m.wanted.clear();
      if (p.alive === false) safe(() => p.spawn(sp)); else { m.putPlayer(sp); safe(() => p.heal(num(p.maxHealth, 100))); }
      await m.wait(0.25);
      m.fade(0, 0.7);
    }
  }

  function begin(def, o = {}) {
    if (ctx || !def || typeof def.run !== 'function') return false;
    if (real(game.flow) && game.mode === 'menu') return false;
    pendingFail = null;
    const my = ++runId;
    const m = createContext(game, def, { retry: !!o.retry, pilot, reserved });
    ctx = m; current = { id: def.id, title: def.title }; lastDef = def;
    clearStarts();
    m._onFail = (err) => finish(my, err);
    m.on('player:wasted', () => m.fail('Deniz bu sefer kalkamadı.'));
    m.on('player:busted', () => m.fail('Enselendin. Komiser Tekin selam söylüyor.'));
    m.on('character:died', (e) => { if (e && e.character) m._npcDied(e.character); });
    game.events.emit('mission:started', { id: def.id, title: def.title, side: !!def.side });
    (async () => { await prelude(m, def, o); await def.run(m); })().then(() => finish(my, null), (err) => finish(my, err));
    return true;
  }

  function finish(my, err) {
    if (my !== runId || !ctx) return;
    const m = ctx, def = m.def;
    runId++;
    ctx = null; current = null; armed = false;
    if (!err) {
      const keep = m._cleanup(true);
      if (keep) kept.push(keep);
      const first = !def.side && !progress.done.includes(def.id);
      if (first) { progress.done.push(def.id); persist(); }
      const reward = def.side ? num(def.reward) : first ? num(def.reward) : 0;
      if (reward > 0) safe(() => game.player.addMoney(reward));
      refresh();
      game.events.emit('mission:passed', { id: def.id, title: def.title, reward, side: !!def.side });
      const u = ui();
      if (u) safe(() => u.banner({ kind: 'passed', title: def.title, reward }));
      else safe(() => game.audio.play('mission_passed'));
      return;
    }
    let reason = 'Bir şeyler ters gitti.';
    if (err instanceof MissionAbort) { if (err.kind !== 'fail') { m._cleanup(false); refresh(); return; } reason = err.reason; }
    else if (game._report) game._report('missions', 'run:' + def.id, err);
    m._cleanup(false);
    refresh();
    game.events.emit('mission:failed', { id: def.id, reason, side: !!def.side });
    const p = game.player;
    const down = p.alive === false || p.wasted === true || p.busted === true;
    pendingFail = { reason, delay: down ? (real(game.flow) ? Infinity : 5) : 0.9 };
  }

  function showFailed() {
    const f = pendingFail; pendingFail = null;
    const u = ui();
    if (!f || !u || !u.menus) return;
    safe(() => u.menus.showFailed({ reason: f.reason, onRetry: () => retry(), onQuit: () => {} }));
  }

  function start(id, o = {}) {
    const i = MISSIONS.findIndex((d) => d.id === id);
    if (i < 0 || ctx) return false;
    if (!list[i].unlocked && !o.force) return false;
    return begin(MISSIONS[i], o);
  }
  function abort() {
    pendingFail = null;
    if (!ctx) return;
    const m = ctx, id = m.def.id;
    runId++; ctx = null; current = null; armed = false;
    m._end(new MissionAbort('abort', ''));
    m._cleanup(false);
    refresh();
    game.events.emit('mission:aborted', { id });
  }
  function retry() {
    const def = ctx ? ctx.def : lastDef;
    if (!def) return false;
    if (ctx) abort();
    return begin(def, { retry: true });
  }
  function reset() {
    abort();
    for (const v of kept) safe(() => { if (game.player.vehicle !== v) game.vehicles.despawn(v); });
    kept.length = 0;
    progress.done = []; lastDef = null;
    persist(); refresh();
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    const ev = game.events;
    offs = [
      ev.on('flow:menu', () => { pendingFail = null; armed = false; }),
      ev.on('flow:continued', () => { load(); refresh(); }),
      ev.on('flow:respawned', () => { if (pendingFail) pendingFail.delay = 1.2; }),
    ];
    refresh();
  }

  function update(dt) {
    if (ctx) { const m = ctx; try { m._update(dt); } catch (err) { if (game._report) game._report('missions', 'update', err); if (ctx === m) m.fail('Bir şeyler ters gitti.'); } return; }
    const p = game.player;
    if (!p || !p.position || p.isStub === true) return;
    // open mission starts
    if (starts.length && game.mode === 'play' && !pendingFail) {
      let near = false, hit = null;
      for (const s of starts) {
        const d = Math.hypot(p.position.x - s.x, p.position.z - s.z);
        if (d < REARM_RADIUS) near = true;
        if (d < START_RADIUS) hit = s;
      }
      if (!near) armed = true;
      const wanted = real(game.wanted) ? num(game.wanted.level) : 0;
      const menuOpen = !!(ui() && ui().menus && ui().menus.isOpen === true);
      if (hit && armed && p.alive !== false && wanted === 0 && !menuOpen && Math.abs(num(p.vehicle && p.vehicle.speed)) < 12) start(hit.id);
    }
    // mission cars the player kept and then left behind
    keptT -= dt;
    if (keptT <= 0 && kept.length) {
      keptT = 2;
      for (let i = kept.length - 1; i >= 0; i--) {
        const v = kept[i];
        if (p.vehicle === v) continue;
        if (v.alive === false || Math.hypot(v.position.x - p.position.x, v.position.z - p.position.z) > 160) { safe(() => game.vehicles.despawn(v)); kept.splice(i, 1); }
      }
    }
  }

  function frameUpdate(realDt) {
    if (!pendingFail || ctx) return;
    if (pendingFail.delay !== Infinity) pendingFail.delay -= realDt;
    if (pendingFail.delay <= 0 && game.mode !== 'menu') showFailed();
  }

  const debug = {
    pilot,
    autopilot(on = true, fast = true) { pilot.on = !!on; pilot.fast = !!on && !!fast; },
    solve() { return ctx ? ctx._solve() : 0; },
    skip() { const u = ui(); if (u && u.dialogue) u.dialogue.clear(); if (ctx) for (const k of ctx._pending()) if (k === 'cutscene') { ctx._solve(); break; } },
    pending() { return ctx ? ctx._pending() : []; },
    timeLeft(sec) { if (ctx) for (const t of ctx._timers) t.set(sec); },
    setDone(ids) { progress.done = ids.filter((id) => MISSIONS.some((d) => d.id === id)); persist(); refresh(); },
    unlockAll() { debug.setDone(MISSIONS.slice(0, -1).map((d) => d.id)); },
    state() { return { id: current ? current.id : null, pending: debug.pending(), timers: ctx ? ctx._timers.map((t) => Math.round(t.remaining)) : [], starts: starts.map((s) => s.id), pendingFail: !!pendingFail }; },
  };

  return {
    name: 'missions',
    init, update, frameUpdate,
    list, progress,
    get current() { return current; },
    get active() { return !!ctx; },
    start, abort, retry, reset,
    launch(def, o) { return begin({ ...def, side: true }, o); },
    reserves: (name) => reserved.has(name),
    unlockedAfter: (id) => progress.done.includes(id),
    debug,
    dispose() { abort(); clearStarts(); for (const off of offs) off(); offs = []; },
  };
}
