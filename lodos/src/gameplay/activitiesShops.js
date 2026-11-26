// Shop catalogue + shop-zone discovery for gameplay/activities.js (pure data and helpers, no state).
//   SHOP_KINDS        { gun, food, hospital, cafe, clothes } → { title, sub, brand (sign name), staff (role), talk (prompt),
//                     color (hex), accent (css), blipLabel, match(poi) }   (cafe = the Kız Kulesi café: never matched by a
//                     POI, its zone is added by gameplay/kizKulesi.js)
//   GUN_ITEMS         weapons, ammo packs per weapon, armor vest (prices balanced against mission rewards 250 … 20.000 ₺);
//                     built by buildGunItems(WEAPONS): every weapon with a price (or a default) is sold — rocket, sniper …
//   FOOD_ITEMS        burger shop menu: heal amount, price; EAT_COOLDOWN seconds between meals
//   CAFE_ITEMS        Kız Kulesi café menu (same rules as the burger menu)
//   HOSPITAL_ITEMS    paid full heal (+ a cheaper first aid)
//   OUTFITS           wardrobe: id, name, desc, price, look fields for characterModel.setOutfit (first = Deniz's own clothes)
//   findShopPois(world) → [{ kind, poi }]     every POI that is a shop: by name prefix (gun_shop, gun_shop_2, hospital,
//                     hospital_2, burger_shop_1.., clothing_store_1..) or by type; missing POIs are simply skipped.

import { WEAPONS } from './combatWeapons.js';

export const EAT_COOLDOWN = 25;        // s of game time after a meal before the next one

const byName = (re, types) => (p) => !!p && ((typeof p.name === 'string' && re.test(p.name)) || (typeof p.type === 'string' && types.includes(p.type)));

export const SHOP_KINDS = Object.freeze({
  gun: { title: 'Silahçı', sub: 'Avcı Silah', brand: 'Avcı Silah', staff: 'Tezgâhtar', talk: 'Tezgâhtarla konuş', color: 0xffb23e, accent: 'var(--sun)', blipLabel: 'Silahçı', match: byName(/^gun_shop(_\d+)?$/, ['gun_shop', 'gunshop', 'weapons']) },
  food: { title: 'Burgerci', sub: 'Boğaz Burger', brand: 'Boğaz Burger', staff: 'Kasiyer', talk: 'Sipariş ver', color: 0xff8a3d, accent: '#ff8a3d', blipLabel: 'Burgerci', match: byName(/^burger_shop(_\d+)?$/, ['burger_shop', 'burger', 'food']) },
  hospital: { title: 'Hastane', sub: 'Acil Servis', brand: 'Hastane', staff: 'Hemşire', talk: 'Hemşireyle konuş', color: 0xff5a5f, accent: 'var(--coral)', blipLabel: 'Hastane', match: byName(/^hospital(_\d+)?$/, ['hospital']) },
  cafe: { title: 'Kız Kulesi', sub: 'Kafe & Restoran', brand: 'Kız Kulesi Kafe', staff: 'Garson', talk: 'Garsona sipariş ver', color: 0x3aa0c8, accent: '#4fb3d9', blipLabel: 'Kız Kulesi', match: () => false },
  // gym = gameplay/gym.js (Spor salonu): never matched by a POI, its zones / doors / room are the gym module's own
  gym: { title: 'Spor Salonu', sub: 'Fitness & Boks', brand: 'Demir Spor', staff: 'Antrenör', talk: 'Antrenörle konuş', color: 0xd2452f, accent: '#e0553d', blipLabel: 'Spor salonu', match: () => false },
  // --- leisure venues (gameplay/casino.js, salon.js, dating.js; rooms in world/leisureRooms.js): never matched by a POI,
  //     their doors / zones are gameplay/venues.js's own
  casino: { title: 'Kumarhane', sub: 'Altın Boğaz Kulüp', brand: 'Altın Boğaz Kulüp', staff: 'Krupiye', talk: 'Oyna', color: 0xd9a93a, accent: '#d9a93a', blipLabel: 'Kumarhane', match: () => false },
  barber: { title: 'Berber', sub: 'Makas & Ustura', brand: 'Berber', staff: 'Berber', talk: 'Koltuğa otur', color: 0x3fa8d8, accent: '#3fa8d8', blipLabel: 'Berber', match: () => false },
  tattoo: { title: 'Dövmeci', sub: 'Mürekkep Atölyesi', brand: 'Dövme Stüdyosu', staff: 'Dövmeci', talk: 'Koltuğa otur', color: 0xa45cff, accent: '#b47cff', blipLabel: 'Dövmeci', match: () => false },
  lokanta: { title: 'Lokanta', sub: 'Randevu', brand: 'Lokanta', staff: 'Garson', talk: 'Masaya geç', color: 0xe86a8a, accent: '#e86a8a', blipLabel: 'Lokanta', match: () => false },
  club: { title: 'Gece Kulübü', sub: 'Randevu', brand: 'Gece Kulübü', staff: 'DJ', talk: 'Dans et', color: 0xff3fa4, accent: '#ff3fa4', blipLabel: 'Gece kulübü', match: () => false },
  clothes: { title: 'Kıyafetçi', sub: 'Moda Butik', brand: 'Moda Butik', staff: 'Satış danışmanı', talk: 'Kıyafetlere bak', color: 0x9b7bff, accent: '#b39bff', blipLabel: 'Kıyafetçi', match: byName(/^clothing_store(_\d+)?$/, ['clothing_store', 'clothes', 'clothing']) },
});

// Hand-tuned cards for the original four guns; every other weapon comes from its WEAPONS entry.
const GUN_TUNE = {
  pistol: { desc: 'Tabanca · 12 fişek şarjör', ammo: 48, ammoDesc: '36 fişek · Kırlangıç 9' },
  smg: { desc: 'Hafif makineli · seri atış', ammo: 120, ammoDesc: '90 fişek · Arı-45' },
  shotgun: { desc: 'Pompalı · yakın mesafe', ammo: 24, ammoDesc: '16 fişek · Poyraz 12' },
  rifle: { desc: 'Piyade tüfeği · uzun menzil', ammo: 90, ammoDesc: '60 fişek · Bozdağ 7.62' },
};
const DEFAULT_PRICE = { pistol: 450, smg: 1400, shotgun: 1800, rifle: 3200, sniper: 6500, rocket: 12000 };
const fin = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Gun-shop catalogue built from the weapon table: every firearm (not melee) — sorted by price — then one ammo box per
 * weapon and the armour vest. Fields used when present: price, ammoPrice, ammoBox, ammoName, model, name, mag, shop
 * (false = never sold). Missing prices fall back to DEFAULT_PRICE or an estimate from damage × cadence.
 */
export function buildGunItems(weapons = WEAPONS) {
  const guns = [], ammo = [];
  for (const id of Object.keys(weapons || {})) {
    const w = weapons[id];
    if (!w || id === 'fist' || w.shop === false || (w.melee && !fin(w.price))) continue;
    const t = GUN_TUNE[id] || {};
    const mag = fin(w.mag) ? w.mag : 10;
    const price = fin(w.price) ? Math.round(w.price) : DEFAULT_PRICE[id] || Math.max(500, Math.round((num(w.damage, 20) * num(w.pellets, 1) * num(w.rpm, 300)) / 50) * 10);
    const label = w.model || w.name || id;
    const unit = typeof w.unit === 'string' && w.unit ? w.unit : 'fişek';
    const desc = t.desc || `${w.name || label}${w.melee ? '' : ` · ${mag} ${unit}${mag > 1 && unit === 'fişek' ? ' şarjör' : ''}`}`;
    const box = fin(w.ammoBox) ? Math.round(w.ammoBox) : Math.max(2, mag * 3);
    guns.push({ id, kind: 'weapon', weapon: id, name: label, desc, price, ammo: t.ammo || (w.melee ? 0 : fin(w.defaultAmmo) ? Math.round(w.defaultAmmo) : Math.max(mag * 2, box)) });
    if (!w.melee) ammo.push({ id: 'ammo_' + id, kind: 'ammo', weapon: id, name: w.ammoName || `${label} cephanesi`, desc: t.ammoDesc || `${box} ${unit} · ${label}`, price: fin(w.ammoPrice) ? Math.round(w.ammoPrice) : Math.max(40, Math.round(price / 100) * 10), ammo: box });
  }
  guns.sort((a, b) => a.price - b.price);
  const order = guns.map((g) => g.weapon);
  ammo.sort((a, b) => order.indexOf(a.weapon) - order.indexOf(b.weapon));
  return Object.freeze([...guns, ...ammo, { id: 'armor', kind: 'armor', name: 'Çelik yelek', desc: 'Zırh 100 · kurşunu emer', price: 600, amount: 100 }]);
}
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export const GUN_ITEMS = buildGunItems(WEAPONS);

export const FOOD_ITEMS = Object.freeze([
  { id: 'ayran', kind: 'food', name: 'Köpüklü ayran', desc: '+10 sağlık · serinletir', price: 15, heal: 10 },
  { id: 'kofte', kind: 'food', name: 'Köfte ekmek', desc: '+25 sağlık', price: 40, heal: 25 },
  { id: 'burger', kind: 'food', name: 'Boğaz Burger', desc: '+50 sağlık · patatesli', price: 85, heal: 50 },
  { id: 'menu', kind: 'food', name: 'Çifte Katlı Menü', desc: '+100 sağlık · ayran dahil', price: 160, heal: 100 },
]);

/** Kız Kulesi café (ground floor of the tower): eaten seated like the burger menu. */
export const CAFE_ITEMS = Object.freeze([
  { id: 'cay', kind: 'food', icon: 'drink', name: 'Tavşan kanı çay', desc: '+10 sağlık · ince belli bardakta', price: 10, heal: 10 },
  { id: 'kahve', kind: 'food', icon: 'drink', name: 'Türk kahvesi', desc: '+15 sağlık · lokumuyla', price: 35, heal: 15 },
  { id: 'simit', kind: 'food', icon: 'burger', name: 'Simit ve beyaz peynir', desc: '+30 sağlık', price: 45, heal: 30 },
  { id: 'levrek', kind: 'food', icon: 'burger', name: 'Izgara levrek', desc: '+100 sağlık · Boğaz manzarasıyla', price: 220, heal: 100 },
]);

export const HOSPITAL_ITEMS = Object.freeze([
  { id: 'firstaid', kind: 'heal', name: 'Pansuman', desc: '+35 sağlık', price: 60, heal: 35 },
  { id: 'fullheal', kind: 'heal', name: 'Tam tedavi', desc: 'Sağlık tamamen dolar', price: 150, heal: 1000 },
]);

/** Wardrobe. Fields are the look overrides accepted by characterModel.applyOutfit. */
export const OUTFITS = Object.freeze([
  { id: 'kot', name: 'Kot ceket', desc: 'Deniz\'in kendi kıyafeti', price: 0, look: { top: 'jacket', bottom: 'pants', hat: null, glasses: false, topColor: 0x3f6a94, accent: 0xf4f1ea, bottomColor: 0x1c2533, shoeColor: 0xe9e6df } },
  { id: 'beyaz', name: 'Beyaz tişört', desc: 'Sade tişört, açık kot', price: 150, look: { top: 'tee', bottom: 'pants', hat: null, glasses: false, topColor: 0xf3f1ea, bottomColor: 0x4a6f99, shoeColor: 0xe9e6df } },
  { id: 'deri', name: 'Siyah deri ceket', desc: 'Güneş gözlüğüyle', price: 900, look: { top: 'jacket', bottom: 'pants', hat: null, glasses: true, topColor: 0x18181b, accent: 0x9a2b2b, bottomColor: 0x22252b, shoeColor: 0x111113 } },
  { id: 'esofman', name: 'Turkuaz eşofman', desc: 'Beyaz şeritli takım', price: 400, look: { top: 'track', bottom: 'track', hat: null, glasses: false, topColor: 0x138a86, accent: 0xf4f4f2, bottomColor: 0x138a86, shoeColor: 0xf0f0ee } },
  { id: 'takim', name: 'Lacivert takım', desc: 'Beyaz gömlek, rugan', price: 1500, look: { top: 'suit', bottom: 'pants', hat: null, glasses: false, topColor: 0x1d2a44, accent: 0xf2f2ee, bottomColor: 0x1d2a44, shoeColor: 0x2a1a12 } },
  { id: 'yazlik', name: 'Yazlık', desc: 'Atlet, şort, hasır şapka', price: 250, look: { top: 'tank', bottom: 'shorts', hat: 'sunhat', hatColor: 0xe6d39b, glasses: true, topColor: 0xff7a59, bottomColor: 0xe8e2d2, shoeColor: 0xb07a4d } },
  { id: 'bomber', name: 'Haki bomber', desc: 'Hardal bereyle', price: 650, look: { top: 'bomber', bottom: 'pants', hat: 'beanie', hatColor: 0xd9a21f, glasses: false, topColor: 0x55633a, accent: 0x1c1d21, bottomColor: 0x2b2f36, shoeColor: 0x2a1c12 } },
  { id: 'trenc', name: 'Bej trençkot', desc: 'Kasket ve koyu pantolon', price: 1100, look: { top: 'trench', bottom: 'pants', hat: 'flatcap', hatColor: 0x4a4038, glasses: false, topColor: 0xc9b089, accent: 0x2b3a4e, bottomColor: 0x25282e, shoeColor: 0x1a1a1c } },
  { id: 'tamirci', name: 'Tamirci tulumu', desc: 'Garajın ruhu', price: 200, look: { top: 'overalls', bottom: 'pants', hat: null, glasses: false, topColor: 0xd9d3c4, bottomColor: 0x2c5d9b, shoeColor: 0x2e2620 } },
  { id: 'gece', name: 'Gece mesaisi', desc: 'Siyah kazak, bere, gözlük', price: 750, look: { top: 'long', bottom: 'pants', hat: 'beanie', hatColor: 0x1b1c20, glasses: true, topColor: 0x1d1e22, bottomColor: 0x16171a, shoeColor: 0x0f0f11 } },
  { id: 'kordon', name: 'Moda gömleği', desc: 'Mercan gömlek, bej pantolon', price: 350, look: { top: 'long', bottom: 'pants', hat: null, glasses: true, topColor: 0xe0674f, bottomColor: 0xd6c9a8, shoeColor: 0x6b4a32 } },
  { id: 'kirmizi', name: 'Kırmızı eşofman', desc: 'Siyah şeritli', price: 400, look: { top: 'track', bottom: 'track', hat: null, glasses: false, topColor: 0xb3202a, accent: 0x15161a, bottomColor: 0x15161a, shoeColor: 0xf0f0ee } },
]);
export const DEFAULT_OUTFIT = 'kot';

/** Every shop POI in the world (name prefix or type); tolerant of a missing world / pois list. */
export function findShopPois(world) {
  const out = [];
  const list = world && Array.isArray(world.pois) ? world.pois : [];
  for (const p of list) {
    if (!p || typeof p.x !== 'number' || typeof p.z !== 'number') continue;
    for (const kind of Object.keys(SHOP_KINDS)) if (SHOP_KINDS[kind].match(p)) { out.push({ kind, poi: p }); break; }
  }
  return out;
}

/** Lira format: 12.500 ₺ */
export const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
