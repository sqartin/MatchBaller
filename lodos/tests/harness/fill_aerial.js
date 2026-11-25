// Aerial screenshots (full game, bootAll) of formerly empty land, now filled by the wave-3 vacant-lot recipes:
// a neighbourhood mosque, a school / apartment site, an industrial yard, farmland + olive groves, wind turbines on the
// Black Sea plateau, power-line pylons, a çay bahçesi. Reports the props / landmarks / buildings stats and game.errors.
//   node tools/harness.mjs tests/harness/fill_aerial.js --seconds 1500 --width 1280 --height 720 --quality high
import { bootQA } from './qa_common.js';

const Q = await bootQA();
const { game, R, run, putFoot, closeMenus } = Q;
const { world, flow } = game;
const L = world.layout;
async function ready(x, z) { const s = world.streaming; if (s && s.ready) await s.ready(x, z, { radius: 220 }); }
const fills = L.areas.filter((a) => a.fill);
const firstArea = (kind, pred = () => true) => fills.find((a) => a.kind === kind && pred(a));
const dk = (a, id) => L.districtAt(a.x, a.z).id === id;
const big = (a) => a.w * a.d > 2500;

async function aerial(label, x, z, h = 90, back = 110, side = 30) {
  if (!Number.isFinite(x)) { R.notes[label] = 'missing'; return; }
  await ready(x, z);
  const s = world.findSpawn ? world.findSpawn({ x, z }, { kind: 'foot', min: 0, max: 90 }) : null;
  putFoot(s ? s.x : x, s ? s.z : z, 0);
  await run(0.8);
  for (let i = 0; i < 3; i++) {
    game.tick(0, true);
    game.camera.position.set(x + side, h, z + back); game.camera.lookAt(x, 0, z); game.camera.updateMatrixWorld();
    if (world.props && world.props.refresh) world.props.refresh();
    if (game.lod && game.lod.lateUpdate) game.lod.lateUpdate(0);
    game.render(0);
    await new Promise((r) => setTimeout(r, 40));
  }
  await window.__shot(label);
  R.notes[label] = [Math.round(x), Math.round(z), L.districtAt(x, z).key];
}

try {
  flow.startup({}); await run(1);
  flow.newGame(); await run(2.2); if (flow.finish) flow.finish();
  if (game.missions.active) game.missions.abort();
  await run(1); closeMenus();
  if (game.sky && game.sky.setTime) { game.sky.setTime(12.5); if (game.sky.setTimePaused) game.sky.setTimePaused(true); }
  if (game.sky && game.sky.setWeather) game.sky.setWeather('clear', 0);
  if (game.wanted && game.wanted.clear) game.wanted.clear();
  R.stats = { layout: L.stats, props: world.props && world.props.counts ? world.props.counts.total : null, propsMs: world.props && world.props.timing, landmarks: world.landmarks && world.landmarks.stats };
  const mosque = L.landmarks.find((l) => l.type === 'mosque' && l.small);
  if (mosque) await aerial('mosque_neighbourhood', mosque.x, mosque.z, 75, 85);
  const school = firstArea('okul') || firstArea('site');
  if (school) await aerial('school_site', school.x, school.z);
  const yard = firstArea('tir', (a) => dk(a, 'sanayi') && big(a)) || firstArea('depo', big);
  if (yard) await aerial('industry_yard', yard.x, yard.z);
  const farm = firstArea('zeytinlik', big) || firstArea('tarla', big);
  if (farm) await aerial('farm_olive', farm.x, farm.z, 110, 140);
  const t = L.landmarks.filter((l) => l.type === 'wind_turbine');
  if (t.length) await aerial('wind_turbines', t[0].x, t[0].z, 90, 200, 60);
  const p = L.landmarks.filter((l) => l.type === 'pylon');
  if (p.length) { const q = p[Math.floor(p.length / 2)]; await aerial('pylons', q.x, q.z, 60, 130, 50); }
  const tea = firstArea('cay', (a) => L.districtAt(a.x, a.z).id === 'kordon') || firstArea('cay');
  if (tea) await aerial('tea_garden', tea.x, tea.z, 55, 70);
  const mk = firstArea('pazar');
  if (mk) await aerial('market', mk.x, mk.z, 60, 80);
} catch (err) { R.exception = String(err && err.stack || err).slice(0, 800); }
Q.finish();
