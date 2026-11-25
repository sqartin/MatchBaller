// Cutscenes and dialogue for mission scripts. installCutscenes(m, io) adds to the mission context:
//   Voice-over: every line whose { who, text } has a bundled recording (assets/voice, game.audio.voice) is spoken by
//   ui.subtitle itself; dialogue / cutscene preload their lines' recordings up front (game.audio.voices.preload).
//   m.dialogue(lines, { cast? })   lines [{ who, text, seconds? }] → ui.subtitle one by one; the speaker (looked up by name
//                                  in m.cast / opts.cast) turns to the player and gestures; music is ducked; skippable per line.
//   m.say(who, text)               one line, not awaited (banter while driving)
//   m.phone(lines)                 ring + dialogue
//   m.cutscene(shots)              letterbox, HUD hidden, player control off, cameraRig.cinematic per shot.
//       shot { at: poi|point|entity, from: [right, up, forward] (m, relative to at's heading), look?: poi|point|entity (= at),
//              toward?: 'player'|poi|point|entity (measure `from` along the direction at → toward instead of at's heading),
//              lookUp?=1.3, fov?=45, seconds?, lines?, blend?=0, move?: [right, up, forward] m/s dolly, track?: bool, run?: fn }
//       A shot lasts until its lines are done and `seconds` have passed. 'skip' tap: next line / next shot; holding
//       'skip' for 0.6 s skips the whole cutscene.
//   m.intro(shots)                 m.cutscene that is skipped when the mission is being retried
//   m.fade(alpha, seconds)
import { injectCSS } from '../ui/theme.js';

// Subtitles sit in the HUD's bottom stack; during a cutscene they are lifted clear of the lower letterbox bar.
const CUTSCENE_CSS = '#ui-root.story-cutscene .lh-subs { position: fixed; left: 0; right: 0; bottom: calc(12vh + 12px); }';
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function installCutscenes(m, io) {
  const { waiter, guard, quiet, sys, hud, pilot, safe } = io;
  const game = m.game;
  const _pos = [0, 0, 0], _look = [0, 0, 0];

  function speaker(name, cast) {
    const n = (cast && cast[name]) || m.cast[name];
    const ch = n && (n.character || (n.kind ? n : null));
    return ch && ch.alive !== false && !ch.vehicle ? ch : null;
  }

  const preload = (lines) => safe(() => { const v = game.audio && game.audio.voices; if (v && v.preload && lines) v.preload(lines); });

  m.dialogue = (lines, o = {}) => quiet((async () => {
    const ui = sys('ui');
    preload(lines);
    try {
      for (const l of lines) {
        const ch = speaker(l.who, o.cast);
        if (ch) safe(() => { const p = m.player.position; ch.face(Math.atan2(p.x - ch.position.x, p.z - ch.position.z)); ch.setPose('talk'); });
        safe(() => game.audio.duck(0.45, 0.25));
        try {
          if (ui) { const p = ui.subtitle(l.who || null, l.text, l.seconds); if (pilot.fast && ui.dialogue) ui.dialogue.clear(); await guard(p); }
          else await m.wait(1);
        } finally {
          if (ch && ch.alive !== false && !ch.vehicle) safe(() => { ch.setPose(null); });
        }
      }
    } finally {
      safe(() => game.audio.duck(0, 0.4));
      if (io.isEnded() && ui && ui.dialogue) safe(() => ui.dialogue.clear());
    }
  })());

  m.say = (who, text, seconds) => { m.dialogue([{ who, text, seconds }]); };

  m.phone = (lines) => quiet((async () => {
    preload(lines);
    safe(() => game.audio.play('phone_ring'));
    await m.wait(1.4);
    await m.dialogue(lines);
  })());

  m.fade = (alpha, seconds) => {
    const ui = sys('ui');
    io.setFade(alpha);
    if (!ui) return m.frame();
    return guard(ui.fade(alpha, pilot.fast ? 0 : num(seconds, 0.5)));
  };

  function aim(shot, t) {
    const a = m.point(shot.at), f = shot.from || [0, 2, -6], mv = shot.move;
    const r = f[0] + (mv ? mv[0] * t : 0), u = f[1] + (mv ? mv[1] * t : 0), w = f[2] + (mv ? mv[2] * t : 0);
    let yaw = a.yaw;
    if (shot.toward) { const q = m.point(shot.toward === 'player' ? m.player : shot.toward); if (Math.hypot(q.x - a.x, q.z - a.z) > 0.5) yaw = Math.atan2(q.x - a.x, q.z - a.z); }
    const s = Math.sin(yaw), c = Math.cos(yaw);
    const x = a.x - c * r + s * w, z = a.z + s * r + c * w;
    _pos[0] = x; _pos[1] = Math.max(m.groundY(x, z), m.groundY(a.x, a.z)) + u; _pos[2] = z;
    const l = m.point(shot.look === undefined ? shot.at : shot.look);
    const ly = shot.look && shot.look.position ? shot.look.position.y : shot.at && shot.at.position && shot.look === undefined ? shot.at.position.y : m.groundY(l.x, l.z);
    _look[0] = l.x; _look[1] = ly + num(shot.lookUp, 1.3); _look[2] = l.z;
  }

  m.cutscene = (shots, o = {}) => quiet((async () => {
    if (!shots || !shots.length) return;
    const ui = sys('ui'), cam = sys('cameraRig'), input = sys('input');
    const cs = { skip: false, hold: 0 };
    for (const shot of shots) if (shot && shot.lines) preload(shot.lines);
    const wasPlay = game.mode === 'play';
    if (wasPlay) game.setMode('cutscene');
    safe(() => m.player.setControl(false));
    if (ui) safe(() => { injectCSS('lodos-story', CUTSCENE_CSS); game.uiRoot.classList.add('story-cutscene'); ui.letterbox(true); });
    hud().setVisible(false);
    if (input) safe(() => { input.setContext('cutscene'); input.setPrompt('skip', 'Geç'); });
    try {
      for (const shot of shots) {
        if (cs.skip) break;
        if (shot.run) shot.run();
        let t = 0;
        aim(shot, 0);
        if (cam) safe(() => cam.cinematic({ position: _pos, lookAt: _look, fov: shot.fov || 45, blend: num(shot.blend, 0) }));
        let linesDone = true;
        if (shot.lines && shot.lines.length) { linesDone = false; m.dialogue(shot.lines, o).then(() => { linesDone = true; }, () => { linesDone = true; }); }
        const seconds = num(shot.seconds, shot.lines ? 0.3 : 3);
        const live = !!(shot.move || shot.track);
        await waiter((dt) => {
          t += dt;
          if (live && cam) { aim(shot, t); cam.cinematic({ position: _pos, lookAt: _look, fov: shot.fov || 45, blend: 0 }); }
          if (input) {
            if (input.down('skip') === true) { cs.hold += dt; if (cs.hold > 0.6) cs.skip = true; } else cs.hold = 0;
            if (linesDone && t > 0.3 && input.pressed('skip') === true) return true;
          }
          if (cs.skip) return true;
          return linesDone && (t >= seconds || pilot.fast);
        }, () => { cs.skip = true; }, 'cutscene');
      }
    } finally {
      if (ui && ui.dialogue && (cs.skip || io.isEnded())) safe(() => ui.dialogue.clear());
      if (cam) safe(() => cam.endCinematic(o.blendOut === undefined ? 0.6 : o.blendOut));
      if (ui) safe(() => { ui.letterbox(false); game.uiRoot.classList.remove('story-cutscene'); });
      hud().setVisible(true);
      if (input) safe(() => { input.setPrompt('skip', null); input.setContext(m.player.inVehicle ? 'vehicle' : 'foot'); });
      safe(() => m.player.setControl(true));
      if (wasPlay && game.mode === 'cutscene') game.setMode('play');
    }
  })());

  m.intro = (shots, o) => (m.isRetry ? Promise.resolve() : m.cutscene(shots, o));
}
