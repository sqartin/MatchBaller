// heli — the police helicopter (wanted level 5), driven by ai/police.js.
//
//   createHeli(game, { x, z, y?, light? }) → Heli entity
//     kind 'vehicle', type 'heli', team 'police', position / velocity (live Vector3), yaw, health / maxHealth (1500), alive,
//     occupants [] (combat cabin rule), driver null, body (kinematic CANNON box, group VEHICLE, collides with nothing, so
//     bullets and blasts reach it), group (THREE.Group), gunner (pseudo-entity that owns the shots).
//     state: 'fly' | 'down' (shot down: spinning, smoking, falling) | 'wreck' (burning on the ground) | 'done'
//     mode:  'follow' (orbit the player, gunner engages) | 'search' (sweep around `goal`) | 'leave' (climb away)
//     goal   Vector3 (search / leave target) — police writes it
//     engage bool — the gunner may shoot (police sets it at level 5 while in pursuit)
//     seesPlayer bool (line of sight from the cabin, refreshed 4×/s)
//     onDown fn(heli, info)|null — called once when it is shot down
//     update(dt), takeDamage(amount, info), explode(info), dispose()
//     stats { shots, bursts }
//   prewarmHeli()   build the shared geometry / materials once (loading screen)
//   createHeliLight(game) → THREE.SpotLight added to the scene (visible=false); shared by every helicopter.
// Flight: simple steering — desired velocity towards a point 24–34 m from the player (slow orbit, leading a fast car),
// altitude 25–60 m above the ground, raised over buildings (one downward probe + one forward probe per 0.25 s),
// max 34 m/s, 10 m/s²; body pitch / roll follow the acceleration. Rotor spins visually (blades + blur disc).
// Gunner: rifle bursts of 4–6 rounds through combat.fire (spread ×2.8) every 2–3 s with a line of sight under 95 m.
// Night: searchlight cone + ground pool (+ the shared SpotLight on medium+ quality) aimed at the player / search point.
// Audio: 'rotor' loop if the audio system has one, otherwise 'wind_rush' pitched down with a chopped volume.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { GROUPS } from '../core/config.js';

const MAX_SPEED = 34, MAX_ACC = 10, VMAX = 7, ALT_MIN = 25, ALT_MAX = 60, ALT_PREF = 34;
const ORBIT_R = 28, GUN_RANGE = 95, HEALTH = 1500;
const NO_CONTACT_MASK = 0x4000;       // a group nobody uses: the body never touches anything
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const real = (s) => !!s && !s.isStub;
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };

let S = null;   // shared geometry / materials

function colorize(g, fn) {
  const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) { fn(p.getX(i), p.getY(i), p.getZ(i), c); a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function clean(g) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'uv') g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}
const solid = (hex) => (x, y, z, c) => c.setHex(hex);
function merge(list) {
  // tiny local merge (avoids pulling BufferGeometryUtils into this module twice)
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color', 'uv']) {
    const size = name === 'uv' ? 2 : 3, arr = new Float32Array(n * size);
    let o = 0;
    for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  out.computeBoundingSphere();
  return out;
}
function gradientTexture(w, h, draw) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function prewarmHeli() {
  if (S) return S;
  const NAVY = 0x13254d, WHITE = 0xeef0f2, DARK = 0x1b1d20, STRIPE = 0x2f6fd8;
  const body = [];
  // cabin: stretched sphere, navy belly / white top with a blue stripe
  const cab = new THREE.SphereGeometry(1, 18, 12); cab.scale(1.25, 1.15, 2.35); cab.translate(0, 0, 0.4);
  body.push(colorize(clean(cab), (x, y, z, c) => c.setHex(y > 0.28 ? WHITE : y > 0.08 ? STRIPE : NAVY)));
  const hump = new THREE.BoxGeometry(1.3, 0.55, 2.2); hump.translate(0, 1.15, -0.2);
  body.push(colorize(clean(hump), solid(WHITE)));
  const boom = new THREE.CylinderGeometry(0.22, 0.42, 5.2, 10); boom.rotateX(Math.PI / 2); boom.translate(0, 0.45, -4.1);
  body.push(colorize(clean(boom), (x, y, z, c) => c.setHex(y > 0.42 ? WHITE : NAVY)));
  const fin = new THREE.BoxGeometry(0.1, 1.5, 0.9); fin.translate(0, 1.05, -6.45);
  body.push(colorize(clean(fin), solid(NAVY)));
  const stab = new THREE.BoxGeometry(2.0, 0.07, 0.5); stab.translate(0, 0.5, -5.6);
  body.push(colorize(clean(stab), solid(NAVY)));
  for (const sx of [1, -1]) {
    const skid = new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6); skid.rotateX(Math.PI / 2); skid.translate(sx * 1.05, -1.45, 0.35);
    body.push(colorize(clean(skid), solid(DARK)));
    for (const z of [1.3, -0.6]) {
      const st = new THREE.CylinderGeometry(0.045, 0.045, 0.75, 5); st.rotateZ(sx * 0.45); st.translate(sx * 0.88, -1.12, z);
      body.push(colorize(clean(st), solid(DARK)));
    }
  }
  const lamp = new THREE.CylinderGeometry(0.16, 0.2, 0.28, 8); lamp.rotateX(Math.PI / 2); lamp.translate(0, -1.05, 1.9);
  body.push(colorize(clean(lamp), solid(DARK)));
  const bodyGeo = merge(body);
  const glass = new THREE.SphereGeometry(1, 16, 10, Math.PI * 0.1, Math.PI * 0.8, Math.PI * 0.22, Math.PI * 0.4);
  glass.scale(1.27, 1.17, 2.38); glass.rotateX(-0.15); glass.translate(0, 0.02, 0.45);
  const blade = [];
  for (let i = 0; i < 4; i++) { const b = new THREE.BoxGeometry(0.26, 0.04, 5.4); b.translate(0, 0, 2.7); b.rotateY(i * Math.PI / 2); blade.push(clean(colorize(b, solid(0x222428)))); }
  const hub = new THREE.CylinderGeometry(0.2, 0.25, 0.35, 8); blade.push(clean(colorize(hub, solid(0x303236))));
  const rotorGeo = merge(blade);
  const tblade = [];
  for (let i = 0; i < 2; i++) { const b = new THREE.BoxGeometry(0.03, 0.14, 0.75); b.translate(0, 0, 0.375); b.rotateX(i * Math.PI); tblade.push(clean(colorize(b, solid(0x222428)))); }
  const tailRotorGeo = merge(tblade);
  const discGeo = new THREE.CircleGeometry(5.4, 24).rotateX(-Math.PI / 2);
  const nav = [];
  for (const [x, hex] of [[1.28, 0xff2020], [-1.28, 0x20ff40]]) { const b = new THREE.BoxGeometry(0.12, 0.12, 0.12); b.translate(x, 0.2, 0.2); nav.push(clean(colorize(b, solid(hex)))); }
  const navGeo = merge(nav);
  const strobeGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14).translate(0, 1.85, -6.85);
  // POLİS lettering on both cabin sides
  const textTex = gradientTexture(256, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.font = 'bold 46px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('POLİS', w / 2, h / 2 + 2);
  });
  const text = [];
  for (const sx of [1, -1]) {
    const p = new THREE.PlaneGeometry(1.7, 0.42); p.rotateY(sx * Math.PI / 2); p.translate(sx * 1.24, -0.32, 0.1);
    text.push(clean(colorize(p, solid(0xffffff))));
    const q = new THREE.PlaneGeometry(1.9, 0.48); q.rotateY(sx * Math.PI / 2); q.translate(sx * 0.4, 0.52, -3.6);
    text.push(clean(colorize(q, solid(0xffffff))));
  }
  const textGeo = merge(text);
  // searchlight cone (apex at y = 0, opening downwards to y = −1, radius 1) and ground pool
  const coneGeo = new THREE.CylinderGeometry(0.02, 1, 1, 20, 1, true).translate(0, -0.5, 0);
  const coneTex = gradientTexture(4, 128, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, 'rgba(255,246,220,1)'); gr.addColorStop(0.5, 'rgba(160,150,130,1)'); gr.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const poolTex = gradientTexture(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,248,225,1)'); gr.addColorStop(0.6, 'rgba(200,190,160,0.8)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const poolGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  S = {
    bodyGeo, glassGeo: glass, rotorGeo, tailRotorGeo, discGeo, navGeo, strobeGeo, textGeo, coneGeo, poolGeo,
    bodyMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 }),
    glassMat: new THREE.MeshStandardMaterial({ color: 0x0d1822, roughness: 0.08, metalness: 0.9, transparent: true, opacity: 0.85 }),
    rotorMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.4 }),
    discMat: new THREE.MeshBasicMaterial({ color: 0x1a1c1f, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
    navMat: new THREE.MeshBasicMaterial({ vertexColors: true }),
    strobeMat: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    textMat: new THREE.MeshBasicMaterial({ map: textTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, color: 0xffffff }),
    coneMat: new THREE.MeshBasicMaterial({ map: coneTex, color: 0xffffff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    poolMat: new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: false }),
  };
  if (!textTex) S.textMat.visible = false;
  return S;
}

/** One shared SpotLight for helicopter searchlights (only on quality with ≥ 3 dynamic lights). */
export function createHeliLight(game) {
  const l = new THREE.SpotLight(0xfff2d8, 0, 160, 0.2, 0.55, 1.6);
  l.castShadow = false; l.visible = false;
  game.scene.add(l); game.scene.add(l.target);
  return l;
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3();
const _dir = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const DOWN = new THREE.Vector3(0, -1, 0);
const _ray = { mask: GROUPS.STATIC, ignoreBody: null };
const _los = { mask: GROUPS.STATIC | GROUPS.VEHICLE, ignoreBodies: [null, null] };
const _fx = { position: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3(), count: 1, scale: 1 };
const _boom = { radius: 9, damage: 320, source: null };
const _fire = { inventory: null, spreadMul: 2.8 };

export function createHeli(game, o = {}) {
  const s = prewarmHeli();
  const group = new THREE.Group(); group.name = 'police:heli';
  const tilt = new THREE.Group(); group.add(tilt);
  const bodyMesh = new THREE.Mesh(s.bodyGeo, s.bodyMat); bodyMesh.castShadow = true;
  const glassMesh = new THREE.Mesh(s.glassGeo, s.glassMat);
  const textMesh = new THREE.Mesh(s.textGeo, s.textMat);
  const navMesh = new THREE.Mesh(s.navGeo, s.navMat);
  const strobe = new THREE.Mesh(s.strobeGeo, s.strobeMat);
  const rotor = new THREE.Mesh(s.rotorGeo, s.rotorMat); rotor.position.set(0, 1.6, -0.1); rotor.castShadow = true;
  const disc = new THREE.Mesh(s.discGeo, s.discMat); disc.position.set(0, 1.6, -0.1);
  const tailRotor = new THREE.Mesh(s.tailRotorGeo, s.rotorMat); tailRotor.position.set(0.18, 1.05, -6.4);
  tilt.add(bodyMesh, glassMesh, textMesh, navMesh, strobe, rotor, disc, tailRotor);
  const cone = new THREE.Mesh(s.coneGeo, s.coneMat); cone.visible = false; cone.frustumCulled = false; cone.renderOrder = 3;
  const pool = new THREE.Mesh(s.poolGeo, s.poolMat); pool.visible = false; pool.renderOrder = 2;
  game.scene.add(group, cone, pool);

  const ground = (x, z) => (real(game.world) && typeof game.world.heightAt === 'function' ? num(game.world.heightAt(x, z)) : 0);
  const x0 = num(o.x), z0 = num(o.z);
  const position = group.position.set(x0, num(o.y, ground(x0, z0) + ALT_MAX), z0);
  const velocity = new THREE.Vector3();
  const goal = new THREE.Vector3(x0, 0, z0);
  const light = o.light || null;

  // physics proxy (bullets / blasts)
  let body = null;
  const ph = game.physics;
  if (real(ph) && typeof ph.addBody === 'function') {
    body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC });
    body.addShape(new CANNON.Box(new CANNON.Vec3(1.3, 1.25, 2.6)), new CANNON.Vec3(0, 0, 0.3));
    body.addShape(new CANNON.Box(new CANNON.Vec3(0.4, 0.6, 2.4)), new CANNON.Vec3(0, 0.5, -4.2));
    body.collisionFilterGroup = GROUPS.VEHICLE; body.collisionFilterMask = NO_CONTACT_MASK;
    body.position.set(position.x, position.y, position.z);
  }

  const heli = {
    kind: 'vehicle', type: 'heli', team: 'police', name: 'Polis Helikopteri',
    group, position, velocity, goal, yaw: 0, body,
    health: HEALTH, maxHealth: HEALTH, alive: true, occupants: [], driver: null, seatCount: 0, isPlayerVehicle: false,
    state: 'fly', mode: 'follow', engage: false, seesPlayer: false, onDown: null,
    blastRadius: 9, blastDamage: 320, explosive: false,
    stats: { shots: 0, bursts: 0 },
    gunner: null,
    takeDamage(amount, info) {
      amount = num(amount);
      if (!heli.alive || !(amount > 0)) return 0;
      const src = info && info.source;
      if (src && (src.team === 'police' || src.__police)) return 0;      // friendly fire
      const dealt = Math.min(amount, heli.health);
      heli.health -= dealt;
      if (heli.health <= 0) shotDown(info);
      return dealt;
    },
    explode(info) { if (heli.alive) { heli.health = 0; shotDown(info); } },
    update, dispose,
  };
  if (body) ph.addBody(body, { entity: heli });

  // gunner (owns the shots; its 'vehicle' is the helicopter so combat ignores our own body)
  const gunner = { kind: 'npc', team: 'police', name: 'Helikopter Nişancısı', alive: true, position: new THREE.Vector3(), velocity, vehicle: heli, body: null, __police: true };
  heli.gunner = gunner;
  let inv = null;
  const cb = game.combat;
  if (real(cb) && typeof cb.createInventory === 'function') {
    try { inv = cb.createInventory(gunner); inv.give('rifle', 900); inv.infiniteReserve = true; inv.select('rifle'); } catch (err) { inv = null; }
  }
  _fire.inventory = null;

  // audio
  let snd = null;
  const au = game.audio;
  if (real(au) && typeof au.loop === 'function') {
    const rotorName = typeof au.has === 'function' && au.has('rotor') ? 'rotor' : 'wind_rush';
    heli.soundName = rotorName;
    try { snd = au.loop(rotorName, { position, volume: 0.9, pitch: rotorName === 'rotor' ? 1 : 0.45 }); } catch (err) { snd = null; }
  }

  let t = 0, probeT = 0, losT = 0, burstLeft = 0, shotT = 0, pauseT = 2, orbit = game.rng.next() * Math.PI * 2;
  let floorY = 0, aheadBlocked = false, spinRate = 0, wreckT = 0, rotorSpeed = 1, smoke = null, fire = null, killer = null;
  let disposed = false, roll = 0, pitch = 0;

  function shotDown(info) {
    if (heli.state !== 'fly') return;
    heli.alive = false; heli.state = 'down'; heli.engage = false;
    gunner.alive = false;
    killer = (info && info.source) || null;
    spinRate = 2.5;
    const fx = game.fx;
    if (real(fx) && typeof fx.emitter === 'function') {
      try { smoke = fx.emitter('smoke', { position: new THREE.Vector3().copy(position), rate: 26, scale: 1.6 }); } catch (err) { smoke = null; }
    }
    if (real(fx)) { _fx.position.copy(position); _fx.count = 1; _fx.scale = 1.2; fx.emit('explosion', _fx); }
    if (real(game.audio)) game.audio.play('explosion', { position, volume: 0.8, pitch: 1.15 });
    if (typeof heli.onDown === 'function') { try { heli.onDown(heli, info); } catch (err) { game._report && game._report('police', 'heli.onDown', err); } }
  }

  function crash() {
    heli.state = 'wreck'; wreckT = 0;
    _boom.source = killer;
    const cbx = game.combat;
    if (real(cbx) && typeof cbx.explode === 'function') cbx.explode(_a.copy(position), _boom);
    else if (real(game.fx)) { _fx.position.copy(position); _fx.scale = 2; game.fx.emit('explosion', _fx); }
    _boom.source = null;
    if (smoke) { smoke.rate = 14; }
    const fx = game.fx;
    if (real(fx) && typeof fx.emitter === 'function') { try { fire = fx.emitter('fire', { position: new THREE.Vector3().copy(position), rate: 18, scale: 1.4 }); } catch (err) { fire = null; } }
    if (body && ph) { ph.removeBody(body); }
    bodyMesh.material = s.bodyMat;
    velocity.set(0, 0, 0);
    if (snd) { snd.stop(0.4); snd = null; }
    tilt.rotation.z = 0.5; tilt.rotation.x = 0.15;
    strobe.visible = false; navMesh.visible = false; cone.visible = false; pool.visible = false;
    if (light) light.visible = false;
  }

  function probe() {
    // highest obstacle under / ahead of the helicopter
    const p = game.physics;
    floorY = ground(position.x, position.z);
    aheadBlocked = false;
    if (!real(p) || typeof p.raycast !== 'function') return;
    _a.set(position.x, position.y + 40, position.z); _b.set(position.x, floorY - 1, position.z);
    const hit = p.raycast(_a, _b, _ray);
    if (hit) floorY = Math.max(floorY, hit.point.y);
    const sp = Math.hypot(velocity.x, velocity.z);
    if (sp > 2) {
      _a.set(position.x, position.y - 3, position.z);
      _b.set(position.x + velocity.x / sp * 35, position.y - 3, position.z + velocity.z / sp * 35);
      aheadBlocked = !!p.raycast(_a, _b, _ray);
    }
  }

  function checkLos(target) {
    const p = game.physics;
    if (!real(p)) return true;
    _a.set(position.x, position.y - 1.2, position.z + 0);
    _b.set(target.x, num(target.y) + 1.2, target.z);
    const pl = game.player;
    _los.ignoreBodies[0] = body; _los.ignoreBodies[1] = (pl && pl.vehicle && pl.vehicle.body) || null;
    const hit = p.raycast(_a, _b, _los);
    _los.ignoreBodies[0] = null; _los.ignoreBodies[1] = null;
    return !hit;
  }

  function steer(dt, pp, pv) {
    let tx, tz;
    if (heli.mode === 'follow' && pp) {
      orbit += dt * 0.22;
      const lead = 1.4;
      const r = ORBIT_R + Math.sin(t * 0.13) * 6;
      tx = pp.x + num(pv && pv.x) * lead + Math.sin(orbit) * r;
      tz = pp.z + num(pv && pv.z) * lead + Math.cos(orbit) * r;
    } else if (heli.mode === 'search') {
      orbit += dt * 0.32;
      tx = goal.x + Math.sin(orbit) * 45; tz = goal.z + Math.cos(orbit * 0.8) * 45;
    } else { tx = goal.x; tz = goal.z; }
    // horizontal: arrive steering
    _v.set(tx - position.x, 0, tz - position.z);
    const d = _v.length();
    const want = Math.min(MAX_SPEED, d * 0.9);
    if (d > 1e-3) _v.multiplyScalar(want / d);
    _w.set(_v.x - velocity.x, 0, _v.z - velocity.z);
    const dl = _w.length(), maxDv = MAX_ACC * dt;
    if (dl > maxDv) _w.multiplyScalar(maxDv / dl);
    velocity.x += _w.x; velocity.z += _w.z;
    // vertical
    const gy = ground(position.x, position.z);
    let alt = heli.mode === 'leave' ? gy + 85 : gy + ALT_PREF + Math.sin(t * 0.21) * 4;
    alt = Math.max(alt, floorY + 16, gy + ALT_MIN);
    if (heli.mode !== 'leave') alt = Math.min(alt, Math.max(gy + ALT_MAX, floorY + 16));
    if (aheadBlocked) alt = Math.max(alt, position.y + 12);
    const vy = Math.max(-VMAX, Math.min(VMAX, (alt - position.y) * 0.8));
    velocity.y += Math.max(-MAX_ACC * dt, Math.min(MAX_ACC * dt, vy - velocity.y));
    position.addScaledVector(velocity, dt);
    // attitude: face the player (gunner door) when close, else the flight direction
    let yawGoal = heli.yaw;
    const sp = Math.hypot(velocity.x, velocity.z);
    if (heli.mode === 'follow' && pp && d < 45) yawGoal = Math.atan2(pp.x - position.x, pp.z - position.z) - 0.9;
    else if (sp > 3) yawGoal = Math.atan2(velocity.x, velocity.z);
    heli.yaw = wrap(heli.yaw + wrap(yawGoal - heli.yaw) * Math.min(1, dt * 1.4));
    // body tilt from acceleration in the local frame
    const fx = Math.sin(heli.yaw), fz = Math.cos(heli.yaw);
    const accF = (_w.x * fx + _w.z * fz) / Math.max(dt, 1e-3), accR = (_w.x * -fz + _w.z * fx) / Math.max(dt, 1e-3);
    const velF = velocity.x * fx + velocity.z * fz;
    pitch += ((Math.max(-0.3, Math.min(0.3, accF * 0.02 + velF * 0.006))) - pitch) * Math.min(1, dt * 3);
    roll += ((Math.max(-0.35, Math.min(0.35, accR * 0.03))) - roll) * Math.min(1, dt * 3);
  }

  function gunnery(dt, pp) {
    if (!heli.engage || !inv || !pp || heli.state !== 'fly') { burstLeft = 0; return; }
    const pl = game.player;
    if (!pl || pl.alive === false || pl.busted || pl.wasted) { burstLeft = 0; return; }
    const d = position.distanceTo(pp);
    if (!heli.seesPlayer || d > GUN_RANGE) { burstLeft = 0; return; }
    if (burstLeft <= 0) {
      pauseT -= dt;
      if (pauseT > 0) return;
      burstLeft = 4 + ((game.rng.next() * 3) | 0); shotT = 0; heli.stats.bursts++;
      pauseT = 2 + game.rng.next() * 1.2;
    }
    shotT -= dt;
    if (shotT > 0) return;
    shotT = 0.13;
    // side door muzzle (left side, +X local)
    _o.set(1.35, -0.4, 0.6).applyAxisAngle(_b.set(0, 1, 0), heli.yaw).add(position);
    gunner.position.copy(_o);
    _dir.set(pp.x - _o.x, num(pp.y) + 1.1 - _o.y, pp.z - _o.z);
    _fire.inventory = inv;
    const cbx = game.combat;
    const ok = real(cbx) && cbx.fire(gunner, _o, _dir, _fire);
    _fire.inventory = null;
    if (ok) { heli.stats.shots++; burstLeft--; }
    else if (inv.isReloading) burstLeft = 0;
  }

  function lights(dt, pp, night) {
    // nav lights + tail strobe
    strobe.visible = (t % 1.1) < 0.08;
    const on = night > 0.3 && heli.state === 'fly';
    cone.visible = on; pool.visible = on;
    if (light) light.visible = on;
    if (!on) return;
    const aim = heli.mode === 'follow' && pp ? pp : goal;
    _a.set(0, -1.15, 1.9).applyAxisAngle(_b.set(0, 1, 0), heli.yaw).add(position);   // lamp under the nose
    const gy = heli.mode === 'follow' && pp ? num(pp.y) : ground(aim.x, aim.z);
    _w.set(aim.x, gy, aim.z);
    _dir.subVectors(_w, _a);
    const L = Math.max(1, _dir.length());
    _dir.multiplyScalar(1 / L);
    cone.position.copy(_a);
    cone.quaternion.setFromUnitVectors(DOWN, _dir);
    const r = Math.tan(0.16) * L;
    cone.scale.set(r, L, r);
    pool.position.set(_w.x, gy + 0.08, _w.z);
    pool.scale.set(r * 1.3, 1, r * 1.3);
    if (light) {
      light.position.copy(_a); light.target.position.copy(_w); light.target.updateMatrixWorld();
      light.intensity = 9000 * night;
    }
  }

  function update(dt) {
    if (disposed || !(dt > 0)) return;
    t += dt;
    const pl = game.player, pp = pl && pl.position && Number.isFinite(pl.position.x) ? pl.position : null;
    if (heli.state === 'fly') {
      probeT -= dt;
      if (probeT <= 0) { probeT = 0.25; probe(); }
      steer(dt, pp, pl && pl.velocity);
      losT -= dt;
      if (losT <= 0) { losT = 0.25; heli.seesPlayer = !!pp && position.distanceTo(pp) < 140 && checkLos(pp); }
      gunnery(dt, pp);
      rotorSpeed = 1;
    } else if (heli.state === 'down') {
      velocity.y -= 9.8 * dt;
      velocity.x *= 1 - dt * 0.3; velocity.z *= 1 - dt * 0.3;
      position.addScaledVector(velocity, dt);
      spinRate = Math.min(6, spinRate + dt * 2);
      heli.yaw = wrap(heli.yaw + spinRate * dt);
      roll += (0.45 - roll) * dt; pitch += (0.2 - pitch) * dt;
      rotorSpeed = Math.max(0.35, rotorSpeed - dt * 0.2);
      probeT -= dt;
      if (probeT <= 0) { probeT = 0.1; probe(); }
      if (position.y - 1.3 <= floorY || position.y < ground(position.x, position.z) + 1.3) { position.y = Math.max(floorY, ground(position.x, position.z)) + 1.3; crash(); }
      if (smoke) smoke.position.copy(position);
    } else if (heli.state === 'wreck') {
      wreckT += dt;
      rotorSpeed = 0;
      if (fire && wreckT > 14) { fire.stop(); fire = null; }
      if (smoke && wreckT > 22) { smoke.stop(); smoke = null; }
      if (wreckT > 26) heli.state = 'done';
    }
    // visuals
    rotor.rotation.y += dt * 28 * rotorSpeed;
    tailRotor.rotation.x += dt * 40 * rotorSpeed;
    disc.visible = rotorSpeed > 0.3;
    group.rotation.set(0, heli.yaw, 0);
    if (heli.state !== 'wreck') { tilt.rotation.x = pitch; tilt.rotation.z = -roll; }
    if (body && heli.state !== 'wreck') {
      _e.set(pitch, heli.yaw, -roll); _q.setFromEuler(_e);
      body.position.set(position.x, position.y, position.z);
      body.quaternion.set(_q.x, _q.y, _q.z, _q.w);
      body.velocity.set(velocity.x, velocity.y, velocity.z);
      body.aabbNeedsUpdate = true;
    }
    const night = real(game.sky) ? num(game.sky.nightFactor) : 0;
    lights(dt, pp, night);
    if (snd) {
      snd.setPosition(position);
      const chop = 0.55 + 0.45 * Math.abs(Math.sin(t * Math.PI * 5.2));
      snd.setVolume((heli.soundName === 'rotor' ? 1 : chop) * (heli.state === 'down' ? 0.7 : 1));
      if (heli.soundName !== 'rotor') snd.setPitch(0.42 + rotorSpeed * 0.06 + Math.min(0.1, velocity.length() * 0.003));
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    heli.alive = false; gunner.alive = false;
    if (snd) { snd.stop(0.2); snd = null; }
    if (smoke) { smoke.stop(); smoke = null; }
    if (fire) { fire.stop(); fire = null; }
    if (body && ph && body.world) ph.removeBody(body);
    if (inv && typeof inv.dispose === 'function') { try { inv.dispose(); } catch (err) { /* ignore */ } }
    if (light) light.visible = false;
    for (const m of [group, cone, pool]) if (m.parent) m.parent.remove(m);
    heli.state = 'done';
  }

  return heli;
}
