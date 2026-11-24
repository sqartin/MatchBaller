// Screenshots of the story presentation at normal speed: intro cutscene shot + dialogue line, title card, an
// in-mission objective with HUD, a talk shot with Rıza, and the passed banner.
//   node tools/harness.mjs tests/harness/mission_shots.js --seconds 300 [--mobile --name mission_shots_mobile]
import { bootStory } from './mission_common.js';

const { game, run, shot, R, check } = await bootStory();
const { missions, flow } = game;
const dbg = missions.debug;
let passed = null; game.events.on('mission:passed', (e) => { passed = e; });
const sub = () => { const b = document.querySelector('.lh-sub.on'); return b ? b.textContent : ''; };
const banner = () => { const b = document.querySelector('.lf-banner.on'); return b ? b.className + ' | ' + b.textContent.replace(/\s+/g, ' ').trim() : ''; };
try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  check('cutscene running with a line', game.mode === 'cutscene' && sub().includes('Beş yıl'), [game.mode, sub()]);
  await shot('1_cutscene_shot');
  await run(4.5, () => sub().includes('Evim')); await run(0.6);
  await shot('2_cutscene_closeup');
  await run(12, () => banner().includes('title'));
  await run(0.9);
  check('title card', banner().includes('Eve Dönüş'), banner());
  await shot('3_title_card');
  await run(8, () => sub().includes('Sardalya'));
  await run(0.4);
  check('phone dialogue line', sub().includes('Rıza Usta'), sub());
  await shot('4_dialogue_line');
  dbg.autopilot(true, false);
  await run(30, () => game.player.inVehicle); dbg.autopilot(false);
  await run(1.5);
  R.n.objective = (document.querySelector('#hud-layer') || {}).textContent.replace(/\s+/g, ' ').slice(0, 200);
  await shot('5_objective_driving');
  dbg.autopilot(true, false);
  await run(60, () => game.mode === 'cutscene' && sub().includes('Bak sen'));
  dbg.autopilot(false);
  await run(0.6);
  check('garage talk shot', game.cameraRig.isCinematic && sub().includes('Bak sen'), sub());
  await shot('6_talk_shot_riza');
  await run(80, () => !!passed);
  await run(1.8);
  check('passed banner', !!passed && banner().includes('passed') && banner().includes('Eve Dönüş'), banner());
  await shot('7_passed_banner');
  await run(6);
  await shot('8_next_mission_beacon');
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
