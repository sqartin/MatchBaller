// Rendering perf census (full game, mobile). Per view: main-pass draw calls / triangles (+ per-category top list),
// shadow-pass calls, programs, materials in view, textures / geometries in GPU memory, JS ms of game.render()
// (culling + three submission, median of N with a GPU sync after), culling stats, screenshot.
//   node tools/harness.mjs tests/harness/rperf_views.js --mobile --quality potato --seconds 900 --name rperf_potato
// Views: start (new game, real camera rig), kagithane / eyup dense streets, bridge, forest, aerial, night street,
// and a drive along an avenue (per-frame calls / tris sampled while moving).
// Headless software GL: absolute ms are meaningless; compare relative numbers.
import * as THREE from 'three';
import { bootQA } from './qa_common.js';
// remember who added unnamed objects to the scene (draw list diagnostics)
const _origAdd = THREE.Object3D.prototype.add;
const ORIGIN = new WeakMap();
THREE.Object3D.prototype.add = function (...objs) {
  if (this.isScene) for (const o of objs) if (o && !o.name) ORIGIN.set(o, (new Error().stack || '').split('\n').slice(2, 4).map((l) => l.trim().replace(/^at /, '').replace(/ ?\(?http[^)]*bundle\.js:(\d+):\d+\)?/, '@$1')).join('<'));
  return _origAdd.apply(this, objs);
};

const Q = await bootQA();
const { game, R } = Q;
const renderer = game.renderer, gl = renderer.getContext();
const L = game.world.layout;
const REPS = 5;
const px1 = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

const C = { on: false, calls: 0, shadow: 0, tris: 0, cats: new Map(), mats: new Set(), list: [] };
const origRBD = renderer.renderBufferDirect;
function catOf(o) {
  let n = o;
  while (n && n.parent && n.parent !== game.scene) n = n.parent;
  const top = (n && n.name) || '';
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  if (!top && n && ORIGIN.has(n)) return '{' + ORIGIN.get(n) + '}:' + (o.isInstancedMesh ? 'inst' : o.type);
  const self = o.name || ((o.isInstancedMesh ? 'inst' : o.isSkinnedMesh ? 'skin' : o.isPoints ? 'pts' : o.type) + ':' + (m ? m.type.replace('Material', '') : ''));
  return top && top !== self ? top + '/' + self : self;
}
function trisOf(geo, obj, group) {
  let n = geo.index ? geo.index.count : geo.attributes.position ? geo.attributes.position.count : 0;
  if (group) n = Math.min(n, group.count);
  n = Math.min(n, geo.drawRange.count);
  if (!obj.isMesh) return 0;
  const k = obj.isInstancedMesh ? obj.count : geo.isInstancedBufferGeometry ? (geo.instanceCount === Infinity ? 1 : geo.instanceCount) : 1;
  return (n / 3) * k;
}
renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
  if (C.on && object) {
    if (scene === null) C.shadow++;
    else {
      const t = trisOf(geometry, object, group);
      C.calls++; C.tris += t; C.mats.add(material);
      if (C.list) C.list.push(catOf(object) + ' ' + material.type.replace('Material', '') + (material.transparent ? '/T' : '') + (material.alphaTest ? '/aT' : '') + ' ' + Math.round(t) + (object.isInstancedMesh ? ' n' + object.count : ''));
      const k = catOf(object); const e = C.cats.get(k) || { c: 0, t: 0 }; e.c++; e.t += t; C.cats.set(k, e);
    }
  }
  return origRBD.call(this, camera, scene, geometry, material, object, group);
};

function texMB() {
  let bytes = 0; const seen = new Set(); const big = [];
  game.scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      const scan = (t) => {
        if (!t || !t.isTexture || seen.has(t)) return; seen.add(t);
        const img = t.image || {}; const w = img.width || 0, h = img.height || 0, d = img.depth || 1;
        let bpp = 4; if (t.type === 1016) bpp = 8; else if (t.type === 1015) bpp = 16;
        const b = w * h * d * bpp * (t.generateMipmaps !== false ? 1.33 : 1) * (t.isCubeTexture ? 6 : 1);
        bytes += b; big.push([(t.name || o.name || m.name || m.type) + ':' + w + 'x' + h + (img.depth ? 'x' + d : '') + (t.type !== 1009 ? ':t' + t.type : '') + (t.mipmaps && t.mipmaps.length ? ':cmp' : ''), Math.round(b / 1e5) / 10]);
      };
      for (const k in m) scan(m[k]);
      if (m.uniforms) for (const k in m.uniforms) { const u = m.uniforms[k]; if (u) { scan(u.value); if (Array.isArray(u.value)) u.value.forEach(scan); } }
    }
  });
  big.sort((a, b) => b[1] - a[1]);
  return { n: seen.size, mb: Math.round(bytes / 1e5) / 10, top: big.slice(0, 14).map((e) => e[0] + '=' + e[1] + 'MB') };
}

async function measure(name, { shot = true } = {}) {
  for (let i = 0; i < 3; i++) { game.render(1 / 60); sync(); await Q.yieldNow(); }
  const ren = [], cms = [];
  for (let r = 0; r < REPS; r++) {
    game.advance(1 / 60);
    const t0 = performance.now(); game.render(1 / 60); const t1 = performance.now(); sync();
    ren.push(t1 - t0); cms.push(game.culling.stats.ms);
    await Q.yieldNow();
  }
  C.on = true; C.calls = C.shadow = C.tris = 0; C.cats.clear(); C.mats.clear(); C.list = [];
  game.render(1 / 60); sync();
  (R.lists || (R.lists = {}))[name] = C.list; C.list = null;
  C.on = false;
  const top = [...C.cats.entries()].sort((a, b) => b[1].c - a[1].c || b[1].t - a[1].t).slice(0, 40).map(([k, e]) => `${k}:${e.c}/${Math.round(e.t / 100) / 10}k`);
  const cs = game.culling.stats;
  const row = {
    view: name, calls: C.calls, tris: Math.round(C.tris), shadow: C.shadow, mats: C.mats.size,
    programs: renderer.info.programs ? renderer.info.programs.length : null,
    geos: renderer.info.memory.geometries, tex: renderer.info.memory.textures, texMB: texMB().mb, texTop: name === 'start' || name === 'night' ? texMB().top : undefined,
    renMs: +med(ren).toFixed(2), cullMs: +med(cms).toFixed(3),
    cull: { tested: cs.tested, occ: cs.occluded, fr: cs.frustumCulled, dist: cs.distanceCulled, occluders: cs.occluders, rasterMs: +cs.rasterMs.toFixed(2), instCells: cs.instCells, instHidden: cs.instHidden },
    px: { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight },
    top,
    clusters: game.culling.debug.clusters ? game.culling.debug.clusters().filter((c) => c.vis).map((c) => c.name + ':' + c.boxes + ':' + c.box0.join(',')) : null,
  };
  console.log('[rperf] ' + JSON.stringify(row));
  if (shot) await window.__shot(`${game.quality.name}_${name}`);
  return row;
}

const distKey = (x, z) => { const d = L.districtAt ? L.districtAt(x, z) : game.world.districtAt(x, z); return d && (d.key || d.id); };
function streetIn(key, kinds = ['street', 'avenue']) {
  let best = null, bs = -1;
  for (const e of L.edges) {
    if (!kinds.includes(e.kind) || e.ya > 0 || e.yb > 0 || e.length < 60) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (distKey(mx, mz) !== key) continue;
    let s = 0; for (const b of L.buildings) { const dx = b.x - mx, dz = b.z - mz; if (dx * dx + dz * dz < 3600) s += 1 + b.height / 20; }
    if (s > bs) { bs = s; best = e; }
  }
  return best;
}
async function goFoot(x, z, yaw, hour = 11) {
  game.sky.setTime(hour);
  await game.world.streaming.ready?.(x, z, { radius: 200 });
  Q.putFoot(x, z, yaw);
  if (game.cameraRig && !game.cameraRig.isStub) { game.cameraRig.yaw = yaw; game.cameraRig.pitch = -0.08; game.cameraRig.snap?.(); }
  await Q.run(3);
}
async function streetView(name, key, hour = 11) {
  const e = streetIn(key); if (!e) return null;
  const off = e.width / 2 + Math.max(1, (e.sidewalk || 2) * 0.5);
  const x = e.ax + e.dirX * 15 - e.dirZ * off, z = e.az + e.dirZ * 15 + e.dirX * off;
  await goFoot(x, z, Math.atan2(e.dirX, e.dirZ), hour);
  return measure(name);
}

R.rows = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.sky.setTimePaused?.(true); game.sky.setWeather?.('clear', 0);
  game.sky.setTime(11);
  await Q.run(2);
  R.quality = game.quality.name;
  R.rows.push(await measure('start'));
  const only = (globalThis.__only || '').split(',').filter(Boolean);
  const want = (n) => !only.length || only.includes(n);
  if (want('kagithane')) R.rows.push(await streetView('kagithane', 'kagithane'));
  if (want('eyup')) R.rows.push(await streetView('eyup', 'eyup'));
  if (want('beyoglu')) R.rows.push(await streetView('beyoglu', 'beyoglu'));
  if (want('bridge')) {
    const br = L.bridges && L.bridges[0];
    if (br) { const x = br.ax + (br.bx - br.ax) * 0.3; await goFoot(x, br.z + 3, Math.PI / 2, 13); R.rows.push(await measure('bridge')); }
  }
  if (want('forest')) {
    const tr = L.forest && L.forest.trails && L.forest.trails[0];
    if (tr && tr.length > 3) { const a = tr[2], b = tr[3]; await goFoot(a[0], a[1], Math.atan2(b[0] - a[0], b[1] - a[1]), 11); R.rows.push(await measure('forest')); }
  }
  if (want('aerial')) {
    const g = L.landmarks.find((l) => l.type === 'galata_tower') || L.landmarks[0];
    await goFoot(g.x + 30, g.z - 50, 0, 13);
    const rig = game.cameraRig; const lu = rig.lateUpdate; rig.lateUpdate = () => {};
    const cam = game.camera; cam.position.set(g.x + 40, 110, g.z - 60); cam.lookAt(g.x + 10, 30, g.z + 40); cam.updateMatrixWorld(true);
    R.rows.push(await measure('aerial'));
    rig.lateUpdate = lu;
  }
  if (want('night')) R.rows.push(await streetView('night', 'kagithane', 22));
  if (want('drive')) {
    // drive an avenue: sample per-frame stats while moving
    game.sky.setTime(11);
    const e = L.edges.filter((q) => q.kind === 'avenue' && q.length > 200 && !(q.ya > 0)).sort((a, b) => b.length - a.length)[3];
    if (e) {
      const yaw = Math.atan2(e.dirX, e.dirZ);
      await game.world.streaming.ready?.(e.ax, e.az, { radius: 200 });
      Q.putFoot(e.ax, e.az, yaw);
      const v = game.vehicles.spawn ? game.vehicles.spawn('sedan', { position: [e.ax + e.dirX * 4, game.world.heightAt(e.ax, e.az) + 0.6, e.az + e.dirZ * 4], yaw }) : null;
      await Q.run(0.5);
      if (v && game.player.enterVehicle) game.player.enterVehicle(v, { instant: true });
      await Q.run(0.5);
      Q.drive({ throttle: 1 });
      const calls = [], tris = [], ren = [];
      for (let i = 0; i < 40; i++) {
        await Q.run(0.2);
        C.on = true; C.calls = C.tris = 0; C.cats.clear(); C.mats.clear();
        const t0 = performance.now(); game.render(1 / 60); const t1 = performance.now(); sync(); C.on = false;
        calls.push(C.calls); tris.push(C.tris); ren.push(t1 - t0);
        if (i === 20) await window.__shot(`${game.quality.name}_drive`);
      }
      Q.drive({ throttle: null });
      R.rows.push({ view: 'drive', inCar: !!game.player.inVehicle, callsMed: med(calls), callsMax: Math.max(...calls), trisMed: Math.round(med(tris)), trisMax: Math.round(Math.max(...tris)), renMs: +med(ren).toFixed(2) });
      console.log('[rperf] ' + JSON.stringify(R.rows[R.rows.length - 1]));
    }
  }
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.summary = R.rows.filter(Boolean).map((r) => r.calls != null ? `${r.view}: ${r.calls}c ${Math.round(r.tris / 1000)}k prog${r.programs} tex${r.tex}/${r.texMB}MB geo${r.geos} ren${r.renMs}ms cull${r.cullMs}` : `${r.view}: med ${r.callsMed}c/${Math.round(r.trisMed / 1000)}k max ${r.callsMax}c/${Math.round(r.trisMax / 1000)}k ren${r.renMs}`);
for (const r of R.rows) if (r) delete r.top_unused;
Q.finish();
