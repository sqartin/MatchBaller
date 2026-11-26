// property — San Andreas style "Mülk ve kayıt evleri": buyable homes (save points) and businesses (daily income) on
// both sides of the Boğaz (gameplay/propertyData.js).
//   For sale   a red "SATILIK" board with the price on the sidewalk (one merged unlit mesh for all boards,
//              gameplay/siteSigns.js), a green ring at the door and a minimap badge 'forsale' labelled with the price.
//              Walking into the ring on foot opens a confirmation card (ui/modShopUI.js createConfirm) → buy.
//   Homes      the badge turns into a green house ('home'). Walking into the door ring enters the home interior
//              (world/interiors.js — a separate instance with the home kinds of world/interiorHomes.js). Inside:
//                bed       "Uyu ve kaydet": fade, the clock jumps to the next WAKE_HOUR, full health, the game is saved
//                          (flow.saveGame) with the position patched to the street door (continue = in front of the home),
//                          businesses earn the skipped hours.
//                wardrobe  "Gardırop": the clothes already bought in the shops (activities.wardrobe), live preview.
//              Garages: GARAGE rings on the kerb slots next to the door (1–3 per home). A vehicle left (player exits)
//              inside a slot is stored with type, colour, plate, health and its tuning (vehicle.mods, gameplay/modShop.js)
//              and comes back there on every load while the player is within STREAM_R (despawned again far away).
//              Driving it out of the slot frees the slot.
//   Businesses badge 'business'; income accrues per game hour (income / 24) up to cap; walking into the door ring
//              collects it.
// Save: game.save 'property' { owned: [id], cash: { id: ₺ }, garages: { id: [record | null] } } — cleared on new game.
// API: list (resolved properties: { id, name, kind, price, owned, door {x,y,z,nx,nz,yaw}, garages [{ x, y, z, yaw, rec,
//      vehicle }], cash }), get(id), owns(id), buy(id, { confirm? }) → Promise<bool>, sleep() → bool, openWardrobe() → bool,
//      collect(id) → ₺, storeVehicle(vehicle) → bool (when it stands in an owned slot), interiors, inside (home | null),
//      confirm (dialog), stats, reset(), debug { resolve(), hours(n) }.
// Events: 'property:bought' { id, price }, 'property:saved' { id, hour }, 'property:income' { id, amount },
//         'property:stored' { id, slot, type }, 'property:enter' { id }.
import * as THREE from 'three';
import { PROPERTIES, HOME_KINDS, WAKE_HOUR, SAVE_KEY } from './propertyData.js';
import { createInteriors } from '../world/interiors.js';
import '../world/interiorHomes.js';
import { Kit } from '../world/buildingSigns.js';
import { boardSlot, buildBoard, siteMaterial } from './siteSigns.js';
import { createConfirm } from '../ui/modShopUI.js';
import { createShopUI } from '../ui/shop.js';
import { setOutfit } from '../entities/characterModel.js';
import { registerPlaceIcons, addBadgeBlip } from './placeIcons.js';

const STREAM_R = 170, CAR_IN = 190, CAR_OUT = 260, DOOR_R = 1.1, SLOT_R = 2.4;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;

export function createProperty(game) {
  const list = [];
  const state = { owned: [], cash: {}, garages: {} };
  const stats = { bought: 0, saves: 0, stored: 0, restored: 0, collected: 0 };
  let signs = null, offs = [], tick = 0, lastHour = null, busy = null, promptKey = null, wardrobeOpen = false, prevOutfit = null;
  let confirm = null, wardrobeUI = null, home = null, armed = null;

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('property', 'hook', err); return undefined; } };
  const u = () => (real(game.ui) ? game.ui : null);
  const notify = (t, s) => { const x = u(); if (x) safe(() => x.notify(t, { seconds: s || 4 })); };
  const sound = (n, o) => safe(() => game.audio.play(n, o));
  const P = () => game.player;
  const owns = (id) => state.owned.includes(id);
  const get = (id) => list.find((p) => p.id === id) || null;

  const interiors = createInteriors(game, {
    kinds: HOME_KINDS,
    openShop: () => false, closeShop: () => closeWardrobe(true), isShopOpen: () => wardrobeOpen,
  });

  // ------------------------------------------------------------------ placement
  function resolve() {
    list.length = 0;
    const w = game.world, L = w && w.layout, spots = L && Array.isArray(L.parkingSpots) ? L.parkingSpots : [];
    const surf = (x, z) => (w && typeof w.surfaceAt === 'function' ? safe(() => w.surfaceAt(x, z)) : 'sidewalk');
    const road = (x, z) => !!(w && typeof w.isRoad === 'function' && safe(() => w.isRoad(x, z)));
    const hy = (x, z) => num(w && typeof w.heightAt === 'function' ? safe(() => w.heightAt(x, z)) : 0);
    for (const d of PROPERTIES) {
      const [hx, hz] = d.hint;
      let best = null, bd = Infinity;
      for (const s of spots) {
        if (s.kind !== 'kerb') continue;
        const dd = (s.x - hx) ** 2 + (s.z - hz) ** 2;
        if (dd < bd && dd < 90 * 90) { bd = dd; best = s; }
      }
      const yaw = best ? best.yaw : 0, sx = best ? best.x : hx, sz = best ? best.z : hz;
      const rx = -Math.cos(yaw), rz = Math.sin(yaw);                   // right-hand side of the traffic = the sidewalk
      let off = 2.6;
      for (let o = 3.8; o >= 2.2; o -= 0.4) { const x = sx + rx * o, z = sz + rz * o; if (surf(x, z) === 'sidewalk' && !road(x, z)) { off = o; break; } }
      const dx = sx + rx * off, dz = sz + rz * off;
      const door = { x: dx, y: hy(dx, dz), z: dz, nx: Math.sin(yaw), nz: Math.cos(yaw), yaw };   // exit: a step along the sidewalk
      const garages = [];
      if (d.kind === 'home' && best) {
        const same = spots.filter((s) => s.kind === 'kerb' && s.edge === best.edge).sort((a, b) => ((a.x - sx) ** 2 + (a.z - sz) ** 2) - ((b.x - sx) ** 2 + (b.z - sz) ** 2));
        for (const s of same.slice(0, d.garages || 1)) garages.push({ x: s.x, y: hy(s.x, s.z), z: s.z, yaw: s.yaw, rec: null, vehicle: null, marker: null });
      }
      list.push({
        ...d, owned: false, door, garages, cash: 0, marker: null, blip: null, zone: null,
        board: { x: dx - Math.sin(yaw) * 1.7, z: dz - Math.cos(yaw) * 1.7, yaw: yaw + Math.PI / 2 },
      });
    }
  }
  function zoneOf(p) {
    if (!p.zone) p.zone = { kind: 'home', id: p.id, shop: p.room, x: p.door.x, z: p.door.z, yaw: p.door.yaw, door: p.door, poiLabel: p.name, armed: true, property: p.id };
    return p.zone;
  }

  // ------------------------------------------------------------------ dressing: boards, rings, blips
  function rebuildSigns() {
    if (signs) { game.scene.remove(signs); signs.geometry.dispose(); signs = null; }
    const kit = new Kit();
    for (const p of list) {
      if (p.owned) continue;
      const slot = boardSlot(p.id, { title: p.name, price: lira(p.price), kind: p.kind });
      // the board faces the road: local −z → toward the kerb
      buildBoard(kit, p.board.x, p.door.y, p.board.z, p.door.yaw - Math.PI / 2, slot);
    }
    const g = kit.build();
    if (!g) return;
    signs = new THREE.Mesh(g, siteMaterial());
    signs.name = 'property-boards'; signs.castShadow = true; signs.matrixAutoUpdate = false;
    game.scene.add(signs);
  }
  function blipFor(p) {
    const x = u();
    if (p.blip) { safe(() => p.blip.remove()); p.blip = null; }
    if (!x || !x.blips) return;
    const badge = !p.owned ? 'forsale' : p.kind === 'home' ? 'home' : 'business';
    const label = p.owned ? p.name : `Satılık · ${p.name} · ${lira(p.price)}`;
    p.blip = safe(() => addBadgeBlip(x.blips, { target: { x: p.door.x, z: p.door.z }, type: p.owned && p.kind === 'home' ? 'safehouse' : 'shop', badge, label, tag: 'property' })) || null;
  }
  function ringColor(p) { return !p.owned ? 0x3fd36b : p.kind === 'home' ? 0x3f8cff : 0x1fd6c7; }
  function stream(px, pz) {
    if (!real(game.markers)) return;
    for (const p of list) {
      const near = Math.hypot(px - p.door.x, pz - p.door.z) < STREAM_R;
      if (near && !p.marker) p.marker = safe(() => game.markers.add({ position: { x: p.door.x, y: p.door.y, z: p.door.z }, type: 'ring', radius: DOOR_R, color: ringColor(p), tag: 'property' })) || null;
      else if (!near && p.marker) { safe(() => p.marker.remove()); p.marker = null; }
      for (const g of p.garages) {
        const want = near && p.owned;
        if (want && !g.marker) g.marker = safe(() => game.markers.add({ position: { x: g.x, y: g.y, z: g.z }, type: 'ring', radius: SLOT_R, color: 0x7fa9e3, tag: 'property' })) || null;
        else if (!want && g.marker) { safe(() => g.marker.remove()); g.marker = null; }
      }
    }
  }
  function refreshDressing() {
    for (const p of list) { blipFor(p); if (p.marker) { safe(() => p.marker.remove()); p.marker = null; } }
    rebuildSigns();
  }

  // ------------------------------------------------------------------ persistence
  function persist() {
    const garages = {};
    for (const p of list) if (p.owned && p.garages.length) garages[p.id] = p.garages.map((g) => g.rec || null);
    const cash = {};
    for (const p of list) if (p.owned && p.kind === 'business') cash[p.id] = Math.round(p.cash);
    state.cash = cash; state.garages = garages;
    safe(() => game.save.set(SAVE_KEY, { owned: state.owned.slice(), cash, garages }));
  }
  function load() {
    const d = safe(() => game.save.get(SAVE_KEY, null));
    const ids = PROPERTIES.map((p) => p.id);
    state.owned = d && Array.isArray(d.owned) ? d.owned.filter((id) => ids.includes(id)) : [];
    for (const p of list) {
      p.owned = state.owned.includes(p.id);
      p.cash = p.owned && d && d.cash ? Math.min(num(p.cap, 0), Math.max(0, num(d.cash[p.id]))) : 0;
      const recs = d && d.garages && Array.isArray(d.garages[p.id]) ? d.garages[p.id] : [];
      p.garages.forEach((g, i) => { despawnSlot(g); g.rec = p.owned && validRec(recs[i]) ? recs[i] : null; });
    }
    refreshDressing();
  }
  const validRec = (r) => !!r && typeof r === 'object' && typeof r.type === 'string';

  // ------------------------------------------------------------------ buying / income
  async function buy(id, opts = {}) {
    const p = get(id), pl = P();
    if (!p || p.owned || !pl || busy) return false;
    if (opts.confirm !== false) {
      if (!confirm) confirm = createConfirm(game);
      busy = 'confirm';
      safe(() => pl.character && pl.character.move(0, 0, 0));
      pl.frozen = true;
      const lines = [p.desc, p.kind === 'home' ? `Kayıt evi · ${p.garages.length} araçlık garaj · gardırop` : `Günlük gelir ${lira(p.income)} · kasa en fazla ${lira(p.cap)}`];
      const yes = await confirm.ask({ kicker: `${p.type} · ${p.side === 'avrupa' ? 'Avrupa Yakası' : 'Anadolu Yakası'}`, title: p.name, lines, price: p.price, ok: 'Satın al', cancel: 'Vazgeç' });
      pl.frozen = false; busy = null;
      if (!yes) return false;
    }
    if (num(pl.money) < p.price) { notify(`${p.name} ${lira(p.price)}. Biraz daha biriktirmen lazım.`); sound('ui_back'); return false; }
    safe(() => pl.addMoney(-p.price));
    p.owned = true; p.cash = 0;
    if (!state.owned.includes(id)) state.owned.push(id);
    stats.bought++;
    persist();
    blipFor(p); if (p.marker) { safe(() => p.marker.remove()); p.marker = null; }
    rebuildSigns();
    sound('mission_passed');
    const x = u();
    if (x) safe(() => x.banner({ kind: 'info', title: 'Mülk satın alındı', subtitle: p.kind === 'home' ? `${p.name} · Burada uyuyup oyunu kaydedebilirsin` : `${p.name} · Günde ${lira(p.income)}`, seconds: 4 }));
    game.events.emit('property:bought', { id, price: p.price });
    return true;
  }
  function accrue(hours) {
    if (!(hours > 0)) return;
    let any = false;
    for (const p of list) {
      if (!p.owned || p.kind !== 'business') continue;
      const before = p.cash;
      p.cash = Math.min(p.cap, p.cash + p.income * hours / 24);
      if (p.cash !== before) any = true;
    }
    if (any) persist();
  }
  function collect(id) {
    const p = get(id), pl = P();
    if (!p || !p.owned || p.kind !== 'business' || !pl) return 0;
    const amt = Math.floor(p.cash);
    if (amt <= 0) { notify(`${p.name}: kasada para yok. Yarın gel.`); return 0; }
    p.cash -= amt;
    safe(() => pl.addMoney(amt));
    stats.collected += amt;
    persist();
    sound('money');
    notify(`${p.name} kasası: +${lira(amt)}${p.cash + amt >= p.cap - 1 ? ' (kasa dolmuştu)' : ''}`);
    game.events.emit('property:income', { id, amount: amt });
    return amt;
  }

  // ------------------------------------------------------------------ home interior: bed + wardrobe
  function setPrompt(key, text, short) {
    if (key === promptKey) return;
    promptKey = key;
    const x = u();
    if (x) safe(() => x.prompt(key ? 'interact' : null, key ? text : undefined));
    safe(() => game.input.setPrompt('interact', key ? short : null));
  }
  function sleep() {
    const pl = P(), p = home;
    if (!pl || !p || !interiors.inside || busy) return false;
    const w = real(game.wanted) ? game.wanted : null;
    if (w && num(w.level) > 0) { notify('Polis peşindeyken uyku tutmaz. Önce izini kaybettir.'); return false; }
    busy = { kind: 'sleep', t: 0, stage: 0 };
    pl.frozen = true;
    safe(() => pl.character && pl.character.move(0, 0, 0));
    setPrompt(null);
    const x = u(); if (x) safe(() => x.fade(1, 0.6));
    return true;
  }
  function wakeHour() {
    const sky = real(game.sky) ? game.sky : null;
    const now = sky ? num(sky.timeOfDay, 12) : num(lastHour, 12);
    const skip = ((WAKE_HOUR - now) % 24 + 24) % 24 || 24;
    return { now, skip };
  }
  function updateSleep(dt) {
    const b = busy, pl = P(), p = home;
    b.t += dt;
    if (b.stage === 0 && b.t >= 0.75) {
      b.stage = 1;
      const { skip } = wakeHour();
      if (real(game.sky)) safe(() => game.sky.setTime(WAKE_HOUR));
      lastHour = WAKE_HOUR;
      accrue(skip);
      if (pl) safe(() => pl.heal(num(pl.maxHealth, 100)));
      // save: flow writes the interior position; 'flow:saved' below moves it to the street door
      const ok = real(game.flow) && typeof game.flow.saveGame === 'function' ? !!safe(() => game.flow.saveGame()) : false;
      if (!ok) patchSave();
      stats.saves++;
      b.saved = ok; b.skip = skip;
      game.events.emit('property:saved', { id: p && p.id, hour: WAKE_HOUR });
    }
    if (b.stage === 1 && b.t >= 1.6) {
      b.stage = 2;
      const x = u();
      if (x) { safe(() => x.fade(0, 0.8)); safe(() => x.banner({ kind: 'info', title: 'Oyun kaydedildi', subtitle: `Günaydın · saat 0${WAKE_HOUR}:00`, seconds: 3.5 })); }
      sound('objective');
    }
    if (b.stage === 2 && b.t >= 2.4) { busy = null; if (pl) pl.frozen = false; }
  }
  /** Saved inside a home → the save holds the street door instead (the interior is not rebuilt on load). */
  function patchSave() {
    const p = home;
    const d = safe(() => game.save.get('game', null));
    if (!p || !d || !d.player) return;
    d.player.position = [+p.door.x.toFixed(2), +(p.door.y + 0.05).toFixed(2), +p.door.z.toFixed(2)];
    d.player.yaw = p.door.yaw;
    safe(() => game.save.set('game', d));
  }
  function openWardrobe() {
    const pl = P(), a = game.activities, spec = interiors.spec, anchor = interiors.anchor;
    if (!pl || !home || !interiors.inside || wardrobeOpen || !a || !a.wardrobe || !spec) return false;
    if (!wardrobeUI) wardrobeUI = createShopUI(game);
    const wr = a.wardrobe;
    wardrobeOpen = true; prevOutfit = wr.equipped;
    pl.frozen = true;
    if (spec.wardrobeStand) safe(() => pl.teleport(anchor.x + spec.wardrobeStand.x, anchor.y + 0.05, anchor.z + spec.wardrobeStand.z, spec.wardrobeStand.yaw));
    const v = spec.wardrobeView;
    if (v) safe(() => game.cameraRig.cinematic({ position: [anchor.x + v.position[0], anchor.y + v.position[1], anchor.z + v.position[2]], lookAt: [anchor.x + v.lookAt[0], anchor.y + v.lookAt[1], anchor.z + v.lookAt[2]], fov: v.fov || 46, blend: 0.5 }));
    setPrompt(null);
    const items = () => wr.outfits.filter((o) => wr.owned.includes(o.id)).map((o) => ({ id: o.id, name: o.name, desc: o.desc, price: 0, priceLabel: '', badge: wr.equipped === o.id ? 'Üstünde' : '', badgeOn: wr.equipped === o.id, action: wr.equipped === o.id ? 'Üstünde' : 'Giy', disabled: wr.equipped === o.id, icon: 'shirt', swatch: [o.look.topColor, o.look.bottomColor].filter((c) => typeof c === 'number') }));
    wardrobeUI.open({
      kind: 'clothes', title: 'Gardırop', kicker: home.name, accent: '#b39bff', items,
      onSelect: (it) => { if (!it) return; const o = wr.outfits.find((x) => x.id === it.id); if (o && pl.character) safe(() => setOutfit(pl.character, o.look)); },
      onBuy: (it) => { const ok = !!safe(() => wr.equip(it.id)); prevOutfit = wr.equipped; return { ok, msg: ok ? `${it.name} giyildi.` : 'Olmadı.' }; },
      onClose: () => closeWardrobe(false),
    });
    return true;
  }
  function closeWardrobe(fromInteriors) {
    if (!wardrobeOpen) return;
    wardrobeOpen = false;
    if (fromInteriors && wardrobeUI && wardrobeUI.isOpen) safe(() => wardrobeUI.close(true));
    const a = game.activities, pl = P();
    if (a && a.wardrobe) safe(() => a.wardrobe.apply());
    if (pl) pl.frozen = false;
    safe(() => game.cameraRig.endCinematic(0.5));
  }
  function updateInside() {
    const pl = P(), spec = interiors.spec, A = interiors.anchor;
    if (!pl || !spec || !A || wardrobeOpen || busy) { if (!wardrobeOpen) setPrompt(null); return; }
    const lx = pl.position.x - A.x, lz = pl.position.z - A.z;
    const bed = spec.bed, wr = spec.wardrobe;
    if (bed && Math.hypot(lx - bed.x, lz - bed.z) < bed.r) {
      setPrompt('bed', 'Uyu ve kaydet', 'Uyu');
      if (safe(() => game.input.pressed('interact')) === true) sleep();
    } else if (wr && Math.hypot(lx - wr.x, lz - wr.z) < wr.r) {
      setPrompt('wardrobe', 'Gardırop', 'Giyin');
      if (safe(() => game.input.pressed('interact')) === true) openWardrobe();
    } else setPrompt(null);
  }

  // ------------------------------------------------------------------ garages
  function slotOf(v) {
    if (!v || !v.position) return null;
    for (const p of list) {
      if (!p.owned) continue;
      for (let i = 0; i < p.garages.length; i++) { const g = p.garages[i]; if (Math.hypot(v.position.x - g.x, v.position.z - g.z) < SLOT_R) return { p, g, i }; }
    }
    return null;
  }
  function recordOf(v) {
    const m = v.mods && typeof v.mods === 'object' ? JSON.parse(JSON.stringify(v.mods)) : {};
    return { type: v.type, color: typeof v.color === 'number' ? v.color : null, plate: typeof v.plate === 'string' ? v.plate : null, health: Math.round(num(v.health, 1000)), mods: m };
  }
  function storeVehicle(v) {
    if (!v || v.alive === false || v.isBoat || v.def && v.def.aircraft) return false;
    const s = slotOf(v);
    if (!s) return false;
    if (s.g.vehicle && s.g.vehicle !== v && s.g.vehicle.alive !== false) { notify('Bu garaj dolu.'); return false; }
    // a vehicle can only sit in one slot
    for (const p of list) for (const g of p.garages) if (g.vehicle === v && g !== s.g) { g.vehicle = null; g.rec = null; }
    s.g.vehicle = v; s.g.rec = recordOf(v);
    v._propertySlot = s.g;
    safe(() => game.traffic && game.traffic.release && game.traffic.release(v));
    stats.stored++;
    persist();
    notify(`Araç ${s.p.name} garajına kondu. Kayıtta saklanır.`, 4);
    sound('door_close');
    game.events.emit('property:stored', { id: s.p.id, slot: s.i, type: v.type });
    return true;
  }
  function spawnSlot(g) {
    const V = game.vehicles;
    if (!real(V) || g.vehicle || !g.rec) return;
    safe(() => { if (real(game.traffic) && game.traffic.clearArea) game.traffic.clearArea({ x: g.x, z: g.z }, 3.5, 60); });
    const r = g.rec;
    const v = safe(() => V.spawn(r.type, { position: [g.x, g.y + 0.05, g.z], yaw: g.yaw, color: typeof r.color === 'number' ? r.color : undefined, plate: r.plate || undefined, mode: 'parked' }));
    if (!v) return;
    g.vehicle = v; v._propertySlot = g;
    if (r.mods && real(game.modShop) && typeof game.modShop.apply === 'function') safe(() => game.modShop.apply(v, r.mods));
    const hp = Math.max(1, Math.min(num(v.maxHealth, 1000), num(r.health, 1000)));
    if (hp < num(v.maxHealth, 1000)) safe(() => { v.health = hp; v.model.setDamage(1 - hp / v.maxHealth); });
    stats.restored++;
  }
  function despawnSlot(g) {
    const v = g.vehicle;
    g.vehicle = null;
    if (!v) return;
    v._propertySlot = null;
    const pl = P();
    if (pl && pl.vehicle === v) return;
    safe(() => game.vehicles.despawn(v));
  }
  function updateGarages(px, pz) {
    const pl = P();
    for (const p of list) {
      if (!p.owned) continue;
      for (const g of p.garages) {
        const d = Math.hypot(px - g.x, pz - g.z);
        const v = g.vehicle;
        if (v) {
          const gone = v.alive === false || !game.vehicles.list || !game.vehicles.list.includes(v);
          const moved = !gone && Math.hypot(v.position.x - g.x, v.position.z - g.z) > SLOT_R + 1.5;
          if (gone || moved) {
            // driven away or wrecked: the slot is free (the car stays where it is, it is not ours any more)
            g.vehicle = null; v._propertySlot = null;
            if (g.rec) { g.rec = null; persist(); }
            continue;
          }
          if (d > CAR_OUT && !(pl && pl.vehicle === v)) despawnSlot(g);
          else if (pl && pl.vehicle !== v && v.health !== undefined && g.rec && Math.abs(num(g.rec.health) - v.health) > 20) { g.rec = recordOf(v); persist(); }
        } else if (g.rec && d < CAR_IN) spawnSlot(g);
        else if (!g.rec && d > 45 && d < 150 && real(game.traffic) && game.traffic.clearArea) {
          // keep traffic from parking in an empty owned slot (cleared out of sight, every 30 s)
          g.clearT = num(g.clearT) - 0.15;
          if (g.clearT <= 0) { g.clearT = 30; safe(() => game.traffic.clearArea({ x: g.x, z: g.z }, 3, 45)); }
        }
      }
    }
  }

  // ------------------------------------------------------------------ per frame
  function onFoot(px, pz) {
    for (const p of list) {
      const d = Math.hypot(px - p.door.x, pz - p.door.z);
      if (p === armed) { if (d > DOOR_R + 1.2) armed = null; else continue; }
      if (d > DOOR_R) continue;
      armed = p;
      if (real(game.missions) && game.missions.active === true && !p.owned) { notify('Görevdeyken emlakçı bekleyebilir.'); continue; }
      if (!p.owned) { buy(p.id); return; }
      if (p.kind === 'business') { collect(p.id); return; }
      const w = real(game.wanted) ? game.wanted : null;
      if (w && num(w.level) > 0 && w.state === 'pursuit') { notify('Polis peşindeyken evine giremezsin, izini kaybettir.'); return; }
      home = p;
      if (interiors.enter(zoneOf(p))) game.events.emit('property:enter', { id: p.id });
      return;
    }
  }
  function trackHours(dt) {
    const sky = real(game.sky) ? game.sky : null;
    let h;
    if (sky) h = num(sky.timeOfDay, 12);
    else h = ((num(lastHour, 12) + dt / 60) % 24);
    if (lastHour === null) { lastHour = h; return; }
    let dh = h - lastHour;
    if (dh < -12) dh += 24;
    lastHour = h;
    if (dh > 0 && dh < 6) accrue(dh);
  }
  function update(dt) {
    const pl = P();
    // no guns at home: a drawn weapon would make world/interiors.js "scare the staff" (there is none)
    if (pl && interiors.inside && interiors.zone && interiors.zone.property && pl.weaponDrawn === true) safe(() => pl.holsterWeapon());
    interiors.update(dt);
    if (busy && busy.kind === 'sleep') { updateSleep(dt); return; }
    trackHours(dt);
    if (interiors.inside && interiors.zone && interiors.zone.property) { updateInside(); }
    else { if (promptKey) setPrompt(null); if (!interiors.inside && interiors.phase === 'street' && home && !busy) home = null; }
    tick -= dt;
    if (tick > 0 || !pl || !pl.position || game.mode !== 'play' || pl.alive === false) return;
    tick = 0.15;
    const px = pl.position.x, pz = pl.position.z;
    if (interiors.phase !== 'street') return;
    stream(px, pz);
    updateGarages(px, pz);
    if (!pl.inVehicle && !busy && pl.position.y < 300) onFoot(px, pz);           // y > 300: inside some interior (shops sit 600 m up)
  }
  function frameUpdate(realDt) { if (wardrobeUI) wardrobeUI.update(realDt); }

  function reset() {
    state.owned = []; state.cash = {}; state.garages = {};
    for (const p of list) { p.owned = false; p.cash = 0; for (const g of p.garages) { despawnSlot(g); g.rec = null; } }
    persist();
    interiors.reset();
    refreshDressing();
  }
  function init() {
    registerPlaceIcons();
    safe(resolve);
    load();
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', reset),
      ev.on('flow:continued', () => { interiors.reset(); load(); }),
      ev.on('flow:saved', () => { if (interiors.inside && home) patchSave(); }),
      ev.on('player:exitVehicle', (e) => { const v = e && e.vehicle; if (v && slotOf(v)) storeVehicle(v); }),
      ev.on('player:wasted', () => { if (wardrobeOpen) closeWardrobe(true); busy = null; }),
      ev.on('player:busted', () => { if (wardrobeOpen) closeWardrobe(true); busy = null; }),
    ];
  }

  return {
    name: 'property',
    init, update, frameUpdate, reset,
    list, stats, interiors, get, owns, buy, sleep, openWardrobe, collect, storeVehicle,
    get inside() { return interiors.inside && interiors.zone && interiors.zone.property ? home : null; },
    get confirm() { return confirm; },
    get busy() { return busy; },
    get wardrobeUI() { return wardrobeUI; },
    debug: { resolve, hours: (n) => accrue(n), persist, load, enter: (id) => { const p = get(id); if (!p || !p.owned) return false; home = p; return interiors.enter(zoneOf(p)); } },
    dispose() {
      for (const off of offs) off(); offs = [];
      for (const p of list) { if (p.marker) safe(() => p.marker.remove()); if (p.blip) safe(() => p.blip.remove()); for (const g of p.garages) { if (g.marker) safe(() => g.marker.remove()); despawnSlot(g); } }
      if (signs) { game.scene.remove(signs); signs.geometry.dispose(); signs = null; }
      interiors.dispose();
      if (confirm) confirm.dispose(); if (wardrobeUI) wardrobeUI.dispose();
    },
  };
}
