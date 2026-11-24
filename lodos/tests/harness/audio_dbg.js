// Quick live mix probe: master meter levels through pause, visibility and the three volume settings.
//   node tools/harness.mjs tests/harness/audio_dbg.js --seconds 60 --shots 0
import { bootWith } from '../../src/debug/boot.js';
import { createAudio } from '../../src/audio/audio.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const game = await bootWith({ audio: createAudio, world: createWorld }, { start: false });
const audio = game.audio; const log = [];
audio.unlock(); await audio.ready; 
async function level(ms) { let peak = 0; const end = performance.now() + ms; while (performance.now() < end) { game.tick(1 / 60, false); const m = audio.meter(); if (m.peak > peak) peak = m.peak; await sleep(16); } return +peak.toFixed(4); }
log.push(['amb only', await level(1500)]);
audio.music('menu'); log.push(['menu', await level(2000)]);
game.setPaused(true); log.push(['paused', await level(400)]); game.setPaused(false); log.push(['unpaused', await level(600)]);
game.setSetting('sfxVolume', 0); log.push(['A sfx0', await level(500), await level(500)]); game.setSetting('sfxVolume', 0.9); log.push(['A sfx.9', await level(500)]);
game.events.emit('app:visibility', { hidden: true }); await sleep(250); game.tick(1/60,false); log.push(['hidden', audio.stats().state]);
game.events.emit('app:visibility', { hidden: false }); await sleep(300); game.tick(1/60,false); log.push(['back', audio.stats().state, await level(600)]);
game.setSetting('sfxVolume', 0); audio.play('explosion'); log.push(['B sfx0 + explosion', await level(500), await level(500)]);
game.setSetting('musicVolume', 0); log.push(['music0', await level(500), await level(500)]);
game.setSetting('sfxVolume', 0); log.push(['sfx0', await level(500), await level(500)]);
game.setSetting('masterVolume', 0); log.push(['master0', await level(500), await level(500)]);
window.__harnessResult = log; window.__harnessDone = true;
