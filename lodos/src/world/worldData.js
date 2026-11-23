// Pure-data facade over the generated city (layout + nav). No meshes. Cached per seed.
// Used by world.js and directly by the city builders' harness entries.
import { generateLayout } from './layout.js';
import { createNav } from './nav.js';
import { WORLD_SEED } from '../core/config.js';

let cache = null;
export function createWorldData(seed = WORLD_SEED) {
  if (cache && cache.seed === seed) return cache;
  const layout = generateLayout(seed);
  const nav = createNav(layout);
  const b = layout.bounds;
  cache = {
    seed, layout, nav,
    size: { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ },
    pois: layout.pois,
    heightAt: (x, z) => layout.heightAt(x, z),
    isWater: (x, z) => layout.isWater(x, z),
    waterDepthAt: (x, z) => layout.waterDepthAt(x, z),
    surfaceAt: (x, z) => layout.surfaceAt(x, z),
    isRoad: (x, z) => layout.isRoad(x, z),
    districtAt: (x, z) => layout.districtAt(x, z),
    poi: (name) => layout.poi(name),
    getMinimapData: () => layout.getMinimapData(),
  };
  return cache;
}
