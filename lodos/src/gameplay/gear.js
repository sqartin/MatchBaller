// gear — system 'gear' (registered after 'stadium'): the SA-style extras the player can use — PARAŞÜT (parachute),
// JETPACK and BİSİKLET (bicycles). Helpers: gearParachute.js, gearJetpack.js, gearBicycle.js, gearUI.js (HUD:
// altimeter, touch plates, key hints); character hooks in entities/characters.js (gearMotor / gearPose / gearMove /
// resetFall) and the pose layer entities/characterAnimGear.js; bicycle models entities/vehicleModelBicycle.js.
//
// Parachute: an item (game.save 'gear' { chute }) — given automatically when the player bails out of a flying aircraft
//   (F / "Paraşütle atla" while airborne: entities/playerVehicle.js asks bailOut()), found on high places (Galata
//   Kulesi gallery, the four Boğaz / FSM bridge tower tops, Kız Kulesi balcony, the roofs of the three tallest towers) or bought at the airport hangar
//   (150 ₺). Any fall faster than 9 m/s with more than 20 m below starts the freefall (skydive pose, stick = dive / turn);
//   "Paraşüt aç" (Space / the big plate) opens the canopy; without a parachute the fall ends in a crash (or a swim).
//   Galata Kulesi has a ticket lift ("Kuleye çık" plate at the door, "Aşağı in" on the gallery) so the jump is reachable.
// Jetpack: dev menu, or hidden pickups at Poyraz Askeri Bölgesi (helipad) and behind Hangar 2 at the airport. Space /
//   YUKARI = up, Ctrl·X / AŞAĞI = down, stick = fly, no input = hover; pistol / SMG can be fired while flying (long
//   guns are swapped for them). "Jetpack'i çıkar" plate on the ground drops it; entering a vehicle drops it too; lost
//   on death. Police treat the wearer like anyone on foot.
// Bicycles: Kumru (city), Çekirge (BMX), Karaca (MTB) — parked at bike racks (sahil, parks, ferry piers, Belgrad trail
//   head) and in the dev menu "Araç" tab; see gearBicycle.js for pedalling / mashing / bunny hop / surfaces.
//
// API (game.gear)
//   hasParachute, giveParachute(silent?), parachute ('none'|'fall'|'open'), openParachute() → bool
//   jetpack (bool worn), jetpackFlying, equipJetpack(on = true) → bool
//   altitude (m above ground / sea of the player, 10 Hz), bicycles (gearBicycle instance)
//   bailOut(aircraft) → bool, bailHint(aircraft) → text|null       (entities/playerVehicle.js)
//   skydive(height = 600) → bool      dev: the player is put `height` m above the ground with a parachute, in freefall
//   dev(action)                       'chute' | 'jetpack' | 'skydive' | 'plane' | 'unchute'
//   spots                             [{ kind 'chute'|'jet'|'rack'|'lift', x, y, z, ... }] (tests / minimap)
// Events: 'gear:parachute' { state }, 'gear:landed' { kind 'ground'|'water'|'crash', impact }, 'gear:jetpack' { on },
//   'gear:pickup' { kind }.
import * as THREE from 'three';
import { GROUPS } from '../core/config.js';
import { createParachute, createPackModel } from './gearParachute.js';
import { createJetpack } from './gearJetpack.js';
import { createBicycles } from './gearBicycle.js';
import { createGearUI } from './gearUI.js';
import { GeoBuilder } from '../entities/vehicleModelGeo.js';

const H0 = 0.92;                 // character body origin above the feet (characters.js)
const FALL_VY = -9, FALL_AGL = 20;
const BAIL_AGL = 25;
const CHUTE_PRICE = 150;
const real = (s) => !!s && s.isStub !== true;
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const RAY = { mask: GROUPS.STATIC | GROUPS.VEHICLE | GROUPS.PROP };
const _from = new THREE.Vector3(), _to = new THREE.Vector3(), _v = new THREE.Vector3();
const LONG = { shotgun: 1, rifle: 1, sniper: 1, rocket: 1 };
const BTN_BIKE = Object.freeze(['pedal', 'hop']), BTN_JET = Object.freeze(['up', 'down']), BTN_OPEN = Object.freeze(['open']);
const TXT = {
  chuteGot: 'Paraşüt aldın — yüksekten atla, havada PARAŞÜT AÇ', chuteBail: 'Paraşüt kuşandın — PARAŞÜT AÇ ile aç',
  noChute: 'Paraşütün yok!', jetGot: 'Jetpack kuşandın — YUKARI ile kalk', jetOff: 'Jetpack bırakıldı', jetLost: 'Jetpack araca sığmadı, yere bırakıldı',
  long: 'Jetpack ile yalnızca tabanca / hafif makineli', buy: 'Paraşüt satın al', buySub: CHUTE_PRICE + ' ₺', noMoney: 'Paran yetmiyor',
  lift: 'Kuleye çık', liftSub: 'Galata Kulesi · 20 ₺', down: 'Aşağı in', bail: 'Paraşütle atla', jetRemove: "Jetpack'i çıkar",
};

/** Bike rack: three hoop stands on a rail, local frame: x along the row, each hoop in a z-y plane (bikes park across). */
function rackGeometry() {
  const b = new GeoBuilder();
  b.color(0.16, 0.25, 0.42);
  b.cyl(-1.5, 0.04, 0, 1.5, 0.04, 0, 0.035, 0.035, 6);
  for (const x of [-1, 0, 1]) {
    b.cyl(x, 0.02, -0.35, x, 0.62, -0.35, 0.026, 0.026, 6);
    b.cyl(x, 0.02, 0.35, x, 0.62, 0.35, 0.026, 0.026, 6);
    b.torus(x, 0.62, 0, 0, 0, 1, 0, 1, 0, 0.35, 0.026, 12, 4);
  }
  return b.build();
}

export function createGear(game) {
  let hasChute = false, altitude = NaN, altT = 0, windSnd = null;
  let inited = false, spotsT = 0;
  const keys = { down: false };
  const offs = [];
  const para = createParachute(game, H0);
  const jet = createJetpack(game, H0);
  const bikes = createBicycles(game);
  const bikeCtl = { mash: false, hop: false };
  let ui = null;
  const spots = [];
  const ev = { state: 'none' }, evLand = { kind: '', impact: 0 }, evJet = { on: false }, evPick = { kind: '' };
  let rackGeo = null, rackMat = null, pickMat = null;
  let claim = null;          // current eventUI claim key

  const player = () => (real(game.player) ? game.player : null);
  const char = () => { const p = player(); return p ? p.character : null; };
  const notify = (t, s = 3.5) => { try { game.ui.notify(t, { seconds: s }); } catch (e) { /* optional */ } };
  const play = (n, o) => { try { game.audio.play(n, o); } catch (e) { /* optional */ } };
  const save = () => { try { game.save.set('gear', { chute: hasChute }); } catch (e) { /* optional */ } };

  /** Height of the ground (or the sea) under a point, by a physics ray (falls back to world.heightAt). */
  function groundBelow(x, y, z) {
    _from.set(x, y, z); _to.set(x, y - 2000, z);
    const hit = real(game.physics) ? game.physics.raycast(_from, _to, RAY) : null;
    let gy = hit ? hit.point.y : num(real(game.world) && typeof game.world.heightAt === 'function' ? game.world.heightAt(x, z) : 0);
    const cs = game.characters;
    if (real(cs) && typeof cs.waterColumn === 'function' && num(cs.waterColumn(x, z)) > 1.2) gy = Math.max(gy, num(cs.seaLevel, -0.5));
    return gy;
  }

  para.onLand = (kind, impact) => {
    evLand.kind = kind; evLand.impact = impact;
    game.events.emit('gear:landed', evLand);
    if (kind === 'ground') play('land', { volume: 0.8 });
    ev.state = 'none'; game.events.emit('gear:parachute', ev);
  };

  // ------------------------------------------------------------------ parachute / jetpack control
  function startFall(ch) {
    if (!para.startFall(ch, hasChute)) return false;
    if (hasChute) { hasChute = false; save(); }           // the pack is on the way down now (used or lost)
    para.setPack(ch, para.withChute);
    if (!para.withChute) notify(TXT.noChute, 2.5);
    ev.state = 'fall'; game.events.emit('gear:parachute', ev);
    return true;
  }

  function openChute() {
    const ch = char();
    if (!para.open()) return false;
    play('door_open', { volume: 0.7, pitch: 0.6 });
    play('splash', { volume: 0.25, pitch: 1.8 });
    try { game.cameraRig.shake(0.35, 0.4); game.input.vibrate([20, 30, 40]); } catch (e) { /* optional */ }
    if (ch) para.setPack(ch, false);
    ev.state = 'open'; game.events.emit('gear:parachute', ev);
    return true;
  }

  function equipJet(on) {
    const ch = char(), p = player();
    if (!ch || !p) return false;
    if (on) {
      if (p.inVehicle) return false;
      if (para.state !== 'none') para.cancel(ch);
      jet.equip(ch);
      para.setPack(ch, false);
      notify(TXT.jetGot);
    } else jet.unequip(ch);
    evJet.on = !!on; game.events.emit('gear:jetpack', evJet);
    return true;
  }

  function dropJet(msg) {
    const ch = char();
    const p = ch ? ch.position : null;
    equipJet(false);
    if (p) addSpot({ kind: 'jet', x: p.x + 0.8, y: p.y, z: p.z + 0.4, once: true });
    if (msg) notify(msg, 2.5);
  }

  // ------------------------------------------------------------------ spots (pickups, lift, racks)
  function addSpot(s) {
    s.mesh = null; s.taken = false; s.t = 0; s.active = false;
    if (s.y === undefined) s.y = groundBelow(s.x, 600, s.z);
    spots.push(s);
    return s;
  }

  function initSpots() {
    const w = game.world, L = real(w) ? w.layout : null;
    if (!L) return;
    // Galata Kulesi: gallery pickup + ticket lift
    const gal = (L.landmarks || []).find((l) => l.type === 'galata_tower');
    if (gal) {
      const gy = num(w.heightAt(gal.x, gal.z)), yaw = num(gal.yaw), dx = Math.sin(yaw), dz = Math.cos(yaw);
      const top = gy + 48.05;
      addSpot({ kind: 'lift', x: gal.x + dx * 10.6, y: gy, z: gal.z + dz * 10.6, ty: top, tx: gal.x + dx * 8.7, tz: gal.z + dz * 8.7, yaw, r: 2.4 });
      addSpot({ kind: 'liftDown', x: gal.x + dx * 8.7, y: top, z: gal.z + dz * 8.7, tx: gal.x + dx * 12, tz: gal.z + dz * 12, ty: gy, yaw: yaw + Math.PI, r: 2.2 });
      addSpot({ kind: 'chute', x: gal.x - dz * 8.7, y: top, z: gal.z + dx * 8.7 });
    }
    // roofs of the three tallest towers (height resolved by a ray when the player first comes near)
    const tall = (L.buildings || []).filter((b) => b && b.style === 'tower' && b.height > 60).sort((a, b) => b.height - a.height).slice(0, 3);
    for (const b of tall) addSpot({ kind: 'chute', x: b.x, y: num(b.height), z: b.z, lazyY: num(b.height) + 30 });
    // bridge tower tops (one leg each)
    for (const br of L.bridges || []) {
      for (const t of br.towers || []) addSpot({ kind: 'chute', x: t.x, y: num(br.towerHeight, 160) + 0.05, z: t.z + num(br.legOffset, 12) });
    }
    // airport: parachute counter at the hangar, jetpack behind Hangar 2; military helipad jetpack
    const ap = (L.airports || [])[0];
    const hang = ap && ap.hangars && ap.hangars.length ? ap.hangars : null;
    const poi = (n) => (typeof w.poi === 'function' ? w.poi(n) : null);
    const hp = poi('airport_hangar') || (hang ? { x: hang[0].door.x, z: hang[0].door.z } : null);
    if (hp) addSpot({ kind: 'chute', buy: CHUTE_PRICE, x: hp.x + 6, z: hp.z + 4 });
    if (hang) { const h = hang[Math.min(1, hang.length - 1)]; addSpot({ kind: 'jet', x: h.x + h.w / 2 + 3, z: h.z - h.d / 4 }); }
    const mb = (L.militaryBases || [])[0];
    if (mb && mb.helipad) addSpot({ kind: 'jet', x: mb.helipad.x + 3, z: mb.helipad.z + 2 });
    // bike racks near sea fronts / parks / piers (+ the Belgrad trail head for the MTB)
    const RACKS = [['ferry_pier', 'kumru'], ['viewpoint_kiz_kulesi', 'kumru'], ['beach_club', 'kumru'], ['viewpoint_3', 'karaca'], ['clock_square', 'cekirge'],
      ['safehouse', 'cekirge'], ['viewpoint', 'karaca'], ['viewpoint_2', 'kumru'], ['marina_workshop', 'cekirge'], ['burger_shop_5', 'kumru']];
    for (const [n, type] of RACKS) { const p = poi(n); if (p) addSpot({ kind: 'rack', x: p.x, z: p.z, type, poi: n, placed: false }); }
    const th = L.trailhead || (L.offroad && L.offroad.trailhead) || { x: -2612, z: -1960 };
    if (th) addSpot({ kind: 'rack', x: th.x - 6, z: th.z, type: 'karaca', placed: false });
    inited = true;
  }

  function tryKizKulesi() {
    const lm = real(game.world) ? game.world.landmarks : null;
    const site = lm && lm.objects ? lm.objects.maidenSite : null;
    if (!site || !site.top) return false;
    const t = site.top, yaw = num(t.yaw);
    addSpot({ kind: 'chute', x: t.x + Math.sin(yaw) * 1.2, y: num(t.y), z: t.z + Math.cos(yaw) * 1.2 });
    return true;
  }
  let kizDone = false;

  function pickupMesh(kind) {
    if (kind === 'chute') { const g = createPackModel(); g.position.set(0, 0, 0); g.scale.setScalar(1.6); const o = new THREE.Group(); o.add(g); return o; }
    if (!pickMat) pickMat = jet.pickupMaterial();
    const m = new THREE.Mesh(jet.pickupGeometry(), pickMat); m.scale.setScalar(1.5); m.castShadow = true;
    const o = new THREE.Group(); o.add(m); return o;
  }

  function placeRack(s) {
    const w = game.world;
    let x = s.x, z = s.z, yaw = 0;
    const sp = typeof w.findSpawn === 'function' ? w.findSpawn(_v.set(s.x, 0, s.z), { kind: 'foot', min: 4, max: 30 }) : null;
    if (sp && num(sp.x, NaN) === sp.x) { x = sp.x; z = sp.z; yaw = num(sp.yaw); }
    s.x = x; s.z = z; s.yaw = yaw; s.y = num(w.heightAt(x, z)); s.placed = true;
  }

  function updateSpots(dt) {
    const p = player(), ch = char();
    if (!p || !ch) return;
    const pp = p.position;
    spotsT -= dt;
    const scan = spotsT <= 0;
    if (scan) spotsT = 0.5;
    let near = null;
    for (let i = spots.length - 1; i >= 0; i--) {
      const s = spots[i];
      const dx = s.x - pp.x, dz = s.z - pp.z, d2 = dx * dx + dz * dz;
      if (s.kind === 'rack') { if (scan) updateRack(s, d2); continue; }
      if (s.kind === 'lift' || s.kind === 'liftDown') {
        if (!p.inVehicle && d2 < s.r * s.r && Math.abs(pp.y - s.y) < 3) near = s;
        continue;
      }
      // pickups
      if (s.taken) { s.t -= dt; if (s.t <= 0 && d2 > 900) s.taken = false; }
      const show = !s.taken && d2 < 160 * 160;
      if (show && s.lazyY) { const gy = groundBelow(s.x, s.lazyY, s.z); if (gy > s.lazyY - 60) s.y = gy; s.lazyY = 0; }
      if (show && !s.mesh) { s.mesh = pickupMesh(s.kind); game.scene.add(s.mesh); }
      if (s.mesh) {
        s.mesh.visible = show;
        if (show) { s.mesh.position.set(s.x, s.y + 0.75 + Math.sin(game.time.elapsed * 2 + i) * 0.12, s.z); s.mesh.rotation.y += dt * 1.6; }
      }
      if (!show || p.inVehicle) continue;
      const dy = pp.y - s.y;
      if (d2 < 1.6 * 1.6 && dy > -1 && dy < 2.5) {
        if (s.buy) { near = s; continue; }
        collect(s);
        if (s.once) { if (s.mesh) s.mesh.removeFromParent(); spots.splice(i, 1); }
      }
    }
    // contextual plate (eventUI): lift / buy / jetpack off
    let want = null;
    if (near && near.kind === 'lift') want = CLAIM.lift;
    else if (near && near.kind === 'liftDown') want = CLAIM.liftDown;
    else if (near && near.buy) want = hasChute ? null : CLAIM.buy;
    else if (jet.equipped && !jet.flying && ch.onGround && ch.speed < 0.6 && !p.inVehicle) want = CLAIM.jetoff;
    claimSpot = near;
    setClaim(want);
  }

  // eventUI plates (shared objects: no per-frame allocation); claimSpot = the lift / counter the player stands at
  let claimSpot = null;
  const CLAIM = {
    lift: { key: 'lift', text: TXT.lift, sub: TXT.liftSub, icon: 'flag', onPress: () => { if (claimSpot) ride(claimSpot); } },
    liftDown: { key: 'liftDown', text: TXT.down, sub: 'Galata Kulesi', icon: 'flag', onPress: () => { if (claimSpot) ride(claimSpot); } },
    buy: { key: 'buy', text: TXT.buy, sub: TXT.buySub, icon: 'ticket', onPress: () => { if (claimSpot) buyChute(claimSpot); } },
    jetoff: { key: 'jetoff', text: TXT.jetRemove, sub: '', icon: 'stop', prio: 0, onPress: () => dropJet(TXT.jetOff) },
  };
  function setClaim(w) {
    const eu = real(game.jobs) && game.jobs.ui && typeof game.jobs.ui.claim === 'function' ? game.jobs.ui : null;
    const key = w ? w.key : null;
    if (key === claim) return;
    claim = key;
    if (!eu) return;
    if (w) eu.claim('gear', { text: w.text, sub: w.sub, icon: w.icon, prio: w.prio === undefined ? 2 : w.prio, onPress: w.onPress });
    else eu.release('gear');
  }

  function ride(s) {
    const p = player();
    if (!p) return;
    if (s.kind === 'lift') { if (p.money >= 20) p.addMoney(-20); }
    game.ui.fade(1, 0.25).then(() => {
      p.teleport(s.tx, s.ty + 0.05, s.tz, s.yaw);
      game.ui.fade(0, 0.4);
    }).catch(() => {});
    setClaim(null);
  }

  function buyChute(s) {
    const p = player();
    if (!p || hasChute) return;
    if (p.money < s.buy) { notify(TXT.noMoney, 2); play('ui_back'); return; }
    p.addMoney(-s.buy);
    collect(s, true);
    setClaim(null);
  }

  function collect(s, bought) {
    if (s.kind === 'chute') {
      if (hasChute) return;
      hasChute = true; save();
      notify(TXT.chuteGot);
      const ch = char(); if (ch && !jet.equipped) para.setPack(ch, true);
    } else if (s.kind === 'jet') {
      if (jet.equipped) return;
      equipJet(true);
    }
    play('pickup');
    if (!bought) { s.taken = true; s.t = 90; }
    evPick.kind = s.kind; game.events.emit('gear:pickup', evPick);
  }

  function updateRack(s, d2) {
    const vs = game.vehicles;
    if (!real(vs)) return;
    if (d2 < 140 * 140) {
      if (!s.placed) placeRack(s);
      if (!s.mesh) {
        if (!rackGeo) { rackGeo = rackGeometry(); rackMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.7, roughness: 0.4 }); }
        s.mesh = new THREE.Mesh(rackGeo, rackMat); s.mesh.castShadow = true;
        s.mesh.position.set(s.x, s.y, s.z); s.mesh.rotation.y = s.yaw + Math.PI / 2;
        game.scene.add(s.mesh);
      }
      s.mesh.visible = true;
      if (!s.bike || s.bike.alive === false || vs.list.indexOf(s.bike) < 0) {
        if (!s.cool || game.time.elapsed > s.cool) {
          // the bike stands across the row, leaning against the middle hoop
          const th = s.yaw + Math.PI / 2, bx = s.x + Math.cos(th) * 0.24, bz = s.z - Math.sin(th) * 0.24;
          s.bike = vs.spawn(s.type, { position: [bx, s.y + 0.05, bz], yaw: th, mode: 'parked', color: BIKE_COLORS[(spots.indexOf(s) + 3) % BIKE_COLORS.length] }) || null;
          s.cool = game.time.elapsed + 30;
        }
      }
    } else if (d2 > 220 * 220) {
      if (s.mesh) s.mesh.visible = false;
      const b = s.bike;
      if (b && !b.driver && vs.list.indexOf(b) >= 0 && (b.position.x - s.x) ** 2 + (b.position.z - s.z) ** 2 < 900) vs.despawn(b);
      s.bike = null; s.cool = 0;
    }
  }
  const BIKE_COLORS = [0x1d6f78, 0xb3120c, 0xe2a640, 0xece5d8, 0x2b5fa8, 0x3a7d44, 0x15161a, 0xd9662b];

  // ------------------------------------------------------------------ per frame
  // parachute camera: the aircraft chase of core/camera.js on a proxy (behind + above, no vertical lag, FOV with speed):
  // freefall looks down along the fall, under the canopy the view sits lower and further back so the wing is framed
  const camProxy = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), quat: new THREE.Quaternion(), yaw: 0, def: { length: 0, topSpeed: 420 } };
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  let camOn = false;
  function updateCamera(ch) {
    const cam = game.cameraRig;
    if (!real(cam) || typeof cam.follow !== 'function') return;
    const want = !!ch && para.state !== 'none' && game.mode === 'play';
    if (!want) {
      if (camOn) { camOn = false; if (ch && cam.target === camProxy) { cam.follow(ch, 'character', { behind: true, blend: 0.6 }); } }
      return;
    }
    const open = para.state === 'open';
    camProxy.position.copy(ch.position); camProxy.position.y += open ? 2.4 : 0.2;
    camProxy.velocity.copy(ch.velocity);
    camProxy.yaw = para.heading;
    camProxy.def.length = open ? 3.2 : 0;
    _e.set(open ? -0.36 : 0.5 + 0.25 * clamp(para.ctl.y, 0, 1), para.heading, open ? para.pose.steer * 0.35 : -para.pose.turn * 0.3);
    camProxy.quat.setFromEuler(_e);
    if (!camOn || cam.target !== camProxy) { camOn = true; cam.follow(camProxy, 'aircraft', { blend: 0.5 }); }
  }

  function wind(on, speed, pos) {
    const a = game.audio;
    if (!real(a) || typeof a.loop !== 'function') return;
    if (on) {
      if (!windSnd) windSnd = a.loop('wind_rush', { volume: 0 }) || null;
      if (windSnd) { const v = clamp((speed - 8) / 50, 0, 1); windSnd.setVolume && windSnd.setVolume(0.15 + 0.85 * v); windSnd.setPitch && windSnd.setPitch(0.8 + 0.5 * v); windSnd.setPosition && windSnd.setPosition(null); }
    } else if (windSnd) { windSnd.stop && windSnd.stop(0.4); windSnd = null; }
  }

  function restrictWeapon(p) {
    const inv = p.inventory;
    if (!inv || !LONG[inv.current]) return;
    const next = inv.has('pistol') ? 'pistol' : inv.has('smg') ? 'smg' : 'fist';
    inv.select(next);
    notify(TXT.long, 2);
  }

  const api = {
    name: 'gear',
    get hasParachute() { return hasChute; },
    get parachute() { return para.state; },
    get parachuteDeploy() { return para.deploy; },
    get jetpack() { return jet.equipped; },
    get jetpackFlying() { return jet.flying; },
    get altitude() { return altitude; },
    get bicycles() { return bikes; },
    get spots() { return spots; },
    get ui() { return ui; },
    para, jet,

    giveParachute(silent) {
      hasChute = true; save();
      const ch = char(); if (ch && !jet.equipped && para.state === 'none') para.setPack(ch, true);
      if (!silent) notify(TXT.chuteGot);
      return true;
    },
    openParachute: () => openChute(),
    equipJetpack(on = true) { return equipJet(!!on); },

    bailHint(v) {
      if (!v || !v.isAircraft || v.onGround) return null;
      return v.position.y - groundBelow(v.position.x, v.position.y - 3, v.position.z) > BAIL_AGL ? TXT.bail : null;
    },
    bailOut(v) {
      const p = player();
      if (!p || !v || !v.isAircraft || p.vehicle !== v || v.onGround) return false;
      const pos = v.position;
      if (pos.y - groundBelow(pos.x, pos.y - 3, pos.z) <= BAIL_AGL) return false;
      if (!hasChute) { hasChute = true; save(); notify(TXT.chuteBail); }
      const vx = num(v.velocity.x), vy = num(v.velocity.y), vz = num(v.velocity.z), yaw = num(v.yaw, num(v.heading));
      if (!p.exitVehicle({ instant: true, silent: true })) return false;
      const ch = p.character;
      if (!ch) return true;
      // out of the door on the left, below and behind the wing
      const lx = Math.cos(yaw), lz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
      ch.teleport(pos.x + lx * 2.6 - fx * 2, pos.y - 2.4, pos.z + lz * 2.6 - fz * 2, yaw);
      if (ch.body) { ch.body.velocity.set(vx * 0.8 + lx * 2, Math.min(vy, 0) - 2, vz * 0.8 + lz * 2); }
      ch.onGround = false;
      startFall(ch);
      play('door_open', { volume: 0.8 });
      return true;
    },

    skydive(height = 600) {
      const p = player(), ch = char();
      if (!p || !ch) return false;
      if (p.inVehicle) p.exitVehicle({ instant: true, silent: true });
      if (jet.equipped) equipJet(false);
      api.giveParachute(true);
      const pos = p.position, gy = groundBelow(pos.x, pos.y + 1, pos.z);
      p.teleport(pos.x, gy + height, pos.z, p.yaw);
      if (ch.body) ch.body.velocity.set(Math.sin(p.yaw) * 4, -12, Math.cos(p.yaw) * 4);
      ch.onGround = false;
      startFall(ch);
      return true;
    },

    dev(action) {
      switch (action) {
        case 'chute': api.giveParachute(); return true;
        case 'unchute': hasChute = false; save(); { const ch = char(); if (ch) para.setPack(ch, false); } return true;
        case 'jetpack': return equipJet(!jet.equipped);
        case 'skydive': return api.skydive(600);
        case 'plane': {
          const ac = game.aircraft, p = player();
          if (!real(ac) || !p || typeof ac.spawnInAir !== 'function') return false;
          api.giveParachute(true);
          const pl = ac.spawnInAir('marti', { height: 450 });
          if (pl) { p.enterVehicle(pl, { instant: true }); notify('Paraşütle atlamak için uçaktan in (F)', 4); }
          return !!pl;
        }
        default: return false;
      }
    },

    init() {
      try { const s = game.save.get('gear', null); hasChute = !!(s && s.chute); } catch (e) { hasChute = false; }
      ui = createGearUI(game);
      const onKey = (down) => (e) => { if (e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyX') keys.down = down; };
      const kd = onKey(true), ku = onKey(false), blur = () => { keys.down = false; };
      window.addEventListener('keydown', kd); window.addEventListener('keyup', ku); window.addEventListener('blur', blur);
      offs.push(() => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('blur', blur); });
      const e = game.events;
      offs.push(
        e.on('player:wasted', () => {
          const ch = char();
          para.cancel(ch); if (jet.equipped) equipJet(false);
          hasChute = false; save();
          if (ch) para.setPack(ch, false);
        }),
        e.on('player:spawned', () => { const ch = char(); para.cancel(ch); if (ch) para.setPack(ch, hasChute && !jet.equipped); }),
        e.on('player:character', () => { const ch = char(); if (ch) { para.setPack(ch, hasChute && !jet.equipped); if (jet.equipped) jet.equip(ch); } }),
        e.on('player:enterVehicle', (ev2) => {
          const ch = char();
          const rd = real(game.audio) ? game.audio.radio : null;     // bicycles have no radio (the radio follows this event itself)
          if (ev2 && ev2.vehicle && ev2.vehicle.def && ev2.vehicle.def.pedal && rd && typeof rd.setActive === 'function') rd.setActive(false);
          if (para.state !== 'none') para.cancel(ch);
          if (jet.equipped) dropJet(TXT.jetLost);
          if (ch) para.setPack(ch, false);
        }),
        e.on('player:exitVehicle', () => { const ch = char(); if (ch && para.state === 'none') para.setPack(ch, hasChute && !jet.equipped); }),
      );
      const ch = char(); if (ch && hasChute) para.setPack(ch, true);
    },

    fixedUpdate(h) { bikes.fixedUpdate(h); },

    update(dt) {
      if (!inited && real(game.world) && game.world.layout) initSpots();
      if (inited && !kizDone) kizDone = tryKizKulesi();
      const p = player(), ch = char(), inp = game.input;
      const play_ = game.mode === 'play' && p && p.canControl;
      // ---- bicycles
      bikeCtl.mash = !!(play_ && p.inVehicle && (inp.pressed('sprint') || (ui && ui.pressed('pedal'))));
      bikeCtl.hop = !!(play_ && p.inVehicle && (inp.pressed('handbrake') || (ui && ui.pressed('hop'))));
      bikes.update(dt, bikeCtl);
      let buttons = null, hint = null;
      const pv = p ? p.vehicle : null;
      if (pv && pv.def && pv.def.pedal) {
        const rd = real(game.audio) ? game.audio.radio : null;       // no radio on a bicycle (audio/radio.js follows the car events)
        if (rd && rd.active && typeof rd.setActive === 'function') rd.setActive(false);
      }
      if (pv && pv.def && pv.def.pedal && play_) {
        buttons = BTN_BIKE;
        hint = '<kbd>W</kbd>pedal<kbd>SHIFT</kbd>bas bas: hızlan<kbd>BOŞLUK</kbd>zıpla';
      }
      if (ch && p && !p.inVehicle && ch.alive !== false) {
        // ---- jetpack
        jet.ctl.up = !!(play_ && (inp.down('jump') || (ui && ui.held('up'))));
        jet.ctl.down = !!(play_ && (keys.down || (ui && ui.held('down'))));
        jet.update(dt, ch);
        if (jet.equipped) {
          buttons = BTN_JET;
          hint = '<kbd>BOŞLUK</kbd>yüksel<kbd>CTRL / X</kbd>alçal';
          if (jet.flying) restrictWeapon(p);
        }
        // ---- parachute: freefall detection (10 Hz), open, steer
        if (para.state === 'none' && !jet.equipped && !ch.swimming && !ch.climbing && ch.state === 'fall' && ch.body && num(ch.velocity.y) < FALL_VY) {
          if (altitude === altitude && altitude > FALL_AGL) startFall(ch);
        }
        if (para.state !== 'none') {
          para.ctl.x = play_ ? clamp(num(inp.moveX), -1, 1) : 0;
          para.ctl.y = play_ ? clamp(num(inp.moveY), -1, 1) : 0;
          para.ctl.flare = false;
          if (para.state === 'fall') {
            if (para.withChute) {
              buttons = BTN_OPEN;
              hint = '<kbd>BOŞLUK</kbd>paraşüt aç<kbd>W</kbd>dalış<kbd>A / D</kbd>dön';
              if (play_ && (inp.pressed('jump') || (ui && ui.pressed('open')))) openChute();
            } else hint = 'Paraşütün yok!';
          } else if (para.state === 'open') hint = '<kbd>A / D</kbd>yön<kbd>S</kbd>fren (iniş)<kbd>W</kbd>hızlan';
          if (p.weaponDrawn) p.holsterWeapon();
        }
        para.update(dt, ch);
      } else {
        jet.ctl.up = false; jet.ctl.down = false;
        if (ch && para.state !== 'none' && (p.inVehicle || ch.alive === false)) para.cancel(ch);
        para.update(dt, ch);
        if (ch && jet.equipped) jet.update(dt, ch);
      }
      // ---- altitude (10 Hz) + HUD
      altT -= dt;
      if (altT <= 0 && p) {
        altT = 0.1;
        const pos = p.position;
        altitude = pos.y - groundBelow(pos.x, pos.y + 0.5, pos.z);
      }
      const airborne = para.state !== 'none' || (jet.equipped && (jet.flying || altitude > 3));
      if (ui) {
        ui.setAlt(airborne && game.mode === 'play' ? altitude : null, p ? num(p.velocity.y) : 0);
        ui.setButtons(game.mode === 'play' && p && p.canControl ? buttons : null);
        ui.setHint(game.mode === 'play' ? hint : null);
        ui.frame();
      }
      wind(para.state === 'fall' && !!ch, ch ? ch.velocity.length() : 0);
      updateCamera(p && !p.inVehicle && ch && ch.alive !== false ? ch : null);
      if (inited) updateSpots(dt);
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      const ch = char();
      para.cancel(ch); jet.unequip(ch);
      para.dispose(); jet.dispose(); bikes.dispose();
      wind(false);
      setClaim(null);
      for (const s of spots) if (s.mesh) s.mesh.removeFromParent();
      spots.length = 0;
      if (ui) ui.dispose();
    },
  };
  return api;
}
