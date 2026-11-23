// flow with stubbed neighbours: (a) a world flagged isStub → parked fleet beside the spawn, (b) only physics + flow real.
//   node tools/harness.mjs tests/harness/flow_stub.js --seconds 120
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createWorld } from '../../src/world/world.js';
import { createVehicles } from '../../src/entities/vehicles.js';
import { createCharacters } from '../../src/entities/characters.js';
import { createCombat } from '../../src/gameplay/combat.js';
import { createPlayer } from '../../src/entities/player.js';
import { createCameraRig } from '../../src/core/camera.js';
import { createFlow } from '../../src/gameplay/flow.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info)); console.error('[FAIL] ' + name, JSON.stringify(info)); } };
const stubWorld = (g) => { const w = createWorld(g); const poi = w.poi.bind(w); w.isStub = true; w.poi = () => poi('hospital'); return w; };
const game = await bootWith({
  physics: createPhysics, world: stubWorld, vehicles: createVehicles, characters: createCharacters, combat: createCombat,
  player: createPlayer, cameraRig: createCameraRig, flow: createFlow,
}, { start: false });
try {
  const { flow, player } = game;
  flow.startup(); game.advance(1);
  check('menu', game.mode === 'menu', game.mode);
  flow.newGame(); game.advance(3);
  R.n.vehicles = game.vehicles.list.length;
  check('fleet parked', game.vehicles.list.length === 5, game.vehicles.list.length);
  const near = game.vehicles.list.map((v) => Math.round(v.position.distanceTo(player.position) * 10) / 10); R.n.near = near;
  check('fleet near, not on the player', near.every((d) => d > 3 && d < 30), near);
  check('play', game.mode === 'play' && player.money === 250, [game.mode, player.money]);
  game.advance(2);
  for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 50)); }
  await __shot('fleet');
  player.kill(); game.advance(7);
  check('respawned without ui/postfx/audio', player.alive && game.time.scale === 1 && !flow.busy, [player.alive, game.time.scale]);
  flow.newGame(); game.advance(3);
  check('fleet replaced, not doubled', game.vehicles.list.length === 5, game.vehicles.list.length);
  check('save + continue', flow.saveGame() === true && flow.hasSave, 0);
  flow.toMainMenu(); game.advance(1); flow.continueGame(); flow.finish();
  check('continue via finish()', game.mode === 'play' && !flow.busy && flow.state === 'play', [game.mode, flow.state]);
  check('no errors', game.errors.length === 0, game.errors.map((e) => e.system + '.' + e.hook + ': ' + e.message));
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
R.ok = R.fails.length === 0;
window.__harnessResult = R; window.__harnessDone = true;
