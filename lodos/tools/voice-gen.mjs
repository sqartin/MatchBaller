// Offline Turkish voice-over generator (ElevenLabs TTS) → assets/voice/<id>.mp3 + assets/voice/index.json.
// The API key NEVER ships: this script runs on a dev machine whose network proxy injects it (no auth header is sent
// from here). The game only ever plays the bundled mp3 files (src/audio/voice.js).
//
//   node tools/voice-gen.mjs                 generate everything missing (story lines first, then ambient barks)
//   node tools/voice-gen.mjs --dry           list what would be generated + the character count, send nothing
//   node tools/voice-gen.mjs --budget 8000   hard cap on characters sent in THIS run (default 8000)
//   node tools/voice-gen.mjs --audition      one short line per candidate voice of the main cast → scratch dir
//   node tools/voice-gen.mjs --only story|ambient
//
// Lines
//   story:   every { who: X, text: '...' } and m.say(X, '...') in src/story/data/m*.js (template literals are skipped —
//            their text is dynamic). speaker = the cast name (Deniz, Rıza Usta, …).
//   ambient: AMBIENT below; speaker = a voice-set key (civ_m_young, cop, gang, …) used by src/audio/voiceBarks.js.
// id = FNV-1a 32 hex of `speaker \n text` (stable). Existing files are never regenerated (content-addressed cache);
// changing a voice assignment does not regenerate either — delete the file to force it.
// index.json { [id]: { file, speaker, text, duration, kind: 'story'|'ambient', tag? } }  (+ "_meta" is NOT written here;
// usage is tallied in assets/voice/usage.json, which build.mjs does not copy).
// Errors: 401 / 402 / 429 or a quota message stop the run cleanly; what was generated so far is kept and indexed.
import { readFile, writeFile, readdir, mkdir, stat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'assets', 'voice');
const argv = process.argv.slice(2);
const flag = (k) => argv.includes('--' + k);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };

const API = 'https://api.elevenlabs.io/v1/text-to-speech/';
const MODEL = 'eleven_multilingual_v2';
const FORMAT = 'mp3_22050_32';

// ---- premade voices (free plan) -----------------------------------------------------------------------------------
export const VOICES = {
  Roger: 'CwhRBWXzGAHq8TQ4Fs17', Sarah: 'EXAVITQu4vr4xnSDxMaL', Laura: 'FGY2WhTYpPnrIDTdsKH5', Charlie: 'IKne3meq5aSn9XLyUdCD',
  George: 'JBFqnCBsd6RMkjVDRZzb', Callum: 'N2lVS1w4EtoT3dr4eOWO', River: 'SAz9YHcvj6GT2YYXdXww', Harry: 'SOYHLrjzK2X1ezoPC6cr',
  Liam: 'TX3LPaxmHKxFdv7VOQHJ', Alice: 'Xb7hH8MSUJpSbSDYk0k2', Matilda: 'XrExE9yKIg1WjnnlVkGX', Will: 'bIHbv24MWmeRgasZH58o',
  Jessica: 'cgSgspJ2msm6clMCkdW9', Eric: 'cjVigY5qzO86Huf0OWal', Bella: 'hpp4J3VqNfWAUOO0d1Us', Chris: 'iP95p4xoKVk53GoZ742B',
  Brian: 'nPczCjzI2devNBz1zQrb', Daniel: 'onwK4e9ZLuTAKqWW03F9', Lily: 'pFZP5JQG7iQjIQuC4Bku', Adam: 'pNInz6obpgDQGcFmaJgB',
  Bill: 'pqHfZKP75CvOlQylNhV4',
};

// ---- casting (speaker → premade voice name + voice settings) ------------------------------------------------------
const CAST = {
  'Deniz': { voice: 'Liam', stability: 0.45 },
  'Rıza Usta': { voice: 'Bill', stability: 0.5 },
  'Selin': { voice: 'Sarah', stability: 0.45 },
  'Baron': { voice: 'Brian', stability: 0.55, style: 0.2 },
  'Komiser Tekin': { voice: 'Matilda', stability: 0.55 },
  // ambient voice sets (src/audio/voiceBarks.js picks the set from the character's look: sex / age, cop, gang)
  civ_m_young: { voice: 'Charlie' },
  civ_m_adult: { voice: 'Eric' },
  civ_m_old: { voice: 'George' },
  civ_f_young: { voice: 'Laura' },
  civ_f_adult: { voice: 'Lily' },
  civ_f_old: { voice: 'Alice', stability: 0.6 },
  cop: { voice: 'Callum', stability: 0.4 },
  gang: { voice: 'Will', stability: 0.35, style: 0.3 },
};

// Audition candidates for the main cast: one real story line each, so the winner's file is reused as the asset.
const AUDITION = {
  'Deniz': { text: 'İstanbul. Evim. Maalesef.', voices: ['Liam', 'Charlie', 'Will'] },
  'Selin': { text: 'Aynada iki siyah Meltem. Baron selam yollamış.', voices: ['Jessica', 'Sarah'] },
  'Baron': { text: 'Yeter! Yeter… Dur.', voices: ['Brian', 'Adam'] },
  'Komiser Tekin': { text: null, voices: ['Alice', 'Matilda'] },  // shortest Tekin line, filled at run time
};

// ---- ambient lines (tag = bark category for voiceBarks.js) --------------------------------------------------------
const AMB = (speaker, tag, ...texts) => texts.map((text) => ({ speaker, tag, text }));
const AMBIENT = [
  // first: the smallest useful set (one greeting per sex / age band, one scream, one cop shout) — generated first
  // when the monthly quota is nearly gone
  ...AMB('civ_m_adult', 'greet', 'Merhaba!', 'Kolay gelsin.'),
  ...AMB('civ_f_adult', 'greet', 'Merhaba!'),
  ...AMB('civ_m_old', 'greet', 'Selamünaleyküm.'),
  ...AMB('cop', 'chase', 'Dur! Polis!'),
  ...AMB('civ_f_young', 'scared', 'İmdat!'),
  ...AMB('civ_m_young', 'scared', 'Kaçın!'),
  ...AMB('civ_m_young', 'greet', 'Selam!', 'Naber kanka?', 'Kolay gelsin.'),
  ...AMB('civ_m_adult', 'greet', 'Merhaba!', 'Günaydın abi.', 'Hayırdır?'),
  ...AMB('civ_m_old', 'greet', 'Selamünaleyküm.', 'Hayırlı akşamlar evladım.'),
  ...AMB('civ_f_young', 'greet', 'Merhaba!', 'Nasılsın?'),
  ...AMB('civ_f_adult', 'greet', 'İyi akşamlar.', 'Kolay gelsin.'),
  ...AMB('civ_f_old', 'greet', 'Hayırdır oğlum?', 'Merhaba yavrum.'),
  ...AMB('civ_m_young', 'scared', 'Kaçın!'), ...AMB('civ_m_adult', 'scared', 'Polis çağırın!'), ...AMB('civ_m_old', 'scared', 'Aman Allahım!'),
  ...AMB('civ_f_young', 'scared', 'İmdat!'), ...AMB('civ_f_adult', 'scared', 'İmdat! Polis!'), ...AMB('civ_f_old', 'scared', 'Yardım edin!'),
  ...AMB('civ_m_young', 'bump', 'Önüne baksana!'), ...AMB('civ_m_adult', 'bump', 'Dikkat et be!'), ...AMB('civ_m_old', 'bump', 'Yavaş ol be evladım!'),
  ...AMB('civ_f_young', 'bump', 'Önüne baksana!'), ...AMB('civ_f_adult', 'bump', 'Dikkat etsene!'), ...AMB('civ_f_old', 'bump', 'Terbiyesiz!'),
  ...AMB('cop', 'chase', 'Dur! Polis!', 'Kaçamazsın!'),
  ...AMB('cop', 'arrest', 'Eller yukarı!', 'Yere yat!'),
  ...AMB('gang', 'taunt', 'Vurun şunu!', 'Gel buraya!'),
  ...AMB('gang', 'hurt', 'Bunu sana ödeteceğim!'),
];

// ---- text → TTS text (natural Turkish reading) -------------------------------------------------------------------
const ONES = ['', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
function numTr(n) {
  if (n === 0) return 'sıfır';
  const parts = [];
  if (n >= 1000) { const k = Math.floor(n / 1000); parts.push(k === 1 ? 'bin' : numTr(k) + ' bin'); n %= 1000; }
  if (n >= 100) { const h = Math.floor(n / 100); parts.push(h === 1 ? 'yüz' : ONES[h] + ' yüz'); n %= 100; }
  if (n >= 10) { parts.push(TENS[Math.floor(n / 10)]); n %= 10; }
  if (n > 0) parts.push(ONES[n]);
  return parts.join(' ');
}
const LETTERS = { A: 'a', B: 'be', C: 'ce', D: 'de', E: 'e', F: 'fe', G: 'ge', H: 'he', I: 'ı', K: 'ke', L: 'le', M: 'me', N: 'ne', O: 'o', P: 'pe', R: 're', S: 'se', T: 'te', U: 'u', V: 've', Y: 'ye', Z: 'ze' };
export function ttsText(t) {
  return t
    .replace(/…/g, '...')
    .replace(/[“”«»]/g, '"').replace(/[‘’]/g, '\'')
    .replace(/\b([A-ZÇĞİÖŞÜ]{2,4})\b/g, (m) => (/[AEIOUİÖÜ]/.test(m) && m.length > 3 ? m : m.split('').map((c) => LETTERS[c] || c).join(' ')))
    .replace(/(\p{L})-(\d)/gu, '$1 $2')
    .replace(/\d+/g, (d) => numTr(+d))
    .replace(/\s+/g, ' ').trim();
}

/** FNV-1a 32 bit → 8 hex chars. The same function lives in src/audio/voice.js (lookup by text needs no hash there). */
export function voiceId(speaker, text) {
  let h = 0x811c9dc5;
  const s = speaker + '\n' + text;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

// ---- extraction ---------------------------------------------------------------------------------------------------
async function castNames() {
  const src = await readFile(path.join(root, 'src/story/data/_cast.js'), 'utf8');
  const names = {};
  for (const m of src.matchAll(/([A-Z_]+)\s*=\s*'([^']+)'/g)) names[m[1]] = m[2];
  return names;
}
const unq = (s) => s.replace(/\\(.)/g, '$1');
export async function storyLines() {
  const names = await castNames();
  const files = (await readdir(path.join(root, 'src/story/data'))).filter((f) => /^m\d+.*\.js$/.test(f)).sort();
  const lines = [];
  for (const f of files) {
    const src = await readFile(path.join(root, 'src/story/data', f), 'utf8');
    const re = /who:\s*([A-Z_]+|'[^']*')\s*,\s*text:\s*'((?:[^'\\]|\\.)*)'|m\.say\(\s*([A-Z_]+|'[^']*')\s*,\s*'((?:[^'\\]|\\.)*)'/g;
    for (const m of src.matchAll(re)) {
      const who = m[1] || m[3], text = unq(m[2] !== undefined ? m[2] : m[4]);
      const speaker = who.startsWith('\'') ? who.slice(1, -1) : names[who];
      if (!speaker || !text) continue;
      lines.push({ speaker, text, kind: 'story', mission: f.replace(/\.js$/, '') });
    }
  }
  return lines;
}

// ---- TTS ----------------------------------------------------------------------------------------------------------
class StopError extends Error {}
let sent = 0;
async function tts(voiceName, settings, text, file) {
  const voice = VOICES[voiceName];
  const body = JSON.stringify({
    text, model_id: MODEL, language_code: 'tr',
    voice_settings: { stability: settings.stability ?? 0.5, similarity_boost: 0.75, style: settings.style ?? 0, use_speaker_boost: true },
  });
  const tmp = file + '.part';
  const { stdout } = await run('curl', ['-sS', '-X', 'POST', `${API}${voice}?output_format=${FORMAT}`,
    '-H', 'content-type: application/json', '-H', 'accept: audio/mpeg', '--data-binary', body, '-o', tmp, '-w', '%{http_code}'], { maxBuffer: 1 << 20 });
  const code = +stdout.trim();
  sent += text.length;
  if (code !== 200) {
    let msg = ''; try { msg = (await readFile(tmp, 'utf8')).slice(0, 400); await unlink(tmp); } catch (e) { /* none */ }
    // language_code is not accepted by every model version: retry once without it
    if (code === 400 && /language/i.test(msg)) { sent -= text.length; return ttsNoLang(voice, settings, text, file); }
    if (code === 401 || code === 402 || code === 429 || /quota|credits|limit/i.test(msg)) throw new StopError(`HTTP ${code}: ${msg}`);
    throw new Error(`HTTP ${code}: ${msg}`);
  }
  await run('mv', [tmp, file]);
  return true;
}
async function ttsNoLang(voice, settings, text, file) {
  const body = JSON.stringify({ text, model_id: MODEL, voice_settings: { stability: settings.stability ?? 0.5, similarity_boost: 0.75, style: settings.style ?? 0, use_speaker_boost: true } });
  const tmp = file + '.part';
  const { stdout } = await run('curl', ['-sS', '-X', 'POST', `${API}${voice}?output_format=${FORMAT}`,
    '-H', 'content-type: application/json', '-H', 'accept: audio/mpeg', '--data-binary', body, '-o', tmp, '-w', '%{http_code}']);
  const code = +stdout.trim();
  sent += text.length;
  if (code !== 200) {
    let msg = ''; try { msg = (await readFile(tmp, 'utf8')).slice(0, 400); await unlink(tmp); } catch (e) { /* none */ }
    if (code === 401 || code === 402 || code === 429 || /quota|credits|limit/i.test(msg)) throw new StopError(`HTTP ${code}: ${msg}`);
    throw new Error(`HTTP ${code}: ${msg}`);
  }
  await run('mv', [tmp, file]);
  return true;
}
async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return Math.round(+stdout.trim() * 1000) / 1000;
}
async function loudness(file) {
  try {
    const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
    const mean = /mean_volume: (-?[\d.]+)/.exec(stderr), max = /max_volume: (-?[\d.]+)/.exec(stderr);
    return { mean: mean ? +mean[1] : null, max: max ? +max[1] : null };
  } catch (e) { return { mean: null, max: null }; }
}

async function loadJSON(file, d) { try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { return d; } }

// ---- main ---------------------------------------------------------------------------------------------------------
async function main() {
  await mkdir(outDir, { recursive: true });
  const indexFile = path.join(outDir, 'index.json'), usageFile = path.join(outDir, 'usage.json');
  const index = await loadJSON(indexFile, {});
  const usage = await loadJSON(usageFile, { charsSent: 0, runs: [] });
  const budget = +opt('budget', 8000);
  const story = await storyLines();

  if (flag('audition')) {
    const dir = opt('dir', path.join(root, '.harness', 'voice-audition'));
    await mkdir(dir, { recursive: true });
    const tekin = story.filter((l) => l.speaker === 'Komiser Tekin').sort((a, b) => a.text.length - b.text.length)[0];
    if (tekin) AUDITION['Komiser Tekin'].text = tekin.text;
    const report = [];
    try {
      for (const [speaker, a] of Object.entries(AUDITION)) {
        if (!a.text) continue;
        for (const v of a.voices) {
          const file = path.join(dir, `${speaker.replace(/\s+/g, '_')}__${v}.mp3`);
          if (!existsSync(file)) await tts(v, CAST[speaker] || {}, ttsText(a.text), file);
          const dur = await probe(file), loud = await loudness(file);
          report.push({ speaker, voice: v, text: a.text, duration: dur, cps: +(a.text.length / dur).toFixed(1), ...loud, file });
        }
      }
    } catch (e) { console.error('[voice] audition stopped:', e.message); }
    usage.charsSent += sent; usage.runs.push({ at: new Date().toISOString(), mode: 'audition', chars: sent });
    await writeFile(usageFile, JSON.stringify(usage, null, 1));
    console.table(report.map(({ file, ...r }) => r));
    console.log(`[voice] audition chars sent: ${sent} (total ${usage.charsSent})`);
    return;
  }

  const only = opt('only', null);
  const todo = [];
  if (only !== 'ambient') todo.push(...story);
  if (only !== 'story') todo.push(...AMBIENT.map((l) => ({ ...l, kind: 'ambient' })));
  // dedupe
  const dedupe = (arr) => { const seen = new Set(), out = []; for (const l of arr) { const id = voiceId(l.speaker, l.text); if (seen.has(id)) continue; seen.add(id); out.push({ ...l, id }); } return out; };
  const list = dedupe(todo);
  const all = dedupe([...story, ...AMBIENT.map((l) => ({ ...l, kind: 'ambient' }))]);   // the index always covers everything

  const missing = list.filter((l) => !existsSync(path.join(outDir, l.id + '.mp3')));
  const need = missing.reduce((s, l) => s + ttsText(l.text).length, 0);
  console.log(`[voice] ${list.length} lines (${story.length} story), ${missing.length} missing, ${need} chars to send, budget ${budget}`);
  if (flag('dry')) {
    for (const l of missing) console.log(`  ${l.id} ${l.speaker.padEnd(14)} ${CAST[l.speaker] ? CAST[l.speaker].voice : '??'} | ${ttsText(l.text)}`);
    return;
  }

  // reuse audition winners (same voice as cast) instead of paying twice
  const audDir = path.join(root, '.harness', 'voice-audition');
  let stopped = null, made = 0;
  try {
    for (const l of missing) {
      const cast = CAST[l.speaker];
      if (!cast) { console.warn(`[voice] no voice for speaker "${l.speaker}" — skipped`); continue; }
      const file = path.join(outDir, l.id + '.mp3');
      const aud = path.join(audDir, `${l.speaker.replace(/\s+/g, '_')}__${cast.voice}.mp3`);
      const a = AUDITION[l.speaker];
      if (a && existsSync(aud) && (a.text === l.text || (l.speaker === 'Komiser Tekin' && a.voices.includes(cast.voice) && l.text === story.filter((s) => s.speaker === l.speaker).sort((x, y) => x.text.length - y.text.length)[0].text))) {
        await run('cp', [aud, file]);
      } else {
        const t = ttsText(l.text);
        if (sent + t.length > budget) { stopped = `budget ${budget} reached`; continue; }
        await tts(cast.voice, cast, t, file);
        made++;
        if (made % 10 === 0) console.log(`[voice] ${made} generated, ${sent} chars`);
      }
    }
  } catch (e) {
    stopped = e.message;
    if (!(e instanceof StopError)) console.error('[voice] error:', e.message);
  }

  // index every line whose file exists
  const next = {};
  let bytes = 0;
  for (const l of all) {
    const file = path.join(outDir, l.id + '.mp3');
    if (!existsSync(file)) continue;
    const old = index[l.id];
    const duration = old && old.duration ? old.duration : await probe(file);
    bytes += (await stat(file)).size;
    next[l.id] = { file: `voice/${l.id}.mp3`, speaker: l.speaker, text: l.text, duration, kind: l.kind, ...(l.tag ? { tag: l.tag } : {}) };
  }
  await writeFile(indexFile, JSON.stringify(next, null, 1) + '\n');
  usage.charsSent += sent; usage.runs.push({ at: new Date().toISOString(), mode: only || 'all', chars: sent, generated: made, stopped });
  await writeFile(usageFile, JSON.stringify(usage, null, 1) + '\n');
  const left = all.filter((l) => !next[l.id]);
  console.log(`[voice] generated ${made} files, ${sent} chars this run (total sent ${usage.charsSent}); index ${Object.keys(next).length}/${all.length}, ${(bytes / 1024).toFixed(0)} KB`);
  if (stopped) console.log(`[voice] STOPPED: ${stopped}`);
  if (left.length) console.log(`[voice] missing ${left.length}: ${left.map((l) => l.speaker + ': ' + l.text.slice(0, 30)).join(' | ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
