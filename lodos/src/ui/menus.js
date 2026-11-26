// Menus inside #menu-layer: main, pause, settings, how-to-play, map, mission list, mission-failed and in-page confirm
// dialogs. One navigation model for keyboard (arrows / WASD / Enter / Esc), gamepad (d-pad / stick / A / B), mouse and
// touch. While a menu is open the input context is 'menu'; pause and map opened during play pause the game.
// Contract: showMain, showPause, showSettings, showMap, showFailed({reason, onRetry, onQuit}), hide, isOpen.
// Beyond the contract: showHowTo(), showMissions(), confirm({title, text, confirmLabel, cancelLabel, danger, onConfirm,
// onCancel}), back() → bool (false when nothing was open), togglePause(), current (screen id | null), update(realDt),
// setScheme(s), dispose(), showAbout(), titleCam. Emits 'ui:menu' { open, screen } and, on "Ana Menüye Dön", 'ui:quitToMenu'.
// Title screen: while the main menu is the root in game mode 'menu', titleCam.js flies the camera around the bridge.
// Settings are tabbed (Grafik / Ses / Kontroller / Oynanış): Q / E, LB / RB or ← → on the tab strip switch tabs.
// Pause menu shows "İstatistikler" (body stats, skills, fighting styles: gameplay/fitness.js renderPanel) when game.fitness
// is a real system, and "Geliştirici" when game.devmenu is a real system (closes the pause menu, then devmenu.open()).
import { formatMoney } from '../core/util.js';
import { h, frag, num, str, sfx, setClass, ICONS } from './uiDom.js';
import { SETTINGS_TABS, SCHEMES, CONTROLS, TIPS, LEGEND, CREDITS, LICENSES } from './menuData.js';
import { logoSVG, COPYRIGHT, STUDIO_SVG, STUDIO_FULL } from './brand.js';
import { createTitleCam } from './titleCam.js';

const FS_KEY = '@fullscreen';
const REPEAT_FIRST = 0.36, REPEAT_NEXT = 0.13;

export function createMenus(game, layer, deps) {
  const host = h('div');
  host.style.cssText = 'position:absolute;inset:0;';
  layer.appendChild(host);

  const st = {
    stack: [],          // [{ id, opts }]
    el: null,           // current screen element
    modal: null,        // { el, onCancel }
    pausedByMenu: false,
    prevContext: null,
    scheme: 'keyboard',
    howtoTab: null,
    settingsTab: 'gfx',
    tabSwitch: null,    // current screen: (dir) => switch tab
    introDone: false,   // title screen entrance plays once
    refresh: null,      // settings screen: re-read values
    cleanup: null,      // current screen teardown
    afterMount: null,   // current screen hook, runs once the element is in the document
    lastBack: -1,
  };
  const pad = { primed: false, held: 0, dir: 0, a: false, b: false, lb: false, rb: false };
  const titleCam = createTitleCam(game, host);

  const flowReady = () => !!game.flow && !game.flow.isStub;
  const fsRoot = () => document.getElementById('game-root') || game.root;
  const fsSupported = () => { const r = fsRoot(); return !!(r && (r.requestFullscreen || r.webkitRequestFullscreen)); };
  const fsActive = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  // ------------------------------------------------------------------ open / close plumbing
  function setKb(on) { setClass(layer, 'lm-kb', on); }

  function onOpenFirst() {
    const input = game.input;
    st.prevContext = input && typeof input.context === 'string' && input.context !== 'menu' ? input.context : null;
    try { if (input && typeof input.setContext === 'function') input.setContext('menu'); } catch (e) { /* optional */ }
    setKb(st.scheme !== 'touch');
    pad.primed = false;
  }

  function open(id, opts, asRoot) {
    const wasOpen = st.stack.length > 0;
    if (asRoot) st.stack.length = 0;
    st.stack.push({ id, opts: opts || null });
    if (!wasOpen) onOpenFirst();
    if (asRoot && (id === 'pause' || id === 'map') && game.mode === 'play' && !game.paused) { st.pausedByMenu = true; game.setPaused(true); }
    render();
    game.events.emit('ui:menu', { open: true, screen: id });
  }

  function closeModal() {
    if (!st.modal) return;
    st.modal.el.remove();
    st.modal = null;
  }

  function teardownScreen() {
    closeModal();
    if (st.cleanup) { try { st.cleanup(); } catch (e) { /* screen teardown must never break navigation */ } st.cleanup = null; }
    st.refresh = null;
    st.tabSwitch = null;
    if (st.el) { st.el.remove(); st.el = null; }
  }

  function hide() {
    if (!st.stack.length) return;
    teardownScreen();
    st.stack.length = 0;
    if (st.pausedByMenu) { st.pausedByMenu = false; game.setPaused(false); }
    const input = game.input;
    const ctx = st.prevContext || (game.mode === 'cutscene' ? 'cutscene' : (game.player && game.player.inVehicle === true ? 'vehicle' : 'foot'));
    try { if (input && typeof input.setContext === 'function') input.setContext(ctx); } catch (e) { /* optional */ }
    st.prevContext = null;
    if (document.activeElement && layer.contains(document.activeElement)) document.activeElement.blur();
    game.events.emit('ui:menu', { open: false, screen: null });
  }

  /** One step back: close the dialog, pop the sub-screen, or leave the menu. Returns false when nothing was open. */
  function back(silent) {
    if (!st.stack.length) return false;
    st.lastBack = game.time.realElapsed;
    if (st.modal) { const m = st.modal; closeModal(); if (!silent) sfx(game, 'ui_back'); if (m.onCancel) m.onCancel(); focusFirst(m.returnFocus); return true; }
    const top = st.stack[st.stack.length - 1];
    if (st.stack.length > 1) { st.stack.pop(); if (!silent) sfx(game, 'ui_back'); render(top.id); return true; }
    if (top.id === 'main' || top.id === 'failed') return true; // roots without an exit
    if (!silent) sfx(game, 'ui_back');
    hide();
    return true;
  }

  function togglePause() {
    const now = game.time.realElapsed;
    if (st.lastBack >= 0 && now - st.lastBack < 0.25) return; // the same key press already closed a screen
    if (st.stack.length) { back(); return; }
    if (game.mode === 'play') { st.lastBack = now; showPause(); }
  }

  // ------------------------------------------------------------------ focus / navigation
  function navRoot() { return st.modal ? st.modal.el : st.el; }
  function navItems() {
    const root = navRoot();
    if (!root) return [];
    const all = root.querySelectorAll('[data-nav]');
    const out = [];
    for (let i = 0; i < all.length; i++) if (all[i].offsetParent !== null && !all[i].disabled) out.push(all[i]);
    return out;
  }
  function focusEl(el) {
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function focusFirst(prefer) {
    const items = navItems();
    if (!items.length) return;
    const pick = (prefer && items.includes(prefer) && prefer) || items.find((e) => e.hasAttribute('data-autofocus')) || items.find((e) => !e.classList.contains('lm-back')) || items[0];
    focusEl(pick);
  }
  function move(dir) {
    const items = navItems();
    if (!items.length) return;
    setKb(true);
    const cur = document.activeElement;
    if (cur && typeof cur._scroll === 'function' && cur._scroll(dir)) return;
    const i = items.indexOf(cur);
    const next = i < 0 ? (dir > 0 ? 0 : items.length - 1) : (i + dir + items.length) % items.length;
    if (items[next] !== document.activeElement) sfx(game, 'ui_hover', 0.6);
    focusEl(items[next]);
  }
  function adjust(dir) {
    const el = document.activeElement;
    if (!el || !navRoot() || !navRoot().contains(el)) return false;
    setKb(true);
    if (typeof el._adjust === 'function') { el._adjust(dir); return true; }
    // dialogs / button rows: left-right moves between siblings
    if (el.parentElement && el.parentElement.classList.contains('lm-actions')) { move(dir); return true; }
    return false;
  }
  function activate() {
    const items = navItems();
    let el = document.activeElement;
    if (!el || !items.includes(el)) { el = items[0]; if (el) focusEl(el); setKb(true); return; }
    setKb(true);
    el.click();
  }

  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (!st.stack.length) {
      // Esc during play opens the pause menu (the input action 'pause' takes the same path; togglePause debounces)
      if (e.code === 'Escape' && !e.repeat && game.mode === 'play') togglePause();
      return;
    }
    let used = true;
    switch (e.code) {
      case 'ArrowDown': case 'KeyS': move(1); break;
      case 'ArrowUp': case 'KeyW': move(-1); break;
      case 'ArrowLeft': case 'KeyA': if (!adjust(-1)) used = false; break;
      case 'ArrowRight': case 'KeyD': if (!adjust(1)) used = false; break;
      case 'Enter': case 'NumpadEnter': case 'Space': if (!e.repeat) activate(); break;
      case 'Escape': case 'Backspace': if (!e.repeat) back(); break;
      case 'KeyQ': case 'KeyE': case 'PageUp': case 'PageDown':
        if (st.tabSwitch && !st.modal && !e.repeat) st.tabSwitch(e.code === 'KeyQ' || e.code === 'PageUp' ? -1 : 1); else used = false;
        break;
      case 'Tab': setKb(true); used = false; break;
      default: used = false;
    }
    if (used) e.preventDefault();
  }
  const onKeyUp = (e) => { if (st.stack.length && (e.code === 'Space' || e.code === 'Enter')) e.preventDefault(); };
  const onPointer = () => { if (st.stack.length) setKb(false); };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  layer.addEventListener('pointerdown', onPointer, true);
  // keep taps on the menu from reaching the canvas / touch layer underneath
  const swallow = (e) => { if (st.stack.length) e.stopPropagation(); };
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click', 'wheel']) host.addEventListener(type, swallow);

  function pollPad(realDt) {
    let gp = null;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : null;
      if (pads) for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { gp = pads[i]; break; }
    } catch (e) { gp = null; }
    if (!gp) { pad.primed = false; return; }
    const b = gp.buttons, ax = gp.axes;
    const down = (i) => !!(b[i] && b[i].pressed);
    const y = down(13) ? 1 : down(12) ? -1 : Math.abs(num(ax[1], 0)) > 0.55 ? Math.sign(ax[1]) : 0;
    const x = down(15) ? 1 : down(14) ? -1 : Math.abs(num(ax[0], 0)) > 0.6 ? Math.sign(ax[0]) : 0;
    const dir = y !== 0 ? y : x !== 0 ? x * 2 : 0;
    const a = down(0), bb = down(1);
    if (!pad.primed) { pad.primed = true; pad.dir = dir; pad.held = -REPEAT_FIRST; pad.a = a; pad.b = bb; pad.lb = down(4); pad.rb = down(5); return; }
    if (dir !== pad.dir) { pad.dir = dir; pad.held = 0; if (dir) step(dir); }
    else if (dir) {
      pad.held += realDt;
      if (pad.held >= REPEAT_FIRST) { pad.held -= REPEAT_NEXT; step(dir); }
    }
    if (a && !pad.a) activate();
    if (bb && !pad.b) back();
    const lb = down(4), rb = down(5);
    if (st.tabSwitch && !st.modal) { if (lb && !pad.lb) st.tabSwitch(-1); if (rb && !pad.rb) st.tabSwitch(1); }
    pad.a = a; pad.b = bb; pad.lb = lb; pad.rb = rb;
  }
  function step(dir) { if (dir === 1 || dir === -1) move(dir); else adjust(dir / 2); }

  // ------------------------------------------------------------------ building blocks
  function button(label, cls, onClick, icon) {
    const b = h('button', 'lm-btn' + (cls ? ' ' + cls : ''));
    b.type = 'button';
    b.setAttribute('data-nav', '');
    if (icon) b.innerHTML = `<i>${ICONS[icon]}</i>`;
    b.appendChild(h('span', null, label));
    b.addEventListener('click', () => { sfx(game, cls === 'lm-back' ? 'ui_back' : 'ui_click'); onClick(); });
    return b;
  }

  function hintsEl(withAdjust, withTabs) {
    const el = h('div', 'lm-hints');
    const pairs = st.scheme === 'gamepad'
      ? [withTabs ? ['LB RB', 'Sekme'] : null, ['D-pad', 'Seç'], withAdjust ? ['← →', 'Değiştir'] : null, ['A', 'Onayla'], ['B', 'Geri']]
      : [withTabs ? ['Q E', 'Sekme'] : null, ['↑ ↓', 'Seç'], withAdjust ? ['← →', 'Değiştir'] : null, ['Enter', 'Onayla'], ['Esc', 'Geri']];
    for (const p of pairs) if (p) { const s = h('span'); s.appendChild(h('kbd', null, p[0])); s.appendChild(document.createTextNode(p[1])); el.appendChild(s); }
    return el;
  }

  function list(col, items) {
    const nav = h('nav', 'lm-list');
    let n = 0;
    for (const it of items) {
      if (!it) continue;
      const b = h('button', 'lm-item' + (it[2] ? ' ' + it[2] : ''));
      b.type = 'button';
      b.setAttribute('data-nav', '');
      b.style.setProperty('--i', String(n++));
      b.appendChild(h('span', null, it[0]));
      b.addEventListener('click', () => { sfx(game, 'ui_click'); it[1](); });
      b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== b) { sfx(game, 'ui_hover', 0.5); focusEl(b); } });
      nav.appendChild(b);
    }
    col.appendChild(nav);
    return nav;
  }

  function panel(title, opts, build) {
    const o = opts || {};
    const parent = st.stack.length > 1 ? st.stack[0].id : null;
    const scr = h('div', 'lm-screen lm-sub' + (parent === 'main' || game.mode === 'menu' ? ' lm-main' : ''));
    scr.appendChild(h('div', 'lm-scrim'));
    const p = h('div', 'lm-panel' + (o.wide ? ' wide' : ''));
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-label', title);
    const head = h('div', 'lm-head');
    head.appendChild(button('Geri', 'lm-back', () => back(true), 'back'));
    head.appendChild(h('h2', null, title));
    const body = h('div', 'lm-body' + (o.bodyClass ? ' ' + o.bodyClass : ''));
    p.append(head, body);
    build(body, head);
    p.appendChild(hintsEl(!!o.adjust, !!o.tabs));
    scr.appendChild(p);
    return scr;
  }

  // ------------------------------------------------------------------ widgets (settings rows)
  function readSetting(key, def) {
    if (key === FS_KEY) return fsActive();
    const v = game.settings[key];
    return v === undefined && def && def.def !== undefined ? def.def : v;
  }
  function writeSetting(key, value) {
    if (key === FS_KEY) {
      try {
        if (value) { const r = fsRoot(); const p = (r.requestFullscreen || r.webkitRequestFullscreen).call(r); if (p && p.catch) p.catch(() => {}); }
        else { const p = (document.exitFullscreen || document.webkitExitFullscreen).call(document); if (p && p.catch) p.catch(() => {}); }
      } catch (e) { /* fullscreen is best-effort */ }
      return;
    }
    game.setSetting(key, value);
  }

  function settingRow(def, syncers) {
    const row = h('div', 'lm-row');
    row.tabIndex = 0;
    row.setAttribute('data-nav', '');
    row.setAttribute('aria-label', def.label);
    const l = h('div', 'lm-row-l');
    l.appendChild(h('b', null, def.label));
    if (def.hint) l.appendChild(h('small', null, def.hint));
    const c = h('div', 'lm-row-c');
    row.append(l, c);

    if (def.type === 'toggle') {
      row.setAttribute('role', 'switch');
      const state = h('span', 'lm-state');
      c.append(state, h('span', 'lm-switch'));
      const sync = () => { const v = !!readSetting(def.key, def); row.setAttribute('aria-checked', v ? 'true' : 'false'); state.textContent = v ? 'Açık' : 'Kapalı'; };
      const flip = () => { writeSetting(def.key, !readSetting(def.key, def)); sfx(game, 'ui_click'); sync(); };
      row.addEventListener('click', flip);
      row._adjust = (dir) => { if (!!readSetting(def.key, def) !== dir > 0) flip(); };
      syncers.push(sync); sync();
    } else if (def.type === 'seg') {
      row.setAttribute('role', 'radiogroup');
      row.style.cursor = 'default';
      const seg = h('div', 'lm-seg');
      const btns = def.options.map(([value, label]) => {
        const b = h('button', null, label);
        b.type = 'button'; b.tabIndex = -1; b.setAttribute('role', 'radio');
        b.addEventListener('click', (e) => { e.stopPropagation(); writeSetting(def.key, value); sfx(game, 'ui_click'); sync(); focusEl(row); });
        seg.appendChild(b);
        return b;
      });
      c.appendChild(seg);
      const index = () => Math.max(0, def.options.findIndex((o) => o[0] === readSetting(def.key, def)));
      const sync = () => { const i = index(); btns.forEach((b, k) => b.setAttribute('aria-checked', k === i ? 'true' : 'false')); };
      row._adjust = (dir) => {
        const i = index(), n = Math.max(0, Math.min(def.options.length - 1, i + dir));
        if (n !== i) { writeSetting(def.key, def.options[n][0]); sfx(game, 'ui_click'); sync(); }
      };
      row.addEventListener('click', () => { const i = index(); writeSetting(def.key, def.options[(i + 1) % def.options.length][0]); sfx(game, 'ui_click'); sync(); });
      syncers.push(sync); sync();
    } else {
      row.setAttribute('role', 'slider');
      row.style.cursor = 'default';
      const state = h('span', 'lm-state');
      const sl = h('div', 'lm-slider'), fill = h('div', 'lm-slider-fill'), knob = h('div', 'lm-slider-knob');
      sl.append(fill, knob);
      c.append(state, sl);
      const span = def.max - def.min;
      const snap = (v) => Math.max(def.min, Math.min(def.max, Math.round(Math.round((v - def.min) / def.step) * def.step * 1000 + def.min * 1000) / 1000));
      const sync = () => {
        const v = num(readSetting(def.key, def), def.min), k = Math.max(0, Math.min(1, (v - def.min) / span));
        fill.style.width = (k * 100).toFixed(1) + '%'; knob.style.left = (k * 100).toFixed(1) + '%';
        state.textContent = def.format === 'percent' ? `%${Math.round(v * 100)}` : `${v.toFixed(1)}×`;
        row.setAttribute('aria-valuenow', String(v)); row.setAttribute('aria-valuemin', String(def.min)); row.setAttribute('aria-valuemax', String(def.max));
      };
      const set = (v, sound) => { const n = snap(v); if (n !== readSetting(def.key, def)) { writeSetting(def.key, n); if (sound) sfx(game, 'ui_hover', 0.7); sync(); } };
      row._adjust = (dir) => set(num(readSetting(def.key, def), def.min) + dir * def.step, true);
      let drag = false;
      const at = (e) => { const r = sl.getBoundingClientRect(); set(def.min + Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * span, false); };
      sl.addEventListener('pointerdown', (e) => { drag = true; try { sl.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ } at(e); focusEl(row); e.preventDefault(); });
      sl.addEventListener('pointermove', (e) => { if (drag) at(e); });
      const end = () => { if (drag) { drag = false; sfx(game, 'ui_click'); } };
      sl.addEventListener('pointerup', end); sl.addEventListener('pointercancel', end);
      syncers.push(sync); sync();
    }
    return row;
  }

  // ------------------------------------------------------------------ screens
  const SCREENS = {
    main() {
      const intro = !st.introDone;
      st.introDone = true;
      const scr = h('div', 'lm-screen lm-title' + (intro ? ' intro' : ''));
      scr.appendChild(h('div', 'lm-scrim'));
      const col = h('div', 'lm-col');
      scr.appendChild(col);
      const logo = h('div', 'lm-logo');
      logo.innerHTML = logoSVG('lg-title');
      col.appendChild(logo);
      const hasSave = flowReady() && game.flow.hasSave === true;
      list(col, [
        hasSave && ['Devam Et', () => { hide(); game.flow.continueGame(); }],
        ['Yeni Oyun', () => {
          const go = () => { hide(); if (flowReady()) game.flow.newGame(); else game.setMode('play'); };
          if (hasSave) confirm({ title: 'Yeni oyun', text: 'Mevcut kayıt silinecek ve hikâye baştan başlayacak. Emin misin?', confirmLabel: 'Baştan Başla', danger: true, onConfirm: go });
          else go();
        }],
        ['Ayarlar', () => open('settings')],
        ['Nasıl Oynanır', () => open('howto')],
        ['Hakkında', () => open('about')],
      ]);
      const foot = h('div', 'lm-foot');
      const credit = h('span', 'lm-credit');
      credit.appendChild(h('b', null, `Sürüm ${str(game.version, '1.0.0')}`));
      credit.appendChild(document.createTextNode(COPYRIGHT));
      foot.appendChild(credit);
      foot.appendChild(keysEl([['↑ ↓', 'Seç'], ['Enter', 'Onayla']], [['D-pad', 'Seç'], ['A', 'Onayla']]));
      scr.appendChild(foot);
      return scr;
    },

    pause() {
      const scr = h('div', 'lm-screen lm-pause');
      scr.appendChild(h('div', 'lm-scrim'));
      const col = h('div', 'lm-col');
      scr.appendChild(col);
      const head = h('div', 'lm-phead');
      head.appendChild(h('h2', 'lm-title', 'Duraklatıldı'));
      const where = whereLine();
      if (where) head.appendChild(h('div', 'lm-where', where));
      col.appendChild(head);
      const dev = game.devmenu && game.devmenu.isStub !== true && typeof game.devmenu.open === 'function';
      const fit = game.fitness && game.fitness.isStub !== true && typeof game.fitness.renderPanel === 'function';
      list(col, [
        ['Devam Et', () => hide()],
        ['Harita', () => open('map')],
        ['Görevler', () => open('missions')],
        fit && ['İstatistikler', () => open('stats')],
        ['Ayarlar', () => open('settings')],
        dev && ['Geliştirici', () => { hide(); try { game.setPaused(false); game.devmenu.open(); } catch (err) { console.error('[ui] devmenu failed', err); } }, 'dev'],
        ['Ana Menüye Dön', () => confirm({
          title: 'Ana menüye dön', text: 'Oyun kaydedilir, süren görev iptal olur.', confirmLabel: 'Ana Menü', danger: true, onConfirm: quitToMenu,
        }), 'quiet'],
      ]);
      const side = pauseSide();
      if (side) scr.appendChild(side);
      const foot = h('div', 'lm-foot');
      foot.appendChild(keysEl([['↑ ↓', 'Seç'], ['Esc', 'Devam et']], [['D-pad', 'Seç'], ['B', 'Devam et']]));
      scr.appendChild(foot);
      return scr;
    },

    settings() {
      let syncers = [];
      let bodyEl = null, tabsEl = null, btns = [];
      const tabIndex = () => Math.max(0, SETTINGS_TABS.findIndex((t) => t.id === st.settingsTab));
      const fill = () => {
        syncers = [];
        bodyEl.textContent = '';
        const tab = SETTINGS_TABS[tabIndex()];
        for (const def of tab.rows) {
          if (def.key === FS_KEY && !fsSupported()) continue;
          bodyEl.appendChild(settingRow(def, syncers));
        }
        bodyEl.scrollTop = 0;
        btns.forEach((b, i) => { b.setAttribute('aria-selected', i === tabIndex() ? 'true' : 'false'); });
      };
      const switchTab = (dir) => {
        const i = tabIndex(), n = (i + dir + SETTINGS_TABS.length) % SETTINGS_TABS.length;
        if (n === i) return;
        st.settingsTab = SETTINGS_TABS[n].id;
        sfx(game, 'ui_click');
        fill();
        bodyEl.classList.remove('swap'); void bodyEl.offsetWidth; bodyEl.classList.add('swap');
        focusEl(tabsEl);
        setKb(st.scheme !== 'touch');
      };
      const scr = panel('Ayarlar', { adjust: true, tabs: true }, (body, head) => {
        bodyEl = body;
        tabsEl = h('div', 'lm-tabs');
        tabsEl.tabIndex = 0;
        tabsEl.setAttribute('data-nav', '');
        tabsEl.setAttribute('data-autofocus', '');
        tabsEl.setAttribute('role', 'tablist');
        tabsEl.setAttribute('aria-label', 'Ayar grupları');
        btns = SETTINGS_TABS.map((t, i) => {
          const b = h('button');
          b.type = 'button'; b.tabIndex = -1; b.setAttribute('role', 'tab');
          b.innerHTML = `<i>${ICONS[t.icon] || ''}</i>`;
          b.appendChild(h('span', null, t.label));
          b.addEventListener('click', () => { if (i !== tabIndex()) switchTab(i - tabIndex()); });
          tabsEl.appendChild(b);
          return b;
        });
        tabsEl._adjust = (dir) => switchTab(dir);
        head.appendChild(tabsEl);
        fill();
      });
      st.tabSwitch = switchTab;
      st.refresh = () => { for (const s of syncers) s(); };
      const onFs = () => st.refresh && st.refresh();
      document.addEventListener('fullscreenchange', onFs);
      document.addEventListener('webkitfullscreenchange', onFs);
      st.cleanup = () => { document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs); };
      return scr;
    },

    about() {
      return panel('Hakkında', null, (body) => {
        const top = h('div', 'lm-about');
        const logo = h('div', 'lm-about-logo');
        logo.innerHTML = logoSVG('lg-about');
        top.appendChild(logo);
        top.appendChild(h('p', null, 'İstanbul\'da geçen açık dünya aksiyon oyunu. Boğaz\'ın iki yakası, gece vapurları ve lodos: şehir senin, hesabını da şehir sorar.'));
        body.appendChild(top);
        const table = (title, rows) => {
          body.appendChild(h('div', 'lm-group', title));
          const t = h('table', 'lm-sheet lm-credits');
          for (const [a, b] of rows) { const tr = h('tr'); tr.appendChild(h('td', null, a)); tr.appendChild(h('td', null, b)); t.appendChild(tr); }
          body.appendChild(t);
        };
        table('Ekip', CREDITS);
        table('Lisanslar', LICENSES);
        const studio = h('div', 'lm-studio');
        studio.innerHTML = STUDIO_SVG;
        studio.appendChild(h('span', null, `${STUDIO_FULL} · Sürüm ${str(game.version, '1.0.0')}`));
        body.appendChild(studio);
        // the sheet has no focus stops: up / down on the back button scroll it
        st.afterMount = () => {
          const b = st.el && st.el.querySelector('.lm-back');
          if (b) b._scroll = (dir) => {
            const max = body.scrollHeight - body.clientHeight;
            if (max <= 1 || (dir < 0 && body.scrollTop <= 0) || (dir > 0 && body.scrollTop >= max - 1)) return false;
            body.scrollTop = Math.max(0, Math.min(max, body.scrollTop + dir * Math.max(60, body.clientHeight * 0.45)));
            return true;
          };
        };
      });
    },

    howto() {
      if (!st.howtoTab) st.howtoTab = st.scheme;
      let bodyEl = null;
      const col = () => Math.max(0, SCHEMES.findIndex((s) => s[0] === st.howtoTab)) + 1;
      const fill = () => {
        bodyEl.textContent = '';
        const c = col();
        for (const g of CONTROLS) {
          bodyEl.appendChild(h('div', 'lm-group', g.group));
          const table = h('table', 'lm-sheet');
          for (const r of g.rows) {
            const tr = h('tr');
            tr.appendChild(h('td', null, r[0]));
            const td = h('td');
            if (c === 1) td.textContent = r[c];
            else for (const part of r[c].split(' ')) td.appendChild(part === '/' || part === 'ya' || part === 'da' ? document.createTextNode(part + ' ') : h('kbd', null, part));
            tr.appendChild(td);
            table.appendChild(tr);
          }
          bodyEl.appendChild(table);
        }
        bodyEl.appendChild(h('div', 'lm-group', 'İpuçları'));
        const ul = h('ul', 'lm-tips');
        for (const t of TIPS) ul.appendChild(h('li', null, t));
        bodyEl.appendChild(ul);
        bodyEl.scrollTop = 0;
      };
      return panel('Nasıl Oynanır', { adjust: true, tabs: true }, (body, head) => {
        bodyEl = body;
        st.tabSwitch = (d) => tabs._adjust(d);
        const tabs = h('div', 'lm-tabs');
        tabs.tabIndex = 0;
        tabs.setAttribute('data-nav', '');
        tabs.setAttribute('data-autofocus', '');
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', 'Kontrol şeması');
        tabs.style.outline = 'none';
        const btns = SCHEMES.map(([id, label]) => {
          const b = h('button', null, label);
          b.type = 'button'; b.tabIndex = -1; b.setAttribute('role', 'tab');
          b.addEventListener('click', () => { st.howtoTab = id; sfx(game, 'ui_click'); sync(); fill(); });
          tabs.appendChild(b);
          return b;
        });
        const sync = () => btns.forEach((b, i) => b.setAttribute('aria-checked', SCHEMES[i][0] === st.howtoTab ? 'true' : 'false'));
        tabs._adjust = (dir) => {
          const i = col() - 1, n = Math.max(0, Math.min(SCHEMES.length - 1, i + dir));
          if (n !== i) { st.howtoTab = SCHEMES[n][0]; sfx(game, 'ui_click'); sync(); fill(); }
        };
        head.appendChild(tabs);
        sync(); fill();
        // the sheet has no focus stops of its own: up / down on the tab strip scrolls it first
        tabs._scroll = (dir) => {
          const max = body.scrollHeight - body.clientHeight;
          if (max <= 1 || (dir < 0 && body.scrollTop <= 0) || (dir > 0 && body.scrollTop >= max - 1)) return false;
          body.scrollTop = Math.max(0, Math.min(max, body.scrollTop + dir * Math.max(60, body.clientHeight * 0.45)));
          return true;
        };
      });
    },

    map() {
      let mapHost = null;
      const scr = panel('Harita', { wide: true, bodyClass: 'lm-map-body' }, (body) => {
        mapHost = h('div', 'lm-map-host');
        mapHost.appendChild(h('div', 'lm-map-empty', 'Harita hazırlanıyor'));
        body.appendChild(mapHost);
        const legend = h('div', 'lm-legend');
        for (const [, label, color] of LEGEND) {
          const s = h('span');
          const dot = h('i'); dot.style.color = color;
          s.append(dot, document.createTextNode(label));
          legend.appendChild(s);
        }
        body.appendChild(legend);
      });
      const mm = deps.minimap();
      st.afterMount = () => { try { if (mm && typeof mm.openFullMap === 'function') mm.openFullMap(mapHost); } catch (err) { console.error('[ui] full map failed', err); } };
      st.cleanup = () => { try { if (mm && typeof mm.closeFullMap === 'function') mm.closeFullMap(); } catch (err) { /* optional API */ } };
      return scr;
    },

    // body stats + skills + fighting styles (gameplay/fitness.js builds the content)
    stats() {
      return panel('İstatistikler', { wide: true }, (body) => {
        const f = game.fitness;
        if (f && f.isStub !== true && typeof f.renderPanel === 'function') { try { f.renderPanel(body); } catch (err) { console.error('[ui] stats panel failed', err); } }
        else body.appendChild(h('div', 'lm-empty', 'İstatistik yok.'));
      });
    },

    missions() {
      return panel('Görevler', null, (body) => {
        const m = game.missions;
        const items = m && Array.isArray(m.list) ? m.list : [];
        const currentId = m && m.current && typeof m.current === 'object' ? m.current.id : null;
        if (!items.length) { body.appendChild(h('div', 'lm-empty', 'Henüz görev yok. Şehirde dolaş; telefonun çalınca haberin olur.')); return; }
        for (const it of items) {
          if (!it || typeof it !== 'object') continue;
          const state = it.done ? 'done' : it.unlocked ? 'open' : 'locked';
          const b = h('button', 'lm-mission ' + state);
          b.type = 'button';
          b.setAttribute('data-nav', '');
          b.innerHTML = `<i>${ICONS[state === 'done' ? 'check' : state === 'open' ? 'play' : 'lock']}</i>`;
          const t = h('div', 'lm-mission-t');
          if (it.giver && state !== 'locked') t.appendChild(h('em', null, str(it.giver, '')));
          t.appendChild(h('b', null, state === 'locked' ? 'Kilitli görev' : str(it.title, 'Görev')));
          t.appendChild(h('small', null, state === 'locked' ? 'Önceki görevleri tamamlayınca açılır.' : str(it.brief, '')));
          const r = h('div', 'lm-mission-r');
          if (num(it.reward, 0) > 0 && state !== 'locked') r.appendChild(h('b', null, formatMoney(it.reward)));
          r.appendChild(h('small', null, it.id === currentId ? 'Sürüyor' : state === 'done' ? 'Tekrar oyna' : state === 'open' ? 'Başlat' : 'Kilitli'));
          b.append(t, r);
          b.addEventListener('click', () => {
            if (state === 'locked') { sfx(game, 'ui_back'); return; }
            sfx(game, 'ui_click');
            const go = () => { hide(); try { game.missions.start(it.id); } catch (err) { console.error('[ui] mission start failed', err); } };
            if (m.active === true) {
              confirm({
                title: it.id === currentId ? 'Görevi yeniden başlat' : 'Görevi değiştir',
                text: 'Süren görev iptal edilecek ve ilerlemesi kaybolacak.', confirmLabel: 'Başlat', danger: true,
                onConfirm: () => { try { game.missions.abort(); } catch (err) { /* optional */ } go(); },
              });
            } else go();
          });
          body.appendChild(b);
        }
      });
    },

    failed(opts) {
      const o = opts || {};
      const scr = h('div', 'lm-screen lm-dialog-screen');
      scr.appendChild(h('div', 'lm-scrim'));
      const d = h('div', 'lm-dialog danger');
      d.setAttribute('role', 'alertdialog');
      d.appendChild(h('h3', null, 'Görev Başarısız'));
      d.appendChild(h('p', null, str(o.reason, '') || 'Bu sefer olmadı. Lodos dinince tekrar dene.'));
      const actions = h('div', 'lm-actions');
      actions.appendChild(button('Vazgeç', '', () => { hide(); if (typeof o.onQuit === 'function') o.onQuit(); }));
      const retry = button('Tekrar Dene', 'primary', () => {
        hide();
        if (typeof o.onRetry === 'function') o.onRetry();
        else { try { game.missions.retry(); } catch (err) { /* optional */ } }
      });
      retry.setAttribute('data-autofocus', '');
      actions.appendChild(retry);
      d.appendChild(actions);
      scr.appendChild(d);
      return scr;
    },
  };

  /** Footer key hints: kb pairs [[cap, label]...] for keyboard, pad pairs for gamepad; nothing on touch. */
  function keysEl(kb, padPairs) {
    const el = h('span', 'lm-keys');
    if (st.scheme === 'touch') return el;
    for (const p of (st.scheme === 'gamepad' ? padPairs : kb)) {
      const s = h('span');
      s.appendChild(h('kbd', null, p[0]));
      s.appendChild(document.createTextNode(p[p.length - 1]));
      el.appendChild(s);
    }
    return el;
  }

  /** Pause screen side card: the running mission + money (nothing when neither is known). */
  function pauseSide() {
    const m = game.missions, p = game.player;
    const cur = m && m.active === true && m.current && typeof m.current === 'object' ? str(m.current.title, '') : '';
    const money = p && typeof p.money === 'number' ? p.money : null;
    if (!cur && money === null) return null;
    const el = h('div', 'lm-side');
    if (cur) { const r = h('div', 'lm-side-row'); r.appendChild(h('small', null, 'Görev')); r.appendChild(h('b', null, cur)); el.appendChild(r); }
    if (money !== null) { const r = h('div', 'lm-side-row'); r.appendChild(h('small', null, 'Nakit')); r.appendChild(h('b', 'money', formatMoney(money))); el.appendChild(r); }
    const w = game.wanted, lvl = w && typeof w.level === 'number' ? Math.round(w.level) : 0;
    if (lvl > 0) { const r = h('div', 'lm-side-row'); r.appendChild(h('small', null, 'Aranma')); r.appendChild(h('b', 'wanted', '★'.repeat(Math.min(5, lvl)))); el.appendChild(r); }
    return el;
  }

  function whereLine() {
    let s = '';
    try {
      const p = game.player, w = game.world;
      if (p && p.position && typeof p.position === 'object' && w && typeof w.districtAt === 'function') {
        const d = w.districtAt(num(p.position.x, 0), num(p.position.z, 0));
        if (d && typeof d.name === 'string') s = d.name;
      }
      const tod = num(game.sky && game.sky.timeOfDay, -1);
      if (tod >= 0) {
        const mins = Math.floor(tod * 60) % 1440, hh = Math.floor(mins / 60), mm = mins % 60;
        s += (s ? '  ·  ' : '') + `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
      }
    } catch (e) { s = ''; }
    return s;
  }

  function quitToMenu() {
    try { if (game.missions && game.missions.active === true) game.missions.abort(); } catch (e) { /* optional */ }
    try { if (flowReady()) game.flow.saveGame(); } catch (e) { /* optional */ }
    hide();
    game.events.emit('ui:quitToMenu');
    if (flowReady() && typeof game.flow.toMainMenu === 'function') { game.flow.toMainMenu(); return; }
    game.setMode('menu');
    showMain();
  }

  function render(fromId) {
    teardownScreen();
    const top = st.stack[st.stack.length - 1];
    if (!top) return;
    st.afterMount = null;
    const el = SCREENS[top.id](top.opts);
    el.setAttribute('data-screen', top.id);
    st.el = el;
    host.appendChild(el);
    if (st.afterMount) { st.afterMount(); st.afterMount = null; }
    // returning from a sub-screen: put the focus back on the entry that opened it
    let prefer = null;
    if (fromId) {
      const label = { settings: 'Ayarlar', howto: 'Nasıl Oynanır', map: 'Harita', missions: 'Görevler', about: 'Hakkında' }[fromId];
      if (label) for (const it of el.querySelectorAll('.lm-item')) if (it.lastChild && it.lastChild.textContent === label) prefer = it;
    }
    focusFirst(prefer);
  }

  // ------------------------------------------------------------------ dialogs
  function confirm(opts) {
    const o = opts || {};
    if (!st.stack.length) open('blank', null, true);
    closeModal();
    const returnFocus = document.activeElement;
    const m = h('div', 'lm-modal');
    const d = h('div', 'lm-dialog' + (o.danger ? ' danger' : ''));
    d.setAttribute('role', 'alertdialog');
    d.appendChild(h('h3', null, str(o.title, 'Emin misin?')));
    if (o.text) d.appendChild(h('p', null, str(o.text, '')));
    const actions = h('div', 'lm-actions');
    const blank = st.stack[st.stack.length - 1].id === 'blank';
    const done = (fn) => { closeModal(); if (blank) hide(); else focusFirst(returnFocus); if (typeof fn === 'function') fn(); };
    const cancel = button(str(o.cancelLabel, 'Vazgeç'), '', () => done(o.onCancel));
    const ok = button(str(o.confirmLabel, 'Onayla'), o.danger ? 'danger' : 'primary', () => { sfx(game, 'ui_confirm'); done(o.onConfirm); });
    (o.danger ? cancel : ok).setAttribute('data-autofocus', '');
    actions.append(cancel, ok);
    d.appendChild(actions);
    m.appendChild(d);
    m.addEventListener('pointerdown', (e) => { if (e.target === m) back(); });
    (st.el || host).appendChild(m);
    st.modal = { el: m, onCancel: blank ? () => { hide(); if (typeof o.onCancel === 'function') o.onCancel(); } : o.onCancel, returnFocus };
    focusFirst();
  }
  SCREENS.blank = () => h('div', 'lm-screen');

  // ------------------------------------------------------------------ public
  function showMain() { st.howtoTab = null; open('main', null, true); }
  function showPause() { if (st.stack.length && st.stack[0].id === 'pause' && st.stack.length === 1) return; open('pause', null, true); }
  function showSettings() { open('settings', null, st.stack.length === 0); }
  function showHowTo() { open('howto', null, st.stack.length === 0); }
  function showMissions() { open('missions', null, st.stack.length === 0); }
  function showMap() { open('map', null, st.stack.length === 0); }
  function showAbout() { open('about', null, st.stack.length === 0); }
  function showFailed(opts) { open('failed', opts, true); sfx(game, 'mission_failed'); }

  function update(realDt) {
    if (st.stack.length) pollPad(realDt);
    // title reel: while the main menu is the root in mode 'menu'; keeps running through the fade-out after a menu choice
    const want = game.mode === 'menu' && (st.stack.length ? st.stack[0].id === 'main' : titleCam.active);
    titleCam.update(realDt, want);
  }

  function setScheme(s) {
    if (s === st.scheme) return;
    st.scheme = s;
    if (st.stack.length && !st.modal) { const a = document.activeElement; const idx = navItems().indexOf(a); render(); const items = navItems(); if (idx >= 0 && items[idx]) focusEl(items[idx]); }
  }

  const offSettings = game.events.on('settings:changed', () => { if (st.refresh) st.refresh(); });

  function dispose() {
    hide();
    offSettings();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    layer.removeEventListener('pointerdown', onPointer, true);
    titleCam.dispose();
    host.remove();
  }

  return {
    showMain, showPause, showSettings, showMap, showFailed, showHowTo, showMissions, showAbout, confirm, titleCam, hide, back, togglePause, update, setScheme, dispose,
    get isOpen() { return st.stack.length > 0; },
    get current() { return st.stack.length ? st.stack[st.stack.length - 1].id : null; },
  };
}
