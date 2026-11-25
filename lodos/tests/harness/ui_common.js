// Shared helpers for the ui harness entries: boot with a dummy scene, fake game state, layout audits.
import * as THREE from 'three';
import { bootWith } from '../../src/debug/boot.js';
import { createPhysics } from '../../src/physics/physics.js';
import { createFlatWorld as createWorld } from './flatWorld.js';   // flat test ground (world.js is the real city now)
import { createInput } from '../../src/core/input.js';
import { createUI } from '../../src/ui/ui.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The harness page ships without web fonts: load Barlow / Barlow Condensed from ./fonts (copied next to the bundle). */
export async function injectFonts() {
  const faces = [['barlow', 'Barlow', [400, 500, 600, 700]], ['barlow-condensed', 'Barlow Condensed', [500, 600, 700]]];
  let css = '';
  for (const [pkg, fam, ws] of faces) for (const w of ws) for (const sub of ['latin', 'latin-ext']) {
    css += `@font-face{font-family:'${fam}';font-weight:${w};font-style:normal;src:url(fonts/${pkg}-${sub}-${w}-normal.woff2) format('woff2');unicode-range:${sub === 'latin' ? 'U+0000-00FF,U+0131,U+2000-206F,U+20BA' : 'U+0100-02BA'}}`;
  }
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  try { await Promise.all([...document.fonts].map((f) => f.load().catch(() => null))); } catch (e) { /* best effort */ }
}

export async function bootUI() {
  await injectFonts();
  const game = await bootWith({ physics: createPhysics, world: createWorld, input: createInput, ui: createUI }, { camera: { position: [16, 7, -22], lookAt: [0, 3, 0] }, start: false, mode: 'play' });
  // dummy content so the HUD sits over something bright and busy
  const mat = new THREE.MeshStandardMaterial({ color: 0xf2e6cf, roughness: 0.8 });
  for (let i = 0; i < 7; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(5, 6 + (i % 3) * 5, 5), i % 2 ? mat : new THREE.MeshStandardMaterial({ color: 0xd9643a, roughness: 0.7 }));
    m.position.set(-24 + i * 8, m.geometry.parameters.height / 2, 12 + (i % 2) * 6);
    game.scene.add(m);
  }
  return game;
}

export function fakeState(game) {
  const vehicle = { speed: 0, gear: 1, rpm: 0.2, health: 1000, maxHealth: 1000, onFire: false, def: { name: 'Meltem GT', topSpeed: 210 } };
  const ammo = { pistol: { mag: 12, reserve: 48 }, smg: { mag: 30, reserve: 120 }, shotgun: { mag: 0, reserve: 16 }, rifle: { mag: 24, reserve: 90 } };
  const player = {
    health: 82, armor: 40, money: 12500, inVehicle: false, vehicle: null, position: new THREE.Vector3(0, 0, 0), character: { maxHealth: 100 },
    inventory: { current: 'pistol', ammo: (id) => ammo[id] || null },
  };
  game.player = player;
  game.wanted = { level: 0, state: 'none' };
  game.sky = { timeOfDay: 17.7 };
  const calls = [];
  game.missions = {
    active: false, current: null, calls,
    list: [
      { id: 'm1', title: 'Eve Dönüş', giver: 'Rıza Usta', brief: 'Beş yıl sonra garaja dön ve Rıza Usta ile konuş.', reward: 500, unlocked: true, done: true },
      { id: 'm2', title: 'Limanda Kayıp Konteyner', giver: 'Selin Aksoy', brief: 'Selin\'in tekne atölyesine git; kaybolan konteynerin izini Liman\'da sür ve kimseye yakalanmadan belgeleri getir.', reward: 2500, unlocked: true, done: false },
      { id: 'm3', title: 'Baron\'un Daveti', giver: 'Haldun Vural', brief: 'Yamaçlar\'daki villaya davetlisin.', reward: 6000, unlocked: false, done: false },
    ],
    start(id) { calls.push('start:' + id); }, abort() { calls.push('abort'); }, retry() { calls.push('retry'); },
  };
  const flowCalls = [];
  game.flow = { hasSave: true, calls: flowCalls, newGame() { flowCalls.push('new'); }, continueGame() { flowCalls.push('continue'); }, saveGame() { flowCalls.push('save'); } };
  return { player, vehicle };
}

/** Advance UI time, render once, give CSS animations real time to settle, shoot. */
export async function shot(game, label, settleMs = 520) {
  game.advance(0.05, { render: true });
  await sleep(settleMs);
  game.advance(0.02, { render: true });
  await window.__shot(label);
}

const DECOR = '.lm-dip, .lh-hb, .lm-scrim, .lf-bar, .lf-fade, .lf-banner, .lm-screen, .lm-modal, #hud-layer, #fx-layer, #menu-layer';
/** Every visible UI node must sit inside the viewport and no text may be clipped. */
export function audit(label) {
  const W = window.innerWidth, H = window.innerHeight, bad = [];
  const root = document.getElementById('ui-root');
  for (const el of root.querySelectorAll('*')) {
    if (el.matches(DECOR) || el.closest('svg')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    let hid = false;
    for (let p = el; p && p !== root; p = p.parentElement) { const c = getComputedStyle(p); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) { hid = true; break; } }
    if (hid) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const scroller = el.closest('.lm-body, .lm-list, .lm-dialog');
    if (scroller && scroller !== el) {
      const s = scroller.getBoundingClientRect();
      if (r.left < s.left - 1 || r.right > s.right + 1) bad.push(`${label}: ${desc(el)} wider than its scroller`);
    } else if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) {
      bad.push(`${label}: ${desc(el)} outside viewport [${r.left | 0},${r.top | 0},${r.right | 0},${r.bottom | 0}]`);
    }
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && cs.textOverflow !== 'ellipsis' && (el.scrollWidth > el.clientWidth + 1) && cs.overflowX !== 'visible') bad.push(`${label}: ${desc(el)} text clipped`);
  }
  return bad;
}
function desc(el) { return `${el.tagName.toLowerCase()}.${String(el.className).split(' ').join('.')}"${(el.textContent || '').trim().slice(0, 24)}"`; }

/** Pairwise overlap check between HUD instrument blocks. */
export function overlaps(label) {
  const sel = ['.lh-tl .lh-map', '.lh-vitals', '.lh-tr', '.lh-tc', '.lh-area.on', '.lh-notes', '.lh-sub.on', '.lh-speedo.on', '.lh-prompt.on', '.lh-flash.on'];
  const boxes = [];
  for (const s of sel) { const el = document.querySelector(s); if (!el) continue; const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') boxes.push([s, r]); }
  const bad = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i][1], b = boxes[j][1];
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(`${label}: ${boxes[i][0]} overlaps ${boxes[j][0]}`);
  }
  return bad;
}
