// Quality governor (fx/postfxGovernor.js) scenario test with a fake game: no rendering, runs in a second.
//   node tools/harness.mjs tests/harness/mobile_governor.js --seconds 30      (also runs under plain node)
// Scenarios: a phone stuck at 20 fps steps render scale to the floor then the preset down (low → potato) and stays;
// panic (< 18 fps) steps immediately; a fast device climbs back only up to game.deviceQuality and not into a level it
// had to leave within the back-off; nothing happens when the player picked a preset by hand.
import { createGovernor } from '../../src/fx/postfxGovernor.js';
import { QUALITY } from '../../src/core/config.js';

function fakeGame(start, device) {
  const g = {
    settings: { adaptiveResolution: true, quality: 'auto', autoQuality: '' }, paused: false, mode: 'play', renderScale: 1,
    deviceQuality: device, quality: { ...QUALITY[start] }, changes: [],
    get autoQuality() { return g.settings.quality === 'auto'; },
    setRenderScale(s) { g.renderScale = Math.max(0.5, Math.min(1, s)); },
    setAutoQuality(name) {
      if (!g.autoQuality || g.quality.name === name) return false;
      g.settings.autoQuality = name; g.quality = { ...QUALITY[name] }; g.renderScale = 1; g.changes.push(name);
      gov.reset();      // what postfx does on 'quality:changed'
      return true;
    },
  };
  const gov = createGovernor(g);
  g.gov = gov;
  return g;
}
/** Feed `sec` seconds of frames at `fps` (fps may be a function of the game). */
function run(g, sec, fps) {
  for (let t = 0; t < sec;) { const f = typeof fps === 'function' ? fps(g) : fps; const dt = 1 / f; g.gov.sample(dt); t += dt; }
}
const R = { fails: [], scen: {} };
const check = (n, ok, info) => { if (!ok) R.fails.push(n + ' → ' + JSON.stringify(info)); };

// 1. weak phone, GPU bound: 20 fps at full scale, fps grows as scale drops but never reaches 28 → preset down
{
  const g = fakeGame('low', 'low');
  run(g, 60, (gg) => (gg.quality.name === 'potato' ? 34 + 20 * (1 - gg.renderScale) : 20 + 8 * (1 - gg.renderScale)));
  R.scen.gpuBound = { changes: g.changes, final: g.quality.name, scale: g.renderScale };
  check('gpu bound phone ends on potato', g.quality.name === 'potato', R.scen.gpuBound);
  check('only one step', g.changes.length === 1, g.changes);
}
// 2. panic: 12 fps whatever the scale → steps quickly, several levels if needed
{
  const g = fakeGame('high', 'high');
  run(g, 40, 12);
  R.scen.panic = { changes: g.changes, final: g.quality.name };
  check('panic reaches potato', g.quality.name === 'potato', R.scen.panic);
}
// 3. CPU bound at 25 fps (scale does not matter) → futile detection, then preset down
{
  const g = fakeGame('medium', 'medium');
  run(g, 90, (gg) => (gg.quality.name === 'medium' ? 25 : 40));
  R.scen.cpuBound = { changes: g.changes, final: g.quality.name, scale: g.renderScale };
  check('cpu bound medium → low', g.quality.name === 'low', R.scen.cpuBound);
}
// 4. fast device that started low (device default low) after a slow spell: climbs back to low, never above
{
  const g = fakeGame('potato', 'low');
  run(g, 200, 60);
  R.scen.climb = { changes: g.changes, final: g.quality.name };
  check('climbs back to device default', g.quality.name === 'low', R.scen.climb);
}
// 4b. phone detected as potato: may climb to low, never to medium
{
  const g = fakeGame('potato', 'potato');
  run(g, 400, 60);
  R.scen.climbPotato = { changes: g.changes, final: g.quality.name };
  check('potato phone climbs to low only', g.quality.name === 'low' && g.changes.length === 1, R.scen.climbPotato);
}
// 5. oscillation guard: low is too slow (22 fps), potato is fast (60) → low must not be retried within the back-off
{
  const g = fakeGame('low', 'low');
  run(g, 240, (gg) => (gg.quality.name === 'low' ? 22 : 60));
  R.scen.osc = { changes: g.changes, final: g.quality.name };
  check('no oscillation within back-off', g.changes.length <= 1, R.scen.osc);
}
// 6. manual preset: nothing changes
{
  const g = fakeGame('medium', 'medium'); g.settings.quality = 'medium';
  run(g, 60, 12);
  check('manual preset untouched', g.changes.length === 0, g.changes);
}
// 6b. menus / boot frames never change the preset
{
  const g = fakeGame('medium', 'medium'); g.mode = 'menu';
  run(g, 60, 12);
  check('menu frames ignored', g.changes.length === 0, g.changes);
}
// 7. 30 fps cap (battery saver): no preset change
{
  const g = fakeGame('low', 'low');
  run(g, 120, 30);
  R.scen.cap30 = { changes: g.changes, scale: g.renderScale };
  check('30 fps cap keeps the preset', g.changes.length === 0, R.scen.cap30);
}
console.log(JSON.stringify(R, null, 1));
if (typeof window !== 'undefined') { window.__harnessResult = R; window.__harnessDone = true; }
