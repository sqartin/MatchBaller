// Shop catalogue + shop-zone discovery for gameplay/activities.js (pure data and helpers, no state).
//   SHOP_KINDS        { gun, food, hospital, clothes } → { title, sub, color (hex), accent (css), blipLabel, match(poi) }
//   GUN_ITEMS         weapons, ammo packs per weapon, armor vest (prices balanced against mission rewards 250 … 20.000 ₺)
//   FOOD_ITEMS        burger shop menu: heal amount, price; EAT_COOLDOWN seconds between meals
//   HOSPITAL_ITEMS    paid full heal (+ a cheaper first aid)
//   OUTFITS           wardrobe: id, name, desc, price, look fields for characterModel.setOutfit (first = Deniz's own clothes)
//   findShopPois(world) → [{ kind, poi }]     every POI that is a shop: by name prefix (gun_shop, gun_shop_2, hospital,
//                     hospital_2, burger_shop_1.., clothing_store_1..) or by type; missing POIs are simply skipped.

export const EAT_COOLDOWN = 25;        // s of game time after a meal before the next one

const byName = (re, types) => (p) => !!p && ((typeof p.name === 'string' && re.test(p.name)) || (typeof p.type === 'string' && types.includes(p.type)));

export const SHOP_KINDS = Object.freeze({
  gun: { title: 'Silahçı', sub: 'Nişan Av Bayii', color: 0xffb23e, accent: 'var(--sun)', blipLabel: 'Silahçı', match: byName(/^gun_shop(_\d+)?$/, ['gun_shop', 'gunshop', 'weapons']) },
  food: { title: 'Burgerci', sub: 'Lodos Burger', color: 0xff8a3d, accent: '#ff8a3d', blipLabel: 'Burgerci', match: byName(/^burger_shop(_\d+)?$/, ['burger_shop', 'burger', 'food']) },
  hospital: { title: 'Hastane', sub: 'Acil Servis', color: 0xff5a5f, accent: 'var(--coral)', blipLabel: 'Hastane', match: byName(/^hospital(_\d+)?$/, ['hospital']) },
  clothes: { title: 'Kıyafetçi', sub: 'Kordon Butik', color: 0x9b7bff, accent: '#b39bff', blipLabel: 'Kıyafetçi', match: byName(/^clothing_store(_\d+)?$/, ['clothing_store', 'clothes', 'clothing']) },
});

export const GUN_ITEMS = Object.freeze([
  { id: 'pistol', kind: 'weapon', weapon: 'pistol', name: 'Kırlangıç 9', desc: 'Tabanca · 12 fişek şarjör', price: 450, ammo: 48 },
  { id: 'smg', kind: 'weapon', weapon: 'smg', name: 'Arı-45', desc: 'Hafif makineli · seri atış', price: 1400, ammo: 120 },
  { id: 'shotgun', kind: 'weapon', weapon: 'shotgun', name: 'Poyraz 12', desc: 'Pompalı · yakın mesafe', price: 1800, ammo: 24 },
  { id: 'rifle', kind: 'weapon', weapon: 'rifle', name: 'Bozdağ 7.62', desc: 'Piyade tüfeği · uzun menzil', price: 3200, ammo: 90 },
  { id: 'ammo_pistol', kind: 'ammo', weapon: 'pistol', name: '9 mm kutu', desc: '36 fişek · Kırlangıç 9', price: 90, ammo: 36 },
  { id: 'ammo_smg', kind: 'ammo', weapon: 'smg', name: '.45 kutu', desc: '90 fişek · Arı-45', price: 200, ammo: 90 },
  { id: 'ammo_shotgun', kind: 'ammo', weapon: 'shotgun', name: 'Saçma kutusu', desc: '16 fişek · Poyraz 12', price: 160, ammo: 16 },
  { id: 'ammo_rifle', kind: 'ammo', weapon: 'rifle', name: '7.62 kutu', desc: '60 fişek · Bozdağ 7.62', price: 320, ammo: 60 },
  { id: 'armor', kind: 'armor', name: 'Çelik yelek', desc: 'Zırh 100 · kurşunu emer', price: 600, amount: 100 },
]);

export const FOOD_ITEMS = Object.freeze([
  { id: 'ayran', kind: 'food', name: 'Köpüklü ayran', desc: '+10 sağlık · serinletir', price: 15, heal: 10 },
  { id: 'kofte', kind: 'food', name: 'Köfte ekmek', desc: '+25 sağlık', price: 40, heal: 25 },
  { id: 'burger', kind: 'food', name: 'Lodos Burger', desc: '+50 sağlık · patatesli', price: 85, heal: 50 },
  { id: 'menu', kind: 'food', name: 'Çifte Katlı Menü', desc: '+100 sağlık · ayran dahil', price: 160, heal: 100 },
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
  { id: 'kordon', name: 'Kordon gömleği', desc: 'Mercan gömlek, bej pantolon', price: 350, look: { top: 'long', bottom: 'pants', hat: null, glasses: true, topColor: 0xe0674f, bottomColor: 0xd6c9a8, shoeColor: 0x6b4a32 } },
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
