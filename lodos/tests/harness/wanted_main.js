// wanted: witness logic (cops at once, civilians phone in after a delay), crime timeline, pursuit → search → clear timings, lock / suppressed / maxLevel, music cue.
//   node tools/harness.mjs tests/harness/wanted_main.js --seconds 120
import { bootPolice, THREE, r2 } from './police_common.js';
import { SEARCH_TIME } from '../../src/gameplay/wanted.js';

const { game, R, check, road, finish } = await bootPolice();
const { player, wanted, police, combat, characters, npcs, audio, events } = game;
const adv = (s) => game.advance(s);
try {
  police.setEnabled(false);
  const at = road(0, 0);
  player.spawn({ x: at.x, z: at.z, yaw: at.yaw });
  adv(0.5);
  player.character.invulnerable = true;
  player.inventory.give('pistol', 400); player.inventory.select('pistol');
  const log = [];
  events.on('wanted:changed', (e) => log.push(`L${e.prev}>${e.level}`));
  events.on('wanted:state', (e) => log.push(e.state));
  const o = new THREE.Vector3(), d = new THREE.Vector3(0, 0.3, 1).normalize();
  const shoot = (n) => { let fired = 0; for (let i = 0; i < n; i++) { player.character.muzzle(o); o.y += 0.3; if (combat.fire(player.character, o, d, { inventory: player.inventory })) fired++; adv(0.5); } return fired; };
  const P = player.position;

  // a. no witnesses
  const f0 = shoot(6);
  check('shots fired', f0 >= 5, f0);
  check('no witness → no heat', wanted.level === 0 && wanted.heat === 0, [wanted.level, wanted.heat]);
  // b. civilian witness
  const civ = characters.create({ preset: 'civilian', seed: 3, team: 'civilian', position: [P.x + 14, 0, P.z + 6] });
  adv(0.3);
  shoot(1); R.n.heatCivShot = wanted.heat;
  check('civilian witness phones the police (delayed)', wanted.level === 0 && wanted.reports.length === 1, [wanted.level, wanted.reports.length]);
  adv(7);
  check('the call goes through → level 1', wanted.level === 1 && wanted.reports.length === 0 && audio.log.includes('wanted_up'), [wanted.level, wanted.heat]);
  check('state pursuit on first star', wanted.state === 'pursuit', wanted.state);
  for (let i = 0; i < 50 && wanted.state !== 'search'; i++) adv(0.1);
  check('nobody chasing → search', wanted.state === 'search', wanted.state);
  adv(SEARCH_TIME[1] - 1.6); const stillOn = wanted.level;
  adv(2.2);
  check('level 1 clears after its search time', stillOn === 1 && wanted.level === 0 && wanted.state === 'none' && audio.log.includes('wanted_clear'), [stillOn, wanted.level]);
  // c. cop witness doubles
  const cop = npcs.spawn({ preset: 'cop', team: 'police', position: [P.x - 18, 0, P.z + 8], weapon: 'pistol', behavior: 'idle' });
  cop.character.invulnerable = true;
  adv(0.3);
  characters.remove(civ);
  shoot(1);
  check('cop witness → star at once (double heat)', wanted.level === 1 && wanted.heat >= 10, [wanted.level, wanted.heat]);
  const h1 = wanted.heat; shoot(1);
  check('more shots near a cop add heat', wanted.heat === h1 + 8, [h1, wanted.heat]);
  adv(5);
  check('cop in sight keeps pursuit', wanted.state === 'pursuit' && wanted.seen, [wanted.state, wanted.seen]);
  // d. scripted rampage timeline (cop watching)
  const tl = [];
  const mark = (what) => tl.push(`${what}:${wanted.level}(${r2(wanted.heat)})`);
  wanted.clear(); adv(0.1); mark('start');
  const victims = [];
  for (let i = 0; i < 4; i++) victims.push(characters.create({ preset: 'civilian', seed: 10 + i, team: 'civilian', position: [P.x + 3 + i * 1.5, 0, P.z + 12] }));
  adv(0.3);
  events.emit('player:carjack', { vehicle: { kind: 'vehicle', team: 'civilian', position: P }, victim: victims[0] }); mark('carjack');
  shoot(2); mark('gunfire');
  victims[0].takeDamage(500, { source: player.character, type: 'bullet', weapon: 'pistol' }); adv(0.1); mark('murder1');
  victims[1].takeDamage(500, { source: player.character, type: 'bullet', weapon: 'pistol' }); adv(0.1); mark('murder2');
  events.emit('character:hitByVehicle', { character: victims[2], vehicle: { kind: 'vehicle', isPlayerVehicle: true }, speed: 9 }); mark('hitAndRun');
  events.emit('combat:hit', { owner: player.character, target: cop.character, damage: 10 }); mark('copAssault');
  const cop2 = npcs.spawn({ preset: 'cop', team: 'police', position: [P.x - 10, 0, P.z - 14], weapon: 'pistol', behavior: 'idle' });
  adv(0.2);
  cop2.character.takeDamage(500, { source: player.character, type: 'bullet', weapon: 'pistol' }); adv(0.1); mark('copKill');
  combat.explode(new THREE.Vector3(P.x + 60, 0, P.z + 60), { radius: 4, damage: 10, source: player.character });
  events.emit('combat:kill', { owner: player.character, victim: { kind: 'vehicle', team: 'civilian', position: P }, weapon: 'explosion' }); adv(0.1); mark('explosion');
  victims[3].takeDamage(500, { source: player.character, type: 'bullet', weapon: 'pistol' }); adv(0.1); mark('murder3');
  R.n.timeline = tl;
  const lv = tl.map((s) => +s.split(':')[1][0]);
  check('timeline is monotonic and reaches 4+', lv.every((v, i) => i === 0 || v >= lv[i - 1]) && lv[lv.length - 1] >= 4 && lv[1] >= 1, tl);
  // e. evade timings per level
  R.n.evade = {};
  for (const L of [1, 3, 5]) {
    player.teleport(at.x, 0, at.z, at.yaw); adv(0.3);
    wanted.setLevel(L); adv(4);
    const pursuing = wanted.state === 'pursuit' && wanted.level === L;
    const far = road(at.x + 520, at.z + 300);
    player.teleport(far.x, 0, far.z, 0);
    let tSearch = -1, tClear = -1, t = 0, prog = [];
    while (t < 80 && tClear < 0) {
      adv(0.1); t += 0.1;
      if (tSearch < 0 && wanted.state === 'search') tSearch = t;
      if (wanted.state === 'search' && prog.length < 3 && wanted.searchProgress > prog.length * 0.4) prog.push(r2(wanted.searchProgress));
      if (wanted.level === 0) tClear = t;
    }
    R.n.evade['L' + L] = { tSearch: r2(tSearch), tClear: r2(tClear), expected: SEARCH_TIME[L], prog };
    check(`evade L${L}: pursuit → search → clear`, pursuing && tSearch > 0 && tSearch < 3.2 && Math.abs(tClear - tSearch - SEARCH_TIME[L]) < 0.5, R.n.evade['L' + L]);
    check(`L${L} last known position stays behind`, Math.hypot(wanted.lastKnownPosition.x - at.x, wanted.lastKnownPosition.z - at.z) < 5, [wanted.lastKnownPosition.x, wanted.lastKnownPosition.z]);
  }
  // re-spotted during search
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.3);
  wanted.setLevel(2); adv(1);
  check('music chase while pursued at 2', audio.cue === 'chase', audio.cue);
  const far = road(at.x + 520, at.z + 300);
  player.teleport(far.x, 0, far.z, 0); adv(6);
  const s1 = wanted.state, cue1 = audio.cue;
  player.teleport(at.x, 0, at.z, at.yaw); adv(0.6);
  check('re-spotted → pursuit', s1 === 'search' && wanted.state === 'pursuit' && wanted.searchProgress === 0, [s1, wanted.state]);
  check('music tension in search, chase again', cue1 === 'tension' && audio.cue === 'chase', [cue1, audio.cue]);
  wanted.clear(); adv(0.1);
  check('music restored', audio.cue === 'calm', audio.cue);
  // f. lock / suppressed / maxLevel
  wanted.suppressed = true; shoot(3);
  check('suppressed ignores crimes', wanted.level === 0 && wanted.heat === 0, wanted.heat);
  wanted.suppressed = false;
  wanted.maxLevel = 2; wanted.add(500, 'test');
  check('maxLevel caps', wanted.level === 2, wanted.level);
  wanted.maxLevel = 5; wanted.setLevel(3); wanted.lock(true); wanted.add(500, 'test');
  check('lock ignores crimes', wanted.level === 3, wanted.level);
  player.teleport(far.x, 0, far.z, 0); adv(SEARCH_TIME[3] + 8);
  check('lock prevents cooling', wanted.level === 3 && wanted.state === 'search', [wanted.level, wanted.state]);
  wanted.lock(false); adv(SEARCH_TIME[3] + 1);
  check('unlock cools down', wanted.level === 0, wanted.level);
  wanted.setLevel(4); events.emit('flow:respawned', { kind: 'busted' });
  check('flow reset', wanted.level === 0 && wanted.state === 'none', wanted.level);
  R.n.log = log.join(' ').slice(0, 600);
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
finish();
