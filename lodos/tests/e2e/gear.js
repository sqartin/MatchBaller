// e2e (built game): gear.js — skydive with the parachute (freefall → canopy → landing), jetpack (take-off, hover,
// descend, land), bicycle (spawn, ride with W, Shift mashing, hop). Frame cost of each.
//   node tools/e2e.mjs tests/e2e/gear.js --name gear --mobile --quality potato --timeout 400
const r = {};
const stats = async (n = 5) => { const s = []; for (let i = 0; i < n; i++) { await gsleep(0.4); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); } const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length); return { fps: avg(0), draws: avg(1), tris: avg(2) }; };
const until = async (fn, gameSec = 6) => { const g0 = game.time.elapsed, t0 = performance.now(); while (game.time.elapsed - g0 < gameSec && performance.now() - t0 < 120000) { if (fn()) return true; await sleep(100); } return !!fn(); };
const gsleep = (sec) => until(() => false, sec);
const pl = game.player, G = game.gear;
const P = () => pl.position.toArray().map((v) => Math.round(v * 10) / 10);

await sleep(1200);
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(5000);
if (game.missions.active) { game.missions.abort(); await sleep(500); }
if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
try { game.devmenu.cheats.setPoliceOff(true); } catch (e) { /* none */ }
assert(!!G && !G.isStub, 'gear system present');
r.start = await stats();

// ---- parachute (airport runway: wide flat land)
const rw = game.world.poi('airport_runway_start');
pl.teleport(rw.x + 300, undefined, rw.z, Math.PI / 2); await gsleep(1.5);
assert(G.skydive(260), 'skydive');
await gsleep(2);
assert(G.parachute === 'fall', 'freefall ' + G.parachute);
r.freefall = await stats(3);
await shot('freefall');
await key('Space', 'down'); await gsleep(0.15); await key('Space', 'up');
await gsleep(0.3);
assert(G.parachute === 'open', 'canopy open ' + G.parachute);
await gsleep(2.5);
r.canopy = await stats(3);
await shot('canopy');
const landed = await until(() => G.parachute === 'none', 90);
assert(landed && pl.alive, 'landed alive ' + JSON.stringify(P()) + ' hp ' + pl.health);
await gsleep(1.2);
await shot('landed');

// ---- jetpack
assert(G.equipJetpack(true) && G.jetpack, 'jetpack on');
await gsleep(0.5);
await key('Space', 'down'); await gsleep(2); await key('Space', 'up');
assert(G.jetpackFlying && pl.position.y > 5, 'jetpack take-off ' + JSON.stringify(P()));
await gsleep(1);
r.jetpack = await stats(3);
await shot('jetpack');
await key('ControlLeft', 'down');
const down = await until(() => !G.jetpackFlying, 20);
await key('ControlLeft', 'up');
assert(down && pl.alive, 'jetpack landed');
G.equipJetpack(false);
await gsleep(0.5);

// ---- bicycle
const bike = game.devmenu.cheats.spawnVehicle('cekirge');
assert(!!bike && bike.def.pedal, 'bicycle spawned');
await gsleep(0.5);
pl.enterVehicle(bike, { instant: true });
await gsleep(0.5);
await key('KeyW', 'down');
await gsleep(3);
for (let i = 0; i < 10; i++) { await key('ShiftLeft', 'down'); await gsleep(0.08); await key('ShiftLeft', 'up'); await gsleep(0.12); }
r.bikeKmh = Math.round(Math.abs(bike.speed) * 3.6);
assert(r.bikeKmh > 10 && r.bikeKmh < 46, 'bicycle speed ' + r.bikeKmh);
r.bike = await stats(3);
await shot('bicycle');
await key('Space', 'down'); await sleep(60); await key('Space', 'up');
await gsleep(0.25);
await shot('bicycle_hop');
await key('KeyW', 'up');
r.errors = game.errors.length;
return r;
