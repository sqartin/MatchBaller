// postfx visual + numeric verification. Run: node tools/harness.mjs tests/harness/postfx.js --seconds 120 [--mobile] [--portrait]
// Screenshots: A/B (direct vs composer, bloom off vs on), gameplay states, quality presets, night, resize, context loss.
// Numbers: bloom only on bright emitters, composer ACES/sRGB identical to the renderer path, NaN containment.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createPostfx } from '../../src/fx/postfx.js';
import { buildPostfxScene, readProbeAvg, CAMERA, STRIP_INTENSITIES } from './postfxScene.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, postfx: createPostfx }, { camera: CAMERA, start: false });
const fx = game.postfx;
const test = buildPostfxScene(game);
const P = test.probes;
const result = { checks: {}, info: {} };
const NEUTRAL = { tint: 0, contrast: 0, vignette: 0, grain: 0, saturation: 1 };
const DEFAULT = { ...fx.tune() };

const frame = (n = 1) => { for (let i = 0; i < n; i++) game.render(1 / 60); };
const setPostfx = (on) => { game.quality.postfx = on; game.events.emit('quality:changed', game.quality); };
const maxDiff = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
const lum = (c) => +(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toFixed(1);
async function shot(label) { frame(2); await __shot(label); }
function reset() {
  fx.tune(DEFAULT); fx.setSpeed(0); fx.setSaturation(1); fx.setExposure(1); fx.setDamage(0);
  frame(1); fx.snap(); fx.setDamage(0); fx.snap();
}

game.setQuality('medium');
game.advance(0.2);
reset();
result.info.medium = { ...fx.info };

// ---------------------------------------------------------------- A/B: direct vs composer
await shot('01_medium_composer');
setPostfx(false);
result.info.direct = { ...fx.info };
await shot('02_medium_direct');
frame(1);
const direct = {};
for (const k of ['whiteWall', 'darkWall', 'strip0.5', 'strip1', 'strip2', 'strip4']) direct[k] = readProbeAvg(game, P[k]);
setPostfx(true);

// composer with the grade neutralised (and FXAA off) must reproduce the renderer's ACES + sRGB exactly: no double conversion
game.quality.fxaa = false; setPostfx(true);
fx.tune({ ...NEUTRAL, bloom: 0 }); frame(2);
const neutral = {};
for (const k in direct) neutral[k] = readProbeAvg(game, P[k]);
result.checks.toneMappingParity = { direct, neutral, maxDiff: Math.max(...Object.keys(direct).map((k) => maxDiff(direct[k], neutral[k]))) };
game.quality.fxaa = true; setPostfx(true);
fx.tune({ ...NEUTRAL, bloom: 0 }); frame(2);

// ---------------------------------------------------------------- bloom only on bright emitters
const bloomKeys = ['whiteWall', 'darkWall', 'neonMagentaHalo', 'neonBlueHalo', 'headlightHalo', ...STRIP_INTENSITIES.map((k) => `halo${k}`)];
const off = {}, on = {};
for (const k of bloomKeys) off[k] = readProbeAvg(game, P[k]);
await shot('03_bloom_off_neutral');
fx.tune({ bloom: DEFAULT.bloom }); frame(2);
for (const k of bloomKeys) on[k] = readProbeAvg(game, P[k]);
await shot('04_bloom_on_neutral');
const gain = {};
for (const k of bloomKeys) gain[k] = +(lum(on[k]) - lum(off[k])).toFixed(1);
result.checks.bloomGain = gain;
reset();

// ---------------------------------------------------------------- gameplay states
fx.setDamage(0.45); fx.snap(); await shot('05_damage_045');
fx.setDamage(1); fx.snap(); await shot('06_damage_100');
// self release: 1.5 s without re-asserting must clear it
fx.setDamage(1); fx.snap();
for (let i = 0; i < 20; i++) fx.render(0.1);
result.checks.damageReleased = +fx.state.damage.toFixed(3);
reset();
fx.setSpeed(0.5); fx.snap(); await shot('07_speed_050');
fx.setSpeed(1); fx.snap(); await shot('08_speed_100');
reset();
fx.setSaturation(0.1); fx.snap(); await shot('09_saturation_010_wasted');
fx.setSaturation(1.2); fx.snap(); await shot('10_saturation_120');
reset();
fx.setExposure(0.45); fx.snap(); await shot('11_exposure_045');
fx.setExposure(2.2); fx.snap(); await shot('12_exposure_220');
reset();
// smoothing: a step must not pop
fx.setSaturation(0.1); fx.setSpeed(1); fx.setExposure(2);
fx.render(1 / 60);
result.checks.smoothAfterOneFrame = { saturation: +fx.state.saturation.toFixed(3), speed: +fx.state.speed.toFixed(3), exposure: +fx.state.exposure.toFixed(3) };
// garbage in must be ignored / clamped
fx.setSaturation(NaN); fx.setSpeed(Infinity); fx.setExposure(-5); fx.setDamage('x'); fx.setDamage(7); fx.snap();
result.checks.sanitised = { ...fx.state };
reset();

// ---------------------------------------------------------------- night: emitters carry the picture
test.setNight(true);
await shot('13_night_composer');
setPostfx(false); await shot('14_night_direct'); setPostfx(true);
fx.setSpeed(1); fx.snap(); await shot('15_night_speed'); reset();
test.setNight(false);

// ---------------------------------------------------------------- NaN containment
test.nan.visible = true;
frame(2);
result.checks.nan = { patch: readProbeAvg(game, P.nanPatch), neighbour: readProbeAvg(game, P.nanNeighbour, 1), wall: readProbeAvg(game, P.whiteWall) };
await shot('16_nan_patch');
test.nan.visible = false;

// ---------------------------------------------------------------- quality presets
for (const name of ['low', 'high', 'ultra', 'medium']) {
  game.setQuality(name);
  reset();
  result.info[name] = { ...fx.info, drawCalls: 0, pixelRatio: +game.viewport.pixelRatio.toFixed(2) };
  frame(2);
  game.render(1 / 60);
  result.info[name].drawCalls = game.stats.drawCalls;
  if (name !== 'medium') await shot(`20_quality_${name}`);
}
// low-end fallback feedback (CSS overlays + canvas filter)
game.setQuality('low');
fx.setDamage(0.8); fx.snap(); await shot('21_low_damage');
fx.setDamage(0); fx.snap(); fx.setSpeed(1); fx.snap(); await shot('22_low_speed');
fx.setSpeed(0); fx.setSaturation(0.1); fx.snap(); await shot('23_low_wasted');
result.checks.lowFallback = { filter: game.canvas.style.filter, layer: !!document.getElementById('postfx-layer') };
reset();
game.setQuality('medium');
reset();
result.checks.fallbackCleared = { filter: game.canvas.style.filter, damageDisplay: getComputedStyle(document.querySelector('#postfx-layer .postfx-damage')).display };

// ---------------------------------------------------------------- resize mid-run (viewport change through game.resize())
const root = game.root;
const sizes = [[640, 300, '30_resize_640x300'], [300, 520, '31_resize_portrait_300x520']];
result.checks.resize = [];
for (const [w, h, label] of sizes) {
  root.style.width = `${w}px`; root.style.height = `${h}px`; root.style.right = 'auto'; root.style.bottom = 'auto';
  game.resize();
  frame(2);
  result.checks.resize.push({ css: [w, h], buffer: [fx.info.width, fx.info.height], bloom: [fx.info.bloomWidth, fx.info.bloomHeight] });
  await shot(label);
}
root.style.width = ''; root.style.height = ''; root.style.right = ''; root.style.bottom = '';
game.resize();
// adaptive scale changes resize the chain too
game.setRenderScale(0.6); frame(2);
result.checks.renderScale06 = { buffer: [fx.info.width, fx.info.height], bloom: [fx.info.bloomWidth, fx.info.bloomHeight] };
await shot('32_renderscale_060');
game.setRenderScale(1); frame(2);

// ---------------------------------------------------------------- context loss / restore
const lose = game.renderer.getContext().getExtension('WEBGL_lose_context');
if (lose) {
  lose.loseContext();
  await new Promise((r) => setTimeout(r, 120));
  frame(1);
  lose.restoreContext();
  await new Promise((r) => setTimeout(r, 250));
  frame(3);
  result.checks.contextRestored = { lost: !!game.contextLost, mode: fx.info.mode, wall: readProbeAvg(game, P.whiteWall) };
  await shot('40_after_context_restore');
} else result.checks.contextRestored = 'WEBGL_lose_context unavailable';

// ---------------------------------------------------------------- dispose / re-create
fx.dispose();
result.checks.disposed = { layer: !!document.getElementById('postfx-layer'), css: !!document.getElementById('postfx-css'), filter: game.canvas.style.filter };
frame(2);   // lazily rebuilds
result.checks.rebuiltAfterDispose = fx.info.mode;
await shot('41_final');

result.errors = game.errors.length;
window.__harnessResult = result;
window.__harnessDone = true;
