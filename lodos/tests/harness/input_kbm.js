// Keyboard / mouse / gamepad behaviour of core/input.js (run WITHOUT --mobile).
import { bootInput, sleep, r3 } from './inputCommon.js';

const { game, input, frame, check, finish, shot } = await bootInput();
const near = (a, b, e = 0.02) => Math.abs(a - b) <= e;
const events = { scheme: [], context: [], action: [] };
game.events.on('input:scheme', (e) => events.scheme.push(e.scheme));
game.events.on('input:context', (e) => events.context.push(e.context));
game.events.on('input:action', (e) => events.action.push(e.action + (e.blocked ? '!' : '')));
const key = async (code, ph) => { await __key(code, ph); await sleep(5); };

check('initial scheme keyboard', input.scheme === 'keyboard', input.scheme);
check('touch layer hidden on desktop', input.touch && input.touch.visible === false && getComputedStyle(input.touch.root).display === 'none');

// ---- edges
await key('KeyF', 'down'); frame();
check('pressed on first frame', input.pressed('interact') && input.down('interact') && !input.released('interact'));
frame();
check('pressed lasts exactly one frame', !input.pressed('interact') && input.down('interact'));
await key('KeyF', 'up'); frame();
check('released edge', input.released('interact') && !input.down('interact'));
frame();
check('released lasts exactly one frame', !input.released('interact') && !input.down('interact'));
// tap that begins and ends between two frames
await key('KeyR', 'down'); await key('KeyR', 'up'); frame();
const tapA = input.pressed('reload') && input.down('reload');
frame();
const tapB = input.released('reload') && !input.down('reload') && !input.pressed('reload');
frame();
check('sub-frame tap is not lost', tapA && tapB && !input.released('reload'), { tapA, tapB });
// two keys for one action
await key('KeyF', 'down'); frame(); await key('KeyE', 'down'); frame();
const noDouble = !input.pressed('interact');
await key('KeyF', 'up'); frame();
check('F+E share one action', noDouble && input.down('interact') && !input.released('interact'));
await key('KeyE', 'up'); frame();

// ---- simultaneous keys on foot
await key('KeyW', 'down'); await key('KeyD', 'down'); await key('ShiftLeft', 'down'); await key('Space', 'down'); frame();
check('jump on foot, no handbrake', input.pressed('jump') && !input.down('handbrake') && input.handbrake === false);
frame(30);
check('W+D diagonal normalised', near(input.moveX, 0.707) && near(input.moveY, 0.707), [r3(input.moveX), r3(input.moveY)]);
check('sprint held with movement', input.down('sprint') && input.down('jump'));
check('vehicle axes are 0 on foot', input.throttle === 0 && input.steer === 0 && input.brake === 0);
// ---- blur releases everything
window.dispatchEvent(new Event('blur')); frame();
check('blur releases keys', !input.down('sprint') && input.released('sprint') && input.moveX === 0 && input.moveY === 0, [input.moveX, input.moveY]);
for (const k of ['KeyW', 'KeyD', 'ShiftLeft', 'Space']) await key(k, 'up');
frame();

// ---- vehicle context
input.setContext('vehicle');
check('context event', input.context === 'vehicle' && events.context.at(-1) === 'vehicle');
await key('KeyW', 'down'); await key('KeyD', 'down'); frame(4);
const s4 = input.steer, t4 = input.throttle;
frame(40);
check('keyboard steering ramps (digital → analog)', s4 > 0.1 && s4 < 0.5 && near(input.steer, 1), [r3(s4), r3(input.steer)]);
check('throttle ramps to 1', t4 > 0.2 && t4 < 0.8 && near(input.throttle, 1), [r3(t4), r3(input.throttle)]);
check('move mirrors driving axes', near(input.moveX, input.steer) && near(input.moveY, input.throttle - input.brake));
await key('KeyD', 'up'); frame(6);
const back6 = input.steer;
frame(10);
check('steering returns to centre faster than it turns in', back6 < 0.5 && back6 > 0 && input.steer === 0, [r3(back6), input.steer]);
await key('KeyA', 'down'); frame(40);
check('steer left is negative', near(input.steer, -1), input.steer);
await key('KeyA', 'up'); await key('KeyW', 'up'); await key('KeyS', 'down'); frame(30);
check('S brakes', near(input.brake, 1) && input.throttle === 0, [input.brake, input.throttle]);
await key('KeyS', 'up');
await key('Space', 'down'); frame();
check('Space is handbrake in a vehicle', input.pressed('handbrake') && input.handbrake === true && !input.down('jump'));
await key('Space', 'up'); await key('KeyH', 'down'); frame();
check('horn in vehicle', input.down('horn'));
await key('KeyH', 'up'); frame();
input.setContext('foot'); frame();
await key('KeyH', 'down'); frame();
check('horn gated off on foot', !input.down('horn'));
await key('KeyH', 'up'); frame();

// ---- preventDefault policy
const kd = (code, extra) => { const e = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...extra }); window.dispatchEvent(e); window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); return e.defaultPrevented; };
const pd = { space: kd('Space'), esc: kd('Escape'), ctrlR: kd('KeyR', { ctrlKey: true }), f5: kd('F5'), tab: kd('Tab') };
frame(3);
input.setContext('menu');
pd.spaceMenu = kd('Space'); frame(2);
input.setContext('foot'); frame(2);
check('preventDefault only on game keys while playing', pd.space === true && !pd.esc && !pd.ctrlR && !pd.f5 && !pd.tab && !pd.spaceMenu, pd);

// ---- setEnabled(false): gameplay off, pause + skip still fire
input.setEnabled(false);
await key('KeyF', 'down'); await key('KeyW', 'down'); await key('Escape', 'down'); await key('Enter', 'down'); frame();
check('disabled: gameplay blocked', !input.pressed('interact') && !input.down('interact') && input.moveY === 0);
check('disabled: pause and skip still work', input.pressed('pause') && input.pressed('skip'));
for (const k of ['KeyF', 'KeyW', 'Escape', 'Enter']) await key(k, 'up');
frame(); input.setEnabled(true); frame();
check("'input:action' reports blocked presses", events.action.includes('interact!') && events.action.includes('pause') && events.action.includes('skip'), events.action.slice(-6));

// ---- app:visibility releases everything
await key('KeyW', 'down'); await key('KeyF', 'down'); frame(5);
const heldBefore = input.down('interact') && input.moveY > 0;
game.events.emit('app:visibility', { hidden: true }); frame();
check('app:visibility releases everything', heldBefore && input.released('interact') && !input.down('interact') && input.moveY === 0);
await key('KeyW', 'up'); await key('KeyF', 'up'); frame();

// ---- game mode / pause follow
game.setMode('play'); frame();
game.setMode('menu'); frame();
const ctxMenu = input.context;
game.setMode('cutscene'); const ctxCut = input.context;
game.setMode('play');
check('context follows game mode', ctxMenu === 'menu' && ctxCut === 'cutscene' && input.context === 'foot', [ctxMenu, ctxCut, input.context]);
game.events.emit('player:enterVehicle', {}); const ctxVeh = input.context;
game.events.emit('player:exitVehicle', {});
check('context follows enter/exit vehicle', ctxVeh === 'vehicle' && input.context === 'foot');
await key('KeyF', 'down'); frame(); game.setPaused(true); frame();
const pausedRel = !input.down('interact');
await key('KeyF', 'up'); await key('KeyP', 'down'); frame();
check('paused: gameplay released, pause key works', pausedRel && input.pressed('pause'));
await key('KeyP', 'up'); game.setPaused(false); frame();

// ---- mouse
const cx = 480, cy = 270;
let lockReal = false;
await __mouse('move', cx, cy); await __mouse('down'); await sleep(120); frame();
lockReal = input.pointerLocked;
const firstClickFire = input.down('fire');
// headless Chromium grants pointer lock but reports movementX/Y = 0 for synthesized moves, so the locked path gets a crafted event
if (lockReal) window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 100, movementY: -50, bubbles: true }));
else await __mouse('move', cx + 100, cy - 50);
await sleep(20); frame();
const look1 = [input.lookX, input.lookY];
check('mouse look: right = +X, up = +Y, 0.0023 rad/px', near(look1[0], 0.23, 0.01) && near(look1[1], 0.115, 0.01), look1.map(r3));
frame();
check('look delta is per frame', input.lookX === 0 && input.lookY === 0);
await __mouse('up'); frame();
if (lockReal) {
  check('capturing click does not shoot', !firstClickFire);
  window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: -900, movementY: 700, bubbles: true })); frame();
  check('pointer-lock warp spikes are ignored', input.lookX === 0 && input.lookY === 0, [input.lookX, input.lookY]);
  document.exitPointerLock(); await sleep(120); frame();
  check('losing pointer lock reports pause', input.pressed('pause') && !input.pointerLocked);
  frame();
}
// pointer lock denied (sandboxed iframe): the capturing click is swallowed, afterwards click = fire and drag = look
game.canvas.requestPointerLock = () => Promise.reject(new DOMException('denied', 'SecurityError'));
input.requestPointerLock(); await sleep(30);
await __mouse('move', cx, cy); await __mouse('down'); await sleep(20); frame();
check('fallback: LMB fires without pointer lock', input.pressed('fire') && !input.pointerLocked);
game.setSetting('lookSensitivity', 2); game.setSetting('invertY', true);
await __mouse('move', cx - 40, cy + 20); await sleep(20); frame();
check('fallback drag-look honours sensitivity + invertY', near(input.lookX, -0.184, 0.01) && near(input.lookY, 0.092, 0.01), [r3(input.lookX), r3(input.lookY)]);
game.setSetting('lookSensitivity', 1); game.setSetting('invertY', false);
await __mouse('up'); frame();
check('fire released on mouse up', input.released('fire'));
await __mouse('move', cx + 30, cy); await sleep(20); frame();
check('no look without a held button', input.lookX === 0);
// wheel
game.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); frame();
const w1 = input.pressed('nextWeapon'); frame();
const w2 = input.released('nextWeapon') && !input.down('nextWeapon');
game.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })); frame();
check('wheel cycles weapons', w1 && w2 && input.pressed('prevWeapon'), { w1, w2 });
frame(2);

// ---- gamepad (standard mapping, mocked)
const pad = { index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), vibrationActuator: { n: 0, playEffect() { this.n++; return Promise.resolve(); } } };
Object.defineProperty(navigator, 'getGamepads', { value: () => [pad], configurable: true });
const press = (i, v = 1) => { pad.buttons[i].pressed = v > 0.5; pad.buttons[i].value = v; };
frame(60);
pad.axes[0] = 0.1; pad.axes[1] = -0.1; frame();
check('gamepad dead zone', input.moveX === 0 && input.moveY === 0 && input.scheme === 'keyboard', [input.moveX, input.moveY, input.scheme]);
pad.axes[0] = 0.8; pad.axes[1] = -0.6; pad.axes[2] = 1; pad.axes[3] = 0; press(0); frame();
check('gamepad: stick move, A jump, scheme', input.scheme === 'gamepad' && near(input.moveX, 0.8, 0.03) && near(input.moveY, 0.6, 0.03) && input.pressed('jump'), [r3(input.moveX), r3(input.moveY), input.scheme]);
check('gamepad: right stick is rate based', near(input.lookX, 3.0 / 60, 0.002) && input.lookY === 0, r3(input.lookX));
check('gamepad rumble for vibrate()', input.vibrate(40) === true && pad.vibrationActuator.n === 1);
check('key hints follow the scheme', input.keyLabel('interact') === 'Y');
press(0, 0); pad.axes[0] = pad.axes[1] = pad.axes[2] = 0; frame();
input.setContext('vehicle'); press(7, 0.6); press(6, 0.25); pad.axes[0] = -1; press(9); frame();
check('gamepad: triggers + steer + start', near(input.throttle, 0.6) && near(input.brake, 0.25) && near(input.steer, -1) && input.pressed('pause') && !input.down('fire'), [input.throttle, input.brake, input.steer]);
press(7, 0); press(6, 0); press(9, 0); pad.axes[0] = 0; pad.connected = false; frame(2);
input.setContext('foot');
await key('KeyW', 'down'); frame(); await key('KeyW', 'up'); frame();
check('scheme returns to keyboard', input.scheme === 'keyboard' && input.keyLabel('interact') === 'F' && input.keyLabel('jump') === 'BOŞLUK');

// ---- prompts / haptics / misc
input.setPrompt('interact', 'Bin');
check('prompt stored', input.getPrompt('interact') === 'Bin');
input.setPrompt('interact', null);
check('prompt cleared', input.getPrompt('interact') === null);
check('unknown action is safe', input.down('nope') === false && input.pressed(undefined) === false);
let threw = false;
try { input.vibrate(8); input.vibrate([10, 20, 10]); input.setPrompt('nope', 'x'); input.setContext('bogus'); input.frameUpdate(NaN); } catch (e) { threw = true; }
check('robust against bad calls', !threw && Number.isFinite(input.lookX) && Number.isFinite(input.moveX));
check('scheme events', events.scheme.join() === 'gamepad,keyboard', events.scheme);

await shot('desktop');
check('touch layer still hidden with keyboard/mouse', getComputedStyle(input.touch.root).display === 'none');
input.dispose();
check('dispose removes the layer', !document.getElementById('touch-layer'));
finish({ pointerLockGranted: lockReal, errors: game.errors.length });
