// Property catalogue for gameplay/property.js (pure data, no state). San Andreas style "Mülk ve kayıt evleri".
//   PROPERTIES  [{ id, name, kind: 'home' | 'business', room (interior kind, homes), type (label), price, side
//                ('avrupa' | 'anadolu'), hint: [x, z] (the nearest kerb parking spot with a sidewalk on its right
//                side is the door; property.js resolves it at runtime from world.layout.parkingSpots), garages
//                (homes: kerb slots next to the door that store vehicles), income / cap (businesses: ₺ per game day,
//                uncollected income stops growing at cap), desc }]
//   HOME_KINDS  interior kinds for world/interiors.js (minimap "İÇERİDE" card): { title, brand, staff, talk }
//   Coordinates come from tools-less inspection of the deterministic layout (tests/harness/property_*.js prints them).

export const PROPERTIES = Object.freeze([
  // ---------------------------------------------------------------- homes (save points)
  { id: 'gecekondu_hasanpasa', name: 'Hasanpaşa Gecekondusu', kind: 'home', room: 'home_gecekondu', type: 'Gecekondu', price: 9500, side: 'anadolu', hint: [931.7, 354.4], garages: 1, desc: 'Tek göz oda, soba, bahçede tek araçlık yer.' },
  { id: 'daire_moda', name: 'Moda Dairesi', kind: 'home', room: 'home_flat', type: 'Daire', price: 48000, side: 'anadolu', hint: [519, 764.7], garages: 1, desc: 'Marinaya yürüme mesafesinde iki oda bir salon.' },
  { id: 'daire_besiktas', name: 'Beşiktaş Dairesi', kind: 'home', room: 'home_flat', type: 'Daire', price: 65000, side: 'avrupa', hint: [-635.6, -237.3], garages: 1, desc: 'Çarşının dibinde, balkonlu salon.' },
  { id: 'cati_levent', name: 'Levent Çatı Katı', kind: 'home', room: 'home_penthouse', type: 'Çatı katı', price: 220000, side: 'avrupa', hint: [-955.6, -654.9], garages: 3, desc: 'Plazaların tepesinde camdan salon, üç araçlık otopark.' },
  { id: 'yali_tarabya', name: 'Tarabya Yalısı', kind: 'home', room: 'home_yali', type: 'Yalı', price: 320000, side: 'avrupa', hint: [-439.1, -1719.09], garages: 2, desc: 'Boğaz\'a sıfır ahşap yalı, iki araçlık garaj.' },
  // ---------------------------------------------------------------- businesses (daily income)
  { id: 'cay_uskudar', name: 'Üsküdar Çay Ocağı', kind: 'business', type: 'Çay ocağı', price: 18000, side: 'anadolu', hint: [458.02, -387.6], income: 400, cap: 4000, desc: 'Günde 400 ₺ getirir.' },
  { id: 'doner_sisli', name: 'Şişli Dönercisi', kind: 'business', type: 'Dönerci', price: 35000, side: 'avrupa', hint: [-955.6, -237.3], income: 750, cap: 7500, desc: 'Günde 750 ₺ getirir.' },
  { id: 'galeri_atasehir', name: 'Ataşehir Oto Galeri', kind: 'business', type: 'Oto galeri', price: 90000, side: 'anadolu', hint: [1704.4, 533.7], income: 1800, cap: 18000, desc: 'Günde 1.800 ₺ getirir.' },
  { id: 'kulup_ortakoy', name: 'Ortaköy Gece Kulübü', kind: 'business', type: 'Gece kulübü', price: 160000, side: 'avrupa', hint: [-395.6, -337.5], income: 3000, cap: 30000, desc: 'Günde 3.000 ₺ getirir.' },
]);

export const HOME_KINDS = Object.freeze({
  home_gecekondu: { title: 'Gecekondu', brand: 'Evin', staff: '', talk: '' },
  home_flat: { title: 'Daire', brand: 'Evin', staff: '', talk: '' },
  home_penthouse: { title: 'Çatı Katı', brand: 'Evin', staff: '', talk: '' },
  home_yali: { title: 'Yalı', brand: 'Evin', staff: '', talk: '' },
});

export const WAKE_HOUR = 8;          // sleeping skips to this hour (next morning)
export const SAVE_KEY = 'property';
