// e2e (built game): car radio — enter a car (radio auto-plays, station name shown), switch stations with the keyboard
// and with a tap on the HUD station name, a recorded station streaming its pieces, a radio caption (DJ / talk),
// police scanner in a police car, leaving the car (parked stereo), the "Radyo sesi" slider in the audio settings tab.
//   node tools/e2e.mjs tests/e2e/radio.js --name radio --mobile --quality potato --timeout 400
await sleep(1200);
const r = {}, R = game.audio.radio, dm = game.devmenu;
const p = game.flow.newGame(); if (game.flow.finish) game.flow.finish(); await p;
await sleep(3000);
for (let i = 0; i < 60 && (game.mode !== 'play' || (game.missions && game.missions.active && game.cutscene && game.cutscene.active)); i++) { await key('Enter', 'down'); await sleep(60); await key('Enter', 'up'); await sleep(500); }
if (game.missions && game.missions.active && game.missions.abort) game.missions.abort();
await sleep(1500);
game.audio.unlock();
for (let i = 0; i < 50 && !game.audio.unlocked; i++) await sleep(100);
for (let i = 0; i < 50 && !R.ready; i++) await sleep(100);
const caps = [];
game.events.on('radio:caption', (e) => { if (e) caps.push(`${e.kind}|${e.station}|${e.who}: ${e.text}`); });
const fps = async (n = 4) => { let s = 0; for (let i = 0; i < n; i++) { await sleep(500); s += game.stats.fps; } return Math.round(s / n); };
const meter = async (ms) => { let pk = 0; const end = performance.now() + ms; while (performance.now() < end) { const m = game.audio.meter(); if (m.peak > pk) pk = m.peak; await sleep(50); } return +pk.toFixed(3); };

// 1. enter a car: radio on, station name big at the top
r.fpsFoot = await fps();
const car = dm.cheats.spawnVehicle('sedan') || dm.cheats.spawnVehicle('yildirim'); await sleep(800);
game.player.enterVehicle(car, { instant: true }); await sleep(600);
r.enter = { active: R.active, current: R.current, nameShown: !!document.querySelector('.lr-name.on') };
assert(R.active && R.current !== null, 'radio should auto-play in a car');
await shot('enter_car');
await sleep(2500);
r.playing = R.nowPlaying();
r.levelCar = await meter(1500);
r.fpsCar = await fps();

// 2. keyboard: '.' next, ',' previous
const before = R.current;
await key('Period', 'press'); await sleep(400);
r.afterNext = R.current;
assert(R.current !== before, 'Period should switch to the next station');
await key('Comma', 'press'); await sleep(400);
assert(R.current === before, 'Comma should switch back');

// 3. touch only: the on-screen radio button → next station (name shown), then a tap on the station name → next again
const tapAt = async (x, y) => { await touch([{ id: 5, x, y }], 'start'); await sleep(80); await touch([], 'end'); };
await tapAt(422, 200); await sleep(600);                          // back to the touch scheme (keyboard use hid the touch layer)
const rb = game.input.touch && game.input.touch.rect && game.input.touch.rect('radio');
const cur1 = R.current;
if (rb && rb.w > 0) { await tapAt(rb.cx, rb.cy); await sleep(250); }
r.radioButton = { rect: rb ? [Math.round(rb.cx), Math.round(rb.cy)] : null, from: cur1, to: R.current };
assert(rb && R.current !== cur1, 'touch radio button should change the station');
R.next(); await sleep(300);                                        // fresh name (touch dispatch is slow in headless potato)
const el = document.querySelector('.lr-name.on'), cur2 = R.current;
if (el) { const b = el.getBoundingClientRect(); await tapAt(b.left + b.width / 2, b.top + b.height / 2); await sleep(400); }
r.tapName = { from: cur2, to: R.current, hadName: !!el };
assert(el && R.current !== cur2, 'tapping the station name should change the station');

// 4. recorded station: Boğaz Rock streams pieces
R.set('bogaz'); await sleep(5000);
r.rock = { now: R.nowPlaying(), stats: game.audio.stats().radio, level: await meter(1500) };
assert(r.rock.stats.parts > 0, 'Boğaz Rock silent');
await shot('bogaz');

// 5. talk station caption
R.set('cayocagi');
const prog = R.programme('cayocagi'), ti = prog.findIndex((i) => i.kind === 'talk');
R.debugJump('cayocagi', ti, 0.2); await sleep(800);
for (let i = 0; i < 40 && !document.querySelector('.lr-cap.on'); i++) await sleep(200);
r.captionShown = (document.querySelector('.lr-cap.on') || {}).textContent || '';
await shot('caption');

// 6. leave the car: the parked stereo keeps playing
game.player.exitVehicle({ instant: true }); await sleep(1200);
r.exit = { active: R.active, parked: R.parked, audible: R.audible };
assert(R.parked && R.audible, 'parked car stereo should keep playing next to the car');
await shot('on_foot');

// 7. police car: scanner
const cop = dm.cheats.spawnVehicle('police'); await sleep(800);
if (cop) {
  game.player.enterVehicle(cop, { instant: true }); await sleep(6000);
  r.police = { current: R.current, list: R.list().slice(0, 3), parkedAfter: R.parked };
  assert(R.current === 'telsiz', 'police car should start on the scanner');
  await shot('police_scanner');
  game.player.exitVehicle({ instant: true }); await sleep(500);
}

// 8. settings: "Radyo sesi" slider in the audio tab
game.ui.menus.showSettings(); await sleep(800);
const tabs = [...document.querySelectorAll('.lm-tabs button')];
const audioTab = tabs.find((b) => /Ses/.test(b.textContent));
if (audioTab) { audioTab.click(); await sleep(600); }
r.slider = [...document.querySelectorAll('[role="slider"]')].some((e) => /Radyo/.test(e.textContent || e.getAttribute('aria-label') || ''));
await shot('settings_audio');
game.ui.menus.hide(); await sleep(300);
game.setSetting('radioVolume', 0.3); await sleep(300);
r.volume = game.audio.stats().radio.volume;
assert(r.volume > 0 && r.volume < 0.05, 'radioVolume should change the radio gain');
game.setSetting('radioVolume', 0.8);

r.captions = caps.slice(0, 6);
r.errors = game.errors.length;
assert(game.errors.length === 0, 'game.errors: ' + JSON.stringify(game.errors.slice(0, 3)));
return r;
