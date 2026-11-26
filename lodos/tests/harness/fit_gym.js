// Gyms (gameplay/gym.js + gymGames.js + gymRoom.js): three sites with fronts + map badges, walk into the interior,
// bench press / treadmill / dumbbells / punching bag minigames (muscle / stamina / fat change, daily cap, energy),
// treadmill fall, trainer talk + sparring → fighting style learned, style combos (kick), exit to the street.
//   node tools/harness.mjs tests/harness/fit_gym.js --seconds 700 --mobile --quality low
import { bootFit } from './fit_common.js';
import { STRIKE } from '../../src/entities/characterStrikes.js';

const { game, run, shot, R, check, startPlay } = await bootFit();
const F = game.fitness, G = game.gym, p = game.player;
const I = () => game.activities.interiors;
try {
  await startPlay();
  R.n.sites = G.sites.map((s) => ({ id: s.id, door: [s.door.x, s.door.y, s.door.z].map((v) => Math.round(v)), bld: !!s.door.building }));
  check('three gyms placed on buildings', G.sites.length === 3 && G.sites.every((s) => s.door.building), R.n.sites);
  const sp = game.world.poi('ferry_pier');
  const dStart = Math.min(...G.sites.map((s) => Math.hypot(s.door.x - sp.x, s.door.z - sp.z)));
  check('a gym near the start', dStart < 450, Math.round(dStart));
  check('gyms on both sides of the Bosphorus', G.sites.some((s) => s.door.x < -200) && G.sites.some((s) => s.door.x > 200), R.n.sites);
  await run(0.5);
  const blips = game.ui.blips && game.ui.blips.list ? game.ui.blips.list.filter((b) => b.tag === 'gym').length : -1;
  R.n.blips = blips;

  // exterior
  const site = G.sites[0], d = site.door;
  p.teleport(d.x + d.nx * 9, d.y, d.z + d.nz * 9, d.yaw + Math.PI);
  game.sky.setTime(13); await run(1.5);
  game.cameraRig.cinematic({ position: [d.x + d.nx * 10 + d.nz * 3, d.y + 2.6, d.z + d.nz * 10 - d.nx * 3], lookAt: [d.x, d.y + 2.2, d.z], fov: 55 });
  await run(0.8); await shot('gym_front_day');
  game.sky.setTime(22); await run(0.6); await shot('gym_front_night'); game.sky.setTime(13);
  game.cameraRig.endCinematic(0);
  game.ui.menus.showMap && game.ui.menus.showMap(); await run(0.6); await shot('gym_map'); game.ui.menus.hide(); await run(0.3);

  // walk in (onto the ring in front of the door)
  p.teleport(d.x + d.nx * 3, d.y, d.z + d.nz * 3, d.yaw + Math.PI); await run(0.5);
  p.teleport(site.zone.x, d.y, site.zone.z, d.yaw + Math.PI);
  await run(2, () => G.inside);
  await run(0.8);
  check('entered the gym', G.inside && I().kind === 'gym' && game.camera.layers.mask === (1 << 6), [I().phase, I().kind]);
  check('trainer + regulars', !!G.trainer && G.people.length === 2, [!!G.trainer, G.people.length]);
  const A = G.anchor;
  game.cameraRig.cinematic({ position: [A.x - 6.5, A.y + 3.1, A.z - 6.8], lookAt: [A.x + 1.5, A.y + 0.8, A.z + 3], fov: 62 });
  await run(1); await shot('gym_interior');
  game.cameraRig.cinematic({ position: [A.x + 7.5, A.y + 3.0, A.z - 6.5], lookAt: [A.x - 2, A.y + 0.8, A.z + 3], fov: 62 });
  await run(0.6); await shot('gym_interior2');
  game.cameraRig.endCinematic(0);
  R.n.draw = game.stats.drawCalls;

  // prompt near the bench
  p.teleport(A.x - 1.6, A.y + 0.05, A.z - 2.0, 0); await run(0.6);
  check('station prompt', game.input.getPrompt('interact') === 'Kullan', game.input.getPrompt('interact'));

  // bench press: option card, then the minigame
  F.cheat('reset'); await run(0.2);
  G.open('bench'); await run(0.3);
  check('weight card (Ağır locked)', G.games.cardOpen && /Ağır/.test(G.games.card.textContent) && /gerekli/.test(G.games.card.textContent), G.games.cardOpen);
  await shot('bench_card');
  G.games.closeCard();
  const m0 = F.body.muscle, fat0 = F.body.fat;
  G.use('bench', 1); await run(0.6);
  check('bench started', !!G.station && G.games.active && G.games.run.kind === 'lift', null);
  for (let i = 0; i < 60; i++) { G.tap(i % 2 ? 'R' : 'L'); await run(0.1); if (i === 30) await shot('bench_press'); }
  R.n.bench = { reps: G.games.run.reps, muscle: +(F.body.muscle - m0).toFixed(2), fat: +(F.body.fat - fat0).toFixed(2), energy: +F.energy.toFixed(2) };
  check('reps → muscle +, fat −, energy −', G.games.run.reps >= 3 && F.body.muscle > m0 && F.body.fat < fat0 && F.energy < 1, R.n.bench);
  // same side only: barely moves
  const reps1 = G.games.run.reps;
  for (let i = 0; i < 20; i++) { G.tap('L'); await run(0.1); }
  check('same button twice barely lifts', G.games.run.reps === reps1, G.games.run.reps);
  G.stop(); await run(0.6);
  check('bench stopped, pose restored', !G.station && p.character.model.group.rotation.x === 0 && !p.frozen, null);

  // treadmill: keep the pace, then stop tapping → thrown off
  F.load(F.serialize());     // fresh sprint energy (the bench used some; it does not refill while exercising)
  const s0 = F.body.stamina;
  G.use('tread1', 0); await run(0.4);
  for (let i = 0; i < 80; i++) { G.tap(i % 2 ? 'R' : 'L'); await run(0.12); if (i === 40) await shot('treadmill'); }
  R.n.tread = { stamina: +(F.body.stamina - s0).toFixed(3), p: +G.games.run.p.toFixed(2) };
  check('treadmill raises stamina', F.body.stamina > s0, R.n.tread);
  let ended = null; const off = game.events.on('gym:end', (e) => { ended = e.reason; });
  await run(10, () => !!ended);
  off();
  check('falls off the treadmill when the pace drops', ended === 'fell', [ended, F.energy]);
  await run(1); await shot('treadmill_fell'); await run(3);

  // dumbbells + bag
  G.use('dumbbell', 0); await run(0.3);
  for (let i = 0; i < 24; i++) { G.tap(i % 2 ? 'R' : 'L'); await run(0.1); }
  await shot('dumbbells'); G.stop(); await run(0.5);
  G.use('bike1', 0); await run(0.3); for (let i = 0; i < 20; i++) { G.tap(i % 2 ? 'R' : 'L'); await run(0.1); } await shot('bike'); G.stop(); await run(0.5);
  G.use('bag1', 0); await run(0.3);
  let hits = 0;
  for (let i = 0; i < 120 && hits < 6; i++) { await run(0.05); if (Math.abs(G.games.run.marker - 0.5) < 0.08) { G.tap('hit'); hits++; await run(0.25); if (hits === 3) await shot('punching_bag'); } }
  check('bag clean hits', G.games.run.hits >= 4, G.games.run.hits);
  G.stop(); await run(0.5);

  // daily cap
  F.cheat('reset');
  let gained = 0; for (let i = 0; i < 100; i++) gained += F.addBody('muscle', 0.5, { gym: true });
  check('daily gym cap', Math.abs(gained - 8) < 0.01 && F.dailyLeft().muscle === 0, gained);

  // trainer: too weak → hint; strong → sparring → style learned
  F.cheat('reset');
  const t = G.trainer;
  p.teleport(t.position.x - 1.0, t.position.y, t.position.z - 0.6, 0.8); await run(0.6);
  check('talk (too weak)', G.talkTrainer() && /kas yap/i.test(G.games.card.textContent), G.games.card && G.games.card.textContent);
  await shot('trainer_weak'); G.games.closeCard();
  F.addBody('muscle', 30); await run(0.3);
  G.talkTrainer(); await run(0.3);
  await shot('trainer_offer');
  const startBtn = [...G.games.card.querySelectorAll('button')].find((b) => /Sparring/.test(b.textContent));
  startBtn.click(); await run(1);
  check('sparring started', G.sparring && !game.wanted.isStub ? game.wanted.suppressed === true : G.sparring, null);
  // fight: punch the trainer for real a few times
  const pc = p.character;
  for (let i = 0; i < 8; i++) {
    const dx = G.trainer.position.x - pc.position.x, dz = G.trainer.position.z - pc.position.z;
    pc.teleport(pc.position.x, pc.position.y, pc.position.z, Math.atan2(dx, dz));
    game.combat.melee(pc); await run(0.6);
    if (i === 3) await shot('sparring');
  }
  R.n.spar = { trainerHp: Math.round(G.trainer.health), playerHp: Math.round(p.health) };
  check('punches hurt the trainer', G.trainer.health < 300, R.n.spar);
  G.trainer.health = 90; await run(0.5);
  await run(2);
  check('beat the trainer → Boks learned', F.knowsStyle('boks') && F.style === 'boks' && !G.sparring, [F.styles, F.style]);
  check('wanted restored', game.wanted.isStub || game.wanted.suppressed === false, null);

  // style combo: boks = jab L, jab R, hook, uppercut; kickboks has the kick 3rd
  const seq = [];
  for (let i = 0; i < 4; i++) { seq.push(game.combat.modifiers.melee(pc).strike); }
  check('boks combo', seq.join(',') === [STRIKE.JAB_L, STRIKE.JAB_R, STRIKE.HOOK, STRIKE.UPPER].join(','), seq);
  F.cheat('max'); F.setStyle('kickboks'); await run(1.5);
  G.trainer && (G.trainer.invulnerable = true);
  p.teleport(A.x + 0.5, A.y + 0.05, A.z - 3, Math.PI / 2); await run(0.5);
  game.cameraRig.cinematic({ position: [pc.position.x + 0.3, pc.position.y + 1.3, pc.position.z + 3.0], lookAt: [pc.position.x, pc.position.y + 0.9, pc.position.z], fov: 50 });
  for (let i = 0; i < 3; i++) { game.combat.melee(pc); await run(i < 2 ? 0.8 : 0.22); }
  check('kick plays', pc.anim.punchKind === STRIKE.KICK && pc.anim.punchT >= 0, [pc.anim.punchKind, pc.anim.punchT]);
  await shot('kick');
  game.cameraRig.endCinematic(0);

  // leave
  check('exit', G.exit(), null);
  await run(2, () => I().phase === 'street'); await run(0.8);
  check('back on the street', I().phase === 'street' && !G.inside && game.camera.layers.mask === 1 && Math.hypot(p.position.x - d.x, p.position.z - d.z) < 5, [I().phase, p.position.toArray().map(Math.round)]);
  check('no errors', game.errors.length === 0, game.errors.map((e) => String(e.message || e)).slice(0, 5));
} catch (err) {
  R.fails.push('exception: ' + (err && err.stack || err));
  console.error(err);
}
R.errors = game.errors.map((e) => String((e && e.message) || e)).slice(0, 8);
window.__harnessResult = R;
window.__harnessDone = true;
