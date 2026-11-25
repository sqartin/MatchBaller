// Screen overlays inside #fx-layer: full-screen fade, cinematic letterbox, banners, and the boot/loading screen driver.
// Contract: fade(alpha, seconds) → Promise, letterbox(bool), banner(opts) → Promise, loading(progress|null, label?).
// Beyond the contract: update(realDt), fadeAlpha (getter), bannerActive (getter), dismissBanner(), dispose().
// A new banner replaces the one on screen (the replaced banner's promise resolves immediately).
import { formatMoney } from '../core/util.js';
import { h, frag, num, str, sfx } from './uiDom.js';

const BANNERS = {
  title: { head: null, kicker: null, sound: 'objective', seconds: 4.5 },
  passed: { head: 'Görev Tamamlandı', kicker: null, sound: 'mission_passed', seconds: 5 },
  failed: { head: 'Görev Başarısız', kicker: null, sound: 'mission_failed', seconds: 4.5 },
  wasted: { head: 'Işıklar Söndü', kicker: null, sound: 'wasted', seconds: 4.5 },
  busted: { head: 'Enselendin', kicker: null, sound: 'busted', seconds: 4.5 },
  info: { head: null, kicker: null, sound: 'ui_confirm', seconds: 4 },
};
const OUT_SEC = 0.5;

/** Loading-screen tips (rotated every few seconds while the city builds). */
const LOAD_TIPS = [
  'Lodos estiğinde Boğaz kabarır, yollar ıslanır. Virajlara yavaş gir, el freniyle çık.',
  'Aranma yıldızları yanıp sönüyorsa polis seni gözden kaybetti. Saklan, yıldızlar sönsün.',
  'Boyahane aracını onarır ve aranma seviyeni sıfırlar.',
  'Avrupa ile Anadolu yakasını tek yol bağlar: Çevre Yolu\'ndan Boğaz Köprüsü\'ne çık.',
  'Vurulursan en yakın hastanede, yakalanırsan Emniyet\'te gözünü açarsın. İkisi de cüzdanına dokunur.',
  'Hedefe kilitlenince karakterlerin üstünde can çubuğu görünür: kırmızı düşman, mavi polis, gri sivil.',
  'Haritada bir noktaya dokun ya da tıkla: işaret koyduğun yere giden rota radara düşer.',
];

/** Turkish labels for the boot bar (system names come from core while it initialises). */
const LOAD_LABELS = {
  input: 'Kontroller hazırlanıyor', audio: 'Ses ayarlanıyor', physics: 'Fizik kuruluyor', world: 'Şehir kuruluyor', sky: 'Gökyüzü boyanıyor',
  fx: 'Efektler hazırlanıyor', markers: 'İşaretler diziliyor', vehicles: 'Araçlar park ediliyor', characters: 'Sokaklar doluyor', combat: 'Cephane sayılıyor',
  pickups: 'Paketler saklanıyor', player: 'Deniz uyanıyor', aiDrivers: 'Sürücüler yola çıkıyor', traffic: 'Trafik akıyor', peds: 'Kalabalık toplanıyor',
  npcs: 'Tanıdık yüzler geliyor', wanted: 'Fenerler yanıyor', police: 'Devriyeler çıkıyor', missions: 'Görevler yazılıyor', activities: 'Dükkânlar açılıyor',
  cameraRig: 'Kamera kuruluyor', ui: 'Göstergeler ayarlanıyor', postfx: 'Işık dengeleniyor', flow: 'Lodos esiyor', debug: 'Son kontroller',
};

export function createOverlays(game, layer) {
  const fadeEl = h('div', 'lf-fade');
  const barT = h('div', 'lf-bar t'), barB = h('div', 'lf-bar b');
  const bannerEl = frag(`<div class="lf-banner" role="status" aria-live="polite">
    <div class="lf-in"><div class="lf-k"></div><div class="lf-h"></div><div class="lf-rule"></div><div class="lf-s"></div><div class="lf-r"></div></div>
  </div>`);
  // paint order: banner under the letterbox bars, fade above everything
  layer.append(bannerEl, barT, barB, fadeEl);
  const kEl = bannerEl.querySelector('.lf-k'), hEl = bannerEl.querySelector('.lf-h');
  const sEl = bannerEl.querySelector('.lf-s'), rEl = bannerEl.querySelector('.lf-r');

  // ------------------------------------------------------------------ fade
  const fd = { a: 0, from: 0, to: 0, t: 0, dur: 0, resolve: null, shown: false };
  function drawFade() {
    const show = fd.a > 0.001;
    if (show !== fd.shown) { fd.shown = show; fadeEl.style.display = show ? 'block' : 'none'; }
    if (show) fadeEl.style.opacity = fd.a.toFixed(3);
  }
  function fade(alpha, seconds) {
    const to = Math.max(0, Math.min(1, num(alpha, 0)));
    const dur = Math.max(0, num(seconds, 0));
    if (fd.resolve) { const r = fd.resolve; fd.resolve = null; r(); }
    fd.from = fd.a; fd.to = to; fd.t = 0; fd.dur = dur;
    if (dur <= 0 || Math.abs(to - fd.a) < 0.001) { fd.a = to; fd.dur = 0; drawFade(); return Promise.resolve(); }
    return new Promise((res) => { fd.resolve = res; });
  }

  // ------------------------------------------------------------------ letterbox
  let boxed = false;
  function letterbox(on) {
    on = !!on;
    if (on === boxed) return;
    boxed = on;
    if (on) layer.classList.add('letterbox'); else layer.classList.remove('letterbox');
  }

  // ------------------------------------------------------------------ banner
  const bn = { on: false, t: 0, out: false, resolve: null, reward: 0, rewardT: 0, rewardShown: -1 };
  function endBanner() {
    bn.on = false; bn.out = false;
    bannerEl.className = 'lf-banner';
    const r = bn.resolve; bn.resolve = null;
    if (r) r();
  }
  function banner(opts) {
    const o = opts || {};
    const kind = BANNERS[o.kind] ? o.kind : 'info';
    const def = BANNERS[kind];
    if (bn.on) endBanner();
    const title = str(o.title, ''), sub = str(o.subtitle, '');
    const fixed = def.head;
    // fixed headline kinds show the caller's title as a secondary line (unless it merely repeats the headline)
    const titleIsEcho = !!fixed && title.toLocaleLowerCase('tr') === fixed.toLocaleLowerCase('tr');
    hEl.textContent = fixed || title;
    kEl.textContent = fixed ? (titleIsEcho ? '' : title) : (kind === 'title' ? str(o.kicker, '') : '');
    sEl.textContent = sub;
    bn.reward = Math.max(0, num(o.reward, 0));
    bn.rewardT = 0; bn.rewardShown = -1;
    rEl.textContent = bn.reward > 0 ? '+' + formatMoney(0) : '';
    bannerEl.className = `lf-banner on ${kind}`;
    void bannerEl.offsetWidth;
    bn.on = true; bn.out = false;
    bn.t = num(o.seconds, 0) > 0 ? o.seconds : def.seconds;
    sfx(game, def.sound);
    return new Promise((res) => { bn.resolve = res; });
  }
  function dismissBanner() { if (bn.on && !bn.out) bn.t = 0; }

  // ------------------------------------------------------------------ loading (drives the shell's #boot-screen)
  // The shell plays the studio card for ~2.5 s while the bundle boots; the loading view must not vanish before it is seen
  // (except in the dev harness, where screenshots should not wait).
  const boot = document.getElementById('boot-screen');
  const bootFill = document.getElementById('boot-fill');
  const bootLabel = document.getElementById('boot-label');
  const bootPct = document.getElementById('boot-pct');
  const bootTip = document.getElementById('boot-tip');
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const minShowMs = typeof window.__shot === 'function' || reduced ? 0 : 3800;
  let bootTimer = 0, tipTimer = 0, tipIdx = 0, pctShown = -1;
  function nextTip() {
    if (!bootTip || boot.hidden) return;
    tipIdx = (tipIdx + 1) % LOAD_TIPS.length;
    bootTip.textContent = LOAD_TIPS[tipIdx];
    tipTimer = setTimeout(nextTip, 5200);
  }
  if (boot && bootTip && !boot.hidden) tipTimer = setTimeout(nextTip, 5200);
  function finishBoot() {
    boot.classList.add('done');
    clearTimeout(tipTimer);
    bootTimer = setTimeout(() => { boot.hidden = true; }, 950);
  }
  function loading(progress, label) {
    if (!boot) return;
    if (progress === null || progress === undefined) {
      if (boot.hidden || boot.classList.contains('done')) return;
      if (bootFill) bootFill.style.width = '100%';
      if (bootPct) bootPct.textContent = '100%';
      clearTimeout(bootTimer);
      const wait = minShowMs - (typeof performance !== 'undefined' ? performance.now() : minShowMs);
      if (wait > 0) bootTimer = setTimeout(finishBoot, wait); else finishBoot();
      return;
    }
    clearTimeout(bootTimer);
    if (boot.hidden || boot.classList.contains('done')) { boot.hidden = false; boot.classList.remove('done'); }
    const k = Math.max(0, Math.min(1, num(progress, 0)));
    if (bootFill) bootFill.style.width = (k * 100).toFixed(1) + '%';
    const pct = Math.round(k * 100);
    if (bootPct && pct !== pctShown) { pctShown = pct; bootPct.textContent = pct + '%'; }
    if (bootLabel && typeof label === 'string' && label) bootLabel.textContent = label;
  }

  const offs = [
    game.events.on('loading:progress', (e) => {
      if (game.ready) return;
      const raw = str(e && e.label, '');
      loading(num(e && e.progress, 0), LOAD_LABELS[raw] || (raw && raw.includes(' ') ? raw : ''));
    }),
    game.events.on('game:ready', () => loading(null)),
  ];

  // ------------------------------------------------------------------ frame
  function update(realDt) {
    if (fd.dur > 0) {
      fd.t += realDt;
      const k = Math.min(1, fd.t / fd.dur);
      fd.a = fd.from + (fd.to - fd.from) * k;
      drawFade();
      if (k >= 1) { fd.dur = 0; const r = fd.resolve; fd.resolve = null; if (r) r(); }
    }
    if (bn.on && !game.paused) {
      if (bn.reward > 0 && bn.rewardShown !== bn.reward) {
        bn.rewardT += realDt;
        const k = Math.max(0, Math.min(1, (bn.rewardT - 0.6) / 1.3));
        const v = Math.round(bn.reward * (1 - (1 - k) * (1 - k)));
        if (v !== bn.rewardShown) { bn.rewardShown = v; rEl.textContent = '+' + formatMoney(v); }
      }
      bn.t -= realDt;
      if (!bn.out && bn.t <= 0) { bn.out = true; bn.t = OUT_SEC; bannerEl.classList.add('out'); }
      else if (bn.out && bn.t <= 0) endBanner();
    }
  }

  function dispose() {
    for (const off of offs) off();
    clearTimeout(bootTimer); clearTimeout(tipTimer);
    if (fd.resolve) { const r = fd.resolve; fd.resolve = null; r(); }
    if (bn.on) endBanner();
    fadeEl.remove(); barT.remove(); barB.remove(); bannerEl.remove();
    layer.classList.remove('letterbox');
  }

  return {
    fade, letterbox, banner, loading, update, dismissBanner, dispose,
    get fadeAlpha() { return fd.a; },
    get bannerActive() { return bn.on; },
  };
}
