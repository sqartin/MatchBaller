// Pure-data facade over the generated city (layout + nav). No meshes. Cached per seed.
// Beyond the world contract: groundAt(x, z) and isSea(x, z) (see layout.js).
// Used by world.js and directly by the city builders' harness entries.
// Build-time bake (worldBake.js): when the bake of this bundle is loaded (bootWith awaits loadWorldBake), the layout data
// comes from it (layoutFromData: identical data, query functions rebuilt) instead of generateLayout (data.baked = true).
import { generateLayout, layoutFromData } from './layout.js';
import { worldBake } from './worldBake.js';
import { createNav } from './nav.js';
import { WORLD_SEED } from '../core/config.js';

let cache = null;
export function createWorldData(seed = WORLD_SEED) {
  if (cache && cache.seed === seed) return cache;
  let layout = null, baked = false;
  const wb = worldBake();
  if (wb && wb.seed === seed) {
    try { const j = wb.bytes('layout'); if (j) { layout = layoutFromData(new TextDecoder().decode(j)); baked = true; } } catch (e) { layout = null; baked = false; console.warn('[world] baked layout unusable', e); }
  }
  if (!layout) layout = generateLayout(seed);
  const nav = createNav(layout);
  const b = layout.bounds;
  cache = {
    seed, layout, nav, baked,
    bake: baked ? wb : null,                // the loaded world bake (buildings ctx, prop lattice masks), or null
    size: { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ },
    pois: layout.pois,
    airports: layout.airports,              // [0] = Lodos Havalimanı (runway for aircraft, see layout.js header)
    militaryBases: layout.militaryBases,    // [0] = Poyraz Askeri Bölgesi (polygon = trespass zone)
    heightAt: (x, z) => layout.heightAt(x, z),
    isWater: (x, z) => layout.isWater(x, z),
    waterDepthAt: (x, z) => layout.waterDepthAt(x, z),
    groundAt: (x, z) => layout.groundAt(x, z),        // terrain only (ignores decks and the elevated bridge)
    isSea: (x, z) => layout.isSea(x, z),              // sea surface present, also under decks / the bridge (ocean rendering)
    surfaceAt: (x, z) => layout.surfaceAt(x, z),
    isRoad: (x, z) => layout.isRoad(x, z),
    districtAt: (x, z) => layout.districtAt(x, z),
    poi: (name) => layout.poi(name),
    getMinimapData: () => layout.getMinimapData(),
  };
  return cache;
}
