// Static tables behind the menus: settings tabs, about credits, the control sheet (one table → touch / keyboard / gamepad columns),
// map legend, gameplay tips. Pure data, no DOM.
import { QUALITY_ORDER, QUALITY_LABELS } from '../core/config.js';

/** Settings, one tab per topic. key = game.settings key ('@fullscreen' is the Fullscreen API pseudo-setting).
 *  UI-owned keys (not in core DEFAULT_SETTINGS; absent = default): healthBars (bool, default true), hudScale ('s'|'m'|'l', default 'm'). */
export const SETTINGS_TABS = [
  { id: 'gfx', label: 'Grafik', icon: 'display', rows: [
    { key: 'quality', label: 'Grafik kalitesi', type: 'seg', options: ['auto', ...QUALITY_ORDER].map((q) => [q, QUALITY_LABELS[q] || q]), hint: 'Otomatik: cihazına göre seçer, kare hızı düşerse kendiliğinden bir kademe iner.' },
    { key: 'viewDistance', label: 'Görüş mesafesi', hint: 'Bu mesafede tam sis başlar, ötesi hiç çizilmez. Kısa mesafe = daha yüksek FPS.', type: 'seg', options: [['auto', 'Otomatik'], ['30', '30 m'], ['60', '60 m'], ['100', '100 m'], ['150', '150 m'], ['250', '250 m'], ['400', '400 m'], ['700', '700 m']], def: 'auto' },
    { key: 'adaptiveResolution', label: 'Uyarlanabilir çözünürlük', hint: 'Kare hızı düşünce çözünürlüğü kendiliğinden azaltır.', type: 'toggle' },
    { key: 'occlusion', label: 'Gizli nesneleri çizme', hint: 'Binaların arkasında kalanları çizmeyerek kare hızını artırır.', type: 'toggle' },
    { key: 'showFps', label: 'FPS göstergesi', type: 'toggle' },
    { key: '@fullscreen', label: 'Tam ekran', type: 'toggle' },
  ] },
  { id: 'audio', label: 'Ses', icon: 'sound', rows: [
    { key: 'masterVolume', label: 'Ana ses', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
    { key: 'musicVolume', label: 'Müzik', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
    { key: 'radioVolume', label: 'Radyo sesi', hint: 'Araç radyosu (istasyonlar, sunucular, reklamlar).', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent', def: 0.8 },
    { key: 'sfxVolume', label: 'Efektler', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
    { key: 'audioQuality', label: 'Ses kalitesi', hint: 'Düşük: zayıf telefonlarda cızırtıyı önler. Değişiklik oyunu yeniden açınca tam uygulanır.', type: 'seg', options: [['auto', 'Otomatik'], ['low', 'Düşük'], ['high', 'Yüksek']], def: 'auto' },
  ] },
  { id: 'controls', label: 'Kontroller', icon: 'pad', rows: [
    { key: 'lookSensitivity', label: 'Bakış hassasiyeti', type: 'slider', min: 0.3, max: 2.5, step: 0.1, format: 'factor' },
    { key: 'lookSensAim', label: 'Nişan hassasiyeti', type: 'slider', min: 0.3, max: 1.5, step: 0.05, format: 'factor', def: 0.7 },
    { key: 'lookSensVehicle', label: 'Araç bakış hassasiyeti', type: 'slider', min: 0.3, max: 2, step: 0.1, format: 'factor', def: 1 },
    { key: 'lookSmoothing', label: 'Bakış yumuşatma', type: 'toggle', def: true },
    { key: 'invertY', label: 'Dikey ekseni ters çevir', type: 'toggle' },
    { key: 'invertX', label: 'Yatay bakışı ters çevir', hint: 'Sağa sürükleyince kamera ters yöne dönüyorsa değiştir.', type: 'toggle' },
    { key: 'touchLook', label: 'Dokunmatik bakış', hint: 'Ekranı sürükleyerek ya da sağ joystick ile etrafa bak.', type: 'seg', options: [['drag', 'Sürükle'], ['joystick', 'Joystick']], def: 'drag' },
    { key: 'touchStick', label: 'Sol çubuk', hint: 'Serbest: parmağını koyduğun yerde belirir. Sabit: hep aynı yerde durur.', type: 'seg', options: [['floating', 'Serbest'], ['fixed', 'Sabit']], def: 'floating' },
    { key: 'steerMode', label: 'Dokunmatik direksiyon', hint: 'Aracı joystick ya da sol / sağ düğmeleriyle yönlendir.', type: 'seg', options: [['joystick', 'Joystick'], ['buttons', 'Düğmeler']] },
    { key: 'autoAim', label: 'Otomatik nişan', type: 'toggle' },
    { key: 'vibration', label: 'Titreşim', type: 'toggle' },
  ] },
  { id: 'game', label: 'Oynanış', icon: 'flag', rows: [
    { key: 'subtitles', label: 'Altyazılar', type: 'toggle' },
    { key: 'healthBars', label: 'Can çubukları', hint: 'Yaralanan ya da hedef aldığın kişilerin üstünde can çubuğu göster.', type: 'toggle', def: true },
    { key: 'hudScale', label: 'Gösterge boyutu', type: 'seg', options: [['s', 'Küçük'], ['m', 'Normal'], ['l', 'Büyük']], def: 'm' },
    { key: 'cameraShake', label: 'Kamera sarsıntısı', type: 'toggle' },
  ] },
];

/** About screen: [role, name] credits (fictional studio) + licences of what the game is built on. */
export const CREDITS = [
  ['Yapım', 'Poyraz Oyun Stüdyosu'],
  ['Oyun ve şehir tasarımı', 'Poyraz ekibi'],
  ['Kod', 'Poyraz ekibi'],
  ['Müzik ve ses', 'Prosedürel, oyun içinde üretilir'],
  ['Radyo şarkıları', 'Kevin MacLeod (incompetech.com)'],
];
export const LICENSES = [
  ['Fotoğrafik dokular ve gökyüzü', 'Poly Haven, CC0'],
  ['Yazı tipleri', 'Barlow, Barlow Condensed — SIL OFL 1.1'],
  ['3B motor', 'three.js — MIT'],
  ['Fizik', 'cannon-es — MIT'],
  ['Radyo müzikleri', 'Kevin MacLeod (incompetech.com) — CC BY 4.0: Volatile Reaction, Rocket Power, Killers, Hard Boiled, Hitman, Digya, Cipher, Club Seamus, Tabuk, Cloud Dancer, Le Grand Chase, Hillbilly Swing, Sergio\'s Magic Dustbin'],
];

export const SCHEMES = [['touch', 'Dokunmatik'], ['keyboard', 'Klavye'], ['gamepad', 'Oyun kolu']];

/** Control sheet: [action, touch, keyboard, gamepad]. Keyboard / gamepad cells: space-separated key caps (\\u00a0 inside a multi-word cap). */
export const CONTROLS = [
  { group: 'Yaya', rows: [
    ['Yürü / koş', 'Sol joystick', 'W A S D', 'Sol\u00a0çubuk'],
    ['Etrafa bak', 'Ekranı sürükle', 'Fare', 'Sağ\u00a0çubuk'],
    ['Depar at', 'Koş düğmesi', 'Shift', 'LB'],
    ['Zıpla', 'Zıpla düğmesi', 'Boşluk', 'A'],
    ['Araca bin / konuş', 'Eylem düğmesi', 'F', 'Y'],
    ['Nişan al', 'Nişan düğmesi', 'Sağ\u00a0tık', 'LT'],
    ['Ateş et / yumruk', 'Ateş düğmesi', 'Sol\u00a0tık', 'RT'],
    ['Şarjör değiştir', 'Şarjör düğmesi', 'R', 'X'],
    ['Silah değiştir', 'Silah simgesi', 'Q / tekerlek', 'D-pad\u00a0sol / D-pad\u00a0sağ'],
  ] },
  { group: 'Araç', rows: [
    ['Gaz', 'Gaz pedalı', 'W', 'RT'],
    ['Fren / geri', 'Fren pedalı', 'S', 'LT'],
    ['Direksiyon', 'Sol joystick ya da ok düğmeleri', 'A D', 'Sol\u00a0çubuk'],
    ['El freni', 'El freni düğmesi', 'Boşluk', 'A'],
    ['Araçtan in', 'Eylem düğmesi', 'F', 'Y'],
    ['Korna', 'Korna düğmesi', 'H', 'L3'],
    ['Farlar', 'Far düğmesi', 'L', 'D-pad\u00a0aşağı'],
    ['Radyo', 'Radyo düğmesi', ', .', 'D-pad\u00a0sol / D-pad\u00a0sağ'],
    ['Kamera / geriye bak', 'Kamera düğmesi', 'C / B', 'D-pad\u00a0yukarı / R3'],
  ] },
  { group: 'Genel', rows: [
    ['Duraklat', 'Köşedeki düğme', 'Esc / P', 'Start'],
    ['Harita', 'Duraklat menüsünden', 'M', 'Select'],
    ['Menüde sekme değiştir', 'Sekmeye dokun', 'Q / E', 'LB / RB'],
    ['Sahneyi geç', 'Altyazıya dokun', 'Enter', 'A'],
  ] },
];

export const TIPS = [
  'Sarı fener sütunları bir sonraki hedefi gösterir; radardaki rota seni oraya götürür.',
  'Sağ üstte yıldız yanıyorsa polis peşinde. Gözden kaybol: yıldızlar yanıp sönerken arama sürüyor, sönene kadar saklan.',
  'Boyahane hem aracı onarır hem de aranma seviyesini siler.',
  'El freniyle keskin dönüşlere gir; lodos estiğinde yollar ıslak ve kaygandır.',
  'Avrupa ile Anadolu yakasını tek bir yol bağlar: Çevre Yolu\'ndan Boğaz Köprüsü\'ne çık.',
  'Vurulursan en yakın hastanede, yakalanırsan Emniyet\'te gözünü açarsın. Hastane ve burgerci canını tazeler.',
];

/** Map legend: [blip type, label, CSS colour]. */
export const LEGEND = [
  ['objective', 'Hedef', 'var(--accent)'],
  ['mission', 'Görev', '#f3d28a'],
  ['enemy', 'Düşman', 'var(--coral)'],
  ['friend', 'Dost', 'var(--health)'],
  ['police', 'Polis', 'var(--police)'],
  ['shop', 'Dükkân', 'var(--text)'],
  ['safehouse', 'Güvenli ev', 'var(--money)'],
  ['vehicle', 'Araç', '#b9a6ff'],
  ['pickup', 'Eşya', '#e79bbf'],
];
