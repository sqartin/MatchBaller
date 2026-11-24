// Story actors: one small facade over the AI systems so mission scripts never care whether they are loaded.
//   createActors(game) → { npc(opts) → Npc, driver(vehicle) → Driver, releaseDriver(vehicle), update(dt), dispose() }
// With game.npcs / game.aiDrivers present their objects are returned untouched (contract API). While one of them is an
// absorbing stub a compact stand-in with the same surface is used instead, so every mission stays playable:
//   Npc stand-in     walks straight at its goal, faces and shoots its target in bursts (combat.fire), follows, flees.
//   Driver stand-in  rails the vehicle along world.nav road centre lines (vehicle 'kinematic' mode).
import * as THREE from 'three';

const real = (s) => !!s && s.isStub !== true;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3();
const RUN = 5.2, WALK = 1.6;

function pointOf(t) { return t && t.position ? t.position : t; }

/** Stand-in for ai/npcs.js Npc (contract surface only). */
class SimpleNpc {
  constructor(game, opts) {
    this.game = game;
    this.team = opts.team || 'civilian';
    this.tag = opts.tag;
    this.accuracy = typeof opts.accuracy === 'number' ? opts.accuracy : 0.5;
    this.onDeath = null;
    this.behavior = 'idle';
    this.target = null; this.dist = 4; this.goal = null; this.onArrive = null; this.run = true; this.points = null; this.pi = 0;
    this.burst = 0; this.removed = false;
    const p = opts.position;
    const pos = Array.isArray(p) ? p : [p.x, p.y || 0, p.z];
    this.character = game.characters.create({
      preset: opts.preset || 'civilian', seed: opts.seed, position: pos, yaw: opts.yaw || 0, kind: 'npc', team: this.team,
      name: opts.name, health: opts.health || 100,
    }) || null;
    this.inventory = null;
    if (this.character && opts.weapon && opts.weapon !== 'fist' && real(game.combat)) {
      this.inventory = game.combat.createInventory(this.character);
      this.inventory.give(opts.weapon, 400);
      this.inventory.infiniteReserve = true;
      this.inventory.select(opts.weapon);
    }
    this.setBehavior(opts.behavior || 'idle');
  }
  get alive() { return !!this.character && this.character.alive === true && !this.removed; }
  setBehavior(b, params) {
    this.behavior = b;
    const ch = this.character; if (!ch || !ch.alive) return;
    if (b !== 'attack') { ch.setAim(false); ch.face(null); }
    if (b === 'cower') ch.setPose('cower'); else if (ch.state === 'pose' && !ch.vehicle) ch.setPose(null);
    if (b === 'idle' || b === 'guard' || b === 'cower') ch.move(0, 0, 0);
    if (params && params.target) this.target = params.target;
    if (b === 'guard' && !this.target && this.team === 'gang') this.target = this.game.player;
  }
  attack(target) { this.target = target; this.setBehavior('attack'); }
  follow(target, distance = 4) { this.target = target; this.dist = distance; this.setBehavior('follow'); }
  goTo(point, o = {}) { this.goal = { x: point.x, z: point.z }; this.run = o.run !== false; this.onArrive = o.onArrive || null; this.setBehavior('goto'); }
  patrol(points) { this.points = points; this.pi = 0; this.setBehavior(points && points.length ? 'patrol' : 'idle'); }
  enterVehicle(vehicle, seat = 1) { const ch = this.character; if (!ch || !ch.alive || !vehicle) return false; this.behavior = 'seated'; return ch.enterVehicle(vehicle, seat) !== false; }
  exitVehicle() { const ch = this.character; if (ch && ch.vehicle) ch.exitVehicle('right'); if (this.behavior === 'seated') this.setBehavior('idle'); }
  remove() {
    if (this.removed) return; this.removed = true;
    const ch = this.character;
    try { if (this.inventory && this.inventory.dispose) this.inventory.dispose(); } catch (e) { /* optional */ }
    try { if (ch) { if (ch.vehicle) ch.exitVehicle('right'); this.game.characters.remove(ch); } } catch (e) { /* already gone */ }
  }
  _walk(to, speed, stop) {
    const ch = this.character, dx = to.x - ch.position.x, dz = to.z - ch.position.z, d = Math.hypot(dx, dz);
    if (d <= stop) { ch.move(0, 0, 0); return true; }
    ch.move(dx / d, dz / d, speed); return false;
  }
  update(dt) {
    const ch = this.character;
    if (!ch || !ch.alive || this.removed || ch.vehicle || ch.state === 'ragdoll') return;
    const b = this.behavior, t = pointOf(this.target);
    if (b === 'goto' && this.goal) {
      if (this._walk(this.goal, this.run ? RUN : WALK, 0.8)) { const f = this.onArrive; this.onArrive = null; this.behavior = 'idle'; if (f) f(this); }
    } else if (b === 'patrol') {
      if (this._walk(this.points[this.pi], WALK, 0.8)) this.pi = (this.pi + 1) % this.points.length;
    } else if (b === 'follow' && t) {
      this._walk(t, RUN, this.dist);
    } else if (b === 'flee' && t) {
      const dx = ch.position.x - t.x, dz = ch.position.z - t.z, d = Math.hypot(dx, dz) || 1;
      ch.move(dx / d, dz / d, RUN);
    } else if ((b === 'attack' || b === 'guard') && t && this.target.alive !== false) {
      const dx = t.x - ch.position.x, dz = t.z - ch.position.z, d = Math.hypot(dx, dz);
      if (b === 'guard' && d > 32) return;
      if (b === 'guard') this.behavior = 'attack';
      const yaw = Math.atan2(dx, dz);
      ch.face(yaw);
      if (!this.inventory) { this._walk(t, RUN, 1.2); if (d < 1.5 && real(this.game.combat)) this.game.combat.melee(ch); return; }
      if (d > 22) ch.move(dx / d, dz / d, RUN * 0.8); else ch.move(0, 0, 0);
      ch.setAim(d < 45, 0);
      this.burst -= dt;
      if (this.burst < -1.1) this.burst = 0.5 + this.accuracy * 0.5;
      if (this.burst > 0 && d < 45 && real(this.game.combat)) {
        ch.muzzle(_a); _a.y = Math.max(_a.y, ch.position.y + 1.2);
        _b.copy(t); _b.y += this.target.kind === 'vehicle' ? 0.8 : 1.15;
        _d.subVectors(_b, _a).normalize();
        this.game.combat.fire(ch, _a, _d, { inventory: this.inventory, spreadMul: 1 + (1 - this.accuracy) * 5 });
      }
    }
  }
}

/** Stand-in for ai/aiDrivers.js Driver: a rail along road centre lines. */
class RailDriver {
  constructor(game, vehicle) {
    this.game = game; this.vehicle = vehicle; this.state = 'idle'; this.arrived = false;
    this.path = null; this.i = 0; this.speed = 0; this.want = 0; this.target = null; this.repath = 0;
    this.onArrive = null; this.radius = 6; this.cps = null; this.ci = 0; this.onCheckpoint = null; this.onFinish = null; this.loop = false;
    this.keep = 0;
  }
  _route(to) {
    const v = this.vehicle, nav = this.game.world && this.game.world.nav;
    let path = null;
    try { if (nav && nav.findPath) path = nav.findPath(v.position, to); } catch (e) { path = null; }
    if (!path || path.length < 2) path = [{ x: v.position.x, z: v.position.z }];
    path.push({ x: to.x, z: to.z });
    this.path = path; this.i = 0;
    while (this.i < path.length - 1 && Math.hypot(path[this.i].x - v.position.x, path[this.i].z - v.position.z) < 6) this.i++;
  }
  _go(state, speed) { this.state = state; this.want = speed; this.arrived = false; if (this.vehicle.mode !== 'kinematic') this.vehicle.setMode('kinematic'); }
  cruise(o = {}) { this.stop(); }
  goto(point, o = {}) { this._route(point); this.onArrive = o.onArrive || null; this.radius = o.arriveRadius || 6; this._go('goto', o.speed || 13); }
  follow(target, o = {}) { this.target = target; this.keep = o.distance || 12; this.repath = 0; this._go('follow', o.speed || 22); }
  chase(target, o = {}) { this.target = target; this.keep = 3; this.repath = 0; this._go('chase', o.speed || 24); }
  flee(from, o = {}) {
    const v = this.vehicle, p = from.position || from, dx = v.position.x - p.x, dz = v.position.z - p.z, d = Math.hypot(dx, dz) || 1;
    this.goto({ x: v.position.x + dx / d * 400, z: v.position.z + dz / d * 400 }, { speed: o.speed || 24 });
  }
  race(cps, o = {}) {
    this.cps = cps; this.ci = 0; this.loop = !!o.loop; this.onCheckpoint = o.onCheckpoint || null; this.onFinish = o.onFinish || null;
    this._route(cps[0]); this._go('race', 17 + (typeof o.skill === 'number' ? o.skill : 0.7) * 12);
  }
  stop() { this.state = 'idle'; this.want = 0; this.target = null; }
  update(dt) {
    const v = this.vehicle;
    if (!v || !v.alive || v.mode !== 'kinematic') return;
    const pos = v.position;
    if ((this.state === 'follow' || this.state === 'chase') && this.target) {
      const t = this.target.position || this.target;
      this.repath -= dt;
      if (this.repath <= 0) { this.repath = 1.5; this._route(t); }
      const d = Math.hypot(t.x - pos.x, t.z - pos.z);
      if (d < 30) { this.path = [{ x: t.x, z: t.z }]; this.i = 0; }
      this._speedTo(d < this.keep ? 0 : this.want, dt);
    } else this._speedTo(this.state === 'idle' ? 0 : this.want, dt);
    let yaw = v.yaw;
    const p = this.path && this.path[this.i];
    if (p && this.state !== 'idle') {
      const dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
      const last = this.i >= this.path.length - 1;
      if (d > 0.5) { const want = Math.atan2(dx, dz); let da = want - yaw; da = Math.atan2(Math.sin(da), Math.cos(da)); yaw += Math.max(-2.2 * dt, Math.min(2.2 * dt, da)); if (Math.abs(da) > 0.7) this.speed = Math.min(this.speed, 9); }
      if (d < (last ? (this.state === 'goto' ? this.radius : 5) : 7)) {
        if (!last) this.i++;
        else if (this.state === 'goto') { this.state = 'idle'; this.arrived = true; const f = this.onArrive; this.onArrive = null; if (f) f(this); }
        else if (this.state === 'race') {
          const idx = this.ci; if (this.onCheckpoint) this.onCheckpoint(idx);
          this.ci++;
          if (this.ci >= this.cps.length) { if (this.loop) this.ci = 0; else { this.state = 'idle'; this.arrived = true; if (this.onFinish) this.onFinish(this); } }
          if (this.state === 'race') this._route(this.cps[this.ci]);
        }
      }
    }
    v.setKinematic(pos.x, pos.z, yaw, this.speed);
  }
  _speedTo(s, dt) { this.speed += Math.max(-9 * dt, Math.min(5 * dt, s - this.speed)); }
}

export function createActors(game) {
  const npcs = [], drivers = new Map();
  return {
    npc(opts) {
      if (real(game.npcs)) return game.npcs.spawn(opts) || null;
      if (!real(game.characters)) return null;
      const n = new SimpleNpc(game, opts);
      if (!n.character) return null;
      npcs.push(n);
      return n;
    },
    /** Called by the mission context when a character dies (stand-in npcs only). */
    died(character) { for (const n of npcs) if (n.character === character && n.onDeath) { try { n.onDeath(n); } catch (e) { /* script error */ } } },
    driver(vehicle) {
      if (!vehicle) return null;
      if (real(game.aiDrivers)) return game.aiDrivers.attach(vehicle) || null;
      let d = drivers.get(vehicle);
      if (!d) { d = new RailDriver(game, vehicle); drivers.set(vehicle, d); }
      return d;
    },
    releaseDriver(vehicle) {
      if (real(game.aiDrivers)) { try { game.aiDrivers.detach(vehicle); } catch (e) { /* not attached */ } }
      drivers.delete(vehicle);
    },
    update(dt) {
      for (let i = 0; i < npcs.length; i++) npcs[i].update(dt);
      for (const d of drivers.values()) d.update(dt);
    },
    dispose() { for (const n of npcs) n.remove(); npcs.length = 0; drivers.clear(); },
  };
}
