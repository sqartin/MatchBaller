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
// Streaming (wave 3, streaming.js): the chunk meshes always exist (CPU arrays kept) but are only in the scene — and on the
//   GPU — while within drawDistance + 60 m of the camera / player (dropped beyond + 220 m: geometry.dispose() frees the
//   GPU buffers, the arrays stay for the next stream-in and for the HLOD proxies). Colliders are registered with
//   world.streaming.colliders (built only near the player); the shore gap-filler colliders are even generated lazily.
//   Without world.streaming (stand-alone harnesses) everything is built up front as before.
//   terrain.chunks[i].inScene  true while streamed in
// Belgrad Ormanı (wave 3, terrainOffroad.js): the OFF-ROAD PARKURU relief (layout.relief) is triangulated into the same
//   chunks (no flat ground / land slabs there), its colliders are cannon Heightfields per 64 m chunk (streamed), the
//   forest trails are dirt strips, the muddy stream surface + "OFF-ROAD PARKURU" signs are small extra meshes
//   (own scene group 'offroadDecor', distance-culled in update()). stats.reliefTriangles.
import * as THREE from 'three';
import { createTerrainMaterial } from './terrainMaterial.js';
import { createBuilder, createColliders } from './terrainBuild.js';
import { buildRoads, SIDEWALK_Y } from './terrainRoads.js';
import { buildLand } from './terrainLand.js';
import { buildBridge } from './terrainBridge.js';
import { buildOffroad, buildForestTrails, offroadColliders, makeHeightfieldBody, createOffroadDecor } from './terrainOffroad.js';

const CHUNK = 200;

export function createTerrain(game, data) {
  const layout = data.layout;
  const group = new THREE.Group(); group.name = 'terrain';
  let chunks = [], bodies = [], mat = null, decor = null;
  const streamer = () => { const w = game.world; return w && !w.isStub && w.streaming && w.streaming.addLayer ? w.streaming : null; };
  const terrain = {
    group, SIDEWALK_Y,
    get chunks() { return chunks; },
    stats: { chunks: 0, triangles: 0, bodies: 0, initMs: 0, photographic: false, textureSize: 0 },

    async init() {
      const t0 = performance.now();
      const pending = createTerrainMaterial(game);
      const b = createBuilder(CHUNK), col = createColliders();
      buildRoads(layout, b, col);
      const lazyCols = [];
      buildLand(layout, b, col, { promenadeY: SIDEWALK_Y, lazyCol: (x0, z0, x1, z1, fn) => lazyCols.push([x0, z0, x1, z1, fn]) });
      buildBridge(layout, b, col);
      const reliefTris = buildOffroad(layout, b);
      buildForestTrails(layout, b);
      try {
        decor = createOffroadDecor(game, layout);
        game.scene.add(decor.group);                    // (not in terrain.group: that holds the chunk meshes only)
        for (const d of decor.colliders) col.box(d);
      } catch (err) { decor = null; game._report('terrain', 'offroadDecor', err); }
      const tGeo = performance.now() - t0;
      mat = await pending;
      const triangles = b.triangles;
      chunks = b.build((key) => (/^hill/.test(key) ? mat.backdrop : mat.material));
      const st = streamer();
      const items = [];
      for (const c of chunks) {
        c.backdrop = /hill|seabed/.test(c.mesh.name);
        c.inScene = false;
        if (c.backdrop || !st) { group.add(c.mesh); c.inScene = true; continue; }
        const bb = c.mesh.geometry.boundingBox || (c.mesh.geometry.computeBoundingBox(), c.mesh.geometry.boundingBox);
        items.push({ chunk: c, x0: bb.min.x, z0: bb.min.z, x1: bb.max.x, z1: bb.max.z });
      }
      game.scene.add(group);
      if (st) {
        const dd = () => (game.quality && game.quality.drawDistance) || 480;
        st.addLayer({
          name: 'terrain', items, rIn: () => dd() + 60, rOut: () => dd() + 220, need: 260, prio: 1.5,
          load(it) {
            const c = it.chunk; if (c.inScene) return;
            group.add(c.mesh); c.inScene = true;
            const cul = game.culling; if (cul && !cul.isStub && cul.addStatic) cul.addStatic(c.mesh, { kind: 'terrain' });
          },
          unload(it) {
            const c = it.chunk; if (!c.inScene) return;
            group.remove(c.mesh); c.inScene = false; c.mesh.geometry.dispose();
          },
        });
      }

      const physics = game.physics;
      if (physics && !physics.isStub) {
        bodies.push(physics.addGroundPlane(layout.coast.seaBed));
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
        const reg = st ? st.colliders : null;
        const desc = (d) => {
          const o = { box: [d.hx, d.hy, d.hz], x: d.x, y: d.y, z: d.z, yaw: d.yaw || 0 };
          if (d.basis) {
            m.makeBasis(v0.fromArray(d.basis[0]), v1.fromArray(d.basis[1]), v2.fromArray(d.basis[2]));
            q.setFromRotationMatrix(m); o.quaternion = { x: q.x, y: q.y, z: q.z, w: q.w };
          }
          return o;
        };
        for (const d of col.list()) {
          const o = desc(d);
          if (reg) { reg.add(o); continue; }
          bodies.push(physics.addStaticBox({ position: [o.x, o.y, o.z], halfExtents: o.box, yaw: o.yaw, quaternion: o.quaternion }));
        }
        // the off-road relief: one cannon Heightfield per 64 m chunk (streamed like every other static collider)
        for (const d of offroadColliders(layout)) {
          if (reg) { reg.add(d); continue; }
          bodies.push(makeHeightfieldBody(physics, d));
        }
        for (const L of lazyCols) {
          if (reg) reg.addLazy(L[0], L[1], L[2], L[3], (add) => L[4]({ box: (d) => add(desc(d)) }));
          else L[4]({ box: (d) => { const o = desc(d); bodies.push(physics.addStaticBox({ position: [o.x, o.y, o.z], halfExtents: o.box, yaw: o.yaw, quaternion: o.quaternion })); } });
        }
      }
      Object.assign(terrain.stats, {
        chunks: chunks.length, triangles, reliefTriangles: reliefTris, bodies: bodies.length, colliders: col.list().length, lazyColliderCells: lazyCols.length, photographic: mat.photographic, textureSize: mat.textureSize,
        geometryMs: Math.round(tGeo), initMs: Math.round(performance.now() - t0),
      });
      terrain.update();
    },

    /** Chunk visibility by game.quality.drawDistance (every frame: ~100 distance tests; frustum culling is three's). */
    update() {
      if (decor) decor.update(game.camera.position);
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
      for (const c of chunks) { group.remove(c.mesh); c.inScene = false; c.mesh.geometry.dispose(); }
      chunks = [];
      if (group.parent) group.parent.remove(group);
      const physics = game.physics;
      if (physics && !physics.isStub) for (const body of bodies) physics.removeBody(body);
      bodies = [];
      if (mat) { mat.dispose(); mat = null; }
      if (decor) { decor.dispose(); decor = null; }
    },
  };
  return terrain;
}
