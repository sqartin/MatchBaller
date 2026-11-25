// Swimming animation close-ups in a small test pool (land x < 0 at y = 0, sea x > 0 with the bed at -6, sea level -0.5):
// treading water, breaststroke (slow), front crawl, sprint crawl, turning, entering from land (walk + jump in),
// climbing out, an NPC swimming ashore, realistic skin vs procedural body. Frame strips: one image with N tiles.
//   node tools/harness.mjs tests/harness/swim_anim.js --seconds 600 --mobile --quality potato
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createFx } from '../../src/fx/particles.js';

const SEA = -0.5, BED = -6;
function createPoolWorld(game) {
  const world = {
    name: 'world', isStub: false,
    size: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    layout: { coast: { seaLevel: SEA } },
    isSea: (x) => x > 0, isWater: (x) => x > 0,
    groundAt: (x) => (x > 0 ? BED : 0), heightAt: (x) => (x > 0 ? BED : 0),
    init() {
      const land = new THREE.Mesh(new THREE.BoxGeometry(100, 4, 200), new THREE.MeshStandardMaterial({ color: 0x9b9384, roughness: 0.9 }));
      land.position.set(-50, -2, 0); land.receiveShadow = true; game.scene.add(land);
      game.physics.addStaticBox({ position: [-50, -2, 0], halfExtents: [50, 2, 100] });
      const bed = new THREE.Mesh(new THREE.PlaneGeometry(100, 200), new THREE.MeshStandardMaterial({ color: 0xc8b48a, roughness: 1 }));
      bed.rotation.x = -Math.PI / 2; bed.position.set(50, BED, 0); game.scene.add(bed);
      game.physics.addStaticBox({ position: [50, BED - 1, 0], halfExtents: [50, 1, 100] });
      const water = new THREE.Mesh(new THREE.PlaneGeometry(100, 200), new THREE.MeshStandardMaterial({ color: 0x1f6f8b, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.62, depthWrite: false }));
      water.rotation.x = -Math.PI / 2; water.position.set(50, SEA, 0); water.renderOrder = 2; game.scene.add(water);
      // stripes on the bed so motion reads
      const lm = new THREE.MeshStandardMaterial({ color: 0x2b4f8a });
      for (let z = -60; z <= 60; z += 4) { const l = new THREE.Mesh(new THREE.BoxGeometry(80, 0.02, 0.15), lm); l.position.set(40, BED + 0.02, z); game.scene.add(l); }
    },
  };
  return world;
}

const game = await bootWith({ physics: createPhysics, world: createPoolWorld, characters: createCharacters, fx: createFx }, { start: false, mode: 'play' });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const C = game.characters, cam = game.camera;
const R = { notes: {}, fails: [] };
const check = (n, ok, info) => { if (!ok) R.fails.push(n + ' ' + JSON.stringify(info)); };
const r2 = (v) => Math.round(v * 100) / 100;
await C.skins.ready;
const until = async (fn, n = 300) => { for (let i = 0; i < n && !fn(); i++) { game.advance(1 / 30); await new Promise((r) => setTimeout(r, 20)); } };
const look = (p, t, fov = 40) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(p[0], p[1], p[2]); cam.lookAt(t[0], t[1], t[2]); };
const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
const step = (sec) => { for (let t = 0; t < sec - 1e-6; t += 1 / 30) game.advance(1 / 30); };

// ---- frame strips: N renders tiled into one image
const W = game.renderer.domElement.width, H = game.renderer.domElement.height;
const strip = document.createElement('canvas');
strip.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;display:none;background:#000';
document.body.appendChild(strip);
const sctx = strip.getContext('2d');
/** cols × rows tiles; each tile: advance dt, aim the camera with camFn(ch), render, copy. */
async function frameStrip(name, ch, camFn, n = 9, dt = 0.15) {
  const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const tw = W / cols, th = H / cols;
  strip.width = W; strip.height = th * rows; strip.style.width = innerWidth + 'px'; strip.style.height = innerWidth * th * rows / W + 'px';
  sctx.fillStyle = '#000'; sctx.fillRect(0, 0, W, th * rows);
  for (let i = 0; i < n; i++) {
    step(dt); camFn(ch);
    game.render(1 / 60);
    sctx.drawImage(game.renderer.domElement, (i % cols) * tw, Math.floor(i / cols) * th, tw, th);
    sctx.fillStyle = '#fff'; sctx.font = '12px sans-serif'; sctx.fillText(String(i), (i % cols) * tw + 4, Math.floor(i / cols) * th + 14);
  }
  strip.style.display = 'block';
  await window.__shot(name);
  strip.style.display = 'none';
}
const P = (c) => c.position;
const side = (d = 4.2, h = 0.4) => (c) => look([P(c).x + d, SEA + h, P(c).z], [P(c).x, SEA + 0.1, P(c).z]);
const front = (d = 3.5, h = 0.5) => (c) => { const f = c.yaw; look([P(c).x + Math.sin(f) * d, SEA + h, P(c).z + Math.cos(f) * d], [P(c).x, SEA + 0.1, P(c).z]); };
const sideOf = (d = 4.2, h = 0.35) => (c) => { const f = c.yaw; look([P(c).x + Math.cos(f) * d, SEA + h, P(c).z - Math.sin(f) * d], [P(c).x + Math.sin(f) * 0.3, SEA + 0.05, P(c).z + Math.cos(f) * 0.3], 34); };
const top = (h = 5) => (c) => { look([P(c).x + 0.01, SEA + h, P(c).z + 0.01], [P(c).x, SEA, P(c).z]); };
const chase = (c) => { const f = c.yaw; look([P(c).x - Math.sin(f) * 4.2, SEA + 2.1, P(c).z - Math.cos(f) * 4.2], [P(c).x + Math.sin(f) * 1.5, SEA + 0.4, P(c).z + Math.cos(f) * 1.5], 55); };

try {
  const pl = C.create({ preset: 'player', kind: 'player', team: 'player', position: [8, SEA - 1.3, 0], yaw: 0 });
  await until(() => pl.skin);
  R.notes.skin = pl.skin ? pl.skin.spec : null;
  step(2.5);
  const hv = new THREE.Vector3();
  R.notes.tread = { swimming: pl.swimming, state: pl.state, y: r2(pl.position.y), head: r2(pl.head(hv).y) };
  check('treading: swimming', pl.swimming, R.notes.tread);
  check('treading: head above water', hv.y > SEA + 0.05, R.notes.tread);
  side(3.2, 0.3)(pl); await shot('tread_side');
  front(3, 0.4)(pl); await shot('tread_front');
  await frameStrip('tread_strip', pl, front(3, 0.3), 9, 0.12);

  // ---- breaststroke: slow (0.8 m/s)
  const go = (c, speed, yaw = 0) => { c.move(Math.sin(yaw), Math.cos(yaw), speed); c.face && c.face(null); };
  go(pl, 0.85); step(3);
  R.notes.breast = { speed: r2(pl.speed), mode: { ...pl.anim.swimMode }, head: r2(pl.head(hv).y) };
  check('breaststroke at slow speed', pl.anim.swimMode.breast > 0.8, R.notes.breast);
  await frameStrip('breast_side', pl, sideOf(3.6), 9, 0.2);
  await frameStrip('breast_front', pl, front(3.4, 0.6), 9, 0.2);

  // ---- front crawl (1.8 m/s)
  go(pl, 5.2); step(3);
  R.notes.crawl = { speed: r2(pl.speed), mode: { ...pl.anim.swimMode }, head: r2(pl.head(hv).y), y: r2(pl.position.y) };
  check('crawl at swim speed', pl.anim.swimMode.crawl > 0.9 && pl.speed > 1.5, R.notes.crawl);
  check('crawl: head at / above the surface', hv.y > SEA - 0.05, R.notes.crawl);
  await frameStrip('crawl_side', pl, sideOf(3.8), 9, 0.155);
  await frameStrip('crawl_front', pl, front(3.6, 0.7), 9, 0.155);
  await frameStrip('crawl_top', pl, top(5), 9, 0.155);
  await frameStrip('crawl_chase', pl, chase, 9, 0.155);
  sideOf(3.4)(pl); await shot('crawl_side_big');
  // stroke splashes reach fx
  R.notes.fx = game.fx.stats ? { particles: game.fx.stats.particles } : null;

  // ---- sprint crawl (2.8 m/s)
  go(pl, 7.2); step(2.5);
  R.notes.sprint = { speed: r2(pl.speed), mode: { ...pl.anim.swimMode } };
  await frameStrip('sprint_side', pl, sideOf(3.8), 9, 0.125);

  // ---- turning circle
  let yaw = 0;
  for (let i = 0; i < 60; i++) { yaw += 0.04; go(pl, 5.2, yaw); game.advance(1 / 30); }
  await frameStrip('turn_top', pl, top(6), 9, 0.2);
  // ---- stop → tread (blend)
  pl.move(0, 0, 0);
  await frameStrip('stop_blend', pl, sideOf(3.8), 9, 0.2);

  // ---- procedural fallback (no skins)
  C.skins.enabled = false; go(pl, 5.2, 0); step(1);
  await frameStrip('crawl_proc', pl, sideOf(3.6), 9, 0.155);
  pl.move(0, 0, 0); step(2);
  front(3, 0.4)(pl); await shot('tread_proc');
  C.skins.enabled = true; step(0.5);

  // ---- entering from land: walk off the edge, then a running jump
  pl.move(0, 0, 0); pl.teleport(-6, 0, 10, Math.PI / 2); step(1);
  go(pl, 5.2, Math.PI / 2);
  await frameStrip('enter_run', pl, (c) => look([-1, 1.2, 16], [Math.max(-4, Math.min(5, c.position.x)), 0, 10], 50), 16, 0.15);
  R.notes.entered = { swimming: pl.swimming, x: r2(pl.position.x) };
  check('entered water', pl.swimming, R.notes.entered);
  pl.move(0, 0, 0); pl.teleport(-6, 0, 20, Math.PI / 2); step(1);
  go(pl, 5.2, Math.PI / 2); step(0.9); pl.jump();
  await frameStrip('enter_jump', pl, (c) => look([0, 1.2, 26], [Math.max(-3, Math.min(5, c.position.x)), -0.2, 20], 50), 16, 0.12);

  // ---- climb out onto the quay (edge 0.5 m above the water)
  pl.move(0, 0, 0); pl.teleport(4, SEA - 1.3, 30, -Math.PI / 2); step(1.5);
  go(pl, 5.2, -Math.PI / 2);
  await frameStrip('climb_out', pl, (c) => look([2.5, 0.9, 35], [0.5, -0.3, 30], 45), 16, 0.18);
  R.notes.climb = { swimming: pl.swimming, state: pl.state, x: r2(pl.position.x), y: r2(pl.position.y) };
  check('climbed out', !pl.swimming && pl.position.y > -0.2, R.notes.climb);
  // climb close-up (fine steps, side view along the quay edge)
  pl.move(0, 0, 0); pl.teleport(2.2, SEA - 1.3, 40, -Math.PI / 2); look([1.2, 0.4, 43.5], [0.3, -0.2, 40], 45); step(1.5);
  go(pl, 5.2, -Math.PI / 2);
  for (let i = 0; i < 60 && !pl.climbing; i++) game.advance(1 / 30);
  await frameStrip('climb_close', pl, () => look([1.2, 0.4, 43.5], [0.2, -0.2, 40], 45), 12, 0.075);

  // ---- NPC dropped in the water swims ashore by itself
  const npc = C.create({ preset: 'civilian', seed: 31, kind: 'ped', position: [10, SEA - 1.3, -20] });
  await until(() => npc.skin);
  step(2);
  R.notes.npc = { swimming: npc.swimming, mode: { ...npc.anim.swimMode }, speed: r2(npc.speed) };
  check('npc swims (crawl)', npc.swimming && npc.anim.swimMode.crawl > 0.5, R.notes.npc);
  await frameStrip('npc_swim', npc, sideOf(3.8), 4, 0.2);
  R.errors = game.errors.slice(0, 5);
} catch (e) { R.fails.push('threw ' + e.message + ' ' + (e.stack || '').split('\n').slice(0, 3).join(' | ')); }
window.__harnessResult = R;
window.__harnessDone = true;
