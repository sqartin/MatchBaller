// ui system: owns #hud-layer / #fx-layer / #menu-layer inside #ui-root and wires HUD, subtitles, overlays, menus and
// the blip registry together. Runs with every other system stubbed.
// Contract (ARCHITECTURE.md "ui"): hud.*, subtitle, notify, banner, fade, letterbox, prompt, blips.add/clear,
// menus.*, loading.
// Beyond the contract:
//   blips.list                      live array the minimap reads ([{ target, type, color, label, route, tag }])
//   hud.showRadio(name), hud.visible, hud.minimap
//   menus.showHowTo(), showMissions(), confirm(opts), back(), togglePause(), current
//   dialogue.skip(), dialogue.clear(), dialogue.active        overlays.dismissBanner(), fadeAlpha, bannerActive
//   healthBars { update(dt), clear(), count }  world-space health bars (healthbars.js), driven from lateUpdate (after the camera)
//   menus.showAbout(), menus.titleCam { active, shot }   title-screen camera reel (titleCam.js)
//   scheme ('keyboard' | 'touch' | 'gamepad'), dispose()
//   events: 'ui:menu' { open, screen }, 'ui:quitToMenu' (pause menu → main menu; flow.toMainMenu() is used if present)
// Core events handled: 'app:back' (close the top-most menu, else pause when playing), 'app:visibility' { hidden: true }
// (pause when playing), 'input:scheme', 'resize', 'loading:progress', 'game:ready'.
import { injectTheme, injectCSS } from './theme.js';
import { HUD_CSS } from './hudStyles.js';
import { MENU_CSS } from './menuStyles.js';
import { createHud } from './hud.js';
import { createDialogue } from './dialogue.js';
import { createOverlays } from './overlays.js';
import { createMenus } from './menus.js';
import { createHealthBars } from './healthbars.js';
import { h, frag, ICONS } from './uiDom.js';

const TIP_KEY = 'ui.tipLandscape';

function layerEl(root, id) {
  let el = root.querySelector('#' + id);
  if (!el) { el = h('div'); el.id = id; root.appendChild(el); }
  return el;
}

export function createUI(game) {
  const root = game.uiRoot;
  injectTheme();
  injectCSS('lodos-ui', HUD_CSS + MENU_CSS);
  const hudLayer = layerEl(root, 'hud-layer');
  const fxLayer = layerEl(root, 'fx-layer');
  const menuLayer = layerEl(root, 'menu-layer');

  const hud = createHud(game, hudLayer);
  const dialogue = createDialogue(game, hud.bottom);
  const overlays = createOverlays(game, fxLayer);
  const menus = createMenus(game, menuLayer, { minimap: () => hud.minimap });
  const healthBars = createHealthBars(game, hudLayer, () => hud.visible);

  // ------------------------------------------------------------------ blips (pure data; the minimap draws them)
  const blipList = [];
  const blips = {
    list: blipList,
    add(opts) {
      const o = opts || {};
      const blip = {
        target: o.target || null, type: typeof o.type === 'string' ? o.type : 'objective',
        color: o.color, label: o.label, route: !!o.route, tag: o.tag, badge: o.badge,
        setTarget(t) { blip.target = t || null; return blip; },
        remove() { const i = blipList.indexOf(blip); if (i >= 0) blipList.splice(i, 1); },
      };
      blipList.push(blip);
      return blip;
    },
    clear(tag) {
      if (tag === undefined || tag === null) { blipList.length = 0; return; }
      for (let i = blipList.length - 1; i >= 0; i--) if (blipList[i].tag === tag) blipList.splice(i, 1);
    },
  };

  // ------------------------------------------------------------------ input scheme
  let scheme = '';
  function applyScheme(s) {
    if (s !== 'touch' && s !== 'gamepad' && s !== 'keyboard') s = game.isTouch ? 'touch' : 'keyboard';
    if (s === scheme) return;
    scheme = s;
    if (s === 'touch') root.classList.add('is-touch'); else root.classList.remove('is-touch');
    hud.setScheme(s);
    menus.setScheme(s);
  }
  applyScheme(game.input && typeof game.input.scheme === 'string' ? game.input.scheme : '');

  // ------------------------------------------------------------------ portrait tip (touch devices)
  let tip = null;
  function closeTip(persist) {
    if (!tip) return;
    tip.remove(); tip = null;
    if (persist) game.save.set(TIP_KEY, true);
  }
  if (game.isTouch && !game.save.get(TIP_KEY, false)) {
    tip = frag(`<div class="lm-tip" role="note"><i>${ICONS.rotate}</i><span>Yatay tutunca daha rahat oynanır</span><button type="button" aria-label="Kapat">${ICONS.close}</button></div>`);
    tip.querySelector('button').addEventListener('click', () => closeTip(true));
    menuLayer.appendChild(tip);
  }

  // ------------------------------------------------------------------ global listeners
  let unlockDone = false;
  const unlock = () => {
    if (unlockDone) return;
    const a = game.audio;
    try { if (a && typeof a.unlock === 'function') a.unlock(); } catch (e) { /* audio is optional */ }
    // keep trying on later gestures until the real audio system reports success
    if (!a || a.isStub || a.unlocked === true) {
      unlockDone = true;
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      window.removeEventListener('touchend', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('touchend', unlock, true);

  const onKey = (e) => { if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && !menus.isOpen) dialogue.skip(); };
  window.addEventListener('keydown', onKey);

  const offs = [
    game.events.on('input:scheme', (e) => applyScheme(e && e.scheme)),
    game.events.on('resize', () => hud.resize()),
    game.events.on('app:back', () => {
      if (game.devmenu && game.devmenu.isStub !== true && game.devmenu.isOpen === true) { try { game.devmenu.close(); } catch (e) { /* optional */ } return; }
      if (menus.back()) return;
      if (game.mode === 'play') menus.showPause();
    }),
    game.events.on('app:visibility', (e) => {
      if (e && e.hidden === true && game.mode === 'play' && !game.paused && !menus.isOpen) menus.showPause();
    }),
  ];

  // ------------------------------------------------------------------ frame
  function frameUpdate(realDt) {
    const input = game.input;
    if (input && !input.isStub && typeof input.pressed === 'function') {
      if (input.pressed('pause') === true) {
        const dm = game.devmenu;
        if (dm && dm.isStub !== true && dm.isOpen === true) { try { dm.close(); } catch (e) { /* optional */ } } else menus.togglePause();
      }
      if (input.pressed('skip') === true && !menus.isOpen) dialogue.skip();
      if (input.pressed('map') === true && !menus.isOpen && game.mode === 'play') menus.showMap();
    }
    menus.update(realDt);
    overlays.update(realDt);
    dialogue.update(realDt);
    hud.update(realDt, menus.isOpen);
  }

  function dispose() {
    for (const off of offs) off();
    window.removeEventListener('keydown', onKey);
    unlockDone = true;
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    window.removeEventListener('touchend', unlock, true);
    closeTip(false);
    menus.dispose(); dialogue.dispose(); overlays.dispose(); healthBars.dispose(); hud.dispose();
    blipList.length = 0;
    hudLayer.remove(); fxLayer.remove(); menuLayer.remove();
    root.classList.remove('is-touch', 'has-dev');
  }

  return {
    hud, menus, blips, dialogue, overlays, healthBars,
    init() {
      hud.initMinimap();
      // the dev menu owns a DEV button + "HİLE AÇIK" tag in the top-right corner: keep the HUD column clear of it
      if (game.devmenu && game.devmenu.isStub !== true) root.classList.add('has-dev');
    },
    frameUpdate,
    lateUpdate(dt) { healthBars.update(dt); },
    subtitle: (who, text, seconds) => dialogue.subtitle(who, text, seconds),
    notify: (text, opts) => hud.notify(text, opts),
    banner: (opts) => overlays.banner(opts),
    fade: (alpha, seconds) => overlays.fade(alpha, seconds),
    letterbox: (on) => overlays.letterbox(on),
    prompt: (action, text) => hud.prompt(action, text),
    loading: (progress, label) => overlays.loading(progress, label),
    get scheme() { return scheme; },
    dispose,
  };
}
