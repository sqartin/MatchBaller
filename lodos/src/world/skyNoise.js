// Procedural, tileable noise textures shared by the sky dome (clouds) and the ocean (waves, foam).
// Generated once on the CPU from the world seed: no assets, deterministic, precision-safe on mobile GPUs
// (shaders only do texture fetches, never sin()-hashes on large numbers).
//
// API
//   createCloudNoise(size = 256) → THREE.DataTexture  RGBA8, repeat-wrapped, mip-mapped
//        R  Perlin fbm, 4 octaves from period 4      (cloud masses)
//        G  Perlin fbm, 4 octaves from period 8      (wispy detail / cirrus)
//        B  inverted Worley fbm from period 6        (billows)
//        A  Perlin, 2 octaves from period 2          (large scale coverage variation)
//   createWaveNoise(size = 128)  → THREE.DataTexture  RGBA8, repeat-wrapped, mip-mapped
//        RG wave slope d/dx, d/dz (0.5 = flat)   B  wave height   A  foam pattern
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { WORLD_SEED } from '../core/config.js';

const TAU = Math.PI * 2;

function gradTable(period, rng) {
  const g = new Float32Array(period * period * 2);
  for (let i = 0; i < period * period; i++) {
    const a = rng.next() * TAU;
    g[i * 2] = Math.cos(a); g[i * 2 + 1] = Math.sin(a);
  }
  return g;
}

function pointTable(period, rng) {
  const p = new Float32Array(period * period * 2);
  for (let i = 0; i < p.length; i++) p[i] = rng.next();
  return p;
}

/** Tileable gradient noise, roughly [-0.7, 0.7]. x, y in lattice units; repeats every `period`. */
function perlin(x, y, period, g) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const i00 = (y0 * period + x0) * 2, i10 = (y0 * period + x1) * 2;
  const i01 = (y1 * period + x0) * 2, i11 = (y1 * period + x1) * 2;
  const d00 = g[i00] * xf + g[i00 + 1] * yf;
  const d10 = g[i10] * (xf - 1) + g[i10 + 1] * yf;
  const d01 = g[i01] * xf + g[i01 + 1] * (yf - 1);
  const d11 = g[i11] * (xf - 1) + g[i11 + 1] * (yf - 1);
  const a = d00 + (d10 - d00) * u, b = d01 + (d11 - d01) * u;
  return a + (b - a) * v;
}

/** Tileable cellular noise: distance to the nearest feature point, 0..~1. */
function worley(x, y, period, pts) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  let best = 9;
  for (let oy = -1; oy <= 1; oy++) {
    const cy = (((yi + oy) % period) + period) % period;
    for (let ox = -1; ox <= 1; ox++) {
      const cx = (((xi + ox) % period) + period) % period;
      const i = (cy * period + cx) * 2;
      const dx = ox + pts[i] - xf, dy = oy + pts[i + 1] - yf;
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

/** Fill `out` with fbm over a size×size tile and normalise it to 0..1. */
function fillFbm(out, size, octaves, sampler) {
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let amp = 1, sum = 0;
      for (let o = 0; o < octaves.length; o++) {
        const oc = octaves[o];
        sum += sampler(x / size * oc.period, y / size * oc.period, oc.period, oc.table) * amp;
        amp *= 0.5;
      }
      out[y * size + x] = sum;
      if (sum < min) min = sum;
      if (sum > max) max = sum;
    }
  }
  const k = 1 / Math.max(1e-6, max - min);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) * k;
  return out;
}

function makeTexture(data, size) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCloudNoise(size = 256) {
  const rng = new RNG(WORLD_SEED ^ 0x51c0ffee);
  const n = size * size;
  const octs = (periods, make) => periods.map((period) => ({ period, table: make(period, rng) }));
  const r = fillFbm(new Float32Array(n), size, octs([4, 8, 16, 32], gradTable), perlin);
  const g = fillFbm(new Float32Array(n), size, octs([8, 16, 32, 64], gradTable), perlin);
  const b = fillFbm(new Float32Array(n), size, octs([6, 12, 24], pointTable), worley);
  const a = fillFbm(new Float32Array(n), size, octs([2, 4], gradTable), perlin);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = Math.round(r[i] * 255);
    data[i * 4 + 1] = Math.round(g[i] * 255);
    data[i * 4 + 2] = Math.round((1 - b[i]) * 255);
    data[i * 4 + 3] = Math.round(a[i] * 255);
  }
  const tex = makeTexture(data, size);
  tex.name = 'sky-cloud-noise';
  return tex;
}

export function createWaveNoise(size = 128) {
  const rng = new RNG(WORLD_SEED ^ 0x0cea11);
  const n = size * size;
  const octs = (periods, make) => periods.map((period) => ({ period, table: make(period, rng) }));
  // sharpened crests: blend smooth fbm with a ridged variant
  const smooth = fillFbm(new Float32Array(n), size, octs([3, 6, 12, 24], gradTable), perlin);
  const ridgeOct = octs([4, 8, 16], gradTable);
  const ridged = fillFbm(new Float32Array(n), size, ridgeOct, (x, y, p, t) => 0.35 - Math.abs(perlin(x, y, p, t)));
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = smooth[i] * 0.6 + ridged[i] * 0.4;
  const cells = fillFbm(new Float32Array(n), size, octs([7, 14], pointTable), worley);
  const fine = fillFbm(new Float32Array(n), size, octs([16, 32], gradTable), perlin);
  const data = new Uint8Array(n * 4);
  const slopeScale = size / 14;   // keeps slopes inside the 8-bit range without clipping
  const at = (x, y) => h[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const sx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * slopeScale;
      const sy = (at(x, y + 1) - at(x, y - 1)) * 0.5 * slopeScale;
      data[i * 4] = Math.round(THREE.MathUtils.clamp(0.5 + sx * 0.5, 0, 1) * 255);
      data[i * 4 + 1] = Math.round(THREE.MathUtils.clamp(0.5 + sy * 0.5, 0, 1) * 255);
      data[i * 4 + 2] = Math.round(h[i] * 255);
      // foam: bright along cell borders, broken up by fine noise
      const foam = THREE.MathUtils.clamp(cells[i] * 1.15 * (0.55 + fine[i] * 0.9), 0, 1);
      data[i * 4 + 3] = Math.round(foam * 255);
    }
  }
  const tex = makeTexture(data, size);
  tex.name = 'sky-wave-noise';
  return tex;
}
