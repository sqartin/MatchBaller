// Voice-over in story dialogue: the voice index loads, mission 1's intro lines play their Turkish recording, subtitle
// duration = max(voice + 0.3 s, reading time), skipping a line stops its voice, pause suspends / resumes, no errors.
//   node tools/harness.mjs tests/harness/voice_story.js --seconds 120 --shots 1
import { bootStory } from './mission_common.js';
import { readingSeconds } from '../../src/ui/dialogue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { game, R, check, yieldNow } = await bootStory({ ai: false });
const { audio, ui, flow } = game;
const out = { lines: [] };
try {
  audio.unlock();
  const ok = await audio.voices.ready;
  for (let i = 0; i < 50 && !audio.unlocked; i++) await sleep(50);
  check('voices available', ok && audio.voices.available && audio.voices.count > 60, audio.voices.stats());
  check('audio unlocked', audio.unlocked, audio.stats().state);
  out.count = audio.voices.count;

  // a known line resolves by speaker + text; unknown text → null (graceful)
  check('find intro line', !!audio.voices.find('Deniz', 'İstanbul. Evim. Maalesef.'), null);
  check('unknown line → null', audio.voice({ speaker: 'Deniz', text: 'yok böyle bir replik' }) === null, null);

  // spy on voice starts (sim time)
  const starts = [];
  const orig = audio.voice;
  audio.voice = (ref, o) => { const h = orig(ref, o); if (h) starts.push({ h, at: game.time.elapsed, text: h.text, spatial: h.spatial }); return h; };

  // subtitle timing tracker (sim time): text → [shownAt, hiddenAt]
  const box = document.querySelector('.lh-sub');
  const seen = new Map(); let curText = null;
  const track = () => {
    const on = box && box.classList.contains('on'), txt = on ? box.querySelector('span').textContent : null;
    if (txt !== curText) {
      if (curText && seen.has(curText)) seen.get(curText)[1] = game.time.elapsed;
      if (txt && !seen.has(txt)) seen.set(txt, [game.time.elapsed, null]);
      curText = txt;
    }
  };
  /** advance in small slices, in (roughly) real time so the audio clock and fetches progress too */
  async function run(sec, until) {
    for (let t = 0; t < sec; t += 0.05) { game.advance(0.05); track(); await yieldNow(); await sleep(8); if (until && until()) return true; }
    return false;
  }

  flow.startup({}); await run(0.5);
  flow.newGame();
  // first line: Deniz, intro shot 1
  const first = 'Beş yıl. Üsküdar vapuru aynı vapur, martılar aynı martılar. Bir tek ben biraz daha borçluyum.';
  await run(8, () => starts.length > 0);
  check('intro line voice started', starts.length > 0 && starts[0].text === first && !starts[0].spatial, starts.map((s) => s.text));
  if (starts[0]) {
    let peak = 0;
    for (let i = 0; i < 12; i++) { await run(0.1); const m = audio.meter(); if (m.peak > peak) peak = m.peak; }
    out.firstPeak = +peak.toFixed(3);
    check('voice is audible (meter)', peak > 0.01, peak);
    check('voice playing (not pending)', starts[0].h.playing && !starts[0].h.pending, { playing: starts[0].h.playing, pending: starts[0].h.pending });
    // pause: suspended, resumes later
    game.setPaused(true); await sleep(200);
    const vPaused = audio.voices.list.find((v) => v === starts[0].h);
    check('voice suspended while paused', vPaused && vPaused.src === null && vPaused.playing, null);
    game.setPaused(false); await sleep(100);
    check('voice resumed', vPaused && vPaused.src !== null, null);
  }
  await run(14, () => seen.has(first) && seen.get(first)[1] !== null);
  await __shot('intro_line');
  // second intro line: 'İstanbul. Evim. Maalesef.'
  await run(10, () => starts.length > 1);
  await run(6, () => [...seen.values()].filter((v) => v[1] !== null).length >= 2);

  for (const s of starts.slice(0, 2)) {
    const span = seen.get(s.text);
    const expect = Math.max(s.h.duration + 0.3, readingSeconds(s.text));
    const got = span && span[1] !== null ? span[1] - span[0] : null;
    out.lines.push({ text: s.text.slice(0, 40), voice: s.h.duration, expect: +expect.toFixed(2), subtitle: got && +got.toFixed(2) });
    // the cutscene's own minimum shot time does not affect the subtitle; allow the frame step + gap
    check('subtitle synced: ' + s.text.slice(0, 20), got !== null && Math.abs(got - expect) < 0.25, { got, expect });
  }

  // skip a line → its voice stops. Next voiced lines: the phone call from Rıza
  const n0 = starts.length;
  await run(25, () => starts.length > n0);
  const sk = starts[n0];
  check('phone line voiced (Rıza)', !!sk && sk.h.speaker === 'Rıza Usta', sk && sk.text);
  if (sk) {
    await run(0.6);
    const before = sk.h.playing;
    const skipped = ui.dialogue.skip();
    await run(0.15);
    check('skip stops the voice', before && skipped && !sk.h.playing, { before, skipped, after: sk.h.playing });
  }
  await run(6);
  out.starts = starts.length;
  out.voiceStats = audio.voices.stats();
  out.audio = audio.stats();
} catch (e) { R.fails.push('exception: ' + (e && e.stack || e)); }
check('no game errors', game.errors.length === 0, game.errors.slice(0, 3).map((e) => String(e.message || e)));
window.__harnessResult = { fails: R.fails, ...out };
window.__harnessDone = true;
