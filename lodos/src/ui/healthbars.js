// World-space health bars above characters that were hurt recently or are the player's target (player.lockTarget).
// One 2D canvas in #hud-layer (class lh-hb, hides with the rest of the HUD), a fixed pool of slots, dirty-rect clears,
// no per-frame allocation. Colours: police blue (team 'police' / kind 'cop'), red for gangs / enemies, green for allies,
// grey for civilians. A bar holds for HOLD seconds after the last hit, then fades; the dead flash empty and fade fast.
// createHealthBars(game, layer) → { update(dt), resize(), clear(), count (active slots), dispose() }
// Off when game.mode !== 'play', while the HUD is hidden (cutscenes, menus) or when settings.healthBars === false.
import * as THREE from 'three';

const SLOTS = 16, HOLD = 3.2, FADE = 0.6, DEAD_HOLD = 0.9, MAX_DIST = 70, HEAD = 0.42;
const COL = { police: '#4d8dff', enemy: '#e0464b', ally: '#6cc27d', civ: '#b9b3a8' };
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);

export function createHealthBars(game, layer, isShown) {
  const canvas = document.createElement('canvas');
  canvas.className = 'lh-hb lh-g';
  canvas.setAttribute('aria-hidden', 'true');
  layer.insertBefore(canvas, layer.firstChild);
  const ctx = canvas.getContext('2d');
  const slots = [];
  for (let i = 0; i < SLOTS; i++) slots.push({ ch: null, t: 0, hp: 1, lag: 1, lagT: 0, dead: false, color: COL.civ });
  const v = new THREE.Vector3();
  const dirty = { x0: 0, y0: 0, x1: 0, y1: 0, on: false };
  let W = 0, H = 0, dpr = 1, active = 0;

  function resize() {
    const w = canvas.clientWidth || layer.clientWidth, hgt = canvas.clientHeight || layer.clientHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = w; H = hgt;
    canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(hgt * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty.on = false;
  }

  function colorOf(ch) {
    const team = ch.team, kind = ch.kind;
    if (team === 'police' || kind === 'cop' || ch.__police === true) return COL.police;
    if (team === 'gang' || ch.hostile === true) return COL.enemy;
    if (team === 'ally' || team === 'player') return COL.ally;
    return COL.civ;
  }

  function ratio(ch) {
    const max = num(ch.maxHealth, 100) || 100;
    return Math.max(0, Math.min(1, num(ch.health, 0) / max));
  }

  function slotFor(ch) {
    let free = null, oldest = null;
    for (let i = 0; i < SLOTS; i++) {
      const s = slots[i];
      if (s.ch === ch) return s;
      if (!s.ch) { if (!free) free = s; } else if (!oldest || s.t > oldest.t) oldest = s;
    }
    const s = free || oldest;
    s.ch = ch; s.hp = s.lag = ratio(ch); s.lagT = 0; s.dead = false; s.color = colorOf(ch);
    return s;
  }

  function touch(ch, hit) {
    if (!ch || typeof ch !== 'object' || ch.kind === 'player' || ch.kind === 'vehicle' || ch === (game.player && game.player.character)) return;
    if (!ch.position || typeof ch.position.x !== 'number') return;
    const s = slotFor(ch);
    s.t = 0;
    if (hit) s.lagT = 0.45;
  }

  const offs = [
    game.events.on('character:damaged', (e) => touch(e && e.character, true)),
    game.events.on('character:died', (e) => {
      const ch = e && e.character;
      for (let i = 0; i < SLOTS; i++) if (slots[i].ch === ch) { slots[i].dead = true; slots[i].t = 0; }
    }),
    game.events.on('resize', resize),
  ];

  function clearDirty() {
    if (!dirty.on) return;
    ctx.clearRect(dirty.x0, dirty.y0, dirty.x1 - dirty.x0, dirty.y1 - dirty.y0);
    dirty.on = false;
  }
  function grow(x0, y0, x1, y1) {
    if (!dirty.on) { dirty.x0 = x0; dirty.y0 = y0; dirty.x1 = x1; dirty.y1 = y1; dirty.on = true; return; }
    if (x0 < dirty.x0) dirty.x0 = x0; if (y0 < dirty.y0) dirty.y0 = y0;
    if (x1 > dirty.x1) dirty.x1 = x1; if (y1 > dirty.y1) dirty.y1 = y1;
  }

  function clear() {
    clearDirty();
    for (let i = 0; i < SLOTS; i++) slots[i].ch = null;
    active = 0;
  }

  function update(dt) {
    const on = game.mode === 'play' && game.settings.healthBars !== false && (!isShown || isShown());
    clearDirty();
    if (!on) { active = 0; return; }
    if (!W) resize();
    const p = game.player;
    const lock = p && !p.isStub ? p.lockTarget : null;
    if (lock && lock.alive !== false) touch(lock, false);
    const cam = game.camera;
    cam.updateMatrixWorld();
    const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
    active = 0;
    for (let i = 0; i < SLOTS; i++) {
      const s = slots[i], ch = s.ch;
      if (!ch) continue;
      const locked = ch === lock && !s.dead;
      s.t += dt;
      if (!locked && s.t > (s.dead ? DEAD_HOLD : HOLD + FADE)) { s.ch = null; continue; }
      active++;
      const target = s.dead || ch.alive === false ? 0 : ratio(ch);
      s.hp += (target - s.hp) * Math.min(1, dt * 14);
      if (s.lagT > 0) s.lagT -= dt; else s.lag += (s.hp - s.lag) * Math.min(1, dt * 4);
      if (s.lag < s.hp) s.lag = s.hp;
      if (ch.vehicle || (ch.group && ch.group.visible === false)) continue;
      const pos = ch.position;
      const top = num(ch.height, 1.78) + HEAD;
      v.set(num(pos.x), num(pos.y) + top, num(pos.z));
      const dx = v.x - cx, dy = v.y - cy, dz = v.z - cz;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > MAX_DIST || dist < 0.8) continue;
      v.project(cam);
      if (v.z > 1 || v.z < -1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue;
      const fade = locked ? 1 : s.dead ? 1 - s.t / DEAD_HOLD : s.t < HOLD ? 1 : 1 - (s.t - HOLD) / FADE;
      if (fade <= 0.01) continue;
      const w = Math.max(26, Math.min(58, 640 / dist)), hh = w > 40 ? 5 : 4;
      const x = Math.round((v.x + 1) * 0.5 * W - w * 0.5), y = Math.round((1 - v.y) * 0.5 * H - hh);
      ctx.globalAlpha = fade * (dist > 45 ? 1 - (dist - 45) / 25 * 0.6 : 1);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(x - 1, y - 1, w + 2, hh + 2);
      ctx.fillStyle = 'rgba(8, 10, 13, 0.7)';
      ctx.fillRect(x, y, w, hh);
      if (s.lag > s.hp) { ctx.fillStyle = 'rgba(236, 229, 216, 0.75)'; ctx.fillRect(x + w * s.hp, y, w * (s.lag - s.hp), hh); }
      ctx.fillStyle = s.color;
      ctx.fillRect(x, y, w * s.hp, hh);
      if (locked) {
        // target marker: brass ticks at both ends
        ctx.fillStyle = '#e2a640';
        ctx.fillRect(x - 4, y - 3, 2, hh + 6); ctx.fillRect(x + w + 2, y - 3, 2, hh + 6);
      }
      grow(x - 6, y - 5, x + w + 6, y + hh + 5);
    }
    ctx.globalAlpha = 1;
  }

  function dispose() {
    for (const off of offs) off();
    canvas.remove();
  }

  return { update, resize, clear, dispose, get count() { return active; } };
}
