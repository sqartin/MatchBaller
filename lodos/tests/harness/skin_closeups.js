// Realistic skins: close-ups of the player (face / full / outfit change), an armed cop aiming, drivers seated in real
// vehicles (head below the roof), a swat + soldier + nurse. Prints head-bone vs skin-head distance for hit boxes.
//   node tools/harness.mjs tests/harness/skin_closeups.js --seconds 400 [--quality potato]
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters, WALK } from '../../src/entities/characters.js';
import { setOutfit, BONE } from '../../src/entities/characterModel.js';
import { createWeaponModel, applyGrip } from '../../src/gameplay/weaponModels.js';
import { OUTFITS } from '../../src/gameplay/activitiesShops.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, vehicles: createVehicles, characters: createCharacters }, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const { characters: C, vehicles: V } = game;
const cam = game.camera;
const look = (p, t, fov = 35) => { cam.fov = fov; cam.updateProjectionMatrix(); cam.position.set(...p); cam.lookAt(new THREE.Vector3(...t)); };
const shot = async (name) => { game.render(1 / 60); game.render(1 / 60); await window.__shot(name); };
const R = { errors: [] };
await C.skins.ready;
const until = async (fn, n = 300) => { for (let i = 0; i < n && !fn(); i++) { game.advance(1 / 30); await new Promise((r) => setTimeout(r, 30)); } };

const player = C.create({ preset: 'player', kind: 'player', team: 'player', position: [0, 0, 0], yaw: 0 });
const cop = C.create({ preset: 'cop', seed: 3, kind: 'npc', team: 'police', position: [3, 0, 0], yaw: 0 });
const swat = C.create({ preset: 'swat', seed: 4, kind: 'npc', position: [5, 0, 0], yaw: 0 });
const soldier = C.create({ preset: 'soldier', seed: 5, kind: 'npc', position: [7, 0, 0], yaw: 0 });
const nurse = C.create({ preset: 'civilian', seed: 4207, kind: 'npc', position: [9, 0, 0], yaw: 0 });
setOutfit(nurse, { top: 'long', bottom: 'pants', hat: null, glasses: false, topColor: 0xf7f9f9, bottomColor: 0xeef2f2, shoeColor: 0xffffff });
const all = [player, cop, swat, soldier, nurse];
await until(() => all.every((c) => c.skin));
R.skins = all.map((c) => c.preset + ':' + (c.skin ? c.skin.spec.body + '/' + c.skin.spec.head : 'none'));
look([0, 1.0, 3.2], [0, 0.92, 0], 35);
game.advance(1);
const hp = player.head(new THREE.Vector3());
R.dbg = { pos: player.position.toArray().map((v) => +v.toFixed(3)), head: hp.toArray().map((v) => +v.toFixed(3)), cop: cop.position.toArray().map((v) => +v.toFixed(3)), yaw: +player.yaw.toFixed(3) };
look([hp.x, hp.y, hp.z + 1.3], [hp.x, hp.y - 0.05, hp.z], 18); await shot('player_face');
look([0, 1.0, 3.2], [0, 0.92, 0], 35); await shot('player_full');
look([2.3, 1.2, 2.6], [0, 0.95, 0], 35); await shot('player_34');
// outfit swap (shop): suit and tracksuit
setOutfit(player, OUTFITS.find((o) => o.id === 'takim').look);
await until(() => player.skin && player.skin.spec.body === 'bm02');
game.advance(0.3);
look([0, 1.0, 3.2], [0, 0.92, 0], 35); await shot('player_outfit_suit');
setOutfit(player, OUTFITS.find((o) => o.id === 'kirmizi').look);
await until(() => player.skin && player.skin.spec.body === 'm10');
game.advance(0.3);
look([0, 1.0, 3.2], [0, 0.92, 0], 35); await shot('player_outfit_track');
R.outfitBody = player.skin && player.skin.spec.body;
setOutfit(player, null);
await until(() => player.skin && player.skin.spec.body === 'm07');
// armed cop aiming a pistol, soldier with a rifle
const arm = (c, id) => { const m = createWeaponModel(id); applyGrip(m, id); c.rightHand.add(m); return m; };
arm(cop, 'pistol'); arm(soldier, 'rifle'); arm(swat, 'smg');
look([5, 1.4, 4.2], [5, 1.1, 0], 40);
game.advance(1.2);
cop.face(0); cop.setAim(true, 0); soldier.face(0); soldier.setAim(true, 0.05);
game.advance(1.5);
await shot('armed_aim');
look([3.0, 1.5, 1.6], [3.0, 1.3, 0], 35); await shot('cop_aim_close');
look([7.9, 1.5, 1.3], [7.0, 1.35, 0.2], 40); await shot('soldier_aim_close');
{ const cp = cop.position; R.dbg.copAim = cp.toArray().map((v) => +v.toFixed(3)); look([cp.x + 1.9, 1.5, cp.z + 0.5], [cp.x, 1.3, cp.z + 0.2], 40); }
await shot('cop_aim_side');
cop.skin.setNear(false); soldier.skin.setNear(false); await shot('cop_aim_side_proc'); cop.skin.setNear(true); soldier.skin.setNear(true);
look([9, 1.1, 3], [9, 0.95, 0], 35); await shot('nurse');
// head bone vs skin head (hitbox alignment): skin head bone world position = bone matrix · IBM⁻¹
const headErr = (c) => {
  const s = c.skin.meshes[0], k = s.skeleton.bones.length;
  s.skeleton.update();
  const hb = c.model.bones[BONE.HEAD]; hb.updateWorldMatrix(true, false);
  const p = new THREE.Vector3().setFromMatrixPosition(hb.matrixWorld);
  // skin head joint = bone matrix × bind position of the joint (ibm⁻¹ translation)
  const data = C.skins.index.avatars[c.skin.spec.head];
  const hi = data.bones.findIndex((b) => b.n === 'Head');
  const bm = new THREE.Matrix4().fromArray(c.skin.meshes[c.skin.meshes.length - 1].skeleton.boneMatrices, hi * 16);
  const j = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(data.bones[hi].ibm).invert()).applyMatrix4(bm);
  return +p.distanceTo(j).toFixed(3);
};
game.render(1 / 60);
R.headErr = all.map((c) => c.preset + ':' + headErr(c));
// drivers seated in real vehicles
const types = ['sedan', 'hatch', 'police', 'sport', 'van', 'taxi', 'police_suv', 'muscle', 'super', 'suv', 'pickup', 'swat', 'truck'];
const drivers = [];
types.forEach((t, i) => {
  const v = V.spawn(t, { position: [-8 - i * 6, 0.5, 10], yaw: 0, mode: 'parked' });
  const d = C.create({ preset: i === 0 ? 'player' : i % 3 === 1 ? 'cop' : i % 3 === 2 ? 'soldier' : 'civilian', seed: 61 + i, kind: 'npc', position: [-5 - i * 6, 0, 10] });
  const p = C.create({ preset: i === 2 ? 'cop' : i % 2 ? 'swat' : 'civilian', seed: 77 + i, kind: 'npc', position: [-11 - i * 6, 0, 10] });
  d.enterVehicle(v, 0); p.enterVehicle(v, 1);
  drivers.push({ t, v, d, p });
});
await until(() => drivers.every((e) => e.d.skin && e.p.skin));
look([-45, 60, 50], [-45, 0, 10], 75);
game.advance(2.5);
// low side view without the car body: legs / feet must stay above the floor
const hidden = [];
drivers[0].v.group.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && !/character/.test(o.name) && o.visible) { o.visible = false; hidden.push(o); } });
{ const vp = drivers[0].v.group.position; look([vp.x + 3.2, 0.7, vp.z + 0.2], [vp.x, 0.6, vp.z + 0.2], 40); game.advance(1 / 30); await shot('seated_nocar'); }
for (const o of hidden) o.visible = true;
for (const e of drivers.slice(0, 3)) {
  const vp = e.v.group.position;
  look([vp.x + 4.2, 1.5, vp.z + 0.4], [vp.x, 1.0, vp.z + 0.2], 35); await shot('seated_' + e.t);
}
const e0 = drivers[0], vp0 = e0.v.group.position;
look([vp0.x + 1.2, 2.2, vp0.z + 4.5], [vp0.x, 1.1, vp0.z], 35); await shot('seated_front_' + e0.t);
// crown of the skin head vs roof (ray down onto the vehicle) for every driver
const rc = new THREE.Raycaster();
const gap = (c, v) => {
  const hb = c.model.bones[BONE.HEAD]; hb.updateWorldMatrix(true, false);
  const o = c.skin.headO;
  const crown = new THREE.Vector3(o.x, o.y + c.skin.crown, o.z).applyMatrix4(hb.matrixWorld);
  rc.set(new THREE.Vector3(crown.x, crown.y + 3, crown.z), new THREE.Vector3(0, -1, 0));
  const hits = rc.intersectObject(v.group, true).filter((h) => !/character/.test(h.object.name) && h.point.y > crown.y - 0.5);
  return hits.length ? +(hits[0].point.y - crown.y).toFixed(3) : 'open';
};
R.roof = drivers.map((e) => e.t + ':' + e.d.skin.spec.body + ' ' + gap(e.d, e.v) + ' | ' + e.p.skin.spec.body + ' ' + gap(e.p, e.v));
// feet: a ray up from just under each foot must not meet the car's underside below the foot (foot hanging out)
const footOut = (c, v) => {
  let worst = 0;
  for (const bi of [BONE.FTL, BONE.FTR]) {
    const b = c.model.bones[bi]; b.updateWorldMatrix(true, false);
    const f = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
    rc.set(new THREE.Vector3(f.x, -1, f.z), new THREE.Vector3(0, 1, 0)); rc.far = f.y + 1 + 0.6;
    const hits = rc.intersectObject(v.group, true).filter((h) => !/character/.test(h.object.name));
    if (hits.length && hits[0].point.y > f.y - 0.12) worst = Math.max(worst, hits[0].point.y - (f.y - 0.12));
  }
  rc.far = Infinity;
  return +worst.toFixed(3);
};
R.feetOut = drivers.map((e) => e.t + ':' + footOut(e.d, e.v) + '/' + footOut(e.p, e.v));
R.errors = (game.errors || []).slice(0, 5);
R.lib = C.skins.stats;
window.__harnessResult = R;
window.__harnessDone = true;
