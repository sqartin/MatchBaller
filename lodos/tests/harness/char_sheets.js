// Animation contact sheets: rows of characters caught at different phases of each motion (seeds give different
// stride phases), poses, seating, ragdoll and get-up. Look at .harness/char_sheets/*.png.
import { bootChars, THREE, WALK, RUN, SPRINT } from './char_common.js';

const { game, C, look, shot, spawnCar } = await bootChars();
const step = (n = 1) => { for (let i = 0; i < n; i++) game.tick(1 / 60, false); };
const row = (n, x0, z0, dx, dz, preset = 'player', seedBase = 1) => { const l = []; for (let i = 0; i < n; i++) l.push(C.create({ preset, seed: seedBase + i * 3, position: [x0 + dx * i, 0, z0 + dz * i], yaw: Math.PI / 2 })); return l; };
const clear = (l) => { for (const c of l) C.remove(c); };
const camSide = (cx, z, dist = 7.5, h = 1.1, fov = 30) => look([cx, h, z + dist], [cx, 0.95, z], fov);

// ---- locomotion (moving +X, seen from the side, camera pre-aimed where they will be)
for (const [name, s, gap] of [['walk', WALK, 1.25], ['run', RUN, 1.5], ['sprint', SPRINT, 1.7]]) {
  const l = row(6, 0, 0, gap, 0);
  const cx0 = gap * 2.5;
  look([cx0 + s * 1.5, 1.1, 8], [cx0 + s * 1.5, 0.95, 0], 30); game.render(1 / 60);
  for (const c of l) c.move(1, 0, s);
  for (let i = 0; i < 90; i++) { look([cx0 + l[0].position.x, 1.1, 8], [cx0 + l[0].position.x, 0.95, 0], 30); step(); }
  await shot('loco_' + name);
  if (name === 'run') { look([l[5].position.x + 6, 1.5, 0.01], [l[0].position.x, 1.0, 0], 30); step(2); await shot('loco_run_front'); }
  clear(l);
}
// ---- third-person view at phone distance, strafing walk + turn lean
{
  const l = row(3, 0, 0, 1.6, 0, 'player'); l[1].face(Math.PI / 2); l[2].face(0);
  look([-5, 2.2, 0], [3, 1, 0], 55); game.render(1 / 60);
  l[0].move(1, 0, RUN); l[1].move(1, 0.0, WALK); l[2].move(1, 0, WALK);
  for (let i = 0; i < 80; i++) { look([l[0].position.x - 6, 2.2, 1.6], [l[0].position.x + 2, 1, 1.6], 55); step(); }
  await shot('third_person');
  clear(l);
}
// ---- jump: five characters jump 0.14 s apart
{
  const l = row(5, 0, 0, 1.3, 0); camSide(2.6, 0, 8, 1.4); game.render(1 / 60);
  for (const c of l) c.move(1, 0, WALK);
  step(30);
  for (let i = 0; i < 5; i++) { l[4 - i].jump(); for (let k = 0; k < 9; k++) { camSide(l[2].position.x, 0, 8, 1.4); step(); } }
  await shot('jump');
  clear(l);
}
// ---- aim (pitch down / level / up, front + side) and punch phases
{
  const l = row(3, 0, 0, 1.3, 0, 'player'); const g = row(3, 5, 0, 1.3, 0, 'gang_a', 40);
  l.forEach((c, i) => { c.face(Math.PI / 2); c.setAim(true, [-0.7, 0, 0.7][i]); });
  camSide(4, 0, 8, 1.3); step(40);
  for (let i = 0; i < 3; i++) { g[2 - i].punch(); step(6); }
  await shot('aim_punch_side');
  look([10, 1.5, 3.5], [3.5, 1.1, 0], 34); step(1); await shot('aim_front');
  clear(l); clear(g);
}
// ---- poses
{
  const names = ['talk', 'cower', 'hands_up', 'sit', 'lean', 'phone', 'point', 'cheer'];
  const presets = ['selin', 'civilian', 'gang_b', 'riza', 'baron', 'komiser', 'cop', 'tourist'];
  const l = names.map((n, i) => { const c = C.create({ preset: presets[i], seed: 21 + i, position: [i * 1.15, 0, 0], yaw: 0.25 }); c.setPose(n); return c; });
  look([4, 1.2, 9], [4, 0.9, 0], 30); step(90); await shot('poses_a');
  step(17); look([9, 1.5, 6], [4, 0.9, 0], 34); await shot('poses_b');
  clear(l);
}
// ---- vehicle: driver + passengers, steering, exit
{
  const car = spawnCar(0, 0, 0.5);
  const d = C.create({ preset: 'player', position: [2, 0, 0] }), p = C.create({ preset: 'selin', position: [-2, 0, 0] }), q = C.create({ preset: 'riza', position: [-2, 0, -2] });
  d.enterVehicle(car, 0); p.enterVehicle(car, 1); q.enterVehicle(car, 2);
  look([3.2, 1.7, 3.6], [0, 0.9, 0], 40); step(60); await shot('drive_front');
  car.controls.steer = 1; look([3.6, 1.5, -2.6], [0, 0.9, 0], 40); step(40); await shot('drive_rear_steer');
  car.controls.steer = 0; d.face(1.6); d.setAim(true, 0); look([-0.6, 2.6, 4.2], [0.2, 0.9, 0], 40); step(30); await shot('drive_aim_top');
  d.setAim(false); d.face(null);
  d.exitVehicle('left'); p.exitVehicle('right'); look([0, 2.4, 6.5], [0, 0.9, 0], 40); step(30); await shot('drive_exit');
  clear([d, p, q]); car.despawn();
}
// ---- ragdoll: staggered knock-downs (0.3 s apart), then the get-up
{
  const l = row(5, 0, 0, 1.7, 0, 'civilian', 300); l.forEach((c) => c.teleport(c.position.x, 0, 0, 0));
  const imp = new THREE.Vector3();
  look([3.4, 1.6, 9.5], [3.4, 0.6, 1.5], 34); step(20);
  for (let i = 0; i < 5; i++) { l[4 - i].ragdoll(imp.set(60, 150, 330), 1.2 + i * 0.3); step(18); }
  await shot('ragdoll_a');
  step(50); await shot('ragdoll_b');
  step(40); look([3.4, 1.2, 9.5], [3.4, 0.5, 3], 30); await shot('ragdoll_rest');
  for (let i = 0; i < 4; i++) { step(14); await shot('getup_' + i); }
  step(120); await shot('getup_done');
  // dead: collapsed and staying
  l[0].takeDamage(500, { type: 'bullet', direction: imp.set(0, 0, 1) }); l[1].takeDamage(500, { type: 'explosion', direction: imp.set(0.5, 0, 0.5) }); l[2].kill();
  step(260); look([2, 1.6, 9], [2, 0.3, 3], 30); await shot('dead');
  clear(l);
}
window.__harnessResult = { errors: game.errors.length, first: game.errors[0] ? String(game.errors[0].error || JSON.stringify(game.errors[0])).slice(0, 300) : null, left: C.list.length };
window.__harnessDone = true;
