// postfx adaptive-resolution governor fed with synthetic frame times.
// Run: node tools/harness.mjs tests/harness/postfx_governor.js --seconds 60
// Each scenario models the device as fps = f(renderScale) and counts every render-scale change.
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createPostfx } from '../../src/fx/postfx.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, postfx: createPostfx }, { start: false });
const fx = game.postfx, gov = fx.governor;
const result = { checks: {}, pass: {} };
const r2 = (v) => Math.round(v * 100) / 100;

let trail = [];
let last = game.renderScale;
game.events.on('resize', () => { if (game.renderScale !== last) { last = game.renderScale; trail.push(r2(last)); } });

/** Run `seconds` of frames whose rate is model(renderScale) fps; returns the scale trail. */
function run(seconds, model) {
  trail = [];
  let t = 0;
  while (t < seconds) {
    const dt = 1 / model(game.renderScale);
    gov.sample(dt);
    t += dt;
  }
  return { scale: r2(game.renderScale), changes: trail.length, trail: trail.slice(0, 24), fps: Math.round(gov.fps), phase: gov.phase };
}
function fresh() {
  game.settings.adaptiveResolution = true;
  gov.setEnabled(true);
  game.setRenderScale(1);
  gov.reset();
  last = game.renderScale;
}
const gpuBound = (fpsAtFull) => (s) => Math.min(60, fpsAtFull / (s * s));     // fill-rate limited, vsync capped

// 1. warm-up: the first 4 s are ignored however slow they are
fresh();
result.checks.warmup = run(3.8, () => 20);
result.pass.warmup = result.checks.warmup.changes === 0 && result.checks.warmup.scale === 1;

// 2. heavy GPU load: steps down by 0.1 until the frame rate is acceptable, then holds for minutes
fresh();
const down = run(40, gpuBound(26));
const hold = run(240, gpuBound(26));
result.checks.lowers = { down, hold };
// (one +0.05 probe back up is allowed once the frame rate has headroom; every step down must be exactly 0.1)
result.pass.lowers = down.scale < 1 && down.fps >= 42
  && down.trail.every((s, i, a) => i === 0 || Math.abs(a[i - 1] - s - 0.1) < 0.011 || Math.abs(s - a[i - 1] - 0.05) < 0.011);
result.pass.noOscillation = hold.changes <= 4;

// 3. the load disappears: climbs back to 1 in steps of 0.05 and stays there
const up = run(120, () => 60);
const steady = run(120, () => 60);
result.checks.restores = { up, steady };
result.pass.restores = up.scale === 1 && steady.changes === 0 && up.trail.every((s, i, a) => i === 0 || Math.abs(s - a[i - 1] - 0.05) < 0.011);

// 4. floor: an impossible load stops at 0.55 and never goes below
fresh();
const floor = run(120, gpuBound(9));
result.checks.floor = floor;
result.pass.floor = floor.scale === 0.55 && Math.min(1, ...floor.trail) >= 0.55;

// 5. CPU-bound 30 fps (resolution buys nothing): pixels are handed back instead of blurring for no gain
fresh();
// (two futile steps, then restored; the next attempt only comes after a back-off that doubles each time)
const cpu = run(60, () => 30);
const cpuLong = run(600, () => 30);
result.checks.cpuBound = { cpu, cpuLong };
result.pass.cpuBound = cpu.scale === 1 && cpu.changes === 3 && cpu.phase === 'backoff' && cpuLong.changes <= 9;

// 6. marginal device (fine at 0.9, too slow at 0.95+): must not ping-pong
fresh();
const marginal = run(600, (s) => (s > 0.92 ? 38 : 60));
result.checks.marginal = marginal;
result.pass.marginal = marginal.changes <= 12 && marginal.scale <= 0.95;

// 7. dead band (48 fps): nothing happens
fresh();
const band = run(120, () => 48);
result.checks.deadBand = band;
result.pass.deadBand = band.changes === 0;

// 8. paused frames and absurd samples are ignored
fresh();
run(5, () => 60);
game.paused = true;
const paused = run(30, () => 15);
game.paused = false;
trail = [];
for (const dt of [NaN, -1, 0, Infinity, 5]) for (let i = 0; i < 200; i++) gov.sample(dt);
result.checks.paused = { ...paused, garbageChanges: trail.length };
result.pass.paused = paused.changes === 0 && trail.length === 0 && game.renderScale === 1;

// 9. settings: switching the option off restores full resolution and stops the governor; back on re-arms it
fresh();
run(40, gpuBound(26));
const before = r2(game.renderScale);
game.setSetting('adaptiveResolution', false);
const offScale = r2(game.renderScale);
const off = run(60, () => 20);
game.setSetting('adaptiveResolution', true);
const on = run(40, gpuBound(26));
result.checks.setting = { before, offScale, off, on };
result.pass.setting = before < 1 && offScale === 1 && off.changes === 0 && off.phase === 'off' && on.scale < 1;

// 10. integration: postfx.render() feeds the governor and the composer follows the new buffer size
fresh();
game.setQuality('medium');
fx.render(1 / 60);
const full = [fx.info.width, fx.info.height];
for (let i = 0; i < 6 * 30 && game.renderScale === 1; i++) fx.render(1 / 30);
fx.render(1 / 30);
result.checks.viaRender = { full, scaled: [fx.info.width, fx.info.height], scale: r2(game.renderScale), mode: fx.info.mode };
result.pass.viaRender = game.renderScale === 0.9 && fx.info.width < full[0];
await __shot('scaled_090');

result.ok = Object.values(result.pass).every(Boolean);
result.errors = game.errors.length;
window.__harnessResult = result;
window.__harnessDone = true;
