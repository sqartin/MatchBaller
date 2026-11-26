// Developer / cheat menu — system 'devmenu' (game.devmenu). Opened with the small "DEV" button (top-right, under the
// pause button; touch and mouse), F1 or the backquote key; Esc / ✕ / the button close it. The panel (ui/devmenuView.js)
// is a scrollable, touch-friendly side sheet built lazily on the first open. While it is open the input context is
// 'menu' (gameplay input off, touch controls hidden) and restored afterwards; the world keeps running.
// A small "HİLE AÇIK" tag sits under the DEV button while any cheat toggle is on.
//
// API
//   open(), close(), toggle(), isOpen
//   cheats                       every cheat as a plain function (the panel calls these; tests may too):
//     giveAllWeapons(), fullAmmo(), setInfiniteAmmo(bool)
//     setGod(bool), heal(), addMoney(n)
//     fitness(kind 'max'|'skills'|'fat'|'muscle'|'thin'|'reset') → bool, teleportGym() → bool    (body stats / skills, gyms)
//     setSuperSpeed(bool), setSuperJump(bool)
//     clearWanted(), setWanted(n 0..5), setPoliceOff(bool)
//     spawnVehicle(typeId) → Vehicle|null (in front of the camera), repairVehicle() → bool, setVehicleInvincible(bool)
//                                 boats (def.kind 'boat'): on the nearest open water within ~70 m (the player is put
//                                 aboard); with no water near, the player is taken to the nearest pier mooring first
//     spawnAircraft(type 'marti'|'simsek', where 'ground'|'air') → Aircraft|null
//                                 ground: parked at the start of the longest straight road near the player (facing along
//                                 it), the player is put beside its door ("Uçağa bin"); air: 150 m up in front of the
//                                 camera, flying, with the player at the controls
//     setTime(h), setTimeFrozen(bool), setWeather(type), setTrafficDensity(0..1), setPedDensity(0..2)
//     teleportPoi(name) → bool, teleportWaypoint() → bool, teleport(x, z, yaw?)
//     unlockAllMissions(), startMission(id), skipMissionStep(), finishMission()
//     setShowFps(bool), setQuality(name), setCulling(bool)
//   toggles                      live { infiniteAmmo, god, superSpeed, superJump, policeOff, vehicleInvincible, timeFrozen }
//                                (persisted in game.save under 'dev' and re-applied on boot)
//   anyActive                    any toggle on (the "HİLE AÇIK" tag)
//   button, tag                  the DEV button / tag elements (inside #ui-root, z-index 26)
//   setButtonVisible(bool)       master switch for the DEV button (F1 / backquote keep working)
//   dispose()
// How the toggles work (no gameplay module offers dedicated hooks yet, so they are applied from outside, every frame,
// allocation-free): god = player.character.invulnerable (+ topped-up health); infinite ammo = inventory.infiniteReserve
// + the current magazine kept full; super speed / super jump = own-property overrides of the player's Character
// move() / jump() (fall damage ignored with super jump), removed again when off or when the character is replaced;
// vehicle invincible = own-property takeDamage() override on the vehicle the player drives (+ repair);
// police off = police.setEnabled(false) + wanted.suppressed + clear (re-asserted every second).
import { VEHICLE_DEFS, VEHICLE_IDS } from '../entities/vehicleDefs.js';
import { createDevMenuView } from './devmenuView.js';
import { injectTheme, injectCSS } from './theme.js';

const SAVE_KEY = 'dev';
const TOGGLES = ['infiniteAmmo', 'god', 'superSpeed', 'superJump', 'policeOff', 'vehicleInvincible', 'timeFrozen'];
const SPEED_MUL = 1.9, JUMP_MUL = 2.1;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// The key router is installed when this module is evaluated, i.e. before any system factory runs, so it is the FIRST
// capture-phase keydown listener on window: Esc while the panel is open must close it before ui/menus.js (whose
// capture listener opens the pause menu on Esc) sees the key.
let activeKeyHandler = null;
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => { if (activeKeyHandler) activeKeyHandler(e); }, true);

export function createDevMenu(game) {
  const toggles = { infiniteAmmo: false, god: false, superSpeed: false, superJump: false, policeOff: false, vehicleInvincible: false, timeFrozen: false };
  let view = null, isOpen = false, prevCtx = 'foot', buttonWanted = true, policeT = 0;
  let button = null, tag = null;
  let patchedChar = null, godChar = null, patchedVeh = null;
  let finishing = false;
  const offs = [];

  // ------------------------------------------------------------------ helpers
  const player = () => (real(game.player) ? game.player : null);
  const notify = (text) => { try { if (real(game.ui) && typeof game.ui.notify === 'function') game.ui.notify(text, { seconds: 2.2 }); } catch (err) { /* ui optional */ } };
  const groundY = (x, z) => {
    const w = game.world;
    if (!real(w)) return 0;
    try { return num(typeof w.surfaceY === 'function' ? w.surfaceY(x, z) : w.heightAt(x, z)); } catch (err) { return 0; }
  };
  const weapons = () => (real(game.combat) && game.combat.WEAPONS) || null;

  function persist() {
    try { game.save.set(SAVE_KEY, { ...toggles }); } catch (err) { /* storage unavailable */ }
  }
  function anyActive() { for (let i = 0; i < TOGGLES.length; i++) if (toggles[TOGGLES[i]]) return true; return false; }

  // ------------------------------------------------------------------ character / vehicle overrides
  // own-property overrides; deleting them restores the prototype methods
  const fastMove = function (x, z, speed) { return Object.getPrototypeOf(this).move.call(this, x, z, num(speed) * (toggles.superSpeed ? SPEED_MUL : 1)); };
  const highJump = function () {
    const ok = Object.getPrototypeOf(this).jump.call(this);
    if (ok && toggles.superJump) { if (this.body) this.body.velocity.y *= JUMP_MUL; else if (this.velocity) this.velocity.y *= JUMP_MUL; }
    return ok;
  };
  const noFall = function (amount, info) {
    if (toggles.superJump && info && info.type === 'fall') return 0;
    return Object.getPrototypeOf(this).takeDamage.call(this, amount, info);
  };
  const vehNoDamage = function () { return 0; };

  function unpatchChar(ch) {
    if (!ch) return;
    if (ch.move === fastMove) delete ch.move;
    if (ch.jump === highJump) delete ch.jump;
    if (ch.takeDamage === noFall) delete ch.takeDamage;
  }
  function syncChar(p) {
    const ch = p ? p.character : null;
    const want = !!ch && (toggles.superSpeed || toggles.superJump);
    if (patchedChar && (patchedChar !== ch || !want)) { unpatchChar(patchedChar); patchedChar = null; }
    if (want && patchedChar !== ch) {
      try {
        if (typeof ch.move === 'function') ch.move = fastMove;
        if (typeof ch.jump === 'function') ch.jump = highJump;
        if (typeof ch.takeDamage === 'function') ch.takeDamage = noFall;
        patchedChar = ch;
      } catch (err) { patchedChar = null; }
    }
    // god mode
    if (godChar && (godChar !== ch || !toggles.god)) { try { godChar.invulnerable = false; } catch (err) { /* gone */ } godChar = null; }
    if (toggles.god && ch) {
      godChar = ch;
      if (ch.invulnerable !== true) ch.invulnerable = true;
      if (ch.alive !== false && num(ch.health) < num(ch.maxHealth, 100)) ch.health = num(ch.maxHealth, 100);
    }
  }
  function syncVehicle(p) {
    const v = p && p.inVehicle ? p.vehicle : null;
    const want = !!v && toggles.vehicleInvincible;
    if (patchedVeh && (patchedVeh !== v || !want)) { if (patchedVeh.takeDamage === vehNoDamage) delete patchedVeh.takeDamage; patchedVeh = null; }
    if (want) {
      if (patchedVeh !== v) { v.takeDamage = vehNoDamage; patchedVeh = v; }
      if ((v.onFire || num(v.health) < num(v.maxHealth, 1000)) && v.alive !== false && typeof v.repair === 'function') v.repair();
    }
  }
  function syncAmmo(p) {
    const inv = p ? p.inventory : null;
    if (!inv) return;
    if (inv.infiniteReserve !== toggles.infiniteAmmo) inv.infiniteReserve = toggles.infiniteAmmo;
    if (!toggles.infiniteAmmo) return;
    const W = weapons(), w = W && W[inv.current];
    if (!w || w.melee || typeof inv.ammo !== 'function') return;
    const s = inv.ammo(inv.current);
    if (s && s.mag < w.mag) s.mag = w.mag;
  }
  function syncPolice(force) {
    if (!toggles.policeOff && !force) return;
    const on = !toggles.policeOff;
    try { if (real(game.police) && typeof game.police.setEnabled === 'function' && game.police.enabled !== on) game.police.setEnabled(on); } catch (err) { /* optional */ }
    const w = game.wanted;
    if (real(w)) {
      try { w.suppressed = !on; if (!on && w.level > 0) w.clear(); } catch (err) { /* optional */ }
    }
  }

  // ------------------------------------------------------------------ cheats
  function setToggle(key, on) {
    on = !!on;
    if (toggles[key] === on) return;
    toggles[key] = on;
    persist();
    refreshBadge();
    if (view) view.sync();
  }

  const cheats = {
    /** Body stats / skills (gameplay/fitness.js cheat): 'max' | 'skills' | 'fat' | 'muscle' | 'thin' | 'reset'. */
    fitness(kind) { const f = game.fitness; return real(f) && typeof f.cheat === 'function' ? f.cheat(kind) === true : false; },
    /** Teleport in front of the nearest gym door (gameplay/gym.js). */
    teleportGym() { const g = game.gym; return real(g) && typeof g.teleportNear === 'function' ? g.teleportNear() === true : false; },
    giveAllWeapons() {
      const p = player(), W = weapons();
      if (!p || !p.inventory || !W) return false;
      const AMMO = { sniper: 30, rocket: 5 };
      for (const id in W) if (!W[id].melee) p.inventory.give(id, AMMO[id] !== undefined ? Math.max(AMMO[id], num(W[id].reserveMax, AMMO[id])) : num(W[id].reserveMax, 300));
      cheats.fullAmmo();
      notify('Tüm silahlar verildi');
      return true;
    },
    fullAmmo() {
      const p = player(), W = weapons();
      const inv = p && p.inventory;
      if (!inv || !W) return false;
      for (const id in W) {
        const w = W[id];
        if (w.melee || !inv.has(id)) continue;
        const s = inv.ammo(id);
        s.mag = w.mag; s.reserve = num(w.reserveMax, s.reserve);
      }
      if (typeof inv.onChange === 'function') { try { inv.onChange(inv); } catch (err) { /* hud */ } }
      notify('Mermi dolduruldu');
      return true;
    },
    setInfiniteAmmo(on) { setToggle('infiniteAmmo', on); syncAmmo(player()); },
    setGod(on) { setToggle('god', on); syncChar(player()); },
    heal() {
      const p = player();
      if (!p) return false;
      p.heal(1e4); p.addArmor(100);
      notify('Can ve zırh dolu');
      return true;
    },
    addMoney(n) {
      const p = player();
      if (!p || typeof p.addMoney !== 'function') return false;
      p.addMoney(num(n));
      notify('+' + Math.round(num(n)).toLocaleString('tr-TR') + ' ₺');
      return true;
    },
    setSuperSpeed(on) { setToggle('superSpeed', on); syncChar(player()); },
    setSuperJump(on) { setToggle('superJump', on); syncChar(player()); },
    clearWanted() { if (real(game.wanted)) { game.wanted.clear(); notify('Aranma seviyesi silindi'); return true; } return false; },
    setWanted(n) {
      const w = game.wanted;
      if (!real(w)) return false;
      n = Math.max(0, Math.min(5, Math.round(num(n))));
      if (n > 0 && toggles.policeOff) { setToggle('policeOff', false); syncPolice(true); }
      if (n === 0) w.clear(); else w.setLevel(n);
      return true;
    },
    setPoliceOff(on) { setToggle('policeOff', on); syncPolice(true); notify(on ? 'Polis kapalı' : 'Polis açık'); },

    spawnVehicle(type) {
      const def = VEHICLE_DEFS[type], p = player();
      if (!def || !real(game.vehicles) || !p) return null;
      if (def.kind === 'boat') return cheats.spawnBoat(type);
      const f = game.cameraRig && game.cameraRig.forwardXZ;
      let fx = f ? num(f.x) : Math.sin(num(p.yaw)), fz = f ? num(f.z) : Math.cos(num(p.yaw));
      const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
      const base = p.inVehicle ? 9 : 4.5;
      let x = 0, z = 0;
      for (let d = base + def.length * 0.5; d >= 3; d -= 1.5) {
        x = p.position.x + fx * d; z = p.position.z + fz * d;
        const w = game.world;
        if (!(real(w) && typeof w.isWater === 'function' && w.isWater(x, z))) break;
      }
      const v = game.vehicles.spawn(type, { position: [x, groundY(x, z) + 0.6, z], yaw: Math.atan2(fx, fz) });
      if (v) notify(def.name + ' çağrıldı');
      return v || null;
    },
    /** Boat on open water near the player (or at the nearest pier mooring), player aboard. */
    spawnBoat(type) {
      const def = VEHICLE_DEFS[type], p = player(), w = game.world, vs = game.vehicles;
      if (!def || !p || !real(vs) || !real(w) || typeof w.isSea !== 'function') return null;
      const deep = (x, z) => w.isSea(x, z) && num(typeof w.groundAt === 'function' ? w.groundAt(x, z) : -9, -9) < -0.5 - (def.draft || 0.3) - 0.8;
      const clear = (x, z) => !vs.list.some((o) => (o.position.x - x) ** 2 + (o.position.z - z) ** 2 < (def.length + o.def.length) ** 2 * 0.3);
      const ok = (x, z, yaw) => clear(x, z) && deep(x, z) && deep(x + Math.sin(yaw) * def.length * 0.6, z + Math.cos(yaw) * def.length * 0.6) && deep(x - Math.sin(yaw) * def.length * 0.6, z - Math.cos(yaw) * def.length * 0.6);
      const f = game.cameraRig && game.cameraRig.forwardXZ;
      const a0 = f ? Math.atan2(num(f.x), num(f.z)) : num(p.yaw);
      let spot = null;
      for (let r = 6; r <= 72 && !spot; r += 6) for (let k = 0; k < 16 && !spot; k++) {
        const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
        const x = p.position.x + Math.sin(a) * r, z = p.position.z + Math.cos(a) * r;
        if (ok(x, z, a)) spot = { x, z, yaw: a };
      }
      if (!spot) {
        const m = vs.marina && typeof vs.marina.nearest === 'function' ? vs.marina.nearest(p.position.x, p.position.z) : null;
        if (!m) { notify('Yakında deniz yok'); return null; }
        if (m.vehicle && vs.list.indexOf(m.vehicle) >= 0 && !m.vehicle.driver) { vs.despawn(m.vehicle); m.vehicle = null; }
        spot = { x: m.x, z: m.z, yaw: m.yaw };
      }
      if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
      const v = vs.spawn(type, { position: [spot.x, -0.5, spot.z], yaw: spot.yaw });
      if (!v) return null;
      p.enterVehicle(v, { instant: true });
      notify(def.name + ' hazır — iyi seyirler');
      cheats.close?.();
      return v;
    },
    spawnAircraft(type = 'marti', where = 'ground') {
      const p = player(), air = game.aircraft;
      if (!p || !real(air) || typeof air.spawn !== 'function') { notify('Uçak sistemi yok'); return null; }
      const name = type === 'simsek' ? 'Şimşek' : 'Martı';
      if (where === 'air') {
        if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
        const pl = air.spawnInAir(type, { height: 150 });
        if (pl) { p.enterVehicle(pl, { instant: true }); notify(name + ' havada — iyi uçuşlar'); cheats.close(); }
        return pl || null;
      }
      if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
      const pl = (where === 'airport' && typeof air.spawnAtAirport === 'function' ? air.spawnAtAirport(type) : null) || air.spawnOnRoad(type, p.position);
      if (!pl) { notify('Yakında uygun düz yol yok'); return null; }
      // put the player beside the door, facing the plane
      const d = pl.doorPosition('left');
      const ox = d.x + (d.x - pl.position.x) * 0.6, oz = d.z + (d.z - pl.position.z) * 0.6;
      p.teleport(ox, groundY(ox, oz) + 0.05, oz, Math.atan2(pl.position.x - ox, pl.position.z - oz));
      notify(name + ' hazır' + (pl.runway && pl.runway.name ? ': ' + pl.runway.name : ''));
      cheats.close();
      return pl;
    },
    repairVehicle() {
      const p = player();
      const v = p && p.inVehicle ? p.vehicle : null;
      if (!v || typeof v.repair !== 'function') { notify('Araçta değilsin'); return false; }
      v.repair(); notify('Araç onarıldı');
      return true;
    },
    setVehicleInvincible(on) { setToggle('vehicleInvincible', on); syncVehicle(player()); },

    setTime(h) { const s = game.sky; if (!real(s)) return false; s.setTime(((num(h) % 24) + 24) % 24); return true; },
    setTimeFrozen(on) { setToggle('timeFrozen', on); if (real(game.sky) && typeof game.sky.setTimePaused === 'function') game.sky.setTimePaused(!!on); },
    setWeather(type) { const s = game.sky; if (!real(s) || typeof s.setWeather !== 'function') return false; s.setWeather(type, 3); return true; },
    setTrafficDensity(d) { const t = game.traffic; if (!real(t)) return false; t.setDensity(d); return true; },
    setPedDensity(d) { const t = game.peds; if (!real(t)) return false; t.setDensity(d); return true; },

    teleport(x, z, yaw) {
      const p = player();
      if (!p || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      p.teleport(x, groundY(x, z) + (p.inVehicle ? 0.6 : 0.05), z, Number.isFinite(yaw) ? yaw : p.yaw);
      return true;
    },
    teleportPoi(name) {
      const w = game.world;
      const poi = real(w) && typeof w.poi === 'function' ? w.poi(name) : null;
      if (!poi) return false;
      const ok = cheats.teleport(num(poi.x), num(poi.z), num(poi.yaw));
      if (ok) notify('Işınlandın: ' + (poi.label || poi.name));
      return ok;
    },
    teleportWaypoint() {
      const ui = game.ui, l = real(ui) && ui.blips && ui.blips.list;
      let t = null;
      if (l) for (let i = 0; i < l.length; i++) if (l[i] && l[i].tag === 'waypoint') { t = l[i].target; break; }
      const pt = t && (t.position && typeof t.position.x === 'number' ? t.position : t);
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) { notify('Haritada hedef işareti yok'); return false; }
      const ok = cheats.teleport(pt.x, pt.z);
      if (ok) notify('Hedef noktaya ışınlandın');
      return ok;
    },

    unlockAllMissions() {
      const m = game.missions;
      if (!real(m) || !m.debug) return false;
      m.debug.unlockAll(); notify('Tüm görevler açıldı');
      return true;
    },
    startMission(id) {
      const m = game.missions;
      if (!real(m)) return false;
      if (m.active) m.abort();
      const ok = m.start(id) !== false;
      if (ok) cheats.close();
      return ok;
    },
    skipMissionStep() {
      const m = game.missions;
      if (!real(m) || !m.debug || !m.active) { notify('Aktif görev yok'); return false; }
      m.debug.skip(); m.debug.solve();
      notify('Görev adımı geçildi');
      return true;
    },
    finishMission() {
      const m = game.missions;
      if (!real(m) || !m.debug || !m.active) { notify('Aktif görev yok'); return false; }
      finishing = true;
      m.debug.autopilot(true, true);
      notify('Görev bitiriliyor…');
      cheats.close();
      return true;
    },

    setShowFps(on) { game.setSetting('showFps', !!on); },
    setQuality(name) { game.setSetting('quality', name); },
    setCulling(on) { const c = game.culling; if (!real(c) || typeof c.setEnabled !== 'function') return false; c.setEnabled(!!on); return true; },

    close() { api.close(); },
  };

  // ------------------------------------------------------------------ DEV button + tag
  const CSS = `
#dev-btn { position: absolute; z-index: 26; right: calc(var(--safe-r) + 8px); top: calc(var(--safe-t) + 58px); display: none;
  min-width: 44px; height: 26px; padding: 0 .6em; border-radius: var(--radius); border: 1px solid rgba(236, 229, 216, 0.34); background: rgba(9, 11, 14, 0.66);
  color: var(--muted); font: 600 12px/24px var(--font-display); letter-spacing: .18em; cursor: pointer; pointer-events: auto;
  touch-action: manipulation; transition: color .12s ease, border-color .12s ease, background-color .08s ease; }
#dev-btn::before { content: ''; position: absolute; inset: -9px -6px; }
#dev-btn:hover, #dev-btn:focus-visible { color: var(--text); border-color: var(--accent); outline: none; }
#dev-btn:active { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
#dev-btn.vis, #dev-tag.vis { display: block; }
#dev-tag { position: absolute; z-index: 26; right: calc(var(--safe-r) + 8px); top: calc(var(--safe-t) + 90px); display: none; pointer-events: none;
  padding: .3em .55em .26em; border-radius: var(--radius); background: var(--accent); color: var(--accent-ink); font: 700 10px/1.1 var(--font-display); letter-spacing: .16em; }
`;

  function buildButton() {
    if (button || !game.uiRoot) return;
    injectTheme();
    injectCSS('lodos-devbtn', CSS);
    button = document.createElement('button');
    button.id = 'dev-btn'; button.type = 'button'; button.textContent = 'DEV';
    button.setAttribute('aria-label', 'Geliştirici menüsü');
    // open on click (not pointerdown): the synthesized click of the same tap must not land on the panel that appears
    button.addEventListener('pointerdown', (e) => e.stopPropagation());
    button.addEventListener('click', (e) => { e.stopPropagation(); api.toggle(); try { game.input.vibrate(8); } catch (err) { /* optional */ } });
    tag = document.createElement('div');
    tag.id = 'dev-tag'; tag.textContent = 'HİLE AÇIK';
    game.uiRoot.appendChild(button); game.uiRoot.appendChild(tag);
    api.button = button; api.tag = tag;
  }

  function refreshBadge() {
    if (!button) return;
    const ctx = real(game.input) ? game.input.context : 'foot';
    const play = game.mode === 'play' && !game.paused && ctx !== 'cutscene';
    button.classList.toggle('vis', buttonWanted && play && !isOpen);
    tag.classList.toggle('vis', play && !isOpen && anyActive());
  }

  // ------------------------------------------------------------------ open / close
  function onKey(e) {
    const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if (e.code === 'F1' || (e.code === 'Backquote' && !typing)) {
      if (e.repeat) return;
      if (!isOpen && game.mode !== 'play') return;
      e.preventDefault(); e.stopImmediatePropagation();
      api.toggle();
    } else if (isOpen && e.code === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation();
      api.close();
    }
  }

  const api = {
    name: 'devmenu',
    cheats,
    toggles,
    button: null, tag: null,
    get isOpen() { return isOpen; },
    get anyActive() { return anyActive(); },

    init() {
      const saved = game.save && typeof game.save.get === 'function' ? game.save.get(SAVE_KEY, null) : null;
      if (saved && typeof saved === 'object') for (const k of TOGGLES) if (typeof saved[k] === 'boolean') toggles[k] = saved[k];
      buildButton();
      activeKeyHandler = onKey;
      const ev = game.events;
      offs.push(ev.on('game:mode', (m) => { if (isOpen && m && m.mode !== 'play') api.close(); refreshBadge(); }));
      offs.push(ev.on('game:paused', (p) => { if (isOpen && p && p.paused) api.close(); refreshBadge(); }));
      offs.push(ev.on('input:context', refreshBadge));
      offs.push(ev.on('app:back', () => { if (isOpen) api.close(); }));
      offs.push(ev.on('mission:passed', () => { if (finishing) { finishing = false; try { game.missions.debug.autopilot(false); } catch (err) { /* */ } } }));
      offs.push(ev.on('mission:failed', () => { if (finishing) { finishing = false; try { game.missions.debug.autopilot(false); } catch (err) { /* */ } } }));
      if (toggles.timeFrozen && real(game.sky) && typeof game.sky.setTimePaused === 'function') game.sky.setTimePaused(true);
      refreshBadge();
    },

    open() {
      if (isOpen) return;
      if (!view) view = createDevMenuView(game, api, { VEHICLE_DEFS, VEHICLE_IDS });
      if (!view) return;
      isOpen = true;
      const inp = game.input;
      if (real(inp)) {
        prevCtx = inp.context;
        inp.releaseAll();
        inp.setContext('menu');
      }
      view.show();
      refreshBadge();
      game.events.emit('devmenu:open', {});
    },

    close() {
      if (!isOpen) return;
      isOpen = false;
      if (view) view.hide();
      const inp = game.input;
      if (real(inp) && inp.context === 'menu' && game.mode === 'play') {
        const p = player();
        const air = p && p.inVehicle && p.vehicle && p.vehicle.isAircraft;
        inp.setContext(p ? (air ? 'air' : p.inVehicle ? 'vehicle' : 'foot') : prevCtx === 'vehicle' || prevCtx === 'air' ? prevCtx : 'foot');
      }
      refreshBadge();
      game.events.emit('devmenu:close', {});
    },

    toggle() { if (isOpen) api.close(); else api.open(); },

    setButtonVisible(on) { buttonWanted = !!on; refreshBadge(); },

    update(dt) {
      const p = player();
      if (patchedChar || godChar || toggles.god || toggles.superSpeed || toggles.superJump) syncChar(p);
      if (patchedVeh || toggles.vehicleInvincible) syncVehicle(p);
      if (toggles.infiniteAmmo) syncAmmo(p);
      if (toggles.policeOff) { policeT -= dt; if (policeT <= 0) { policeT = 1; syncPolice(false); } }
    },

    frameUpdate(realDt) { if (isOpen && view) view.tick(realDt); },

    dispose() {
      if (activeKeyHandler === onKey) activeKeyHandler = null;
      for (const off of offs) off();
      offs.length = 0;
      if (patchedChar) unpatchChar(patchedChar);
      if (godChar) godChar.invulnerable = false;
      if (patchedVeh && patchedVeh.takeDamage === vehNoDamage) delete patchedVeh.takeDamage;
      if (view) view.dispose();
      if (button) button.remove();
      if (tag) tag.remove();
      const st = document.getElementById('lodos-devbtn');
      if (st) st.remove();
    },
  };
  return api;
}
