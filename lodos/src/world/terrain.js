// terrain — the ground of İstanbul: blended district ground, stone quay walls / the Moda beach / the Kız Kulesi islet
// from the coast model, asphalt / cobble roads with junction fills, lane markings, zebra crossings, raised sidewalks
// (y = 0.15) with kerbs, medians, the roundabout, plazas / courtyards / lots / parks, the seaside promenades, the low
// bridges + piers, the elevated Boğaz Köprüsü deck and ramps (terrainBridge.js), tunnel portals, the mountain
// backdrop, and every matching static collider. Everything is merged into ~200 m chunks that share ONE material
// (terrainMaterial.js: photographic PBR texture arrays from game.assets, procedural fallback, wet-road shader).
// Helpers: terrainMaterial.js (material), terrainBuild.js (mesh builder / colliders), terrainRoads.js, terrainLand.js, terrainBridge.js.
//
// INTERFACE: createTerrain(game, data) → { init(): Promise, update(dt), dispose() }      (data = createWorldData())
// Beyond the contract
//   terrain.group                 THREE.Group holding the chunk meshes
//   terrain.stats                 { chunks, triangles, bodies, initMs, photographic, textureSize }
//   terrain.surfaceY(x, z)        height of the visible / collidable surface: layout.heightAt, +0.15 on road-side sidewalks
//   terrain.SIDEWALK_Y            0.15
//   terrain.chunks                [{ mesh, cx, cy, cz, radius, backdrop, farCount }] (read-only; farCount = index entries
//                                 without the lane markings, see terrainBuild.js). While game.lod.manages('terrain') the
//                                 lod system (core/lod.js) drives chunk visibility / marking LOD / HLOD instead of update().
import * as THREE from 'three';
import { createTerrainMaterial } from './terrainMaterial.js';
import { createBuilder, createColliders } from './terrainBuild.js';
import { buildRoads, SIDEWALK_Y } from './terrainRoads.js';
import { buildLand } from './terrainLand.js';
import { buildBridge } from './terrainBridge.js';

const CHUNK = 200;

export function createTerrain(game, data) {
  const layout = data.layout;
  const group = new THREE.Group(); group.name = 'terrain';
  let chunks = [], bodies = [], mat = null;
  const terrain = {
    group, SIDEWALK_Y,
    get chunks() { return chunks; },
    stats: { chunks: 0, triangles: 0, bodies: 0, initMs: 0, photographic: false, textureSize: 0 },

    async init() {
      const t0 = performance.now();
      const pending = createTerrainMaterial(game);
      const b = createBuilder(CHUNK), col = createColliders();
      buildRoads(layout, b, col);
      buildLand(layout, b, col, { promenadeY: SIDEWALK_Y });
      buildBridge(layout, b, col);
      const tGeo = performance.now() - t0;
      mat = await pending;
      const triangles = b.triangles;
      chunks = b.build((key) => (/^hill/.test(key) ? mat.backdrop : mat.material));
      for (const c of chunks) { c.backdrop = /hill|seabed/.test(c.mesh.name); group.add(c.mesh); }
      game.scene.add(group);

      const physics = game.physics;
      if (physics && !physics.isStub) {
        bodies.push(physics.addGroundPlane(layout.coast.seaBed));
        const m = new THREE.Matrix4(), q = new THREE.Quaternion();
        for (const d of col.list()) {
          const o = { position: [d.x, d.y, d.z], halfExtents: [d.hx, d.hy, d.hz], yaw: d.yaw || 0 };
          if (d.basis) {
            m.makeBasis(new THREE.Vector3(...d.basis[0]), new THREE.Vector3(...d.basis[1]), new THREE.Vector3(...d.basis[2]));
            q.setFromRotationMatrix(m); o.quaternion = { x: q.x, y: q.y, z: q.z, w: q.w };
          }
          bodies.push(physics.addStaticBox(o));
        }
      }
      Object.assign(terrain.stats, {
        chunks: chunks.length, triangles, bodies: bodies.length, photographic: mat.photographic, textureSize: mat.textureSize,
        geometryMs: Math.round(tGeo), initMs: Math.round(performance.now() - t0),
      });
      terrain.update();
    },

    /** Chunk visibility by game.quality.drawDistance (every frame: ~100 distance tests; frustum culling is three's). */
    update() {
      const lod = game.lod;
      if (lod && !lod.isStub && typeof lod.manages === 'function' && lod.manages('terrain')) return;
      const cam = game.camera.position, far = ((game.quality && game.quality.drawDistance) || 480) + 10;   // sky fog is opaque at drawDistance
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (c.backdrop) continue;
        const dx = c.cx - cam.x, dy = c.cy - cam.y, dz = c.cz - cam.z, r = far + c.radius;
        c.mesh.visible = dx * dx + dy * dy + dz * dz < r * r;
      }
    },

    surfaceY(x, z) {
      const h = layout.heightAt(x, z);
      if (h < 0 || layout.surfaceAt(x, z) !== 'sidewalk' || layout.isRoad(x, z)) return h;
      const e = data.nav && data.nav.nearestRoad ? data.nav.nearestRoad(x, z, 16) : null;
      return e && e.edge.sidewalk > 0 && e.dist <= e.edge.width * 0.5 + e.edge.sidewalk + 0.05 ? SIDEWALK_Y : h;
    },

    dispose() {
      for (const c of chunks) { group.remove(c.mesh); c.mesh.geometry.dispose(); }
      chunks = [];
      if (group.parent) group.parent.remove(group);
      const physics = game.physics;
      if (physics && !physics.isStub) for (const body of bodies) physics.removeBody(body);
      bodies = [];
      if (mat) { mat.dispose(); mat = null; }
    },
  };
  return terrain;
}
