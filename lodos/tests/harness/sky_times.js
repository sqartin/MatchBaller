// Time-of-day gallery: clear weather, west view (sea / sunset) + shadow view for each key hour.
import { setupSkyScene, hhmm } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
sky.setTimePaused(true);
const out = [];
for (const h of [6, 9, 13, 17.5, 19, 19.6, 20.5, 0]) {
  sky.setTime(h);
  s.view('west'); await s.shot(`t${hhmm(h)}_west`);
  s.view('shadow'); await s.shot(`t${hhmm(h)}_shadow`);
  out.push({ h, night: +sky.nightFactor.toFixed(3), sunY: +sky.sunVector.y.toFixed(3), lightY: +sky.sunDirection.y.toFixed(3), int: +sky.sun.intensity.toFixed(2), hemi: +sky.hemi.intensity.toFixed(2), exp: +sky.exposure.toFixed(2), fog: [Math.round(sky.fog.near), Math.round(sky.fog.far)] });
}
window.__harnessResult = { quality: game.quality.name, out, errors: game.errors.length, calls: game.stats.drawCalls, tris: game.stats.triangles };
window.__harnessDone = true;
