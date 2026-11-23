// Player + camera rig verification. Run: node tools/harness.mjs tests/harness/player_main.js --seconds 240
// Real: physics, world (test ground + fake sea), vehicles, characters, combat, fx, audio, ui, player, cameraRig.
// Fake (playerFakes.js): input (deterministic synthetic input), sky / postfx recorders.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createFx } from '../../src/fx/particles.js';
import { createAudio } from '../../src/audio/audio.js';
import { createUI } from '../../src/ui/ui.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';
import { aspectFov } from '../../src/core/cameraUtil.js';
import { fakeInput, instrument, fakeSky, fakePostfx, fakeWorld, WALK, RUN, SPRINT, round, v3 } from './playerFakes.js';

const game = await bootWith({
  input: fakeInput, audio: createAudio, physics: createPhysics, world: fakeWorld(200), sky: fakeSky, fx: createFx,
  vehicles: createVehicles, characters: instrument(createCharacters), combat: createCombat, player: createPlayer,
  cameraRig: createCameraRig, ui: createUI, postfx: fakePostfx,
}, { start: false, mode: 'play' });
const b = document.getElementById('boot-screen'); if (b) b.hidden = true;
const { player, input, physics, vehicles, characters, events, combat } = game;
const rig = game.cameraRig, cam = game.camera;
const R = { checks: {}, fails: [], n: {} };
const check = (name, ok, info) => { R.checks[name] = !!ok; if (!ok) { R.fails.push(name + (info !== undefined ? ' → ' + JSON.stringify(info) : '')); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const adv = (s) => game.advance(s);
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };
const finite = (v) => v.x === v.x && v.y === v.y && v.z === v.z && Math.abs(v.x) < 1e6;
const count = {};
for (const n of ['player:wasted', 'player:busted', 'player:enterVehicle', 'player:exitVehicle', 'player:carjack', 'player:damaged', 'player:rescued', 'player:money'])
  events.on(n, () => { count[n] = (count[n] || 0) + 1; });
let nanSeen = false;
events.on('__never', () => {});
const watch = () => { if (!finite(cam.position) || !finite(player.position) || !(cam.fov === cam.fov)) nanSeen = true; };
function run(s, each) { const n = Math.round(s * 60); for (let i = 0; i < n; i++) { game.advance(1 / 60); watch(); if (each) each(i); } }
function reset(x, z, yaw = 0) { input.neutral(); input.scheme = 'keyboard'; player.spawn({ x, z, yaw }); adv(0.3); }
const hspeed = () => Math.hypot(player.velocity.x, player.velocity.z);

try {
  // ------------------------------------------------------------ A. on foot
  const ch = new Proxy({}, { get: (_, k) => { const v = player.character[k]; return typeof v === 'function' ? v.bind(player.character) : v; }, set: (_, k, v) => { player.character[k] = v; return true; } });
  const chIs = (x) => x === player.character;
  // physics.addStaticBox leaves a stale AABB on static bodies placed away from the origin (ray casts miss them): refresh here
  for (const sb of physics.world.bodies) if (sb.type === 2) { sb.aabbNeedsUpdate = true; sb.updateAABB(); }
  check('character created', ch && player.position.isVector3 && player.inventory.current === 'fist');
  reset(0, 0, 0);
  const stable = player.position;
  input.moveY = 1; run(2);
  check('forward = +Z (camera forward)', player.position.z > 6 && Math.abs(player.position.x) < 0.5, v3(player.position));
  check('firm stick = RUN', Math.abs(hspeed() - RUN) < 0.35, hspeed()); R.n.run = round(hspeed());
  input.hold('sprint'); run(1);
  check('sprint = SPRINT', Math.abs(hspeed() - SPRINT) < 0.4, hspeed()); R.n.sprint = round(hspeed());
  input.hold('sprint', false); input.moveY = 0.4; run(1);
  check('gentle stick = WALK', Math.abs(hspeed() - WALK) < 0.25, hspeed()); R.n.walk = round(hspeed());
  reset(0, 0, 0);
  input.moveY = 0; input.moveX = 1; run(1);
  const fxz = rig.forwardXZ, right = -fxz.z * player.velocity.x + fxz.x * player.velocity.z;
  check('moveX = camera right', right > 3 && player.position.x < -2, [right, v3(player.position)]);
  // square
  reset(0, 0, 0);
  const legs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  for (const [mx, my] of legs) { input.moveX = mx; input.moveY = my; run(0.55); }
  input.neutral(); run(0.5);
  check('square returns near start', Math.hypot(player.position.x, player.position.z) < 1.2, v3(player.position));
  check('stops without input', hspeed() < 0.2, hspeed());
  const j0 = ch.jumps; input.tap('jump'); run(0.25);
  check('jump', ch.jumps === j0 + 1 && player.position.y > 0.3, player.position.y);
  run(1);
  check('position is one stable Vector3', player.position === stable);
  // camera orbit by look input + recentre
  reset(0, 0, 0);
  const y0 = rig.yaw; input.lookX = 0.02; run(0.5); input.lookX = 0;
  check('look input orbits yaw', Math.abs(rig.yaw - y0) > 0.4, rig.yaw - y0);
  input.lookY = 0.2; run(1); check('pitch clamped', rig.pitch <= 0.96 && rig.pitch >= -1.16, rig.pitch); input.lookY = 0;
  reset(0, 0, 0); rig.yaw = 1.2; input.moveY = 1; run(1);
  const yawHeld = rig.yaw; run(5.5);
  const travel = Math.atan2(player.velocity.x, player.velocity.z);
  check('no recentre before 2.5 s', Math.abs(yawHeld - 1.2) < 0.02, yawHeld);
  check('auto-recentre behind travel', Math.abs(Math.atan2(Math.sin(rig.yaw - travel), Math.cos(rig.yaw - travel))) < 0.25, [rig.yaw, travel]);
  await shot('foot_follow');

  // ------------------------------------------------------------ B. aim + shoot (block face at z = 25, x 25..35)
  reset(30, 8, 0);
  player.inventory.give('pistol', 200); player.inventory.select('pistol'); adv(0.5);
  const fires = [];
  const realFire = combat.fire;
  combat.fire = (o, org, dir, opts) => { fires.push({ o: org.clone(), d: dir.clone() }); return realFire(o, org, dir, opts); };
  input.hold('aim'); input.lookX = 0.004; run(0.4); input.lookX = 0; rig.pitch = 0.05; run(0.8);
  check('aim stance', player.aiming && rig.aiming && ch._aim && Math.abs(ch._face - rig.yaw) < 1e-6, [player.aiming, ch._face, rig.yaw]);
  check('aim fov 50', Math.abs(cam.fov - aspectFov(50, game.viewport.aspect)) < 0.6, cam.fov);
  check('aim boom ~2.4', Math.abs(rig.distance - 2.4) < 0.15, rig.distance);
  const crossEl = document.getElementById('player-crosshair');
  check('crosshair visible', crossEl && crossEl.classList.contains('on') && getComputedStyle(crossEl).zIndex === '11' && getComputedStyle(crossEl).pointerEvents === 'none');
  input.moveX = 1; run(0.6);
  check('strafes facing camera', Math.abs(ch.yaw - rig.yaw) < 0.1 && hspeed() > 1.5 && hspeed() < RUN * 0.6, [ch.yaw, rig.yaw, hspeed()]);
  input.moveX = 0; run(0.5);
  const ro = new THREE.Vector3(), rd = new THREE.Vector3(), far = new THREE.Vector3();
  rig.aimRay(ro, rd); far.copy(ro).addScaledVector(rd, 80);
  const centre = physics.raycast(ro, far, { ignoreBody: player.character.body });
  const centrePoint = centre ? centre.point.clone() : null;
  fires.length = 0; input.tap('fire'); run(0.1);
  let miss = 99;
  if (fires.length && centrePoint) {
    const f = fires[0]; far.copy(f.o).addScaledVector(f.d, 80);
    const h = physics.raycast(f.o, far, { ignoreBody: player.character.body });
    if (h) miss = h.point.distanceTo(centrePoint);
  }
  check('shot converges on screen centre', fires.length === 1 && miss < 0.03, { fires: fires.length, miss, centre: centrePoint && v3(centrePoint) }); R.n.aimMiss = round(miss, 4);
  await shot('aim_shoulder');
  input.hold('aim', false); run(1.2);
  check('leaves stance', !player.aiming && ch._face === null && !ch._aim);
  // auto-aim (touch)
  reset(0, 0, 0); input.scheme = 'touch';
  const gang = characters.create({ team: 'gang', position: [5, 0, 12], name: 'Hedef', health: 300 });
  const civ = characters.create({ team: 'civilian', position: [-1, 0, 8], name: 'Sivil' });
  adv(0.2); fires.length = 0;
  input.hold('fire'); run(0.6);
  const wantYaw = Math.atan2(gang.position.x - ch.position.x, gang.position.z - ch.position.z);
  check('auto-aim locks hostile', player.lockTarget === gang, player.lockTarget && player.lockTarget.name);
  check('auto-aim turns character', Math.abs(ch.yaw - wantYaw) < 0.12, [ch.yaw, wantYaw]);
  check('auto-aim hits target', gang.health < 300 && civ.health === 100, [gang.health, civ.health]);
  check('lock bracket shown', document.getElementById('player-lock').classList.contains('on'));
  check('crosshair hostile', crossEl.classList.contains('hostile'));
  await shot('auto_aim');
  run(5); input.hold('fire', false);
  check('target killed, lock dropped', !gang.alive && player.lockTarget === null, [gang.health]);
  characters.remove(gang); characters.remove(civ);
  input.scheme = 'keyboard'; input.tap('nextWeapon'); run(0.1);
  check('weapon cycle → fist', player.inventory.current === 'fist', player.inventory.current);
  const p0 = ch.punches; input.tap('fire'); run(0.1);
  check('fist fire = melee', ch.punches === p0 + 1 && !crossEl.classList.contains('on'));
  combat.fire = realFire;

  // ------------------------------------------------------------ D. vehicles
  reset(0, 0, 0);
  const car = vehicles.spawn('sedan', { position: [-2.6, 0.4, 2], yaw: 0, color: 0x1d6b78 });
  adv(1);
  run(0.3);
  check('enter prompt', player.enterCandidate === car, player.enterCandidate && player.enterCandidate.id);
  input.tap('interact'); let tEnter = 0; run(4, () => { if (!player.inVehicle) tEnter += 1 / 60; });
  check('entered via interact', player.inVehicle && player.vehicle === car && chIs(car.driver) && car.isPlayerVehicle && tEnter < 3.2, { tEnter, driver: !!car.driver });
  check('vehicle context + chase cam', input.context === 'vehicle' && rig.mode === 'vehicle' && count['player:enterVehicle'] === 1 && game.audio.radio.active !== false);
  check('position follows vehicle', player.position.distanceTo(car.position) < 0.01);
  R.n.enterTime = round(tEnter);
  await shot('chase_near');
  input.throttle = 1; run(4);
  const vFwd = car.speed; check('throttle drives forward', vFwd > 9 && !player.reversing, vFwd); R.n.speedAfter4s = round(vFwd);
  check('speed fov widens / postfx fed', cam.fov > aspectFov(60, game.viewport.aspect) + 0.5 && game.postfx.speedCalls > 0, cam.fov);
  input.throttle = 0; input.brake = 1; let minS = 99, tStop = -1, tRev = -1; let t = 0;
  run(6, () => { t += 1 / 60; if (tStop < 0 && Math.abs(car.speed) < 0.3) tStop = t; if (tRev < 0 && player.reversing) tRev = t; minS = Math.min(minS, car.speed); });
  check('brake stops, then reverse engages', tStop > 0 && tRev >= tStop && tRev - tStop < 0.8 && minS < -2 && car.speed < -2, { tStop, tRev, minS }); R.n.brake = { tStop: round(tStop), tRev: round(tRev), minS: round(minS) };
  check('no reverse while still rolling forward', tRev > tStop - 0.2);
  input.brake = 0; input.throttle = 1; adv(0.1);
  check('throttle while rolling back brakes first', car.controls.brake === 1 && car.controls.throttle === 0 && player.reversing, car.controls);
  let wentFwd = false; run(4, () => { if (!player.reversing && car.controls.throttle === 1) wentFwd = true; });
  check('then drives forward again', wentFwd && car.speed > 4 && !player.reversing, car.speed);
  input.throttle = 0.5; input.steer = 1; const yawA = car.yaw; run(1); R.n.steerYawDelta = round(car.yaw - yawA);
  check('steer turns the car', Math.abs(car.yaw - yawA) > 0.15, car.yaw - yawA); input.steer = 0;
  input.hold('horn'); run(0.1); check('horn', car._horn === true); input.hold('horn', false); run(0.1); check('horn off', car._horn === false);
  input.tap('headlights'); run(0.1); check('headlights toggle', car.lights.headlights === true, car.lights.headlights);
  input.tap('camera'); run(0.8); check('cycleView far', rig.view === 1); await shot('chase_far');
  input.tap('camera'); run(0.8); check('cycleView bonnet', rig.view === 2); await shot('chase_bonnet');
  input.tap('camera'); run(0.6); check('cycleView wraps', rig.view === 0);
  input.hold('lookBack'); run(0.3);
  check('lookBack', rig.lookBack && rig.forwardXZ.dot(car.forward) < -0.7, rig.forwardXZ.dot(car.forward));
  input.hold('lookBack', false); run(0.5);
  // normal exit: slow down to a crawl first
  input.neutral(); input.brake = 1; run(3); input.brake = 0; run(0.2);
  input.tap('interact'); run(1.2);
  check('normal exit', !player.inVehicle && ch.state !== 'ragdoll' && count['player:exitVehicle'] === 1 && input.context === 'foot' && rig.mode === 'character' && car.driver === null, { inV: player.inVehicle, st: ch.state });
  check('exit beside the door', ch.position.distanceTo(car.position) < 3.5 && ch.position.distanceTo(car.position) > 0.8, ch.position.distanceTo(car.position));
  run(1.5); check('parked car stays put', Math.abs(car.speed) < 0.3, car.speed);
  // exit while rolling slowly: stop first
  player.enterVehicle(car, { instant: true }); run(0.2);
  check('instant enter', player.inVehicle);
  input.throttle = 1; run(1.3); input.throttle = 0; const sRoll = car.speed;
  input.tap('interact'); run(0.05); const stillIn = player.inVehicle; run(2.5);
  check('slow exit stops the car first', sRoll > 1.2 && sRoll < 8 && stillIn && !player.inVehicle && Math.abs(car.speed) < 1.3 && ch.state !== 'ragdoll', { sRoll, stillIn });
  // bail-out
  player.enterVehicle(car, { instant: true }); input.throttle = 1; run(4.5); input.throttle = 0;
  const hp0 = player.health, sBail = car.speed, rag0 = ch.ragdolls || 0;
  input.tap('interact'); run(0.1);
  check('bail-out at speed', sBail > 8 && !player.inVehicle && (ch.ragdolls || 0) > rag0 && ch.state === 'ragdoll' && player.health < hp0 && player.alive, { sBail, hp: player.health });
  R.n.bail = { speed: round(sBail), damage: round(hp0 - player.health) };
  run(5); check('gets up after bail', ch.state !== 'ragdoll' && player.canControl);
  // locked
  reset(0, 0, 0); car.teleport(-2.6, 0.4, 2, 0); car.controls.throttle = 0; adv(1.5);
  const notes = [];
  const realNotify = game.ui.notify; game.ui.notify = (tx, o) => { notes.push(tx); return realNotify(tx, o); };
  car.locked = true; run(0.3); input.tap('interact'); run(0.5);
  check('locked car refuses', !player.inVehicle && notes.includes('Araç kilitli'), notes);
  car.locked = false;
  // carjack
  const npc = characters.create({ team: 'civilian', position: [20, 0, 20], name: 'Şoför' });
  npc.enterVehicle(car, 0); adv(0.3);
  check('npc drives', car.driver === npc);
  run(0.3); input.tap('interact'); run(4);
  check('carjack', player.inVehicle && chIs(car.driver) && count['player:carjack'] === 1 && npc.vehicle === null && (npc.ragdolls || 0) === 1, { driver: car.driver && car.driver.name, jack: count['player:carjack'] });
  characters.remove(npc);

  // ------------------------------------------------------------ E. camera
  // slalom smoothness at 60 and 30 fps
  function smooth(label, dt) {
    reset(-200, -100, Math.PI / 2); car.teleport(-200, 0.4, -100, Math.PI / 2); adv(1);
    player.enterVehicle(car, { instant: true }); rig.snap(true);
    input.throttle = 1; const n0 = Math.round(3 / dt); for (let i = 0; i < n0; i++) game.tick(dt, false);
    const pts = [], fw = [];
    for (let i = 0; i < 300; i++) {
      input.steer = Math.sin(i * dt * 2.1) * 0.7; input.throttle = 0.7;
      game.tick(dt, false); watch();
      pts.push(cam.position.clone()); fw.push(rig.forward.clone());
    }
    let max = 0, sum = 0, jerkMax = 0, angMax = 0; const acc = [];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = new THREE.Vector3().copy(pts[i + 1]).addScaledVector(pts[i], -2).add(pts[i - 1]); acc.push(a);
      const m = a.length() / (dt * dt); max = Math.max(max, m); sum += m;
      const w1 = fw[i].angleTo(fw[i - 1]), w2 = fw[i + 1].angleTo(fw[i]); angMax = Math.max(angMax, Math.abs(w2 - w1) / dt);
    }
    for (let i = 1; i < acc.length; i++) jerkMax = Math.max(jerkMax, acc[i].distanceTo(acc[i - 1]) / (dt * dt));
    R.n['smooth_' + label] = { accMax: round(max), accMean: round(sum / (pts.length - 2)), noiseMax: round(jerkMax), angNoise: round(angMax, 3), speed: round(car.speed) };
    // second-derivative noise: frame-to-frame change of the camera acceleration (m/s²) and of the turn rate (rad/s)
    check('camera smooth ' + label, jerkMax < 6 && max < 40 && angMax < 0.12, R.n['smooth_' + label]);
    input.neutral();
  }
  smooth('60fps', 1 / 60);
  smooth('30fps', 1 / 30);
  // drift: handbrake turn
  input.throttle = 1; run(2.5); input.steer = 1; input.handbrake = true; run(0.9);
  const slipAng = Math.abs(Math.atan2(Math.sin(Math.atan2(car.velocity.x, car.velocity.z) - car.yaw), Math.cos(Math.atan2(car.velocity.x, car.velocity.z) - car.yaw)));
  const camVsCar = Math.abs(Math.atan2(Math.sin(rig.yaw - car.yaw), Math.cos(rig.yaw - car.yaw)));
  R.n.drift = { slip: round(slipAng), camOffset: round(camVsCar), speed: round(car.speed) };
  check('tail steps out in the frame', slipAng < 0.15 || camVsCar > 0.08, R.n.drift);
  await shot('drift');
  input.neutral(); input.brake = 1; run(3); input.brake = 0;
  // auto reverse view
  input.brake = 1; run(3.2);
  check('auto reverse view', car.speed < -1.2 && rig.forwardXZ.dot(car.forward) < -0.6, [car.speed, rig.forwardXZ.dot(car.forward)]);
  input.neutral(); input.throttle = 1; run(0.6); input.neutral(); input.brake = 0; run(2);
  player.exitVehicle({ instant: true });

  // boom vs. block (30, 30): 25..35 on x and z, 10 m tall
  const inBlock = (p, m = 0.02) => p.x > 25 + m && p.x < 35 - m && p.z > 25 + m && p.z < 35 - m && p.y < 10 - m;
  let pen = 0, minBoom = 9, under = 0;
  reset(30, 23.9, 0); rig.yaw = Math.PI; run(0.5);
  input.lookX = 0.03; run(4, () => { if (inBlock(cam.position)) pen++; if (cam.position.y < 0.15) under++; minBoom = Math.min(minBoom, rig.distance); });
  input.lookX = 0; input.lookY = -0.03; run(1.5, () => { if (inBlock(cam.position)) pen++; if (cam.position.y < 0.15) under++; });
  input.lookY = 0.03; run(2.5, () => { if (inBlock(cam.position)) pen++; if (cam.position.y < 0.15) under++; }); input.lookY = 0;
  // walk along the wall with the camera pushed against it
  rig.yaw = Math.PI * 0.75; rig.pitch = -0.1; input.moveX = 1; run(3, () => { if (inBlock(cam.position)) pen++; });
  input.neutral();
  check('character boom never inside the block / ground', pen === 0 && under === 0 && minBoom < 2, { pen, under, minBoom }); R.n.boomMin = round(minBoom);
  rig.yaw = Math.PI; rig.pitch = -0.1; run(1); await shot('boom_wall');
  check('boom eases back out', (() => { reset(0, 0, 0); run(2); return Math.abs(rig.distance - 4.2) < 0.1; })(), rig.distance);
  // vehicle next to the block, free-look sweep + drive past
  car.teleport(30, 0.4, 21.5, Math.PI / 2); adv(1); reset(30, 18, 0); player.enterVehicle(car, { instant: true }); run(0.5);
  pen = 0; input.lookX = 0.03; run(4.2, () => { if (inBlock(cam.position)) pen++; }); input.lookX = 0;
  car.teleport(12, 0.4, 23.6, Math.PI / 2); rig.snap(true); input.throttle = 0.6; run(4, () => { if (inBlock(cam.position)) pen++; }); input.neutral();
  check('chase camera never inside the block', pen === 0, pen);
  player.exitVehicle({ instant: true });

  // cinematic / orbit / menu
  reset(0, 0, 0); run(0.5);
  const before = cam.position.clone(); let jump = 0, prev = cam.position.clone();
  rig.cinematic({ position: [10, 6, 10], lookAt: [0, 1, 0], fov: 40, blend: 1 });
  run(0.5, () => { jump = Math.max(jump, cam.position.distanceTo(prev)); prev.copy(cam.position); });
  const mid = cam.position.distanceTo(before) > 0.5 && cam.position.distanceTo(new THREE.Vector3(10, 6, 10)) > 0.5;
  run(0.7, () => { jump = Math.max(jump, cam.position.distanceTo(prev)); prev.copy(cam.position); });
  const look = new THREE.Vector3(0, 1, 0).sub(cam.position).normalize();
  check('cinematic blends in', mid && jump < 0.6 && cam.position.distanceTo(new THREE.Vector3(10, 6, 10)) < 1e-3 && rig.forward.dot(look) > 0.9999 && Math.abs(cam.fov - aspectFov(40, game.viewport.aspect)) < 0.01 && rig.source === 'cinematic', { jump, pos: v3(cam.position) });
  input.moveY = 1; run(0.3); input.moveY = 0;
  rig.endCinematic(0.6); jump = 0; prev.copy(cam.position);
  run(1, () => { jump = Math.max(jump, cam.position.distanceTo(prev)); prev.copy(cam.position); });
  check('cinematic blends out', jump < 1.4 && rig.source === 'character' && cam.position.distanceTo(player.position) < 6, { jump });
  rig.cinematic({ position: [5, 3, 5], lookAt: player, blend: 0 }); run(0.05);
  check('cinematic cut (blend 0)', cam.position.distanceTo(new THREE.Vector3(5, 3, 5)) < 1e-3);
  rig.endCinematic(0); run(0.1);
  rig.orbit(player.position, { radius: 8, height: 3, speed: 0.8 }); run(2);
  const od = Math.hypot(cam.position.x - player.position.x, cam.position.z - player.position.z); const oa = Math.atan2(cam.position.x - player.position.x, cam.position.z - player.position.z); run(0.5);
  const ob = Math.atan2(cam.position.x - player.position.x, cam.position.z - player.position.z);
  check('orbit', rig.source === 'orbit' && Math.abs(od - 8) < 0.05 && Math.abs(cam.position.y - player.position.y - 3) < 0.05 && Math.abs(Math.atan2(Math.sin(ob - oa), Math.cos(ob - oa)) - 0.4) < 0.02, { od, d: ob - oa });
  rig.orbit(null); run(1.2); check('orbit(null) returns to follow', rig.source === 'character');
  game.setMode('menu'); run(2); const ma = cam.position.clone(); run(1);
  check('menu orbit', rig.source === 'menu' && cam.position.distanceTo(ma) > 0.3 && cam.position.distanceTo(player.position) < 20);
  input.moveY = 1; run(0.5); check('no control in menu mode', hspeed() < 0.2 && !player.canControl); input.moveY = 0;
  game.setMode('play'); run(1.5);
  check('portrait fov', Math.abs(aspectFov(62, 16 / 9) - 62) < 1e-6 && aspectFov(62, 0.46) > 80 && aspectFov(62, 0.46) <= 88 && aspectFov(78, 0.46) <= 88, [aspectFov(62, 0.46), aspectFov(78, 0.46)]);
  check('clip planes', cam.near === 0.25 && cam.far >= 1500 && cam.far >= 1.6 * game.quality.drawDistance, [cam.near, cam.far]);
  check('listener + shadow focus fed', game.sky.focusCalls > 100 && game.sky.focus.distanceTo(player.position) < 3);
  const q0 = cam.quaternion.clone(); rig.shake(1, 0.5); run(0.1); const shook = cam.quaternion.angleTo(q0) > 0.002; run(1.2);
  game.settings.cameraShake = false; const q1 = cam.quaternion.clone(); rig.shake(1, 0.5); run(0.1);
  check('shake + setting', shook && cam.quaternion.angleTo(q1) < 1e-6); game.settings.cameraShake = true;

  // ------------------------------------------------------------ F. damage / death / rescue
  reset(0, 0, 0); player.addArmor(50);
  const d0 = count['player:damaged'] || 0, pd = game.postfx.damage.length;
  player.takeDamage(30, { type: 'bullet' });
  check('armor first', player.armor === 20 && player.health === 100, [player.armor, player.health]);
  player.takeDamage(50, { type: 'bullet' });
  check('damage feedback', player.health === 70 && player.armor === 0 && count['player:damaged'] === d0 + 2 && game.postfx.damage.length > pd && input.vibrations > 0, [player.health, count['player:damaged'] - d0]);
  player.heal(500); check('heal clamps', player.health === 100);
  const w0 = count['player:wasted'] || 0;
  ch.takeDamage(40, {}); player.takeDamage(999, { type: 'bullet' }); player.kill(); player.takeDamage(10); run(1);
  check('wasted exactly once', (count['player:wasted'] || 0) === w0 + 1 && player.health === 0 && !player.alive && player.wasted, [count['player:wasted'], player.health]);
  input.moveY = 1; run(1); input.moveY = 0; check('dead: no control', !player.canControl);
  run(2.5);
  check('self respawn after 4 s (flow stub)', player.alive && player.health === 100 && !player.wasted && player.canControl && (count['player:wasted'] || 0) === w0 + 1, [player.alive, player.health]);
  const bu0 = count['player:busted'] || 0; player.arrest(); player.arrest(); run(0.5);
  check('busted exactly once', count['player:busted'] === bu0 + 1 && player.busted && !player.canControl);
  run(4); check('respawn after bust', !player.busted && player.canControl);
  // vehicle explodes with the player inside
  const boom = vehicles.spawn('hatch', { position: [-20, 0.4, -60] }); adv(0.5);
  player.enterVehicle(boom, { instant: true }); run(0.3);
  const w1 = count['player:wasted'] || 0; boom.takeDamage(5000, { type: 'explosion' }); run(2);
  check('vehicle destroyed → wasted once', !boom.alive && (count['player:wasted'] || 0) === w1 + 1 && !player.alive, [boom.alive, count['player:wasted'] - w1, player.alive]);
  run(4); check('respawned on foot', player.alive && !player.inVehicle, [player.alive, player.inVehicle]);
  vehicles.despawn(boom);
  // setControl
  reset(0, 0, 0); input.moveY = 1; run(0.5); player.setControl(false); run(0.6);
  check('setControl(false) stops the character', hspeed() < 0.3 && !player.canControl, hspeed());
  player.setControl(true); run(0.5); check('control back', hspeed() > 3); input.neutral();
  player.frozen = true; input.moveY = 1; run(0.5); check('frozen', hspeed() < 0.3 && player.frozen); player.frozen = false; input.neutral();
  car.teleport(-100, 0.4, 0, 0); adv(1); reset(-104, 0, 0); player.enterVehicle(car, { instant: true }); input.throttle = 1; run(3);
  const sC = car.speed; player.setControl(false); run(0.2);
  check('setControl(false) brakes gently', car.controls.throttle === 0 && car.controls.brake > 0 && car.controls.brake < 0.6, car.controls);
  run(8); check('vehicle comes to rest', sC > 8 && Math.abs(car.speed) < 0.5 && player.inVehicle, car.speed);
  player.setControl(true); input.neutral();
  // water: on foot
  player.exitVehicle({ instant: true }); reset(180, 0, 0); run(1);
  const r0 = count['player:rescued'] || 0; notes.length = 0;
  ch.teleport(206, 0, 5, 0); run(1.5);
  check('water rescue on foot', count['player:rescued'] === r0 + 1 && Math.abs(player.position.x - 188) < 1.5 && player.health === 80 && notes.includes('Kıyıya zor çıktın') && player.canControl, { p: v3(player.position), hp: player.health, notes });
  // water: in a vehicle
  car.teleport(190, 0.4, 20, Math.PI / 2); adv(0.5); reset(188, 16, 0); player.enterVehicle(car, { instant: true }); run(0.3);
  car.teleport(207, 0.4, 20, Math.PI / 2); run(1.5);
  check('water rescue in vehicle: car lost', count['player:rescued'] === r0 + 2 && !player.inVehicle && !car.alive && player.alive && player.position.x < 195, { alive: car.alive, p: v3(player.position), inV: player.inVehicle });
  // out of the world
  reset(0, 0, 0); run(1); ch.teleport(0, -60, 0, 0); run(1.5);
  check('out-of-world rescue', count['player:rescued'] === r0 + 3 && player.position.y > -1, v3(player.position));
  // money + save
  player.addMoney(1250); player.addMoney(-5000);
  check('money never negative', player.money === 0 && count['player:money'] === 2, player.money);
  player.addMoney(777); reset(40, -40, 1); player.inventory.give('smg', 90); player.inventory.select('smg'); player.addArmor(35); ch.health = 64;
  const save = JSON.parse(JSON.stringify(player.serialize()));
  reset(0, 0, 0); player.addMoney(-777); player.kill(); run(5);
  const okLoad = player.deserialize(save); run(0.3);
  const again = player.serialize();
  check('serialize / deserialize', okLoad && again.money === 777 && again.health === 64 && again.armor === 35 && again.current === 'smg' && Math.abs(again.position[0] - 40) < 0.5 && Math.abs(again.position[2] + 40) < 0.5 && Math.abs(again.yaw - 1) < 0.05
    && JSON.stringify(again.weapons.map((w) => [w.id, w.mag + w.reserve])) === JSON.stringify(save.weapons.map((w) => [w.id, w.mag + w.reserve])), { save, again });
  check('deserialize tolerates junk', player.deserialize(null) === false && player.deserialize({ position: ['a'], weapons: 5, money: NaN }) === true && player.money === 777);

  check('no NaN', !nanSeen);
  check('no system errors', game.errors.length === 0, game.errors.slice(0, 5).map((e) => String(e && (e.message || e.error || JSON.stringify(e))).slice(0, 200)));
  // allocation soak: object counts stay flat
  reset(0, 0, 0); const kids = game.scene.children.length, ui = game.uiRoot.querySelectorAll('*').length;
  input.moveY = 1; input.lookX = 0.01; run(10); input.neutral();
  check('no object growth in 600 frames', game.scene.children.length === kids && game.uiRoot.querySelectorAll('*').length <= ui + 2, [game.scene.children.length - kids]);
  player.dispose(); rig.dispose();
  check('dispose', !document.getElementById('player-crosshair') && player.character === null);
} catch (err) {
  R.fails.push('EXCEPTION ' + (err && err.stack || err));
}
R.passed = Object.values(R.checks).filter(Boolean).length; R.total = Object.keys(R.checks).length;
delete R.checks;
window.__harnessResult = R;
window.__harnessDone = true;
