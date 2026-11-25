#!/usr/bin/env node
// Bakes the game's trees (build time): geometry from tools/treeGen.mjs (species × variants × 2 mesh LODs) → one GLB per
// species, then renders every variant from two sides in headless Chromium into the far-LOD impostor atlas.
//   python3 -I tools/bake-tree-textures.py   (leaf / bark atlas first)
//   node tools/bake-trees.mjs                →  assets/trees/<species>.glb, impostors.png (+@512), index.json
// GLB meshes are named v<variant>_l<lod>; attributes POSITION, NORMAL, TEXCOORD_0 and _DATA (vec4: ao, sway, bark tile
// u, v | -1). index.json (read by tools/assetManifest.mjs → manifest.trees, used by src/world/treeModels.js):
//   { atlas, atlasSizes, impostors, impostorSizes, impGrid, species: { name: { file, variants: [{ tris: [near, mid],
//     height, width, trunkR, imp: [col, row] }] } } }
import { Document, NodeIO } from '@gltf-transform/core';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import http from 'node:http';
import { build } from 'esbuild';
import { SPECIES, generateTree } from './treeGen.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'assets', 'trees');
await mkdir(out, { recursive: true });
const VARIANTS = 4, IMP_GRID = 8, IMP_CELL = 256;      // impostor atlas: 8×8 cells (rendered at 256, stored at 128)
const io = new NodeIO();
const index = { atlas: 'trees/atlas.png', atlasSizes: { 512: 'trees/atlas@512.png' }, impostors: 'trees/impostors.png', impostorSizes: { 512: 'trees/impostors@512.png' }, impGrid: IMP_GRID, species: {} };
const meshesForRender = [];
// nominal heights (m) the game's placement / colliders were tuned for; variants spread around them
const NOMINAL = { oak: 8.8, beech: 11, plane: 10.5, olive: 4.6, pine: 10, cypress: 9.3, palm: 8.6, shrub: 1.15 };
const SPREAD = [1, 0.92, 1.08, 0.97];
let impRow = 0;
for (const sp of SPECIES) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const scene = doc.createScene(sp);
  const variants = [];
  for (let v = 0; v < VARIANTS; v++) {
    const tris = [];
    let info = null, k = 1;
    for (let lod = 0; lod < 2; lod++) {
      const g = generateTree(sp, v, lod);
      if (lod === 0) { info = g.info; let h0 = 0; for (let i = 1; i < g.position.length; i += 3) h0 = Math.max(h0, g.position[i]); k = (NOMINAL[sp] * SPREAD[v]) / h0; info.trunkR *= k; }
      for (let i = 0; i < g.position.length; i++) g.position[i] *= k;
      const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
      const prim = doc.createPrimitive()
        .setAttribute('POSITION', acc(g.position, 'VEC3')).setAttribute('NORMAL', acc(g.normal, 'VEC3'))
        .setAttribute('TEXCOORD_0', acc(g.uv, 'VEC2')).setAttribute('_DATA', acc(g.data, 'VEC4'))
        .setIndices(acc(g.index, 'SCALAR'));
      const mesh = doc.createMesh(`v${v}_l${lod}`).addPrimitive(prim);
      scene.addChild(doc.createNode(`v${v}_l${lod}`).setMesh(mesh));
      tris.push(g.index.length / 3);
      if (lod === 0) {
        let w = 0; for (let i = 0; i < g.position.length; i += 3) w = Math.max(w, Math.abs(g.position[i]), Math.abs(g.position[i + 2]));
        let h = 0; for (let i = 1; i < g.position.length; i += 3) h = Math.max(h, g.position[i]);
        info.width = +(w * 2).toFixed(2); info.height = +h.toFixed(2);
        if (sp !== 'shrub') meshesForRender.push({ sp, v, col: v * 2, row: impRow, w: info.width, h: info.height });
      }
    }
    variants.push({ tris, height: info.height, width: info.width, trunkR: +info.trunkR.toFixed(3), imp: sp !== 'shrub' ? [v * 2, impRow] : null });
  }
  if (sp !== 'shrub') impRow++;
  const file = path.join(out, `${sp}.glb`);
  await writeFile(file, await io.writeBinary(doc));
  index.species[sp] = { file: `trees/${sp}.glb`, variants };
  console.log(`${sp.padEnd(8)} ${variants.map((x) => x.tris.join('/')).join('  ')} tris   ${((await stat(file)).size / 1024).toFixed(0)} KB   h ${variants.map((x) => x.height).join(' ')}`);
}
await writeFile(path.join(out, 'index.json'), JSON.stringify(index, null, 1));

// ------------------------------------------------------------------ impostors (headless Chromium, three.js)
if (process.argv.includes('--no-impostors')) process.exit(0);
const pageJs = (await build({
  stdin: { contents: IMPOSTOR_PAGE(), resolveDir: root, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'warning',
})).outputFiles[0].text;
const server = http.createServer(async (req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  try {
    if (p === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><body style="margin:0"><script src="/page.js"></script>'); return; }
    if (p === '/page.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(pageJs); return; }
    if (p === '/meta.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ meshes: meshesForRender, grid: IMP_GRID, cell: IMP_CELL })); return; }
    if (p.startsWith('/assets/')) { res.writeHead(200); res.end(await readFile(path.join(root, 'assets', path.normalize(p.slice(8))))); return; }
  } catch (e) { /* 404 */ }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.error('[page error]', e.message));
const raw = path.join(out, 'impostors_raw.png');
await page.exposeFunction('__save', async (b64) => { await writeFile(raw, Buffer.from(b64, 'base64')); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => window.__done === true, null, { timeout: 600000 });
await browser.close(); server.close();
// downsample + alpha bleed (python, same helper as the leaf atlas)
execFileSync('python3', ['-I', path.join(root, 'tools', 'bake-tree-textures.py'), '--impostors', raw], { stdio: 'inherit' });
console.log('impostors baked');

function IMPOSTOR_PAGE() {
  return `
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
(async () => {
  const meta = await (await fetch('/meta.json')).json();
  const N = meta.grid, S = meta.cell;
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(N * S, N * S, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const atlas = await new THREE.TextureLoader().loadAsync('/assets/trees/atlas.png');
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = 4;
  // unlit albedo × baked AO × a soft top light (the runtime impostor is lit with an upward normal)
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: atlas } }, side: THREE.DoubleSide,
    vertexShader: 'attribute vec4 _data; varying vec2 vUv; varying vec4 vD; varying vec3 vN; void main(){ vUv = uv; vD = _data; vN = normalize(normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: \`uniform sampler2D map; varying vec2 vUv; varying vec4 vD; varying vec3 vN;
      void main(){
        vec2 uv = vUv; vec4 c;
        if (vD.z >= 0.0) { vec2 f = fract(uv); vec2 a = vD.zw + (f * 0.97 + 0.015) * 0.25; c = textureGrad(map, a, dFdx(uv) * 0.25, dFdy(uv) * 0.25); }
        else c = texture2D(map, uv);
        if (c.a < 0.5) discard;
        float lit = 0.62 + 0.38 * clamp(vN.y * 0.5 + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(c.rgb * vD.x * lit, 1.0);
        #include <colorspace_fragment>
      }\`,
  });
  const loader = new GLTFLoader();
  const cache = {};
  const scene = new THREE.Scene();
  renderer.setScissorTest(true);
  renderer.clear();
  for (const m of meta.meshes) {
    if (!cache[m.sp]) cache[m.sp] = await loader.loadAsync('/assets/trees/' + m.sp + '.glb');
    const node = cache[m.sp].scene.getObjectByName('v' + m.v + '_l0');
    const mesh = new THREE.Mesh(node.geometry, mat);
    scene.clear(); scene.add(mesh);
    for (let view = 0; view < 2; view++) {
      // view 0 looks along -Z (quad in the XY plane), view 1 along -X (quad in the ZY plane)
      const cam = new THREE.OrthographicCamera(-m.w / 2, m.w / 2, m.h, 0, -50, 50);
      if (view === 0) cam.position.set(0, 0, 10); else cam.position.set(10, 0, 0);
      cam.lookAt(cam.position.x === 0 ? 0 : 0, 0, 0); cam.position.y = 0; cam.updateMatrixWorld();
      cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
      const x = (m.col + view) * S, y = (N - 1 - m.row) * S;
      renderer.setViewport(x, y, S, S); renderer.setScissor(x, y, S, S);
      renderer.render(scene, cam);
    }
  }
  const url = renderer.domElement.toDataURL('image/png');
  await window.__save(url.slice(url.indexOf(',') + 1));
  window.__done = true;
})().catch((e) => { console.error(e.stack || e); window.__done = true; });
`;
}
