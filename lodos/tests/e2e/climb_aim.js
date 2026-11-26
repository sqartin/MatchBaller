// e2e (built game, touch): climbing out of the sea + aim-assist head lock.
//   node tools/e2e.mjs tests/e2e/climb_aim.js --name climb_aim --mobile --quality potato --timeout 400
// 1. swim facing the European quay wall without moving → "Tırman" caption on the jump button; tap jump → mantle
//    out (frames during the climb); 2. swim into the quay → automatic climb; 3. pistol drawn, aim toggle → the view
//    eases onto the head of a gang member, first shot = head shot, the lock moves on to the next target after a kill.
await sleep(1200);
const r = {};
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(3000);
// skip the opening cutscene (Enter = skip) until the game is in play with player control
for (let i = 0; i < 60 && (game.mode !== 'play' || (game.missions && game.missions.active && game.cutscene && game.cutscene.active)); i++) { await key('Enter', 'down'); await sleep(60); await key('Enter', 'up'); await sleep(500); }
if (game.missions && game.missions.active && game.missions.abort) game.missions.abort();
await sleep(1500);
r.mode = game.mode;
for (const k of ['peds', 'traffic', 'police']) if (game[k] && game[k].setEnabled) game[k].setEnabled(false);
if (game.wanted) game.wanted.suppressed = true;
if (game.sky && game.sky.setTime) { game.sky.setTime(12); if (game.sky.setTimePaused) game.sky.setTimePaused(true); }
const pl = game.player, ch = () => pl.character, CS = game.characters;
const tapBtn = async (id) => { const b = game.input.touch && game.input.touch.rect(id); if (!b) return false; await touch([{ id: 7, x: b.cx, y: b.cy }], 'start'); await sleep(120); await touch([], 'end'); return true; };
// ---- quay edge near z = -200: march east from the promenade to deep water
const z = -200; let ex = -230;
pl.teleport(-228, game.world.heightAt(-228, z) + 0.05, z, -Math.PI / 2); game.cameraRig.snap(true);
await sleep(5000);                                                  // colliders stream in around the player
while (ex < -150 && CS.waterColumn(ex, z) < 1.5) ex += 0.25;
{ const T = window.THREE || null; const a = { x: ex + 6, y: CS.seaLevel - 0.1, z }, b = { x: ex - 8, y: CS.seaLevel - 0.1, z };
  const h = game.physics.raycast(a, b, { mask: 1 }); if (h) ex = h.point.x; }
r.edgeX = ex;
await touch([{ id: 3, x: 420, y: 60 }], 'start'); await sleep(80); await touch([], 'end');   // touch scheme (after the Enter skips)
pl.teleport(ex + 0.8, CS.seaLevel - 1.3, z, -Math.PI / 2);       // facing the wall (west)
game.cameraRig.snap(true); game.cameraRig.yaw = -Math.PI / 2;
await sleep(2500);
const cap = () => { const c = document.querySelector('#tc-jump .tc-cap') || [...document.querySelectorAll('#touch-layer .tc-cap')].find((e) => e.classList.contains('vis') && /tırman/i.test(e.textContent)); return c ? { text: c.textContent, vis: c.classList.contains('vis') } : null; };
for (let i = 0; i < 15 && !(ch().climbHint > 0); i++) await sleep(200);   // first edge scan after the teleport
r.prompt = { hint: +(ch().climbHint || 0).toFixed(2), input: game.input.getPrompt('jump'), cap: cap(), swimming: ch().swimming };
assert(ch().swimming && game.input.getPrompt('jump') === 'Tırman', 'Tırman prompt while facing the quay');
await shot('1_prompt');
await tapBtn('jump');
let saw = false;
for (let i = 0; i < 12; i++) { await sleep(150); if (ch().climbing) { saw = true; await shot('2_climb_' + i); } if (saw && !ch().climbing) break; }
await sleep(1500);
r.climb1 = { saw, y: +pl.position.y.toFixed(2), swimming: ch().swimming, state: ch().state };
assert(saw && !ch().swimming && pl.position.y > -0.2, 'jump climbed out onto the quay');
await shot('3_on_quay');
// ---- swim into the wall: automatic climb
pl.teleport(ex + 4, CS.seaLevel - 1.3, z + 20, -Math.PI / 2); game.cameraRig.snap(true); game.cameraRig.yaw = -Math.PI / 2;
await sleep(1500);
await key('KeyW', 'down');
let auto = false;
for (let i = 0; i < 40; i++) { await sleep(200); if (ch().climbing) auto = true; if (auto && !ch().swimming && !ch().climbing) break; }
await key('KeyW', 'up');
await touch([{ id: 3, x: 420, y: 60 }], 'start'); await sleep(80); await touch([], 'end');   // back to the touch scheme
await sleep(1000);
r.climb2 = { auto, y: +pl.position.y.toFixed(2) };
assert(auto && pl.position.y > -0.2, 'swimming into the quay climbs out automatically');
// ---- aim assist on land (touch)
const base = pl.position.clone(), yaw = game.cameraRig.yaw;
const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
const at = (d, s) => [base.x + fx * d + rx * s, base.y, base.z + fz * d + rz * s];
const mk = (pos, team, preset) => { const c = CS.create({ preset, seed: (pos[0] * 13) | 0, kind: 'npc', team, position: pos }); c.face(Math.atan2(base.x - pos[0], base.z - pos[2])); return c; };
// stay on the quay: targets inland (the camera looks west after the climb)
const g1 = mk(at(14, 3), 'gang', 'gang_a'), g2 = mk(at(18, -4), 'gang', 'gang_b'), civ = mk(at(9, 6), 'civilian', 'civilian');
pl.inventory.give('pistol', 120); pl.inventory.select('pistol');
await sleep(1200);
const hits = []; const off = game.events.on('combat:hit', (e) => { if (e.owner === ch()) hits.push({ t: e.target === g1 ? 'g1' : e.target === g2 ? 'g2' : 'other', head: !!e.headshot }); });
await tapBtn('aim');
await sleep(900);
const lk = () => pl.lockTarget === g1 ? 'g1' : pl.lockTarget === g2 ? 'g2' : pl.lockTarget === civ ? 'civ' : String(pl.lockTarget && pl.lockTarget.name);
r.lock = { lock: lk(), hard: !!document.querySelector('#player-lock.hard') };
await shot('4_lock');
assert(r.lock.lock === 'g1' || r.lock.lock === 'g2', 'a gang member is locked (not the civilian)');
const first = pl.lockTarget;
await tapBtn('fire');
for (let i = 0; i < 10 && !hits.length; i++) await sleep(200);
if (!hits.length) { await tapBtn('fire'); for (let i = 0; i < 10 && !hits.length; i++) await sleep(200); }
r.first = hits.slice(0, 1);
assert(hits.length > 0 && hits[0].head, 'first shot is a head shot');
for (let i = 0; i < 10 && first && first.alive; i++) { await tapBtn('fire'); await sleep(350); }
await sleep(600);
r.after = { firstAlive: first && first.alive, lock: lk() };
assert(first && !first.alive && pl.lockTarget && pl.lockTarget !== first && pl.lockTarget.alive, 'lock moved to the next target after the kill');
await sleep(500);
await shot('5_next_lock');
off();
r.fps = game.stats.fps;
r.errors = game.errors.map((e) => e.system + '.' + e.hook + ':' + e.message).slice(0, 8);
assert(r.errors.length === 0, 'no game errors');
return r;
