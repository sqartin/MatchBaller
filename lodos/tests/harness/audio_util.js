// Shared helpers for the audio harness entries: offline rendering through the real mixer, signal metrics,
// waveform / spectrogram drawing on a 2D canvas.
import { createRig, measureMakeup, newOfflineContext, renderOffline, Patch } from '../../src/audio/synth.js';
import { SFX, renderSfx } from '../../src/audio/sfx.js';
import { LOOPS } from '../../src/audio/loops.js';

export const SR = 44100;

/** Offline context + the production mixer (default settings volumes). */
export async function offlineRig(seconds, opts = {}) {
  const ctx = newOfflineContext(2, seconds, SR);
  const rig = createRig(ctx, { makeup: await measureMakeup(), seed: 4711, ...opts });
  return { ctx, rig, render: () => renderOffline(ctx) };
}

/** A banked one-shot played exactly like audio.js does (dry → bus, send → outdoor reverb). */
export async function renderShot(name, variant = 0, tail = 1.0) {
  const def = SFX[name];
  const buf = await renderSfx(name, variant);
  const o = await offlineRig(def.dur + tail);
  const src = o.ctx.createBufferSource(); src.buffer = buf;
  const g = o.ctx.createGain(); src.connect(g); g.connect(o.rig.buses[def.bus]);
  const send = o.ctx.createGain(); send.gain.value = def.reverb; g.connect(send); send.connect(o.rig.reverbIn);
  src.start(0.02);
  return o.render();
}

export async function renderLoop(name, seconds = 2, pitchAt = null) {
  const def = LOOPS[name];
  const o = await offlineRig(seconds);
  const p = new Patch(o.rig, 99);
  const out = p.gain(def.gain, o.rig.buses.sfx);
  if (def.reverb > 0) out.connect(p.gain(def.reverb, o.rig.reverbIn));
  const ctl = def.build(p, out, p.rand);
  if (pitchAt) for (const [t, v] of pitchAt) ctl.pitch(v, t, 0.06);
  return o.render();
}

// ------------------------------------------------------------------------------------------ FFT + metrics
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
const N = 2048;
const hann = new Float32Array(N); for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
const re = new Float32Array(N), im = new Float32Array(N);
/** Magnitude spectrum (N/2 bins) of the mono mix at sample `at`. */
function spectrumAt(buf, at, out) {
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  for (let i = 0; i < N; i++) { const k = at + i; re[i] = k >= 0 && k < L.length ? (L[k] + R[k]) * 0.5 * hann[i] : 0; im[i] = 0; }
  fft(re, im);
  for (let i = 0; i < N / 2; i++) out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]) / (N / 4);
  return out;
}

/** duration, peak, rms, loud (max 50 ms RMS), dc, clipped %, spectral centroid (Hz), NaN count. */
export function analyze(buf) {
  const n = buf.length, chs = buf.numberOfChannels, sr = buf.sampleRate;
  let peak = 0, sum = 0, dc = 0, clipped = 0, nan = 0, loud = 0;
  const win = Math.floor(sr * 0.05);
  for (let c = 0; c < chs; c++) {
    const d = buf.getChannelData(c);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const v = d[i];
      if (v !== v || v === Infinity || v === -Infinity) { nan++; continue; }
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      if (a >= 0.999) clipped++;
      sum += v * v; dc += v;
      acc += v * v;
      if (i >= win) { const o = d[i - win]; acc -= o * o; }
      if (i >= win - 1) { const r = acc / win; if (r > loud) loud = r; }
    }
  }
  const mag = new Float32Array(N / 2), spec = new Float32Array(N / 2);
  const frames = Math.min(48, Math.max(1, Math.floor(n / N)));
  for (let f = 0; f < frames; f++) { spectrumAt(buf, Math.floor((n - N) * (frames === 1 ? 0 : f / (frames - 1))), spec); for (let i = 0; i < N / 2; i++) mag[i] += spec[i]; }
  let num = 0, den = 0;
  for (let i = 1; i < N / 2; i++) { num += mag[i] * i * sr / N; den += mag[i]; }
  // length of the audible part (last sample above -60 dB)
  let last = 0;
  for (let c = 0; c < chs; c++) { const d = buf.getChannelData(c); for (let i = n - 1; i > last; i--) if (Math.abs(d[i]) > 0.001) { last = i; break; } }
  return {
    dur: +(last / sr).toFixed(2), peak: +peak.toFixed(3), rms: +Math.sqrt(sum / (n * chs)).toFixed(4), loud: +Math.sqrt(Math.max(0, loud)).toFixed(3),
    dc: +(dc / (n * chs)).toFixed(5), clip: +(100 * clipped / (n * chs)).toFixed(3), cent: Math.round(den > 0 ? num / den : 0), nan,
  };
}

export function row(name, m) {
  return `${name.padEnd(22)} dur ${String(m.dur).padStart(5)}  peak ${m.peak.toFixed(3)}  rms ${m.rms.toFixed(4)}  loud ${m.loud.toFixed(3)}  dc ${m.dc.toFixed(5)}  clip% ${m.clip}  centroid ${String(m.cent).padStart(5)} Hz`;
}

/** Generic health assertions → list of problems (empty = fine). */
export function check(name, m, { minRms = 1e-4, maxDc = 0.02 } = {}) {
  const bad = [];
  if (m.nan) bad.push(`${name}: ${m.nan} NaN samples`);
  if (!(m.rms > minRms)) bad.push(`${name}: silent (rms ${m.rms})`);
  if (!(m.peak < 1)) bad.push(`${name}: peak ${m.peak} >= 1`);
  if (m.clip > 0) bad.push(`${name}: ${m.clip}% clipped`);
  if (Math.abs(m.dc) > maxDc) bad.push(`${name}: DC offset ${m.dc}`);
  return bad;
}

// ------------------------------------------------------------------------------------------ drawing
export function makeCanvas() {
  let c = document.getElementById('audio-canvas');
  if (!c) {
    c = document.createElement('canvas'); c.id = 'audio-canvas';
    c.width = window.innerWidth; c.height = window.innerHeight;
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#0b1118';
    document.body.appendChild(c);
  }
  const g = c.getContext('2d');
  g.fillStyle = '#0b1118'; g.fillRect(0, 0, c.width, c.height);
  return { c, g };
}
function heat(v) {            // 0..1 → dark blue → teal → yellow → white
  v = Math.max(0, Math.min(1, v));
  const r = Math.round(255 * Math.min(1, Math.max(0, v * 2.4 - 0.9)));
  const gg = Math.round(255 * Math.min(1, Math.max(0, v * 1.7 - 0.25)));
  const b = Math.round(255 * Math.min(1, Math.max(0, v < 0.5 ? v * 1.6 + 0.08 : 1.3 - v * 0.9)));
  return [r, gg, b];
}
/** Waveform (top third) + log-frequency spectrogram (40 Hz – 16 kHz, -90..-10 dB) in the box x, y, w, h. */
export function drawPanel(g, buf, x, y, w, h, label) {
  const sr = buf.sampleRate, n = buf.length, L = buf.getChannelData(0);
  const wh = Math.floor(h * 0.32), sh = h - wh - 2;
  g.fillStyle = '#101a24'; g.fillRect(x, y, w, wh);
  g.strokeStyle = '#3fe0c5'; g.lineWidth = 1; g.beginPath();
  for (let px = 0; px < w; px++) {
    const a = Math.floor(px / w * n), b = Math.max(a + 1, Math.floor((px + 1) / w * n));
    let lo = 1, hi = -1;
    for (let i = a; i < b; i++) { const v = L[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    g.moveTo(x + px + 0.5, y + wh / 2 - hi * wh / 2); g.lineTo(x + px + 0.5, y + wh / 2 - lo * wh / 2 + 1);
  }
  g.stroke();
  const img = g.createImageData(w, sh), spec = new Float32Array(N / 2);
  const fLo = Math.log(40), fHi = Math.log(16000);
  for (let px = 0; px < w; px++) {
    spectrumAt(buf, Math.floor(px / w * n) - N / 2, spec);
    for (let py = 0; py < sh; py++) {
      const f = Math.exp(fHi - (py / sh) * (fHi - fLo)), bin = f * N / sr;
      const i0 = Math.min(N / 2 - 2, Math.floor(bin)), fr = bin - i0;
      const m = spec[i0] * (1 - fr) + spec[i0 + 1] * fr;
      const db = 20 * Math.log10(m + 1e-9);
      const col = heat((db + 90) / 80), o = (py * w + px) * 4;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, x, y + wh + 2);
  g.fillStyle = '#e8f2f5'; g.font = '11px monospace'; g.textBaseline = 'top';
  g.fillText(label, x + 4, y + 3);
}
/** Lay panels out on a grid and draw them. items: [{ label, buf }] */
export function drawGrid(items, cols) {
  const { c, g } = makeCanvas();
  const rows = Math.ceil(items.length / cols), pad = 6;
  const w = Math.floor((c.width - pad * (cols + 1)) / cols), h = Math.floor((c.height - pad * (rows + 1)) / rows);
  items.forEach((it, i) => drawPanel(g, it.buf, pad + (i % cols) * (w + pad), pad + Math.floor(i / cols) * (h + pad), w, h, it.label));
}
