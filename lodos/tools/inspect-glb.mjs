// Dev helper: print the node tree / meshes / materials / triangle counts of a GLB.   node tools/inspect-glb.mjs file.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const r = doc.getRoot();
const tris = (m) => m.listPrimitives().reduce((n, p) => n + (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3, 0);
let total = 0;
function walk(n, d) {
  const m = n.getMesh();
  let s = '  '.repeat(d) + n.getName();
  if (m) { const t = tris(m); total += t; s += `  [mesh ${m.getName()} ${t} tris; mats ${m.listPrimitives().map((p) => p.getMaterial()?.getName()).join(',')}]`; }
  const tr = n.getTranslation(), sc = n.getScale(), q = n.getRotation();
  s += ` t=${tr.map((v) => v.toFixed(2))} s=${sc.map((v) => v.toFixed(2))} q=${q.map((v) => v.toFixed(2))}`;
  if (m) { const b = getBounds(n); s += ` bb=${b.min.map((v) => v.toFixed(2))}..${b.max.map((v) => v.toFixed(2))}`; }
  console.log(s);
  for (const c of n.listChildren()) walk(c, d + 1);
}
for (const sc of r.listScenes()) for (const n of sc.listChildren()) walk(n, 0);
console.log('total tris', total);
for (const m of r.listMaterials()) console.log('MAT', m.getName(), m.getBaseColorFactor().map((v) => v.toFixed(2)), 'metal', m.getMetallicFactor(), 'rough', m.getRoughnessFactor(), 'tex', !!m.getBaseColorTexture(), 'exts', m.listExtensions().map((e) => e.extensionName).join(','));
for (const t of r.listTextures()) console.log('TEX', t.getName(), t.getMimeType(), t.getSize()?.join('x'), (t.getImage()?.byteLength / 1024).toFixed(0) + 'KB');
