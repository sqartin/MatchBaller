// salon — barbershops and tattoo parlours (San Andreas style). Registered system 'salon' (after the activities).
//   Venues (gameplay/venues.js, scissors / needle badges on the map): 3 barbershops (Usta Makas · Kadıköy, Kral Berber ·
//   Beşiktaş, Köşe Berber · Üsküdar) and 2 tattoo parlours (Mürekkep Atölyesi · Moda, Kara Kalem · Beyoğlu). Walk in →
//   world/interiors.js room ('barber' / 'tattoo', world/leisureRooms.js) → sit in the chair (interact at the chair spot)
//   → mirror close-up camera + the shop panel (ui/shop.js): every card previews live on Deniz, "buy" pays from the wallet
//   and keeps it; closing the panel reverts unpaid previews.
//     Berber   hairstyles (entities/charStyle.js HAIR_STYLES), beards / moustaches (BEARD_STYLES), hair & beard colour.
//     Dövmeci  tattoos (design × body slot; one per slot, a new one replaces the old) + laser removal. During the
//              session Deniz wears a tank top so arms / shoulders show (tattoos are only drawn on bare skin).
//   The look persists in the save under 'style' ({ hair, beard, color, tattoos }) and is re-applied after respawn,
//   outfit changes (the skin rebuilds) and continue; a new game resets it.
// API: style (current, normalised), styler (charStyle API), venues, session ({ kind, venue } | null),
//      setStyle(style, persist=true) → style, buy(kind, id) → { ok, msg } (applies + charges, works outside a session —
//      tests), openChair() → bool (inside a barber / tattoo room, at or near the chair), closeChair(), items(kind) → Item[],
//      reset(), dispose().
// Events: 'salon:changed' { style, item, cost }, 'salon:session' { open, kind }.
import { createStyler, normalizeStyle, DEFAULT_STYLE, HAIR_STYLES, BEARD_STYLES, HAIR_COLORS, TATTOO_DESIGNS, TATTOO_SLOTS } from '../entities/charStyle.js';
import { createVenues } from './venues.js';
import { createShopUI } from '../ui/shop.js';
import { setOutfit } from '../entities/characterModel.js';
import '../world/leisureRooms.js';
import * as THREE from 'three';

const SLOT = 'style';
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;

export const BARBERS = Object.freeze([
  { id: 'berber_kadikoy', name: 'Usta Makas', sub: 'Berber · Kadıköy', target: { x: 650, z: 580 } },
  { id: 'berber_besiktas', name: 'Kral Berber', sub: 'Berber · Beşiktaş', target: { x: -520, z: -20 } },
  { id: 'berber_uskudar', name: 'Köşe Berber', sub: 'Berber · Üsküdar', target: { x: 200, z: -150 } },
]);
export const PARLOURS = Object.freeze([
  { id: 'dovme_moda', name: 'Mürekkep Atölyesi', sub: 'Dövme · Moda', target: { x: 560, z: 660 } },
  { id: 'dovme_beyoglu', name: 'Kara Kalem Dövme', sub: 'Dövme · Beyoğlu', target: { x: -400, z: 40 } },
]);
// tattoo catalogue: design × slot
export const TATTOO_ITEMS = Object.freeze([
  { design: 'lale', slot: 'onkol_sol', price: 350 },
  { design: 'nazar', slot: 'onkol_sag', price: 300 },
  { design: 'capa', slot: 'onkol_sag', price: 320 },
  { design: 'marti', slot: 'kol_sol', price: 400 },
  { design: 'anne', slot: 'kol_sag', price: 250 },
  { design: 'kurt', slot: 'kol_sol', price: 550 },
  { design: 'kurt', slot: 'gogus', price: 650 },
  { design: 'bogaz', slot: 'sirt', price: 900 },
  { design: 'lale', slot: 'sirt', price: 700 },
]);
export const LASER_PRICE = 500;
const TANK = { top: 'tank', bottom: 'shorts', hat: null, glasses: false, topColor: 0x1d2a44, bottomColor: 0x2b3a4e, shoeColor: 0x1a1a1c };

export function createSalon(game) {
  const styler = createStyler(game);
  let style = normalizeStyle(DEFAULT_STYLE), preview = null, session = null, venues = null, offs = [], promptKey = null, appliedTo = null, venuesT = 0;
  const shopUI = createShopUI(game);
  const _h = new THREE.Vector3();
  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('salon', 'salon', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const notify = (t, s = 4) => { const u = ui(); if (u) safe(() => u.notify(t, { seconds: s })); };
  const sound = (n) => safe(() => game.audio.play(n));
  const interiors = () => (real(game.activities) ? game.activities.interiors : null);
  const ch = () => (game.player && game.player.character) || null;

  function load() { style = normalizeStyle(safe(() => game.save.get(SLOT, null))); }
  const persist = () => safe(() => game.save.set(SLOT, { hair: style.hair, beard: style.beard, color: style.color, tattoos: { ...style.tattoos } }));
  function applyNow() {
    const c = ch();
    if (!c) return;
    if (appliedTo && appliedTo !== c) safe(() => styler.release(appliedTo));
    appliedTo = c;
    styler.apply(c, preview || style);
  }
  function setStyle(s, keep = true) {
    style = normalizeStyle(s);
    preview = null;
    if (keep) persist();
    applyNow();
    return style;
  }

  // ------------------------------------------------------------------ catalogue
  const named = (list, id) => list.find((x) => x.id === id) || list[0];
  // Aylin's perk (gameplay/dating.js): barber and tattoo at half price
  const disc = () => (real(game.dating) && typeof game.dating.hasPerk === 'function' && game.dating.hasPerk('ilham') ? 0.5 : 1);
  const pr = (n) => Math.round(n * disc());
  function items(kind) {
    const cur = preview || style;
    if (kind === 'barber') {
      const out = [];
      for (const h of HAIR_STYLES) { const on = style.hair === h.id; out.push({ id: 'hair:' + h.id, kind: 'hair', name: h.name, desc: h.desc, price: on ? 0 : pr(h.price), priceLabel: on ? 'Şu an' : undefined, icon: 'scissors', badge: on ? 'Şu an' : cur.hair === h.id ? 'Deneme' : '', badgeOn: on, disabled: on, action: on ? 'Zaten böyle' : 'Kestir', why: 'Saçın zaten böyle.', selected: cur.hair === h.id && !on }); }
      for (const b of BEARD_STYLES) { const on = style.beard === b.id; out.push({ id: 'beard:' + b.id, kind: 'beard', name: b.name, desc: b.desc, price: on ? 0 : pr(b.price), priceLabel: on ? 'Şu an' : undefined, icon: 'razor', badge: on ? 'Şu an' : '', badgeOn: on, disabled: on, action: on ? 'Zaten böyle' : 'Uygula', why: 'Sakalın zaten böyle.' }); }
      for (const c of HAIR_COLORS) { const on = style.color === c.id; out.push({ id: 'color:' + c.id, kind: 'color', name: c.name, desc: 'Saç ve sakal rengi', price: on ? 0 : pr(c.price), priceLabel: on ? 'Şu an' : undefined, swatch: [c.hex == null ? 0x3b2618 : c.hex], badge: on ? 'Şu an' : '', badgeOn: on, disabled: on, action: on ? 'Zaten bu renk' : 'Boyat', why: 'Saçın zaten bu renk.' }); }
      return out;
    }
    const out = TATTOO_ITEMS.map((t) => {
      const d = named(TATTOO_DESIGNS, t.design), sl = named(TATTOO_SLOTS, t.slot);
      const on = style.tattoos[t.slot] === t.design, other = !on && style.tattoos[t.slot];
      return { id: `tat:${t.design}:${t.slot}`, kind: 'tattoo', name: d.name, desc: sl.name + (other ? ` · ${named(TATTOO_DESIGNS, other).name} yerine` : ''), price: on ? 0 : pr(t.price), priceLabel: on ? 'Sende' : undefined, icon: 'needle', badge: on ? 'Sende' : '', badgeOn: on, disabled: on, action: on ? 'Zaten var' : 'Dövme yaptır', why: 'Bu dövme zaten sende.' };
    });
    const any = Object.keys(style.tattoos).length > 0;
    out.push({ id: 'laser', kind: 'laser', name: 'Lazerle sil', desc: 'Bütün dövmeler gider', price: pr(LASER_PRICE), icon: 'laser', disabled: !any, action: any ? 'Sildir' : 'Dövmen yok', why: 'Silinecek dövmen yok.' });
    return out;
  }
  function styleFor(it, base) {
    const s = { hair: base.hair, beard: base.beard, color: base.color, tattoos: { ...base.tattoos } };
    const [k, a, b] = it.id.split(':');
    if (k === 'hair') s.hair = a; else if (k === 'beard') s.beard = a; else if (k === 'color') s.color = a;
    else if (k === 'tat') s.tattoos[b] = a; else if (k === 'laser') s.tattoos = {};
    return s;
  }
  function buy(kind, id) {
    const list = items(kind), it = list.find((x) => x.id === id);
    const p = game.player;
    if (!it || !p) return { ok: false, msg: 'Böyle bir şey yok.' };
    if (it.disabled) return { ok: false, msg: it.why || 'Şu an olmaz.' };
    const cost = num(it.price);
    if (num(p.money) < cost) { sound('ui_back'); return { ok: false, msg: `Para yetmiyor: ${lira(cost)} lazım, cebinde ${lira(num(p.money))} var.` }; }
    if (cost > 0) safe(() => p.addMoney(-cost));
    setStyle(styleFor(it, style));
    if (session) preview = null;
    sound('money'); sound('ui_confirm');
    game.events.emit('salon:changed', { style, item: id, cost });
    const msg = `${it.name}${cost > 0 ? `: −${lira(cost)}` : ''}`;
    return { ok: true, msg };
  }

  // ------------------------------------------------------------------ chair session
  function setPrompt(text, short) {
    const key = text || null;
    if (key === promptKey) return;
    promptKey = key;
    const u = ui();
    if (u) safe(() => u.prompt(key ? 'interact' : null, key || undefined));
    safe(() => game.input.setPrompt('interact', key ? short || 'Otur' : null));
  }
  function spotOf() {
    const it = interiors();
    if (!it || !it.inside || (it.kind !== 'barber' && it.kind !== 'tattoo') || !it.spec || !it.spec.spots) return null;
    return { it, spot: it.spec.spots.find((s) => s.id === 'koltuk'), a: it.anchor };
  }
  function faceCamera(kind, at) {
    const rig = game.cameraRig;
    if (!real(rig) || !at) return;
    // the real head once the seated pose is in (openChair → update a few frames later); the chair spot before that
    const c = ch();
    if (at.live && c) c.head(_h); else _h.set(at.x, at.y + 1.3, at.z);
    const yaw = at.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;      // forward / right (screen) of Deniz
    if (kind === 'barber') {
      // mirror shot: in front of the face, a little to his left so the panel (right) does not cover him
      safe(() => rig.cinematic({ position: [_h.x + fx * 1.05 - rx * 0.35, _h.y + 0.08, _h.z + fz * 1.05 - rz * 0.35], lookAt: [_h.x - rx * 0.2, _h.y - 0.04, _h.z - rz * 0.2], fov: 36, blend: 0.6 }));
    } else {
      safe(() => rig.cinematic({ position: [_h.x + fx * 1.9 - rx * 1.0, _h.y + 0.2, _h.z + fz * 1.9 - rz * 1.0], lookAt: [_h.x - rx * 0.3, _h.y - 0.45, _h.z - rz * 0.3], fov: 44, blend: 0.6 }));
    }
  }
  function openChair() {
    const s = spotOf();
    const p = game.player;
    if (!s || !s.spot || !p || session || shopUI.isOpen) return false;
    const kind = s.it.kind, st = s.spot.stand, a = s.a;
    session = { kind, venue: s.it.zone && s.it.zone.venue ? s.it.zone.venue.id : null, outfit: null };
    p.frozen = true;
    safe(() => p.holsterWeapon && p.holsterWeapon());
    const c = ch();
    safe(() => p.teleport(a.x + st.x, a.y + 0.05, a.z + st.z, st.yaw));
    if (c) safe(() => c.setPose('sit'));
    if (kind === 'tattoo' && c) { session.outfit = c.outfit || null; safe(() => setOutfit(c, TANK)); }
    setPrompt(null);
    session.at = { x: a.x + st.x, y: a.y, z: a.z + st.z, yaw: st.yaw };
    session.camT = 0.25;
    faceCamera(kind, session.at);
    const v = s.it.zone && s.it.zone.venue;
    shopUI.open({
      kind, title: v ? v.name : kind === 'barber' ? 'Berber' : 'Dövmeci', kicker: kind === 'barber' ? 'Saç · Sakal · Renk' : 'Dövme · Lazer', accent: kind === 'barber' ? '#3fa8d8' : '#b47cff',
      items: () => items(kind),
      onBuy: (it) => buy(kind, it.id),
      onSelect: (it) => { if (!it || it.disabled) { if (preview) { preview = null; applyNow(); } return; } preview = normalizeStyle(styleFor(it, style)); applyNow(); },
      onClose: () => closeChair(true),
    });
    game.events.emit('salon:session', { open: true, kind });
    return true;
  }
  function closeChair(fromUI) {
    if (!session) return;
    const kind = session.kind, outfit = session.outfit;
    session = null;
    preview = null;
    if (!fromUI && shopUI.isOpen) shopUI.close(true);
    const p = game.player, c = ch();
    if (c) safe(() => c.setPose(null));
    if (kind === 'tattoo' && c) {
      const wr = real(game.activities) && game.activities.wardrobe;
      if (wr && typeof wr.apply === 'function') safe(() => wr.apply()); else safe(() => setOutfit(c, outfit));
    }
    applyNow();
    if (real(game.cameraRig)) safe(() => game.cameraRig.endCinematic(0.6));
    if (p) p.frozen = false;
    game.events.emit('salon:session', { open: false, kind });
  }

  // ------------------------------------------------------------------ hooks
  function addVenues() {
    if (!venues || !real(game.world)) return;
    for (const b of BARBERS) venues.add({ id: b.id, room: 'barber', name: b.name, sub: b.sub, label: b.sub, color: 0x3fa8d8, badge: 'barber', blipLabel: `Berber · ${b.name}`, target: b.target });
    for (const t of PARLOURS) venues.add({ id: t.id, room: 'tattoo', name: t.name, sub: t.sub, label: t.sub, color: 0xa45cff, badge: 'tattoo', blipLabel: `Dövmeci · ${t.name}`, target: t.target });
  }
  function init() {
    load();
    venues = createVenues(game, { interiors });
    addVenues();
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', () => reset()),
      ev.on('flow:continued', () => { load(); applyNow(); }),
      ev.on('player:character', applyNow), ev.on('player:spawned', applyNow), ev.on('flow:respawned', applyNow),
      ev.on('interior:exit', () => { if (session) closeChair(false); setPrompt(null); }),
      ev.on('player:wasted', () => { if (session) closeChair(false); }),
    ];
    applyNow();
  }
  function reset() {
    if (session) closeChair(false);
    style = normalizeStyle(DEFAULT_STYLE); preview = null;
    persist();
    applyNow();
  }
  function update(dt) {
    venuesT += dt;
    if (venues) venues.update(dt);
    const c = ch();
    if (c && c !== appliedTo) applyNow();
    styler.update();
    if (session) {
      if (!shopUI.isOpen) { closeChair(true); return; }
      if (session.camT > 0) { session.camT -= dt; if (session.camT <= 0) faceCamera(session.kind, { ...session.at, live: true }); }
      return;
    }
    const s = spotOf();
    if (!s || !s.spot || game.mode !== 'play' || !game.player || game.player.frozen) { if (promptKey) setPrompt(null); return; }
    const p = game.player.position;
    const near = Math.hypot(p.x - (s.a.x + s.spot.x), p.z - (s.a.z + s.spot.z)) < s.spot.r && !s.it.scared;
    setPrompt(near ? s.spot.label : null, s.spot.short);
    if (near && safe(() => game.input.pressed('interact')) === true) openChair();
  }

  return {
    name: 'salon',
    init, update, reset,
    frameUpdate(realDt) { shopUI.update(realDt); },
    get style() { return style; },
    get session() { return session; },
    get venues() { return venues; },
    get shop() { return shopUI; },
    styler, items, buy, setStyle, openChair, closeChair,
    dispose() {
      for (const off of offs) safe(off); offs = [];
      if (session) closeChair(false);
      shopUI.dispose();
      if (venues) venues.dispose();
      styler.dispose();
    },
  };
}
