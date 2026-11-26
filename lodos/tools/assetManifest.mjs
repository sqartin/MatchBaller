// Builds the asset manifest (assets/manifest.json shape) from the lodos/assets folder. Shared by build.mjs and the harnesses.
// textures[slot] = { albedo, normal, arm, sizes?: { 512: {...}, 256: {...} } } (1024² originals + mobile variants).
// voice = { index: 'voice/index.json', count } when assets/voice exists (Turkish voice-over mp3s).
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export async function buildAssetManifest(assetsSrc) {
  const manifest = { version: 1, textures: {}, skies: [], models: {} };
  if (!existsSync(path.join(assetsSrc, 'textures'))) return null;
  for (const slot of (await readdir(path.join(assetsSrc, 'textures'))).sort()) {
    const files = {};
    for (const k of ['albedo', 'normal', 'arm']) if (existsSync(path.join(assetsSrc, 'textures', slot, k + '.jpg'))) files[k] = `textures/${slot}/${k}.jpg`;
    // mobile variants (tools/fetch-assets.py --variants): sizes[edge] = { albedo, normal, arm } at that resolution
    for (const size of [512, 256]) {
      const v = {};
      for (const k of ['albedo', 'normal', 'arm']) if (existsSync(path.join(assetsSrc, 'textures', slot, `${k}@${size}.jpg`))) v[k] = `textures/${slot}/${k}@${size}.jpg`;
      if (v.albedo) (files.sizes || (files.sizes = {}))[size] = v;
    }
    if (files.albedo) manifest.textures[slot] = files;
  }
  if (existsSync(path.join(assetsSrc, 'sky'))) {
    for (const f of (await readdir(path.join(assetsSrc, 'sky'))).filter((x) => x.endsWith('.json')).sort()) {
      const key = f.replace(/\.json$/, '');
      const meta = JSON.parse(await readFile(path.join(assetsSrc, 'sky', f), 'utf8'));
      manifest.skies.push({ key, file: `sky/${key}.png`, hour: meta.hour, maxValue: meta.maxValue, sunAzimuth: meta.sunAzimuth, sunElevation: meta.sunElevation, meanLuminance: meta.meanLuminance });
    }
  }
  const idx = path.join(assetsSrc, 'models', 'index.json');
  if (existsSync(idx)) manifest.models = JSON.parse(await readFile(idx, 'utf8'));
  // baked trees (tools/bake-trees.mjs): GLB per species + leaf / bark atlas + impostor atlas — src/world/treeModels.js
  const tIdx = path.join(assetsSrc, 'trees', 'index.json');
  if (existsSync(tIdx)) { try { manifest.trees = JSON.parse(await readFile(tIdx, 'utf8')); } catch (e) { /* broken index: procedural trees */ } }
  // Turkish voice-over (tools/voice-gen.mjs, offline ElevenLabs): voice = { index, count } — src/audio/voice.js
  const vIdx = path.join(assetsSrc, 'voice', 'index.json');
  if (existsSync(vIdx)) {
    try { manifest.voice = { index: 'voice/index.json', count: Object.keys(JSON.parse(await readFile(vIdx, 'utf8'))).length }; } catch (e) { /* broken index: no voices */ }
  }
  return manifest;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.map': 'application/json', '.md': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg' };

/** Tiny static server: `pageDir` at /, lodos/assets at /assets/ (with a generated manifest.json). Returns { url, close }. */
export async function serveWithAssets(pageDir, assetsSrc) {
  const http = await import('node:http');
  const manifest = JSON.stringify(await buildAssetManifest(assetsSrc));
  const server = http.createServer(async (req, res) => {
    try {
      let p = decodeURIComponent((req.url || '/').split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      let file;
      if (p === '/assets/manifest.json') { res.writeHead(manifest === 'null' ? 404 : 200, { 'content-type': 'application/json' }); res.end(manifest); return; }
      if (p.startsWith('/assets/')) file = path.join(assetsSrc, path.normalize(p.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      else file = path.join(pageDir, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
      // generated build assets (dist/assets/world/world.bin) are not in the source folder: fall back to <page>/assets/
      const buf = await readFile(file).catch((err) => (p.startsWith('/assets/') ? readFile(path.join(pageDir, path.normalize(p).replace(/^(\.\.[/\\])+/, ''))) : Promise.reject(err)));
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(buf);
    } catch (e) { res.writeHead(404); res.end('not found'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => server.close(r)) };
}
