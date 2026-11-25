// Mobile perf census (full game, boot() from bootAll). Per quality preset, at --mobile:
//   draw calls / triangles per view (main + shadow pass), shader programs, textures + estimated GPU memory,
//   render-target memory, JS heap, CPU ms per system hook (fixedUpdate / update / lateUpdate / frameUpdate),
//   physics ms per fixed step, render ms (JS + submit), allocation rate (heap growth over 120 logic frames),
//   body counts, populations. Screenshots per view → .harness/<name>/<quality>_<view>.png
//   node tools/harness.mjs tests/harness/perf_mobile.js --mobile --quality low --seconds 900 --name perf_mobile_low
// Headless software GL: absolute ms are meaningless, compare relative numbers between presets / builds.
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const renderer = game.renderer, gl = renderer.getContext(), cam = game.camera;
const L = game.world.layout;
const px1 = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const r2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- per-system CPU timing
const T = new Map();   // 'sys.hook' → ms accumulated
let timing = false;
for (const h of ['fixedUpdate', 'update', 'lateUpdate', 'frameUpdate']) {
  for (const s of game._hooks[h]) {
    const fn = s[h]; const k = (s.name || '?') + '.' + h;
    s[h] = function (a) { if (!timing) return fn.call(this, a); const t0 = performance.now(); try { return fn.call(this, a); } finally { T.set(k, (T.get(k) || 0) + performance.now() - t0); } };
  }
}
{
  const ph = game.physics; const fn = ph.stepFixed.bind(ph);
  ph.stepFixed = (h) => { if (!timing) return fn(h); const t0 = performance.now(); try { return fn(h); } finally { T.set('physics.step', (T.get('physics.step') || 0) + performance.now() - t0); } };
}
async function timedRun(sec) {
  T.clear(); timing = true;
  const frames = Math.round(sec * 60);
  const t0 = performance.now();
  await Q.run(sec);
  timing = false;
  const total = performance.now() - t0;
  const per = {};
  for (const [k, v] of [...T.entries()].sort((a, b) => b[1] - a[1])) if (v / frames > 0.005) per[k] = r2(v / frames);
  return { frames, msPerFrame: r2(total / frames), per };
}

// ---------------------------------------------------------------- GPU memory estimate
const BPP = { [1009]: 1, [1010]: 1, [1016]: 2, [1015]: 4, [1023]: 4, [1022]: 3, [1028]: 1, [1030]: 2, [1029]: 2 };
function texBytes(t) {
  const img = t.image || (t.source && t.source.data) || {};
  const w = img.width || (img.data && img.data.width) || 0, h = img.height || 0, d = img.depth || 1;
  if (!w || !h) return 0;
  let bpp = 4;
  if (t.format === 1023 || t.format === 1022) bpp = 4; else if (t.format === 1028 || t.format === 1025) bpp = 1; else if (t.format === 1030) bpp = 2;
  if (t.type === 1016) bpp *= 2; else if (t.type === 1015) bpp *= 4;
  const mip = t.generateMipmaps !== false && t.minFilter !== 1006 && t.minFilter !== 1003 ? 4 / 3 : 1;
  return w * h * d * bpp * mip * (t.isCubeTexture ? 6 : 1);
}
function textures() {
  const set = new Set();
  const owner = new Map();
  let curOwner = '';
  const scan = (v) => { if (v && v.isTexture) { set.add(v); if (!owner.has(v)) owner.set(v, curOwner); } };
  game.scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      curOwner = (o.name || o.parent && o.parent.name || o.type) + '/' + (m.name || m.type);
      for (const k in m) scan(m[k]);
      if (m.uniforms) for (const k in m.uniforms) { const u = m.uniforms[k]; if (u) { scan(u.value); if (Array.isArray(u.value)) u.value.forEach(scan); } }
    }
  });
  scan(game.scene.background); scan(game.scene.environment);
  let bytes = 0, big = [];
  for (const t of set) { const b = texBytes(t); bytes += b; big.push([(t.name || owner.get(t) || '?') + ':' + ((t.image && t.image.width) + 'x' + (t.image && t.image.height) + (t.image && t.image.depth ? 'x' + t.image.depth : '')), Math.round(b / 1e5) / 10]); }
  big.sort((a, b) => b[1] - a[1]);
  return { count: set.size, mb: Math.round(bytes / 1e5) / 10, top: big.slice(0, 12).map((e) => e[0] + ':' + e[1] + 'MB') };
}
function targetsMB() {
  // drawing buffer + postfx chain + shadow map
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  let b = w * h * 8; // color + depth
  const pf = game.postfx && game.postfx.info;
  if (pf && pf.mode === 'composer') b += pf.width * pf.height * (8 * 2 + 4) + pf.bloomWidth * pf.bloomHeight * 8 * 2;
  const q = game.quality; if (q.shadows) b += q.shadowMapSize * q.shadowMapSize * 4;
  return Math.round(b / 1e5) / 10;
}

// ---------------------------------------------------------------- views
const distKey = (x, z) => { const d = game.world.districtAt(x, z); return d && (d.key || d.id); };
function streetView(name, keys, hour = 13) {
  let best = null, bs = -1;
  for (const e of L.edges) {
    if (!['street', 'avenue'].includes(e.kind) || e.ya > 0 || e.yb > 0 || e.length < 30) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (!keys.includes(distKey(mx, mz))) continue;
    let s = 0; for (const b of L.buildings) { const dx = b.x - mx, dz = b.z - mz; if (dx * dx + dz * dz < 3600) s += 1 + b.height / 20; }
    if (s > bs) { bs = s; best = e; }
  }
  if (!best) return null;
  const x = best.ax + (best.bx - best.ax) * 0.35, z = best.az + (best.bz - best.az) * 0.35;
  return { name, px: x, pz: z, dx: best.dirX, dz: best.dirZ, back: 5.5, up: 2.3, hour };
}
const views = [streetView('sultanahmet', ['sultanahmet', 'fatih']), streetView('levent', ['levent', 'sisli'])];
{ const br = L.bridges && L.bridges[0]; if (br) views.push({ name: 'bridge', px: br.ax + (br.bx - br.ax) * 0.3, pz: br.z + 3, dx: 1, dz: 0, back: 6, up: 2.5, hour: 17.5 }); }
{ const g = L.landmarks.find((l) => l.type === 'galata_tower'); if (g) views.push({ name: 'elevated', px: g.x + 40, pz: g.z - 60, dx: -0.3, dz: 1, back: 60, up: 110, pitch: -0.55, hour: 13, abs: true }); }
let view = null;
function applyCam() {
  if (!view) return;
  const n = Math.hypot(view.dx, view.dz) || 1, dx = view.dx / n, dz = view.dz / n;
  const gy = game.world.surfaceY ? game.world.surfaceY(view.px, view.pz) : game.world.heightAt(view.px, view.pz);
  const x = view.px - dx * view.back, z = view.pz - dz * view.back, y = (view.abs ? 0 : gy) + view.up;
  cam.position.set(x, y, z);
  const pitch = view.pitch ?? -0.08;
  cam.lookAt(x + dx * 30, y + Math.tan(pitch) * 30, z + dz * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: view.px, y: gy, z: view.pz });
}

let shadowCalls = 0, mainCalls = 0;
const origRBD = renderer.renderBufferDirect;
let counting = false;
const cats = new Map();
function catOf(o) { let n = o; while (n && n.parent && n.parent !== game.scene) n = n.parent; return (n && n.name) || o.name || (o.isInstancedMesh ? 'inst' : o.isSkinnedMesh ? 'skinned' : o.type) + ':' + ((Array.isArray(o.material) ? o.material[0] : o.material) || {}).type; }
renderer.renderBufferDirect = function (camera, scene, g, m, o, grp) {
  if (counting) { if (scene === null) shadowCalls++; else { mainCalls++; const k = catOf(o); cats.set(k, (cats.get(k) || 0) + 1); } }
  return origRBD.call(this, camera, scene, g, m, o, grp);
};

async function measureView(v) {
  view = v;
  game.sky.setTime(v.hour);
  Q.putFoot(v.px, v.pz, Math.atan2(v.dx, v.dz));
  await Q.run(3);
  const cpu = await timedRun(2);
  applyCam();
  for (let i = 0; i < 2; i++) { game.render(1 / 60); sync(); }
  const ren = [];
  for (let i = 0; i < 5; i++) { applyCam(); const t0 = performance.now(); game.render(1 / 60); ren.push(performance.now() - t0); sync(); }
  counting = true; shadowCalls = mainCalls = 0; cats.clear(); applyCam(); game.render(1 / 60); sync(); counting = false;
  const row = {
    view: v.name, calls: renderer.info.render.calls, mainCalls, shadowCalls, tris: renderer.info.render.triangles,
    renderMs: r2(med(ren)), logicMs: cpu.msPerFrame, sys: cpu.per,
    bodies: game.physics.world.bodies.length, awake: game.physics.world.bodies.filter((b) => b.type === 1 && b.sleepState !== 2).length,
    veh: game.vehicles.list ? game.vehicles.list.length : 0, chars: game.characters.list ? game.characters.list.length : 0,
    cats: [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map((e) => e[0] + ':' + e[1]).join(' '),
  };
  await window.__shot(`${game.quality.name}_${v.name}`);
  return row;
}

R.quality = game.quality.name; R.preset = { ...game.quality }; R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.uiRoot.style.visibility = 'hidden';
  if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
  game.addSystem('perfCam', { lateUpdate: applyCam });
  game.sky.setTimePaused?.(true);
  game.sky.setWeather?.('clear', 0);
  for (const v of views) {
    if (!v) continue;
    try { R.rows.push(await measureView(v)); } catch (err) { R.fails.push(v.name + ': ' + (err && err.stack || err)); }
    console.log('[perf_mobile] ' + JSON.stringify(R.rows[R.rows.length - 1]));
  }
  // allocation rate: heap growth over 120 logic frames (no render)
  if (performance.memory) {
    const h0 = performance.memory.usedJSHeapSize; game.advance(2); const h1 = performance.memory.usedJSHeapSize;
    R.allocKBperFrame = Math.round((h1 - h0) / 120 / 102.4) / 10;
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.programs = renderer.info.programs ? renderer.info.programs.length : null;
{ const L2 = { point: 0, spot: 0, dir: 0, hemi: 0 }; game.scene.traverse((o) => { if (o.isPointLight) L2.point++; else if (o.isSpotLight) L2.spot++; else if (o.isDirectionalLight) L2.dir++; else if (o.isHemisphereLight) L2.hemi++; }); R.lights = L2; }
R.gpu = { textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, tex: textures(), targetsMB: targetsMB(),
  drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], pixelRatio: game.viewport.pixelRatio, postfx: game.postfx && game.postfx.info && game.postfx.info.mode };
let geoBytes = 0; { const seen = new Set(); game.scene.traverse((o) => { const g = o.geometry; if (!g || seen.has(g)) return; seen.add(g); for (const k in g.attributes) geoBytes += g.attributes[k].array.byteLength; if (g.index) geoBytes += g.index.array.byteLength; }); }
R.gpu.geoMB = Math.round(geoBytes / 1e5) / 10;
R.heapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null;
R.avg = {
  calls: Math.round(R.rows.reduce((a, r) => a + r.calls, 0) / Math.max(1, R.rows.length)),
  tris: Math.round(R.rows.reduce((a, r) => a + r.tris, 0) / Math.max(1, R.rows.length)),
  renderMs: r2(R.rows.reduce((a, r) => a + r.renderMs, 0) / Math.max(1, R.rows.length)),
  logicMs: r2(R.rows.reduce((a, r) => a + r.logicMs, 0) / Math.max(1, R.rows.length)),
};
Q.finish();
