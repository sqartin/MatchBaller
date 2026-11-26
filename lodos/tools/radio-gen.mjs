#!/usr/bin/env node
// Offline radio-music packer → assets/radio/<track>/<nn>.mp3 + assets/radio/index.json (src/audio/radio.js).
//
//   node tools/radio-gen.mjs --src <dir with the downloaded originals> [--kbps 40] [--rate 24000] [--only id,id]
//
// Every recorded song on the in-game radio is by Kevin MacLeod (incompetech.com), licensed CC BY 4.0 — see
// assets/CREDITS.md ("Radio music"). The originals are NOT kept in the repo; they were fetched from public GitHub
// mirrors that redistribute the incompetech files under the same licence (paths below are relative to --src):
//   dingle-radio/   github.com/dinglegames/dingle-radio   (full-length tracks, Opus 96 kbps)
//   TheBattery/     github.com/Geigle/TheBattery          (120 s excerpts, lossless formats)
//   kevin-macleod/  github.com/danskulmusic/kevin-macleod (full-length mp3)
// Changes made (CC BY "indicate if changes were made"): down-mixed to mono, resampled, loudness-levelled
// (two-pass EBU R128, linear), faded in / out at the ends, cut into CHUNK-second mp3 pieces.
//
// Why chunks: the WebView decodes one ~20 s piece at a time (decodeAudioData into a low-rate OfflineAudioContext,
// ~1.9 MB of float PCM) instead of a whole 4-minute song (~22 MB), and the "live" radio can join a song mid-way by
// fetching only the piece that is on air. Chunk i holds [i·CHUNK − OVERLAP, (i+1)·CHUNK] (chunk 0 starts at 0):
// the player cross-fades the OVERLAP seconds, so a decoder that does not trim the mp3 encoder delay still joins
// smoothly (Chromium trims it: the pieces are sample-exact).
//
// index.json { version, chunk, overlap, sampleRate, tracks: { [id]: { title, artist, licence, source, duration, chunks } } }
import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const SRC = opt('src', null);
const KBPS = parseInt(opt('kbps', '40'), 10);
const RATE = parseInt(opt('rate', '24000'), 10);
const ONLY = opt('only', '') ? opt('only', '').split(',') : null;
const CHUNK = 20, OVERLAP = 0.05;
const TARGET_LUFS = -17;
const OUT = path.join(root, 'assets', 'radio');

const KM = 'Kevin MacLeod (incompetech.com)';
const LIC = 'CC BY 4.0';
/** id → { title, file (under --src), from (mirror), fadeOut (s, longer for the 120 s excerpts), maxDur? } */
export const TRACKS = {
  volatile_reaction: { title: 'Volatile Reaction', file: 'TheBattery/audio/10 - Volatile Reaction [WavPack].wv', from: 'Geigle/TheBattery', fadeOut: 5 },
  rocket_power: { title: 'Rocket Power', file: 'TheBattery/audio/13 - Rocket Power [MP2].mp2', from: 'Geigle/TheBattery', fadeOut: 5 },
  killers: { title: 'Killers', file: 'TheBattery/audio/06 - Killers [AIFF].aiff', from: 'Geigle/TheBattery', fadeOut: 5 },
  hard_boiled: { title: 'Hard Boiled', file: 'TheBattery/audio/05 - Hard Boiled [WAV].wav', from: 'Geigle/TheBattery', fadeOut: 5 },
  hitman: { title: 'Hitman', file: 'TheBattery/audio/14 - Hitman [Wave64].w64', from: 'Geigle/TheBattery', fadeOut: 5 },
  digya: { title: 'Digya', file: 'TheBattery/audio/12 - Digya [TTA].tta', from: 'Geigle/TheBattery', fadeOut: 5 },
  cipher: { title: 'Cipher', file: 'kevin-macleod/Kevin MacLeod - Cipher.mp3', from: 'danskulmusic/kevin-macleod', fadeOut: 2, maxDur: 226.5 },
  club_seamus: { title: 'Club Seamus', file: 'dingle-radio/club-seamus.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5 },
  tabuk: { title: 'Tabuk', file: 'dingle-radio/tabuk.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5 },
  cloud_dancer: { title: 'Cloud Dancer', file: 'dingle-radio/cloud-dancer.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5, maxDur: 216.6 },
  le_grand_chase: { title: 'Le Grand Chase', file: 'dingle-radio/le-grand-chase.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5, maxDur: 92.4 },
  hillbilly_swing: { title: 'Hillbilly Swing', file: 'dingle-radio/hillbilly-swing.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5 },
  sergios_magic_dustbin: { title: "Sergio's Magic Dustbin", file: 'dingle-radio/sergios-magic-dustbin.ogg', from: 'dinglegames/dingle-radio', fadeOut: 1.5 },
};

function ff(args, capture = false) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}\n${(r.stderr || '').slice(-2000)}`);
  return capture ? r.stderr : '';
}
function probeDuration(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return parseFloat(r.stdout);
}

async function main() {
  if (!SRC) { console.error('usage: node tools/radio-gen.mjs --src <dir>'); process.exit(1); }
  await mkdir(OUT, { recursive: true });
  const idxFile = path.join(OUT, 'index.json');
  let index = { version: 1, chunk: CHUNK, overlap: OVERLAP, sampleRate: RATE, tracks: {} };
  if (ONLY && existsSync(idxFile)) index = { ...JSON.parse(await readFile(idxFile, 'utf8')), chunk: CHUNK, overlap: OVERLAP, sampleRate: RATE };
  const tmp = path.join(OUT, '.tmp.wav');
  let bytes = 0;
  for (const [id, t] of Object.entries(TRACKS)) {
    if (ONLY && !ONLY.includes(id)) continue;
    const src = path.join(SRC, t.file);
    if (!existsSync(src)) { console.warn(`[radio-gen] missing ${src} — skipped`); continue; }
    const srcDur = Math.min(probeDuration(src), t.maxDur || Infinity);
    const fadeOutAt = Math.max(0, srcDur - t.fadeOut);
    const pre = `aformat=channel_layouts=mono,highpass=f=45,afade=t=in:d=0.25,afade=t=out:st=${fadeOutAt.toFixed(3)}:d=${t.fadeOut}`;
    // pass 1: measure loudness
    const log = ff(['-t', srcDur.toFixed(3), '-i', src, '-af', `${pre},loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-'], true);
    const m = JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1));
    // pass 2: linear normalisation, resample, render one mono wav
    const ln = `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
    ff(['-t', srcDur.toFixed(3), '-i', src, '-af', `${pre},${ln},aresample=${RATE}:resampler=soxr`, '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', tmp]);
    const dur = probeDuration(tmp);
    const n = Math.ceil(dur / CHUNK - 0.25);          // a last piece shorter than 5 s joins the previous one
    const dir = path.join(OUT, id);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < n; i++) {
      const a = i === 0 ? 0 : i * CHUNK - OVERLAP;
      const b = i === n - 1 ? dur : (i + 1) * CHUNK;
      const file = path.join(dir, String(i).padStart(2, '0') + '.mp3');
      ff(['-ss', a.toFixed(4), '-t', (b - a).toFixed(4), '-i', tmp, '-c:a', 'libmp3lame', '-b:a', `${KBPS}k`, '-ar', String(RATE), '-ac', '1', '-map_metadata', '-1', '-write_xing', '1', file]);
      bytes += (await readFile(file)).length;
    }
    index.tracks[id] = { title: t.title, artist: KM, licence: LIC, source: `incompetech.com via github.com/${t.from}`, duration: +dur.toFixed(3), chunks: n };
    console.log(`[radio-gen] ${id}: ${dur.toFixed(1)} s, ${n} chunks (in ${m.input_i} LUFS)`);
  }
  await rm(tmp, { force: true });
  await writeFile(idxFile, JSON.stringify(index, null, 1));
  console.log(`[radio-gen] ${Object.keys(index.tracks).length} tracks, ${(bytes / 1048576).toFixed(2)} MB written this run`);
}
main().catch((e) => { console.error(e); process.exit(1); });
