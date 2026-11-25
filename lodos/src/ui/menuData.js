// Static tables behind the menus: settings rows, the control sheet (one table → touch / keyboard / gamepad columns),
// map legend, gameplay tips. Pure data, no DOM.

/** Settings rows. key = game.settings key ('@fullscreen' is the Fullscreen API pseudo-setting). */
export const SETTINGS = [
  { group: 'Görüntü' },
  { key: 'quality', label: 'Grafik kalitesi', type: 'seg', options: [['auto', 'Otomatik'], ['low', 'Düşük'], ['medium', 'Orta'], ['high', 'Yüksek'], ['ultra', 'Ultra']] },
  { key: 'adaptiveResolution', label: 'Uyarlanabilir çözünürlük', hint: 'Kare hızı düşünce çözünürlüğü kendiliğinden azaltır.', type: 'toggle' },
  { key: 'occlusion', label: 'Gizli nesneleri çizme', hint: 'Binaların arkasında kalanları çizmeyerek kare hızını artırır.', type: 'toggle' },
  { key: 'showFps', label: 'FPS göstergesi', type: 'toggle' },
  { key: '@fullscreen', label: 'Tam ekran', type: 'toggle' },
  { group: 'Ses' },
  { key: 'masterVolume', label: 'Ana ses', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
  { key: 'musicVolume', label: 'Müzik', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
  { key: 'sfxVolume', label: 'Efekt', type: 'slider', min: 0, max: 1, step: 0.05, format: 'percent' },
  { group: 'Kontroller' },
  { key: 'lookSensitivity', label: 'Bakış hassasiyeti', type: 'slider', min: 0.3, max: 2.5, step: 0.1, format: 'factor' },
  { key: 'invertY', label: 'Y eksenini ters çevir', type: 'toggle' },
  { key: 'steerMode', label: 'Direksiyon', hint: 'Dokunmatik ekranda aracı yönlendirme biçimi.', type: 'seg', options: [['joystick', 'Joystick'], ['buttons', 'Düğmeler']] },
  { key: 'autoAim', label: 'Otomatik nişan', type: 'toggle' },
  { key: 'vibration', label: 'Titreşim', type: 'toggle' },
  { group: 'Oyun' },
  { key: 'subtitles', label: 'Altyazılar', type: 'toggle' },
  { key: 'cameraShake', label: 'Kamera sarsıntısı', type: 'toggle' },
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
    ['Sahneyi geç', 'Altyazıya dokun', 'Enter', 'A'],
  ] },
];

export const TIPS = [
  'Sarı fener sütunları bir sonraki hedefi gösterir; radardaki rota seni oraya götürür.',
  'Fenerler kırmızı-mavi yanıp sönüyorsa polis peşinde. Gözden kaybol, ışıklar sönene kadar bekle.',
  'Boyahane hem aracı onarır hem de aranma seviyesini siler.',
  'El freniyle keskin dönüşlere gir; lodos estiğinde yollar ıslak ve kaygandır.',
  'Avrupa ile Anadolu yakasını tek bir yol bağlar: Çevre Yolu\'ndan Boğaz Köprüsü\'ne çık.',
  'Vurulursan en yakın hastanede, yakalanırsan Emniyet\'te gözünü açarsın. Hastane ve burgerci canını tazeler.',
];

/** Map legend: [blip type, label, CSS colour]. */
export const LEGEND = [
  ['objective', 'Hedef', 'var(--sun)'],
  ['mission', 'Görev', '#ffd98f'],
  ['enemy', 'Düşman', 'var(--coral)'],
  ['friend', 'Dost', 'var(--sea)'],
  ['police', 'Polis', 'var(--police)'],
  ['shop', 'Dükkân', '#eaf6f7'],
  ['safehouse', 'Güvenli ev', 'var(--money)'],
  ['vehicle', 'Araç', '#b9a6ff'],
  ['pickup', 'Eşya', '#f7a8d0'],
];
