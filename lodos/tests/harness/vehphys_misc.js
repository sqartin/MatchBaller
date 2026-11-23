// Edge cases outside the per-type battery: surface / wet grip, self-righting, NaN recovery, fire → explosion → wreck,
// parked sleep, despawn / dispose hygiene.
import { bootRig, buildStations, run, setControls, reset, reach, r2, pose, finite } from './vehphys_lib.js';

const rig = await bootRig(); buildStations(rig);
const { game, state } = rig;
const out = {}; const fail = [];
const check = (name, ok) => { if (!ok) fail.push(name); };
const v = game.vehicles.spawn('sedan', { position: [0, 0, 0] });

// braking distance 100→0 per surface, and in the wet
const brakeDist = () => {
  reset(game, v, 0, 0); reach(game, v, 27.78, 60);
  const z0 = v.position.z;
  run(game, 12, () => { setControls(v, 0, 1); return Math.abs(v.speed) < 0.2; });
  return r2(v.position.z - z0, 1);
};
out.brake = {};
for (const s of ['asphalt', 'sidewalk', 'dirt', 'grass', 'sand']) { state.surface = s; out.brake[s] = brakeDist(); }
state.surface = 'asphalt';
game.sky.wetness = 1; out.brake.wet = brakeDist(); game.sky.wetness = 0;
const b = out.brake;
check('surfaceOrder', b.asphalt < b.sidewalk && b.sidewalk < b.dirt && b.dirt < b.grass && b.grass < b.sand && b.wet > b.asphalt * 1.15 && b.wet < b.asphalt * 1.5);

// upside down → self-right
reset(game, v, 50, 0);
v.body.quaternion.set(0, 0, 1, 0); v.body.position.y = 1.2; v.body.wakeUp();
let t = run(game, 9, () => pose(v).uy > 0.9 && v.wheelsOnGround >= 3);
out.selfRight = { t: r2(t), uy: r2(pose(v).uy), y: r2(v.position.y) };
check('selfRight', t > 1.9 && t < 7 && pose(v).uy > 0.9);

// NaN and out-of-world recovery
reset(game, v, 80, 0); run(game, 1);
v.body.wakeUp(); v.body.velocity.x = NaN; run(game, 0.2);
out.nan = { finite: finite(v), x: r2(v.position.x), y: r2(v.position.y) };
check('nan', finite(v) && Math.abs(v.position.x - 80) < 1);
v.body.wakeUp(); v.body.position.y = -80; run(game, 0.5);
out.fall = { y: r2(v.position.y) };
check('fall', v.position.y > -1 && v.position.y < 1.5);

// damage → smoke → fire → explosion → wreck
reset(game, v, 110, 0); v.repair();
const ev = { damaged: 0, destroyed: 0 };
const offs = [game.events.on('vehicle:damaged', () => { ev.damaged++; }), game.events.on('vehicle:destroyed', () => { ev.destroyed++; })];
v.takeDamage(650, { type: 'bullet' }); run(game, 0.5);
const smoking = rig.rec.calls.fx['em:smoke'] > 0;
v.takeDamage(250, { type: 'bullet' });
const fire = v.onFire;
t = run(game, 12, () => !v.alive);
run(game, 2, () => { setControls(v, 1); });
out.burn = { smoking, fire, explodeAfter: r2(t, 1), alive: v.alive, health: v.health, speedAfter: r2(v.speed, 1), finite: finite(v), ev };
check('burn', smoking && fire && t > 6 && t < 10 && !v.alive && Math.abs(v.speed) < 3 && finite(v) && ev.destroyed === 1);
v.repair(); run(game, 0.3);
check('repair', v.alive && v.health === v.maxHealth && !v.onFire);
offs.forEach((f) => f());

// parked: asleep until hit; despawn cleans up
const n0 = game.physics.world.bodies.length, c0 = game.scene.children.length;
const p = game.vehicles.spawn('van', { position: [140, 0, 0], mode: 'parked' });
run(game, 2);
out.parked = { asleep: p.body.sleepState === 2, mode: p.mode };
check('parked', out.parked.asleep);
game.vehicles.despawn(p);
out.cleanup = { bodies: game.physics.world.bodies.length - n0, scene: game.scene.children.length - c0, listed: game.vehicles.list.includes(p) };
check('cleanup', out.cleanup.bodies === 0 && out.cleanup.scene === 0 && !out.cleanup.listed);
game.events.emit('quality:changed', {}); run(game, 0.2);
game.vehicles.dispose?.();
out.disposed = { list: game.vehicles.list.length, bodies: game.physics.world.bodies.length };
out.errors = game.errors.length;
out.errorList = game.errors.slice(0, 4).map((e) => String((e.error && e.error.stack) || e.message || JSON.stringify(e)).slice(0, 300));
check('errors', out.errors === 0);
window.__harnessResult = { fail, ...out };
window.__harnessDone = true;
