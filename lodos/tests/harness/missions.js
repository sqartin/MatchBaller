// Story end-to-end: new game → all ten missions in order with the built-in test pilot (game.missions.debug.autopilot),
// save / continue in between, cleanup audits after every mission, then the failure paths (player killed, mission
// vehicle destroyed, timer expired, abort mid-cutscene) with retry.
//   node tools/harness.mjs tests/harness/missions.js --seconds 600
import { bootStory } from './mission_common.js';

const { game, run, R, check } = await bootStory({ ai: !/fallback/.test(location.search + (window.__MODE || '')) && !window.__FALLBACK });
const { missions, player, flow, ui } = game;
const dbg = missions.debug;
const log = []; let last = null;
for (const n of ['mission:started', 'mission:passed', 'mission:failed', 'mission:aborted']) game.events.on(n, (e) => { last = { n, ...e }; log.push(n.slice(8) + ':' + e.id); });
let objective = null; game.events.on('mission:objective', (e) => { objective = e.text; });
const tagged = (list, tag) => list.filter((x) => x.tag === tag).length;
const menuClose = () => { if (ui.menus.isOpen) ui.menus.hide(); if (game.paused) game.setPaused(false); };

function audit(label, base) {
  const veh = game.vehicles.list.length - base.veh, extra = game.vehicles.list.filter((v) => !base.vehSet.has(v));
  check(label + ': vehicles cleaned', veh <= 1 && extra.every((v) => v === player.vehicle || v.alive), { veh });
  check(label + ': characters cleaned', game.characters.list.length === base.chars, [game.characters.list.length, base.chars]);
  check(label + ': mission markers gone', tagged(game.markers.list, 'mission') === 0, tagged(game.markers.list, 'mission'));
  check(label + ': mission blips gone', tagged(ui.blips.list, 'mission') === 0, tagged(ui.blips.list, 'mission'));
  check(label + ': mission pickups gone', tagged(game.pickups.list, 'mission') === 0, tagged(game.pickups.list, 'mission'));
  check(label + ': objective + timers cleared', objective === null && dbg.state().timers.length === 0 && dbg.pending().length === 0, [objective, dbg.state()]);
  check(label + ': world restored', game.mode === 'play' && player.frozen === false && !game.cameraRig.isCinematic && !document.querySelector('#fx-layer.letterbox'), [game.mode, player.frozen, game.cameraRig.isCinematic]);
  check(label + ': wanted restored', game.wanted.level === 0 && !game.wanted.locked && game.wanted.suppressed === false && game.wanted.maxLevel === 5, [game.wanted.level, game.wanted.locked, game.wanted.suppressed, game.wanted.maxLevel]);
  check(label + ': inactive', missions.active === false && missions.current === null, missions.current);
}
const baseline = () => ({ veh: game.vehicles.list.length, vehSet: new Set(game.vehicles.list), chars: game.characters.list.length });

try {
  check('contract list', missions.list.length === 10 && missions.list.every((m) => m.id && m.title && m.brief && m.reward > 0), missions.list.map((m) => m.id));
  check('only first unlocked', missions.list[0].unlocked && missions.list.slice(1).every((m) => !m.unlocked && !m.done), missions.list.map((m) => m.unlocked));
  flow.startup({}); await run(1);
  flow.newGame(); await run(4);
  check('mission 1 started by new game', missions.active && missions.current.id === 'eve_donus' && log.includes('started:eve_donus'), [missions.current, log]);
  check('locked mission refuses', missions.start('lodos') === false, null);
  const ids = missions.list.map((m) => m.id);
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i], item = missions.list[i];
    const base = baseline();
    if (i === 0) { const own = game.vehicles.list.filter((v) => v.type === 'hatch'); base.veh -= own.length; for (const v of own) base.vehSet.delete(v); base.chars = 1; }
    const money0 = player.money;
    if (i === 1) {
      // world start marker: walk into the beacon
      const p = game.world.poi('garage');
      check('start beacon placed', dbg.state().starts.join() === id && tagged(game.markers.list, 'mission-start') === 1 && tagged(ui.blips.list, 'mission-start') === 1, dbg.state());
      game.wanted.setLevel(2);
      if (player.inVehicle) player.exitVehicle({ instant: true });
      player.teleport(p.x + 30, 0, p.z, 0); await run(0.5); player.teleport(p.x, 0, p.z, 0); await run(0.6);
      check('no start while wanted', !missions.active, missions.current);
      game.wanted.clear(); await run(0.6);
      check('start by walking into the beacon', missions.active && missions.current.id === id, missions.current);
      check('start beacon removed while active', tagged(game.markers.list, 'mission-start') === 0, null);
    } else if (i > 0) {
      check(id + ' unlocked', item.unlocked && !item.done, item);
      check(id + ' start()', missions.start(id) === true, null);
    }
    dbg.autopilot(true, true);
    const t0 = game.time.elapsed;
    const ok = await run(240, () => last && last.n !== 'mission:started' && last.id === id);
    dbg.autopilot(false);
    R.n[id] = Math.round((game.time.elapsed - t0) * 10) / 10;
    check(id + ' passed', ok && last.n === 'mission:passed' && last.reward === item.reward && last.title === item.title, [last, dbg.state()]);
    if (!ok) { missions.abort(); dbg.setDone(ids.slice(0, i + 1)); }
    check(id + ' reward paid', player.money >= money0 + item.reward, [money0, player.money]);
    check(id + ' done + next unlocked', item.done && (i === 9 || missions.list[i + 1].unlocked), missions.list.map((m) => [m.unlocked, m.done]));
    await run(1.5); menuClose();
    audit(id, base);
    check(id + ' saved', (game.save.get('story', {}).done || []).length === i + 1, game.save.get('story', null));
    if (i === 4 || i === 8) {
      // save → continue: progress and unlock chain survive
      if (player.inVehicle) player.exitVehicle({ instant: true });
      await run(6.5);
      check('saveGame', flow.saveGame() === true, flow.state);
      missions.progress.done = []; flow.continueGame(); await run(4);
      check('continue restores progress', missions.list.filter((m) => m.done).length === i + 1 && missions.list[i + 1].unlocked && !missions.active, missions.list.map((m) => m.done));
    }
  }
  check('all done', missions.list.every((m) => m.done && m.unlocked), null);
  check('weapons granted', ['pistol', 'smg', 'shotgun', 'rifle'].every((w) => player.inventory.has(w)), player.inventory.list());
  check('no start beacons after the finale', dbg.state().starts.length === 0, dbg.state());
  R.n.money = player.money;

  // ---- failure: player killed mid-mission → failed → respawn → failed menu → retry → pass
  let base = baseline();
  missions.start('tahsilat'); dbg.autopilot(true, true); await run(1.2); dbg.autopilot(false);
  check('tahsilat running', missions.active, dbg.state());
  player.kill({ type: 'bullet' }); await run(0.3);
  check('killed → mission:failed', last.n === 'mission:failed' && last.id === 'tahsilat' && !missions.active, last);
  await run(9);
  check('failed menu after respawn', ui.menus.isOpen && ui.menus.current === 'failed', ui.menus.current);
  menuClose();
  check('retry()', missions.retry() === true && missions.active, null);
  dbg.autopilot(true, true);
  let ok = await run(200, () => last.n === 'mission:passed' && last.id === 'tahsilat');
  dbg.autopilot(false);
  check('retry passes, no second reward', ok && last.reward === 0, last);
  await run(1.5); audit('after kill+retry', base);

  // ---- failure: mission vehicle destroyed
  base = baseline();
  missions.start('ilk_teslimat'); dbg.autopilot(true, true); await run(30, () => player.vehicle && player.vehicle.type === 'pickup'); dbg.autopilot(false);
  check('in the truck, timer runs', player.inVehicle && dbg.state().timers.length === 1, dbg.state());
  const truck = player.vehicle; player.exitVehicle({ instant: true }); player.teleport(player.position.x + 30, 0, player.position.z, 0); await run(0.3); truck.explode(); await run(2, () => last.n === 'mission:failed');
  check('vehicle destroyed → failed', last.n === 'mission:failed' && /Kamyonet/.test(last.reason), last);
  await run(8); menuClose(); await run(8); menuClose();
  audit('after wreck', { ...base, chars: game.characters.list.length });

  // ---- failure: timer expiry, then retry skips the intro, then abort
  base = baseline();
  missions.retry(); dbg.autopilot(true, true); await run(30, () => player.vehicle && player.vehicle.type === 'pickup'); dbg.autopilot(false);
  dbg.timeLeft(1.5); await run(3, () => last.n === 'mission:failed');
  check('timer expiry → failed', last.n === 'mission:failed' && /Geç kaldın/.test(last.reason), last);
  await run(1.5);
  check('failed menu shown', ui.menus.isOpen && ui.menus.current === 'failed', ui.menus.current);
  menuClose();
  audit('after timer', base);

  // ---- abort mid-cutscene (normal speed), restart, cutscene skip
  base = baseline();
  if (player.inVehicle) player.exitVehicle({ instant: true });
  missions.start('golge'); await run(2.5);
  check('intro cutscene running', game.mode === 'cutscene' && game.cameraRig.isCinematic && dbg.pending().includes('cutscene') && !!document.querySelector('#fx-layer.letterbox'), [game.mode, dbg.pending()]);
  check('player moved to the mission start', Math.hypot(player.position.x - game.world.poi('marina_workshop').x, player.position.z - game.world.poi('marina_workshop').z) < 6, null);
  missions.abort(); await run(1);
  check('abort event', last.n === 'mission:aborted', last);
  audit('after abort', base);
  missions.start('golge'); await run(2); dbg.skip(); await run(1.5);
  check('debug.skip ends the cutscene', game.mode === 'play' && !game.cameraRig.isCinematic && missions.active, [game.mode, dbg.pending()]);
  missions.abort(); await run(0.5);

  // ---- reset
  missions.reset();
  check('reset', missions.list[0].unlocked && missions.list.every((m) => !m.done) && dbg.state().starts.join() === 'eve_donus', dbg.state());
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.log = log.join(' ');
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message).slice(0, 12);
check('zero game errors', game.errors.length === 0, R.errors);
window.__harnessResult = R; window.__harnessDone = true;
