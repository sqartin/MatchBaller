// Offline Turkish voice-over generator (ElevenLabs TTS) → assets/voice/<id>.mp3 + assets/voice/index.json.
// The API key NEVER ships: this script runs on a dev machine whose network proxy injects it (no auth header is sent
// from here). The game only ever plays the bundled mp3 files (src/audio/voice.js).
//
//   node tools/voice-gen.mjs --dry                     plan only: characters / credits for "missing only" AND for
//                                                      "all lines with emotion", the list for the chosen mode; sends nothing
//   node tools/voice-gen.mjs                           = --only-missing: generate lines that have no mp3 yet
//   node tools/voice-gen.mjs --regenerate-all          regenerate every line whose generation signature (model, tags,
//                                                      voice settings, format) differs from the current one — i.e. all
//                                                      old flat lines once; a re-run after a quota stop resumes without
//                                                      paying twice (assets/voice/gen.json remembers what each file is)
//   node tools/voice-gen.mjs --regenerate-all --force  regenerate even lines that are already up to date
//   --model v3|v2        v3 = eleven_v3 with inline audio tags ("[angry]", "[whispers]", "[laughs]", "[sighs]") built from
//                        the emotion annotations (default); v2 = eleven_multilingual_v2 fallback: no tags, per-line
//                        voice_settings (stability 0.30-0.45, style 0.40-0.70, speaker boost) from the emotion intensity
//   --budget N           hard cap on characters sent in THIS run (default 8000; tags count)
//   --format F           ElevenLabs output format (default mp3_44100_64; the first batch was mp3_22050_32)
//   --only story|ambient
//   --audition           one short line per candidate voice of the main cast → scratch dir
//
// Lines
//   story:   every { who: X, text: '...', emotion: 'e', intensity: n } (both branches of `text: c ? 'a' : 'b'`) and
//            m.say(X, '...')  // emotion: e n   in src/story/data/m*.js (template literals are skipped — dynamic text).
//            speaker = the cast name (Deniz, Rıza Usta, …).
//   ambient: AMBIENT below; speaker = a voice-set key (civ_m_young, cop, gang, …) used by src/audio/voiceBarks.js;
//            emotion from the line or from its bark tag.
// Emotions: angry scared sad warm sarcastic excited whisper tired threatening calm amused laughing annoyed worried urgent
//           (intensity 0..1). The id = FNV-1a 32 hex of `speaker \n text` (stable, emotion-independent: the game looks
//           lines up by speaker + text, so a regenerated file simply replaces the old one).
// index.json { [id]: { file, speaker, text, duration, kind: 'story'|'ambient', tag?, emotion? } }; usage tallied in
// assets/voice/usage.json and per-file generation signatures in assets/voice/gen.json (build.mjs copies neither).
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
const MODELS = { v3: 'eleven_v3', v2: 'eleven_multilingual_v2' };
const MODEL_KEY = MODELS[opt('model', 'v3')] ? opt('model', 'v3') : 'v3';
const MODEL = MODELS[MODEL_KEY];
const FORMAT = opt('format', 'mp3_44100_64');
/** Credits per character (ElevenLabs: multilingual v2 and v3 = 1 credit / char). Plans as of late 2025 (check the site). */
const CREDITS_PER_CHAR = { v3: 1, v2: 1 };
const PLANS = [['Free', 10000, 0], ['Starter', 30000, 5], ['Creator', 100000, 22], ['Pro', 500000, 99]];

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
/** Default delivery per bark tag (a line may override with [text, emotion, intensity]). */
const TAG_EMOTION = { greet: ['warm', 0.4], scared: ['scared', 0.85], bump: ['annoyed', 0.6], chase: ['urgent', 0.8], arrest: ['threatening', 0.8], taunt: ['threatening', 0.8], hurt: ['angry', 0.9] };
const AMB = (speaker, tag, ...texts) => texts.map((t) => {
  const [text, emotion, intensity] = Array.isArray(t) ? t : [t, TAG_EMOTION[tag][0], TAG_EMOTION[tag][1]];
  return { speaker, tag, text, emotion, intensity };
});
const AMBIENT = [
  // first: the smallest useful set (one greeting per sex / age band, one scream, one cop shout) — generated first
  // when the monthly quota is nearly gone
  ...AMB('civ_m_adult', 'greet', 'Merhaba!', 'Kolay gelsin.'),
  ...AMB('civ_f_adult', 'greet', 'Merhaba!'),
  ...AMB('civ_m_old', 'greet', 'Selamünaleyküm.'),
  ...AMB('cop', 'chase', ['Dur! Polis!', 'angry', 0.85]),
  ...AMB('civ_f_young', 'scared', ['İmdat!', 'scared', 0.95]),
  ...AMB('civ_m_young', 'scared', 'Kaçın!'),
  ...AMB('civ_m_young', 'greet', 'Selam!', ['Naber kanka?', 'excited', 0.5], 'Kolay gelsin.'),
  ...AMB('civ_m_adult', 'greet', 'Merhaba!', 'Günaydın abi.', ['Hayırdır?', 'worried', 0.4]),
  ...AMB('civ_m_old', 'greet', 'Selamünaleyküm.', 'Hayırlı akşamlar evladım.'),
  ...AMB('civ_f_young', 'greet', 'Merhaba!', 'Nasılsın?'),
  ...AMB('civ_f_adult', 'greet', 'İyi akşamlar.', 'Kolay gelsin.'),
  ...AMB('civ_f_old', 'greet', ['Hayırdır oğlum?', 'worried', 0.4], 'Merhaba yavrum.'),
  ...AMB('civ_m_young', 'scared', 'Kaçın!'), ...AMB('civ_m_adult', 'scared', 'Polis çağırın!'), ...AMB('civ_m_old', 'scared', 'Aman Allahım!'),
  ...AMB('civ_f_young', 'scared', 'İmdat!'), ...AMB('civ_f_adult', 'scared', 'İmdat! Polis!'), ...AMB('civ_f_old', 'scared', 'Yardım edin!'),
  ...AMB('civ_m_young', 'bump', 'Önüne baksana!'), ...AMB('civ_m_adult', 'bump', ['Dikkat et be!', 'angry', 0.6]), ...AMB('civ_m_old', 'bump', 'Yavaş ol be evladım!'),
  ...AMB('civ_f_young', 'bump', 'Önüne baksana!'), ...AMB('civ_f_adult', 'bump', 'Dikkat etsene!'), ...AMB('civ_f_old', 'bump', ['Terbiyesiz!', 'angry', 0.7]),
  ...AMB('cop', 'chase', ['Dur! Polis!', 'angry', 0.85], 'Kaçamazsın!'),
  ...AMB('cop', 'arrest', 'Eller yukarı!', ['Yere yat!', 'angry', 0.9]),
  ...AMB('gang', 'taunt', ['Vurun şunu!', 'angry', 0.9], 'Gel buraya!'),
  ...AMB('gang', 'hurt', 'Bunu sana ödeteceğim!'),
  // wave 3: more expressive street lines (not generated yet — the quota was exhausted)
  ...AMB('civ_m_young', 'greet', ['Abi selam, araba efsane!', 'excited', 0.6], ['Hayırlı işler abi.', 'warm', 0.4]),
  ...AMB('civ_m_adult', 'greet', ['Maşallah, yine mi sen?', 'sarcastic', 0.5], ['Bu havada da çalışılmaz ki.', 'tired', 0.5]),
  ...AMB('civ_m_old', 'greet', ['Ah gençlik, ah…', 'tired', 0.6], ['Çay içer misin evladım?', 'warm', 0.6]),
  ...AMB('civ_f_young', 'greet', ['Aa, selam!', 'excited', 0.5], ['Bugün de hava bir garip.', 'calm', 0.3]),
  ...AMB('civ_f_adult', 'greet', ['Günaydın komşu.', 'warm', 0.5], ['Yine mi trafik…', 'tired', 0.5]),
  ...AMB('civ_f_old', 'greet', ['Allah razı olsun oğlum.', 'warm', 0.6], ['Bu gençler de hep koşturuyor.', 'annoyed', 0.4]),
  ...AMB('civ_m_young', 'scared', ['Silah var! Yere yatın!', 'scared', 0.95], ['Ne oluyor ya?!', 'scared', 0.8]),
  ...AMB('civ_m_adult', 'scared', ['Allah kahretsin, kaçın!', 'scared', 0.9]),
  ...AMB('civ_m_old', 'scared', ['Ya Rabbi, bu ne hal!', 'scared', 0.8]),
  ...AMB('civ_f_young', 'scared', ['Biri yardım etsin!', 'scared', 0.95]),
  ...AMB('civ_f_adult', 'scared', ['Çocuklar içeri! Hemen!', 'scared', 0.9]),
  ...AMB('civ_f_old', 'scared', ['Vay başıma gelenler!', 'scared', 0.8]),
  ...AMB('civ_m_young', 'bump', ['Kardeşim gözün nerede?', 'angry', 0.6]),
  ...AMB('civ_m_adult', 'bump', ['Ehliyeti çekilişte mi aldın?', 'sarcastic', 0.7]),
  ...AMB('civ_m_old', 'bump', ['Bizim zamanımızda böyle değildi!', 'annoyed', 0.6]),
  ...AMB('civ_f_young', 'bump', ['Ay, ayağıma bastın!', 'annoyed', 0.7]),
  ...AMB('civ_f_adult', 'bump', ['Hiç mi özür dilemezsin?', 'annoyed', 0.6]),
  ...AMB('civ_f_old', 'bump', ['Edepsiz! Annen görse ne der?', 'angry', 0.7]),
  ...AMB('cop', 'chase', ['Kenara çek! Hemen!', 'angry', 0.9], ['Merkez, şüpheli kaçıyor!', 'urgent', 0.8]),
  ...AMB('cop', 'arrest', ['Kıpırdama! Ellerini göreyim!', 'threatening', 0.9], ['Bitti, yakalandın.', 'calm', 0.6]),
  ...AMB('gang', 'taunt', ['Yanlış mahalle, yanlış adam!', 'threatening', 0.9], ['Baron selam söyledi!', 'threatening', 0.8], ['Kaç bakalım, kaç!', 'laughing', 0.7]),
  ...AMB('gang', 'hurt', ['Ah! Vuruldum!', 'scared', 0.9], ['Lanet olsun!', 'angry', 0.9]),
];

// ---- emotion → delivery -------------------------------------------------------------------------------------------
export const EMOTIONS = ['angry', 'scared', 'sad', 'warm', 'sarcastic', 'excited', 'whisper', 'tired', 'threatening', 'calm', 'amused', 'laughing', 'annoyed', 'worried', 'urgent'];
/** eleven_v3 inline audio tags (English directives in brackets; v3 performs them, they are not read aloud). */
const V3_TAGS = {
  angry: (i) => (i >= 0.75 ? '[shouting]' : '[angry]'),
  scared: (i) => (i >= 0.8 ? '[panicked]' : '[nervous]'),
  sad: (i) => (i >= 0.6 ? '[sad] [sighs]' : '[sad]'),
  warm: () => '[warmly]',
  sarcastic: (i) => (i >= 0.6 ? '[sarcastic] [chuckles]' : '[sarcastic]'),
  excited: (i) => (i >= 0.8 ? '[excited] [shouting]' : '[excited]'),
  whisper: () => '[whispers]',
  tired: (i) => (i >= 0.6 ? '[sighs] [tired]' : '[tired]'),
  threatening: (i) => (i >= 0.8 ? '[menacing] [slowly]' : '[menacing]'),
  calm: () => '[calmly]',
  amused: (i) => (i >= 0.6 ? '[amused] [chuckles]' : '[amused]'),
  laughing: () => '[laughs]',
  annoyed: () => '[annoyed]',
  worried: () => '[worried]',
  urgent: (i) => (i >= 0.7 ? '[urgently] [shouting]' : '[urgently]'),
};
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** What is sent for a line: { text, settings } for the chosen model. */
export function delivery(line, cast, modelKey = MODEL_KEY) {
  const emo = EMOTIONS.includes(line.emotion) ? line.emotion : null;
  const k = clamp01(line.intensity === undefined ? 0.5 : +line.intensity);
  const base = ttsText(line.text);
  if (modelKey === 'v3') {
    // v3 accepts stability 0 (creative) / 0.5 (natural) / 1 (robust) only
    const tag = emo && k >= 0.25 ? V3_TAGS[emo](k) : '';
    return { text: tag ? `${tag} ${base}` : base, settings: { stability: emo && k >= 0.6 ? 0 : 0.5, similarity_boost: 0.75 } };
  }
  // multilingual v2: no tags (they would be read aloud) — expressiveness through looser stability and more style
  const st = emo ? Math.max(0.3, Math.min(0.45, 0.45 - 0.15 * k)) : (cast.stability ?? 0.5);
  const style = emo ? Math.min(0.7, 0.4 + 0.3 * k) : (cast.style ?? 0);
  return { text: base, settings: { stability: +st.toFixed(2), similarity_boost: 0.75, style: +style.toFixed(2), use_speaker_boost: true } };
}
/** Generation signature: a file made with the same signature is never paid for twice. */
function signature(l, cast, d) { return `${MODEL}|${FORMAT}|${cast.voice}|${d.text}|${JSON.stringify(d.settings)}`; }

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
const Q = "'((?:[^'\\\\]|\\\\.)*)'";        // a single-quoted JS string literal (capture = body)
const EMO_FIELDS = /emotion:\s*'(\w+)'\s*,\s*intensity:\s*([\d.]+)/;
const EMO_COMMENT = /\/\/\s*emotion:\s*(\w+)\s+([\d.]+)/;
export async function storyLines() {
  const names = await castNames();
  const files = (await readdir(path.join(root, 'src/story/data'))).filter((f) => /^m\d+.*\.js$/.test(f)).sort();
  const lines = [];
  const reObj = new RegExp(`\\{\\s*who:\\s*([A-Z_]+|'[^']*')\\s*,\\s*text:\\s*(?:${Q}|[^'\`{}]*?\\?\\s*${Q}\\s*:\\s*${Q})([^}]*)\\}`, 'g');
  const reSay = new RegExp(`m\\.say\\(\\s*([A-Z_]+|'[^']*')\\s*,\\s*${Q}`, 'g');
  for (const f of files) {
    const src = await readFile(path.join(root, 'src/story/data', f), 'utf8');
    const mission = f.replace(/\.js$/, '');
    const add = (who, text, emotion, intensity) => {
      const speaker = who.startsWith('\'') ? who.slice(1, -1) : names[who];
      if (!speaker || !text) return;
      lines.push({ speaker, text: unq(text), kind: 'story', mission, emotion: emotion || null, intensity: intensity === undefined ? 0.5 : +intensity });
    };
    for (const m of src.matchAll(reObj)) {
      const e = EMO_FIELDS.exec(m[5] || '');
      if (m[2] !== undefined) add(m[1], m[2], e && e[1], e && e[2]);
      else { add(m[1], m[3], e && e[1], e && e[2]); add(m[1], m[4], e && e[1], e && e[2]); }   // both branches of a ternary
    }
    for (const line of src.split('\n')) {
      for (const m of line.matchAll(reSay)) { const e = EMO_COMMENT.exec(line); add(m[1], m[2], e && e[1], e && e[2]); }
    }
  }
  return lines;
}

// ---- TTS ----------------------------------------------------------------------------------------------------------
class StopError extends Error {}
let sent = 0;
async function post(voice, body, file) {
  const tmp = file + '.part';
  const { stdout } = await run('curl', ['-sS', '-X', 'POST', `${API}${voice}?output_format=${FORMAT}`,
    '-H', 'content-type: application/json', '-H', 'accept: audio/mpeg', '--data-binary', JSON.stringify(body), '-o', tmp, '-w', '%{http_code}'], { maxBuffer: 1 << 20 });
  const code = +stdout.trim();
  let msg = '';
  if (code !== 200) { try { msg = (await readFile(tmp, 'utf8')).slice(0, 400); await unlink(tmp); } catch (e) { /* none */ } }
  return { code, msg, tmp };
}
/** settings = voice_settings for the model; text already carries v3 tags. Retries once without language_code / settings. */
async function tts(voiceName, settings, text, file) {
  const voice = VOICES[voiceName];
  let body = { text, model_id: MODEL, language_code: 'tr', voice_settings: settings };
  let r = await post(voice, body, file);
  sent += text.length;
  if (r.code === 400 && /language/i.test(r.msg)) { const { language_code, ...b2 } = body; body = b2; r = await post(voice, body, file); }
  if (r.code === 400 && /voice_settings|stability|style/i.test(r.msg)) { const { voice_settings, ...b3 } = body; body = b3; r = await post(voice, body, file); }
  if (r.code !== 200) {
    if (r.code === 401 || r.code === 402 || r.code === 429 || /quota|credits|limit/i.test(r.msg)) throw new StopError(`HTTP ${r.code}: ${r.msg}`);
    throw new Error(`HTTP ${r.code}: ${r.msg}`);
  }
  await run('mv', [r.tmp, file]);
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
          if (!existsSync(file)) { const d = delivery({ text: a.text }, CAST[speaker] || {}, 'v2'); await tts(v, d.settings, d.text, file); }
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
  const genFile = path.join(outDir, 'gen.json');
  const gen = await loadJSON(genFile, {});
  const todo = [];
  if (only !== 'ambient') todo.push(...story);
  if (only !== 'story') todo.push(...AMBIENT.map((l) => ({ ...l, kind: 'ambient' })));
  // dedupe
  const dedupe = (arr) => { const seen = new Set(), out = []; for (const l of arr) { const id = voiceId(l.speaker, l.text); if (seen.has(id)) continue; seen.add(id); out.push({ ...l, id }); } return out; };
  const list = dedupe(todo);
  const all = dedupe([...story, ...AMBIENT.map((l) => ({ ...l, kind: 'ambient' }))]);   // the index always covers everything

  const regen = flag('regenerate-all') || flag('regenerate');
  const force = flag('force');
  const plan = (l) => { const cast = CAST[l.speaker]; if (!cast) return null; const d = delivery(l, cast); return { cast, d, sig: signature(l, cast, d) }; };
  const has = (l) => existsSync(path.join(outDir, l.id + '.mp3'));
  const missing = list.filter((l) => !has(l));
  const stale = list.filter((l) => { const p = plan(l); return p && (!has(l) || force || !gen[l.id] || gen[l.id].sig !== p.sig); });
  const chosen = regen ? stale : missing;
  const chars = (arr) => arr.reduce((s2, l) => { const p = plan(l); return s2 + (p ? p.d.text.length : 0); }, 0);
  const needMissing = chars(missing), needAll = chars(list.filter((l) => CAST[l.speaker])), needStale = chars(stale);
  const cost = (n) => {
    const credits = Math.ceil(n * CREDITS_PER_CHAR[MODEL_KEY]);
    const fit = PLANS.find(([, c]) => c >= credits);
    return `${credits} credits` + (fit ? ` (fits one month of ${fit[0]}${fit[2] ? ` ≈ $${fit[2]}` : ''})` : ' (more than Pro: split the run)');
  };
  console.log(`[voice] model ${MODEL} (${MODEL_KEY}), format ${FORMAT}; ${list.length} lines (${story.length} story, ${list.length - story.length} ambient)`);
  console.log(`[voice]   only missing lines : ${missing.length} lines, ${needMissing} chars → ${cost(needMissing)}`);
  console.log(`[voice]   all lines, emotion : ${list.length} lines, ${needAll} chars → ${cost(needAll)}`);
  console.log(`[voice]   --regenerate-all now: ${stale.length} lines out of date, ${needStale} chars → ${cost(needStale)}`);
  console.log(`[voice] mode ${regen ? 'regenerate-all' + (force ? ' --force' : '') : 'only-missing'}: ${chosen.length} lines, ${chars(chosen)} chars; budget this run ${budget}`);
  if (flag('dry')) {
    for (const l of chosen) { const p = plan(l); console.log(`  ${l.id} ${l.speaker.padEnd(14)} ${p ? p.cast.voice.padEnd(8) : '??      '} ${(l.emotion || '-').padEnd(11)} | ${p ? p.d.text : l.text}`); }
    return;
  }

  // reuse audition winners (same voice as cast) instead of paying twice — flat v2 takes, so only in only-missing mode
  const audDir = path.join(root, '.harness', 'voice-audition');
  let stopped = null, made = 0;
  try {
    for (const l of chosen) {
      const p = plan(l);
      if (!p) { console.warn(`[voice] no voice for speaker "${l.speaker}" — skipped`); continue; }
      const file = path.join(outDir, l.id + '.mp3');
      const aud = path.join(audDir, `${l.speaker.replace(/\s+/g, '_')}__${p.cast.voice}.mp3`);
      const a = AUDITION[l.speaker];
      if (!regen && a && existsSync(aud) && (a.text === l.text || (l.speaker === 'Komiser Tekin' && a.voices.includes(p.cast.voice) && l.text === story.filter((s2) => s2.speaker === l.speaker).sort((x, y) => x.text.length - y.text.length)[0].text))) {
        await run('cp', [aud, file]);
      } else {
        if (sent + p.d.text.length > budget) { stopped = `budget ${budget} reached`; continue; }
        // write to a side file first: a failed / stopped request never destroys the existing take
        const tmp = file + '.new.mp3';
        await tts(p.cast.voice, p.d.settings, p.d.text, tmp);
        await run('mv', [tmp, file]);
        gen[l.id] = { sig: p.sig, model: MODEL, emotion: l.emotion || null, intensity: l.intensity, at: new Date().toISOString() };
        delete (index[l.id] || {}).duration;                         // re-probe the new take
        made++;
        if (made % 10 === 0) { console.log(`[voice] ${made} generated, ${sent} chars`); await writeFile(genFile, JSON.stringify(gen, null, 1) + '\n'); }
      }
    }
  } catch (e) {
    stopped = e.message;
    if (!(e instanceof StopError)) console.error('[voice] error:', e.message);
  }
  await writeFile(genFile, JSON.stringify(gen, null, 1) + '\n');

  // index every line whose file exists
  const next = {};
  let bytes = 0;
  for (const l of all) {
    const file = path.join(outDir, l.id + '.mp3');
    if (!existsSync(file)) continue;
    const old = index[l.id];
    const duration = old && old.duration ? old.duration : await probe(file);
    bytes += (await stat(file)).size;
    next[l.id] = { file: `voice/${l.id}.mp3`, speaker: l.speaker, text: l.text, duration, kind: l.kind, ...(l.tag ? { tag: l.tag } : {}), ...(l.emotion ? { emotion: l.emotion } : {}) };
  }
  await writeFile(indexFile, JSON.stringify(next, null, 1) + '\n');
  usage.charsSent += sent; usage.runs.push({ at: new Date().toISOString(), mode: (regen ? 'regenerate-all ' : '') + (only || 'all'), model: MODEL, chars: sent, generated: made, stopped });
  await writeFile(usageFile, JSON.stringify(usage, null, 1) + '\n');
  const left = all.filter((l) => !next[l.id]);
  console.log(`[voice] generated ${made} files, ${sent} chars this run (total sent ${usage.charsSent}); index ${Object.keys(next).length}/${all.length}, ${(bytes / 1024).toFixed(0)} KB`);
  if (stopped) console.log(`[voice] STOPPED: ${stopped}`);
  if (left.length) console.log(`[voice] missing ${left.length}: ${left.map((l) => l.speaker + ': ' + l.text.slice(0, 30)).join(' | ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
