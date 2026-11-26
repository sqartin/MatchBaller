// jobs — San Andreas style vehicle side jobs ("Meslek görevleri"). Sit in the matching vehicle as its driver and press
// the event key (keyboard J / 2, or tap the brass "İŞ" plate) to start; press again or leave the vehicle to stop.
// Endless levels: every completed level pays more and the next one is harder (more targets, less time). Job types
// (jobTypes.js): taxi (Taksici, 'taxi'), ambulance (Ambulans, 'ambulans'), fire (İtfaiye, 'itfaiye' + water cannon),
// police (Asayiş / vigilante: 'police', 'police_suv', 'swat'), courier (Kurye, 'serce' scooter).
// Permanent perks (save key 'jobs', cleared on a new game):
//   nitro      50 taxi fares in total      → taxis get a nitro charge (N key / NİTRO plate; recharges)
//   health     ambulance level 12          → max health 150
//   fireproof  fire level 12               → fire damage ignored
//   armor      police level 12             → full armor at every respawn (and when unlocked)
// Job vehicles: ambulances park at the hospitals, fire trucks and police cars at the police stations, scooters at the
// burger shops (spawned within DEPOT_R of the player, removed again when far and untouched). Taxis come from traffic.
// Contract additions (game.jobs):
//   JOBS (defs), current ({ id, title, level, earned } | null), active (bool), ui (eventUI, shared with races / stadium),
//   state ({ best, fares, earned, perks }), perks (live object), start(id?) → bool, stop(reason?) → bool,
//   jobFor(vehicle) → id|null, unlock(perk) (tests / dev), reset(), cannon (water cannon API), busy() → bool (another
//   event runs: missions / races / stadium), debug { level(n), solve() → completes the current level by script }
// Events: 'job:started' { id, level }, 'job:level' { id, level, pay }, 'job:ended' { id, level, earned, reason },
//         'job:perk' { perk }
import * as CANNON from 'cannon-es';
import { createEventUI } from './eventUI.js';
import { createWaterCannon } from './waterCannon.js';
import { JOB_TYPES } from './jobTypes.js';
import { lira } from './eventKit.js';

const SLOT = 'jobs';
const DEPOT_R = 190, DEPOT_GONE = 320;
const NITRO_TIME = 2.6, NITRO_RECHARGE = 14, NITRO_ACCEL = 9;
export const PERKS = {
  nitro: { job: 'taxi', fares: 50, title: 'Taksi Nitrosu', text: 'Taksilerde nitro: N tuşu / NİTRO düğmesi.' },
  health: { job: 'ambulance', level: 12, title: 'Demir Bünye', text: 'Azami sağlık 150.' },
  fireproof: { job: 'fire', level: 12, title: 'Ateşe Dayanıklı', text: 'Ateş artık sana işlemiyor.' },
  armor: { job: 'police', level: 12, title: 'Çelik Yelek', text: 'Her doğuşta tam zırh.' },
};
const DEPOTS = [
  ...['hospital', 'hospital_2', 'hospital_3', 'hospital_4', 'hospital_5'].map((poi) => ({ poi, type: 'ambulans', ahead: 12 })),
  ...['police_station', 'police_station_2', 'police_station_3', 'police_station_4'].map((poi) => ({ poi, type: 'itfaiye', ahead: -14 })),
  ...['police_station', 'police_station_2', 'police_station_3', 'police_station_4'].map((poi) => ({ poi, type: 'police', ahead: 14 })),
  ...['burger_shop_1', 'burger_shop_2', 'burger_shop_3'].map((poi) => ({ poi, type: 'serce', ahead: 8 })),
];
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && v === v ? v : d);
const _f = new CANNON.Vec3();

export function createJobs(game) {
  const state = { best: {}, fares: 0, earned: 0, perks: {} };
  let ui = null, cannon = null, job = null, offs = [], depotT = 0, perkT = 0, lastVeh = null, hinted = false, plateKey = -1, plateId = null;
  const depots = DEPOTS.map((d) => ({ ...d, v: null, taken: false }));
  const nitro = { charge: 1, t: 0, on: false };
  const trash = [];           // { npc, t } dropped-off passengers / patients, removed after t seconds

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('jobs', 'hook', err); return undefined; } };
  const U = () => (real(game.ui) ? game.ui : null);
  const hud = () => { const u = U(); return u && u.hud ? u.hud : null; };
  const notify = (t, s) => { const u = U(); if (u) safe(() => u.notify(t, { seconds: s || 4 })); };
  const persist = () => safe(() => game.save.set(SLOT, { best: { ...state.best }, fares: state.fares, earned: state.earned, perks: { ...state.perks } }));
  function load() {
    const d = safe(() => game.save.get(SLOT, null)) || {};
    state.best = d.best && typeof d.best === 'object' ? { ...d.best } : {};
    state.fares = num(d.fares); state.earned = num(d.earned);
    state.perks = d.perks && typeof d.perks === 'object' ? { ...d.perks } : {};
  }

  function jobFor(v) {
    if (!v || v.alive === false) return null;
    for (const id in JOB_TYPES) if (JOB_TYPES[id].vehicles.includes(v.type)) return id;
    return null;
  }
  function busy() {
    if (real(game.missions) && game.missions.active) return true;
    if (real(game.races) && game.races.active) return true;
    if (real(game.stadium) && game.stadium.active) return true;
    return false;
  }

  // ------------------------------------------------------------------ job context
  function makeCtx(id, v) {
    const T = JOB_TYPES[id];
    const handles = [];        // level scoped: { remove() }
    const ctx = {
      game, id, def: T, vehicle: v, level: 1, earned: 0, data: {}, time: -1, ended: false, levelT: 0, pauseT: 0,
      rng: game.rng,
      track(h) { if (h) handles.push(h); return h; },
      clearLevel() { for (let i = handles.length - 1; i >= 0; i--) safe(() => handles[i].remove()); handles.length = 0; },
      blip(target, o = {}) {
        const u = U(), mk = real(game.markers) ? game.markers : null, ent = !!(target && target.position);
        const h = { b: null, m: null, remove() { if (h.b) safe(() => h.b.remove()); if (h.m) safe(() => h.m.remove()); h.b = h.m = null; } };
        if (u && u.blips) h.b = safe(() => u.blips.add({ target: ent ? target : { x: target.x, z: target.z }, type: o.type || 'objective', color: o.color, label: o.label, route: o.route !== false, tag: 'job' })) || null;
        if (mk && o.marker !== null) {
          const spec = { type: o.marker || (ent ? 'arrow' : 'ring'), radius: o.radius || 3, color: o.color3, tag: 'job', height: o.height };
          if (ent) spec.target = target; else spec.position = { x: target.x, y: groundY(target.x, target.z), z: target.z };
          h.m = safe(() => mk.add(spec)) || null;
        }
        return ctx.track(h);
      },
      objective(t) { const h = hud(); if (h) safe(() => h.setObjective(t)); },
      counter(label, value) { const h = hud(); if (h) safe(() => h.setCounter(label, value)); },
      setTime(sec) { ctx.time = sec; ctx._sync = 0; },
      addTime(sec) { if (ctx.time >= 0) { ctx.time += sec; ctx._sync = 0; } },
      say(text, who = 'Yolcu', sec = 3.2) { const u = U(); if (u && u.subtitle) safe(() => u.subtitle(who, text, sec)); },
      notify,
      done(pay, o = {}) { levelDone(pay, o); },
      fail(reason) { stop(reason, true); },
      npc(o) {
        if (!real(game.npcs)) return null;
        const p = o.position;
        const n = safe(() => game.npcs.spawn({ preset: o.preset || 'civilian', seed: o.seed, team: o.team || 'civilian', position: [p.x, groundY(p.x, p.z), p.z], yaw: num(o.yaw), weapon: o.weapon, accuracy: o.accuracy, health: o.health, behavior: o.behavior || 'idle', tag: 'job' }));
        if (n) ctx.track({ remove() { if (n.__jobKeep) return; safe(() => n.remove()); } });
        return n || null;
      },
      spawnVehicle(type, p, o = {}) {
        if (!real(game.vehicles)) return null;
        if (real(game.traffic)) safe(() => game.traffic.clearArea({ x: p.x, y: 0, z: p.z }, 8));
        const sv = safe(() => game.vehicles.spawn(type, { position: [p.x, groundY(p.x, p.z) + 0.6, p.z], yaw: num(p.yaw), color: o.color, mode: o.mode || 'parked' }));
        if (sv) ctx.track({ remove() { if (game.player.vehicle === sv) return; safe(() => game.vehicles.despawn(sv)); } });
        return sv || null;
      },
      marker(spec) {
        if (!real(game.markers)) return null;
        const mk = safe(() => game.markers.add({ ...spec, tag: 'job' }));
        return mk ? ctx.track({ remove() { safe(() => mk.remove()); } }) : null;
      },
      /** Let a dropped-off person walk away and vanish after `sec` (survives the level / job cleanup). */
      discard(npc, sec) { if (npc) { npc.__jobKeep = true; trash.push({ npc, t: sec }); } },
      later(sec, fn) { const h = { t: sec, fn, remove() { h.fn = null; } }; ctx._later.push(h); return h; },
      _later: [],
      _sync: 0,
    };
    return ctx;
  }
  function groundY(x, z) { const w = game.world; if (!real(w)) return 0; return num(safe(() => (w.surfaceY || w.heightAt).call(w, x, z))); }

  // ------------------------------------------------------------------ start / stop / levels
  function start(id) {
    const p = game.player, v = p && p.vehicle;
    id = id || jobFor(v);
    if (job || !id || !JOB_TYPES[id] || !v || jobFor(v) !== id) return false;
    if (busy()) { notify('Şu an iş alamazsın.'); return false; }
    const T = JOB_TYPES[id];
    if (T.noWanted && real(game.wanted) && num(game.wanted.level) > 0) { notify('Peşinde polis varken kimse binmez.'); return false; }
    const ctx = makeCtx(id, v);
    job = ctx;
    game.events.emit('job:started', { id, level: 1 });
    const u = U(); if (u) safe(() => u.banner({ kind: 'title', kicker: 'Meslek görevi', title: T.title, subtitle: T.intro, seconds: 2.6 }));
    if (T.siren && v.lights) v.lights.siren = true;
    if (T.suppressWanted && real(game.wanted)) { ctx.data.wantedWas = game.wanted.suppressed; game.wanted.suppressed = true; }
    safe(() => T.begin && T.begin(ctx));
    beginLevel();
    return true;
  }
  function beginLevel() {
    const ctx = job;
    if (!ctx) return;
    ctx.clearLevel(); ctx.levelT = 0; ctx.time = -1;
    ctx.counter(JOB_TYPES[ctx.id].counterLabel || 'Seviye', ctx.level);
    safe(() => JOB_TYPES[ctx.id].level(ctx));
  }
  function levelDone(pay, o) {
    const ctx = job;
    if (!ctx || ctx.pauseT > 0) return;
    pay = Math.round(num(pay));
    const T = JOB_TYPES[ctx.id];
    ctx.earned += pay; state.earned += pay;
    if (real(game.player)) safe(() => game.player.addMoney(pay));
    if (ctx.id === 'taxi') state.fares++;
    const lvl = ctx.level;
    state.best[ctx.id] = Math.max(num(state.best[ctx.id]), lvl);
    persist();
    game.events.emit('job:level', { id: ctx.id, level: lvl, pay });
    safe(() => game.audio.play('mission_passed'));
    const u = U();
    if (u) safe(() => u.banner({ kind: 'info', title: `${T.short} · Seviye ${lvl} tamam`, subtitle: `+${lira(pay)}${o.note ? ' · ' + o.note : ''}`, seconds: 2.4 }));
    checkPerks(ctx);
    ctx.level++;
    ctx.clearLevel();
    ctx.time = -1; const h = hud(); if (h) safe(() => h.setTimer('', null));
    ctx.pauseT = num(o.pause, 1.6);
  }
  function stop(reason, failed) {
    const ctx = job;
    if (!ctx) return false;
    job = null;
    ctx.ended = true;
    const T = JOB_TYPES[ctx.id];
    safe(() => T.end && T.end(ctx));
    ctx.clearLevel();
    for (const l of ctx._later) l.fn = null;
    if (T.siren && ctx.vehicle && ctx.vehicle.lights) ctx.vehicle.lights.siren = false;
    if (T.suppressWanted && real(game.wanted)) game.wanted.suppressed = !!ctx.data.wantedWas;
    const h = hud(); if (h) { safe(() => h.setObjective(null)); safe(() => h.setTimer('', null)); safe(() => h.setCounter('', null)); }
    const u = U(); if (u && u.blips) safe(() => u.blips.clear('job'));
    if (u && u.dialogue && !(real(game.missions) && game.missions.active)) safe(() => u.dialogue.clear());
    if (real(game.markers)) safe(() => game.markers.clear('job'));
    const done = ctx.level - 1;
    game.events.emit('job:ended', { id: ctx.id, level: done, earned: ctx.earned, reason: reason || '' });
    safe(() => game.audio.play(failed ? 'mission_failed' : 'ui_back'));
    if (ui) safe(() => ui.results({
      compact: true, kicker: 'Meslek görevi', title: `${T.button} bitti`, bigText: String(done), placeText: 'SEVİYE TAMAMLANDI',
      lost: done === 0, lines: [['Sebep', reason || 'İşi bıraktın'], ['En iyi seviye', String(num(state.best[ctx.id]))], ['Toplam kazanç', lira(ctx.earned)]], prize: ctx.earned > 0 ? lira(ctx.earned) : '',
    }, 4.5));
    return true;
  }

  // ------------------------------------------------------------------ perks
  function unlock(perk, silent) {
    if (!PERKS[perk] || state.perks[perk]) return false;
    state.perks[perk] = true; persist();
    game.events.emit('job:perk', { perk });
    if (!silent) {
      const u = U(); if (u) safe(() => u.banner({ kind: 'title', kicker: 'Yeni yetenek', title: PERKS[perk].title, subtitle: PERKS[perk].text, seconds: 4 }));
    }
    applyPerks(true);
    return true;
  }
  function checkPerks(ctx) {
    for (const k in PERKS) {
      const P = PERKS[k];
      if (state.perks[k] || P.job !== ctx.id) continue;
      if ((P.fares && state.fares >= P.fares) || (P.level && ctx.level >= P.level)) unlock(k);
    }
  }
  function applyPerks(now) {
    const p = game.player, ch = p && p.character;
    if (!ch) return;
    if (state.perks.health && num(ch.maxHealth, 100) < 150) { ch.maxHealth = 150; if (now) safe(() => p.heal(150)); }
    if (state.perks.fireproof && ch.__fireproof !== ch.takeDamage && typeof ch.takeDamage === 'function') {
      const orig = ch.takeDamage;
      const wrapped = function (amount, info) { if (info && (info.type === 'fire') && state.perks.fireproof) return 0; return orig.call(this, amount, info); };
      ch.takeDamage = wrapped; ch.__fireproof = wrapped;
    }
    if (state.perks.armor && now === 'respawn') safe(() => p.addArmor(100));
    if (state.perks.armor && now === true) safe(() => p.addArmor(100));
  }

  // ------------------------------------------------------------------ depots (parked job vehicles)
  function updateDepots() {
    const p = game.player, pp = p && p.position;
    if (!pp || !real(game.vehicles) || !real(game.world)) return;
    for (const d of depots) {
      if (d.v && (d.v.alive === false || !game.vehicles.list.includes(d.v))) { d.v = null; d.taken = false; }
      if (d.v && p.vehicle === d.v) d.taken = true;
      const poi = d.p || (d.p = safe(() => game.world.poi(d.poi)) || null);
      if (!poi) continue;
      const dist = Math.hypot(poi.x - pp.x, poi.z - pp.z);
      if (!d.v && dist < DEPOT_R && dist > 30) {
        const nav = game.world.nav, r = nav && nav.nearestRoad ? nav.nearestRoad(poi.x + Math.sin(poi.yaw) * d.ahead, poi.z + Math.cos(poi.yaw) * d.ahead, 40) : null;
        if (!r) { d.p = null; d.poi = '__none'; continue; }
        const w = num(r.edge && r.edge.width, 8), yaw = r.yaw;
        const x = r.x - Math.cos(yaw) * (w / 2 - 1.6), z = r.z + Math.sin(yaw) * (w / 2 - 1.6);      // kerb lane (right side)
        if (real(game.traffic)) safe(() => game.traffic.clearArea({ x, y: 0, z }, 8));
        d.v = safe(() => game.vehicles.spawn(d.type, { position: [x, groundY(x, z) + 0.6, z], yaw, mode: 'parked' })) || null;
        d.taken = false;
      } else if (d.v && !d.taken && dist > DEPOT_GONE && p.vehicle !== d.v) {
        safe(() => game.vehicles.despawn(d.v)); d.v = null;
      }
    }
  }

  // ------------------------------------------------------------------ nitro (taxi perk)
  function fixedUpdate(h) {
    if (!nitro.on) return;
    const v = game.player && game.player.vehicle, b = v && v.body;
    if (!b || v.alive === false) { nitro.on = false; return; }
    const m = num(b.mass, 1400);
    _f.set(Math.sin(v.yaw) * m * NITRO_ACCEL, 0, Math.cos(v.yaw) * m * NITRO_ACCEL);
    b.applyForce(_f);   // cannon-es: the point is relative to the centre of mass (default = no torque)
  }
  function fireNitro() {
    if (nitro.on || nitro.charge < 1) return;
    nitro.on = true; nitro.t = NITRO_TIME; nitro.charge = 0;
    safe(() => game.audio.play('engine_start', { volume: 0.6, pitch: 1.6 }));
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    cannon = safe(() => createWaterCannon(game)) || null;
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', () => { stop('Yeni oyun'); state.best = {}; state.fares = 0; state.earned = 0; state.perks = {}; persist(); }),
      ev.on('flow:continued', () => { load(); applyPerks(false); }),
      ev.on('flow:respawned', () => applyPerks('respawn')),
      ev.on('player:wasted', () => stop('Yaralandın')),
      ev.on('player:busted', () => stop('Enselendin')),
      ev.on('mission:started', () => stop('Görev başladı')),
      ev.on('player:exitVehicle', () => { if (job) stop('Araçtan indin'); }),
      ev.on('vehicle:collision', (e) => { if (job && e && e.vehicle === job.vehicle) safe(() => JOB_TYPES[job.id].onCrash && JOB_TYPES[job.id].onCrash(job, e)); }),
    ];
  }
  function update(dt) {
    if (!ui) { ui = safe(() => createEventUI(game)) || null; if (ui) api.ui = ui; }
    if (cannon) safe(() => cannon.update(dt));
    for (let i = trash.length - 1; i >= 0; i--) { const tr = trash[i]; tr.t -= dt; if (tr.t <= 0) { trash.splice(i, 1); safe(() => tr.npc.remove()); } }
    depotT -= dt;
    if (depotT <= 0) { depotT = 1; safe(updateDepots); }
    perkT -= dt;
    if (perkT <= 0) { perkT = 1; safe(() => applyPerks(false)); }
    const p = game.player, v = p && p.vehicle;
    // nitro
    const hasNitro = !!state.perks.nitro && !!v && v.type === 'taxi' && p.vehicle === v;
    if (nitro.on) { nitro.t -= dt; if (nitro.t <= 0) nitro.on = false; if (v && real(game.fx) && Math.random() < 0.5) safe(() => game.fx.emit('exhaust', { position: v.position, count: 2, scale: 1.4 })); }
    else if (nitro.charge < 1) nitro.charge = Math.min(1, nitro.charge + dt / NITRO_RECHARGE);
    if (ui) ui.setNitro(hasNitro ? nitro.charge : null, fireNitro);
    // the job
    if (job) {
      const ctx = job;
      if (!v || v !== ctx.vehicle) { stop('Araçtan indin'); }
      else if (ctx.vehicle.alive === false) stop('Araç hurdaya döndü', true);
      else {
        if (ctx.pauseT > 0) { ctx.pauseT -= dt; if (ctx.pauseT <= 0) beginLevel(); }
        else {
          ctx.levelT += dt;
          if (ctx.time >= 0) {
            ctx.time -= dt; ctx._sync -= dt;
            if (ctx._sync <= 0) { ctx._sync = 1; const h = hud(); if (h) safe(() => h.setTimer('Süre', Math.max(0, ctx.time))); }
            if (ctx.time <= 0) { stop('Süre doldu', true); return; }
          }
          for (let i = ctx._later.length - 1; i >= 0; i--) { const l = ctx._later[i]; if (!l.fn) { ctx._later.splice(i, 1); continue; } l.t -= dt; if (l.t <= 0) { const fn = l.fn; ctx._later.splice(i, 1); safe(fn); } }
          if (job === ctx) safe(() => JOB_TYPES[ctx.id].update(ctx, dt));
        }
      }
    }
    // the job key plate
    if (ui) {
      const id = !job && v && p.vehicle === v && game.mode === 'play' && !busy() ? jobFor(v) : null;
      // the plate only changes when the job / level / offered job changes (no per-frame allocations)
      const key = job ? 100 + job.level : id ? id.length + (state.best[id] | 0) * 1000 + 1 : 0;
      const kid = job ? job.id : id;
      if (key !== plateKey || kid !== plateId) {
        plateKey = key; plateId = kid;
        if (job) ui.claim('jobs', { text: 'İşi bırak', sub: `${JOB_TYPES[job.id].short} · Seviye ${job.level}`, icon: 'stop', prio: 1, onPress: () => stop('İşi bıraktın') });
        else if (id) {
          ui.claim('jobs', { text: JOB_TYPES[id].button, sub: state.best[id] ? `En iyi: seviye ${state.best[id]}` : 'Meslek görevi', icon: 'job', prio: 1, onPress: () => start(id) });
          if (!hinted && lastVeh !== v) { hinted = true; notify(`${JOB_TYPES[id].title}: bu araçla iş yapabilirsin (J / İŞ düğmesi).`, 5); }
        } else ui.release('jobs');
      }
      lastVeh = v || null;
    }
  }
  function frameUpdate(realDt) { if (ui) ui.update(realDt); }

  const api = {
    name: 'jobs',
    init, update, fixedUpdate, frameUpdate,
    JOBS: JOB_TYPES, PERKS, state, ui: null,
    get perks() { return state.perks; },
    get current() { return job ? { id: job.id, title: JOB_TYPES[job.id].title, level: job.level, earned: job.earned } : null; },
    get active() { return !!job; },
    get ctx() { return job; },
    get cannon() { return cannon; },
    get nitro() { return nitro; },
    start, stop: (reason) => stop(reason || 'İşi bıraktın'), jobFor, unlock, busy, fireNitro, depots,
    reset() { stop('Yeni oyun'); state.best = {}; state.fares = 0; state.perks = {}; persist(); },
    debug: {
      level(n) { if (job) { job.level = n; beginLevel(); } },
      solve() { return job ? safe(() => JOB_TYPES[job.id].solve && JOB_TYPES[job.id].solve(job)) : false; },
      setFares(n) { state.fares = n; persist(); },
    },
    dispose() { stop('Kapandı'); for (const o of offs) o(); offs = []; if (cannon) cannon.dispose(); if (ui) ui.dispose(); for (const d of depots) if (d.v && !d.taken) safe(() => game.vehicles.despawn(d.v)); },
  };
  return api;
}
