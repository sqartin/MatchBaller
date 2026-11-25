// Baked photographic trees (tools/bake-tree-textures.py + tools/bake-trees.mjs): per species 4 variants × 2 mesh LODs
// (near ~1–1.8k triangles with twigs, mid ~120–350 triangles) made of bark tubes + leaf-spray cards cut from CC0 leaf
// photos (ambientCG) and CC0 bark (Poly Haven), plus a far-LOD impostor atlas (each variant rendered from two sides,
// drawn as crossed quads). Used by world/props.js for the vegetation kinds; procedural trees stay as the fallback.
//
// loadTreeModels(game) → Promise<null | {
//   species: { [kind]: { variants: [{ near: BufferGeometry, mid: BufferGeometry, height, width, trunkR, imp: [u0, v0, du, dv] }] } },
//   treeMaterial(uniforms { time, wind, night? }) → MeshLambertMaterial (+ customDepthMaterial) for the mesh LODs: atlas map, alpha-tested
//        cards, bark tiles (fract inside the atlas cell, textureGrad), baked AO, wind sway (uniforms { time, wind }),
//        leaf flutter, card normals kept (no back-face flip), instance tint on the leaves only.
//   impostorMaterial(uniforms) → MeshLambertMaterial for impostorGeometry() (instanced attribute aImp = cell rect).
//   impostorGeometry() → crossed quads, x/z −0.5…0.5, y 0…1, uv.x 0…2 (second quad samples the second view).
//   grassRect: atlas uv rect of the grass-tuft card (world/groundCover.js), textures: [atlas, impostors] (owner disposes) }>
//   uniforms.lodFade (optional, { value: Vector4 }) — distance fades (wave 3 fog pass, screen-door dithering, no
//        blending / sorting cost): x..y horizontal camera distance over which instances dither OUT (the far end of the
//        visible radius, ahead of the CPU window cut); z..w the mesh → impostor crossfade band (the mesh materials
//        dither out while the impostor batch dithers in with the complementary pattern; props.js draws both copies
//        inside the band). x ≥ y / z ≥ w = off.
//   patchLodFade(shader, uniform, mode 'far' | 'out' | 'in') (module export) — the same fade for other instanced
//        Lambert / Standard materials (props.js vegetation).
// Geometry attribute `tdata` (vec4): ao, sway weight, bark tile origin u, v (−1 = card uv is an atlas uv).
// Texture size: the @512 atlases when game.quality.textureSize ≤ 512 (potato / low), else the 1024² originals.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const TILE = 0.25;   // bark tile edge in atlas uv (4×4 grid)

const SWAY_VS = `
#ifdef USE_INSTANCING
  float swPh = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
#else
  float swPh = 0.0;
#endif
  float swW = length( uWind.xz );
  vec2 swD = swW > 0.01 ? uWind.xz / swW : vec2( 1.0, 0.0 );
  float swA = tSway * clamp( 0.05 + 0.03 * swW, 0.0, 0.55 );
  float swS = sin( uTime * 1.25 + swPh ) * 0.6 + sin( uTime * 2.7 + swPh * 1.7 + mvPosition.y * 0.6 ) * 0.4;
  mvPosition.xz += swD * ( swS * swA + swA * 0.6 ) + vec2( -swD.y, swD.x ) * ( sin( uTime * 1.9 + swPh * 2.3 ) * swA * 0.35 );
  mvPosition.y += tLeaf * tSway * sin( uTime * 3.3 + swPh * 3.1 + mvPosition.x * 1.7 + mvPosition.z * 1.3 ) * 0.035 * ( 0.4 + swW * 0.12 );`;

/** Distance dither fade for an instanced (or plain) built-in material: see the header (uniforms.lodFade). */
export function patchLodFade(sh, u, mode = 'far') {
  if (!u) return;
  sh.uniforms.uLodFade = u;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vLodD;')
    .replace('#include <fog_vertex>', `#include <fog_vertex>
#ifdef USE_INSTANCING
  vLodD = length( ( modelMatrix * instanceMatrix[ 3 ] ).xz - cameraPosition.xz );
#else
  vLodD = length( modelMatrix[ 3 ].xz - cameraPosition.xz );
#endif`);
  const test = mode === 'in' ? 'ldN < ldF || ldN >= ldX' : mode === 'out' ? 'ldN < max( ldF, ldX )' : 'ldN < ldF';
  const def = mode === 'in' ? '1.0' : '0.0';
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec4 uLodFade;\nvarying float vLodD;')
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  {
    float ldN = fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) );
    float ldF = uLodFade.y > uLodFade.x ? smoothstep( uLodFade.x, uLodFade.y, vLodD ) : 0.0;
    float ldX = uLodFade.w > uLodFade.z ? smoothstep( uLodFade.z, uLodFade.w, vLodD ) : ${def};
    if ( ${test} ) discard;
  }`);
}

function patchTree(sh, uniforms, depth) {
  sh.uniforms.uTime = uniforms.time; sh.uniforms.uWind = uniforms.wind; sh.uniforms.uNight = uniforms.night || { value: 0 };
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 tdata;\nuniform float uTime;\nuniform vec3 uWind;\nvarying vec4 vTData;\nvarying vec2 vTUv;')
    .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTData = tdata;\nvTUv = uv;')
    .replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
  float tSway = tdata.y, tLeaf = step( tdata.z, -0.5 );
${SWAY_VS}
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;`);
  if (!depth) {
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  vColor.xyz = mix( vec3( 1.0 ), vColor.xyz, step( tdata.z, -0.5 ) ) * tdata.x;
#endif`);
  }
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec4 vTData;\nvarying vec2 vTUv;')
    .replace('#include <map_fragment>', `
  vec4 sampledDiffuseColor;
  if ( vTData.z > -0.5 ) {
    vec2 tf = fract( vTUv );
    sampledDiffuseColor = textureGrad( map, vTData.zw + ( tf * 0.97 + 0.015 ) * ${TILE.toFixed(2)}, dFdx( vTUv ) * ${TILE.toFixed(2)}, dFdy( vTUv ) * ${TILE.toFixed(2)} );
  } else {
    sampledDiffuseColor = texture2D( map, vTUv );
    // keep the leaf coverage in the small mip levels (alpha-tested cards would otherwise thin out with distance)
    vec2 tsz = vec2( textureSize( map, 0 ) ), mdx = dFdx( vTUv * tsz ), mdy = dFdy( vTUv * tsz );
    sampledDiffuseColor.a *= 1.0 + max( 0.0, 0.5 * log2( max( dot( mdx, mdx ), dot( mdy, mdy ) ) ) ) * 0.28;
  }
  diffuseColor *= sampledDiffuseColor;`);
  if (!depth) {
    // card normals as baked (no back-face flip); leaves let a little daylight through (soft fill, gone at night)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize( vNormal );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * step( vTData.z, -0.5 ) * 0.14 * ( 1.0 - uNight );');
  }
}

/** crossed quads for the impostor batch (see header) */
export function impostorGeometry() {
  const pos = [], nor = [], uv = [], idx = [];
  for (let q = 0; q < 2; q++) {
    const ax = q === 0 ? [1, 0] : [0, -1];
    const b = pos.length / 3;
    for (const [x, y] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) { pos.push(x * ax[0], y, x * ax[1]); nor.push(0, 1, 0); uv.push(x + 0.5 + q, y); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

export async function loadTreeModels(game) {
  const assets = game.assets;
  if (!assets || !assets.available || !assets.trees || !assets.trees.species) return null;
  const T = assets.trees, base = assets.base || 'assets/';
  const small = ((game.quality && game.quality.textureSize) || 1024) <= 512;
  const texLoader = new THREE.TextureLoader();
  const tex = (file, sizes) => new Promise((resolve) => {
    const f = small && sizes && sizes[512] ? sizes[512] : file;
    texLoader.load(base + f, (t) => {
      t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      try { t.anisotropy = Math.min(4, game.renderer.capabilities.getMaxAnisotropy()); } catch (e) { /* default */ }
      resolve(t);
    }, undefined, () => resolve(null));
  });
  const loader = new GLTFLoader();
  const glb = (file) => new Promise((resolve) => loader.load(base + file, (g) => resolve(g), undefined, () => resolve(null)));
  const names = Object.keys(T.species);
  const [atlas, impTex, ...gltfs] = await Promise.all([tex(T.atlas, T.atlasSizes), tex(T.impostors, T.impostorSizes), ...names.map((n) => glb(T.species[n].file))]);
  if (!atlas || !impTex) return null;
  const G = T.impGrid || 8;
  const species = {};
  names.forEach((name, si) => {
    const gl = gltfs[si]; if (!gl) return;
    const variants = [];
    T.species[name].variants.forEach((meta, v) => {
      const geo = (lod) => {
        const o = gl.scene.getObjectByName(`v${v}_l${lod}`);
        const g = o && o.geometry; if (!g) return null;
        const d = g.getAttribute('_data'); if (!d) return null;
        g.deleteAttribute('_data'); g.setAttribute('tdata', d);
        g.computeBoundingBox(); g.computeBoundingSphere();
        return g;
      };
      const near = geo(0), mid = geo(1);
      if (!near || !mid) return;
      const imp = meta.imp ? [meta.imp[0] / G, 1 - (meta.imp[1] + 1) / G, 1 / G, 1 / G] : null;
      variants.push({ near, mid, height: meta.height, width: meta.width, trunkR: meta.trunkR, imp });
    });
    if (variants.length) species[name] = { variants };
  });
  if (!Object.keys(species).length) return null;

  return {
    species,
    textures: [atlas, impTex],
    treeMaterial(uniforms) {
      const m = new THREE.MeshLambertMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
      m.onBeforeCompile = (sh) => { patchTree(sh, uniforms, false); patchLodFade(sh, uniforms.lodFade, 'out'); };
      m.customProgramCacheKey = () => 'lodos-tree' + (uniforms.lodFade ? '-fade' : '');
      const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
      dm.onBeforeCompile = (sh) => patchTree(sh, uniforms, true);
      dm.customProgramCacheKey = () => 'lodos-tree-depth';
      m.customDepthMaterial = dm;
      return m;
    },
    impostorMaterial(uniforms) {
      const m = new THREE.MeshLambertMaterial({ map: impTex, alphaTest: 0.5, side: THREE.DoubleSide });
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = uniforms.time; sh.uniforms.uWind = uniforms.wind;
        sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize( vNormal );').replace('#include <map_fragment>', `
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec2 tsz = vec2( textureSize( map, 0 ) ), mdx = dFdx( vMapUv * tsz ), mdy = dFdy( vMapUv * tsz );
  sampledDiffuseColor.a *= 1.0 + max( 0.0, 0.5 * log2( max( dot( mdx, mdx ), dot( mdy, mdy ) ) ) ) * 0.28;
  diffuseColor *= sampledDiffuseColor;`);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec4 aImp;\nuniform float uTime;\nuniform vec3 uWind;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = aImp.xy + vec2( uv.x, uv.y ) * aImp.zw;')
          .replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
  float tSway = uv.y * uv.y * 0.8, tLeaf = 0.0;
${SWAY_VS}
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;`);
        patchLodFade(sh, uniforms.lodFade, 'in');
      };
      m.customProgramCacheKey = () => 'lodos-tree-imp' + (uniforms.lodFade ? '-fade' : '');
      return m;
    },
    impostorGeometry,
    grassRect: [0.75, 0.5, 0.25, 0.25],     // atlas cell 'grass' (col 3, row 1 — tools/bake-tree-textures.py CELLS)
  };
}
