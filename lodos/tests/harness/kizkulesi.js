// Kız Kulesi: views from the Üsküdar shore (day / dusk / night), the islet landing, the walk-in café (buy tea), the
// stair "Kuleye çık" → balcony (railing holds, look around), "Aşağı in" → café, exit through the door, the shuttle
// launch both ways, swimming ashore at the islet; zero errors.
//   node tools/harness.mjs tests/harness/kizkulesi.js --seconds 900 --mobile [--quality potato]
import { boot } from '../../src/debug/bootAll.js';

try { localStorage.clear(); } catch (e) { /* none */ }
const game = await boot({ start: false });
const bootEl = document.getElementById('boot-screen'); if (bootEl) bootEl.hidden = true;
const { flow, player, activities: act } = game;
const I = act.interiors, K = act.kizKulesi;
const mc = new MessageChannel();
const yieldNow = () => new Promise((r) => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
async function run(sec, until) { for (let t = 0; t < sec; t += 0.1) { game.advance(0.1); await yieldNow(); await yieldNow(); if (until && until()) return true; } return until ? !!until() : true; }
const shot = async (label) => { for (let i = 0; i < 4; i++) { game.tick(0, true); await new Promise((r) => setTimeout(r, 80)); } await __shot(label); };
const R = { fails: [], n: {} };
const check = (name, ok, info) => { if (!ok) { R.fails.push(name + ' → ' + JSON.stringify(info === undefined ? null : info)); console.error('[FAIL] ' + name, JSON.stringify(info === undefined ? null : info)); } else console.log('[ok] ' + name); return ok; };
const pos = () => player.position.toArray().map((v) => Math.round(v * 10) / 10);
const cam = async (p, l, fov = 55) => { game.cameraRig.cinematic({ position: p, lookAt: l, fov, blend: 0 }); await run(0.5); };
const press = async () => { await __key('KeyE', 'down'); await run(0.1); await __key('KeyE', 'up'); await run(0.1); };
const OPT = window.__KK_OPTS || {};
const promptHas = (re) => re.test(document.getElementById('ui-root').textContent || '') || re.test(String(game.input.getPrompt ? game.input.getPrompt('interact') : ''));
// stick override (like qa_common): steer the character toward a point relative to the camera
const axes = { moveX: null, moveY: null };
game.addSystem('kkInject', { frameUpdate() { for (const k in axes) if (axes[k] !== null) game.input[k] = axes[k]; } });
function steer(x, z) {
  const p = player.position, f = game.cameraRig.forwardXZ;
  let dx = x - p.x, dz = z - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  axes.moveY = dx * f.x + dz * f.z; axes.moveX = -dx * f.z + dz * f.x;
}

try {
  flow.startup({}); await run(1); flow.newGame(); await run(5.5);
  game.missions.abort(); await run(0.5); if (game.ui.menus.isOpen) game.ui.menus.hide();
  player.addMoney(5000 - player.money);
  await run(1.2, () => !!K.site);
  const S = K.site;
  check('site + zone', !!S && !!K.zone && act.zones.includes(K.zone) && !!S.uskudar, S && { door: S.door, top: S.top, usk: S.uskudar });
  R.n.lm = game.world.landmarks.stats;

  // ---- views from the shore
  player.teleport(200, 0.05, 40, -Math.PI / 2); await run(1.5);
  const views = [['day', 13.5], ['dusk', 19.6], ['night', 22.5]];
  for (const [n, h] of OPT.quick ? [['day', 13.5]] : views) { game.sky.setTime(h); await run(0.6); await cam([196, 6, 78], [112, 12, 40], 50); await shot('shore_' + n); }
  game.sky.setTime(13.5); await run(0.4);
  await cam([135, 9, 2], [110, 4, 26], 55); await shot('landing');
  await cam([88, 26, 66], [112, 12, 40], 55); await shot('aerial_sw');
  game.cameraRig.endCinematic(0);

  // ---- walk in
  const d = S.door, z = K.zone;
  player.teleport(d.x + d.nx * 6, 0.05, d.z + d.nz * 6, d.yaw + Math.PI); await run(1.0);
  game.cameraRig.pitch = 0.15; await run(0.6); await shot('door');
  z.armed = true;
  player.teleport(z.x, 0.05, z.z, d.yaw + Math.PI);
  await run(2, () => I.inside);
  await run(0.6);
  check('entered the café', I.inside && I.kind === 'cafe' && game.camera.layers.mask === (1 << 6), [I.phase, I.kind, pos()]);
  await shot('cafe_inside');
  { const a = I.anchor;
    await cam([a.x - 2.5, a.y + 1.8, a.z + 0.5], [a.x + 1.5, a.y + 1.2, a.z + 4.5], 58); await shot('cafe_counter');
    await cam([a.x + 2.0, a.y + 2.2, a.z - 1.0], [a.x - 5, a.y + 1.2, a.z + 4.5], 58); await shot('cafe_stair'); }
  game.cameraRig.endCinematic(0); await run(0.2);
  R.n.inside = { tris: I.stats.triangles, people: I.people.map((c) => [c.interiorRole, c.position.toArray().map(Math.round), c.group && c.group.visible, c.group && c.group.layers.mask]), draw: game.stats.drawCalls, hp: player.health };
  console.log('inside', JSON.stringify(R.n.inside));
  for (const c of I.people) { let vis = 0, all = 0, lay = new Set(); c.group.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { all++; if (o.visible) vis++; lay.add(o.layers.mask); } }); let anc = true; for (let o = c.group; o; o = o.parent) if (!o.visible) anc = false; console.log('person', c.interiorRole, vis + '/' + all, [...lay].join(','), 'anc', anc, 'inScene', !!c.group.parent, c.group.position.toArray().map(Math.round), c.state); }
  // order a tea at the counter
  const a = I.anchor, sp = I.spec;
  player.teleport(a.x + sp.talk.x, a.y + 0.05, a.z + sp.talk.z, 0); await run(0.4);
  check('talk opens the café menu', I.talk() && act.shop.open && act.shop.kind === 'cafe' && act.shop.items.some((i) => i.id === 'cay'), [act.shop.kind]);
  await run(0.6); await shot('cafe_menu');
  player.takeDamage(20, { type: 'fall' }); await run(0.2);
  act.shop.close(); await run(0.3); I.talk(); await run(0.5);
  const m0 = player.money;
  check('buy çay → sits and drinks', act.shop.buy('cay') && player.money < m0, [player.money - m0]);
  await run(0.8); await shot('cafe_tea'); await run(3);
  if (act.shop.open) act.shop.close(); await run(0.4);
  player.heal(100); await run(2);
  // ---- up the stair
  const L = sp.links.find((l) => l.id === 'top');
  player.teleport(a.x + L.x, a.y + 0.05, a.z + L.z, Math.PI); await run(0.5);
  check('"Kuleye çık" prompt', promptHas(/Kuleye çık|Çık/), null);
  await press();
  await run(2, () => I.phase === 'street');
  await run(1.2);
  console.log('hp on top', player.health);
  check('on the balcony', K.onTop && Math.abs(player.position.y - S.balconyY) < 0.6 && game.camera.layers.mask === 1, [pos(), K.onTop]);
  await run(2);
  check('balcony holds (no fall)', player.position.y > S.balconyY - 0.5, pos());
  game.cameraRig.pitch = 0.05; await run(0.6); await shot('top_east');
  // walk into the railing on every side
  for (const [k, yaw] of [['w', -Math.PI / 2], ['s', 0], ['n', Math.PI]]) {
    player.teleport(S.top.x, S.balconyY + 0.05, S.top.z, yaw); await run(0.3);
    await __key('KeyW', 'down'); await run(2.2); await __key('KeyW', 'up'); await run(0.4);
    check('railing holds ' + k, player.position.y > S.balconyY - 0.5 && Math.hypot(player.position.x - S.centre.x, player.position.z - S.centre.z) < 9, pos());
  }
  // the view west over the strait
  player.teleport(S.centre.x - 5.9, S.balconyY + 0.05, S.centre.z + 0.8, -Math.PI / 2); await run(0.6);
  await cam([S.centre.x - 6.4, S.balconyY + 2.0, S.centre.z + 3.6], [S.centre.x - 80, 8, S.centre.z - 10], 62); await shot('top_view_west');
  await cam([S.top.x + 6, S.balconyY + 3, S.top.z + 6], [S.top.x - 2, S.balconyY + 1, S.top.z - 2], 55); await shot('top_balcony');
  game.cameraRig.endCinematic(0); await run(0.3);
  // ---- down again
  player.teleport(S.hatch.x, S.balconyY + 0.05, S.hatch.z, 0); await run(0.4);
  check('"Aşağı in" prompt', promptHas(/Aşağı in|İn/), null);
  await press();
  await run(2, () => I.inside);
  await run(0.6);
  check('back in the café at the stair', I.inside && Math.hypot(player.position.x - (I.anchor.x + sp.arrive.stairs.x), player.position.z - (I.anchor.z + sp.arrive.stairs.z)) < 1.5, pos());
  // ---- out through the door
  const ex = sp.exit;
  player.teleport(a.x + ex.x, a.y + 0.05, a.z + ex.z + 2.2, Math.PI); await run(0.3);
  player.teleport(a.x + ex.x, a.y + 0.05, a.z + ex.z, Math.PI);
  await run(2, () => I.phase === 'street'); await run(0.6);
  check('back outside at the door', I.phase === 'street' && Math.hypot(player.position.x - d.x, player.position.z - d.z) < 4 && Math.abs(player.position.y) < 1, pos());

  // ---- shuttle launch
  player.teleport(S.stop.x, 0.05, S.stop.z, S.stop.yaw); await run(0.6);
  game.cameraRig.pitch = 0.2; await run(0.4); await shot('jetty_stop');
  const m1 = player.money;
  player.teleport(S.stop.x + 3, 0.05, S.stop.z, S.stop.yaw); await run(0.3);
  player.teleport(S.stop.x, 0.05, S.stop.z, S.stop.yaw); await run(0.3);
  check('"Üsküdar\'a dön" prompt', promptHas(/Üsküdar'a dön|Bin/), null);
  await press();
  await run(5, () => !K.busy);
  await run(0.5);
  check('shuttle → Üsküdar', Math.hypot(player.position.x - S.uskudar.x, player.position.z - S.uskudar.z) < 2 && player.money === m1 - 20 && Math.abs(player.position.y) < 1, [pos(), player.money - m1]);
  await run(1.5); check('stands on the pier', Math.abs(player.position.y) < 0.8 && !player.swimming, pos());
  await shot('uskudar_stop');
  player.teleport(S.uskudar.x + 3, 0.05, S.uskudar.z, 0); await run(0.3);
  player.teleport(S.uskudar.x, 0.05, S.uskudar.z, 0); await run(0.3);
  check('shuttle → Kız Kulesi', K.ride('kule'), null);
  await run(5, () => !K.busy); await run(1.5);
  check('arrived on the jetty', Math.hypot(player.position.x - S.stop.x, player.position.z - S.stop.z) < 2 && Math.abs(player.position.y) < 0.8 && !player.swimming, pos());

  // ---- swim ashore: from the water west of the islet towards the sea steps
  if (!OPT.quick) {
    player.teleport(S.centre.x - 26, -1.8, S.centre.z, Math.PI / 2); game.cameraRig.snap && game.cameraRig.snap(true); await run(1.0);
    R.n.swimStart = { swimming: player.swimming, pos: pos() };
    for (let t = 0; t < 16; t += 0.1) { steer(S.centre.x, S.centre.z); await run(0.1); if (Math.hypot(player.position.x - S.centre.x, player.position.z - S.centre.z) < 14.5 && player.position.y > -0.1) break; }
    axes.moveX = axes.moveY = null; await run(0.8);
    await shot('swim_ashore');
    check('swam ashore onto the islet', Math.hypot(player.position.x - S.centre.x, player.position.z - S.centre.z) < 17.5 && player.position.y > -0.2 && !player.swimming, pos());
  }

  // ---- night views
  if (!OPT.quick) {
    game.sky.setTime(22.5); await run(0.6);
    await cam([135, 9, 2], [110, 6, 26], 55); await shot('landing_night');
    game.cameraRig.endCinematic(0);
  }
  const mar = game.vehicles && game.vehicles.marina;
  R.n.moorings = mar ? (mar.nearest(112, 12), mar.moorings.filter((m) => Math.hypot(m.x - 112, m.z - 12) < 25).map((m) => [m.type, Math.round(m.x), Math.round(m.z), m.deck])) : null;
  console.log('moorings', JSON.stringify(R.n.moorings), 'usk', JSON.stringify(mar && mar.moorings.filter((m) => Math.hypot(m.x - S.uskudar.x, m.z - S.uskudar.z) < 15).map((m) => [m.type, Math.round(m.x), Math.round(m.z)])));
  R.n.stats = { draw: game.stats.drawCalls, tris: game.stats.triangles };
  R.n.kk = K.stats;
} catch (e) { R.fails.push('exception ' + (e && e.stack || e)); console.error(e); }
R.errors = game.errors.slice(0, 5);
window.__harnessResult = R; window.__harnessDone = true;
