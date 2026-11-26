// Adaptive resolution governor used by fx/postfx.js. Watches a smoothed frame time and drives game.setRenderScale().
//   - fps below ~42 for a while  → scale −0.10 (floor 0.55)
//   - fps above ~57 for a while  → scale +0.05 (ceiling 1); on displays that refresh slower than 60 Hz the
//     "fast enough" mark follows the best frame rate seen (so a 50 Hz panel can still recover)
//   - ignores the first 4 s, paused / hidden frames and the hitch that follows every resolution change
//   - no oscillation: a raise that immediately has to be undone marks that level as a ceiling for a growing back-off
//   - no pointless blur: when two steps down do not buy frame rate (30 fps battery cap, CPU-bound scene) the scale
//     is restored and stepping down is suspended for a growing back-off
//
// Preset governor (wave 3, only while settings.quality === 'auto' and game.mode is 'play' / 'cutscene'): when the frame rate stays below ~28 fps for a few
// seconds although the resolution is already at its floor (or resolution was found not to matter = CPU bound), or
// below ~18 fps for a few seconds whatever the resolution, the whole preset steps down (ultra → high → medium → low →
// potato) through game.setAutoQuality() — persisted, so the next launch starts there. Stepping back up is conservative:
// ≥ 45 s at full resolution and ≥ ~52 fps, never above the device default (game.deviceQuality; at least 'low'), and a level that had to
// be left is not retried for 5 min (doubling up to 40 min).
//
// View-distance stage (rendering pass): on the lowest preset (potato) the same "still too slow at the resolution floor"
// condition shortens game.quality.drawDistance / detailDistance in 12 % steps down to 70 % of the preset (fog, LOD,
// streaming, culling and props all follow drawDistance every frame), and lengthens them back (same conservative rule
// as a preset step up: full resolution, high fps for a while). gov.distance = current factor (1 = preset).
//
// API: createGovernor(game) → { enabled, scale, fps, phase ('off' | 'warmup' | 'settle' | 'steady' | 'backoff'),
//                               sample(realDt), setEnabled(bool), reset(), hold(seconds), config,
//                               preset: { name, lowT, highT, steps, lastChange, blocked: {name: seconds} } }
import { QUALITY_ORDER } from '../core/config.js';

const CONFIG = Object.freeze({
  lowFps: 42, highFps: 57,
  minScale: 0.55, maxScale: 1, stepDown: 0.1, stepUp: 0.05,
  warmup: 4,            // s ignored after boot / quality change / context restore
  lowHold: 1.5,         // s the frame rate has to stay low before stepping down
  highHold: 4,          // s it has to stay high before stepping up
  settle: 0.8,          // s ignored after every change (target reallocation hitch)
  smoothing: 0.5,       // s time constant of the frame-time average
  relapse: 10,          // s after a raise in which a drop is blamed on that raise
  ceilingBackoff: 20, ceilingBackoffMax: 300,
  futileGain: 0.035,    // a step down must buy at least this relative fps gain
  futileBackoff: 60, futileBackoffMax: 600,
  presetLowFps: 28, presetLowHold: 3.5,     // preset step down: below this at the resolution floor (or CPU bound)
  presetPanicFps: 18, presetPanicHold: 3,   // ... or below this at any resolution
  presetHighFps: 52, presetHighHold: 45,    // preset step up: at full resolution, never above game.deviceQuality
  presetBlock: 300, presetBlockMax: 2400,   // s a level that had to be left is not retried (doubles each time)
});

export function createGovernor(game) {
  const c = CONFIG;
  let avg = 1 / 60, seeded = false, seededFor = 0;
  let warm = c.warmup, settle = 0;
  let lowT = 0, highT = 0;
  let best = 0;                       // best smoothed fps seen (≈ display refresh rate)
  let clock = 0;
  let raisedAt = -1, raisedFrom = 1;  // last step up
  let ceiling = Infinity, ceilingT = 0, ceilingBackoff = c.ceilingBackoff;
  let stepFps = 0, futile = 0, futileFrom = 1, stepping = false;   // verdict on the last step down
  let blockT = 0, futileBackoff = c.futileBackoff;
  // preset memory survives reset() (a preset change resets the resolution governor through 'quality:changed')
  const preset = { name: '', lowT: 0, panicT: 0, highT: 0, steps: 0, lastChange: -1, blocked: {} };
  let presetBackoff = c.presetBlock, wallClock = 0;

  /** Presets are judged on gameplay frames only (not boot / menus / loading), and only while quality is 'auto'. */
  function presetActive() { return !!game.autoQuality && (game.mode === 'play' || game.mode === 'cutscene'); }
  function presetIndex(name) { return QUALITY_ORDER.indexOf(name); }
  function presetStep(dir) {
    const q = game.quality || {}, i = presetIndex(q.name);
    if (i < 0 || typeof game.setAutoQuality !== 'function') return false;
    const j = i + dir;
    if (j < 0 || j >= QUALITY_ORDER.length) return false;
    const next = QUALITY_ORDER[j];
    if (dir > 0) {
      // ceiling: the device default, but at least 'low' (a phone detected as potato may prove it can do low)
      const ceil = Math.max(presetIndex(game.deviceQuality || 'medium'), presetIndex('low'));
      if (j > ceil || (preset.blocked[next] || 0) > wallClock) return false;
    } else {
      preset.blocked[q.name] = wallClock + presetBackoff;
      presetBackoff = Math.min(c.presetBlockMax, presetBackoff * 2);
    }
    preset.lowT = preset.panicT = preset.highT = 0;
    preset.lastChange = wallClock; preset.steps++;
    const ok = game.setAutoQuality(next);
    preset.name = (game.quality && game.quality.name) || next;
    return ok;
  }

  /** Preset decisions, from the smoothed fps (steady phases only). */
  // view-distance stage below the lowest preset
  const DIST_MIN = 0.7, DIST_STEP = 0.12;
  let distQ = null, distBase = null;
  function setDistance(f) {
    const q = game.quality; if (!q || q.viewCap) return false;   // the user fixed the view distance
    if (distQ !== q) { distQ = q; distBase = { dd: q.drawDistance, det: q.detailDistance }; }
    f = Math.max(DIST_MIN, Math.min(1, Math.round(f * 100) / 100));
    if (Math.abs(f - gov.distance) < 0.005) return false;
    gov.distance = f;
    q.drawDistance = Math.round(distBase.dd * f); q.detailDistance = Math.round(distBase.det * Math.max(0.8, f));
    return true;
  }
  function distanceStep(dir) {
    const q = game.quality || {};
    if (presetIndex(q.name) !== 0) return false;
    if (distQ !== q) gov.distance = 1;      // a new preset object: starts at its own distances
    const ok = setDistance(gov.distance + dir * DIST_STEP);
    if (ok) { preset.lowT = preset.panicT = preset.highT = 0; warm = Math.max(warm, 2); }
    return ok;
  }

  function presetSample(realDt, fps) {
    if (!presetActive()) { preset.lowT = preset.panicT = preset.highT = 0; return; }
    preset.name = (game.quality && game.quality.name) || '';
    const atFloor = game.renderScale <= c.minScale + 0.001 || blockT > 0;
    if (fps < c.presetLowFps && atFloor) preset.lowT += realDt; else preset.lowT = Math.max(0, preset.lowT - realDt * 0.5);
    if (preset.panicT >= c.presetPanicHold || preset.lowT >= c.presetLowHold) { if (!presetStep(-1) && !distanceStep(-1)) preset.lowT = preset.panicT = 0; return; }
    const high = best > 0 ? Math.min(c.presetHighFps, best * 0.9) : c.presetHighFps;
    if (fps >= high && game.renderScale >= c.maxScale - 0.001) {
      preset.highT += realDt;
      // the view distance comes back before a preset step up is considered
      if (preset.highT >= c.presetHighHold * (gov.distance < 1 ? 0.5 : 1)) { if (!(gov.distance < 1 && distanceStep(+1)) && !presetStep(+1)) preset.highT = 0; }
    } else preset.highT = 0;
  }

  function apply(scale) {
    scale = Math.min(c.maxScale, Math.max(c.minScale, Math.round(scale * 100) / 100));
    game.setRenderScale(scale);
    gov.scale = game.renderScale;
    settle = c.settle; seeded = false; lowT = 0; highT = 0;
  }

  function stepDown(fps) {
    const scale = game.renderScale;
    if (raisedAt >= 0 && clock - raisedAt < c.relapse) {
      // the level we just tried is too heavy: go back to the known-good one and stop probing it for a while
      ceiling = scale; ceilingT = ceilingBackoff;
      ceilingBackoff = Math.min(c.ceilingBackoffMax, ceilingBackoff * 2);
      raisedAt = -1; stepping = false;
      apply(raisedFrom);
      return;
    }
    if (stepping) {
      if (fps / stepFps - 1 >= c.futileGain) { futile = 0; futileFrom = scale; } else futile++;
      if (futile >= 2) {
        // resolution is not what limits the frame rate: give the pixels back
        blockT = futileBackoff;
        futileBackoff = Math.min(c.futileBackoffMax, futileBackoff * 2);
        stepping = false; futile = 0;
        apply(futileFrom);
        return;
      }
    } else { futile = 0; futileFrom = scale; }
    if (scale <= c.minScale + 0.001) { lowT = 0; return; }
    stepping = true; stepFps = fps;
    apply(scale - c.stepDown);
  }

  function stepUp() {
    const scale = game.renderScale;
    raisedFrom = scale; raisedAt = clock; stepping = false;
    apply(scale + c.stepUp);
  }

  const gov = {
    config: c,
    preset,
    enabled: !!(game.settings && game.settings.adaptiveResolution),
    scale: game.renderScale,
    fps: 60,
    distance: 1,
    phase: 'warmup',

    /** Feed the real duration of one presented frame (seconds). */
    sample(realDt) {
      if (game.perfLock) return;   // debug/perfTest.js measures with a fixed resolution / preset
      if (!gov.enabled) { gov.phase = 'off'; return; }
      if (!(realDt > 0) || realDt > 1 || game.paused || (typeof document !== 'undefined' && document.hidden)) return;
      clock += realDt; wallClock += realDt;
      if (ceilingT > 0) ceilingT -= realDt;
      if (blockT > 0) blockT -= realDt;
      if (warm > 0) { warm -= realDt; gov.phase = 'warmup'; return; }
      // panic tracker on raw frame times: keeps counting through the resolution governor's settle phases
      if (presetActive()) {
        if (realDt > 1 / c.presetPanicFps) preset.panicT += realDt; else preset.panicT = Math.max(0, preset.panicT - realDt);
        if (preset.panicT >= c.presetPanicHold) {
          // nothing left to give up (lowest preset, shortest view): let the resolution governor keep working
          if (!presetStep(-1) && !distanceStep(-1)) preset.panicT = 0;
          else return;
        }
      }
      if (settle > 0) { settle -= realDt; gov.phase = 'settle'; return; }
      if (!seeded) { avg = realDt; seeded = true; seededFor = 0; } else avg += (realDt - avg) * (1 - Math.exp(-realDt / c.smoothing));
      seededFor += realDt;
      const fps = 1 / avg;
      gov.fps = fps;
      gov.scale = game.renderScale;
      if (seededFor > 1 && fps > best) best = Math.min(fps, 240);   // only trust a converged average
      if (raisedAt >= 0 && clock - raisedAt >= c.relapse) {
        // the last raise held: that level is fine again
        if (gov.scale >= ceiling - 0.001) { ceiling = Infinity; ceilingBackoff = c.ceilingBackoff; }
        raisedAt = -1;
      }
      gov.phase = blockT > 0 ? 'backoff' : 'steady';
      if (seededFor > 1) presetSample(realDt, fps);
      if (warm > 0 || settle > 0) return;     // a preset change just reset everything

      const high = best > 0 ? Math.min(c.highFps, best * 0.955) : c.highFps;
      if (fps < c.lowFps && blockT <= 0) {
        highT = 0;
        lowT += realDt;
        if (lowT >= c.lowHold) stepDown(fps);
      } else if (fps > high && (fps >= c.lowFps || blockT > 0)) {
        lowT = 0; stepping = false;
        if (gov.scale < c.maxScale - 0.001 && (ceilingT <= 0 || gov.scale + c.stepUp < ceiling - 0.001)) {
          highT += realDt;
          if (highT >= c.highHold) stepUp();
        } else highT = 0;
      } else {
        // dead band: hold the current resolution
        lowT = 0; highT = 0; stepping = false;
      }
    },

    /** Ignore the next `seconds` of frames (known hitch: rebuild, tab switch). */
    hold(seconds) { if (seconds > settle) settle = seconds; seeded = false; lowT = 0; highT = 0; },

    /** Forget everything and start a fresh warm-up. Does not touch the current render scale. */
    reset() {
      avg = 1 / 60; seeded = false; seededFor = 0; warm = c.warmup; settle = 0; lowT = 0; highT = 0; best = 0; clock = 0;
      raisedAt = -1; raisedFrom = 1; ceiling = Infinity; ceilingT = 0; ceilingBackoff = c.ceilingBackoff;
      stepFps = 0; futile = 0; futileFrom = 1; stepping = false; blockT = 0; futileBackoff = c.futileBackoff;
      gov.scale = game.renderScale; gov.fps = 60; gov.phase = gov.enabled ? 'warmup' : 'off';
      if (game.quality !== distQ) gov.distance = 1;     // a preset change brings its own distances
    },

    /** Turning the governor off hands the full resolution back. */
    setEnabled(on) {
      on = !!on;
      if (on === gov.enabled) return;
      gov.enabled = on;
      if (!on && game.renderScale < c.maxScale) game.setRenderScale(c.maxScale);
      gov.reset();
    },
  };
  return gov;
}
