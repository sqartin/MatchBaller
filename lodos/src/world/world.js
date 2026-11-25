// The city: data facade (worldData.js) + four visual/collider builders. See ARCHITECTURE.md ("world").
//   terrain   ground, roads, sidewalks, beach, quays, bridge, boundary + their colliders
//   buildings facades, roofs, night windows, colliders
//   props     street furniture, vegetation, traffic lights, knockable props
//   landmarks lighthouse, clock tower, cranes, ferris wheel, boats, containers ...
//   streaming (world.streaming, streaming.js): terrain chunk meshes, building near / mid chunks and every static collider
//             are built only near the player / camera (time-sliced); world.streaming.ready(x, z) → Promise for teleports.
//             init() builds the start area only (camera, safehouse, ferry pier); the rest streams in while playing.
import { createWorldData } from './worldData.js';
import { createTerrain } from './terrain.js';
import { createBuildings } from './buildings.js';
import { createProps } from './props.js';
import { createLandmarks } from './landmarks.js';
import { createStreaming } from './streaming.js';

export function createWorld(game) {
  const data = createWorldData();
  const { layout, nav } = data;
  const parts = [];
  const _amb = { sea: 0, city: 0.5, park: 0 };
  const _spawn = { x: 0, z: 0, yaw: 0 };
  const world = {
    name: 'world',
    data, layout, nav,
    size: data.size,
    pois: layout.pois,
    seaLevel: -0.5,
    streaming: null,
    async init() {
      world.streaming = createStreaming(game, world);
      for (const [name, make] of [['terrain', createTerrain], ['buildings', createBuildings], ['props', createProps], ['landmarks', createLandmarks]]) {
        try {
          const part = make(game, data);
          world[name] = part;
          if (part && part.init) await part.init();
          if (name === 'terrain' && part && typeof part.surfaceY === 'function') { layout.surfaceY = (x, z) => part.surfaceY(x, z); world.surfaceY = layout.surfaceY; }
          if (part) parts.push(part);
        } catch (err) { game._report('world.' + name, 'init', err); }
        await new Promise((r) => setTimeout(r, 0));
      }
      try {
        const pts = [{ x: game.camera.position.x, z: game.camera.position.z }];
        for (const n of ['safehouse', 'ferry_pier']) { const p = layout.poi(n); if (p) pts.push({ x: p.x, z: p.z }); }
        world.streaming.preload(pts, 260);
      } catch (err) { game._report('world.streaming', 'preload', err); }
      if (game.sky && !game.sky.isStub && game.sky.rebakeShore) game.sky.rebakeShore();
    },
    frameUpdate() { if (world.streaming) world.streaming.frame(); },
    fixedUpdate() { if (world.streaming) world.streaming.guard(); },
    update(dt) {
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.update) { try { p.update(dt); } catch (err) { game._report('world.part' + i, 'update', err); } }
      }
    },
    heightAt: data.heightAt, isWater: data.isWater,
    groundAt: data.groundAt || data.heightAt, isSea: data.isSea || data.isWater, waterDepthAt: data.waterDepthAt,
    surfaceAt: data.surfaceAt, isRoad: data.isRoad, districtAt: data.districtAt,
    poi(name) { return layout.poi(name) || null; },
    getMinimapData: data.getMinimapData,
    /** { sea, city, park } 0..1 around a position (reused object). */
    ambientAt(pos) {
      const x = pos.x, z = pos.z;
      let sea = 0;
      for (let i = 0; i < 4; i++) {
        const d = 30 + i * 45;
        if (layout.isWater(x - d, z) || layout.isWater(x, z + d) || layout.isWater(x, z - d) || layout.isWater(x + d, z)) { sea = 1 - i * 0.25; break; }
      }
      const s = layout.surfaceAt(x, z);
      _amb.sea = sea;
      _amb.park = s === 'grass' ? 0.8 : 0.1;
      _amb.city = Math.max(0.15, 0.8 - sea * 0.4 - _amb.park * 0.4);
      return _amb;
    },
    /** A free spot near `near`: on a lane (kind 'car') or a sidewalk (kind 'foot'). Reused result. */
    findSpawn(near, opts = {}) {
      const kind = opts.kind || 'foot', min = opts.min || 0, max = opts.max || 80;
      const p = kind === 'car' ? nav.randomLanePoint(near, min, max, game.rng) : nav.randomSidewalkPoint(near, min, max, game.rng);
      if (!p) {
        const r = nav.nearestRoad(near.x, near.z, 2000);
        if (!r) return null;
        _spawn.x = r.x; _spawn.z = r.z; _spawn.yaw = r.yaw; return _spawn;
      }
      _spawn.x = p.x; _spawn.z = p.z; _spawn.yaw = p.yaw || 0;
      return _spawn;
    },
    dispose() { if (world.streaming) world.streaming.dispose(); for (const p of parts) if (p.dispose) p.dispose(); parts.length = 0; },
  };
  return world;
}
