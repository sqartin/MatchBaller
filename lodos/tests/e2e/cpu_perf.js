// e2e (built game): CPU-side cost per system on a throttled CPU (phone stand-in). Per scene: fps, per-system ms per
// frame (game.profiler), long tasks (> 50 ms, PerformanceObserver) and frames > 16.7 / 33 ms (rAF gaps), JS heap
// growth + estimated GC drops. Scenes: start view, dense street (Eski Çarşı clock square), fast drive on rails through
// the city, 3-star police chase while driving, forest, Boğaz in a speedboat.
//   node build.mjs && node tools/e2e.mjs tests/e2e/cpu_perf.js --name cpu --mobile --quality potato --cpu 4 --timeout 900
window.__profileRealtime = !!window.__wantProfile;
const R = { throttle: window.__cpuThrottle || 1, bootMsSinceNav: Math.round(performance.now()), initMs: game.profiler.initMs };
console.log('INIT', JSON.stringify(Object.entries(game.profiler.initMs).filter((e) => e[1] >= 20).sort((a, b) => b[1] - a[1])));
const prof = game.profiler;
const W = game.world;
// ---------------------------------------------------------------- frame / long-task / heap monitors
const mon = { gaps: [], long: 0, longMs: 0, heapDrops: 0, heapDropMB: 0, heapLast: 0, heapStart: 0, f16: 0, f33: 0, f50: 0, frames: 0, last: 0, run: true };
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { mon.long++; mon.longMs += e.duration; } }).observe({ entryTypes: ['longtask'] });
} catch (e) { R.noLongTask = true; }
const heap = () => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0);
function loop(t) {
  if (!mon.run) return;
  if (mon.last) {
    const d = t - mon.last; mon.frames++;
    if (d > 16.7 * 1.5) mon.f16++; if (d > 34) mon.f33++; if (d > 50) mon.f50++;
  }
  mon.last = t;
  const h = heap();
  if (mon.heapLast && h < mon.heapLast - 0.5) { mon.heapDrops++; mon.heapDropMB += mon.heapLast - h; }
  mon.heapLast = h;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
function resetMon() { Object.assign(mon, { long: 0, longMs: 0, heapDrops: 0, heapDropMB: 0, f16: 0, f33: 0, f50: 0, frames: 0 }); mon.heapStart = heap(); prof.reset(); }
// CPU-only mode (default): headless Chromium renders with SwiftShader on the CPU, which swamps every CPU number and
// makes the frame rate meaningless. While a scene is measured, game.render is a no-op, so fps / long tasks / hitches
// are the JS side alone (on a phone the GPU runs in parallel). window.__withRender = true keeps rendering.
const realRender = game.render.bind(game);
const noRender = () => {};
async function measure(label, sec, shotIt = true) {
  if (!window.__withRender) game.render = noRender;
  prof.enabled = true; resetMon();
  const rtProf = window.__cpuProfile && window.__profileRealtime;
  if (rtProf) { await window.__cpuProfile('start'); if (window.__heapProfile) await window.__heapProfile('start'); }
  const t0 = performance.now(), simT0 = game.time.elapsed;
  await sleep(sec * 1000);
  if (rtProf) {
    if (window.__heapProfile) { const h = await window.__heapProfile('stop', 30); R['rtheap_' + label] = h; console.log('RTHEAP', label, JSON.stringify(h)); }
    const p = await window.__cpuProfile('stop', 'rt_' + label, 25); R['rtprof_' + label] = p;
  }
  const dt = (performance.now() - t0) / 1000;
  const tab = prof.table();
  const tot = tab.reduce((a, r) => a + r.avg, 0);
  const sys = {};
  for (const r of tab.slice(0, 14)) sys[r.key] = [r.avg, r.max];
  R[label] = {
    fps: +(mon.frames / dt).toFixed(1), simRate: +((game.time.elapsed - simT0) / dt).toFixed(2),
    cpuMsPerFrame: +(prof.frameMs / Math.max(1, prof.frames)).toFixed(2), hooksMs: +tot.toFixed(2), longFramesCpu: prof.longFrames,
    gaps: { '>25ms': mon.f16, '>34ms': mon.f33, '>50ms': mon.f50 }, longTasks: mon.long, longTaskMs: Math.round(mon.longMs),
    heapMB: +heap().toFixed(1), heapGrowMBs: +((heap() - mon.heapStart + mon.heapDropMB) / dt).toFixed(2), gcDrops: mon.heapDrops,
    bodies: game.physics.world.bodies.length, vehicles: game.vehicles.list.length, chars: game.characters.list.length,
    sys,
  };
  console.log('SCENE', label, JSON.stringify(R[label]));
  game.render = realRender;
  if (shotIt) { await sleep(300); await shot(label); }
  const profOn = !!window.__wantProfile;
  if (profOn) await window.__cpuProfile('start');
  if (profOn && window.__heapProfile) await window.__heapProfile('start');
  bench(label);
  if (profOn && window.__heapProfile) { const h = await window.__heapProfile('stop', 25); R['heapprof_' + label] = h; console.log('HEAPPROF', label, JSON.stringify(h)); }
  if (profOn) { const p = await window.__cpuProfile('stop', label, 30); R['cpuprof_' + label] = p; console.log('CPUPROF', label, JSON.stringify(p)); }
}
// logic-only benchmark: 60 frames at 30 fps (2 fixed steps each), no rendering → stable CPU numbers per system
function bench(label, frames = 90) {
  game.stop(); prof.enabled = true; prof.reset();
  const h0 = heap(); const t0 = performance.now();
  let worst = 0;
  for (let i = 0; i < frames; i++) { const a = performance.now(); game.tick(1 / 30, false); const d = performance.now() - a; if (d > worst) worst = d; }
  const ms = (performance.now() - t0) / frames;
  const tab = prof.table(); const sys = {};
  for (const r of tab.slice(0, 16)) sys[r.key] = [r.avg, r.max];
  R['bench_' + label] = { msPerFrame: +ms.toFixed(2), worst: +worst.toFixed(1), allocKBperFrame: +((heap() - h0) * 1024 / frames).toFixed(1), sys };
  console.log('BENCH', label, JSON.stringify(R['bench_' + label]));
  game.start();
}
// ---------------------------------------------------------------- rails driver (kinematic car on a nav route)
let rail = null;
function railRoute(fromX, fromZ, toX, toZ) {
  const p = W.nav.findPath({ x: fromX, z: fromZ }, { x: toX, z: toZ });
  return p && p.length > 1 ? p : null;
}
function startRail(car, pts, speed) {
  rail = { car, pts, k: 1, x: pts[0].x, z: pts[0].z, speed, last: 0 };
  car.setMode('kinematic');
  const step = (t) => {
    if (!rail || rail.car !== car) return;
    const dt = rail.last ? Math.min(0.1, (t - rail.last) / 1000) : 0; rail.last = t;
    let move = rail.speed * dt * (game.time.scale || 1);
    while (move > 0 && rail.k < rail.pts.length) {
      const q = rail.pts[rail.k], dx = q.x - rail.x, dz = q.z - rail.z, d = Math.hypot(dx, dz);
      if (d <= move) { rail.x = q.x; rail.z = q.z; move -= d; rail.k++; } else { rail.x += dx / d * move; rail.z += dz / d * move; move = 0; }
    }
    if (rail.k >= rail.pts.length) { rail.pts.reverse(); rail.k = 1; }
    const q = rail.pts[Math.min(rail.k, rail.pts.length - 1)];
    car.setKinematic(rail.x, rail.z, Math.atan2(q.x - rail.x, q.z - rail.z), rail.speed);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function putFoot(x, z, yaw = 0) {
  const p = game.player;
  if (p.inVehicle) p.exitVehicle({ instant: true });
  const y = W.surfaceY ? W.surfaceY(x, z) : W.heightAt(x, z);
  p.teleport(x, y + 0.05, z, yaw);
}
const ready = async (x, z) => { if (W.streaming && W.streaming.ready) await W.streaming.ready(x, z, { timeout: 20 }); };
try {
  await sleep(1000);
  const tNG = performance.now();
  const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
  R.newGameMs = Math.round(performance.now() - tNG);
  if (game.missions.active) game.missions.abort();
  if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
  if (game.paused) game.setPaused(false);
  await sleep(3000);
  await measure('start', 8);
  // dense street
  const cs = W.poi('clock_square');
  await ready(cs.x + 6, cs.z + 6); putFoot(cs.x + 6, cs.z + 6, 0);
  await sleep(2500);
  await measure('street', 8);
  // drive fast through the city on rails
  const sp = W.findSpawn(game.player.position, { kind: 'car', min: 0, max: 80 }) || { x: cs.x, z: cs.z, yaw: 0 };
  const car = game.vehicles.spawn('sedan', { position: [sp.x, W.heightAt(sp.x, sp.z) + 0.6, sp.z], yaw: sp.yaw });
  game.player.enterVehicle(car, { instant: true });
  await sleep(500);
  const route = railRoute(sp.x, sp.z, 820, 600) || railRoute(sp.x, sp.z, -600, -216);
  R.route = route ? route.length : 0;
  if (route) startRail(car, route, 30);
  await sleep(1500);
  await measure('drive', 12);
  // 3-star chase while driving
  game.wanted.setLevel(3);
  await sleep(4000);
  await measure('chase', 12);
  R.chaseUnits = game.police.units ? game.police.units.length : null;
  game.wanted.clear(); rail = null;
  game.player.exitVehicle({ instant: true });
  // forest
  const FX = -3520, FZ = -2160;
  await ready(FX, FZ); putFoot(FX, FZ, Math.PI / 2);
  await sleep(3000);
  await measure('forest', 8);
  // Boğaz with a boat
  const fp = W.poi('ferry_pier');
  await ready(fp.x, fp.z); putFoot(fp.x, fp.z, -Math.PI / 2);
  await sleep(1500);
  const boat = game.devmenu && game.devmenu.cheats && game.devmenu.cheats.spawnBoat ? game.devmenu.cheats.spawnBoat('lodos23') : null;
  R.boat = !!boat;
  await sleep(1000);
  if (boat && game.player.vehicle === boat) { await key('KeyW', 'down'); }
  await sleep(1500);
  await measure('boat', 10);
  await key('KeyW', 'up');
} catch (e) { R.err = String(e && e.stack || e); }
mon.run = false;
const brief = {};
for (const k of ['start', 'street', 'drive', 'chase', 'forest', 'boat']) if (R[k]) brief[k] = { fps: R[k].fps, cpu: R[k].cpuMsPerFrame, long: R[k].longTasks, gaps50: R[k].gaps['>50ms'], heapGrow: R[k].heapGrowMBs, gc: R[k].gcDrops, bench: R['bench_' + k] && R['bench_' + k].msPerFrame, benchWorst: R['bench_' + k] && R['bench_' + k].worst, allocKB: R['bench_' + k] && R['bench_' + k].allocKBperFrame };
console.log('BRIEF', JSON.stringify(brief));
assert(game.errors.length === 0, 'game.errors empty');
return R;
