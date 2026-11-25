// Streamed music deck (wave 3, mobile crackle fix).
//
// The generative Kit (music.js) used to run live: ~25 oscillators / noise sources, ~20 filters, delays and ~150
// AudioParam events per second on the real-time audio thread — on phones that alone could overrun the audio
// callback (crackling). A MusicStream keeps the SAME arranger and band but renders it ahead of time in segments of
// whole bars, each in its own OfflineAudioContext (rendered off the audio thread), and plays the results back as
// overlapping BufferSources. Segment joins: notes started in a segment ring out in its tail (overlap-add); the
// continuous parts (pad, vinyl noise) cross-fade over 40 ms at the seam; a lead note held across the join is released.
//
//   new MusicStream(ctx, dest, id, { radio, seed, startSection, sampleRate }) — Kit-compatible surface for audio.js:
//     id, start(t, fadeIn), schedule(until, now) (pumps rendering), fade(t, level, seconds), dispose(), info(),
//     sources (live BufferSources), rendering (bool)
import { Kit } from './music.js';
import { createRig, newOfflineContext, renderOffline } from './synth.js';

const TAIL = 2.5;              // seconds rendered after each segment (reverb / delay / release tails)
const TAIL_FADE = 0.8;         // end-of-tail fade (a long delay feedback is cut smoothly)
const AHEAD = 4;               // keep this much rendered music queued ahead of the play head (s)
const SEG_SECONDS = 8;         // target segment length (whole bars)

export class MusicStream {
  constructor(ctx, dest, id, opts = {}) {
    this.ctx = ctx; this.id = id;
    this.kit = new Kit(null, id, null, { seed: opts.seed, startSection: opts.startSection, radio: opts.radio });
    this.sr = opts.sampleRate || Math.min(48000, ctx.sampleRate);
    this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(dest);
    const barDur = this.kit.stepDur * 16;
    this.barsPerSeg = Math.max(2, Math.round(SEG_SECONDS / barDur));
    this.firstBars = Math.min(2, this.barsPerSeg);      // short first segment: music starts quickly
    this.segStep = 0;          // step index where the next segment starts
    this.segIndex = 0;
    this.t0 = -1;              // context time of music time 0 (set when the first segment arrives)
    this.rendering = false; this.disposed = false; this.failed = false;
    this.live = [];            // playing BufferSources
    this.fadeIn = 0.5;
    this.started = false;
  }
  get sources() { return this.live.length; }
  info() { return { id: this.id, bar: this.kit.bar, section: this.kit.sec ? this.kit.sec.name : null, segments: this.segIndex }; }

  start(t, fadeIn = 0.6) { this.fadeIn = fadeIn; this.started = true; this._render(); }
  fade(t, level, seconds) {
    const g = this.out.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.setTargetAtTime(level, t, Math.max(0.01, seconds / 3));
  }
  /** Pump: render the next segment when the queue runs short. `until` is unused (kept for the Kit interface). */
  schedule(until, now) {
    if (!this.started || this.disposed || this.rendering || this.failed) return;
    if (this.t0 < 0) return;
    const nextStart = this.t0 + this.segStep * this.kit.stepDur;
    if (nextStart - (now === undefined ? this.ctx.currentTime : now) < AHEAD) this._render();
  }
  _render() {
    if (this.rendering || this.disposed) return;
    this.rendering = true;
    const kit = this.kit, bars = this.segIndex === 0 ? this.firstBars : this.barsPerSeg;
    const startStep = this.segStep, endStep = startStep + bars * 16;
    const segDur = bars * 16 * kit.stepDur;
    const octx = newOfflineContext(2, segDur + TAIL, this.sr);
    if (!octx) { this.rendering = false; this.failed = true; return; }
    try {
      const rig = createRig(octx, { bare: true });
      kit.rebind(rig, octx.destination, startStep * kit.stepDur, this.segIndex > 0);
      kit.scheduleSteps(endStep);
      kit.closeSegment(segDur);
    } catch (err) { this.rendering = false; this.failed = true; return; }
    const index = this.segIndex++;
    this.segStep = endStep;
    renderOffline(octx).then((buf) => {
      this.rendering = false;
      if (this.disposed) return;
      // fade the very end of the tail (long delay feedback)
      const n = buf.length, f = Math.min(n, Math.floor(TAIL_FADE * buf.sampleRate));
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f; }
      this._play(buf, startStep, index);
      this.schedule();
    }, () => { this.rendering = false; this.failed = true; });
  }
  _play(buf, startStep, index) {
    const ctx = this.ctx, now = ctx.currentTime;
    if (this.t0 < 0) {
      this.t0 = now + 0.04;
      const g = this.out.gain;
      g.cancelScheduledValues(now); g.setValueAtTime(0, now); g.setTargetAtTime(1, this.t0, Math.max(0.01, this.fadeIn / 3));
    }
    const at = this.t0 + startStep * this.kit.stepDur;
    let offset = 0, when = at;
    if (at < now + 0.01) { offset = now + 0.01 - at; when = now + 0.01; }       // late (stalled device): join mid-way
    if (offset >= buf.duration - 0.05) return;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(this.out);
    src.onended = () => {
      try { src.disconnect(); } catch (err) { /* gone */ }
      const i = this.live.indexOf(src); if (i >= 0) { this.live[i] = this.live[this.live.length - 1]; this.live.pop(); }
    };
    src.start(when, offset);
    this.live.push(src);
    if (index === 0) this.schedule();
  }
  dispose() {
    this.disposed = true;
    for (let i = 0; i < this.live.length; i++) { const s = this.live[i]; s.onended = null; try { s.stop(); s.disconnect(); } catch (err) { /* gone */ } }
    this.live.length = 0;
    try { this.out.disconnect(); } catch (err) { /* gone */ }
  }
}
