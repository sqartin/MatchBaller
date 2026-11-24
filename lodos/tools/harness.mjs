#!/usr/bin/env node
// Dev harness: bundle ONE entry module, run it in headless Chromium (software WebGL), report
// console output / errors / window.__harnessResult and save screenshots you can open with the Read tool.
//
//   node tools/harness.mjs tests/harness/<name>.js [--name <name>] [--seconds 4] [--shots 1]
//                          [--width 960] [--height 540] [--mobile] [--portrait] [--quality medium]
//
// Inside the entry you may use:
//   window.__harnessResult = {...}      JSON printed at the end
//   window.__harnessDone = true         finish early (otherwise runs for --seconds)
//   await window.__shot('label')        take a screenshot right now  → .harness/<name>/label.png
//   await window.__touch([{id:1,x:100,y:300}], 'start'|'move'|'end')   synthesize real multi-touch
//   await window.__key('KeyW','down'|'up')   real keyboard events;  await window.__mouse('move'|'down'|'up', x, y)
// Software rendering is SLOW (a few fps). Drive logic with game.advance(seconds) instead of waiting in real time.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { standaloneHTML } from './shell.mjs';
import { serveWithAssets } from './assetManifest.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const entry = argv.find((a) => !a.startsWith('--'));
if (!entry) { console.error('usage: node tools/harness.mjs <entry.js> [options]'); process.exit(2); }
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const flag = (k) => argv.includes('--' + k);
const name = opt('name', path.basename(entry).replace(/\.[^.]+$/, ''));
const seconds = parseFloat(opt('seconds', '4'));
const shots = parseInt(opt('shots', '1'), 10);
const mobile = flag('mobile');
const portrait = flag('portrait');
let width = parseInt(opt('width', mobile ? '844' : '960'), 10);
let height = parseInt(opt('height', mobile ? '390' : '540'), 10);
if (portrait) [width, height] = [Math.min(width, height), Math.max(width, height)];
const quality = opt('quality', '');
const outDir = path.join(root, '.harness', name);
await mkdir(outDir, { recursive: true });

try {
  // ESM output so entries may use top-level await; wrapped in an async IIFE to run from file://
  const out = await build({
    entryPoints: [path.resolve(entry)], bundle: true, format: 'esm', target: 'es2022', write: false,
    logLevel: 'warning', define: { __DEV__: 'true' },
  });
  const code = out.outputFiles[0].text.replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
  await writeFile(path.join(outDir, 'bundle.js'),
    `(async () => {\n${code}\n})().catch((e) => { console.error('[harness entry] ' + (e && e.stack || e)); window.__harnessDone = true; });\n`);
} catch (err) { console.error('[harness] BUILD FAILED', err && err.message ? err.message.split('\n')[0] : ''); process.exit(1); }
await writeFile(path.join(outDir, 'index.html'), standaloneHTML('<script src="bundle.js"></script>', { fonts: false }));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const context = await browser.newContext({
  viewport: { width, height }, deviceScaleFactor: 1, hasTouch: mobile, isMobile: mobile,
  userAgent: mobile ? 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' : undefined,
});
const page = await context.newPage();
await page.route('**/*', (route) => { const u = route.request().url(); return (u.startsWith('file:') || u.startsWith('http://127.0.0.1')) ? route.continue() : route.abort(); });
const logs = []; const errors = [];
page.on('console', (m) => { const t = m.type(); const line = `[${t}] ${m.text()}`; logs.push(line); if (t === 'error') errors.push(line); });
page.on('pageerror', (e) => { errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`); });
let shotN = 0;
const snap = async (label) => { const f = path.join(outDir, `${label || 'shot-' + (++shotN)}.png`); await page.screenshot({ path: f }); return f; };
const saved = [];
await page.exposeFunction('__shot', async (label) => { saved.push(await snap(String(label || '').replace(/[^\w.-]+/g, '_') || undefined)); return true; });
const cdp = await context.newCDPSession(page);
await page.exposeFunction('__touch', async (points, phase) => {
  const type = phase === 'start' ? 'touchStart' : phase === 'end' ? 'touchEnd' : phase === 'cancel' ? 'touchCancel' : 'touchMove';
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: (points || []).map((p) => ({ x: p.x, y: p.y, id: p.id || 0, radiusX: 8, radiusY: 8, force: 1 })) });
  return true;
});
await page.exposeFunction('__key', async (code, phase) => { if (phase === 'up') await page.keyboard.up(code); else await page.keyboard.down(code); return true; });
await page.exposeFunction('__mouse', async (phase, x, y) => {
  if (phase === 'move') await page.mouse.move(x, y); else if (phase === 'down') await page.mouse.down(); else await page.mouse.up(); return true;
});
if (quality) await page.addInitScript((q) => { try { localStorage.setItem('lodos.settings.v1', JSON.stringify({ quality: q, adaptiveResolution: false })); } catch (e) {} }, quality);
else await page.addInitScript(() => { try { if (!localStorage.getItem('lodos.settings.v1')) localStorage.setItem('lodos.settings.v1', JSON.stringify({ adaptiveResolution: false })); } catch (e) {} });

const t0 = Date.now();
const srv = await serveWithAssets(outDir, path.join(root, 'assets'));
await page.goto(srv.url + 'index.html');
const deadline = t0 + seconds * 1000;
let nextShot = shots > 1 ? t0 + (seconds * 1000) / shots : Infinity;
while (Date.now() < deadline) {
  await page.waitForTimeout(100);
  if (await page.evaluate(() => window.__harnessDone === true).catch(() => false)) break;
  if (Date.now() >= nextShot && shotN < shots - 1) { saved.push(await snap()); nextShot += (seconds * 1000) / shots; }
}
if (shots > 0) saved.push(await snap(shots > 1 ? undefined : 'final'));
const result = await page.evaluate(() => {
  const g = window.__LODOS;
  return {
    result: window.__harnessResult === undefined ? null : window.__harnessResult,
    gameErrors: g && g.errors ? g.errors : [],
    stats: g && g.stats ? { fps: +g.stats.fps.toFixed(1), drawCalls: g.stats.drawCalls, triangles: g.stats.triangles } : null,
  };
}).catch((e) => ({ result: null, gameErrors: [{ message: 'evaluate failed: ' + e.message }], stats: null }));
await browser.close();
await srv.close();

const MAXLOG = 60;
console.log(`[harness] ${name}  ${width}x${height}${mobile ? ' mobile' : ''}  ran ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (logs.length) { console.log(`--- console (${logs.length}) ---`); console.log(logs.slice(0, MAXLOG).join('\n')); if (logs.length > MAXLOG) console.log(`... ${logs.length - MAXLOG} more`); }
if (result.stats) console.log('--- stats ---\n' + JSON.stringify(result.stats));
console.log('--- result ---\n' + JSON.stringify(result.result, null, 1));
if (saved.length) console.log('--- screenshots ---\n' + saved.join('\n'));
const bad = errors.length + result.gameErrors.length;
if (bad) {
  console.log(`--- ERRORS (${bad}) ---`);
  for (const e of errors.slice(0, 20)) console.log(e);
  for (const e of result.gameErrors.slice(0, 20)) console.log(`[game.errors] ${e.system || ''}.${e.hook || ''}: ${e.message}\n${e.stack || ''}`);
  process.exit(1);
}
console.log('[harness] OK — no errors');
