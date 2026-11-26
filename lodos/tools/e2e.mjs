#!/usr/bin/env node
// End-to-end runner for the BUILT game (dist/). Loads dist/index.html in headless Chromium, runs a scenario
// script inside the page against window.__LODOS and reports errors + screenshots (.harness/e2e/<name>/).
//
//   node tools/e2e.mjs [scenario.js] [--name n] [--mobile] [--portrait] [--width W --height H] [--quality q] [--timeout 120] [--cpu 4]
//   --bootprofile  CDP CPU profile from navigation to game.ready → <out>/boot.cpuprofile
//   --cpuprofile  sets window.__wantProfile (scenarios then record CDP CPU profiles through __cpuProfile)
//   --cpu N   Chrome DevTools CPU throttling (Emulation.setCPUThrottlingRate) to approximate a weak phone CPU; the
//             scenario sees it as window.__cpuThrottle. Boot time to ready is printed as [e2e] boot ms.
//
// A scenario file is plain JS evaluated in the page as the body of an async function with these in scope:
//   game            window.__LODOS
//   shot(label)     save a screenshot
//   sleep(ms)       real-time wait (rendering continues)
//   touch(points, phase), key(code, phase), mouse(phase, x, y)   real input events
//   assert(cond, message)                                         collected as failures
//   log(...args)
// Whatever the scenario returns is printed as JSON. Without a scenario: boot, wait 3 s, screenshot.
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { serveWithAssets } from './assetManifest.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(['name', 'width', 'height', 'quality', 'timeout', 'page', 'cpu']);
const positional = [];
for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) { if (VALUE_FLAGS.has(argv[i].slice(2))) i++; } else positional.push(argv[i]); }
const scenarioFile = positional[0];
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const flag = (k) => argv.includes('--' + k);
const mobile = flag('mobile');
const portrait = flag('portrait');
let width = parseInt(opt('width', mobile ? '844' : '1280'), 10);
let height = parseInt(opt('height', mobile ? '390' : '720'), 10);
if (portrait) [width, height] = [Math.min(width, height), Math.max(width, height)];
const name = opt('name', scenarioFile ? path.basename(scenarioFile).replace(/\.[^.]+$/, '') : 'boot');
const timeout = parseFloat(opt('timeout', '180')) * 1000;
const quality = opt('quality', '');
const pageFile = opt('page', 'index.html');
const outDir = path.join(root, '.harness', 'e2e', name);
await mkdir(outDir, { recursive: true });

const jsFlags = process.env.E2E_JSFLAGS ? [`--js-flags=${process.env.E2E_JSFLAGS}`] : [];   // e.g. E2E_JSFLAGS=--allow-natives-syntax
const browser = await chromium.launch({ args: [...jsFlags, '--enable-precise-memory-info', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const context = await browser.newContext({
  viewport: { width, height }, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile,
  userAgent: mobile ? 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' : undefined,
});
const page = await context.newPage();
await page.route('**/*', (route) => { const u = route.request().url(); return (u.startsWith('file:') || u.startsWith('http://127.0.0.1')) ? route.continue() : route.abort(); });
const logs = []; const errors = [];
page.on('console', (m) => { const t = m.type(); const line = `[${t}] ${m.text()}`; if (!/GPU stall due to ReadPixels/.test(line)) logs.push(line); if (t === 'error' && !/net::ERR_FAILED/.test(line)) errors.push(line); });
page.on('pageerror', (e) => { errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`); });
const saved = [];
await page.exposeFunction('__shot', async (label) => { const f = path.join(outDir, `${String(label || 'shot').replace(/[^\w.-]+/g, '_')}.png`); await page.screenshot({ path: f }); saved.push(f); return true; });
const cdp = await context.newCDPSession(page);
const cpuRate = parseFloat(opt('cpu', '0')) || 0;
if (flag('cpuprofile')) await page.addInitScript(() => { window.__wantProfile = true; });
if (cpuRate > 1) { await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate }); await page.addInitScript((r) => { window.__cpuThrottle = r; }, cpuRate); }
await page.exposeFunction('__touch', async (points, phase) => {
  const type = phase === 'start' ? 'touchStart' : phase === 'end' ? 'touchEnd' : phase === 'cancel' ? 'touchCancel' : 'touchMove';
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: (points || []).map((p) => ({ x: p.x, y: p.y, id: p.id || 0, radiusX: 8, radiusY: 8, force: 1 })) });
  return true;
});
await page.exposeFunction('__key', async (code, phase) => { if (phase === 'up') await page.keyboard.up(code); else if (phase === 'press') await page.keyboard.press(code); else await page.keyboard.down(code); return true; });
await page.exposeFunction('__mouse', async (phase, x, y) => {
  if (phase === 'move') await page.mouse.move(x, y); else if (phase === 'down') await page.mouse.down(); else if (phase === 'click') await page.mouse.click(x, y); else await page.mouse.up(); return true;
});
// __cpuProfile('start') / __cpuProfile('stop', label, topN) → CDP sampling profile; returns the top functions by self time
// (name, file:line, self ms, %) and saves the raw .cpuprofile next to the screenshots. Build with --dev for readable names.
await page.exposeFunction('__cpuProfile', async (phase, label, topN) => {
  if (phase === 'start') { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); return true; }
  const { profile } = await cdp.send('Profiler.stop');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(outDir, `${String(label || 'cpu').replace(/[^\w.-]+/g, '_')}.cpuprofile`), JSON.stringify(profile));
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dts = profile.timeDeltas; let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const n = byId.get(profile.samples[i]); const dt = (dts[i] || 0) / 1000; total += dt;
    const cf = n.callFrame; const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + dt);
  }
  return { totalMs: Math.round(total), top: [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN || 40).map(([k, v]) => [k, +v.toFixed(1), +(100 * v / total).toFixed(1)]) };
});
// __heapProfile('start') / __heapProfile('stop', topN) → CDP allocation sampling: top allocating functions (KB sampled)
await page.exposeFunction('__heapProfile', async (phase, topN) => {
  if (phase === 'start') { await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }); return true; }
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  const agg = new Map();
  const walk = (n, chain) => {
    const cf = n.callFrame; const k = `${cf.functionName || '(anon)'} :${cf.lineNumber + 1}:${cf.columnNumber}`;
    if (n.selfSize) { const key = chain ? `${k} <- ${chain}` : k; agg.set(key, (agg.get(key) || 0) + n.selfSize); }
    for (const c of n.children || []) walk(c, k);
  };
  walk(profile.head, '');
  return [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN || 30).map(([k, v]) => [k, Math.round(v / 1024)]);
});
const settings = { adaptiveResolution: false };
if (quality) settings.quality = quality;
if (!flag('keep-save')) await page.addInitScript((s) => { try { localStorage.setItem('lodos.settings.v1', JSON.stringify(s)); } catch (e) {} }, settings);

const t0 = Date.now();
const srv = await serveWithAssets(path.join(root, 'dist'), path.join(root, 'assets'));
const tBoot = Date.now();
if (flag('bootprofile')) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
await page.goto(srv.url + pageFile);
let result = null; let failures = [];
try {
  await page.waitForFunction(() => window.__LODOS && window.__LODOS.ready, null, { timeout: Math.max(60000, cpuRate > 1 ? timeout : 0) });
  console.log(`[e2e] boot ms ${Date.now() - tBoot}${cpuRate > 1 ? ` (cpu x${cpuRate})` : ''}`);
  if (flag('bootprofile')) { const { profile } = await cdp.send('Profiler.stop'); const { writeFile } = await import('node:fs/promises'); await writeFile(path.join(outDir, 'boot.cpuprofile'), JSON.stringify(profile)); }
  const body = scenarioFile ? await readFile(path.resolve(scenarioFile), 'utf8') : 'await sleep(3000); await shot("boot"); return game.debug.snapshot();';
  const out = await Promise.race([
    page.evaluate(async (src) => {
      const game = window.__LODOS;
      const failures = [];
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction('game', 'shot', 'sleep', 'touch', 'key', 'mouse', 'assert', 'log', src);
      let value = null;
      try {
        value = await fn(game, (l) => window.__shot(l), (ms) => new Promise((r) => setTimeout(r, ms)), window.__touch, window.__key, window.__mouse,
          (c, m) => { if (!c) failures.push(String(m)); }, (...a) => console.log('[scenario]', ...a));
      } catch (e) { failures.push('scenario threw: ' + (e && e.stack || e)); }
      return { value, failures, gameErrors: game.errors || [], stats: game.stats };
    }, body),
    new Promise((_, rej) => setTimeout(() => rej(new Error('scenario timeout')), timeout)),
  ]);
  result = out.value; failures = out.failures;
  for (const e of out.gameErrors) errors.push(`[game.errors] ${e.system}.${e.hook}: ${e.message}\n${e.stack || ''}`);
  if (out.stats) console.log('--- stats ---\n' + JSON.stringify({ fps: +out.stats.fps.toFixed(1), drawCalls: out.stats.drawCalls, triangles: out.stats.triangles }));
} catch (err) {
  failures.push('runner: ' + err.message);
  try { await page.screenshot({ path: path.join(outDir, 'failure.png') }); saved.push(path.join(outDir, 'failure.png')); } catch (e) { /* ignore */ }
}
await browser.close();
await srv.close();

console.log(`[e2e] ${name}  ${width}x${height}${mobile ? ' mobile' : ''}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const MAXLOG = 80;
if (logs.length) { console.log(`--- console (${logs.length}) ---`); console.log(logs.slice(0, MAXLOG).join('\n')); if (logs.length > MAXLOG) console.log(`... ${logs.length - MAXLOG} more`); }
console.log('--- result ---\n' + JSON.stringify(result, null, 1));
if (saved.length) console.log('--- screenshots ---\n' + saved.join('\n'));
if (failures.length) { console.log(`--- FAILURES (${failures.length}) ---`); for (const f of failures) console.log(' ✗ ' + f); }
if (errors.length) { console.log(`--- ERRORS (${errors.length}) ---`); for (const e of errors.slice(0, 30)) console.log(e); }
if (failures.length || errors.length) process.exit(1);
console.log('[e2e] OK');
process.exit(0);
