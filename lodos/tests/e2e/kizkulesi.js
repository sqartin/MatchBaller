// e2e (built game): Kız Kulesi — start-view cost, cost near the tower, walk into the café, "Kuleye çık" to the balcony,
// look around, "Aşağı in", leave through the door, ride the shuttle launch to Üsküdar and back.
//   node tools/e2e.mjs tests/e2e/kizkulesi.js --name kizkulesi --mobile --quality potato --timeout 400
const r = {};
const stats = async (n = 6) => { const s = []; for (let i = 0; i < n; i++) { await gsleep(0.4); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); } const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length); return { fps: avg(0), draws: avg(1), tris: avg(2) }; };
// software GL runs the sim slower than real time: wait in GAME seconds (capped by 90 s of real time)
const until = async (fn, gameSec = 6) => { const g0 = game.time.elapsed, t0 = performance.now(); while (game.time.elapsed - g0 < gameSec && performance.now() - t0 < 90000) { if (fn()) return true; await sleep(100); } return !!fn(); };
const gsleep = (sec) => until(() => false, sec);
const pl = game.player, act = game.activities, I = act.interiors, K = act.kizKulesi;
const pressE = async () => { await key('KeyE', 'down'); await gsleep(0.15); await key('KeyE', 'up'); };
const P = () => pl.position.toArray().map((v) => Math.round(v * 10) / 10);

await sleep(1200);
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(5000);
r.start = await stats();
await shot('start');
if (game.missions.active) { game.missions.abort(); await sleep(500); }
if (game.ui.menus && game.ui.menus.isOpen) game.ui.menus.hide();
pl.addMoney(2000);
await until(() => !!K.site);
const S = K.site;
assert(!!S && !!K.zone, 'Kız Kulesi site + door zone');
r.landmarkTris = game.world.landmarks.stats.triangles;

// near the tower: from the causeway, looking at it
pl.teleport(S.door.x + 30, 0.05, S.door.z + 2, -Math.PI / 2);
await gsleep(2.5);
r.near = await stats();
await shot('near_tower');

// walk in
const d = S.door, z = K.zone;
pl.teleport(d.x + d.nx * 4, 0.05, d.z + d.nz * 4, d.yaw + Math.PI); await gsleep(0.6);
z.armed = true;
pl.teleport(z.x, 0.05, z.z, d.yaw + Math.PI);
const ph = []; const okIn = await until(() => { ph.push(I.phase); return I.inside; }, 6);
assert(okIn, 'entered the café ' + JSON.stringify([...new Set(ph)]) + ' ' + JSON.stringify(P()) + ' mode ' + game.mode + ' t ' + game.time.elapsed.toFixed(1));
if (!okIn) return r;
await gsleep(0.8);
r.inside = await stats(3);
await shot('cafe');
// to the stair and up
const a = I.anchor, L = I.spec.links.find((l) => l.id === 'top');
pl.teleport(a.x + L.x, a.y + 0.05, a.z + L.z, Math.PI); await gsleep(0.7);
assert(game.input.getPrompt('interact') === 'Çık', 'stair prompt shown: ' + game.input.getPrompt('interact'));
await pressE();
assert(await until(() => K.onTop, 6), 'reached the balcony ' + JSON.stringify(P()));
await gsleep(1.5);
assert(Math.abs(pl.position.y - S.balconyY) < 0.6, 'stands on the balcony ' + JSON.stringify(P()));
r.top = await stats(3);
await shot('top');
// look around: turn the camera a full circle
for (let i = 0; i < 4; i++) { game.cameraRig.yaw = (game.cameraRig.yaw || 0) + Math.PI / 2; await gsleep(0.7); await shot('top_look_' + i); }
assert(pl.position.y > S.balconyY - 0.5, 'still on the balcony after looking around');
// down
pl.teleport(S.hatch.x, S.balconyY + 0.05, S.hatch.z, 0); await gsleep(0.7);
await pressE();
assert(await until(() => I.inside, 6), 'back in the café');
await gsleep(0.6);
const ex = I.spec.exit, a2 = I.anchor;
pl.teleport(a2.x + ex.x, a2.y + 0.05, a2.z + ex.z + 2.2, Math.PI); await gsleep(0.4);
pl.teleport(a2.x + ex.x, a2.y + 0.05, a2.z + ex.z, Math.PI);
assert(await until(() => I.phase === 'street', 6), 'left through the door');
await gsleep(0.8);
assert(Math.hypot(pl.position.x - d.x, pl.position.z - d.z) < 4, 'outside at the door ' + JSON.stringify(P()));
// shuttle launch
pl.teleport(S.stop.x, 0.05, S.stop.z, S.stop.yaw); await gsleep(0.6);
assert(K.ride('uskudar'), 'shuttle to Üsküdar');
assert(await until(() => !K.busy, 8), 'ride finished');
await gsleep(0.8);
assert(Math.hypot(pl.position.x - S.uskudar.x, pl.position.z - S.uskudar.z) < 2.5 && Math.abs(pl.position.y) < 1, 'at Üsküdar ' + JSON.stringify(P()));
await shot('uskudar');
r.money = pl.money;
r.errors = game.errors.length;
assert(game.errors.length === 0, 'no game errors: ' + JSON.stringify(game.errors.slice(0, 2).map((e) => e.message)));
return r;
