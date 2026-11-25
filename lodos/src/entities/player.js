// player — the human-controlled entity: owns one Character ("Deniz"), wires input to it and to the vehicle it
// drives, and handles damage feedback, death / arrest, water rescue and save data. See ARCHITECTURE.md ("player").
// Helpers: playerFoot.js (movement, aiming, shooting, crosshair), playerVehicle.js (enter / drive / exit),
// playerCrosshair.js (DOM).
//
// Beyond the contract:
//   maxHealth, body, state (character state), canControl (input is being applied right now)
//   aiming, lockTarget, reversing, enterCandidate          live read-only gameplay state for HUD / AI
//                                  (lockTarget: auto-aim lock or the character under / near the crosshair)
//   weaponDrawn                    the selected firearm is out (holstered by default, see playerFoot.js)
//   drawWeapon() → bool, holsterWeapon()                    programmatic draw / holster (e.g. missions)
//   serialize() → { money, health, armor, weapons: [{ id, mag, reserve }], current, position: [x, y, z], yaw }
//   deserialize(data)                                       tolerant of missing / malformed fields
//                                                           (replaces the loadout; rounds are kept, magazines come back full)
//   spawn({ x, y?, z, yaw? })      also revives (full health, armor cleared after a death) and re-seats the camera
//   exitVehicle({ instant?, silent? })                      silent: no door sounds
//   wasted, busted                                          flags, cleared by spawn()
//   isStub                         true while there is no character AND no vehicle to control (the characters
//                                  system is absent) — the player then does nothing, exactly like a stub
//   dispose()
//   swimming                       the character swims (characters.js); weapons are holstered, no aiming
// Water: deep water is swum in (characters.js). A vehicle that sinks (vehicle.sinking) is left at once — the player
//   swims up while the car is lost. Last resorts: out of the world (y < FALL_LIMIT), or swimming without getting
//   anywhere (< SWIM_STUCK_DIST in SWIM_STUCK_TIME s) → fade + teleport to the nearest shore ('player:rescued').
//   A world without the sea model (no isSea / groundAt, e.g. test grounds) keeps the old fade-and-rescue for deep water.
// Events beyond the contract: 'player:damaged' { amount, info, health, armor }, 'player:carjack' { vehicle, victim },
//   'player:spawned' { position }, 'player:rescued' { position } (stuck in water / out-of-world), 'player:character' { character }
//   (the Character object was replaced: the characters system has no revive, so a dead body is swapped for a new one).
// Without a flow system (stub) the player respawns itself 4 s after 'player:wasted' / 'player:busted'.
// Without a characters system enterVehicle() still works: the player then simply drives the vehicle.
// Dying inside a vehicle takes the player out of it ('player:exitVehicle' fires before 'player:wasted').
// Damage feedback also fires for hits the armor soaked completely. The weapon is holstered while driving and after
// leaving a vehicle (aim / fire / selecting a weapon draws it again).
import * as THREE from 'three';
import { clamp, clamp01 } from '../core/util.js';
import { createFootControl } from './playerFoot.js';
import { createVehicleControl } from './playerVehicle.js';

const WATER_DEPTH = 1.2;        // a car deeper than this is lost
const SWIM_STUCK_TIME = 60, SWIM_STUCK_DIST = 6;
const FALL_LIMIT = -30;         // below this height the world is gone
const SELF_RESPAWN = 4;         // s, only when no flow system exists
const TXT_RESCUED = 'Kıyıya zor çıktın';
const KILL_INFO = { type: 'fall' }, WATER_INFO = { type: 'water' }, WRECK_INFO = { type: 'explosion' };

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const idOf = (w) => (typeof w === 'string' ? w : w && typeof w.id === 'string' ? w.id : null);

/** Fists-only inventory used while the combat system is absent, so player.inventory is always usable. */
function bareInventory() {
  const ammo = { mag: 0, reserve: 0 }, list = ['fist'];
  return {
    current: 'fist', ammo: () => ammo, give: () => false, select: (id) => id === 'fist', next() {}, prev() {},
    has: (id) => id === 'fist', reload: () => false, list: () => list,
  };
}

export function createPlayer(game) {
  const position = new THREE.Vector3(), velocity = new THREE.Vector3();
  const lastSafe = new THREE.Vector3(), _v = new THREE.Vector3();
  const state = { character: null, vehicle: null, inventory: bareInventory() };
  const bare = { health: 100, armor: 0 };                 // only used while there is no character
  const evMoney = { money: 0, delta: 0 }, evHurt = { amount: 0, info: null, health: 0, armor: 0 };
  const evPos = { position }, evChar = { character: null }, evNone = {};
  const spawnOpts = { kind: 'foot', min: 0, max: 200 };
  const offs = [];

  let foot = null, drive = null;
  let money = 0, control = true, frozen = false, wasted = false, busted = false;
  let seenHealth = 100, seenArmor = 0;
  let respawnT = -1, hurtSeen = false, envT = 0, safeT = 0, hasSafe = false, rescueT = -1, lowPulse = 0;
  let swimT = 0;
  const swimAnchor = new THREE.Vector3();

  // ------------------------------------------------------------------ character
  function createCharacter() {
    const ch = game.characters.create({ preset: 'player', kind: 'player', team: 'player', name: 'Deniz' });
    return ch && ch.position ? ch : null;
  }

  function createInventory(ch) {
    const inv = game.combat.createInventory(ch);
    return inv && typeof inv.ammo === 'function' && typeof inv.list === 'function' ? inv : bareInventory();
  }

  function readWeapons() {
    const inv = state.inventory, res = [];
    const list = inv.list();
    if (!Array.isArray(list)) return res;
    for (const w of list) {
      const id = idOf(w);
      if (!id || id === 'fist') continue;
      const a = inv.ammo(id);
      res.push({ id, mag: Math.max(0, Math.round(num(a && a.mag))), reserve: Math.max(0, Math.round(num(a && a.reserve))) });
    }
    return res;
  }

  function giveWeapons(weapons, current) {
    const inv = state.inventory;
    if (Array.isArray(weapons)) {
      for (const w of weapons) {
        const id = idOf(w);
        if (id && id !== 'fist') inv.give(id, Math.max(0, Math.round(num(w.mag) + num(w.reserve))));
      }
    }
    if (typeof current === 'string' && inv.has(current)) inv.select(current);
  }

  /** A dead character comes back through its own revive() when it has one; otherwise the body is replaced. */
  function revive() {
    const ch = state.character;
    if (!ch || ch.alive) return;
    if (typeof ch.revive === 'function') { ch.revive(); if (ch.alive) return; }
    const weapons = readWeapons(), current = state.inventory.current;
    const next = createCharacter();
    if (!next) return;
    game.characters.remove(ch);
    state.character = next;
    state.inventory = createInventory(next);
    giveWeapons(weapons, current);
    evChar.character = next;
    game.events.emit('player:character', evChar);
  }

  function sync() {
    const src = state.vehicle || state.character;
    if (!src) return;
    const p = src.position, v = src.velocity;
    if (p && p.x === p.x && p.y === p.y && p.z === p.z) position.copy(p);
    if (v && v.x === v.x && v.y === v.y && v.z === v.z) velocity.copy(v); else velocity.set(0, 0, 0);
  }

  function groundAt(x, z) {
    const w = game.world;
    return typeof w.heightAt === 'function' ? num(w.heightAt(x, z)) : 0;
  }

  const canControl = () => control && !frozen && !wasted && !busted && rescueT < 0 && game.mode === 'play' && player.alive;

  // ------------------------------------------------------------------ damage / death
  /** Remember health + armor so a hit that the armor soaked completely still gets its feedback. */
  function mark() { seenHealth = player.health; seenArmor = player.armor; }

  function onHurt(amount, info) {
    hurtSeen = true;
    amount = Math.max(num(amount), (seenHealth - player.health) + (seenArmor - player.armor));
    mark();
    if (!(amount > 0)) return;
    const k = clamp01(amount / 40);
    game.postfx.setDamage(0.35 + 0.65 * k);
    game.cameraRig.shake(0.16 + 0.44 * k, 0.24 + 0.2 * k);
    game.input.vibrate(Math.round(30 + 90 * k));
    evHurt.amount = amount; evHurt.info = info || null; evHurt.health = player.health; evHurt.armor = player.armor;
    game.events.emit('player:damaged', evHurt);
    evHurt.info = null;
  }

  function onDied() {
    if (wasted) return;
    wasted = true;
    drive.cancel(); foot.rest();
    if (state.vehicle) drive.exit({ instant: true, silent: true });      // the body leaves the wreck; the camera stays with it
    if (state.character) state.character.move(0, 0, 0);
    game.events.emit('player:wasted', evNone);
    if ((!game.flow || game.flow.isStub)) respawnT = SELF_RESPAWN;
  }

  // ------------------------------------------------------------------ water / out of the world
  /** The car is going under: out of it at once (the character swims up), the vehicle is lost. */
  function abandonSinking(v) {
    drive.exit({ instant: true, silent: true });
    game.audio.play('splash');
    if (v.alive !== false && typeof v.takeDamage === 'function' && !v.isStub && typeof v.sinking !== 'boolean') {
      v.takeDamage(num(v.maxHealth, 1000) * 2, WATER_INFO);      // no sinking model on this vehicle: lose it now
    }
  }

  function finishRescue() {
    rescueT = -1;
    swimT = 0;
    const v = state.vehicle;
    if (v) {
      drive.exit({ instant: true, silent: true });
      if (typeof v.takeDamage === 'function') v.takeDamage(num(v.maxHealth, 1000) * 2, WATER_INFO);   // the car is lost
    }
    const w = game.world;
    const spot = typeof w.findSpawn === 'function' ? w.findSpawn(position, spawnOpts) : null;
    let x = 0, z = 0, yaw = player.yaw;
    if (spot && num(spot.x, NaN) === spot.x && num(spot.z, NaN) === spot.z) { x = spot.x; z = spot.z; yaw = num(spot.yaw, yaw); }
    else if (hasSafe) { x = lastSafe.x; z = lastSafe.z; }
    const ch = state.character;
    if (ch) {
      ch.teleport(x, hasSafe && !spot ? lastSafe.y : groundAt(x, z), z, yaw);
      if (ch.alive) {
        const lost = Math.min(20, Math.max(0, num(ch.health) - 1));     // costs health, never the life
        if (lost > 0) { try { ch.health = num(ch.health) - lost; } catch (err) { /* read-only health */ } onHurt(lost, WATER_INFO); }
      }
    }
    sync();
    safeT = 0;
    game.cameraRig.snap(true);
    game.ui.notify(TXT_RESCUED);
    game.ui.fade(0, 0.6);
    game.events.emit('player:rescued', evPos);
  }

  function checkEnvironment(dt) {
    if (rescueT >= 0) { rescueT += dt; if (rescueT >= 0.3) finishRescue(); return; }
    envT -= dt;
    if (envT > 0) return;
    envT = 0.2;
    if (wasted) return;
    const w = game.world;
    const depth = typeof w.waterDepthAt === 'function' ? num(w.waterDepthAt(position.x, position.z)) : 0;
    const ch = state.character, v = state.vehicle;
    // worlds without the sea model (isSea / groundAt) cannot be swum in: the old rescue applies there
    const seaModel = typeof w.isSea === 'function' && typeof w.groundAt === 'function';
    if (v && seaModel && (v.sinking === true || (typeof v.sinking !== 'boolean' && depth > WATER_DEPTH && position.y < -0.6)) && ch) { abandonSinking(v); return; }
    // swimming: the character handles it; only a swimmer that gets nowhere for a minute is helped out
    const swimming = !!(ch && !v && ch.swimming);
    if (swimming) {
      swimT += 0.2;
      if (swimT <= 0.2 || Math.hypot(position.x - swimAnchor.x, position.z - swimAnchor.z) > SWIM_STUCK_DIST) { swimAnchor.copy(position); swimT = 0.2; }
    } else swimT = 0;
    if (position.y < FALL_LIMIT || (swimming && swimT > SWIM_STUCK_TIME) || ((!ch || !seaModel) && depth > WATER_DEPTH)) {
      rescueT = 0;
      drive.cancel(); foot.rest();
      game.ui.fade(1, 0.25);
      if (depth > WATER_DEPTH) game.audio.play('splash');
      return;
    }
    const grounded = v ? num(v.wheelsOnGround, 4) >= 3 : !!(ch && ch.onGround !== false && ch.state !== 'ragdoll');
    if (depth <= 0.05 && grounded && position.y > -5) {
      safeT += 0.2;
      if (safeT >= 0.6) { lastSafe.copy(position); hasSafe = true; }
    } else safeT = 0;
  }

  // ------------------------------------------------------------------ system
  const player = {
    name: 'player',
    kind: 'player',
    team: 'player',
    position, velocity,

    get isStub() { return !state.character && !state.vehicle; },
    get character() { return state.character; },
    get vehicle() { return state.vehicle; },
    get inVehicle() { return !!state.vehicle; },
    get inventory() { return state.inventory; },
    get body() { return state.character ? state.character.body || null : null; },
    get state() { return state.character ? state.character.state : state.vehicle ? 'drive' : 'idle'; },
    get yaw() { const s = state.vehicle || state.character; return s ? num(s.yaw) : 0; },
    get health() { return state.character ? Math.max(0, num(state.character.health)) : bare.health; },
    get maxHealth() { return state.character ? num(state.character.maxHealth, 100) : 100; },
    get armor() { return state.character ? Math.max(0, num(state.character.armor)) : bare.armor; },
    get alive() { return state.character ? state.character.alive !== false && num(state.character.health, 1) > 0 : bare.health > 0; },
    get money() { return money; },
    get frozen() { return frozen; },
    set frozen(v) { frozen = !!v; },
    get canControl() { return canControl(); },
    get swimming() { return !!(state.character && !state.vehicle && state.character.swimming); },
    get wasted() { return wasted; },
    get busted() { return busted; },
    get aiming() { return foot ? foot.aiming : false; },
    get lockTarget() { return foot ? foot.lockTarget : null; },
    get weaponDrawn() { return foot ? foot.drawn : false; },
    drawWeapon() { return foot && !state.vehicle ? foot.draw() : false; },
    holsterWeapon() { if (foot) foot.holster(); },
    get reversing() { return drive ? drive.reversing : false; },
    get enterCandidate() { return drive ? drive.candidate : null; },

    init() {
      state.character = createCharacter();
      if (state.character) state.inventory = createInventory(state.character);
      foot = createFootControl(game, player, state);
      drive = createVehicleControl(game, player, state);
      const ev = game.events;
      offs.push(
        ev.on('character:damaged', (e) => { if (e && e.character === state.character && state.character) onHurt(num(e.amount), e.info); }),
        ev.on('character:died', (e) => { if (e && e.character === state.character && state.character) onDied(); }),
        ev.on('vehicle:destroyed', (e) => {
          if (!e || !e.vehicle || e.vehicle !== state.vehicle) return;
          if (e.info && e.info.type === 'water') { drive.exit({ instant: true, silent: true }); return; }      // sunk: swim
          player.kill(e.info && e.info.source ? e.info : WRECK_INFO);
        }),
      );
      sync();
      mark();
      if (state.character) {
        game.input.setContext('foot');
        game.cameraRig.follow(state.character, 'character', { behind: true });
      }
    },

    update(dt) {
      if (!state.character && !state.vehicle) return;
      sync();
      const ch = state.character, v = state.vehicle;
      if (!wasted && ((ch && !player.alive) || (v && v.alive === false))) {
        if (ch && ch.alive !== false && v && v.alive === false) player.kill(WRECK_INFO); else onDied();
      }
      if (respawnT >= 0) {
        respawnT -= dt;
        if (respawnT < 0) { respawnT = -1; player.spawn({ x: position.x, z: position.z, yaw: player.yaw }); }
      }
      const ok = canControl();
      if (state.vehicle) { foot.rest(); drive.updateDrive(dt, ok); }
      else if (ch) foot.update(dt, ok, drive.updateFoot(dt, ok));
      checkEnvironment(dt);

      // heartbeat vignette when badly hurt
      if (ch && !wasted) {
        const r = player.health / (player.maxHealth || 100);
        if (r < 0.3) { lowPulse += dt * 5.5; game.postfx.setDamage((0.3 - r) / 0.3 * (0.22 + 0.12 * Math.sin(lowPulse))); }
      }
      mark();
    },

    addMoney(delta) {
      delta = Math.round(num(delta));
      const next = Math.max(0, money + delta);
      evMoney.delta = next - money; money = next; evMoney.money = money;
      if (evMoney.delta !== 0) game.events.emit('player:money', evMoney);
      return money;
    },

    spawn(o) {
      const x = num(o && o.x), z = num(o && o.z), yaw = num(o && o.yaw);
      if (state.vehicle) drive.exit({ instant: true, silent: true });
      drive.cancel();
      const died = wasted || !player.alive;
      revive();
      const ch = state.character;
      wasted = false; busted = false; respawnT = -1; rescueT = -1; safeT = 0; hasSafe = false;
      if (ch) {
        ch.teleport(x, num(o && o.y, groundAt(x, z)), z, yaw);
        if (typeof ch.setPose === 'function') ch.setPose(null);
        ch.face(null); ch.setAim(false, 0); ch.move(0, 0, 0);
        try { ch.health = num(ch.maxHealth, 100); if (died) ch.armor = 0; } catch (err) { /* read-only on the character */ }
        game.input.setContext('foot');
        game.cameraRig.follow(ch, 'character', { behind: true });
      } else { bare.health = 100; if (died) bare.armor = 0; position.set(x, num(o && o.y, groundAt(x, z)), z); }
      foot.rest();
      sync();
      mark();
      game.cameraRig.snap(true);
      game.events.emit('player:spawned', evPos);
    },

    teleport(x, y, z, yaw) {
      x = num(x, position.x); z = num(z, position.z); y = num(y, groundAt(x, z)); yaw = num(yaw, player.yaw);
      const s = state.vehicle || state.character;
      if (s && typeof s.teleport === 'function') s.teleport(x, y, z, yaw); else position.set(x, y, z);
      drive.cancel();
      sync();
      safeT = 0;
      game.cameraRig.snap(true);
    },

    enterVehicle(vehicle, opts) { return wasted ? false : drive.enter(vehicle, opts); },
    exitVehicle(opts) { return drive.exit(opts); },

    setControl(on) {
      control = !!on;
      if (!control && drive) { drive.cancel(); if (!state.vehicle) foot.rest(); }
    },

    heal(n) {
      n = num(n);
      if (n <= 0 || !player.alive) return;
      const ch = state.character;
      if (ch) { try { ch.health = Math.min(num(ch.maxHealth, 100), num(ch.health) + n); } catch (err) { /* read-only */ } }
      else bare.health = Math.min(100, bare.health + n);
      mark();
    },

    addArmor(n) {
      n = num(n);
      if (n <= 0) return;
      const ch = state.character;
      if (ch) { try { ch.armor = clamp(num(ch.armor) + n, 0, 100); } catch (err) { /* read-only */ } }
      else bare.armor = clamp(bare.armor + n, 0, 100);
      mark();
    },

    takeDamage(amount, info) {
      amount = num(amount);
      if (amount <= 0 || wasted || !player.alive) return 0;
      const ch = state.character;
      let dealt;
      if (ch) {
        hurtSeen = false;
        dealt = num(ch.takeDamage(amount, info));
        if (!hurtSeen) onHurt(dealt, info);
      } else {
        const soak = Math.min(bare.armor, amount);
        bare.armor -= soak;
        dealt = Math.min(bare.health, amount - soak);
        bare.health -= dealt;
        onHurt(dealt + soak, info);
      }
      if (!player.alive) onDied();
      return dealt;
    },

    kill(info) {
      if (wasted) return;
      const ch = state.character;
      if (ch && ch.alive !== false) {
        if (typeof ch.kill === 'function') ch.kill(info || KILL_INFO);
        else ch.takeDamage(num(ch.health, 100) + num(ch.armor) + 1e5, info || KILL_INFO);
        if (ch.alive !== false && num(ch.health) > 0) { try { ch.health = 0; ch.alive = false; } catch (err) { /* read-only */ } }
      } else if (!ch) bare.health = 0;
      onDied();
    },

    arrest() {
      if (busted || wasted || !player.alive) return;
      busted = true;
      drive.cancel(); foot.rest();
      const ch = state.character;
      if (ch && !state.vehicle) { ch.move(0, 0, 0); if (typeof ch.setPose === 'function') ch.setPose('hands_up'); }
      game.events.emit('player:busted', evNone);
      if ((!game.flow || game.flow.isStub)) respawnT = SELF_RESPAWN;
    },

    serialize() {
      return {
        money, health: Math.round(player.health), armor: Math.round(player.armor),
        weapons: readWeapons(), current: typeof state.inventory.current === 'string' ? state.inventory.current : 'fist',
        position: [+position.x.toFixed(2), +position.y.toFixed(2), +position.z.toFixed(2)], yaw: +player.yaw.toFixed(3),
      };
    },

    deserialize(data) {
      if (!data || typeof data !== 'object') return false;
      const p = Array.isArray(data.position) ? data.position : null;
      if (p && num(p[0], NaN) === p[0] && num(p[2], NaN) === p[2]) player.spawn({ x: p[0], y: num(p[1], undefined), z: p[2], yaw: num(data.yaw) });
      money = Math.max(0, Math.round(num(data.money, money)));
      evMoney.money = money; evMoney.delta = 0;
      game.events.emit('player:money', evMoney);
      const ch = state.character;
      const health = clamp(num(data.health, 100), 1, player.maxHealth), armor = clamp(num(data.armor), 0, 100);
      if (ch) { try { ch.health = health; ch.armor = armor; } catch (err) { /* read-only */ } }
      else { bare.health = health; bare.armor = armor; }
      mark();
      if (typeof state.inventory.clear === 'function') state.inventory.clear();      // the save replaces the loadout
      giveWeapons(data.weapons, data.current);
      return true;
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      if (drive) drive.cancel();
      if (state.vehicle) drive.exit({ instant: true, silent: true });
      if (foot) foot.dispose();
      if (state.character) game.characters.remove(state.character);
      state.character = null; state.vehicle = null;
    },
  };
  return player;
}
