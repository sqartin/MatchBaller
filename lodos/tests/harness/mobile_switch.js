// Runtime preset switching in the full game (what the quality governor does on a phone), device detection and the
// pixel budget. Run at --mobile WITHOUT --quality (so settings.quality stays 'auto'):
//   node tools/harness.mjs tests/harness/mobile_switch.js --mobile --seconds 600
// Checks: detectQualityName picks potato / low on phones by GPU string / memory; game.setAutoQuality steps the preset
// without leaving 'auto' and persists settings.autoQuality; cycling potato → low → medium → high → low → potato in play
// renders without errors (shadows / composer toggled at runtime); drawing buffer ≤ quality.maxPixels at every step.
import { bootQA } from './qa_common.js';
import { detectQualityName, QUALITY } from '../../src/core/config.js';

const Q = await bootQA();
const { game, R, check } = Q;
R.detect = {
  default: game.deviceQuality, gpu: game.gpuInfo,
  mali_g52: detectQualityName('Mali-G52 MC2'), adreno610: detectQualityName('Adreno (TM) 610'),
  adreno650: detectQualityName('Adreno (TM) 650'), mali_g78: detectQualityName('Mali-G78 MP20'),
};
check('phone detection is potato / low', ['potato', 'low'].includes(R.detect.default), R.detect);
check('weak GPUs → potato', R.detect.mali_g52 === 'potato' && R.detect.adreno610 === 'potato', R.detect);
check('auto start preset', game.settings.quality === 'auto' && game.quality.name === (game.settings.autoQuality || game.deviceQuality), { s: game.settings.quality, q: game.quality.name });
R.steps = [];
const gl = game.renderer.getContext();
try {
  game.flow.startup({}); await Q.run(1);
  game.flow.newGame(); await Q.run(5);
  if (game.missions.active) game.missions.abort();
  await Q.run(1); Q.closeMenus();
  for (const name of ['potato', 'low', 'medium', 'high', 'low', 'potato']) {
    const t0 = performance.now();
    game.setAutoQuality(name);
    for (let i = 0; i < 3; i++) { await Q.run(0.5); game.render(1 / 60); }
    const px = gl.drawingBufferWidth * gl.drawingBufferHeight;
    const st = { name: game.quality.name, ms: Math.round(performance.now() - t0), buf: [gl.drawingBufferWidth, gl.drawingBufferHeight], pr: +game.viewport.pixelRatio.toFixed(3),
      shadows: game.renderer.shadowMap.enabled, postfx: game.postfx.info.mode, calls: game.renderer.info.render.calls, programs: game.renderer.info.programs.length,
      persisted: JSON.parse(localStorage.getItem('lodos.settings.v1') || '{}').autoQuality, setting: game.settings.quality };
    R.steps.push(st);
    check(name + ' applied', st.name === name && st.setting === 'auto' && st.persisted === name, st);
    check(name + ' pixel budget', px <= QUALITY[name].maxPixels + 1, { px, max: QUALITY[name].maxPixels });
    await Q.shot('switch_' + R.steps.length + '_' + name);
  }
  // manual choice: the governor entry is ignored, choosing "Otomatik" again forgets the governor's level
  game.setSetting('quality', 'medium');
  check('manual preset blocks governor', game.setAutoQuality('potato') === false && game.quality.name === 'medium', game.quality.name);
  game.setSetting('quality', 'auto');
  check('auto again → device default', game.quality.name === game.deviceQuality && !game.settings.autoQuality, { q: game.quality.name, a: game.settings.autoQuality });
  await Q.run(2);
} catch (err) { R.fails.push('exception: ' + (err && err.stack || err)); }
Q.finish();
