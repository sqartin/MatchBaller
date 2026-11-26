// Player ↔ vehicle glue: finding a car to enter, the walk-to-door / carjack sequence, driving input with
// reverse logic, exits and bail-outs. Created by entities/player.js; not a system of its own.
//
//   createVehicleControl(game, player, state) → {
//     candidate                 best vehicle to enter right now (may be locked) or null
//     busy                      true while the enter sequence owns the character
//     reversing                 reverse gear selected by the pedal logic
//     updateFoot(dt, control)   scan + prompt + 'interact' + auto-walk; returns true while it steers the character
//     updateDrive(dt, control)  input → vehicle.controls, in-car actions, exit handling
//     enter(vehicle, opts)      opts { instant? } → bool        exit(opts) → bool     opts { instant? }
//     cancel()                  abort a running enter / exit sequence, clear the prompt
//   }
// `state` is the private record of player.js ({ character, vehicle, ... }).
//
// Aircraft (entities/aircraft.js, vehicle-like with isAircraft = true): found by the same scan (game.aircraft.list),
// prompt "Uçağa bin"; once seated the input context is 'air', the camera follows in 'aircraft' mode and the plane maps
// input.air through plane.applyInput(); 'interact' leaves only when plane.canExit (on the wheels below 20 km/h, or
// sinking) — otherwise a notice says to slow down. The 'air' context is re-asserted if a menu restored 'vehicle'.
//
// Two-wheelers / boats (vehicleDefs kind 'bike' / 'boat'): own prompts ("Motosiklete bin", "Tekneye bin"); boats are
// boarded at once (no walk to a door over the water) — also while swimming next to them (only boats are offered then);
// leaving a boat steps onto a pier / quay beside it when there is one (vehicles.js doorPosition), else into the water.
//
// Pedal logic: forward — throttle drives, brake brakes; holding the brake at a standstill for 0.22 s selects
// reverse. Reverse — brake drives backwards, throttle brakes; once (nearly) stopped the throttle selects forward.
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';
import { clamp } from '../core/util.js';
import * as CH from './characters.js';

const ENTER_RANGE = 3.2;        // max distance to a door
const WALK_TIMEOUT = 2.5;       // then snap to the door
const DOOR_TIME = 0.28;         // door opens → seated
const BAIL_SPEED = 8;           // m/s: above this 'interact' is a bail-out
const STOP_SPEED = 1.2;
const REVERSE_HOLD = 0.22;
const SCAN_EVERY = 0.12;
const TXT_ENTER = 'Araca bin', TXT_EXIT = 'Araçtan in', TXT_LOCKED = 'Araç kilitli';
const TXT_ENTER_BIKE = 'Motosiklete bin', TXT_ENTER_BOAT = 'Tekneye bin', TXT_ENTER_JET = 'Jet skiye bin', BOARD_RANGE = 2.6;
const enterText = (v) => (v.isAircraft ? TXT_ENTER_AIR : v.isBoat ? (v.def && v.def.body === 'jetski' ? TXT_ENTER_JET : TXT_ENTER_BOAT) : v.isBike ? (v.def && v.def.pedal ? 'Bisiklete bin' : TXT_ENTER_BIKE) : TXT_ENTER);
const TXT_ENTER_AIR = 'Uçağa bin', TXT_EXIT_AIR = 'Uçaktan in', TXT_SLOW_AIR = 'İnmek için yere in ve 20 km/sa altına yavaşla';

const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const speedOf = (name, d) => { const v = CH[name]; return typeof v === 'number' && v > 0 ? v : d; };
const trySet = (o, k, v) => { try { o[k] = v; } catch (err) { /* read-only on the other module: its own bookkeeping wins */ } };

export function createVehicleControl(game, player, state) {
  const RUN = speedOf('RUN', 5.2), WALK = speedOf('WALK', 1.6);
  const _door = new THREE.Vector3(), _door2 = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _imp = new THREE.Vector3();
  const rayOpts = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBody: null };
  const evEnter = { vehicle: null }, evExit = { vehicle: null }, evJack = { vehicle: null, victim: null };
  const doorSound = { position: _door, delay: 0 }, closeSound = { position: _door, delay: 0.32 };

  const seq = { phase: 'none', vehicle: null, side: 'left', t: 0, jack: null };
  let candidate = null, scanT = 0, promptShown = null, hintShown = null;
  let reverse = false, holdT = 0, hornOn = false, lastVehicle = null;

  // ------------------------------------------------------------------ helpers
  function door(v, side, out) {
    const p = typeof v.doorPosition === 'function' ? v.doorPosition(side, out) : null;
    if (p && p.x === p.x && p.z === p.z) { if (p !== out) out.copy(p); return out; }
    // contract fallback: beside the body, left = local +X
    const yaw = num(v.yaw), w = num(v.def && v.def.width, 1.8) / 2 + 0.6, s = side === 'left' ? 1 : -1;
    return out.set(v.position.x + Math.cos(yaw) * w * s, v.position.y, v.position.z - Math.sin(yaw) * w * s);
  }

  function setPrompt(text) {
    if (text === promptShown) return;
    promptShown = text;
    if (text) game.ui.prompt('interact', text); else game.ui.prompt(null);
  }
  function setHint(text) {
    if (text === hintShown) return;
    hintShown = text;
    game.input.setPrompt('interact', text);
  }

  function holster(on) {
    const inv = state.inventory;
    if (inv && typeof inv.setHolstered === 'function') inv.setHolstered(on);
  }

  function radio(on) {
    const r = game.audio.radio;
    if (r && typeof r.setActive === 'function') r.setActive(on);
  }

  function removeOccupant(v, who) {
    if (typeof v.removeOccupant === 'function') { v.removeOccupant(who); return; }
    if (v.driver === who) trySet(v, 'driver', null);
    const o = v.occupants;
    if (Array.isArray(o)) { const i = o.indexOf(who); if (i >= 0) o.splice(i, 1); }
  }

  function scan(boatsOnly) {
    candidate = null;
    const ch = state.character;
    if (!ch) return;
    best = Infinity;
    scanList(game.vehicles.list, ch, boatsOnly);
    if (boatsOnly) return;
    const air = game.aircraft;
    if (air && !air.isStub && Array.isArray(air.list) && air.list.length) scanList(air.list, ch);
  }

  let best = Infinity;
  function scanList(list, ch, boatsOnly) {
    if (!Array.isArray(list)) return;
    const p = ch.position, f = game.cameraRig.forwardXZ;
    const fx = f && typeof f.x === 'number' ? f.x : Math.sin(num(ch.yaw)), fz = f && typeof f.z === 'number' ? f.z : Math.cos(num(ch.yaw));
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v || v.alive === false || !v.position) continue;
      if (boatsOnly && !v.isBoat) continue;
      if (v.isBoat) {
        // boats: board from anywhere within reach of the hull (pier, quay, or swimming alongside)
        const bx = v.position.x - p.x, bz = v.position.z - p.z, f = v.forward;
        const along = bx * f.x + bz * f.z, across = bx * f.z - bz * f.x;
        const ea = Math.max(0, Math.abs(along) - num(v.def && v.def.length, 4) / 2), ec = Math.max(0, Math.abs(across) - num(v.def && v.def.width, 2) / 2);
        const d = Math.hypot(ea, ec);
        if (d > BOARD_RANGE || Math.abs(v.position.y - p.y) > 3 || Math.abs(num(v.speed)) > 4) continue;
        const score = d - 1.4 * ((bx * fx + bz * fz) / (Math.hypot(bx, bz) || 1)) - 0.5;
        if (score < best) { best = score; candidate = v; }
        continue;
      }
      const dx = v.position.x - p.x, dz = v.position.z - p.z, reach = ENTER_RANGE + num(v.def && v.def.length, 4.5) * 0.5 + 1.5;
      if (dx * dx + dz * dz > reach * reach || Math.abs(v.position.y - p.y) > 2.5) continue;
      if (Math.abs(num(v.speed)) > 6) continue;
      door(v, 'left', _door); door(v, 'right', _door2);
      const d = Math.min(Math.hypot(_door.x - p.x, _door.z - p.z), Math.hypot(_door2.x - p.x, _door2.z - p.z));
      if (d > ENTER_RANGE) continue;
      const len = Math.hypot(dx, dz) || 1;
      const score = d - 1.4 * ((dx * fx + dz * fz) / len);      // prefer the one in front
      if (score < best) { best = score; candidate = v; }
    }
  }

  // ------------------------------------------------------------------ entering
  function mount(v) {
    const ch = state.character;
    if (lastVehicle && lastVehicle !== v) trySet(lastVehicle, 'isPlayerVehicle', false);
    lastVehicle = v;
    trySet(v, 'isPlayerVehicle', true);
    state.vehicle = v;
    if (ch && v.driver !== ch) {
      if (typeof v.setDriver === 'function') v.setDriver(ch);
      else {
        trySet(v, 'driver', ch);
        if (Array.isArray(v.occupants) && v.occupants.indexOf(ch) < 0) v.occupants.push(ch);
      }
    }
    game.traffic.release(v);
    game.aiDrivers.detach(v);
    if (v.mode && v.mode !== 'physics' && typeof v.setMode === 'function') v.setMode('physics');
    trySet(v, 'engineOn', true);
    reverse = false; holdT = 0; hornOn = false;
    seq.phase = 'none'; seq.vehicle = null; seq.jack = null;
    candidate = null;
    setPrompt(null); setHint(v.isAircraft ? null : TXT_EXIT);
    game.input.setContext(v.isAircraft ? 'air' : 'vehicle');
    game.cameraRig.follow(v, v.isAircraft ? 'aircraft' : 'vehicle');
    radio(!(v.def && v.def.pedal));        // bicycles have no radio
    holster(true);
    const hud = game.ui.hud;
    if (hud && typeof hud.showVehicle === 'function' && v.def && v.def.name) hud.showVehicle(v.def.name);
    evEnter.vehicle = v;
    game.events.emit('player:enterVehicle', evEnter);
  }

  function seat(v, jack) {
    const ch = state.character;
    if (jack && jack !== ch && v.driver === jack) {
      // carjack: the driver is dragged out of the door we are standing at and goes down for a moment
      if (typeof jack.exitVehicle === 'function') jack.exitVehicle(seq.side);
      removeOccupant(v, jack);
      const yaw = num(v.yaw), s = seq.side === 'left' ? 1 : -1;
      _imp.set(Math.cos(yaw) * 150 * s - Math.sin(yaw) * 60, 90, -Math.sin(yaw) * 150 * s - Math.cos(yaw) * 60);
      if (typeof jack.ragdoll === 'function') jack.ragdoll(_imp, 1.8);
      evJack.vehicle = v; evJack.victim = jack;
      game.events.emit('player:carjack', evJack);
      evJack.victim = null;
    }
    if (ch && ch.enterVehicle(v, 0) === false) { abort(); return false; }      // seat taken after all, or the character cannot sit
    door(v, seq.side, _door);
    game.audio.play('door_close', closeSound);
    mount(v);
    return true;
  }

  function begin(v) {
    const ch = state.character;
    if (!ch) return false;
    if (v.isBoat) { seq.side = 'left'; return seat(v, v.driver && v.driver !== ch ? v.driver : null); }   // step / climb aboard
    seq.vehicle = v; seq.t = 0; seq.phase = 'walk';
    seq.jack = v.driver && v.driver !== ch ? v.driver : null;
    seq.side = 'left';
    if (!seq.jack) {
      door(v, 'left', _door); door(v, 'right', _door2);
      const p = ch.position;
      if (Math.hypot(_door2.x - p.x, _door2.z - p.z) + 0.8 < Math.hypot(_door.x - p.x, _door.z - p.z)) seq.side = 'right';
    }
    setPrompt(null);
    return true;
  }

  function abort() {
    const ch = state.character;
    if (seq.phase !== 'none' && seq.phase !== 'stop' && ch) { ch.move(0, 0, 0); ch.face(null); }
    seq.phase = 'none'; seq.vehicle = null; seq.jack = null;
  }

  function stepEnter(dt) {
    const ch = state.character, v = seq.vehicle;
    if (!ch || !v || v.alive === false || v.locked || ch.alive === false || (ch.swimming && !v.isBoat) || ch.state === 'ragdoll') { abort(); return; }
    seq.t += dt;
    door(v, seq.side, _door);
    const p = ch.position, dx = _door.x - p.x, dz = _door.z - p.z, d = Math.hypot(dx, dz);
    const yawIn = Math.atan2(v.position.x - _door.x, v.position.z - _door.z);
    if (seq.phase === 'walk') {
      const inp = game.input;
      const push = Math.hypot(num(inp.moveX), num(inp.moveY));
      if (d > 9 || Math.abs(num(v.speed)) > 7 || (push > 0.6 && seq.t > 0.35)) { abort(); return; }   // car left, or the player changed their mind
      if (d < 0.5 || seq.t > WALK_TIMEOUT) {
        if (d >= 0.5) ch.teleport(_door.x, num(_door.y, p.y), _door.z, yawIn);
        ch.move(0, 0, 0); ch.face(yawIn);
        seq.phase = 'door'; seq.t = 0;
        game.audio.play('door_open', doorSound);
      } else {
        ch.face(null);
        ch.move(dx / d, dz / d, d < 1.3 ? Math.max(WALK * 1.5, 2.4) : RUN);
      }
    } else if (seq.phase === 'door') {
      ch.move(0, 0, 0); ch.face(yawIn);
      if (d > 2.5) { abort(); return; }
      if (seq.t >= DOOR_TIME) { ch.face(null); seat(v, seq.jack); }
    }
  }

  // ------------------------------------------------------------------ leaving
  function exitSide(v) {
    const physics = game.physics;
    if (!physics || typeof physics.raycast !== 'function') return 'left';
    rayOpts.ignoreBody = v.body || null;
    _a.copy(v.position); _a.y += 0.9;
    let side = 'left';
    for (let i = 0; i < 2; i++) {
      side = i === 0 ? 'left' : 'right';
      door(v, side, _b); _b.y = _a.y;
      _b.x += (_b.x - _a.x) * 0.25; _b.z += (_b.z - _a.z) * 0.25;
      if (!physics.raycast(_a, _b, rayOpts)) { rayOpts.ignoreBody = null; return side; }
    }
    rayOpts.ignoreBody = null;
    return 'left';
  }

  function dismount(bail, silent) {
    const v = state.vehicle, ch = state.character;
    if (!v) return false;
    const spd = Math.abs(num(v.speed));
    const side = exitSide(v);
    const c = v.controls, steer = c ? num(c.steer) : 0;
    if (hornOn && typeof v.horn === 'function') v.horn(false);
    hornOn = false;
    door(v, side, _door);
    if (ch) {
      ch.exitVehicle(side);
      removeOccupant(v, ch);
      // boats: step / climb onto the pier or quay beside the hull (doorPosition marks a dry spot 1 m above the deck),
      // even over a railing the seat-to-door check refuses
      if (v.isBoat && !bail) {
        door(v, side, _door);
        if (_door.y > 0.2 && ch.alive !== false && typeof ch.teleport === 'function') ch.teleport(_door.x, _door.y - 0.95, _door.z, num(v.yaw));
      }
    }
    // after the seat is cleared (that resets the pedals): parked cars hold, an abandoned one coasts on its last steering
    if (c) { c.throttle = 0; c.brake = bail ? 0 : 1; c.steer = bail ? steer : 0; c.handbrake = !bail; }
    if (ch) {
      if (bail && ch.alive !== false) {
        if (ch.state !== 'ragdoll' && typeof ch.ragdoll === 'function') {
          const vel = v.velocity, s = side === 'left' ? 1 : -1, yaw = num(v.yaw);
          _imp.set(num(vel && vel.x) * 22 + Math.cos(yaw) * 90 * s, 70, num(vel && vel.z) * 22 - Math.sin(yaw) * 90 * s);
          ch.ragdoll(_imp, 2.4);
        }
        player.takeDamage(clamp(4 + (spd - BAIL_SPEED) * 1.1, 4, 45), BAIL_INFO);
      }
    }
    if (!silent) {
      game.audio.play('door_open', doorSound);
      if (!bail) game.audio.play('door_close', closeSound);
    }
    state.vehicle = null;
    seq.phase = 'none'; seq.vehicle = null;
    reverse = false; holdT = 0; scanT = 0.4;      // do not re-offer the same car in the same breath
    setHint(null);
    radio(false);           // the weapon stays holstered: the on-foot control draws it when the player asks
    game.cameraRig.lookBack = false;
    game.input.setContext('foot');
    if (ch) game.cameraRig.follow(ch, 'character');
    evExit.vehicle = v;
    game.events.emit('player:exitVehicle', evExit);
    return true;
  }
  const BAIL_INFO = { type: 'fall' };

  /** Flying: input.air → plane controls (plane.applyInput), exit prompt only when leaving is possible. */
  let airHintT = 0;
  function updateAir(v, dt, control) {
    const inp = game.input;
    if (control && inp.context === 'vehicle') inp.setContext('air');     // a menu restored the car context
    if (typeof v.applyInput === 'function') v.applyInput(inp, dt, control);
    if (!control) { game.cameraRig.lookBack = false; return; }
    airHintT -= dt;
    if (airHintT <= 0) { airHintT = 0.25; setHint(v.canExit ? TXT_EXIT_AIR : (game.gear && typeof game.gear.bailHint === 'function' && game.gear.bailHint(v)) || null); }   // gear.js: 'Paraşütle atla'
    const r = game.audio.radio;
    if (r && typeof r.next === 'function') {
      if (inp.pressed('radioNext')) r.next();
      if (inp.pressed('radioPrev')) r.prev();
    }
    if (inp.pressed('camera')) game.cameraRig.cycleView();
    game.cameraRig.lookBack = !!inp.down('lookBack');
    if (inp.pressed('interact')) api.exit();
  }

  // ------------------------------------------------------------------ public
  const api = {
    get candidate() { return candidate; },
    get busy() { return seq.phase === 'walk' || seq.phase === 'door'; },
    get reversing() { return reverse; },
    get phase() { return seq.phase; },

    updateFoot(dt, control) {
      if (!control) { if (api.busy) abort(); candidate = null; setPrompt(null); return false; }
      if (api.busy) { stepEnter(dt); return api.busy; }
      const ch = state.character;
      if (ch && (ch.state === 'ragdoll' || ch.state === 'dead')) { candidate = null; setPrompt(null); return false; }
      const swim = !!(ch && ch.swimming);
      scanT -= dt;
      if (scanT <= 0) { scanT = SCAN_EVERY; scan(swim); }
      else if (candidate && (candidate.alive === false || (swim && !candidate.isBoat))) candidate = null;
      setPrompt(candidate && !candidate.locked ? enterText(candidate) : null);
      if (candidate && game.input.pressed('interact')) {
        if (candidate.locked) { game.ui.notify(TXT_LOCKED); game.audio.play('ui_back'); }
        else return begin(candidate);
      }
      return false;
    },

    updateDrive(dt, control) {
      const v = state.vehicle, c = v && v.controls;
      if (!c) return;
      if (v.isAircraft) { updateAir(v, dt, control); return; }
      const inp = game.input, s = num(v.speed);
      if (seq.phase === 'stop') {
        // 'interact' at a crawl: stop the car, then step out
        seq.t += dt;
        c.throttle = 0; c.brake = 1; c.steer = num(inp.steer); c.handbrake = false;
        if (Math.abs(s) < STOP_SPEED || seq.t > 1.5) dismount(false, false);
        return;
      }
      if (!control) {
        c.throttle = 0; c.brake = Math.abs(s) > 0.6 ? 0.35 : 1; c.steer = 0; c.handbrake = false;
        if (hornOn) { hornOn = false; if (typeof v.horn === 'function') v.horn(false); }
        game.cameraRig.lookBack = false;
        holdT = 0;
        return;
      }
      const T = clamp(num(inp.throttle), 0, 1), B = clamp(num(inp.brake), 0, 1);
      if (!reverse) {
        if (B > 0.15 && T < 0.1 && s < 0.9) { holdT += dt; if (holdT >= REVERSE_HOLD) reverse = true; } else holdT = 0;
      } else if ((T > 0.15 && s > -0.9) || (s > 3 && B < 0.1)) { reverse = false; holdT = 0; }
      if (reverse) { c.throttle = -B; c.brake = T; } else { c.throttle = T; c.brake = B; }
      c.steer = clamp(num(inp.steer), -1, 1);
      c.handbrake = inp.handbrake === true || !!inp.down('handbrake');

      const horn = !!inp.down('horn');
      if (horn !== hornOn) { hornOn = horn; if (typeof v.horn === 'function') v.horn(horn); }
      if (inp.pressed('headlights') && v.lights) {
        const lit = v.lights.headlights === 'auto' ? num(game.sky.nightFactor) > 0.4 : !!v.lights.headlights;
        v.lights.headlights = !lit;
      }
      const r = game.audio.radio;
      if (r && typeof r.next === 'function') {
        if (inp.pressed('radioNext')) r.next();
        if (inp.pressed('radioPrev')) r.prev();
      }
      if (inp.pressed('camera')) game.cameraRig.cycleView();
      game.cameraRig.lookBack = !!inp.down('lookBack');
      if (inp.pressed('interact')) api.exit();
    },

    enter(v, opts) {
      if (!v || v.alive === false || v === state.vehicle) return false;
      if (state.vehicle) dismount(false, true);
      if (api.busy) abort();
      const ch = state.character;
      if ((opts && opts.instant) || !ch) {
        seq.side = 'left';
        return seat(v, v.driver && v.driver !== ch ? v.driver : null);
      }
      if (v.locked) { game.ui.notify(TXT_LOCKED); return false; }
      return begin(v);
    },

    exit(opts) {
      const v = state.vehicle;
      if (!v) return false;
      const spd = Math.abs(num(v.speed));
      if (opts && opts.instant) return dismount(false, !!opts.silent);
      if (v.isAircraft) {
        if (v.canExit === false && game.gear && typeof game.gear.bailOut === 'function' && game.gear.bailOut(v)) return true;   // gear.js: jump with a parachute
        if (v.canExit === false) { game.ui.notify(TXT_SLOW_AIR, { seconds: 2.5 }); game.audio.play('ui_back'); return false; }
        return dismount(false, false);
      }
      if (spd > BAIL_SPEED) return dismount(true, false);
      if (spd > STOP_SPEED) { seq.phase = 'stop'; seq.t = 0; return true; }
      return dismount(false, false);
    },

    cancel() {
      if (api.busy) abort();
      if (seq.phase === 'stop') seq.phase = 'none';
      candidate = null;
      setPrompt(null);
    },
  };
  return api;
}
