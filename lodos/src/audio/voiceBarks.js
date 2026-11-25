// World voice barks: pedestrians greet the player, scream when scared, complain when bumped; police shout during a
// pursuit / arrest; gang members taunt in fights. Pure listener of other modules' public state and events — it never
// changes AI behaviour (only turns a greeting pedestrian's head with character.lookAt when available).
//
// createBarks(game, audio) — owned by audio.js, exposed as game.audio.barks:
//   enabled (bool, default true), stats { greet, scared, bump, chase, arrest, taunt, hurt, skipped }, last { tag, id, text, character }
//   speak(character, tag) → voice handle | null     (tag: greet | scared | bump | chase | arrest | taunt | hurt)
//   voiceSet(character) → 'civ_m_young' | 'civ_m_adult' | 'civ_m_old' | 'civ_f_*' | 'cop' | 'gang'
//   update(dt) (audio.update), dispose()
//   Event 'voice:bark' { character, tag, id, text } (reused payload object).
// Rules
//   Greeting: player on foot, not aiming, weapon holstered, no wanted level, mode 'play', no story subtitle running;
//     a calm pedestrian (peds.stateOf walk / pause / talk / wait / look / shop / sit) within GREET_R the player faces
//     (±50°). Cooldowns: GREET_GLOBAL s between greetings, GREET_PED s per pedestrian.
//   Scared: a damaged pedestrian (character:damaged), fleeing / cowering pedestrians within 40 m of a shot (combat:shot, 0.3–2.5 s later)
//     and now and then while panic is visible. Bump: the player walks into a pedestrian or nudges one with a car.
//   Police: an officer on foot within 30 m during a pursuit ('arrest' lines when close / arrest in progress).
//   Gang: a gang NPC fighting the player within 30 m; 'hurt' when the player wounds one.
//   Lines come from the voice index (tag + voice set); a set without a line for a tag falls back to another age band
//   of the same sex (never the other sex), otherwise the bark is skipped silently.
const GREET_R = 2.5, GREET_GLOBAL = 8, GREET_PED = 60, GREET_COS = Math.cos(50 * Math.PI / 180);
const PED_ANY = 5, SCARED_PED = 1.5, SCARED_GLOBAL = 2.5, BUMP_GLOBAL = 4, COP_GLOBAL = 6, GANG_GLOBAL = 7;
const THINK = 0.2, LOOK_SEC = 3;
const CALM = new Set(['walk', 'pause', 'talk', 'wait', 'look', 'shop', 'sit']);
const AFRAID = new Set(['flee', 'cower', 'handsup', 'backaway', 'dodge']);
const AGES = { young: ['young', 'adult', 'old'], adult: ['adult', 'young', 'old'], old: ['old', 'adult', 'young'] };
const FALLBACK = { greet: ['greet'], scared: ['scared'], bump: ['bump'], vbump: ['bump', 'scared'], chase: ['chase'], arrest: ['arrest', 'chase'], taunt: ['taunt'], hurt: ['hurt', 'taunt'] };

const live = (s) => s && !s.isStub;

export function createBarks(game, audio) {
  const lastLine = new WeakMap();   // character → time of its last line
  const lastGreet = new WeakMap();  // character → time of its last greeting
  const looks = [];                 // { ch, target, until }
  const stats = { greet: 0, scared: 0, bump: 0, chase: 0, arrest: 0, taunt: 0, hurt: 0, skipped: 0 };
  const last = { tag: null, id: null, text: null, character: null };
  const evt = { character: null, tag: '', id: '', text: '' };
  let tGreet = -100, tScared = -100, tBump = -100, tCop = -100, tGang = -100;
  let thinkT = 0, shotAt = -100, shotByPlayer = false;
  const shotPos = { x: 0, y: 0, z: 0 };
  const offs = [];

  const now = () => game.time.elapsed;

  function voiceSet(ch) {
    if (!ch) return null;
    if (ch.kind === 'cop' || ch.team === 'police') return 'cop';
    if (ch.team === 'gang') return 'gang';
    const l = ch.look || {};
    return 'civ_' + (l.sex === 'f' ? 'f' : 'm') + '_' + (l.age === 'old' ? 'old' : l.age === 'young' ? 'young' : 'adult');
  }
  function pickLine(ch, tag) {
    const vs = audio.voices;
    if (!vs || !vs.available) return null;
    const set = voiceSet(ch), tags = FALLBACK[tag] || [tag];
    for (let k = 0; k < tags.length; k++) {
      if (set === 'cop' || set === 'gang') { const e = vs.pick(set, tags[k]); if (e) return e; continue; }
      const sex = set.charAt(4), ages = AGES[set.slice(6)] || AGES.adult;
      for (let a = 0; a < ages.length; a++) { const e = vs.pick('civ_' + sex + '_' + ages[a], tags[k]); if (e) return e; }
    }
    return null;
  }

  function busy() {
    if (game.mode !== 'play' || game.paused) return true;
    const ui = game.ui;
    return !!(live(ui) && ui.dialogue && ui.dialogue.active);
  }

  function speak(ch, tag) {
    if (!barks.enabled || !ch || ch.alive === false) return null;
    const e = pickLine(ch, tag);
    if (!e) { stats.skipped++; return null; }
    const h = audio.voice(e, { character: ch });
    if (!h) { stats.skipped++; return null; }
    const st = tag === 'vbump' ? 'bump' : tag;
    stats[st] = (stats[st] || 0) + 1;
    lastLine.set(ch, now());
    last.tag = st; last.id = e.id; last.text = e.text; last.character = ch;
    evt.character = ch; evt.tag = st; evt.id = e.id; evt.text = e.text;
    game.events.emit('voice:bark', evt);
    evt.character = null;
    return h;
  }
  const ready = (ch, gap) => { const t = lastLine.get(ch); return t === undefined || now() - t >= gap; };

  function playerChar() {
    const p = game.player;
    if (!live(p) || !p.character || p.inVehicle) return null;
    return p.character;
  }
  function wantedLevel() { const w = game.wanted; return live(w) ? w.level | 0 : 0; }
  function pedState(c) { const peds = game.peds; return live(peds) && typeof peds.stateOf === 'function' ? peds.stateOf(c) : 'walk'; }

  // ---- greeting
  function tryGreet(pc, t) {
    const p = game.player;
    if (t - tGreet < GREET_GLOBAL || p.aiming || p.weaponDrawn || wantedLevel() > 0 || p.swimming) return;
    const peds = game.peds;
    if (!live(peds) || !peds.list) return;
    const fx = Math.sin(pc.yaw), fz = Math.cos(pc.yaw);
    let best = null, bestD = GREET_R * GREET_R;
    const list = peds.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.alive === false || c.vehicle) continue;
      const dx = c.position.x - pc.position.x, dz = c.position.z - pc.position.z, d2 = dx * dx + dz * dz;
      if (d2 > bestD || d2 < 1e-4 || Math.abs(c.position.y - pc.position.y) > 1.5) continue;
      const d = Math.sqrt(d2);
      if ((dx * fx + dz * fz) / d < GREET_COS) continue;
      if (!CALM.has(pedState(c))) continue;
      const g = lastGreet.get(c);
      if (g !== undefined && t - g < GREET_PED) continue;
      if (!ready(c, PED_ANY)) continue;
      best = c; bestD = d2;
    }
    if (!best) return;
    if (!speak(best, 'greet')) return;
    tGreet = t; lastGreet.set(best, t);
    if (typeof best.lookAt === 'function') {
      const target = { x: pc.position.x, y: pc.position.y + 1.6, z: pc.position.z };
      best.lookAt(target);
      looks.push({ ch: best, target, until: t + LOOK_SEC });
    }
  }
  function updateLooks(t, pc) {
    for (let i = looks.length - 1; i >= 0; i--) {
      const l = looks[i];
      if (pc) { l.target.x = pc.position.x; l.target.y = pc.position.y + 1.6; l.target.z = pc.position.z; }
      if (t >= l.until || l.ch.alive === false) {
        if (l.ch._look === l.target && typeof l.ch.lookAt === 'function') l.ch.lookAt(null);   // only if still ours
        looks.splice(i, 1);
      }
    }
  }

  // ---- bumps (on foot)
  function tryBump(pc, t) {
    if (t - tBump < BUMP_GLOBAL) return;
    const v = pc.velocity, sp = v ? Math.hypot(v.x, v.z) : 0;
    if (sp < 1.2) return;
    const peds = game.peds;
    if (!live(peds) || !peds.list) return;
    const list = peds.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.alive === false || c.vehicle) continue;
      const dx = c.position.x - pc.position.x, dz = c.position.z - pc.position.z;
      if (dx * dx + dz * dz > 0.8 * 0.8 || !ready(c, PED_ANY)) continue;
      if (speak(c, 'bump')) { tBump = t; return; }
    }
  }

  // ---- panic: fleeing pedestrians near the listener shout now and then; shots make it likely
  function tryScared(t, pc) {
    if (t - tScared < SCARED_GLOBAL) return;
    const peds = game.peds;
    if (!live(peds) || !peds.list) return;
    const recentShot = t - shotAt < 2.5 && t - shotAt > 0.3;
    if (!recentShot && Math.random() > 0.12) return;
    const cx = recentShot ? shotPos.x : pc ? pc.position.x : game.camera.position.x;
    const cz = recentShot ? shotPos.z : pc ? pc.position.z : game.camera.position.z;
    let best = null, bestD = 40 * 40;
    const list = peds.list;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.alive === false || c.vehicle) continue;
      const dx = c.position.x - cx, dz = c.position.z - cz, d2 = dx * dx + dz * dz;
      if (d2 > bestD || !AFRAID.has(pedState(c)) || !ready(c, SCARED_PED)) continue;
      best = c; bestD = d2;
    }
    if (best && speak(best, 'scared')) { tScared = t; if (recentShot) shotAt = -100; }
  }

  // ---- police / gang (npcs)
  function tryNpcs(t, pc) {
    const npcs = game.npcs;
    if (!live(npcs) || !npcs.list || !pc) return;
    const wl = wantedLevel();
    const doCop = wl > 0 && t - tCop >= COP_GLOBAL, doGang = t - tGang >= GANG_GLOBAL;
    if (!doCop && !doGang) return;
    let cop = null, copD = 30 * 30, gang = null, gangD = 30 * 30;
    const list = npcs.list;
    for (let i = 0; i < list.length; i++) {
      const n = list[i], c = n && n.character;
      if (!c || n.alive === false || c.alive === false || c.vehicle) continue;
      const dx = c.position.x - pc.position.x, dz = c.position.z - pc.position.z, d2 = dx * dx + dz * dz;
      if (doCop && n.team === 'police' && d2 < copD) { cop = c; copD = d2; } else if (doGang && n.team === 'gang' && n.target === pc && d2 < gangD) { gang = c; gangD = d2; }
    }
    if (cop) {
      const pol = game.police, arresting = live(pol) && pol.arrestProgress > 0;
      if (speak(cop, arresting || copD < 36 ? 'arrest' : 'chase')) tCop = t;
    }
    if (gang && speak(gang, 'taunt')) tGang = t;
  }

  // ---- events
  function onDamaged(e) {
    const c = e && e.character;
    if (!c || !barks.enabled || busy() || !(e.amount > 0)) return;
    const pc = game.player && game.player.character;
    if (c.kind === 'ped') {
      const t = now();
      if (c.alive === false || t - tScared < 1 || !ready(c, SCARED_PED)) return;
      if (speak(c, 'scared')) tScared = t;
    } else if (c.team === 'gang' && c.alive !== false && e.info && e.info.source === pc) {
      const t = now();
      if (t - tGang < 3 || !ready(c, PED_ANY)) return;
      if (speak(c, 'hurt')) tGang = t;
    }
  }
  function onShot(e) {
    if (!e || !e.position) return;
    shotAt = now(); shotPos.x = e.position.x; shotPos.y = e.position.y; shotPos.z = e.position.z;
    shotByPlayer = !!(e.owner && game.player && e.owner === game.player.character);
  }
  function onHitByVehicle(e) {
    const c = e && e.character;
    if (!c || c.kind !== 'ped' || e.runOver || c.alive === false || !barks.enabled || busy()) return;
    const t = now();
    if (t - tBump < 2 || !ready(c, PED_ANY)) return;
    if (speak(c, e.speed > 6 ? 'scared' : 'vbump')) tBump = t;
  }
  function onWanted(e) { if (e && e.prev === 0 && e.level > 0) tCop = -100; }

  const barks = {
    enabled: true, stats, last, speak, voiceSet,
    get shotByPlayer() { return shotByPlayer; },
    init() {
      const ev = game.events;
      offs.push(ev.on('character:damaged', onDamaged));
      offs.push(ev.on('combat:shot', onShot));
      offs.push(ev.on('character:hitByVehicle', onHitByVehicle));
      offs.push(ev.on('wanted:changed', onWanted));
    },
    update(dt) {
      if (!(dt > 0)) return;
      const t = now(), pc = playerChar();
      if (looks.length) updateLooks(t, pc);
      thinkT -= dt;
      if (thinkT > 0) return;
      thinkT = THINK;
      if (!barks.enabled || busy() || !audio.voices || !audio.voices.available) return;
      if (pc) { tryGreet(pc, t); tryBump(pc, t); }
      tryScared(t, pc);
      tryNpcs(t, pc || (game.player && game.player.character));
    },
    dispose() { for (let i = 0; i < offs.length; i++) { try { offs[i](); } catch (err) { /* gone */ } } offs.length = 0; looks.length = 0; },
  };
  return barks;
}
