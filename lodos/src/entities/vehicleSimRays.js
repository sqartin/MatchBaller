// Allocation-free wheel ray caster for the vehicle simulation.
// Semantics match physics.raycast (closest front-face hit against STATIC | PROP | VEHICLE, own body ignored) but the
// candidate scan is done once per vehicle for all four wheels (and cached for a few steps), and planes / boxes —
// which is what the whole city is made of — are intersected analytically. Other shapes fall back to CANNON.Ray.
//
// API
//   new WheelRaycaster(physics)
//   gather(out, cx, cy, cz, radius, down, self)     fill `out` with candidate bodies around a sphere extended downwards
//   cast(bodies, ox, oy, oz, dx, dy, dz, len) → distance | -1     (dx,dy,dz) must be unit length
//       after a hit: hitNX/hitNY/hitNZ (world normal), hitBody
//   castV(bodies, a) → bool    the same with a = Float64Array [ox, oy, oz, dx, dy, dz, len]; distance in hitD (−1 = miss).
//       Allocation-free also where the call is not inlined (8 double arguments + a double result were 9 boxed numbers
//       per wheel ray — most of VehicleSim.step's garbage).
import * as CANNON from 'cannon-es';

const BOX = CANNON.Shape.types.BOX;
const PLANE = CANNON.Shape.types.PLANE;
const STATIC = CANNON.Body.STATIC;

export class WheelRaycaster {
  constructor(physics) {
    this.world = physics.world;
    const G = physics.groups;
    this.mask = G.STATIC | G.PROP | G.VEHICLE;
    this.hitNX = 0.5; this.hitNY = 1.5; this.hitNZ = 0.5; this.hitD = -1.5;     // (double fields from the start)
    this.hitNX = 0; this.hitNY = 1; this.hitNZ = 0; this.hitD = -1;
    this.hitBody = null;
    this._fresh = new WeakSet();
    this._ray = new CANNON.Ray();
    this._ray.mode = CANNON.Ray.CLOSEST;
    this._ray.skipBackfaces = true;
    this._ray.collisionFilterGroup = -1;
    this._ray.collisionFilterMask = this.mask;
    this._res = new CANNON.RaycastResult();
    this._ray.result = this._res;
    this._aabb = new CANNON.AABB();
    this._tmp = [];
    this._a7 = new Float64Array(7);
  }

  /** Candidate bodies whose AABB touches the query volume (sphere of `radius` around c, extended `down` metres below). */
  gather(out, cx, cy, cz, radius, down, self) {
    const minX = cx - radius, maxX = cx + radius, minY = cy - radius - down, maxY = cy + radius, minZ = cz - radius, maxZ = cz + radius;
    const mask = this.mask, fresh = this._fresh;
    let bodies = this.world.bodies;
    // perf (wave 3): physics/physics.js keeps the statics in a grid and answers AABB queries from it (+ movers + the
    // unbounded statics), so the candidates come from a few grid cells instead of a walk over every body in the world
    const bp = this.world.broadphase;
    if (bp && bp._lodosGrid === true) {
      const q = this._aabb.lowerBound, u = this._aabb.upperBound;
      q.x = minX; q.y = minY; q.z = minZ; u.x = maxX; u.y = maxY; u.z = maxZ;
      const tmp = this._tmp; tmp.length = 0;
      bp.aabbQuery(this.world, this._aabb, tmp);
      bodies = tmp;
    }
    out.length = 0;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b === self || !(b.collisionFilterGroup & mask) || !b.collisionResponse) continue;
      if (b.type === STATIC) {
        // cannon-es computes a body's AABB in its constructor (at the origin) and never refreshes it for static
        // bodies that are positioned afterwards — make sure it is right once, statics do not move
        if (!fresh.has(b)) { fresh.add(b); b.updateAABB(); }
      } else if (b.aabbNeedsUpdate) b.updateAABB();
      const lo = b.aabb.lowerBound, up = b.aabb.upperBound;
      if (maxX < lo.x || minX > up.x || maxY < lo.y || minY > up.y || maxZ < lo.z || minZ > up.z) continue;
      out.push(b);
    }
    return out;
  }

  cast(bodies, ox, oy, oz, dx, dy, dz, len) {
    const a = this._a7;
    a[0] = ox; a[1] = oy; a[2] = oz; a[3] = dx; a[4] = dy; a[5] = dz; a[6] = len;
    this.castV(bodies, a);
    return this.hitD;
  }

  castV(bodies, a) {
    const ox = a[0], oy = a[1], oz = a[2], dx = a[3], dy = a[4], dz = a[5], len = a[6];
    let best = len, found = false;
    const ex = ox + dx * len, ey = oy + dy * len, ez = oz + dz * len;
    const minX = ox < ex ? ox : ex, maxX = ox < ex ? ex : ox;
    const minY = oy < ey ? oy : ey, maxY = oy < ey ? ey : oy;
    const minZ = oz < ez ? oz : ez, maxZ = oz < ez ? ez : oz;
    const world = this.world;
    for (let bi = 0; bi < bodies.length; bi++) {
      const body = bodies[bi];
      if (body.world !== world) continue;                    // removed since the last gather
      if (body.type === STATIC) {
        const lo = body.aabb.lowerBound, up = body.aabb.upperBound;
        if (maxX < lo.x || minX > up.x || maxY < lo.y || minY > up.y || maxZ < lo.z || minZ > up.z) continue;
      } else {
        const p = body.position, r = body.boundingRadius + len;
        const ddx = p.x - ox, ddy = p.y - oy, ddz = p.z - oz;
        if (ddx * ddx + ddy * ddy + ddz * ddz > r * r) continue;
      }
      const shapes = body.shapes;
      let simple = true;
      for (let s = 0; s < shapes.length; s++) { const t = shapes[s].type; if (t !== BOX && t !== PLANE) { simple = false; break; } }
      if (!simple) {
        // generic fallback (cylinders, spheres, convex props)
        const ray = this._ray, res = this._res;
        ray.from.set(ox, oy, oz); ray.to.set(ex, ey, ez); ray.direction.set(dx, dy, dz);
        res.reset();
        ray.intersectBody(body);
        if (res.hasHit && res.distance < best) {
          best = res.distance; found = true;
          this.hitNX = res.hitNormalWorld.x; this.hitNY = res.hitNormalWorld.y; this.hitNZ = res.hitNormalWorld.z;
          this.hitBody = body;
        }
        continue;
      }
      const bq = body.quaternion, bp = body.position;
      for (let s = 0; s < shapes.length; s++) {
        const shape = shapes[s];
        if (!shape.collisionResponse) continue;
        // shape orientation = body ∘ shape, shape centre = body + body·offset
        const so = body.shapeOrientations[s], sp = body.shapeOffsets[s];
        let qx = bq.x, qy = bq.y, qz = bq.z, qw = bq.w;
        let cx = bp.x, cy = bp.y, cz = bp.z;
        if (sp.x !== 0 || sp.y !== 0 || sp.z !== 0) {
          const ix = qw * sp.x + qy * sp.z - qz * sp.y, iy = qw * sp.y + qz * sp.x - qx * sp.z;
          const iz = qw * sp.z + qx * sp.y - qy * sp.x, iw = -qx * sp.x - qy * sp.y - qz * sp.z;
          cx += ix * qw - iw * qx - iy * qz + iz * qy;
          cy += iy * qw - iw * qy - iz * qx + ix * qz;
          cz += iz * qw - iw * qz - ix * qy + iy * qx;
        }
        if (so.w !== 1) {
          const ax = qx, ay = qy, az = qz, aw = qw;
          qx = aw * so.x + ax * so.w + ay * so.z - az * so.y;
          qy = aw * so.y - ax * so.z + ay * so.w + az * so.x;
          qz = aw * so.z + ax * so.y - ay * so.x + az * so.w;
          qw = aw * so.w - ax * so.x - ay * so.y - az * so.z;
        }
        if (shape.type === PLANE) {
          // plane normal = q · (0, 0, 1)
          const nx = 2 * (qx * qz + qw * qy), ny = 2 * (qy * qz - qw * qx), nz = 1 - 2 * (qx * qx + qy * qy);
          const denom = nx * dx + ny * dy + nz * dz;
          if (denom > -1e-6) continue;                       // parallel or leaving through the back
          const t = -(nx * (ox - cx) + ny * (oy - cy) + nz * (oz - cz)) / denom;
          if (t < 0 || t >= best) continue;
          best = t; found = true;
          this.hitNX = nx; this.hitNY = ny; this.hitNZ = nz; this.hitBody = body;
          continue;
        }
        // box: slab test in the shape frame (rotate by the conjugate quaternion)
        const rx = ox - cx, ry = oy - cy, rz = oz - cz;
        let lx, ly, lz, ldx, ldy, ldz;
        if (qw === 1) { lx = rx; ly = ry; lz = rz; ldx = dx; ldy = dy; ldz = dz; } else {
          let ix = qw * rx - qy * rz + qz * ry, iy = qw * ry - qz * rx + qx * rz;
          let iz = qw * rz - qx * ry + qy * rx, iw = qx * rx + qy * ry + qz * rz;
          lx = ix * qw + iw * qx + iy * qz - iz * qy;
          ly = iy * qw + iw * qy + iz * qx - ix * qz;
          lz = iz * qw + iw * qz + ix * qy - iy * qx;
          ix = qw * dx - qy * dz + qz * dy; iy = qw * dy - qz * dx + qx * dz;
          iz = qw * dz - qx * dy + qy * dx; iw = qx * dx + qy * dy + qz * dz;
          ldx = ix * qw + iw * qx + iy * qz - iz * qy;
          ldy = iy * qw + iw * qy + iz * qx - ix * qz;
          ldz = iz * qw + iw * qz + ix * qy - iy * qx;
        }
        const he = shape.halfExtents;
        let tmin = -Infinity, tmax = Infinity, axis = -1, sgn = 0;
        // X slab
        if (ldx > 1e-9 || ldx < -1e-9) {
          let t1 = (-he.x - lx) / ldx, t2 = (he.x - lx) / ldx, sg = -1;
          if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
          if (t1 > tmin) { tmin = t1; axis = 0; sgn = sg; }
          if (t2 < tmax) tmax = t2;
        } else if (lx < -he.x || lx > he.x) continue;
        // Y slab
        if (ldy > 1e-9 || ldy < -1e-9) {
          let t1 = (-he.y - ly) / ldy, t2 = (he.y - ly) / ldy, sg = -1;
          if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
          if (t1 > tmin) { tmin = t1; axis = 1; sgn = sg; }
          if (t2 < tmax) tmax = t2;
        } else if (ly < -he.y || ly > he.y) continue;
        // Z slab
        if (ldz > 1e-9 || ldz < -1e-9) {
          let t1 = (-he.z - lz) / ldz, t2 = (he.z - lz) / ldz, sg = -1;
          if (t1 > t2) { const t = t1; t1 = t2; t2 = t; sg = 1; }
          if (t1 > tmin) { tmin = t1; axis = 2; sgn = sg; }
          if (t2 < tmax) tmax = t2;
        } else if (lz < -he.z || lz > he.z) continue;
        if (tmin > tmax || tmin < 0 || tmin >= best || axis < 0) continue;   // miss, origin inside, or farther
        best = tmin; found = true;
        // world normal = q · (±axis)
        if (axis === 0) { this.hitNX = sgn * (1 - 2 * (qy * qy + qz * qz)); this.hitNY = sgn * 2 * (qx * qy + qw * qz); this.hitNZ = sgn * 2 * (qx * qz - qw * qy); }
        else if (axis === 1) { this.hitNX = sgn * 2 * (qx * qy - qw * qz); this.hitNY = sgn * (1 - 2 * (qx * qx + qz * qz)); this.hitNZ = sgn * 2 * (qy * qz + qw * qx); }
        else { this.hitNX = sgn * 2 * (qx * qz + qw * qy); this.hitNY = sgn * 2 * (qy * qz - qw * qx); this.hitNZ = sgn * (1 - 2 * (qx * qx + qy * qy)); }
        this.hitBody = body;
      }
    }
    this.hitD = found ? best : -1;
    return found;
  }
}
