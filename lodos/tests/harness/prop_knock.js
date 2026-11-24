// Knock-over test with the real vehicles module: a sedan drives into a lamp, a sign, a bin and a hydrant at speed,
// then into a lamp slowly (must stay standing and stop the car). Reports speeds before / after and fx / audio calls.
import * as THREE from 'three';
import { bootCity } from './prop_common.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createFx } from '../../src/fx/particles.js';

const calls = { audio: {}, events: [] };
const createAudio = () => ({ name: 'audio', play(n) { calls.audio[n] = (calls.audio[n] || 0) + 1; return null; }, loop() { return { setVolume() {}, setPitch() {}, setPosition() {}, stop() {} }; }, createEngine() { return { update() {}, dispose() {} }; }, setListener() {}, unlock() {}, music() {}, duck() {}, setPaused() {} });
const { game, world, view, shot } = await bootCity(['props'], { vehicles: createVehicles, fx: createFx, audio: createAudio });
const props = world.props, out = { tests: [], usesModels: props.usesModels };
game.events.on('prop:knocked', (e) => calls.events.push(e.kind + '@' + e.speed.toFixed(1)));
game.sky.setTime(15); game.sky.setTimePaused?.(true);

async function ram(kind, near, speed, label, wantKnock) {
  const p = props.find(kind, near[0], near[1], 400);
  if (!p) { out.tests.push({ label, error: 'no ' + kind }); return; }
  const target = { index: p.index, x: p.x, z: p.z };
  // approach from the carriageway, perpendicular to the kerb, coasting at `speed`
  const r = world.nav.nearestRoad(target.x, target.z, 60);
  let dx = target.x - r.x, dz = target.z - r.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  const sx = target.x - dx * 15, sz = target.z - dz * 15, yaw = Math.atan2(dx, dz);
  game.camera.position.set(target.x - dx * 6 - dz * 10, 3.4, target.z - dz * 6 + dx * 10); game.camera.lookAt(target.x + dx * 2, 1.0, target.z + dz * 2);
  world.update(0);
  const v = game.vehicles.spawn('sedan', { position: [sx, 0.4, sz], yaw });
  game.advance(0.4);
  v.body.velocity.set(dx * speed, 0, dz * speed);
  let before = 0, after = -1, shotDone = false;
  for (let i = 0; i < (speed < 6 ? 260 : 110); i++) {
    v.controls.throttle = speed < 6 ? 0.14 : 0.3; v.controls.steer = 0;
    const s = (v.position.x - target.x) * dx + (v.position.z - target.z) * dz;
    const x0 = v.body.position.x, z0 = v.body.position.z;
    game.advance(1 / 60);
    const sp = Math.hypot(v.body.position.x - x0, v.body.position.z - z0) * 60;
    if (s < -3.4) before = sp;
    if (after < 0 && (s > 1.5 || i === 259 || (speed >= 6 && i === 109))) after = sp;
    if (!shotDone && (props.stats.live || s > -2.2)) { shotDone = true; game.advance(0.2); game.render(1 / 60); await window.__shot(label + '_hit'); }
  }
  game.render(1 / 60); await window.__shot(label + '_after');
  out.tests.push({ label, kind, speed, before: +before.toFixed(1), after: +after.toFixed(1), state: props.stateOf(kind, target.index), wantKnock, pass: (props.stateOf(kind, target.index) !== 'standing') === wantKnock, live: props.stats.live, health: Math.round(v.health) });
  game.vehicles.despawn(v);
}
const c = [-140, 60];
await ram('lamp', c, 16, 'lamp', true);
await ram('sign', c, 14, 'sign', true);
await ram('bin', c, 12, 'bin', true);
await ram('hydrant', c, 15, 'hydrant', true);
await ram('bench', c, 15, 'bench', true);

await ram('lamp', [200, 200], 5, 'lamp_slow', false);
await ram('plane', c, 12, 'tree', false);
out.liveAfter = props.stats.live;
game.advance(16); out.liveAfter16s = props.stats.live;
// soak: script-knock 60 props → pool stays capped
let k = 0; for (let i = 0; i < 60; i++) { const kn = ['bin', 'sign', 'lamp', 'bench', 'hydrant', 'plane'][i % 6]; const f = props.find(kn, game.camera.position.x, game.camera.position.z, 500); if (f && props.knock(kn, f.index, new THREE.Vector3(5, 0, 3))) k++; }
world.update(0); const l0 = props.stats.live; game.advance(0.1); const l1 = props.stats.live; game.advance(1); out.soak = { l0, l1, knocked: k, live: props.stats.live, bodies: game.physics.world.bodies.length };
game.advance(16); out.soak.liveLater = props.stats.live; out.soak.bodiesLater = game.physics.world.bodies.length;
out.calls = calls; out.errors = game.errors.map((e) => String(e.error || e.message || JSON.stringify(e)).slice(0, 300));
window.__harnessResult = out; window.__harnessDone = true;
