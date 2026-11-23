// Weather gallery: every weather type by day (west + shadow view), storm / rain / fog at night, rain close-up,
// a lightning flash frame and a look straight up at the clouds.
import { setupSkyScene } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
sky.setTimePaused(true);
const out = [];
const settle = (sec) => game.advance(sec);
for (const w of sky.weatherTypes) {
  sky.setTime(14);
  sky.setWeather(w, 0);
  settle(30);                       // wetness builds up, rain lattice fills, wind gusts
  s.view('west'); await s.shot(`day_${w}_west`);
  s.view('shadow'); await s.shot(`day_${w}_shadow`);
  out.push({ w, rain: +sky.rain.toFixed(2), wet: +sky.wetness.toFixed(2), wind: +sky.wind.length().toFixed(1), int: +sky.sun.intensity.toFixed(2), hemi: +sky.hemi.intensity.toFixed(2), exp: +sky.exposure.toFixed(2), fog: [Math.round(sky.fog.near), Math.round(sky.fog.far)] });
}
sky.setWeather('cloudy', 0); sky.setTime(19.2); settle(1);
s.view('west'); await s.shot('dusk_cloudy_west');
s.view('up'); await s.shot('dusk_cloudy_up');
sky.setWeather('clear', 0); sky.setTime(13); settle(1);
s.view('up'); await s.shot('day_clear_up');
s.view('sea'); await s.shot('day_clear_sea');
sky.setTime(22.5); settle(1);
s.view('sea'); await s.shot('night_clear_sea');
s.view('up'); await s.shot('night_clear_up');
for (const w of ['rain', 'storm', 'fog']) {
  sky.setWeather(w, 0); settle(5);
  s.view('west'); await s.shot(`night_${w}_west`);
}
// catch a lightning flash at its peak
sky.setWeather('storm', 0);
let strikes = 0; let caught = false;
const off = game.events.on('sky:lightning', () => { strikes++; });
for (let i = 0; i < 3000 && !caught; i++) {
  game.advance(1 / 60);
  if (sky.lightning > 0.5) { caught = true; s.view('west'); game.render(1 / 60); await window.__shot('night_storm_flash'); }
}
off();
window.__harnessResult = { quality: game.quality.name, out, strikes, caught, errors: game.errors, calls: game.stats.drawCalls };
window.__harnessDone = true;
