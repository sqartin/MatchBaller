// activities — side content of Lodos Körfezi. See ARCHITECTURE.md ("activities").
//   Respray     "Gökkuşağı Oto Boya" (POI respray): drive in and stop → repair + new colour + wanted cleared (not while
//               the police have you in sight) for RESPRAY_COST.
//   Gun shop    "Nişan Av Bayii" (POI gun_shop): stand in the ring on foot → a one-line shop: next / previous weapon
//               cycles the shelf, interact buys (weapon + ammo, or ammo only at a discount when owned, or armor).
//   Hospital    (POI hospital): stand in the ring on foot, hurt → full health for HEAL_COST.
//   Packages    12 hidden "Lodos feneri" pickups at the layout's package POIs: bonus per find, a big one for all twelve.
//   Races       6 street races at the race-grid POIs, open after story mission "Kordon Gecesi": stop on the grid in a
//               vehicle to start; run through game.missions.launch() with the story's race helper (story/race.js).
//   Blips       static minimap blips for the shops, hospital, garage and safehouse (tag 'activity').
// State persists under save key 'activities': { packages: [poi names], races: { id: best seconds } }; cleared on a new game.
// API: packages { found, total }, races [{ id, title, reward, best, unlocked }], shop { open, items, index, next(), prev(), buy() },
//      respray() → bool, heal() → bool, startRace(id) → bool, reset(), dispose().
// Events: 'activity:respray' { vehicle, cost }, 'activity:bought' { item, cost }, 'activity:healed' { cost },
//         'activity:package' { found, total }, 'activity:race' { id, time, best }.
import { buildCheckpoints, runRace } from '../story/race.js';

const SLOT = 'activities';
export const RESPRAY_COST = 300, HEAL_COST = 150, PACKAGE_BONUS = 500, PACKAGE_ALL_BONUS = 15000;
const PAINTS = [0xd9482b, 0x2d5f8a, 0xe0a526, 0x3b3f45, 0xf4f5f7, 0x1f7a5c, 0x7a2d6b, 0x14161a, 0x9aa3ab, 0xc96f2e];
const SHELF = [
  { id: 'pistol', label: 'Kırlangıç 9', price: 400, ammo: 60 },
  { id: 'smg', label: 'Arı-45', price: 1200, ammo: 150 },
  { id: 'shotgun', label: 'Poyraz 12', price: 1500, ammo: 32 },
  { id: 'rifle', label: 'Bozdağ 7.62', price: 2500, ammo: 120 },
  { id: 'armor', label: 'Çelik yelek', price: 500, ammo: 0 },
];
const RACES = [
  { id: 'race_1', title: 'Çevre Yolu Sprinti', reward: 800, stops: ['police_station', 'port_gate'], rivals: ['sedan', 'hatch', 'muscle'] },
  { id: 'race_2', title: 'Kordon Turu', reward: 1000, stops: ['beach_club', 'clock_square', 'marina_workshop'], rivals: ['sport', 'muscle', 'sedan'] },
  { id: 'race_3', title: 'Körfez Düzlüğü', reward: 900, stops: ['police_station', 'hospital', 'beach_club'], rivals: ['sedan', 'sport', 'taxi'] },
  { id: 'race_4', title: 'Sanayi Drag', reward: 1100, stops: ['garage', 'scrapyard', 'expressway_end'], rivals: ['muscle', 'pickup', 'muscle'] },
  { id: 'race_5', title: 'Yamaç Virajları', reward: 1400, stops: ['viewpoint', 'baron_villa', 'respray'], rivals: ['sport', 'super', 'sport'] },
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
  let offs = [], tick = 0, busyT = 0, shopOpen = false, shopIndex = 0, racesShown = false;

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
  }

  // ------------------------------------------------------------------ zones
  function addZone(kind, id, name, o) {
    const p = poi(name);
    if (!p) return null;
    const side = num(o.side), yaw = num(p.yaw);                     // metres toward the building (kerb POIs: the right-hand side)
    const z = { kind, id, x: p.x - Math.cos(yaw) * side, z: p.z + Math.sin(yaw) * side, yaw, r: o.r, marker: null, blip: null, inside: false, armed: true, color: o.color, blipType: o.blip, label: o.label || p.label, shown: false };
    zones.push(z);
    if (o.show !== false) showZone(z, true);
    return z;
  }
  function showZone(z, on) {
    if (on === z.shown) return;
    z.shown = on;
    if (!on) { if (z.marker) safe(() => z.marker.remove()); if (z.blip) safe(() => z.blip.remove()); z.marker = z.blip = null; return; }
    if (real(game.markers)) z.marker = safe(() => game.markers.add({ position: { x: z.x, y: groundY(z.x, z.z), z: z.z }, type: 'ring', radius: z.r, color: z.color, tag: 'activity' })) || null;
    const u = ui();
    if (u && u.blips && z.blipType) z.blip = safe(() => u.blips.add({ target: { x: z.x, z: z.z }, type: z.blipType, label: z.label, tag: 'activity' })) || null;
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
      if (u) safe(() => u.banner({ kind: 'info', title: 'On İki Fener', subtitle: `Körfezin bütün fenerlerini buldun  ·  +${lira(PACKAGE_ALL_BONUS)}`, seconds: 6 }));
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
    notify(`Pansuman yapıldı: −${lira(HEAL_COST)}`);
    sound('pickup');
    game.events.emit('activity:healed', { cost: HEAL_COST });
    return true;
  }

  // ------------------------------------------------------------------ gun shop
  const shop = {
    items: SHELF,
    get open() { return shopOpen; },
    get index() { return shopIndex; },
    priceOf(item) { const inv = game.player.inventory; return item.id !== 'armor' && inv && inv.has(item.id) ? Math.round(item.price * 0.4) : item.price; },
    next() { shopIndex = (shopIndex + 1) % SHELF.length; sound('ui_hover'); shopPrompt(); },
    prev() { shopIndex = (shopIndex + SHELF.length - 1) % SHELF.length; sound('ui_hover'); shopPrompt(); },
    buy() {
      const p = game.player, item = SHELF[shopIndex], cost = shop.priceOf(item);
      if (num(p.money) < cost) { notify('Para yetmiyor. Bayi veresiye defterini yaktı.'); sound('ui_back'); return false; }
      if (item.id === 'armor') { if (num(p.armor) >= 100) { notify('Yelek zaten üstünde.'); return false; } safe(() => p.addArmor(100)); }
      else { const had = p.inventory.has(item.id); safe(() => p.inventory.give(item.id, item.ammo)); if (!had) safe(() => p.inventory.select(item.id)); }
      safe(() => p.addMoney(-cost));
      sound('money');
      notify(`${item.label} alındı: −${lira(cost)}`);
      game.events.emit('activity:bought', { item: item.id, cost });
      shopPrompt();
      return true;
    },
  };
  function shopPrompt() {
    const u = ui();
    if (!u) return;
    if (!shopOpen) { safe(() => u.prompt(null)); safe(() => game.input.setPrompt('interact', null)); return; }
    const item = SHELF[shopIndex], cost = shop.priceOf(item);
    const owned = item.id !== 'armor' && game.player.inventory && game.player.inventory.has(item.id);
    safe(() => u.prompt('interact', `${item.label}${owned ? ' mermisi' : ''}  ·  ${lira(cost)}  ·  Satın al`));
    safe(() => game.input.setPrompt('interact', 'Satın al'));
  }
  function setShop(open) {
    if (open === shopOpen) return;
    shopOpen = open;
    if (open) notify(game.input && game.input.scheme === 'touch' ? 'Nişan Av Bayii: silah değiştirme düğmesiyle rafı gez, etkileşim düğmesiyle satın al.' : 'Nişan Av Bayii: Q ile rafı gez, F ile satın al.', 6);
    shopPrompt();
  }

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
    addZone('gunshop', 'gun_shop', 'gun_shop', { r: 1.8, side: 2.6, color: 0xffb23e, blip: 'shop' });
    addZone('hospital', 'hospital', 'hospital', { r: 1.8, side: 2.6, color: 0xff5a5f, blip: 'shop' });
    for (const r of RACES) addZone('race', r.id, r.id, { r: 4.5, color: 0xffb23e, blip: 'mission', label: 'Yarış: ' + r.title, show: false });
    staticBlip('safehouse', 'safehouse');
    staticBlip('garage', 'friend');
    staticBlip('police_station', 'police');
    spawnPackages();
    refreshRaces();
    const ev = game.events;
    offs = [
      ev.on('flow:newGame', reset),
      ev.on('flow:continued', () => { load(); spawnPackages(); refreshRaces(); }),
      ev.on('mission:started', refreshRaces), ev.on('mission:passed', refreshRaces), ev.on('mission:failed', refreshRaces), ev.on('mission:aborted', refreshRaces),
    ];
  }

  function reset() {
    state.packages = []; state.races = {};
    for (const r of races) r.best = null;
    persist();
    spawnPackages();
    refreshRaces();
  }

  function update(dt) {
    const p = game.player;
    if (!p || !p.position || p.isStub === true) return;
    if (busyT > 0) {
      busyT -= dt;
      if (busyT <= 0) { p.frozen = false; const u = ui(); if (u) safe(() => u.fade(0, 0.6)); notify(`Yeni boya, sıfır kaporta: −${lira(RESPRAY_COST)}`); }
      return;
    }
    if (shopOpen) {
      const inp = game.input;
      if (game.mode !== 'play' || p.inVehicle || p.alive === false) setShop(false);
      else if (inp.pressed('nextWeapon') === true) shop.next();
      else if (inp.pressed('prevWeapon') === true) shop.prev();
      else if (inp.pressed('interact') === true) shop.buy();
    }
    tick -= dt;
    if (tick > 0) return;
    tick = 0.1;
    refreshRaces();
    if (game.mode !== 'play' || p.alive === false) return;
    const px = p.position.x, pz = p.position.z, inCar = !!p.inVehicle;
    const slow = Math.abs(num(p.vehicle && p.vehicle.speed)) < 3;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z.shown) continue;
      const d = Math.hypot(px - z.x, pz - z.z);
      const inside = d < z.r;
      if (d > z.r + 6) z.armed = true;
      if (z.kind === 'gunshop') { setShop(inside && !inCar); continue; }
      if (!inside || !z.armed) continue;
      if (z.kind === 'respray' && inCar && slow) { z.armed = false; respray(); }
      else if (z.kind === 'hospital' && !inCar) { z.armed = false; heal(); }
      else if (z.kind === 'race' && inCar && slow && !onMission()) {
        z.armed = false;
        if (wantedLevel() > 0) notify('Peşinde polis varken yarış olmaz.'); else safe(() => startRace(z.id));
      }
    }
  }

  return {
    name: 'activities',
    init, update, reset,
    packages, races, shop, zones,
    respray, heal, startRace,
    dispose() {
      for (const off of offs) off(); offs = [];
      setShop(false);
      for (const z of zones) showZone(z, false);
      zones.length = 0;
      for (const pk of packagePickups.values()) safe(() => pk.remove());
      packagePickups.clear();
      const u = ui(); if (u && u.blips) safe(() => u.blips.clear('activity'));
    },
  };
}
