// Wheel generator for the procedural vehicles (entities/vehicleModels.js).
//   buildWheel(b, def, wheelStyle)       full wheel (types: cap, steel, truck, five, multi, twin, ysplit, lock = centre-lock
//                                        hub with ws.nut colour) (tyre with rounded shoulders, rim barrel, spoke pattern by style,
//                                        brake disc, hub) into a detail-layout GeoBuilder; axis = X, outer face = +X.
//   buildWheelSimple(b, def, wheelStyle) LOD1 wheel (a dozen triangles), honours the builder transform.
// Build-time only.
import { lin } from './vehicleModelGeo.js';
import { MAT, setMat } from './vehicleModelBody.js';

const TAU = Math.PI * 2;

/** Flat spoke between two polar points, with side walls of `depth` towards −X. */
function spoke(b, x0, x1, a0, r0, w0, a1, r1, w1, depth) {
  const p = (x, a, r, w) => {
    // point at radius r, offset w perpendicular to the radial direction
    const c = Math.cos(a), s = Math.sin(a);
    return [x, r * c - w * s, r * s + w * c];
  };
  const A = p(x0, a0, r0, -w0), B = p(x0, a0, r0, w0), C = p(x1, a1, r1, w1), D = p(x1, a1, r1, -w1);
  b.quadFlat(A[0], A[1], A[2], D[0], D[1], D[2], C[0], C[1], C[2], B[0], B[1], B[2]);
  if (depth > 0) {
    b.quadFlat(B[0], B[1], B[2], C[0], C[1], C[2], C[0] - depth, C[1], C[2], B[0] - depth, B[1], B[2]);
    b.quadFlat(A[0] - depth, A[1], A[2], D[0] - depth, D[1], D[2], D[0], D[1], D[2], A[0], A[1], A[2]);
  }
}

export function buildWheel(b, def, ws) {
  const r = def.wheelRadius, w = def.wheelWidth, hw = w / 2;
  const rr = r * ws.rim;                           // rim (bead seat) radius
  const side = r - rr;
  const seg = 18;
  const rimC = [lin(ws.color), 0.92, 0.3];
  const dark = ws.color < 0x404040;
  // --- tyre: sidewall bulge, rounded shoulders, flat tread
  setMat(b, MAT.rubber);
  b.lathe([
    [hw * 0.9, rr], [hw, rr + side * 0.42], [hw * 0.93, r - side * 0.2], [hw * 0.74, r - 0.004],
    [-hw * 0.74, r - 0.004], [-hw * 0.95, r - side * 0.3], [-hw * 0.9, rr],
  ], seg);
  // inner side: plain dark disc closes the wheel
  setMat(b, MAT.liner);
  b.discX(-hw * 0.9, rr, 10, -1);
  // --- rim lip + barrel
  const face = hw * 0.9 - 0.012 - ws.dish * w * 0.42;   // spoke plane
  setMat(b, rimC);
  b.lathe([[hw * 0.9, rr, 'out'], [hw * 0.9 + 0.006, rr - 0.012], [hw * 0.9 - 0.008, rr - 0.024, 'in'], [hw * 0.9 - 0.008, rr - 0.024, 'out'], [face - 0.05, rr - 0.03]], seg, { flip: true });
  // --- brake disc + dark backing
  const back = face - 0.05;
  setMat(b, MAT.liner); b.discX(back, rr - 0.028, 10, 1);
  if (ws.type !== 'cap' && ws.type !== 'steel' && ws.type !== 'truck') { setMat(b, MAT.steel); b.discX(back + 0.012, rr * 0.8, 14, 1, 0, 0, rr * 0.3); }
  const rOut = rr - 0.026, rHub = rr * 0.24, n = ws.spokes;
  setMat(b, rimC);
  switch (ws.type) {
    case 'cap':                                    // full wheel cover with slots
    case 'steel': {                                // steel wheel with a small chrome centre cap
      b.lathe([[face - 0.012, rOut], [face + 0.008, rOut * 0.8], [face + 0.004, rOut * 0.42], [face + 0.022, rHub]], seg, { flip: true });
      setMat(b, ws.type === 'steel' ? MAT.chrome : rimC);
      b.lathe([[face + 0.022, rHub, 'out'], [face + 0.04, rHub * 0.7], [face + 0.044, 0.001]], 10, { flip: true });
      setMat(b, MAT.liner);
      for (let i = 0; i < n; i++) { const a = (i / n) * TAU; spoke(b, face + 0.012, face + 0.003, a, rOut * 0.6, rOut * 0.07, a, rOut * 0.82, rOut * 0.1, 0); }
      break;
    }
    case 'truck': {                                // deep-dish commercial wheel with a lug ring
      b.lathe([[face + 0.05, rOut], [face - 0.03, rOut * 0.66], [face - 0.02, rOut * 0.5], [face + 0.035, rOut * 0.42], [face + 0.045, rHub]], seg, { flip: true });
      setMat(b, MAT.steel);
      b.lathe([[face + 0.045, rHub, 'out'], [face + 0.1, rHub * 0.8], [face + 0.11, 0.001]], 10, { flip: true });
      setMat(b, MAT.liner);
      for (let i = 0; i < n; i++) { const a = (i / n) * TAU; spoke(b, face - 0.008, face - 0.019, a, rOut * 0.53, rOut * 0.05, a, rOut * 0.62, rOut * 0.05, 0); }
      break;
    }
    default: {
      const depth = 0.03;
      const hubX = face - ws.dish * 0.02;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        if (ws.type === 'five') spoke(b, hubX, face, a, rHub * 0.8, rOut * 0.2, a, rOut, rOut * 0.13, depth);
        else if (ws.type === 'multi') spoke(b, hubX, face, a, rHub * 0.8, rOut * 0.07, a, rOut, rOut * 0.05, depth);
        else if (ws.type === 'twin') {
          const d = 0.16;
          spoke(b, hubX, face, a - d * 0.5, rHub * 0.85, rOut * 0.055, a - d, rOut, rOut * 0.045, depth);
          spoke(b, hubX, face, a + d * 0.5, rHub * 0.85, rOut * 0.055, a + d, rOut, rOut * 0.045, depth);
        } else if (ws.type === 'lock') {           // slim straight spokes to a big centre-lock hub
          spoke(b, hubX, face, a, rHub * 1.0, rOut * 0.06, a, rOut, rOut * 0.042, depth);
        } else {                                   // ysplit
          const rm = rOut * 0.56, d = 0.3;
          spoke(b, hubX, face - 0.004, a, rHub * 0.8, rOut * 0.11, a, rm, rOut * 0.085, depth);
          spoke(b, face - 0.004, face, a - 0.05, rm - 0.01, rOut * 0.05, a - d, rOut, rOut * 0.04, depth);
          spoke(b, face - 0.004, face, a + 0.05, rm - 0.01, rOut * 0.05, a + d, rOut, rOut * 0.04, depth);
        }
      }
      // hub + centre cap
      b.lathe([[hubX - depth, rHub * 1.25], [hubX + 0.004, rHub * 1.1, 'in'], [hubX + 0.004, rHub * 1.1, 'out'], [hubX + 0.008, 0.001]], 10, { flip: true });
      if (ws.type === 'lock') {
        // centre-lock nut: coloured cone with a bright hex cap
        setMat(b, [lin(ws.nut || 0xc8202a), 0.6, 0.3]);
        b.lathe([[hubX + 0.006, rHub * 0.9, 'out'], [hubX + 0.03, rHub * 0.7], [hubX + 0.034, rHub * 0.5]], 12, { flip: true });
        setMat(b, MAT.chrome);
        b.discX(hubX + 0.035, rHub * 0.5, 6, 1);
      } else {
        setMat(b, dark ? MAT.chrome : MAT.gloss);
        b.discX(hubX + 0.011, rHub * 0.55, 8, 1);
      }
    }
  }
}

/** LOD1 wheel: tyre drum + rim-coloured disc. Local axis = X, outer face towards `dir` (±1). */
export function buildWheelSimple(b, def, ws, cx, cy, cz, dir) {
  const r = def.wheelRadius, hw = def.wheelWidth / 2;
  setMat(b, MAT.rubber);
  b.cyl(cx - dir * hw, cy, cz, cx + dir * hw, cy, cz, r, r, 8, false, true);
  setMat(b, [lin(ws.color), 0.8, 0.4]);
  b.discX(cx + dir * (hw + 0.004), r * ws.rim, 8, dir, cy, cz);
}
