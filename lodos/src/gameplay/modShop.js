// modShop — San Andreas style car tuning ("Kaporta Ustası", TransFender-like) and Pay'n'Spray ("Hızlı Boya").
//
// Kaporta Ustası (TUNING_SITES, 3 drive-in bays, 2 Avrupa + 1 Anadolu): stop a car in the bay (not while the police are
//   chasing you) → car frozen, camera orbits it, the carousel menu opens (ui/modShopUI.js). Every option previews live
//   on the car; buying charges money and stores the part on the vehicle (vehicle.mods). Categories: paint (16 colours),
//   second colour (spoiler / scoop / skirts / rims), paint finish (metalik / mat / sedef / parlak — procedural paint),
//   rims (6 procedural designs), spoilers, hood scoops / blower, side skirts + kit, exhaust tips, window tint, neon
//   underglow, nitro (2 / 5 / 10 shots: N key / NİTRO button: forward boost + exhaust flame), hydraulics (G / ZIPLA:
//   hop, steer to tilt), bass boost (vehicle.bassBoost: audio/radio.js lowshelf follows the radio volume), suspension
//   lowering, engine (power ×1.12 / 1.25 / 1.4) and brakes (×1.15 / 1.3) through a per-vehicle handling clone (sim.H).
//   Visuals: gameplay/modParts.js (one extra draw call per tuned car, sharing the car's detail material).
// Hızlı Boya (SPRAY_SITES, 4 bays + the activities "Gökkuşağı" one): drive in → roll-down door closes, fade, car
//   repaired + repainted in a random colour, wanted level cleared — only when the police do not see you (wanted.state
//   !== 'pursuit'); SPRAY_COST ₺, the first visit is free.
// Street dressing: one merged unlit mesh for all portals (gameplay/siteSigns.js), ring markers + minimap badges
//   ('tuning', 'respray') only for sites within STREAM_R.
// API: sites { tuning: Site[], spray: Site[] } (Site = { id, name, kind, x, y, z, yaw }), apply(vehicle, mods),
//   modsOf(vehicle) → mods, visualOf(vehicle), session (null | { kind, site, vehicle }), openGarage(siteId?) → bool,
//   closeGarage(), respray(siteId?) → bool, fireNitro() → bool, hop() → bool, nitro { active, t },
//   ui (garage menu), hud, stats { tuned, sprays, buys }, reset().
// Events: 'mod:bought' { vehicle, cat, option, cost }, 'mod:respray' { vehicle, cost, cleared }, 'mod:nitro' { vehicle },
//   'mod:hop' { vehicle }, 'mod:garage' { open, site }.
// Save: 'modShop' { sprayUsed: bool } (first spray free). Vehicle mods persist in property garages (gameplay/property.js).
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { MOD_CATS, TUNING_SITES, SPRAY_SITES, SPRAY_COST, PAINTS, ENGINE_GAIN, BRAKE_GAIN, NITRO_TIME, NITRO_ACCEL, cleanMods } from './modData.js';
import { createModVisual } from './modParts.js';
import { buildBooth, buildDoor, siteMaterial } from './siteSigns.js';
import { Kit } from '../world/buildingSigns.js';
import { createModShopUI, createModHud } from '../ui/modShopUI.js';
import { registerPlaceIcons, addBadgeBlip } from './placeIcons.js';

const SAVE = 'modShop';
const STREAM_R = 160, BAY_R = 3.2;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const lira = (n) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₺`;
const _f = new CANNON.Vec3(), _rp = new CANNON.Vec3(), _zero = new CANNON.Vec3();

/** Nearest lot bay (else kerb slot) to a hint → { x, y, z, yaw }. */
export function resolveBay(world, hint, preferLot = true) {
  const L = world && world.layout, spots = L && L.parkingSpots;
  const [hx, hz] = hint;
  let best = null, bd = Infinity;
  if (Array.isArray(spots)) {
    for (let pass = 0; pass < 2 && !best; pass++) {
      for (const s of spots) {
        if (pass === 0 && preferLot && s.kind !== 'lot') continue;
        const d = (s.x - hx) ** 2 + (s.z - hz) ** 2;
        if (d < bd && d < 80 * 80) { bd = d; best = s; }
      }
    }
  }
  const x = best ? best.x : hx, z = best ? best.z : hz;
  const y = num(world && typeof world.heightAt === 'function' ? world.heightAt(x, z) : 0);
  return { x, y, z, yaw: best ? best.yaw : 0, spot: best ? best.id : -1 };
}

export function createModShop(game) {
  const sites = { tuning: [], spray: [] };
  const tracked = new Set();                 // vehicles with a visual
  const stats = { tuned: 0, sprays: 0, buys: 0 };
  const nitro = { active: false, t: 0, vehicle: null };
  let ui = null, hud = null, signs = null, door = null, offs = [], session = null, preview = null, prevColor = null;
  let sprayUsed = false, tick = 0, hopCool = 0, sprayT = 0, sprayStage = 0, sprayInfo = null, armedSite = null;

  const safe = (fn) => { try { return fn(); } catch (err) { if (game._report) game._report('modShop', 'hook', err); return undefined; } };
  const u = () => (real(game.ui) ? game.ui : null);
  const notify = (t, s) => { const x = u(); if (x) safe(() => x.notify(t, { seconds: s || 4 })); };
  const sound = (n, o) => safe(() => game.audio.play(n, o));
  const P = () => game.player;
  const carOK = (v) => !!v && !v.isBoat && !v.isBike && v.alive !== false && v.def && v.def.body !== 'tank' && !v.def.aircraft;

  // ------------------------------------------------------------------ vehicle mods
  function visualOf(v) { return v && v._modVis ? v._modVis : null; }
  function modsOf(v) { return (v && v.mods) || {}; }
  /** Store + show mods on a vehicle (visual parts, handling, bass, nitro charges). */
  function apply(v, mods) {
    if (!v || !v.model) return false;
    const m = cleanMods(mods);
    v.mods = m;
    if (typeof m.color === 'number' && m.color !== v.color) safe(() => v.setColor(m.color));
    show(v, m);
    applyHandling(v, m);
    v.bassBoost = m.bass ? 1 : 0;
    if (Object.keys(m).length) stats.tuned = Math.max(stats.tuned, tracked.size);
    return true;
  }
  function show(v, m) {
    const needs = !!(m.wheel || m.spoiler || m.scoop || m.skirt || m.exhaust || m.finish || m.tint || m.neon || m.lower || m.nitro || m.color2);
    let vis = visualOf(v);
    if (!vis && !needs) return;
    if (!vis) { vis = safe(() => createModVisual(v)); if (!vis) return; v._modVis = vis; tracked.add(v); }
    safe(() => vis.apply(m));
  }
  function applyHandling(v, m) {
    const sim = v.sim, H0 = v.handling;
    if (!sim || !H0 || !H0.drive || v.isBoat) return;
    const e = ENGINE_GAIN[m.engine || 0] || 1, b = BRAKE_GAIN[m.brakes || 0] || 1;
    if (e === 1 && b === 1) { sim.H = H0; return; }
    sim.H = { ...H0, drive: { ...H0.drive, power: H0.drive.power * e }, brake: { ...H0.brake, force: H0.brake.force * b } };
  }
  function dropVisual(v) {
    const vis = visualOf(v);
    if (vis) safe(() => vis.dispose());
    if (v) v._modVis = null;
    tracked.delete(v);
  }

  // ------------------------------------------------------------------ sites
  function resolveSites() {
    const w = game.world;
    for (const s of TUNING_SITES) sites.tuning.push({ ...resolveBay(w, s.hint), id: s.id, name: s.name, side: s.side, kind: 'tuning', marker: null, blip: null });
    for (const s of SPRAY_SITES) sites.spray.push({ ...resolveBay(w, s.hint), id: s.id, name: s.name, side: s.side, kind: 'spray', marker: null, blip: null });
    // one merged mesh for every portal
    const kit = new Kit();
    for (const s of sites.tuning) buildBooth(kit, s, 'tuning');
    for (const s of sites.spray) buildBooth(kit, s, 'spray');
    const g = kit.build();
    if (g) {
      signs = new THREE.Mesh(g, siteMaterial());
      signs.name = 'modshop-portals'; signs.castShadow = true; signs.receiveShadow = false; signs.matrixAutoUpdate = false;
      game.scene.add(signs);
    }
    const dk = new Kit(); buildDoor(dk, 2.84, 3.1);
    const dg = dk.build();
    if (dg) { dg.translate(0, -3.1, 0); door = new THREE.Mesh(dg, siteMaterial()); door.visible = false; door.name = 'modshop-door'; game.scene.add(door); }
    // static blips (badges) for every site, created once
    const x = u();
    if (x && x.blips) {
      for (const s of sites.tuning) s.blip = safe(() => addBadgeBlip(x.blips, { target: { x: s.x, z: s.z }, type: 'shop', badge: 'tuning', label: s.name, tag: 'modshop' })) || null;
      for (const s of sites.spray) s.blip = safe(() => addBadgeBlip(x.blips, { target: { x: s.x, z: s.z }, type: 'shop', badge: 'respray', label: s.name, tag: 'modshop' })) || null;
    }
  }
  function streamMarkers(px, pz) {
    if (!real(game.markers)) return;
    for (const list of [sites.tuning, sites.spray]) for (const s of list) {
      const d = Math.hypot(px - s.x, pz - s.z), want = d < STREAM_R;
      if (want && !s.marker) s.marker = safe(() => game.markers.add({ position: { x: s.x, y: s.y, z: s.z }, type: 'ring', radius: BAY_R * 0.8, color: s.kind === 'spray' ? 0x0a84ff : 0xe2a640, tag: 'modshop' })) || null;
      else if (!want && s.marker) { safe(() => s.marker.remove()); s.marker = null; }
    }
  }
  const siteById = (id) => sites.tuning.concat(sites.spray).find((s) => s.id === id) || null;
  function nearestSite(list, x, z) { let b = null, bd = Infinity; for (const s of list) { const d = Math.hypot(x - s.x, z - s.z); if (d < bd) { bd = d; b = s; } } return b; }

  // ------------------------------------------------------------------ garage session
  function catsFor(v) {
    const vis = visualOf(v);
    const hasPaint = vis ? vis.hasPaintMesh : !!safe(() => { const m = v.model.group.children.find((c) => c.isMesh && c.material && c.material.name === 'vehicle-paint'); return m && m.geometry.index && m.geometry.index.count > 0; });
    return MOD_CATS.filter((c) => !(c.needs === 'paintMesh' && !hasPaint)).map((c) => ({ id: c.id, name: c.name }));
  }
  function optionsFor(catId) {
    const c = MOD_CATS.find((k) => k.id === catId), v = session && session.vehicle;
    if (!c || !v) return [];
    const m = modsOf(v);
    return c.options.map((o) => {
      let eq;
      if (c.key === 'color') eq = v.color === o.value;
      else if (c.key === 'nitro') eq = false;
      else eq = (m[c.key] ?? null) === o.value;
      const desc = c.key === 'nitro' && m.nitro ? `${o.desc ? o.desc + ' · ' : ''}Şu an ${m.nitro} atım` : o.desc;
      return { id: o.id, name: o.name, price: o.price, value: o.value, color: o.color, desc, equipped: eq };
    });
  }
  function previewOpt(catId, opt) {
    const c = MOD_CATS.find((k) => k.id === catId), v = session && session.vehicle;
    if (!c || !v || !opt) return;
    preview = { ...modsOf(v) };
    if (c.key === 'color') { safe(() => v.model.setColor(opt.value)); return; }
    safe(() => v.model.setColor(v.color));
    if (opt.value === null || opt.value === undefined) delete preview[c.key]; else preview[c.key] = opt.value;
    show(v, preview);
    if (c.key === 'neon' || c.key === 'hydraulics' || c.key === 'lower') sound('ui_hover', { volume: 0.5 });
  }
  function buy(catId, opt) {
    const c = MOD_CATS.find((k) => k.id === catId), v = session && session.vehicle, p = P();
    if (!c || !v || !p || !opt) return { ok: false, msg: 'Araç yok.' };
    if (num(p.money) < opt.price) return { ok: false, msg: `${lira(opt.price)} lazım. Usta veresiye çalışmıyor.` };
    if (opt.price > 0) safe(() => p.addMoney(-opt.price));
    const m = { ...modsOf(v) };
    if (c.key === 'color') { safe(() => v.setColor(opt.value)); m.color = opt.value; }
    else if (opt.value === null || opt.value === undefined) delete m[c.key];
    else m[c.key] = opt.value;
    apply(v, m);
    stats.buys++;
    game.events.emit('mod:bought', { vehicle: v, cat: catId, option: opt.id, cost: opt.price });
    return { ok: true, msg: opt.price > 0 ? `${opt.name} takıldı: −${lira(opt.price)}` : `${opt.name} takıldı.` };
  }
  function openGarage(siteId) {
    const p = P(), v = p && p.vehicle;
    if (session || !carOK(v)) return false;
    const site = (siteId && siteById(siteId)) || nearestSite(sites.tuning, v.position.x, v.position.z);
    if (!site) return false;
    if (!ui) ui = createModShopUI(game);
    session = { kind: 'tuning', site, vehicle: v };
    prevColor = v.color;
    p.frozen = true;
    safe(() => { v.body.velocity.set(0, 0, 0); v.body.angularVelocity.set(0, 0, 0); });
    camA = v.yaw + 0.9; camShot(v, 0.6);
    if (site.marker) site.marker.visible = false;
    ui.open({
      title: 'Kaporta Ustası', kicker: site.name.split(' · ')[1] ? `Lodos Tuning · ${site.name.split(' · ')[1]}` : 'Lodos Tuning',
      cats: catsFor(v), options: optionsFor, onSelect: previewOpt, onBuy: buy, onClose: () => closeGarage(true),
    });
    sound('door_open');
    game.events.emit('mod:garage', { open: true, site });
    return true;
  }
  // garage camera: a slow orbit that keeps the car in the upper half of the screen (the menu sheet covers the bottom)
  let camA = 0;
  const camPos = [0, 0, 0], camLook = [0, 0, 0], camSpec = { position: camPos, lookAt: camLook, fov: 50, blend: 0 };
  function camShot(v, blend) {
    const R = Math.max(6, v.def.length * 1.35 + 1.6);
    camPos[0] = v.position.x + Math.sin(camA) * R; camPos[1] = v.position.y + 3.3; camPos[2] = v.position.z + Math.cos(camA) * R;
    camLook[0] = v.position.x; camLook[1] = v.position.y - 1.25; camLook[2] = v.position.z;
    camSpec.blend = blend || 0;
    safe(() => game.cameraRig.cinematic(camSpec));
  }
  function closeGarage(fromUI) {
    if (!session || session.kind !== 'tuning') return;
    const v = session.vehicle, site = session.site;
    session = null; preview = null;
    if (!fromUI && ui && ui.isOpen) ui.close(true);
    if (v) { safe(() => v.model.setColor(v.color)); show(v, modsOf(v)); }
    const p = P(); if (p) p.frozen = false;
    safe(() => game.cameraRig.endCinematic(0.6));
    if (site && site.marker) site.marker.visible = true;
    armedSite = site;
    sound('door_close');
    game.events.emit('mod:garage', { open: false, site });
  }

  // ------------------------------------------------------------------ Hızlı Boya
  function respray(siteId) {
    const p = P(), v = p && p.vehicle;
    if (session || !v || v.isBoat || v.alive === false) return false;
    const site = (siteId && siteById(siteId)) || nearestSite(sites.spray, v.position.x, v.position.z);
    const w = real(game.wanted) ? game.wanted : null;
    if (w && num(w.level) > 0 && w.state === 'pursuit') { notify('Polis seni görüyor. Usta kepengi indirmiyor — önce izini kaybettir.'); sound('ui_back'); return false; }
    const free = !sprayUsed;
    if (!free && num(p.money) < SPRAY_COST) { notify(`Boya ${lira(SPRAY_COST)}. Cebin boş.`); sound('ui_back'); return false; }
    session = { kind: 'spray', site, vehicle: v };
    sprayT = 0; sprayStage = 0; sprayInfo = { free, wanted: w ? num(w.level) : 0 };
    p.frozen = true;
    safe(() => { v.body.velocity.set(0, 0, 0); v.body.angularVelocity.set(0, 0, 0); });
    if (door && site) {
      const c = Math.cos(site.yaw), s = Math.sin(site.yaw);
      door.position.set(site.x + s * -2.75, site.y + 3.1, site.z + c * -2.75);
      door.rotation.set(0, site.yaw, 0);
      door.scale.set(1, 0.02, 1);
      door.visible = true;
    }
    sound('door_close');
    return true;
  }
  function updateSpray(dt) {
    const s = session, v = s.vehicle, p = P();
    sprayT += dt;
    if (door) door.scale.y = sprayStage < 2 ? Math.min(1, 0.02 + sprayT / 1.2) : Math.max(0.02, 1 - (sprayT - 2.45) / 0.8);
    if (sprayStage === 0 && sprayT >= 1.3) { sprayStage = 1; const x = u(); if (x) safe(() => x.fade(1, 0.35)); }
    if (sprayStage === 1 && sprayT >= 1.75) {
      sprayStage = 2;
      if (v && v.alive !== false) {
        safe(() => v.repair());
        let c = v.color;
        for (let i = 0; i < 6 && c === v.color; i++) c = PAINTS[Math.floor(safe(() => game.rng.next()) * PAINTS.length) % PAINTS.length][0];
        safe(() => v.setColor(c));
        if (v.mods && typeof v.mods.color === 'number') v.mods.color = c;
        show(v, modsOf(v));
      }
      const w = real(game.wanted) ? game.wanted : null;
      const cleared = !!w && num(w.level) > 0;
      if (w) safe(() => { if (num(w.level) > 0) w.clear(); });
      const cost = sprayInfo.free ? 0 : SPRAY_COST;
      if (cost && p) safe(() => p.addMoney(-cost));
      sprayUsed = true; safe(() => game.save.set(SAVE, { sprayUsed: true }));
      stats.sprays++;
      sound('reload');
      game.events.emit('mod:respray', { vehicle: v, cost, cleared });
      sprayInfo.cost = cost; sprayInfo.cleared = cleared;
    }
    if (sprayStage === 2 && sprayT >= 2.3) { sprayStage = 3; const x = u(); if (x) safe(() => x.fade(0, 0.5)); }
    if (sprayStage === 3 && sprayT >= 3.3) {
      if (door) door.visible = false;
      if (p) p.frozen = false;
      armedSite = s.site;
      session = null;
      const i = sprayInfo;
      notify(i.cost ? `Yeni boya, sıfır kaporta: −${lira(i.cost)}${i.cleared ? ' · Polis izini kaybetti.' : ''}` : `İlk boya bizden!${i.cleared ? ' Polis izini kaybetti.' : ''}`, 5);
    }
  }

  // ------------------------------------------------------------------ nitro / hydraulics
  function fireNitro() {
    const p = P(), v = p && p.vehicle;
    if (!v || session || nitro.active || !v.mods || !(v.mods.nitro > 0) || v.alive === false) return false;
    v.mods.nitro -= 1;
    if (v.mods.nitro <= 0) delete v.mods.nitro;
    nitro.active = true; nitro.t = NITRO_TIME; nitro.vehicle = v;
    sound('engine_start', { volume: 0.7, pitch: 1.7 });
    safe(() => game.cameraRig.shake(0.25, 0.5));
    game.events.emit('mod:nitro', { vehicle: v });
    return true;
  }
  function hop() {
    const p = P(), v = p && p.vehicle;
    if (!v || session || !v.mods || !v.mods.hydraulics || hopCool > 0 || v.alive === false || !v.body) return false;
    if (num(v.wheelsOnGround, 4) < 2) return false;
    hopCool = 0.55;
    const b = v.body, m = num(b.mass, 1400), steer = num(v.controls && v.controls.steer);
    // + steer = right; local +X is the vehicle's LEFT → the right side is −X in local space
    const side = -steer * v.def.width * 0.45, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    _rp.set(side * c, 0, -side * s);
    _f.set(0, m * (Math.abs(steer) > 0.3 ? 3.4 : 4.4), 0);
    safe(() => { b.wakeUp(); b.applyImpulse(_f, _rp); });
    sound('land', { volume: 0.8, pitch: 0.7 });
    game.events.emit('mod:hop', { vehicle: v });
    return true;
  }

  // ------------------------------------------------------------------ hooks
  function load() { const d = safe(() => game.save.get(SAVE, null)); sprayUsed = !!(d && d.sprayUsed); }
  function reset() {
    sprayUsed = false; safe(() => game.save.set(SAVE, { sprayUsed: false }));
    if (session && session.kind === 'tuning') closeGarage(false);
    nitro.active = false;
  }
  function init() {
    load();
    registerPlaceIcons();
    safe(resolveSites);
    const ev = game.events;
    offs = [
      ev.on('vehicle:despawned', (e) => { if (e && e.vehicle) dropVisual(e.vehicle); }),
      ev.on('flow:newGame', reset),
      ev.on('flow:continued', load),
      ev.on('player:wasted', () => { if (session && session.kind === 'tuning') closeGarage(false); nitro.active = false; }),
      ev.on('player:busted', () => { if (session && session.kind === 'tuning') closeGarage(false); nitro.active = false; }),
      ev.on('player:exitVehicle', () => { nitro.active = false; }),
    ];
  }
  function fixedUpdate() {
    if (!nitro.active) return;
    const v = nitro.vehicle, b = v && v.body;
    if (!b || v.alive === false || (P() && P().vehicle !== v)) { nitro.active = false; return; }
    const m = num(b.mass, 1400);
    _f.set(Math.sin(v.yaw) * m * NITRO_ACCEL, 0, Math.cos(v.yaw) * m * NITRO_ACCEL);
    b.applyForce(_f, _zero);                     // relative point = centre of mass (cannon-es: not a world position)
  }
  const vs = { night: 0, boost: false, time: 0, pivotsFresh: true };
  function update(dt) {
    const p = P();
    hopCool = Math.max(0, hopCool - dt);
    if (nitro.active) { nitro.t -= dt; if (nitro.t <= 0) nitro.active = false; }
    // visuals
    vs.night = real(game.sky) ? num(game.sky.nightFactor) : 0;
    vs.time = num(game.time && game.time.elapsed);
    for (const v of tracked) {
      if (!v.model || v._disposed) { tracked.delete(v); continue; }
      vs.boost = nitro.active && nitro.vehicle === v;
      v._modVis.update(dt, vs);
    }
    if (session && session.kind === 'spray') { updateSpray(dt); return; }
    if (session && session.kind === 'tuning') {
      const v = session.vehicle;
      if (!p || p.vehicle !== v || v.alive === false || game.mode !== 'play') { closeGarage(false); return; }
      session.t = num(session.t) + dt;
      if (session.t > 0.7) { camA = v.yaw + 0.9 * Math.cos((session.t - 0.7) * 0.3); camShot(v, 0); }   // sweep the front half (the portal is behind)
      return;
    }
    // HUD buttons
    const v = p && p.vehicle;
    if (!hud) hud = safe(() => createModHud(game)) || null;
    if (hud) {
      const m = v && v.mods;
      hud.setButtons({ nitro: m && m.nitro > 0 ? m.nitro : nitro.active ? 0 : null, nitroOn: nitro.active, hydro: !!(m && m.hydraulics) }, { onNitro: fireNitro, onHydro: hop });
    }
    // bays
    tick -= dt;
    if (tick > 0 || !p || !p.position || game.mode !== 'play' || p.alive === false) return;
    tick = 0.15;
    const px = p.position.x, pz = p.position.z;
    streamMarkers(px, pz);
    if (armedSite && Math.hypot(px - armedSite.x, pz - armedSite.z) > BAY_R + 3) armedSite = null;
    if (!v || !p.inVehicle) return;
    const slow = Math.abs(num(v.speed)) < 2.2;
    for (const s of sites.tuning) {
      if (s === armedSite || Math.hypot(px - s.x, pz - s.z) > BAY_R || !slow) continue;
      if (!carOK(v)) { notify('Usta yalnızca otomobile bakar.'); armedSite = s; continue; }
      const w = real(game.wanted) ? game.wanted : null;
      if (w && num(w.level) > 0) { notify('Peşinde polis varken usta kapıyı açmaz.'); armedSite = s; continue; }
      if (real(game.missions) && game.missions.active === true) { notify('Görev bitince gel, usta bekler.'); armedSite = s; continue; }
      openGarage(s.id);
      return;
    }
    for (const s of sites.spray) {
      if (s === armedSite || Math.hypot(px - s.x, pz - s.z) > BAY_R || !slow) continue;
      armedSite = s;
      respray(s.id);
      return;
    }
  }
  function frameUpdate(realDt) { if (ui) ui.update(realDt); }

  const api = {
    name: 'modShop',
    init, fixedUpdate, update, frameUpdate, reset,
    sites, stats, nitro, apply, modsOf, visualOf, openGarage, closeGarage: () => closeGarage(false), respray, fireNitro, hop,
    get session() { return session; },
    get ui() { return ui; },
    get hud() { return hud; },
    get sprayUsed() { return sprayUsed; },
    dispose() {
      for (const off of offs) off(); offs = [];
      if (session && session.kind === 'tuning') closeGarage(false);
      for (const v of [...tracked]) dropVisual(v);
      for (const list of [sites.tuning, sites.spray]) for (const s of list) { if (s.marker) safe(() => s.marker.remove()); s.marker = null; }
      const x = u(); if (x && x.blips) safe(() => x.blips.clear('modshop'));
      if (signs) { game.scene.remove(signs); signs.geometry.dispose(); signs = null; }
      if (door) { game.scene.remove(door); door.geometry.dispose(); door = null; }
      if (ui) ui.dispose(); if (hud) hud.dispose();
    },
  };
  return api;
}
