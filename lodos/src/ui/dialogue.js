// Subtitles: queued dialogue lines above the bottom controls. subtitle(who, text, seconds?) → Promise that resolves
// when the line ends or is skipped (input action 'skip', Enter, or a tap on the line). Honours settings.subtitles:
// with subtitles off nothing is drawn but lines keep their timing and still resolve.
// Beyond the contract: update(realDt), skip() → bool, clear() (resolves everything pending), active (getter), dispose().
// Voice-over: when a line is shown, game.audio.voice({ speaker: who, text }) plays its bundled Turkish recording (if
// there is one). The line then lasts max(voice duration + 0.3 s, reading time, explicit seconds); skipping / clearing
// the line stops the voice; while the recording is still loading the countdown waits (≤ 1.5 s).
// readingSeconds(text) is exported (reading time used when no duration is given).
import { h, str, num } from './uiDom.js';

const MIN_SEC = 1.6, MAX_SEC = 9;
/** Reading time from length: ~15 characters per second plus a beat. */
const autoSeconds = (text) => Math.max(MIN_SEC, Math.min(MAX_SEC, 1.1 + text.length / 15));
export const readingSeconds = autoSeconds;
const VOICE_TAIL = 0.3, VOICE_WAIT = 1.5;

export function createDialogue(game, stackEl) {
  const wrap = h('div', 'lh-subs');
  const box = h('div', 'lh-sub');
  const whoEl = h('b'), textEl = h('span');
  box.append(whoEl, textEl);
  wrap.appendChild(box);
  stackEl.insertBefore(wrap, stackEl.firstChild);

  const queue = []; // { who, text, seconds, resolve }
  let cur = null, t = 0, gap = 0, lastSkip = -1, wait = 0;

  function startVoice(line) {
    const audio = game.audio;
    if (!audio || audio.isStub || typeof audio.voice !== 'function') return;
    try { line.voice = audio.voice({ speaker: line.who, text: line.text }) || null; } catch (err) { line.voice = null; }
    if (line.voice) line.seconds = Math.max(line.seconds, line.voice.duration + VOICE_TAIL);
  }
  function stopVoice(line) {
    if (line && line.voice) { try { line.voice.stop(0.08); } catch (err) { /* gone */ } line.voice = null; }
  }

  function show(line) {
    startVoice(line);
    cur = line; t = line.seconds; wait = VOICE_WAIT;
    const on = game.settings.subtitles !== false;
    if (on) {
      whoEl.textContent = line.who;
      whoEl.style.display = line.who ? '' : 'none';
      textEl.textContent = line.text;
      box.classList.remove('on');
      void box.offsetWidth;
      box.classList.add('on');
    } else box.classList.remove('on');
  }

  function finish() {
    const line = cur;
    cur = null;
    stopVoice(line);
    if (!queue.length) box.classList.remove('on');
    gap = 0.12;
    if (line) line.resolve();
  }

  function subtitle(who, text, seconds) {
    const line = {
      who: str(who, ''), text: str(text, ''), seconds: 0, resolve: null, voice: null,
    };
    line.seconds = num(seconds, 0) > 0 ? seconds : autoSeconds(line.text);
    const p = new Promise((res) => { line.resolve = res; });
    if (!line.text) { line.resolve(); return p; }
    queue.push(line);
    if (!cur && gap <= 0) show(queue.shift());
    return p;
  }

  /** Skip the current line. Debounced so one key press never eats two lines. */
  function skip() {
    if (!cur) return false;
    const now = game.time.realElapsed;
    if (now - lastSkip < 0.2 && lastSkip >= 0) return false;
    if (cur.seconds - t < 0.15) return false; // the line has barely appeared
    lastSkip = now;
    finish();
    return true;
  }

  function clear() {
    const pending = queue.splice(0);
    const line = cur;
    cur = null; box.classList.remove('on');
    stopVoice(line);
    if (line) line.resolve();
    for (const l of pending) l.resolve();
  }

  function update(realDt) {
    if (game.paused) return;
    if (cur) {
      if (cur.voice && cur.voice.pending && wait > 0) { wait -= realDt; return; }   // recording still loading
      t -= realDt;
      if (t <= 0) finish();
    } else if (queue.length) {
      gap -= realDt;
      if (gap <= 0) show(queue.shift());
    } else if (gap > 0) gap -= realDt;
  }

  // Tap-to-skip is detected at the window (capture phase): the touch layer sits above the HUD and receives the pointer
  // itself, so the line cannot rely on being the event target. A tap = short press that stays on the line.
  let tapId = -1, tapX = 0, tapY = 0, tapAt = 0;
  const onLine = (e) => {
    if (!cur || document.pointerLockElement || !box.classList.contains('on')) return false;
    const r = box.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  const onDown = (e) => {
    if (e.isPrimary === false || !onLine(e)) { tapId = -1; return; }
    tapId = e.pointerId; tapX = e.clientX; tapY = e.clientY; tapAt = performance.now();
  };
  const onUp = (e) => {
    if (e.pointerId !== tapId) return;
    tapId = -1;
    if (performance.now() - tapAt < 400 && Math.abs(e.clientX - tapX) < 14 && Math.abs(e.clientY - tapY) < 14 && onLine(e)) skip();
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);

  return {
    subtitle, skip, clear, update,
    get active() { return !!cur || queue.length > 0; },
    dispose() { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('pointerup', onUp, true); clear(); wrap.remove(); },
  };
}
