// QA soak: 10 minutes of mixed simulated play in the real city (run with --mobile --quality medium): walking, sprinting,
// hijacking traffic, driving around both shores and over the Boğaz Köprüsü, shooting, wanted levels, deaths, shops,
// pause/unpause. Tracks logic frame cost (> 50 ms), object growth (scene objects, bodies, vehicles, characters, npcs,
// geometries, textures), NaN and stuck states. Screenshot every 2 minutes.
//   node tools/harness.mjs tests/harness/qa_soak.js --seconds 2400 --mobile --quality medium
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, tap, hold, shot, census, putFoot, closeMenus } = Q;
const { player, world, flow, wanted } = game;
const rnd = game.rng && game.rng.next ? () => game.rng.next() : Math.random;
const T = new THREE.Vector3(), C = new THREE.Vector3();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const stuck = [];
function diag() {
  const gl = game.renderer.getContext(), c = game.camera.position, p = player.position;
  const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  return { t: Math.round(game.time.elapsed), mode: game.mode, paused: game.paused, fade: game.ui.overlays ? +game.ui.overlays.fadeAlpha.toFixed(2) : null, lost: gl.isContextLost(),
    cam: [Math.round(c.x), Math.round(c.y), Math.round(c.z)], player: [Math.round(p.x), Math.round(p.y), Math.round(p.z)], alive: player.alive, inVeh: player.inVehicle,
    hud: game.ui.hud.visible, top: top ? (top.id || top.className || top.tagName) : null, sat: game.postfx && game.postfx.saturation, scale: game.time.scale, flow: flow.state };
}
const series = [];
try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2.2); flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(1); closeMenus();
  player.addMoney(20000);
  player.inventory.give('pistol', 300); player.inventory.give('smg', 400);
  series.push(census());
  Q.watch('soak');
  const SOAK = globalThis.__qaSoakSeconds || 600; let t = 0, nextShot = 120, nextCensus = 60;
  const pois = world.pois.filter((p) => !/package/.test(p.name));
  while (t < SOAK) {
    const r = rnd();
    const t0 = game.time.elapsed;
    if (game.flow.busy) { await run(1); flow.finish(); }
    if (r < 0.25) {                    // walk / sprint somewhere for a while
      if (player.inVehicle) { tap('interact'); await run(2); }
      game.cameraRig.yaw = rnd() * Math.PI * 2;
      drive({ moveY: 1, moveX: rnd() < 0.3 ? (rnd() - 0.5) : 0 }); hold('sprint', rnd() < 0.5);
      await run(8 + rnd() * 8); release();
    } else if (r < 0.55) {             // drive: take the nearest car and steer towards a random POI (often over the bridge)
      if (!player.inVehicle) {
        const v = game.vehicles.nearest(player.position, 60, (x) => x.alive && x.type !== 'tank' && !/police|swat/.test(x.type));
        if (v) { player.enterVehicle(v, { instant: true }); await run(0.3); }
        else { const s = world.findSpawn(player.position, { kind: 'car', min: 5, max: 80 }); if (s) { const nv = game.vehicles.spawn(['sedan', 'sport', 'hatch', 'muscle'][Math.floor(rnd() * 4)], { position: [s.x, world.heightAt(s.x, s.z) + 0.6, s.z], yaw: s.yaw }); player.enterVehicle(nv, { instant: true }); await run(0.3); } }
      }
      const dst = pois[Math.floor(rnd() * pois.length)];
      const path = world.nav.findPath ? world.nav.findPath(player.position, { x: dst.x, z: dst.z }) : null;
      const pts = path && path.points ? path.points : path && Array.isArray(path) ? path : null;
      let k = 0; const dur = 25 + rnd() * 25;
      for (let s = 0; s < dur && player.inVehicle; s += 0.1) {
        const v = player.vehicle, p = v.position;
        let tx = dst.x, tz = dst.z;
        if (pts && pts.length) { while (k < pts.length - 1 && Math.hypot((pts[k].x ?? pts[k][0]) - p.x, (pts[k].z ?? pts[k][1]) - p.z) < 14) k++; tx = pts[k].x ?? pts[k][0]; tz = pts[k].z ?? pts[k][1]; }
        const err = wrap(Math.atan2(tx - p.x, tz - p.z) - v.yaw);
        drive({ throttle: Math.abs(err) > 1.2 ? 0.4 : Math.abs(v.speed) < 26 ? 1 : 0, brake: 0, steer: Math.max(-1, Math.min(1, -err * 2)), handbrake: false });
        await run(0.1);
        if (Math.abs(v.speed) < 0.6) { v._qaStill = (v._qaStill || 0) + 0.1; if (v._qaStill > 4) { drive({ throttle: -1, steer: 0 }); await run(1.5); v._qaStill = 0; } } else v._qaStill = 0;
      }
      release();
    } else if (r < 0.7) {              // shooting spree → wanted
      if (player.inVehicle) { tap('interact'); await run(2); }
      player.inventory.select(rnd() < 0.5 ? 'pistol' : 'smg');
      const targets = game.peds.list.filter((c) => c.alive && c.position.distanceTo(player.position) < 40).slice(0, 3);
      for (const c of targets) for (let i = 0; i < 12 && c.alive; i++) { c.chest(T); game.cameraRig.aimRay(C, null); game.cameraRig.yaw = Math.atan2(T.x - C.x, T.z - C.z); game.cameraRig.pitch = Math.atan2(T.y - C.y, Math.hypot(T.x - C.x, T.z - C.z)); hold('aim'); tap('fire'); await run(0.2); }
      hold('aim', false);
      if (rnd() < 0.4) wanted.setLevel(Math.min(5, wanted.level + 2));
      await run(5);
    } else if (r < 0.8) {              // teleport to a random POI (respawn-like) and look around
      const p = pois[Math.floor(rnd() * pois.length)];
      putFoot(p.x, p.z, p.yaw || 0); await run(4);
      const dy = player.position.y - (world.surfaceY ? world.surfaceY(player.position.x, player.position.z) : 0);
      if (Math.abs(dy) > 0.3 && player.alive && !player.inVehicle) stuck.push(['sunk', p.name, +dy.toFixed(2)]);
    } else if (r < 0.88) {             // lose the wanted level / clear
      wanted.clear(); await run(6);
    } else if (r < 0.94) {             // pause + unpause, quick map
      game.ui.menus.showPause(); await run(0.5); game.ui.menus.showMap(); await run(0.5); game.ui.menus.hide(); game.setPaused(false); await run(1);
    } else {                           // die
      player.kill({ type: 'fall' }); await run(6); flow.finish(); await run(2);
      if (!player.alive) stuck.push(['not revived', Math.round(game.time.elapsed)]);
    }
    closeMenus();
    // story missions started by walking into a start beacon are not part of the soak: abort them (their cleanup must
    // restore everything — fade, letterbox, control)
    if (game.missions.active) { game.missions.abort(); await run(1.5); closeMenus(); }
    if (game.mode !== 'play' && !flow.busy) { await run(3); if (game.mode !== 'play' && !flow.busy) stuck.push(['mode', game.mode, Math.round(game.time.elapsed)]); }
    const fa = game.ui.overlays ? game.ui.overlays.fadeAlpha : (game.ui.fadeAlpha || 0);
    if (fa > 0.5 && !flow.busy) { await run(3); const fb = game.ui.overlays ? game.ui.overlays.fadeAlpha : 0; if (fb > 0.5 && !flow.busy && !game.missions.active) stuck.push(['black screen', +fb.toFixed(2), Math.round(game.time.elapsed)]); }
    if (player.frozen && !flow.busy && !game.activities.shop.open) { stuck.push(['frozen', Math.round(game.time.elapsed)]); }
    if (game.activities.shop.open) game.activities.shop.close();
    t += game.time.elapsed - t0;
    if (t > nextCensus) { nextCensus += 60; series.push(census()); }
    if (t > nextShot) { nextShot += 120; await shot('soak_' + Math.round(t)); (R.diag = R.diag || []).push(diag()); }
  }
  series.push(census());
  R.diagEnd = diag();
  await shot('soak_end');
  R.series = series;
  R.stuck = stuck;
  const a = series[1] || series[0], b = series[series.length - 1];
  check('no runaway scene growth', b.objs < a.objs * 1.35 + 400, [a.objs, b.objs]);
  check('no runaway body growth', b.bodies < a.bodies * 1.35 + 60, [a.bodies, b.bodies]);
  check('no geometry / material leak in the scene', b.sceneGeos < a.sceneGeos * 1.3 + 60 && b.sceneMats < a.sceneMats * 1.3 + 30, [a.sceneGeos, b.sceneGeos, a.sceneMats, b.sceneMats]);
  check('no stuck states', stuck.length === 0, stuck);
  check('few slow logic frames (> 50 ms)', Q.W.slow.length < 5, Q.W.slow);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
