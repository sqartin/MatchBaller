// Canvas atlas for road signs, poster panels and billboards (1024², one texture) + the soft radial sprite used for
// lamp light pools and blob shadows. Everything is drawn procedurally; the ads are fictional.
//   createPropAtlas() → { texture, rect(name) → [u0, v0, su, sv] (instance attribute aUv), signs: [names], posters: [names], billboards: [names] }
//   createRadialTexture() → CanvasTexture (white → transparent)
import * as THREE from 'three';

const SIZE = 1024, CELL = 128;
export const SIGN_NAMES = ['stop', 'yield', 's30', 's50', 's70', 's90', 'noentry', 'oneway', 'parking', 'crossing', 'bus', 'deadend', 'roundabout', 'noparking'];
export const POSTER_NAMES = ['poster_dondurma', 'poster_taksi', 'poster_bank', 'poster_cay'];
export const BILLBOARD_NAMES = ['bb_gazoz', 'bb_baron', 'bb_imbat', 'bb_poyraz'];
const FONT = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';

function text(c, str, x, y, px, color, weight = 900, align = 'center') {
  c.font = `${weight} ${px}px ${FONT}`; c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color; c.fillText(str, x, y);
}
function poly(c, pts, fill, stroke, lw) {
  c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.closePath();
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.lineJoin = 'round'; c.stroke(); }
}
function disc(c, x, y, r, fill, stroke, lw) {
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
}
function rrect(c, x, y, w, h, r, fill, stroke, lw) {
  c.beginPath(); c.roundRect(x, y, w, h, r);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
}

const RED = '#c8201c', BLUE = '#1456a8', WHITE = '#f6f6f1', BLACK = '#161616';
function drawSign(c, name) {
  const m = 64;
  const speed = (n) => { disc(c, m, m, 52, WHITE, RED, 14); text(c, n, m, m + 4, 58, BLACK); };
  switch (name) {
    case 'stop': {
      const pts = []; for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; pts.push([m + 58 * Math.cos(a), m + 58 * Math.sin(a)]); }
      poly(c, pts, RED, WHITE, 5); text(c, 'DUR', m, m + 3, 46, WHITE); break;
    }
    case 'yield': poly(c, [[8, 14], [120, 14], [64, 116]], WHITE, RED, 14); break;
    case 's30': speed('30'); break;
    case 's50': speed('50'); break;
    case 's70': speed('70'); break;
    case 's90': speed('90'); break;
    case 'noentry': disc(c, m, m, 56, RED, WHITE, 5); c.fillStyle = WHITE; c.fillRect(24, 52, 80, 24); break;
    case 'oneway': rrect(c, 6, 6, 116, 116, 10, BLUE, WHITE, 5); poly(c, [[64, 18], [98, 58], [76, 58], [76, 108], [52, 108], [52, 58], [30, 58]], WHITE); break;
    case 'parking': rrect(c, 6, 6, 116, 116, 10, BLUE, WHITE, 5); text(c, 'P', m, m + 6, 100, WHITE); break;
    case 'crossing': {
      rrect(c, 6, 6, 116, 116, 10, BLUE, WHITE, 5); poly(c, [[64, 18], [112, 104], [16, 104]], WHITE);
      disc(c, 66, 46, 7, BLACK); c.strokeStyle = BLACK; c.lineWidth = 7; c.lineCap = 'round';
      c.beginPath(); c.moveTo(64, 56); c.lineTo(60, 78); c.lineTo(48, 98); c.moveTo(60, 78); c.lineTo(74, 98); c.moveTo(50, 68); c.lineTo(78, 66); c.stroke(); break;
    }
    case 'bus': rrect(c, 6, 6, 116, 116, 10, BLUE, WHITE, 5); rrect(c, 22, 20, 84, 88, 8, WHITE); text(c, 'D', m, m + 4, 84, BLUE); break;
    case 'deadend': rrect(c, 6, 6, 116, 116, 10, BLUE, WHITE, 5); c.fillStyle = WHITE; c.fillRect(54, 44, 20, 66); c.fillStyle = RED; c.fillRect(34, 24, 60, 22); break;
    case 'roundabout': {
      disc(c, m, m, 56, BLUE, WHITE, 5); c.strokeStyle = WHITE; c.lineWidth = 11;
      for (let i = 0; i < 3; i++) {
        const a = i * 2.094; c.beginPath(); c.arc(m, m, 30, a, a + 1.35); c.stroke();
        const e = a + 1.6; poly(c, [[m + 44 * Math.cos(e - 0.3), m + 44 * Math.sin(e - 0.3)], [m + 16 * Math.cos(e - 0.3), m + 16 * Math.sin(e - 0.3)], [m + 30 * Math.cos(e + 0.25), m + 30 * Math.sin(e + 0.25)]], WHITE);
      }
      break;
    }
    case 'noparking': disc(c, m, m, 52, BLUE, RED, 13); c.strokeStyle = RED; c.lineWidth = 13; c.beginPath(); c.moveTo(28, 28); c.lineTo(100, 100); c.stroke(); break;
    default: break;
  }
}

function drawPoster(c, name, w, h) {
  const grad = (a, b) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, a); g.addColorStop(1, b); c.fillStyle = g; c.fillRect(0, 0, w, h); };
  if (name === 'poster_dondurma') {
    grad('#ffd9e6', '#ff8fb3');
    poly(c, [[98, 150], [158, 150], [128, 236]], '#d9a15a', '#b47a36', 3);
    disc(c, 110, 132, 30, '#fff3d6'); disc(c, 146, 132, 30, '#7fd4c1'); disc(c, 128, 104, 30, '#ff6f91');
    text(c, 'KORDON', 128, 34, 44, '#8a1846'); text(c, 'DONDURMA', 128, 68, 30, '#8a1846', 700);
  } else if (name === 'poster_taksi') {
    grad('#ffd21f', '#f2a900');
    c.fillStyle = BLACK; for (let i = 0; i < 8; i++) { c.fillRect(i * 32, 96 + (i % 2) * 14, 16, 14); c.fillRect(i * 32 + 16, 110 - (i % 2) * 14, 16, 14); }
    text(c, 'MELTEM', 128, 44, 48, BLACK); text(c, 'TAKSİ', 128, 160, 62, BLACK); text(c, 'Körfezin her köşesine', 128, 212, 21, '#3a2c00', 700);
  } else if (name === 'poster_bank') {
    grad('#0e2f55', '#06162b');
    poly(c, [[128, 44], [196, 84], [60, 84]], '#e7c35a'); c.fillStyle = '#e7c35a'; for (let i = 0; i < 4; i++) c.fillRect(72 + i * 32, 90, 16, 46); c.fillRect(60, 140, 136, 10);
    text(c, 'KÖRFEZ BANK', 128, 182, 34, '#ffffff'); text(c, 'Geleceğe demir at', 128, 220, 21, '#e7c35a', 700);
  } else {
    grad('#f4ead2', '#d9c394');
    rrect(c, 96, 86, 64, 70, 14, '#b8552a'); c.strokeStyle = '#b8552a'; c.lineWidth = 9; c.beginPath(); c.arc(166, 120, 18, -1.2, 1.2); c.stroke();
    c.strokeStyle = '#8f8266'; c.lineWidth = 4; for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(108 + i * 20, 78); c.quadraticCurveTo(100 + i * 20, 66, 110 + i * 20, 54); c.stroke(); }
    text(c, 'FENER', 128, 30, 40, '#6a2b12'); text(c, 'ÇAY BAHÇESİ', 128, 190, 30, '#6a2b12'); text(c, 'Gün batımı bizden', 128, 224, 20, '#6a2b12', 700);
  }
}

function drawBillboard(c, name, w, h) {
  const grad = (stops, horizontal) => { const g = horizontal ? c.createLinearGradient(0, 0, w, 0) : c.createLinearGradient(0, 0, 0, h); stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s)); c.fillStyle = g; c.fillRect(0, 0, w, h); };
  if (name === 'bb_gazoz') {
    grad(['#19b7a6', '#0b6f86']);
    c.globalAlpha = 0.25; for (let i = 0; i < 26; i++) disc(c, (i * 97) % w, (i * 53) % h, 6 + (i % 5) * 4, '#ffffff'); c.globalAlpha = 1;
    rrect(c, 398, 60, 62, 176, 18, '#e9fff6', '#0a4c5c', 4); rrect(c, 416, 22, 26, 46, 6, '#e9fff6', '#0a4c5c', 4); c.fillStyle = '#f2c230'; c.fillRect(398, 118, 62, 56);
    text(c, 'LODOS', 196, 86, 98, '#ffffff'); text(c, 'GAZOZ', 196, 162, 74, '#f2e23a'); text(c, 'Rüzgâr gibi ferah!', 196, 220, 32, '#ffffff', 700);
  } else if (name === 'bb_baron') {
    grad(['#0c1420', '#1b2a40']);
    c.strokeStyle = '#c9a44c'; c.lineWidth = 3; c.strokeRect(14, 14, w - 28, h - 28);
    c.fillStyle = '#c9a44c'; c.fillRect(64, 150, 96, 12); c.fillRect(104, 58, 12, 94); poly(c, [[110, 58], [190, 96], [110, 96]], '#c9a44c'); c.fillRect(150, 96, 5, 30); c.fillRect(138, 126, 28, 20);
    text(c, 'BARON HOLDİNG', 330, 92, 50, '#e8d39a'); text(c, 'Limanın gücü, şehrin geleceği.', 330, 150, 25, '#ffffff', 700); text(c, 'LİMAN · LOJİSTİK · İNŞAAT', 330, 200, 19, '#c9a44c', 700);
  } else if (name === 'bb_imbat') {
    grad(['#ff4f7b', '#ff9a3d'], true);
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 6; for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(92, 128, 26 + i * 22, -0.9, 0.9); c.stroke(); }
    disc(c, 92, 128, 14, '#ffffff');
    text(c, 'İMBAT FM', 322, 84, 84, '#ffffff'); text(c, '98.6', 322, 162, 78, '#2a0f3d'); text(c, 'Körfezin sesi', 322, 222, 32, '#ffffff', 700);
  } else {
    grad(['#141414', '#3a0d0d']);
    poly(c, [[40, 196], [70, 160], [150, 150], [200, 118], [300, 114], [352, 148], [440, 158], [468, 196]], '#d21f1f'); poly(c, [[206, 124], [292, 121], [330, 148], [172, 150]], '#1a1a1a');
    disc(c, 130, 198, 26, '#0c0c0c', '#9a9a9a', 5); disc(c, 384, 198, 26, '#0c0c0c', '#9a9a9a', 5);
    text(c, 'POYRAZ GT', 256, 56, 72, '#ffffff'); text(c, 'Fırtınadan hızlı.', 256, 240, 24, '#ffb0a0', 700);
  }
}

export function createPropAtlas() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  const rects = {};
  const cell = (name, x, y, w, h, draw) => {
    c.save(); c.translate(x, y); c.beginPath(); c.rect(0, 0, w, h); c.clip(); draw(c, name, w, h); c.restore();
    rects[name] = [x / SIZE, 1 - (y + h) / SIZE, w / SIZE, h / SIZE];
  };
  SIGN_NAMES.forEach((n, i) => cell(n, (i % 8) * CELL, Math.floor(i / 8) * CELL, CELL, CELL, drawSign));
  POSTER_NAMES.forEach((n, i) => cell(n, i * 256, 256, 256, 256, drawPoster));
  BILLBOARD_NAMES.forEach((n, i) => cell(n, (i % 2) * 512, 512 + Math.floor(i / 2) * 256, 512, 256, drawBillboard));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return { texture, rect: (name) => rects[name] || rects.stop, signs: SIGN_NAMES, posters: POSTER_NAMES, billboards: BILLBOARD_NAMES };
}

export function createRadialTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.55)'); g.addColorStop(0.7, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
