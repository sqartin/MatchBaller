// Body stats + skills (gameplay/fitness.js): stats change by activity (sprint, meals, hits, driving), effects
// (sprint speed / exhaustion, melee damage, weapon spread / reload / assist, vehicle grip, bike throw, swim), save / load,
// dev cheats, the body shape (thin / fat / muscular screenshots) and the pause-menu stats panel.
//   node tools/harness.mjs tests/harness/fit_stats.js --seconds 600 --mobile --quality low
import { bootFit } from './fit_common.js';

const { game, run, shot, R, check, startPlay } = await bootFit();
const F = game.fitness, p = game.player;
const key = (c, ph) => window.__key(c, ph);
try {
  await startPlay();
  const ch = p.character;
  check('fitness system', F && !F.isStub && game.combat.modifiers && typeof game.combat.modifiers.melee === 'function', null);
  R.n.start = { ...F.body };

  // ---- sprint: energy drains, exhaustion stops the sprint, stamina + / fat −
  F.cheat('reset');
  const st0 = F.body.stamina, fat0 = F.body.fat;
  game.cameraRig.yaw = p.character.yaw;
  await key('KeyW', 'down'); await key('ShiftLeft', 'down');
  let maxSpeed = 0, exhaustedSeen = false, speedTired = 99;
  for (let i = 0; i < 200; i++) {
    await run(0.1);
    maxSpeed = Math.max(maxSpeed, ch.speed);
    if (F.exhausted) { exhaustedSeen = true; if (i % 5 === 4) speedTired = Math.min(speedTired, ch.speed); }
    if (exhaustedSeen && i > 150) break;
  }
  await key('ShiftLeft', 'up'); await key('KeyW', 'up');
  R.n.sprint = { maxSpeed: +maxSpeed.toFixed(2), exhaustedSeen, speedTired: +speedTired.toFixed(2), stamina: +(F.body.stamina - st0).toFixed(3), fat: +(F.body.fat - fat0).toFixed(3), energy: +F.energy.toFixed(2) };
  check('sprint reached', maxSpeed > 6.2, R.n.sprint);
  check('sprint exhausts (stamina 15 → ~12 s)', exhaustedSeen, R.n.sprint);
  check('exhausted = no sprint', speedTired < 6.0, R.n.sprint);
  check('sprinting raises stamina, burns fat', F.body.stamina > st0 && F.body.fat < fat0, R.n.sprint);
  await run(6);
  check('energy regenerates', F.energy > 0.5 && !F.exhausted, F.energy);

  // ---- meals: fat, overeating
  const f1 = F.body.fat;
  game.events.emit('activity:ate', { item: 'burger', heal: 30 });
  const f2 = F.body.fat;
  game.events.emit('activity:ate', { item: 'burger', heal: 30 });
  const f3 = F.body.fat;
  R.n.meals = [f1, f2, f3].map((v) => +v.toFixed(2));
  check('a meal adds fat, eating again soon adds more', f2 > f1 && f3 - f2 > f2 - f1 + 1, R.n.meals);

  // ---- fat slows the sprint, stamina 100 = endless sprint
  F.cheat('fat');
  const slow = F.sprintSpeed(7.2);
  F.cheat('max');
  const fast = F.sprintSpeed(7.2);
  R.n.sprintSpeed = { fat: +slow.toFixed(2), fit: +fast.toFixed(2), sec: F.effects().sprintSec };
  check('fat slows the sprint', slow < 6.3 && fast > 7.2, R.n.sprintSpeed);
  check('stamina 100 = endless sprint', F.effects().sprintSec >= 999, R.n.sprintSpeed);
  check('muscle raises max health', ch.maxHealth === 130 || (await run(0.2), ch.maxHealth === 130), ch.maxHealth);

  // ---- melee: muscle + style (damage measured on a dummy in front of the player)
  async function meleeDamage(n) {
    const dummy = game.characters.create({ preset: 'civilian', seed: 77, position: [ch.position.x + Math.sin(ch.yaw) * 0.95, ch.position.y, ch.position.z + Math.cos(ch.yaw) * 0.95], yaw: ch.yaw + Math.PI, kind: 'npc', team: 'gang', health: 5000 });
    await run(0.3);
    let total = 0;
    for (let i = 0; i < n; i++) {
      dummy.teleport(ch.position.x + Math.sin(ch.yaw) * 0.95, ch.position.y, ch.position.z + Math.cos(ch.yaw) * 0.95, ch.yaw + Math.PI);
      const h0 = dummy.health;
      game.combat.melee(ch);
      await run(0.8);
      total += h0 - dummy.health;
    }
    game.characters.remove(dummy);
    return total / n;
  }
  F.cheat('reset'); await run(0.3);
  const dWeak = await meleeDamage(6);
  F.cheat('muscle'); await run(0.3);
  const dStrong = await meleeDamage(6);
  R.n.melee = { weak: +dWeak.toFixed(1), strong: +dStrong.toFixed(1) };
  check('muscle hits harder (+~55 %)', dStrong > dWeak * 1.35 && dWeak > 8, R.n.melee);

  // ---- weapon skill: hits / kills raise it; spread, reload, assist range follow
  F.cheat('reset');
  p.inventory.give('pistol', 120); p.inventory.select('pistol');
  const inv = p.inventory;
  await run(0.5);
  const spread0 = inv.spread();
  inv.ammo('pistol').mag = 2; inv.reload(); const rl0 = inv._reloadEnd - inv._reloadStart; await run(2);
  const a0 = F.assistRange('pistol');
  const ped = game.characters.create({ preset: 'civilian', seed: 9, position: [ch.position.x + 5, ch.position.y, ch.position.z], kind: 'ped', team: 'civilian' });
  const pts0 = F.skill('pistol');
  for (let i = 0; i < 80; i++) game.events.emit('combat:hit', { owner: ch, target: ped, damage: 10, weapon: 'pistol', headshot: i % 4 === 0 });
  const ptsHit = F.skill('pistol');
  check('pistol hits raise the pistol skill', ptsHit - pts0 > 400 && F.skillLevel('pistol') === 1, [pts0, ptsHit]);
  await run(0.5);
  await shot('skill_toast');
  for (let i = 0; i < 60; i++) game.events.emit('combat:kill', { owner: ch, victim: ped, weapon: 'pistol' });
  check('kills push the pistol skill to Usta', F.skillLevel('pistol') === 2, F.skill('pistol'));
  game.characters.remove(ped);
  const spread1 = inv.spread();
  inv.ammo('pistol').mag = 2; inv.reload(); const rl1 = inv._reloadEnd - inv._reloadStart; await run(2);
  const a1 = F.assistRange('pistol');
  const mods = game.combat.modifiers.weapon(ch, 'pistol');
  R.n.weapon = { spread: [+spread0.toFixed(4), +spread1.toFixed(4)], reload: [+rl0.toFixed(2), +rl1.toFixed(2)], assist: [a0, a1], rate: mods && mods.rate };
  check('Usta: tighter spread, faster reload, longer assist, faster pistol fire', spread1 < spread0 * 0.7 && rl1 < rl0 * 0.75 && a1 > a0 && mods.rate < 1, R.n.weapon);
  check('other weapons unchanged by the pistol skill', F.skill('smg') === 0, F.skill('smg'));

  // ---- driving skill + vehicle hooks
  const v = game.vehicles.spawn('sedan', { position: [ch.position.x + 4, 0.6, ch.position.z], yaw: ch.yaw, mode: 'physics' });
  p.enterVehicle(v, { instant: true });
  await run(0.5);
  const d0 = F.skill('driving');
  await key('KeyW', 'down'); await run(7); await key('KeyW', 'up');
  R.n.driving = { pts: +(F.skill('driving') - d0).toFixed(2), speed: +Math.abs(v.speed).toFixed(1), grip: v.sim.gripMul, stab: v.sim.stabMul };
  check('driving raises the driving skill and sets the grip hooks', F.skill('driving') > d0 && v.sim.gripMul > 0.9 && v.sim.stabMul > 0.5, R.n.driving);
  F.cheat('skills'); await run(0.3);
  check('Usta driving: more grip / yaw damping', v.sim.gripMul > 1.04 && v.sim.stabMul > 1.3, [v.sim.gripMul, v.sim.stabMul]);
  p.exitVehicle({ instant: true }); await run(0.5);
  check('hooks released on exit', v.sim.gripMul === 1 && v.sim.stabMul === 1, [v.sim.gripMul, v.sim.stabMul]);
  game.vehicles.despawn(v);
  // bike
  const bk = game.vehicles.spawn('kartal', { position: [ch.position.x + 4, 0.6, ch.position.z], yaw: ch.yaw, mode: 'physics' });
  if (bk) { p.enterVehicle(bk, { instant: true }); await run(0.4); check('Usta motorbike: harder to fall off', bk.throwMul > 1.5, bk.throwMul); p.exitVehicle({ instant: true }); await run(0.4); game.vehicles.despawn(bk); }
  check('swim skill sets the swim speed factor', ch.swimMul > 1.25, ch.swimMul);

  // ---- save / load
  F.cheat('reset');
  F.addBody('muscle', 22); F.addBody('fat', 9); F.addSkill('smg', 420); F.learnStyle('boks');
  const want = JSON.stringify(F.serialize());
  check('flow save works', game.flow.saveGame() === true, null);
  const stored = game.save.get('fitness');
  check('stored under "fitness"', stored && Math.abs(stored.muscle - F.body.muscle) < 0.01 && stored.skills.smg === 420 && stored.styles.includes('boks'), stored);
  F.load(null);          // in-memory reset (the cheats would also write the save)
  game.flow.continueGame(); await run(3);
  const got = JSON.stringify({ ...F.serialize(), sinceMeal: JSON.parse(want).sinceMeal, day: JSON.parse(want).day, daily: JSON.parse(want).daily });
  R.n.saveLoad = { want: JSON.parse(want), got: F.serialize() };
  check('continue restores body / skills / style', got === want || (Math.abs(F.body.muscle - JSON.parse(want).muscle) < 0.05 && F.skill('smg') === 420 && F.style === 'boks'), R.n.saveLoad);
  game.flow.newGame(); await run(6); try { game.missions.abort(); } catch (e) { /* none */ } await run(0.5);
  check('new game resets the stats', F.skill('smg') === 0 && F.style === 'temel' && Math.abs(F.body.muscle - 6) < 0.5, F.serialize());

  // ---- dev cheats through the dev menu API
  check('dev cheat max', game.devmenu.cheats.fitness('max') && F.body.muscle === 100 && F.skill('flying') === 1000 && F.knowsStyle('kickboks'), F.serialize());
  check('dev cheat reset', game.devmenu.cheats.fitness('reset') && F.body.muscle < 10, F.serialize());

  // ---- body shape: thin / fat / muscular
  const pc = p.character;
  { const sp = game.world.findSpawn(p.position, { kind: 'foot', min: 30, max: 80 }); if (sp) { p.teleport(sp.x, undefined, sp.z, sp.yaw); await run(1); } }
  const front = async (label) => {
    await run(1.2);
    const a = pc.yaw + 0.85, fx = Math.sin(a), fz = Math.cos(a);
    game.cameraRig.cinematic({ position: [pc.position.x + fx * 2.7, pc.position.y + 1.2, pc.position.z + fz * 2.7], lookAt: [pc.position.x, pc.position.y + 1.0, pc.position.z], fov: 45 });
    await run(0.6);
    await shot(label);
  };
  if (pc.skin === null || pc.skin === undefined) await run(3);
  R.n.skin = !!pc.skin;
  F.cheat('thin'); await front('body_thin');
  F.cheat('fat'); await front('body_fat');
  check('skin reshaped (fat)', !pc.skin || (pc.skin._parts && pc.skin._parts.some((q) => q.skel.shapeY)), R.n.skin);
  F.cheat('muscle'); await front('body_muscle');
  // procedural fallback body (far LOD / no pack)
  if (pc.skin) { pc.skin.setNear(false); F.refreshBody(); await front('body_muscle_procedural'); F.cheat('fat'); await front('body_fat_procedural'); pc.skin.setNear(true); }
  check('procedural body reshaped', !!(pc.model.mesh.skeleton._shapeMats && pc.model.mesh.skeleton._shapeMats.some((m) => m)), null);
  game.cameraRig.endCinematic(0);

  // ---- pause menu stats panel
  F.cheat('reset'); F.addBody('muscle', 30); F.addSkill('pistol', 600); F.addSkill('driving', 1000); F.learnStyle('boks');
  game.ui.menus.showPause(); await run(0.3);
  const btn = [...document.querySelectorAll('#menu-layer button')].find((b) => /İstatistikler/.test(b.textContent));
  check('pause menu has İstatistikler', !!btn, null);
  if (btn) btn.click();
  await run(0.4);
  const txt = document.getElementById('menu-layer').textContent;
  check('stats panel content', /Kas/.test(txt) && /Dayanıklılık/.test(txt) && /Tabanca/.test(txt) && /Usta/.test(txt) && /Boks/.test(txt), txt.slice(0, 200));
  await shot('stats_panel');
  game.ui.menus.hide(); await run(0.3);
  check('no errors', game.errors.length === 0, game.errors.map((e) => String(e.message || e)).slice(0, 5));
} catch (err) {
  R.fails.push('exception: ' + (err && err.stack || err));
  console.error(err);
}
R.errors = game.errors.map((e) => String((e && e.message) || e)).slice(0, 8);
window.__harnessResult = R;
window.__harnessDone = true;
