// Minimap helper: PLACE icons (round coloured badges with a white pictogram, one per place purpose), their legend
// table, POI / blip classification, map-space clustering and a tiny label-collision pass. Shared by the radar
// (minimap.js, icons only) and the full / enlarged map (minimapFull.js, icons + zoom-faded names).
//   PLACE[kind] → { color, label (legend meaning, Turkish), prio }        PLACE_ORDER (legend order)
//   placeKind(poi) → kind | null          which badge a world POI gets (null = not a map place)
//   badge(kind[, letter]) → 64 px canvas  cached sprite; 'mission' takes the mission's initial letter
//   countSprite(n) → cached small count pill (cluster size)
//   createClusterer(max) → { reset(), add(x, y, ref, kind) → index, n, x[], y[], ref[], kind[], count[] }
//       greedy: add in priority order; a point within `radius` px of an accepted one joins it (count++)
//   createLabeler(max) → { reset(), free(x, y, w, h) → bool, take(x, y, w, h) }   axis-aligned occupancy (no allocation)
//   textWidth(ctx, font, size, text) → cached measureText width (per font size), allocation-free on a hit
export const BADGE = 64;

export const PLACE = {
  mission: { color: '#d08910', label: 'Görev başlangıcı', prio: 100 },
  safehouse: { color: '#2f9e58', label: 'Güvenli ev', prio: 90 },
  hospital: { color: '#d93a40', label: 'Hastane', prio: 85 },
  police: { color: '#2f6fe0', label: 'Emniyet', prio: 80 },
  gun: { color: '#8c3b2a', label: 'Silahçı', prio: 75 },
  garage: { color: '#a8741a', label: 'Tamirhane', prio: 70 },
  respray: { color: '#cf3f97', label: 'Oto boya', prio: 65 },
  food: { color: '#e8702a', label: 'Burgerci', prio: 60 },
  clothes: { color: '#8a5ad8', label: 'Kıyafetçi', prio: 55 },
  gym: { color: '#c2412d', label: 'Spor salonu', prio: 52 },
  casino: { color: '#a8801c', label: 'Kumarhane', prio: 51 },
  barber: { color: '#2a7fb0', label: 'Berber', prio: 49 },
  tattoo: { color: '#7a3fc8', label: 'Dövmeci', prio: 48 },
  date: { color: '#d6457a', label: 'Randevu', prio: 47 },
  race: { color: '#23272e', label: 'Yarış', prio: 50 },
  ferry: { color: '#2b5a96', label: 'Vapur iskelesi', prio: 45 },
  marina: { color: '#138a8a', label: 'Marina', prio: 42 },
  airport: { color: '#5d6f8c', label: 'Havalimanı', prio: 40 },
  military: { color: '#55682f', label: 'Askeri üs', prio: 38 },
  viewpoint: { color: '#9a5a2c', label: 'Seyir terası', prio: 30 },
};
export const PLACE_ORDER = ['mission', 'safehouse', 'hospital', 'police', 'gun', 'garage', 'respray', 'food', 'clothes', 'gym', 'casino', 'race', 'barber', 'tattoo', 'date', 'ferry', 'marina', 'airport', 'military', 'viewpoint'];

const POI_KIND = { safehouse: 'safehouse', garage: 'garage', respray: 'respray', shop: 'gun', food: 'food', clothes: 'clothes', hospital: 'hospital', police: 'police', workshop: 'marina', start: 'ferry', race: 'race', airport: 'airport', military: 'military' };
export function placeKind(p) {
  if (!p || typeof p.type !== 'string') return null;
  const k = POI_KIND[p.type];
  if (k) return k;
  if (p.type === 'landmark' && typeof p.name === 'string' && /^viewpoint/.test(p.name)) return 'viewpoint';
  return null;
}

// ---------------------------------------------------------------------------------------------------------- pictograms
// unit space: centre 0,0, the pictogram fits about ±0.62 (the badge circle is radius 0.9)
const WHITE = '#ffffff';
function glyph(c, kind, bg, letter) {
  c.fillStyle = WHITE; c.strokeStyle = WHITE; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  switch (kind) {
    case 'food':      // burger: dome bun, patty, bottom bun
      c.moveTo(-0.6, -0.08); c.bezierCurveTo(-0.6, -0.62, 0.6, -0.62, 0.6, -0.08); c.closePath();
      c.roundRect(-0.66, 0.0, 1.32, 0.17, 0.08);
      c.roundRect(-0.58, 0.25, 1.16, 0.26, 0.12);
      c.fill();
      c.fillStyle = bg;
      for (const sx of [-0.28, 0.02, 0.3]) { c.beginPath(); c.ellipse(sx, -0.3 + (sx === 0.02 ? -0.06 : 0), 0.05, 0.03, 0, 0, Math.PI * 2); c.fill(); }
      break;
    case 'gym':       // dumbbell: bar + two plates each side
      c.roundRect(-0.42, -0.07, 0.84, 0.14, 0.05);
      c.roundRect(-0.66, -0.36, 0.16, 0.72, 0.05); c.roundRect(0.5, -0.36, 0.16, 0.72, 0.05);
      c.roundRect(-0.5, -0.26, 0.11, 0.52, 0.04); c.roundRect(0.39, -0.26, 0.11, 0.52, 0.04);
      c.fill();
      break;
    case 'casino': {  // casino chip: ring with notches + centre
      c.arc(0, 0, 0.62, 0, Math.PI * 2); c.fill();
      c.fillStyle = bg;
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; c.beginPath(); c.arc(Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.1, 0, Math.PI * 2); c.fill(); }
      c.beginPath(); c.arc(0, 0, 0.3, 0, Math.PI * 2); c.fill();
      c.fillStyle = WHITE; c.beginPath(); c.arc(0, 0, 0.17, 0, Math.PI * 2); c.fill();
      break;
    }
    case 'barber':    // scissors: two rings + crossed blades
      c.lineWidth = 0.12;
      c.arc(-0.3, 0.38, 0.17, 0, Math.PI * 2); c.moveTo(0.47, 0.38); c.arc(0.3, 0.38, 0.17, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(-0.2, 0.25); c.lineTo(0.28, -0.62); c.lineTo(0.12, -0.08); c.closePath();
      c.moveTo(0.2, 0.25); c.lineTo(-0.28, -0.62); c.lineTo(-0.12, -0.08); c.closePath(); c.fill();
      break;
    case 'tattoo':    // tattoo machine needle + ink drop
      c.save(); c.rotate(Math.PI / 4);
      c.roundRect(-0.13, -0.66, 0.26, 0.8, 0.08); c.rect(-0.04, 0.14, 0.08, 0.3); c.fill();
      c.restore();
      c.beginPath(); c.moveTo(-0.38, 0.12); c.quadraticCurveTo(-0.6, 0.42, -0.38, 0.6); c.quadraticCurveTo(-0.16, 0.42, -0.38, 0.12); c.fill();
      break;
    case 'date':      // heart
      c.moveTo(0, 0.6); c.bezierCurveTo(-0.7, 0.16, -0.66, -0.52, -0.3, -0.52); c.bezierCurveTo(-0.12, -0.52, 0, -0.38, 0, -0.26);
      c.bezierCurveTo(0, -0.38, 0.12, -0.52, 0.3, -0.52); c.bezierCurveTo(0.66, -0.52, 0.7, 0.16, 0, 0.6); c.fill();
      break;
    case 'clothes':   // T-shirt
      c.moveTo(-0.2, -0.56); c.quadraticCurveTo(0, -0.38, 0.2, -0.56);
      c.lineTo(0.66, -0.34); c.lineTo(0.5, 0.0); c.lineTo(0.34, -0.08); c.lineTo(0.34, 0.6); c.lineTo(-0.34, 0.6);
      c.lineTo(-0.34, -0.08); c.lineTo(-0.5, 0.0); c.lineTo(-0.66, -0.34); c.closePath();
      c.fill();
      break;
    case 'gun':       // pistol, side view, muzzle left
      c.moveTo(-0.66, -0.36); c.lineTo(0.6, -0.36); c.lineTo(0.6, -0.06); c.lineTo(0.38, -0.06);
      c.lineTo(0.5, 0.56); c.lineTo(0.18, 0.56); c.lineTo(0.06, -0.06); c.lineTo(-0.66, -0.06); c.closePath();
      c.fill();
      c.beginPath(); c.lineWidth = 0.09; c.arc(0.0, 0.02, 0.17, 0.1, Math.PI * 0.95); c.stroke();
      break;
    case 'hospital':  // bold medical cross
      c.roundRect(-0.19, -0.6, 0.38, 1.2, 0.05); c.roundRect(-0.6, -0.19, 1.2, 0.38, 0.05);
      c.fill();
      break;
    case 'police': {  // shield with a star cut out
      c.moveTo(0, -0.66); c.lineTo(0.54, -0.46); c.lineTo(0.54, 0.02); c.quadraticCurveTo(0.48, 0.48, 0, 0.68);
      c.quadraticCurveTo(-0.48, 0.48, -0.54, 0.02); c.lineTo(-0.54, -0.46); c.closePath();
      c.fill();
      c.fillStyle = bg; star(c, 0, 0.0, 0.3, 0.13); c.fill();
      break;
    }
    case 'garage':    // wrench, diagonal
      c.save(); c.rotate(-Math.PI / 4);
      c.roundRect(-0.09, -0.2, 0.18, 0.84, 0.09);
      c.moveTo(0.29, -0.4); c.arc(0, -0.4, 0.29, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = bg; c.beginPath(); c.rect(-0.1, -0.74, 0.2, 0.36); c.fill();
      c.restore();
      break;
    case 'respray':   // spray can + mist dots
      c.roundRect(-0.42, -0.2, 0.46, 0.82, 0.08);
      c.rect(-0.3, -0.36, 0.22, 0.14);
      c.rect(-0.24, -0.5, 0.1, 0.12);
      c.fill();
      for (const [x, y, r] of [[0.22, -0.5, 0.06], [0.42, -0.6, 0.06], [0.42, -0.4, 0.06], [0.6, -0.5, 0.05], [0.6, -0.7, 0.04], [0.6, -0.3, 0.04]]) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
      break;
    case 'safehouse': // house with a door
      c.moveTo(0, -0.62); c.lineTo(0.64, -0.04); c.lineTo(0.46, -0.04); c.lineTo(0.46, 0.56); c.lineTo(-0.46, 0.56);
      c.lineTo(-0.46, -0.04); c.lineTo(-0.64, -0.04); c.closePath();
      c.fill();
      c.fillStyle = bg; c.beginPath(); c.rect(-0.12, 0.18, 0.24, 0.38); c.fill();
      break;
    case 'marina':    // anchor
      c.lineWidth = 0.14;
      c.arc(0, -0.46, 0.13, 0, Math.PI * 2);
      c.moveTo(0, -0.33); c.lineTo(0, 0.6);
      c.moveTo(-0.3, -0.16); c.lineTo(0.3, -0.16);
      c.moveTo(-0.56, 0.16); c.quadraticCurveTo(-0.5, 0.6, 0, 0.6); c.quadraticCurveTo(0.5, 0.6, 0.56, 0.16);
      c.stroke();
      c.beginPath(); c.moveTo(-0.66, 0.2); c.lineTo(-0.44, 0.06); c.lineTo(-0.46, 0.3); c.closePath();
      c.moveTo(0.66, 0.2); c.lineTo(0.44, 0.06); c.lineTo(0.46, 0.3); c.closePath(); c.fill();
      break;
    case 'ferry':     // ferry: hull, cabin with windows, funnel, wave
      c.moveTo(-0.68, 0.06); c.lineTo(0.68, 0.06); c.lineTo(0.46, 0.38); c.lineTo(-0.5, 0.38); c.closePath();
      c.rect(-0.44, -0.2, 0.84, 0.22);
      c.rect(-0.08, -0.5, 0.2, 0.28);
      c.fill();
      c.fillStyle = bg; c.beginPath();
      for (let i = 0; i < 4; i++) c.rect(-0.36 + i * 0.2, -0.14, 0.11, 0.1);
      c.fill();
      c.beginPath(); c.lineWidth = 0.09;
      c.moveTo(-0.62, 0.56); c.quadraticCurveTo(-0.46, 0.46, -0.31, 0.56); c.quadraticCurveTo(-0.15, 0.66, 0, 0.56);
      c.quadraticCurveTo(0.15, 0.46, 0.31, 0.56); c.quadraticCurveTo(0.46, 0.66, 0.62, 0.56); c.stroke();
      break;
    case 'airport':   // plane, nose up
      c.moveTo(0, -0.68); c.quadraticCurveTo(0.1, -0.6, 0.1, -0.4); c.lineTo(0.1, -0.12); c.lineTo(0.66, 0.16); c.lineTo(0.66, 0.3);
      c.lineTo(0.1, 0.14); c.lineTo(0.08, 0.44); c.lineTo(0.26, 0.58); c.lineTo(0.26, 0.68); c.lineTo(0, 0.6);
      c.lineTo(-0.26, 0.68); c.lineTo(-0.26, 0.58); c.lineTo(-0.08, 0.44); c.lineTo(-0.1, 0.14); c.lineTo(-0.66, 0.3);
      c.lineTo(-0.66, 0.16); c.lineTo(-0.1, -0.12); c.lineTo(-0.1, -0.4); c.quadraticCurveTo(-0.1, -0.6, 0, -0.68); c.closePath();
      c.fill();
      break;
    case 'military':  // five-point star
      star(c, 0, 0.04, 0.66, 0.27); c.fill();
      break;
    case 'viewpoint': // binoculars
      c.arc(-0.3, 0.2, 0.26, 0, Math.PI * 2); c.moveTo(0.56, 0.2); c.arc(0.3, 0.2, 0.26, 0, Math.PI * 2);
      c.roundRect(-0.46, -0.42, 0.3, 0.56, 0.08); c.roundRect(0.16, -0.42, 0.3, 0.56, 0.08);
      c.rect(-0.18, -0.16, 0.36, 0.18);
      c.fill();
      c.fillStyle = bg; c.beginPath(); c.arc(-0.3, 0.2, 0.12, 0, Math.PI * 2); c.moveTo(0.42, 0.2); c.arc(0.3, 0.2, 0.12, 0, Math.PI * 2); c.fill();
      break;
    case 'race': {    // chequered flag on a pole
      c.rect(-0.56, -0.62, 0.1, 1.28); c.fill();
      const x0 = -0.44, y0 = -0.58, cw = 0.25, ch = 0.2;
      c.beginPath(); c.rect(x0, y0, cw * 4, ch * 3); c.fill();
      c.fillStyle = bg; c.beginPath();
      for (let r = 0; r < 3; r++) for (let q = 0; q < 4; q++) if ((r + q) & 1) c.rect(x0 + q * cw, y0 + r * ch, cw, ch);
      c.fill();
      break;
    }
    case 'mission':   // the mission's initial letter (or a "!" marker)
      c.font = `800 ${letter && letter !== '!' ? 1.16 : 1.2}px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(letter || '!', 0, 0.07);
      break;
    default:
      // ---- extension (gameplay/placeIcons.js: property / tuning badges): GLYPH_EXTRA[kind](ctx, bg) draws the pictogram
      if (GLYPH_EXTRA[kind]) { GLYPH_EXTRA[kind](c, bg); break; }
      c.arc(0, 0, 0.3, 0, Math.PI * 2); c.fill();
  }
}
/** Extra pictograms registered by other modules (unit space as above); add the PLACE entry too. */
export const GLYPH_EXTRA = {};
function star(c, x, y, r0, r1) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5, r = i & 1 ? r1 : r0;
    if (i) c.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r); else c.moveTo(x, y - r);
  }
  c.closePath();
}

const cache = new Map();
function makeBadge(kind, letter) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = BADGE;
  const c = cv.getContext('2d');
  const st = PLACE[kind] || PLACE.mission;
  c.translate(BADGE / 2, BADGE / 2);
  c.scale(BADGE / 2, BADGE / 2);
  // dark outer ring (separates the badge from any map colour), coloured disc, thin white rim
  c.beginPath(); c.arc(0, 0.03, 0.97, 0, Math.PI * 2); c.fillStyle = 'rgba(0, 0, 0, 0.35)'; c.fill();
  c.beginPath(); c.arc(0, 0, 0.93, 0, Math.PI * 2); c.fillStyle = 'rgba(6, 9, 13, 0.95)'; c.fill();
  c.beginPath(); c.arc(0, 0, 0.84, 0, Math.PI * 2); c.fillStyle = st.color; c.fill();
  c.lineWidth = 0.06; c.strokeStyle = 'rgba(255, 255, 255, 0.85)'; c.stroke();
  c.save(); c.scale(0.95, 0.95); glyph(c, kind, st.color, letter); c.restore();
  return cv;
}
/** Cached badge sprite; kind 'mission' takes the (upper-case) initial of the mission title. */
export function badge(kind, letter) {
  const key = kind === 'mission' ? 'mission' + (letter || '!') : kind;
  let s = cache.get(key);
  if (!s) {
    if (cache.size > 80) cache.clear();
    s = makeBadge(kind, kind === 'mission' ? letter : null);
    cache.set(key, s);
  }
  return s;
}
const counts = [];
/** Small dark pill with the cluster size (2…9, "9+"). */
export function countSprite(n) {
  const i = n > 9 ? 10 : n;
  if (counts[i]) return counts[i];
  const cv = document.createElement('canvas');
  cv.width = cv.height = 32;
  const c = cv.getContext('2d');
  c.beginPath(); c.arc(16, 16, 15, 0, Math.PI * 2); c.fillStyle = '#ece5d8'; c.fill();
  c.beginPath(); c.arc(16, 16, 12.5, 0, Math.PI * 2); c.fillStyle = '#10141a'; c.fill();
  c.fillStyle = '#ffffff'; c.font = `700 ${i > 9 ? 15 : 19}px 'Barlow Condensed', 'Arial Narrow', system-ui, sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(i > 9 ? '9+' : String(i), 16, 17);
  counts[i] = cv;
  return cv;
}
/** Upper-case initial for a mission badge ("!" when there is no usable letter). */
export function initial(text) {
  if (typeof text !== 'string') return '!';
  const m = /[A-Za-zÇĞİÖŞÜçğıöşü]/.exec(text);
  return m ? m[0].toLocaleUpperCase('tr') : '!';
}

// ---------------------------------------------------------------------------------------------------------- clustering
export function createClusterer(max) {
  const o = {
    n: 0, radius: 20,
    x: new Float32Array(max), y: new Float32Array(max), count: new Uint16Array(max), ref: new Array(max).fill(null), kind: new Array(max).fill(null),
    reset(radius) { for (let i = 0; i < o.n; i++) { o.ref[i] = null; } o.n = 0; o.radius = radius; },
    /** Add in priority order. Returns the cluster index it landed in (−1 when full). */
    add(x, y, ref, kind) {
      const r2 = o.radius * o.radius;
      for (let i = 0; i < o.n; i++) {
        const dx = o.x[i] - x, dy = o.y[i] - y;
        if (dx * dx + dy * dy < r2) { o.count[i]++; return i; }
      }
      if (o.n >= max) return -1;
      const i = o.n++;
      o.x[i] = x; o.y[i] = y; o.count[i] = 1; o.ref[i] = ref; o.kind[i] = kind;
      return i;
    },
  };
  return o;
}

// ---------------------------------------------------------------------------------------------------------- labels
export function createLabeler(max) {
  const r = new Float32Array(max * 4);
  let n = 0;
  return {
    reset() { n = 0; },
    free(x, y, w, h) {
      const x1 = x + w, y1 = y + h;
      for (let i = 0; i < n; i++) {
        const j = i * 4;
        if (x < r[j + 2] && x1 > r[j] && y < r[j + 3] && y1 > r[j + 1]) return false;
      }
      return true;
    },
    take(x, y, w, h) {
      if (n >= max) return;
      const j = n++ * 4;
      r[j] = x; r[j + 1] = y; r[j + 2] = x + w; r[j + 3] = y + h;
    },
    get count() { return n; },
  };
}

const widths = new Map();
/** measureText width cached per (font size, text); `font` must already be set on ctx. */
export function textWidth(ctx, size, text) {
  let m = widths.get(size);
  if (!m) { m = new Map(); widths.set(size, m); }
  let w = m.get(text);
  if (w === undefined) {
    if (m.size > 400) m.clear();
    w = ctx.measureText(text).width;
    m.set(text, w);
  }
  return w;
}
