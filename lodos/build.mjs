// Production / dev build. Output (dist/):
//   game.js        bundled game (three + cannon-es + src)
//   index.html     standalone page that loads ./game.js
//   lodos.html     single self-contained file (JS inlined) — works from file:// and offline
//   artifact.html  page fragment for publishing (loads ./game.js as a sibling file)
//   assets/world/world.bin  build-time world bake (tools/bakeWorld.mjs, src/world/worldBake.js); --no-bake skips it
//   --names        minified whitespace/syntax but readable function names (CPU profiles)
import { build } from 'esbuild';
import { mkdir, writeFile, readFile, stat, cp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { artifactHTML, standaloneHTML } from './tools/shell.mjs';
import { inlineFontCSS } from './tools/fonts.mjs';
import { buildAssetManifest } from './tools/assetManifest.mjs';
import { bakeWorld } from './tools/bakeWorld.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes('--dev');
const names = process.argv.includes('--names');   // minified but readable function names (CPU profiles)
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });

// ---- world bake (tools/bakeWorld.mjs → dist/assets/world/world.bin): layout, building contexts, prop lattice masks.
// Its content id is compiled into the bundle, so a game.js only ever uses the bake it was built with.
const bake = process.argv.includes('--no-bake') ? null : bakeWorld();
if (bake) console.log(`[build] world bake ${bake.id}: ${(bake.gz.length / 1024).toFixed(0)} KB (raw ${(bake.raw / 1024).toFixed(0)} KB) in ${bake.ms} ms`);

const t0 = Date.now();
await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  ...(names ? { minifyWhitespace: true, minifySyntax: true } : { minify: !dev }),
  sourcemap: dev ? 'linked' : false,
  legalComments: 'none',
  outfile: path.join(dist, 'game.js'),
  logLevel: 'warning',
  define: { __DEV__: dev ? 'true' : 'false', ...(bake ? { __WORLD_BAKE__: JSON.stringify(bake.id) } : {}) },
});
const js = await readFile(path.join(dist, 'game.js'), 'utf8');
const fontCSS = await inlineFontCSS();
await writeFile(path.join(dist, 'index.html'), standaloneHTML('<script src="game.js"></script>', { fontCSS }));
await writeFile(path.join(dist, 'artifact.html'), artifactHTML('<script src="game.js"></script>'));
const inline = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
await writeFile(path.join(dist, 'lodos.html'), standaloneHTML(`<script>${inline}</script>`, { fontCSS }));
const size = (await stat(path.join(dist, 'game.js'))).size;
console.log(`[build] ${dev ? 'dev' : 'prod'} game.js ${(size / 1024).toFixed(0)} KB in ${Date.now() - t0} ms`);

// ---- photographic assets (Poly Haven CC0): copy + manifest. Missing folder = procedural-only build.
const assetsSrc = path.join(root, 'assets');
const assetsOut = path.join(dist, 'assets');
await rm(assetsOut, { recursive: true, force: true });
const manifest = await buildAssetManifest(assetsSrc);
if (manifest) {
  for (const d of ['textures', 'sky', 'models', 'trees', 'voice', 'radio']) {   // voice / radio: mp3 + index.json (usage.json stays out)
    if (existsSync(path.join(assetsSrc, d))) await cp(path.join(assetsSrc, d), path.join(assetsOut, d), { recursive: true, filter: (p) => !p.endsWith('.json') || p.endsWith('index.json') });
  }
  if (existsSync(path.join(assetsSrc, 'CREDITS.md'))) await cp(path.join(assetsSrc, 'CREDITS.md'), path.join(assetsOut, 'CREDITS.md'));
  await writeFile(path.join(assetsOut, 'manifest.json'), JSON.stringify(manifest));
  console.log(`[build] assets: ${Object.keys(manifest.textures).length} texture sets, ${manifest.skies.length} skies, ${Object.keys(manifest.models).length} models, ${manifest.voice ? manifest.voice.count : 0} voice lines`);
}
if (bake) {
  await mkdir(path.join(assetsOut, 'world'), { recursive: true });
  await writeFile(path.join(assetsOut, 'world', 'world.bin'), bake.gz);
}
