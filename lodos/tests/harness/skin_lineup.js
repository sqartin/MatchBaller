// Realistic skins (characterSkins.js): every preset + civilians standing / walking, close-ups, LOD switch, perf numbers.
//   node tools/harness.mjs tests/harness/skin_lineup.js --seconds 240 [--quality potato]
import { bootChars, THREE, WALK, RUN } from './char_common.js';

const { game, look, shot } = await bootChars();
const chars = game.characters;
const R = { errors: [], skins: {}, stats: null };
await chars.skins.ready;
R.available = chars.skins.available;
const presets = ['player', 'riza', 'selin', 'baron', 'komiser', 'cop', 'swat', 'soldier', 'gang_a', 'gang_b', 'worker', 'tourist'];
const list = [];
presets.forEach((p, i) => list.push(chars.create({ preset: p, seed: 11 + i, kind: p === 'player' ? 'player' : 'npc', position: [(i - 5.5) * 1.1, 0, 0], yaw: 0, physics: false })));
const civ = [];
for (let i = 0; i < 12; i++) civ.push(chars.create({ preset: 'civilian', seed: 100 + i * 13, kind: 'ped', position: [(i - 5.5) * 1.1, 0, -12], yaw: 0, physics: false }));
const wait = async (ms) => { const t = performance.now(); while (performance.now() - t < ms) { game.advance(1 / 30); await new Promise((r) => setTimeout(r, 30)); } };
for (let i = 0; i < 200 && [...list, ...civ].some((c) => !c.skin); i++) await wait(100);
for (const c of [...list, ...civ]) R.skins[c.preset + ':' + c.id] = c.skin ? c.skin.spec.body + '/' + c.skin.spec.head : null;
game.advance(0.5);
look([0, 1.0, 9], [0, 0.9, 0], 40); await shot('lineup_front');
look([-3.3, 1.05, 4.2], [-3.3, 0.95, 0], 34); await shot('lineup_front_a');
look([3.3, 1.05, 4.2], [3.3, 0.95, 0], 34); await shot('lineup_front_b');
look([0, 1.0, -3], [0, 0.9, -12], 40); await shot('civilians');
look([-6.05, 1.62, 1.0], [-6.05, 1.55, 0], 34); await shot('player_face');
look([-6.05, 1.1, 2.6], [-6.05, 0.95, 0], 34); await shot('player_full');
// walking / running peds
list.forEach((c, i) => { c.teleport((i - 5.5) * 1.6, 0, 20, 0); });
const walkers = list.slice(0, 6), runners = list.slice(6);
look([-30, 20, 40], [0, 0, 30], 70);
for (let k = 0; k < 60; k++) { for (const c of walkers) c.move(0, 1, WALK); for (const c of runners) c.move(0, 1, RUN); game.advance(1 / 30); }
const zc = list[0].position.z;
look([-9, 1.2, zc + 2.5], [-4, 0.95, zc], 40); game.advance(1 / 30); await shot('walk_side');
{ const r = runners[2].position; look([r.x - 4, 1.2, r.z + 1], [r.x, 0.95, r.z], 40); game.advance(1 / 30); await shot('run_side'); }
for (let k = 0; k < 9; k++) { for (const c of walkers) c.move(0, 1, WALK); for (const c of runners) c.move(0, 1, RUN); game.advance(1 / 30); }
look([0, 1.2, list[0].position.z + 7], [0, 0.95, list[0].position.z], 40); game.advance(1 / 30); await shot('walk_front');
// aim + weapon-less poses
const pc = list[0];
for (const c of list) c.move(0, 0, 0);
game.advance(1.5);
look([0, 1.3, 44.5], [0, 1.0, 40], 40);
pc.teleport(0, 0, 40, 0); pc.setAim(true, 0.1); list[1].teleport(1.5, 0, 40, 0); list[1].setPose('talk'); list[2].teleport(-1.5, 0, 40, 0); list[2].setPose('hands_up');
game.advance(1.2);
await shot('poses');
// knocked down + dead (physics bodies needed: fresh characters)
const k1 = chars.create({ preset: 'civilian', seed: 5, kind: 'ped', position: [0, 0, 60] });
const k2 = chars.create({ preset: 'cop', seed: 6, kind: 'npc', position: [2, 0, 60] });
for (let i = 0; i < 100 && !(k1.skin && k2.skin); i++) await wait(100);
look([1, 1.6, 65], [1, 0.5, 60], 40);
game.advance(0.3);
k1.ragdoll(new THREE.Vector3(0, 2, -4), 2.5); k2.kill({ type: 'test' });
game.advance(1.4);
await shot('down_dead');
// LOD: far characters switch to the procedural body
look([0, 2, 70], [0, 1, 0], 40); game.advance(0.1);
R.skinnedFar = chars.stats.skinned;
look([0, 1.0, 9], [0, 0.9, 0], 40); game.advance(0.1);
R.skinnedNear = chars.stats.skinned;
// perf: draw calls + triangles for the near line-up
game.render(1 / 60);
R.draws = game.renderer.info.render.calls; R.tris = game.renderer.info.render.triangles; R.programs = game.renderer.info.programs.length;
R.lib = chars.skins.stats;
R.errors = (game.errors || []).slice(0, 5);
window.__harnessResult = R;
window.__harnessDone = true;
