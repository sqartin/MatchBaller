// Visual check with the real fx system: launch, mid-drift (smoke + skid ribbons) and after a crash,
// each seen from a chase position. Also counts the feedback hooks fired for a player vehicle.
import { createFx } from '../../src/fx/particles.js';
import { bootRig, buildStations, run, setControls, reset, hold, r2, pose } from './vehphys_lib.js';

const rig = await bootRig({ factories: { fx: createFx } });
buildStations(rig);
{ const b = document.getElementById('boot-screen'); if (b) b.hidden = true; }
const { game, rec } = rig;
const type = new URLSearchParams(location.search).get('type') || 'muscle';
const v = game.vehicles.spawn(type, { position: [0, 0, 0], color: 0xc8102e });
v.isPlayerVehicle = true;
v.setDriver({ kind: 'player', position: v.position });
const out = { type };

function chase(back, up, side) {
  const p = v.position, f = v.forward;
  game.camera.position.set(p.x - f.x * back + f.z * side, p.y + up, p.z - f.z * back - f.x * side);
  game.camera.lookAt(p.x + f.x * 1.5, p.y + 0.7, p.z + f.z * 1.5);
  game.camera.updateMatrixWorld(true);
}
async function shot(label, back, up, side) {
  chase(back, up, side);
  game.advance(1 / 60, { render: true });
  chase(back, up, side);
  game.render(1 / 60);
  await window.__shot(label);
}

// launch
reset(game, v, 0, 0);
run(game, 0.9, () => { chase(7, 2.2, 2.5); setControls(v, 1); });
out.launch = { kmh: r2(v.speed * 3.6, 1), slip: r2(v.slip), rpm: r2(v.rpm), gear: v.gear, squat: r2(pose(v).pitch, 1) };
await shot('launch', 7, 2.2, 2.5);

// drift: handbrake entry, then hold it on the throttle
run(game, 12, () => { chase(8, 3, 0); hold(v, 24); return v.speed > 23.5; });
run(game, 0.8, () => { chase(8, 3, 0); setControls(v, 0, 0, 1, true); });
run(game, 0.7, () => { chase(8, 3, 0); setControls(v, 1, 0, -0.4, false); });
const vel = v.velocity;
out.drift = { kmh: r2(Math.hypot(vel.x, vel.z) * 3.6, 0), slip: r2(v.slip), roll: r2(pose(v).roll, 1), beta: r2(Math.atan2(v.velocity.dot({ x: v.forward.z, y: 0, z: -v.forward.x }), v.speed) * 57.3, 0) };
await shot('drift', 9, 3.2, -3);

// crash into the block, then burn
reset(game, v, 600, 245);
v.repair();
v.body.velocity.set(0, 0, 33);
run(game, 1.2, () => { chase(9, 3, 3); setControls(v, 1); });
v.takeDamage(Math.max(0, v.health - 120), { type: 'bullet' });
run(game, 1.5, () => { chase(9, 3, 3); setControls(v); });
out.crash = { health: r2(v.health, 0), onFire: v.onFire, uy: r2(pose(v).uy), y: r2(v.position.y) };
await shot('crash', 8, 2.6, 4);

out.feedback = rec.calls;
out.errors = game.errors.length;
out.errorList = game.errors.slice(0, 5).map((e) => String(e.message || e.error || JSON.stringify(e)).slice(0, 200));
window.__harnessResult = out;
window.__harnessDone = true;
