// fitness — San Andreas style body stats + skill levels of the player (system 'fitness', game.fitness).
//
// Body (0..100, saved): Kas (muscle), Yağ (fat), Dayanıklılık (stamina).
//   stamina   rises with sprinting, running, swimming, cycling and the gym's cardio machines; sets how long Deniz can
//             sprint / fast-swim (sprint energy, the thin bar under the health bar) — at 100 the sprint never runs out.
//             Empty energy = exhausted: no sprint until it is back to 30 %.
//   fat       meals add fat (activity:ate; eating again within GAINS.mealFull s = overeating, much more); burned by
//             sprinting / swimming / cycling / the gym; long without food burns fat, then muscle. Fat above 30 slows
//             the sprint (−16 % at 100), the climb-out and drains the sprint energy faster.
//   muscle    from the gym (bench press, dumbbells, punching bag, sparring); stronger fists / kicks (+60 % at 100), more
//             knock-back, more health (maxHealth 100 + 0.3 × muscle).
//   The body is visible: bodyShape.js widens the belly / hips / thighs (fat) and chest / shoulders / arms (muscle) on
//   the realistic skin and on the procedural body.
//   Gym gains (addBody(stat, d, { gym: true })) are capped per game day (GAINS.capMuscle / capStamina); the day
//   counter advances when the clock wraps past midnight.
// Skills (0..1000 points, saved; Acemi < 350 ≤ Orta < 1000 = Usta):
//   weapons   pistol, smg, rifle, shotgun, sniper: points per hit / kill / head shot by the player; tighter spread,
//             faster reload, longer aim-assist range; Usta pistol / SMG fire 28 % faster (stand-in for dual wielding).
//   vehicles  driving (car grip + yaw damping), bike (motorbike: harder to be thrown off), cycling (bicycles: def.pedal;
//             stamina + fat burn while pedalling, a little harder to fall off), flying (steadier aircraft rates, shorter stall), swimming (faster swim).
//   Toasts: "Tabanca becerisi arttı" every 100 points, "… artık Orta / Usta" on a level change; body stats every 5.
// Fighting styles: temel (default), boks, kickboks, sokak — taught by the gym trainers (gameplay/gym.js). The current
//   style drives combat.modifiers.melee: a combo of strikes (characterStrikes.js) with per-strike damage / reach /
//   cadence; the combo resets after ~1 s without a strike. NPCs with character.fightStyle (the trainer) use it too.
//
// API (game.fitness)
//   body { fat, muscle, stamina } (live), energy 0..1, exhausted, style, styles (learned ids), day, exercising (bool, gym)
//   skill(id) → points, skillLevel(id) → 0|1|2, addSkill(id, pts), addBody(stat, delta, { gym? }) → applied delta,
//   useEnergy(n) → bool, dailyLeft() → { muscle, stamina }, knowsStyle(id), learnStyle(id) → bool, setStyle(id) → bool,
//   effects() → { melee, maxHealth, sprint, sprintSec, climb, swim } (live numbers for the panel / tests),
//   canSprint(), sprintSpeed(base), assistRange(weaponId)        (entities/playerFoot.js)
//   renderPanel(body) (ui/menus.js "İstatistikler"), skillNote(id), cheat('max'|'reset'|'fat'|'muscle'|'thin'|'skills'),
//   serialize() / load(data), persist(), reset(), ui (fitnessUI), dispose()
// Save key 'fitness' (written on 'flow:saved', on skill / style changes and every 30 s while changed); cleared by a new
//   game, reloaded on continue.
// Events: 'fitness:skill' { id, points, level, prev }, 'fitness:body' { stat, value }, 'fitness:style' { id }.
import { GAINS, BODY, SKILLS, SKILL_IDS, SKILL_MAX, levelOf, LEVELS, weaponSkillId, weaponEffects, STYLES, STYLE_IDS, clamp100 } from './fitnessData.js';
import { STRIKE_INFO } from '../entities/characterStrikes.js';
import { girthProfile, applyShape } from '../entities/bodyShape.js';
import { createFitnessUI } from './fitnessUI.js';

const SLOT = 'fitness';
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const COMBO_RESET = 1.0;

export function createFitness(game) {
  const body = { fat: BODY.fat.start, muscle: BODY.muscle.start, stamina: BODY.stamina.start };
  const skills = {}; for (const id of SKILL_IDS) skills[id] = 0;
  const learned = new Set(['temel']);
  let style = 'temel';
  let energy = 1, exhausted = false, sinceMeal = GAINS.mealFull, hungryHinted = false, day = 0, lastTod = -1;
  const daily = { muscle: 0, stamina: 0 };
  let dirty = false, saveT = 0, shapeKey = '', shapeChar = null, shapeSkin = null, lastVeh = null, shownBody = { fat: -1, muscle: -1, stamina: -1 };
  let offs = [], ui = null;
  const girth = new Float32Array(19);
  const meleeOut = { damage: 1, knock: 1, strike: 0, rate: 1, delay: 1, reach: 0 };
  const weaponOut = { spread: 1, reload: 1, rate: 1, assist: 1 };
  const effOut = { melee: 1, maxHealth: 100, sprint: 1, sprintSec: 7, climb: 1, swim: 1 };
  const combo = new WeakMap();      // owner → { i, t }

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('fitness', 'hook', err); return undefined; } };
  const P = () => (real(game.player) ? game.player : null);
  const pchar = () => { const p = P(); return p && p.character ? p.character : null; };
  const isPlayerOwner = (o) => { const p = P(); return !!o && !!p && (o === p || o === p.character); };
  const now = () => num(game.time && game.time.elapsed);

  // ------------------------------------------------------------------ derived effects
  const fatOver = () => clamp((body.fat - 30) / 70, 0, 1);
  const meleeMul = () => 1 + 0.6 * body.muscle / 100;
  const maxHealth = () => 100 + 0.3 * body.muscle;
  const sprintSec = () => (body.stamina >= 99.5 ? 1e3 : GAINS.sprintBase + GAINS.sprintPer * body.stamina);
  const sprintMul = () => (1 + 0.05 * body.stamina / 100) * (1 - 0.16 * fatOver());
  const climbRate = () => (1 + 0.12 * body.muscle / 100) / (1 + 0.6 * fatOver());
  const skillK = (id) => clamp(num(skills[id]) / SKILL_MAX, 0, 1);
  function effects() {
    effOut.melee = meleeMul(); effOut.maxHealth = maxHealth(); effOut.sprint = sprintMul() / (1 + 0.05 * body.stamina / 100);
    effOut.sprintSec = sprintSec(); effOut.climb = climbRate(); effOut.swim = 1 + 0.3 * skillK('swimming');
    return effOut;
  }

  // ------------------------------------------------------------------ toasts / events
  function toast(text, sub) { if (ui) safe(() => ui.toast(text, sub)); }
  function bodyToast(stat, before, after) {
    const step = 5;
    const a = Math.floor(before / step), b = Math.floor(after / step);
    if (a === b) return;
    const up = after > before;
    const name = BODY[stat].name;
    toast(`${name} ${up ? (stat === 'fat' ? 'arttı' : 'arttı') : 'azaldı'}`, `%${Math.round(after)}`);
    game.events.emit('fitness:body', { stat, value: after });
  }

  // ------------------------------------------------------------------ mutations
  function addBody(stat, delta, opts) {
    if (!(stat in body) || !(delta === delta) || delta === 0) return 0;
    let d = delta;
    if (opts && opts.gym && d > 0 && (stat === 'muscle' || stat === 'stamina')) {
      const cap = stat === 'muscle' ? GAINS.capMuscle : GAINS.capStamina;
      d = Math.min(d, Math.max(0, cap - daily[stat]));
      daily[stat] += d;
    }
    const before = body[stat];
    body[stat] = clamp100(before + d);
    const applied = body[stat] - before;
    if (applied !== 0) { dirty = true; bodyToast(stat, before, body[stat]); }
    return applied;
  }
  function addSkill(id, pts) {
    if (!(id in skills) || !(pts > 0)) return 0;
    const before = skills[id];
    if (before >= SKILL_MAX) return 0;
    const after = Math.min(SKILL_MAX, before + pts);
    skills[id] = after;
    dirty = true;
    const l0 = levelOf(before), l1 = levelOf(after);
    const sk = SKILLS.find((s) => s.id === id);
    if (l1 !== l0) {
      toast(`${sk.toast} arttı`, `Artık ${LEVELS[l1].name}`);
      safe(() => game.audio.play('objective'));
      game.events.emit('fitness:skill', { id, points: after, level: l1, prev: l0 });
      persist();
    } else if (Math.floor(after / 100) !== Math.floor(before / 100)) {
      toast(`${sk.toast} arttı`, `${LEVELS[l1].name} · %${Math.round(after / 10)}`);
      game.events.emit('fitness:skill', { id, points: after, level: l1, prev: l0 });
    }
    return after - before;
  }
  function useEnergy(n) {
    if (exhausted || energy <= 0) return false;
    energy = Math.max(0, energy - n);
    if (energy <= 0) { exhausted = true; }
    return true;
  }
  function knowsStyle(id) { return learned.has(id); }
  function learnStyle(id) {
    if (!STYLES[id] || learned.has(id)) return false;
    learned.add(id); style = id; dirty = true;
    toast(`Yeni dövüş stili: ${STYLES[id].name}`, 'İstatistikler menüsünden değiştirebilirsin');
    game.events.emit('fitness:style', { id });
    persist();
    return true;
  }
  function setStyle(id) {
    if (!learned.has(id) || style === id) return false;
    style = id; dirty = true; persist();
    game.events.emit('fitness:style', { id });
    return true;
  }

  // ------------------------------------------------------------------ combat hooks
  function meleeMods(owner) {
    if (!owner) return null;
    const player = isPlayerOwner(owner);
    const sid = player ? style : typeof owner.fightStyle === 'string' && STYLES[owner.fightStyle] ? owner.fightStyle : null;
    if (!sid) return null;
    const st = STYLES[sid];
    let c = combo.get(owner);
    if (!c) { c = { i: 0, t: -10 }; combo.set(owner, c); }
    const t = now();
    if (t - c.t > COMBO_RESET + (c.i ? STRIKE_INFO[st.combo[(c.i - 1) % st.combo.length]].dur : 0)) c.i = 0;
    const strike = st.combo[c.i % st.combo.length];
    c.i++; c.t = t;
    const info = STRIKE_INFO[strike] || STRIKE_INFO[0];
    const m = player ? 1 + 0.6 * body.muscle / 100 : num(owner.fightPower, 1);
    meleeOut.strike = strike;
    meleeOut.damage = st.damage * info.damage * m;
    meleeOut.knock = info.knock * (player ? 1 + 0.5 * body.muscle / 100 : 1);
    meleeOut.rate = st.rate * Math.max(0.85, info.dur / 0.4);
    meleeOut.delay = info.dur / 0.4;
    meleeOut.reach = info.reach;
    return meleeOut;
  }
  function weaponMods(owner, wid) {
    if (!isPlayerOwner(owner)) return null;
    const sid = weaponSkillId(wid);
    if (!sid) return null;
    return weaponEffects(skills[sid], sid, weaponOut);
  }
  const modifiers = { melee: meleeMods, weapon: weaponMods };

  // ------------------------------------------------------------------ events
  function onHit(e) {
    if (!e || !isPlayerOwner(e.owner)) return;
    const sid = weaponSkillId(e.weapon);
    if (!sid) return;
    const t = e.target;
    if (!t || t.kind === 'vehicle' || t.kind === 'prop') return;
    addSkill(sid, GAINS.hit + (e.headshot ? GAINS.head : 0));
  }
  function onKill(e) {
    if (!e || !isPlayerOwner(e.owner)) return;
    const sid = weaponSkillId(e.weapon);
    if (sid && e.victim && e.victim.kind !== 'vehicle') addSkill(sid, GAINS.kill);
  }
  function onAte() {
    const over = sinceMeal < GAINS.mealFull;
    addBody('fat', over ? GAINS.fatOvereat : GAINS.fatMeal);
    if (over) toast('Fazla yedin', 'Yağ oranın artıyor');
    sinceMeal = 0; hungryHinted = false;
  }

  // ------------------------------------------------------------------ per frame
  let skinWait = 0;
  function applyBody(ch, force) {
    const key = `${body.fat.toFixed(1)}|${body.muscle.toFixed(1)}`;
    if (!force && key === shapeKey && ch === shapeChar && ch.skin === shapeSkin) return;
    shapeKey = key; shapeChar = ch; shapeSkin = ch.skin || null;
    girthProfile(body.fat, body.muscle, girth);
    safe(() => applyShape(ch, girth));
  }

  function vehicleTick(p, v, dt) {
    const spd = Math.abs(num(v.speed));
    if (v !== lastVeh) { releaseVeh(); lastVeh = v; }
    if (v.isAircraft) {
      v.skillK = skillK('flying');
      if (!v.onGround && spd > 12) addSkill('flying', GAINS.flying * dt);
      return;
    }
    const kind = v.def && v.def.kind;
    if (kind === 'bicycle' || (v.def && v.def.pedal)) {        // bicycles: vehicleDefs pedal: true (kind 'bike')
      v.throwMul = 1 + 0.4 * skillK('cycling');
      if (spd > 2) {
        const k = clamp(spd / 8, 0.3, 1.3);
        addSkill('cycling', GAINS.cycling * dt * k);
        addBody('stamina', GAINS.staminaCycle * dt * k);
        addBody('fat', -GAINS.burnCycle * dt * k);
      }
      return;
    }
    if (kind === 'boat') return;
    if (kind === 'bike') {
      v.throwMul = 1 + 0.6 * skillK('bike');
      if (spd > 6 && num(v.wheelsOnGround, 2) > 0) addSkill('bike', GAINS.bike * dt);
      return;
    }
    const k = skillK('driving');
    if (v.sim) { v.sim.gripMul = 0.96 + 0.1 * k; v.sim.stabMul = 0.85 + 0.6 * k; }
    if (spd > 6 && num(v.wheelsOnGround, 4) > 0) addSkill('driving', (spd > 22 ? GAINS.drivingFast : GAINS.driving) * dt);
  }
  function releaseVeh() {
    const v = lastVeh;
    lastVeh = null;
    if (!v) return;
    if (v.sim) { v.sim.gripMul = 1; v.sim.stabMul = 1; }
    if ('throwMul' in v) v.throwMul = 1;
    if ('skillK' in v) v.skillK = 0;
  }

  function footTick(ch, dt) {
    const spd = num(ch.speed);
    const swim = !!ch.swimming;
    const sprinting = !swim && ch.onGround !== false && spd > 6.0;
    const running = !swim && ch.onGround !== false && spd > 3.4;
    const fastSwim = swim && spd > 2.2;
    if (sprinting || fastSwim) {
      const sec = sprintSec();
      if (sec < 999) {
        energy -= dt / sec * (1 + 0.5 * body.fat / 100);
        if (energy <= 0) { energy = 0; if (!exhausted) { exhausted = true; toast('Nefes nefese kaldın', 'Biraz dinlen'); } }
      }
    } else if (!sys.exercising) {
      energy = Math.min(1, energy + GAINS.regen * dt * (swim ? 0.5 : running ? 0.6 : 1) * (1 + body.stamina / 100));
    }
    if (exhausted && energy >= GAINS.exhaustedUntil) exhausted = false;
    // stat gains
    if (sprinting) { addBody('stamina', GAINS.staminaSprint * dt); addBody('fat', -GAINS.burnSprint * dt); }
    else if (running) { addBody('stamina', GAINS.staminaRun * dt); addBody('fat', -GAINS.burnRun * dt); }
    if (swim && spd > 0.6) {
      addBody('stamina', (fastSwim ? GAINS.staminaSwimFast : GAINS.staminaSwim) * dt);
      addBody('fat', -GAINS.burnSwim * dt);
      addSkill('swimming', GAINS.swimming * dt * (fastSwim ? 1.4 : 1));
    }
    ch.swimMul = 1 + 0.3 * skillK('swimming');
    ch.climbRate = climbRate();
  }

  function dayTick() {
    const sky = game.sky;
    const tod = real(sky) ? num(sky.timeOfDay, -1) : -1;
    if (tod < 0) return;
    if (lastTod >= 0 && tod + 12 < lastTod) { day++; daily.muscle = 0; daily.stamina = 0; dirty = true; }
    lastTod = tod;
  }

  // ------------------------------------------------------------------ save
  function serialize() {
    return { v: 1, fat: +body.fat.toFixed(3), muscle: +body.muscle.toFixed(3), stamina: +body.stamina.toFixed(3), skills: { ...skills }, style, styles: [...learned], day, daily: { ...daily }, sinceMeal: Math.round(sinceMeal) };
  }
  function load(d) {
    resetState();
    if (!d || typeof d !== 'object') return;
    for (const k of ['fat', 'muscle', 'stamina']) body[k] = clamp100(num(d[k], body[k]));
    if (d.skills && typeof d.skills === 'object') for (const id of SKILL_IDS) skills[id] = clamp(num(d.skills[id]), 0, SKILL_MAX);
    if (Array.isArray(d.styles)) for (const s of d.styles) if (STYLES[s]) learned.add(s);
    if (typeof d.style === 'string' && learned.has(d.style)) style = d.style;
    day = Math.max(0, Math.round(num(d.day)));
    if (d.daily) { daily.muscle = clamp(num(d.daily.muscle), 0, GAINS.capMuscle); daily.stamina = clamp(num(d.daily.stamina), 0, GAINS.capStamina); }
    sinceMeal = Math.max(0, num(d.sinceMeal));
    shapeKey = '';
  }
  function persist() { dirty = false; saveT = 0; safe(() => game.save.set(SLOT, serialize())); }
  function resetState() {
    body.fat = BODY.fat.start; body.muscle = BODY.muscle.start; body.stamina = BODY.stamina.start;
    for (const id of SKILL_IDS) skills[id] = 0;
    learned.clear(); learned.add('temel'); style = 'temel';
    energy = 1; exhausted = false; sinceMeal = GAINS.mealFull; hungryHinted = false; day = 0; daily.muscle = 0; daily.stamina = 0; lastTod = -1;
    shapeKey = '';
  }
  function reset() { resetState(); persist(); }

  function cheat(kind) {
    switch (kind) {
      case 'max': body.muscle = 100; body.stamina = 100; body.fat = 8; for (const id of SKILL_IDS) skills[id] = SKILL_MAX; for (const id of STYLE_IDS) learned.add(id); toast('Tüm istatistikler en üstte', 'Hile'); break;
      case 'skills': for (const id of SKILL_IDS) skills[id] = SKILL_MAX; toast('Tüm beceriler Usta', 'Hile'); break;
      case 'fat': body.fat = 100; body.muscle = 10; toast('Yağ %100', 'Hile'); break;
      case 'muscle': body.muscle = 100; body.fat = 8; toast('Kas %100', 'Hile'); break;
      case 'thin': body.fat = 0; body.muscle = 0; toast('Zayıf', 'Hile'); break;
      case 'reset': resetState(); toast('İstatistikler sıfırlandı', 'Hile'); break;
      default: return false;
    }
    shapeKey = ''; persist();
    return true;
  }

  function skillNote(id) {
    const k = skillK(id), pts = skills[id];
    switch (id) {
      case 'pistol': case 'smg': case 'rifle': case 'shotgun': case 'sniper': {
        const e = weaponEffects(pts, id, { spread: 1, reload: 1, rate: 1, assist: 1 });
        const acc = Math.round((1 / e.spread - 1) * 100);
        return `İsabet ${acc >= 0 ? '+' : '−'}%${Math.abs(acc)} · şarjör ${e.reload < 1 ? '%' + Math.round((1 - e.reload) * 100) + ' hızlı' : '%' + Math.round((e.reload - 1) * 100) + ' yavaş'}${e.rate < 1 ? ' · seri atış' : ''}`;
      }
      case 'driving': return `Yol tutuş +%${Math.round((0.96 + 0.1 * k - 1) * 100)} · savrulma daha az`;
      case 'bike': return `Düşme eşiği +%${Math.round(60 * k)}`;
      case 'cycling': return 'Bisiklet sürdükçe artar';
      case 'flying': return k > 0.05 ? 'Uçak daha dengeli, perdövite kısa' : 'Uçtukça uçak dengelenir';
      case 'swimming': return `Yüzme hızı +%${Math.round(30 * k)}`;
      default: return '';
    }
  }

  // ------------------------------------------------------------------ system
  const sys = {
    name: 'fitness',
    body, get energy() { return energy; }, get exhausted() { return exhausted; }, get style() { return style; },
    get styles() { return [...learned]; }, get day() { return day; }, get ui() { return ui; },
    exercising: false,             // set by gym.js while a machine is in use: the sprint energy does not refill meanwhile
    skill: (id) => num(skills[id]), skillLevel: (id) => levelOf(num(skills[id])),
    addSkill, addBody, useEnergy, knowsStyle, learnStyle, setStyle, effects, skillNote, cheat,
    dailyLeft: () => ({ muscle: Math.max(0, GAINS.capMuscle - daily.muscle), stamina: Math.max(0, GAINS.capStamina - daily.stamina) }),
    canSprint: () => !exhausted && energy > 0,
    sprintSpeed: (base) => num(base, 7.2) * sprintMul(),
    assistRange: (wid) => { const sid = weaponSkillId(wid); return sid ? weaponEffects(skills[sid], sid, weaponOut).assist : 1; },
    renderPanel: (el) => { if (ui) ui.renderPanel(el); },
    serialize, load, persist, reset,
    refreshBody() { shapeKey = ''; },

    init() {
      ui = safe(() => createFitnessUI(game, sys)) || null;
      safe(() => load(game.save.get(SLOT, null)));
      if (real(game.combat)) game.combat.modifiers = modifiers;
      const ev = game.events;
      offs = [
        ev.on('combat:hit', onHit), ev.on('combat:kill', onKill), ev.on('activity:ate', onAte),
        ev.on('flow:newGame', () => { reset(); }),
        ev.on('flow:continued', () => { safe(() => load(game.save.get(SLOT, null))); }),
        ev.on('flow:saved', () => persist()),
        ev.on('player:character', () => { shapeKey = ''; }),
        ev.on('player:exitVehicle', () => releaseVeh()),
      ];
    },

    update(dt) {
      if (!(dt > 0)) return;
      const p = P(), ch = pchar();
      dayTick();
      if (!p || !ch || game.mode !== 'play') return;
      if (p.alive !== false) {
        if (p.inVehicle && p.vehicle) vehicleTick(p, p.vehicle, dt);
        else { if (lastVeh) releaseVeh(); footTick(ch, dt); }
        // hunger
        sinceMeal += dt;
        if (sinceMeal > GAINS.hungry) {
          if (!hungryHinted) { hungryHinted = true; toast('Acıktın', 'Bir şeyler ye, yoksa kilo ve kas kaybedersin'); }
          if (body.fat > 2) addBody('fat', -GAINS.starveFat * dt); else addBody('muscle', -GAINS.starveMuscle * dt);
        }
      }
      // max health from muscle
      const mh = Math.round(maxHealth());
      if (ch.maxHealth !== mh) { ch.maxHealth = mh; if (ch.health > mh) ch.health = mh; }
      // the body on screen
      if (skinWait > 0) skinWait -= dt;
      else { skinWait = 0.5; applyBody(ch, false); }
      if (dirty) { saveT += dt; if (saveT > 30) persist(); }
    },

    frameUpdate(realDt) { if (ui) ui.update(realDt); },

    dispose() {
      for (const off of offs) safe(off); offs = [];
      if (real(game.combat) && game.combat.modifiers === modifiers) game.combat.modifiers = null;
      releaseVeh();
      if (ui) { ui.dispose(); ui = null; }
    },
  };
  return sys;
}
