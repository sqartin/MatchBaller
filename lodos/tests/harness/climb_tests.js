// Climbing out of the water / mantling (characters.js _ledgeScan / _startClimb, characterAnim _climbBody):
// quay wall, sahil promenade, pier with a railing (vault), moored speedboat, rocks, a 3.2 m wall (hand over hand,
// "Tırman" prompt + jump), a too-high wall (no climb), and a low wall on land (jump → mantle). Checks continuity
// (no pops: max feet / camera step per frame), the final standing spot and saves side-view frame strips.
//   node tools/harness.mjs tests/harness/climb_tests.js --seconds 600 [--mobile]
import * as THREE from 'three';
import { bootQA } from './qa_common.js';
import { euroX, coastX } from '../../src/world/layoutCoast.js';

const Q = await bootQA();
const { game, R, check, run, drive, release, shot, closeMenus } = Q;
const { player } = game;
const rig = game.cameraRig;
const CS = game.characters;
const r2 = (v) => Math.round(v * 100) / 100;
const ch = () => player.character;
const sea = () => CS.seaLevel;

// per-frame continuity probe
const M = { on: false, last: new THREE.Vector3(), cam: new THREE.Vector3(), maxStep: 0, maxCam: 0, frames: 0 };
game.addSystem('climbProbe', {
  lateUpdate() {
    if (!M.on) return;
    const p = player.position, c = game.camera.position;
    if (M.frames > 0) { M.maxStep = Math.max(M.maxStep, p.distanceTo(M.last)); M.maxCam = Math.max(M.maxCam, c.distanceTo(M.cam)); }
    M.last.copy(p); M.cam.copy(c); M.frames++;
  },
});
const probe = (on) => { M.on = on; if (on) { M.maxStep = 0; M.maxCam = 0; M.frames = 0; } };

function steer(x, z, mag = 1) {
  const p = player.position, f = rig.forwardXZ;
  let dx = x - p.x, dz = z - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  drive({ moveY: (dx * f.x + dz * f.z) * mag, moveX: (-dx * f.z + dz * f.x) * mag });
}
const mats = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9 });
const extras = [];
/** A static block with a matching visual box (test scenery). */
function block(x, y0, y1, z, hx, hz, yaw = 0, rot = null) {
  const hy = (y1 - y0) / 2, cy = (y0 + y1) / 2;
  const q = new THREE.Quaternion().setFromEuler(rot || new THREE.Euler(0, yaw, 0));
  const body = game.physics.addStaticBox({ position: [x, cy, z], halfExtents: [hx, hy, hz], quaternion: { x: q.x, y: q.y, z: q.z, w: q.w } });
  const m = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), mats);
  m.position.set(x, cy, z); m.quaternion.copy(q); m.castShadow = m.receiveShadow = true;
  game.scene.add(m); extras.push([body, m]);
  return body;
}

/**
 * Swim from (sx, sz) towards (tx, tz) until out of the water. opts: { jumpAt, strip, side, sec, noSteerAfter }.
 * Returns a record; strip saves 6 side-view frames across the climb.
 */
async function climbRun(name, sx, sz, tx, tz, opts = {}) {
  player.teleport(sx, sea() - 1.3, sz, Math.atan2(tx - sx, tz - sz)); rig.snap && rig.snap(true);
  await run(0.8);
  const rec = { name, swimming: ch().swimming };
  probe(true);
  let saw = -1, t = 0, out = false, prompt = null, hint = 0;
  for (; t < (opts.sec || 10); t += 0.1) {
    if (!(opts.stopAt && t >= opts.stopAt)) steer(tx, tz); else drive({ moveX: 0, moveY: 0 });
    if (opts.jumpAt && Math.abs(t - opts.jumpAt) < 0.05) { prompt = game.input.getPrompt('jump'); hint = ch().climbHint; Q.tap('jump'); }
    await run(0.1);
    if (ch().climbing && saw < 0) {
      saw = r2(t);
      const P = ch()._cl; rec.plan = { dur: r2(P.dur), tR: r2(P.tR), tL: r2(P.tL), tM: r2(P.tM), vault: P.vault, plat: !!P.plat };
      if (opts.strip) {
        release();
        const p = player.position, d = ch()._cl.dir;
        const sx2 = -d.z, sz2 = d.x, side = opts.side || 1;
        rig.cinematic({ position: [p.x + sx2 * 4.2 * side - d.x * 1.2, ch()._ledge.y + 0.9, p.z + sz2 * 4.2 * side - d.z * 1.2], lookAt: [p.x + d.x * 0.4, ch()._ledge.y - 0.3, p.z + d.z * 0.4], fov: 50 });
        const dur = P.dur, n = 6;
        M.on = false;                                                // the cinematic cut is not a pop
        for (let k = 0; k < n; k++) { game.advance(dur / n); await shot(name + '_' + k); }
        rig.endCinematic(0); rig.snap && rig.snap(false); M.frames = 0; M.on = true;
      }
    }
    if (!ch().swimming && !ch().climbing && ch().onGround && player.position.y > sea()) { out = true; break; }
  }
  release();
  await run(1.2);
  probe(false);
  const p = player.position;
  rec.out = out && !ch().swimming && p.y > sea(); rec.sawClimb = saw; rec.t = r2(t);
  rec.end = [r2(p.x), r2(p.y), r2(p.z)]; rec.top = r2(p.y - sea()); rec.state = ch().state;
  rec.maxStep = r2(M.maxStep); rec.maxCam = r2(M.maxCam); rec.prompt = prompt; rec.hint = r2(hint);
  R.notes[name] = rec;
  console.log('[climb] ' + JSON.stringify(rec));
  return rec;
}

try {
  game.setMode('play'); closeMenus();
  for (const s of ['peds', 'traffic', 'police']) if (game[s] && game[s].setEnabled) game[s].setEnabled(false);
  if (game.wanted) game.wanted.suppressed = true;
  if (game.sky && game.sky.setTime) { game.sky.setTime(11); game.sky.setTimePaused && game.sky.setTimePaused(true); }

  // ---- 1. quay wall (European bank): swim straight at it
  { const z = -500, x = euroX(z);
    const r = await climbRun('quay', x + 6, z, x - 3, z, { strip: true });
    check('quay: climbed out', r.out && r.sawClimb >= 0 && r.sawClimb < 3, r);
    check('quay: no pops', r.maxStep < 0.12 && r.maxCam < 0.6, r);
    check('quay: duration 1..2.2 s', r.plan && r.plan.dur > 1 && r.plan.dur < 2.2, r.plan); }
  // ---- 2. diagonal approach (35°) still climbs straight up the wall
  { const z = -420, x = euroX(z);
    const r = await climbRun('quay_diagonal', x + 6, z + 4.5, x - 3, z - 2);
    check('diagonal: climbed out', r.out, r); }
  // ---- 3. sahil promenade (Anatolian bank)
  { const z = -600, x = coastX(z);
    const r = await climbRun('promenade', x - 6, z, x + 3, z, { strip: true, side: -1 });
    check('promenade: climbed out', r.out && r.maxStep < 0.12, r); }
  // ---- 4. pier with railings: vault over (or a gap)
  { const decks = game.world.layout.decks || [];
    const d = decks.find((q) => q.type === 'pier' && /Beşiktaş/.test(q.name)) || decks.find((q) => q.type === 'bridge');
    const longW = d.w >= d.d, ax = Math.cos(d.yaw), az = -Math.sin(d.yaw), bx = Math.sin(d.yaw), bz = Math.cos(d.yaw);
    const nx = longW ? bx : ax, nz = longW ? bz : az, half = (longW ? d.d : d.w) / 2;
    const r = await climbRun('pier_rail', d.x + nx * (half + 4), d.z + nz * (half + 4), d.x, d.z, { strip: true });
    check('pier: climbed out onto the deck', r.out && Math.abs(r.end[1]) < 0.2, r); }
  // ---- 5. boat (speedboat in open water)
  { const z = -760, x = euroX(z) + 40;
    player.teleport(x + 10, sea() - 1.3, z, 0); await run(0.3);
    const v = game.vehicles.spawn('lodos23', { position: [x, 0, z], yaw: 0 }); await run(2.5);
    const r = await climbRun('boat', v.position.x + 6, v.position.z, v.position.x, v.position.z, { strip: true, sec: 8 });
    const onBoat = Math.hypot(player.position.x - v.position.x, player.position.z - v.position.z) < 3.4 && player.position.y > v.position.y;
    check('boat: climbed onto the deck', r.out && onBoat, { r, boat: [r2(v.position.x), r2(v.position.y), r2(v.position.z)] });
    player.teleport(x + 30, sea() - 1.3, z, 0); await run(0.2); game.vehicles.despawn(v); }
  // ---- 6. rocks (tilted blocks 0.6..1.3 m above the water off the quay)
  { const z = -640, x = euroX(z) + 8;
    block(x, -4, sea() + 0.9, z, 1.6, 1.4, 0, new THREE.Euler(0.12, 0.4, -0.15));
    block(x - 1.2, -4, sea() + 1.3, z + 1.6, 1.3, 1.2, 0, new THREE.Euler(-0.1, 0.9, 0.12));
    block(x - 3.2, -4, sea() + 1.0, z - 0.4, 1.4, 1.6, 0.3);
    await run(0.2);
    const r = await climbRun('rocks', x + 6, z, x - 0.5, z, { strip: true });
    check('rocks: climbed onto the rocks', r.out && r.top > 0.4, r); }
  // ---- 7. a 3.2 m wall: prompt, jump → hand over hand + mantle
  { const z = -580, x = euroX(z) + 1.2;
    block(x, -4, sea() + 3.2, z, 1.2, 2.5);
    await run(0.2);
    const r = await climbRun('high_wall', x + 7, z, x - 4, z, { jumpAt: 4.2, stopAt: 4.0, strip: true, sec: 14 });
    check('high wall: "Tırman" prompt before jumping', r.prompt === 'Tırman' && r.hint > 2.6, { prompt: r.prompt, hint: r.hint });
    check('high wall: climbed hand over hand', r.out && r.top > 3.0 && r.plan && r.plan.tL > 0.8, r); }
  // ---- 8. a 5 m wall: too high, no climb, no getting stuck
  { const z = -540, x = euroX(z) + 1.2;
    block(x, -4, sea() + 5.2, z, 1.2, 2.5);
    await run(0.2);
    const r = await climbRun('too_high', x + 7, z, x - 4, z, { jumpAt: 3.5, sec: 6 });
    check('too high: no climb, still swimming', !r.out && r.sawClimb < 0 && ch().swimming, r);
    check('too high: hint says too high', r.hint === -1, r.hint); }
  // ---- 9. land: jump into a 1.3 m wall → mantle onto it
  { const z = -500, x = euroX(z) - 12;
    block(x - 2, 0, 1.3, z, 1, 2);
    player.teleport(x + 2, 0.05, z, -Math.PI / 2); rig.snap && rig.snap(true); await run(0.6);
    probe(true);
    let saw = false, t = 0;
    let jumped = false;
    for (; t < 5; t += 0.1) { steer(x - 4, z, 0.5); if (!jumped && player.position.x < x - 0.25) { jumped = true; Q.tap('jump'); } await run(0.1); if (ch().climbing) saw = true; if (saw && !ch().climbing && t > 1.2) break; }
    release(); await run(0.8); probe(false);
    R.notes.land = { saw, end: [r2(player.position.x), r2(player.position.y), r2(player.position.z)], maxStep: r2(M.maxStep), state: ch().state };
    check('land: jump mantles onto the low wall', saw && player.position.y > 1.2 && ch().onGround, R.notes.land);
    await shot('land_top'); }
  // ---- 10. beach: wades out, no climb
  check('zero errors so far', game.errors.length === 0, game.errors.slice(0, 3));
} catch (err) { R.fails.push('threw ' + err.message + ' ' + (err.stack || '').split('\n').slice(0, 3).join(' | ')); }
for (const [b, m] of extras) { game.physics.removeBody(b); m.removeFromParent(); }
Q.finish();
