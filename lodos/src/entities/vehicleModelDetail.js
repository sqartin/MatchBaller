// Detail pass for the procedural vehicles (entities/vehicleModels.js): everything that is not the lofted shell.
//   buildDetails(shape, sinks, lod) → { anchors }
// Reads the feature lists of the style (vehicleModelStyles.js) and drapes them over the analytic body surface:
// bumpers, grilles, intakes, lamp clusters (per-vertex light ids, see LIGHT), plates, seams, handles, mirrors, skirts,
// spoilers, scoops, stripes, roof rails, the interior (tub, dashboard, seats, steering wheel), exhausts, the taxi sign
// and checker band, the police light bar and lettering, and the truck chassis + cargo box with its livery.
// lod 1 emits only what reads from a distance (lamps, grille, liveries, roof equipment, cargo box).
// Build-time only.
import { plerp, lerp, lin } from './vehicleModelGeo.js';
import { MAT, setMat, patchEnd, patchSide, patchTop, patchTopFn, seamSide } from './vehicleModelBody.js';
import { ATLAS, PLATE } from './vehicleModelAtlas.js';
import { LIGHT } from './vehicleModelMaterials.js';

const RAD = Math.PI / 180;
const V3 = (x, y, z) => ({ x, y, z });

// lamp / livery vertex materials: [linear rgb, metalness, roughness]
const LAMP = [lin(0x15181c), 0.9, 0.14];
const LENS = [[0.86, 0.9, 0.95], 0.1, 0.1];
const LENS_DIM = [[0.5, 0.52, 0.55], 0.5, 0.12];
const RED = [[0.5, 0.006, 0.004], 0.1, 0.16];
const REDDARK = [[0.2, 0.008, 0.008], 0.2, 0.14];
const AMBER = [[0.95, 0.36, 0.02], 0.1, 0.16];
const TEX = [[1, 1, 1], 0.35, 0.4];
const DECAL = [[1, 1, 1], 0, 0.45];
const SATIN = [lin(0x0b0b0c), 0.2, 0.42];
const DASH = [lin(0x1c1d20), 0, 0.85];
const BOXWHITE = [lin(0xeeede6), 0, 0.5];
const BOXRED = [lin(0xb3121a), 0, 0.45];
const ALU = [lin(0xa9adb2), 0.85, 0.38];
const SIREN_R = [[1, 0.03, 0.02], 0, 0.15];
const SIREN_B = [[0.03, 0.14, 1], 0, 0.15];
const SIGN = [[1, 0.82, 0.12], 0, 0.4];

const PLATE_UV = { u0: PLATE.flag, u1: PLATE.flag + PLATE.w, v0: 0, v1: PLATE.h };

/** Flat quad with texture coordinates: corners a b c d CCW from the front, uv rect mapped a = (u0, v0) … c = (u1, v1). */
function quadUV(b, p, r) {
  const ax = p[1][0] - p[0][0], ay = p[1][1] - p[0][1], az = p[1][2] - p[0][2];
  const bx = p[3][0] - p[0][0], by = p[3][1] - p[0][1], bz = p[3][2] - p[0][2];
  let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const uv = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
  const id = [];
  for (let i = 0; i < 4; i++) { b.setUV(uv[i][0], uv[i][1]); id.push(b.vert(p[i][0], p[i][1], p[i][2], nx, ny, nz)); }
  b.quad(id[0], id[1], id[2], id[3]);
}

export function buildDetails(sh, sinks, lod) {
  const { st, def, F, R, hwFull } = sh;
  const b = sinks.det;
  const far = lod === 1;
  const K = far ? 2.6 : 1;                               // offset scale (z-fight margin at distance)
  const O1 = 0.008 * K, O2 = 0.012 * K, O3 = 0.016 * K, O4 = 0.02 * K;
  const anchors = { headlights: [], taillights: [], exhaust: [], engine: null, siren: null };
  const pt = { x: 0, y: 0, z: 0, zs: 0 }, ro = { xE: 0, yE: 0, top: 0, xG: 0 };
  const paintMat = () => setMat(b, MAT.paint, 0, 1);
  const beltX = (z) => Math.max(0.3, sh.surfX(z, sh.beltF(z) - 0.03));

  // ---------------------------------------------------------------------------------------------- nose / tail
  function ends(end, list, bumper) {
    const yMin = sh.bottomF(end > 0 ? F : R) + 0.014;
    const cy = (f) => (typeof f === 'function' ? (t) => Math.max(yMin, f(t)) : Math.max(yMin, f));
    const pivot = end > 0 ? st.nose.pivot : st.tail.pivot;
    const indId = (side) => (side > 0 ? LIGHT.indL : LIGHT.indR);
    // patches follow the curved corners closely: ~4.5° / 9 cm facets (coarser at LOD1)
    const P = (side, a0, a1, y0, y1, o) => {
      const span = side === 0 ? a1 * 2 : a1 - a0;
      const ya = typeof y0 === 'function' ? y0(0.5) : y0, yb = typeof y1 === 'function' ? y1(0.5) : y1;
      if (!o.nu) o.nu = far ? Math.max(1, Math.ceil(span / 16)) : Math.min(36, Math.max(1, Math.ceil(span / 4.5)));
      if (!o.nv) o.nv = far ? 1 : Math.min(5, Math.max(1, Math.ceil(Math.abs(yb - ya) / 0.09)));
      return patchEnd(sh, b, end, side, a0, a1, cy(y0), cy(y1), o);
    };
    // sub-rectangle (t0..t1 across, v0..v1 up) of a lamp quad f = { a0, a1, y: [y0in, y0out, y1out, y1in] }
    const sub = (f, side, t0, t1, v0, v1, o) => {
      const yy = (tt, v) => lerp(lerp(f.y[0], f.y[1], tt), lerp(f.y[3], f.y[2], tt), v);
      P(side, lerp(f.a0, f.a1, t0), lerp(f.a0, f.a1, t1), (t) => yy(lerp(t0, t1, t), v0), (t) => yy(lerp(t0, t1, t), v1), o);
    };
    const anchor = (arr, a, y) => {
      for (const side of [1, -1]) { sh.endPoint(end, side * a * RAD, y, pt); arr.push(V3(pt.x, pt.y, pt.z + end * 0.02)); }
    };

    if (bumper) {
      const topF = Array.isArray(bumper.top) ? plerp(bumper.top) : () => bumper.top;
      if (!bumper.paint) {
        setMat(b, bumper.chrome ? MAT.chrome : bumper.gloss ? MAT.gloss : MAT.plastic);
        P(0, 0, 80, yMin, (t) => topF(t * 80), { offset: O1 });
        if (bumper.skid && !far) { setMat(b, ALU); P(0, 0, 26, yMin, yMin + 0.1, { offset: O2 }); }
      } else if (!far) {
        if (bumper.chin > 0) { setMat(b, MAT.plastic); P(0, 0, 78, yMin, yMin + bumper.chin + 0.02, { offset: O1 }); }
        setMat(b, MAT.seam);
        P(0, 0, 74, (t) => topF(t * 74) - 0.004, (t) => topF(t * 74) + 0.004, { offset: 0.005, nv: 1 });
      }
      if (bumper.stepBumper && !far) { setMat(b, MAT.plastic); b.box(0, topF(0) + 0.012, R - 0.03, hwFull * 1.3, 0.025, 0.14); }
    }

    for (const f of list) {
      const sides = f.center ? [0] : [1, -1];
      switch (f.kind) {
        case 'grille': {
          if (!far && f.frame) { setMat(b, f.frame === 'chrome' ? MAT.chrome : MAT.gloss); P(0, 0, f.a + 2.2, f.y0 - 0.014, f.y1 + 0.014, { offset: O1 }); }
          setMat(b, TEX);
          P(0, 0, f.a, f.y0, f.y1, { offset: O2, uv: ATLAS[f.tex] || ATLAS.mesh });
          if (!far && f.bars) {
            setMat(b, MAT.chrome);
            for (let i = 1; i <= f.bars; i++) { const y = lerp(f.y0, f.y1, i / (f.bars + 1)); P(0, 0, f.a - 0.5, y - 0.013, y + 0.013, { offset: O3 }); }
          }
          break;
        }
        case 'intake': case 'panel': case 'diffuser': {
          const a0 = f.center ? 0 : f.a0, a1 = f.center ? f.a : f.a1;
          if (far && f.kind !== 'panel') break;
          for (const side of sides) {
            if (f.frame || f.kind === 'diffuser') { setMat(b, f.kind === 'diffuser' ? MAT.plastic : MAT.gloss); P(side, Math.max(0, a0 - 1.5), a1 + 1.5, f.y0 - 0.012, f.y1 + 0.012, { offset: O1 + 0.001 }); }
            if (f.kind === 'diffuser') continue;
            if (f.tex) { setMat(b, TEX); P(side, a0, a1, f.y0, f.y1, { offset: O2, uv: ATLAS[f.tex] }); } else { setMat(b, MAT.gloss); P(side, a0, a1, f.y0, f.y1, { offset: O2 }); }
          }
          if (f.kind === 'diffuser' && f.fins) {
            setMat(b, MAT.plastic);
            for (let i = 0; i < f.fins; i++) {
              const a = lerp(-f.a, f.a, (i + 0.5) / f.fins) * 0.8;
              sh.endPoint(end, a * RAD, Math.max(yMin, f.y0) + 0.02, pt);
              b.box(pt.x, (yMin + f.y1) / 2 - 0.02, pt.z + end * 0.01, 0.014, f.y1 - yMin - 0.04, 0.09);
            }
          }
          break;
        }
        case 'head': {
          anchor(anchors.headlights, (f.a0 + f.a1) / 2, (f.y[0] + f.y[1] + f.y[2] + f.y[3]) / 4);
          for (const side of [1, -1]) {
            if (far) { setMat(b, LENS, LIGHT.head); sub(f, side, 0, 1, 0, 1, { offset: O2 }); continue; }
            setMat(b, LAMP); sub(f, side, 0, 1, 0, 1, { offset: O1 });
            const d = f.drl;
            const v0 = d === 'under' || d === 'frame' ? 0.3 : 0.12, v1 = d === 'top' || d === 'edge' || d === 'frame' ? 0.72 : 0.88;
            setMat(b, LENS, LIGHT.head); sub(f, side, 0.1, 0.66, v0, v1, { offset: O2 });
            setMat(b, AMBER, indId(side)); sub(f, side, 0.72, 0.95, v0, v1, { offset: O2 });
            setMat(b, LENS, LIGHT.drl);
            if (d === 'under' || d === 'frame') sub(f, side, 0.05, 0.95, 0.07, 0.21, { offset: O2 });
            if (d === 'top' || d === 'edge' || d === 'frame') sub(f, side, 0.05, 0.95, 0.8, 0.93, { offset: O2 });
          }
          break;
        }
        case 'round': {
          // classic twin round lamps (inner = main beam, outer = main + DRL ring)
          // single lamp per side (f.a = [a]) with f.ring: projector lens inside a DRL ring (rear-engine coupes)
          anchor(anchors.headlights, f.a.reduce((x, y) => x + y, 0) / f.a.length, f.y);
          for (const side of [1, -1]) for (let k = 0; k < f.a.length; k++) {
            const disc = (r0, r1, off, seg) => b.patch(seg, 1, (u, v, out) => {
              const th = u * Math.PI * 2, rr = lerp(r0, r1, v);
              sh.endPoint(end, side * (f.a[k] * RAD + (rr * Math.cos(th)) / pivot), f.y + rr * Math.sin(th), pt);
              out.x = pt.x; out.y = pt.y; out.z = pt.z;
            }, { offset: off, flip: side > 0 });
            if (f.ring) {
              if (!far) { setMat(b, LAMP); disc(f.r * 0.9, f.r * 1.12, O3, 14); }
              setMat(b, LENS, LIGHT.drl); disc(f.r * 0.74, f.r * 0.9, O4, far ? 6 : 14);
              if (!far) { setMat(b, LAMP); disc(f.r * 0.5, f.r * 0.74, O4, 12); }
              setMat(b, LENS, LIGHT.head); disc(0.001, f.r * 0.5, O4, far ? 6 : 10);
              continue;
            }
            if (!far) { setMat(b, MAT.chrome); disc(f.r * 0.82, f.r * 1.14, O3, 12); }
            setMat(b, LENS, k === 0 ? LIGHT.head : LIGHT.drl); disc(0.001, f.r * 0.86, O4, far ? 6 : 10);
          }
          if (!far && !f.ring) for (const side of [1, -1]) { setMat(b, AMBER, indId(side)); { const al = f.a[f.a.length - 1]; P(side, al + 9, al + 15, f.y - 0.05, f.y + 0.05, { offset: O3 }); } }
          break;
        }
        case 'fog': {
          if (far) break;
          for (const side of [1, -1]) {
            setMat(b, LAMP); P(side, f.a0 - 1, f.a1 + 1, f.y0 - 0.01, f.y1 + 0.01, { offset: O2 + 0.002 });
            if (f.amber) setMat(b, AMBER, indId(side)); else setMat(b, LENS_DIM, LIGHT.drl);
            P(side, f.a0 + 1, f.a1 - 1, f.y0 + 0.012, f.y1 - 0.012, { offset: O3 + 0.002 });
          }
          break;
        }
        case 'plate': {
          if (far) break;
          const w = f.small ? 0.36 : 0.5, h = f.small ? 0.09 : 0.112;
          const a = Math.atan2(w / 2, pivot) / RAD;
          setMat(b, DECAL);
          P(0, 0, a, f.y - h / 2, f.y + h / 2, { offset: O3 + 0.002, nu: 3, nv: 1, uv: PLATE_UV });
          break;
        }
        case 'tail': {
          anchor(anchors.taillights, (f.a0 + f.a1) / 2, (f.y[0] + f.y[1] + f.y[2] + f.y[3]) / 4);
          for (const side of [1, -1]) {
            setMat(b, RED, LIGHT.tail); sub(f, side, 0, 1, 0, 1, { offset: far ? O2 : O1 });
            if (far) continue;
            if (f.vertical) {
              setMat(b, RED, LIGHT.brake); sub(f, side, 0.15, 0.85, 0.56, 0.94, { offset: O2 });
              setMat(b, AMBER, indId(side)); sub(f, side, 0.15, 0.85, 0.3, 0.5, { offset: O2 });
              setMat(b, LENS, LIGHT.reverse); sub(f, side, 0.15, 0.85, 0.07, 0.24, { offset: O2 });
            } else {
              setMat(b, RED, LIGHT.brake); sub(f, side, 0.3, 0.74, 0.3, 0.72, { offset: O2 });
              setMat(b, AMBER, indId(side)); sub(f, side, 0.8, 0.96, 0.2, 0.8, { offset: O2 });
              setMat(b, LENS, LIGHT.reverse); sub(f, side, 0.04, 0.24, 0.2, 0.62, { offset: O2 });
            }
          }
          break;
        }
        case 'tail3': {
          anchor(anchors.taillights, (f.a0 + f.a1) / 2, (f.y0 + f.y1) / 2);
          for (const side of [1, -1]) for (let k = 0; k < 3; k++) {
            const a0 = lerp(f.a0, f.a1, k / 3 + 0.03), a1 = lerp(f.a0, f.a1, (k + 1) / 3 - 0.03);
            if (!far) { setMat(b, MAT.chrome); P(side, a0 - 0.8, a1 + 0.8, f.y0 - 0.01, f.y1 + 0.01, { offset: O2 }); }
            if (k === 2) setMat(b, [[0.75, 0.1, 0.012], 0.1, 0.16], indId(side)); else setMat(b, RED, k === 0 ? LIGHT.brake : LIGHT.tail);
            P(side, a0, a1, f.y0, f.y1, { offset: O3 });
            if (k === 2 && !far) { setMat(b, RED, LIGHT.tail); P(side, a0, a1, f.y0, lerp(f.y0, f.y1, 0.45), { offset: O4 }); }
          }
          if (!far) for (const side of [1, -1]) { setMat(b, LENS, LIGHT.reverse); P(side, 6, 14, f.y0 + 0.01, f.y0 + 0.05, { offset: O3 }); }
          break;
        }
        case 'tailbar': {
          setMat(b, RED, LIGHT.tail);
          P(0, 0, f.a, f.y0, f.y1, { offset: O2 });
          if (f.tail) {
            anchor(anchors.taillights, f.a * 0.7, (f.y0 + f.y1) / 2);
            if (far) break;
            const d = (f.y1 - f.y0) * 0.5;
            setMat(b, RED, LIGHT.brake); P(0, 0, f.a * 0.45, f.y0 - d, f.y1 + d, { offset: O3 });
            for (const side of [1, -1]) {
              setMat(b, AMBER, indId(side)); P(side, f.a * 0.8, f.a, f.y0 - d, f.y1 + d, { offset: O3 });
              setMat(b, LENS, LIGHT.reverse); P(side, 9, 16, f.y0 - 0.075, f.y0 - 0.04, { offset: O3 });
            }
          }
          break;
        }
        case 'chrome': if (!far) { setMat(b, MAT.chrome); P(0, 0, f.a, f.y0, f.y1, { offset: O2 }); } break;
        case 'reflector': if (!far) for (const side of [1, -1]) { setMat(b, REDDARK); P(side, f.a0, f.a1, f.y0, f.y1, { offset: O2 }); } break;
        case 'tailgate': {
          if (far) break;
          paintMat();
          P(0, 0, f.a, f.y0, f.y1, { offset: 0.014, edge: 0.012 });
          setMat(b, MAT.plastic); P(0, 0, 5, f.y1 - 0.11, f.y1 - 0.07, { offset: 0.016 });
          break;
        }
        case 'doorseam': {
          if (far) break;
          setMat(b, MAT.seam); P(0, 0, 0.35, f.y0, f.y1, { offset: 0.006 });
          setMat(b, MAT.plastic);
          for (const side of [1, -1]) P(side, 3, 6, lerp(f.y0, f.y1, 0.42), lerp(f.y0, f.y1, 0.5), { offset: O2 });
          break;
        }
        default: break;
      }
    }
  }
  ends(1, st.front, st.bumperF);
  ends(-1, st.rear, st.bumperR);
  if (st.rearCapGlass) { setMat(b, MAT.glass); patchEnd(sh, b, -1, 0, 0, 31, 1.22, def.height - 0.24, { offset: O1, nu: far ? 2 : 8, nv: far ? 1 : 3 }); }

  // ---------------------------------------------------------------------------------------------- liveries / roof gear
  const ex = st.extras;
  if (ex.taxi) {
    const z = sh.upF(ex.taxi.z), y = sh.topY(ex.taxi.z, 0) - 0.005;
    setMat(b, SIGN, LIGHT.sign);
    b.taperBox(0, y + 0.075, z, 0.52, 0.15, 0.17, 0.86, 0.6);
    setMat(b, MAT.plastic); b.box(0, y + 0.012, z, 0.56, 0.024, 0.2, 8);
    setMat(b, DECAL, LIGHT.sign);
    for (const dz of [1, -1]) {
      const zz = z + dz * 0.071, s = dz * 0.2;
      quadUV(b, [[-s, y + 0.03, zz + dz * 0.012], [s, y + 0.03, zz + dz * 0.012], [s, y + 0.135, zz - dz * 0.012], [-s, y + 0.135, zz - dz * 0.012]], ATLAS.taxi);
    }
    // checker band under the shoulder line, front + rear door
    const zr = st.ra + sh.Ra + 0.06, zf = st.fa - sh.Ra - 0.06, zm = (zr + zf) / 2;
    setMat(b, DECAL);
    for (const side of [1, -1]) for (const [za, zb] of [[zr, zm], [zm, zf]]) {
      patchSide(sh, b, side, za, zb, (u) => sh.beltF(lerp(za, zb, u)) - 0.2, (u) => sh.beltF(lerp(za, zb, u)) - 0.1, { uv: ATLAS.checker, offset: O1, nu: far ? 2 : 5 });
    }
  }
  if (ex.police) {
    const z = sh.upF(ex.police.z), y = sh.topY(ex.police.z, 0) - 0.008, w = hwFull * 1.18;
    setMat(b, MAT.gloss); b.box(0, y + 0.02, z, w, 0.04, 0.26, 8);
    setMat(b, SIREN_B, LIGHT.sirenB); b.taperBox(-w * 0.27, y + 0.085, z, w * 0.42, 0.09, 0.22, 0.94, 0.7);
    setMat(b, SIREN_R, LIGHT.sirenR); b.taperBox(w * 0.27, y + 0.085, z, w * 0.42, 0.09, 0.22, 0.94, 0.7);
    setMat(b, LENS, LIGHT.drl); b.taperBox(0, y + 0.08, z, w * 0.1, 0.08, 0.2, 0.94, 0.7);
    anchors.siren = V3(0, y + 0.14, z);
    setMat(b, DECAL);
    const zc = st.cowl - 0.52;
    for (const side of [1, -1]) patchSide(sh, b, side, zc - 0.42, zc + 0.42, 0.5, 0.71, { uv: ATLAS[ex.police.uv || 'police'], offset: O1, nu: far ? 2 : 4 });
    if (!far && !ex.police.uv) patchTop(sh, b, -0.3, 0.3, st.header - 0.2, st.header - 0.5, { roof: true, uv: ATLAS.unit, offset: O1, nu: 2, nv: 2 });
    if (ex.pushbar && !far) {
      setMat(b, SATIN);
      const zb = F + 0.07, y0 = sh.bottomF(F) + 0.02, y1 = 0.74;
      for (const sx of [0.3, -0.3]) { b.cyl(sx, y0, zb, sx, y1, zb, 0.024, 0.024, 6); b.cyl(sx, y0 + 0.08, zb, sx * 1.2, y0 + 0.1, zb - 0.2, 0.02, 0.02, 5); }
      b.cyl(-0.42, y1, zb, 0.42, y1, zb, 0.024, 0.024, 6, true, true);
      b.cyl(-0.3, lerp(y0, y1, 0.5), zb, 0.3, lerp(y0, y1, 0.5), zb, 0.02, 0.02, 6);
    }
  }

  // ---------------------------------------------------------------------------------------------- upper body add-ons
  if (st.spoiler) {
    const sp = st.spoiler, W = sp.w * def.width;
    const y = sh.topY(sp.z, W * 0.42) - 0.012;
    if (sp.kind === 'wing' && sp.swan) {
      // swan-neck: the stalks rise behind the wing and hook over it, main plane + gurney-like upper flap, endplates
      setMat(b, MAT.gloss);
      const yw = y + sp.h, zs = sp.z + 0.02, xs = W * 0.21;
      for (const sx of [1, -1]) {
        b.taperBox(sx * xs, y + (sp.h + 0.05) / 2, zs + 0.04, 0.026, sp.h + 0.05, 0.13, 1, 0.55, 0, -0.05);
        b.box(sx * xs, yw + 0.045, zs - 0.035, 0.026, 0.03, 0.13);
      }
      b.taperBox(0, yw, sp.z - 0.04, W, 0.026, sp.chord, 1, 0.8, 0, -0.012, false);
      b.taperBox(0, yw + 0.04, sp.z - 0.04 - sp.chord * 0.42, W * 0.97, 0.018, sp.chord * 0.45, 1, 0.7, 0, -0.01, false);
      if (!far) for (const sx of [1, -1]) b.taperBox(sx * W / 2, yw + 0.015, sp.z - 0.07, 0.012, 0.11, sp.chord * 1.1, 1, 0.8, 0, -0.015, false);
    } else if (sp.kind === 'active') {
      // flush deck lid lip + struts; every vertex carries LIGHT.lift so the detail shader raises it with speed
      setMat(b, MAT.gloss, LIGHT.lift);
      for (const sx of [1, -1]) b.box(sx * W * 0.28, sh.topY(sp.z, W * 0.28) - 0.06, sp.z, 0.03, 0.11, 0.1);
      setMat(b, MAT.paint, LIGHT.lift, 1);
      patchTop(sh, b, -W / 2, W / 2, sp.z + sp.len / 2, sp.z - sp.len / 2, { offset: sp.h, edge: sp.h + 0.004, nu: 4, nv: far ? 2 : 4 });
      if (!far) { setMat(b, MAT.seam); patchTop(sh, b, -W / 2 - 0.01, W / 2 + 0.01, sp.z + sp.len / 2 + 0.01, sp.z - sp.len / 2 - 0.01, { offset: 0.003, nu: 4, nv: 2 }); }
    } else if (sp.kind === 'wing') {
      setMat(b, MAT.gloss);
      for (const sx of [1, -1]) b.taperBox(sx * W * 0.3, y + sp.h / 2, sp.z, 0.028, sp.h, 0.14, 1, 0.6, 0, -0.03);
      b.taperBox(0, y + sp.h + 0.012, sp.z - 0.03, W, 0.024, sp.chord, 1, 0.82, 0, -0.012, false);
      if (!far) for (const sx of [1, -1]) b.box(sx * W / 2, y + sp.h + 0.02, sp.z - 0.03, 0.014, 0.09, sp.chord * 1.05);
    } else {
      paintMat();
      b.taperBox(0, y + (sp.h + 0.02) / 2, sp.z, W, sp.h + 0.02, sp.len, 0.97, 0.3, 0, -sp.len * 0.32);
    }
  }
  if (st.roofSpoiler) {
    const zu = st.rearHeader - 0.01; sh.roofAt(zu, ro);
    paintMat();
    b.taperBox(0, ro.top - 0.014, zu - st.roofSpoiler.len / 2 + 0.04, ro.xE * 1.9, 0.03, st.roofSpoiler.len, 0.96, 0.9, 0, -0.01, false);
  }
  if (st.stripes) {
    const s = st.stripes, x0 = s.gap / 2, x1 = x0 + s.w;
    setMat(b, SATIN);
    for (const sx of [1, -1]) {
      const xa = sx > 0 ? x0 : -x1, xb = sx > 0 ? x1 : -x0;
      patchTop(sh, b, xa, xb, F - 0.1, st.cowl + 0.03, { offset: 0.004 * K, nu: 1, nv: far ? 3 : 8 });
      patchTop(sh, b, xa, xb, st.header - 0.03, st.rearHeader + 0.04, { roof: true, offset: 0.004 * K, nu: 1, nv: far ? 2 : 4 });
      patchTop(sh, b, xa, xb, st.rearBase - 0.03, R + 0.07, { offset: 0.004 * K, nu: 1, nv: far ? 2 : 4 });
    }
  }
  if (st.scoop) {
    const s = st.scoop;
    paintMat();
    patchTop(sh, b, -s.w, s.w, s.z + s.len / 2, s.z - s.len / 2, { offset: s.h, edge: s.h + 0.004, nu: 4, nv: far ? 3 : 6 });
  }
  if (far) {
    truckBody();
    return { anchors };
  }

  if (st.hoodVents) {
    // louvred vents in the hood / fender tops: dark mesh panels with a gloss frame, mirrored
    for (const v of st.hoodVents) for (const sx of [1, -1]) {
      const xa = sx > 0 ? v.x0 : -v.x1, xb = sx > 0 ? v.x1 : -v.x0;
      setMat(b, MAT.gloss);
      patchTop(sh, b, xa - 0.012, xb + 0.012, v.z0 + 0.012, v.z1 - 0.012, { offset: 0.004, nu: 2, nv: 3 });
      setMat(b, TEX);
      patchTop(sh, b, xa, xb, v.z0, v.z1, { offset: 0.007, nu: 2, nv: 3, uv: ATLAS.slats });
    }
  }
  if (st.splitter) {
    const yb = sh.bottomF(F) + 0.006;
    setMat(b, MAT.plastic);
    b.taperBox(0, yb, F - 0.1 + st.splitter.depth / 2, hwFull * 2 * st.splitter.w, 0.016, 0.2 + st.splitter.depth, 0.86, 1, 0, 0, false);
  }

  if (st.rails) {
    const r = st.rails;
    sh.roofAt((r.z0 + r.z1) / 2, ro);
    const x = ro.xE * 0.96, len = r.z1 - r.z0, zc = (r.z0 + r.z1) / 2;
    for (const sx of [1, -1]) {
      const y = sh.topY(sh.downF(zc), x) + r.h;
      setMat(b, ALU); b.box(sx * x, y, zc, 0.034, 0.026, len, 0);
      setMat(b, MAT.plastic);
      for (const zz of [r.z0 + 0.05, zc, r.z1 - 0.05]) b.taperBox(sx * x, y - r.h / 2 - 0.006, zz, 0.04, r.h, 0.12, 0.8, 0.6);
    }
  }
  if (st.chmsl) {
    const g = st.topGlass[1];
    const zt = g ? Math.max(g[0], g[1]) : R + 0.07;
    setMat(b, RED, LIGHT.brake);
    patchTop(sh, b, -0.13, 0.13, zt + 0.04, zt + 0.012, { roof: true, offset: 0.005, nu: 2, nv: 1 });
  }
  if (st.visor) {
    sh.roofAt(st.header, ro);
    setMat(b, MAT.gloss);
    b.taperBox(0, ro.top - 0.07, st.header + 0.16, hwFull * 1.86, 0.04, 0.3, 1, 0.75, 0, -0.03, false);
  }

  // ---------------------------------------------------------------------------------------------- sides
  for (const s of st.seams) {
    setMat(b, MAT.seam);
    if (s.side) { for (const side of [1, -1]) seamSide(sh, b, side, s.side, s.wide ? 0.016 : 0.007); continue; }
    if (s.top) {
      for (const sx of s.mirror ? [1, -1] : [1]) for (let i = 0; i < s.top.length - 1; i++) {
        const p = s.top[i], q = s.top[i + 1];
        patchTopFn(sh, b, (u, v, xz) => { xz[0] = sx * lerp(p[1], q[1], u) * hwFull; xz[1] = lerp(p[0], q[0], u) + (v - 0.5) * 0.008; }, 3, 1, { offset: 0.004, flip: sx > 0 });
      }
    }
  }
  if (st.handles) {
    for (const h of st.handles) for (const side of [1, -1]) {
      const x = Math.max(0, sh.surfX(h[0], h[1]));
      paintMat(); b.box(side * (x + 0.006), h[1], h[0], 0.022, 0.024, 0.14, side > 0 ? 2 : 1);
      setMat(b, MAT.seam); patchSide(sh, b, side, h[0] - 0.085, h[0] + 0.085, h[1] - 0.026, h[1] + 0.012, { offset: 0.004, nu: 1 });
    }
  }
  if (st.skirt && sh.arches.length === 2) {
    const k = st.skirt, zA = st.ra + sh.Ra + 0.03, zB = st.fa - sh.Ra - 0.03;
    const yb = (u) => sh.bottomF(lerp(zA, zB, u)) + 0.018;
    if (!k.paint) {
      setMat(b, k.gloss ? MAT.gloss : MAT.plastic);
      for (const side of [1, -1]) patchSide(sh, b, side, zA, zB, yb, (u) => yb(u) + k.h, { offset: 0.007, nu: 6 });
    }
    if (k.step) {
      setMat(b, MAT.plastic);
      const zc = (zA + zB) / 2, y = sh.bottomF(zc) + 0.03;
      for (const side of [1, -1]) b.box(side * (hwFull - 0.02), y, zc, 0.2, 0.04, zB - zA - 0.1, side > 0 ? 2 : 1);
    }
  }
  if (st.vents) {
    // fender vent: a forward-leaning blade with a bright strake
    for (const v of st.vents) for (const side of [1, -1]) {
      const hgt = v.y1 - v.y0;
      setMat(b, MAT.gloss);
      patchSide(sh, b, side, v.z1, v.z0, (u) => v.y0 + hgt * 0.3 * u, (u) => v.y1 - hgt * 0.25 * u, { offset: 0.006, nu: 2 });
      setMat(b, MAT.chrome);
      patchSide(sh, b, side, v.z1 + 0.02, v.z0 - 0.03, lerp(v.y0, v.y1, 0.46), lerp(v.y0, v.y1, 0.56), { offset: 0.01, nu: 1 });
    }
  }
  if (st.sideIntake) {
    // mid-engine scoop: tall at the rear, tapering to a point towards the door
    const v = st.sideIntake, ym = (v.y0 + v.y1) / 2, hh = (v.y1 - v.y0) / 2;
    for (const side of [1, -1]) {
      setMat(b, MAT.gloss);
      patchSide(sh, b, side, v.z1 - 0.02, v.z0 + 0.05, (u) => ym - (hh + 0.02) * (1 - u * 0.86), (u) => ym + (hh + 0.02) * (1 - u * 0.5), { offset: 0.006, nu: 4 });
      setMat(b, TEX);
      patchSide(sh, b, side, v.z1, v.z1 + (v.z0 - v.z1) * 0.55, (u) => ym - hh * (1 - u * 0.5), (u) => ym + hh * (1 - u * 0.3), { offset: 0.01, nu: 2, uv: ATLAS.mesh });
    }
  }
  if (st.steps) {
    setMat(b, MAT.plastic);
    for (const side of [1, -1]) for (const [y, zz] of [[0.52, F - 0.42], [0.82, F - 0.42]]) b.box(side * (hwFull - 0.07), y, zz, 0.16, 0.04, 0.4, side > 0 ? 2 : 1);
  }
  {
    const m = st.mirror, s = m.size, xs = beltX(m.z), arm = m.arm || 0.07 * s;
    for (const side of [1, -1]) {
      const xc = side * (xs + arm + 0.045 * s);
      setMat(b, MAT.plastic);
      b.box(side * (xs + arm / 2 - 0.01), m.y - (m.tall ? 0 : 0.035 * s), m.z, arm + 0.04, 0.022, 0.05, 0);
      if (m.tall) setMat(b, MAT.plastic); else paintMat();
      // wedge-shaped cap: full height outboard, tapering towards the door and the leading edge
      const hh = (m.tall ? 0.24 : 0.105) * s, ww = 0.17 * s, dd = 0.075 * s;
      b.taperBox(xc, m.y, m.z + dd * 0.1, ww, hh, dd, 0.86, 0.5, side * 0.012 * s, dd * 0.2, false);
      setMat(b, MAT.chrome);
      const zf = m.z + dd * 0.1 - dd / 2 - 0.002;
      b.quadFlat(xc - ww * 0.42, m.y - hh * 0.38, zf, xc - ww * 0.42, m.y + hh * 0.36, zf, xc + ww * 0.42, m.y + hh * 0.36, zf, xc + ww * 0.42, m.y - hh * 0.38, zf);
    }
  }

  // ---------------------------------------------------------------------------------------------- interior
  {
    const it = st.interior, fy = it.floor;
    const zB = st.cowl - 0.03, zA = Math.max(Math.min(...it.seatZ) - 0.5, (it.bulkhead !== undefined ? it.bulkhead : st.rearBase + 0.03));
    const zm = (zA + zB) / 2;
    const w = beltX(zm) - 0.07, yT = Math.min(sh.beltF(zm), sh.beltF(zA + 0.1), sh.beltF(zB - 0.1)) - 0.02;
    setMat(b, MAT.cabin);
    b.quadFlat(-w, fy, zB, w, fy, zB, w, fy, zA, -w, fy, zA);                               // floor
    b.quadFlat(w, fy, zA, w, fy, zB, w, yT, zB, w, yT, zA);                                 // left wall (faces −X)
    b.quadFlat(-w, fy, zB, -w, fy, zA, -w, yT, zA, -w, yT, zB);                             // right wall
    const yBack = it.bulkhead !== undefined ? def.height - 0.12 : yT;
    b.quadFlat(-w, fy, zA, w, fy, zA, w, yBack, zA, -w, yBack, zA);                         // rear wall (faces +Z)
    for (const sx of [1, -1]) b.quadFlat(sx * w, yT, zA, sx * w, yT, zB, sx * (w + 0.09), yT + 0.012, zB, sx * (w + 0.09), yT + 0.012, zA); // sills
    setMat(b, DASH);
    const yD = sh.beltF(zB) - 0.005;
    b.taperBox(0, yD - 0.11, zB - 0.17, w * 2, 0.22, 0.4, 1, 0.8, 0, 0.04);
    b.quadFlat(-w, fy, zB - 0.2, w, fy, zB - 0.2, w, yD - 0.2, zB - 0.34, -w, yD - 0.2, zB - 0.34);
    // seats
    const seatC = [lin(it.seat), 0, 0.8];
    it.seatZ.forEach((z, row) => {
      setMat(b, seatC);
      const bench = row > 0;
      // squash the seat so the headrest always stays under the roof lining
      const k = Math.min(1, (sh.topY(z - 0.25, it.seatX) - fy - 0.09) / 1.03);
      for (const sx of bench ? [0] : [1, -1]) {
        const cx = sx * it.seatX, sw = bench ? it.seatX * 2 + 0.44 : 0.46;
        b.taperBox(cx, fy + 0.2 * k, z + 0.06, sw, 0.14 * k, 0.46, 0.96, 0.96);
        b.taperBox(cx, fy + 0.55 * k, z - 0.2, sw, 0.6 * k, 0.13, bench ? 0.98 : 0.86, 0.75, 0, -0.07);
        if (bench) { for (const hx of [1, -1]) b.box(hx * it.seatX, fy + 0.93 * k, z - 0.275, 0.22, 0.15 * k, 0.08, 8); } else b.box(cx, fy + 0.94 * k, z - 0.275, 0.22, 0.17 * k, 0.08, 8);
      }
    });
    // steering wheel (left-hand drive: driver sits on +X) + column
    const sz = zB - 0.47, sy = yD - 0.03, sxw = it.seatX;
    setMat(b, MAT.rubber);
    b.torus(sxw, sy, sz, 1, 0, 0, 0, 0.92, 0.39, 0.17, 0.017, 12, 4);
    b.cyl(sxw, sy, sz, sxw, sy - 0.06, sz + 0.16, 0.035, 0.03, 5);
    b.box(sxw, sy, sz - 0.004, 0.3, 0.035, 0.02);
  }

  // ---------------------------------------------------------------------------------------------- exhaust / anchors
  {
    const e = st.exhaust;
    for (const x of e.x) {
      const sgn = x < 0 ? -1 : 1;
      if (e.side) {
        const z = st.ra - def.wheelRadius - 0.34;
        setMat(b, MAT.chrome); b.cyl(sgn * (hwFull - 0.3), e.y, z, sgn * (hwFull + 0.02), e.y, z - 0.05, e.r, e.r * 1.1, 8);
        setMat(b, MAT.liner); b.cyl(sgn * (hwFull + 0.012), e.y, z - 0.049, sgn * (hwFull + 0.013), e.y, z - 0.05, e.r * 0.86, e.r * 0.86, 8, false, true);
        anchors.exhaust.push(V3(sgn * (hwFull + 0.05), e.y, z - 0.05));
        continue;
      }
      sh.endPoint(-1, Math.atan2(x, st.tail.pivot), e.y, pt);
      const zt = pt.z - (e.high ? 0.015 : 0.05);
      if (e.flat) {
        setMat(b, MAT.chrome); b.box(x, e.y, zt + 0.07, e.r * 3.6, e.r * 1.7, 0.14, 32);
        setMat(b, MAT.liner); b.box(x, e.y, zt + 0.05, e.r * 3.1, e.r * 1.25, 0.1, 16 | 1 | 2 | 4 | 8);
      } else {
        setMat(b, MAT.chrome); b.cyl(x, e.y, zt + 0.16, x, e.y, zt, e.r, e.r * 1.08, 8);
        setMat(b, MAT.liner); b.cyl(x, e.y, zt + 0.011, x, e.y, zt + 0.01, e.r * 0.88, e.r * 0.88, 8, false, true);
      }
      anchors.exhaust.push(V3(x, e.y, zt - 0.03));
    }
    const ze = typeof st.engineZ === 'number' ? st.engineZ : st.engine === 'rear' ? st.ra + 0.1 : st.box ? st.fa + 0.3 : (st.fa + F) / 2 - 0.05;
    anchors.engine = st.box ? V3(0, 1.05, F - 0.05) : V3(0, sh.topY(ze, 0) + 0.03, ze);
  }
  truckBody();
  if (!anchors.headlights.length) for (const sx of [1, -1]) anchors.headlights.push(V3(sx * hwFull * 0.7, 0.7, F));
  if (!anchors.taillights.length) for (const sx of [1, -1]) anchors.taillights.push(V3(sx * hwFull * 0.7, 0.8, R));
  return { anchors };

  // ---------------------------------------------------------------------------------------------- truck chassis + box
  function truckBody() {
    const bx = st.box;
    if (!bx) return;
    const w = bx.w / 2, len = bx.z1 - bx.z0, zc = (bx.z0 + bx.z1) / 2, hy = (bx.y0 + bx.y1) / 2, h = bx.y1 - bx.y0;
    const rW = def.wheelRadius;
    const fire = def.livery === 'fire';                       // 'itfaiye' (gameplay/jobs.js): red box, İTFAİYE panels
    setMat(b, fire ? BOXRED : BOXWHITE);
    b.box(0, hy, zc, bx.w, h, len, far ? 8 : 0);
    // livery on both sides (text reads front-to-rear) and the rear doors
    setMat(b, DECAL);
    const asp = fire ? 72 / 320 : 224 / 512;
    const lh = fire ? len * 0.8 * asp : Math.min(h * 0.62, len * 0.4 * (224 / 512)), lw = lh / asp, ly = hy + h * 0.06, lz = zc + len * 0.06;
    for (const side of [1, -1]) {
      const x = side * (w + 0.004 * K);
      // seen from outside the left side (+X) the front of the truck is on the viewer's left
      quadUV(b, [[x, ly - lh / 2, side > 0 ? lz + lw / 2 : lz - lw / 2], [x, ly - lh / 2, side > 0 ? lz - lw / 2 : lz + lw / 2], [x, ly + lh / 2, side > 0 ? lz - lw / 2 : lz + lw / 2], [x, ly + lh / 2, side > 0 ? lz + lw / 2 : lz - lw / 2]], fire ? ATLAS.fire : ATLAS.logo);
    }
    // tail lamps on the underride beam
    const yl = bx.y0 - 0.2, zl = bx.z0 - 0.012 * K;
    for (const sx of [1, -1]) {
      setMat(b, RED, LIGHT.tail); b.box(sx * (w - 0.24), yl, zl, 0.3, 0.1, 0.03, 16);
      if (!far) {
        setMat(b, AMBER, sx > 0 ? LIGHT.indL : LIGHT.indR); b.box(sx * (w - 0.47), yl, zl, 0.12, 0.1, 0.03, 16);
        setMat(b, LENS, LIGHT.reverse); b.box(sx * (w - 0.6), yl, zl, 0.1, 0.1, 0.03, 16);
        setMat(b, RED, LIGHT.brake); b.box(sx * (w - 0.24), yl, zl - 0.004, 0.16, 0.06, 0.03, 16);
      }
      if (anchors.taillights.length < 2) anchors.taillights.push(V3(sx * (w - 0.24), yl, zl - 0.03));
    }
    setMat(b, MAT.under);
    b.box(0, 0.82, zc + 0.3, 1.0, 0.34, len + 0.5, far ? 4 : 0);                               // chassis rails
    if (far) return;
    b.box(0, yl, bx.z0 + 0.02, bx.w - 0.1, 0.14, 0.06);                                        // underride beam
    for (const sx of [1, -1]) {
      // mudguards + flaps over the rear wheels, side underrun rail
      setMat(b, MAT.plastic);
      b.taperBox(sx * def.track / 2, rW * 2 + 0.1, st.ra, def.wheelWidth + 0.12, 0.05, rW * 2 + 0.36, 1, 0.7);
      b.box(sx * def.track / 2, rW * 1.25, st.ra - rW - 0.2, def.wheelWidth + 0.08, rW * 1.5, 0.02);
      setMat(b, ALU);
      b.box(sx * (w - 0.05), 0.72, (st.ra + rW + 0.3 + bx.z1 - 0.5) / 2, 0.04, 0.1, bx.z1 - 0.5 - (st.ra + rW + 0.3));
      // box corner extrusions
      b.box(sx * w, hy, bx.z0, 0.05, h, 0.05); b.box(sx * w, hy, bx.z1, 0.05, h, 0.05);
      b.box(sx * w, bx.y1, zc, 0.05, 0.05, len); b.box(sx * w, bx.y0, zc, 0.05, 0.05, len);
    }
    b.box(0, bx.y1, bx.z0, bx.w, 0.05, 0.05); b.box(0, bx.y0, bx.z0, bx.w, 0.06, 0.05);
    // rear doors: centre seam + lock rods
    setMat(b, MAT.seam); b.box(0, hy, bx.z0 - 0.003, 0.012, h - 0.1, 0.004, 16);
    setMat(b, MAT.steel);
    for (const sx of [0.22, -0.22, 0.7, -0.7]) b.cyl(sx, bx.y0 + 0.06, bx.z0 - 0.02, sx, bx.y1 - 0.06, bx.z0 - 0.02, 0.014, 0.014, 5);
    // fuel tank + spare between the axles
    setMat(b, ALU); b.cyl(0.68, 0.72, st.ra + 1.3, 0.68, 0.72, st.ra + 2.2, 0.26, 0.26, 10, true, true);
  }
}
