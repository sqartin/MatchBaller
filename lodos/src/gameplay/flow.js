// flow — the game's top-level state: main menu on boot, new game / continue, saving, the wasted / busted respawn
// sequence and the way back to the menu. See ARCHITECTURE.md ("flow").
//
// Contract: startup(hotData?), newGame(), continueGame(), saveGame(), hasSave, respawn(kind 'wasted' | 'busted').
// Beyond the contract:
//   toMainMenu()            save (when possible) and return to the main menu; also runs on 'ui:quitToMenu'
//   busy                    true while a transition (new game, continue, respawn) is running
//   state                   'boot' | 'menu' | 'starting' | 'play' | 'respawn'
//   finish()                run the rest of the running transition right now (tests, quitting mid-respawn)
//   newGame() / continueGame() / respawn() return a Promise that resolves when the transition has finished
//   saveGame() → bool       false when there is nothing sane to save (menu, dead, mid-transition)
//   dispose()
// Respawn: wasted → the hospital* POI nearest to where the player fell; busted → the nearest police_station* POI.
// Save format (game.save key 'game'): { version, player: player.serialize(), time: hours, weather }.
// Story progress lives under 'story' and is owned by missions; newGame() removes both keys and calls
// missions.reset() when the missions system offers it.
// Events: 'flow:newGame' {}, 'flow:continued' {}, 'flow:saved' {}, 'flow:respawned' { kind, cost }, 'flow:menu' {}.
// Transitions are a list of timed steps driven by frameUpdate (real time, so they run during slow motion and with
// game.advance()); every step is guarded on its own, so a throwing system can never leave the game slowed or black.
// Hot reload: with window.claude.hot.snapshot present the game is saved on snapshot and startup(hotData) drops
// straight back into play when the snapshot says the player was playing.

const SAVE_SLOT = 'game';
const STORY_SLOT = 'story';
const START_MONEY = 250;
const START_TIME = 17.5;
const MENU_TIME = 18.3;
const AUTOSAVE_SEC = 60;
const SLOWMO = 0.3;
const FEE_RATE = 0.1, FEE_MAX = 500;
const STUB_FLEET = [['sport', 0xd9482b], ['sedan', 0x2d5f8a], ['suv', 0x3b3f45], ['muscle', 0xe0a526], ['pickup', 0x9aa3ab]];

const fin = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && s.isStub !== true;
const lira = (n) => `${Math.round(n).toLocaleString('tr-TR')} ₺`;

export function createFlow(game) {
  let state = 'boot';
  let seq = null;            // { steps: [{ at, fn }], i, t, resolve }
  let dirty = false;         // slow motion / desaturation applied by flow and not restored yet
  let autosaveT = 0;
  let pendingSave = false;
  let stuckT = 0;
  let offs = [];
  const fleet = [];

  // ------------------------------------------------------------------ guards
  function safe(fn, what) {
    try { return fn(); } catch (err) { if (typeof game._report === 'function') game._report('flow', what || 'step', err); return undefined; }
  }

  // a stubbed ui hands out no-op functions for hud / menus, so their methods must not be reached through it
  const NONE = { setVisible() {}, setObjective() {}, showMain() {}, hide() {} };
  const hud = () => (real(game.ui) && game.ui.hud ? game.ui.hud : NONE);
  const menus = () => (real(game.ui) && game.ui.menus ? game.ui.menus : NONE);

  function restoreNormal() {
    dirty = false;
    game.time.scale = 1;
    safe(() => game.postfx.setSaturation(1), 'saturation');
  }

  // ------------------------------------------------------------------ sequencer
  function run(steps, nextState) {
    if (seq) finish();
    return new Promise((resolve) => { seq = { steps, i: 0, t: 0, resolve }; state = nextState; pump(); });
  }

  function pump() {
    const s = seq;
    while (s && seq === s && s.i < s.steps.length && s.steps[s.i].at <= s.t) {
      const step = s.steps[s.i++];
      safe(step.fn, 'step');
    }
    if (s && seq === s && s.i >= s.steps.length) endSeq();
  }

  function endSeq() {
    const s = seq;
    seq = null;
    if (dirty) restoreNormal();
    if (state === 'starting' || state === 'respawn') state = game.mode === 'menu' ? 'menu' : 'play';
    if (s && s.resolve) s.resolve();
  }

  /** Runs every remaining step of the running transition immediately. */
  function finish() {
    const s = seq;
    if (!s) return;
    s.t = Infinity;
    pump();
    if (seq === s) endSeq();
  }

  // ------------------------------------------------------------------ helpers
  function place(...names) {
    const w = game.world;
    if (w && typeof w.poi === 'function') {
      for (const n of names) {
        const p = safe(() => w.poi(n), 'poi');
        if (p && Number.isFinite(p.x) && Number.isFinite(p.z) && (w.isStub === true || p.name === n)) return { x: p.x, z: p.z, yaw: fin(p.yaw) };
      }
    }
    const pos = game.player && game.player.position;
    return { x: fin(pos && pos.x), z: fin(pos && pos.z), yaw: fin(game.player && game.player.yaw) };
  }

  /** The POI whose name matches `re` that lies nearest to the player (respawn: nearest hospital / police station). */
  function nearest(re, ...fallback) {
    const w = game.world, pos = game.player && game.player.position;
    const list = w && w.isStub !== true && Array.isArray(w.pois) ? w.pois : (w && w.layout && Array.isArray(w.layout.pois) ? w.layout.pois : null);
    if (list && pos && Number.isFinite(pos.x) && Number.isFinite(pos.z)) {
      let best = null, bd = Infinity;
      for (const p of list) {
        if (!p || !re.test(p.name) || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
        const d = (p.x - pos.x) * (p.x - pos.x) + (p.z - pos.z) * (p.z - pos.z);
        if (d < bd) { bd = d; best = p; }
      }
      if (best) return { x: best.x, z: best.z, yaw: fin(best.yaw) };
    }
    return place(...fallback);
  }

  function groundY(x, z) {
    const w = game.world;
    return fin(w && typeof w.heightAt === 'function' ? safe(() => w.heightAt(x, z), 'heightAt') : 0);
  }

  function clearFleet() {
    for (const v of fleet) safe(() => game.vehicles.despawn(v), 'despawn');
    fleet.length = 0;
  }

  /** The flat test world has no traffic: park a few cars beside the player so the build is playable. */
  function spawnFleet(at) {
    clearFleet();
    if (!game.world || !real(game.vehicles)) return;
    // the real city normally gets cars from traffic; until traffic exists, park a fleet nearby on the road
    // there are no parking spots near the ferry pier, so even with real traffic park two cars by the player
    const fleetSize = game.world.isStub !== true && real(game.traffic) ? 2 : STUB_FLEET.length;
    let ax = at.x, az = at.z, ayaw = at.yaw, kerbSide = 2.2;
    if (game.world.isStub !== true && game.world.nav) {
      const r = safe(() => game.world.nav.nearestRoad(at.x, at.z, 200), 'nav');
      if (r) {
        ax = r.x; az = r.z; ayaw = r.yaw;
        // no parking lane (the Üsküdar pier road): park up on the pavement beside the kerb instead of blocking the lane
        const e = r.edge, w = game.world;
        if (e && e.parking === 'none' && e.sidewalk > 1.8) {
          const side = e.width * 0.5 + 1.25, s0 = Math.sin(ayaw), c0 = Math.cos(ayaw);
          const ok = (ahead) => { const x = ax - c0 * side + s0 * ahead, z = az + s0 * side + c0 * ahead; return !w.isWater(x, z) && !w.isRoad(x, z); };
          if (ok(8) && ok(15)) kerbSide = side;
        }
      }
    }
    const s = Math.sin(ayaw), c = Math.cos(ayaw);
    for (let i = 0; i < fleetSize; i++) {
      const side = game.world.isStub === true ? 4.5 + 3.4 * i : kerbSide, ahead = game.world.isStub === true ? 7 : 8 + 7 * i;
      const x = ax - c * side + s * ahead, z = az + s * side + c * ahead;
      const v = safe(() => game.vehicles.spawn(STUB_FLEET[i][0], { position: [x, groundY(x, z) + 0.6, z], yaw: ayaw, color: STUB_FLEET[i][1], mode: 'parked' }), 'spawn');
      if (v) fleet.push(v);
    }
  }

  function resetWorldState() {
    safe(() => { if (real(game.missions) && game.missions.active === true) game.missions.abort(); }, 'missions');
    safe(() => game.wanted.clear(), 'wanted');
    safe(() => { if (typeof game.combat.reset === 'function') game.combat.reset(); }, 'combat');
    safe(() => hud().setObjective(null), 'hud');
    safe(() => game.ui.letterbox(false), 'letterbox');
    safe(() => game.player.setControl(true), 'control');
    safe(() => game.input.setEnabled(true), 'input');
  }

  function enterPlay(at) {
    game.setPaused(false);
    game.setMode('play');
    safe(() => menus().hide(), 'menus');
    safe(() => hud().setVisible(true), 'hud');
    safe(() => game.audio.music('calm'), 'music');
    spawnFleet(at);
    safe(() => game.cameraRig.snap(true), 'camera');
    autosaveT = 0;
  }

  function validSave(d) { return !!d && typeof d === 'object' && !!d.player && typeof d.player === 'object'; }
  function readSave() { const d = safe(() => game.save.get(SAVE_SLOT), 'save'); return validSave(d) ? d : null; }

  function canSave() {
    const p = game.player;
    return game.mode === 'play' && !seq && real(p) && p.alive !== false && p.wasted !== true && p.busted !== true && typeof p.serialize === 'function';
  }

  function calm() {
    return canSave() && !game.paused && !(real(game.missions) && game.missions.active === true) && !(fin(game.wanted && game.wanted.level) > 0);
  }

  // ------------------------------------------------------------------ API
  function saveGame() {
    if (!canSave()) return false;
    const data = safe(() => game.player.serialize(), 'serialize');
    if (!data || typeof data !== 'object') return false;
    const sky = game.sky;
    const out = { version: game.version, player: data, time: +fin(sky && sky.timeOfDay, START_TIME).toFixed(2), weather: typeof (sky && sky.weather) === 'string' ? sky.weather : 'clear' };
    safe(() => game.save.set(SAVE_SLOT, out), 'save');
    autosaveT = 0; pendingSave = false;
    game.events.emit('flow:saved', {});
    return true;
  }

  function startup(hotData) {
    restoreNormal();
    const saved = readSave();
    if (saved && hotData && hotData.flow && hotData.flow.playing === true) { continueGame(); finish(); return; }
    state = 'menu';
    game.setPaused(false);
    game.setMode('menu');
    safe(() => game.sky.setTime(MENU_TIME), 'time');
    safe(() => hud().setVisible(false), 'hud');
    safe(() => game.audio.music('menu'), 'music');
    safe(() => menus().showMain(), 'menus');
    safe(() => game.ui.fade(0, 0.8), 'fade');
  }

  function toMainMenu() {
    if (state === 'menu' && game.mode === 'menu' && !seq) return;
    finish();
    saveGame();
    resetWorldState();
    restoreNormal();
    state = 'menu';
    game.setPaused(false);
    game.setMode('menu');
    safe(() => hud().setVisible(false), 'hud');
    safe(() => game.audio.music('menu'), 'music');
    safe(() => game.ui.fade(1, 0), 'fade');
    safe(() => { game.sky.setTime(MENU_TIME); game.sky.setWeather('clear', 0); }, 'sky');      // the backdrop is always golden hour
    safe(() => menus().showMain(), 'menus');
    safe(() => game.ui.fade(0, 0.7), 'fade');
    game.events.emit('flow:menu', {});
  }

  function newGame() {
    const at = { x: 0, z: 0, yaw: 0 };
    return run([
      { at: 0, fn: () => { safe(() => menus().hide(), 'menus'); safe(() => game.ui.fade(1, 0.5), 'fade'); safe(() => game.audio.music(null), 'music'); } },
      { at: 0.55, fn: () => {
        safe(() => { game.save.remove(SAVE_SLOT); game.save.remove(STORY_SLOT); }, 'save');
        resetWorldState();
        safe(() => { if (real(game.missions) && typeof game.missions.reset === 'function') game.missions.reset(); }, 'missions');
        Object.assign(at, place('ferry_pier', 'safehouse'));
        const p = game.player;
        safe(() => {
          if (typeof p.deserialize === 'function') {
            p.deserialize({ money: START_MONEY, health: 100, armor: 0, weapons: [], current: 'fist', position: [at.x, groundY(at.x, at.z), at.z], yaw: at.yaw });
          } else {
            p.spawn(at);
            if (p.inventory && typeof p.inventory.clear === 'function') p.inventory.clear();
            p.addMoney(START_MONEY - fin(p.money));
          }
        }, 'player');
        safe(() => { game.sky.setTime(START_TIME); game.sky.setWeather('clear', 0); }, 'sky');
        enterPlay(at);
      } },
      { at: 0.7, fn: () => { safe(() => game.ui.fade(0, 0.9), 'fade'); pendingSave = true; game.events.emit('flow:newGame', {}); } },
      { at: 1.5, fn: () => {
        const m = game.missions;
        const first = real(m) && Array.isArray(m.list) && m.list[0] ? m.list[0].id : null;
        if (first != null && typeof m.start === 'function') m.start(first);
        else game.ui.notify('İstanbul\'a hoş geldin. Şehir senin: bir araca yaklaş ve bin.', { seconds: 6 });
      } },
    ], 'starting');
  }

  function continueGame() {
    const saved = readSave();
    if (!saved) return newGame();
    return run([
      { at: 0, fn: () => { safe(() => menus().hide(), 'menus'); safe(() => game.ui.fade(1, 0.5), 'fade'); safe(() => game.audio.music(null), 'music'); } },
      { at: 0.55, fn: () => {
        resetWorldState();
        const p = game.player, d = saved.player;
        const pos = Array.isArray(d.position) && Number.isFinite(d.position[0]) && Number.isFinite(d.position[2]) ? d.position : null;
        const at = pos ? { x: pos[0], z: pos[2], yaw: fin(d.yaw) } : place('safehouse', 'ferry_pier');
        safe(() => {
          if (!pos) p.spawn(at);
          if (typeof p.deserialize === 'function') p.deserialize(d);
        }, 'player');
        safe(() => { game.sky.setTime(fin(saved.time, START_TIME)); game.sky.setWeather(typeof saved.weather === 'string' ? saved.weather : 'clear', 0); }, 'sky');
        enterPlay(at);
      } },
      { at: 0.7, fn: () => { safe(() => game.ui.fade(0, 0.9), 'fade'); game.events.emit('flow:continued', {}); } },
      { at: 1.5, fn: () => game.ui.notify('Kaldığın yerden devam ediyorsun.', { seconds: 4 }) },
    ], 'starting');
  }

  function stripAmmo() {
    const inv = game.player && game.player.inventory;
    if (!inv) return;
    if (typeof inv.serialize === 'function' && typeof inv.deserialize === 'function') {
      const d = inv.serialize();
      if (d && d.weapons) for (const id of Object.keys(d.weapons)) { d.weapons[id].mag = 0; d.weapons[id].reserve = 0; }
      if (d) d.current = 'fist';
      inv.deserialize(d);
    } else if (typeof inv.clear === 'function') inv.clear();
    if (typeof inv.select === 'function') inv.select('fist');
  }

  function respawn(kind) {
    const busted = kind === 'busted';
    kind = busted ? 'busted' : 'wasted';
    if (state === 'respawn' && seq) return Promise.resolve();
    let cost = 0;
    return run([
      { at: 0, fn: () => {
        dirty = true;
        game.time.scale = SLOWMO;
        safe(() => game.postfx.setSaturation(busted ? 0.55 : 0.1), 'saturation');
        safe(() => menus().hide(), 'menus');
        safe(() => game.ui.banner({ kind, seconds: 3.2 }), 'banner');
        if (!real(game.ui)) safe(() => game.audio.play(kind), 'audio');
        safe(() => game.audio.music(null), 'music');
      } },
      { at: 2.7, fn: () => game.ui.fade(1, 0.9) },
      { at: 3.7, fn: () => {
        safe(() => { if (real(game.missions) && game.missions.active === true) game.missions.abort(); }, 'missions');
        safe(() => game.wanted.clear(), 'wanted');
        safe(() => { if (typeof game.combat.reset === 'function') game.combat.reset(); }, 'combat');
        const p = game.player;
        const at = busted ? nearest(/^police_station(_\d+)?$/, 'police_station', 'hospital', 'safehouse') : nearest(/^hospital(_\d+)?$/, 'hospital', 'safehouse');
        safe(() => { p.spawn(at); p.heal(fin(p.maxHealth, 100)); }, 'player');
        cost = Math.min(FEE_MAX, Math.floor(Math.max(0, fin(p.money)) * FEE_RATE));
        if (cost > 0) safe(() => p.addMoney(-cost), 'money');
        if (busted) safe(stripAmmo, 'ammo');
        safe(() => { const sky = game.sky; if (Number.isFinite(sky.timeOfDay)) sky.setTime((sky.timeOfDay + 4) % 24); }, 'time');
        if (game.mode !== 'menu') game.setMode('play');
        safe(() => game.audio.music('calm'), 'music');
      } },
      { at: 3.75, fn: restoreNormal },
      { at: 4.0, fn: () => {
        safe(() => game.ui.fade(0, 1.0), 'fade');
        const text = busted
          ? (cost > 0 ? `Kefalet ödendi: −${lira(cost)}. Mühimmatına el konuldu.` : 'Serbest bırakıldın. Mühimmatına el konuldu.')
          : (cost > 0 ? `Hastane masrafı: −${lira(cost)}` : 'Taburcu edildin. Bu seferlik hastaneden.');
        safe(() => game.ui.notify(text, { seconds: 6 }), 'notify');
        pendingSave = true;
        game.events.emit('flow:respawned', { kind, cost });
      } },
    ], 'respawn');
  }

  // ------------------------------------------------------------------ system hooks
  function init() {
    const ev = game.events;
    offs = [
      ev.on('player:wasted', () => { if (game.mode !== 'menu') respawn('wasted'); }),
      ev.on('player:busted', () => { if (game.mode !== 'menu') respawn('busted'); }),
      ev.on('mission:passed', () => { pendingSave = true; }),
      ev.on('app:visibility', (e) => { if (e && e.hidden === true) saveGame(); }),
      ev.on('ui:quitToMenu', toMainMenu),
    ];
    const hot = typeof window !== 'undefined' && window.claude && window.claude.hot;
    if (hot && typeof hot.snapshot === 'function') {
      safe(() => hot.snapshot(() => {
        const playing = game.mode === 'play' || game.mode === 'cutscene';
        finish();
        saveGame();
        return { flow: { playing } };
      }), 'hot');
    }
  }

  function frameUpdate(realDt) {
    if (seq) {
      if (!game.paused || state === 'starting') { seq.t += fin(realDt); pump(); }
      return;
    }
    if (dirty) restoreNormal();
    if (game.mode !== 'play' || game.paused) return;
    const p = game.player;
    if (real(p) && (p.wasted === true || p.busted === true)) {
      // a respawn that could not bring the player back (a system threw): try again rather than strand a corpse
      stuckT += fin(realDt);
      if (stuckT > 3) { stuckT = 0; respawn(p.busted === true ? 'busted' : 'wasted'); }
      return;
    }
    stuckT = 0;
    if (pendingSave) { if (calm()) saveGame(); return; }
    autosaveT += fin(realDt);
    if (autosaveT >= AUTOSAVE_SEC) { if (calm()) saveGame(); else autosaveT = AUTOSAVE_SEC - 5; }
  }

  function dispose() {
    for (const off of offs) if (typeof off === 'function') off();
    offs = [];
    finish();
    clearFleet();
  }

  return {
    name: 'flow',
    init, frameUpdate, dispose,
    startup, newGame, continueGame, saveGame, respawn, toMainMenu, finish,
    get hasSave() { return readSave() !== null; },
    get busy() { return seq !== null; },
    get state() { return state; },
  };
}
