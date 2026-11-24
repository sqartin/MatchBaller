// Visual check of the police response vehicles: police sedan, police_suv, swat van, tank (turret turned).
import { bootPolice, r2 } from './police_common.js';
const { game, R, check, shot, finish } = await bootPolice();
const { vehicles, police } = game;
try {
  police.setEnabled(false);
  const types = ['police', 'police_suv', 'swat', 'tank'];
  const vs = types.map((t, i) => vehicles.spawn(t, { position: [i * 6 - 9, 0.4, 0], yaw: 0.5, color: t === 'swat' ? 0x1b2433 : undefined }));
  game.advance(2);
  vs[3].model.turret.rotation.y = 0.8; vs[3].model.gun.rotation.x = -0.15;
  for (const v of vs) v.lights.siren = true;
  game.advance(0.3);
  R.n.info = vs.map((v) => ({ t: v.type, team: v.team, y: r2(v.position.y), alive: v.alive, seats: v.seatCount, h: v.handling && r2(v.handling.powerToWeight) }));
  game.camera.position.set(4, 5, 14); game.camera.lookAt(0, 1, 0);
  await shot('front');
  game.camera.position.set(-6, 4, -13); game.camera.lookAt(0, 1, 0);
  await shot('rear');
  // tank drive test: full throttle 6 s
  const t = vs[3];
  t.controls.throttle = 1; game.advance(6);
  R.n.tankSpeed = r2(t.speed * 3.6);
  t.controls.throttle = 0; t.controls.brake = 1; game.advance(2);
  game.camera.position.set(t.position.x + 8, 5, t.position.z + 8); game.camera.lookAt(t.position);
  await shot('tank');
} catch (e) { R.fails.push(String(e && e.stack || e)); }
finish();
