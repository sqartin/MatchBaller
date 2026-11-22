// Adaptive resolution governor used by fx/postfx.js. Watches a smoothed frame time and drives game.setRenderScale().
//   - fps below ~42 for a while  → scale −0.10 (floor 0.55)
//   - fps above ~57 for a while  → scale +0.05 (ceiling 1); on displays that refresh slower than 60 Hz the
//     "fast enough" mark follows the best frame rate seen (so a 50 Hz panel can still recover)
//   - ignores the first 4 s, paused / hidden frames and the hitch that follows every resolution change
//   - no oscillation: a raise that immediately has to be undone marks that level as a ceiling for a growing back-off
//   - no pointless blur: when two steps down do not buy frame rate (30 fps battery cap, CPU-bound scene) the scale
//     is restored and stepping down is suspended for a growing back-off
//
// API: createGovernor(game) → { enabled, scale, fps, phase ('off' | 'warmup' | 'settle' | 'steady' | 'backoff'),
//                               sample(realDt), setEnabled(bool), reset(), hold(seconds), config }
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
    enabled: !!(game.settings && game.settings.adaptiveResolution),
    scale: game.renderScale,
    fps: 60,
    phase: 'warmup',

    /** Feed the real duration of one presented frame (seconds). */
    sample(realDt) {
      if (!gov.enabled) { gov.phase = 'off'; return; }
      if (!(realDt > 0) || realDt > 1 || game.paused || (typeof document !== 'undefined' && document.hidden)) return;
      clock += realDt;
      if (ceilingT > 0) ceilingT -= realDt;
      if (blockT > 0) blockT -= realDt;
      if (warm > 0) { warm -= realDt; gov.phase = 'warmup'; return; }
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
