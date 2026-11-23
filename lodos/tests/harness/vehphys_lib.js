// Shared rig for the vehicle physics harness entries (vehphys*.js): a huge flat test ground with a few
// obstacle stations, driving helpers built on game.advance(), and the per-type test battery.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { VEHICLE_DEFS } from '../../src/entities/vehicleDefs.js';

export const H = 1 / 60;
const DEG = 180 / Math.PI;
export const r2 = (v, d = 2) => (Number.isFinite(v) ? +v.toFixed(d) : v);

/** Recording stand-ins for fx / audio so feedback hooks can be counted. */
export function makeRecorders() {
  const calls = { fx: {}, skid: 0, endSkid: 0, emitters: 0, audio: {}, loops: {}, engines: 0, engineUpdates: 0, shake: 0 };
  const createFx = () => ({
    name: 'fx',
    emit(type, o) { calls.fx[type] = (calls.fx[type] || 0) + (o.count || 1); },
    emitter(type, o) { calls.emitters++; calls.fx['em:' + type] = (calls.fx['em:' + type] || 0) + 1; return { position: new THREE.Vector3().copy(o.position), rate: o.rate, active: true, stop() { this.active = false; } }; },
    skid() { calls.skid++; }, endSkid() { calls.endSkid++; }, decal() {}, flash() {}, tracer() {},
  });
  const createAudio = () => ({
    name: 'audio',
    play(n) { calls.audio[n] = (calls.audio[n] || 0) + 1; return null; },
    loop(n) { calls.loops[n] = (calls.loops[n] || 0) + 1; return { setVolume() {}, setPitch() {}, setPosition() {}, stop() {} }; },
    createEngine() { calls.engines++; return { update() { calls.engineUpdates++; }, dispose() {} }; },
    setListener() {}, unlock() {}, music() {}, duck() {}, setPaused() {},
  });
  const createCameraRig = () => ({ name: 'cameraRig', shake() { calls.shake++; }, follow() {} });
  return { calls, createFx, createAudio, createCameraRig };
}

/** Flat world with a switchable surface. */
export function makeWorldFactory(state) {
  return (game) => ({
    name: 'world',
    size: { minX: -20000, maxX: 20000, minZ: -20000, maxZ: 20000 },
    init() {
      game.physics.addGroundPlane(0);
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = '#3b3e44'; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = '#5b6068'; g.lineWidth = 2; g.strokeRect(0, 0, 128, 128);
      const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(800, 800); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
      m.rotation.x = -Math.PI / 2; m.receiveShadow = true; game.scene.add(m);
    },
    heightAt() { return 0; },
    surfaceAt() { return state.surface; },
    isWater() { return false; }, waterDepthAt() { return 0; }, isRoad() { return true; },
  });
}

export async function bootRig(opts = {}) {
  const state = { surface: 'asphalt' };
  const rec = makeRecorders();
  const game = await bootWith({
    physics: createPhysics, world: makeWorldFactory(state), vehicles: createVehicles,
    fx: rec.createFx, audio: rec.createAudio, cameraRig: rec.createCameraRig, ...(opts.factories || {}),
  }, { start: false, camera: opts.camera || { position: [8, 5, -12], lookAt: [0, 1, 0] } });
  const mat = new THREE.MeshStandardMaterial({ color: 0x8d99a6, roughness: 0.8 });
  const addBox = (position, halfExtents, quaternion) => {
    const body = game.physics.addStaticBox({ position, halfExtents, quaternion });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(halfExtents[0] * 2, halfExtents[1] * 2, halfExtents[2] * 2), mat);
    mesh.position.fromArray(position); if (quaternion) mesh.quaternion.copy(quaternion);
    mesh.castShadow = mesh.receiveShadow = true; game.scene.add(mesh);
    return body;
  };
  return { game, state, rec, addBox };
}

export function pose(v) {
  const b = v.body, q = b.quaternion;
  const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
  const fy = 2 * (q.y * q.z - q.w * q.x), ly = 2 * (q.x * q.y + q.w * q.z);
  const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return { uy, pitch: Math.asin(Math.max(-1, Math.min(1, fy))) * DEG, roll: Math.asin(Math.max(-1, Math.min(1, ly))) * DEG, yaw: Math.atan2(fx, fz) };
}
export function finite(v) {
  const b = v.body, p = b.position, q = b.quaternion, l = b.velocity, w = b.angularVelocity;
  return Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w + l.x + l.y + l.z + w.x + w.y + w.z);
}
export function setControls(v, throttle = 0, brake = 0, steer = 0, handbrake = false) {
  const c = v.controls; c.throttle = throttle; c.brake = brake; c.steer = steer; c.handbrake = handbrake;
}
/** Step the game `seconds`, calling fn(t) before each step; fn may return true to stop. */
export function run(game, seconds, fn) {
  const n = Math.round(seconds / H);
  for (let i = 0; i < n; i++) {
    if (fn && fn(i * H) === true) return i * H;
    game.advance(H);
  }
  return seconds;
}
/** Place the car at rest on the ground and let the suspension take the weight. */
export function reset(game, v, x, z, yaw = 0) {
  setControls(v);
  v.teleport(x, 0, z, yaw);
  run(game, 0.5);
}
/** Throttle/brake to hold a target speed (m/s). */
export function hold(v, target) {
  const e = target - v.speed;
  v.controls.throttle = Math.max(0, Math.min(1, e * 0.6 + 0.12));
  v.controls.brake = e < -1.5 ? Math.min(1, (-e - 1.5) * 0.3) : 0;
}
export function reach(game, v, target, maxT = 60) {
  return run(game, maxT, () => { setControls(v, 1); return v.speed >= target; });
}

const STATION = { open: [0, 0], block: [600, 300], kerb: [1200, 100], ramp: [1800, 100], tbone: [2400, 80], rail: [3000, 80], abuse: [3600, 0] };

export function buildStations(rig) {
  const { addBox } = rig;
  addBox([STATION.block[0], 5, STATION.block[1] + 5], [5, 5, 5]);
  addBox([STATION.kerb[0], 0.09, STATION.kerb[1] + 20], [10, 0.09, 20]);
  const a = -12 / DEG;
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
  const len = 8, top = len * Math.sin(-a);
  addBox([STATION.ramp[0], top - 0.5 * Math.cos(a), STATION.ramp[1] + 0.5 * Math.sin(-a)], [4, 0.5, len], q);
  // abuse arena: scattered blocks, a kerb and a ramp
  const [ax, az] = STATION.abuse;
  for (const [x, z] of [[40, 40], [-40, 50], [60, -30], [-55, -45], [0, 90], [0, -90], [100, 10], [-100, -10]]) addBox([ax + x, 5, az + z], [5, 5, 5]);
  addBox([ax + 20, 0.09, az - 50], [8, 0.09, 8]);
  addBox([ax - 25, top - 0.5 * Math.cos(a), az + 10 + 0.5 * Math.sin(-a)], [4, 0.5, len], q);
  for (const [x, z, hx, hz] of [[150, 0, 1, 150], [-150, 0, 1, 150], [0, 150, 150, 1], [0, -150, 150, 1]]) addBox([ax + x, 2, az + z], [hx, 2, hz]);
}

/** The whole battery for one catalogue type. Returns a flat row of numbers plus a `fail` list. */
export function testType(rig, typeId, opts = {}) {
  const { game, rec } = rig;
  const def = VEHICLE_DEFS[typeId];
  const car = typeId === 'truck' || typeId === 'van' || typeId === 'pickup' || typeId === 'suv' ? false : true;
  const row = { type: typeId };
  const fail = [];
  const check = (name, ok) => { if (!ok) fail.push(name); };
  const v = game.vehicles.spawn(typeId, { position: [0, 0.35, 0], yaw: 0 });
  const errors0 = game.errors.length;

  // --- settle (dropped from 0.35 m)
  run(game, 2);
  let p = pose(v);
  row.settleVy = r2(Math.abs(v.body.velocity.y), 4); row.settlePitch = r2(p.pitch); row.settleRoll = r2(p.roll);
  check('settle', row.settleVy < 0.05 && Math.abs(p.pitch) < 0.6 && Math.abs(p.roll) < 0.3);
  const x0 = v.body.position.x, z0 = v.body.position.z;
  run(game, 3);
  row.creepMm = r2(Math.hypot(v.body.position.x - x0, v.body.position.z - z0) * 1000, 1);
  row.asleep = v.body.sleepState === 2;
  check('rest', row.creepMm < 5 && row.asleep);

  // --- 0-100 and top speed
  reset(game, v, 0, 0);
  let t100 = -1, t60 = -1, maxPitch = 0;
  let last = 0, steady = 0;
  const tTop = run(game, 150, (t) => {
    setControls(v, 1);
    if (t60 < 0 && v.speed >= 16.667) t60 = t;
    if (t100 < 0 && v.speed >= 27.778) t100 = t;
    if (t < 4) maxPitch = Math.max(maxPitch, pose(v).pitch);
    if (Math.round(t / H) % 120 === 0) { steady = v.speed - last < 0.03 ? steady + 1 : 0; last = v.speed; }
    return steady >= 3 && t > 10;
  });
  row.wkg = r2(v.handling.powerToWeight, 0);
  row.t60 = r2(t60); row.t100 = r2(t100); row.t100Target = r2(v.handling.t100, 1);
  row.squatDeg = r2(maxPitch, 1);
  row.top = r2(v.speed * 3.6, 1); row.topTarget = def.topSpeed; row.topErr = r2((v.speed * 3.6 / def.topSpeed - 1) * 100, 1); row.topT = r2(tTop, 0);
  row.topGear = v.gear;
  check('t100', Math.abs(t100 / v.handling.t100 - 1) < 0.1);
  check('top', Math.abs(row.topErr) < 8);
  check('straight', Math.abs(v.body.position.x) < 3);
  row.driftX = r2(v.body.position.x);

  // --- 100-0 braking
  reset(game, v, 0, 0);
  reach(game, v, 28.6);
  run(game, 5, () => { setControls(v); return v.speed <= 27.778; });
  const zb = v.body.position.z;
  let dive = 0;
  const tb = run(game, 15, () => { setControls(v, 0, 1); dive = Math.max(dive, -pose(v).pitch); return v.speed < 0.3; });
  row.brake = r2(v.body.position.z - zb, 1); row.brakeT = r2(tb); row.diveDeg = r2(dive, 1);
  check('brake', car ? row.brake >= 34 && row.brake <= 47 : row.brake >= 34 && row.brake <= 62);
  check('brakeStraight', Math.abs(pose(v).yaw) < 0.08);

  // --- reverse
  reset(game, v, 0, 0);
  run(game, 4, () => setControls(v, -1));
  row.reverse = r2(v.speed * 3.6, 1); row.reverseGear = v.gear;
  check('reverse', v.speed < -3 && v.gear < 0);
  run(game, 4, () => setControls(v, 1));
  check('forwardAgain', v.speed > 2 && v.gear > 0);

  // --- skidpad: 50 km/h, steering ramped slowly to full → peak sustained lateral g
  reset(game, v, 0, 0);
  run(game, 8, () => { setControls(v); hold(v, 13.89); return v.speed >= 13.6; });
  {
    const win = []; let sum = 0, peak = 0, minU = 1, peakSteer = 0;
    run(game, 10, (t) => {
      hold(v, 13.89); v.controls.steer = Math.min(1, t / 8);
      const g = Math.abs(v.sim.lateralG); win.push(g); sum += g; if (win.length > 30) sum -= win.shift();
      if (win.length === 30 && Math.abs(v.speed) > 12.5 && sum / 30 > peak) { peak = sum / 30; peakSteer = v.controls.steer; }
      minU = Math.min(minU, pose(v).uy);
    });
    row.padG = r2(peak); row.padSteer = r2(peakSteer); row.padUy = r2(minU);
    check('padG', peak >= 0.75 && peak <= 1.05 && minU > 0.9);
  }

  // --- steady cornering at 50 km/h, full lock
  reset(game, v, 0, 0);
  run(game, 8, () => { setControls(v); hold(v, 13.89); return v.speed >= 13.6; });
  let gSum = 0, gN = 0, minUy = 1, rollMax = 0, vSum = 0;
  run(game, 9, (t) => {
    hold(v, 13.89); v.controls.steer = 1;
    const q = pose(v); minUy = Math.min(minUy, q.uy);
    if (t > 3) { gSum += Math.abs(v.sim.lateralG); gN++; vSum += Math.abs(v.speed); rollMax = Math.max(rollMax, Math.abs(q.roll)); }
  });
  row.latG = r2(gSum / gN); row.cornerKmh = r2(vSum / gN * 3.6, 1); row.cornerRoll = r2(rollMax, 1); row.cornerUy = r2(minUy);
  row.radius = r2((vSum / gN) ** 2 / (gSum / gN * 9.81), 1);
  check('cornerUpright', minUy > 0.9);

  // --- slalom at 80 km/h
  reset(game, v, 0, 0);
  run(game, 14, () => { setControls(v); hold(v, 22.2); return v.speed >= 21.8; });
  minUy = 1; let maxBeta = 0; rollMax = 0;
  run(game, 9, (t) => {
    hold(v, 22.2); v.controls.steer = Math.sin(t * Math.PI * 2 / 2.4) > 0 ? 1 : -1;
    const q = pose(v); minUy = Math.min(minUy, q.uy); rollMax = Math.max(rollMax, Math.abs(q.roll));
    const vel = v.body.velocity; const beta = Math.abs(Math.atan2(vel.x, vel.z) - q.yaw);
    maxBeta = Math.max(maxBeta, Math.min(beta, Math.PI * 2 - beta));
  });
  row.slalomUy = r2(minUy); row.slalomRoll = r2(rollMax, 1); row.slalomBeta = r2(maxBeta * DEG, 1); row.slalomKmh = r2(v.speed * 3.6, 0);
  check('slalom', minUy > 0.85 && maxBeta * DEG < 60);

  // --- handbrake turn at 70 km/h
  reset(game, v, 0, 0);
  run(game, 14, () => { setControls(v); hold(v, 19.6); return v.speed >= 19.44; });
  let yawAcc = 0, prevYaw = pose(v).yaw; minUy = 1;
  run(game, 1.5, () => {
    setControls(v, 0, 0, 1, true);
    const q = pose(v); let d = q.yaw - prevYaw; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
    yawAcc += d; prevYaw = q.yaw; minUy = Math.min(minUy, q.uy);
  });
  row.hbYaw = r2(Math.abs(yawAcc) * DEG, 0); row.hbUy = r2(minUy); row.hbKmh = r2(Math.hypot(v.body.velocity.x, v.body.velocity.z) * 3.6, 0);
  run(game, 3, () => setControls(v, 0, 1));
  check('handbrake', row.hbYaw > 70 && minUy > 0.85);

  // --- power slide: 2nd-gear corner, full throttle + full steer (drive-layout character)
  reset(game, v, 0, 0);
  run(game, 10, () => { setControls(v); hold(v, 11); return v.speed >= 10.8; });
  let betaR = 0, betaEnd = 0; minUy = 1;
  run(game, 4, (t) => {
    setControls(v, 1, 0, 1);
    const q = pose(v); minUy = Math.min(minUy, q.uy);
    const vel = v.body.velocity; let beta = Math.atan2(vel.x, vel.z) - q.yaw; if (beta > Math.PI) beta -= 2 * Math.PI; if (beta < -Math.PI) beta += 2 * Math.PI;
    betaR = Math.max(betaR, Math.abs(beta)); if (t > 3.5) betaEnd = Math.abs(beta);
  });
  row.powerBeta = r2(betaR * DEG, 1); row.powerBetaEnd = r2(betaEnd * DEG, 1); row.powerKmh = r2(Math.hypot(v.body.velocity.x, v.body.velocity.z) * 3.6, 0);
  check('powerUpright', minUy > 0.85);

  // --- full-speed crash into a 10 m block
  let [sx, sz] = STATION.block;
  reset(game, v, sx, sz - 60);
  v.repair();
  const vTop = def.topSpeed / 3.6;
  v.body.velocity.set(0, 0, vTop);
  let maxZ = -1e9, minY = 1e9, ok = true;
  run(game, 4, () => { setControls(v, 1); ok = ok && finite(v); maxZ = Math.max(maxZ, v.body.position.z + def.length / 2); minY = Math.min(minY, v.body.position.y); });
  row.crashPen = r2(maxZ - sz, 2); row.crashDmg = r2(1000 - v.health, 0); row.crashMinY = r2(minY); row.crashFire = v.onFire;
  check('crash', ok && maxZ - sz < 1.0 && row.crashDmg > 150 && minY > 0.1 && v.body.position.y < 6);
  v.repair();

  // --- kerb strike at 40 km/h (0.18 m)
  [sx, sz] = STATION.kerb;
  reset(game, v, sx, sz - 45);
  run(game, 10, () => { hold(v, 11.3); return v.body.position.z > sz - 6; });
  const vKerb = v.speed; minUy = 1; let maxY = 0;
  run(game, 2.2, () => { hold(v, 11.3); const q = pose(v); minUy = Math.min(minUy, q.uy); maxY = Math.max(maxY, v.position.y); });
  row.kerbIn = r2(vKerb * 3.6, 0); row.kerbOut = r2(v.speed * 3.6, 0); row.kerbY = r2(v.position.y); row.kerbPeakY = r2(maxY); row.kerbUy = r2(minUy);
  row.kerbDmg = r2(1000 - v.health, 0);
  check('kerb', v.speed > 7 && Math.abs(v.position.y - 0.18) < 0.06 && minUy > 0.93 && v.body.position.z > sz + 8 && row.kerbDmg < 30);
  v.repair();
  // same kerb diagonally at speed (80 km/h, 25° off)
  reset(game, v, sx - 30, sz - 45, 0.44);
  v.body.velocity.set(Math.sin(0.44) * 22, 0, Math.cos(0.44) * 22);
  minUy = 1;
  run(game, 3.5, () => { hold(v, 22); minUy = Math.min(minUy, pose(v).uy); });
  row.kerbFastUy = r2(minUy); row.kerbFastKmh = r2(v.speed * 3.6, 0);
  check('kerbFast', minUy > 0.85 && v.speed > 12 && finite(v));
  v.repair();

  // --- jump: 12° ramp at 90 km/h
  [sx, sz] = STATION.ramp;
  reset(game, v, sx, sz - 110);
  const vJump = Math.min(25, vTop * 0.9);
  run(game, 40, () => { hold(v, vJump); return v.body.position.z > sz - 9; });
  row.jumpIn = r2(v.speed * 3.6, 0);
  let air = 0; maxY = 0; ok = true; minUy = 1;
  run(game, 6, () => {
    hold(v, vJump); if (v.wheelsOnGround === 0) air += H; maxY = Math.max(maxY, v.position.y); ok = ok && finite(v); minUy = Math.min(minUy, pose(v).uy);
  });
  row.jumpAir = r2(air); row.jumpPeak = r2(maxY); row.jumpOut = r2(v.speed * 3.6, 0); row.jumpUy = r2(minUy); row.jumpDmg = r2(1000 - v.health, 0);
  check('jump', ok && air > 0.4 && v.speed * 3.6 > row.jumpIn * 0.5 && pose(v).uy > 0.95 && Math.abs(v.position.y) < 0.1 && minUy > 0.7);
  v.repair();

  // --- T-bone: hit a standing sedan in the side at 60 km/h
  [sx, sz] = STATION.tbone;
  const target = game.vehicles.spawn('sedan', { position: [sx, 0, sz], yaw: Math.PI / 2, mode: 'parked' });
  run(game, 1.5);
  const targetSlept = target.body.sleepState === 2;
  reset(game, v, sx, sz - 40);
  v.body.velocity.set(0, 0, 16.67);
  ok = true; maxY = 0;
  let evs = 0; const off = game.events.on('vehicle:collision', () => { evs++; });
  run(game, 3.5, () => { setControls(v, 0.3); ok = ok && finite(v) && finite(target); maxY = Math.max(maxY, target.body.position.y, v.body.position.y); });
  off();
  row.tboneShove = r2(Math.hypot(target.position.x - sx, target.position.z - sz), 1); row.tboneDmg = r2(1000 - v.health, 0); row.tboneTargetDmg = r2(1000 - target.health, 0);
  row.tboneEvents = evs; row.tboneMaxY = r2(maxY);
  check('tbone', ok && targetSlept && row.tboneShove > 0.5 && row.tboneDmg > 20 && row.tboneTargetDmg > 20 && evs >= 2 && maxY < 3 && pose(target).uy > 0.5);
  game.vehicles.despawn(target);
  v.repair();

  // --- kinematic traffic car crossing, hit by the physics car
  [sx, sz] = STATION.rail;
  for (const knock of [true, false]) {
    const rail = game.vehicles.spawn('sedan', { position: [sx - 27, 0, sz], yaw: Math.PI / 2, mode: 'kinematic' });
    rail.railKnockout = knock;
    reset(game, v, sx, sz - 42);
    v.repair();
    v.body.velocity.set(0, 0, 14);
    let rx = sx - 27; ok = true; let railMoved = true;
    run(game, 4.5, (t) => {
      setControls(v, 0.2);
      rx += 9 * H; rail.setKinematic(rx, sz, Math.PI / 2, 9);
      if (t > 0.5 && t < 2.5 && rail.mode === 'kinematic') railMoved = railMoved && Math.abs(rail.body.position.x - rail.handling.comZ - rx) < 0.6 && Math.abs(rail.body.velocity.x - 9) < 1.5;
      ok = ok && finite(v) && finite(rail);
    });
    const key = knock ? 'rail' : 'railFixed';
    row[key + 'Mode'] = rail.mode; row[key + 'Dmg'] = r2(1000 - v.health, 0); row[key + 'Y'] = r2(Math.max(v.body.position.y, rail.body.position.y));
    if (knock) check('rail', ok && railMoved && rail.mode === 'physics' && row.railDmg > 10 && rail.health < 1000 && row.railY < 2.5);
    else check('railFixed', ok && rail.mode === 'kinematic' && Math.abs(rail.position.x - rx) < 0.5 && row.railFixedDmg > 10 && row.railFixedY < 2.5);
    game.vehicles.despawn(rail);
  }
  v.repair();

  // --- 60 s randomized abuse in the obstacle arena
  if (opts.abuse !== false) {
    [sx, sz] = STATION.abuse;
    reset(game, v, sx, sz);
    const rng = game.rng;
    ok = true; let flips = 0, wasDown = false, maxV = 0; minY = 1e9; maxY = 0;
    run(game, 60, (t) => {
      if (Math.round(t / H) % 40 === 0) {
        setControls(v, rng.chance(0.75) ? rng.range(0.4, 1) : rng.range(-1, 0), rng.chance(0.15) ? rng.next() : 0, rng.range(-1, 1), rng.chance(0.15));
        if (!v.alive || v.onFire) v.repair();
      }
      ok = ok && finite(v);
      const q = pose(v); const down = q.uy < 0; if (down && !wasDown) flips++; wasDown = down;
      minY = Math.min(minY, v.body.position.y); maxY = Math.max(maxY, v.body.position.y); maxV = Math.max(maxV, Math.abs(v.speed));
    });
    row.abuseFlips = flips; row.abuseMinY = r2(minY); row.abuseMaxY = r2(maxY); row.abuseMaxKmh = r2(maxV * 3.6, 0); row.abuseRecovered = !!v.sim.recovered;
    check('abuse', ok && minY > 0 && maxY < 12 && !v.sim.recovered && Math.abs(v.position.x - sx) < 160 && Math.abs(v.position.z - sz) < 160);
  }

  row.errors = game.errors.length - errors0;
  check('errors', row.errors === 0);
  game.vehicles.despawn(v);
  row.fail = fail;
  void rec;
  return row;
}
