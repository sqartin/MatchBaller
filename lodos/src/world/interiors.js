// interiors — San Andreas style walk-in shop interiors. Created and driven by gameplay/activities.js (not a registered
// system). Walking into a shop's door marker on foot fades to black, builds a small procedural room (interiorRooms.js)
// ON DEMAND high above the shop (y = door + INTERIOR_Y, so the streets around the shop stay streamed in and the city keeps
// running), teleports Deniz inside and fades in. Only the interior is drawn while inside: the camera switches to
// INTERIOR_LAYER (the room, its 1–2 lights, the staff and Deniz are on that layer), which also hides the sky, the sun and
// the whole city for free (no city draw calls inside; potato-safe). Leaving through the exit door fades back to the street
// in front of the shop and disposes the room (static colliders, staff, meshes; cached room geometry is kept per kind).
//   Staff (nurse, cashier, clerk, stylist) are invulnerable civilians; talking to them (interact at the counter) opens the
//   shop panel through hooks.openShop with an interior camera shot. Drawing a firearm, shooting or hitting someone
//   inside scares everybody (cower / hands up), closes the shop panel and closes that shop for CLOSED_TIME s (red door
//   arrow outside); shots / hits are reported to the police through wanted.crime with the staff member as the witness.
//   Minimap: hidden behind an "İÇERİDE" card with the shop name while inside; hud.showArea flashes the shop name.
// API: createInteriors(game, hooks) → {
//   phase ('street' | 'entering' | 'inside' | 'leaving'), inside (bool), zone (current shop zone | null), kind,
//   staff (main staff Character | null), people (Character[]), anchor ({ x, y, z } | null), spec (room spec | null),
//   enter(zone, { at }?) → bool (at = a spec.arrive spot instead of the door spawn, e.g. 'stairs'), exit() → bool,
//   leave(linkId) → bool (leave through a spec link to zone.targets[linkId] = { x, y, z, yaw } — the cafe stair 'top'
//   lands on the Kız Kulesi balcony; walking onto a link spot shows its label as the interact prompt),
//   reset() (instant cleanup, no teleport), closedIn(zoneId) → s, talk() → bool,
//   scare(shot?) , seat() → { x, y, z, yaw } | null (food: a free chair), dressCity(entries) (exterior shop fronts),
//   shopfronts, update(dt), dispose(), stats }
//   hooks = { openShop(zone, { view, kind }) → bool, closeShop(silent), isShopOpen() → bool, kinds (SHOP_KINDS) }
// Events: 'interior:enter' { zone, kind }, 'interior:exit' { zone, kind, link (id when left through a link) },
//         'interior:threat' { zone, shot }.
import * as THREE from 'three';
import { isLowEnd } from '../core/config.js';
import { buildRoom } from './interiorRooms.js';
import { getSignAtlas } from './buildingSigns.js';
import { createShopfronts } from './buildingShopfronts.js';
import { createWeaponModel } from '../gameplay/weaponModels.js';
import { WEAPONS } from '../gameplay/combatWeapons.js';
import { setOutfit, resolveLook } from '../entities/characterModel.js';

export const INTERIOR_LAYER = 6, INTERIOR_Y = 600;
export const CLOSED_TIME = 90;
const FADE_OUT = 0.35, FADE_IN = 0.55;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const NOTE_CSS = `.int-note{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
background:radial-gradient(circle at 50% 45%,rgba(28,30,36,.92),rgba(10,11,14,.96));border-radius:inherit;color:#f4efe2;
font:800 13px/1.1 system-ui,sans-serif;letter-spacing:.14em;text-align:center;pointer-events:none;z-index:3}
.int-note b{font-size:20px;letter-spacing:.02em;color:var(--sun,#ffd23f)}.int-note i{font-style:normal;font-weight:600;font-size:11px;letter-spacing:.04em;opacity:.75;max-width:90%}`;

export function createInteriors(game, hooks = {}) {
  const lowEnd = isLowEnd(game.quality);
  const geoCache = new Map();                 // kind → { spec, body, glow }
  const bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: getSignAtlas(lowEnd), fog: false });
  const closedUntil = new Map();
  const lookTarget = new THREE.Vector3();
  let cur = null, phase = 'street', timer = 0, pending = null, layerT = 0, exitArmed = false, talking = false, promptOn = null;
  let pendingAt = null, leaveTarget = null, leaveId = null;
  let shopfronts = null, noteEl = null, offs = [], seatI = 0, arrowsT = 0;
  const stats = { builds: 0, enters: 0, exits: 0, triangles: 0 };

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('activities', 'interiors', err); return undefined; } };
  const ui = () => (real(game.ui) ? game.ui : null);
  const now = () => num(game.time && game.time.elapsed);
  const sound = (n) => safe(() => game.audio.play(n));
  const kindInfo = (k) => (hooks.kinds && hooks.kinds[k]) || { title: 'Dükkân', staff: 'Görevli', talk: 'Konuş' };
  const P = () => game.player;

  function setPrompt(text, short) {
    const key = text || null;
    if (key === promptOn) return;
    promptOn = key;
    const on = !!key;
    const u = ui();
    if (u) safe(() => u.prompt(on ? 'interact' : null, on ? text : undefined));
    safe(() => game.input.setPrompt('interact', on ? short || 'Konuş' : null));
  }
  const setLayer = (o, only) => o.traverse((c) => { if (only) c.layers.set(INTERIOR_LAYER); else c.layers.enable(INTERIOR_LAYER); });

  // ------------------------------------------------------------------ build / dispose
  function roomData(kind) {
    let d = geoCache.get(kind);
    if (d) return d;
    const weapons = Object.keys(WEAPONS).filter((id) => id !== 'fist' && !WEAPONS[id].melee);
    const spec = buildRoom(kind, { weapons });
    d = { spec, body: spec.body.build(), glow: spec.glow.build(), triangles: spec.body.triangles + spec.glow.triangles };
    spec.body = null; spec.glow = null;           // the Kits are not needed any more
    geoCache.set(kind, d);
    stats.builds++;
    return d;
  }

  function femaleSeed(seed) {
    for (let s = seed, i = 0; i < 60; i++, s += 7) if (safe(() => resolveLook('civilian', s).sex) === 'f') return s;
    return seed;
  }

  function build(zone) {
    const kind = zone.shop, d = roomData(kind), spec = d.spec, door = zone.door || { x: zone.x, y: 0, z: zone.z };
    const ax = door.x, ay = num(door.y) + INTERIOR_Y, az = door.z;
    const group = new THREE.Group();
    group.name = 'interior:' + kind;
    group.position.set(ax, ay, az);
    if (d.body) group.add(new THREE.Mesh(d.body, bodyMat));
    if (d.glow) group.add(new THREE.Mesh(d.glow, glowMat));
    const hemi = new THREE.HemisphereLight(0xfff4e6, 0x8a7a66, lowEnd ? 3.4 : 3.0);
    group.add(hemi);
    for (const l of spec.lights) {
      const pl = new THREE.PointLight(l.color, 26 * num(l.intensity, 1), num(l.distance, 20), 0.9);
      pl.position.set(l.x, l.y, l.z);
      group.add(pl);
    }
    for (const w of spec.weapons) {
      const m = safe(() => createWeaponModel(w.id));
      if (!m) continue;
      m.position.set(w.x, w.y, w.z);
      m.rotation.set(w.flat ? 0 : 0, w.yaw, w.flat ? Math.PI / 2 : 0, 'YXZ');
      m.scale.setScalar(num(w.scale, 1));
      group.add(m);
    }
    game.scene.add(group);
    const room = { zone, kind, spec, group, ax, ay, az, bodies: [], people: [], staff: null, scared: false, models: 0 };
    // Poly Haven props (optional, async; procedural stand-ins are already in the room)
    const assets = game.assets;
    if (assets && assets.available && typeof assets.model === 'function') {
      for (const mdl of spec.models) {
        if (typeof assets.hasModel === 'function' && !assets.hasModel(mdl.id)) continue;
        Promise.resolve(safe(() => assets.model(mdl.id))).then((g) => {
          if (!g || cur !== room) return;
          g.position.set(mdl.x, 0, mdl.z); g.rotation.y = num(mdl.yaw);
          setLayer(g, true);
          group.add(g); room.models++;
        }).catch(() => {});
      }
    }
    setLayer(group, true);
    // static colliders
    const phys = game.physics;
    if (real(phys) && typeof phys.addStaticBox === 'function') {
      for (const b of spec.boxes) {
        const body = safe(() => phys.addStaticBox({ position: [ax + b.x, ay + b.y, az + b.z], halfExtents: [b.hx, b.hy, b.hz] }));
        if (body) room.bodies.push(body);
      }
    }
    // staff + customers
    const chars = game.characters;
    if (real(chars) && typeof chars.create === 'function') {
      const k = kindInfo(kind);
      for (const s of spec.staff) {
        const seed = s.female ? femaleSeed(s.seed) : s.seed;
        const ch = safe(() => chars.create({ preset: 'civilian', seed, position: [ax + s.x, ay, az + s.z], yaw: s.yaw, kind: 'ped', team: 'civilian', name: s.role === 'staff' ? k.staff : 'Müşteri' }));
        if (!ch) continue;
        ch.invulnerable = true;
        if (s.outfit) safe(() => setOutfit(ch, s.outfit));
        safe(() => ch.face(s.yaw));
        if (s.pose) safe(() => ch.setPose(s.pose));
        if (ch.group) setLayer(ch.group, true);
        ch.interiorRole = s.role;
        room.people.push(ch);
        if (s.role === 'staff' && !room.staff) { room.staff = ch; safe(() => ch.lookAt(lookTarget)); }
      }
    }
    stats.triangles = d.triangles;
    return room;
  }

  function disposeRoom() {
    const room = cur;
    if (!room) return;
    cur = null;
    game.scene.remove(room.group);
    room.group.traverse((o) => { if (o.isLight && o.dispose) o.dispose(); });
    const phys = game.physics;
    for (const b of room.bodies) safe(() => phys.removeBody(b));
    for (const ch of room.people) safe(() => game.characters.remove(ch));
    room.bodies.length = 0; room.people.length = 0;
  }

  // ------------------------------------------------------------------ view switching
  function minimapNote(on, zone) {
    const u = ui();
    const mm = u && u.hud && u.hud.minimap;
    if (on) {
      const host = game.uiRoot && game.uiRoot.querySelector('.lh-map');
      if (host && !noteEl) {
        if (!document.getElementById('lodos-interior-css')) { const st = document.createElement('style'); st.id = 'lodos-interior-css'; st.textContent = NOTE_CSS; document.head.appendChild(st); }
        noteEl = document.createElement('div');
        noteEl.className = 'int-note';
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        host.appendChild(noteEl);
      }
      if (noteEl) { const k = kindInfo(zone.shop); noteEl.innerHTML = ''; const a = document.createElement('span'); a.textContent = 'İÇERİDE'; const b = document.createElement('b'); b.textContent = k.brand || k.title; const c = document.createElement('i'); c.textContent = zone.poiLabel || k.title; noteEl.append(a, b, c); }
      if (mm) safe(() => mm.setVisible(false));
    } else {
      if (noteEl) { noteEl.remove(); noteEl = null; }
      if (mm) safe(() => mm.setVisible(!!(u.hud && u.hud.visible)));
    }
  }
  function viewInterior(on) {
    const cam = game.camera;
    if (on) cam.layers.set(INTERIOR_LAYER); else cam.layers.set(0);
    const ch = P() && P().character;
    if (on && ch && ch.group) setLayer(ch.group, false);
  }

  // ------------------------------------------------------------------ enter / exit
  function enter(zone, opts) {
    const p = P();
    if (phase !== 'street' || !zone || !p || p.inVehicle || p.alive === false) return false;
    phase = 'entering'; timer = 0; pending = zone; pendingAt = (opts && opts.at) || null;
    p.frozen = true;
    safe(() => p.character && p.character.move(0, 0, 0));
    safe(() => p.holsterWeapon());
    setPrompt(null);
    const u = ui(); if (u) safe(() => u.fade(1, FADE_OUT));
    sound('door_open');
    return true;
  }
  function finishEnter() {
    const zone = pending, p = P();
    pending = null;
    if (!zone || !p || p.alive === false) { phase = 'street'; if (p) p.frozen = false; const u = ui(); if (u) safe(() => u.fade(0, 0.3)); return; }
    cur = build(zone);
    const s = (pendingAt && cur.spec.arrive && cur.spec.arrive[pendingAt]) || cur.spec.spawn;
    pendingAt = null;
    safe(() => p.teleport(cur.ax + s.x, cur.ay + 0.05, cur.az + s.z, s.yaw));
    viewInterior(true);
    safe(() => game.cameraRig.snap(true));
    minimapNote(true, zone);
    const u = ui(), k = kindInfo(zone.shop);
    if (u) { safe(() => u.fade(0, FADE_IN)); safe(() => u.hud.showArea(k.brand || k.title, zone.poiLabel || k.title)); }
    p.frozen = false;
    phase = 'inside'; exitArmed = false; talking = false; seatI = 0; layerT = 0;
    stats.enters++;
    const left = closedIn(zone.id);
    if (left > 0) scareRoom(false, true);
    game.events.emit('interior:enter', { zone, kind: zone.shop });
  }
  /** Leave through a spec link (e.g. the cafe stair 'top') to zone.targets[id] = { x, y, z, yaw } instead of the door. */
  function leave(id) {
    const t = cur && cur.zone && cur.zone.targets && cur.zone.targets[id];
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z)) return false;
    if (!exit()) return false;
    leaveTarget = t; leaveId = id;
    return true;
  }
  function exit() {
    const p = P();
    if (phase !== 'inside' || !cur || !p) return false;
    leaveTarget = null; leaveId = null;
    if (hooks.isShopOpen && hooks.isShopOpen()) safe(() => hooks.closeShop(true));
    phase = 'leaving'; timer = 0;
    p.frozen = true;
    safe(() => p.character && p.character.move(0, 0, 0));
    setPrompt(null);
    const u = ui(); if (u) safe(() => u.fade(1, FADE_OUT));
    sound('door_close');
    return true;
  }
  function finishExit() {
    const p = P(), room = cur;
    const zone = room ? room.zone : null;
    disposeRoom();
    viewInterior(false);
    minimapNote(false);
    const d = zone && zone.door, lt = leaveTarget, lid = leaveId;
    leaveTarget = null; leaveId = null;
    if (p && lt) safe(() => p.teleport(lt.x, num(lt.y), lt.z, num(lt.yaw)));
    else if (p && d) safe(() => p.teleport(d.x + d.nx * 2.3, d.y, d.z + d.nz * 2.3, d.yaw));
    else if (p && zone) safe(() => p.teleport(zone.x, undefined, zone.z, zone.yaw));
    safe(() => game.cameraRig.snap(true));
    if (zone) zone.armed = false;
    const u = ui(); if (u) safe(() => u.fade(0, FADE_IN));
    if (p) p.frozen = false;
    phase = 'street';
    stats.exits++;
    game.events.emit('interior:exit', { zone, kind: zone && zone.shop, link: lid });
  }
  /** Instant cleanup without moving the player (death, arrest, new game, menu, teleported away). */
  function reset() {
    const was = phase !== 'street';
    const zone = cur ? cur.zone : pending;
    pending = null; pendingAt = null; leaveTarget = null; leaveId = null;
    if (hooks.isShopOpen && hooks.isShopOpen() && cur) safe(() => hooks.closeShop(true));
    disposeRoom();
    viewInterior(false);
    minimapNote(false);
    setPrompt(null);
    if (phase === 'entering' || phase === 'leaving') { const p = P(); if (p) p.frozen = false; }
    phase = 'street'; talking = false;
    if (was) game.events.emit('interior:exit', { zone, kind: zone && zone.shop });
  }

  // ------------------------------------------------------------------ staff
  const W = (lx, ly, lz) => [cur.ax + lx, cur.ay + ly, cur.az + lz];
  function talk() {
    const p = P();
    if (phase !== 'inside' || !cur || !cur.staff || cur.scared || !p) return false;
    if (hooks.isShopOpen && hooks.isShopOpen()) return false;
    const spec = cur.spec;
    if (spec.stand) safe(() => p.teleport(cur.ax + spec.stand.x, cur.ay + 0.05, cur.az + spec.stand.z, spec.stand.yaw));
    const v = spec.view;
    const view = v ? { position: W(...v.position), lookAt: W(...v.lookAt), fov: v.fov } : null;
    const ok = !!(hooks.openShop && safe(() => hooks.openShop(cur.zone, { view, kind: cur.kind, interior: true })));
    if (ok) { talking = true; safe(() => cur.staff.setPose('talk')); setPrompt(null); }
    return ok;
  }
  function scareRoom(shot, silent) {
    if (!cur) return;
    const first = !cur.scared;
    cur.scared = true;
    for (const ch of cur.people) safe(() => ch.setPose(ch.interiorRole === 'staff' && cur.kind !== 'hospital' ? 'hands_up' : 'cower'));
    if (hooks.isShopOpen && hooks.isShopOpen()) safe(() => hooks.closeShop(true));
    talking = false;
    setPrompt(null);
    if (silent) return;
    const zone = cur.zone;
    if (first || closedIn(zone.id) <= 0) {
      closedUntil.set(zone.id, now() + CLOSED_TIME);
      if (shopfronts) shopfronts.setArrow(zone.poi, 'closed');
      const u = ui(), k = kindInfo(zone.shop);
      if (u) safe(() => u.notify(`${k.staff} korktu! ${k.title} ${CLOSED_TIME} saniye kapalı.`, { seconds: 5 }));
    }
    if (shot && real(game.wanted) && typeof game.wanted.crime === 'function') {
      const p = P();
      safe(() => game.wanted.crime(shot === 'assault' ? 'assault' : 'gunfire', { position: p && p.position, reporter: cur.staff || null }));
    }
    game.events.emit('interior:threat', { zone, shot: !!shot });
  }
  function closedIn(id) { return Math.max(0, num(closedUntil.get(id), 0) - now()); }
  function seat() {
    if (!cur || !cur.spec.seats || !cur.spec.seats.length) return null;
    const s = cur.spec.seats[seatI++ % cur.spec.seats.length];
    return { x: cur.ax + s.x, y: cur.ay, z: cur.az + s.z, yaw: s.yaw };
  }

  // ------------------------------------------------------------------ city dressing
  function dressCity(entries) {
    if (shopfronts) { safe(() => shopfronts.dispose()); shopfronts = null; }
    shopfronts = safe(() => createShopfronts(game, entries)) || null;
    return shopfronts;
  }

  // ------------------------------------------------------------------ per frame
  function update(dt) {
    if (shopfronts) shopfronts.update(dt);
    arrowsT -= dt;
    if (arrowsT <= 0 && shopfronts) {
      arrowsT = 1;
      for (const [id, until] of closedUntil) if (until <= now()) { closedUntil.delete(id); shopfronts.setArrow(id, 'open'); }
    }
    if (phase === 'entering' || phase === 'leaving') {
      timer += dt;
      if (timer >= FADE_OUT + 0.05) { if (phase === 'entering') finishEnter(); else finishExit(); }
      return;
    }
    if (phase !== 'inside' || !cur) return;
    const p = P();
    if (!p || !p.position || p.alive === false) { reset(); return; }
    const px = p.position.x - cur.ax, py = p.position.y - cur.ay, pz = p.position.z - cur.az;
    if (Math.abs(px) > 40 || Math.abs(pz) > 40 || Math.abs(py) > 30 || p.inVehicle) { reset(); return; }   // moved away by something else
    lookTarget.set(p.position.x, p.position.y + 1.55, p.position.z);
    layerT -= dt;
    if (layerT <= 0) {
      layerT = 0.5;
      const ch = p.character; if (ch && ch.group) setLayer(ch.group, false);
      // staff / customers too: their avatar meshes can be swapped after creation (skins, LOD) onto layer 0 only
      for (let i = 0; i < cur.people.length; i++) { const g = cur.people[i].group; if (g) setLayer(g, true); }
    }
    const spec = cur.spec, open = !!(hooks.isShopOpen && hooks.isShopOpen());
    if (talking && !open) { talking = false; if (cur.staff && !cur.scared) safe(() => cur.staff.setPose(null)); }
    if (!cur.scared && p.weaponDrawn === true) scareRoom(false);
    if (game.mode !== 'play' || open) { setPrompt(null); return; }
    // exit door
    const ex = spec.exit, de = Math.hypot(px - ex.x, pz - ex.z);
    if (de > ex.r + 0.8) exitArmed = true;
    if (exitArmed && de < ex.r) { exit(); return; }
    // links (cafe: the stair up into the tower) — they work even when the staff is scared
    const links = spec.links;
    if (links && links.length) {
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        if (Math.hypot(px - l.x, pz - l.z) >= l.r || !(cur.zone.targets && cur.zone.targets[l.id])) continue;
        setPrompt(l.label, 'Çık');
        if (safe(() => game.input.pressed('interact')) === true) leave(l.id);
        return;
      }
    }
    // counter
    const t = spec.talk;
    const near = !!t && Math.hypot(px - t.x, pz - t.z) < t.r;
    if (near && cur.scared) setPrompt(null);
    else setPrompt(near ? kindInfo(cur.kind).talk : null);
    if (near && !cur.scared && safe(() => game.input.pressed('interact')) === true) talk();
  }

  function onShot(e) {
    if (phase !== 'inside' || !cur || !e) return;
    const p = P();
    if (p && e.owner && (e.owner === p.character || e.owner === p)) scareRoom('gunfire');
  }
  function onHit(e) {
    if (phase !== 'inside' || !cur || !e || !e.target) return;
    const p = P();
    if (cur.people.includes(e.target) && p && (e.owner === p.character || e.owner === p)) scareRoom('assault');
  }
  const ev = game.events;
  offs = [
    ev.on('combat:shot', onShot), ev.on('combat:hit', onHit),
    ev.on('player:wasted', reset), ev.on('player:busted', reset), ev.on('flow:newGame', reset), ev.on('flow:respawned', reset),
    ev.on('flow:menu', reset), ev.on('mission:started', () => { if (phase !== 'street') reset(); }),
  ];

  return {
    get phase() { return phase; },
    get inside() { return phase === 'inside'; },
    get zone() { return cur ? cur.zone : null; },
    get kind() { return cur ? cur.kind : null; },
    get staff() { return cur ? cur.staff : null; },
    get people() { return cur ? cur.people : []; },
    get anchor() { return cur ? { x: cur.ax, y: cur.ay, z: cur.az } : null; },
    get spec() { return cur ? cur.spec : null; },
    get scared() { return !!(cur && cur.scared); },
    get shopfronts() { return shopfronts; },
    stats,
    enter, exit, leave, reset, talk, closedIn, seat, dressCity,
    scare(shot) { scareRoom(shot || false); },
    update,
    dispose() {
      for (const off of offs) safe(off); offs = [];
      reset();
      if (shopfronts) { safe(() => shopfronts.dispose()); shopfronts = null; }
      for (const d of geoCache.values()) { if (d.body) d.body.dispose(); if (d.glow) d.glow.dispose(); }
      geoCache.clear();
      bodyMat.dispose(); glowMat.dispose();
    },
  };
}
