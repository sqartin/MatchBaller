// flow end-to-end: startup → newGame → walk → kill → respawn → busted → saveGame → continueGame → quit to menu.
//   node tools/harness.mjs tests/harness/flow_main.js --seconds 240 [--mobile --name flow_mobile]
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
import { createFlow } from '../../src/gameplay/flow.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await bootWith({
  input: createInput, audio: createAudio, physics: createPhysics, world: createWorld, sky: createSky, fx: createFx,
  vehicles: createVehicles, characters: createCharacters, combat: createCombat, player: createPlayer,
  cameraRig: createCameraRig, ui: createUI, postfx: createPostfx, flow: createFlow,
}, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.hidden = true;
const { player, flow, sky } = game;
const R = { fails: [], n: { worldStub: game.world.isStub === true } };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const adv = (s) => game.advance(s);
const tickP = () => new Promise((r) => setTimeout(r, 0));
const shot = async (label) => { for (let i = 0; i < 6; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 60)); } await __shot(label); };
const r2 = (v) => Math.round(v * 100) / 100;
const fadeA = () => game.ui.overlays ? game.ui.overlays.fadeAlpha : (parseFloat((document.querySelector('.lf-fade') || {}).style?.opacity) || 0) * (document.querySelector('.lf-fade')?.style.display === 'none' ? 0 : 1);
const sats = []; const origSat = game.postfx.setSaturation.bind(game.postfx);
game.postfx.setSaturation = (v) => { sats.push(v); return origSat(v); };
const ev = {}; for (const n of ['flow:newGame', 'flow:continued', 'flow:saved', 'flow:respawned', 'flow:menu', 'player:spawned']) game.events.on(n, () => { ev[n] = (ev[n] || 0) + 1; });

try {
  // ---- startup
  flow.startup({});
  adv(2);
  check('menu mode', game.mode === 'menu' && flow.state === 'menu' && game.ui.menus.isOpen === true && game.cameraRig.source === 'menu', [game.mode, flow.state, game.cameraRig.source]);
  check('no save', flow.hasSave === false, flow.hasSave);
  check('hud hidden', game.ui.hud.visible !== true, game.ui.hud.visible);
  check('menu music', game.audio.cue === 'menu', game.audio.cue);
  await shot('menu');

  // ---- new game
  player.addMoney(999); player.inventory.give('pistol', 30);
  let done = false; flow.newGame().then(() => { done = true; });
  adv(0.3); check('busy + fading', flow.busy && fadeA() > 0.2, fadeA());
  adv(3); await tickP();
  const pier = game.world.poi('ferry_pier');
  check('newGame resolved', done && !flow.busy && flow.state === 'play', [done, flow.state]);
  check('play mode', game.mode === 'play' && !game.ui.menus.isOpen && game.ui.hud.visible !== false, [game.mode, game.ui.hud.visible]);
  check('money 250, fists', player.money === 250 && player.inventory.current === 'fist' && !player.inventory.has('pistol'), [player.money, player.inventory.current]);
  check('at ferry pier', Math.hypot(player.position.x - pier.x, player.position.z - pier.z) < 3, [r2(player.position.x), r2(player.position.z), pier.x, pier.z]);
  check('time 17.5 clear', Math.abs(sky.timeOfDay - 17.5) < 0.2 && sky.weather === 'clear', [sky.timeOfDay, sky.weather]);
  check('fade gone', fadeA() < 0.05, fadeA());
  check('saved after new game', flow.hasSave === true && ev['flow:newGame'] === 1, ev);
  R.n.vehicles = game.vehicles.list.length; R.n.spawn = [r2(player.position.x), r2(player.position.y), r2(player.position.z)];
  if (game.world.isStub) check('stub fleet', game.vehicles.list.length >= 4, game.vehicles.list.length);
  check('camera follows', game.cameraRig.source === 'character', game.cameraRig.source);
  await shot('newgame');

  // ---- walk
  const p0 = player.position.clone();
  await __key('KeyW', 'down'); await new Promise((r) => setTimeout(r, 20)); adv(2); await __key('KeyW', 'up'); await new Promise((r) => setTimeout(r, 20)); adv(0.3);
  R.n.walked = r2(player.position.distanceTo(p0));
  check('walked', R.n.walked > 2, R.n.walked);

  // ---- wasted
  player.addMoney(7000 - player.money); player.inventory.give('smg', 90);
  const tod0 = sky.timeOfDay;
  player.kill();
  adv(0.5);
  check('slow motion', game.time.scale < 0.5 && flow.state === 'respawn' && sats.includes(0.1), [game.time.scale, flow.state, sats]);
  await shot('wasted');
  adv(6); await tickP();
  const hosp = game.world.poi('hospital');
  check('respawn done', !flow.busy && flow.state === 'play' && game.time.scale === 1 && sats[sats.length - 1] === 1, [flow.state, game.time.scale, sats]);
  check('alive, full health', player.alive && player.health === player.maxHealth && !player.wasted, [player.alive, player.health]);
  check('at hospital', Math.hypot(player.position.x - hosp.x, player.position.z - hosp.z) < 3, [r2(player.position.x), r2(player.position.z)]);
  check('fee 500 max', player.money === 6500, player.money);
  check('keeps weapons', player.inventory.has('smg') && player.inventory.ammo('smg').mag + player.inventory.ammo('smg').reserve === 90, 0);
  check('fade back', fadeA() < 0.05, fadeA());
  R.n.todAfter = r2(sky.timeOfDay); R.n.tod0 = r2(tod0);
  await shot('respawned');

  // ---- busted (10 %)
  player.addMoney(1200 - player.money);
  player.arrest(); adv(7); await tickP();
  const ps = game.world.poi('police_station');
  check('busted done', !flow.busy && game.time.scale === 1 && !player.busted && player.money === 1080, [flow.state, game.time.scale, player.money]);
  check('at police station', Math.hypot(player.position.x - ps.x, player.position.z - ps.z) < 3, [r2(player.position.x), r2(player.position.z)]);
  const a = player.inventory.ammo('smg');
  check('ammo confiscated', player.inventory.current === 'fist' && a.mag + a.reserve === 0, [player.inventory.current, a.mag, a.reserve]);

  // ---- throwing systems must not leave slow motion / black
  const oSpawn = player.spawn, oBanner = game.ui.banner;
  game.ui.banner = () => { throw new Error('banner boom'); };
  let thrown = 0; player.spawn = function (o) { if (thrown++ === 0) throw new Error('spawn boom'); return oSpawn.call(player, o); };
  player.kill(); adv(7); await tickP();
  check('recovers from throws', game.time.scale === 1 && sats[sats.length - 1] === 1 && fadeA() < 0.05 && !flow.busy, [game.time.scale, fadeA()]);
  player.spawn = oSpawn; game.ui.banner = oBanner;
  R.n.reportedAfterThrowTest = game.errors.length; game.errors.length = 0;
  adv(9); await tickP();
  check('retry revives after a failed spawn', player.alive && !player.wasted && game.time.scale === 1 && !flow.busy, [player.alive, player.wasted]);

  // ---- save / continue
  player.addMoney(4321 - player.money); player.inventory.give('shotgun', 20);
  const sp = game.world.poi('safehouse') || { x: 20, z: 20, yaw: 1 };
  player.teleport(sp.x, undefined, sp.z, 1.2); adv(0.5); sky.setTime(9.25);
  check('saveGame', flow.saveGame() === true && game.save.get('game').player.money === 4321, game.save.get('game'));
  const raw = JSON.parse(localStorage.getItem('lodos.save.v1') || '{}'); check('persisted', !!raw.game && raw.game.version === game.version, Object.keys(raw));
  const saved = player.position.clone();
  // wreck the state, go to the menu, then continue
  player.addMoney(-4000); player.inventory.clear(); player.teleport(0, undefined, 0, 0); sky.setTime(2); game.save.data.game = JSON.parse(JSON.stringify(raw.game));
  game.events.emit('ui:quitToMenu'); adv(1.5);
  check('back in menu', game.mode === 'menu' && flow.state === 'menu' && game.ui.menus.isOpen && game.ui.hud.visible !== true && ev['flow:menu'] === 1, [game.mode, flow.state]);
  game.save.data.game = JSON.parse(JSON.stringify(raw.game));      // quitting saved the wrecked state; restore the snapshot under test
  check('hasSave', flow.hasSave === true, 0);
  await shot('menu_continue');
  done = false; flow.continueGame().then(() => { done = true; }); adv(3.5); await tickP();
  check('continued', done && game.mode === 'play' && flow.state === 'play' && ev['flow:continued'] === 1, [done, game.mode]);
  check('state restored', player.money === 4321 && player.inventory.has('shotgun') && player.position.distanceTo(saved) < 1.5 && Math.abs(sky.timeOfDay - 9.25) < 0.2,
    [player.money, player.inventory.has('shotgun'), r2(player.position.distanceTo(saved)), r2(sky.timeOfDay)]);
  await shot('continued');

  // ---- autosave + visibility
  ev['flow:saved'] = 0; adv(62);
  check('autosave after 60 s', ev['flow:saved'] >= 1, ev['flow:saved']);
  ev['flow:saved'] = 0; game.events.emit('app:visibility', { hidden: true }); game.ui.menus.hide();
  check('saves when hidden', ev['flow:saved'] === 1, ev['flow:saved']);

  // ---- quit in the middle of a respawn
  player.kill(); adv(1); flow.toMainMenu(); adv(1);
  check('quit mid-respawn is clean', game.time.scale === 1 && game.mode === 'menu' && !flow.busy && sats[sats.length - 1] === 1, [game.time.scale, game.mode]);
  adv(2); check('menu fade gone', fadeA() < 0.05, fadeA());
  check('time scale 1', game.time.scale === 1, game.time.scale);
  check('no errors', game.errors.length === 0, game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message));
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message);
R.ok = R.fails.length === 0;
window.__harnessResult = R; window.__harnessDone = true;
