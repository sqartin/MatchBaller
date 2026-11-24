// npcs: guard time-to-kill by accuracy, hearing, 4 v 4 firefight, follow / goTo / patrol / vehicles, police rule, clear(tag).
//   node tools/harness.mjs tests/harness/npc_tests.js --seconds 300
import { bootAi, r2, THREE } from './ped_common.js';

const { game, R, check, look, shot, box, errs } = await bootAi({ player: undefined });
const { npcs, characters, vehicles, combat } = game;
const adv = (s) => game.advance(s);
const until = (fn, max, step = 0.1) => { let t = 0; while (t < max && !fn()) { adv(step); t += step; } return t; };
try {
  game.peds.setEnabled(false);
  const base = characters.list.length;
  const shots = new Map();
  game.events.on('combat:shot', (e) => shots.set(e.owner, (shots.get(e.owner) || 0) + 1));

  // ---- guard vs passive dummy at 18 m
  R.n.ttk = {};
  let shotDone = false;
  for (const [weapon, acc] of [['pistol', 0.3], ['pistol', 0.6], ['pistol', 0.9], ['smg', 0.6], ['rifle', 0.6], ['shotgun', 0.6]]) {
    const runs = [];
    for (let k = 0; k < 4; k++) {
      const dist = weapon === 'shotgun' ? 10 : 18;
      const g = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [0, 0, 0], yaw: 0, weapon, accuracy: acc, behavior: 'guard', hold: true, tag: 'ttk' });
      adv(0.5);
      const dummy = characters.create({ preset: 'civilian', team: 'ally', position: [k - 1.5, 0, dist], yaw: Math.PI });
      let notice = -1;
      const t = until(() => { if (notice < 0 && g.target === dummy) notice = 0; if (notice >= 0 && !g.target && dummy.alive) notice = -2; return !dummy.alive; }, 40, 1 / 30);
      const tn = g.stats.shots;
      if (!shotDone && weapon === 'pistol' && acc === 0.6) { shotDone = true; }
      runs.push({ t: r2(t), shots: tn, hits: g.stats.hits, dead: !dummy.alive });
      characters.remove(dummy); npcs.clear('ttk'); adv(0.3);
    }
    const dead = runs.filter((r) => r.dead);
    const S = runs.reduce((a, r) => a + r.shots, 0), H = runs.reduce((a, r) => a + r.hits, 0);
    R.n.ttk[`${weapon}@${acc}`] = { killed: dead.length + '/4', avgTime: r2(dead.reduce((a, r) => a + r.t, 0) / Math.max(1, dead.length)), maxTime: Math.max(...runs.map((r) => r.t)), shots: S, hitRate: r2(H / Math.max(1, S)) };
    check(`guard kills dummy (${weapon} @${acc})`, dead.length === 4 && Math.max(...runs.map((r) => r.t)) < 25, runs);
  }
  const hr = (k) => R.n.ttk[k].hitRate;
  check('hit rate grows with accuracy', hr('pistol@0.3') < hr('pistol@0.6') && hr('pistol@0.6') < hr('pistol@0.9') && hr('pistol@0.3') > 0.08 && hr('pistol@0.9') > 0.6, [hr('pistol@0.3'), hr('pistol@0.6'), hr('pistol@0.9')]);

  // ---- awareness: behind the back = unseen until a shot is heard; close = noticed
  {
    const g = npcs.spawn({ preset: 'gang_b', team: 'gang', position: [0, 0, 0], yaw: 0, weapon: 'pistol', accuracy: 0.6, behavior: 'guard', tag: 'aw' });
    const a = npcs.spawn({ preset: 'riza', team: 'ally', position: [0, 0, -24], yaw: 0, weapon: 'pistol', accuracy: 0.5, behavior: 'idle', tag: 'aw' });
    a.character.health = a.character.maxHealth = 1000;
    adv(4);
    check('guard does not see behind its back', !g.target, 0);
    combat.fire(a.character, new THREE.Vector3(0, 1.5, -24), new THREE.Vector3(0, 1, 0), { inventory: a.inventory });
    const t = until(() => g.target === a.character, 3, 1 / 30);
    R.n.hearReact = r2(t);
    check('guard hears the shot and engages', g.target === a.character, t);
    adv(1.5);
    check('idle armed npc fights back when wounded', a.character.health < 1000 ? a.target === g.character || !g.alive : true, [a.character.health, a.behavior]);
    npcs.clear('aw'); adv(0.2);
    const g2 = npcs.spawn({ preset: 'gang_b', team: 'gang', position: [0, 0, 0], yaw: 0, weapon: 'pistol', behavior: 'guard', tag: 'aw' });
    const d = characters.create({ preset: 'civilian', team: 'ally', position: [0, 0, -6] });
    const t2 = until(() => g2.target === d, 3, 1 / 30);
    check('guard notices somebody close behind', g2.target === d, t2);
    characters.remove(d); npcs.clear('aw'); adv(0.2);
    // police rule: not hostile to the player side without a wanted level (wanted is a stub here)
    const cop = npcs.spawn({ preset: 'cop', team: 'police', position: [30, 0, 0], yaw: 0, weapon: 'pistol', behavior: 'guard', tag: 'aw' });
    const pl = characters.create({ preset: 'player', team: 'player', kind: 'player', position: [30, 0, 8] });
    adv(4);
    check('police ignore the player while not wanted', !cop.target && pl.health === pl.maxHealth && cop.character.kind === 'cop', [pl.health]);
    characters.remove(pl); npcs.clear('aw'); adv(0.2);
  }

  // ---- 4 v 4
  {
    box(-4, 0.6, 14, 1.2, 0.6, 0.4); box(5, 0.6, 16, 1.2, 0.6, 0.4); box(0, 1.2, 15, 0.5, 1.2, 2.5);
    const W = ['pistol', 'smg', 'shotgun', 'rifle'];
    const gang = [], ally = [];
    for (let i = 0; i < 4; i++) {
      gang.push(npcs.spawn({ preset: i % 2 ? 'gang_a' : 'gang_b', team: 'gang', position: [i * 3 - 4.5, 0, 0], yaw: 0, weapon: W[i], accuracy: 0.5, behavior: 'guard', tag: 'fight' }));
      ally.push(npcs.spawn({ preset: i % 2 ? 'worker' : 'selin', team: 'ally', position: [i * 3 - 4.5, 0, 32], yaw: Math.PI, weapon: W[3 - i], accuracy: 0.5, behavior: 'guard', tag: 'fight' }));
    }
    let deaths = 0; gang.concat(ally).forEach((n) => { n.onDeath = () => { deaths++; }; });
    adv(1.2); look([-16, 9, 4], [0, 1, 17]); await shot('fight_start');
    adv(1.5); await shot('fight_mid');
    const alive = (l) => l.filter((n) => n.alive).length;
    const t = 2.7 + until(() => alive(gang) === 0 || alive(ally) === 0, 90, 0.1);
    await shot('fight_end');
    R.n.firefight = { seconds: r2(t), gangAlive: alive(gang), allyAlive: alive(ally), deaths, raysPeak: combat.stats.raysPeak };
    check('4 v 4 resolves', (alive(gang) === 0 || alive(ally) === 0) && deaths === 8 - alive(gang) - alive(ally), R.n.firefight);
    adv(3);
    const winners = gang.concat(ally).filter((n) => n.alive);
    check('winners stand down', winners.every((n) => !n.target && n.character.state !== 'aim'), winners.map((n) => n.character.state));
    npcs.clear('fight'); adv(0.2);
  }

  // ---- follow
  {
    const boss = characters.create({ preset: 'baron', team: 'ally', position: [60, 0, 0] });
    const f = npcs.spawn({ preset: 'selin', team: 'ally', position: [56, 0, -2], weapon: 'pistol', accuracy: 0.7, behavior: 'idle', tag: 'f' });
    f.follow(boss, 3);
    let maxD = 0;
    boss.move(1, 0, 5.2);
    for (let i = 0; i < 80; i++) { adv(0.1); if (i === 40) boss.move(0, 1, 1.6); maxD = Math.max(maxD, f.position.distanceTo(boss.position)); }
    boss.move(0, 0, 0); adv(3);
    const dEnd = f.position.distanceTo(boss.position);
    R.n.follow = { maxDist: r2(maxD), endDist: r2(dEnd), state: f.character.state };
    check('follow keeps up', maxD < 9 && dEnd < 4.6 && dEnd > 1 && f.character.speed < 0.3, R.n.follow);
    // a gangster wounds the principal → the bodyguard engages
    const thug = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [boss.position.x + 14, 0, boss.position.z + 14], weapon: 'pistol', accuracy: 0.2, behavior: 'idle', tag: 'f' });
    thug.character.health = thug.character.maxHealth = 60;
    adv(1);
    check('bodyguard calm near an idle gangster', !f.target, 0);
    boss.takeDamage(5, { source: thug.character, type: 'bullet' });
    const t = until(() => !thug.alive, 20, 0.1);
    R.n.bodyguardKill = r2(t);
    check('bodyguard kills the attacker of its principal', !thug.alive, [t, f.behavior, f.tactic, !!f.target, f.los, f.stats, f.cover.on, f.hiding, f.position.toArray().map(r2), boss.position.toArray().map(r2), thug.position.toArray().map(r2), thug.behavior, !!thug.target, f.inventory.isReloading]);
    // ride along
    const car = vehicles.spawn('muscle', { position: [boss.position.x + 4, 0.5, boss.position.z], yaw: 0 });
    adv(1); boss.enterVehicle(car, 0);
    const t2 = until(() => f.character.vehicle === car, 12, 0.1);
    check('follower rides along as passenger', f.character.vehicle === car && f.character.seat > 0, [t2, f.character.seat]);
    boss.exitVehicle('left');
    const t3 = until(() => !f.character.vehicle, 4, 0.1);
    check('follower gets out with the principal', !f.character.vehicle, t3);
    R.n.ride = { enter: r2(t2), exit: r2(t3) };
    characters.remove(boss); npcs.clear('f'); vehicles.despawn(car); adv(0.2);
  }

  // ---- goTo around a wall, patrol, enterVehicle / exitVehicle
  {
    box(100, 1.2, 10, 5, 1.2, 0.4);
    const n = npcs.spawn({ preset: 'worker', team: 'civilian', position: [100, 0, 0], behavior: 'idle', tag: 'nav' });
    let arrived = 0;
    n.goTo({ x: 100, z: 20 }, { run: true, onArrive: (x) => { arrived = x === n ? 1 : -1; } });
    check('busy while travelling', n.busy, 0);
    const t = until(() => arrived !== 0, 20, 0.1);
    R.n.goTo = { seconds: r2(t), end: [r2(n.position.x), r2(n.position.z)] };
    check('goTo arrives around the wall and calls onArrive', arrived === 1 && Math.hypot(n.position.x - 100, n.position.z - 20) < 1.5 && !n.busy && n.behavior === 'idle', R.n.goTo);
    // long trip uses the walk graph
    const wn = game.world.nav.walkNodes; const A = wn[10], B = game.world.nav.walkPath(A, wn[10 + 0]).length ? wn[game.world.nav.walkNeighbors(game.world.nav.walkNeighbors(10)[0])[0]] : wn[11];
    const far = npcs.spawn({ preset: 'tourist', team: 'civilian', position: [A.x, 0, A.z], tag: 'nav' });
    let trip = 0; const goal = { x: B.x, z: B.z }; const L = Math.hypot(B.x - A.x, B.z - A.z);
    far.goTo(goal, { run: true, onArrive: () => { trip = 1; } });
    const tt = until(() => trip === 1, L / 4 + 25, 0.2);
    R.n.longTrip = { metres: r2(L), seconds: r2(tt), arrived: trip };
    check('long goTo arrives', trip === 1, R.n.longTrip);

    const pts = [[120, 0], [128, 0], [124, 7]]; const seen = [0, 0, 0];
    const p = npcs.spawn({ preset: 'cop', team: 'police', position: [118, 0, 0], weapon: 'pistol', behavior: 'patrol', points: pts.map(([x, z]) => ({ x, z })), tag: 'nav' });
    for (let i = 0; i < 500; i++) { adv(0.1); pts.forEach(([x, z], j) => { if (Math.hypot(p.position.x - x, p.position.z - z) < 1) seen[j]++; }); }
    R.n.patrol = seen;
    check('patrol visits every point repeatedly', seen.every((s) => s > 12), seen);

    p.remove();
    const car = vehicles.spawn('muscle', { position: [140, 0.5, 0], yaw: 0 });
    adv(1);
    const d = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [131, 0, 6], weapon: 'smg', tag: 'nav' });
    check('enterVehicle accepted', d.enterVehicle(car, 0) === true, 0);
    const te = until(() => d.character.vehicle === car, 12, 0.1);
    check('npc walks to the door and takes the driver seat', d.character.vehicle === car && car.driver === d.character && d.character.state === 'drive', [te, d.character.state]);
    look([146, 3, 6], [140, 1, 0]); await shot('in_car');
    check('exitVehicle', d.exitVehicle() === true && !d.character.vehicle, 0);
    adv(1.5);
    R.n.vehicle = { enterSeconds: r2(te), afterExit: d.character.state };
    check('on foot after exit', ['idle', 'walk'].includes(d.character.state), d.character.state);
    vehicles.despawn(car);
  }

  // ---- flee / cower / remove / clear(tag)
  {
    const a = npcs.spawn({ preset: 'civilian', team: 'civilian', position: [200, 0, 0], behavior: 'cower', tag: 'x' });
    const b = npcs.spawn({ preset: 'tourist', team: 'civilian', position: [203, 0, 0], behavior: 'idle', tag: 'x' });
    const c = npcs.spawn({ preset: 'gang_a', team: 'gang', position: [206, 0, 0], weapon: 'rifle', tag: 'y' });
    b.setBehavior('flee', { from: { x: 203, z: -5 } });
    adv(3);
    check('cower pose + flee runs away', a.character.state === 'pose' && b.position.z > 8, [a.character.state, b.position.z]);
    let died = 0; c.onDeath = () => died++;
    c.character.kill(); adv(0.5);
    check('onDeath once, alive false', died === 1 && !c.alive, died);
    npcs.clear('x');
    check('clear(tag) only removes that tag', npcs.list.every((n) => n.tag !== 'x') && npcs.list.includes(c), npcs.list.map((n) => n.tag));
    npcs.clear();
    adv(0.5);
    check('clear() cleans everything', npcs.list.length === 0 && characters.list.length === base, [npcs.list.length, characters.list.length, base]);
  }
  R.n.thinkMs = r2(npcs.stats.thinkMs);
  check('no system errors', game.errors.length === 0, errs());
} catch (err) { R.fails.push('EXCEPTION ' + (err && err.stack || err)); }
window.__harnessResult = R; window.__harnessDone = true;
