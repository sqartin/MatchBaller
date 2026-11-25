// cullRaster — tiny CPU depth-only rasteriser + hierarchical max-depth (Hi-Z) pyramid for occlusion culling
// (used by core/culling.js). No three.js, no allocations after createCullRaster().
//
//   const R = createCullRaster(maxW, maxH)
//   R.begin(w, h, vp, near)        vp = 16-float column-major view-projection (three's Matrix4.elements); clears depth
//   R.box(cx, cz, hx, hz, cos, sin, y0, y1, camX, camY, camZ)
//                                  rasterise the camera-facing faces of an oriented box (yaw rotation: local X =
//                                  (cos, −sin), local Z = (sin, cos) — the layout's oriented-rect convention)
//   R.finish()                     build the Hi-Z pyramid (max depth per 2×2) — call once after the occluders
//   R.testBox(x0, y0, z0, x1, y1, z1, margin) → 0 visible · 1 occluded · 2 outside the screen (frustum)
//                                  conservative: occluded only when the box's NEAREST view depth is behind the
//                                  FARTHEST occluder depth over its (1-pixel expanded) screen rectangle + margin.
// Depth = view-space w (metres along the view axis). Empty pixels hold +Infinity.
// Pixel rows: 0 = top of the screen. Triangles are clipped against w = near (Sutherland–Hodgman, 1 plane).

export function createCullRaster(maxW = 192, maxH = 128) {
  const levels = [];
  { let w = maxW, h = maxH; for (;;) { levels.push({ w, h, d: new Float32Array(w * h) }); if (w === 1 && h === 1) break; w = Math.max(1, (w + 1) >> 1); h = Math.max(1, (h + 1) >> 1); } }
  const L = { w: 0, h: 0, n: 0, sizes: new Int32Array(levels.length * 2) };
  const vp = new Float32Array(16);
  let W = 0, H = 0, near = 0.3, nLevels = 0;
  const depth = levels[0].d;
  // projected corner scratch: x, y, z, w per corner (8 corners)
  const cx = new Float32Array(8), cy = new Float32Array(8), cz = new Float32Array(8), cw = new Float32Array(8);
  // clip polygon scratch (quad clipped by one plane → ≤ 5 vertices)
  const px = new Float32Array(8), py = new Float32Array(8), pw = new Float32Array(8);
  const qx = new Float32Array(8), qy = new Float32Array(8), qz = new Float32Array(8), qw = new Float32Array(8);
  const ids = new Int32Array(4);
  const stats = { tris: 0, pixels: 0 };

  function begin(w, h, m, n) {
    W = Math.min(w, maxW) | 0; H = Math.min(h, maxH) | 0; near = n;
    for (let i = 0; i < 16; i++) vp[i] = m[i];
    depth.fill(Infinity, 0, W * H);
    stats.tris = 0; stats.pixels = 0;
  }

  // world point → clip (x, y, w); returns w
  function project(i, x, y, z) {
    cx[i] = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    cy[i] = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    cw[i] = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    return cw[i];
  }

  // screen-space triangle with per-vertex 1/w; writes min depth
  function tri(x0, y0, i0, x1, y1, i1, x2, y2, i2) {
    let area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0 || !(area === area)) return;
    if (area < 0) { let t = x1; x1 = x2; x2 = t; t = y1; y1 = y2; y2 = t; t = i1; i1 = i2; i2 = t; area = -area; }
    let minX = Math.floor(Math.min(x0, x1, x2)), maxX = Math.ceil(Math.max(x0, x1, x2));
    let minY = Math.floor(Math.min(y0, y1, y2)), maxY = Math.ceil(Math.max(y0, y1, y2));
    if (minX < 0) minX = 0; if (minY < 0) minY = 0; if (maxX > W - 1) maxX = W - 1; if (maxY > H - 1) maxY = H - 1;
    if (minX > maxX || minY > maxY) return;
    stats.tris++;
    const inv = 1 / area;
    // edge functions e0 (v1→v2), e1 (v2→v0), e2 (v0→v1) evaluated at pixel centres
    const a0 = y1 - y2, b0 = x2 - x1, a1 = y2 - y0, b1 = x0 - x2, a2 = y0 - y1, b2 = x1 - x0;
    const sx = minX + 0.5, sy = minY + 0.5;
    let r0 = (sx - x1) * a0 + (sy - y1) * b0;
    let r1 = (sx - x2) * a1 + (sy - y2) * b1;
    let r2 = (sx - x0) * a2 + (sy - y0) * b2;
    for (let y = minY; y <= maxY; y++) {
      let e0 = r0, e1 = r1, e2 = r2, o = y * W + minX;
      for (let x = minX; x <= maxX; x++, o++) {
        if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
          const iw = (e0 * i0 + e1 * i1 + e2 * i2) * inv;
          const d = 1 / iw;
          if (d < depth[o]) depth[o] = d;
        }
        e0 += a0; e1 += a1; e2 += a2;
      }
      r0 += b0; r1 += b1; r2 += b2;
    }
    stats.pixels += (maxX - minX + 1) * (maxY - minY + 1);
  }

  // rasterise the quad of projected corners a, b, c, d (any winding), clipped at w = near
  function quad(a, b, c, d) {
    ids[0] = a; ids[1] = b; ids[2] = c; ids[3] = d;
    let n = 0;
    for (let k = 0; k < 4; k++) { const i = ids[k]; px[k] = cx[i]; py[k] = cy[i]; pw[k] = cw[i]; }
    // Sutherland–Hodgman against w >= near
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) & 3;
      const dk = pw[k] - near, dj = pw[j] - near;
      if (dk >= 0) { qx[n] = px[k]; qy[n] = py[k]; qw[n] = pw[k]; n++; }
      if ((dk >= 0) !== (dj >= 0)) {
        const t = dk / (dk - dj);
        qx[n] = px[k] + (px[j] - px[k]) * t; qy[n] = py[k] + (py[j] - py[k]) * t; qw[n] = pw[k] + (pw[j] - pw[k]) * t; n++;
      }
    }
    if (n < 3) return;
    for (let k = 0; k < n; k++) {
      const iw = 1 / qw[k];
      qz[k] = iw;                                         // reuse qz as 1/w
      qx[k] = (qx[k] * iw * 0.5 + 0.5) * W;
      qy[k] = (0.5 - qy[k] * iw * 0.5) * H;
    }
    for (let k = 1; k < n - 1; k++) tri(qx[0], qy[0], qz[0], qx[k], qy[k], qz[k], qx[k + 1], qy[k + 1], qz[k + 1]);
  }

  /** Oriented box occluder: only the faces that look at the camera are drawn (≤ 3 quads). */
  function box(x, z, hx, hz, c, s, y0, y1, camX, camY, camZ) {
    // local axes: X = (c, -s), Z = (s, c)
    const ax = c * hx, az = -s * hx, bx = s * hz, bz = c * hz;
    // corners 0..3 bottom (−−, +−, ++, −+ in local X/Z), 4..7 top
    project(0, x - ax - bx, y0, z - az - bz); project(1, x + ax - bx, y0, z + az - bz);
    project(2, x + ax + bx, y0, z + az + bz); project(3, x - ax + bx, y0, z - az + bz);
    project(4, x - ax - bx, y1, z - az - bz); project(5, x + ax - bx, y1, z + az - bz);
    project(6, x + ax + bx, y1, z + az + bz); project(7, x - ax + bx, y1, z - az + bz);
    const dx = camX - x, dz = camZ - z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (lx > hx) quad(1, 2, 6, 5); else if (lx < -hx) quad(0, 3, 7, 4);
    if (lz > hz) quad(3, 2, 6, 7); else if (lz < -hz) quad(0, 1, 5, 4);
    if (camY > y1) quad(4, 5, 6, 7);
  }

  function finish() {
    let w = W, h = H;
    levels[0].w = W; levels[0].h = H;
    nLevels = 1;
    for (let l = 1; l < levels.length; l++) {
      const src = levels[l - 1].d, sw = w, sh = h;
      const nw = Math.max(1, (w + 1) >> 1), nh = Math.max(1, (h + 1) >> 1), dst = levels[l].d;
      levels[l].w = nw; levels[l].h = nh;
      for (let y = 0; y < nh; y++) {
        const y0 = y * 2, y1 = Math.min(y0 + 1, sh - 1);
        for (let x = 0; x < nw; x++) {
          const x0 = x * 2, x1 = Math.min(x0 + 1, sw - 1);
          let m = src[y0 * sw + x0];
          const b = src[y0 * sw + x1], c = src[y1 * sw + x0], d = src[y1 * sw + x1];
          if (b > m) m = b; if (c > m) m = c; if (d > m) m = d;
          dst[y * nw + x] = m;
        }
      }
      w = nw; h = nh; nLevels++;
      if (nw === 1 && nh === 1) break;
    }
  }

  /** 0 visible, 1 occluded, 2 entirely off-screen. occlude=false → only the screen test. */
  function testBox(x0, y0, z0, x1, y1, z1, margin, occlude) {
    let minW = Infinity, sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
    let left = 0, right = 0, top = 0, bottom = 0, behind = 0;
    for (let i = 0; i < 8; i++) {
      const w = project(0, i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
      const x = cx[0], y = cy[0];
      if (x < -w) left++; if (x > w) right++; if (y < -w) bottom++; if (y > w) top++;
      if (w < near) { minW = 0; behind++; continue; }
      if (w < minW) minW = w;
      const iw = 1 / w, X = (x * iw * 0.5 + 0.5) * W, Y = (0.5 - y * iw * 0.5) * H;
      if (X < sx0) sx0 = X; if (X > sx1) sx1 = X; if (Y < sy0) sy0 = Y; if (Y > sy1) sy1 = Y;
    }
    if (left === 8 || right === 8 || top === 8 || bottom === 8 || behind === 8) return 2;
    if (!occlude || minW <= near || nLevels === 0) return 0;
    // 1-pixel conservative expansion
    let ix0 = Math.floor(sx0) - 1, iy0 = Math.floor(sy0) - 1, ix1 = Math.floor(sx1) + 1, iy1 = Math.floor(sy1) + 1;
    if (ix0 < 0) ix0 = 0; if (iy0 < 0) iy0 = 0; if (ix1 > W - 1) ix1 = W - 1; if (iy1 > H - 1) iy1 = H - 1;
    if (ix0 > ix1 || iy0 > iy1) return 2;
    const test = minW - margin;
    let l = 0;
    while (l < nLevels - 1 && (((ix1 >> l) - (ix0 >> l)) > 5 || ((iy1 >> l) - (iy0 >> l)) > 5)) l++;
    const lv = levels[l], lw = lv.w, d = lv.d;
    const xa = ix0 >> l, xb = ix1 >> l, ya = iy0 >> l, yb = iy1 >> l;
    for (let y = ya; y <= yb; y++) {
      const o = y * lw;
      for (let x = xa; x <= xb; x++) if (!(d[o + x] < test)) return 0;
    }
    return 1;
  }

  /** Copy of the depth buffer as 0..255 grey (debug view). */
  function debugImage(out) {
    for (let i = 0; i < W * H; i++) { const v = depth[i]; out[i] = v === Infinity ? 0 : Math.max(16, 255 - Math.min(239, v * 0.8)); }
    return out;
  }

  return { begin, box, finish, testBox, debugImage, stats, get width() { return W; }, get height() { return H; } };
}
