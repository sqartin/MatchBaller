// activities — side content of LODOS (İstanbul). See ARCHITECTURE.md ("activities").
//   Respray     "Gökkuşağı Oto Boya" (POI respray): drive in and stop → repair + new colour + wanted cleared (not while
//               the police have you in sight) for RESPRAY_COST.
//   Shops       walk-in shops at every shop POI found in world.pois (activitiesShops.js: gun_shop*, hospital*,
//               burger_shop*, clothing_store*; missing ones are skipped, rescanShops() picks up late additions).
//               San Andreas style (wave 3): every shop has a recognisable front (world/buildingShopfronts.js: big lit
//               sign, lit door, yellow door arrow) and an interior (world/interiors.js). Walking into the door marker on
//               foot (not while the police are in pursuit, not while the shop is closed) fades into the procedural
//               interior; talking to the staff member at the counter (interact) opens the DOM shop panel (ui/shop.js):
//               player frozen, input context 'menu', interior camera shot. The exit door fades back to the street.
//               Drawing / firing a weapon inside scares the staff and closes the shop for a while (interiors.js).
//                 Silahçı   weapons, ammo packs per weapon, armor vest.
//                 Burgerci  food heals (above the regeneration cap), short eat pose + fade, EAT_COOLDOWN between meals.
//                 Hastane   paid first aid / full heal; also the wasted respawn point (flow).
//                 Kıyafetçi outfits: camera close-up, live preview on Deniz, buy / wear; saved under 'wardrobe' and
//                           re-applied after respawn, character swap and continue.
//   Health      gameplay/health.js (regen to 50 % after 6 s without damage, low-health heartbeat + hint), updated here.
//   Packages    12 hidden "Lodos feneri" pickups at the layout's package POIs: bonus per find, a big one for all twelve.
//   Races       6 street races at the race-grid POIs, open after story mission "Boğaz Gecesi" (kordon_gecesi): stop on the grid in a
//               vehicle to start; run through game.missions.launch() with the story's race helper (story/race.js).
//   Blips       static minimap blips (type 'shop') for every shop + the respray garage; safehouse, garage, police
//               (tag 'activity').
// State persists under save key 'activities': { packages: [poi names], races: { id: best seconds } } and 'wardrobe':
// { owned: [outfit ids], equipped }; both cleared on a new game.
// API: packages { found, total }, races [{ id, title, reward, best, unlocked }], zones (shop zones: x / z = the walk-in
//      point in front of the door, door = shopDoor() data, poiLabel; + the Kız Kulesi café door, kind 'tower'),
//      interiors (world/interiors.js API), kizKulesi (gameplay/kizKulesi.js: tower café, balcony, shuttle launch),
//      shop { open (bool), kind, zone, items (current Item[]), selected, select(i), buy(id?) → bool, close(),
//             openAt(zoneId) (opens the panel directly, without the interior — tools / tests) },
//      wardrobe { owned, equipped, outfits, equip(id) → bool, apply() }, health (see health.js), eatReadyIn (s),
//      respray() → bool, heal() → bool (full heal at the hospital price), startRace(id) → bool, rescanShops(), reset(),
//      dispose().
// Events: 'activity:respray' { vehicle, cost }, 'activity:bought' { item, cost, shop }, 'activity:healed' { cost },
//         'activity:ate' { item, heal }, 'activity:outfit' { id }, 'activity:shop' { open, kind, zone },
//         'activity:package' { found, total }, 'activity:race' { id, time, best }.
import { buildCheckpoints, runRace } from '../story/race.js';
import { SHOP_KINDS, GUN_ITEMS, FOOD_ITEMS, CAFE_ITEMS, HOSPITAL_ITEMS, OUTFITS, DEFAULT_OUTFIT, EAT_COOLDOWN, findShopPois } from './activitiesShops.js';
import { WEAPONS } from './combatWeapons.js';
import { createHealth } from './health.js';
import { createShopUI } from '../ui/shop.js';
import { setOutfit } from '../entities/characterModel.js';
import { createInteriors } from '../world/interiors.js';
import { shopDoor } from '../world/buildingShopfronts.js';
import { createKizKulesi } from './kizKulesi.js';

const SLOT = 'activities', WARDROBE = 'wardrobe';
export const RESPRAY_COST = 300, HEAL_COST = 150, PACKAGE_BONUS = 500, PACKAGE_ALL_BONUS = 15000;
const SHOP_R = 0.95, EAT_TIME = 2.4;
const PAINTS = [0xd9482b, 0x2d5f8a, 0xe0a526, 0x3b3f45, 0xf4f5f7, 0x1f7a5c, 0x7a2d6b, 0x14161a, 0x9aa3ab, 0xc96f2e];
const RACES = [
  { id: 'race_1', title: 'Çevre Yolu Sprinti', reward: 800, stops: ['police_station', 'port_gate'], rivals: ['sedan', 'hatch', 'muscle'] },
  { id: 'race_2', title: 'Moda Turu', reward: 1000, stops: ['beach_club', 'clock_square', 'marina_workshop'], rivals: ['sport', 'muscle', 'sedan'] },
  { id: 'race_3', title: 'Köprü Düzlüğü', reward: 900, stops: ['police_station', 'hospital', 'beach_club'], rivals: ['sedan', 'sport', 'taxi'] },
  { id: 'race_4', title: 'Hasanpaşa Drag', reward: 1100, stops: ['garage', 'scrapyard', 'expressway_end'], rivals: ['muscle', 'pickup', 'muscle'] },
  { id: 'race_5', title: 'Beylerbeyi Virajları', reward: 1400, stops: ['viewpoint', 'baron_villa', 'respray'], rivals: ['sport', 'super', 'sport'] },
  { id: 'race_6', title: 'Otogar Koşusu', reward: 2000, stops: ['expressway_end', 'port_gate', 'hospital', 'safehouse', 'expressway_start'], rivals: ['super', 'sport', 'muscle'] },
];
const RACE_GATE = 'kordon_gecesi';
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;

export function createActivities(game) {
  const state = { packages: [], races: {} };
  const zones = [];                 // { kind, id, x, z, r, marker, blip, inside, armed }
  const packagePickups = new Map(); // poi name → pickup
  const packages = { found: 0, total: 12 };
  const races = RACES.map((r) => ({ id: r.id, title: r.title, reward: r.reward, best: null, unlocked: false }));
  let offs = [], tick = 0, busyT = 0, racesShown = false;
  const wardrobe = { owned: [DEFAULT_OUTFIT], equipped: DEFAULT_OUTFIT };
  let shopZone = null, eatT = 0, eatItem = null, eatWeapon = null, eatHealed = 0, eatReadyAt = -1e9, previewId = null, pursuitHinted = false, promptOn = false, nearZone = null;
  const health = createHealth(game);
  const shopUI = createShopUI(game);
  let shopAnchor = null;              // where the panel was opened (it closes when the player walks away from it)
  const interiors = createInteriors(game, {
    kinds: SHOP_KINDS,
    openShop: (z, ctx) => openShop(z, ctx),
    closeShop: (silent) => closeShop(silent),
    isShopOpen: () => shopUI.isOpen,
  });
  let closedHinted = null;
  // Kız Kulesi: tower café door (zone kind 'tower'), the balcony at the top, the Üsküdar shuttle launch
  const kizKulesi = createKizKulesi(game, { interiors, addZone: (z) => { zones.push(z); showZone(z, true); } });

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('activities', 'hook', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const notify = (text, seconds) => { const u = ui(); if (u) safe(() => u.notify(text, { seconds: seconds || 4 })); };
  const sound = (name) => safe(() => game.audio.play(name));
  const poi = (name) => (real(game.world) && typeof game.world.poi === 'function' ? safe(() => game.world.poi(name)) : null);
  const groundY = (x, z) => num(safe(() => (game.world.surfaceY || game.world.heightAt)(x, z)));
  const wantedLevel = () => (real(game.wanted) ? num(game.wanted.level) : 0);
  const onMission = () => real(game.missions) && game.missions.active === true;
  const persist = () => safe(() => game.save.set(SLOT, { packages: state.packages.slice(), races: { ...state.races } }));

  function load() {
    const d = safe(() => game.save.get(SLOT, null));
    state.packages = d && Array.isArray(d.packages) ? d.packages.filter((n) => typeof n === 'string') : [];
    state.races = d && d.races && typeof d.races === 'object' ? { ...d.races } : {};
    for (const r of races) r.best = num(state.races[r.id], 0) > 0 ? state.races[r.id] : null;
    const w = safe(() => game.save.get(WARDROBE, null));
    const ids = OUTFITS.map((o) => o.id);
    wardrobe.owned = w && Array.isArray(w.owned) ? w.owned.filter((id) => ids.includes(id)) : [];
    if (!wardrobe.owned.includes(DEFAULT_OUTFIT)) wardrobe.owned.unshift(DEFAULT_OUTFIT);
    wardrobe.equipped = w && wardrobe.owned.includes(w.equipped) ? w.equipped : DEFAULT_OUTFIT;
  }
  const persistWardrobe = () => safe(() => game.save.set(WARDROBE, { owned: wardrobe.owned.slice(), equipped: wardrobe.equipped }));

  // ------------------------------------------------------------------ zones
  function addZone(kind, id, name, o) {
    const p = o.poi || poi(name);
    if (!p) return null;
    const side = num(o.side), yaw = num(p.yaw);                     // metres toward the building (kerb POIs: the right-hand side)
    const z = { kind, id, x: p.x - Math.cos(yaw) * side, z: p.z + Math.sin(yaw) * side, yaw, r: o.r, marker: null, blip: null, inside: false, armed: true, color: o.color, blipType: o.blip, label: o.label || p.label, shown: false, shop: o.shop || null, poi: p.name, poiLabel: p.label || '', door: null };
    if (o.shop) {
      const d = safe(() => shopDoor(game.world, p));
      if (d && Number.isFinite(d.x) && Number.isFinite(d.z)) { z.door = d; z.x = d.x + d.nx * 0.95; z.z = d.z + d.nz * 0.95; z.yaw = d.yaw; }
    }
    zones.push(z);
    if (o.show !== false) showZone(z, true);
    return z;
  }
  function showZone(z, on) {
    if (on === z.shown) return;
    z.shown = on;
    if (!on) { if (z.marker) safe(() => z.marker.remove()); if (z.blip) safe(() => z.blip.remove()); z.marker = z.blip = null; return; }
    if (real(game.markers) && z.kind !== 'shop') z.marker = safe(() => game.markers.add({ position: { x: z.x, y: groundY(z.x, z.z), z: z.z }, type: 'ring', radius: z.r, color: z.color, tag: 'activity' })) || null;
    const u = ui();
    if (u && u.blips && z.blipType) z.blip = safe(() => u.blips.add({ target: { x: z.x, z: z.z }, type: z.blipType, label: z.label, color: o_color(z), tag: 'activity' })) || null;
  }
  function o_color(z) { return z.shop ? '#' + SHOP_KINDS[z.shop].color.toString(16).padStart(6, '0') : undefined; }
  /** Add a zone for every shop POI not seen yet (new map POIs / test fakes). */
  function rescanShops() {
    const found = real(game.world) ? safe(() => findShopPois(game.world)) || [] : [];
    let n = 0;
    for (const { kind, poi: p } of found) {
      if (zones.some((z) => z.kind === 'shop' && z.poi === p.name)) continue;
      const k = SHOP_KINDS[kind];
      if (addZone('shop', p.name, p.name, { poi: p, r: SHOP_R, side: 2.6, color: k.color, blip: 'shop', label: p.label ? `${k.blipLabel} · ${p.label}` : k.blipLabel, shop: kind })) n++;
    }
    if (n > 0 || !interiors.shopfronts) dressCity();
    return n;
  }
  /** Shop fronts for every shop zone + the respray garage, Rıza's garage and the police stations. */
  function dressCity() {
    const entries = zones.filter((z) => z.kind === 'shop').map((z) => ({ kind: z.shop, poi: poi(z.poi) || { name: z.poi, x: z.x, z: z.z, yaw: z.yaw } }));
    const list = real(game.world) && Array.isArray(game.world.pois) ? game.world.pois : [];
    for (const p of list) {
      if (!p || typeof p.name !== 'string') continue;
      if (p.name === 'respray') entries.push({ kind: 'respray', poi: p });
      else if (p.name === 'garage') entries.push({ kind: 'garage', poi: p });
      else if (/^police_station(_\d+)?$/.test(p.name)) entries.push({ kind: 'police', poi: p });
    }
    safe(() => interiors.dressCity(entries));
  }
  function staticBlip(name, type) {
    const p = poi(name), u = ui();
    if (p && u && u.blips) safe(() => u.blips.add({ target: { x: p.x, z: p.z }, type, label: p.label, tag: 'activity' }));
  }

  // ------------------------------------------------------------------ packages
  function spawnPackages() {
    for (const pk of packagePickups.values()) safe(() => pk.remove());
    packagePickups.clear();
    if (!real(game.pickups)) return;
    for (let i = 1; i <= 12; i++) {
      const name = `package_${i}`;
      if (state.packages.includes(name)) continue;
      const p = poi(name);
      if (!p) continue;
      const pk = safe(() => game.pickups.spawn('package', { x: p.x, y: groundY(p.x, p.z), z: p.z }, { tag: 'activity', onCollect: () => foundPackage(name) }));
      if (pk) packagePickups.set(name, pk);
    }
    syncPackages();
  }
  function syncPackages() {
    packages.found = state.packages.length;
    const c = real(game.pickups) && game.pickups.packages;
    if (c) { c.collected = packages.found; c.total = packages.total; }
  }
  function foundPackage(name) {
    if (state.packages.includes(name)) return;
    state.packages.push(name);
    packagePickups.delete(name);
    packages.found = state.packages.length;
    const c = real(game.pickups) && game.pickups.packages;
    if (c) c.total = packages.total;
    safe(() => game.player.addMoney(PACKAGE_BONUS));
    if (packages.found >= packages.total) {
      safe(() => game.player.addMoney(PACKAGE_ALL_BONUS));
      const u = ui();
      if (u) safe(() => u.banner({ kind: 'info', title: 'On İki Fener', subtitle: `İstanbul\'un bütün fenerlerini buldun  ·  +${lira(PACKAGE_ALL_BONUS)}`, seconds: 6 }));
    } else notify(`Fener primi: +${lira(PACKAGE_BONUS)}`);
    persist();
    game.events.emit('activity:package', { found: packages.found, total: packages.total });
  }

  // ------------------------------------------------------------------ respray / hospital
  function respray() {
    const p = game.player, v = p && p.vehicle;
    if (!v || v.alive === false) return false;
    if (real(game.missions) && game.missions.reserves && game.missions.reserves('respray')) return false;
    if (num(p.money) < RESPRAY_COST) { notify(`Boya ve tamir ${lira(RESPRAY_COST)}. Cebin o kadar derin değil.`); sound('ui_back'); return false; }
    const w = real(game.wanted) ? game.wanted : null;
    if (w && num(w.level) > 0 && w.state === 'pursuit') { notify('Polis seni görüyor. Usta kepengi indirdi.'); sound('ui_back'); return false; }
    const u = ui();
    busyT = 2.2;
    p.frozen = true;
    if (u) safe(() => u.fade(1, 0.35));
    safe(() => p.addMoney(-RESPRAY_COST));
    safe(() => { v.repair(); let c = v.color; for (let i = 0; i < 4 && c === v.color; i++) c = PAINTS[Math.floor(game.rng.next() * PAINTS.length) % PAINTS.length]; v.setColor(c); });
    if (w) safe(() => { if (num(w.level) > 0) w.clear(); });
    sound('reload');
    game.events.emit('activity:respray', { vehicle: v, cost: RESPRAY_COST });
    return true;
  }
  function heal() {
    const p = game.player;
    if (!p || p.alive === false || num(p.health) >= num(p.maxHealth, 100)) return false;
    if (num(p.money) < HEAL_COST) { notify(`Muayene ${lira(HEAL_COST)}. Acil servis bile veresiye çalışmıyor.`); return false; }
    safe(() => { p.addMoney(-HEAL_COST); p.heal(num(p.maxHealth, 100)); });
    notify(`Tedavi edildin: −${lira(HEAL_COST)}`);
    sound('pickup');
    game.events.emit('activity:healed', { cost: HEAL_COST });
    return true;
  }

  // ------------------------------------------------------------------ shops
  const inv = () => game.player && game.player.inventory;
  const owns = (id) => !!safe(() => inv() && inv().has(id));
  const reserveOf = (id) => num(safe(() => { const a = inv().ammo(id); return a ? num(a.reserve) + num(a.mag) : 0; }));
  const now = () => num(game.time && game.time.elapsed);
  const swatch = (o) => [o.look.topColor, o.look.accent !== undefined && (o.look.top === 'jacket' || o.look.top === 'suit' || o.look.top === 'track' || o.look.top === 'bomber' || o.look.top === 'trench') ? o.look.accent : o.look.bottomColor, o.look.bottomColor, o.look.hat ? o.look.hatColor : o.look.shoeColor].filter((c, i, a) => typeof c === 'number' && a.indexOf(c) === i).slice(0, 4);

  function itemsFor(kind) {
    const p = game.player, maxHp = num(p && p.maxHealth, 100), hp = num(p && p.health, maxHp);
    if (kind === 'gun') return GUN_ITEMS.map((it) => {
      const w = it.weapon && WEAPONS[it.weapon];
      if (it.kind === 'weapon') { const has = owns(it.weapon); return { ...it, icon: it.weapon, badge: has ? 'Sahipsin' : '', badgeOn: has, disabled: has, action: has ? 'Zaten sende' : 'Satın al', why: 'Bu silah zaten sende. Mermisini raftan al.' }; }
      if (it.kind === 'ammo') {
        const has = owns(it.weapon), full = has && w && w.reserveMax > 0 && reserveOf(it.weapon) >= w.reserveMax + w.mag;
        return { ...it, icon: 'ammo', badge: has ? `${reserveOf(it.weapon)} fişek` : '', disabled: !has || full, action: !has ? 'Önce silahı al' : full ? 'Cephane dolu' : 'Satın al', why: !has ? 'Önce silahın kendisini almalısın.' : 'Taşıyabileceğin kadar cephanen var.' };
      }
      const full = num(p && p.armor) >= 100;
      return { ...it, icon: 'shield', badge: `Zırh ${Math.round(num(p && p.armor))}`, badgeOn: full, disabled: full, action: full ? 'Yelek tam' : 'Satın al', why: 'Yelek zaten tam.' };
    });
    if (kind === 'food' || kind === 'cafe') {
      const wait = Math.max(0, eatReadyAt - now());
      return (kind === 'cafe' ? CAFE_ITEMS : FOOD_ITEMS).map((it) => ({ ...it, icon: it.icon || (it.id === 'ayran' ? 'drink' : 'burger'), badge: wait > 0 ? `${Math.ceil(wait)} sn` : '', disabled: wait > 0 || hp >= maxHp, action: wait > 0 ? 'Henüz tok' : hp >= maxHp ? 'Sağlığın tam' : 'Satın al', why: wait > 0 ? `Daha yeni yedin. ${Math.ceil(wait)} saniye sonra.` : 'Sağlığın zaten tam.' }));
    }
    if (kind === 'hospital') return HOSPITAL_ITEMS.map((it) => ({ ...it, price: it.id === 'fullheal' ? HEAL_COST : it.price, icon: 'heart', badge: it.id === 'fullheal' ? `Sağlık ${Math.round(hp)}` : '', disabled: hp >= maxHp, action: hp >= maxHp ? 'Sağlığın tam' : 'Tedavi ol', why: 'Sağlığın tam, doktor seni geri gönderdi.' }));
    return OUTFITS.map((o) => {
      const has = wardrobe.owned.includes(o.id), on = wardrobe.equipped === o.id;
      return { id: o.id, kind: 'outfit', name: o.name, desc: o.desc, price: has ? 0 : o.price, priceLabel: has ? 'Dolapta' : undefined, swatch: swatch(o), badge: on ? 'Üstünde' : has ? 'Dolabında' : '', badgeOn: on, disabled: on, action: on ? 'Üstünde' : has ? 'Giy' : 'Satın al', why: 'Zaten bunu giyiyorsun.', selected: on };
    });
  }

  function charge(cost) {
    const p = game.player;
    if (num(p.money) < cost) { sound('ui_back'); return { ok: false, msg: `Para yetmiyor: ${lira(cost)} lazım, cebinde ${lira(num(p.money))} var.` }; }
    if (cost > 0) safe(() => p.addMoney(-cost));
    return null;
  }
  function bought(kind, item, cost) {
    sound('money'); sound('ui_confirm');
    game.events.emit('activity:bought', { item: item.id, cost, shop: kind });
  }

  function buyItem(kind, it) {
    const p = game.player;
    if (!it || it.disabled) return { ok: false, msg: it && it.why || 'Şu an olmaz.' };
    if (kind === 'gun') {
      const fail = charge(it.price); if (fail) return fail;
      if (it.kind === 'weapon') { safe(() => p.inventory.give(it.weapon, it.ammo)); safe(() => p.inventory.select(it.weapon)); }
      else if (it.kind === 'ammo') safe(() => p.inventory.give(it.weapon, it.ammo));
      else safe(() => p.addArmor(it.amount || 100));
      bought(kind, it, it.price);
      const msg = `${it.name} alındı: −${lira(it.price)}`;
      notify(msg, 3);
      return { ok: true, msg };
    }
    if (kind === 'food' || kind === 'cafe') {
      const fail = charge(it.price); if (fail) return fail;
      bought(kind, it, it.price);
      startEating(it);
      return { ok: true, msg: `${it.name} afiyet olsun.` };
    }
    if (kind === 'hospital') {
      const fail = charge(it.price); if (fail) return fail;
      const before = num(p.health);
      safe(() => p.heal(it.heal));
      bought(kind, it, it.price);
      if (it.id === 'fullheal') game.events.emit('activity:healed', { cost: it.price });
      const msg = `${it.name}: +${Math.round(num(p.health) - before)} sağlık · −${lira(it.price)}`;
      notify(msg, 3);
      return { ok: true, msg };
    }
    // clothes
    const o = OUTFITS.find((x) => x.id === it.id);
    if (!o) return false;
    if (!wardrobe.owned.includes(o.id)) {
      const fail = charge(o.price); if (fail) return fail;
      wardrobe.owned.push(o.id);
      bought(kind, it, o.price);
    } else sound('ui_confirm');
    equip(o.id);
    const msg = `${o.name} giyildi${it.price > 0 ? `: −${lira(it.price)}` : ''}`;
    notify(msg, 3);
    return { ok: true, msg };
  }

  // ---- wardrobe
  function applyOutfitId(id) {
    const o = OUTFITS.find((x) => x.id === id) || OUTFITS[0];
    const ch = game.player && game.player.character;
    if (!ch) return false;
    return !!safe(() => setOutfit(ch, o.id === DEFAULT_OUTFIT ? null : o.look));
  }
  function equip(id) {
    if (!wardrobe.owned.includes(id)) return false;
    wardrobe.equipped = id;
    previewId = null;
    persistWardrobe();
    applyOutfitId(id);
    game.events.emit('activity:outfit', { id });
    return true;
  }
  const applyWardrobe = () => { previewId = null; applyOutfitId(wardrobe.equipped); };

  // ---- eating
  function startEating(it) {
    const p = game.player, ch = p.character;
    eatItem = it; eatT = EAT_TIME; eatHealed = 0;
    eatReadyAt = now() + EAT_COOLDOWN;
    closeShop(true, false);
    p.frozen = true;
    eatWeapon = safe(() => p.inventory.current) || null;
    if (eatWeapon && eatWeapon !== 'fist') safe(() => p.inventory.select('fist'));      // hands free to eat
    const seat = interiors.inside && (interiors.kind === 'food' || interiors.kind === 'cafe') ? interiors.seat() : null;
    if (seat) safe(() => p.teleport(seat.x, seat.y + 0.05, seat.z, seat.yaw));         // sit down at a table to eat
    if (ch && typeof ch.setPose === 'function') safe(() => ch.setPose(seat ? 'sit' : 'phone'));
    const u = ui(); if (u) safe(() => u.fade(seat ? 0.25 : 0.55, 0.4));
    sound(it.id === 'ayran' ? 'splash' : 'pickup');
  }
  function updateEating(dt) {
    const p = game.player;
    const step = Math.min(eatT, dt);
    eatT -= dt;
    const want = Math.round(eatItem.heal * (1 - Math.max(0, eatT) / EAT_TIME));
    if (want > eatHealed) { safe(() => p.heal(want - eatHealed)); eatHealed = want; }
    if (eatT > 0 && p.alive !== false && step >= 0) return;
    const it = eatItem;
    eatItem = null; eatT = 0;
    p.frozen = false;
    const ch = p.character;
    if (ch && typeof ch.setPose === 'function') safe(() => ch.setPose(null));
    if (eatWeapon && eatWeapon !== 'fist') safe(() => p.inventory.select(eatWeapon));
    eatWeapon = null;
    const u = ui(); if (u) safe(() => u.fade(0, 0.5));
    notify(`${it.name}: +${it.heal} sağlık. Bir sonraki öğün ${EAT_COOLDOWN} saniye sonra.`, 4);
    game.events.emit('activity:ate', { item: it.id, heal: it.heal });
    if (shopZone && p.alive !== false && game.mode === 'play' && !interiors.inside) openShop(shopZone);
  }

  // ---- open / close
  function closeCamera() { if (real(game.cameraRig)) safe(() => game.cameraRig.endCinematic(0.6)); }
  /** Street-side shot of Deniz in the shop ring, framed left of the panel (which covers the right of the screen). */
  function shopCamera(zn, close) {
    const p = game.player, rig = game.cameraRig;
    if (!real(rig) || !p || !p.position) return;
    const yaw = Math.atan2(Math.cos(zn.yaw), -Math.sin(zn.yaw));     // out of the shop, toward the street
    const x = p.position.x, y = p.position.y, z = p.position.z;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -fz, rz = fx;
    const d = close ? 2.7 : 3.8, side = close ? 0.9 : 1.2, look = close ? 0.55 : 0.8;
    safe(() => rig.cinematic({ position: [x + fx * d - rx * side, y + (close ? 1.45 : 1.85), z + fz * d - rz * side], lookAt: [x - rx * look, y + (close ? 1.0 : 1.1), z - rz * look], fov: close ? 40 : 48, blend: 0.6 }));
  }
  function openShop(z, ctx) {
    const p = game.player, k = SHOP_KINDS[z.shop];
    if (!k || shopUI.isOpen) return false;
    shopZone = z;
    z.armed = false;
    p.frozen = true;
    safe(() => p.character && p.character.move(0, 0, 0));
    setPrompt(false);
    shopAnchor = { x: p.position.x, z: p.position.z };
    if (ctx && ctx.view) {
      if (real(game.cameraRig)) safe(() => game.cameraRig.cinematic({ position: ctx.view.position, lookAt: ctx.view.lookAt, fov: ctx.view.fov || 48, blend: 0.6 }));
    } else if (z.shop === 'clothes') {
      // turn Deniz toward the street-side camera for the fitting
      const out = Math.atan2(Math.cos(z.yaw), -Math.sin(z.yaw));
      safe(() => p.teleport(p.position.x, p.position.y, p.position.z, out));
      shopCamera(z, true);
    } else shopCamera(z, false);
    shopUI.open({
      kind: z.shop, title: ctx ? k.brand || k.title : k.title, kicker: z.poiLabel || (z.label && z.label !== k.blipLabel ? z.label.replace(k.blipLabel + ' · ', '') : k.sub), accent: k.accent,
      items: () => itemsFor(z.shop),
      onBuy: (it) => buyItem(z.shop, it),
      onSelect: (it) => {
        if (z.shop !== 'clothes' || !it) return;
        if (previewId === it.id) return;
        previewId = it.id;
        applyOutfitId(it.id);
      },
      onClose: () => onShopClosed(z),
    });
    game.events.emit('activity:shop', { open: true, kind: z.shop, zone: z.id });
    return true;
  }
  function onShopClosed(z) {
    const p = game.player;
    if (z.shop === 'clothes') applyWardrobe();
    closeCamera();
    if (!eatItem && busyT <= 0 && p) p.frozen = false;
    game.events.emit('activity:shop', { open: false, kind: z.shop, zone: z.id });
  }
  function closeShop(silent, forget = true) {
    if (shopUI.isOpen) shopUI.close(silent);
    if (forget) { shopZone = null; shopAnchor = null; }
  }
  function setPrompt(on) {
    if (on === promptOn) return;
    promptOn = on;
    const u = ui();
    if (u) safe(() => u.prompt(on ? 'interact' : null, on ? 'Dükkâna gir' : undefined));
    safe(() => game.input.setPrompt('interact', on ? 'Gir' : null));
  }

  const shop = {
    get open() { return shopUI.isOpen; },
    get kind() { return shopUI.isOpen ? shopUI.kind : null; },
    get zone() { return shopZone; },
    get items() { return shopZone ? itemsFor(shopZone.shop) : []; },
    get selected() { return shopUI.selected; },
    get index() { return shopUI.index; },
    select(i) { shopUI.select(i); },
    /** Buy the selected item, or the item with this id (selecting it first). */
    buy(id) {
      if (!shopUI.isOpen) return false;
      if (id !== undefined) { const i = shop.items.findIndex((it) => it.id === id); if (i < 0) return false; shopUI.select(i); }
      const before = num(game.player.money), owned = wardrobe.owned.length, eq = wardrobe.equipped, sel = shopUI.selected;
      shopUI.buy();
      return num(game.player.money) < before || wardrobe.owned.length !== owned || wardrobe.equipped !== eq || (!!sel && sel.kind === 'food' && eatItem !== null);
    },
    close() { closeShop(false); },
    openAt(zoneId) { const z = zones.find((q) => q.kind === 'shop' && (q.id === zoneId || q.shop === zoneId)); return z ? openShop(z) : false; },
  };
  const wardrobeApi = {
    get owned() { return wardrobe.owned; },
    get equipped() { return wardrobe.equipped; },
    outfits: OUTFITS,
    equip, apply: applyWardrobe,
  };

  // ------------------------------------------------------------------ races
  function startRace(id) {
    const spec = RACES.find((r) => r.id === id), entry = races.find((r) => r.id === id);
    const p = game.player, car = p && p.vehicle;
    if (!spec || !car || !real(game.missions) || game.missions.active || typeof game.missions.launch !== 'function') return false;
    return game.missions.launch({
      id, title: spec.title, reward: spec.reward, giver: 'Sokak yarışı', brief: '',
      async run(m) {
        m.density(0.25, 0.5);
        m.wanted.suppress(true);
        m.failIf(() => car.alive === false, 'Araban yarışı bitiremedi.');
        m.failIf(() => !m.player.inVehicle && m.dist(m.player.position, car) > 60, 'Yarışı terk ettin.');
        const res = await runRace(m, {
          checkpoints: buildCheckpoints(m, [car, ...spec.stops], 160), vehicle: car, failOnLoss: true, lossReason: 'İkincilik de bir derece. Ama ödülü yok.',
          rivals: spec.rivals.map((type, i) => ({ type, color: PAINTS[(i * 3 + spec.reward) % PAINTS.length], skill: 0.52 + i * 0.05 })),
        });
        const best = num(state.races[id], 0);
        if (!(best > 0) || res.time < best) { state.races[id] = Math.round(res.time * 10) / 10; if (entry) entry.best = state.races[id]; persist(); }
        m.notify(`${spec.title}: ${res.time.toFixed(1)} sn${best > 0 && res.time < best ? '  ·  yeni rekor!' : ''}`, 6);
        game.events.emit('activity:race', { id, time: res.time, best: state.races[id] });
      },
    });
  }
  function refreshRaces() {
    const open = real(game.missions) && typeof game.missions.unlockedAfter === 'function' && game.missions.unlockedAfter(RACE_GATE);
    const show = !!open && !onMission();
    for (const r of races) r.unlocked = !!open;
    if (show === racesShown) return;
    racesShown = show;
    for (const z of zones) if (z.kind === 'race') showZone(z, show);
  }

  // ------------------------------------------------------------------ hooks
  function init() {
    load();
    addZone('respray', 'respray', 'respray', { r: 4, color: 0x1fd6c7, blip: 'shop' });
    rescanShops();
    for (const r of RACES) addZone('race', r.id, r.id, { r: 4.5, color: 0xffb23e, blip: 'mission', label: 'Yarış: ' + r.title, show: false });
    staticBlip('safehouse', 'safehouse');
    staticBlip('garage', 'friend');
    staticBlip('police_station', 'police');
    spawnPackages();
    refreshRaces();
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', reset),
      ev.on('flow:continued', () => { load(); rescanShops(); spawnPackages(); refreshRaces(); applyWardrobe(); health.reset(); }),
      ev.on('flow:respawned', applyWardrobe),
      ev.on('player:character', applyWardrobe),
      ev.on('player:spawned', applyWardrobe),
      ev.on('player:wasted', () => { closeShop(true); if (eatItem) { eatItem = null; eatT = 0; } }),
      ev.on('mission:started', refreshRaces), ev.on('mission:passed', refreshRaces), ev.on('mission:failed', refreshRaces), ev.on('mission:aborted', refreshRaces),
    ];
  }

  function reset() {
    state.packages = []; state.races = {};
    for (const r of races) r.best = null;
    persist();
    wardrobe.owned = [DEFAULT_OUTFIT]; wardrobe.equipped = DEFAULT_OUTFIT; eatReadyAt = -1e9;
    persistWardrobe();
    closeShop(true);
    rescanShops();
    applyWardrobe();
    health.reset();
    spawnPackages();
    refreshRaces();
  }

  function update(dt) {
    const p = game.player;
    if (!p || !p.position || p.isStub === true) return;
    health.update(dt);
    interiors.update(dt);
    kizKulesi.update(dt);
    if (eatItem) { updateEating(dt); return; }
    if (busyT > 0) {
      busyT -= dt;
      if (busyT <= 0) { p.frozen = false; const u = ui(); if (u) safe(() => u.fade(0, 0.6)); notify(`Yeni boya, sıfır kaporta: −${lira(RESPRAY_COST)}`); }
      return;
    }
    if (shopUI.isOpen) {
      const z = shopZone, a = shopAnchor || z;
      const away = !z || !a || Math.hypot(p.position.x - a.x, p.position.z - a.z) > 2.5;
      if (game.mode !== 'play' || p.inVehicle || p.alive === false || away || pursuit()) closeShop(true);
      else if ((z.shop === 'food' || z.shop === 'cafe') && tick <= 0) shopUI.refresh();        // cooldown countdown on the cards
    }
    tick -= dt;
    if (tick > 0) return;
    tick = 0.1;
    refreshRaces();
    if (game.mode !== 'play' || p.alive === false) { setPrompt(false); nearZone = null; return; }
    const px = p.position.x, pz = p.position.z, inCar = !!p.inVehicle;
    const slow = Math.abs(num(p.vehicle && p.vehicle.speed)) < 3;
    let near = null;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z.shown) continue;
      const d = Math.hypot(px - z.x, pz - z.z);
      const inside = d < z.r;
      if (d > z.r + (z.kind === 'shop' || z.kind === 'tower' ? 1 : 2)) z.armed = true;
      if (z.kind === 'shop' || z.kind === 'tower') {
        if (!inside || inCar || shopUI.isOpen || interiors.phase !== 'street' || !z.armed) continue;
        if (real(game.missions) && game.missions.reserves && safe(() => game.missions.reserves(z.poi))) continue;
        if (pursuit()) { if (!pursuitHinted) { pursuitHinted = true; notify('Polis peşindeyken dükkân kepenk indirir. Önce izini kaybettir.'); } continue; }
        const shut = interiors.closedIn(z.id);
        if (shut > 0) { if (closedHinted !== z) { closedHinted = z; notify(`${SHOP_KINDS[z.shop].title} kapalı. ${Math.ceil(shut)} saniye sonra gel.`); } continue; }
        closedHinted = null;
        z.armed = false;
        interiors.enter(z);
        continue;
      }
      if (!inside || !z.armed) continue;
      if (z.kind === 'respray' && inCar && slow) { z.armed = false; respray(); }
      else if (z.kind === 'race' && inCar && slow && !onMission()) {
        z.armed = false;
        if (wantedLevel() > 0) notify('Peşinde polis varken yarış olmaz.'); else safe(() => startRace(z.id));
      }
    }
    if (!pursuit()) pursuitHinted = false;
    nearZone = near;
  }

  function frameUpdate(realDt) { shopUI.update(realDt); }
  function pursuit() { const w = real(game.wanted) ? game.wanted : null; return !!w && num(w.level) > 0 && (w.state === undefined || w.state === 'pursuit'); }

  return {
    name: 'activities',
    init, update, frameUpdate, reset,
    packages, races, shop, zones, health, wardrobe: wardrobeApi, interiors, kizKulesi,
    get eatReadyIn() { return Math.max(0, eatReadyAt - now()); },
    respray, heal, startRace, rescanShops,
    dispose() {
      for (const off of offs) off(); offs = [];
      closeShop(true);
      kizKulesi.dispose();
      interiors.dispose();
      shopUI.dispose();
      health.dispose();
      for (const z of zones) showZone(z, false);
      zones.length = 0;
      for (const pk of packagePickups.values()) safe(() => pk.remove());
      packagePickups.clear();
      const u = ui(); if (u && u.blips) safe(() => u.blips.clear('activity'));
    },
  };
}
