#!/usr/bin/env node
// Packs the downloaded Poly Haven props (assets/models-src, written by tools/fetch-assets.py) into small
// mobile-ready GLBs: weld → simplify to the target triangle count (meshoptimizer) → dedup/prune → one .glb
// with embedded 512² textures, origin at the base centre, metres.
//   node tools/pack-models.mjs   →  assets/models/<id>.glb + assets/models/index.json
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, dedup, prune, join, flatten, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readdir, readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'assets', 'models-src');
const out = path.join(root, 'assets', 'models');
await mkdir(out, { recursive: true });
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function triangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const idx = p.getIndices();
    n += idx ? idx.getCount() / 3 : p.getAttribute('POSITION').getCount() / 3;
  }
  return n;
}

const index = {};
for (const id of (await readdir(src)).sort()) {
  const dir = path.join(src, id);
  const target = JSON.parse(await readFile(path.join(dir, 'target.json'), 'utf8'));
  const doc = await io.read(path.join(dir, `${id}.gltf`));
  const before = triangles(doc);
  await doc.transform(flatten(), join(), weld({ tolerance: 0.0005 }));
  let ratio = Math.min(1, target.triangles / Math.max(1, triangles(doc)));
  for (let pass = 0; pass < 4 && triangles(doc) > target.triangles * 1.15; pass++) {
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.02 + pass * 0.03, lockBorder: false }));
    ratio = Math.min(1, target.triangles / Math.max(1, triangles(doc)));
  }
  await doc.transform(dedup(), prune());
  // re-centre: origin at the base centre (x/z centre, y = min)
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const b = getBounds(scene);
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, by = b.min[1];
  for (const node of scene.listChildren()) {
    const t = node.getTranslation();
    node.setTranslation([t[0] - cx, t[1] - by, t[2] - cz]);
  }
  for (const tex of doc.getRoot().listTextures()) {
    const uri = tex.getURI();
    if (uri) tex.setURI(path.basename(uri));
  }
  const file = path.join(out, `${id}.glb`);
  await writeFile(file, await io.writeBinary(doc));
  const size = (await stat(file)).size;
  const tris = triangles(doc);
  index[id] = { file: `models/${id}.glb`, triangles: tris, size: [+(b.max[0] - b.min[0]).toFixed(3), +(b.max[1] - b.min[1]).toFixed(3), +(b.max[2] - b.min[2]).toFixed(3)], bytes: size, name: target.name };
  console.log(`${id.padEnd(28)} ${String(before).padStart(7)} → ${String(tris).padStart(5)} tris  ${(size / 1024).toFixed(0).padStart(5)} KB  ${index[id].size.join(' x ')} m`);
}
await writeFile(path.join(out, 'index.json'), JSON.stringify(index, null, 1));
