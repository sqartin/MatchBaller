// ready(x, z) at many spots over the whole map (game loop stopped, like a teleport while faded): wait time per spot,
// and which layer items (if any) were still missing when a spot timed out.
//   node tools/harness.mjs tests/harness/stream_ready.js --seconds 600 --quality medium
import { bootQA } from './qa_common.js';
const Q = await bootQA();
const { game } = Q;
const S = game.world.streaming, b = game.world.size;
const rows = [];
for (let i = 0; i < 24; i++) {
  const x = b.minX + 150 + ((i * 0.618034) % 1) * (b.maxX - b.minX - 300), z = b.minZ + 150 + ((i * 0.381966 + 0.2) % 1) * (b.maxZ - b.minZ - 300);
  const t0 = performance.now();
  const ok = await Promise.race([S.ready(x, z), new Promise((r) => setTimeout(() => r('hang'), 15000))]);
  const ms = Math.round(performance.now() - t0);
  const miss = [];
  for (const L of S.layers) for (const it of L.items) {
    const dx = Math.max(it.x0 - x, 0, x - it.x1), dz = Math.max(it.z0 - z, 0, z - it.z1);
    if (it.st !== 2 && Math.hypot(dx, dz) < 120) miss.push(L.name + ':' + it.st);
  }
  rows.push({ x: Math.round(x), z: Math.round(z), ok, ms, miss: miss.slice(0, 6), bodies: S.stats.bodies });
  console.log('READY', JSON.stringify(rows[rows.length - 1]));
  Q.putFoot(x, z); await Q.run(0.5);
}
Q.R.rows = rows;
Q.check('no ready() hangs', rows.every((r) => r.ok !== 'hang'), rows.filter((r) => r.ok === 'hang'));
Q.finish();
