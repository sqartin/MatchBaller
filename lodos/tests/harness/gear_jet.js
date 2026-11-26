// Jetpack: dev equip → take-off (Space) → hover → fly → shooting the pistol while flying (long gun swapped) → descend
// (Ctrl) and land softly → take it off; hidden pickup at the military helipad; no errors.
//   node tools/harness.mjs tests/harness/gear_jet.js --seconds 600 --mobile [--quality potato]
import { setup, finish } from './gear_common.js';

const { game, player, run, shot, check, R, axes, press, pos } = await setup();
const G = game.gear;
try {
  const sq = game.world.poi('airport_runway_start');
  player.teleport(sq.x + 260, undefined, sq.z, 1.5708); await run(1.5);
  check('jetpack equipped (dev)', G.dev('jetpack') && G.jetpack && !G.jetpackFlying);
  game.cameraRig.snap(true); await run(0.6);
  await shot('jet_ground');
  const y0 = player.position.y;
  await window.__key('Space', 'down'); await run(2.2); await window.__key('Space', 'up');
  check('take-off', G.jetpackFlying && player.position.y > y0 + 6, { y0, y: player.position.y, fly: G.jetpackFlying });
  await shot('jet_takeoff');
  await run(1.5);
  const yH = player.position.y; await run(1.5);
  check('hover holds height', Math.abs(player.position.y - yH) < 0.8 && Math.abs(player.velocity.y) < 0.6, { yH, y: player.position.y, vy: player.velocity.y });
  await shot('jet_hover');
  axes.moveY = 1; await run(2.5);
  const hs = Math.hypot(player.velocity.x, player.velocity.z);
  check('flies forward', hs > 6 && G.jetpackFlying, { hs });
  await shot('jet_fly');
  axes.moveY = null; await run(1.5);
  // weapons: a long gun is swapped for the pistol; the pistol fires in the air
  const inv = player.inventory;
  inv.give('rifle', 90); inv.give('pistol', 60); inv.select('rifle');
  await run(0.3);
  check('long gun swapped for the pistol', inv.current === 'pistol', inv.current);
  let shots = 0; const off = game.events.on('combat:shot', (e) => { if (e && e.owner === player.character) shots++; });
  const fr = game.input.touch && game.input.touch.rect('fire');
  if (fr && fr.visible) {
    for (let i = 0; i < 4; i++) { await window.__touch([{ id: 7, x: fr.cx, y: fr.cy }], 'start'); await run(0.25); await window.__touch([{ id: 7, x: fr.cx, y: fr.cy }], 'end'); await run(0.35); }
  } else {
    for (let i = 0; i < 4; i++) { await window.__mouse('down', 420, 200); await run(0.25); await window.__mouse('up', 420, 200); await run(0.35); }
  }
  R.n.scheme = game.input.scheme;
  check('shoots while flying', shots > 0 && G.jetpackFlying, { shots, fire: fr });
  await shot('jet_shoot');
  off();
  // descend and land
  await window.__key('ControlLeft', 'down');
  await run(20, () => !G.jetpackFlying);
  await window.__key('ControlLeft', 'up');
  await run(0.8);
  check('landed softly, still wearing it', G.jetpack && !G.jetpackFlying && player.health >= 95 && player.character.onGround, { hp: player.health, p: pos() });
  await shot('jet_landed');
  check('taken off (dev)', G.dev('jetpack') && !G.jetpack);
  // hidden pickup at the military helipad
  const js = G.spots.find((s) => s.kind === 'jet' && !s.once && Math.abs(s.x - 2500) < 1500);
  check('military jetpack spot', !!js, js && [js.x, js.z]);
  if (js) {
    player.teleport(js.x + 6, js.y + 0.05, js.z, -1.57); await run(1.2);
    game.cameraRig.snap(true); await run(0.4); await shot('jet_pickup');
    player.teleport(js.x, js.y + 0.05, js.z, 0); await run(1.2);
    check('picked up at the helipad', G.jetpack, { p: pos() });
    G.dev('jetpack');
  }
} catch (e) { check('exception', false, String(e && e.stack || e)); }
finish(game, R);
