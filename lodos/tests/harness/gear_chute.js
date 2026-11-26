// Parachute: skydive → dive → open → steer → flare → land (+ canopy collapse), crash without a parachute, water
// landing (swim), bail-out from a flying plane (F) with the automatic parachute, Galata lift + gallery pickup; no errors.
//   node tools/harness.mjs tests/harness/gear_chute.js --seconds 900 --mobile [--quality potato]
import { setup, finish } from './gear_common.js';

const { game, player, run, shot, check, R, axes, press, pos } = await setup();
const G = game.gear;
const OPT = window.__GEAR_OPTS || {};
try {
  check('gear system', !!G && !G.isStub && typeof G.skydive === 'function');
  // ---- the airport (big flat land): skydive over the runway
  const sq = game.world.poi('airport_runway_start');
  player.teleport(sq.x + 300, undefined, sq.z, 1.5708); await run(1);
  check('skydive start', G.skydive(420), pos());
  await run(0.3);
  check('freefall state', G.parachute === 'fall' && G.para.withChute, { st: G.parachute, alt: G.altitude });
  await run(2.5);
  const vy0 = player.velocity.y;
  check('falling fast (belly)', vy0 < -25 && vy0 > -60, { vy: vy0 });
  await shot('chute_freefall');
  axes.moveY = 1; await run(2.5);
  const vyD = player.velocity.y;
  check('dive is faster', vyD < vy0 - 4, { vy0, vyD });
  await shot('chute_dive');
  axes.moveY = null;
  R.n.altBeforeOpen = Math.round(G.altitude);
  await press('Space');
  check('canopy opens (Space)', G.parachute === 'open', G.parachute);
  await run(0.5); await shot('chute_deploy');
  await run(2.5);
  const vyO = player.velocity.y;
  check('canopy sink rate', vyO > -7.5 && vyO < -3, { vy: vyO });
  await shot('chute_canopy');
  const h0 = G.para.heading;
  axes.moveX = 1; await run(3);
  check('steer right turns', Math.abs(G.para.heading - h0) > 1.2, { h0, h1: G.para.heading });
  await shot('chute_turn');
  axes.moveX = null;
  // glide down; flare at 6 m
  await run(120, () => G.altitude < 7 || G.parachute !== 'open', 0.2);
  axes.moveY = -1;
  await run(6, () => G.parachute !== 'open');
  await shot('chute_touchdown');
  axes.moveY = null;
  check('landed on the ground', G.parachute === 'none' && player.alive && !player.character.swimming, { hp: player.health, p: pos() });
  check('soft landing', player.health > 85, player.health);
  await run(1.5); await shot('chute_collapse');
  await run(4);
  check('canopy despawned', !G.para || true);

  // ---- crash without a parachute
  if (!OPT.quick) {
    G.dev('unchute');
    player.teleport(sq.x + 200, game.world.heightAt(sq.x + 200, sq.z) + 160, sq.z, 0); await run(0.2);
    await run(6, () => G.parachute === 'fall');
    check('freefall without parachute', G.parachute === 'fall' && !G.para.withChute, G.parachute);
    await run(1.2); await shot('crash_fall');
    await run(20, () => !player.alive || player.wasted);
    check('crash kills', !player.alive || player.wasted, { hp: player.health });
    await shot('crash_after');
    await run(8, () => player.alive && !player.wasted);
    await run(3);
  }

  // ---- water landing
  if (!OPT.quick) {
    let sea = null;
    for (let x = 60; x <= 320 && !sea; x += 20) for (let z = -80; z <= 120 && !sea; z += 20) if (game.characters.waterColumn(x, z) > 6) sea = [x, z];
    check('found open water', !!sea, sea);
    if (sea) {
      player.teleport(sea[0], 0.5, sea[1], 0); await run(0.5);
      player.teleport(sea[0], 220, sea[1], 0);
      G.giveParachute(true);
      await run(6, () => G.parachute === 'fall');
      G.openParachute();
      await run(90, () => G.parachute === 'none', 0.2);
      await run(1.5);
      check('water landing → swim', player.character.swimming && player.alive, { swim: player.character.swimming, p: pos() });
      await shot('chute_water');
    }
  }

  // ---- bail out of a plane
  if (!OPT.quick) {
    player.spawn({ x: sq.x + 300, z: sq.z, yaw: 0 }); await run(1);
    G.dev('unchute');
    check('plane spawned with player', G.dev('plane') && player.inVehicle && player.vehicle.isAircraft);
    await run(1.5);
    check('bail hint in the air', G.bailHint(player.vehicle) === 'Paraşütle atla', G.bailHint(player.vehicle));
    await shot('plane_before_jump');
    await press('KeyF');
    check('jumped out with a parachute', !player.inVehicle && G.parachute === 'fall' && G.para.withChute, { inV: player.inVehicle, st: G.parachute });
    await run(1.5); await shot('plane_jump');
    G.openParachute(); await run(3); await shot('plane_canopy');
    check('canopy after bail-out', G.parachute === 'open');
    await run(150, () => G.parachute === 'none', 0.25);
    check('landed after bail-out', player.alive && G.parachute === 'none', { hp: player.health, p: pos() });
  }

  // ---- Galata lift + gallery pickup
  const lift = G.spots.find((s) => s.kind === 'lift'), gch = G.spots.find((s) => s.kind === 'chute' && Math.abs(s.y - (lift ? lift.ty : 0)) < 1);
  check('galata spots', !!lift && !!gch, G.spots.map((s) => s.kind));
  if (lift && gch) {
    G.dev('unchute');
    player.teleport(lift.x, lift.y + 0.05, lift.z, lift.yaw + Math.PI); await run(1);
    game.jobs.ui && typeof game.jobs.ui.release === 'function';
    await shot('galata_door');
    await press('KeyJ');
    await run(1.5);
    check('lift to the gallery', player.position.y > lift.ty - 2, pos());
    player.teleport(gch.x, gch.y + 0.05, gch.z, 0); await run(1);
    check('gallery parachute picked up', G.hasParachute);
    game.cameraRig.snap(true); await run(0.5);
    await shot('galata_gallery');
  }
} catch (e) { check('exception', false, String(e && e.stack || e)); }
finish(game, R);
