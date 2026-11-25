// NODE script (not a browser harness entry): land-coverage report of the generated map.
//   node tests/harness/fill_coverage.js [--tag after] [--out .harness/fill_coverage] [--cell 5] [--near 15] [--vegetation 1] [--crop x0,z0,x1,z1]
// Prints per-district EMPTY percentages (bare ground with nothing within --near m; see fill_measure.js) and writes
//   <out>/<tag>_map.png (whole map, 1 px per cell: magenta = EMPTY), <out>/<tag>_empty.png (EMPTY only, on a grey
//   land mask), <out>/<tag>.json (stats) and, with --crop, <out>/<tag>_crop.png.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { generateLayout } from '../../src/world/layout.js';
import { createNav } from '../../src/world/nav.js';
import { placeProps } from '../../src/world/propPlace.js';
import { measureCoverage, CLS, CLS_COLORS } from './fill_measure.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const tag = opt('tag', 'cov'), out = opt('out', '.harness/fill_coverage');
mkdirSync(out, { recursive: true });

let t = performance.now();
const layout = generateLayout();
const genMs = performance.now() - t;
t = performance.now();
const props = placeProps({ layout, nav: createNav(layout) }, { density: 1, vegetation: parseFloat(opt('vegetation', '1')) });
const propMs = performance.now() - t;
const m = measureCoverage(layout, props, { cell: parseFloat(opt('cell', '5')), near: parseFloat(opt('near', '15')) });

function png(w, h, rgb) {
  const crcT = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c; }
  const crc = (buf) => { let c = -1; for (const b of buf) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function image(i0, j0, i1, j1, emptyOnly) {
  const w = i1 - i0, h = j1 - j0, rgb = Buffer.alloc(w * h * 3);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    const c = m.cls[j * m.nx + i], o = ((j - j0) * w + (i - i0)) * 3;
    const col = emptyOnly ? (c === CLS.empty ? [255, 40, 200] : c === CLS.water ? [47, 111, 147] : [205, 205, 200]) : CLS_COLORS[c];
    rgb[o] = col[0]; rgb[o + 1] = col[1]; rgb[o + 2] = col[2];
  }
  return png(w, h, rgb);
}
writeFileSync(`${out}/${tag}_map.png`, image(0, 0, m.nx, m.nz, false));
writeFileSync(`${out}/${tag}_empty.png`, image(0, 0, m.nx, m.nz, true));
const crop = opt('crop', null);
if (crop) {
  const [a, b, c, d] = crop.split(',').map(Number), I = (x) => Math.max(0, Math.min(m.nx, Math.floor((x - m.x0) / m.cell))), J = (z) => Math.max(0, Math.min(m.nz, Math.floor((z - m.z0) / m.cell)));
  writeFileSync(`${out}/${tag}_crop.png`, image(I(a), J(b), I(c), J(d), false));
}
const s = m.stats;
const rows = Object.entries(s.districts).sort((p, q) => (p[1].type < q[1].type ? -1 : p[1].type > q[1].type ? 1 : q[1].pct - p[1].pct));
const urban = { land: 0, empty: 0 }, outsk = { land: 0, empty: 0 };
for (const [, d] of rows) { const g = d.type === 'yamaclar' ? outsk : urban; g.land += d.land; g.empty += d.empty; }
console.log(`generation ${genMs.toFixed(0)} ms · props ${propMs.toFixed(0)} ms (${props.counts.total} instances) · buildings ${layout.stats.buildings} · areas ${layout.areas.length} · warnings ${layout.warnings.length}`);
console.log(`EMPTY: total ${s.total.pct} % · urban ${(100 * urban.empty / urban.land).toFixed(1)} % · outskirts ${(100 * outsk.empty / outsk.land).toFixed(1)} %`);
console.log('km² by class', JSON.stringify(s.total.byClass));
for (const [k, d] of rows) console.log(`  ${d.type.padEnd(10)} ${k.padEnd(14)} land ${String(d.km2).padStart(6)} km²  empty ${String(d.pct).padStart(5)} %${d.forest ? `  forest ${(100 * d.forest / d.land).toFixed(0)} %` : ''}${d.field ? `  field ${(100 * d.field / d.land).toFixed(0)} %` : ''}${d.special ? `  special ${(100 * d.special / d.land).toFixed(0)} %` : ''}`);
writeFileSync(`${out}/${tag}.json`, JSON.stringify({ genMs, propMs, props: props.counts.total, buildings: layout.stats.buildings, total: s.total, urban, outskirts: outsk, districts: s.districts }, null, 1));
