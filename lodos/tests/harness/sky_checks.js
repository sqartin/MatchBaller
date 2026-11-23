// Numeric checks + soak for the sky system (no screenshots except one final frame).
import * as THREE from 'three';
import { setupSkyScene } from './sky_common.js';
const s = await setupSkyScene();
const { game, sky } = s;
const R = { quality: game.quality.name, fails: [] };
const check = (name, ok, info) => { if (!ok) R.fails.push({ name, info }); };
const fin = (v) => Number.isFinite(v);

// --- contract surface
for (const k of ['timeOfDay', 'timeScale', 'nightFactor', 'rain', 'wetness']) check('number ' + k, typeof sky[k] === 'number', sky[k]);
for (const k of ['setTime', 'setTimePaused', 'setWeather', 'setShadowFocus', 'update', 'dispose']) check('fn ' + k, typeof sky[k] === 'function');
check('sunDirection', sky.sunDirection.isVector3 && sky.wind.isVector3);
check('lights', sky.sun.isDirectionalLight && sky.hemi.isHemisphereLight);
for (const k of ['time', 'night', 'wetness', 'rain', 'wind', 'sunDir', 'sunColor', 'fogColor']) check('uniform ' + k, sky.uniforms[k] && 'value' in sky.uniforms[k]);
check('uniform refs', sky.uniforms.wind.value === sky.wind && sky.uniforms.sunDir.value === sky.sunDirection && sky.uniforms.fogColor.value === game.scene.fog.color);
check('defaults', sky.timeOfDay === 17.5 && sky.timeScale === 1 && sky.weather === 'clear', [sky.timeOfDay, sky.timeScale, sky.weather]);
check('env', !!game.scene.environment && !!game.scene.fog);

// --- sun path over the whole day
sky.setTimePaused(true);
let maxUnitErr = 0, popMax = 0, prevI = null; const table = [];
for (let h = 0; h < 24; h += 1 / 600) {
  sky.setTime(h);
  maxUnitErr = Math.max(maxUnitErr, Math.abs(sky.sunDirection.length() - 1), Math.abs(sky.sunVector.length() - 1));
  check('light above horizon @' + h.toFixed(2), sky.sunDirection.y > 0.05, sky.sunDirection.y);
  const I = sky.sun.intensity;
  if (prevI !== null) popMax = Math.max(popMax, Math.abs(I - prevI));
  prevI = I;
  check('finite @' + h.toFixed(2), fin(I) && fin(sky.hemi.intensity) && fin(sky.exposure) && fin(game.scene.fog.color.r) && fin(sky.nightFactor));
}
R.maxUnitErr = maxUnitErr; R.maxIntensityStepPer6gameSec = +popMax.toFixed(4);
check('unit length', maxUnitErr < 1e-6, maxUnitErr);
check('no light pop', popMax < 0.03, popMax);
for (const h of [0, 5.5, 6, 9, 13, 17.5, 19, 19.7, 20, 20.5, 22]) {
  sky.setTime(h);
  table.push({ h, sun: sky.sunVector.toArray().map((v) => +v.toFixed(2)), elev: +(sky.sunElevation * 180 / Math.PI).toFixed(1), night: +sky.nightFactor.toFixed(2), isNight: sky.isNight, I: +sky.sun.intensity.toFixed(2), exp: +sky.exposure.toFixed(2) });
}
R.table = table;
sky.setTime(0); check('midnight sun below horizon', sky.sunVector.y < -0.5 && sky.nightFactor === 1 && sky.isNight, sky.sunVector.y);
sky.setTime(6.5); check('morning sun in the east', sky.sunVector.x > 0.8 && sky.sunVector.y > 0, sky.sunVector.toArray());
sky.setTime(12.75); check('noon high + south', sky.sunVector.y > 0.85 && sky.sunVector.z > 0.2, sky.sunVector.toArray());
sky.setTime(19); check('evening sun in the west', sky.sunVector.x < -0.8 && sky.sunVector.y > 0, sky.sunVector.toArray());
sky.setTime(13); check('day', sky.nightFactor === 0 && !sky.isNight);
sky.setTime(20.25); check('night by 20:15', sky.isNight, sky.nightFactor);
sky.setTime(5.2); check('still night 05:12', sky.isNight, sky.nightFactor);
sky.setTime(6.2); check('day by 06:12', !sky.isNight, sky.nightFactor);
let mono = true, prev = -1;
for (let h = 18.5; h <= 21.5; h += 1 / 120) { sky.setTime(h); if (sky.nightFactor < prev - 1e-9) mono = false; prev = sky.nightFactor; }
check('nightFactor monotonic through dusk', mono && prev === 1);
prev = 2; mono = true;
for (let h = 4; h <= 7; h += 1 / 120) { sky.setTime(h); if (sky.nightFactor > prev + 1e-9) mono = false; prev = sky.nightFactor; }
check('nightFactor monotonic through dawn', mono && prev === 0);

// --- clock: 1 game minute per second, hour events, pause, wrap
const hours = []; const offH = game.events.on('time:hour', (e) => hours.push(e.hour));
sky.setTime(22.99); hours.length = 0; sky.setTimePaused(false);
game.advance(120);
check('time advance', Math.abs(sky.timeOfDay - ((22.99 + 2) % 24)) < 0.01, sky.timeOfDay);
check('hour events + wrap', hours.join() === '23,0', hours.join());
sky.setTimePaused(true); const t0 = sky.timeOfDay; game.advance(5); check('time paused', sky.timeOfDay === t0);
sky.setTime(NaN); sky.setTime('x'); sky.setTime(Infinity); check('NaN time ignored', sky.timeOfDay === t0, sky.timeOfDay);
sky.setTime(-1); check('negative wraps', Math.abs(sky.timeOfDay - 23) < 1e-9, sky.timeOfDay);
sky.setTime(49); check('large wraps', Math.abs(sky.timeOfDay - 1) < 1e-9, sky.timeOfDay);
sky.timeOfDay = NaN; game.advance(0.1); check('NaN timeOfDay recovers', fin(sky.timeOfDay), sky.timeOfDay);
sky.timeScale = NaN; game.advance(0.1); check('NaN timeScale safe', fin(sky.timeOfDay)); sky.timeScale = 1;
offH();

// --- weather: transitions, events, wetness, wind
const wev = []; const offW = game.events.on('weather:changed', (e) => wev.push(e.weather));
sky.setTime(14);
sky.setWeather('rain', 10);
let rainMono = true, pr = -1;
for (let i = 0; i < 100; i++) { game.advance(0.1); if (sky.rain < pr - 1e-9) rainMono = false; pr = sky.rain; }
check('rain ramps smoothly to 0.7', rainMono && Math.abs(sky.rain - 0.7) < 1e-6, sky.rain);
game.advance(40); check('wetness builds', sky.wetness > 0.95, sky.wetness);
check('uniforms follow', sky.uniforms.rain.value === sky.rain && sky.uniforms.wetness.value === sky.wetness && sky.uniforms.time.value === game.time.elapsed);
sky.setWeather('storm', 5); game.advance(20);
let wmax = 0, strikes = 0; const offL = game.events.on('sky:lightning', () => strikes++);
for (let i = 0; i < 600; i++) { game.advance(0.1); wmax = Math.max(wmax, sky.wind.length()); }
offL();
R.stormWindMax = +wmax.toFixed(1); R.stormWind = sky.wind.toArray().map((v) => +v.toFixed(1)); R.strikesPerMinute = strikes;
check('storm wind strong, from the south-west', wmax > 18 && sky.wind.x > 0 && sky.wind.z < 0, sky.wind.toArray());
check('lightning happens', strikes >= 3, strikes);
sky.setWeather('clear', 8); game.advance(20);
check('rain stops', sky.rain === 0, sky.rain);
const wetA = sky.wetness; game.advance(30); check('dries slowly', sky.wetness < wetA && sky.wetness > 0, [wetA, sky.wetness]);
game.advance(400); check('fully dry', sky.wetness === 0, sky.wetness);
check('breeze', sky.wind.length() > 1.5 && sky.wind.length() < 5 && sky.wind.x > 0, sky.wind.toArray());
sky.setWeather('blizzard'); check('unknown weather rejected', sky.weather === 'clear');
sky.weather = 'fog'; game.advance(0.1); check('direct assignment adopted', wev[wev.length - 1] === 'fog', wev.join());
sky.weather = 'nonsense'; game.advance(0.1); check('bad assignment reverted', sky.weather === 'fog', sky.weather);
check('weather events', wev.join() === 'rain,storm,clear,fog', wev.join());
sky.setWeather('clear', 0);
offW();

// --- shadows: texel snapping + focus
if (game.quality.shadows) {
  const cam = sky.sun.shadow.camera;
  check('shadow map size', sky.sun.shadow.mapSize.x === game.quality.shadowMapSize && cam.right === game.quality.shadowDistance, [sky.sun.shadow.mapSize.x, cam.right]);
  const texel = (2 * game.quality.shadowDistance) / game.quality.shadowMapSize;
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), f = new THREE.Vector3();
  X.crossVectors(UP, sky.sunDirection).normalize(); Y.crossVectors(sky.sunDirection, X);
  let worst = 0, drift = 0;
  for (let i = 0; i < 400; i++) {
    f.set(-250 + i * 0.137, 0, 10 + Math.sin(i * 0.1) * 7);
    sky.setShadowFocus(f);
    const p = sky.sun.target.position;
    const a = p.dot(X) / texel, b = p.dot(Y) / texel;
    worst = Math.max(worst, Math.abs(a - Math.round(a)), Math.abs(b - Math.round(b)));
    drift = Math.max(drift, p.distanceTo(f));
  }
  R.shadowSnapErrTexels = +worst.toFixed(5); R.shadowFocusDrift = +drift.toFixed(3);
  check('texel snapped', worst < 1e-3, worst);
  check('focus followed', drift < texel * 1.5, drift);
  sky.setShadowFocus(null); sky.setShadowFocus({ x: NaN, y: 0, z: 0 });
  check('bad focus ignored', fin(sky.sun.position.x));
} else {
  check('shadows off cleanly', sky.sun.castShadow === false && !sky.sun.shadow.map);
}

// --- soak: 5000 frames, weather and time changes, camera on the move, quality switches
const info = game.renderer.info;
const count = () => { let n = 0; game.scene.traverse(() => n++); return n; };
const snap = () => ({ objects: count(), geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs.length });
sky.setTimePaused(false); sky.timeScale = 30;
const types = sky.weatherTypes; const q0 = game.quality.name;
let before = null;
const cam = game.camera; let envSwaps = 0, lastEnv = game.scene.environment; let nan = 0;
const tStart = performance.now(); let updMs = 0;
// pass 0 warms every shader variant / lazily uploaded buffer (three caches program variants per material); pass 1 must not grow
for (let pass = 0; pass < 2; pass++) {
for (let i = 0; i < 5000; i++) {
  if (i % 400 === 0) sky.setWeather(types[(i / 400) % types.length], i % 800 === 0 ? 6 : 0);
  if (i === 1500) game.setQuality('low');
  if (i === 2500) game.setQuality('ultra');
  if (i === 3500) game.setQuality(q0);
  cam.position.set(-262 + Math.sin(i * 0.003) * 180, 3 + Math.sin(i * 0.01), 7 + i * 0.05); cam.rotation.y = i * 0.002; cam.updateMatrixWorld();
  const t = performance.now();
  game.tick(1 / 60, i % 250 === 0);
  updMs += performance.now() - t;
  if (game.scene.environment !== lastEnv) { envSwaps++; lastEnv = game.scene.environment; }
  if (!fin(sky.sun.intensity + sky.sun.position.x + sky.wind.x + sky.wetness + game.scene.fog.far + game.renderer.toneMappingExposure + sky.uniforms.sunColor.value.r)) nan++;
}
game.advance(0.1, { render: true });
if (pass === 0) before = snap();
}
game.advance(0.1, { render: true });
const after = snap();
R.soak = { before, after, envSwaps, nan, msPerFrameInclRenders: +(updMs / 10000).toFixed(3), totalS: +((performance.now() - tStart) / 1000).toFixed(1) };
check('soak no NaN', nan === 0, nan);
check('soak stable object counts', before.objects === after.objects && before.geometries === after.geometries && before.textures === after.textures && before.programs === after.programs, [before, after]);

// --- update() cost without rendering, per-frame allocation sanity
sky.setWeather('storm', 0); game.advance(1);
const t1 = performance.now(); for (let i = 0; i < 2000; i++) sky.update(1 / 60); R.updateMs = +((performance.now() - t1) / 2000).toFixed(4);
check('update cheap', R.updateMs < 0.5, R.updateMs);

// --- env throttle: with updates allowed, never more often than every few seconds
sky.setWeather('clear', 0); sky.timeScale = 600;
const real0 = game.time.realElapsed, n0 = sky.envRefreshCount;
for (let i = 0; i < 1800; i++) game.tick(1 / 60, false);
R.envRefreshesIn30s = sky.envRefreshCount - n0;
check('env throttled', game.quality.envMapUpdate ? (R.envRefreshesIn30s >= 2 && R.envRefreshesIn30s <= 6) : R.envRefreshesIn30s === 0, R.envRefreshesIn30s);
check('env texture reused', info.memory.textures <= after.textures + 1, info.memory.textures);
sky.timeScale = 1;

// --- dispose and re-create
await s.shot('final');
sky.dispose();
check('dispose detaches', !game.scene.getObjectByName('sky-dome') && !game.scene.getObjectByName('ocean') && game.scene.environment === null && game.scene.fog === null);
sky.dispose();    // idempotent
sky.update(1 / 60); sky.setTime(3); sky.setWeather('rain', 0); sky.setShadowFocus(cam.position);   // safe after dispose
check('finite after dispose', fin(sky.sun.intensity));
R.errors = game.errors; R.ok = R.fails.length === 0 && game.errors.length === 0;
window.__harnessResult = R;
window.__harnessDone = true;
