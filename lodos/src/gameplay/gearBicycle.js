// Bicycles for gameplay/gear.js (vehicleDefs pedal: true — Kumru city bike, Çekirge BMX, Karaca MTB; models in
// entities/vehicleModelBicycle.js). The ride itself is the two-wheeler sim of vehicles.js (kind 'bike': upright, leans
// into turns, throws the rider in a crash above def.throwSpeed). This module adds, per bicycle:
//   - the crank set (chainring, arms, pedals) as a child mesh at the bottom bracket, turned by the pedalling;
//   - vehicle.gearPose { name 'pedal', crank, ... }: the rider's legs follow the pedals (characterAnimGear.js);
//   - player controls: holding the gas pedals at ~70 % effort, tapping PEDAL / Shift (SA "mashing") adds up to full
//     effort and stands the rider up; ZIPLA / Space (handbrake tap) = bunny hop (BMX higher); the sim's top speed is the
//     sprint speed (34–40 km/h);
//   - surfaces: the MTB keeps its pace on dirt / grass (Belgrad forest, off-road park), the city bike / BMX bog down.
//   - ambient cyclists (light AI): now and then (every ~20 s, at most 1 on potato / low, 2 above, never while a mission
//     runs) a civilian rides a bicycle along the road lanes near the player (aiDrivers cruise at ~20 km/h), spawned out
//     of view range (60–130 m) and removed beyond 200 m; a cyclist that lost its bike (carjack, crash) is left to peds.
//   createBicycles(game) → { update(dt, ctl), fixedUpdate(h), track(v), list (Map v → state), cyclists, dispose() }
//   ctl = { mash: bool (tap edge), hop: bool (edge) } for the player's bicycle, written by gear.js.
import * as THREE from 'three';
import { BIKE_GEO, crankGeometry } from '../entities/vehicleModelBicycle.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity ? v : d);
const RATIO = { citybike: 2.4, bmx: 2.6, mtb: 1.9 };
const HOP_V = { citybike: 3.3, bmx: 4.8, mtb: 3.8 };
const HIP_OVER_SEAT = 0.1, SEAT_OVER_SADDLE = 0.03;
const LOOSE = { dirt: 1, grass: 1, sand: 1 };

const AMBIENT_TYPES = ['kumru', 'kumru', 'karaca', 'cekirge'];
const AMBIENT_COLORS = [0x1d6f78, 0xb3120c, 0xe2a640, 0xece5d8, 0x2b5fa8, 0x3a7d44, 0x15161a];
const real = (s) => !!s && s.isStub !== true;

export function createBicycles(game) {
  const states = new Map(), arr = [];     // arr: the same states, iterated per frame without an iterator
  const cyclists = [];          // { v, ch, d }
  let ambT = 12;
  const _near = { x: 0, y: 0, z: 0 };

  function ambient(dt) {
    const vs = game.vehicles, cs = game.characters, ad = game.aiDrivers, w = game.world, p = game.player;
    if (!real(vs) || !real(cs) || !real(ad) || !real(w) || !p || p.isStub || typeof w.findSpawn !== 'function') return;
    const pp = p.position;
    for (let i = cyclists.length - 1; i >= 0; i--) {
      const c = cyclists[i], v = c.v;
      const lost = !v || v.alive === false || vs.list.indexOf(v) < 0 || v.driver !== c.ch || !c.ch.alive;
      const far = v && (v.position.x - pp.x) ** 2 + (v.position.z - pp.z) ** 2 > 200 * 200;
      if (lost || far) {
        cyclists.splice(i, 1);
        if (!lost) {
          try { ad.detach(v); } catch (e) { /* optional */ }
          try { c.ch.exitVehicle('left'); } catch (e) { /* optional */ }
          cs.remove(c.ch); vs.despawn(v);
        } else if (far) {
          if (c.ch && !c.ch.vehicle && cs.list.indexOf(c.ch) >= 0) cs.remove(c.ch);
          if (v && !v.driver && vs.list.indexOf(v) >= 0) vs.despawn(v);
        }
      }
    }
    ambT -= dt;
    if (ambT > 0) return;
    ambT = 18 + Math.random() * 10;
    const q = game.quality ? game.quality.name : 'medium';
    const max = q === 'potato' || q === 'low' ? 1 : 2;
    if (cyclists.length >= max || (game.missions && game.missions.active) || game.mode !== 'play') return;
    _near.x = pp.x; _near.y = pp.y; _near.z = pp.z;
    const sp = w.findSpawn(_near, { kind: 'car', min: 60, max: 130 });
    if (!sp || num(sp.x, NaN) !== sp.x) return;
    const type = AMBIENT_TYPES[(Math.random() * AMBIENT_TYPES.length) | 0];
    const gy = typeof w.heightAt === 'function' ? num(w.heightAt(sp.x, sp.z)) : 0;
    const v = vs.spawn(type, { position: [sp.x, gy + 0.3, sp.z], yaw: num(sp.yaw), color: AMBIENT_COLORS[(Math.random() * AMBIENT_COLORS.length) | 0] });
    if (!v) return;
    const ch = cs.create({ preset: 'civilian', seed: (Math.random() * 1e6) | 0, position: [sp.x, gy, sp.z], kind: 'ped' });
    if (!ch || !ch.enterVehicle(v, 0)) { if (ch) cs.remove(ch); vs.despawn(v); return; }
    const d = ad.attach(v, { maxSpeed: 6.5 });
    if (d && typeof d.cruise === 'function') d.cruise({ speed: 5.5 + Math.random() * 1.5 });
    cyclists.push({ v, ch, d });
  }
  const geos = {};
  let mat = null, scanT = 0;
  const offs = [];

  function crankMat() {
    return mat || (mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.7, roughness: 0.38 }));
  }

  function track(v) {
    if (!v || !v.def || !v.def.pedal || states.has(v)) return states.get(v) || null;
    const style = BIKE_GEO[v.def.body] ? v.def.body : 'citybike', G = BIKE_GEO[style];
    const lo = !!(game.quality && game.quality.name === 'potato');
    const key = style + (lo ? ':lo' : '');
    const geo = geos[key] || (geos[key] = crankGeometry(style, lo));
    const crank = new THREE.Mesh(geo, crankMat());
    crank.name = 'bicycle-crank'; crank.castShadow = true;
    crank.position.set(0, G.bb[0], G.bb[1]);
    if (v.group) v.group.add(crank);
    const saddleZ = G.saddle[1] - 0.02, hipY = G.saddle[0] + SEAT_OVER_SADDLE + HIP_OVER_SEAT;
    const pose = { name: 'pedal', crank: Math.PI * 0.5, bbF: G.bb[1] - saddleZ, bbD: hipY - G.bb[0], crankR: G.crankR, tilt: G.tilt, reach: G.reach, stand: 0, hop: 0, steer: 0 };
    v.gearPose = pose;
    const st = { v, style, crank, pose, ang: Math.PI * 0.5, mash: 0, hopT: 0, hopCd: 0, surfT: 0, loose: false, airT: 0 };
    states.set(v, st); arr.push(st);
    return st;
  }

  function untrack(v) {
    const st = states.get(v);
    if (!st) return;
    if (st.crank) st.crank.removeFromParent();
    if (v.gearPose === st.pose) v.gearPose = null;
    states.delete(v);
    const i = arr.indexOf(st); if (i >= 0) arr.splice(i, 1);
  }

  offs.push(
    game.events.on('vehicle:spawned', (e) => { if (e && e.vehicle && e.vehicle.def && e.vehicle.def.pedal) track(e.vehicle); }),
    game.events.on('vehicle:despawned', (e) => { if (e && e.vehicle) untrack(e.vehicle); }),
  );

  return {
    list: states,
    cyclists,
    track,
    get playerState() { const p = game.player; return p && p.vehicle ? states.get(p.vehicle) || null : null; },

    update(dt, ctl) {
      try { ambient(dt); } catch (e) { if (game._report) game._report('gear', 'cyclists', e); }
      scanT -= dt;
      const vs = game.vehicles;
      if (scanT <= 0 && vs && Array.isArray(vs.list)) {
        scanT = 1;
        for (const v of vs.list) if (v.def && v.def.pedal && !states.has(v)) track(v);
      }
      const pv = game.player && !game.player.isStub ? game.player.vehicle : null;
      for (let si = 0; si < arr.length; si++) {
        const st = arr[si];
        const v = st.v, c = v.controls, pose = st.pose, isP = v === pv;
        if (v.alive === false || !v.group) continue;
        // ---- player input: effort limit, mashing, bunny hop
        if (isP && c && ctl) {
          if (ctl.mash) st.mash = Math.min(1, st.mash + 0.28);
          const effort = 0.68 + 0.32 * st.mash;
          if (c.throttle > 0) c.throttle = Math.min(c.throttle, effort);
          if (st.mash > 0.12 && c.throttle >= 0 && c.brake < 0.2) c.throttle = Math.max(c.throttle, Math.min(1, 0.45 + st.mash));
          st.hopCd -= dt;
          if (ctl.hop && st.hopCd <= 0 && num(v.wheelsOnGround) >= 1 && v.body) {
            st.hopCd = 0.75; st.hopT = 0.5;
            v.body.velocity.y += HOP_V[st.style] || 3.5;
            if (v.body.angularVelocity) {           // front comes up first
              const f = v.forward; v.body.angularVelocity.x += -f.z * 1.6; v.body.angularVelocity.z += f.x * 1.6;
            }
            v.body.wakeUp && v.body.wakeUp();
            try { game.audio.play('jump', { position: v.position, volume: 0.5, pitch: 1.3 }); } catch (e) { /* optional */ }
          }
          // surface under the wheels (4 Hz)
          st.surfT -= dt;
          if (st.surfT <= 0) { st.surfT = 0.25; const w = game.world; st.loose = !!(w && typeof w.surfaceAt === 'function' && LOOSE[w.surfaceAt(v.position.x, v.position.z)]); }
        }
        st.mash = Math.max(0, st.mash - dt * 0.55);
        if (st.hopT > 0) st.hopT -= dt;
        // ---- crank: pedalled while driving forward under effort, freewheels otherwise
        const R = v.def.wheelRadius || 0.35, sp = num(v.speed);
        const driving = !!v.driver && c && c.throttle > 0.04 && sp > -0.3;
        if (driving) st.ang += Math.max(Math.abs(sp) / R / (RATIO[st.style] || 2.2), 2.2 * c.throttle + 3 * st.mash) * dt;
        else if (!v.driver) st.ang += ((Math.round((st.ang - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2) - st.ang) * Math.min(1, dt * 2);   // parked: cranks level
        st.crank.rotation.x = st.ang;
        st.crank.visible = !(v.model && v.model.lod > 0);
        pose.crank = st.ang;
        pose.stand += (clamp((st.mash - 0.25) * 2, 0, 1) - pose.stand) * Math.min(1, dt * 5);
        pose.hop = st.hopT > 0 ? Math.sin((st.hopT / 0.5) * Math.PI) : 0;
        pose.steer = c ? clamp(num(c.steer), -1, 1) : 0;
      }
    },

    fixedUpdate(h) {
      const pv = game.player && !game.player.isStub ? game.player.vehicle : null;
      const st = pv ? states.get(pv) : null;
      if (!st || !pv.body || !st.loose || num(pv.wheelsOnGround) < 1) return;
      const b = pv.body, v = b.velocity, c = pv.controls, f = pv.forward;
      if (pv.def.offroad) {
        // MTB: knobby tyres + low gear keep the pace on dirt / grass
        const top = num(pv.def.topSpeed, 36) / 3.6 * 0.85;
        if (c && c.throttle > 0.05 && num(pv.speed) < top) { const a = 1.2 * c.throttle * h; v.x += f.x * a; v.z += f.z * a; }
      } else {
        const k = 1 - 0.35 * h;      // narrow slicks: the ground eats the speed
        v.x *= k; v.z *= k;
      }
    },

    dispose() {
      for (const c of cyclists) { try { game.aiDrivers.detach(c.v); c.ch.exitVehicle('left'); game.characters.remove(c.ch); game.vehicles.despawn(c.v); } catch (e) { /* teardown */ } }
      cyclists.length = 0;
      for (const off of offs) off();
      offs.length = 0;
      for (const v of Array.from(states.keys())) untrack(v);
      for (const k in geos) geos[k].dispose();
      if (mat) mat.dispose();
    },
  };
}
