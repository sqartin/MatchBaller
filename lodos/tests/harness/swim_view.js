// Swimming in the real city with the real ocean and the game camera: tread / crawl / sprint from the normal
// 3rd-person camera, the camera pitched up (must stay above the surface), side close-ups, an NPC swimming ashore.
//   node tools/harness.mjs tests/harness/swim_view.js --seconds 900 --mobile --quality potato
import * as THREE from 'three';
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot, putFoot, closeMenus } = Q;
const { player } = game;
const rig = game.cameraRig;
const r2 = (v) => Math.round(v * 100) / 100;
try {
  game.setMode('play'); closeMenus();
  for (const k of ['peds', 'traffic', 'police']) if (game[k] && game[k].setEnabled) game[k].setEnabled(false);
  if (game.wanted) game.wanted.suppressed = true;
  if (game.sky && game.sky.setTime) { game.sky.setTime(11); game.sky.setTimePaused && game.sky.setTimePaused(true); }
  const ch = () => player.character;
  const sea = game.characters.seaLevel;
  putFoot(-227, -200, Math.PI / 2); rig.snap(true);
  await run(1);
  Q.watch('swim');
  // walk off the quay into the water
  for (let t = 0; t < 8 && !ch().swimming; t += 0.1) { drive({ moveY: 1, moveX: 0 }); await run(0.1); }
  check('in the water', ch().swimming, { pos: player.position.toArray().map(r2) });
  drive({ moveY: 0 }); await run(2.5);
  const hv = new THREE.Vector3();
  R.notes.tread = { head: r2(ch().head(hv).y), sea, mode: { ...ch().anim.swimMode } };
  check('tread head above water', hv.y > sea + 0.05, R.notes.tread);
  game.render(0.1); await shot('tread_cam');
  // camera pitched up: must not dip under the surface
  rig.pitch = 0.6; await run(1); game.render(0.1);
  R.notes.camUp = { camY: r2(game.camera.position.y), sea };
  check('camera above the water when looking up', game.camera.position.y > sea + 0.1, R.notes.camUp);
  await shot('tread_cam_up');
  rig.pitch = -0.25; await run(0.6);
  // crawl
  drive({ moveY: 1 }); await run(3);
  R.notes.crawl = { speed: r2(ch().speed), mode: { ...ch().anim.swimMode }, head: r2(ch().head(hv).y) };
  game.render(0.1); await shot('crawl_cam');
  await run(0.35); game.render(0.1); await shot('crawl_cam2');
  Q.hold('sprint', true); await run(2);
  R.notes.sprint = { speed: r2(ch().speed) };
  game.render(0.1); await shot('sprint_cam');
  Q.hold('sprint', false);
  // side close-up with the real ocean (cinematic camera)
  const p = player.position;
  if (rig.cinematic) {
    const f = ch().yaw;
    rig.cinematic({ position: [p.x + Math.cos(f) * 3.6 + Math.sin(f) * 1.2, sea + 0.7, p.z - Math.sin(f) * 3.6 + Math.cos(f) * 1.2], lookAt: [p.x + Math.sin(f) * 1.2, sea, p.z + Math.cos(f) * 1.2], fov: 40, blend: 0 });
    await run(0.4); game.render(0.1); await shot('crawl_side_ocean');
    await run(0.4); game.render(0.1); await shot('crawl_side_ocean2');
    rig.endCinematic && rig.endCinematic(0);
  }
  release(); await run(2.5);
  game.render(0.1); await shot('stop_tread_cam');
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
Q.finish();
