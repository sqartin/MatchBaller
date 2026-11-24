// Harness-only stand-ins for systems that are still stubs (input, characters, vehicles, combat, ui, audio, sky,
// postfx, world with water). They follow ARCHITECTURE.md closely enough to exercise player.js / camera.js.
// The fake vehicles run the REAL dynamics (entities/vehiclePhysics.js) and the real vehicle model builder.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';
import { buildVehicleModel } from '../../src/entities/vehicleModels.js';
import { getHandling } from '../../src/entities/vehicleHandling.js';
import { VehicleSim } from '../../src/entities/vehiclePhysics.js';
import { WheelRaycaster } from '../../src/entities/vehicleSimRays.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)

export const WALK = 1.6, RUN = 5.2, SPRINT = 7.2;
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

// ---------------------------------------------------------------------------------------------- input
export function fakeInput(game) {
  const held = new Set(), now = new Set(), queued = new Set();
  const input = {
    name: 'input', moveX: 0, moveY: 0, lookX: 0, lookY: 0, throttle: 0, brake: 0, steer: 0, handbrake: false,
    context: 'foot', scheme: 'keyboard', prompts: {}, vibrations: 0, contexts: [],
    down: (a) => held.has(a), pressed: (a) => now.has(a), released: () => false,
    setContext(c) { input.context = c; input.contexts.push(c); game.events.emit('input:context', { context: c }); },
    setEnabled() {}, vibrate() { input.vibrations++; }, setPrompt(a, t) { input.prompts[a] = t; },
    requestPointerLock() {},
    hold(a, on = true) { if (on) held.add(a); else held.delete(a); },
    tap(a) { queued.add(a); },
    neutral() { input.moveX = input.moveY = input.lookX = input.lookY = input.throttle = input.brake = input.steer = 0; input.handbrake = false; held.clear(); },
    frameUpdate() { now.clear(); for (const a of queued) now.add(a); queued.clear(); },
  };
  return input;
}

// ---------------------------------------------------------------------------------------------- characters
const TEAM_COLOR = { player: 0x1fd6c7, gang: 0xff5a5f, police: 0x3f8cff, civilian: 0xd8d2c4, ally: 0x7fe27a };
export function fakeCharacters(game) {
  const P = () => game.physics;
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9a98a, roughness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.7 });
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4, metalness: 0.6 });
  const geo = {
    torso: new THREE.BoxGeometry(0.46, 0.62, 0.26), leg: new THREE.BoxGeometry(0.17, 0.82, 0.2), arm: new THREE.BoxGeometry(0.12, 0.6, 0.14),
    head: new THREE.SphereGeometry(0.13, 12, 10), gun: new THREE.BoxGeometry(0.05, 0.1, 0.34),
  };
  const sys = {
    name: 'characters', list: [],
    create(o = {}) {
      const group = new THREE.Group();
      const shirt = new THREE.MeshStandardMaterial({ color: TEAM_COLOR[o.team] ?? 0xd8d2c4, roughness: 0.75 });
      const add = (g, m, x, y, z) => { const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); mesh.castShadow = true; group.add(mesh); return mesh; };
      add(geo.torso, shirt, 0, 1.18, 0); add(geo.leg, dark, 0.11, 0.41, 0); add(geo.leg, dark, -0.11, 0.41, 0);
      add(geo.head, skin, 0, 1.64, 0); add(geo.arm, shirt, 0.3, 1.2, 0);
      const armR = add(geo.arm, shirt, -0.3, 1.2, 0);
      const rightHand = new THREE.Object3D(); rightHand.position.set(-0.3, 1.32, 0.42); group.add(rightHand);
      const gun = new THREE.Mesh(geo.gun, gunMat); gun.visible = false; rightHand.add(gun);
      game.scene.add(group);
      const body = new CANNON.Body({ mass: 75, material: P().materials.character, fixedRotation: true });
      body.addShape(new CANNON.Sphere(0.35), new CANNON.Vec3(0, -0.55, 0));
      body.addShape(new CANNON.Sphere(0.35), new CANNON.Vec3(0, 0.45, 0));
      body.collisionFilterGroup = P().groups.CHARACTER; body.collisionFilterMask = P().masks.CHARACTER;
      body.allowSleep = false; body.linearDamping = 0; body.updateMassProperties();
      const pos = o.position ? (Array.isArray(o.position) ? o.position : [o.position.x, o.position.y, o.position.z]) : [0, 0, 0];
      const ch = {
        kind: o.kind || 'ped', team: o.team || 'civilian', name: o.name || 'Kişi', group, position: group.position, yaw: o.yaw || 0,
        velocity: new THREE.Vector3(), onGround: true, radius: 0.35, height: 1.78, state: 'idle', pose: null,
        health: o.health ?? 100, maxHealth: o.health ?? 100, armor: 0, alive: true, vehicle: null, body, rightHand, gun,
        _dx: 0, _dz: 0, _speed: 0, _face: null, _jump: false, _rag: 0, _aim: false, aimPitch: 0, recoils: 0, punches: 0, jumps: 0,
        move(dx, dz, speed) { ch._dx = dx; ch._dz = dz; ch._speed = speed || 0; },
        face(y) { ch._face = typeof y === 'number' ? y : null; },
        jump() { if (ch.onGround && ch.state !== 'ragdoll') { ch._jump = true; ch.jumps++; } },
        setPose(p) { ch.pose = p; },
        setAim(on, pitch = 0) { ch._aim = !!on; ch.aimPitch = pitch; armR.rotation.x = on ? -Math.PI / 2 - pitch : 0; armR.position.set(-0.3, on ? 1.38 : 1.2, on ? 0.26 : 0); },
        recoil() { ch.recoils++; }, punch() { ch.punches++; },
        muzzle(out) { rightHand.updateWorldMatrix(true, false); return out.setFromMatrixPosition(rightHand.matrixWorld).add(_t.set(Math.sin(ch.yaw) * 0.2, 0, Math.cos(ch.yaw) * 0.2)); },
        head(out) { return out.copy(group.position).setY(group.position.y + 1.64); },
        chest(out) { return out.copy(group.position).setY(group.position.y + 1.25); },
        takeDamage(amount, info) {
          if (!ch.alive || !(amount > 0)) return 0;
          const soak = Math.min(ch.armor, amount); ch.armor -= soak;
          const dealt = Math.min(ch.health, amount - soak); ch.health -= dealt;
          game.events.emit('character:damaged', { character: ch, amount: dealt, info });
          if (ch.health <= 0) { ch.alive = false; ch.state = 'dead'; group.rotation.x = -Math.PI / 2; group.position.y += 0.2; game.events.emit('character:died', { character: ch, info }); }
          return dealt;
        },
        ragdoll(imp, seconds = 2.5) {
          ch.state = 'ragdoll'; ch._rag = seconds; ch.ragdolls = (ch.ragdolls || 0) + 1;
          if (imp && body.world) { body.velocity.x += imp.x / 75; body.velocity.y += Math.abs(imp.y) / 75; body.velocity.z += imp.z / 75; }
        },
        enterVehicle(v, seat = 0) {
          ch.vehicle = v; ch.seat = seat; ch.state = 'drive'; P().removeBody(body);
          if (typeof v.addOccupant === 'function') v.addOccupant(ch, seat);
          else { if (seat === 0) v.driver = ch; if (!v.occupants.includes(ch)) v.occupants.push(ch); }
        },
        exitVehicle(side = 'left') {
          const v = ch.vehicle; if (!v) return;
          v.doorPosition(side, _t);
          ch.vehicle = null; ch.state = 'idle'; group.rotation.set(0, ch.yaw, 0);
          if (typeof v.removeOccupant === 'function') v.removeOccupant(ch);
          else { if (v.driver === ch) v.driver = null; const i = v.occupants.indexOf(ch); if (i >= 0) v.occupants.splice(i, 1); }
          P().addBody(body, { entity: ch });
          ch.teleport(_t.x, _t.y, _t.z, v.yaw);
          body.velocity.set(v.velocity.x, 0, v.velocity.z);
          if (Math.abs(v.speed) > 8) ch.ragdoll(null, 2.2);       // "the character module ragdolls" on a bail-out
        },
        teleport(x, y, z, yaw) {
          if (typeof yaw === 'number') ch.yaw = yaw;
          P().setPose(body, x, y + 0.9, z);
          group.position.set(x, y, z); ch.velocity.set(0, 0, 0);
        },
        setPhysics() {}, setVisible(b) { group.visible = !!b; ch.visibleCalls = (ch.visibleCalls || 0) + 1; },
      };
      P().addBody(body, { entity: ch });
      ch.teleport(pos[0], pos[1], pos[2], ch.yaw);
      sys.list.push(ch);
      return ch;
    },
    remove(ch) { const i = sys.list.indexOf(ch); if (i >= 0) sys.list.splice(i, 1); P().removeBody(ch.body); game.scene.remove(ch.group); },
    fixedUpdate(h) {
      for (const ch of sys.list) {
        const b = ch.body;
        if (ch.vehicle || !b.world) continue;
        ch.onGround = b.position.y - 0.9 < 0.06 && b.velocity.y < 1;
        if (ch._rag > 0) { ch._rag -= h; b.velocity.x *= 0.97; b.velocity.z *= 0.97; if (ch._rag <= 0 && ch.alive) ch.state = 'idle'; continue; }
        if (!ch.alive) { b.velocity.x = 0; b.velocity.z = 0; continue; }
        const tx = ch._dx * ch._speed, tz = ch._dz * ch._speed, k = Math.min(1, 14 * h);
        b.velocity.x += (tx - b.velocity.x) * k; b.velocity.z += (tz - b.velocity.z) * k;
        if (ch._jump) { b.velocity.y = 6.2; ch._jump = false; }
        const want = ch._face !== null ? ch._face : (ch._speed > 0.1 ? Math.atan2(ch._dx, ch._dz) : ch.yaw);
        const d = wrap(want - ch.yaw), step = 12 * h;
        ch.yaw = wrap(ch.yaw + Math.max(-step, Math.min(step, d)));
      }
    },
    update() {
      for (const ch of sys.list) {
        const v = ch.vehicle;
        if (v) { v.seatPosition(ch.seat || 0, ch.group.position); ch.group.position.y -= 0.75; ch.yaw = v.yaw; ch.group.rotation.set(0, v.yaw, 0); ch.velocity.copy(v.velocity); continue; }
        const b = ch.body, p = b.interpolatedPosition;
        if (ch.alive) { ch.group.position.set(p.x, p.y - 0.9, p.z); ch.group.rotation.set(ch.state === 'ragdoll' ? -1.2 : 0, ch.yaw, 0); }
        ch.velocity.set(b.velocity.x, b.velocity.y, b.velocity.z);
        ch.gun.visible = ch._aim;
        if (ch.alive && ch.state !== 'ragdoll') {
          const s = Math.hypot(b.velocity.x, b.velocity.z);
          ch.state = !ch.onGround ? (b.velocity.y > 0 ? 'jump' : 'fall') : ch._aim ? 'aim' : s > 3 ? 'run' : s > 0.3 ? 'walk' : 'idle';
        }
      }
    },
  };
  const _t = new THREE.Vector3();
  return sys;
}

// ---------------------------------------------------------------------------------------------- vehicles
export function fakeVehicles(game) {
  let rays = null, nextId = 1;
  const _q = new THREE.Quaternion(), _v = new THREE.Vector3();
  const env = { engineOn: true, hold: false, power: 1, wet: 0, surfaceAt: null };
  const sys = {
    name: 'vehicles', list: [],
    spawn(typeId, o = {}) {
      rays = rays || new WheelRaycaster(game.physics);
      const def = VEHICLE_DEFS[typeId] || VEHICLE_DEFS.sedan, H = getHandling(def);
      const model = buildVehicleModel(def, { color: o.color ?? 0x1d6b78, plate: o.plate || '35 LDS 035' });
      game.scene.add(model.group);
      const v = {
        kind: 'vehicle', id: nextId++, type: def.id, def, team: 'civilian', group: model.group, model,
        position: model.group.position, yaw: o.yaw || 0, velocity: new THREE.Vector3(), speed: 0, forward: new THREE.Vector3(0, 0, 1),
        controls: { throttle: 0, brake: 0, steer: 0, handbrake: false }, driver: null, occupants: [],
        health: 1000, maxHealth: 1000, alive: true, onFire: false, wheelsOnGround: 4, slip: 0, rpm: 0, gear: 1,
        mode: o.mode || 'physics', lights: { headlights: 'auto', siren: false }, locked: false, engineOn: false, isPlayerVehicle: false,
        seatCount: H.seats.length, horns: [], damageLog: [],
        setMode(m) { v.mode = m; },
        takeDamage(amount, info) {
          if (!v.alive) return 0;
          const d = Math.min(v.health, amount); v.health -= d; v.damageLog.push({ amount, type: info && info.type });
          game.events.emit('vehicle:damaged', { vehicle: v, amount: d, info });
          if (v.health <= 0) { v.alive = false; v.engineOn = false; model.setDamage(1); game.events.emit('vehicle:destroyed', { vehicle: v, info }); }
          return d;
        },
        repair() { v.health = 1000; v.alive = true; },
        explode() { v.takeDamage(1e9, { type: 'explosion' }); },
        teleport(x, y, z, yaw) { v.sim.place(x, y, z, yaw); sync(v); },
        doorPosition(side, out) { return local(v, (side === 'left' ? 1 : -1) * H.doorX, 0, H.doorZ, out); },
        seatPosition(i, out) { const s = H.seats[Math.min(i, H.seats.length - 1)]; return local(v, s[0], s[1], s[2], out); },
        horn(on) { v.horns.push(!!on); }, setColor(hex) { model.setColor(hex); },
      };
      v.sim = new VehicleSim(game.physics, rays, def, H, v);
      v.body = v.sim.body;
      const p = o.position ? (Array.isArray(o.position) ? o.position : [o.position.x, o.position.y, o.position.z]) : [0, 0, 0];
      v.sim.place(p[0], p[1], p[2], v.yaw);
      sync(v);
      sys.list.push(v);
      return v;
    },
    despawn(v) { const i = sys.list.indexOf(v); if (i >= 0) sys.list.splice(i, 1); v.sim.dispose(); game.scene.remove(v.group); },
    nearest(pos, max, filter) { let best = null, bd = max; for (const v of sys.list) { const d = v.position.distanceTo(pos); if (d < bd && (!filter || filter(v))) { bd = d; best = v; } } return best; },
    fixedUpdate(h) {
      for (const v of sys.list) {
        env.engineOn = v.engineOn && v.alive; env.hold = !v.driver || !v.alive;
        v.sim.step(h, v.controls, env);
      }
    },
    update() { for (const v of sys.list) sync(v); },
  };
  function local(v, x, y, z, out) { return out.set(x, y, z).applyQuaternion(v.group.quaternion).add(v.group.position); }
  function sync(v) {
    const b = v.body, H = v.sim.H, q = b.interpolatedQuaternion, p = b.interpolatedPosition;
    _q.set(q.x, q.y, q.z, q.w);
    _v.set(0, H.comY, H.comZ).applyQuaternion(_q);
    v.group.quaternion.copy(_q); v.group.position.set(p.x - _v.x, p.y - _v.y, p.z - _v.z);
    v.forward.set(0, 0, 1).applyQuaternion(_q);
    v.yaw = Math.atan2(v.forward.x, v.forward.z);
    v.velocity.set(b.velocity.x, b.velocity.y, b.velocity.z);
    v.speed = v.sim.speed; v.wheelsOnGround = v.sim.wheelsOnGround; v.slip = v.sim.slip; v.rpm = v.sim.rpm; v.gear = v.sim.gear;
    for (let i = 0; i < 4; i++) {
      const w = v.model.wheels[i];
      w.pivot.position.y = v.def.wheelRadius + v.sim.comp[i];
      if (i < 2) w.pivot.rotation.y = v.sim.steerAngle;
      w.spin.rotation.x = v.sim.spin[i];
    }
    v.model.setLights({ head: v.lights.headlights === true ? 1 : 0, brake: v.controls.brake > 0 ? 1 : 0, reverse: v.gear < 0 ? 1 : 0, time: game.time.elapsed });
  }
  return sys;
}

// ---------------------------------------------------------------------------------------------- combat
export function fakeCombat(game) {
  const WEAPONS = {
    fist: { id: 'fist', name: 'Yumruk', damage: 16, rpm: 100, range: 1.5, spread: 0, mag: 0, auto: false, melee: true },
    pistol: { id: 'pistol', name: 'Tabanca', damage: 26, rpm: 300, range: 60, spread: 0.012, mag: 12, auto: false },
    smg: { id: 'smg', name: 'Hafif Makineli', damage: 17, rpm: 720, range: 50, spread: 0.03, mag: 30, auto: true },
  };
  const order = ['fist', 'pistol', 'smg'];
  const tracerMat = new THREE.LineBasicMaterial({ color: 0xffe08a });
  const _end = new THREE.Vector3();
  const combat = {
    name: 'combat', WEAPONS, shots: [], melees: 0, last: {}, tracers: [],
    createInventory(owner) {
      const have = { fist: { mag: 0, reserve: 0 } };
      const inv = {
        current: 'fist',
        ammo: (id) => have[id] || { mag: 0, reserve: 0 },
        give(id, ammo = 0) { if (!WEAPONS[id]) return false; const a = have[id] || (have[id] = { mag: 0, reserve: 0 }); const t = a.mag + a.reserve + ammo; a.mag = Math.min(WEAPONS[id].mag, t); a.reserve = t - a.mag; return true; },
        select(id) { if (!have[id]) return false; inv.current = id; if (owner.gun) owner.gun.visible = id !== 'fist'; return true; },
        next() { const l = inv.list(); inv.select(l[(l.indexOf(inv.current) + 1) % l.length]); },
        prev() { const l = inv.list(); inv.select(l[(l.indexOf(inv.current) + l.length - 1) % l.length]); },
        has: (id) => !!have[id], reload() { inv.reloads = (inv.reloads || 0) + 1; return true; },
        list: () => order.filter((id) => have[id]),
      };
      return inv;
    },
    fire(owner, origin, direction, opts) {
      const inv = opts.inventory, W = WEAPONS[inv.current], t = game.time.elapsed;
      if (!W || W.melee) return false;
      if (t - (combat.last[owner.name] ?? -9) < 60 / W.rpm - 1e-6) return false;
      const a = inv.ammo(inv.current);
      if (a.mag <= 0) { a.mag = Math.min(W.mag, a.reserve); a.reserve -= a.mag; if (a.mag <= 0) return false; }
      a.mag--; combat.last[owner.name] = t;
      _end.copy(origin).addScaledVector(direction, W.range);
      const hit = game.physics.raycast(origin, _end, { ignoreBody: owner.body });
      const rec = { origin: origin.clone(), dir: direction.clone(), point: hit ? hit.point.clone() : _end.clone(), entity: hit ? hit.entity : null, t };
      combat.shots.push(rec);
      if (hit && hit.entity && hit.entity.takeDamage) hit.entity.takeDamage(W.damage, { source: owner, type: 'bullet', point: rec.point, direction, weapon: W.id });
      if (combat.tracers.length < 40) {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([rec.origin, rec.point]), tracerMat);
        game.scene.add(line); combat.tracers.push(line);
      }
      if (owner.recoil) owner.recoil();
      game.events.emit('combat:shot', { owner, position: rec.origin, weapon: W.id });
      return true;
    },
    clearTracers() { for (const l of combat.tracers) { game.scene.remove(l); l.geometry.dispose(); } combat.tracers.length = 0; },
    melee(owner) { combat.melees++; if (owner.punch) owner.punch(); },
    explode() {},
    autoAim(owner, o = {}) {
      const range = o.range ?? 45, cone = o.cone ?? 0.5, teams = o.teams || ['gang'];
      let best = null, bs = Infinity;
      const f = game.cameraRig.forwardXZ;
      for (const c of game.characters.list) {
        if (c === owner || !c.alive || !teams.includes(c.team)) continue;
        const dx = c.position.x - owner.position.x, dz = c.position.z - owner.position.z, d = Math.hypot(dx, dz);
        if (d > range) continue;
        const ang = Math.min(Math.abs(wrap(Math.atan2(dx, dz) - owner.yaw)), f && typeof f.x === 'number' ? Math.abs(wrap(Math.atan2(dx, dz) - Math.atan2(f.x, f.z))) : 9);
        if (ang > cone) continue;
        const s = ang * 20 + d;
        if (s < bs) { bs = s; best = c; }
      }
      return best;
    },
  };
  return combat;
}

// ---------------------------------------------------------------------------------------------- small recorders
export function fakeUI() {
  const ui = {
    name: 'ui', prompts: [], notes: [], fades: [], vehicles: [], current: null,
    prompt(a, t) { ui.current = a ? t : null; ui.prompts.push(ui.current); },
    notify(t) { ui.notes.push(t); }, fade(a, s) { ui.fades.push([a, s]); return Promise.resolve(); },
    hud: { showVehicle(n) { ui.vehicles.push(n); }, setVisible() {} },
  };
  return ui;
}
export function fakeAudio() {
  const audio = {
    name: 'audio', plays: [], listener: 0, listenerPos: new THREE.Vector3(), listenerFwd: new THREE.Vector3(),
    play(n) { audio.plays.push(n); return null; }, unlock() {},
    setListener(p, f) { audio.listener++; audio.listenerPos.copy(p); audio.listenerFwd.copy(f); },
    radio: { stations: [], current: null, active: false, nexts: 0, setActive(b) { audio.radio.active = !!b; }, next() { audio.radio.nexts++; }, prev() { audio.radio.nexts--; }, set() {} },
  };
  return audio;
}
/** isStub stays true so bootWith still adds its neutral daylight rig. */
export function fakeSky() {
  const sky = { name: 'sky', isStub: true, isNight: false, focus: new THREE.Vector3(), focusCalls: 0, setShadowFocus(p) { sky.focus.copy(p); sky.focusCalls++; } };
  return sky;
}
export function fakePostfx() {
  const fx = { name: 'postfx', damage: [], speed: 0, speedCalls: 0, setDamage(v) { fx.damage.push(v); }, setSpeed(v) { fx.speed = v; fx.speedCalls++; }, setSaturation() {}, setExposure() {} };
  return fx;
}
/** Test ground + a "sea" east of x = waterX (4 m deep) and a findSpawn that returns the shore. */
export function fakeWorld(waterX = 200) {
  return (game) => {
    const w = createWorld(game);
    w.waterDepthAt = (x) => (x > waterX ? 4 : 0);
    w.isWater = (x) => x > waterX;
    w.findSpawn = (near) => ({ x: waterX - 12, z: near.z, yaw: -Math.PI / 2 });
    return w;
  };
}

export const round = (v, n = 2) => (typeof v === 'number' ? +v.toFixed(n) : v);
export const v3 = (v) => [round(v.x), round(v.y), round(v.z)];

/** Wrap a characters factory so tests can count jump / punch / ragdoll calls on real characters too. */
export function instrument(factory) {
  return (game) => {
    const sys = factory(game), create = sys.create.bind(sys);
    sys.create = (o) => {
      const c = create(o);
      if (c && typeof c.jumps !== 'number') {
        c.jumps = 0; c.punches = 0; c.ragdolls = 0;
        const jump = c.jump.bind(c), punch = c.punch.bind(c), ragdoll = c.ragdoll.bind(c);
        c.jump = () => { const r = jump(); if (r !== false) c.jumps++; return r; };
        c.punch = () => { c.punches++; return punch(); };
        c.ragdoll = (i, t) => { c.ragdolls++; return ragdoll(i, t); };
      }
      return c;
    };
    return sys;
  };
}
