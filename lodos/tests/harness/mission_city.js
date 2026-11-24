// Full game (every real system, the real city): new game → the ten missions with the test pilot → zero errors.
// Also screenshots of mission moments in the real city.   node tools/harness.mjs tests/harness/mission_city.js --seconds 900
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { missions, flow, player } = game;
const dbg = missions.debug;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec, until) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; } return until ? !!until() : true; }
const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 80)); } await __shot(label); };
const R = { fails: [], n: {}, stubs: Object.keys(game).filter((k) => game[k] && game[k].isStub === true) };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } };
let last = null; game.events.on('mission:passed', (e) => { last = { n: 'passed', ...e }; }); game.events.on('mission:failed', (e) => { last = { n: 'failed', ...e }; });
const sub = () => { const b = document.querySelector('.lh-sub.on'); return b ? b.textContent : ''; };
try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  check('mission 1 running in the real city', missions.active && missions.current.id === 'eve_donus', missions.current);
  await shot('city_1_intro');
  await run(12, () => sub().includes('Evim')); await run(0.6); await shot('city_2_closeup');
  dbg.autopilot(true, false);
  await run(40, () => player.inVehicle); dbg.autopilot(false); await run(2); await shot('city_3_drive_objective');
  dbg.solve();
  await run(20, () => game.mode === 'cutscene' && sub().includes('Bak sen')); await run(0.7); await shot('city_4_riza');
  check('garage talk shot in the city', game.cameraRig.isCinematic && sub().includes('Bak sen'), sub());
  dbg.autopilot(true, false);
  const ids = missions.list.map((m) => m.id);
  for (let i = 0; i < ids.length; i++) {
    if (i > 0) { last = null; check(ids[i] + ' start', missions.start(ids[i]) === true, missions.list[i]); dbg.autopilot(true, true); }
    const t0 = game.time.elapsed;
    const ok = await run(300, () => last && last.id === ids[i]);
    R.n[ids[i]] = [last && last.n, Math.round(game.time.elapsed - t0)];
    check(ids[i] + ' passed in the city', ok && last.n === 'passed', [last, dbg.state()]);
    if (!ok) { missions.abort(); dbg.setDone(ids.slice(0, i + 1)); }
    await run(2); if (game.ui.menus.isOpen) game.ui.menus.hide(); game.setPaused(false);
    if (i === 0) await shot('city_5_passed');
    if (i === 4 || i === 6) { missions.start(ids[i + 1]); dbg.autopilot(false); await run(i === 4 ? 6 : 4); await shot(i === 4 ? 'city_7_phone_safehouse' : 'city_8_garage_two_shot'); missions.abort(); await run(0.5); }
  }
  dbg.autopilot(false);
  check('all ten done', missions.list.every((m) => m.done), missions.list.map((m) => m.done));
  await run(3); await shot('city_6_epilogue_garage');
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
