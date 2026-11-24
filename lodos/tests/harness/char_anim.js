// Locomotion + weapon-hold contact sheets for characterAnim.js. Look at .harness/char_anim/*.png.
//   loco_*        rows of six characters at different stride phases, side view (walk / run / sprint) + rear chase view
//   strafe_*      aiming rifle while strafing left / right, backpedalling (face locked)
//   hold_*        every weapon at ready and aimed (side + front), draw_* / holster_* staggered sequences
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createCharacters, WALK, RUN, SPRINT } from '../../src/entities/characters.js';
import { createWeaponModel, applyGrip } from '../../src/gameplay/weaponModels.js';

// own flat test ground (the city's terrain has sunken areas near the origin): physics + characters only
const game = await bootWith({ physics: createPhysics, characters: createCharacters }, { start: false, mode: 'play' });
{ const b = document.getElementById('boot-screen'); if (b) b.style.display = 'none'; }
game.physics.addGroundPlane(0);
{
  const tex = new THREE.GridHelper(200, 200, 0x555555, 0x444444); tex.position.y = 0.002; game.scene.add(tex);
  const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6b66, roughness: 0.95 }));
  g.receiveShadow = true; game.scene.add(g);
}
const C = game.characters;
const O = new THREE.Vector3();
const boot = {
  look: (p, t, fov = 35) => { const cam = game.camera; cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); },
  shot: async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); },
};
const look = (p, t, fov) => boot.look([p[0] + O.x, p[1] + O.y, p[2] + O.z], [t[0] + O.x, t[1] + O.y, t[2] + O.z], fov);
const shot = boot.shot;
const _create = C.create.bind(C);
const mk = (o) => { const p = o.position; return _create({ ...o, position: [p[0] + O.x, O.y, p[2] + O.z] }); };
const step = (n = 1) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
const clear = (l) => { for (const c of l) C.remove(c); };
const arm = (c, id) => { for (const ch of [...c.rightHand.children]) if (ch.userData.weapon) c.rightHand.remove(ch); if (id) { const m = applyGrip(createWeaponModel(id), id); c.rightHand.add(m); } };
const row = (n, x0, z0, dx, dz, preset = 'player', yaw = Math.PI / 2) => { const l = []; for (let i = 0; i < n; i++) l.push(mk({ preset, seed: 1 + i * 3, position: [x0 + dx * i, 0, z0 + dz * i], yaw })); return l; };
const res = { origin: [O.x, O.y, O.z].map((v) => +v.toFixed(1)) };
const P = (c) => ({ x: c.position.x - O.x, y: c.position.y - O.y, z: c.position.z - O.z });

// ---- locomotion side rows
const only = globalThis.__only;
const want = (k) => !only || only.split(',').includes(k);
if (want('loco')) {
  for (const [name, s, gap] of [['walk', WALK, 1.25], ['run', RUN, 1.5], ['sprint', SPRINT, 1.7]]) {
    const l = row(6, 0, 0, gap, 0);
    const cx0 = gap * 2.5;
    for (const c of l) c.move(1, 0, s);
    for (let i = 0; i < 100; i++) { look([cx0 + P(l[0]).x, 1.1, 8], [cx0 + P(l[0]).x, 0.95, 0], 30); step(); }
    await shot('loco_' + name);
    // rear chase view of one runner at phone distance (camera boom 4.2 m, pivot 1.58 m)
    const c = l[0];
    for (let i = 0; i < 4; i++) { const q = P(c); look([q.x - 4.1, 2.25, q.z + 0.4], [q.x + 3, 1.2, q.z], 62); step(9); await shot(`rear_${name}_${i}`); }
    clear(l);
  }
  // idle → walk → run transition
  const c = mk({ preset: 'player', seed: 5, position: [0, 0, 0], yaw: Math.PI / 2 });
  step(30);
  const sp = [0, 0.8, WALK, 3.2, RUN, 2.0, 0];
  for (let i = 0; i < sp.length; i++) { c.move(1, 0, sp[i]); step(20); look([P(c).x, 1.1, 6], [P(c).x, 0.95, 0], 30); await shot('trans_' + i); }
  clear([c]);
}
// ---- strafe / backpedal while aiming a rifle
if (want('strafe')) {
  for (const [name, dx, dz, id] of [['left', 0, -1, 'rifle'], ['right', 0, 1, 'rifle'], ['back', -1, 0, 'rifle'], ['left_pistol', 0, -1, 'pistol']]) {
    const l = row(4, 0, 0, 0, 2.2, 'player', Math.PI / 2);
    l.forEach((c) => { arm(c, id); c.face(Math.PI / 2); c.setAim(true, 0); });
    step(30);
    for (const c of l) c.move(dx, dz, RUN * 0.5);
    for (let i = 0; i < 60; i++) step();
    const m = P(l[1]);
    look([m.x - 4.3, 2.2, m.z + 1.6], [m.x + 2, 1.1, m.z + 1.1], 55); step(1);
    await shot('strafe_' + name);
    look([m.x + 9, 1.3, m.z + 1.1], [m.x, 1.0, m.z + 1.1], 34); step(1);
    await shot('strafe_' + name + '_front');
    clear(l);
  }
}
// ---- holds: ready + aimed for every weapon
if (want('hold')) {
  const ids = ['pistol', 'smg', 'shotgun', 'rifle'];
  const l = ids.map((id, i) => { const c = mk({ preset: 'player', seed: 3, position: [i * 1.4, 0, 0], yaw: Math.PI / 2 }); arm(c, id); return c; });
  const g = ids.map((id, i) => { const c = mk({ preset: 'gang_a', seed: 40 + i, position: [i * 1.4, 0, 3], yaw: Math.PI / 2 }); arm(c, id); c.face(Math.PI / 2); c.setAim(true, 0); return c; });
  step(60);
  res.drawK = l.map((c) => +c.anim.drawK.toFixed(2));
  res.pos = [...l, ...g].map((c) => [c.position.x, c.position.y, c.position.z].map((v) => +v.toFixed(2)));
  look([2.1, 1.2, -6.5], [2.1, 1.0, 1.5], 40); step(1); await shot('hold_side');
  look([10, 1.6, 1.5], [2.1, 1.1, 1.5], 30); step(1); await shot('hold_front');
  look([-1.8, 2.0, -1.4], [2.5, 1.1, 1.5], 50); step(1); await shot('hold_rear');
  // aiming up / down
  g.forEach((c, i) => c.setAim(true, [-0.5, 0.5, -0.5, 0.5][i])); step(30);
  look([2.1, 1.3, 9], [2.1, 1.1, 3], 34); step(1); await shot('hold_pitch');
  // walking + running with weapons
  l.forEach((c) => c.move(1, 0, WALK)); g.forEach((c) => { c.face(null); c.setAim(false); c.move(1, 0, RUN); });
  for (let i = 0; i < 70; i++) { look([P(l[1]).x + 1, 1.3, -7], [P(l[1]).x + 1, 1.0, 1.5], 40); step(); }
  await shot('hold_moving');
  clear(l); clear(g);
}
// ---- draw / holster sequences (staggered by 0.07 s)
if (want('draw')) {
  for (const id of ['pistol', 'rifle']) {
    const l = row(6, 0, 0, 1.0, 0, 'player', 0.6);
    step(20);
    for (let i = 5; i >= 0; i--) { arm(l[i], id); step(4); }
    look([2.5, 1.3, 6.5], [2.5, 1.0, 0], 38); step(1); await shot('draw_' + id);
    step(40);
    for (let i = 5; i >= 0; i--) { l[i].anim.holster(); step(4); }
    look([2.5, 1.3, 6.5], [2.5, 1.0, 0], 38); step(1); await shot('holster_' + id);
    look([2.5, 1.5, -6.5], [2.5, 1.0, 0], 38); step(1); await shot('holster_' + id + '_back');
    res['holsterK_' + id] = l.map((c) => +c.anim.drawK.toFixed(2));
    clear(l);
  }
}
res.errors = game.errors.length;
res.first = game.errors[0] ? String(game.errors[0].error || JSON.stringify(game.errors[0])).slice(0, 300) : null;
window.__harnessResult = res;
window.__harnessDone = true;
