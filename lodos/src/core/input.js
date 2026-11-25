// Unified player input: keyboard + mouse, gamepad (standard mapping) and on-screen touch controls (ui/touch.js).
// Everything is latched once per frame in frameUpdate(), so pressed()/released() are true for exactly one frame
// and taps that start and end between two frames are never lost.
//
// Contract (ARCHITECTURE.md "input"): moveX/moveY, lookX/lookY, throttle/brake/steer/handbrake, down/pressed/released,
// context/setContext, scheme, setEnabled, vibrate, setPrompt, pointerLocked/requestPointerLock.
//
// API beyond the contract:
//   ACTIONS (export)                 list of every action name
//   enabled: bool                    current setEnabled() state
//   getPrompt(action) → text|null    label set through setPrompt()                       → 'input:prompt' { action, text }
//   keyLabel(action) → string        short hint for the current scheme ('F', 'BOŞLUK', 'Y', '' on touch) for HUD prompts
//   releaseAll()                     drop every held key / button / finger (also done on blur, hidden tab, 'app:visibility')
//   exitPointerLock()
//   touch                            on-screen controls, see ui/touch.js: { setVisible(bool), visible, layout, rect(id), refresh(), setArmed(bool|null), root }
//   dispose()
//   air                              flight axes, live only in the 'air' context (aircraft), all 0 elsewhere:
//                                    { pitch −1..1 (+ = pull back / nose up), roll −1..1 (+ right), yaw −1..1 (+ right),
//                                      throttleRate −1..1 (lever speed: + = more power), throttleSet (−1 = none, else 0..1),
//                                      brake 0..1, stickHeld (touch / pad stick deflected: no auto-level wanted) }
//                                    keyboard: W/S (↑/↓) pitch (W = nose down), A/D roll, Q/E rudder, Shift/Ctrl throttle,
//                                    Space wheel brakes, F exit (E is the rudder here); gamepad: left stick pitch / roll,
//                                    LB/RB rudder, RT/LT throttle up/down, A brakes, Y exit; touch: ui/touch.js 'air' layout.
//                                    Context 'air' allows interact, camera, lookBack, map, radio, headlights, handbrake.
//   → 'input:action' { action, blocked }   every press edge; blocked = the action is currently gated off for gameplay (menus may still use it)
// Behaviour notes:
//   - Vehicle axes (throttle/brake/steer/handbrake) are live only in the 'vehicle' context; there moveX mirrors steer and
//     moveY mirrors throttle − brake. In every other context they are 0.
//   - Gameplay actions are gated off while disabled, while game.paused and in the 'menu'/'cutscene' contexts; 'pause' and 'skip' always work.
//     `jump` exists only on foot; `handbrake`, `horn`, `headlights`, `radioNext/Prev` only in a vehicle.
//   - Context follows the game by itself: 'game:mode' menu/cutscene/play and 'player:enterVehicle'/'player:exitVehicle'
//     switch it; explicit setContext() calls always win.
//   - Losing pointer lock through the browser (Esc) is reported as a 'pause' press.
// Look (lookX > 0 = turn right, lookY > 0 = look up; core/camera.js applies the signs to its yaw / pitch):
//   - mouse: raw, linear (no smoothing, no acceleration).
//   - touch drag: light distance-preserving smoothing (one-pole, ~25 ms; every pixel dragged is applied, just spread over
//     a frame or two) + a speed curve (slow drags are precise, fast flicks turn further). settings.lookSmoothing=false
//     turns both off.
//   - touch look stick / gamepad right stick: rate-based with dead zone + curve; holding a stick at the rim ramps a
//     turn boost up to ×1.55 over ~0.4 s.
//   - zoom: while cameraRig.zoomFov is set (sniper scope) the look rate is also scaled by zoomFov / cameraRig.baseFov.
//   - sensitivity: settings.lookSensitivity × context multiplier (settings.lookSensAim while the player aims, default 0.75;
//     settings.lookSensVehicle in a vehicle, default 1). invertY flips only the vertical axis.
//   Settings that may be absent from game.settings fall back to defaults: touchStick, touchLook (ui/touch.js),
//   lookSmoothing (true), lookSensAim (0.75), lookSensVehicle (1).
import { clamp, moveToward } from './util.js';
import { createTouchControls } from '../ui/touch.js';

export const ACTIONS = Object.freeze([
  'interact', 'jump', 'sprint', 'fire', 'aim', 'reload', 'nextWeapon', 'prevWeapon', 'horn', 'headlights',
  'radioNext', 'radioPrev', 'camera', 'lookBack', 'pause', 'map', 'skip', 'handbrake',
]);
const N = ACTIONS.length;
const A = Object.create(null);
for (let i = 0; i < N; i++) A[ACTIONS[i]] = i;

// context bits
const FOOT = 1, VEHICLE = 2, MENU = 4, CUTSCENE = 8, AIR = 16;
const CTX_BIT = { foot: FOOT, vehicle: VEHICLE, menu: MENU, cutscene: CUTSCENE, air: AIR };
const MASK = new Uint8Array(N).fill(FOOT | VEHICLE);
MASK[A.jump] = FOOT;
MASK[A.handbrake] = MASK[A.headlights] = MASK[A.radioNext] = MASK[A.radioPrev] = VEHICLE | AIR;
MASK[A.horn] = VEHICLE;
MASK[A.interact] = MASK[A.camera] = MASK[A.lookBack] = MASK[A.map] = FOOT | VEHICLE | AIR;
// keys that are flight controls in the air (their foot / car actions are not fired there)
const AIR_KEYS = { KeyQ: 1, KeyE: 1, ShiftLeft: 1, ShiftRight: 1, ControlLeft: 1, ControlRight: 1 };
const ALWAYS = new Uint8Array(N);
ALWAYS[A.pause] = ALWAYS[A.skip] = 1;

// keyboard (event.code)
const UP = 0, DOWN = 1, LEFT = 2, RIGHT = 3;
const KEY_DIR = { KeyW: UP, ArrowUp: UP, KeyS: DOWN, ArrowDown: DOWN, KeyA: LEFT, ArrowLeft: LEFT, KeyD: RIGHT, ArrowRight: RIGHT };
const KEY_ACTIONS = {
  ShiftLeft: [A.sprint], ShiftRight: [A.sprint], Space: [A.jump, A.handbrake], KeyF: [A.interact], KeyE: [A.interact],
  KeyR: [A.reload], KeyQ: [A.nextWeapon], KeyH: [A.horn], KeyL: [A.headlights], Period: [A.radioNext], Comma: [A.radioPrev],
  KeyC: [A.camera], KeyB: [A.lookBack], Escape: [A.pause], KeyP: [A.pause], KeyM: [A.map], Enter: [A.skip], NumpadEnter: [A.skip],
};
const KEY_LABEL = {
  interact: 'F', jump: 'BOŞLUK', sprint: 'SHIFT', fire: 'SOL TIK', aim: 'SAĞ TIK', reload: 'R', nextWeapon: 'Q', prevWeapon: 'TEKER',
  horn: 'H', headlights: 'L', radioNext: '.', radioPrev: ',', camera: 'C', lookBack: 'B', pause: 'ESC', map: 'M', skip: 'ENTER', handbrake: 'BOŞLUK',
};
const PAD_LABEL = {
  interact: 'Y', jump: 'A', sprint: 'LB', fire: 'RT', aim: 'LT', reload: 'X', nextWeapon: 'D-PAD ▶', prevWeapon: 'D-PAD ◀', horn: 'L3',
  headlights: 'D-PAD ▼', radioNext: 'D-PAD ▶', radioPrev: 'D-PAD ◀', camera: 'D-PAD ▲', lookBack: 'R3', pause: 'START', map: 'SELECT', skip: 'A', handbrake: 'A',
};

// tuning
const MOUSE_RAD_PER_PX = 0.0023;
const TOUCH_RAD_PER_PX = 0.0044;
const PAD_YAW_RATE = 3.0, PAD_PITCH_RATE = 1.9;      // rad/s at full deflection
const PAD_DEAD = 0.16, PAD_OUTER = 0.96;
const LOCK_SPIKE = 400;                               // px in one mouse event under pointer lock = warp artefact
const LOOK_MAX = 1.6;                                 // rad per frame safety clamp
const TOUCH_SMOOTH_TAU = 0.025;                       // s, touch drag smoothing time constant
const TOUCH_ACCEL_LO = 0.82, TOUCH_ACCEL_HI = 1.45;   // gain at slow (< 120 px/s) and fast (> 1500 px/s) drags
const TSTICK_YAW_RATE = 3.1, TSTICK_PITCH_RATE = 1.8; // rad/s, touch look stick at full deflection
const BOOST_MAX = 0.55, BOOST_IN = 1.4, BOOST_OUT = 6; // rim turn boost: extra gain, ramp-in /s, decay /s
const KB_MOVE_RATE = 10;                              // 1/s, digital → analog on foot
const KB_STEER_IN = 3.4, KB_STEER_FLIP = 9, KB_STEER_OUT = 6;
const KB_PEDAL_IN = 6, KB_PEDAL_OUT = 10;
const TOUCH_PEDAL_IN = 9, TOUCH_PEDAL_OUT = 12;
const TOUCH_STEER_FOLLOW = 14;
const TOUCH_STEER_RETURN = 9, TOUCH_STEER_SETTLE = 0.6;   // exponential glide (1/s) + linear tail (1/s) so it lands exactly on 0

const finite = (v, d) => (Number.isFinite(v) ? v : d);
const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function createInput(game) {
  const ev = game.events;
  const canvas = game.canvas;

  // per-source action state (kb = number of keys held for the action)
  const kb = new Uint8Array(N), ms = new Uint8Array(N), gp = new Uint8Array(N), tc = new Uint8Array(N);
  const pend = new Uint8Array(N);       // press seen since the last frame
  const st = new Uint8Array(N);         // latched: down
  const prs = new Uint8Array(N);        // latched: pressed this frame
  const rel = new Uint8Array(N);        // latched: released this frame
  const defer = new Uint8Array(N);      // tap finished within one frame → release next frame

  const keys = Object.create(null);     // code → held
  const dirs = new Uint8Array(4);
  const prompts = Object.create(null);
  const offs = [];                      // event bus unsubscribers
  const dom = [];                       // [target, type, fn, opts]

  let context = 'foot', playContext = 'foot', ctxBit = FOOT;
  let scheme = game.isTouch && game.isMobile ? 'touch' : 'keyboard';
  let enabled = true;
  let touch = null;

  // mouse
  let locked = false, lockWanted = false, lockBroken = false, weExited = false, mouseHeld = 0, swallowFire = false;
  let lastMX = 0, lastMY = 0, mouseDX = 0, mouseDY = 0, lastEscape = -1e9;
  // keyboard smoothing
  let kbMX = 0, kbMY = 0, kbSteer = 0, kbThrottle = 0, kbBrake = 0;
  // touch smoothing
  let tSteer = 0, tGas = 0, tBrake = 0;
  let tLookX = 0, tLookY = 0, boostT = 0;    // touch drag residue (px), rim boost (touch stick / pad)
  // gamepad
  let padOK = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
  let padIndex = -1, padScan = 0, padMX = 0, padMY = 0, padLX = 0, padLY = 0, padThrottle = 0, padBrake = 0;
  let padRud = 0, padA = 0;
  // flight
  let kbPitch = 0, kbRoll = 0, kbYaw = 0, tRud = 0;
  const noAct = Object.create(null);     // air keys pressed in the 'air' context: no actions bound for this press
  const air = { pitch: 0, roll: 0, yaw: 0, throttleRate: 0, throttleSet: -1, brake: 0, stickHeld: false };

  /** Raw state written by ui/touch.js (plain numbers, no allocations). */
  const touchState = {
    moveX: 0, moveY: 0, steer: 0, steerHeld: false, steerAnalog: true, gas: false, brake: false, lookDX: 0, lookDY: 0, lookJX: 0, lookJY: 0,
    stickHeld: false, thrUp: false, thrDown: false, rudL: false, rudR: false, abrake: false,
  };
  const opt = (key, def) => { const v = game.settings[key]; return v === undefined || v === null ? def : v; };

  const playing = () => enabled && !game.paused && (ctxBit & (FOOT | VEHICLE | AIR)) !== 0;
  const allowed = (a) => ALWAYS[a] === 1 || (enabled && !game.paused && (MASK[a] & ctxBit) !== 0);
  const isDown = (a) => kb[a] > 0 || ms[a] === 1 || gp[a] === 1 || tc[a] === 1;

  function setSrc(arr, a, on) {
    const v = on ? 1 : 0;
    if (arr[a] === v) return;
    arr[a] = v;
    if (v) pend[a] = 1;
  }
  const tap = (a) => { pend[a] = 1; };

  function setScheme(s) {
    if (s === scheme) return;
    scheme = s;
    ev.emit('input:scheme', { scheme });
    if (touch) touch.sync();
  }

  // ---------------------------------------------------------------- keyboard
  function typing(t) {
    if (!t || !t.tagName) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
  }

  function onKeyDown(e) {
    const code = e.code;
    const dir = KEY_DIR[code], airKey = AIR_KEYS[code] === 1;
    let acts = KEY_ACTIONS[code];
    if (dir === undefined && acts === undefined && !airKey) return;
    const ctrlOk = ctxBit === AIR || code === 'ControlLeft' || code === 'ControlRight';
    if ((e.ctrlKey && !ctrlOk) || e.metaKey || e.altKey || typing(e.target)) return;
    // only swallow game keys, only while the game is actually being played; Escape always stays with the browser
    if (code !== 'Escape' && playing() && game.mode !== 'menu') e.preventDefault();
    if (e.repeat || keys[code] === 1) return;
    keys[code] = 1;
    if (code === 'Escape') lastEscape = performance.now();
    setScheme('keyboard');
    if (dir !== undefined) dirs[dir]++;
    if (airKey && ctxBit === AIR) { noAct[code] = 1; acts = undefined; }
    if (acts !== undefined) for (let i = 0; i < acts.length; i++) { const a = acts[i]; if (kb[a]++ === 0) pend[a] = 1; }
  }

  function onKeyUp(e) {
    const code = e.code;
    if (keys[code] !== 1) return;
    keys[code] = 0;
    const dir = KEY_DIR[code];
    let acts = KEY_ACTIONS[code];
    if (noAct[code] === 1) { noAct[code] = 0; acts = undefined; }
    if (dir !== undefined && dirs[dir] > 0) dirs[dir]--;
    if (acts !== undefined) for (let i = 0; i < acts.length; i++) { const a = acts[i]; if (kb[a] > 0) kb[a]--; }
  }

  // ---------------------------------------------------------------- mouse (Pointer Events, pointerType 'mouse' only:
  // emulated mouse events that follow touches never reach this code)
  const onGameSurface = (t) => t === canvas || (touch !== null && t === touch.root);

  function tryLock() {
    if (locked || lockBroken || typeof canvas.requestPointerLock !== 'function') return false;
    lockWanted = true;
    try {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { lockBroken = true; lockWanted = false; });
    } catch (err) { lockBroken = true; lockWanted = false; return false; }
    return true;
  }

  function exitPointerLock() {
    lockWanted = false;
    if (!locked) return;
    weExited = true;
    try { document.exitPointerLock(); } catch (err) { /* not supported */ }
  }

  function onPointerDown(e) {
    if (e.pointerType !== 'mouse') {
      // the first touch after mouse / gamepad play reveals the layer: hand that same finger to it so it is not lost
      const was = scheme;
      setScheme('touch');
      if (was !== 'touch' && touch && touch.visible && e.target === canvas) touch.adopt(e);
      return;
    }
    if (!locked && !onGameSurface(e.target)) return;
    setScheme('keyboard');
    if (!playing() || game.mode === 'menu') return;
    mouseHeld |= 1 << e.button;
    lastMX = e.clientX; lastMY = e.clientY;
    if (e.button === 0) {
      // the click that captures the mouse does not also shoot
      swallowFire = !locked && tryLock();
      if (!swallowFire) setSrc(ms, A.fire, true);
    } else if (e.button === 2) setSrc(ms, A.aim, true);
  }

  function onPointerMove(e) {
    if (e.pointerType !== 'mouse') return;
    if (locked) {
      // browsers occasionally report one huge bogus delta when the cursor is re-centred: drop it
      const dx = finite(e.movementX, 0), dy = finite(e.movementY, 0);
      if (Math.abs(dx) < LOCK_SPIKE && Math.abs(dy) < LOCK_SPIKE) { mouseDX += dx; mouseDY += dy; }
    } else if (mouseHeld !== 0) {
      // no pointer lock (denied, sandboxed iframe, not yet granted): drag with a button held to look
      mouseDX += e.clientX - lastMX; mouseDY += e.clientY - lastMY;
      lastMX = e.clientX; lastMY = e.clientY;
    }
  }

  function onPointerUp(e) {
    if (e.pointerType !== 'mouse') return;
    mouseHeld &= ~(1 << e.button);
    if (e.type === 'pointercancel') mouseHeld = 0;
    if (e.button === 0 || mouseHeld === 0) { setSrc(ms, A.fire, false); swallowFire = false; }
    if (e.button === 2 || mouseHeld === 0) setSrc(ms, A.aim, false);
  }

  function onWheel(e) {
    if (!onGameSurface(e.target) && !locked) return;
    if (!playing() || game.mode === 'menu') return;
    e.preventDefault();
    setScheme('keyboard');
    if (e.deltaY > 0) tap(A.nextWeapon); else if (e.deltaY < 0) tap(A.prevWeapon);
  }

  function onContextMenu(e) { e.preventDefault(); }

  function onLockChange() {
    const now = document.pointerLockElement === canvas;
    if (now === locked) return;
    locked = now;
    if (locked) { lockWanted = false; weExited = false; mouseDX = 0; mouseDY = 0; return; }
    // the browser took the lock away (Esc): treat it as the pause key unless Escape itself already arrived
    if (!weExited && playing() && performance.now() - lastEscape > 250) tap(A.pause);
    weExited = false;
    mouseHeld = 0; ms.fill(0);
  }

  function onLockError() { lockBroken = true; lockWanted = false; }

  // ---------------------------------------------------------------- gamepad
  /** Radial dead zone + response curve; writes padLX/padLY. */
  function stick(x, y, expo) {
    x = finite(x, 0); y = finite(y, 0);
    const m = Math.hypot(x, y);
    if (m <= PAD_DEAD) { padLX = 0; padLY = 0; return 0; }
    const t = Math.min(1, (m - PAD_DEAD) / (PAD_OUTER - PAD_DEAD));
    const k = Math.pow(t, expo) / m;
    padLX = x * k; padLY = y * k;
    return t;
  }

  function clearPad() {
    padIndex = -1; padMX = 0; padMY = 0; padThrottle = 0; padBrake = 0; padLX = 0; padLY = 0; padRud = 0; padA = 0;
    gp.fill(0);
  }

  function pollGamepad(dt) {
    if (!padOK) return;
    if (padIndex < 0) { padScan -= dt; if (padScan > 0) return; padScan = 0.75; }
    let pads = null;
    try { pads = navigator.getGamepads(); } catch (err) { padOK = false; clearPad(); return; }
    let pad = null;
    if (pads) {
      if (padIndex >= 0 && pads[padIndex] && pads[padIndex].connected) pad = pads[padIndex];
      else for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected && pads[i].buttons.length >= 10) { pad = pads[i]; break; }
    }
    if (!pad) { if (padIndex >= 0) clearPad(); padLX = 0; padLY = 0; return; }
    padIndex = pad.index;
    const b = pad.buttons, ax = pad.axes;
    const on = (i) => (i < b.length && b[i].pressed ? 1 : 0);
    const val = (i) => (i < b.length ? finite(b[i].value, 0) : 0);
    const veh = ctxBit === VEHICLE;
    padRud = on(5) - on(4); padA = on(0);

    const active = stick(ax[0], ax[1], 1.3);
    padMX = padLX; padMY = -padLY;
    const lookAmt = stick(ax[2], ax[3], 2.0);       // result stays in padLX / padLY for this frame's look
    const lt = val(6), rt = val(7);
    padThrottle = rt > 0.04 ? rt : 0;
    padBrake = lt > 0.04 ? lt : 0;

    let any = active > 0.3 || lookAmt > 0.3 || lt > 0.3 || rt > 0.3;
    for (let i = 0; i < b.length && !any; i++) if (b[i].pressed) any = true;
    if (any) setScheme('gamepad');

    setSrc(gp, A.jump, on(0));
    setSrc(gp, A.handbrake, on(0));
    setSrc(gp, A.skip, on(0) && !playing());        // A skips cutscenes / dialogue screens, never mid-gameplay
    setSrc(gp, A.reload, on(2));
    setSrc(gp, A.interact, on(3));
    setSrc(gp, A.fire, on(1) || on(5) || (!veh && rt > 0.35));
    setSrc(gp, A.aim, !veh && lt > 0.35);
    setSrc(gp, A.sprint, !veh && (on(4) || on(10)));
    setSrc(gp, A.horn, veh && on(10));
    setSrc(gp, A.lookBack, on(11) || (veh && on(4)));
    setSrc(gp, A.camera, on(12));
    setSrc(gp, A.headlights, on(13));
    setSrc(gp, A.prevWeapon, !veh && on(14));
    setSrc(gp, A.nextWeapon, !veh && on(15));
    setSrc(gp, A.radioPrev, veh && on(14));
    setSrc(gp, A.radioNext, veh && on(15));
    setSrc(gp, A.map, on(8));
    setSrc(gp, A.pause, on(9));
  }

  // ---------------------------------------------------------------- release / lifecycle
  function releaseAll() {
    for (const k in keys) keys[k] = 0;
    kb.fill(0); ms.fill(0); gp.fill(0); tc.fill(0); pend.fill(0); dirs.fill(0);
    mouseHeld = 0; mouseDX = 0; mouseDY = 0; swallowFire = false;
    kbMX = kbMY = kbSteer = kbThrottle = kbBrake = 0;
    tSteer = tGas = tBrake = 0;
    tLookX = tLookY = boostT = 0;
    padMX = padMY = padThrottle = padBrake = padLX = padLY = padRud = padA = 0;
    for (const k in noAct) noAct[k] = 0;
    kbPitch = kbRoll = kbYaw = tRud = 0;
    air.pitch = air.roll = air.yaw = air.throttleRate = air.brake = 0; air.throttleSet = -1; air.stickHeld = false;
    if (touch) touch.releaseAll();
    input.moveX = input.moveY = input.lookX = input.lookY = 0;
    input.throttle = input.brake = input.steer = 0;
    input.handbrake = false;
  }

  function setContext(ctx) {
    if (!CTX_BIT[ctx] || ctx === context) return;
    context = ctx; ctxBit = CTX_BIT[ctx];
    input.context = ctx;
    if (ctx === 'foot' || ctx === 'vehicle' || ctx === 'air') playContext = ctx;
    else exitPointerLock();
    // analog state never carries over between layouts
    kbSteer = kbThrottle = kbBrake = tSteer = tGas = tBrake = 0;
    if (touch) touch.sync();
    ev.emit('input:context', { context: ctx });
  }

  function listen(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    dom.push([target, type, fn, opts]);
  }

  // ---------------------------------------------------------------- public object
  const input = {
    name: 'input',
    moveX: 0, moveY: 0, lookX: 0, lookY: 0,
    throttle: 0, brake: 0, steer: 0, handbrake: false,
    air,
    context,
    get scheme() { return scheme; },
    get enabled() { return enabled; },
    get pointerLocked() { return locked; },
    touch: null,

    down(action) { const a = A[action]; return a !== undefined && st[a] === 1; },
    pressed(action) { const a = A[action]; return a !== undefined && prs[a] === 1; },
    released(action) { const a = A[action]; return a !== undefined && rel[a] === 1; },

    setContext,

    setEnabled(on) {
      on = !!on;
      if (on === enabled) return;
      enabled = on;
      if (!on) { mouseDX = 0; mouseDY = 0; touchState.lookDX = 0; touchState.lookDY = 0; }
      if (touch) touch.sync();
    },

    /** Haptics: phone vibration, or controller rumble while a gamepad is the active device. */
    vibrate(pattern) {
      if (!game.settings.vibration) return false;
      try {
        if (scheme === 'gamepad' && padIndex >= 0) {
          const pad = navigator.getGamepads()[padIndex];
          const act = pad && pad.vibrationActuator;
          if (!act || typeof act.playEffect !== 'function') return false;
          let dur = 0;
          if (typeof pattern === 'number') dur = pattern; else if (pattern && pattern.length) for (let i = 0; i < pattern.length; i++) dur += +pattern[i] || 0;
          dur = clamp(finite(dur, 0), 0, 2000);
          if (dur <= 0) return false;
          const strong = clamp(dur / 120, 0.25, 1);
          const p = act.playEffect('dual-rumble', { startDelay: 0, duration: dur, weakMagnitude: Math.min(1, strong * 0.8 + 0.2), strongMagnitude: strong });
          if (p && typeof p.catch === 'function') p.catch(() => {});
          return true;
        }
        if (typeof navigator.vibrate !== 'function') return false;
        const ua = navigator.userActivation;
        if (ua && !ua.hasBeenActive) return false;     // browsers reject (and log) vibration before the first gesture
        return !!navigator.vibrate(pattern);
      } catch (err) { return false; }
    },

    setPrompt(action, text) {
      if (A[action] === undefined) return;
      const t = text === null || text === undefined || text === '' ? null : String(text);
      if ((prompts[action] || null) === t) return;
      prompts[action] = t;
      if (touch) touch.setPrompt(action, t);
      ev.emit('input:prompt', { action, text: t });
    },
    getPrompt(action) { return prompts[action] || null; },

    keyLabel(action) {
      if (scheme === 'touch') return '';
      return (scheme === 'gamepad' ? PAD_LABEL[action] : KEY_LABEL[action]) || '';
    },

    /** Ask for mouse capture (needs a user gesture). Returns false when pointer lock is unavailable. */
    requestPointerLock() { lockBroken = false; return tryLock(); },
    exitPointerLock,
    releaseAll,

    init() {
      listen(window, 'keydown', onKeyDown);
      listen(window, 'keyup', onKeyUp);
      listen(window, 'blur', releaseAll);
      listen(window, 'pointerdown', onPointerDown, true);
      listen(window, 'pointermove', onPointerMove);
      listen(window, 'pointerup', onPointerUp);
      listen(window, 'pointercancel', onPointerUp);
      listen(window, 'wheel', onWheel, { passive: false });
      listen(canvas, 'contextmenu', onContextMenu);
      listen(document, 'pointerlockchange', onLockChange);
      listen(document, 'pointerlockerror', onLockError);
      listen(document, 'visibilitychange', () => { if (document.hidden) { releaseAll(); exitPointerLock(); } });
      listen(window, 'gamepaddisconnected', (e) => { if (e.gamepad && e.gamepad.index === padIndex) clearPad(); });
      listen(window, 'gamepadconnected', () => { padScan = 0; });

      touch = createTouchControls(game, {
        state: touchState,
        set(action, on) { const a = A[action]; if (a !== undefined) setSrc(tc, a, on); },
        vibrate(msec) { input.vibrate(msec); },
      });
      input.touch = touch;
      touch.sync();

      offs.push(ev.on('app:visibility', () => { releaseAll(); exitPointerLock(); }));
      offs.push(ev.on('game:paused', (p) => {
        if (p && p.paused) { exitPointerLock(); releaseAll(); }
        touch.sync();
      }));
      offs.push(ev.on('game:mode', (m) => {
        if (!m) return;
        if (m.mode === 'menu') setContext('menu');
        else if (m.mode === 'cutscene') setContext('cutscene');
        else if (m.mode === 'play' && (context === 'menu' || context === 'cutscene')) setContext(playContext);
      }));
      offs.push(ev.on('player:enterVehicle', (e) => {
        playContext = e && e.vehicle && e.vehicle.isAircraft ? 'air' : 'vehicle';
        if (context === 'foot') setContext(playContext);
      }));
      offs.push(ev.on('player:exitVehicle', () => { playContext = 'foot'; if (context === 'vehicle' || context === 'air') setContext('foot'); }));
      offs.push(ev.on('settings:changed', (s) => { if (s && (s.key === 'steerMode' || s.key === 'touchStick' || s.key === 'touchLook')) touch.sync(); }));
      offs.push(ev.on('quality:changed', () => touch.refresh()));
      offs.push(ev.on('resize', () => touch.refresh()));
    },

    frameUpdate(realDt) {
      const dt = clamp(finite(realDt, 0), 0, 0.1);
      pollGamepad(dt);
      if (touch) touch.update(dt);

      // ---- actions: latch edges
      for (let a = 0; a < N; a++) {
        const ok = allowed(a);
        const eff = ok && isDown(a);
        const tapped = ok && pend[a] === 1;
        const was = st[a] === 1;
        prs[a] = 0; rel[a] = 0;
        if (defer[a] === 1) { defer[a] = 0; rel[a] = 1; st[a] = 0; continue; }   // a new tap queued meanwhile fires next frame
        else if (!was && (eff || tapped)) { prs[a] = 1; st[a] = 1; if (!eff) defer[a] = 1; }
        else if (was && !eff) { rel[a] = 1; st[a] = 0; }
        if (pend[a] === 1) {
          pend[a] = 0;
          ev.emit('input:action', { action: ACTIONS[a], blocked: !ok });
        }
      }

      // ---- axes
      const play = playing();
      const kx = (dirs[RIGHT] > 0 ? 1 : 0) - (dirs[LEFT] > 0 ? 1 : 0);
      const ky = (dirs[UP] > 0 ? 1 : 0) - (dirs[DOWN] > 0 ? 1 : 0);
      const ts = touchState;
      let mx = 0, my = 0, steer = 0, throttle = 0, brake = 0;
      if (play && ctxBit === FOOT) {
        const diag = kx !== 0 && ky !== 0 ? Math.SQRT1_2 : 1;
        kbMX = moveToward(kbMX, kx * diag, KB_MOVE_RATE * dt);
        kbMY = moveToward(kbMY, ky * diag, KB_MOVE_RATE * dt);
        mx = kbMX + padMX + ts.moveX; my = kbMY + padMY + ts.moveY;
        const m = Math.hypot(mx, my);
        if (m > 1) { mx /= m; my /= m; }
        kbSteer = kbThrottle = kbBrake = tSteer = tGas = tBrake = 0;
      } else if (play && ctxBit === VEHICLE) {
        // keyboard: digital → analog, quick to flip, quicker to centre than to turn in
        const rate = kx === 0 ? KB_STEER_OUT : (kx * kbSteer < 0 ? KB_STEER_FLIP : KB_STEER_IN);
        kbSteer = moveToward(kbSteer, kx, rate * dt);
        kbThrottle = moveToward(kbThrottle, ky > 0 ? 1 : 0, (ky > 0 ? KB_PEDAL_IN : KB_PEDAL_OUT) * dt);
        kbBrake = moveToward(kbBrake, ky < 0 ? 1 : 0, (ky < 0 ? KB_PEDAL_IN : KB_PEDAL_OUT) * dt);
        // touch: analog stick follows the thumb, arrow buttons ramp like keys; both glide back to centre
        if (ts.steerHeld) {
          if (ts.steerAnalog) tSteer += (ts.steer - tSteer) * (1 - Math.exp(-TOUCH_STEER_FOLLOW * dt * 2));
          else tSteer = moveToward(tSteer, ts.steer, (ts.steer * tSteer < 0 ? KB_STEER_FLIP : KB_STEER_IN) * dt);
        } else tSteer = moveToward(tSteer * Math.exp(-TOUCH_STEER_RETURN * dt), 0, TOUCH_STEER_SETTLE * dt);
        tGas = moveToward(tGas, ts.gas ? 1 : 0, (ts.gas ? TOUCH_PEDAL_IN : TOUCH_PEDAL_OUT) * dt);
        tBrake = moveToward(tBrake, ts.brake ? 1 : 0, (ts.brake ? TOUCH_PEDAL_IN : TOUCH_PEDAL_OUT) * dt);
        steer = clamp(kbSteer + padMX + tSteer, -1, 1);
        throttle = clamp(Math.max(kbThrottle, padThrottle, tGas), 0, 1);
        brake = clamp(Math.max(kbBrake, padBrake, tBrake), 0, 1);
        mx = steer; my = throttle - brake;
        kbMX = kbMY = 0;
      } else if (play && ctxBit === AIR) {
        // flight: W = push (nose down), S = pull; digital keys ramp like a stick
        const kp = (dirs[DOWN] > 0 ? 1 : 0) - (dirs[UP] > 0 ? 1 : 0);
        const ky2 = (keys.KeyE === 1 ? 1 : 0) - (keys.KeyQ === 1 ? 1 : 0);
        kbPitch = moveToward(kbPitch, kp, (kp === 0 ? 5 : 2.6) * dt);
        kbRoll = moveToward(kbRoll, kx, (kx === 0 ? 6 : 3.2) * dt);
        kbYaw = moveToward(kbYaw, ky2, 4 * dt);
        const tr = (ts.rudR ? 1 : 0) - (ts.rudL ? 1 : 0);
        tRud = moveToward(tRud, tr, 4 * dt);
        air.pitch = clamp(kbPitch - padMY - ts.moveY, -1, 1);
        air.roll = clamp(kbRoll + padMX + ts.moveX, -1, 1);
        air.yaw = clamp(kbYaw + padRud + tRud, -1, 1);
        const kup = keys.ShiftLeft === 1 || keys.ShiftRight === 1, kdn = keys.ControlLeft === 1 || keys.ControlRight === 1;
        air.throttleRate = clamp((kup ? 1 : 0) - (kdn ? 1 : 0) + padThrottle - padBrake + (ts.thrUp ? 1 : 0) - (ts.thrDown ? 1 : 0), -1, 1);
        air.throttleSet = -1;
        air.brake = keys.Space === 1 || padA === 1 || ts.abrake ? 1 : 0;
        air.stickHeld = ts.stickHeld || Math.hypot(padMX, padMY) > 0.05;
        kbMX = kbMY = kbSteer = kbThrottle = kbBrake = tSteer = tGas = tBrake = 0;
      } else {
        kbMX = kbMY = kbSteer = kbThrottle = kbBrake = tSteer = tGas = tBrake = 0;
      }
      if (!(play && ctxBit === AIR)) {
        kbPitch = kbRoll = kbYaw = tRud = 0;
        air.pitch = air.roll = air.yaw = air.throttleRate = air.brake = 0; air.throttleSet = -1; air.stickHeld = false;
      }
      input.moveX = finite(mx, 0); input.moveY = finite(my, 0);
      input.steer = finite(steer, 0); input.throttle = finite(throttle, 0); input.brake = finite(brake, 0);
      input.handbrake = st[A.handbrake] === 1;

      // ---- look (radians this frame)
      let lx = 0, ly = 0;
      if (play) {
        let sens = clamp(finite(+game.settings.lookSensitivity, 1), 0.1, 4);
        if (ctxBit === VEHICLE || ctxBit === AIR) sens *= clamp(finite(+opt('lookSensVehicle', 1), 1), 0.2, 3);
        else {
          const p = game.player;
          if (p && !p.isStub && p.aiming === true) sens *= clamp(finite(+opt('lookSensAim', 0.75), 0.75), 0.2, 3);
        }
        // zoomed (sniper scope, camera setZoom): slower look in proportion to the narrower FOV
        const rig = game.cameraRig;
        const zf = rig && !rig.isStub ? rig.zoomFov : null;
        if (typeof zf === 'number' && zf > 0) { const bf = finite(+rig.baseFov, 60); sens *= clamp(zf / (bf > 1 ? bf : 60), 0.08, 1); }
        // touch drag: speed curve, then distance-preserving smoothing
        let tdx = ts.lookDX, tdy = ts.lookDY;
        if (opt('lookSmoothing', true) !== false && dt > 0) {
          const v = Math.hypot(tdx, tdy) / dt;
          const g = TOUCH_ACCEL_LO + (TOUCH_ACCEL_HI - TOUCH_ACCEL_LO) * smooth01((v - 120) / 1380);
          tLookX += tdx * g; tLookY += tdy * g;
          const k = 1 - Math.exp(-dt / TOUCH_SMOOTH_TAU);
          tdx = tLookX * k; tdy = tLookY * k;
          tLookX -= tdx; tLookY -= tdy;
          if (Math.abs(tLookX) < 0.05 && Math.abs(tLookY) < 0.05) { tdx += tLookX; tdy += tLookY; tLookX = tLookY = 0; }
        } else { tLookX = tLookY = 0; }
        // rate sticks: rim boost after holding the stick at the edge
        const jm = Math.max(Math.hypot(ts.lookJX, ts.lookJY), Math.hypot(padLX, padLY));
        boostT = jm > 0.9 ? Math.min(1, boostT + BOOST_IN * dt) : Math.max(0, boostT - BOOST_OUT * dt);
        const boost = 1 + BOOST_MAX * smooth01(boostT);
        const jx = ts.lookJX * TSTICK_YAW_RATE + padLX * PAD_YAW_RATE, jy = ts.lookJY * TSTICK_PITCH_RATE + padLY * PAD_PITCH_RATE;
        lx = (mouseDX * MOUSE_RAD_PER_PX + tdx * TOUCH_RAD_PER_PX + jx * boost * dt) * sens;
        ly = -(mouseDY * MOUSE_RAD_PER_PX + tdy * TOUCH_RAD_PER_PX + jy * boost * dt) * sens;
        if (game.settings.invertY) ly = -ly;
        if (locked && (mouseDX !== 0 || mouseDY !== 0)) setScheme('keyboard');
      } else { tLookX = tLookY = 0; boostT = 0; }
      mouseDX = 0; mouseDY = 0; ts.lookDX = 0; ts.lookDY = 0;
      input.lookX = clamp(finite(lx, 0), -LOOK_MAX, LOOK_MAX);
      input.lookY = clamp(finite(ly, 0), -LOOK_MAX, LOOK_MAX);
    },

    dispose() {
      for (let i = 0; i < dom.length; i++) dom[i][0].removeEventListener(dom[i][1], dom[i][2], dom[i][3]);
      dom.length = 0;
      for (let i = 0; i < offs.length; i++) offs[i]();
      offs.length = 0;
      exitPointerLock();
      releaseAll();
      st.fill(0); prs.fill(0); rel.fill(0); defer.fill(0);
      if (touch) { touch.dispose(); touch = null; input.touch = null; }
    },
  };
  return input;
}
