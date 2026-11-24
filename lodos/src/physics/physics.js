// Physics world wrapper around cannon-es. See ARCHITECTURE.md ("physics").
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { GROUPS, GRAVITY } from '../core/config.js';

const G = GROUPS;
/** Default collision masks per group. */
export const MASKS = Object.freeze({
  STATIC: G.VEHICLE | G.CHARACTER | G.PROP | G.DEBRIS,
  VEHICLE: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP,
  CHARACTER: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP,
  PROP: G.STATIC | G.VEHICLE | G.CHARACTER | G.PROP,
  DEBRIS: G.STATIC,
  SENSOR: G.VEHICLE | G.CHARACTER,
});

export function createPhysics(game) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -GRAVITY, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  // SAPBroadphase.aabbQuery in cannon-es 0.20 misses bodies (ray casts would skip them). Replacement: static bodies
  // live in a uniform 32 m grid (rebuilt lazily when statics are added/removed), others are scanned linearly.
  const CELL = 32;
  const grid = new Map();
  const bigStatics = [];
  const movers = [];
  let gridDirty = true, stamp = 0;
  const key = (ix, iz) => ix * 73856093 ^ iz * 19349663;
  function rebuildGrid() {
    grid.clear(); bigStatics.length = 0; movers.length = 0;
    for (const b of world.bodies) {
      if (b.type !== CANNON.Body.STATIC) { movers.push(b); continue; }
      b.updateAABB();
      const lo = b.aabb.lowerBound, hi = b.aabb.upperBound;
      const x0 = Math.floor(lo.x / CELL), x1 = Math.floor(hi.x / CELL), z0 = Math.floor(lo.z / CELL), z1 = Math.floor(hi.z / CELL);
      if (!isFinite(x0) || !isFinite(x1) || (x1 - x0 + 1) * (z1 - z0 + 1) > 64) { bigStatics.push(b); continue; }
      for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
        const k = key(ix, iz); let a = grid.get(k); if (!a) { a = []; grid.set(k, a); } a.push(b);
      }
    }
    gridDirty = false;
  }
  world.addEventListener('addBody', () => { gridDirty = true; });
  world.addEventListener('removeBody', () => { gridDirty = true; });
  world.broadphase.aabbQuery = function (w, aabb, result = []) {
    if (gridDirty) rebuildGrid();
    stamp++;
    for (let i = 0; i < movers.length; i++) {
      const b = movers[i];
      if (b.aabbNeedsUpdate) b.updateAABB();
      if (b.aabb.overlaps(aabb)) result.push(b);
    }
    for (let i = 0; i < bigStatics.length; i++) { const b = bigStatics[i]; if (b.aabb.overlaps(aabb)) result.push(b); }
    const lo = aabb.lowerBound, hi = aabb.upperBound;
    const x0 = Math.floor(lo.x / CELL), x1 = Math.floor(hi.x / CELL), z0 = Math.floor(lo.z / CELL), z1 = Math.floor(hi.z / CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 400) { // huge query (long ray): fall back to a scan of the grid lists
      for (const a of grid.values()) for (const b of a) if (b._q !== stamp && b.aabb.overlaps(aabb)) { b._q = stamp; result.push(b); }
      return result;
    }
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const a = grid.get(key(ix, iz)); if (!a) continue;
      for (let i = 0; i < a.length; i++) { const b = a[i]; if (b._q !== stamp && b.aabb.overlaps(aabb)) { b._q = stamp; result.push(b); } }
    }
    return result;
  };

  world.allowSleep = true;
  world.solver.iterations = 8;
  world.solver.tolerance = 0.002;
  world.defaultContactMaterial.friction = 0.4;
  world.defaultContactMaterial.restitution = 0.05;

  const materials = {
    ground: new CANNON.Material('ground'),
    vehicle: new CANNON.Material('vehicle'),
    character: new CANNON.Material('character'),
    prop: new CANNON.Material('prop'),
  };
  const cm = (a, b, friction, restitution, extra) => world.addContactMaterial(new CANNON.ContactMaterial(a, b, { friction, restitution, ...extra }));
  cm(materials.vehicle, materials.ground, 0.22, 0.08);
  cm(materials.vehicle, materials.vehicle, 0.18, 0.15);
  cm(materials.vehicle, materials.prop, 0.25, 0.1);
  cm(materials.vehicle, materials.character, 0.05, 0.0);
  cm(materials.character, materials.ground, 0.0, 0.0);
  cm(materials.character, materials.character, 0.0, 0.0);
  cm(materials.character, materials.prop, 0.05, 0.0);
  cm(materials.prop, materials.ground, 0.55, 0.15);
  cm(materials.prop, materials.prop, 0.45, 0.1);

  const _from = new CANNON.Vec3(), _to = new CANNON.Vec3();
  const _result = new CANNON.RaycastResult();
  const _rayOpts = { collisionFilterMask: G.ALL, collisionFilterGroup: G.ALL, skipBackfaces: true };
  const _hit = { point: new THREE.Vector3(), normal: new THREE.Vector3(), distance: 0, body: null, entity: null };
  const _query = [];
  const _yAxis = new CANNON.Vec3(0, 1, 0);
  const _saved = [];

  function tag(body, entity) {
    if (!body.userData) body.userData = {};
    if (entity !== undefined) body.userData.entity = entity;
    return body;
  }

  const physics = {
    name: 'physics',
    CANNON, world, materials, groups: G, masks: MASKS,
    gravity: GRAVITY,

    addBody(body, opts) {
      tag(body, opts && opts.entity);
      body.aabbNeedsUpdate = true; // cannon computes the AABB in the constructor, before the body is positioned
      world.addBody(body);
      return body;
    },
    removeBody(body) {
      if (body && body.world === world) world.removeBody(body);
    },
    entityOf(body) { return (body && body.userData && body.userData.entity) || null; },

    /** "Infinite" ground at height y. Implemented as a huge static box: cannon-es plane ray casts miss on half the world. */
    addGroundPlane(y = 0) {
      return physics.addStaticBox({ position: [0, y - 50, 0], halfExtents: [20000, 50, 20000] });
    },

    /** @param {{position:number[], halfExtents:number[], yaw?:number, quaternion?:{x,y,z,w}, entity?:any, group?:number, mask?:number, material?:any}} o */
    addStaticBox(o) {
      const he = o.halfExtents;
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.STATIC, material: o.material || materials.ground, shape: new CANNON.Box(new CANNON.Vec3(he[0], he[1], he[2])) });
      body.position.set(o.position[0], o.position[1], o.position[2]);
      if (o.quaternion) body.quaternion.set(o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w);
      else if (o.yaw) body.quaternion.setFromAxisAngle(_yAxis, o.yaw);
      body.collisionFilterGroup = o.group || G.STATIC;
      body.collisionFilterMask = o.mask || MASKS.STATIC;
      return physics.addBody(body, { entity: o.entity });
    },

    /** Vertical (Y-axis) static cylinder. */
    addStaticCylinder(o) {
      const body = new CANNON.Body({ mass: 0, type: CANNON.Body.STATIC, material: o.material || materials.ground, shape: new CANNON.Cylinder(o.radius, o.radius, o.height, 8) });
      body.position.set(o.position[0], o.position[1], o.position[2]);
      body.collisionFilterGroup = o.group || G.STATIC;
      body.collisionFilterMask = o.mask || MASKS.STATIC;
      return physics.addBody(body, { entity: o.entity });
    },

    /**
     * Closest hit between two points. The returned object is reused — copy what you keep.
     * @param {{x,y,z}} from @param {{x,y,z}} to
     * @param {{mask?:number, ignoreBody?:any, ignoreBodies?:any[]}} [opts]
     */
    raycast(from, to, opts) {
      _from.set(from.x, from.y, from.z); _to.set(to.x, to.y, to.z);
      _rayOpts.collisionFilterMask = (opts && opts.mask) || G.ALL;
      _saved.length = 0;
      if (opts) {
        if (opts.ignoreBody) { _saved.push(opts.ignoreBody, opts.ignoreBody.collisionFilterGroup); opts.ignoreBody.collisionFilterGroup = 0; }
        if (opts.ignoreBodies) for (const b of opts.ignoreBodies) { if (b) { _saved.push(b, b.collisionFilterGroup); b.collisionFilterGroup = 0; } }
      }
      _result.reset();
      let ok = false;
      try { ok = world.raycastClosest(_from, _to, _rayOpts, _result); } finally {
        for (let i = _saved.length - 2; i >= 0; i -= 2) _saved[i].collisionFilterGroup = _saved[i + 1];
      }
      if (!ok || !_result.hasHit) return null;
      _hit.point.set(_result.hitPointWorld.x, _result.hitPointWorld.y, _result.hitPointWorld.z);
      _hit.normal.set(_result.hitNormalWorld.x, _result.hitNormalWorld.y, _result.hitNormalWorld.z);
      _hit.distance = _result.distance;
      _hit.body = _result.body;
      _hit.entity = physics.entityOf(_result.body);
      return _hit;
    },

    /** Bodies whose centre is within `radius` (+ their bounding radius). Returned array is reused. */
    queryRadius(position, radius, mask = G.ALL) {
      _query.length = 0;
      const bodies = world.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (!(b.collisionFilterGroup & mask)) continue;
        const dx = b.position.x - position.x, dy = b.position.y - position.y, dz = b.position.z - position.z;
        const r = radius + (b.boundingRadius < 1e5 ? b.boundingRadius : 0);
        if (dx * dx + dy * dy + dz * dz <= r * r) _query.push(b);
      }
      return _query;
    },

    /**
     * First-contact callback. fn({ other, otherEntity, speed, point, normal }) — the info object is reused.
     * speed = relative impact speed along the contact normal (m/s, >= 0); normal points away from `body`.
     */
    onCollide(body, fn) {
      const info = { other: null, otherEntity: null, speed: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
      const handler = (e) => {
        const c = e.contact;
        info.other = e.body;
        info.otherEntity = physics.entityOf(e.body);
        info.speed = Math.abs(c.getImpactVelocityAlongNormal());
        const self = c.bi === body;
        const p = self ? c.bi.position : c.bj.position, r = self ? c.ri : c.rj;
        info.point.set(p.x + r.x, p.y + r.y, p.z + r.z);
        info.normal.set(c.ni.x, c.ni.y, c.ni.z);
        if (!self) info.normal.negate();
        try { fn(info); } catch (err) { game._report('physics', 'onCollide', err); }
      };
      body.addEventListener('collide', handler);
      return () => body.removeEventListener('collide', handler);
    },

    /** Teleport a body: sets pose (and interpolation state), zeroes velocities, wakes it up. */
    setPose(body, x, y, z, quat, keepVelocity = false) {
      body.position.set(x, y, z); body.previousPosition.set(x, y, z); body.interpolatedPosition.set(x, y, z);
      if (quat) { body.quaternion.set(quat.x, quat.y, quat.z, quat.w); body.previousQuaternion.copy(body.quaternion); body.interpolatedQuaternion.copy(body.quaternion); }
      if (!keepVelocity) { body.velocity.set(0, 0, 0); body.angularVelocity.set(0, 0, 0); }
      body.aabbNeedsUpdate = true;
      body.wakeUp();
    },

    stepFixed(h) { world.step(h); },

    interpolate(alpha) {
      const bodies = world.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.type === CANNON.Body.STATIC) continue;
        if (b.sleepState === CANNON.Body.SLEEPING) {
          b.interpolatedPosition.copy(b.position); b.interpolatedQuaternion.copy(b.quaternion);
          continue;
        }
        b.previousPosition.lerp(b.position, alpha, b.interpolatedPosition);
        b.previousQuaternion.slerp(b.quaternion, alpha, b.interpolatedQuaternion);
      }
    },
  };
  return physics;
}
