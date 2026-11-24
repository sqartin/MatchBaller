// Head targeting + draw / holster + crosshair, with the real characters, combat, player and camera on a flat ground.
//   node tools/harness.mjs tests/harness/combat_head.js --seconds 300            (desktop: autoAim on, then mouse precision)
//   node tools/harness.mjs tests/harness/combat_head.js --seconds 300 --mobile   (touch scheme)
// Result: first-shot head-shot rate over NPCs at 5–30 m with the crosshair NEAR them (not on the head), kills in two
// pistol shots, draw / holster state, crosshair visibility rules. Screenshots: holstered, drawn, target (coral + lock).
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';

function fakeInput(game) {
  const held = new Set(), now = new Set(), queued = new Set();
  const input = {
    name: 'input', moveX: 0, moveY: 0, lookX: 0, lookY: 0, throttle: 0, brake: 0, steer: 0, handbrake: false,
    context: 'foot', scheme: game.isTouch ? 'touch' : 'keyboard',
    down: (a) => held.has(a), pressed: (a) => now.has(a), released: () => false,
    setContext(c) { input.context = c; }, setEnabled() {}, vibrate() {}, setPrompt() {}, requestPointerLock() {},
    hold(a, on = true) { if (on) held.add(a); else held.delete(a); }, tap(a) { queued.add(a); },
    frameUpdate() { now.clear(); for (const a of queued) now.add(a); queued.clear(); },
  };
  return input;
}

const game = await bootWith({ input: fakeInput, physics: createPhysics, characters: createCharacters, combat: createCombat, player: createPlayer, cameraRig: createCameraRig }, { start: false, mode: 'play' });
{ const b = document.getElementById('boot-screen'); if (b) b.style.display = 'none'; }
game.physics.addGroundPlane(0);
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6b66, roughness: 0.95 }));
  g.receiveShadow = true; game.scene.add(g); const grid = new THREE.GridHelper(200, 100, 0x555555, 0x4a4a4a); grid.position.y = 0.003; game.scene.add(grid);
}
const { player, input, combat, characters: C } = game; const rig = game.cameraRig;
const R = { fails: [], scheme: input.scheme };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const adv = (s) => game.advance(s);
const shot = async (label) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(label); };
const crossEl = () => document.getElementById('player-crosshair');
const lockEl = () => document.getElementById('player-lock');
const hits = [];
game.events.on('combat:hit', (e) => { if (e.owner === player.character) hits.push({ target: e.target, head: !!e.headshot, dmg: Math.round(e.damage) }); });

try {
  player.spawn({ x: 0, z: 0, yaw: 0 });
  adv(0.5);
  player.inventory.give('pistol', 400);
  player.inventory.give('rifle', 400);
  player.inventory.select('pistol');
  adv(0.3);
  const ch = player.character;
  // ---- holstered by default: no model in the hand, a holster mesh on the hip, no crosshair
  const inHand = () => ch.rightHand.children.some((c) => c.userData && c.userData.weapon);
  const onBody = () => { let n = 0; ch.model.group.traverse((o) => { if (o.userData && o.userData.holstered) n++; }); return n; };
  check('holstered by default', !player.weaponDrawn && !inHand() && onBody() === 1, [player.weaponDrawn, inHand(), onBody()]);
  check('no crosshair while holstered', !crossEl().classList.contains('on'));
  rig.yaw = 2.6; rig.pitch = -0.12; adv(0.3);
  await shot('holstered');

  // ---- nextWeapon tap: pistol → rifle (drawn); hold → holster; prev back to pistol (drawn)
  input.tap('nextWeapon'); adv(0.05);
  check('select draws', player.inventory.current === 'rifle' && player.weaponDrawn && inHand(), [player.inventory.current, player.weaponDrawn]);
  adv(0.2); await shot('draw_rifle_mid');
  adv(0.5);
  check('crosshair when drawn (not aiming)', crossEl().classList.contains('on') && !player.aiming);
  await shot('drawn_rifle');
  input.tap('nextWeapon'); input.hold('nextWeapon'); adv(0.6); input.hold('nextWeapon', false); adv(0.05);
  check('long press holsters', !player.weaponDrawn && player.inventory.current === 'rifle', [player.weaponDrawn, player.inventory.current]);
  adv(0.5);
  check('holster removes model, rifle on the back', !inHand() && onBody() === 1 && !crossEl().classList.contains('on'), [inHand(), onBody()]);
  await shot('holstered_rifle');
  input.tap('prevWeapon'); adv(0.6);
  check('prev selects pistol + draws', player.inventory.current === 'pistol' && player.weaponDrawn, [player.inventory.current]);
  // idle holster after 8 s
  adv(8.4);
  check('idle holster after 8 s', !player.weaponDrawn && !inHand(), [player.weaponDrawn]);

  // ---- head targeting: NPCs at 5..30 m, crosshair aimed NEAR them (chest / beside), first shot must be a head shot
  game.settings.autoAim = true;
  const dists = [5, 8, 12, 16, 20, 25, 30];
  const offs = [[0, 0], [0.04, 0.0], [-0.03, 0.03], [0.02, -0.04], [0.06, 0.02]];   // [yaw, pitch] rad from the chest
  let n = 0, first = 0, kills2 = 0, killTrials = 0, detail = [];
  const tgt = new THREE.Vector3(), camP = new THREE.Vector3();
  for (const d of dists) {
    for (let k = 0; k < offs.length; k++) {
      const ang = 2.4 + (k - 2) * 0.35;
      const x = player.position.x + Math.sin(ang) * d, z = player.position.z + Math.cos(ang) * d;
      const npc = C.create({ preset: k % 2 ? 'gang_a' : 'gang_b', kind: 'npc', team: 'gang', position: [x, 0, z], yaw: ang + Math.PI, health: 100 });
      npc.armor = 0;
      adv(0.25);
      // aim the camera at the chest plus an offset (so only the targeting puts the bullet in the head)
      for (let it = 0; it < 3; it++) {
        npc.chest(tgt); rig.aimRay(camP, null);
        rig.yaw = Math.atan2(tgt.x - camP.x, tgt.z - camP.z) + offs[k][0] * (5 / Math.max(5, d)) * 3;
        rig.pitch = Math.atan2(tgt.y - camP.y, Math.hypot(tgt.x - camP.x, tgt.z - camP.z)) + offs[k][1] * (5 / Math.max(5, d)) * 3;
        adv(0.1);
      }
      hits.length = 0;
      if (player.inventory.isReloading) adv(1.5);
      player.inventory.ammo('pistol').mag = 12;    // a reload mid-test is not what this measures
      input.tap('fire'); adv(0.55);                 // holstered → draw + queued shot, or a straight shot when drawn
      const h0 = hits.find((h) => h.target === npc);
      n++; if (h0 && h0.head) first++;
      detail.push([d, k, h0 ? (h0.head ? 'H' : 'b') : '-' + hits.length + (player.weaponDrawn ? 'd' : 'h')]);
      if (k < 2) {
        killTrials++;
        input.tap('fire'); adv(0.45);
        if (!npc.alive && hits.filter((h) => h.target === npc).length <= 2) kills2++;
      }
      if (d === 12 && k === 1) {
        // screenshot with a fresh live target under the crosshair
        const t2 = C.create({ preset: 'gang_a', kind: 'npc', team: 'gang', position: [x + 0.8, 0, z - 0.8], yaw: ang + Math.PI, health: 100 });
        adv(0.3); t2.chest(tgt); rig.aimRay(camP, null);
        rig.yaw = Math.atan2(tgt.x - camP.x, tgt.z - camP.z) + 0.01; rig.pitch = Math.atan2(tgt.y - camP.y, Math.hypot(tgt.x - camP.x, tgt.z - camP.z)); adv(0.4);
        R.coral = crossEl().classList.contains('hostile'); R.bracket = lockEl().classList.contains('on');
        await shot('target_' + input.scheme);
        input.hold('aim'); adv(0.6); await shot('target_aim_' + input.scheme); input.hold('aim', false);
        C.remove(t2); adv(0.2);
      }
      C.remove(npc);
    }
  }
  R.headFirst = +(first / n).toFixed(3); R.trials = n; R.killIn2 = `${kills2}/${killTrials}`; R.detail = detail.map((a) => a.join(':')).join(' ');
  check('first shot in the head ≥ 90 % (autoAim)', first / n >= 0.9, R.headFirst);
  check('pistol kills in 2 shots', kills2 === killTrials, R.killIn2);
  check('coral over target + lock bracket', R.coral && R.bracket, [R.coral, R.bracket]);

  // ---- mouse precision without autoAim: crosshair on the chest of a far target still sends the bullet to the head
  if (input.scheme === 'keyboard') {
    game.settings.autoAim = false;
    let m = 0, mh = 0;
    const realFire = combat.fire; const calls = []; R.calls = calls;
    combat.fire = (o, org, dir, opts) => { const r = realFire(o, org, dir, opts); calls.push([r, player.inventory.current, player.weaponDrawn, player.inventory.ammo().mag, +org.y.toFixed(2), +dir.y.toFixed(3), opts.spreadMul].join(',')); return r; };
    for (const d of [6, 14, 24]) {
      const ang = 1.2, x = player.position.x + Math.sin(ang) * d, z = player.position.z + Math.cos(ang) * d;
      const npc = C.create({ preset: 'gang_b', kind: 'npc', team: 'gang', position: [x, 0, z], yaw: ang + Math.PI, health: 100 });
      adv(0.25);
      if (player.inventory.isReloading) adv(2.5);
      input.hold('aim'); adv(0.3);                  // aim first (over-the-shoulder camera), then put the crosshair on the chest
      for (let it = 0; it < 6; it++) { npc.chest(tgt); rig.aimRay(camP, null); rig.yaw = Math.atan2(tgt.x - camP.x, tgt.z - camP.z); rig.pitch = Math.atan2(tgt.y - camP.y, Math.hypot(tgt.x - camP.x, tgt.z - camP.z)); adv(0.1); }
      hits.length = 0; player.inventory.ammo(player.inventory.current).mag = 12; input.tap('fire'); adv(0.3); input.hold('aim', false);
      const h0 = hits.find((h) => h.target === npc); m++; if (h0 && h0.head) mh++;
      R['mouse' + d] = hits.map((h) => (h.target === npc ? (h.head ? 'H' : 'b') : 'x')).join('');
      C.remove(npc);
    }
    R.mouseHead = `${mh}/${m}`; combat.fire = realFire;
    check('mouse: crosshair on body → head', mh === m, R.mouseHead);
    // mouse: aimed 0.15 rad beside a target → no snap (tight cone)
    const npc = C.create({ preset: 'gang_b', kind: 'npc', team: 'gang', position: [player.position.x + 10, 0, player.position.z], yaw: -Math.PI / 2, health: 100 });
    adv(0.25); npc.chest(tgt); rig.aimRay(camP, null); rig.yaw = Math.atan2(tgt.x - camP.x, tgt.z - camP.z) + 0.15; adv(0.3);
    hits.length = 0; input.tap('fire'); adv(0.3);
    check('mouse: no snap from 0.15 rad', !hits.some((h) => h.target === npc), hits.length);
    C.remove(npc);
    game.settings.autoAim = true;
  }
  // ---- locomotion from the real chase camera (holstered, then pistol drawn): walk / run / sprint frames
  for (const c of [...C.list]) if (c !== player.character) C.remove(c);
  input.tap('nextWeapon'); input.hold('nextWeapon'); adv(0.6); input.hold('nextWeapon', false); adv(0.5);
  rig.yaw = player.yaw; rig.pitch = -0.16; adv(0.3);
  for (const [name, my, sprint] of [['walk', 0.4, false], ['run', 1, false], ['sprint', 1, true]]) {
    input.moveY = my; if (sprint) input.hold('sprint'); adv(1.2);
    for (let i = 0; i < 3; i++) { adv(0.13); await shot(`chase_${name}_${i}`); }
    input.hold('sprint', false);
  }
  input.moveY = 0; adv(0.8);
  input.hold('aim'); adv(0.5); input.moveX = 1; adv(0.8); await shot('chase_strafe_aim'); input.moveX = -0.0; input.moveY = -1; adv(0.8); await shot('chase_backpedal_aim');
  input.moveY = 0; input.hold('aim', false); adv(0.5);
  // ---- crosshair hidden outside play
  input.tap('nextWeapon'); adv(0.6);
  game.setMode('cutscene'); adv(0.2);
  check('crosshair hidden in cutscene', !crossEl().classList.contains('on'));
  game.setMode('play'); adv(0.2);
  R.errors = game.errors.length; R.firstError = game.errors[0] ? String(game.errors[0].error || JSON.stringify(game.errors[0])).slice(0, 300) : null;
  check('no game errors', game.errors.length === 0, R.firstError);
} catch (err) { R.fails.push('threw: ' + (err && err.stack || err)); }
window.__harnessResult = R;
window.__harnessDone = true;
