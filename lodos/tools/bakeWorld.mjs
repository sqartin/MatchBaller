// Build-time world bake (see src/world/worldBake.js): runs the deterministic world generators in node and returns the
// gzip'ed bake + its id. build.mjs compiles the id into the bundle (__WORLD_BAKE__) and writes dist/assets/world/world.bin.
//   node tools/bakeWorld.mjs [out.bin]     (stand-alone: prints sizes / timings, optionally writes the file)
import { gzipSync } from 'node:zlib';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { generateLayout, layoutToJSON } from '../src/world/layout.js';
import { createNav } from '../src/world/nav.js';
import { cityContexts, contextsToJSON } from '../src/world/buildings.js';
import { sahilMask } from '../src/world/propPlace.js';
import { encodeWorldBake } from '../src/world/worldBake.js';
import { WORLD_SEED } from '../src/core/config.js';

export function bakeWorld(seed = WORLD_SEED) {
  const t0 = performance.now();
  const layout = generateLayout(seed);
  layout.stats.generationMs = 0;                     // (timing: keeps the bake id deterministic)
  const layoutJSON = layoutToJSON(layout);
  // createWorldData-like facade for buildingContexts (it reads isWater / districtAt only)
  const nav = createNav(layout);
  const data = { layout, nav, isWater: (x, z) => layout.isWater(x, z), districtAt: (x, z) => layout.districtAt(x, z) };
  const bud = { plain: 0 };
  const ctxs = cityContexts(data, bud);
  const ctxJSON = contextsToJSON(layout.buildings, ctxs, bud.plain);
  const sahil = sahilMask(layout.bounds);
  const { bytes, id } = encodeWorldBake(seed, { layout: layoutJSON, ctx: ctxJSON, sahil });
  const gz = gzipSync(bytes, { level: 9 });
  return { id, gz, raw: bytes.length, ms: Math.round(performance.now() - t0), sizes: { layout: layoutJSON.length, ctx: ctxJSON.length, sahil: sahil.length } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const r = bakeWorld();
  console.log(`[bake] id ${r.id}  raw ${(r.raw / 1024).toFixed(0)} KB  gz ${(r.gz.length / 1024).toFixed(0)} KB  ${r.ms} ms`, r.sizes);
  if (process.argv[2]) { await mkdir(path.dirname(process.argv[2]), { recursive: true }); await writeFile(process.argv[2], r.gz); }
}
