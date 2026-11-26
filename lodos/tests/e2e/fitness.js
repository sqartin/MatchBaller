// e2e (built game): body stats + skills + gyms on the real city (gameplay/fitness.js, gym.js).
//   node tools/e2e.mjs tests/e2e/fitness.js --name fitness --mobile --quality potato --timeout 400
await sleep(1200);
const r = { perf: {} };
const p0 = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p0;
await sleep(3000);
try { game.missions.abort(); } catch (e) { /* none */ }
await sleep(500);
const F = game.fitness, G = game.gym, pl = game.player, dm = game.devmenu;
const step = async (sec) => { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await sleep(0); } };
const waitFor = async (fn, sec) => { for (let t = 0; t < sec; t += 0.25) { if (fn()) return true; await step(0.25); } return !!fn(); };
const stats = async (label, n = 6) => {
  const s = []; for (let i = 0; i < n; i++) { await sleep(400); s.push([game.stats.fps, game.stats.drawCalls, game.stats.triangles]); }
  const avg = (k) => Math.round(s.reduce((a, x) => a + x[k], 0) / s.length);
  r.perf[label] = { fps: avg(0), draws: avg(1), tris: avg(2) };
};
try {
  assert(F && !F.isStub && G && !G.isStub, 'fitness + gym systems present');
  r.sites = G.sites.map((s) => s.id);
  assert(G.sites.length === 3, 'three gyms');
  // stats panel in the pause menu
  F.addBody('muscle', 12); F.addSkill('pistol', 500);
  game.ui.menus.showPause(); await sleep(400);
  const btn = [...document.querySelectorAll('#menu-layer button')].find((b) => /İstatistikler/.test(b.textContent));
  assert(!!btn, 'İstatistikler in the pause menu');
  if (btn) { btn.click(); await sleep(600); await shot('stats_panel'); }
  game.ui.menus.hide(); await sleep(300);
  // gym near the start: walk in through the door ring
  assert(dm.cheats.teleportGym(), 'teleport to a gym');
  await step(1.5); await sleep(300); await shot('gym_front');
  const s = G.sites.reduce((b, x) => (Math.hypot(pl.position.x - x.door.x, pl.position.z - x.door.z) < Math.hypot(pl.position.x - b.door.x, pl.position.z - b.door.z) ? x : b));
  pl.teleport(s.zone.x, s.door.y, s.zone.z, s.door.yaw + Math.PI);
  r.entered = await waitFor(() => G.inside, 4);
  assert(r.entered, 'entered the gym');
  await step(1); await sleep(300); await shot('gym_inside');
  await stats('gym_inside');
  // bench press
  const m0 = F.body.muscle;
  G.use('bench', 0); await step(0.5);
  for (let i = 0; i < 40; i++) { G.tap(i % 2 ? 'R' : 'L'); await step(0.1); }
  await sleep(300); await shot('bench');
  r.bench = { reps: G.games.run.reps, muscle: +(F.body.muscle - m0).toFixed(2) };
  assert(r.bench.reps > 0 && r.bench.muscle > 0, 'bench reps raise muscle');
  G.stop(); await step(0.6);
  // treadmill
  const s0 = F.body.stamina;
  G.use('tread1', 1); await step(0.4);
  for (let i = 0; i < 50; i++) { G.tap(i % 2 ? 'R' : 'L'); await step(0.1); }
  await sleep(300); await shot('treadmill');
  r.tread = +(F.body.stamina - s0).toFixed(3);
  G.stop(); await step(0.6);
  // sparring with the trainer → style
  F.addBody('muscle', 40);
  G.startSpar(); await step(1);
  r.spar = G.sparring;
  await sleep(300); await shot('sparring');
  G.trainer.health = 60; await step(2.5);
  r.style = F.style;
  assert(F.styles.length >= 2, 'a fighting style learned');
  G.exit(); await waitFor(() => !G.inside && game.activities.interiors.phase === 'street', 4);
  await step(1); await sleep(300); await shot('back_on_street');
  // body shapes
  dm.cheats.fitness('fat'); await step(1.2); await sleep(300); await shot('body_fat');
  dm.cheats.fitness('muscle'); await step(1.2); await sleep(300); await shot('body_muscle');
  r.final = F.serialize();
} catch (err) { assert(false, 'exception: ' + (err && err.message)); }
r.errors = game.errors.map((e) => String((e && e.message) || e)).slice(0, 6);
assert(game.errors.length === 0, 'no game errors');
return r;
