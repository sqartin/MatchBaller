// Seat fit of the new vehicles (char_seats.js for the GLB car, two-wheelers and boats): driver + passenger, crown vs roof
// for the closed car, the rider poses on the open ones, side-view screenshots.
//   node tools/harness.mjs tests/harness/vehx_seats.js --seconds 300
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { BONE } from '../../src/entities/characterModel.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, vehicles: createVehicles, characters: createCharacters }, { start: false });
const boot = document.getElementById('boot-screen'); if (boot) boot.style.display = 'none';
const { vehicles, characters } = game;
const cam = game.camera;
const R = { fails: [], seats: {} };
const TYPES = window.__TYPES || ['yildirim', 'kartal', 'serce', 'yunus', 'lodos23', 'cektiri'];
const OPEN = { kartal: 1, serce: 1, yunus: 1, lodos23: 1, cektiri: 1, super: 1 };   // super = open spider (Fırtına)
const rc = new THREE.Raycaster();
const crown = (c, out) => {
  const b = c.model.bones[BONE.HEAD]; b.updateWorldMatrix(true, false);
  const e = b.matrixWorld.elements;
  return out.set(e[12] + e[4] * 0.205, e[13] + e[5] * 0.205, e[14] + e[6] * 0.205);
};
const list = [];
try {
  TYPES.forEach((t, i) => {
    const z = (i - TYPES.length / 2) * (window.__SPACING || 9);
    const v = vehicles.spawn(t, { position: [0, 0.5, z], yaw: 0, mode: 'parked' });
    const d = characters.create({ preset: 'player', kind: 'npc', position: [3, 0, z] });
    const p = characters.create({ preset: 'civilian', seed: 40 + i * 7, kind: 'npc', position: [-3, 0, z] });
    d.enterVehicle(v, 0); p.enterVehicle(v, 1);
    list.push({ t, v, d, p, z });
  });
  game.advance(2);
  const C = new THREE.Vector3(), O = new THREE.Vector3();
  for (const e of list) {
    // camera close to each car so its occupants are animated (frustum / distance LOD)
    cam.position.set(9, 1.6, e.z); cam.lookAt(0, 1, e.z); cam.updateMatrixWorld();
    game.advance(0.6);
    game.render(1 / 60);
    const res = {};
    for (const [k, c] of [['driver', e.d], ['passenger', e.p]]) {
      crown(c, C);
      e.v.group.updateMatrixWorld(true);
      O.set(C.x, C.y + 6, C.z);
      rc.set(O, new THREE.Vector3(0, -1, 0));
      const meshes = [];
      e.v.group.traverse((o) => { if (o.isMesh && o.visible && !o.isSkinnedMesh && !e.d.group.getObjectById(o.id) && !e.p.group.getObjectById(o.id)) meshes.push(o); });
      const hits = rc.intersectObjects(meshes, false);
      const roof = hits.length ? hits[0].point.y : NaN;
      res[k] = { crown: +C.y.toFixed(3), roof: +roof.toFixed(3), gap: +(roof - C.y).toFixed(3), fit: { ...c.seatFit, recline: +c.seatFit.recline.toFixed(2), scale: +c.seatFit.scale.toFixed(2) }, headroom: +e.v.seatHeadroom(k === 'driver' ? 0 : 1).toFixed(3), visible: c.model.group.visible };
      res[k].pose = c.anim.in.pose;
      if (!OPEN[e.t] && e.t !== 'tank' && !(roof - C.y > 0.0)) R.fails.push(`${e.t} ${k} head through roof: gap ${(roof - C.y).toFixed(3)}`);
      if (e.t === 'tank' && c.model.group.visible) R.fails.push('tank occupant visible');
    }
    R.seats[e.t] = res;
  }
  // x-ray (window.__XRAY): vehicle meshes see-through so the seated occupants can be checked against the body
  // (__XRAY): the body meshes (direct children of the vehicle group, not the wheels) are hidden; occupants + wheels stay
  if (window.__XRAY) for (const e of list) e.v.group.traverse((o) => { if (o.isMesh && o.parent && /^vehicle:/.test(o.parent.name) && o.geometry.attributes.position && o.geometry.attributes.position.count > 8) { o.layers.set(5); R.hidden = (R.hidden || 0) + 1; } });
  // side views (driver side = +X), one per type
  for (const e of list) {
    cam.fov = 40; cam.updateProjectionMatrix();
    const far = e.t === 'lodos23' || e.t === 'van' || e.t === 'otobus' ? 9 : e.t === 'yildirim' ? 7 : 5;
    cam.position.set(far, 1.45, e.z - 0.4); cam.lookAt(0, 1.05, e.z - 0.4); cam.updateMatrixWorld();
    game.advance(0.3);
    game.render(1 / 60); game.render(1 / 60);
    await __shot('side_' + e.t);
  }
  // one close 3/4 from above on the sedan and the super (worst cases)
  for (const t of window.__CLOSE || ['yildirim', 'kartal', 'yunus', 'lodos23']) {
    const e = list.find((q) => q.t === t);
    if (!e) continue;
    cam.fov = 45; cam.updateProjectionMatrix();
    cam.position.set(4.2, 2.6, e.z + 3.2); cam.lookAt(0.3, 1.0, e.z); cam.updateMatrixWorld();
    game.advance(0.3); game.render(1 / 60); game.render(1 / 60);
    await __shot('close_' + t);
  }
  // exit puts the driver at the door, standing
  const s = list[0];
  s.d.exitVehicle('left'); game.advance(1);
  R.exit = { state: s.d.state, pos: [+s.d.position.x.toFixed(2), +s.d.position.y.toFixed(2), +s.d.position.z.toFixed(2)], car: [s.v.position.x.toFixed(2), s.v.position.z.toFixed(2)], scale: s.d.model.group.scale.x };
  if (s.d.model.group.scale.x !== 1) R.fails.push('scale not restored after exit');
} catch (err) { R.fails.push('threw ' + err.message + ' ' + err.stack); }
R.table = Object.entries(R.seats).map(([t, o]) => `${t}: driver ${o.driver.pose} gap ${o.driver.gap} room ${o.driver.headroom} fit ${o.driver.fit.drop.toFixed(2)}/${o.driver.fit.recline}/${o.driver.fit.scale} | passenger ${o.passenger.pose} gap ${o.passenger.gap}`);
delete R.seats;
R.errors = game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message);
window.__harnessResult = R; window.__harnessDone = true;
