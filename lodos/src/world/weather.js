// Weather state machine: blends a set of scalar parameters between presets, drives gusty wind, road wetness and
// storm lightning. Purely numeric (no rendering) — sky.js feeds the result into the dome, lights, fog, rain and ocean.
//
// API
//   WEATHER_TYPES                         ['clear', 'cloudy', 'rain', 'storm', 'fog']
//   createWeather(game, { wind })         `wind` is the live THREE.Vector3 (m/s) this module writes every update
//   weather.type                          target preset name
//   weather.set(type, seconds) → bool     start a transition (false if the type is unknown)
//   weather.update(dt, dryBoost)          advance transition, wind, wetness, lightning; dryBoost 0..1 = sun strength
//   weather.p                             current blended parameters:
//        cover, dark, rain, fog (0..1), haze (1/visibility in 1/m), windSpeed (m/s), gust 0..1, cirrus 0..1,
//        lightning 0..1 (storm activity), sea 0..1 (wave energy)
//   weather.wetness 0..1, weather.flash 0..1, weather.flashDir (Vector3), weather.transition 0..1 (1 = settled)
//   → events 'sky:lightning' { distance (m), delay (s) }
import * as THREE from 'three';
import { clamp01, lerp } from '../core/util.js';

export const WEATHER_TYPES = Object.freeze(['clear', 'cloudy', 'rain', 'storm', 'fog']);

// wind headings are the direction the air moves TOWARDS (x east, z south).
// Sea breeze: from the sea in the west onto the land. Lodos: from the south-west, blowing north-east.
const PRESETS = Object.freeze({
  clear:  { cover: 0.30, dark: 0.00, rain: 0.0, fog: 0.00, haze: 0,       windSpeed: 3.0,  windX: 0.96, windZ: 0.28,  gust: 0.15, cirrus: 0.75, lightning: 0, sea: 0.22 },
  cloudy: { cover: 0.72, dark: 0.30, rain: 0.0, fog: 0.00, haze: 1 / 900, windSpeed: 5.0,  windX: 0.92, windZ: 0.39,  gust: 0.25, cirrus: 0.35, lightning: 0, sea: 0.38 },
  rain:   { cover: 0.96, dark: 0.58, rain: 0.7, fog: 0.15, haze: 1 / 420, windSpeed: 8.0,  windX: 0.80, windZ: -0.60, gust: 0.40, cirrus: 0.0,  lightning: 0, sea: 0.60 },
  storm:  { cover: 1.00, dark: 0.90, rain: 1.0, fog: 0.22, haze: 1 / 300, windSpeed: 17.0, windX: 0.71, windZ: -0.71, gust: 0.85, cirrus: 0.0,  lightning: 1, sea: 1.00 },
  fog:    { cover: 0.55, dark: 0.15, rain: 0.0, fog: 1.00, haze: 1 / 115, windSpeed: 1.2,  windX: 0.90, windZ: 0.44,  gust: 0.05, cirrus: 0.0,  lightning: 0, sea: 0.12 },
});
const KEYS = Object.keys(PRESETS.clear);

const WET_SECONDS = 22;     // full rain to soaked roads
const DRY_SECONDS = 150;    // soaked to dry at night (the sun roughly halves it)

export function createWeather(game, { wind }) {
  const p = { ...PRESETS.clear };
  const from = { ...PRESETS.clear };
  let to = PRESETS.clear;
  let t = 1, duration = 0;
  let gustClock = game.rng.range(0, 100);
  let nextStrike = 6;
  let flashAge = 99, flashPower = 0, flashShape = 0;

  const weather = {
    type: 'clear',
    p,
    wetness: 0,
    flash: 0,
    flashDir: new THREE.Vector3(0.6, 0.5, -0.6).normalize(),
    transition: 1,

    set(type, seconds) {
      if (!PRESETS[type]) return false;
      for (const k of KEYS) from[k] = p[k];
      to = PRESETS[type];
      weather.type = type;
      duration = Number.isFinite(seconds) ? Math.max(0, seconds) : 12;
      t = duration > 0 ? 0 : 1;
      if (t === 1) for (const k of KEYS) p[k] = to[k];
      weather.transition = t;
      return true;
    },

    update(dt, dryBoost) {
      if (!(dt > 0)) return;
      if (t < 1) {
        t = Math.min(1, t + dt / duration);
        const e = t * t * (3 - 2 * t);
        for (let i = 0; i < KEYS.length; i++) { const k = KEYS[i]; p[k] = lerp(from[k], to[k], e); }
        weather.transition = t;
      }

      // --- wind: steady heading with layered gusts and a slow veer
      gustClock += dt;
      const g = p.gust;
      const gust = 1 + g * (0.50 * Math.sin(gustClock * 0.31) + 0.30 * Math.sin(gustClock * 0.83 + 1.3) + 0.20 * Math.sin(gustClock * 2.1 + 4.1));
      const veer = g * 0.22 * Math.sin(gustClock * 0.17 + 2.0);
      const len = Math.hypot(p.windX, p.windZ) || 1;
      const hx = p.windX / len, hz = p.windZ / len;
      const c = Math.cos(veer), s = Math.sin(veer);
      const speed = Math.max(0, p.windSpeed * gust);
      wind.set((hx * c - hz * s) * speed, 0, (hx * s + hz * c) * speed);

      // --- wetness
      if (p.rain > 0.03) weather.wetness = clamp01(weather.wetness + (p.rain * dt) / WET_SECONDS);
      else weather.wetness = clamp01(weather.wetness - (dt / DRY_SECONDS) * (1 + clamp01(dryBoost) * 1.2));

      // --- lightning
      if (flashAge < 2) {
        flashAge += dt;
        const a = flashAge;
        // main stroke, a quick restrike and a fading afterglow
        let e = Math.exp(-a * 16);
        if (a > 0.11) e += 0.75 * flashShape * Math.exp(-(a - 0.11) * 20);
        if (a > 0.27) e += 0.45 * Math.exp(-(a - 0.27) * 9);
        weather.flash = a > 1.2 ? 0 : clamp01(e * flashPower);
      } else {
        weather.flash = 0;
      }
      if (p.lightning > 0.5) {
        nextStrike -= dt;
        if (nextStrike <= 0) {
          const rng = game.rng;
          nextStrike = rng.range(3.5, 12);
          const distance = rng.range(250, 2800);
          const az = rng.range(0, Math.PI * 2), el = rng.range(0.25, 0.75);
          weather.flashDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
          flashAge = 0;
          flashPower = lerp(1, 0.45, distance / 2800);
          flashShape = rng.next();
          const delay = distance / 343;
          const audio = game.audio;
          if (audio && typeof audio.play === 'function') audio.play('thunder', { volume: lerp(1, 0.4, distance / 2800), delay });
          game.events.emit('sky:lightning', { distance, delay });
        }
      } else if (nextStrike < 2) {
        nextStrike = 2;   // a fresh storm does not open with an instant strike
      }
    },
  };
  return weather;
}
