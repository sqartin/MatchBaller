// fx stress: saturate the particle pool, skid and decal buffers at the current quality; report draw calls and update() cost.
// Run once per preset: node tools/harness.mjs tests/harness/fx_stress.js --quality low|medium|high|ultra
import { bootFx, V } from './fx_common.js';
const h = await bootFx({ position: [0, 12, -40], lookAt: [0, 4, 0] });
const { game } = h, fx = game.fx, markers = game.markers;
const q = game.quality;
const types = fx.types;
const p = V(0, 0, 0), up = V(0, 1, 0);
const emitters = [];
for (let i = 0; i < 12; i++) emitters.push(fx.emitter(types[i % types.length], { position: V(-22 + i * 4, 0.3, 6), rate: 60 }));
for (let i = 0; i < 4; i++) markers.add({ type: ['ring', 'beacon', 'arrow', 'checkpoint'][i], position: V(-9 + i * 6, 0, -8), next: V(0, 0, 50) });
const realUpdate = fx.update;
let ms = 0, peak = 0, frames = 0, maxLive = 0, maxDraw = 0;
fx.update = (dt) => { const t = performance.now(); realUpdate(dt); const d = performance.now() - t; ms += d; if (d > peak) peak = d; frames++; };
// game stores hooks at addSystem time on some engines: time it directly as well
let direct = 0;
for (let f = 0; f < 600; f++) {
  const a = f * 0.05;
  for (let k = 0; k < 4; k++) {
    p.set(Math.cos(a + k) * (10 + k * 3), 0, Math.sin(a + k) * (10 + k * 3) - 4);
    fx.skid('w' + k, p, 0.25, 0.9);
  }
  p.set(Math.sin(f * 0.7) * 20, 0, Math.cos(f * 0.31) * 12);
  fx.emit(types[f % types.length], { position: p, velocity: V(3, 0, 0) });
  if (f % 2 === 0) fx.decal(['bullet', 'scorch', 'oil'][f % 3], p, up, 0.3 + (f % 5) * 0.3);
  if (f % 3 === 0) { fx.tracer(V(-20, 1.5, -10), V(20, 2, 10)); fx.flash(p, 0xffc27a, 1 + (f % 4), 0.1); }
  if (f % 90 === 0) fx.emit('explosion', { position: p });
  for (const e of emitters) e.position.x += Math.sin(a) * 0.2;
  if (frames === f) { const t = performance.now(); game.advance(1 / 60); direct += performance.now() - t; } else game.advance(1 / 60);
  if (fx.stats.particles > maxLive) maxLive = fx.stats.particles;
  if (f % 100 === 50) { const d = h.drawCalls('fx-'); if (d > maxDraw) maxDraw = d; }
}
const markerDraw = h.drawCalls('marker-');
await h.shot('stress_' + q.name);
// robustness: garbage in must not throw or poison buffers
fx.emit('nope', { position: p }); fx.emit('smoke', {}); fx.emit('smoke', { position: V(NaN, 0, 0) }); fx.emit('fire', { position: p, count: 1e9, scale: -3, color: 'zzz' });
fx.tracer(null, p); fx.tracer(p, V(NaN, 1, 1)); fx.skid('x', V(NaN, 0, 0), 0.2, 1); fx.skid('x', p, NaN, NaN); fx.endSkid('never'); fx.decal('weird', p, null, NaN);
fx.flash(null); fx.flash(p, null, NaN, NaN); markers.add({}); markers.add({ type: 'arrow', target: { position: V(NaN, 0, 0) } }); markers.add(null);
game.advance(0.5);
// quality switches rebuild every buffer
const caps = [];
for (const name of ['low', 'high', 'ultra', 'medium', q.name]) { game.setQuality(name); game.advance(0.2); fx.emit('explosion', { position: p }); game.advance(0.2); caps.push([name, fx.stats.capacity, game.quality.particlesMax]); }
emitters.forEach((e) => e.stop()); fx.clear(); markers.clear(); game.advance(1.5);
const lights = []; game.scene.traverse((o) => { if (o.isPointLight) lights.push(o.intensity); });
window.__harnessResult = {
  quality: q.name, particlesMax: q.particlesMax, maxLive, hookTimed: frames,
  updateMsAvg: frames ? +(ms / frames).toFixed(3) : null, updateMsPeak: +peak.toFixed(3), tickMsAvg: +(direct / 600).toFixed(3),
  fxDrawCallsMax: maxDraw, markerDrawCalls: markerDraw, markers: 4,
  caps, afterClear: { ...fx.stats }, markerList: markers.list.length, pointLights: lights.length, dynamicLights: q.dynamicLights,
  sceneChildren: game.scene.children.length, errors: game.errors.map((e) => String(e.error || e.message || e)),
};
window.__harnessDone = true;
