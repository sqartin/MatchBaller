// Procedural pickup art for gameplay/pickups.js: one merged vertex-coloured geometry per pickup type, the ground
// glow + light column geometry, the glow texture and the two shared materials. Everything is built lazily, once.
//
//   PICKUP_STYLE[type] → { color (glow hex), scale, hover (m above the ground), spin (rad/s) }
//   getPickupGeometry(key) → BufferGeometry      key: money | health | armor | ammo | package | weapon:<id>
//   getPickupMaterial() → MeshStandardMaterial    vertex colours + a self-lit term so pickups read in the dark
//   getGlowGeometry() / getGlowMaterial()         ground disc + crossed light column (additive, per-instance colour)
//   disposePickupModels()
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getWeaponGeometry } from './weaponModels.js';

export const PICKUP_STYLE = Object.freeze({
  money: { color: 0x7fe27a, scale: 1.25, hover: 0.7, spin: 1.6 },
  health: { color: 0xff5a5f, scale: 1.25, hover: 0.75, spin: 1.2 },
  armor: { color: 0x3f8cff, scale: 1.25, hover: 0.8, spin: 1.2 },
  weapon: { color: 0xffb23e, scale: 1.55, hover: 0.85, spin: 1.4 },
  ammo: { color: 0xe8d08a, scale: 1.2, hover: 0.65, spin: 1.4 },
  package: { color: 0x1fd6c7, scale: 1.35, hover: 0.8, spin: 0.8 },
});

const _color = new THREE.Color();
/** Paint a geometry with one colour; `gain` > 1 makes it glow (the material adds a share of the vertex colour as emission). */
function paint(geo, hex, gain = 1) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  _color.setHex(hex);
  for (let i = 0; i < n; i++) { arr[i * 3] = _color.r * gain; arr[i * 3 + 1] = _color.g * gain; arr[i * 3 + 2] = _color.b * gain; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute('uv');
  return geo;
}
function box(w, h, d, x, y, z, hex, opts) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (opts && opts.rx) g.rotateX(opts.rx);
  if (opts && opts.ry) g.rotateY(opts.ry);
  if (opts && opts.rz) g.rotateZ(opts.rz);
  g.translate(x, y, z);
  return paint(g, hex, opts && opts.gain);
}
function cyl(rTop, rBottom, h, x, y, z, hex, sides = 8, opts) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, sides, 1);
  if (opts && opts.rz) g.rotateZ(opts.rz);
  if (opts && opts.rx) g.rotateX(opts.rx);
  g.translate(x, y, z);
  return paint(g, hex, opts && opts.gain);
}

const BUILDERS = {
  // banknote stack with a paper band carrying the ₺ sign (built from five thin strokes on both faces)
  money() {
    const G1 = 0x4fb463, G2 = 0x3c9a52, G3 = 0x63c777, CREAM = 0xf4ecd2, INK = 0x1f6b3a;
    const parts = [
      box(0.36, 0.035, 0.19, 0, -0.04, 0, G2, { ry: 0.07 }),
      box(0.36, 0.035, 0.19, 0, 0, 0, G1, { ry: -0.05 }),
      box(0.36, 0.035, 0.19, 0, 0.04, 0, G3, { ry: 0.03 }),
      box(0.11, 0.13, 0.2, 0, 0, 0, CREAM),
    ];
    for (const s of [1, -1]) {
      const y = s * 0.068;
      parts.push(
        box(0.012, 0.006, 0.105, -0.012, y, 0, INK),                         // stem
        box(0.05, 0.006, 0.012, -0.008, y, -0.022 * s, INK, { ry: 0.45 * s }),   // upper slash
        box(0.05, 0.006, 0.012, -0.008, y, 0.004 * s, INK, { ry: 0.45 * s }),    // lower slash
        box(0.036, 0.006, 0.012, 0.008, y, 0.047 * s, INK),                  // bowl bottom
        box(0.012, 0.006, 0.04, 0.03, y, 0.03 * s, INK, { ry: -0.5 * s }),    // bowl rise
      );
    }
    return parts;
  },
  // first-aid case: white shell, coral cross on both faces, dark handle and clasps
  health() {
    const WHITE = 0xf3f5f6, RED = 0xe8343c, DARK = 0x2a2f36, EDGE = 0xc9d0d6;
    const parts = [
      box(0.4, 0.3, 0.15, 0, 0, 0, WHITE),
      box(0.42, 0.03, 0.16, 0, 0.0, 0, EDGE),
      box(0.14, 0.025, 0.03, 0, 0.19, 0, DARK),
      box(0.025, 0.05, 0.03, -0.07, 0.165, 0, DARK),
      box(0.025, 0.05, 0.03, 0.07, 0.165, 0, DARK),
    ];
    for (const s of [1, -1]) {
      parts.push(
        box(0.2, 0.065, 0.012, 0, 0, s * 0.078, RED, { gain: 1.5 }),
        box(0.065, 0.2, 0.012, 0, 0, s * 0.078, RED, { gain: 1.5 }),
      );
    }
    return parts;
  },
  // ballistic vest: torso shell, lighter trauma plate, shoulder straps, side buckles
  armor() {
    const NAVY = 0x27405e, PLATE = 0x4f79a8, STRAP = 0x1b2c42, BUCKLE = 0xaeb8c2;
    return [
      box(0.36, 0.3, 0.1, 0, -0.06, 0, NAVY),
      box(0.3, 0.14, 0.09, 0, 0.14, 0, NAVY),
      box(0.24, 0.22, 0.02, 0, -0.04, 0.056, PLATE, { gain: 1.3 }),
      box(0.24, 0.22, 0.02, 0, -0.04, -0.056, PLATE),
      box(0.075, 0.13, 0.11, -0.115, 0.25, 0, STRAP),
      box(0.075, 0.13, 0.11, 0.115, 0.25, 0, STRAP),
      box(0.03, 0.05, 0.12, -0.185, -0.08, 0, BUCKLE),
      box(0.03, 0.05, 0.12, 0.185, -0.08, 0, BUCKLE),
      box(0.36, 0.035, 0.11, 0, -0.2, 0, STRAP),
    ];
  },
  // olive ammunition tin with a hinged lid, a yellow stencil band and three cartridges standing on top
  ammo() {
    const OLIVE = 0x5d6a3a, LID = 0x6f7d47, BAND = 0xe5c453, DARK = 0x2c3220, BRASS = 0xd9a441, TIP = 0xb5673a;
    const parts = [
      box(0.34, 0.2, 0.2, 0, -0.03, 0, OLIVE),
      box(0.36, 0.04, 0.22, 0, 0.09, 0, LID),
      box(0.345, 0.05, 0.205, 0, -0.03, 0, BAND, { gain: 1.2 }),
      box(0.12, 0.02, 0.03, 0, 0.125, 0, DARK),
      box(0.03, 0.07, 0.21, -0.176, 0.03, 0, DARK),
      box(0.03, 0.07, 0.21, 0.176, 0.03, 0, DARK),
    ];
    for (const x of [-0.1, 0, 0.1]) {
      parts.push(
        cyl(0.022, 0.022, 0.085, x, 0.165, 0.055, BRASS, 6, { gain: 1.4 }),
        cyl(0.004, 0.02, 0.04, x, 0.227, 0.055, TIP, 6, { gain: 1.2 }),
      );
    }
    return parts;
  },
  // "Lodos feneri": brass storm lantern with a glowing glass chimney, wire guard and carrying ring
  package() {
    const BRASS = 0xc9993e, BRASS_D = 0x8f6a26, GLASS = 0xffc56b, FLAME = 0xfff1c4;
    const parts = [
      cyl(0.12, 0.14, 0.06, 0, -0.2, 0, BRASS, 8),                     // fuel tank
      cyl(0.085, 0.12, 0.035, 0, -0.155, 0, BRASS_D, 8),               // burner collar
      cyl(0.075, 0.095, 0.2, 0, -0.04, 0, GLASS, 8, { gain: 2.6 }),     // glass chimney (HDR → blooms)
      cyl(0.03, 0.045, 0.1, 0, -0.07, 0, FLAME, 6, { gain: 4.5 }),      // flame core
      cyl(0.1, 0.085, 0.03, 0, 0.075, 0, BRASS_D, 8),                  // chimney crown
      cyl(0.035, 0.1, 0.075, 0, 0.127, 0, BRASS, 8),                   // cap
      cyl(0.03, 0.03, 0.03, 0, 0.18, 0, BRASS_D, 6),                   // vent
    ];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      parts.push(box(0.012, 0.25, 0.012, Math.cos(a) * 0.112, -0.04, Math.sin(a) * 0.112, BRASS_D));   // wire guard
    }
    const ring = new THREE.TorusGeometry(0.085, 0.009, 4, 10);
    ring.translate(0, 0.25, 0);
    parts.push(paint(ring, BRASS));
    return parts;
  },
};

const geometries = {};
let material = null, glowGeometry = null, glowMaterial = null, glowTexture = null;

export function getPickupGeometry(key) {
  if (geometries[key]) return geometries[key];
  let geo = null;
  if (key.startsWith('weapon:')) {
    const src = getWeaponGeometry(key.slice(7));
    if (!src) return null;
    geo = src.clone();
    geo.center();
    geo.computeBoundingBox();
    const len = geo.boundingBox.max.z - geo.boundingBox.min.z;
    if (len > 1.25) geo.scale(1.25 / len, 1.25 / len, 1.25 / len);   // long guns (sniper) keep a rifle-sized pickup
    geo.rotateZ(0.35);            // presented at a slight angle so the silhouette reads from every side
  } else {
    const build = BUILDERS[key];
    if (!build) return null;
    const parts = build();
    geo = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
  }
  geo.computeBoundingSphere();
  geo.name = `pickup:${key}`;
  geometries[key] = geo;
  return geo;
}

export function getPickupMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15 });
  material.name = 'pickup';
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n  totalEmissiveRadiance += vColor.rgb * 0.34;\n#endif',
    );
  };
  material.customProgramCacheKey = () => 'lodos-pickup';
  return material;
}

/** Ground disc (uv: left half of the texture) + two crossed vertical quads forming a soft light column (right half). Unit size. */
export function getGlowGeometry() {
  if (glowGeometry) return glowGeometry;
  const pos = [], uv = [], idx = [];
  const quad = (a, b, c, d, u0, u1) => {
    const o = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  quad([-1, 0, 1], [1, 0, 1], [1, 0, -1], [-1, 0, -1], 0, 0.5);                       // disc, radius 1
  const w = 0.42, h = 2.4;
  quad([-w, 0, 0], [w, 0, 0], [w, h, 0], [-w, h, 0], 0.5, 1);                         // column, plane XY
  quad([0, 0, -w], [0, 0, w], [0, h, w], [0, h, -w], 0.5, 1);                         // column, plane ZY
  glowGeometry = new THREE.BufferGeometry();
  glowGeometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  glowGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  glowGeometry.setIndex(idx);
  glowGeometry.computeBoundingSphere();
  return glowGeometry;
}

export function getGlowMaterial() {
  if (glowMaterial) return glowMaterial;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  // left: radial disc with a brighter rim so it reads as a marker, not a blob
  const rad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rad.addColorStop(0, 'rgba(255,255,255,0.55)');
  rad.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  rad.addColorStop(0.72, 'rgba(255,255,255,0.34)');
  rad.addColorStop(0.8, 'rgba(255,255,255,0.12)');
  rad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rad; g.fillRect(0, 0, 64, 64);
  // right: light column — bright core fading sideways and upwards (canvas y = 0 is the top of the column)
  const img = g.getImageData(64, 0, 64, 64);
  for (let y = 0; y < 64; y++) {
    const up = 1 - y / 63;                         // 0 at the ground, 1 at the top
    const vertical = Math.pow(1 - up, 1.7);
    for (let x = 0; x < 64; x++) {
      const side = 1 - Math.abs(x - 31.5) / 31.5;
      const a = Math.pow(Math.max(0, side), 2.2) * vertical * 0.5;
      const i = (y * 64 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 64, 0);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  glowTexture.generateMipmaps = false;
  glowTexture.minFilter = THREE.LinearFilter;
  glowMaterial = new THREE.MeshBasicMaterial({
    map: glowTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, fog: false, toneMapped: false,
  });
  glowMaterial.name = 'pickup-glow';
  return glowMaterial;
}

export function disposePickupModels() {
  for (const k of Object.keys(geometries)) { geometries[k].dispose(); delete geometries[k]; }
  if (material) { material.dispose(); material = null; }
  if (glowGeometry) { glowGeometry.dispose(); glowGeometry = null; }
  if (glowMaterial) { glowMaterial.dispose(); glowMaterial = null; }
  if (glowTexture) { glowTexture.dispose(); glowTexture = null; }
}
