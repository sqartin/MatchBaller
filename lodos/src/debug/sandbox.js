// Provisional play layer for early builds: lets you drive a car around while the real player / input /
// camera / UI systems are still being built. It uses the real systems whenever they exist and
// switches itself off completely once the real player system lands.
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VEHICLE_DEFS } from '../entities/vehicleDefs.js';
import { buildVehicleModel } from '../entities/vehicleModels.js';
import { clamp, damp, dampAngle, moveToward } from '../core/util.js';
import { injectTheme, injectCSS } from '../ui/theme.js';

const CSS = `
#sb { position: absolute; inset: 0; pointer-events: none; font-family: var(--font-display); }
#sb .b { position: absolute; pointer-events: auto; touch-action: none; display: flex; align-items: center; justify-content: center;
  color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 50%;
  font-weight: 700; font-style: italic; letter-spacing: .04em; font-size: clamp(13px, 2.6vmin, 20px); }
#sb .b.on { background: rgba(31, 214, 199, .35); border-color: var(--sea); transform: scale(.95); }
#sb .big { width: clamp(72px, 19vmin, 132px); height: clamp(72px, 19vmin, 132px); }
#sb .mid { width: clamp(60px, 15vmin, 104px); height: clamp(60px, 15vmin, 104px); }
#sb-l { left: calc(var(--safe-l) + 3vmin); bottom: calc(var(--safe-b) + 5vmin); }
#sb-r { left: calc(var(--safe-l) + 3vmin + clamp(72px, 19vmin, 132px) + 2.5vmin); bottom: calc(var(--safe-b) + 5vmin); }
#sb-gas { right: calc(var(--safe-r) + 3vmin); bottom: calc(var(--safe-b) + 5vmin); background: rgba(255, 178, 62, .22); border-color: var(--sun); }
#sb-brk { right: calc(var(--safe-r) + 3vmin + clamp(72px, 19vmin, 132px) + 2.5vmin); bottom: calc(var(--safe-b) + 5vmin); }
#sb-top { position: absolute; top: calc(var(--safe-t) + 1.6vmin); left: 50%; transform: translateX(-50%); display: flex; gap: 1.2vmin; pointer-events: auto; }
#sb-top button { font: inherit; font-weight: 600; font-size: clamp(11px, 2vmin, 15px); letter-spacing: .08em; color: var(--text); background: var(--panel);
  border: 1px solid var(--line); border-radius: 999px; padding: .7em 1.1em; touch-action: manipulation; }
#sb-tag { position: absolute; bottom: calc(var(--safe-b) + 1vmin); left: 50%; transform: translateX(-50%); text-align: center; display: none; font-size: clamp(11px, 2vmin, 15px); letter-spacing: .14em; color: var(--sun); }
#sb-tag small { display: block; color: var(--muted); letter-spacing: .04em; font-family: var(--font-body); margin-top: .3em; }
#sb-spd { position: absolute; left: 50%; bottom: calc(var(--safe-b) + 4vmin); transform: translateX(-50%); text-align: center; font-variant-numeric: tabular-nums;
  font-style: italic; font-weight: 700; font-size: clamp(30px, 8vmin, 64px); line-height: .9; text-shadow: 0 2px 12px rgba(0,0,0,.6); }
#sb-spd small { display: block; font-style: normal; font-weight: 600; font-size: .22em; letter-spacing: .3em; color: var(--muted); }
`;

export function createSandbox(game) {
  const ctl = { throttle: 0, brake: 0, steer: 0 };
  const keys = Object.create(null);
  const held = { l: false, r: false, gas: false, brk: false };
  let car = null, root = null, spdEl = null, lastSpd = -1, active = false, steerSm = 0;
  const _fwd = new THREE.Vector3(), _tmp = new THREE.Vector3(), _look = new THREE.Vector3(), _q = new THREE.Quaternion();
  let camYaw = 0;
  const WEATHER = ['clear', 'cloudy', 'rain', 'storm', 'fog'];
  const WEATHER_TR = { clear: 'AÇIK', cloudy: 'BULUTLU', rain: 'YAĞMUR', storm: 'LODOS', fog: 'SİS' };
  let weatherIdx = 0;

  // ---- a simple self-contained car, used only until the real vehicle system exists
  function makeSimpleCar(def) {
    const P = game.physics;
    const model = buildVehicleModel(def, { color: 0x1d6b78, plate: '34 LDS 001' });
    game.scene.add(model.group);
    const body = new CANNON.Body({ mass: def.mass, material: P.materials.vehicle });
    body.addShape(new CANNON.Box(new CANNON.Vec3(def.width / 2, 0.3, def.length / 2)), new CANNON.Vec3(0, 0.35, 0));
    body.position.set(0, 1.0, 0);
    body.angularDamping = 0.35; body.linearDamping = 0.02; body.allowSleep = false;
    body.collisionFilterGroup = P.groups.VEHICLE; body.collisionFilterMask = P.masks.VEHICLE;
    P.addBody(body);
    const rv = new CANNON.RaycastVehicle({ chassisBody: body, indexRightAxis: 0, indexUpAxis: 1, indexForwardAxis: 2 });
    const rest = 0.3;
    const wo = {
      radius: def.wheelRadius, directionLocal: new CANNON.Vec3(0, -1, 0), axleLocal: new CANNON.Vec3(-1, 0, 0),
      suspensionStiffness: 34, suspensionRestLength: rest, maxSuspensionTravel: 0.28, maxSuspensionForce: 1e5,
      dampingRelaxation: 2.8, dampingCompression: 4.4, frictionSlip: 2.4, rollInfluence: 0.03,
      chassisConnectionPointLocal: new CANNON.Vec3(), customSlidingRotationalSpeed: -30, useCustomSlidingRotationalSpeed: true,
    };
    const hubY = 0.12;
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      wo.chassisConnectionPointLocal.set(sx * def.track / 2, hubY, sz * def.wheelBase / 2);
      rv.addWheel(wo);
    }
    rv.addToWorld(P.world);
    const rideY = def.wheelRadius + rest - hubY; // chassis origin height above the road at rest (approx.)
    const maxForce = def.mass * 9 * def.accel, maxBrake = def.mass * 0.012, topSpeed = def.topSpeed / 3.6;
    const c = {
      body, rv,
      position: model.group.position, velocity: new THREE.Vector3(), yaw: 0, speed: 0, def, name: def.name,
      apply(k) {
        if (k.throttle || k.brake || k.steer) body.wakeUp();
        const v = body.velocity;
        const f = body.quaternion.vmult(new CANNON.Vec3(0, 0, 1));
        c.speed = v.x * f.x + v.y * f.y + v.z * f.z;
        const lock = 0.6 / (1 + Math.abs(c.speed) * 0.045);
        const steer = -k.steer * lock;
        rv.setSteeringValue(steer, 0); rv.setSteeringValue(steer, 1);
        let drive = 0, brake = 0;
        if (k.throttle > 0) drive = k.throttle * maxForce * clamp(1 - c.speed / topSpeed, 0, 1);
        if (k.brake > 0) { if (c.speed > 1.5) brake = k.brake * maxBrake; else drive = -k.brake * maxForce * 0.5 * clamp(1 + c.speed / 12, 0, 1); }
        if (k.throttle === 0 && k.brake === 0) brake = maxBrake * 0.04;
        for (let i = 0; i < 4; i++) { rv.applyEngineForce(i >= 2 ? -drive * 0.5 : 0, i); rv.setBrake(brake * (i < 2 ? 1 : 0.6), i); }
        if (body.position.y < -20 || Number.isNaN(body.position.x)) c.reset();
      },
      sync() {
        const p = body.interpolatedPosition, q = body.interpolatedQuaternion;
        model.group.quaternion.set(q.x, q.y, q.z, q.w);
        _tmp.set(0, -rideY, 0).applyQuaternion(model.group.quaternion);
        model.group.position.set(p.x + _tmp.x, p.y + _tmp.y, p.z + _tmp.z);
        _fwd.set(0, 0, 1).applyQuaternion(model.group.quaternion);
        c.yaw = Math.atan2(_fwd.x, _fwd.z);
        c.velocity.set(body.velocity.x, body.velocity.y, body.velocity.z);
        for (let i = 0; i < 4; i++) {
          const w = rv.wheelInfos[i], m = model.wheels[i];
          m.pivot.position.y = def.wheelRadius + (rest - w.suspensionLength);
          m.pivot.rotation.y = w.steering;
          m.spin.rotation.x = -w.rotation;
        }
        const night = game.sky && !game.sky.isStub ? game.sky.nightFactor : 0;
        model.setLights({ head: night > 0.4 ? 1 : 0, brake: ctl.brake > 0 && c.speed > 1 ? 1 : 0, reverse: c.speed < -0.5 ? 1 : 0, time: game.time.elapsed });
      },
      reset() {
        _q.setFromAxisAngle(_tmp.set(0, 1, 0), c.yaw);
        P.setPose(body, body.position.x, 1.2, body.position.z, _q);
        if (Number.isNaN(body.position.x) || body.position.y < -20) P.setPose(body, 0, 1.2, 0, _q.identity());
      },
    };
    return c;
  }

  // ---- adapter over the real vehicle system once it exists
  function makeRealCar() {
    const v = game.vehicles.spawn('sport', { position: [0, 0.8, 0], yaw: 0 });
    if (!v) return null;
    return {
      position: v.position, velocity: v.velocity, get yaw() { return v.yaw; }, get speed() { return v.speed; }, def: v.def, name: v.def.name, real: v,
      apply(k) {
        const c = v.controls;
        c.steer = k.steer;
        if (k.brake > 0 && v.speed < 1.5 && k.throttle === 0) { c.throttle = -k.brake; c.brake = 0; } else { c.throttle = k.throttle; c.brake = k.brake; }
        c.handbrake = !!k.handbrake;
      },
      sync() {},
      reset() { v.teleport(v.position.x, 0.8, v.position.z, v.yaw); if (v.repair) v.repair(); },
    };
  }

  function button(id, cls, label, key) {
    const el = document.createElement('div');
    el.id = id; el.className = 'b ' + cls; el.textContent = label;
    const set = (on) => { held[key] = on; el.classList.toggle('on', on); };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } set(true); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, () => set(false));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    return el;
  }

  function buildDom() {
    injectTheme(); injectCSS('lodos-sandbox', CSS);
    root = document.createElement('div'); root.id = 'sb';
    const tag = document.createElement('div'); tag.id = 'sb-tag';
    tag.innerHTML = 'ÖN SÜRÜM<small>Sürüş denemesi — oyun yapım aşamasında</small>';
    spdEl = document.createElement('div'); spdEl.id = 'sb-spd'; spdEl.innerHTML = '0<small>KM/S</small>';
    const top = document.createElement('div'); top.id = 'sb-top';
    const mk = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.addEventListener('click', () => { fn(b); game.audio.unlock(); }); top.appendChild(b); return b; };
    mk('SAAT', () => { const s = game.sky; if (!s.isStub) s.setTime((Math.floor(s.timeOfDay / 3) * 3 + 3) % 24 + 0.5); });
    mk('HAVA', (b) => { const s = game.sky; if (!s.isStub) { weatherIdx = (weatherIdx + 1) % WEATHER.length; s.setWeather(WEATHER[weatherIdx], 4); b.textContent = 'HAVA: ' + WEATHER_TR[WEATHER[weatherIdx]]; } });
    mk('SIFIRLA', () => { if (car) car.reset(); });
    root.append(tag, spdEl, top);
    if (game.input.isStub) root.append(button('sb-l', 'big', '◀', 'l'), button('sb-r', 'big', '▶', 'r'), button('sb-gas', 'big', 'GAZ', 'gas'), button('sb-brk', 'mid', 'FREN', 'brk'));
    game.uiRoot.appendChild(root);
    window.addEventListener('keydown', (e) => { keys[e.code] = true; });
    window.addEventListener('keyup', (e) => { keys[e.code] = false; });
    window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  }

  const sandbox = {
    name: 'sandbox',
    get car() { return car; },
    /** Start the provisional drive mode. No-op once the real player system exists. */
    start() {
      if (active || !game.player.isStub) return false;
      active = true;
      buildDom();
      car = (!game.vehicles.isStub && makeRealCar()) || makeSimpleCar(VEHICLE_DEFS.sport);
      if (!game.input.isStub) game.input.setContext('vehicle');
      if (!game.cameraRig.isStub) game.cameraRig.follow(car.real || car, 'vehicle');
      game.setMode('play');
      return true;
    },
    fixedUpdate(h) {
      if (!active || !car) return;
      const inp = game.input;
      let steerIn;
      if (!inp.isStub) {
        ctl.throttle = inp.throttle || 0; ctl.brake = inp.brake || 0; steerIn = inp.steer || 0; ctl.handbrake = !!inp.handbrake;
      } else {
        ctl.throttle = held.gas || keys.KeyW || keys.ArrowUp ? 1 : 0;
        ctl.brake = held.brk || keys.KeyS || keys.ArrowDown ? 1 : 0;
        steerIn = (held.r || keys.KeyD || keys.ArrowRight ? 1 : 0) - (held.l || keys.KeyA || keys.ArrowLeft ? 1 : 0);
      }
      steerSm = moveToward(steerSm, steerIn, h * (steerIn === 0 ? 5 : 3.2));
      ctl.steer = steerSm;
      car.apply(ctl);
    },
    update(dt) {
      if (!active || !car) return;
      car.sync();
      const s = Math.round(Math.abs(car.speed) * 3.6);
      if (s !== lastSpd) { lastSpd = s; spdEl.firstChild.nodeValue = String(s); }
    },
    lateUpdate(dt) {
      if (!active || !car || !game.cameraRig.isStub) return;
      // minimal chase camera until the real camera rig exists
      const cam = game.camera, p = car.position;
      camYaw = dampAngle(camYaw, car.yaw, 3.2, dt);
      const dist = 6.4 + Math.min(3, Math.abs(car.speed) * 0.05), h = 2.5;
      _tmp.set(p.x - Math.sin(camYaw) * dist, p.y + h, p.z - Math.cos(camYaw) * dist);
      cam.position.x = damp(cam.position.x, _tmp.x, 10, dt); cam.position.y = damp(cam.position.y, _tmp.y, 6, dt); cam.position.z = damp(cam.position.z, _tmp.z, 10, dt);
      _look.set(p.x, p.y + 1.1, p.z);
      cam.lookAt(_look);
      const fov = 60 + Math.min(16, Math.abs(car.speed) * 0.3);
      if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = damp(cam.fov, fov, 4, dt); cam.updateProjectionMatrix(); }
      if (!game.sky.isStub) game.sky.setShadowFocus(p);
    },
  };
  return sandbox;
}
