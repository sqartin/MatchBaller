// Lightweight CPU profiler for the system registry (wave 3 perf).
// game.profiler.enabled (off by default; the HUD turns it on while settings.showFps is on, tests set it directly).
// When enabled, Game._call / tick time every system hook, the physics step and the render call with performance.now()
// into per-key accumulators (no allocation per frame: one record object per key, created the first time it is seen).
//   profiler.rec(key, ms)                        add a manual section (e.g. inside a system; only while enabled)
//   profiler.frames                              frames since reset()
//   profiler.table() → [{ key, avg, max, calls }] sorted by avg ms per frame (desc)
//   profiler.top(n) → 'sys 1.2 · sys 0.8 …'      short string for the FPS overlay
//   profiler.reset()
//   profiler.longFrames                          frames whose total CPU (hooks + physics + render JS) exceeded 16.7 ms
//   profiler.initMs { system: ms }               wall time of every system's init() (+ 'assets'), always recorded
export function createProfiler() {
  const recs = new Map();
  const list = [];
  const prof = {
    enabled: false,
    frames: 0,
    longFrames: 0,
    initMs: {},
    frameMs: 0,
    _frameStart: 0,
    rec(key, ms) {
      let r = recs.get(key);
      if (!r) { r = { key, sum: 0, max: 0, calls: 0, frameSum: 0 }; recs.set(key, r); list.push(r); }
      r.sum += ms; r.calls++; r.frameSum += ms;
    },
    frameBegin() { prof._frameStart = performance.now(); },
    frameEnd() {
      const ms = performance.now() - prof._frameStart;
      prof.frames++;
      prof.frameMs += ms;
      if (ms > 16.7) prof.longFrames++;
      for (let i = 0; i < list.length; i++) { const r = list[i]; if (r.frameSum > r.max) r.max = r.frameSum; r.frameSum = 0; }
    },
    reset() {
      for (let i = 0; i < list.length; i++) { const r = list[i]; r.sum = 0; r.max = 0; r.calls = 0; r.frameSum = 0; }
      prof.frames = 0; prof.longFrames = 0; prof.frameMs = 0;
    },
    table() {
      const n = Math.max(1, prof.frames);
      return list.filter((r) => r.calls > 0)
        .map((r) => ({ key: r.key, avg: +(r.sum / n).toFixed(3), max: +r.max.toFixed(2), calls: r.calls }))
        .sort((a, b) => b.avg - a.avg);
    },
    top(k = 4) {
      const n = Math.max(1, prof.frames);
      const t = list.filter((r) => r.calls > 0).sort((a, b) => b.sum - a.sum).slice(0, k);
      return t.map((r) => `${r.key} ${(r.sum / n).toFixed(1)}`).join(' · ');
    },
  };
  return prof;
}
