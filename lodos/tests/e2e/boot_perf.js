// e2e (built game): boot + first 30 s of play on a throttled CPU (rendering off while measuring, like cpu_perf.js).
//   node build.mjs && node tools/e2e.mjs tests/e2e/boot_perf.js --name bp --mobile --quality potato --cpu 6 --timeout 400
// Reports the init times per system (game.profiler.initMs, + 'bake' = world bake fetch), whether the world came from the
// build-time bake, new-game time, then per 5 s window of play: long tasks (> 50 ms), rAF gaps > 50 ms, lod.lateUpdate
// avg / max, heap growth; a start-view screenshot ('start') for before / after comparisons.
const R = { throttle: window.__cpuThrottle || 1, bootMsSinceNav: Math.round(performance.now()), initMs: game.profiler.initMs, baked: !!(game.world.data && game.world.data.baked) };
console.log('INIT', JSON.stringify(Object.entries(game.profiler.initMs).filter((e) => e[1] >= 20).sort((a, b) => b[1] - a[1])), 'baked', R.baked);
const prof = game.profiler;
const mon = { long: 0, longMs: 0, longMax: 0, f50: 0, last: 0, run: true };
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { mon.long++; mon.longMs += e.duration; if (e.duration > mon.longMax) mon.longMax = e.duration; } }).observe({ entryTypes: ['longtask'] }); } catch (e) { R.noLongTask = true; }
const loop = (t) => { if (!mon.run) return; if (mon.last && t - mon.last > 50) mon.f50++; mon.last = t; requestAnimationFrame(loop); };
requestAnimationFrame(loop);
const heap = () => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0);
await sleep(1000);
const tNG = performance.now();
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
R.newGameMs = Math.round(performance.now() - tNG);
if (game.missions.active) game.missions.abort();
if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
if (game.paused) game.setPaused(false);
const realRender = game.render.bind(game);
if (!window.__withRender) game.render = () => {};
prof.enabled = true;
R.windows = [];
let tot = { long: 0, longMs: 0, f50: 0 };
for (let w = 0; w < 6; w++) {
  Object.assign(mon, { long: 0, longMs: 0, longMax: 0, f50: 0 }); prof.reset();
  const h0 = heap(), t0 = performance.now();
  await sleep(5000);
  const dt = (performance.now() - t0) / 1000, tab = prof.table(), lod = tab.find((r) => r.key === 'lod.lateUpdate') || { avg: 0, max: 0 };
  const top = {}; for (const r of tab.slice(0, 6)) top[r.key] = [r.avg, r.max];
  const row = { t: (w + 1) * 5, cpu: +(prof.frameMs / Math.max(1, prof.frames)).toFixed(2), long: mon.long, longMs: Math.round(mon.longMs), longMax: Math.round(mon.longMax), gaps50: mon.f50, lod: [lod.avg, lod.max], heapMBs: +((heap() - h0) / dt).toFixed(2), top };
  R.windows.push(row); tot.long += mon.long; tot.longMs += mon.longMs; tot.f50 += mon.f50;
  console.log('WIN', JSON.stringify(row));
}
R.first30 = { long: tot.long, longMs: Math.round(tot.longMs), gaps50: tot.f50 };
console.log('FIRST30', JSON.stringify(R.first30), 'newGameMs', R.newGameMs, 'lodStats', JSON.stringify({ buildMs: game.lod.stats.buildMs, ready: game.lod.stats.ready, terBuildMs: game.lod.stats.terBuildMs }));
game.render = realRender;
mon.run = false;
await sleep(400);
await shot('start');
assert(game.errors.length === 0, 'game.errors empty: ' + JSON.stringify(game.errors.slice(0, 3)));
return R;
