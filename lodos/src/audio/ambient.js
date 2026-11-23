// Ambience: continuous environmental beds cross-faded from the listener's surroundings, plus sparse "life" events.
//
// Beds (all persistent, built once on a synth.Patch): sea wash (two decorrelated swell voices + foam + deep rumble),
// distant city hum (low rumble + slow traffic wash), wind (shares the wind_rush loop recipe), rain on asphalt (shares
// the rain loop recipe) and night crickets (three chirping voices driven by a cached pulse contour).
// Events are ordinary one-shots fired through host.play at random positions around the listener: gulls by day near
// the sea, small birds by day in parks, far car horns in town and a rare ferry horn from the port.
//
//   createAmbience(rig, dest, host) → { update(dt, t, env, tau?), levels: Float32Array, dispose() }
//     host: { play(name, opts), listener: {x, y, z} }
//     env:  { sea, city, park (0..1), night 0..1, rain 0..1, wind m/s, inCar 0..1 }
import { Patch, glide, controlBuffer } from './synth.js';
import { LOOPS } from './loops.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Cricket chirp contour: bursts of 3-4 fast pulses, slightly irregular; 2.6 s loop of 0..1 gain values. */
function cricketContour(d, sr) {
  const n = d.length;
  const chirps = [0.05, 0.69, 1.3, 1.98];
  for (let c = 0; c < chirps.length; c++) {
    const pulses = c === 2 ? 4 : 3;
    for (let k = 0; k < pulses; k++) {
      const at = Math.floor((chirps[c] + k * 0.021) * sr), len = Math.floor(0.013 * sr);
      for (let i = 0; i < len && at + i < n; i++) d[at + i] = 0.5 - 0.5 * Math.cos(6.2832 * i / len);
    }
  }
}

export function createAmbience(rig, dest, host) {
  const ctx = rig.ctx;
  const p = new Patch(rig, 60606);
  const rand = p.rand;
  const out = p.gain(1, dest);

  // ---- sea: slow swells breaking left and right at different rates, hissing foam on the crests, a deep bed
  const seaG = p.gain(0, out);
  const sides = [[-0.65, 0.083, 0.131], [0.65, 0.107, 0.071]];
  for (let i = 0; i < sides.length; i++) {
    const side = p.pan(sides[i][0], seaG);
    const swell = p.gain(0.5, side);
    const l1 = p.osc('sine', sides[i][1]), l2 = p.osc('sine', sides[i][2]);
    l1.connect(p.gain(0.3, swell.gain)); l2.connect(p.gain(0.17, swell.gain));
    const lp = p.filter('lowpass', 750, 0.5, p.gain(1.5, swell));
    l1.connect(p.gain(330, lp.frequency));
    p.noise('pink', lp);
    const foam = p.gain(0.02, swell);
    l1.connect(p.gain(0.02, foam.gain));
    p.noise('white', p.filter('bandpass', 3800, 0.5, foam));
  }
  p.noise('brown', p.filter('lowpass', 110, 0.6, p.gain(0.8, seaG)));

  // ---- city: far traffic rumble and a slowly breathing mid wash
  const cityG = p.gain(0, out);
  p.noise('brown', p.filter('lowpass', 150, 0.6, p.gain(1.5, cityG)));
  const wash = p.gain(0.3, cityG);
  const wl = p.osc('sine', 0.047); wl.connect(p.gain(0.14, wash.gain));
  const washBP = p.filter('bandpass', 480, 0.4, wash);
  const wl2 = p.osc('sine', 0.031); wl2.connect(p.gain(120, washBP.frequency));
  p.noise('pink', washBP);

  // ---- wind and rain reuse the loop recipes
  const windG = p.gain(0, out);
  const wind = LOOPS.wind_rush.build(p, windG, rand);
  const rainG = p.gain(0, out);
  const rainL = p.pan(-0.5, rainG), rainR = p.pan(0.5, rainG);
  LOOPS.rain.build(p, rainL, rand); LOOPS.rain.build(p, rainR, rand);

  // ---- crickets
  const crkG = p.gain(0, out);
  const contour = controlBuffer(ctx, 'cricket', 2.6, cricketContour);
  const voices = [[4350, -0.6, 1, 0], [4720, 0.55, 0.87, 0.9], [3980, 0.1, 1.13, 1.7]];
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    const am = p.gain(0, p.pan(v[1], p.gain(i === 2 ? 0.5 : 0.9, crkG)));
    p.osc('sine', v[0], am);
    const drv = p.buffer(contour, am.gain, 0, true, v[3]);
    drv.playbackRate.value = v[2];
  }

  const c = new Float32Array(8).fill(-1);
  const levels = new Float32Array(5);          // sea, city, wind, rain, crickets (targets, for debugging / tests)
  const timers = new Float32Array(4);          // gull, bird, far horn, ship
  timers[0] = 3 + rand() * 6; timers[1] = 2 + rand() * 5; timers[2] = 6 + rand() * 10; timers[3] = 40 + rand() * 60;
  const pos = { x: 0, y: 0, z: 0 };
  const opts = { position: pos, volume: 1 };
  const fire = (name, near, far, up, volume) => {
    const a = rand() * 6.2832, d = near + rand() * (far - near), L = host.listener;
    pos.x = L.x + Math.sin(a) * d; pos.z = L.z + Math.cos(a) * d; pos.y = L.y + up * (0.5 + rand());
    opts.volume = volume;
    host.play(name, opts);
  };

  return {
    levels,
    /** Cross-fade the beds towards `env` (time constant `tau` s) and run the event timers. Allocation free. */
    update(dt, t, env, tau = 1.2) {
      const day = 1 - clamp01(env.night), rain = clamp01(env.rain), dry = 1 - rain;
      const sea = clamp01(env.sea), city = clamp01(env.city), park = clamp01(env.park);
      const cabin = 1 - 0.45 * clamp01(env.inCar);
      const w = clamp01(env.wind / 16);
      levels[0] = Math.pow(sea, 1.2) * 0.11 * cabin;
      levels[1] = city * (0.55 + 0.45 * day) * 0.05 * cabin;
      levels[2] = (0.05 + 0.95 * Math.pow(w, 1.4)) * (1 - 0.4 * city) * 0.18 * cabin;
      levels[3] = Math.pow(rain, 0.8) * 0.19 * cabin;
      levels[4] = park * clamp01((env.night - 0.45) * 3) * dry * 0.07 * cabin;
      glide(seaG.gain, c, 0, levels[0], t, tau, 0.02);
      glide(cityG.gain, c, 1, levels[1], t, tau, 0.02);
      glide(windG.gain, c, 2, levels[2], t, tau, 0.02);
      glide(rainG.gain, c, 3, levels[3], t, tau, 0.02);
      glide(crkG.gain, c, 4, levels[4], t, tau, 0.02);
      const wp = 0.75 + 0.9 * w;
      if (Math.abs(wp - c[5]) > 0.03) { c[5] = wp; wind.pitch(wp, t, tau); }

      // sparse life
      const gulls = sea * day * (1 - 0.7 * rain), birds = park * day * dry, horns = city * (0.35 + 0.65 * day);
      if (gulls > 0.15 && (timers[0] -= dt * gulls) <= 0) { timers[0] = 5 + rand() * 11; fire('amb_gull', 25, 80, 18, 0.5 + rand() * 0.5); }
      if (birds > 0.15 && (timers[1] -= dt * birds) <= 0) { timers[1] = 2.5 + rand() * 7; fire('amb_bird', 8, 35, 6, 0.5 + rand() * 0.5); }
      if (horns > 0.2 && (timers[2] -= dt * horns) <= 0) { timers[2] = 9 + rand() * 20; fire('amb_horn_far', 70, 220, 2, 0.5 + rand() * 0.5); }
      if (sea > 0.35 && (timers[3] -= dt * sea) <= 0) { timers[3] = 70 + rand() * 110; fire('amb_ship', 220, 520, 4, 0.6 + rand() * 0.4); }
    },
    dispose() { p.dispose(); },
  };
}
