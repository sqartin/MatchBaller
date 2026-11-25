// New vehicles in the real city (bootAll): ride the Kartal motorbike (upright body, lean into the turn, rider thrown off
// in a crash), the Yunus jet ski and the Lodos 23 speedboat on the Boğaz (afloat, planing speed, steering, wake, can't
// drive onto land, step ashore / swim and re-board), moored boats at the piers, the Yıldırım EV GLB car (seats,
// headroom, LOD) day + night, two-wheelers in traffic.
//   node tools/harness.mjs tests/harness/vehx_ride.js --seconds 900 [--mobile --quality potato]
import * as THREE from 'three';
import { bootQA } from './qa_common.js';
import { coastX } from '../../src/world/layoutCoast.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot, putFoot, closeMenus } = Q;
const { player } = game;
const rig = game.cameraRig;
const dev = game.devmenu && game.devmenu.cheats;
const r2 = (v) => Math.round(v * 100) / 100;
const only = (window.__PARTS || 'bike,boat,marina,car,traffic').split(',');
const roll = (v) => { const q = v.body.quaternion; const x = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)); return r2(Math.asin(x.y)); };
try {
  game.setMode('play'); closeMenus();
  game.peds?.setEnabled?.(false); game.police?.setEnabled?.(false);
  if (game.wanted) game.wanted.suppressed = true;
  game.sky?.setTime?.(15); game.sky?.setTimePaused?.(true);
  R.notes.assets = game.vehicles.assetsLoaded;
  check('vehicle GLBs loaded', Array.isArray(game.vehicles.assetsLoaded) && game.vehicles.assetsLoaded.length >= 4, game.vehicles.assetsLoaded);

  // ------------------------------------------------------------------ motorbike
  if (only.includes('bike')) {
    game.traffic?.setEnabled?.(false);
    putFoot(-270, -200, 0); await run(0.5);
    const sp = game.world.findSpawn(player.position, { kind: 'car', min: 5, max: 80 });
    const bike = sp ? game.vehicles.spawn('kartal', { position: [sp.x, game.world.heightAt(sp.x, sp.z) + 0.3, sp.z], yaw: sp.yaw, color: 0xa8201c }) : dev.spawnVehicle('kartal');
    await run(0.5);
    player.enterVehicle(bike, { instant: true }); rig.snap?.(true);
    await run(0.4);
    check('player on the bike', player.vehicle === bike && player.character.vehicle === bike, null);
    check('rider pose', player.character.anim.in.pose === 'ride', player.character.anim.in.pose);
    drive({ throttle: 1, brake: 0, steer: 0 });
    await run(3.5);
    R.notes.bikeStraight = { speed: r2(bike.speed), roll: roll(bike), lean: r2(bike.lean), wheels: bike.wheelsOnGround };
    check('bike accelerates and stays upright', bike.speed > 12 && Math.abs(roll(bike)) < 0.08, R.notes.bikeStraight);
    drive({ throttle: 0.7, steer: 0.8 });
    let maxLean = 0;
    for (let i = 0; i < 12; i++) { await run(0.1); maxLean = Math.max(maxLean, bike.lean); }
    await shot('bike_lean');
    R.notes.bikeTurn = { speed: r2(bike.speed), roll: roll(bike), lean: r2(bike.lean), maxLean: r2(maxLean) };
    check('bike leans into a right turn, body upright', maxLean > 0.15 && Math.abs(roll(bike)) < 0.1, R.notes.bikeTurn);
    drive({ throttle: 0.6, steer: 0 }); await run(1);
    rig.cycleView?.(); await shot('bike_ride'); rig.setView?.(0);
    // crash: rider thrown off
    bike._throwRider(16, new THREE.Vector3(0, 0, -1));
    await run(0.3);
    R.notes.bikeCrash = { inVehicle: player.inVehicle, state: player.character.state };
    check('crash throws the rider off', !player.inVehicle && player.character.state === 'ragdoll', R.notes.bikeCrash);
    await run(5);
    release();
    game.vehicles.despawn(bike);
    // scooter quick ride
    putFoot(-270, -200, 0); await run(0.3);
    const sp2 = game.world.findSpawn(player.position, { kind: 'car', min: 5, max: 80 });
    const sc = sp2 ? game.vehicles.spawn('serce', { position: [sp2.x, game.world.heightAt(sp2.x, sp2.z) + 0.3, sp2.z], yaw: sp2.yaw, color: 0x2a5f93 }) : dev.spawnVehicle('serce');
    await run(0.3);
    const st0 = player.character.state;
    const ok = player.enterVehicle(sc, { instant: true });
    R.notes.scooterEnter = { st0, ok, sc: !!sc, inVehicle: player.inVehicle };
    drive({ throttle: 1, steer: 0 }); await run(4);
    R.notes.scooter = { speed: r2(sc.speed), roll: roll(sc), pose: player.character.anim.in.pose };
    check('scooter rides', sc.speed > 7 && Math.abs(roll(sc)) < 0.08, R.notes.scooter);
    await shot('scooter_ride');
    release(); player.exitVehicle({ instant: true }); game.vehicles.despawn(sc);
  }

  // ------------------------------------------------------------------ boats
  if (only.includes('boat')) {
    putFoot(-227, -200, Math.PI / 2); rig.snap?.(true); await run(0.5);
    const js = dev.spawnVehicle('yunus');
    check('jet ski spawned with the player aboard', !!js && player.vehicle === js, null);
    await run(1.5);
    R.notes.jsFloat = { y: r2(js.position.y), water: r2(js.sim.waterY), afloat: js.sim.afloat, sub: js.sim.submerged };
    check('jet ski floats at the draft', js.sim.afloat && Math.abs(js.position.y - (js.sim.waterY - js.def.draft)) < 0.25, R.notes.jsFloat);
    // head out to open water (east = +X from the European quay)
    drive({ throttle: 1, steer: 0 });
    await run(5);
    R.notes.jsRun = { speed: r2(js.speed), planing: r2(js.sim.planing), pos: [r2(js.position.x), r2(js.position.z)], roll: roll(js) };
    check('jet ski reaches speed and planes', js.speed > 14 && js.sim.planing > 0.3, R.notes.jsRun);
    await shot('jetski_run');
    drive({ throttle: 1, steer: -0.8 });
    const y0 = js.yaw; await run(1.5);
    R.notes.jsTurn = { dyaw: r2(js.yaw - y0), roll: roll(js) };
    check('jet ski turns left', js.yaw - y0 > 0.4 || js.yaw - y0 < -5, R.notes.jsTurn);
    rig.cycleView?.(); await shot('jetski_turn'); rig.setView?.(0);
    drive({ throttle: 0, brake: 1, steer: 0 }); await run(5, () => js.speed < 1.5);
    release(); drive({ throttle: 0, brake: 0, steer: 0 }); await run(1); release();
    R.notes.jsStop = r2(js.speed);
    js.teleport(-163, -0.5, -200, Math.PI / 2); await run(1.5);          // open water (no pier / quay within reach)
    // exit into the water (far from land), swim, re-board
    player.exitVehicle({});
    await run(2.5);
    R.notes.jsExit = { inVehicle: player.inVehicle, swimming: player.character.swimming };
    check('left the jet ski into the water', !player.inVehicle && player.character.swimming, R.notes.jsExit);
    for (let i = 0; i < 40; i++) {           // swim back alongside
      const dx = js.position.x - player.position.x, dz = js.position.z - player.position.z, d = Math.hypot(dx, dz);
      if (d < 2.2) break;
      const f = rig.forwardXZ; drive({ moveY: (dx * f.x + dz * f.z) / d, moveX: (-dx * f.z + dz * f.x) / d }); await run(0.1);
    }
    release(); await run(0.4);
    R.notes.jsGap = r2(Math.hypot(js.position.x - player.position.x, js.position.z - player.position.z));
    Q.tap('interact'); await run(0.6);
    R.notes.jsReboard = { inVehicle: player.inVehicle, vehicle: player.vehicle && player.vehicle.type };
    check('re-boarded the jet ski from the water', player.vehicle === js, R.notes.jsReboard);
    // speedboat
    putFoot(-227, -200, Math.PI / 2); rig.snap?.(true); await run(0.3);
    const sb = dev.spawnVehicle('lodos23');
    await run(1);
    drive({ throttle: 1, steer: 0.25 }); await run(6);
    R.notes.sbRun = { speed: r2(sb.speed), planing: r2(sb.sim.planing), roll: roll(sb), wake: game.vehicles.wake.mesh.visible };
    check('speedboat runs and leaves a wake', sb.speed > 12 && game.vehicles.wake.mesh.visible, R.notes.sbRun);
    await shot('speedboat_run');
    // aground: head back west into the quay → stops at the wall, never climbs onto land
    drive({ throttle: 1, steer: 0 });
    sb.teleport(-185, -0.5, -200, -Math.PI / 2); await run(6);
    const land = !game.world.isSea(sb.position.x, sb.position.z);
    R.notes.sbShore = { pos: [r2(sb.position.x), r2(sb.position.y), r2(sb.position.z)], onLand: land, speed: r2(sb.speed) };
    check('speedboat cannot drive onto land', !land && sb.position.y < 0.3, R.notes.sbShore);
    // Moda beach (sloped sand): runs aground in the shallows instead of driving up the beach
    const bx = coastX(640) - 45;
    sb.teleport(bx, -0.5, 640, Math.PI / 2); rig.snap?.(true); drive({ throttle: 1, steer: 0 }); await run(9);
    R.notes.sbBeach = { start: r2(bx), pos: [r2(sb.position.x), r2(sb.position.y), r2(sb.position.z)], sea: game.world.isSea(sb.position.x, sb.position.z), aground: sb.sim.aground, ground: r2(game.world.groundAt(sb.position.x, sb.position.z)), speed: r2(sb.speed) };
    check('speedboat beaches in the shallows, not on the sand', game.world.isSea(sb.position.x, sb.position.z) && Math.abs(sb.speed) < 3, R.notes.sbBeach);
    await shot('speedboat_beach');
    release(); drive({ throttle: 0, brake: 1 }); await run(1); release();
    release(); player.exitVehicle({ instant: true });
    // step ashore from a boat moored at a pier
    {
      const m = game.vehicles.marina; m.update(1);
      const mo = m.moorings.find((k) => k.type === 'lodos23') || m.moorings[0];
      putFoot(mo.x + 6, mo.z + 6, 0); await run(2);
      const mb = mo.vehicle;
      if (mb) {
        player.enterVehicle(mb, { instant: true }); await run(0.5);
        player.exitVehicle({}); await run(1.5);
        R.notes.pierExit = { type: mb.type, pos: [r2(player.position.x), r2(player.position.y), r2(player.position.z)], swimming: player.character.swimming };
        check('stepped ashore onto the pier from a moored boat', !player.character.swimming && player.position.y > -0.3, R.notes.pierExit);
        await shot('pier_exit');
      } else check('moored boat for the ashore test', false, mo);
    }
    putFoot(-227, -200, Math.PI / 2); await run(0.3);
    // fishing skiff
    const sk = game.vehicles.spawn('cektiri', { position: [-172, -0.5, -196], yaw: Math.PI / 2 });
    player.enterVehicle(sk, { instant: true }); await run(0.3);
    drive({ throttle: 1 }); await run(4);
    R.notes.skiff = { speed: r2(sk.speed), afloat: sk.sim.afloat, mine: player.vehicle === sk, thr: r2(sk.sim.throttle), ctl: sk.controls.throttle, aground: sk.sim.aground, sub: sk.sim.submerged, engine: sk.engineOn, mode: sk.mode, pos: [r2(sk.position.x), r2(sk.position.y), r2(sk.position.z)], ground: r2(game.world.groundAt(sk.position.x, sk.position.z)), sleep: sk.body.sleepState };
    check('fishing skiff motors along', sk.speed > 4 && sk.sim.afloat, R.notes.skiff);
    await shot('skiff_run');
    release(); player.exitVehicle({ instant: true });
    for (const v of [js, sb, sk]) game.vehicles.despawn(v);
  }

  // ------------------------------------------------------------------ marina
  if (only.includes('marina')) {
    const m = game.vehicles.marina;
    m.update(1);
    R.notes.moorings = m.moorings.length;
    check('moorings found along the piers', m.moorings.length >= 4, m.moorings.length);
    const mo = m.moorings[0];
    putFoot(mo.x + 8, mo.z + 8, 0); rig.snap?.(true);
    await run(2);
    const near = m.moorings.filter((k) => k.vehicle).length;
    R.notes.moored = { near, first: mo.vehicle && mo.vehicle.type };
    check('boats moored when the player comes near', near >= 1 && !!mo.vehicle, R.notes.moored);
    if (mo.vehicle) {
      const v = mo.vehicle;
      R.notes.mooredFloat = { y: r2(v.position.y), afloat: v.sim.afloat };
      rig.cinematic?.({ position: new THREE.Vector3(v.position.x + 9, 3.5, v.position.z + 9), lookAt: v.position.clone(), fov: 45 });
      await run(0.5); await shot('marina_boat'); rig.endCinematic?.(0);
    }
  }

  // ------------------------------------------------------------------ GLB car
  if (only.includes('car')) {
    putFoot(-270, -200, 0); await run(0.3);
    const cs = game.world.findSpawn(player.position, { kind: 'car', min: 5, max: 80 });
    const car = cs ? game.vehicles.spawn('yildirim', { position: [cs.x, game.world.heightAt(cs.x, cs.z) + 0.3, cs.z], yaw: cs.yaw, color: 0x2a5f93 }) : dev.spawnVehicle('yildirim');
    await run(0.5);
    const tris0 = car.model.group.children.reduce((n, o) => n + (o.geometry && o.geometry.index ? o.geometry.index.count / 3 : 0), 0);
    R.notes.car = { headroom: car.seatHeadroom(0), seats: car.seatCount, glb: !!game.vehicles.assetsLoaded?.includes('yildirim'), meshTris: tris0 };
    check('GLB car seats with headroom', car.seatCount === 2 && car.seatHeadroom(0) > 0.6, R.notes.car);
    player.enterVehicle(car, { instant: true });
    drive({ throttle: 1 }); await run(3);
    check('GLB car drives', car.speed > 10, r2(car.speed));
    drive({ throttle: 0, brake: 1 }); await run(2); release();
    player.exitVehicle({ instant: true });
    const p = car.position, f = car.forward;
    const cam = (dx, dz, h) => rig.cinematic?.({ position: new THREE.Vector3(p.x + f.x * dx - f.z * dz, p.y + h, p.z + f.z * dx + f.x * dz), lookAt: new THREE.Vector3(p.x, p.y + 0.6, p.z), fov: 40 });
    cam(5.5, 3.2, 1.4); await run(0.2); await shot('car_day_front');
    cam(-5.5, -3, 1.6); await run(0.2); await shot('car_day_rear');
    game.sky?.setTime?.(22.5); car.lights.headlights = true; car.engineOn = true;
    car.controls.brake = 1;
    await run(1);
    cam(7, 2.2, 1.2); await run(0.2); await shot('car_night_front');
    cam(-6, -2.5, 1.4); await run(0.2); await shot('car_night_rear');
    cam(9, 0.01, 2.2); await run(0.2); await shot('car_night_beam');
    rig.endCinematic?.(0);
    game.sky?.setTime?.(15);
    game.vehicles.despawn(car);
  }

  // ------------------------------------------------------------------ traffic two-wheelers
  if (only.includes('traffic')) {
    putFoot(-270, -200, 0); await run(0.3);
    let bikes = 0, spawned = 0; const seen = new Set();
    const off = game.events.on('vehicle:spawned', (e) => { spawned++; if (e.vehicle.isBike) { bikes++; seen.add(e.vehicle); } });
    for (let c = 0; c < 4 && bikes < 2; c++) {
      game.traffic?.setEnabled?.(false); await run(0.3);
      game.traffic?.setEnabled?.(true); game.traffic?.setDensity?.(1);
      for (let i = 0; i < 8; i++) await run(1);
    }
    off();
    for (const v of seen) if (game.vehicles.list.includes(v) && v.driver && v.driver.isTrafficDriver) { rig.cinematic?.({ position: new THREE.Vector3(v.position.x + 6, v.position.y + 2.5, v.position.z + 6), lookAt: v.position.clone(), fov: 45 }); await run(0.1); await shot('traffic_bike'); rig.endCinematic?.(0); break; }
    const withRider = [...seen].filter((v) => v._riderShown).length;
    R.notes.trafficBikes = { bikes, withRider, spawned, total: game.traffic.list.length };
    check('two-wheelers appear in traffic', bikes >= 1, R.notes.trafficBikes);
  }
} catch (e) {
  R.fails.push('exception: ' + (e && e.stack || e));
}
Q.finish();
