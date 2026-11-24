// Wave 3 police / wanted checks (logic, tiny data-only world):
//   A ambient patrol witnesses a crime → star at once · B civilian phone report (delayed, cancelled when the caller dies)
//   C time-based escalation 1→4 · D level 5 spawns heli + tank, heli follows + shoots, tank fires shells
//   E shooting the heli down · F evade → clear, everything leaves · G 3-minute soak at 5 stars (no errors / growth)
//   node tools/harness.mjs tests/harness/police_w3.js --seconds 900
import { bootPolice, THREE, r2 } from './police_common.js';
import { createFx } from '../../src/fx/particles.js';

const { game, R, check, shot, road, finish } = await bootPolice({ fx: createFx });
const { player, wanted, police, events, vehicles, characters, npcs, combat, physics } = game;
const adv = (s) => game.advance(s);
const P = () => player.position;
const census = () => ({ units: police.units.length, kinds: police.units.map((u) => u.kind + ':' + u.mode).join(','), vehicles: vehicles.list.length, chars: characters.list.length, npcs: npcs.list.length, bodies: physics.world.bodies.length, scene: game.scene.children.length });
const log = [];
events.on('wanted:changed', (e) => log.push(`${r2(game.time.elapsed)} L${e.prev}>${e.level}`));
const crimes = []; events.on('wanted:crime', (e) => crimes.push({ reason: e.reason, who: e.witnessed, t: r2(game.time.elapsed) }));
const reports = []; events.on('wanted:report', (e) => reports.push({ state: e.state, kind: e.kind, t: r2(game.time.elapsed) }));
const o = new THREE.Vector3(), dir = new THREE.Vector3();
function shootAt(x, y, z) {
  player.character.muzzle(o);
  dir.set(x - o.x, y - o.y, z - o.z).normalize();
  return combat.fire(player.character, o, dir, { inventory: player.inventory });
}
function shootAir() { player.character.muzzle(o); o.y += 0.3; dir.set(0.2, 1, 0.3).normalize(); return combat.fire(player.character, o, dir, { inventory: player.inventory }); }
let wasted = 0, busted = 0;
events.on('player:wasted', () => wasted++); events.on('player:busted', () => busted++);

try {
  const at = road(0, 0);
  player.spawn({ x: at.x, z: at.z, yaw: at.yaw });
  adv(1);
  player.inventory.give('rifle', 2000); player.inventory.select('rifle');
  R.n.swatPreset = police.swatPreset;

  // ---------------------------------------------------------------- A. ambient patrol witnesses gunfire
  let t = 0, patrol = null;
  while (t < 120 && !patrol) { adv(0.5); t += 0.5; patrol = police.units.find((u) => u.mode === 'ambient' && !u.vehicle && u.officers.length >= 2 && u.pending === 0); }
  R.n.ambient = { t, ...census(), stats: { ...police.stats } };
  check('A: ambient foot patrol spawns at level 0', !!patrol, R.n.ambient);
  if (patrol) {
    adv(4);
    const cp = patrol.officers[0].character.position;
    R.n.patrolMoved = r2(Math.hypot(cp.x - patrol.position.x, cp.z - patrol.position.z));
    // walk the player up to 25 m from the patrol, in the open
    const a = Math.atan2(P().x - cp.x, P().z - cp.z);
    player.teleport(cp.x + Math.sin(a) * 25, 0, cp.z + Math.cos(a) * 25, a + Math.PI); adv(0.4);
    await shot('A_patrol');
    const L0 = wanted.level;
    shootAir(); adv(0.05);
    R.n.A = { before: L0, after: wanted.level, state: wanted.state, crimes: crimes.slice(-2), squad: patrol.officers.length, swat: patrol.swat };
    check('A: cop sees the crime → star at once', L0 === 0 && wanted.level >= 1 && crimes.length && crimes[crimes.length - 1].who === 'cop', R.n.A);
    adv(1);
    check('A: patrol joins the pursuit', patrol.mode !== 'ambient', patrol.mode);
  }
  // reset
  police.clear(); wanted.reset(); adv(0.5);
  police.ambient = false;

  // ---------------------------------------------------------------- B. civilian phone call
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.3);
  const civ = characters.create({ preset: 'civilian', seed: 5, team: 'civilian', position: [P().x + 12, 0, P().z + 6] });
  adv(0.3);
  shootAir(); adv(0.1);
  const lvlAtShot = wanted.level, calling = reports.filter((r) => r.state === 'calling').length;
  adv(7.5);
  R.n.B = { lvlAtShot, calling, after: wanted.level, reports: reports.slice(), lastKnown: [r2(wanted.lastKnownPosition.x), r2(wanted.lastKnownPosition.z)] };
  check('B: civilian report is delayed, then gives a star', lvlAtShot === 0 && calling === 1 && wanted.level >= 1 && reports.some((r) => r.state === 'reported'), R.n.B);
  wanted.reset(); adv(0.3);
  // B2: kill the caller before the call goes through
  shootAir(); adv(0.1);
  const callingNow = wanted.reports.length;
  civ.takeDamage(500, { source: player.character, type: 'bullet', weapon: 'rifle' }); adv(0.2);
  adv(8);
  R.n.B2 = { callingNow, level: wanted.level, last: reports.slice(-2) };
  check('B: silencing the witness cancels the call', callingNow === 1 && wanted.level <= 1 && reports.some((r) => r.state === 'cancelled'), R.n.B2);
  // (murder is witnessed by nobody else → no star; level ≤ 1 tolerates the murder's own report path)
  characters.remove(civ);
  wanted.reset(); police.clear(); adv(0.5);

  // ---------------------------------------------------------------- C. escalation timeline (pursuit kept alive)
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.3);
  player.character.invulnerable = true;
  const realArrest = player.arrest; player.arrest = () => {};
  const tl = [];
  const offEsc = events.on('wanted:changed', (e) => tl.push({ t: r2(game.time.elapsed - t0), level: e.level }));
  const t0 = game.time.elapsed;
  wanted.setLevel(1);
  let maxCars = 0, sawSwat = 0, sawBlock = 0;
  for (let i = 0; i < 300 * 2; i++) {
    adv(0.5);
    if (wanted.state !== 'pursuit' || (i % 4 === 0)) wanted.reportSighting();
    maxCars = Math.max(maxCars, police.carCount);
    if (police.units.some((u) => u.vehicle && u.vehicle.type === 'swat')) sawSwat++;
    if (police.units.some((u) => u.mode === 'block')) sawBlock++;
    if (wanted.level === 0) break;
  }
  offEsc();
  R.n.C = { timeline: tl, level: wanted.level, maxCars, sawSwat, sawBlock, ...census(), stats: { ...police.stats } };
  const at2 = tl.find((x) => x.level === 2), at3 = tl.find((x) => x.level === 3), at4 = tl.find((x) => x.level === 4);
  check('C: escalation 1→2→3→4 over time, never 5', at2 && at3 && at4 && at2.t >= 55 && at2.t <= 95 && at4.t <= 240 && wanted.level === 4 && !tl.some((x) => x.level === 5), R.n.C);
  check('C: swat van appears at 3+', police.stats.swatVans > 0, police.stats);

  // ---------------------------------------------------------------- D. level 5: heli + tank
  wanted.setLevel(5); wanted.lock(true);
  const dmgBy = { heli: 0, explosion: 0, other: 0 };
  const offDmg = events.on('combat:hit', (e) => {
    if (e.target !== player.character && e.target !== player) return;
    const src = e.owner;
    if (src && src.name === 'Helikopter Nişancısı') dmgBy.heli++; else if (e.weapon === 'explosion') dmgBy.explosion++; else dmgBy.other++;
  });
  player.character.invulnerable = true;
  let heliT = -1, tankT = -1, heliNear = 0, samples = 0, minHeliAlt = 999, maxHeliAlt = 0;
  for (let i = 0; i < 120; i++) {
    adv(0.5);
    if (wanted.state !== 'pursuit') wanted.reportSighting();
    const h = police.heli, tk = police.tank;
    if (h && heliT < 0) heliT = i * 0.5;
    if (tk && tankT < 0) tankT = i * 0.5;
    if (h && h.heli.state === 'fly' && i * 0.5 - heliT > 15) {
      samples++;
      const d = Math.hypot(h.heli.position.x - P().x, h.heli.position.z - P().z);
      if (d < 55) heliNear++;
      const alt = h.heli.position.y; minHeliAlt = Math.min(minHeliAlt, alt); maxHeliAlt = Math.max(maxHeliAlt, alt);
    }
    if (i === 70) await shot('D_level5');
  }
  const h = police.heli, tk = police.tank;
  R.n.D = {
    heliT, tankT, heliNearShare: r2(heliNear / Math.max(1, samples)), alt: [r2(minHeliAlt), r2(maxHeliAlt)], heliStats: h && h.heli.stats,
    tankShots: tk && tk.rig && tk.rig.stats, tankHealth: tk && tk.vehicle && r2(tk.vehicle.health), dmgBy, ...census(), caps: police.caps, carCount: police.carCount,
  };
  check('D: heli + tank spawn at level 5', heliT >= 0 && tankT >= 0, R.n.D);
  check('D: heli follows the player at 25–60 m', samples > 10 && heliNear / samples > 0.7 && minHeliAlt >= 24 && maxHeliAlt <= 62, R.n.D);
  check('D: heli gunner shoots and hits', h && h.heli.stats.shots > 5 && dmgBy.heli > 0, R.n.D);
  R.n.D.wasted = wasted; R.n.D.busted = busted;
  check('D: tank fires shells', tk && tk.rig && tk.rig.stats.shots >= 2, R.n.D);
  check('D: caps hold (heli + tank count)', police.carCount <= police.caps.cars + 1, R.n.D);
  // friendly fire: no cop killed by police
  const deadCops = npcs.list.filter((n) => n.team === 'police' && n.alive === false).length;
  R.n.deadCops = deadCops;
  check('D: no friendly-fire kills', deadCops === 0, deadCops);
  offDmg();

  // ---------------------------------------------------------------- E. shoot the heli down
  player.character.invulnerable = true;
  let downEv = null; events.on('police:heliDown', (e) => { downEv = { byPlayer: e.byPlayer }; });
  const hu = police.heli;
  let fired = 0, state = '', crashedAt = -1;
  if (hu) {
    const hh = hu.heli;
    for (let i = 0; i < 600 && hh.state === 'fly'; i++) {
      player.inventory.ammo('rifle').mag = 30;
      if (shootAt(hh.position.x, hh.position.y, hh.position.z)) fired++;
      adv(1 / 60 * 8);
    }
    state = hh.state;
    for (let i = 0; i < 200 && hh.state === 'down'; i++) adv(0.1);
    crashedAt = hh.state;
    await shot('E_heliWreck');
  }
  R.n.E = { fired, stateAfterShots: state, after: crashedAt, downEv, level: wanted.level, heliHealth: hu && r2(hu.heli.health) };
  check('E: heli shot down → crash → wreck', state === 'down' && (crashedAt === 'wreck' || crashedAt === 'done') && downEv && downEv.byPlayer, R.n.E);

  // ---------------------------------------------------------------- F. evade → clear
  wanted.lock(false);
  const far = road(P().x + 900, P().z + 900);
  player.teleport(far.x, 0, far.z, 0);
  let clearT = -1;
  for (let i = 0; i < 240; i++) { adv(0.5); if (wanted.level === 0 && clearT < 0) { clearT = i * 0.5; } if (clearT >= 0 && i * 0.5 > clearT + 40) break; }
  R.n.F = { clearT, level: wanted.level, ...census() };
  check('F: evading clears the level', clearT > 0 && wanted.level === 0, R.n.F);
  check('F: units stand down', police.units.filter((u) => u.mode !== 'leave' && u.mode !== 'ambient').length === 0, R.n.F);

  // ---------------------------------------------------------------- G. soak at 5 stars
  police.clear(); adv(1);
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.5);
  player.character.invulnerable = true;
  wanted.setLevel(5); wanted.lock(true);
  const base = census(), soak = [];
  let ms = 0;
  for (let i = 0; i < 360; i++) {
    const t1 = performance.now();
    adv(0.5);
    ms += performance.now() - t1;
    if (wanted.state !== 'pursuit') wanted.reportSighting();
    if (i % 40 === 20) { const r = road(P().x + (i % 80 ? 120 : -120), P().z + (i % 80 ? 60 : -60)); player.teleport(r.x, 0, r.z, r.yaw); }
    if (i % 60 === 59) soak.push(census());
  }
  const end = census();
  R.n.G = { base, end, soak, avgMsPerSimSec: r2(ms / 180), errors: game.errors.length, stats: { ...police.stats } };
  check('G: soak no errors', game.errors.length === 0, game.errors.slice(0, 3));
  check('G: soak bounded', end.vehicles <= 14 && end.npcs <= 20 && end.bodies < base.bodies + 40 && end.scene < base.scene + 60, R.n.G);
  wanted.lock(false); wanted.clear();
  player.arrest = realArrest;
  police.clear(); adv(1);
  R.n.afterClear = census();
} catch (e) { R.fails.push(String(e && e.stack || e)); }
R.log = log.slice(-30);
finish();
