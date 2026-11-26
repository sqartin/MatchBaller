// Tuning catalogue + site lists for gameplay/modShop.js (pure data). Prices in ₺.
//   MOD_CATS     ordered categories of the "Kaporta Ustası" menu: { id, name, key (mods field), options: [{ id, name, price,
//                value (what is stored in mods[key]), color? (hex swatch), desc? }], needs? ('paintMesh': procedural paint only) }
//   DEFAULT_MODS the stock state of every vehicle (mods objects only hold the differences)
//   TUNING_SITES / SPRAY_SITES  [{ id, name, side, hint: [x, z] }] — the nearest parking lot bay (else kerb slot) to the
//                hint is the drive-in bay; resolved at runtime from world.layout.parkingSpots.
//   SPRAY_COST   Hızlı Boya price (first visit free)

export const SPRAY_COST = 100;

export const PAINTS = [
  [0xd62828, 'Ateş Kırmızısı'], [0x0f1012, 'Gece Siyahı'], [0xf2f2ee, 'Kar Beyazı'], [0x1e4fa8, 'Boğaz Mavisi'], [0xf4b400, 'Taksi Sarısı'],
  [0x2e8b57, 'Çam Yeşili'], [0xff6a13, 'Turuncu'], [0x6a1b9a, 'Mor'], [0xb0b6bc, 'Gümüş'], [0x3a3f45, 'Antrasit'],
  [0x8b1a2b, 'Bordo'], [0x46c7e8, 'Turkuaz'], [0xff4fa3, 'Pembe'], [0xb8862e, 'Bronz'], [0x7cd13a, 'Limon Yeşili'], [0x14284a, 'Lacivert'],
];

const paintOpts = (price) => PAINTS.map(([c, n]) => ({ id: 'c' + c.toString(16).padStart(6, '0'), name: n, price, value: c, color: c }));

export const MOD_CATS = Object.freeze([
  { id: 'paint', name: 'Boya', key: 'color', options: paintOpts(150) },
  { id: 'paint2', name: 'İkinci renk', key: 'color2', desc: 'Spoyler, kaput, marşpiyel ve jant rengi', options: [{ id: 'none', name: 'Gövde rengi', price: 0, value: null }, ...paintOpts(120)] },
  { id: 'finish', name: 'Boya tipi', key: 'finish', needs: 'paintMesh', options: [
    { id: 'metal', name: 'Metalik', price: 0, value: null, desc: 'Fabrika çıkışı' },
    { id: 'matte', name: 'Mat', price: 400, value: 'matte', desc: 'Parlamayan saten yüzey' },
    { id: 'pearl', name: 'Sedef', price: 600, value: 'pearl', desc: 'Işıkta renk değiştiren cila' },
    { id: 'gloss', name: 'Parlak lake', price: 350, value: 'gloss', desc: 'Ayna gibi düz renk' },
  ] },
  { id: 'wheel', name: 'Jantlar', key: 'wheel', options: [
    { id: 'stock', name: 'Orijinal', price: 0, value: null },
    { id: 'yildiz', name: 'Yıldız', price: 700, value: 'yildiz', desc: '5 kollu spor jant' },
    { id: 'cok', name: 'Kafes', price: 900, value: 'cok', desc: '10 ince kol' },
    { id: 'derin', name: 'Derin Çanak', price: 1200, value: 'derin', desc: 'Krom dudak, geniş çanak' },
    { id: 'turbin', name: 'Türbin', price: 1000, value: 'turbin', desc: 'Kapalı yarış kapağı' },
    { id: 'tel', name: 'Tel Jant', price: 1500, value: 'tel', desc: 'Klasik çapraz teller' },
    { id: 'alti', name: 'Altılı', price: 850, value: 'alti', desc: '6 kalın kol' },
  ] },
  { id: 'spoiler', name: 'Spoyler', key: 'spoiler', options: [
    { id: 'none', name: 'Yok', price: 0, value: null },
    { id: 'lip', name: 'Bagaj dudağı', price: 400, value: 'lip' },
    { id: 'wing', name: 'Yarış kanadı', price: 900, value: 'wing' },
    { id: 'gt', name: 'GT kanat', price: 1300, value: 'gt' },
  ] },
  { id: 'scoop', name: 'Kaput', key: 'scoop', options: [
    { id: 'none', name: 'Düz', price: 0, value: null },
    { id: 'scoop', name: 'Hava girişi', price: 450, value: 'scoop' },
    { id: 'twin', name: 'Çift kanal', price: 650, value: 'twin' },
    { id: 'blower', name: 'Kompresör', price: 1100, value: 'blower', desc: 'Kaputtan fırlayan süper şarj' },
  ] },
  { id: 'skirt', name: 'Marşpiyel', key: 'skirt', options: [
    { id: 'none', name: 'Yok', price: 0, value: null },
    { id: 'sport', name: 'Spor', price: 500, value: 'sport' },
    { id: 'wide', name: 'Geniş kit', price: 800, value: 'wide', desc: 'Ön ve arka tampon altı dahil' },
  ] },
  { id: 'exhaust', name: 'Egzoz', key: 'exhaust', options: [
    { id: 'stock', name: 'Orijinal', price: 0, value: null },
    { id: 'twin', name: 'Çift uç', price: 300, value: 'twin' },
    { id: 'big', name: 'Kalın krom', price: 450, value: 'big' },
    { id: 'side', name: 'Yan çıkış', price: 650, value: 'side' },
  ] },
  { id: 'tint', name: 'Cam filmi', key: 'tint', options: [
    { id: 'none', name: 'Yok', price: 0, value: null },
    { id: 'light', name: 'Açık', price: 200, value: 1 },
    { id: 'dark', name: 'Koyu', price: 300, value: 2 },
    { id: 'limo', name: 'Limuzin', price: 450, value: 3 },
  ] },
  { id: 'neon', name: 'Neon', key: 'neon', options: [
    { id: 'none', name: 'Yok', price: 0, value: null },
    { id: 'blue', name: 'Mavi', price: 800, value: 0x2f7bff, color: 0x2f7bff },
    { id: 'red', name: 'Kırmızı', price: 800, value: 0xff2d3a, color: 0xff2d3a },
    { id: 'green', name: 'Yeşil', price: 800, value: 0x2dff6a, color: 0x2dff6a },
    { id: 'purple', name: 'Mor', price: 800, value: 0xb43dff, color: 0xb43dff },
    { id: 'orange', name: 'Turuncu', price: 800, value: 0xff8a1f, color: 0xff8a1f },
    { id: 'white', name: 'Beyaz', price: 800, value: 0xe9f2ff, color: 0xe9f2ff },
  ] },
  { id: 'nitro', name: 'Nitro', key: 'nitro', options: [
    { id: 'n2', name: '2 atım', price: 1000, value: 2, desc: 'N / NİTRO düğmesi' },
    { id: 'n5', name: '5 atım', price: 2200, value: 5 },
    { id: 'n10', name: '10 atım', price: 4000, value: 10 },
  ] },
  { id: 'hydro', name: 'Hidrolik', key: 'hydraulics', options: [
    { id: 'none', name: 'Yok', price: 0, value: null },
    { id: 'on', name: 'Hidrolik', price: 1500, value: true, desc: 'G / ZIPLA düğmesi; direksiyonla yana yatır' },
  ] },
  { id: 'bass', name: 'Bas', key: 'bass', options: [
    { id: 'none', name: 'Orijinal', price: 0, value: null },
    { id: 'on', name: 'Bas takviyesi', price: 900, value: true, desc: 'Radyonun sesiyle birlikte gürler' },
  ] },
  { id: 'lower', name: 'Süspansiyon', key: 'lower', options: [
    { id: 'none', name: 'Orijinal', price: 0, value: null },
    { id: 'l1', name: 'Alçak', price: 400, value: 1 },
    { id: 'l2', name: 'Yere basık', price: 700, value: 2 },
  ] },
  { id: 'engine', name: 'Motor', key: 'engine', options: [
    { id: 'none', name: 'Orijinal', price: 0, value: null },
    { id: 'e1', name: 'Kademe 1', price: 2000, value: 1, desc: '+%12 güç' },
    { id: 'e2', name: 'Kademe 2', price: 4500, value: 2, desc: '+%25 güç' },
    { id: 'e3', name: 'Kademe 3', price: 8000, value: 3, desc: '+%40 güç' },
  ] },
  { id: 'brakes', name: 'Fren', key: 'brakes', options: [
    { id: 'none', name: 'Orijinal', price: 0, value: null },
    { id: 'b1', name: 'Spor', price: 1200, value: 1, desc: '+%15 fren' },
    { id: 'b2', name: 'Yarış', price: 2500, value: 2, desc: '+%30 fren' },
  ] },
]);

export const ENGINE_GAIN = [1, 1.12, 1.25, 1.4];
export const BRAKE_GAIN = [1, 1.15, 1.3];
export const LOWER_M = [0, 0.045, 0.085];
export const NITRO_TIME = 3.2, NITRO_ACCEL = 8.5;

export const TUNING_SITES = Object.freeze([
  { id: 'tuning_hasanpasa', name: 'Kaporta Ustası · Hasanpaşa', side: 'anadolu', hint: [1131.25, 396.6] },
  { id: 'tuning_besiktas', name: 'Kaporta Ustası · Beşiktaş', side: 'avrupa', hint: [-605.4, -186.4] },
  { id: 'tuning_kagithane', name: 'Kaporta Ustası · Kağıthane', side: 'avrupa', hint: [-1942.6, -611.4] },
]);
export const SPRAY_SITES = Object.freeze([
  { id: 'spray_sisli', name: 'Hızlı Boya · Şişli', side: 'avrupa', hint: [-916.75, -163.4] },
  { id: 'spray_bakirkoy', name: 'Hızlı Boya · Bakırköy', side: 'avrupa', hint: [-1632.9, 521.6] },
  { id: 'spray_atasehir', name: 'Hızlı Boya · Ataşehir', side: 'anadolu', hint: [1648.25, 485.2] },
  { id: 'spray_umraniye', name: 'Hızlı Boya · Ümraniye', side: 'anadolu', hint: [1962.55, -262.4] },
]);

/** Stored mods: plain JSON object of the non-default fields. */
export function cleanMods(m) {
  const out = {};
  if (!m || typeof m !== 'object') return out;
  for (const c of MOD_CATS) {
    const v = m[c.key];
    if (v === null || v === undefined || v === false || v === 0) continue;
    if (c.options.some((o) => o.value === v)) out[c.key] = v;
    else if (c.key === 'nitro' && typeof v === 'number' && v > 0 && v <= 10) out.nitro = Math.round(v);
  }
  return out;
}
