// Full-game UI pass (bootAll): title reel over the bridge, settings tabs, new game → HUD on foot, health bars in a fight,
// vehicle + wanted HUD, pause, mission passed / failed, wasted. Layout audits on every shot; game.errors must stay empty.
//   node tools/harness.mjs tests/harness/ui_game.js --seconds 400 --shots 0 [--mobile] [--portrait]
import * as THREE from 'three';
import { injectFonts, sleep, audit, overlaps } from './ui_common.js';
import { boot } from '../../src/debug/bootAll.js';

await injectFonts();
try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const ui = game.ui, menus = ui.menus;
const R = { viewport: `${innerWidth}x${innerHeight}`, issues: [] };
const check = (l, hud) => { R.issues.push(...audit(l)); if (hud) R.issues.push(...overlaps(l)); };
const shot = async (label, n = 4) => { for (let i = 0; i < n; i++) { game.tick(0, true); await sleep(70); } await window.__shot(label); };
const step = async (sec) => { const n = Math.ceil(sec / 0.25); for (let i = 0; i < n; i++) { game.advance(0.25); await sleep(5); } };

try {
  game.flow.startup({});
  await step(1.4); await sleep(900);
  await shot('title_0'); check('title');
  R.titleActive = menus.titleCam.active;
  await step(10.2); await shot('title_1');
  await step(9.2); await shot('title_2');
  await step(11.2); await shot('title_3');
  R.titleShot = menus.titleCam.shot;
  menus.showSettings(); await step(0.3); await sleep(400);
  await shot('title_settings'); check('title_settings');
  menus.back();

  game.flow.newGame();
  await step(2.6);
  game.flow.finish();
  try { if (game.missions.active) game.missions.abort(); } catch (e) { /* optional */ }
  if (game.mode !== 'play') game.setMode('play');
  try { game.cutscene && game.cutscene.stop && game.cutscene.stop(); } catch (e) { /* optional */ }
  ui.letterbox(false); ui.hud.setVisible(true); ui.fade(0, 0);
  game.player.setControl(true);
  ui.hud.setObjective('Rıza Usta\'nın garajına git');
  ui.notify('Oyun kaydedildi', { icon: 'save' });
  await step(1.2);
  await shot('hud_foot'); check('hud_foot', true);

  // ---- a fight: three characters ahead of the player, hurt
  const p = game.player, pos = p.position, yaw = p.yaw;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const mk = (preset, team, side, ahead) => game.characters.create({ preset, team, kind: team === 'police' ? 'cop' : 'npc', position: new THREE.Vector3(pos.x + fx * ahead - fz * side, pos.y, pos.z + fz * ahead + fx * side), yaw: yaw + Math.PI, physics: true });
  const foes = [mk('gang_a', 'gang', -2.2, 7), mk('cop', 'police', 0.4, 9), mk('civilian', 'civilian', 2.6, 6.5)];
  foes[0].takeDamage(45, { type: 'bullet' }); foes[1].takeDamage(20, { type: 'bullet' }); foes[2].takeDamage(70, { type: 'melee' });
  await step(0.6);
  R.bars = ui.healthBars.count;
  await shot('healthbars'); check('healthbars', true);
  await step(4.5);
  R.barsAfterFade = ui.healthBars.count;

  // ---- vehicle + wanted
  const v = game.vehicles.spawn('sport', { position: [pos.x + fx * 4 + fz * 3, pos.y + 0.6, pos.z + fz * 4 - fx * 3], yaw, mode: 'parked' });
  if (v) { p.enterVehicle(v, { instant: true }); }
  game.wanted.setLevel(3);
  await step(0.6);
  if (v && v.body) { v.body.velocity.set(fx * 24, 0, fz * 24); }
  await step(0.3);
  await shot('hud_vehicle_wanted'); check('hud_vehicle_wanted', true);
  R.inVehicle = p.inVehicle;

  menus.showPause(); await sleep(450);
  await shot('pause'); check('pause');
  R.devItem = !!document.querySelector('.lm-item.dev');
  menus.hide();
  game.wanted.clear();
  if (p.inVehicle) p.exitVehicle({ instant: true });

  ui.banner({ kind: 'passed', title: 'Eve Dönüş', reward: 1500 });
  await step(2.2); await shot('mission_passed'); check('mission_passed');
  ui.overlays.dismissBanner(); await step(0.8);
  menus.showFailed({ reason: 'Rıza Usta\'nın aracı hurdaya döndü.' }); await sleep(400);
  await shot('mission_failed'); check('mission_failed');
  menus.hide();
  game.flow.respawn('wasted');
  await step(1.6); await shot('wasted'); check('wasted');
  game.flow.finish();
} catch (err) {
  R.error = String(err && err.stack || err);
}
R.errors = game.errors.map((e) => `${e.system}.${e.hook}: ${e.message}`);
window.__harnessResult = R;
window.__harnessDone = true;
