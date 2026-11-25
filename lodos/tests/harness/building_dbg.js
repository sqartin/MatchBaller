// Debug views: a gecekondu-style block, a timber house, a sawtooth factory (close, day).
import { setupBuildings } from './building_common.js';
const s = await setupBuildings();
const B = s.layout.buildings;
const out = [];
const sel = [
  ['geco', B.find((x) => x.style === 'apartment' && x.district === 'sanayi' && x.floors <= 4)],
  ['wood', B.find((x) => x.style === 'oldtown' && x.floors === 3)],
  ['saw', B.find((x) => x.style === 'warehouse' && !x.poi && x.w > 28 && (x.seed % 7) < 7)],
];
for (const [n, b] of sel) { if (!b) continue; s.front(b, Math.max(16, b.height * 1.2), 1.7, 10, b.height * 0.5); out.push(await s.shot('dbg_' + n, 10.5)); }
window.__harnessResult = { out };
window.__harnessDone = true;
