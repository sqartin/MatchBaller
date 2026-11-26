// DOM for the developer menu (ui/devmenu.js): a right-hand side sheet in #ui-root (z-index 28) with a section chip bar
// and one scrollable body. Built once on the first open; one delegated click / input listener; the live readouts
// (fps, draw calls, triangles, clock) are refreshed twice a second while open, text only.
//   createDevMenuView(game, dev, { VEHICLE_DEFS, VEHICLE_IDS }) → { root, show(), hide(), sync(), tick(realDt), dispose() }
import { injectTheme, injectCSS } from './theme.js';
import { runPerfTest } from '../debug/perfTest.js';

const CSS = `
#dev-menu { position: absolute; inset: 0; z-index: 28; display: none; pointer-events: auto; font-family: var(--font-body); color: var(--text); }
#dev-menu.on { display: block; }
#dev-menu .dv-back { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(7, 8, 11, 0.0), rgba(7, 8, 11, 0.5)); }
#dev-menu .dv-sheet { position: absolute; top: 0; right: 0; bottom: 0; width: min(440px, 100%); display: flex; flex-direction: column;
  background: var(--panel); border-left: 2px solid var(--accent); box-shadow: var(--shadow);
  padding: calc(var(--safe-t) + 6px) calc(var(--safe-r) + 6px) 0 10px; }
#dev-menu .dv-head { display: flex; align-items: center; gap: 8px; padding: 4px 2px 6px; }
#dev-menu .dv-title { flex: 1; font: 700 20px/1 var(--font-display); letter-spacing: .1em; text-transform: uppercase; }
#dev-menu .dv-title small { color: var(--accent); font-size: 12px; letter-spacing: .14em; margin-left: .5em; }
#dev-menu .dv-x { width: 44px; height: 44px; border-radius: var(--radius); border: 1px solid rgba(236, 229, 216, 0.3); background: transparent; color: var(--text);
  font-size: 22px; line-height: 1; cursor: pointer; }
#dev-menu .dv-nav { display: flex; gap: 6px; overflow-x: auto; padding: 2px 0 8px; scrollbar-width: none; touch-action: pan-x; flex: none; }
#dev-menu .dv-nav::-webkit-scrollbar { display: none; }
#dev-menu .dv-nav button { flex: none; height: 32px; padding: 0 12px; border-radius: var(--radius); border: 1px solid var(--line); background: rgba(236, 229, 216, 0.04);
  color: var(--muted); font: 600 13px/1 var(--font-display); letter-spacing: .12em; text-transform: uppercase; cursor: pointer; }
#dev-menu .dv-body { flex: 1; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; touch-action: pan-y;
  padding: 0 4px calc(var(--safe-b) + 24px) 0; }
#dev-menu section { padding: 10px 0 6px; border-top: 1px solid var(--line); }
#dev-menu h3 { margin: 2px 0 8px; font: 600 14px/1 var(--font-display); letter-spacing: .18em; text-transform: uppercase; color: var(--accent); }
#dev-menu .dv-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 8px; align-items: center; }
#dev-menu .dv-lbl { width: 100%; color: var(--muted); font-size: 12px; letter-spacing: .04em; margin-top: 2px; }
#dev-menu .dv-b { min-height: 44px; padding: 6px 12px; border-radius: var(--radius); border: 1px solid var(--line); background: rgba(236, 229, 216, 0.05);
  color: var(--text); font: 600 14px/1.15 var(--font-body); cursor: pointer; text-align: left; }
#dev-menu .dv-b:active { background: var(--accent); color: var(--accent-ink); }
#dev-menu .dv-b.on { border-color: var(--accent); background: rgba(226, 166, 64, 0.16); color: #fff; }
#dev-menu .dv-b.sun { border-color: rgba(226, 166, 64, 0.6); color: var(--accent); }
#dev-menu .dv-b small { display: block; color: var(--muted); font-size: 11px; font-weight: 500; }
#dev-menu .dv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 6px; margin-bottom: 8px; }
#dev-menu .dv-t { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; min-height: 46px; padding: 6px 4px 6px 2px;
  background: none; border: 0; border-bottom: 1px solid var(--line); color: var(--text); font: 600 14px/1.2 var(--font-body); cursor: pointer; text-align: left; }
#dev-menu .dv-t i { flex: none; position: relative; width: 46px; height: 26px; border-radius: var(--radius); background: rgba(236, 229, 216, 0.1); border: 1px solid var(--line); transition: background .15s; }
#dev-menu .dv-t i::after { content: ''; position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 1px; background: var(--muted); transition: transform .15s, background .15s; }
#dev-menu .dv-t[aria-checked="true"] i { background: rgba(226, 166, 64, 0.3); border-color: var(--accent); }
#dev-menu .dv-t[aria-checked="true"] i::after { transform: translateX(20px); background: var(--accent); }
#dev-menu .dv-sl { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; }
#dev-menu .dv-sl span { min-width: 92px; font-size: 13px; color: var(--muted); }
#dev-menu .dv-sl b { min-width: 52px; text-align: right; font: 700 14px/1 var(--font-display); color: var(--text); font-variant-numeric: tabular-nums; }
#dev-menu input[type=range] { flex: 1; height: 32px; accent-color: var(--accent); touch-action: pan-x; }
#dev-menu .dv-q { width: 100%; min-height: 44px; padding: 0 12px; border-radius: var(--radius); border: 1px solid var(--line); background: rgba(0, 0, 0, 0.3);
  color: var(--text); font: 15px var(--font-body); margin-bottom: 8px; }
#dev-menu .dv-list { display: flex; flex-direction: column; gap: 4px; }
#dev-menu .dv-list .dv-b { width: 100%; }
#dev-menu .dv-stats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px 12px; font-size: 13px; color: var(--muted); margin-bottom: 8px; }
#dev-menu .dv-stats b { color: var(--text); font: 700 15px/1.2 var(--font-display); font-variant-numeric: tabular-nums; }
#dev-menu .dv-star { min-width: 46px; text-align: center; }
@media (prefers-reduced-motion: reduce) { #dev-menu .dv-t i, #dev-menu .dv-t i::after { transition: none; } }
`;

const SECTIONS = [
  ['silah', 'Silahlar'], ['oyuncu', 'Oyuncu'], ['polis', 'Polis'], ['arac', 'Araç'], ['dunya', 'Dünya'],
  ['isin', 'Işınlan'], ['gorev', 'Görevler'], ['perf', 'Performans'], ['kontrol', 'Kontroller'],
];
const WEATHER = [['clear', 'Açık'], ['cloudy', 'Bulutlu'], ['rain', 'Yağmur'], ['storm', 'Fırtına'], ['fog', 'Sis']];
const TIMES = [[6, 'Şafak 06:00'], [12, 'Öğle 12:00'], [18.5, 'Akşam 18:30'], [23, 'Gece 23:00']];
const QUALITY = [['auto', 'Otomatik'], ['potato', 'Çok düşük'], ['low', 'Düşük'], ['medium', 'Orta'], ['high', 'Yüksek'], ['ultra', 'Ultra']];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const hhmm = (h) => { h = ((num(h) % 24) + 24) % 24; const m = Math.floor((h % 1) * 60 + 1e-6); return String(Math.floor(h)).padStart(2, '0') + ':' + String(m).padStart(2, '0'); };
const fmtInt = (n) => Math.round(num(n)).toLocaleString('tr-TR');

export function createDevMenuView(game, dev, { VEHICLE_DEFS, VEHICLE_IDS }) {
  if (!game.uiRoot || typeof document === 'undefined') return null;
  injectTheme();
  injectCSS('lodos-devmenu', CSS);
  const C = dev.cheats;
  const setting = (k, d) => { const v = game.settings[k]; return v === undefined || v === null ? d : v; };

  const tog = (key, label, kind = 't') => `<button type="button" class="dv-t" role="switch" aria-checked="false" data-${kind}="${key}">${esc(label)}<i></i></button>`;
  const btn = (act, label, extra = '', cls = '') => `<button type="button" class="dv-b ${cls}" data-a="${act}" ${extra}>${label}</button>`;
  const seg = (key, opts) => opts.map(([v, l]) => `<button type="button" class="dv-b" data-seg="${key}" data-v="${esc(v)}">${esc(l)}</button>`).join('');
  const slider = (key, label, min, max, step) => `<label class="dv-sl"><span>${esc(label)}</span><input type="range" data-r="${key}" min="${min}" max="${max}" step="${step}"><b data-o="${key}"></b></label>`;

  const vehBtns = (pick) => VEHICLE_IDS.filter((id) => pick(VEHICLE_DEFS[id])).map((id) => btn('veh', `${esc(VEHICLE_DEFS[id].name)}<small>${esc(id)}</small>`, `data-v="${id}"`)).join('');
  const vehicles = vehBtns((d) => !d.kind), bikes = vehBtns((d) => d.kind === 'bike' && !d.pedal), cycles = vehBtns((d) => !!d.pedal), boats = vehBtns((d) => d.kind === 'boat');

  const html = `
<div class="dv-back" data-a="close"></div>
<div class="dv-sheet" role="dialog" aria-modal="true" aria-label="Geliştirici menüsü" lang="tr">
  <div class="dv-head"><div class="dv-title">Geliştirici<small>HİLELER</small></div><button type="button" class="dv-x" data-a="close" aria-label="Kapat">✕</button></div>
  <nav class="dv-nav">${SECTIONS.map(([id, l]) => `<button type="button" data-go="${id}">${l}</button>`).join('')}</nav>
  <div class="dv-body">
    <section data-sec="silah"><h3>Silahlar</h3>
      <div class="dv-row">${btn('weapons', 'Tüm silahlar', '', 'sun')}${btn('ammo', 'Tam mermi')}</div>
      ${tog('infiniteAmmo', 'Sınırsız mermi')}
    </section>
    <section data-sec="oyuncu"><h3>Oyuncu</h3>
      ${tog('god', 'Ölümsüzlük')}
      <div class="dv-row" style="margin-top:8px">${btn('heal', 'Can / zırh doldur')}${btn('money', '+10.000 ₺', 'data-v="10000"', 'sun')}${btn('money', '+1.000.000 ₺', 'data-v="1000000"', 'sun')}</div>
      ${tog('superSpeed', 'Süper hız')}${tog('superJump', 'Süper zıplama')}
      <div class="dv-lbl">Vücut ve beceriler</div>
      <div class="dv-row">${btn('fit', 'Hepsi maksimum<small>kas, dayanıklılık, beceriler</small>', 'data-v="max"', 'sun')}${btn('fit', 'Beceriler Usta', 'data-v="skills"')}${btn('fit', 'Sıfırla', 'data-v="reset"')}</div>
      <div class="dv-row">${btn('fit', 'Şişman', 'data-v="fat"')}${btn('fit', 'Kaslı', 'data-v="muscle"')}${btn('fit', 'Zayıf', 'data-v="thin"')}${btn('gym', 'Spor salonuna git', '', 'sun')}</div>
    </section>
    <section data-sec="polis"><h3>Polis</h3>
      <div class="dv-row">${btn('wanted', 'Yıldızları sil', 'data-v="0"')}${[1, 2, 3, 4, 5].map((n) => btn('wanted', '★'.repeat(n), `data-v="${n}"`, 'dv-star')).join('')}</div>
      ${tog('policeOff', 'Polisi kapat')}
    </section>
    <section data-sec="arac"><h3>Araç</h3>
      <div class="dv-lbl">Araç çağır (önüne gelir)</div>
      <div class="dv-grid">${vehicles}</div>
      <div class="dv-lbl">Motosiklet</div>
      <div class="dv-grid">${bikes}</div>
      <div class="dv-lbl">Bisiklet</div>
      <div class="dv-grid">${cycles}</div>
      <div class="dv-lbl">Deniz araçları (en yakın suya / iskeleye, binmiş olarak)</div>
      <div class="dv-grid">${boats}</div>
      <div class="dv-lbl">Uçak</div>
      <div class="dv-row">${btn('plane', 'Uçak (yerde)<small>Martı</small>', 'data-v="marti:ground"', 'sun')}${btn('plane', 'Uçak (havada)<small>Martı</small>', 'data-v="marti:air"', 'sun')}</div>
      <div class="dv-row">${btn('plane', 'Havalimanında<small>Martı · pist başı</small>', 'data-v="marti:airport"', 'sun')}${btn('plane', 'Havalimanında<small>Şimşek jet</small>', 'data-v="simsek:airport"', 'sun')}</div>
      <div class="dv-row">${btn('plane', 'Jet (yerde)<small>Şimşek</small>', 'data-v="simsek:ground"')}${btn('plane', 'Jet (havada)<small>Şimşek</small>', 'data-v="simsek:air"')}</div>
      <div class="dv-lbl">Ekipman (gear.js)</div>
      <div class="dv-row">${btn('gear', 'Paraşüt ver', 'data-v="chute"', 'sun')}${btn('gear', 'Jetpack<small>tak / çıkar</small>', 'data-v="jetpack"', 'sun')}</div>
      <div class="dv-row">${btn('gear', 'Serbest düşüş<small>600 m, paraşütle</small>', 'data-v="skydive"')}${btn('gear', 'Uçaktan atla<small>450 m, Martı</small>', 'data-v="plane"')}</div>
      <div class="dv-row">${btn('repair', 'Aracı onar')}</div>
      ${tog('vehicleInvincible', 'Yenilmez araç')}
    </section>
    <section data-sec="dunya"><h3>Dünya</h3>
      ${slider('time', 'Saat', 0, 23.75, 0.25)}
      <div class="dv-row">${TIMES.map(([h, l]) => btn('time', esc(l), `data-v="${h}"`)).join('')}</div>
      ${tog('timeFrozen', 'Zamanı dondur')}
      <div class="dv-lbl">Hava durumu</div>
      <div class="dv-row">${seg('weather', WEATHER)}</div>
      ${slider('traffic', 'Trafik', 0, 1, 0.05)}
      ${slider('peds', 'Yaya', 0, 2, 0.05)}
    </section>
    <section data-sec="isin"><h3>Işınlan</h3>
      <div class="dv-row">${btn('waypoint', 'Harita hedefine ışınlan', '', 'sun')}</div>
      <input class="dv-q" type="search" placeholder="Yer ara…" data-q="poi" aria-label="Yer ara">
      <div class="dv-list" data-list="poi"></div>
    </section>
    <section data-sec="gorev"><h3>Görevler</h3>
      <div class="dv-row">${btn('unlock', 'Tüm görevleri aç')}${btn('skipstep', 'Görevi geç')}${btn('finish', 'Görevi bitir', '', 'sun')}</div>
      <div class="dv-list" data-list="mission"></div>
    </section>
    <section data-sec="perf"><h3>Performans</h3>
      <div class="dv-stats"><div>FPS <b data-st="fps">–</b></div><div>Kare <b data-st="ms">–</b></div><div>Çizim çağrısı <b data-st="calls">–</b></div><div>Üçgen <b data-st="tris">–</b></div><div>Kalite <b data-st="q">–</b></div><div>Ölçek <b data-st="scale">–</b></div></div>
      <div class="dv-row">${btn('perftest', 'Performans testi<small>30 sn · sonucu ekranda gösterir</small>', '', 'sun')}</div>
      ${tog('showFps', 'FPS göstergesi', 's')}
      ${tog('culling', 'Örtme ayıklaması (culling)', 'c')}
      <div class="dv-lbl">Kalite önayarı</div>
      <div class="dv-row">${seg('quality', QUALITY)}</div>
    </section>
    <section data-sec="kontrol"><h3>Kontroller</h3>
      <div class="dv-lbl">Bakış</div><div class="dv-row">${seg('touchLook', [['drag', 'Sürükle'], ['joystick', 'Joystick']])}</div>
      <div class="dv-lbl">Sol çubuk</div><div class="dv-row">${seg('touchStick', [['floating', 'Serbest'], ['fixed', 'Sabit']])}</div>
      <div class="dv-lbl">Direksiyon</div><div class="dv-row">${seg('steerMode', [['joystick', 'Joystick'], ['buttons', 'Butonlar']])}</div>
      ${slider('lookSensitivity', 'Hassasiyet', 0.3, 2.5, 0.1)}
      ${slider('lookSensAim', 'Nişan çarpanı', 0.3, 1.5, 0.05)}
      ${slider('lookSensVehicle', 'Araç çarpanı', 0.3, 2, 0.05)}
      ${tog('lookSmoothing', 'Bakış yumuşatma', 's')}
      ${tog('invertY', 'Y eksenini ters çevir', 's')}
      ${tog('vibration', 'Titreşim', 's')}
    </section>
  </div>
</div>`;

  const root = document.createElement('div');
  root.id = 'dev-menu';
  root.innerHTML = html;
  game.uiRoot.appendChild(root);
  const body = root.querySelector('.dv-body');
  const q = (sel) => root.querySelector(sel);
  const all = (sel) => root.querySelectorAll(sel);
  const poiList = q('[data-list="poi"]'), missionList = q('[data-list="mission"]'), poiQuery = q('[data-q="poi"]');
  const stat = {}; for (const el of all('[data-st]')) stat[el.dataset.st] = el;
  const outs = {}; for (const el of all('[data-o]')) outs[el.dataset.o] = el;
  const ranges = {}; for (const el of all('[data-r]')) ranges[el.dataset.r] = el;
  let statT = 0, dragging = null;

  // ------------------------------------------------------------------ lists
  function buildPois() {
    const w = game.world;
    const pois = real(w) && Array.isArray(w.pois) ? w.pois : [];
    const rows = [];
    for (const p of pois) {
      if (!p || !p.name) continue;
      const label = p.label || p.name;
      const sub = [p.district, p.type].filter(Boolean).join(' · ');
      rows.push(`<button type="button" class="dv-b" data-a="poi" data-v="${esc(p.name)}" data-k="${esc((label + ' ' + sub + ' ' + p.name).toLocaleLowerCase('tr-TR'))}">${esc(label)}<small>${esc(sub)}</small></button>`);
    }
    poiList.innerHTML = rows.length ? rows.join('') : '<div class="dv-lbl">Yer listesi yok</div>';
  }
  function filterPois() {
    const s = poiQuery.value.trim().toLocaleLowerCase('tr-TR');
    for (const el of poiList.children) if (el.dataset.k !== undefined) el.style.display = !s || el.dataset.k.indexOf(s) >= 0 ? '' : 'none';
  }
  function buildMissions() {
    const m = game.missions;
    const list = real(m) && Array.isArray(m.list) ? m.list : [];
    const cur = real(m) && m.current ? m.current.id : null;
    missionList.innerHTML = list.length ? list.map((d) => {
      const st = d.id === cur ? 'oynanıyor' : d.done ? 'bitti' : d.unlocked ? 'açık' : 'kilitli';
      return `<button type="button" class="dv-b${d.id === cur ? ' on' : ''}" data-a="mission" data-v="${esc(d.id)}">${esc(d.title || d.id)}<small>${esc(st)} · başlat</small></button>`;
    }).join('') : '<div class="dv-lbl">Görev listesi yok</div>';
  }

  // ------------------------------------------------------------------ state → DOM
  function setOn(el, on) { if (el.getAttribute('aria-checked') !== String(on)) el.setAttribute('aria-checked', String(on)); }
  function sync() {
    for (const el of all('[data-t]')) setOn(el, !!dev.toggles[el.dataset.t]);
    for (const el of all('[data-s]')) setOn(el, setting(el.dataset.s, el.dataset.s === 'lookSmoothing') === true);
    const cul = game.culling;
    for (const el of all('[data-c]')) setOn(el, real(cul) ? cul.enabled !== false : false);
    const sky = game.sky;
    const segVal = {
      weather: real(sky) ? sky.weather : '', quality: game.settings.quality || 'auto',
      touchLook: setting('touchLook', 'drag'), touchStick: setting('touchStick', 'floating'), steerMode: setting('steerMode', 'joystick'),
    };
    for (const el of all('[data-seg]')) el.classList.toggle('on', segVal[el.dataset.seg] === el.dataset.v);
    const lvl = real(game.wanted) ? game.wanted.level : 0;
    for (const el of all('[data-a="wanted"]')) el.classList.toggle('on', +el.dataset.v === lvl && lvl > 0);
    setRange('time', real(sky) ? num(sky.timeOfDay, 12) : 12, hhmm);
    setRange('traffic', real(game.traffic) ? num(game.traffic.density, 1) : 0, (v) => Math.round(v * 100) + '%');
    setRange('peds', real(game.peds) ? num(game.peds.density, 1) : 0, (v) => Math.round(v * 100) + '%');
    setRange('lookSensitivity', num(+setting('lookSensitivity', 1), 1), (v) => v.toFixed(1) + '×');
    setRange('lookSensAim', num(+setting('lookSensAim', 0.75), 0.75), (v) => v.toFixed(2) + '×');
    setRange('lookSensVehicle', num(+setting('lookSensVehicle', 1), 1), (v) => v.toFixed(2) + '×');
  }
  const FMT = {};
  function setRange(key, v, fmt) {
    FMT[key] = fmt;
    const el = ranges[key];
    if (!el) return;
    if (dragging !== key) el.value = String(v);
    outs[key].textContent = fmt(+el.value);
  }

  // ------------------------------------------------------------------ events
  function onClick(e) {
    const t = e.target.closest('button, .dv-back');
    if (!t || !root.contains(t)) return;
    const d = t.dataset;
    try {
      if (d.go) { const s = q(`[data-sec="${d.go}"]`); if (s) body.scrollTop = s.offsetTop - body.offsetTop; return; }
      if (d.t) { const k = d.t, on = !dev.toggles[k]; const fn = { infiniteAmmo: C.setInfiniteAmmo, god: C.setGod, superSpeed: C.setSuperSpeed, superJump: C.setSuperJump, policeOff: C.setPoliceOff, vehicleInvincible: C.setVehicleInvincible, timeFrozen: C.setTimeFrozen }[k]; if (fn) fn(on); }
      else if (d.s) game.setSetting(d.s, !(setting(d.s, d.s === 'lookSmoothing') === true));
      else if (d.c) C.setCulling(!(real(game.culling) && game.culling.enabled !== false));
      else if (d.seg) {
        if (d.seg === 'weather') C.setWeather(d.v);
        else if (d.seg === 'quality') C.setQuality(d.v);
        else game.setSetting(d.seg, d.v);
      } else if (d.a) {
        const v = d.v;
        switch (d.a) {
          case 'close': dev.close(); return;
          case 'weapons': C.giveAllWeapons(); break;
          case 'ammo': C.fullAmmo(); break;
          case 'heal': C.heal(); break;
          case 'fit': if (typeof C.fitness === 'function') C.fitness(v); break;
          case 'gym': if (typeof C.teleportGym === 'function' && C.teleportGym()) dev.close(); return;
          case 'money': C.addMoney(+v); break;
          case 'wanted': C.setWanted(+v); break;
          case 'veh': C.spawnVehicle(v); break;
          case 'plane': { const [ty, wh] = String(v).split(':'); C.spawnAircraft(ty, wh); return; }
          case 'repair': C.repairVehicle(); break;
          case 'gear': if (game.gear && typeof game.gear.dev === 'function') game.gear.dev(v); if (v === 'skydive' || v === 'plane' || v === 'jetpack') { dev.close(); return; } break;
          case 'time': C.setTime(+v); break;
          case 'waypoint': if (C.teleportWaypoint()) dev.close(); return;
          case 'poi': if (C.teleportPoi(v)) dev.close(); return;
          case 'perftest': dev.close(); runPerfTest(game); return;
          case 'unlock': C.unlockAllMissions(); buildMissions(); break;
          case 'skipstep': C.skipMissionStep(); break;
          case 'finish': C.finishMission(); return;
          case 'mission': C.startMission(v); return;
          default: break;
        }
      }
      try { game.input.vibrate(8); } catch (err) { /* optional */ }
    } catch (err) { game._report('devmenu', 'click', err); }
    sync();
  }

  function onInput(e) {
    const el = e.target;
    if (el === poiQuery) { filterPois(); return; }
    const k = el.dataset && el.dataset.r;
    if (!k) return;
    const v = +el.value;
    dragging = k;
    try {
      if (k === 'time') C.setTime(v);
      else if (k === 'traffic') C.setTrafficDensity(v);
      else if (k === 'peds') C.setPedDensity(v);
      else game.setSetting(k, Math.round(v * 100) / 100);
    } catch (err) { game._report('devmenu', 'input', err); }
    if (FMT[k]) outs[k].textContent = FMT[k](v);
  }
  const endDrag = () => { dragging = null; };

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', endDrag);
  root.addEventListener('pointerup', endDrag);
  // keep the game's own handlers (touch layer, mouse look) out of the panel
  const stop = (e) => e.stopPropagation();
  root.addEventListener('wheel', stop, { passive: true });
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  buildPois();

  return {
    root,
    show() {
      buildMissions();
      sync();
      statT = 0;
      root.classList.add('on');
    },
    hide() { root.classList.remove('on'); if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur(); },
    sync,
    tick(realDt) {
      statT -= realDt;
      if (statT > 0) return;
      statT = 0.5;
      const s = game.stats || {};
      stat.fps.textContent = Math.round(num(s.fps));
      stat.ms.textContent = num(s.frameMs).toFixed(1) + ' ms';
      stat.calls.textContent = fmtInt(s.drawCalls);
      stat.tris.textContent = fmtInt(s.triangles);
      stat.q.textContent = (game.quality && game.quality.name) || '–';
      stat.scale.textContent = num(game.renderScale, 1).toFixed(2);
      if (dragging !== 'time' && real(game.sky)) setRange('time', num(game.sky.timeOfDay, 12), hhmm);
    },
    dispose() {
      root.remove();
      const st = document.getElementById('lodos-devmenu');
      if (st) st.remove();
    },
  };
}
