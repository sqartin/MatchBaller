// dating — girlfriends / boyfriend and dates, San Andreas style. Registered system 'dating' (after the activities).
//   Partners (gameplay/datingData.js: Aylin · Moda kafesi, Dr. Elif · Kadıköy hastanesi, Av. Zeynep · Dolmabahçe
//   sahafları, Kerem · Üsküdar iskelesi) wait in front of "their" building (heart badge on the map once met; spawned
//   as invulnerable NPCs with distinct Rocketbox avatars when Deniz is within ~140 m). Walk up: "Tanış" (first time,
//   a short dialogue) then "Randevuya çık". She / he picks a plan by personality:
//     yemek / kahve  drive to the date lokanta (venue, Moda) → walk in together → "Masaya geç": both sit, table camera,
//                    choose a dish / drink (her favourite counts), pay;
//     dans           the night club (venue, Beyoğlu) → dance-floor rhythm minigame (ui/datingUI.js);
//     gezinti        a drive: she rides along (npcs follow → existing seating); 75 s of driving rated live ("Keyif"):
//                    the sea in view raises it, crashes and speeding past her comfort speed lower it.
//   …then take her home. The relationship meter (0–100) rises with how well it went; leaving her behind, a high
//   wanted level or crashing out end the date early. Rewards at 25 / 50 / 75 / 100: an outfit (wardrobe), her car
//   (parked at her place), a perk (Aylin: barber / tattoo half price · Elif: no hospital bill · Zeynep: no bail and
//   ammo kept when busted · Kerem: full health after every date) and a cash gift.
//   Phone: at game hours 10–22 a met partner may call (ring + call card): accept → meet at her place within ~2.5 game
//   hours (blip); missing it costs meter.
//   Saved under 'dating': { partners: { id: { met, meter, dates, rewards: [], car } } }.
// API: partners (runtime list: { id, def, met, meter, dates, rewards, npc, home }), date (current | null), ui (datingUI),
//      venues, meet(id) → bool, startDate(id, plan?) → bool, act() → bool (do the activity at the room spot now — tests),
//      call(id) → bool, endDate(ok, reason?), hasPerk(perkId) → bool, meterOf(id), reset(), dispose().
// Events: 'dating:met' { id }, 'dating:start' { id, plan }, 'dating:end' { id, ok, gain, meter }, 'dating:reward' { id, reward },
//         'dating:call' { id }.
import { PARTNERS, PLANS, MENUS, THRESHOLDS } from './datingData.js';
import { createVenues, findSite } from './venues.js';
import { createDatingUI } from '../ui/datingUI.js';
import { setOutfit, resolveLook } from '../entities/characterModel.js';
import { INTERIOR_LAYER } from '../world/interiors.js';
import { OUTFITS } from './activitiesShops.js';
import '../world/leisureRooms.js';

const SLOT = 'dating';
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
export const DATE_VENUES = Object.freeze([
  { id: 'lokanta_moda', room: 'lokanta', name: 'Deniz Kızı Lokantası', sub: 'Lokanta · Moda', target: { x: 520, z: 700 } },
  { id: 'kulup_beyoglu', room: 'club', name: 'Gece Kuşu', sub: 'Gece kulübü · Beyoğlu', target: { x: -350, z: 60 } },
]);
const SPAWN_R = 140, DESPAWN_R = 190, TALK_R = 2.4, DRIVE_TIME = 75, CALL_WAIT = 150;

export function createDating(game) {
  const partners = PARTNERS.map((def) => ({ id: def.id, def, met: false, meter: 0, dates: 0, rewards: [], car: false, npc: null, home: null, carV: null, lastCall: -1e9, seed: 0 }));
  let date = null, venues = null, offs = [], promptKey = null, appointment = null, layerT = 0, tryHomeT = 0, callTimer = 0, eatT = 0, busted = null;
  const dui = createDatingUI(game);
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('dating', 'dating', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const notify = (t, s = 5) => { const u = ui(); if (u) safe(() => u.notify(t, { seconds: s })); };
  const sound = (n) => safe(() => game.audio.play(n));
  const P = () => game.player;
  const now = () => num(game.time && game.time.elapsed);
  const byId = (id) => partners.find((p) => p.id === id) || null;
  const interiors = () => (real(game.activities) ? game.activities.interiors : null);
  const onMission = () => real(game.missions) && game.missions.active === true;
  const wantedLevel = () => (real(game.wanted) ? num(game.wanted.level) : 0);
  const say = (who, text, sec = 3.5) => { const u = ui(); if (u) safe(() => u.subtitle(who, text, sec)); };
  const pickLine = (list) => list[Math.floor(Math.random() * list.length) % list.length];
  const rnd = () => (game.rng && typeof game.rng.next === 'function' ? game.rng.next() : Math.random());

  // ------------------------------------------------------------------ save
  function load() {
    const d = safe(() => game.save.get(SLOT, null));
    for (const p of partners) {
      const s = d && d.partners && d.partners[p.id];
      p.met = !!(s && s.met); p.meter = Math.max(0, Math.min(100, num(s && s.meter))); p.dates = num(s && s.dates);
      p.rewards = s && Array.isArray(s.rewards) ? s.rewards.filter((r) => typeof r === 'string') : []; p.car = !!(s && s.car);
    }
  }
  const persist = () => safe(() => game.save.set(SLOT, { partners: Object.fromEntries(partners.map((p) => [p.id, { met: p.met, meter: p.meter, dates: p.dates, rewards: p.rewards.slice(), car: p.car }])) }));

  // ------------------------------------------------------------------ homes / npcs
  function locateHomes() {
    if (!real(game.world)) return;
    const w = game.world;
    for (const p of partners) {
      if (p.home) continue;
      const t = p.def.home.target;
      const s = safe(() => findSite(w, t, { radius: 120 }));
      if (s) { const d = s.door; p.home = { x: d.x + d.nx * 2.4 + d.nz * 1.6, z: d.z + d.nz * 2.4 - d.nx * 1.6, y: d.y, yaw: d.yaw }; }
      else p.home = { x: t.x, z: t.z, y: num(safe(() => w.heightAt(t.x, t.z))), yaw: 0 };
      p.blip = null;
    }
  }
  function seedFor(def) {
    const lib = real(game.characters) && game.characters.skins;
    const want = def.sex === 'm' ? 'm' : 'f';
    let fallback = 0;
    for (let s = 101; s < 30000; s += 1) {
      const look = safe(() => resolveLook('civilian', s));
      if (!look || look.sex !== want) continue;
      if (!fallback) fallback = s;
      if (def.avatar === 'mf01') return s;                 // the nurse / doctor avatar comes from the outfit match
      const c = lib && lib.index ? safe(() => lib.choose(look, 'civilian', s, 'npc', false)) : null;
      if (!lib || !lib.index) return fallback;
      if (c && c.body === def.avatar) return s;
    }
    return fallback || 4207;
  }
  function spawnNpc(p) {
    if (p.npc || !p.home || !real(game.npcs)) return;
    if (!p.seed) p.seed = seedFor(p.def);
    const h = p.home;
    const n = safe(() => game.npcs.spawn({ preset: 'civilian', seed: p.seed, team: 'ally', name: p.def.full, position: [h.x, h.y, h.z], yaw: h.yaw, tag: 'dating', keepBody: true, behavior: 'idle' }));
    if (!n) return;
    const c = n.character;
    c.invulnerable = true;
    c.datePartner = p.id;
    if (p.def.avatar === 'mf01') safe(() => setOutfit(c, p.def.outfit));
    safe(() => c.face(h.yaw));
    safe(() => c.setPose(p.def.id === 'aylin' ? 'phone' : p.def.id === 'zeynep' ? 'lean' : null));
    p.npc = n;
  }
  function despawnNpc(p) { if (p.npc) { safe(() => p.npc.remove()); p.npc = null; } }
  function blipHome(p, on) {
    const u = ui();
    if (on && !p.blip && u && u.blips && p.home) p.blip = safe(() => u.blips.add({ target: { x: p.home.x, z: p.home.z }, type: 'friend', badge: 'date', label: `${p.def.name} · ${p.def.home.label}`, color: '#d6457a', tag: 'dating' })) || null;
    if (!on && p.blip) { safe(() => p.blip.remove()); p.blip = null; }
  }
  function giftCar(p) {
    if (!p.car || !p.home || !real(game.vehicles) || (p.carV && p.carV.alive !== false && game.vehicles.list.includes(p.carV))) return;
    const s = real(game.world) ? safe(() => game.world.findSpawn({ x: p.home.x, y: 0, z: p.home.z }, { kind: 'car', min: 4, max: 30 })) : null;
    if (!s) return;
    p.carV = safe(() => game.vehicles.spawn(p.def.gift.car, { position: [s.x, num(safe(() => game.world.heightAt(s.x, s.z))) + 0.6, s.z], yaw: s.yaw, color: p.def.gift.color, mode: 'physics' })) || null;
  }

  // ------------------------------------------------------------------ prompts
  function setPrompt(text, short) {
    const key = text || null;
    if (key === promptKey) return;
    promptKey = key;
    const u = ui();
    if (u) safe(() => u.prompt(key ? 'interact' : null, key || undefined));
    safe(() => game.input.setPrompt('interact', key ? short || 'Konuş' : null));
  }

  // ------------------------------------------------------------------ meeting
  function meet(id) {
    const p = byId(id);
    if (!p || p.met) return false;
    p.met = true; p.meter = Math.max(p.meter, 5);
    persist();
    blipHome(p, true);
    const l = p.def.lines.meet;
    const u = ui();
    if (u) Promise.resolve(safe(() => u.subtitle(p.def.name, l[0], 3.5))).then(() => { if (!date) say(p.def.name, l[1], 3.5); }).catch(() => {});
    notify(`${p.def.full} ile tanıştın · ${p.def.job}. Telefonunda kayıtlı; randevuya çıkmak için yanına gel ya da aramasını bekle.`, 7);
    sound('ui_confirm');
    game.events.emit('dating:met', { id });
    return true;
  }
  function pickPlan(p) {
    const ids = Object.keys(PLANS);
    const w = ids.map((k) => (p.def.likes.includes(k) ? 3 : p.def.dislikes.includes(k) ? 0.5 : 1) * (date && date.plan === k ? 0.3 : 1));
    let x = rnd() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < ids.length; i++) { x -= w[i]; if (x <= 0) return ids[i]; }
    return ids[0];
  }

  // ------------------------------------------------------------------ dates
  function objective(text) { const u = ui(); if (u && u.hud) safe(() => u.hud.setObjective(text)); }
  function hudMeter(p) { const u = ui(); if (u && u.hud) safe(() => u.hud.setCounter(p ? `${p.def.name} ♥` : null, p ? `%${Math.round(p.meter)}` : null)); }
  let routeBlip = null;
  function route(target, label) {
    if (routeBlip) { safe(() => routeBlip.remove()); routeBlip = null; }
    const u = ui();
    if (target && u && u.blips) routeBlip = safe(() => u.blips.add({ target, type: 'objective', route: true, label, tag: 'dating-route' })) || null;
  }
  function venueFor(plan) { const pl = PLANS[plan]; if (!pl || !pl.venue || !venues) return null; return venues.list.find((v) => v.room === pl.venue) || null; }

  function startDate(id, plan) {
    const p = byId(id), pl = P();
    if (!p || date || !pl || pl.alive === false) return false;
    if (!p.met) meet(id);
    if (onMission()) { notify('Önce işini bitir; randevu bekleyebilir.'); return false; }
    if (wantedLevel() > 0) { notify(`${p.def.name}: "Peşinde polis varken mi? Hayır."`); return false; }
    if (!p.npc) spawnNpc(p);
    if (!p.npc) return false;
    setPrompt(null);
    plan = PLANS[plan] ? plan : pickPlan(p);
    const v = venueFor(plan);
    if (PLANS[plan].venue && !v) plan = 'gezinti';
    date = { p, plan, phase: 'go', t: 0, farT: 0, score: 0, extra: 0, drive: null, venue: venueFor(plan), inside: false, choice: null, kept: !!(appointment && appointment.p === p) };
    if (appointment && appointment.p === p) { appointment = null; }
    safe(() => p.npc.character.setPose(null));
    safe(() => p.npc.follow(pl, 2.2));
    say(p.def.name, pickLine(p.def.lines.ask.filter((l, i) => (plan === 'gezinti' ? /araba|gaz|sür|yol/i.test(l) : plan === 'dans' ? /dans/i.test(l) : plan === 'kahve' ? /kahve/i.test(l) : /yemek|lokanta|aç/i.test(l)) || i === 0)), 4);
    blipHome(p, true);
    hudMeter(p);
    refreshObjective();
    sound('ui_confirm');
    game.events.emit('dating:start', { id, plan });
    return true;
  }
  function refreshObjective() {
    if (!date) { objective(null); route(null); return; }
    const p = date.p, n = p.def.name, pl = PLANS[date.plan];
    if (date.phase === 'go' && date.venue) { objective(`${n}'i ${date.venue.name}'na götür`); route({ x: date.venue.x, z: date.venue.z }, date.venue.name); }
    else if (date.phase === 'go') { objective(`${n} ile ${pl.title.toLocaleLowerCase('tr-TR')}: bir araca binin, sahil boyunca gezin`); route(null); }
    else if (date.phase === 'drive') { objective(`${n}'i gezdir: denizi görün, kaza yapma, ${p.def.speedMax} km/s'i geçme`); route(null); }
    else if (date.phase === 'inside') objective(date.venue && date.venue.room === 'club' ? 'Dans pistine çık' : 'Masaya geç');
    else if (date.phase === 'activity') objective(null);
    else if (date.phase === 'leave') objective('Dışarı çık');
    else if (date.phase === 'home') { objective(`${n}'i evine bırak`); route({ x: p.home.x, z: p.home.z }, p.def.home.label); }
  }
  function endDate(ok, reason) {
    const d = date;
    if (!d) return;
    date = null;
    const p = d.p;
    let gain = 0;
    if (ok) {
      gain = 6 + Math.round(12 * Math.max(0, Math.min(1, d.score))) + (p.def.likes.includes(d.plan) ? 4 : 0) - (p.def.dislikes.includes(d.plan) ? 4 : 0) + (d.kept ? 2 : 0);
      p.dates++;
    } else gain = reason === 'cancel' ? 0 : -5;
    const before = p.meter;
    p.meter = Math.max(0, Math.min(100, p.meter + gain));
    persist();
    route(null); objective(null); hudMeter(null);
    dui.close();
    const u = ui(); if (u && u.hud) safe(() => u.hud.setTimer(null, null));
    if (P()) { P().frozen = false; const c = P().character; if (c && c._pose === 'sit') safe(() => c.setPose(null)); }
    if (p.npc) {
      safe(() => p.npc.setBehavior('idle'));
      if (p.npc.character.vehicle) safe(() => p.npc.exitVehicle());
      // walk home (or pop back there if far / inside)
      const c = p.npc.character, h = p.home;
      if (Math.hypot(c.position.x - h.x, c.position.z - h.z) > 60 || Math.abs(c.position.y - h.y) > 20) safe(() => c.teleport(h.x, h.y, h.z, h.yaw));
      else safe(() => p.npc.goTo({ x: h.x, z: h.z }, { onArrive: () => safe(() => c.face(h.yaw)) }));
    }
    if (ok) {
      say(p.def.name, pickLine(p.def.lines.home), 4);
      notify(`Randevu bitti · ${p.def.name} ♥ %${Math.round(before)} → %${Math.round(p.meter)} (${gain >= 0 ? '+' : ''}${gain})`, 6);
      if (p.def.perk.id === 'sef' && p.rewards.includes('perk')) safe(() => P().heal(1000));
      sound('mission_passed');
      rewards(p);
    } else if (reason && reason !== 'cancel') { notify(`${reason} (${gain})`, 6); sound('mission_failed'); }
    game.events.emit('dating:end', { id: p.id, ok: !!ok, gain, meter: p.meter });
  }
  function rewards(p) {
    for (const th of THRESHOLDS) {
      if (p.meter < th.at || p.rewards.includes(th.reward)) continue;      // (also catches up skipped thresholds)
      p.rewards.push(th.reward);
      const n = p.def.name;
      if (th.reward === 'outfit') {
        const id = p.def.gift.outfit, o = OUTFITS.find((x) => x.id === id);
        const w = real(game.activities) && game.activities.wardrobe;
        if (w && o && Array.isArray(w.owned) && !w.owned.includes(id)) { w.owned.push(id); safe(() => game.save.set('wardrobe', { owned: w.owned.slice(), equipped: w.equipped })); }
        notify(`${n} sana hediye aldı: ${o ? o.name : 'yeni kıyafet'}. Dolabında, kıyafetçide giyebilirsin.`, 7);
      } else if (th.reward === 'car') {
        p.car = true;
        giftCar(p);
        notify(`${n} arabasının yedek anahtarını sana verdi. Arabası evinin önünde duruyor.`, 7);
      } else if (th.reward === 'perk') notify(`${n} ♥ %75 · ${p.def.perk.name}: ${p.def.perk.desc}.`, 8);
      else if (th.reward === 'love') { safe(() => P().addMoney(2500)); notify(`${n} artık sevgilin! Hediye: +${lira(2500)}`, 8); }
      sound('pickup');
      game.events.emit('dating:reward', { id: p.id, reward: th.reward });
    }
    persist();
  }

  // ---- activities inside the venue
  function spotOf() {
    const it = interiors();
    if (!it || !it.inside || !date || !date.venue || !it.zone || it.zone.venue !== date.venue || !it.spec || !it.spec.spots) return null;
    return { it, spot: it.spec.spots[0], a: it.anchor };
  }
  function cinematic(a, v) { if (v && real(game.cameraRig)) safe(() => game.cameraRig.cinematic({ position: [a.x + v.position[0], a.y + v.position[1], a.z + v.position[2]], lookAt: [a.x + v.lookAt[0], a.y + v.lookAt[1], a.z + v.lookAt[2]], fov: v.fov || 50, blend: 0.6 })); }
  function act() {
    const s = spotOf(), pl = P();
    if (!s || !date || date.phase !== 'inside' || !pl) return false;
    const { spot, a } = s, p = date.p, c = p.npc && p.npc.character;
    date.phase = 'activity';
    setPrompt(null); refreshObjective();
    pl.frozen = true;
    if (date.venue.room === 'lokanta') {
      const sa = spot.seatA, sb = spot.seatB;
      safe(() => pl.teleport(a.x + sa.x, a.y + 0.05, a.z + sa.z, sa.yaw));
      safe(() => pl.character.setPose('sit'));
      if (c) { safe(() => p.npc.setBehavior('idle')); safe(() => c.teleport(a.x + sb.x, a.y + 0.05, a.z + sb.z, sb.yaw)); safe(() => c.face(sb.yaw)); safe(() => c.setPose('sit')); }
      cinematic(a, spot.view);
      const menu = MENUS[date.plan === 'kahve' ? 'kahve' : 'yemek'];
      const fav = menu.find((m) => m.id === p.def.food);
      dui.choose({
        title: date.plan === 'kahve' ? 'Ne içelim?' : 'Ne yiyelim?', sub: `${date.venue.name} · ${p.def.name} ile`,
        hint: fav ? `${p.def.name} ipucu veriyor: "${fav.name.toLocaleLowerCase('tr-TR')} buranın meşhuruymuş…"` : `${p.def.name} menüye bakıyor.`,
        options: menu, cancel: true,
        onPick: (op) => mealPicked(op),
      });
    } else {
      const st = spot.stand;
      safe(() => pl.teleport(a.x + st.x, a.y + 0.05, a.z + st.z, st.yaw));
      if (c) { safe(() => p.npc.setBehavior('idle')); safe(() => c.teleport(a.x + st.x + 1.1, a.y + 0.05, a.z + st.z + 0.4, st.yaw + Math.PI)); safe(() => c.setPose('cheer')); }
      safe(() => pl.character.setPose('cheer'));
      cinematic(a, spot.view);
      dui.dance({ who: p.def.name, seconds: 22, onDone: (acc) => activityDone(acc, acc > 0.75 ? 'Harika dans ettin!' : acc > 0.45 ? 'Fena değildi, eğlendim.' : 'Ayaklarıma bastın ama olsun…') });
    }
    return true;
  }
  function mealPicked(op) {
    const pl = P(), d = date;
    if (!d) return;
    if (!op) { d.phase = 'inside'; standUp(); refreshObjective(); return; }
    if (num(pl.money) < op.price) { notify(`Hesap ${lira(op.price)}. Cebinde yetecek para yok… mahcup oldun.`); d.phase = 'inside'; standUp(); refreshObjective(); return; }
    safe(() => pl.addMoney(-op.price));
    sound('money');
    d.choice = op;
    eatT = 3.2;
    const u = ui(); if (u) safe(() => u.fade(0.35, 0.4));
  }
  function standUp() {
    const pl = P();
    if (pl) { pl.frozen = false; safe(() => pl.character.setPose(null)); }
    const c = date && date.p.npc && date.p.npc.character;
    if (c) safe(() => c.setPose(null));
    if (real(game.cameraRig)) safe(() => game.cameraRig.endCinematic(0.5));
  }
  function activityDone(score, line) {
    const d = date;
    if (!d) return;
    d.score = Math.max(d.score, score);
    standUp();
    say(d.p.def.name, line, 3.5);
    d.phase = 'leave';
    refreshObjective();
  }

  // ---- drive rating
  function onCollision(e) {
    const d = date;
    if (!d || !d.drive || !e) return;
    const pl = P();
    if (pl && pl.vehicle && e.vehicle === pl.vehicle && num(e.speed) > 3) { d.drive.crashes++; d.drive.fun = Math.max(0, d.drive.fun - 0.18); say(d.p.def.name, d.drive.crashes > 1 ? 'Deniz! Bir daha çarparsan inerim!' : 'Ay! Dikkat et!', 2); }
  }
  function updateDrive(dt) {
    const d = date, pl = P(), dr = d.drive, v = pl.vehicle;
    const both = v && d.p.npc && d.p.npc.character.vehicle === v;
    const u = ui();
    if (!both) { if (u && u.hud) safe(() => u.hud.setTimer(null, null)); return; }
    dr.t += dt;
    const kmh = Math.abs(num(v.speed)) * 3.6;
    let sea = 0;
    if (real(game.world) && typeof game.world.ambientAt === 'function') sea = num(safe(() => game.world.ambientAt(v.position).sea));
    if (kmh > 8 && sea > 0.3) { dr.scenic += dt; dr.fun = Math.min(1, dr.fun + dt * 0.012); }
    if (kmh > d.p.def.speedMax) { dr.speeding += dt; dr.fun = Math.max(0, dr.fun - dt * 0.03); if (dr.warn <= 0) { dr.warn = 6; say(d.p.def.name, `Yavaş! ${d.p.def.speedMax}'i geçme dedim!`, 2); } }
    else if (kmh > 15) dr.fun = Math.min(1, dr.fun + dt * 0.004);
    dr.warn -= dt;
    if (u && u.hud) { safe(() => u.hud.setTimer('Gezinti', Math.max(0, DRIVE_TIME - dr.t))); safe(() => u.hud.setCounter('Keyif', `%${Math.round(dr.fun * 100)}`)); }
    if (dr.t >= DRIVE_TIME) {
      const s = Math.max(0, Math.min(1, 0.25 + 0.5 * (dr.scenic / DRIVE_TIME) + 0.45 * dr.fun - 0.12 * dr.crashes - 0.4 * (dr.speeding / DRIVE_TIME)));
      d.score = s;
      if (u && u.hud) safe(() => u.hud.setTimer(null, null));
      hudMeter(d.p);
      say(d.p.def.name, s > 0.7 ? 'Bu manzara, bu sürüş… harikaydı!' : s > 0.4 ? 'Güzel bir turdu.' : 'Bir dahakine ben süreyim bence.', 3.5);
      d.drive = null;
      d.phase = 'home';
      refreshObjective();
    }
  }

  // ---- per frame date logic
  function updateDate(dt) {
    const d = date, pl = P(), p = d.p, n = p.npc;
    if (!n || !n.character || n.removed) { endDate(false, `${p.def.name} ortadan kayboldu.`); return; }
    if (onMission()) { endDate(false, 'cancel'); return; }
    if (wantedLevel() >= 3) { endDate(false, p.def.lines.scared); return; }
    d.t += dt;
    const c = n.character, it = interiors();
    const inRoom = !!(it && it.inside);
    // the partner is drawn inside rooms too
    layerT -= dt;
    if (layerT <= 0) { layerT = 0.5; if (c.group) c.group.traverse((o) => o.layers.enable(INTERIOR_LAYER)); }
    if (eatT > 0) {
      eatT -= dt;
      if (eatT <= 0) {
        const u = ui(); if (u) safe(() => u.fade(0, 0.5));
        const op = d.choice, fav = op && op.id === p.def.food;
        activityDone(fav ? 1 : 0.6 + rnd() * 0.15, fav ? `${op.name}! Tam benim sevdiğim. Aklında tutmuşsun.` : `${op ? op.name : 'Yemek'} güzeldi, teşekkür ederim.`);
      }
      return;
    }
    if (!inRoom) {
      const dist = Math.hypot(c.position.x - pl.position.x, c.position.z - pl.position.z);
      const together = pl.vehicle && c.vehicle === pl.vehicle;
      if (!together && dist > 70) { d.farT += dt; if (d.farT > 12) { endDate(false, p.def.lines.bored); return; } } else d.farT = 0;
    }
    if (d.phase === 'go' && d.plan === 'gezinti' && pl.vehicle && c.vehicle === pl.vehicle) {
      d.drive = { t: 0, scenic: 0, speeding: 0, crashes: 0, fun: 0.5, warn: 0 };
      d.phase = 'drive';
      say(p.def.name, pickLine(p.def.lines.yes), 3.5);
      refreshObjective();
    }
    if (d.phase === 'drive') { updateDrive(dt); return; }
    if (d.phase === 'home') {
      const h = p.home, dh = Math.hypot(pl.position.x - h.x, pl.position.z - h.z), dc = Math.hypot(c.position.x - h.x, c.position.z - h.z);
      const slow = !pl.vehicle || Math.abs(num(pl.vehicle.speed)) < 2;
      if (dh < 14 && dc < 18 && slow) endDate(true);
      return;
    }
    if (d.phase === 'inside') {
      const s = spotOf();
      if (s && !pl.frozen && game.mode === 'play') {
        const near = Math.hypot(pl.position.x - (s.a.x + s.spot.x), pl.position.z - (s.a.z + s.spot.z)) < s.spot.r;
        setPrompt(near ? s.spot.label : null, s.spot.short);
        if (near && safe(() => game.input.pressed('interact')) === true) act();
      }
    }
  }

  function onEnter(e) {
    const d = date;
    if (!d || !e || !e.zone) return;
    if (d.phase !== 'go' || !d.venue || e.zone.venue !== d.venue) return;
    const c = d.p.npc && d.p.npc.character, door = d.venue.door, it = interiors();
    if (!c || Math.hypot(c.position.x - door.x, c.position.z - door.z) > 22) { notify(`${d.p.def.name} dışarıda kaldı. Onu da getir.`); return; }
    const a = it.anchor, sp = it.spec.spots[0];
    const tx = sp.seatB ? sp.seatB.x : sp.x + 1.2, tz = sp.seatB ? sp.seatB.z - 1.0 : sp.z;
    safe(() => d.p.npc.setBehavior('idle'));
    safe(() => c.teleport(a.x + tx, a.y + 0.05, a.z + tz, 0));
    if (c.group) c.group.traverse((o) => o.layers.enable(INTERIOR_LAYER));
    d.phase = 'inside';
    refreshObjective();
  }
  function onExit(e) {
    const d = date;
    setPrompt(null);
    if (!d || !e || !e.zone || !d.venue || e.zone.venue !== d.venue) return;
    const c = d.p.npc && d.p.npc.character, pl = P(), door = d.venue.door;
    if (c && pl && (d.phase === 'inside' || d.phase === 'leave' || d.phase === 'activity')) {
      safe(() => c.setPose(null));
      safe(() => c.teleport(door.x + door.nx * 2.3 + door.nz * 1.1, door.y, door.z + door.nz * 2.3 - door.nx * 1.1, door.yaw));
      safe(() => d.p.npc.follow(pl, 2.2));
    }
    if (d.phase === 'leave') d.phase = 'home';
    else if (d.phase === 'inside' || d.phase === 'activity') { dui.close(); standUp(); d.phase = 'go'; }
    refreshObjective();
  }

  // ------------------------------------------------------------------ phone
  function call(id) {
    const p = byId(id);
    if (!p || !p.met || date || appointment || dui.callOpen || onMission()) return false;
    if (!p.home) locateHomes();
    p.lastCall = now();
    const plan = pickPlan(p);
    const sky = game.sky, hr = real(sky) && Number.isFinite(sky.timeOfDay) ? Math.floor(sky.timeOfDay + 2) % 24 : 20;
    dui.call({
      who: p.def.name, text: `"${pickLine(p.def.lines.ask)}" · Saat ${String(hr).padStart(2, '0')}:00'e kadar ${p.def.home.label}'nda buluşalım mı?`,
      onAnswer: (yes) => {
        if (!yes) { p.meter = Math.max(0, p.meter - 1); persist(); notify(`${p.def.name}: "${pickLine(p.def.lines.no)}" (−1)`); return; }
        appointment = { p, plan, until: now() + CALL_WAIT };
        blipHome(p, true);
        route({ x: p.home.x, z: p.home.z }, `${p.def.name} · buluşma`);
        objective(`${p.def.name} ile ${p.def.home.label}'nda buluş`);
        notify(`${p.def.name} ile buluşma: ${p.def.home.label}. Geç kalma!`, 5);
      },
    });
    callTimer = 20;
    game.events.emit('dating:call', { id });
    return true;
  }
  function onHour(e) {
    if (date || appointment || dui.callOpen || onMission() || game.mode !== 'play') return;
    const hr = num(e && e.hour, -1);
    if (hr < 10 || hr > 22) return;
    const cands = partners.filter((p) => p.met && p.meter >= 5 && now() - p.lastCall > 300);
    if (!cands.length || rnd() > 0.3) return;
    call(cands[Math.floor(rnd() * cands.length) % cands.length].id);
  }

  // ------------------------------------------------------------------ perks (Elif: hospital, Zeynep: lawyer)
  const hasPerk = (perk) => partners.some((p) => p.def.perk.id === perk && p.rewards.includes('perk'));
  function onRespawned(e) {
    if (!e) return;
    const pl = P();
    if (e.kind === 'wasted' && hasPerk('doktor') && num(e.cost) > 0) { safe(() => pl.addMoney(num(e.cost))); notify('Dr. Elif hastane masrafını hallettirdi. Geçmiş olsun.', 5); }
    if (e.kind === 'busted' && hasPerk('avukat')) {
      if (num(e.cost) > 0) safe(() => pl.addMoney(num(e.cost)));
      if (busted && pl.inventory && typeof pl.inventory.deserialize === 'function') safe(() => pl.inventory.deserialize(busted));
      notify('Av. Zeynep Kaya seni kefaletsiz çıkardı, mühimmatına da dokunamadılar.', 6);
    }
    busted = null;
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    venues = createVenues(game, { interiors });
    for (const v of DATE_VENUES) venues.add({ id: v.id, room: v.room, name: v.name, sub: v.sub, label: v.sub, color: v.room === 'club' ? 0xff3fa4 : 0xe86a8a, badge: 'date', blipLabel: v.name, target: v.target });
    locateHomes();
    for (const p of partners) if (p.met) blipHome(p, true);
    const ev = game.events;
    offs = [
      ev.on('interior:enter', onEnter), ev.on('interior:exit', onExit),
      ev.on('vehicle:collision', onCollision),
      ev.on('time:hour', onHour),
      ev.on('flow:respawned', onRespawned),
      ev.on('player:busted', () => { const inv = P() && P().inventory; busted = inv && typeof inv.serialize === 'function' ? safe(() => inv.serialize()) : null; if (date) endDate(false, 'Tutuklandın, randevu yarım kaldı.'); }),
      ev.on('player:wasted', () => { if (date) endDate(false, 'Randevu hastanede bitti.'); }),
      ev.on('mission:started', () => { if (date) endDate(false, 'cancel'); }),
      ev.on('flow:newGame', () => reset()),
      ev.on('flow:continued', () => { load(); for (const p of partners) { blipHome(p, p.met); } }),
    ];
  }
  function reset() {
    if (date) endDate(false, 'cancel');
    appointment = null;
    for (const p of partners) { p.met = false; p.meter = 0; p.dates = 0; p.rewards = []; p.car = false; blipHome(p, false); }
    persist();
  }
  function update(dt) {
    const pl = P();
    if (!pl || !pl.position) return;
    if (venues) venues.update(dt);
    tryHomeT -= dt;
    if (tryHomeT <= 0) {
      tryHomeT = 0.5;
      if (partners.some((p) => !p.home)) locateHomes();
      for (const p of partners) {
        if (!p.home) continue;
        const d = Math.hypot(pl.position.x - p.home.x, pl.position.z - p.home.z);
        const onDate = date && date.p === p;
        if (!p.npc && d < SPAWN_R && !onDate && Math.abs(pl.position.y - p.home.y) < 60) spawnNpc(p);
        else if (p.npc && d > DESPAWN_R && !onDate) despawnNpc(p);
        if (p.car && d < SPAWN_R && !onDate) giftCar(p);
      }
    }
    if (callTimer > 0) { callTimer -= dt; if (callTimer <= 0 && dui.callOpen) dui.hangUp(); }
    if (appointment) {
      const a = appointment, h = a.p.home;
      if (now() > a.until) { appointment = null; a.p.meter = Math.max(0, a.p.meter - 5); persist(); route(null); objective(null); notify(`${a.p.def.name} seni bekledi ama gelmedin. (−5)`, 5); }
      else if (Math.hypot(pl.position.x - h.x, pl.position.z - h.z) < 8 && !pl.inVehicle) startDate(a.p.id, a.plan);
      else if (Math.hypot(pl.position.x - h.x, pl.position.z - h.z) < 14 && pl.inVehicle && Math.abs(num(pl.vehicle.speed)) < 2) startDate(a.p.id, a.plan);
    }
    if (date) { updateDate(dt); return; }
    // talk to a partner standing at home
    if (game.mode !== 'play' || pl.inVehicle || pl.frozen || pl.alive === false || (interiors() && interiors().phase !== 'street')) { if (promptKey) setPrompt(null); return; }
    let near = null;
    for (const p of partners) { const c = p.npc && p.npc.character; if (c && Math.hypot(c.position.x - pl.position.x, c.position.z - pl.position.z) < TALK_R) { near = p; break; } }
    setPrompt(near ? (near.met ? `${near.def.name}: Randevuya çık` : `${near.def.name} ile tanış`) : null, near ? (near.met ? 'Randevu' : 'Tanış') : null);
    if (near && safe(() => game.input.pressed('interact')) === true) { if (!near.met) meet(near.id); else startDate(near.id); }
  }

  return {
    name: 'dating',
    init, update, reset,
    frameUpdate(realDt) { dui.update(realDt); },
    partners, ui: dui,
    get date() { return date; },
    get appointment() { return appointment; },
    get venues() { return venues; },
    meet, startDate, act, call, endDate, hasPerk,
    meterOf: (id) => { const p = byId(id); return p ? p.meter : 0; },
    dispose() {
      for (const off of offs) safe(off); offs = [];
      if (date) endDate(false, 'cancel');
      for (const p of partners) { despawnNpc(p); blipHome(p, false); }
      route(null);
      dui.dispose();
      if (venues) venues.dispose();
    },
  };
}
