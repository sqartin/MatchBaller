// postfx look tuning sheet: day + night at the current preset. Run: node tools/harness.mjs tests/harness/postfx_look.js --seconds 60 [--quality high] [--mobile]
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createPostfx } from '../../src/fx/postfx.js';
import { buildPostfxScene, CAMERA } from './postfxScene.js';

const game = await bootWith({ physics: createPhysics, world: createWorld, postfx: createPostfx }, { camera: CAMERA, start: false });
const fx = game.postfx;
const test = buildPostfxScene(game);
const frame = (n = 1) => { for (let i = 0; i < n; i++) game.render(1 / 60); };
async function shot(label) { frame(2); await __shot(label); }
const params = new URLSearchParams(location.search);
game.advance(0.1);
await shot('day');
fx.setSpeed(1); fx.snap(); await shot('day_speed');
fx.setSpeed(0); fx.setDamage(1); fx.snap(); await shot('day_damage');
fx.setDamage(0); fx.snap();
test.setNight(true);
await shot('night');
fx.setSpeed(1); fx.snap(); await shot('night_speed');
fx.setSpeed(0); fx.snap();
window.__harnessResult = { info: fx.info, quality: game.quality.name, viewport: game.viewport, drawCalls: game.stats.drawCalls, errors: game.errors.length };
window.__harnessDone = true;
