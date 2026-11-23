// Minimal stand-ins for systems that are still stubs (characters, vehicles, fx, audio, ui, input, cameraRig, wanted, player).
// Each `pick*` factory returns the REAL system when its module is no longer a stub, otherwise the fake below,
// so the combat / pickup entries automatically re-test against real dependencies as they land.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createFx } from '../../src/fx/particles.js';
import { createAudio } from '../../src/audio/audio.js';
import { createUI } from '../../src/ui/ui.js';

export const real = {};
export function pick(name, realFactory, fakeFactory) {
  return (game) => {
    let sys = null;
    try { sys = realFactory(game); } catch (e) { sys = null; }
    if (sys && !sys.isStub) { real[name] = true; return sys; }
    real[name] = false;
    return fakeFactory(game);
  };
}

// ---------------------------------------------------------------- fx (counts + simple visuals for screenshots)
export function fakeFx(game) {
  const counts = { emit: {}, tracer: 0, decal: 0, flash: 0 };
  const group = new THREE.Group(); group.name = 'fake-fx';
  const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1)]);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.9, toneMapped: false });
  const puffGeo = new THREE.SphereGeometry(1, 8, 6);
  const mats = {
    muzzle: new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false }),
    hit_puff: new THREE.MeshBasicMaterial({ color: 0xd8d2c4, transparent: true, opacity: 0.8 }),
    sparks: new THREE.MeshBasicMaterial({ color: 0xffb040, toneMapped: false }),
    explosion: new THREE.MeshBasicMaterial({ color: 0xff7a20, transparent: true, opacity: 0.85, toneMapped: false }),
    glass: new THREE.MeshBasicMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.7 }),
  };
  const decalGeo = new THREE.CircleGeometry(1, 10);
  const decalMats = { bullet: new THREE.MeshBasicMaterial({ color: 0x111111 }), scorch: new THREE.MeshBasicMaterial({ color: 0x0c0c0c, transparent: true, opacity: 0.7 }) };
  const pool = { line: [], puff: [], decal: [] };
  const live = [];
  const _z = new THREE.Vector3(0, 0, 1);
  function take(kind, make) { const o = pool[kind].pop() || make(); group.add(o); return o; }
  const fx = {
    name: 'fx', counts, fake: true,
    init() { game.scene.add(group); },
    emit(type, o) {
      counts.emit[type] = (counts.emit[type] || 0) + 1;
      const m = take('puff', () => new THREE.Mesh(puffGeo, mats.hit_puff));
      m.material = mats[type] || mats.hit_puff;
      const s = (o.scale || 1) * (type === 'explosion' ? 2.6 : type === 'muzzle' ? 0.16 : 0.12);
      m.position.copy(o.position); m.scale.setScalar(s);
      live.push({ o: m, kind: 'puff', t: type === 'explosion' ? 0.5 : type === 'muzzle' ? 0.05 : 0.25, grow: type === 'explosion' ? 3 : 1.5 });
    },
    emitter() { return { position: new THREE.Vector3(), rate: 0, active: true, stop() {} }; },
    tracer(from, to) {
      counts.tracer++;
      const l = take('line', () => new THREE.Line(lineGeo, lineMat));
      l.position.copy(from); l.lookAt(to); l.scale.set(1, 1, from.distanceTo(to));
      live.push({ o: l, kind: 'line', t: 0.07, grow: 0 });
    },
    skid() {}, endSkid() {},
    decal(type, position, normal, size) {
      counts.decal++;
      if (pool.decal.length === 0 && group.children.length > 600) return;
      const d = take('decal', () => new THREE.Mesh(decalGeo, decalMats.bullet));
      d.material = decalMats[type] || decalMats.bullet;
      d.position.copy(position).addScaledVector(normal, 0.02);
      d.quaternion.setFromUnitVectors(_z, normal);
      d.scale.setScalar((size || 0.1) * (type === 'bullet' ? 0.5 : 1));
      live.push({ o: d, kind: 'decal', t: 6, grow: 0 });
    },
    flash() { counts.flash++; },
    update(dt) {
      for (let i = live.length - 1; i >= 0; i--) {
        const e = live[i];
        e.t -= dt;
        if (e.grow) e.o.scale.multiplyScalar(1 + e.grow * dt);
        if (e.t <= 0) { group.remove(e.o); pool[e.kind].push(e.o); live.splice(i, 1); }
      }
    },
    liveCount() { return live.length; },
  };
  return fx;
}

export function fakeAudio() {
  const counts = {};
  return {
    name: 'audio', counts, fake: true, last: null,
    play(name, opts) { counts[name] = (counts[name] || 0) + 1; this.last = { name, spatial: !!(opts && opts.position), volume: opts && opts.volume }; return null; },
    loop() { return { setVolume() {}, setPitch() {}, setPosition() {}, stop() {} }; },
    setListener() {}, unlock() {}, music() {}, duck() {}, setPaused() {},
    radio: { stations: [], current: null, set() {}, next() {}, prev() {}, setActive() {} },
  };
}

export function fakeUI() {
  const notes = [];
  return {
    name: 'ui', fake: true, notes,
    notify(text, opts) { notes.push({ text, icon: opts && opts.icon }); },
    prompt() {}, fade() { return Promise.resolve(); }, banner() { return Promise.resolve(); }, subtitle() { return Promise.resolve(); },
    hud: { setVisible() {}, setObjective() {}, setTimer() {}, setCounter() {}, showArea() {}, showVehicle() {} },
    blips: { add() { return { remove() {}, setTarget() {} }; }, clear() {} },
  };
}

export function fakeInput() {
  return { name: 'input', fake: true, vibrations: 0, vibrate() { this.vibrations++; }, down() { return false; }, pressed() { return false; }, released() { return false; }, setContext() {}, setPrompt() {}, setEnabled() {}, moveX: 0, moveY: 0, lookX: 0, lookY: 0, context: 'foot', scheme: 'keyboard' };
}

export function fakeCameraRig() {
  return { name: 'cameraRig', fake: true, shakes: 0, lastShake: 0, forwardXZ: new THREE.Vector3(0, 0, 1), yaw: 0, pitch: 0, shake(i) { this.shakes++; this.lastShake = i; }, follow() {}, aimRay() {}, cinematic() {}, endCinematic() {}, orbit() {}, cycleView() {} };
}

export function fakeWanted() { return { name: 'wanted', fake: true, level: 0, state: 'none', add() {}, setLevel(n) { this.level = n; }, clear() { this.level = 0; } }; }

// ---------------------------------------------------------------- characters
const TEAM_COLOR = { player: 0x1fd6c7, gang: 0xc0392b, police: 0x3f8cff, civilian: 0xd8c9a8, ally: 0x7fe27a };
export function fakeCharacters(game) {
  const list = [];
  const bodyGeo = new THREE.CapsuleGeometry(0.3, 1.0, 4, 10);
  const headGeo = new THREE.SphereGeometry(0.17, 10, 8);
  const sys = {
    name: 'characters', list, fake: true,
    create(o = {}) {
      const group = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: TEAM_COLOR[o.team] || TEAM_COLOR.civilian, roughness: 0.7 });
      const torso = new THREE.Mesh(bodyGeo, mat); torso.position.y = 0.8; torso.castShadow = true;
      const head = new THREE.Mesh(headGeo, mat); head.position.y = 1.62; head.castShadow = true;
      const rightHand = new THREE.Object3D(); rightHand.position.set(-0.32, 1.25, 0.35);
      group.add(torso, head, rightHand);
      const p = o.position ? (Array.isArray(o.position) ? o.position : [o.position.x, o.position.y, o.position.z]) : [0, 0, 0];
      group.position.set(p[0], p[1], p[2]);
      game.scene.add(group);
      const body = new CANNON.Body({ mass: 80, shape: new CANNON.Cylinder(0.35, 0.35, 1.78, 8), material: game.physics.materials.character, fixedRotation: true, linearDamping: 0.6 });
      body.position.set(p[0], p[1] + 0.89, p[2]);
      body.collisionFilterGroup = game.physics.groups.CHARACTER; body.collisionFilterMask = game.physics.masks.CHARACTER;
      const c = {
        kind: o.kind || 'ped', team: o.team || 'civilian', name: o.name || 'Test', group, position: group.position, yaw: o.yaw || 0,
        velocity: new THREE.Vector3(), onGround: true, radius: 0.35, height: 1.78, state: 'idle',
        health: o.health || 100, maxHealth: o.health || 100, armor: 0, alive: true, vehicle: null, body, rightHand,
        ragdolls: 0, recoils: 0, punches: 0, lastInfo: null, invulnerable: false,
        takeDamage(amount, info) {
          if (!c.alive || !(amount > 0)) return 0;
          const dealt = c.invulnerable ? amount : Math.min(amount, c.health);
          if (!c.invulnerable) c.health -= dealt;
          c.lastInfo = info ? { source: info.source, type: info.type, weapon: info.weapon, headshot: info.headshot } : null;
          game.events.emit('character:damaged', { character: c, amount: dealt, info });
          if (c.health <= 0) { c.alive = false; c.state = 'dead'; group.rotation.x = -Math.PI / 2; group.position.y += 0.3; game.physics.removeBody(body); game.events.emit('character:died', { character: c, info }); }
          return dealt;
        },
        ragdoll(impulse) { c.ragdolls++; if (body.world) { body.wakeUp(); body.applyImpulse(new CANNON.Vec3(impulse.x, impulse.y, impulse.z), new CANNON.Vec3()); } },
        recoil() { c.recoils++; }, punch() { c.punches++; }, setAim() {}, face(y) { if (typeof y === 'number') c.yaw = y; }, move() {}, jump() {}, setPose() {},
        muzzle(out) { return out.set(c.position.x + Math.sin(c.yaw) * 0.6, c.position.y + 1.4, c.position.z + Math.cos(c.yaw) * 0.6); },
        head(out) { return out.set(c.position.x, c.position.y + 1.62, c.position.z); },
        chest(out) { return out.set(c.position.x, c.position.y + 1.25, c.position.z); },
        teleport(x, y, z, yaw) { game.physics.setPose(body, x, y + 0.89, z); group.position.set(x, y, z); if (yaw !== undefined) c.yaw = yaw; },
        enterVehicle(v) { c.vehicle = v; game.physics.removeBody(body); }, exitVehicle() { c.vehicle = null; },
      };
      game.physics.addBody(body, { entity: c });
      list.push(c);
      return c;
    },
    remove(c) { const i = list.indexOf(c); if (i >= 0) list.splice(i, 1); game.scene.remove(c.group); game.physics.removeBody(c.body); },
    update() {
      for (const c of list) {
        if (!c.alive || !c.body.world) continue;
        c.position.set(c.body.interpolatedPosition.x, c.body.interpolatedPosition.y - 0.89, c.body.interpolatedPosition.z);
        c.velocity.set(c.body.velocity.x, c.body.velocity.y, c.body.velocity.z);
        c.group.rotation.y = c.yaw;
      }
    },
  };
  return sys;
}

// ---------------------------------------------------------------- vehicles (box bodies with the contract's damage API)
export function fakeVehicles(game) {
  const list = [];
  const sys = {
    name: 'vehicles', list, fake: true, selfExplode: true,
    spawn(type, o = {}) {
      const def = VEHICLE_DEFS[type] || VEHICLE_DEFS.sedan;
      const p = Array.isArray(o.position) ? o.position : [o.position.x, o.position.y, o.position.z];
      const h = def.height * 0.8, clear = 0.25;
      const group = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: o.color || 0x2f5d8a, roughness: 0.4, metalness: 0.4 });
      const hull = new THREE.Mesh(new THREE.BoxGeometry(def.width, h * 0.55, def.length), mat); hull.position.y = clear + h * 0.275; hull.castShadow = true;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(def.width * 0.9, h * 0.45, def.length * 0.5), new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.2, metalness: 0.6 })); cabin.position.y = clear + h * 0.775; cabin.castShadow = true;
      group.add(hull, cabin); group.position.set(p[0], p[1], p[2]); group.rotation.y = o.yaw || 0;
      game.scene.add(group);
      const body = new CANNON.Body({ mass: def.mass, shape: new CANNON.Box(new CANNON.Vec3(def.width / 2, h / 2, def.length / 2)), material: game.physics.materials.vehicle, linearDamping: 0.3, angularDamping: 0.5 });
      body.position.set(p[0], p[1] + clear + h / 2, p[2]);
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), o.yaw || 0);
      body.collisionFilterGroup = game.physics.groups.VEHICLE; body.collisionFilterMask = game.physics.masks.VEHICLE;
      const v = {
        kind: 'vehicle', id: list.length + 1, type: def.id, def, team: 'civilian', group, body, position: group.position, yaw: o.yaw || 0,
        velocity: new THREE.Vector3(), speed: 0, forward: new THREE.Vector3(0, 0, 1),
        controls: { throttle: 0, brake: 0, steer: 0, handbrake: false }, driver: null, occupants: [],
        health: 1000, maxHealth: 1000, alive: true, exploded: false, destroyedAt: -1, lastInfo: null, seatCount: def.seats,
        takeDamage(amount, info) {
          if (!v.alive || !(amount > 0)) return 0;
          const dealt = Math.min(amount, v.health);
          v.health -= dealt;
          v.lastInfo = info ? { source: info.source, type: info.type, weapon: info.weapon } : null;
          game.events.emit('vehicle:damaged', { vehicle: v, amount: dealt, info });
          if (v.health <= 0 && sys.selfExplode) v.explode();
          return dealt;
        },
        explode() {
          if (v.exploded) return;
          v.exploded = true; v.alive = false; v.health = 0; v.destroyedAt = game.time.elapsed;
          hull.material = new THREE.MeshStandardMaterial({ color: 0x15130f, roughness: 1 });
          game.events.emit('vehicle:destroyed', { vehicle: v, info: v.lastInfo || {} });
          game.combat.explode(new THREE.Vector3(v.position.x, v.position.y + 0.6, v.position.z), { radius: 7, damage: 250, source: v.lastInfo && v.lastInfo.source });
        },
        repair() { v.health = 1000; }, horn() {}, setColor() {}, setMode() {}, lights: {},
        seatPosition(i, out) { return out.set(v.position.x, v.position.y + 0.9, v.position.z); },
        doorPosition(side, out) { return out.set(v.position.x + 1.5, v.position.y, v.position.z); },
        teleport() {},
      };
      game.physics.addBody(body, { entity: v });
      list.push(v);
      return v;
    },
    despawn(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); game.scene.remove(v.group); game.physics.removeBody(v.body); },
    nearest() { return null; },
    update() {
      for (const v of list) {
        const b = v.body, h = v.def.height * 0.8;
        v.group.position.set(b.interpolatedPosition.x, b.interpolatedPosition.y - h / 2 - 0.25, b.interpolatedPosition.z);
        v.group.quaternion.set(b.interpolatedQuaternion.x, b.interpolatedQuaternion.y, b.interpolatedQuaternion.z, b.interpolatedQuaternion.w);
        v.velocity.set(b.velocity.x, b.velocity.y, b.velocity.z);
      }
    },
  };
  return sys;
}

/** Explosive barrel prop (entity.explosive, no explode() of its own → combat produces the blast). */
export function spawnBarrel(game, x, z) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10), new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.6 }));
  mesh.position.set(x, 0.45, z); mesh.castShadow = true; game.scene.add(mesh);
  const body = new CANNON.Body({ mass: 40, shape: new CANNON.Cylinder(0.3, 0.3, 0.9, 8), material: game.physics.materials.prop });
  body.position.set(x, 0.45, z);
  body.collisionFilterGroup = game.physics.groups.PROP; body.collisionFilterMask = game.physics.masks.PROP;
  const e = {
    kind: 'prop', team: 'civilian', explosive: true, position: mesh.position, velocity: new THREE.Vector3(), health: 40, maxHealth: 40, alive: true, body, mesh, destroyedAt: -1,
    takeDamage(amount) { if (!e.alive) return 0; const d = Math.min(amount, e.health); e.health -= d; if (e.health <= 0) { e.alive = false; e.destroyedAt = game.time.elapsed; mesh.visible = false; } return d; },
  };
  game.physics.addBody(body, { entity: e });
  return e;
}

/** Fake player wrapping a character (contract fields used by combat / pickups). */
export function fakePlayer(game) {
  const player = {
    name: 'player', fake: true, kind: 'player', team: 'player', character: null, vehicle: null, inVehicle: false,
    position: new THREE.Vector3(), yaw: 0, velocity: new THREE.Vector3(), health: 100, maxHealth: 100, armor: 0, alive: true, money: 0, inventory: null,
    init() {
      player.character = game.characters.create({ preset: 'player', kind: 'player', team: 'player', name: 'Deniz', position: [0, 0, 0] });
      player.inventory = game.combat.createInventory(player.character);
    },
    addMoney(n) { player.money += n; game.events.emit('player:money', { money: player.money, delta: n }); },
    heal(n) { player.health = Math.min(player.maxHealth, player.health + n); },
    addArmor(n) { player.armor = Math.min(100, player.armor + n); },
    teleport(x, y, z) { player.character.teleport(x, y, z); player.position.set(x, y, z); },
    update() { if (!player.inVehicle && player.character && player.character.position) player.position.copy(player.character.position); },
  };
  return player;
}

export const pickCharacters = pick('characters', createCharacters, fakeCharacters);
export const pickFx = pick('fx', createFx, fakeFx);
export const pickAudio = pick('audio', createAudio, fakeAudio);
export const pickUI = pick('ui', createUI, fakeUI);

export function hideBoot() { const b = document.getElementById('boot-screen'); if (b) b.style.display = 'none'; }
/** Count everything that could leak. */
export function census(game) {
  let objects = 0;
  game.scene.traverse(() => { objects++; });
  let listeners = 0;
  game.events._m.forEach((a) => { listeners += a.length; });
  const m = game.renderer.info.memory;
  return { objects, listeners, geometries: m.geometries, textures: m.textures, bodies: game.physics.world.bodies.length };
}

/**
 * Harness-only workaround for a physics.js defect (reported in contractNotes): CANNON.Body's constructor computes the
 * AABB at the origin and physics.addStaticBox / addStaticCylinder position the body afterwards without flagging it,
 * so static bodies keep a stale AABB and both ray casts and the broadphase miss them. Call after adding static bodies.
 */
export function refreshStaticAabbs(game) {
  for (const b of game.physics.world.bodies) if (b.type === CANNON.Body.STATIC) { b.aabbNeedsUpdate = true; b.updateAABB(); }
}
