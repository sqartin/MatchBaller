// Distance fog / pop check (full game). Per view (long street, second street, Bosphorus bridge, high point) × look
// (day, dusk, night, rain): screenshot + draw calls / triangles; the start view (player after New Game, real camera
// rig) for the perf census; then a "drive" along a long street and a pan from the high point, comparing consecutive
// frames block by block in the upper half of the screen (far geometry) — a pop is a block whose colour jumps while
// the camera moves only a little. Worst pairs are saved as screenshots.
//   node tools/harness.mjs tests/harness/fog_views.js --mobile --quality potato --seconds 1500 --name fog_potato_after
// window.__fogLooks = ['day', ...] narrows the looks (set via ?looks= not available — edit LOOKS below when needed).
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R } = Q;
const renderer = game.renderer, gl = renderer.getContext(), cam = game.camera;
const L = game.world.layout;
const px1 = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);

const distKey = (x, z) => { const d = game.world.districtAt(x, z); return d && (d.key || d.id); };
function streetView(name, keys, minLen = 30) {
  // the longest straight street / avenue of the districts: the far end is near the draw distance
  let best = null, bs = -1;
  for (const e of L.edges) {
    if (!['street', 'avenue'].includes(e.kind) || e.ya > 0 || e.yb > 0 || e.length < minLen) continue;
    const mx = (e.ax + e.bx) / 2, mz = (e.az + e.bz) / 2;
    if (!keys.includes(distKey(mx, mz))) continue;
    const s = e.length;
    if (s > bs) { bs = s; best = e; }
  }
  if (!best) return null;
  return { name, px: best.ax, pz: best.az, dx: best.dirX, dz: best.dirZ, back: 2, up: 2.3, len: best.length };
}
const views = [streetView('street', ['sultanahmet', 'fatih', 'beyoglu', 'kadikoy']), streetView('avenue', ['levent', 'sisli', 'besiktas'])];
{ const br = L.bridges && L.bridges[0]; if (br) views.push({ name: 'bosphorus', px: br.ax + (br.bx - br.ax) * 0.3, pz: br.z + 3, dx: 1, dz: 0.15, back: 6, up: 2.5 }); }
{ const g = L.landmarks.find((l) => l.type === 'galata_tower'); if (g) views.push({ name: 'high', px: g.x + 40, pz: g.z - 60, dx: -0.3, dz: 1, back: 60, up: 110, pitch: -0.12, abs: true }); }
const LOOKS = { day: { hour: 13, w: 'clear' }, dusk: { hour: 19.7, w: 'clear' }, night: { hour: 23, w: 'clear' }, rain: { hour: 14, w: 'rain' } };

let view = null, yawOff = 0, fwd = 0;
function applyCam() {
  if (!view) return;
  const n = Math.hypot(view.dx, view.dz) || 1;
  const c0 = Math.cos(yawOff), s0 = Math.sin(yawOff);
  const dx = (view.dx * c0 - view.dz * s0) / n, dz = (view.dx * s0 + view.dz * c0) / n;
  const bx = view.dx / n, bz = view.dz / n;
  const gx = view.px + bx * fwd, gz = view.pz + bz * fwd;
  const gy = game.world.surfaceY ? game.world.surfaceY(gx, gz) : game.world.heightAt(gx, gz);
  const x = gx - bx * view.back, z = gz - bz * view.back, y = (view.abs ? 0 : gy) + view.up;
  cam.position.set(x, y, z);
  const pitch = view.pitch ?? -0.03;
  cam.lookAt(x + dx * 30, y + Math.tan(pitch) * 30, z + dz * 30);
  cam.updateMatrixWorld(true);
  game.sky.setShadowFocus?.({ x: gx, y: gy, z: gz });
}
const stat = () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles });
const fogInfo = () => { const f = game.scene.fog; return f ? { near: Math.round(f.near), far: Math.round(f.far), col: f.color.getHexString() } : null; };

// ---- frame capture (drawing buffer, downsampled to 16 px blocks, upper 60 % of the screen)
const BS = 12;
function grab() {
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const buf = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const bw = Math.floor(w / BS), bh = Math.floor(h / BS);
  const out = new Float32Array(bw * bh * 3);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let r = 0, g = 0, b = 0;
    for (let y = 0; y < BS; y++) { let o = ((by * BS + y) * w + bx * BS) * 4; for (let x = 0; x < BS; x++, o += 4) { r += buf[o]; g += buf[o + 1]; b += buf[o + 2]; } }
    const k = (by * bw + bx) * 3, nn = BS * BS; out[k] = r / nn; out[k + 1] = g / nn; out[k + 2] = b / nn;
  }
  return { out, bw, bh };
}
// pop score between two frames: in the far band (rows 45..80 % from the bottom = above the horizon line ± a bit),
// the largest block colour jump minus the median jump (global camera motion)
function popScore(a, b) {
  const d = [];
  for (let by = Math.floor(a.bh * 0.45); by < Math.floor(a.bh * 0.7); by++) for (let bx = Math.floor(a.bw * 0.2); bx < Math.floor(a.bw * 0.8); bx++) {
    const k = (by * a.bw + bx) * 3;
    d.push(Math.abs(a.out[k] - b.out[k]) + Math.abs(a.out[k + 1] - b.out[k + 1]) + Math.abs(a.out[k + 2] - b.out[k + 2]));
  }
  d.sort((x, y) => x - y);
  return { max: Math.round(d[d.length - 1]), p99: Math.round(d[Math.floor(d.length * 0.99)]), med: Math.round(d[d.length >> 1]) };
}
const render = () => { applyCam(); game.render(1 / 60); sync(); };

async function look(v, key) {
  const lk = LOOKS[key];
  game.sky.setWeather?.(lk.w, 0);
  game.sky.setTime(lk.hour);
  await Q.run(0.6);
  render(); render();
  const s = stat();
  await window.__shot(`${game.quality.name}_${v.name}_${key}`);
  return { view: v.name, look: key, ...s, fog: fogInfo() };
}

async function sequence(v, label, step) {
  // N frames, camera moves a little each frame (step(i) sets fwd / yawOff), world advances 1/30 s per frame
  view = v; fwd = 0; yawOff = 0; step(0);
  await Q.run(2);
  render(); render();
  let prev = grab(); const scores = []; let worst = -1, wi = 0;
  for (let i = 1; i <= 64; i++) {
    step(i);
    game.advance(1 / 30); render();
    const cur = grab();
    const sc = popScore(prev, cur); scores.push(sc.max - sc.med);
    if (sc.max - sc.med > worst) { worst = sc.max - sc.med; wi = i; }
    prev = cur;
    if (i % 16 === 0) await window.__shot(`${game.quality.name}_${label}_f${i}`);
    await Q.yieldNow();
  }
  const sorted = [...scores].sort((a, b) => a - b);
  return { label, worst, worstFrame: wi, p90: sorted[Math.floor(sorted.length * 0.9)], mean: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length), over40: scores.filter((s) => s > 40).length, top: [...scores.map((v, k) => [v, k + 1])].sort((a, b) => b[0] - a[0]).slice(0, 4) };
}

R.quality = game.quality.name; R.rows = []; R.seq = [];
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(6);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  game.sky.setTimePaused?.(true);
  game.sky.setWeather?.('clear', 0);
  game.sky.setTime(13);
  await Q.run(2);
  game.uiRoot.style.visibility = 'hidden';
  for (let i = 0; i < 3; i++) { game.render(1 / 60); sync(); }
  R.start = { ...stat(), fog: fogInfo(), quality: game.quality.name, dd: game.quality.drawDistance };
  await window.__shot(`${game.quality.name}_start`);
  if (game.cameraRig && !game.cameraRig.isStub) game.cameraRig.lateUpdate = () => {};
  game.addSystem('fogCam', { lateUpdate: applyCam });
  const looks = globalThis.__fogLooks || Object.keys(LOOKS);
  for (const v of views) {
    if (!v) continue;
    view = v; fwd = 0; yawOff = 0;
    Q.putFoot(v.px, v.pz, Math.atan2(v.dx, v.dz));
    await Q.run(3);
    for (const k of looks) { try { R.rows.push(await look(v, k)); } catch (err) { R.fails.push(v.name + k + ': ' + (err && err.stack || err)); } }
    console.log('[fog_views] ' + v.name + ' ' + JSON.stringify(R.rows.slice(-looks.length).map((r) => [r.look, r.calls, r.tris])));
  }
  game.sky.setWeather?.('clear', 0); game.sky.setTime(13);
  const st = views[0], hi = views.find((v) => v && v.name === 'high');
  // drive along the street at rooftop height (above the traffic, so the far end dominates the measured band)
  const roof = st && { ...st, up: 16, pitch: -0.02 };
  if (st) { Q.putFoot(st.px, st.pz, 0); R.seq.push(await sequence(roof, 'drive', (i) => { fwd = i * 2; })); }
  if (hi) { Q.putFoot(hi.px, hi.pz, 0); R.seq.push(await sequence(hi, 'fly', (i) => { fwd = i * 3; })); }
  const bo = views.find((v) => v && v.name === 'bosphorus');
  if (bo) { Q.putFoot(bo.px, bo.pz, 0); R.seq.push(await sequence({ ...bo, up: 30, pitch: -0.02 }, 'bridge', (i) => { fwd = i * 3; })); }
  game.sky.setTime(21.5);
  if (st) { Q.putFoot(st.px, st.pz, 0); R.seq.push(await sequence(roof, 'drive_night', (i) => { fwd = i * 2; })); }
  console.log('[fog_views] seq ' + JSON.stringify(R.seq));
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
