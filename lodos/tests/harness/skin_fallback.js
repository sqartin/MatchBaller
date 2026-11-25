// Realistic skins fallback: a library whose pack cannot be fetched must leave characters procedural, without errors.
//   node tools/harness.mjs tests/harness/skin_fallback.js --seconds 60
import { bootChars } from './char_common.js';
import { createSkinLibrary } from '../../src/entities/characterSkins.js';

const { game, C } = await bootChars();
const R = {};
const bad = createSkinLibrary({ assets: { base: 'missing-folder/', ready: Promise.resolve(true), available: true }, quality: game.quality, renderer: game.renderer });
R.badReady = await bad.ready;
C.skins = bad;                                   // characters created from now on use the broken library
const a = C.create({ preset: 'cop', seed: 2, position: [0, 0, 0] });
const b = C.create({ preset: 'player', kind: 'player', position: [1, 0, 0] });
R.dressA = await bad.dress(a);
for (let i = 0; i < 30; i++) game.advance(1 / 30);
R.skinA = !!a.skin; R.skinB = !!b.skin; R.procVisible = a.model.material.visible && a.model.mesh.visible;
R.headOk = Number.isFinite(a.head().y) && a.head().y > 1.5;
R.offline = createSkinLibrary({ assets: { available: false, ready: Promise.resolve(false) }, quality: game.quality });
R.offlineReady = await R.offline.ready; delete R.offline;
R.errors = (game.errors || []).length;
R.pass = !R.badReady && !R.dressA && !R.skinA && !R.skinB && R.procVisible && R.headOk && !R.offlineReady && R.errors === 0;
window.__harnessResult = R;
window.__harnessDone = true;
