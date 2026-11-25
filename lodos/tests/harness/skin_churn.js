// Realistic skins: spawn / remove many pedestrians (avatar cache eviction), outfit swaps, then everything still dresses.
//   node tools/harness.mjs tests/harness/skin_churn.js --seconds 200 --mobile --quality potato
import { bootChars } from './char_common.js';
import { setOutfit } from '../../src/entities/characterModel.js';

const { game, C, look } = await bootChars();
await C.skins.ready;
const R = {};
const tick = async (n = 3) => { for (let i = 0; i < n; i++) { game.advance(1 / 30); await new Promise((r) => setTimeout(r, 20)); } };
look([0, 3, 12], [0, 1, 0], 50);
for (let round = 0; round < 6; round++) {
  const list = [];
  for (let i = 0; i < 6; i++) list.push(C.create({ preset: 'civilian', seed: 1000 + round * 37 + i * 11, kind: 'ped', position: [(i - 2.5) * 1.5, 0, 0] }));
  for (let k = 0; k < 80 && list.some((c) => !c.skin); k++) await tick();
  if (round === 2) for (const c of list) setOutfit(c, { top: 'suit', bottom: 'pants', topColor: 0x18181b, bottomColor: 0x18181b });
  await tick(10);
  game.render(1 / 60);
  R['round' + round] = list.filter((c) => c.skin).length;
  for (const c of list) C.remove(c);
}
const last = C.create({ preset: 'cop', seed: 9, position: [0, 0, 0] });
for (let k = 0; k < 80 && !last.skin; k++) await tick();
R.lastDressed = !!last.skin;
R.lib = C.skins.stats;
R.errors = (game.errors || []).length;
R.textures = game.renderer.info.memory.textures; R.geometries = game.renderer.info.memory.geometries;
window.__harnessResult = R; window.__harnessDone = true;
