// military — the army base (system 'military', registered right after 'police').
// Reads world.layout.militaryBases (see militaryProps.js normalizeBase for the accepted shape; tests may inject one with
// setBase). While the player is within ACTIVE_R (≈ 400 m) of a base it is "awake": soldiers (game.npcs actors, preset
// 'soldier', team 'police' — so wanted.js counts them as police witnesses and combat.isHostile makes them fight the
// player only while wanted) guard the gate, the posts / watchtowers and patrol a loop inside; an army jeep, a truck and
// a tank stand in the motor pool; a weapons crate (rocket launcher + rockets) waits inside. Beyond SLEEP_R everything
// is removed (characters are built one per frame on the way in; nothing is created per frame otherwise).
//
// Rules
//   Fence / gate: on the ground outside the polygon within WARN_R m → the gate guard shouts "Burası askeri bölge! Geri
//     dön!" (subtitle, cooldown) and points at the player.
//   Entering the polygon (on foot, by car, or flying over it lower than AIR_CEILING m above the ground) → wanted.setLevel(5)
//     and wanted.holdMin(5, LOCK_AFTER): the floor holds while inside and LOCK_AFTER s after leaving, then the normal
//     wanted rules (search / evade) apply. The alarm starts: 'alarm' loop + flashing red beacons, every soldier in range
//     attacks, the rocket trooper fires rockets at a player in a vehicle / aircraft, military jeeps (olive 'suv', two
//     soldiers each) leave the motor pool and chase the player, and an army helicopter (ai/heli.js with an olive livery)
//     takes off from the helipad. The police 5-star response (heli + tank) comes from ai/police.js as usual.
//   The alarm ends when the wanted level is 0 (evaded, wasted, busted); the jeeps / heli then leave and despawn out of view.
//   Reward: a weapons crate inside (pickups 'weapon' rocket + 'ammo' rocket, respawn CRATE_RESPAWN s) and a parked
//     'tank' (full armour) the player can steal. Army vehicles the player drove off with are removed once abandoned
//     > 300 m away and out of view.
//   Caps (CAPS by quality): soldiers 6 (potato) … 12 (high), jeeps 1–2, army heli off on potato. Jeeps / heli only
//     pursue within PURSUE_R of the base; beyond it (or when the alarm ends) they leave and despawn out of view.
//
// API (game.military)
//   props (militaryProps meshes | null), rocketTrooper (Npc | null), rpgState (debug)
//   bases: normalized bases[]   base (the awake one | null)   active (bool)   alarm (bool)   inside (player inside now)
//   soldiers: Npc[] (live)   jeeps: unit[] { vehicle, crew: Npc[], mode: 'chase'|'dismount'|'leave' }   heli (army heli | null)
//   parked: { jeep, truck, tank } (Vehicle | null)   crate: { weapon, ammo } (pickups | null)
//   caps → { soldiers, jeeps, heli } for the current quality
//   setBase(raw|null)  replace the layout data (tests / missions); null reloads it from world.layout
//   setEnabled(bool), enabled;  forceAlarm() (tests);  despawnAll();  stats { spawned, killed, warnings, alarms, rockets,
//   jeeps, helis, thinkMs }
//   Events: 'military:warning' { base }, 'military:alarm' { on, base } (payloads reused).
import * as THREE from 'three';
import { createHeli, prewarmHeli } from './heli.js';
import { shield, unshield } from './armor.js';
import { normalizeBase, pointInBase, distToBase, createBaseProps } from './militaryProps.js';

const ACTIVE_R = 400, SLEEP_R = 470, PURSUE_R = 600, WARN_R = 18, AIR_CEILING = 150, LOCK_AFTER = 30;
const THINK = 0.2, WARN_COOLDOWN = 14, CRATE_RESPAWN = 180;
const JEEP_DELAY = 6, JEEP_RESPAWN = 40, HELI_DELAY = 10, HELI_RESPAWN = 75;
const RPG_MIN = 22, RPG_MAX = 170, RPG_GAP = [8, 12];
const OLIVE = 0x4f5a37, OLIVE_DARK = 0x3d4630, TANK_HEALTH = 4000;
const CAPS = {
  potato: { soldiers: 6, jeeps: 1, heli: false },
  low: { soldiers: 8, jeeps: 1, heli: true },
  medium: { soldiers: 10, jeeps: 2, heli: true },
  high: { soldiers: 12, jeeps: 2, heli: true },
  ultra: { soldiers: 12, jeeps: 2, heli: true },
};
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && !s.isStub;

// army livery: a one-time recoloured copy of the police body geometry (white → olive, stripe / navy → dark olive),
// matte material; the POLİS lettering is hidden. Shared by every army helicopter.
let armyGeo = null, armyMat = null;
function armyLivery(heli) {
  const S = prewarmHeli();
  if (!armyGeo) {
    armyGeo = S.bodyGeo.clone();
    const col = armyGeo.attributes.color, a = col.array;
    const c = new THREE.Color(), olive = new THREE.Color(0x56603a), dark = new THREE.Color(0x343a24), black = new THREE.Color(0x1b1d1a);
    for (let i = 0; i < col.count; i++) {
      c.setRGB(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
      const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
      const o = l > 0.5 ? olive : c.b > c.r * 2 && l > 0.02 ? dark : black;
      a[i * 3] = o.r; a[i * 3 + 1] = o.g; a[i * 3 + 2] = o.b;
    }
    col.needsUpdate = true;
    armyMat = S.bodyMat.clone(); armyMat.roughness = 0.75; armyMat.metalness = 0.12;
  }
  heli.group.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry === S.bodyGeo) { o.geometry = armyGeo; o.material = armyMat; }
    else if (o.material === S.textMat) o.visible = false;          // no POLİS lettering
  });
  heli.name = 'Askeri Helikopter';
}

export function createMilitary(game) {
  const events = game.events;
  const offs = [];
  const bases = [];
  const soldiers = [];
  const slots = [];          // { role, x, z, yaw, points|null, npc, deadT }
  const jobs = [];           // slot indices waiting for a character build (one per frame)
  const jeeps = [];
  const stolen = [];         // parked army vehicles the player drove off with
  const stats = { spawned: 0, killed: 0, warnings: 0, alarms: 0, rockets: 0, jeeps: 0, helis: 0, thinkMs: 0 };
  const caps = { soldiers: 8, jeeps: 1, heli: true };
  const parked = { jeep: null, truck: null, tank: null };
  const crate = { weapon: null, ammo: null };
  const evWarn = { base: null };
  const evAlarm = { on: false, base: null };
  const _spawn = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
  const _npcOpts = { preset: 'soldier', name: 'Asker', team: 'police', position: _spawn, yaw: 0, weapon: 'rifle', health: 130, accuracy: 0.55, behavior: 'guard', sight: 55, leash: 30, tag: 'military', params: null };
  const _guard = { position: _spawn, yaw: 0, sight: 55, leash: 30, hold: false };
  const _patrol = { points: null, run: false };
  const _attack = { target: null };
  const _vehOpts = { position: _spawn, yaw: 0, color: OLIVE, mode: 'physics', plate: 'ASK 0001' };
  const _chase = { aggression: 0.7, speed: 30 };
  const _fire = { inventory: null, spreadMul: 0.6 };
  const _ray = { mask: 1 };
  const _heliOpts = { x: 0, z: 0, y: 0, light: null };
  const _pickOpts = { weapon: 'rocket', amount: 1, respawn: CRATE_RESPAWN, tag: 'military', text: undefined };

  let enabled = true, base = null, props = null, active = false, alarm = false, inside = false, loaded = false;
  let lastBd = Infinity, thinkT = 0, warnCD = 0, jeepT = JEEP_DELAY, heliT = HELI_DELAY, loadT = 0;
  let alarmSnd = null, warnNpc = null, pointT = 0, heli = null, flashT = 0;
  let rpg = null, rpgT = 4, rpgStage = 0, rpgStageT = 0;

  const groundY = (x, z) => (real(game.world) && typeof game.world.heightAt === 'function' ? num(game.world.heightAt(x, z)) : 0);
  const wanted = () => (real(game.wanted) ? game.wanted : null);
  function playerPos() {
    const p = game.player, pos = p && p.position;
    return pos && Number.isFinite(pos.x) && Number.isFinite(pos.z) ? pos : null;
  }
  const alive = (n) => !!n && n.alive !== false && !!n.character && n.character.alive !== false;

  function refreshCaps() {
    const q = game.quality || {};
    const c = CAPS[q.name] || CAPS.medium;
    caps.soldiers = c.soldiers; caps.jeeps = c.jeeps; caps.heli = c.heli;
    return caps;
  }

  function loadBases(raw) {
    bases.length = 0;
    const list = raw ? [raw] : (real(game.world) && game.world.layout && Array.isArray(game.world.layout.militaryBases) ? game.world.layout.militaryBases : []);
    for (let i = 0; i < list.length; i++) {
      let b = null;
      try { b = normalizeBase(list[i]); } catch (err) { game._report && game._report('military', 'normalizeBase', err); b = null; }
      if (b) bases.push(b);
    }
    loaded = true;
  }

  // ------------------------------------------------------------------ soldiers
  function buildSlots(b) {
    slots.length = 0;
    refreshCaps();
    const g = b.gate, max = caps.soldiers;
    const gy = g.yaw;
    // gate: the warning guard just outside, a second guard just inside
    slots.push({ role: 'warn', x: g.x + g.ox * 2.5 + g.sx * (g.width / 2 + 2.2), z: g.z + g.oz * 2.5 + g.sz * (g.width / 2 + 2.2), yaw: gy, points: null, npc: null, deadT: 0 });
    slots.push({ role: 'gate', x: g.x - g.ox * 4 - g.sx * (g.width / 2 + 1.5), z: g.z - g.oz * 4 - g.sz * (g.width / 2 + 1.5), yaw: gy, points: null, npc: null, deadT: 0 });
    // rocket trooper near the motor pool
    const s0 = b.slots[1];
    slots.push({ role: 'rpg', x: s0.x - g.ox * 6, z: s0.z - g.oz * 6, yaw: gy, points: null, npc: null, deadT: 0 });
    // a patrol pair walking the inner loop (opposite starts)
    const loop = b.loop;
    for (let k = 0; k < 2 && slots.length < max; k++) {
      const pts = [];
      const start = k === 0 ? 0 : Math.floor(loop.length / 2);
      for (let i = 0; i < loop.length; i++) pts.push(loop[(start + i) % loop.length]);
      if (k === 1) pts.reverse();
      slots.push({ role: 'patrol', x: pts[0].x, z: pts[0].z, yaw: 0, points: pts, npc: null, deadT: 0 });
    }
    // guard posts / watchtowers
    for (let i = 0; i < b.posts.length && slots.length < max; i++) {
      const p = b.posts[i];
      slots.push({ role: 'post', x: p.x, z: p.z, yaw: p.yaw, points: null, npc: null, deadT: 0 });
    }
    // helipad guard
    if (b.helipad && slots.length < max) slots.push({ role: 'post', x: b.helipad.x + 9, z: b.helipad.z, yaw: gy, points: null, npc: null, deadT: 0 });
    for (let i = 0; i < slots.length; i++) jobs.push(i);
  }

  function spawnSoldier(x, z, yaw, behavior, params, weapon) {
    if (!real(game.npcs)) return null;
    _spawn.set(x, groundY(x, z), z);
    _npcOpts.yaw = yaw; _npcOpts.behavior = behavior; _npcOpts.params = params; _npcOpts.weapon = weapon || 'rifle';
    _npcOpts.accuracy = 0.5 + game.rng.next() * 0.15;
    _npcOpts.seed = (game.rng.next() * 1e6) | 0;
    let npc = null;
    try { npc = game.npcs.spawn(_npcOpts); } catch (err) { game._report && game._report('military', 'spawn', err); npc = null; }
    _npcOpts.params = null;
    if (!npc || !npc.character) return null;
    const ch = npc.character;
    ch.kind = 'cop';
    npc.military = true;
    if (typeof ch.armor === 'number') ch.armor = Math.max(ch.armor, 50);
    shield(ch, { seatedBullet: 0.4 });          // police / army friendly fire is ignored
    soldiers.push(npc);
    stats.spawned++;
    return npc;
  }

  function runJob() {
    const i = jobs.shift();
    const s = slots[i];
    if (!s || !base || alive(s.npc)) return;
    let npc;
    if (s.role === 'patrol') { _patrol.points = s.points; npc = spawnSoldier(s.x, s.z, s.yaw, 'patrol', _patrol); _patrol.points = null; }
    else {
      _guard.yaw = s.yaw; _guard.sight = s.role === 'warn' || s.role === 'gate' ? 45 : 60; _guard.leash = s.role === 'post' ? 35 : 25;
      _guard.hold = s.role === 'rpg';                  // the rocket trooper keeps his spot by the motor pool
      npc = spawnSoldier(s.x, s.z, s.yaw, 'guard', _guard);
    }
    s.npc = npc; s.deadT = 0;
    if (!npc) return;
    if (s.role === 'warn') warnNpc = npc;
    if (s.role === 'rpg') {
      rpg = npc;
      const inv = npc.inventory;
      if (inv) { try { inv.give('rocket', 6); inv.select('rifle'); } catch (err) { /* no rocket */ } }
    }
    if (alarm) engage(npc);
  }

  function removeNpc(npc) {
    if (!npc) return;
    try {
      if (npc.character) unshield(npc.character);
      if (typeof npc.remove === 'function') npc.remove();
    } catch (err) { game._report && game._report('military', 'removeNpc', err); }
  }

  function engage(npc) {
    const p = game.player;
    if (!alive(npc) || !p || !p.character || typeof npc.setBehavior !== 'function') return;
    if (npc.character.vehicle) return;
    _attack.target = p.character;
    npc.setBehavior('attack', _attack);
    _attack.target = null;
  }

  // ------------------------------------------------------------------ vehicles / crate
  function spawnVehicle(type, x, z, yaw, mode, color) {
    if (!real(game.vehicles)) return null;
    _spawn.set(x, groundY(x, z) + (type === 'tank' ? 0.5 : 0.35), z);
    _vehOpts.yaw = yaw; _vehOpts.mode = mode; _vehOpts.color = color;
    _vehOpts.plate = 'ASK ' + String(100 + ((game.rng.next() * 899) | 0));
    let v = null;
    try { v = game.vehicles.spawn(type, _vehOpts); } catch (err) { game._report && game._report('military', 'vehicle', err); v = null; }
    return v;
  }
  function spawnParked(b) {
    const s = b.slots;
    if (!parked.jeep) { parked.jeep = spawnVehicle('suv', s[0].x, s[0].z, s[0].yaw, 'parked', OLIVE); if (parked.jeep) parked.jeep.team = 'civilian'; }
    if (!parked.truck) { parked.truck = spawnVehicle('truck', s[1].x, s[1].z, s[1].yaw, 'parked', OLIVE_DARK); if (parked.truck) parked.truck.team = 'civilian'; }
    if (!parked.tank) {
      const v = spawnVehicle('tank', s[2].x, s[2].z, s[2].yaw, 'parked', OLIVE);
      if (v) { v.team = 'civilian'; v.maxHealth = TANK_HEALTH; v.health = TANK_HEALTH; v.name = 'Ordu Tankı'; parked.tank = v; }
    }
  }
  function playerUses(v) {
    const p = game.player;
    return !!v && !!p && (p.vehicle === v || v.isPlayerVehicle === true || (v.driver && v.driver === p.character));
  }
  function despawnVehicle(v) {
    if (!v || !real(game.vehicles)) return;
    if (game.player && game.player.vehicle === v) return;
    try { if (real(game.aiDrivers)) game.aiDrivers.detach(v); } catch (err) { /* none */ }
    try { game.vehicles.despawn(v); } catch (err) { game._report && game._report('military', 'despawn', err); }
  }
  function spawnCrate(b) {
    const pk = game.pickups;
    if (!real(pk) || typeof pk.spawn !== 'function' || crate.weapon) return;
    const c = b.crate, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    _spawn.set(c.x + fx * 1.3 + Math.cos(c.yaw) * 0.6, groundY(c.x, c.z), c.z + fz * 1.3 - Math.sin(c.yaw) * 0.6);
    _pickOpts.amount = 2; _pickOpts.weapon = 'rocket'; _pickOpts.text = 'Roketatar ele geçirildi!';
    try { crate.weapon = pk.spawn('weapon', _spawn, _pickOpts); } catch (err) { crate.weapon = null; }
    _spawn.set(c.x + fx * 1.3 - Math.cos(c.yaw) * 0.6, groundY(c.x, c.z), c.z + fz * 1.3 + Math.sin(c.yaw) * 0.6);
    _pickOpts.amount = 4; _pickOpts.text = undefined;
    try { crate.ammo = pk.spawn('ammo', _spawn, _pickOpts); } catch (err) { crate.ammo = null; }
  }

  // ------------------------------------------------------------------ wake / sleep
  function wake(b) {
    base = b; active = true;
    refreshCaps();
    if (!props) { try { props = createBaseProps(game, b, groundY); } catch (err) { game._report && game._report('military', 'props', err); props = null; } }
    if (props) props.setVisible(true);
    buildSlots(b);
    spawnParked(b);
    spawnCrate(b);
  }
  function sleep() {
    for (let i = soldiers.length - 1; i >= 0; i--) removeNpc(soldiers[i]);
    soldiers.length = 0; jobs.length = 0;
    for (let i = 0; i < slots.length; i++) slots[i].npc = null;
    warnNpc = null; rpg = null;
    for (const k of ['jeep', 'truck', 'tank']) {
      const v = parked[k];
      if (v && !playerUses(v)) despawnVehicle(v);
      else if (v && stolen.indexOf(v) < 0) stolen.push(v);    // taken by the player: removed once abandoned far away
      parked[k] = null;
    }
    if (crate.weapon) { try { crate.weapon.remove(); } catch (err) { /* gone */ } crate.weapon = null; }
    if (crate.ammo) { try { crate.ammo.remove(); } catch (err) { /* gone */ } crate.ammo = null; }
    if (props) props.setVisible(false);
    active = false; base = null;
  }

  // ------------------------------------------------------------------ alarm
  function setAlarm(on) {
    if (on === alarm) return;
    alarm = on;
    if (props) props.setAlarm(on);
    if (on) {
      stats.alarms++;
      jeepT = JEEP_DELAY; heliT = HELI_DELAY; rpgT = 3;
      const pp = playerPos();
      for (let i = 0; i < soldiers.length; i++) {
        const n = soldiers[i];
        if (!alive(n) || !pp) continue;
        const dx = n.character.position.x - pp.x, dz = n.character.position.z - pp.z;
        if (dx * dx + dz * dz < 160 * 160) engage(n);
      }
      if (real(game.npcs) && base) game.npcs.alert(_c.set(base.cx, 0, base.cz), base.radius + 40);
      const ui = game.ui;
      if (real(ui) && typeof ui.notify === 'function') ui.notify('ALARM! Askeri bölgeye izinsiz girildi!', { icon: 'police', seconds: 4 });
    } else {
      if (alarmSnd) { try { alarmSnd.stop(1.5); } catch (err) { /* gone */ } alarmSnd = null; }
      for (let i = 0; i < jeeps.length; i++) leaveJeep(jeeps[i]);
      if (heli && heli.state === 'fly') { heli.mode = 'leave'; heli.engage = false; }
    }
    evAlarm.on = on; evAlarm.base = base; events.emit('military:alarm', evAlarm); evAlarm.base = null;
  }
  function syncAlarmSound(pp) {
    const au = game.audio;
    const want = alarm && base && pp && Math.hypot(pp.x - base.cx, pp.z - base.cz) < base.radius + 320;
    if (want && !alarmSnd && real(au) && typeof au.loop === 'function') {
      try { alarmSnd = au.loop('alarm', { position: _o.set(base.gate.x, groundY(base.gate.x, base.gate.z) + 4, base.gate.z), volume: 1 }); } catch (err) { alarmSnd = null; }
    } else if (!want && alarmSnd) { try { alarmSnd.stop(1); } catch (err) { /* gone */ } alarmSnd = null; }
  }

  // ------------------------------------------------------------------ jeeps (alarm reinforcements)
  function spawnJeep() {
    if (!base || !real(game.vehicles) || !real(game.npcs)) return false;
    const g = base.gate;
    // leave from the motor pool towards the gate: first free spot in front of the parked row
    let x = 0, z = 0, okSpot = false;
    for (let k = 0; k < 6 && !okSpot; k++) {
      const s = base.slots[k % 3], f = 7 + 5 * Math.floor(k / 3);
      x = s.x + g.ox * f; z = s.z + g.oz * f;
      okSpot = pointInBase(base, x, z) && !game.vehicles.nearest(_t.set(x, groundY(x, z), z), 4);
    }
    if (!okSpot) return false;
    const v = spawnVehicle('suv', x, z, g.yaw, 'physics', OLIVE);
    if (!v) return false;
    v.team = 'police';
    shield(v, { bullet: 0.7, explosion: 0.9, crash: 0.7 });
    if (v.lights) v.lights.siren = false;
    const unit = { vehicle: v, crew: [], mode: 'chase', t: 0, still: 0, driver: null };
    for (let k = 0; k < 2; k++) {
      const n = spawnSoldier(x + g.sx * 2, z + g.sz * 2, g.yaw, 'idle', null, 'rifle');
      if (!n) continue;
      const ch = n.character;
      if (typeof ch.enterVehicle === 'function') ch.enterVehicle(v, k);
      if (ch.vehicle !== v) { engage(n); continue; }
      if (n.inventory && typeof n.inventory.setHolstered === 'function') n.inventory.setHolstered(true);
      unit.crew.push(n);
    }
    if (real(game.aiDrivers)) {
      unit.driver = game.aiDrivers.attach(v) || null;
      const p = game.player;
      if (unit.driver && p) unit.driver.chase(p.inVehicle && p.vehicle ? p.vehicle : p, _chase);
    }
    jeeps.push(unit);
    stats.jeeps++;
    return true;
  }
  function dismount(u) {
    u.mode = 'dismount';
    if (real(game.aiDrivers) && u.vehicle) { try { game.aiDrivers.detach(u.vehicle); } catch (err) { /* none */ } }
    u.driver = null;
    if (u.vehicle && u.vehicle.controls) { u.vehicle.controls.throttle = 0; u.vehicle.controls.brake = 1; }
    for (let i = 0; i < u.crew.length; i++) {
      const n = u.crew[i];
      if (!alive(n)) continue;
      if (typeof n.exitVehicle === 'function') n.exitVehicle();
      if (n.character.vehicle && typeof n.character.exitVehicle === 'function') n.character.exitVehicle(i % 2 ? 'right' : 'left');
      if (n.inventory && typeof n.inventory.setHolstered === 'function') n.inventory.setHolstered(false);
      engage(n);
    }
  }
  const _cruise = { speed: 12 };
  function leaveJeep(u) {
    if (u.mode === 'leave') return;
    u.mode = 'leave'; u.t = 0;
    if (u.driver && typeof u.driver.cruise === 'function') { try { u.driver.cruise(_cruise); } catch (err) { /* stay */ } }
  }
  function removeJeep(i) {
    const u = jeeps[i];
    jeeps.splice(i, 1);
    for (let k = 0; k < u.crew.length; k++) {
      const n = u.crew[k];
      const si = soldiers.indexOf(n);
      if (si >= 0) soldiers.splice(si, 1);
      removeNpc(n);
    }
    u.crew.length = 0;
    despawnVehicle(u.vehicle);
    u.vehicle = null;
  }
  function outOfView(x, z, minDist) {
    const pp = playerPos();
    if (!pp) return true;
    const dx = x - pp.x, dz = z - pp.z, d = Math.hypot(dx, dz);
    if (d < minDist) return false;
    const cam = game.camera;
    if (!cam) return true;
    cam.getWorldDirection(_d);
    const len = d || 1, fl = Math.hypot(_d.x, _d.z) || 1;
    const cx = x - cam.position.x, cz = z - cam.position.z, cl = Math.hypot(cx, cz) || 1;
    return (cx * _d.x + cz * _d.z) / (cl * fl) < 0.45 || len > 260;
  }
  function thinkJeep(u, i, pp, dt) {
    const v = u.vehicle;
    u.t += dt;
    if (!v || v.alive === false) {
      if (u.mode !== 'dismount') { for (let k = 0; k < u.crew.length; k++) engage(u.crew[k]); u.mode = 'dismount'; }
      if (!v || outOfView(v.position.x, v.position.z, 70)) removeJeep(i);
      return;
    }
    if (playerUses(v)) {                     // the player took it: forget it
      jeeps.splice(i, 1);
      for (let k = 0; k < u.crew.length; k++) { const n = u.crew[k]; if (alive(n) && !n.character.vehicle) engage(n); }
      return;
    }
    const dx = v.position.x - pp.x, dz = v.position.z - pp.z, d = Math.hypot(dx, dz);
    if (u.mode === 'dismount' && (!alarm || lastBd > PURSUE_R)) leaveJeep(u);
    if (u.mode === 'leave') {
      if (d > 120 && outOfView(v.position.x, v.position.z, 90)) removeJeep(i);
      else if (u.t > 60) removeJeep(i);
      return;
    }
    if (u.mode === 'chase' && (!alarm || lastBd > PURSUE_R)) { leaveJeep(u); return; }
    if (u.mode === 'chase') {
      const sp = Math.abs(num(v.speed));
      u.still = sp < 1 ? u.still + dt : 0;
      const p = game.player;
      // keep chasing what the player drives / flies now
      if (u.driver && p) { const tg = p.inVehicle && p.vehicle ? p.vehicle : p; if (u.driver.target !== tg) u.driver.chase(tg, _chase); }
      if ((d < 24 && (!p.inVehicle || sp < 6)) || (d < 40 && u.still > 3) || u.still > 8) dismount(u);
    }
  }

  // ------------------------------------------------------------------ army helicopter
  function spawnHeli() {
    if (!base || heli) return false;
    const h0 = base.helipad || { x: base.cx, z: base.cz };
    _heliOpts.x = h0.x; _heliOpts.z = h0.z; _heliOpts.y = groundY(h0.x, h0.z) + 3; _heliOpts.light = null;
    let h = null;
    try { h = createHeli(game, _heliOpts); } catch (err) { game._report && game._report('military', 'heli', err); h = null; }
    if (!h) return false;
    try { armyLivery(h); } catch (err) { /* keep police paint */ }
    h.onDown = (hh, info) => {
      heliT = HELI_RESPAWN;
      const w = wanted();
      const src = info && info.source, p = game.player;
      if (w && p && src && (src === p || src === p.character || src.isPlayerVehicle)) w.crime('copAirDown', { always: true, position: hh.position });
    };
    h.mode = 'follow'; h.engage = true;
    heli = h;
    stats.helis++;
    return true;
  }
  function updateHeli(dt, pp) {
    const h = heli;
    if (!h) return;
    h.update(dt);
    if (h.state === 'done') { h.dispose(); heli = null; return; }
    if (h.state !== 'fly' || !pp) return;
    if (alarm && lastBd < PURSUE_R) {
      const w = wanted();
      if (w && w.state === 'search') { h.mode = 'search'; h.engage = false; h.goal.set(w.lastKnownPosition.x, 0, w.lastKnownPosition.z); }
      else { h.mode = 'follow'; h.engage = true; }
      if (h.seesPlayer && w && h.mode === 'follow') w.reportSighting();
    } else {
      if (h.mode !== 'leave') {
        h.mode = 'leave'; h.engage = false;
        const dx = h.position.x - pp.x, dz = h.position.z - pp.z, dd = Math.hypot(dx, dz) || 1;
        h.goal.set(pp.x + dx / dd * 400, 0, pp.z + dz / dd * 400);
      }
      const dx = h.position.x - pp.x, dz = h.position.z - pp.z;
      if (dx * dx + dz * dz > 260 * 260) { h.dispose(); heli = null; }
    }
  }

  // ------------------------------------------------------------------ rocket trooper
  function rpgUpdate(dt, pp) {
    if (!alarm || !alive(rpg) || rpg.character.vehicle) { if (rpgStage) { rpgStage = 0; selectWeapon(rpg, 'rifle'); } return; }
    const inv = rpg.inventory, cb = game.combat, p = game.player;
    if (!inv || !real(cb)) return;
    if (rpgStage === 0) {
      rpgT -= dt;
      if (rpgT > 0 || !p || !p.inVehicle || !p.vehicle) return;
      const tg = p.vehicle, c = rpg.character.position;
      const dx = tg.position.x - c.x, dy = tg.position.y - c.y, dz = tg.position.z - c.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < RPG_MIN || d > RPG_MAX) { rpgT = 1; return; }
      if (real(game.physics)) {
        _o.set(c.x, c.y + 1.6, c.z); _t.set(tg.position.x, tg.position.y + 1, tg.position.z);
        _ray.mask = (game.physics.groups && game.physics.groups.STATIC) || 1;
        if (game.physics.raycast(_o, _t, _ray)) { rpgT = 1; return; }
      }
      selectWeapon(rpg, 'rocket');
      rpgStage = 1; rpgStageT = 1.0 + (inv.isReloading ? 2.6 : 0);
      return;
    }
    rpgStageT -= dt;
    if (rpgStage === 1) {
      const tg = p && p.inVehicle ? p.vehicle : null;
      if (tg && tg.position) {
        const c = rpg.character;
        c.face(Math.atan2(tg.position.x - c.position.x, tg.position.z - c.position.z));
        c.setAim(true, 0.15);
      }
      if (rpgStageT > 0) return;
      if (tg && inv.current === 'rocket' && typeof inv.canFire === 'function' && inv.canFire()) {
        const c = rpg.character;
        c.muzzle(_o);
        if (!(Math.abs(_o.y - c.position.y - 1.4) < 1.2)) _o.set(c.position.x, c.position.y + 1.6, c.position.z);
        if (typeof cb.leadAim === 'function') cb.leadAim(_o, tg, 'rocket', _d); else _d.set(tg.position.x - _o.x, tg.position.y - _o.y, tg.position.z - _o.z).normalize();
        _fire.inventory = inv;
        if (cb.fire(c, _o, _d, _fire)) stats.rockets++;
        _fire.inventory = null;
      }
      rpgStage = 2; rpgStageT = 0.8;
      return;
    }
    if (rpgStageT <= 0) {
      selectWeapon(rpg, 'rifle');
      rpgStage = 0; rpgT = RPG_GAP[0] + game.rng.next() * (RPG_GAP[1] - RPG_GAP[0]);
    }
  }
  function selectWeapon(n, id) {
    if (!n || !n.inventory) return;
    try { if (n.inventory.current !== id && n.inventory.has(id)) n.inventory.select(id); } catch (err) { /* keep */ }
  }

  // ------------------------------------------------------------------ main logic (5 Hz)
  function think(dt) {
    if (!loaded) loadBases(null);
    const pp = playerPos();
    const p = game.player;
    if (!pp || !bases.length) return;
    // nearest base
    let b = null, bd = Infinity;
    for (let i = 0; i < bases.length; i++) { const d = distToBase(bases[i], pp.x, pp.z); if (d < bd) { bd = d; b = bases[i]; } }
    lastBd = bd;
    for (let i = stolen.length - 1; i >= 0; i--) {
      const v = stolen[i];
      if (!v || v.removed || (real(game.vehicles) && game.vehicles.list.indexOf(v) < 0)) { stolen.splice(i, 1); continue; }
      if (game.player && game.player.vehicle === v) continue;
      const dx = v.position.x - pp.x, dz = v.position.z - pp.z;
      if (dx * dx + dz * dz > 300 * 300 && outOfView(v.position.x, v.position.z, 200)) { despawnVehicle(v); stolen.splice(i, 1); }
    }
    if (active && (b !== base || bd > SLEEP_R)) sleep();
    if (!active && bd < ACTIVE_R && enabled) wake(b);
    if (!active) {
      inside = false;
      if (alarm && !(wanted() && wanted().level > 0)) setAlarm(false);
      for (let i = jeeps.length - 1; i >= 0; i--) thinkJeep(jeeps[i], i, pp, dt);
      syncAlarmSound(pp);
      return;
    }

    const alivePlayer = !!p && p.alive !== false && !p.wasted && !p.busted;
    const plane = p && p.inVehicle && p.vehicle && p.vehicle.isAircraft;
    const alt = pp.y - groundY(pp.x, pp.z);
    inside = alivePlayer && bd === 0 && (!plane || alt < AIR_CEILING) && alt < AIR_CEILING + 20;
    const w = wanted();
    if (inside && game.mode === 'play' && w && !w.suppressed) {
      if (w.level < 5) w.setLevel(5);
      if (typeof w.holdMin === 'function') w.holdMin(5, LOCK_AFTER);
      w.reportSighting(pp);
      if (!alarm) setAlarm(true);
    } else if (alarm && (!w || w.level === 0 || !alivePlayer)) setAlarm(false);

    // gate / fence warning (on the ground, outside, not wanted yet)
    warnCD -= dt;
    if (!inside && alivePlayer && !plane && bd > 0 && bd < WARN_R && warnCD <= 0 && !alarm && game.mode === 'play') {
      warnCD = WARN_COOLDOWN;
      stats.warnings++;
      const ui = game.ui;
      if (real(ui) && typeof ui.subtitle === 'function') { try { ui.subtitle('Nöbetçi', 'Burası askeri bölge! Geri dön!', 3.2); } catch (err) { /* ui */ } }
      if (real(game.audio)) game.audio.play('siren_chirp', { position: _o.set(base.gate.x, 1.5, base.gate.z), volume: 0.6 });
      if (alive(warnNpc) && !warnNpc.target) {
        const c = warnNpc.character;
        c.face(Math.atan2(pp.x - c.position.x, pp.z - c.position.z));
        c.setPose('point'); pointT = 2.4;
      }
      evWarn.base = base; events.emit('military:warning', evWarn); evWarn.base = null;
    }

    // soldier bookkeeping: dead soldiers are replaced out of view once the alarm is over
    for (let i = soldiers.length - 1; i >= 0; i--) {
      const n = soldiers[i];
      if (n.removed || !n.character) { soldiers.splice(i, 1); continue; }
      if (!alive(n) && !n.__counted) { n.__counted = true; stats.killed++; }
    }
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (alive(s.npc)) continue;
      if (s.npc && s.npc.removed) s.npc = null;
      s.deadT += dt;
      if (!alarm && s.deadT > 90 && jobs.indexOf(i) < 0 && outOfView(s.x, s.z, 60)) { s.npc = null; jobs.push(i); }
    }
    if (rpg && !alive(rpg)) rpg = null;

    // reinforcements while the alarm runs and the player is around the base
    if (alarm && bd < 260) {
      jeepT -= dt; heliT -= dt;
      let nj = 0; for (let i = 0; i < jeeps.length; i++) if (jeeps[i].mode !== 'leave') nj++;
      if (jeepT <= 0 && nj < caps.jeeps) jeepT = spawnJeep() ? JEEP_RESPAWN : 3;
      if (heliT <= 0 && caps.heli && !heli) heliT = spawnHeli() ? HELI_RESPAWN : 5;
    }
    for (let i = jeeps.length - 1; i >= 0; i--) thinkJeep(jeeps[i], i, pp, dt);
    syncAlarmSound(pp);
  }

  function despawnAll() {
    setAlarm(false);
    for (let i = jeeps.length - 1; i >= 0; i--) removeJeep(i);
    if (heli) { heli.dispose(); heli = null; }
    if (active) sleep();
  }

  const sys = {
    name: 'military',
    bases, soldiers, jeeps, parked, crate, stats, caps,
    get base() { return base; },
    get active() { return active; },
    get alarm() { return alarm; },
    get inside() { return inside; },
    get heli() { return heli; },
    get rocketTrooper() { return rpg; },
    get props() { return props; },
    get rpgState() { return { stage: rpgStage, t: rpgT, current: rpg && rpg.inventory ? rpg.inventory.current : '', has: !!(rpg && rpg.inventory && rpg.inventory.has('rocket')) }; },
    get enabled() { return enabled; },
    setEnabled(on) { enabled = on !== false; if (!enabled) despawnAll(); },
    setBase(raw) { despawnAll(); loadBases(raw || null); thinkT = 0; },
    forceAlarm() { thinkT = 0; setAlarm(true); },
    despawnAll,
    refreshCaps,

    init() {
      const on = (n, f) => offs.push(events.on(n, f));
      on('flow:newGame', despawnAll); on('flow:menu', despawnAll);
      on('player:spawned', () => { if (alarm) setAlarm(false); });
      on('vehicle:despawned', (e) => {
        const v = e && e.vehicle;
        if (!v) return;
        for (const k of ['jeep', 'truck', 'tank']) if (parked[k] === v) parked[k] = null;
        for (let i = 0; i < jeeps.length; i++) if (jeeps[i].vehicle === v) { jeeps[i].vehicle = null; jeeps[i].driver = null; }
      });
      on('character:removed', (e) => {
        const ch = e && e.character;
        if (!ch) return;
        for (let i = soldiers.length - 1; i >= 0; i--) if (soldiers[i].character === ch) soldiers.splice(i, 1);
      });
      on('quality:changed', refreshCaps);
      refreshCaps();
      try { prewarmHeli(); } catch (err) { /* lazy */ }
    },

    update(dt) {
      dt = num(dt);
      if (dt <= 0 || game.mode === 'boot' || !real(game.player)) return;
      const t0 = performance.now();
      loadT -= dt;
      if (!loaded && loadT <= 0) { loadT = 2; loadBases(null); }
      thinkT -= dt;
      if (thinkT <= 0) { thinkT = THINK; think(THINK); }
      if (jobs.length && active) runJob();
      const pp = playerPos();
      if (heli) updateHeli(dt, pp);
      if (props) props.update(dt);
      if (pointT > 0) { pointT -= dt; if (pointT <= 0 && alive(warnNpc)) warnNpc.character.setPose(null); }
      if (active) rpgUpdate(dt, pp);
      if (alarm && active && base && pp && real(game.fx) && typeof game.fx.flash === 'function') {
        flashT -= dt;
        if (flashT <= 0) {
          flashT = 0.8;
          const g = base.gate;
          if (Math.hypot(pp.x - g.x, pp.z - g.z) < 160) game.fx.flash(_c.set(g.x, groundY(g.x, g.z) + 4.4, g.z), 0xff2a14, 2.2, 0.35);
        }
      }
      stats.thinkMs += (performance.now() - t0 - stats.thinkMs) * 0.05;
    },

    dispose() {
      for (const off of offs) { if (typeof off === 'function') off(); }
      offs.length = 0;
      despawnAll();
      if (props) { props.dispose(); props = null; }
    },
  };
  return sys;
}
