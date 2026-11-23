// Player + camera with every real system that exists (characters included), driven by
// real keyboard events on desktop. Run:
//   node tools/harness.mjs tests/harness/player_real.js --seconds 120
//   node tools/harness.mjs tests/harness/player_real.js --seconds 120 --mobile --name player_real_mobile
//   node tools/harness.mjs tests/harness/player_real.js --seconds 120 --mobile --portrait --name player_real_portrait
import { bootWith } from '../../src/debug/boot.js';
import { createInput } from '../../src/core/input.js';
import { createAudio } from '../../src/audio/audio.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createSky } from '../../src/world/sky.js';
import { createFx } from '../../src/fx/particles.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createUI } from '../../src/ui/ui.js';
import { createPostfx } from '../../src/fx/postfx.js';
import { aspectFov } from '../../src/core/cameraUtil.js';
import { instrument, round, v3 } from './playerFakes.js';

const game = await bootWith({
  input: createInput, audio: createAudio, physics: createPhysics, world: createWorld, sky: createSky, fx: createFx,
  vehicles: createVehicles, characters: instrument(createCharacters), combat: createCombat, player: createPlayer,
  cameraRig: createCameraRig, ui: createUI, postfx: createPostfx,
}, { start: false, mode: 'play' });
const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
const { player, input, vehicles, physics } = game; const rig = game.cameraRig, cam = game.camera;
for (const sb of physics.world.bodies) if (sb.type === 2) { sb.aabbNeedsUpdate = true; sb.updateAABB(); }   // see player_main.js
const R = { fails: [], n: { scheme: input.scheme, aspect: round(game.viewport.aspect), mobile: game.isMobile } };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = async (code, ph) => { await __key(code, ph); await sleep(8); };
const adv = (s) => game.advance(s);
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await __shot(label); };
const desktop = !game.isMobile;

try {
  player.spawn({ x: 0, z: 0, yaw: 0 });
  const car = vehicles.spawn('sport', { position: [-2.7, 0.4, 2], yaw: 0, color: 0xd9482b });
  adv(1.5);
  check('real systems', !input.isStub && !game.ui.isStub && !game.postfx.isStub && !game.sky.isStub && !game.combat.isStub && !vehicles.isStub && !game.audio.isStub && !game.fx.isStub, 0);
  check('foot context', input.context === 'foot' && rig.source === 'character', [input.context, rig.source]);
  await shot('foot');
  check('fov for aspect', Math.abs(cam.fov - aspectFov(62, game.viewport.aspect)) < 0.5, cam.fov); R.n.fovFoot = round(cam.fov);
  player.inventory.give('rifle', 120); player.inventory.select('rifle'); adv(0.4);
  check('crosshair with firearm', document.getElementById('player-crosshair').classList.contains('on'), 0);
  await shot('armed');
  if (desktop) {
    await key('KeyW', 'down'); adv(1.5);
    check('W walks along camera forward', player.position.z > 4 && Math.abs(player.position.x) < 0.6, v3(player.position));
    await key('ShiftLeft', 'down'); adv(0.8); R.n.sprint = round(Math.hypot(player.velocity.x, player.velocity.z)); await key('ShiftLeft', 'up');
    check('shift sprints', R.n.sprint > 6.5, R.n.sprint);
    await key('KeyW', 'up'); adv(0.5);
    player.teleport(0, 0, 0, 0); adv(0.4);
    await key('KeyF', 'down'); adv(0.05); await key('KeyF', 'up'); adv(3.5);
    check('F enters the car', player.inVehicle && car.driver === player.character && input.context === 'vehicle', [player.inVehicle, input.context]);
  } else {
    check('touch scheme', input.scheme === 'touch', input.scheme);
    check('touch prompt for entering', player.enterCandidate === car || (adv(0.3), player.enterCandidate === car), 0);
    await shot('enter_prompt');
    player.enterVehicle(car, { instant: true }); adv(0.5);
  }
  check('chase camera', rig.source === 'vehicle' && car.isPlayerVehicle && car.engineOn, [rig.source, car.engineOn]);
  adv(1); await shot('vehicle');
  if (desktop) {
    await key('KeyW', 'down'); adv(4); R.n.speed4s = round(car.speed);
    check('W accelerates', car.speed > 12, car.speed);
    await key('KeyA', 'down'); adv(0.7); await shot('vehicle_turn'); await key('KeyA', 'up');
    await key('KeyW', 'up'); await key('KeyS', 'down'); adv(7); R.n.reverseSpeed = round(car.speed);
    check('S brakes, then reverses', car.speed < -2 && player.reversing, car.speed);
    await key('KeyS', 'up'); await key('KeyW', 'down'); adv(0.1);
    check('W while reversing brakes', car.controls.brake > 0.3 && Math.abs(car.controls.throttle) < 1e-6, car.controls);
    adv(3.5); check('forward again', car.speed > 3 && !player.reversing, car.speed);
    adv(3); await key('KeyW', 'up'); const s = car.speed, hp = player.health;
    await key('KeyF', 'down'); adv(0.05); await key('KeyF', 'up'); adv(0.2);
    check('F at speed bails out', s > 8 && !player.inVehicle && player.health < hp && player.alive, [s, player.health]);
    adv(4);
    check('on foot again', input.context === 'foot' && rig.source === 'character' && player.canControl, [input.context, rig.source]);
  } else {
    check('vehicle fov for aspect', Math.abs(cam.fov - aspectFov(60, game.viewport.aspect)) < 0.6 && cam.fov <= 88, cam.fov); R.n.fovVehicle = round(cam.fov);
    rig.cycleView(); adv(1); await shot('vehicle_far');
    player.exitVehicle(); adv(1.5);
    check('exit', !player.inVehicle && input.context === 'foot', 0);
  }
  player.takeDamage(35, { type: 'bullet' }); adv(0.1); await shot('damage');
  player.kill(); adv(1);
  check('wasted', !player.alive && player.wasted, 0);
  adv(4); check('respawn (flow stub)', player.alive && player.health === 100, player.health);
  check('no system errors', game.errors.length === 0, game.errors.slice(0, 4).map((e) => String(e && (e.message || e.error && e.error.message || JSON.stringify(e))).slice(0, 240)));
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
