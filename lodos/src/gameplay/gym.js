// gym — "Spor salonu" (system 'gym', game.gym): three Demir Spor gyms (Üsküdar near the start, Beşiktaş on the European
// side, Kadıköy) with a lit front (door, canopy, sign board, walk-in ring), a dumbbell badge on the map and a walk-in
// interior built by world/interiors.js (the instance owned by activities: game.activities.interiors; room kind 'gym'
// registered by gymRoom.js into interiorRooms.ROOM_BUILDERS).
//   Inside: treadmills, exercise bikes, a bench press, dumbbells, punching bags, a boxing ring, two regulars working
//   out and the trainer. Walk up to a machine → interact ("Kullan") → pick a weight / pace → minigame (gymGames.js):
//     bench / dumbbells   alternate taps lift the weight: muscle + / fat − / sprint energy − per rep
//     treadmill / bike    alternate taps keep the pace in the green zone: stamina + / fat −; drop out of the zone on
//                         the treadmill for too long and you are thrown off it
//     punching bag        timed hits in the current fighting style's combo: a little muscle
//   Gains go through fitness.addBody(..., { gym: true }) → capped per game day; no sprint energy = the set ends.
//   Trainer: talk → his fighting style (Üsküdar Boks, Beşiktaş Kick boks, Kadıköy Sokak dövüşü; needs some muscle) →
//   a sparring round in the ring (he fights with that style through combat.modifiers / character.fightStyle). Bring him
//   down to 35 % of his stamina before yours drops under 30 → fitness.learnStyle(); losing / leaving the ring just
//   ends the round (healed). Wanted level is suppressed during the round.
// Placement: each gym claims a free low building (no POI) near a hint point whose facade faces a sidewalk; the door is
//   on that facade (deterministic per world). Drawn with 3 draw calls for all gyms (body, glow, sign).
//
// API (game.gym): sites [{ id, name, style, door { x, y, z, nx, nz, yaw }, x, z (walk-in point), zone }],
//   inside (bool, in a gym interior), site (current | null), station (active station | null), sparring (bool),
//   games (gymGames.js instance), trainer (Character | null), people, stations (GYM.stations),
//   enter(siteId) → bool, exit() → bool, use(stationId, level?) → bool (skips the option card), tap(side), stop(),
//   talkTrainer() → bool, startSpar() → bool, teleportNear() → bool, stats, dispose()
// Events: 'gym:rep' { station, reps }, 'gym:end' { station, reason, reps }, 'gym:spar' { result 'won'|'lost'|'left', style }.
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';
import { INTERIOR_LAYER } from '../world/interiors.js';
import { getSignAtlas } from '../world/buildingSigns.js';
import { GYM, registerGymRoom, buildExterior, signTexture, makeBarbell, makeDumbbell, makeBag } from './gymRoom.js';
import { createGymGames } from './gymGames.js';
import { GAINS, STYLES } from './fitnessData.js';
import { exercisePose } from '../entities/characterStrikes.js';

const SITES = [
  { id: 'gym_uskudar', name: 'Üsküdar Spor Salonu', style: 'boks', trainer: 'Antrenör Kemal', hint: [430, -140], seed: 7101 },
  { id: 'gym_besiktas', name: 'Beşiktaş Spor Salonu', style: 'kickboks', trainer: 'Antrenör Selçuk', hint: [-520, -110], seed: 7202 },
  { id: 'gym_kadikoy', name: 'Kadıköy Spor Salonu', style: 'sokak', trainer: 'Antrenör Nuri', hint: [720, 560], seed: 7303 },
];
const WALK_R = 0.95;
const SPAR_HP = 300, SPAR_WIN = 0.35, SPAR_LOSE = 30;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const LEVEL_NEED = { lift: [0, 15, 40], cardio: [0, 20, 45] };
const _v = new THREE.Vector3();

// ------------------------------------------------------------------ site search (pure)
function buildingsOf(world) {
  const l = world && ((world.layout && world.layout.buildings) || (world.data && world.data.layout && world.data.layout.buildings));
  return Array.isArray(l) ? l : [];
}
export function findGymSite(world, hx, hz, taken, minOk = 2) {
  const list = buildingsOf(world);
  const surf = world && typeof world.surfaceAt === 'function' ? world.surfaceAt : null;
  const isRoad = world && typeof world.isRoad === 'function' ? world.isRoad : null;
  let best = null, bestScore = Infinity;
  for (const b of list) {
    if (!b || b.poi || b.landmark || b.kind === 'landmark') continue;
    const w = num(b.w), d = num(b.d);
    if (w < 9 || d < 9 || w > 46 || d > 46) continue;
    const dist = Math.hypot(b.x - hx, b.z - hz);
    if (dist > 260) continue;
    const c = Math.cos(num(b.yaw)), s = Math.sin(num(b.yaw));
    for (let f = 0; f < 4; f++) {
      const fx = f === 0 ? 1 : f === 1 ? -1 : 0, fz = f === 2 ? 1 : f === 3 ? -1 : 0;
      const Lx = fx * w / 2, Lz = fz * d / 2;
      const x = b.x + Lx * c + Lz * s, z = b.z - Lx * s + Lz * c;
      const nx = fx * c + fz * s, nz = -fx * s + fz * c;
      let ok = 0;
      try {
        const s3 = surf ? surf(x + nx * 3, z + nz * 3) : 'sidewalk';
        const r9 = isRoad ? isRoad(x + nx * 9, z + nz * 9) || isRoad(x + nx * 12, z + nz * 12) : true;
        if (s3 === 'sidewalk' || s3 === 'plaza') ok += 2;
        else if (s3 === 'asphalt' || s3 === 'grass' || s3 === 'dirt') ok += 0.5;
        if (r9) ok += 1;
        if (surf && surf(x + nx * 1.2, z + nz * 1.2) === 'water') ok = -9;
      } catch (e) { ok = 0; }
      if (ok < minOk) continue;
      let clash = false;
      for (const t of taken) if (Math.hypot(t.x - x, t.z - z) < 18) { clash = true; break; }
      if (clash) continue;
      // nothing else right in front of the door (another building's footprint)
      const px = x + nx * 2.5, pz = z + nz * 2.5;
      let blocked = false;
      for (const o of list) {
        if (o === b || Math.abs(o.x - px) > 40 || Math.abs(o.z - pz) > 40) continue;
        const oc = Math.cos(num(o.yaw)), os = Math.sin(num(o.yaw)), dx = px - o.x, dz = pz - o.z;
        const lx = dx * oc - dz * os, lz = dx * os + dz * oc;
        if (Math.abs(lx) < num(o.w) / 2 + 0.6 && Math.abs(lz) < num(o.d) / 2 + 0.6) { blocked = true; break; }
      }
      if (blocked) continue;
      const score = dist - ok * 12 + Math.abs(num(b.height, 10) - 12) * 0.6;
      if (score < bestScore) { bestScore = score; best = { b, x, z, nx, nz, hw: (fx ? d : w) / 2 }; }
    }
  }
  if (!best) return null;
  const fy = world && typeof world.surfaceY === 'function' ? world.surfaceY : world && typeof world.heightAt === 'function' ? world.heightAt : null;
  let y = 0;
  try { y = fy ? num(fy(best.x + best.nx * 0.8, best.z + best.nz * 0.8)) : 0; } catch (e) { y = 0; }
  return { x: best.x, y, z: best.z, nx: best.nx, nz: best.nz, yaw: Math.atan2(best.nx, best.nz), hw: best.hw, building: best.b, kerb: 3 };
}

export function createGym(game) {
  const lowEnd = isLowEnd(game.quality);
  const sites = [];
  const stats = { sites: 0, enters: 0, reps: 0, spars: 0, triangles: 0 };
  let ext = null, games = null, blipsDone = false, offs = [];
  let cur = null;                // { site, anchor {x,y,z}, group, trainer, goers[], bars, bags[], dumb[] }
  let station = null, stationKind = null, overlayK = 0, overlayPhase = 0, promptKey = null, layerT = 0;
  let spar = null;               // { t, prevSuppressed, startHp, atkT, result }
  let capHinted = false;
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('gym', 'hook', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const I = () => { const a = game.activities; return real(a) && a.interiors ? a.interiors : null; };
  const fit = () => (real(game.fitness) ? game.fitness : null);
  const P = () => (real(game.player) ? game.player : null);
  const sound = (n, v) => safe(() => game.audio.play(n, v !== undefined ? { volume: v } : undefined));
  const toast = (t, s) => { const f = fit(); if (f && f.ui) safe(() => f.ui.toast(t, s)); else { const u = ui(); if (u) safe(() => u.notify(s ? `${t} — ${s}` : t, { seconds: 3.5 })); } };
  const W = (lx, ly, lz) => [cur.anchor.x + lx, cur.anchor.y + ly, cur.anchor.z + lz];

  // ------------------------------------------------------------------ setup
  function placeSites() {
    const taken = [];
    const shopZones = game.activities && Array.isArray(game.activities.zones) ? game.activities.zones : [];
    for (const z of shopZones) if (z && z.door) taken.push({ x: z.door.x, z: z.door.z });
    for (const s of SITES) {
      // strict (facade on a sidewalk + road ahead), else relaxed (test grounds without real surfaces)
      const door = safe(() => findGymSite(game.world, s.hint[0], s.hint[1], taken)) || safe(() => findGymSite(game.world, s.hint[0], s.hint[1], taken, 1));
      if (!door) continue;
      taken.push({ x: door.x, z: door.z });
      const zone = { id: s.id, kind: 'shop', shop: 'gym', x: door.x + door.nx * WALK_R, z: door.z + door.nz * WALK_R, r: WALK_R, door, poiLabel: s.name, armed: true, poi: s.id };
      sites.push({ ...s, door, x: zone.x, z: zone.z, zone });
    }
    stats.sites = sites.length;
    if (!sites.length) return;
    const geo = buildExterior(sites.map((s) => s.door));
    ext = new THREE.Group(); ext.name = 'gym-fronts';
    if (geo.body) { const m = new THREE.Mesh(geo.body, new THREE.MeshLambertMaterial({ vertexColors: true })); m.castShadow = false; m.receiveShadow = true; ext.add(m); stats.triangles += geo.body.index.count / 3; }
    if (geo.glow) { const m = new THREE.Mesh(geo.glow, new THREE.MeshBasicMaterial({ vertexColors: true, map: getSignAtlas(lowEnd) })); ext.add(m); stats.triangles += geo.glow.index.count / 3; }
    if (geo.sign) { const m = new THREE.Mesh(geo.sign, new THREE.MeshBasicMaterial({ map: signTexture(lowEnd), color: 0xffffff })); ext.add(m); stats.triangles += geo.sign.index.count / 3; }
    game.scene.add(ext);
  }
  function addBlips() {
    const u = ui();
    if (blipsDone || !u || !u.blips || typeof u.blips.add !== 'function') return;
    blipsDone = true;
    for (const s of sites) safe(() => u.blips.add({ target: { x: s.door.x, z: s.door.z }, type: 'shop', badge: 'gym', label: s.name, tag: 'gym' }));
  }

  // ------------------------------------------------------------------ interior dressing
  const setLayer = (o, only) => o.traverse((c) => { if (only) c.layers.set(INTERIOR_LAYER); else c.layers.enable(INTERIOR_LAYER); });
  function dress(zone) {
    const it = I();
    const site = sites.find((s) => s.zone === zone);
    if (!it || !site || !it.anchor) return;
    const a = it.anchor;
    cur = { site, anchor: { x: a.x, y: a.y, z: a.z }, group: new THREE.Group(), trainer: null, goers: [], bar: null, bags: [], dumb: [], bagV: [] };
    const g = cur.group; g.name = 'gym-props'; g.position.set(a.x, a.y, a.z);
    // wall sign behind the trainer desk
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshBasicMaterial({ map: signTexture(lowEnd) }));
    sign.position.set(0, 2.75, GYM.D / 2 - 0.04); sign.rotation.y = Math.PI; g.add(sign);
    // barbell on the rack
    cur.bar = makeBarbell(); g.add(cur.bar); placeBar(-1);
    for (const s of GYM.stations) if (s.type === 'bag') { const b = makeBag(); b.position.set(s.bx, 2.32, s.bz); g.add(b); cur.bags.push({ mesh: b, st: s, ang: 0, vel: 0 }); }
    game.scene.add(g);
    setLayer(g, true);
    // trainer + regulars
    const chars = game.characters;
    if (real(chars) && typeof chars.create === 'function') {
      const t = GYM.trainer;
      const tr = safe(() => chars.create({ preset: 'civilian', seed: site.seed, position: W(t.x, 0.05, t.z), yaw: t.yaw, kind: 'npc', team: 'civilian', name: site.trainer, health: SPAR_HP }));
      if (tr) { tr.invulnerable = true; tr.fightStyle = site.style; tr.fightPower = 0.55; safe(() => tr.face(t.yaw)); setLayer(tr.group, true); cur.trainer = tr; }
      for (const gdef of GYM.goers) {
        const st = GYM.stations.find((s) => s.id === gdef.station);
        if (!st) continue;
        const y = st.type === 'treadmill' ? 0.17 : 0.02;
        const ch = safe(() => chars.create({ preset: 'civilian', seed: gdef.seed + site.seed, position: W(st.x, y, st.z), yaw: st.yaw, kind: 'ped', team: 'civilian', name: 'Sporcu', physics: false }));
        if (!ch) continue;
        ch.invulnerable = true;
        safe(() => ch.face(st.yaw));
        const kind = st.type === 'treadmill' ? 'run' : 'bike';
        if (kind === 'bike') { safe(() => ch.setPose('sit')); ch.model.group.position.y = 0.3; }
        let ph = gdef.seed % 7 / 7;
        ch.anim.overlay = (an, T, dt, hy) => { ph = (ph + dt * (kind === 'run' ? 1.35 : 0.9)) % 1; return hy + exercisePose(an, kind, ph, 1, T, an.time); };
        setLayer(ch.group, true);
        cur.goers.push(ch);
      }
    }
  }
  function undress() {
    if (station) stopStation('leave', true);
    if (spar) endSpar('left', true);
    if (!cur) return;
    game.scene.remove(cur.group);
    cur.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map && o.material.map === signTexture(lowEnd)) o.material.dispose(); });
    const chars = game.characters;
    if (cur.trainer) safe(() => chars.remove(cur.trainer));
    for (const c of cur.goers) safe(() => chars.remove(c));
    cur = null;
    setPrompt(null);
  }
  function placeBar(p) {
    const b = GYM.bench, bar = cur && cur.bar;
    if (!bar) return;
    if (p < 0) bar.position.set(b.x, 1.1, b.rackZ + 0.03);
    else bar.position.set(b.x, 0.74 + 0.5 * clamp(p, 0, 1), b.rackZ + 0.52);
  }

  // ------------------------------------------------------------------ prompts
  function setPrompt(text, short) {
    const key = text || null;
    if (key === promptKey) return;
    promptKey = key;
    const u = ui();
    if (u) safe(() => u.prompt(key ? 'interact' : null, key || undefined));
    safe(() => game.input.setPrompt('interact', key ? short || 'Kullan' : null));
  }

  // ------------------------------------------------------------------ stations
  function stationById(id) { return GYM.stations.find((s) => s.id === id) || null; }
  function openStation(st) {
    const f = fit();
    const type = st.type, kind = type === 'treadmill' || type === 'bike' ? 'cardio' : type === 'bag' ? 'bag' : 'lift';
    if (kind === 'bag') { beginStation(st, 0); return true; }
    const need = LEVEL_NEED[kind], stat = kind === 'lift' ? 'muscle' : 'stamina';
    const val = f ? f.body[stat] : 0;
    const labels = kind === 'lift' ? [['Hafif', '10 kg'], ['Orta', '25 kg'], ['Ağır', '40 kg']] : [['Yürüyüş', 'Sakin tempo'], ['Koşu', 'Orta tempo'], ['Sprint', 'Yüksek tempo']];
    const statName = kind === 'lift' ? 'Kas' : 'Dayanıklılık';
    const d = f ? f.dailyLeft() : { muscle: 0, stamina: 0 };
    games.choose({
      title: st.name,
      text: kind === 'lift'
        ? `Sırayla SOL / SAĞ basarak kaldır. Her tekrar kas yapar, yağ yakar ve enerji harcar. Bugün kalan kas kazancı: +${d.muscle.toFixed(1)}.`
        : `Tempoyu yeşil bölgede tut: dayanıklılık artar, yağ yanar. Bugün kalan dayanıklılık kazancı: +${d.stamina.toFixed(1)}.`,
      options: labels.map(([l, s], i) => ({ id: i, label: l, sub: s, locked: val < need[i], why: `${statName} %${need[i]} gerekli` })),
      onPick: (lv) => beginStation(st, lv),
    });
    return true;
  }

  function camFor(st) {
    const x = st.x, z = st.z;
    switch (st.type) {
      case 'bench': return { position: W(x + 2.0, 1.7, z + 1.4), lookAt: W(x, 0.75, z - 0.8), fov: 50 };
      case 'dumbbell': return { position: W(x - 2.4, 1.75, z + 1.6), lookAt: W(x, 1.15, z), fov: 50 };
      case 'bag': return { position: W(x + 2.1, 1.65, z - 1.5), lookAt: W(x - 0.2, 1.15, z + 0.5), fov: 52 };
      default: return { position: W(x + 0.9, 1.75, z + 2.7), lookAt: W(x - 0.3, 1.0, z), fov: 50 };
    }
  }

  function beginStation(st, level) {
    const p = P(), ch = p && p.character, f = fit();
    if (!cur || !p || !ch || station || spar) return false;
    const kind = st.type === 'treadmill' || st.type === 'bike' ? 'cardio' : st.type === 'bag' ? 'bag' : 'lift';
    station = st; stationKind = kind; overlayK = 0; overlayPhase = 0;
    if (f) f.exercising = true;
    setPrompt(null);
    p.frozen = true;
    safe(() => ch.move(0, 0, 0));
    safe(() => p.holsterWeapon());
    const y = st.type === 'treadmill' ? 0.18 : 0.05;
    safe(() => p.teleport(...W(st.x, y, st.z), st.yaw));
    safe(() => ch.face(st.yaw));
    const mg = ch.model && ch.model.group;
    if (st.type === 'bench' && mg) { mg.rotation.x = -Math.PI / 2; mg.position.set(0, GYM.bench.top + 0.14, 0.62); }
    if (st.type === 'bike') { safe(() => ch.setPose('sit')); if (mg) mg.position.y = 0.32; }
    if (st.type === 'dumbbell' && ch.model) {
      for (const hand of [ch.model.leftHand, ch.model.rightHand]) { if (!hand) continue; const d = makeDumbbell(); d.rotation.y = Math.PI / 2; hand.add(d); setLayer(d, false); cur.dumb.push(d); }
    }
    const ex = st.type === 'bench' ? 'bench' : st.type === 'dumbbell' ? 'curl' : st.type === 'treadmill' ? 'run' : st.type === 'bike' ? 'bike' : null;
    if (ex) ch.anim.overlay = (an, T, dt, hy) => { overlayK = Math.min(1, overlayK + dt * 4); return hy + exercisePose(an, ex, overlayPhase, overlayK, T, an.time); };
    safe(() => game.cameraRig.cinematic(camFor(st)));
    const w = [0.62, 1, 1.42][level] || 1;
    games.start(kind, {
      title: st.name, level, fall: st.type === 'treadmill',
      onRep: (lv, good) => onRep(st, lv, good, w),
      onTick: (dt, r) => onCardio(st, dt, r),
      onEnd: (reason) => stopStation(reason, false),
    });
    return true;
  }

  function onRep(st, lv, good, w) {
    const f = fit(), ch = P() && P().character;
    if (stationKind === 'bag') {
      // a strike from the current style's combo, the bag swings on a clean hit
      const mm = real(game.combat) && game.combat.modifiers && game.combat.modifiers.melee ? safe(() => game.combat.modifiers.melee(ch)) : null;
      safe(() => ch.punch(mm ? mm.strike | 0 : 0));
      const bag = cur && cur.bags.find((b) => b.st === st);
      if (good) {
        if (bag) bag.vel += 2.2;
        sound('punch', 0.9);
        if (f) { if (!f.useEnergy(0.012)) return false; const got = f.addBody('muscle', GAINS.bagMuscle * (1 + 0.15 * Math.min(8, games.run.combo)), { gym: true }); capHint(got); }
        stats.reps++;
      }
      return true;
    }
    if (f) {
      if (!f.useEnergy(GAINS.repEnergy * w)) return false;
      const got = f.addBody('muscle', GAINS.repMuscle * w, { gym: true });
      f.addBody('fat', -GAINS.repFat * w);
      capHint(got);
    }
    sound('land', 0.6);
    stats.reps++;
    game.events.emit('gym:rep', { station: st.id, reps: games.run.reps });
    return true;
  }
  function onCardio(st, dt, r) {
    const f = fit();
    r.energy = f ? f.energy : 1;
    if (!f) return true;
    const k = 1 + 0.35 * r.level;
    if (!f.useEnergy(GAINS.cardioEnergy * dt * (0.4 + r.p) * k * (r.p > r.zone[1] ? 1.8 : 1))) return false;
    if (r.inZone) { const got = f.addBody('stamina', GAINS.cardioStamina * dt * k, { gym: true }); f.addBody('fat', -GAINS.cardioFat * dt * k); capHint(got, 'stamina'); }
    return true;
  }
  function capHint(got, stat = 'muscle') {
    if (got > 0 || capHinted) return;
    const f = fit();
    if (f && f.dailyLeft()[stat] <= 0) { capHinted = true; toast('Bugünlük bu kadar', stat === 'muscle' ? 'Kas kazancın yarın devam eder' : 'Dayanıklılık kazancın yarın devam eder'); }
  }

  function stopStation(reason, silent) {
    const st = station;
    if (!st) return;
    station = null; stationKind = null;
    const fz = fit(); if (fz) fz.exercising = false;
    if (games.active) games.end('leave');
    const p = P(), ch = p && p.character;
    if (ch) {
      ch.anim.overlay = null;
      const mg = ch.model && ch.model.group;
      if (mg) { mg.rotation.x = 0; mg.position.set(0, 0, 0); }
      if (st.type === 'bike') safe(() => ch.setPose(null));
    }
    for (const d of cur ? cur.dumb : []) d.removeFromParent();
    if (cur) cur.dumb.length = 0;
    placeBar(-1);
    safe(() => game.cameraRig.endCinematic(0.5));
    if (p) {
      p.frozen = false;
      if (cur) {
        // step off the machine (back towards the room centre)
        const back = st.type === 'treadmill' || st.type === 'bike' ? [1.4, 0] : st.type === 'dumbbell' ? [-1.1, 0] : st.type === 'bench' ? [1.0, 0] : [0, -1.0];
        safe(() => p.teleport(...W(st.x + back[0], 0.05, st.z + back[1]), st.yaw));
      }
      if (reason === 'fell' && ch && typeof ch.ragdoll === 'function') {
        _v.set(Math.sin(st.yaw) * -260, 120, Math.cos(st.yaw) * -260);
        safe(() => ch.ragdoll(_v, 1.6));
        sound('land', 1);
      }
    }
    safe(() => game.cameraRig.snap(false));
    const reps = games.run.reps;
    if (!silent) {
      if (reason === 'tired') toast('Yoruldun', 'Biraz dinlen, enerjin dolunca devam et');
      else if (reason === 'fell') toast('Banttan düştün!', 'Tempoyu yeşil bölgede tut');
      else if (reason === 'drop') toast('Set bitti', `${reps} tekrar`);
    }
    game.events.emit('gym:end', { station: st.id, reason, reps });
  }

  // ------------------------------------------------------------------ trainer + sparring
  function talkTrainer() {
    const f = fit(), site = cur && cur.site;
    if (!site || !cur.trainer || station || spar) return false;
    const st = STYLES[site.style], need = st.needMuscle, knows = f && f.knowsStyle(site.style), muscle = f ? f.body.muscle : 0;
    setPrompt(null);
    safe(() => cur.trainer.setPose('talk'));
    const done = () => safe(() => cur && cur.trainer && cur.trainer.setPose(null));
    if (knows) {
      games.dialog({ title: site.trainer, text: `${st.name} artık senin. Formunu korumak istersen ringe çıkalım, istemezsen aletler orada.`, onCancel: done,
        buttons: [{ label: 'Sparring yap', sub: 'Ödülsüz antrenman raundu', primary: true, onClick: () => { done(); startSpar(); } }, { label: 'Sonra', onClick: done }] });
    } else if (muscle < need) {
      games.dialog({ title: site.trainer, text: `${st.name} öğretirim ama önce kas yap. Kasın %${Math.round(muscle)}, en az %${need} olsun, sonra gel. Halter ve dambıl seni bekliyor.`, onCancel: done,
        buttons: [{ label: 'Tamam', primary: true, onClick: done }] });
    } else {
      games.dialog({ title: site.trainer, text: `Bana bir raunt dayanırsan sana ${st.name} öğretirim. ${st.desc}`, onCancel: done,
        buttons: [{ label: 'Sparring\'e başla', sub: `${st.name} öğren`, primary: true, onClick: () => { done(); startSpar(); } }, { label: 'Sonra', onClick: done }] });
    }
    return true;
  }

  function startSpar() {
    const p = P(), ch = p && p.character, tr = cur && cur.trainer;
    if (!cur || !p || !ch || !tr || spar || station) return false;
    const r = GYM.ring;
    safe(() => p.inventory && p.inventory.select('fist'));
    safe(() => p.holsterWeapon());
    safe(() => p.teleport(...W(r.x - 1.3, 0.12, r.z - 1.3), Math.PI * 0.25));
    safe(() => tr.teleport(...W(r.x + 1.2, 0.12, r.z + 1.2), Math.PI * 1.25));
    tr.invulnerable = false; tr.maxHealth = SPAR_HP; tr.health = SPAR_HP;
    const w = game.wanted;
    spar = { t: 0, prevSuppressed: real(w) ? !!w.suppressed : false, atkT: 1.4, startHp: SPAR_HP, result: null, endT: -1 };
    if (real(w)) w.suppressed = true;
    safe(() => game.cameraRig.snap(true));
    stats.spars++;
    games.start('spar', {
      title: `Sparring · ${STYLES[cur.site.style].name}`, keepInput: true,
      hint: 'Yumruk (ateş) ile vur. Antrenörü yıprat, canın 30\'un altına düşmesin.',
      onTick: () => true,
      onEnd: (reason) => { if (spar && !spar.result) endSpar(reason === 'leave' ? 'left' : 'lost', false); },
    });
    const u = ui(); if (u) safe(() => u.subtitle(cur.site.trainer, 'Gardını kaldır. Başla!', 2.5));
    return true;
  }

  function sparTick(dt) {
    const p = P(), ch = p && p.character, tr = cur && cur.trainer;
    if (!spar || !p || !ch || !tr) return;
    spar.t += dt;
    if (spar.endT >= 0) { spar.endT -= dt; if (spar.endT < 0) finishSpar(); return; }
    // trainer AI: close in, circle a little, strike with his style
    const dx = ch.position.x - tr.position.x, dz = ch.position.z - tr.position.z, d = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    safe(() => tr.face(yaw));
    if (d > 1.25) safe(() => tr.move(dx / d, dz / d, d > 3 ? 3.6 : 2.4));
    else {
      const side = Math.sin(spar.t * 0.9) > 0 ? 1 : -1;
      safe(() => tr.move(-dz / d * side, dx / d * side, 0.5));
    }
    spar.atkT -= dt;
    if (spar.atkT <= 0 && d < 1.7) { spar.atkT = 0.85 + Math.random() * 0.7; safe(() => game.combat.melee(tr)); }
    const r = GYM.ring, lx = ch.position.x - cur.anchor.x - r.x, lz = ch.position.z - cur.anchor.z - r.z;
    const hpT = num(tr.health) / spar.startHp, hpP = num(p.health) / Math.max(1, num(p.maxHealth, 100));
    games.hud({ fill: clamp(hpT, 0, 1), en: clamp(hpP, 0, 1), count: '', left: `Antrenör %${Math.round(hpT * 100)}`, right: `Sen ${Math.round(num(p.health))}` });
    if (hpT <= SPAR_WIN) endSpar('won', false);
    else if (num(p.health) <= SPAR_LOSE || p.alive === false) endSpar('lost', false);
    else if (Math.abs(lx) > r.half + 2.5 || Math.abs(lz) > r.half + 2.5) endSpar('left', false);
  }
  function endSpar(result, silent) {
    if (!spar || spar.result) { if (silent && spar) finishSpar(true); return; }
    spar.result = result;
    const tr = cur && cur.trainer, p = P();
    if (tr) { tr.invulnerable = true; safe(() => tr.move(0, 0, 0)); }
    if (games.active) games.end('done');
    const f = fit(), site = cur && cur.site;
    if (!silent) {
      const u = ui();
      if (result === 'won') {
        const learned = f && site ? f.learnStyle(site.style) : false;
        if (u) safe(() => u.subtitle(site.trainer, learned ? `İyi dövüştün. ${STYLES[site.style].name} artık senin.` : 'Hâlâ formdasın. Aferin.', 3.5));
        safe(() => tr && tr.setPose('cheer'));
        sound('mission_passed', 0.7);
      } else if (result === 'lost') {
        if (u) safe(() => u.subtitle(site.trainer, 'Daha çok çalışman lazım. Kas yap, gel.', 3));
      } else if (u) safe(() => u.subtitle(site.trainer, 'Ringden çıkan kaybeder. Hazır olunca gel.', 3));
    }
    game.events.emit('gym:spar', { result, style: site ? site.style : null });
    if (p && p.alive !== false) safe(() => p.heal(200));
    spar.endT = silent ? -1 : 1.2;
    if (silent) finishSpar(true);
  }
  function finishSpar() {
    if (!spar) return;
    const w = game.wanted;
    if (real(w)) w.suppressed = spar.prevSuppressed;
    const tr = cur && cur.trainer;
    if (tr) { tr.health = tr.maxHealth; safe(() => tr.setPose(null)); if (cur) { const t = GYM.trainer; safe(() => tr.teleport(...W(t.x, 0.05, t.z), t.yaw)); } }
    spar = null;
  }

  // ------------------------------------------------------------------ per frame
  function streetTick() {
    const it = I(), p = P();
    if (!it || it.phase !== 'street' || !p || p.inVehicle || p.alive === false || game.mode !== 'play') return;
    const pos = p.position;
    for (const s of sites) {
      const z = s.zone, d = Math.hypot(pos.x - z.x, pos.z - z.z);
      if (d > 30) { z.armed = true; continue; }
      if (d > WALK_R + 0.8) z.armed = true;
      if (!z.armed || d > WALK_R || Math.abs(pos.y - s.door.y) > 2.5) continue;
      const w = game.wanted;
      if (real(w) && num(w.level) > 0 && w.state === 'pursuit') { z.armed = false; const u = ui(); if (u) safe(() => u.notify('Polis peşindeyken spor salonuna giremezsin.', { seconds: 3 })); continue; }
      z.armed = false;
      safe(() => it.enter(z));
      stats.enters++;
      return;
    }
  }
  function insideTick(dt) {
    const p = P(), ch = p && p.character;
    if (!cur || !p || !ch) return;
    layerT -= dt;
    if (layerT <= 0) {
      layerT = 0.5;
      if (cur.trainer && cur.trainer.group) setLayer(cur.trainer.group, true);
      for (const g of cur.goers) if (g.group) setLayer(g.group, true);
    }
    // bags swing back
    for (const b of cur.bags) { b.vel += -b.ang * 18 * dt; b.vel *= Math.exp(-2.2 * dt); b.ang += b.vel * dt; b.mesh.rotation.x = b.ang * 0.35; }
    if (station) {
      overlayPhase = games.run.phase;
      if (station.type === 'bench') placeBar(games.run.p);
      if (stationKind !== 'cardio') games.run.energy = fit() ? fit().energy : 1;
      if (station.type === 'treadmill' && games.run.p > 0.05 && Math.random() < dt * 3) sound('footstep', 0.35);
      return;
    }
    if (spar) { sparTick(dt); return; }
    if (games.cardOpen || game.mode !== 'play' || p.frozen) { setPrompt(null); return; }
    const lx = ch.position.x - cur.anchor.x, lz = ch.position.z - cur.anchor.z;
    let near = null, nd = Infinity;
    for (const s of GYM.stations) {
      const d = Math.hypot(lx - s.x, lz - s.z);
      if (d < s.r && d < nd) { nd = d; near = s; }
    }
    const t = GYM.trainer, td = Math.hypot(lx - t.x, lz - t.z);
    if (!near && cur.trainer && td < t.r) {
      setPrompt(`${cur.site.trainer}: konuş`, 'Konuş');
      if (safe(() => game.input.pressed('interact')) === true) talkTrainer();
      return;
    }
    if (near) {
      setPrompt(`${near.name}: kullan`, 'Kullan');
      if (safe(() => game.input.pressed('interact')) === true) openStation(near);
    } else setPrompt(null);
  }

  // ------------------------------------------------------------------ system
  const sys = {
    name: 'gym',
    sites, stats, stations: GYM.stations,
    get inside() { const it = I(); return !!(cur && it && it.inside && it.kind === 'gym'); },
    get site() { return cur ? cur.site : null; },
    get station() { return station; },
    get sparring() { return !!spar; },
    get trainer() { return cur ? cur.trainer : null; },
    get people() { return cur ? cur.goers : []; },
    get anchor() { return cur ? cur.anchor : null; },
    get games() { return games; },

    enter(id) {
      const s = sites.find((x) => x.id === id), it = I(), p = P();
      if (!s || !it || !p) return false;
      if (p.inVehicle) safe(() => p.exitVehicle({ instant: true, silent: true }));
      return !!safe(() => it.enter(s.zone));
    },
    exit() { const it = I(); if (!it || !sys.inside) return false; if (station) stopStation('leave', true); if (spar) endSpar('left', true); return !!safe(() => it.exit()); },
    use(id, level = 0) { const st = stationById(id); if (!st || !cur) return false; games.closeCard(); return beginStation(st, level); },
    open(id) { const st = stationById(id); return !!(st && cur && openStation(st)); },
    tap(side) { games.tap(side); },
    stop() { if (station) { stopStation('leave', false); return true; } return false; },
    talkTrainer, startSpar,
    teleportNear() {
      const p = P();
      if (!p || !sites.length) return false;
      let best = null, bd = Infinity;
      for (const s of sites) { const d = Math.hypot(p.position.x - s.door.x, p.position.z - s.door.z); if (d < bd) { bd = d; best = s; } }
      const d = best.door;
      if (p.inVehicle) safe(() => p.exitVehicle({ instant: true, silent: true }));
      safe(() => p.teleport(d.x + d.nx * 4, d.y, d.z + d.nz * 4, d.yaw + Math.PI));
      safe(() => game.cameraRig.snap(true));
      best.zone.armed = false;
      return true;
    },

    init() {
      registerGymRoom();
      games = createGymGames(game);
      safe(placeSites);
      const ev = game.events;
      offs = [
        ev.on('interior:enter', (e) => { if (e && e.kind === 'gym') safe(() => dress(e.zone)); }),
        ev.on('interior:exit', (e) => { if (e && e.kind === 'gym') safe(undress); }),
        ev.on('player:wasted', () => { if (station) stopStation('leave', true); if (spar) endSpar('lost', true); games.closeCard(); }),
        ev.on('flow:newGame', () => { capHinted = false; }),
        ev.on('time:hour', (e) => { if (e && e.hour === 0) capHinted = false; }),
      ];
    },

    update(dt) {
      if (!blipsDone) addBlips();
      if (games) games.update(dt);
      if (cur) {
        const it = I();
        if (!it || !it.inside || it.kind !== 'gym') { if (!it || it.phase === 'street') undress(); return; }
        insideTick(dt);
      } else streetTick();
    },

    dispose() {
      for (const off of offs) safe(off); offs = [];
      safe(undress);
      if (games) { games.dispose(); games = null; }
      if (ext) { game.scene.remove(ext); ext.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); ext = null; }
      const u = ui(); if (u && u.blips) safe(() => u.blips.clear('gym'));
    },
  };
  return sys;
}
