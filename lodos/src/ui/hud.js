// HUD: bridge-instrument overlay inside #hud-layer. Pulls live state every frame (player, wanted, combat, sky, radio)
// through stub-safe readers and touches the DOM only when a displayed value changes.
// Contract: setVisible, setObjective, setTimer, setCounter, showArea, showVehicle (+ notify / prompt used by ui.js).
// Beyond the contract: showRadio(name), update(realDt), setScheme(s), resize(), initMinimap(), minimap, bottom (stack
// element shared with dialogue.js), visible (getter), dispose(). setTimer counts down by itself between calls
// (game time), so callers may set it once or every frame.
// Touch: the bottom stack (subtitles, flashes, speedometer) is fitted into the free lane between the move stick and
// the right-hand button cluster, read from game.input.touch.layout (polled, change-detected).
import { formatMoney, formatTime } from '../core/util.js';
import { createMinimap } from './minimap.js';
import { h, frag, num, str, sfx, setClass, Txt, ICONS, WEAPON_ICONS, NOTE_ICONS, keyHint } from './uiDom.js';

const PIPS = 5;
const NOTES_MAX = 4, NOTES_MAX_TOUCH = 2;
const HEADINGS = ['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB'];
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);

function ticks() {
  let s = '';
  for (const p of [27, 50, 73]) {
    s += `<path class="tick" d="M5.5 ${p}h3.4"/><path class="tick" d="M94.5 ${p}h-3.4"/>`;
    if (p !== 50) s += `<path class="tick" d="M${p} 5.5v3.4"/><path class="tick" d="M${p} 94.5v-3.4"/>`;
  }
  return s;
}

function speedoTicks() {
  let s = '';
  for (let i = 0; i <= 10; i++) {
    const a = (190 - i * 20) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    const r0 = i % 5 === 0 ? 74.5 : 76.5;
    s += `<line class="tick" x1="${(100 + c * r0).toFixed(1)}" y1="${(100 - sn * r0).toFixed(1)}" x2="${(100 + c * 79.5).toFixed(1)}" y2="${(100 - sn * 79.5).toFixed(1)}"/>`;
  }
  return s;
}

export function createHud(game, layer) {
  // ------------------------------------------------------------------ DOM
  const tl = frag(`<div class="lh-tl lh-g">
    <div class="lh-map">
      <div class="lh-map-view"></div>
      <svg class="lh-map-frame" viewBox="0 0 100 100">
        <path class="trk" d="M47 98H11A9 9 0 0 1 2 89V11A9 9 0 0 1 11 2H47"/><path class="trk" d="M53 98H89A9 9 0 0 0 98 89V11A9 9 0 0 0 89 2H53"/>
        <path class="trk2" d="M47 98H11A9 9 0 0 1 2 89V11A9 9 0 0 1 11 2H47"/><path class="trk2" d="M53 98H89A9 9 0 0 0 98 89V11A9 9 0 0 0 89 2H53"/>
        <path class="hp" pathLength="100" d="M47 98H11A9 9 0 0 1 2 89V11A9 9 0 0 1 11 2H47"/>
        <path class="ar" pathLength="100" d="M53 98H89A9 9 0 0 0 98 89V11A9 9 0 0 0 89 2H53"/>
        ${ticks()}
      </svg>
      <div class="lh-heading lh-cap"></div>
      <div class="lh-map-tags"><i>${ICONS.plus}</i><i>${ICONS.shield}</i></div>
    </div>
    <div class="lh-area"><b></b><span class="lh-cap"></span></div>
    <div class="lh-notes"></div>
  </div>`);
  const tr = frag(`<div class="lh-tr lh-g">
    <div class="lh-inst lh-glass">
      <div class="lh-inst-top"><div class="lh-wanted" role="img"></div><div class="lh-clock lh-num"></div></div>
      <div class="lh-money-row"><div class="lh-money lh-num"></div></div>
      <div class="lh-weapon"><i></i><div class="lh-ammo lh-num"><span></span><small></small></div></div>
      <div class="lh-delta lh-num"></div>
    </div>
    <div class="lh-fps" hidden></div>
  </div>`);
  const tc = frag(`<div class="lh-tc lh-g">
    <div class="lh-objective lh-glass"><small class="lh-cap">Hedef</small><span></span></div>
    <div class="lh-meters">
      <div class="lh-meter lh-glass lh-timer"><small class="lh-cap"></small><b class="lh-num"></b></div>
      <div class="lh-meter lh-glass lh-counter"><small class="lh-cap"></small><b class="lh-num"></b></div>
    </div>
  </div>`);
  const bc = frag(`<div class="lh-bc">
    <div class="lh-flash lh-g"><i>${ICONS.radio}</i><b></b></div>
    <div class="lh-prompt lh-glass lh-g"><kbd class="lh-key"></kbd><span></span></div>
    <div class="lh-speedo lh-g">
      <svg viewBox="0 0 200 118">
        <path class="bg" d="M9.4 116A92 92 0 1 1 190.6 116Z"/>
        <path class="trk" d="M17.3 114.6A84 84 0 1 1 182.7 114.6"/>
        <path class="val" pathLength="100" d="M17.3 114.6A84 84 0 1 1 182.7 114.6"/>
        <path class="rpm" pathLength="100" d="M29.1 112.5A72 72 0 1 1 170.9 112.5"/>
        ${speedoTicks()}
      </svg>
      <div class="lh-kmh lh-num"><span>0</span><small>KM/SA</small></div>
      <div class="lh-gear lh-glass"><small class="lh-cap">Vites</small><b class="lh-num">N</b></div>
      <div class="lh-hull lh-glass"><small class="lh-cap">Gövde</small><b class="lh-num">100</b></div>
    </div>
  </div>`);
  layer.append(tl, tr, tc, bc);

  const q = (root, sel) => root.querySelector(sel);
  const mapEl = q(tl, '.lh-map'), mapView = q(tl, '.lh-map-view');
  const hpPath = q(tl, '.hp'), arPath = q(tl, '.ar');
  const headingTxt = new Txt(q(tl, '.lh-heading'));
  const areaEl = q(tl, '.lh-area'), areaName = q(areaEl, 'b'), areaSub = q(areaEl, 'span');
  const notesEl = q(tl, '.lh-notes');
  const wantedEl = q(tr, '.lh-wanted');
  const pips = [];
  for (let i = 0; i < PIPS; i++) { const p = h('span', 'lh-pip'); wantedEl.appendChild(p); pips.push(p); }
  const clockEl = q(tr, '.lh-clock'), clockTxt = new Txt(clockEl);
  const moneyTxt = new Txt(q(tr, '.lh-money'));
  const deltaEl = q(tr, '.lh-delta'), deltaTxt = new Txt(deltaEl);
  const weaponEl = q(tr, '.lh-weapon'), weaponIcon = q(weaponEl, 'i');
  const ammoEl = q(tr, '.lh-ammo'), magTxt = new Txt(q(ammoEl, 'span')), resTxt = new Txt(q(ammoEl, 'small'));
  const fpsEl = q(tr, '.lh-fps'), fpsTxt = new Txt(fpsEl);
  const objEl = q(tc, '.lh-objective'), objTxt = q(objEl, 'span');
  const timerEl = q(tc, '.lh-timer'), timerLab = new Txt(q(timerEl, 'small')), timerVal = new Txt(q(timerEl, 'b'));
  const counterEl = q(tc, '.lh-counter'), counterLab = new Txt(q(counterEl, 'small')), counterVal = new Txt(q(counterEl, 'b'));
  const flashEl = q(bc, '.lh-flash'), flashTxt = q(flashEl, 'b');
  const promptEl = q(bc, '.lh-prompt'), promptKey = new Txt(q(promptEl, '.lh-key')), promptTxt = new Txt(q(promptEl, 'span'));
  const speedoEl = q(bc, '.lh-speedo'), valPath = q(speedoEl, '.val'), rpmPath = q(speedoEl, '.rpm');
  const kmhTxt = new Txt(q(speedoEl, '.lh-kmh span'));
  const gearTxt = new Txt(q(speedoEl, '.lh-gear b'));
  const hullEl = q(speedoEl, '.lh-hull'), hullTxt = new Txt(q(hullEl, 'b'));

  // ------------------------------------------------------------------ state (all change-detected)
  const st = {
    userVisible: true, shown: null, scheme: 'keyboard',
    hp: -1, ar: -1, low: false, heading: -1, headT: 0,
    wanted: -1, wantedState: '', clock: -1, clockOn: null,
    money: null, moneyShown: 0, deltaAcc: 0, deltaT: 0,
    weapon: null, mag: -2, res: -2, ammoOn: null, empty: false,
    inVeh: null, kmh: -1, val: -1, rpm: -1, gear: null, hull: -1, hullCls: '', fast: false,
    timer: null, timerHot: false, areaT: 0, flashT: 0,
    promptAction: null, promptText: '', fpsT: 0, fpsOn: false,
    laneKey: '', laneT: 0,
  };
  const notes = []; // { el, t, out }
  let minimap = null;

  function setDash(path, pct) { path.setAttribute('stroke-dasharray', pct <= 0.05 ? '0 200' : `${pct.toFixed(1)} 200`); }

  // ------------------------------------------------------------------ contract API
  function setVisible(v) { st.userVisible = v !== false; }

  function setObjective(text) {
    const t = typeof text === 'string' ? text.trim() : '';
    if (t === (objEl._t || '')) return;
    objEl._t = t;
    setClass(objEl, 'on', !!t);
    if (!t) return;
    objTxt.textContent = t;
    objEl.classList.remove('reveal');
    void objEl.offsetWidth; // restart the reveal animation
    objEl.classList.add('reveal');
    sfx(game, 'objective');
  }

  function setTimer(label, seconds) {
    if (seconds === null || seconds === undefined || !(num(seconds, -1) >= 0)) {
      if (st.timer !== null) { st.timer = null; timerEl.classList.remove('on', 'hot'); st.timerHot = false; }
      return;
    }
    st.timer = seconds;
    timerLab.set(str(label, 'Süre') || 'Süre');
    timerEl.classList.add('on');
    drawTimer();
  }
  function drawTimer() {
    timerVal.set(formatTime(st.timer));
    const hot = st.timer < 10;
    if (hot !== st.timerHot) { st.timerHot = hot; setClass(timerEl, 'hot', hot); }
  }

  function setCounter(label, value) {
    if (value === null || value === undefined) { counterEl.classList.remove('on'); return; }
    counterLab.set(str(label, ''));
    counterVal.set(String(value));
    counterEl.classList.add('on');
  }

  function showArea(name, sub) {
    if (typeof name !== 'string' || !name) return;
    areaName.textContent = name;
    areaSub.textContent = str(sub, '');
    areaEl.classList.add('on');
    st.areaT = 4.2;
  }

  function flash(text, radio, seconds) {
    if (typeof text !== 'string' || !text) return;
    flashTxt.textContent = text;
    setClass(flashEl, 'radio', radio);
    flashEl.classList.add('on');
    st.flashT = seconds;
  }
  function showVehicle(name) { flash(name, false, 3.2); }
  function showRadio(name) { flash(name || 'Radyo kapalı', true, 2.6); }

  function notify(text, opts) {
    if (typeof text !== 'string' || !text) return;
    const o = opts || {};
    const icon = NOTE_ICONS.includes(o.icon) ? o.icon : 'info';
    const el = h('div', 'lh-note lh-glass');
    el.innerHTML = `<i>${ICONS[icon]}</i>`;
    el.appendChild(h('span', null, text));
    notesEl.appendChild(el);
    notes.push({ el, t: num(o.seconds, 4) > 0 ? num(o.seconds, 4) : 4, out: false });
    const max = st.scheme === 'touch' ? NOTES_MAX_TOUCH : NOTES_MAX;
    let live = 0;
    for (let i = notes.length - 1; i >= 0; i--) if (!notes[i].out && ++live > max) notes[i].t = 0;
  }

  function prompt(action, text) {
    const a = typeof action === 'string' && action ? action : null;
    const t = a ? str(text, '') : '';
    if (a === st.promptAction && t === st.promptText) return;
    const input = game.input;
    if (input && typeof input.setPrompt === 'function') {
      try {
        if (st.promptAction && st.promptAction !== a) input.setPrompt(st.promptAction, null);
        if (a) input.setPrompt(a, t || null);
      } catch (e) { /* input is optional */ }
    }
    st.promptAction = a; st.promptText = t;
    drawPrompt();
  }
  function drawPrompt() {
    const on = !!st.promptAction && !!st.promptText && st.scheme !== 'touch';
    setClass(promptEl, 'on', on);
    if (!on) return;
    promptKey.set(keyHint(game, st.promptAction, st.scheme));
    promptTxt.set(st.promptText);
  }

  function setScheme(s) { st.scheme = s; st.laneT = 0; drawPrompt(); }

  /** Fit the bottom stack between the touch stick and the button cluster (landscape) or above both (portrait). */
  function fitLane() {
    const touch = st.scheme === 'touch' && game.input && game.input.touch;
    const lay = touch && touch.visible === true ? touch.layout : null;
    let key = '';
    if (lay && lay.stick && lay.cluster && num(lay.width, 0) > 0) {
      const W = lay.width, H = num(lay.height, 0);
      if (lay.portrait === true) {
        const top = Math.min(num(lay.cluster.y, H), num(lay.stick.y, H) - num(lay.stick.r, 0));
        if (top > H * 0.35 && top < H) key = `p|${Math.round(H - top + 10)}`;
      } else {
        const l = Math.round(num(lay.stick.x, 0) + num(lay.stick.r, 0) * 0.85 + 8);
        const r = Math.round(num(lay.cluster.w, 0) > 0 ? num(lay.cluster.x, W) - 6 : W - l);
        if (r - l >= 180 && l >= 0 && r <= W) key = `l|${l}|${r - l}`;
      }
    }
    if (key === st.laneKey) return;
    st.laneKey = key;
    const s = bc.style, p = key.split('|');
    if (p[0] === 'l') { s.left = p[1] + 'px'; s.width = p[2] + 'px'; s.transform = 'none'; s.bottom = ''; }
    else if (p[0] === 'p') { s.left = ''; s.width = ''; s.transform = ''; s.bottom = p[1] + 'px'; }
    else { s.left = ''; s.width = ''; s.transform = ''; s.bottom = ''; }
  }

  // ------------------------------------------------------------------ per-frame pulls
  function pullPlayer(dt) {
    const p = game.player;
    const ch = p && p.character;
    const maxHp = num(ch && ch.maxHealth, 100) || 100;
    const hp = Math.round(Math.max(0, Math.min(1, num(p && p.health, maxHp) / maxHp)) * 200) / 2;
    if (hp !== st.hp) {
      st.hp = hp; setDash(hpPath, hp);
      const low = hp < 25;
      if (low !== st.low) { st.low = low; setClass(mapEl, 'low', low); }
    }
    const ar = Math.round(Math.max(0, Math.min(1, num(p && p.armor, 0) / 100)) * 200) / 2;
    if (ar !== st.ar) { st.ar = ar; setDash(arPath, ar); }

    // money: count toward the real value, show the accumulated delta for a moment
    const money = num(p && p.money, 0);
    if (st.money === null) { st.money = money; st.moneyShown = money; moneyTxt.set(formatMoney(money)); }
    else if (money !== st.money) {
      st.deltaAcc = (st.deltaT > 0 ? st.deltaAcc : 0) + (money - st.money);
      st.money = money; st.deltaT = 2.2;
      deltaTxt.set((st.deltaAcc >= 0 ? '+' : '−') + formatMoney(Math.abs(st.deltaAcc)));
      setClass(deltaEl, 'neg', st.deltaAcc < 0);
      deltaEl.classList.add('on');
    }
    if (st.moneyShown !== st.money) {
      const diff = st.money - st.moneyShown;
      const step = Math.max(1, Math.abs(diff) * Math.min(1, dt * 7));
      st.moneyShown = Math.abs(diff) <= step ? st.money : st.moneyShown + Math.sign(diff) * step;
      moneyTxt.set(formatMoney(st.moneyShown));
    }
    if (st.deltaT > 0) { st.deltaT -= dt; if (st.deltaT <= 0) deltaEl.classList.remove('on'); }

    // weapon + ammo
    const inv = p && p.inventory;
    let id = str(inv && inv.current, 'fist');
    if (!WEAPON_ICONS[id]) id = 'fist';
    if (id !== st.weapon) { st.weapon = id; weaponIcon.innerHTML = WEAPON_ICONS[id]; }
    let mag = -1, res = -1;
    if (id !== 'fist' && inv && typeof inv.ammo === 'function') {
      const a = inv.ammo(id);
      if (a && typeof a === 'object') { mag = num(a.mag, -1); res = num(a.reserve, -1); }
    }
    const ammoOn = mag >= 0;
    if (ammoOn !== st.ammoOn) { st.ammoOn = ammoOn; ammoEl.style.display = ammoOn ? '' : 'none'; }
    if (ammoOn && (mag !== st.mag || res !== st.res)) {
      st.mag = mag; st.res = res;
      magTxt.set(String(mag)); resTxt.set(res >= 0 ? ` / ${res}` : '');
      const empty = mag === 0;
      if (empty !== st.empty) { st.empty = empty; setClass(ammoEl, 'empty', empty); }
    }

    // vehicle instruments
    const v = p && p.inVehicle === true && p.vehicle && typeof p.vehicle === 'object' ? p.vehicle : null;
    const inVeh = !!v;
    if (inVeh !== st.inVeh) { st.inVeh = inVeh; setClass(speedoEl, 'on', inVeh); }
    if (!v) return;
    const kmh = Math.round(Math.abs(num(v.speed, 0)) * 3.6);
    if (kmh !== st.kmh) {
      st.kmh = kmh; kmhTxt.set(String(kmh));
      const top = Math.max(60, num(v.def && v.def.topSpeed, 200)) * 1.08;
      const val = Math.round(Math.min(1, kmh / top) * 100);
      if (val !== st.val) {
        st.val = val; setDash(valPath, val);
        const fast = val >= 82;
        if (fast !== st.fast) { st.fast = fast; setClass(speedoEl, 'fast', fast); }
      }
    }
    const rpm = Math.round(Math.max(0, Math.min(1, num(v.rpm, 0))) * 50) * 2;
    if (rpm !== st.rpm) { st.rpm = rpm; setDash(rpmPath, rpm); }
    const g = num(v.gear, 0);
    const gear = g < 0 ? 'R' : g === 0 ? 'N' : String(Math.round(g));
    if (gear !== st.gear) { st.gear = gear; gearTxt.set(gear); }
    const hull = Math.round(Math.max(0, Math.min(1, num(v.health, 1000) / (num(v.maxHealth, 1000) || 1000))) * 100);
    if (hull !== st.hull) { st.hull = hull; hullTxt.set(String(hull)); }
    const hullCls = v.onFire === true || hull < 15 ? 'crit' : hull < 40 ? 'warn' : '';
    if (hullCls !== st.hullCls) { st.hullCls = hullCls; hullEl.className = 'lh-hull lh-glass' + (hullCls ? ' ' + hullCls : ''); }
  }

  function pullWorld(dt) {
    const w = game.wanted;
    const level = Math.max(0, Math.min(PIPS, Math.round(num(w && w.level, 0))));
    const state = level > 0 && str(w && w.state, '') === 'search' ? 'search' : '';
    if (level !== st.wanted) {
      st.wanted = level;
      for (let i = 0; i < PIPS; i++) setClass(pips[i], 'on', i < level);
      wantedEl.setAttribute('aria-label', `Aranma seviyesi ${level} / ${PIPS}`);
    }
    if (state !== st.wantedState) { st.wantedState = state; setClass(wantedEl, 'search', state === 'search'); }

    const tod = num(game.sky && game.sky.timeOfDay, -1);
    const clockOn = tod >= 0;
    if (clockOn !== st.clockOn) { st.clockOn = clockOn; clockEl.style.display = clockOn ? '' : 'none'; }
    if (clockOn) {
      const mins = Math.floor(tod * 60) % 1440;
      if (mins !== st.clock) { st.clock = mins; clockTxt.set(`${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`); }
    }

    st.headT -= dt;
    if (st.headT <= 0) {
      st.headT = 0.12;
      const e = game.camera.matrixWorld.elements; // camera forward = −Z column
      let deg = Math.atan2(-e[8], e[10]) * 180 / Math.PI; // 0 = north (−Z), 90 = east (+X)
      if (!(deg === deg)) deg = 0;
      deg = ((Math.round(deg / 5) * 5) % 360 + 360) % 360;
      if (deg !== st.heading) {
        st.heading = deg;
        headingTxt.set(`${HEADINGS[Math.round(deg / 45) % 8]} ${deg < 10 ? '00' : deg < 100 ? '0' : ''}${deg}°`);
      }
    }
  }

  function update(realDt, menuOpen) {
    const dt = game.paused ? 0 : realDt;
    const shown = st.userVisible && game.mode === 'play' && !menuOpen;
    if (shown !== st.shown) {
      st.shown = shown;
      setClass(layer, 'off', !shown);
      if (minimap) minimap.setVisible(shown);
    }

    // timers that run regardless of visibility
    if (st.timer !== null && dt > 0) { st.timer = Math.max(0, st.timer - game.time.dt); drawTimer(); }
    if (st.areaT > 0) { st.areaT -= dt; if (st.areaT <= 0) areaEl.classList.remove('on'); }
    if (st.flashT > 0) { st.flashT -= dt; if (st.flashT <= 0) flashEl.classList.remove('on'); }
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      n.t -= dt;
      if (!n.out && n.t <= 0) { n.out = true; n.t = 0.3; n.el.classList.add('out'); }
      else if (n.out && n.t <= 0) { n.el.remove(); notes.splice(i, 1); }
    }

    const fpsOn = game.settings.showFps === true;
    if (fpsOn !== st.fpsOn) { st.fpsOn = fpsOn; fpsEl.hidden = !fpsOn; st.fpsT = 0; }
    if (fpsOn) {
      st.fpsT -= realDt;
      if (st.fpsT <= 0) {
        st.fpsT = 0.5;
        const s = game.stats;
        fpsTxt.set(`${Math.round(num(s.fps, 0))} FPS · ${num(s.drawCalls, 0)} çizim · ${Math.round(num(s.triangles, 0) / 1000)}k üçgen`);
      }
    }

    if (!shown) return;
    st.laneT -= realDt;
    if (st.laneT <= 0) { st.laneT = 0.2; fitLane(); }
    pullPlayer(dt);
    pullWorld(realDt);
    if (minimap) minimap.update(dt);
  }

  function initMinimap() {
    if (minimap) return;
    try { minimap = createMinimap(game, mapView) || null; } catch (err) { minimap = null; console.error('[ui] minimap failed to start', err); }
    if (minimap) {
      for (const k of ['update', 'setVisible', 'resize']) if (typeof minimap[k] !== 'function') minimap[k] = () => {};
      minimap.setVisible(st.shown !== false);
    }
  }
  function resize() { st.laneT = 0; if (minimap) minimap.resize(); }

  const offs = [
    game.events.on('player:enterVehicle', (e) => { const v = e && e.vehicle; showVehicle(str(v && v.def && v.def.name, '')); }),
    game.events.on('radio:changed', (e) => { if (game.mode === 'play') showRadio(str(e && e.name, '')); }),
    game.events.on('mission:objective', (e) => setObjective(e && e.text)),
  ];

  function dispose() {
    for (const off of offs) off();
    if (minimap && typeof minimap.dispose === 'function') minimap.dispose();
    minimap = null;
    tl.remove(); tr.remove(); tc.remove(); bc.remove();
  }

  return {
    setVisible, setObjective, setTimer, setCounter, showArea, showVehicle, showRadio, notify, prompt,
    update, setScheme, resize, initMinimap, dispose,
    bottom: bc,
    get visible() { return st.shown === true; },
    get minimap() { return minimap; },
  };
}
