// markers — purely visual 3D objective markers. One mesh (= ONE draw call) per marker, one shared shader program,
// pooled meshes/materials, no lights, no textures. Glow is HDR (bloom picks it up) and is blended "additive with a
// body": it adds light AND slightly darkens what is behind it, so it reads on sun-bleached concrete at noon as well
// as at night. Markers ignore fog on purpose (an objective must stay visible) and fade in / out instead of popping.
//
// Contract (ARCHITECTURE.md "markers"):
//   add({ position | target, type, color?, radius? = 3, next? }) → marker { position, visible, setColor(c), remove() }
//   clear(tag?)
// Types
//   'ring'        glowing animated ground ring of `radius` with a low light wall
//   'beacon'      ring + tall light pillar that fades with height; widens with distance so it is visible from 300 m+
//   'arrow'       bobbing, spinning double chevron above `target` (follows target.position; keeps a minimum screen size)
//   'checkpoint'  race gate: ground ring, two posts + arch of width 2·radius; with `next` the gate turns toward the
//                 next checkpoint, chevrons flow across the ground and an arrow floats in the gate
// Beyond the contract
//   add() options: tag (for clear(tag)), height (arrow: metres above the target origin), yaw (checkpoint without next),
//                  visible (default true)
//   marker: type, radius, tag, target (assign an entity or null), next (Vector3|null, live), color (THREE.Color, read only),
//           setRadius(r), setNext(v|null), setTarget(entity|null)
//   markers.list (live array), markers.COLORS { sun, sea, coral, police }, markers.dispose()
import * as THREE from 'three';

const COLORS = Object.freeze({ sun: 0xffb23e, sea: 0x1fd6c7, coral: 0xff5a5f, police: 0x3f8cff });
const TYPES = ['ring', 'beacon', 'arrow', 'checkpoint'];
const BEAM_HEIGHT = 130;
const FADE_IN = 5;             // 1/s
const FADE_OUT = 6;
const DISC = 1.4;              // ground quad half-size in ring radii (room for the outer halo)
const POST = 0.55;             // post height in ring radii (the arch adds one radius on top)
const TUBE = 0.11;             // gate tube half-thickness (m)

const VERT = /* glsl */`
attribute float aPart;                // 0 ground disc · 1 ring wall · 2 beam · 3 target arrow · 4 gate tube · 5 direction arrow
attribute vec2 aUv;
attribute vec3 aAnchor;               // gate: centre-line point in ring radii
uniform float uTime;
uniform float uRadius;
uniform float uYaw;
uniform float uLift;
uniform float uSeed;
varying vec2 vUv;
varying float vPart;
varying float vEdge;
vec3 rotY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
void main() {
  vec3 origin = modelMatrix[3].xyz;
  float dist = distance(cameraPosition, origin);
  vec3 p = position;
  vEdge = 1.0;
  if (aPart < 0.5) {
    p = vec3(position.x * uRadius, 0.04, position.z * uRadius);
  } else if (aPart < 1.5) {
    float h = clamp(uRadius * 0.4, 0.7, 2.4);
    p = vec3(position.x * uRadius, position.y * h, position.z * uRadius);
  } else if (aPart < 2.5) {
    float w = max(clamp(uRadius * 0.16, 0.3, 0.9), dist * 0.011);       // never thinner than a few pixels
    p = vec3(position.x * w, position.y * ${BEAM_HEIGHT.toFixed(1)}, position.z * w);
    vec2 toCam = cameraPosition.xz - origin.xz;
    float l = length(toCam);
    vEdge = l > 0.001 ? abs(dot(normalize(position.xz), toCam / l)) : 1.0;
  } else if (aPart < 3.5) {
    float s = clamp(uRadius * 0.3, 0.55, 1.6) * clamp(dist * 0.04, 1.0, 9.0);
    p = rotY(position, uTime * 2.1 + uSeed) * s;
    p.y += uLift + (0.55 + 0.16 * sin(uTime * 3.2 + uSeed)) * s;
  } else if (aPart < 4.5) {
    p = vec3(aAnchor.x * uRadius + position.x, aAnchor.y * uRadius + position.y, position.z);
  } else {
    float s = uRadius * 0.3;
    p = position * s;
    p.y += uRadius * 0.62;
    p.z += sin(uTime * 4.0) * 0.1 * uRadius;
  }
  if (aPart < 2.5 || aPart > 3.5) p = rotY(p, uYaw);
  vUv = aUv;
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * vec4(origin + p, 1.0);
}`;

const FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uTime;
uniform float uFade;
uniform float uHasNext;
varying vec2 vUv;
varying float vPart;
varying float vEdge;
void main() {
  float a = 0.0, body = 0.5, glow = 1.0;
  if (vPart < 0.5) {
    float r = length(vUv);
    float ang = atan(vUv.y, vUv.x);
    float d = abs(r - 0.95);
    float line = 1.0 - smoothstep(0.0, 0.05, d);
    float dash = 0.62 + 0.38 * sin(ang * 12.0 + uTime * 1.5);
    float halo = exp(-d * 9.0) * 0.42;
    float inside = 1.0 - smoothstep(0.9, 0.96, r);
    float fill = inside * (0.08 + 0.17 * r * r);
    float pr = fract(uTime * 0.45);
    float pulse = inside * (1.0 - smoothstep(0.0, 0.07, abs(r - (1.0 - pr) * 0.95))) * pr * (1.0 - pr) * 2.4;
    float chev = 0.0;
    if (uHasNext > 0.5) {
      float f = fract((vUv.y - abs(vUv.x) * 0.9) * 1.7 - uTime * 1.1);
      chev = inside * smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.3, 0.38, f)) * (1.0 - smoothstep(0.5, 0.78, abs(vUv.x))) * 0.6;
    }
    a = line * dash + halo + fill + pulse + chev;
    glow = 1.0 + line * 0.9 + chev;
  } else if (vPart < 1.5) {
    float k = 1.0 - vUv.y;
    a = k * k * 0.5 * (0.8 + 0.2 * sin(vUv.x * 150.8 - uTime * 2.0));
    body = 0.25;
  } else if (vPart < 2.5) {
    float k = 1.0 - vUv.y;
    float core = vEdge * vEdge * vEdge;
    a = (core * 0.92 + 0.08) * (pow(k, 1.7) + 0.05 * k) * (0.86 + 0.14 * sin(vUv.y * 70.0 - uTime * 5.0));
    body = 0.3;
    glow = 1.0 + core * 0.35;
  } else if (vPart < 3.5) {
    a = 1.0; body = 1.0;
    glow = 1.05 + 0.75 * vUv.y;
  } else if (vPart > 4.5) {
    a = uHasNext; body = 1.0;                 // the direction arrow only exists while the gate has a next checkpoint
    glow = 1.05 + 0.75 * vUv.y;
  } else {
    a = 1.0; body = 1.0;
    glow = 1.25 + 0.45 * sin(vUv.x * 44.0 - uTime * 6.0);
  }
  a = clamp(a, 0.0, 1.0) * uFade;
  gl_FragColor = vec4(uColor * glow * 1.15, 1.0);   // mild HDR: ACES would bleach the objective colour above this
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * body);
}`;

// ---------------------------------------------------------------------------------------------- geometry
function builder() {
  const pos = [], part = [], uv = [], anchor = [];
  const b = {
    v(p, x, y, z, u, w, ax = 0, ay = 0) { pos.push(x, y, z); part.push(p); uv.push(u, w); anchor.push(ax, ay, 0); },
    quad(p, a, b2, c, d) { b.v(p, ...a); b.v(p, ...b2); b.v(p, ...c); b.v(p, ...a); b.v(p, ...c); b.v(p, ...d); },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
      g.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('aAnchor', new THREE.Float32BufferAttribute(anchor, 3));
      return g;
    },
  };
  return b;
}

function addDisc(b) {
  const s = DISC;
  b.quad(0, [-s, 0, -s, -s, -s], [-s, 0, s, -s, s], [s, 0, s, s, s], [s, 0, -s, s, -s]);
}

function addCylinder(b, part, segments, radius) {
  for (let i = 0; i < segments; i++) {
    const u0 = i / segments, u1 = (i + 1) / segments;
    const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
    const x0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius, x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    b.quad(part, [x0, 0, z0, u0, 0], [x1, 0, z1, u1, 0], [x1, 1, z1, u1, 1], [x0, 1, z0, u0, 1]);
  }
}

/** Extruded chevron. `map(u, v, w)` places the 2D shape (pointing −v) and its thickness axis w in 3D. */
function addChevron(b, part, map, offsetV, scale, thickness) {
  const A = [-0.5, 0.45], B = [0, -0.05], C = [0.5, 0.45], D = [0.5, 0.05], E = [0, -0.45], F = [-0.5, 0.05];
  const P = (pt, w) => {
    const u = pt[0] * scale, v = pt[1] * scale + offsetV;
    const [x, y, z] = map(u, v, w);
    return [x, y, z, 0, pt[1] + 0.5];
  };
  for (const w of [thickness, -thickness]) {
    b.quad(part, P(A, w), P(F, w), P(E, w), P(B, w));
    b.quad(part, P(C, w), P(B, w), P(E, w), P(D, w));
  }
  const loop = [A, B, C, D, E, F];
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    b.quad(part, P(p, thickness), P(q, thickness), P(q, -thickness), P(p, -thickness));
  }
}

function addGate(b) {
  const path = [[-1, 0], [-1, POST]];
  const steps = 18;
  for (let i = 1; i <= steps; i++) {
    const a = Math.PI - (i / steps) * Math.PI;
    path.push([Math.cos(a), POST + Math.sin(a)]);
  }
  path.push([1, 0]);
  let run = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, y0] = path[i], [x1, y1] = path[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const nx = -(y1 - y0) / len * TUBE, ny = (x1 - x0) / len * TUBE;
    const u0 = run, u1 = run + len;
    run = u1;
    // diamond cross-section: ±n in the gate plane, ±z across it
    const ring = [[nx, ny, 0], [0, 0, TUBE], [-nx, -ny, 0], [0, 0, -TUBE]];
    for (let k = 0; k < 4; k++) {
      const p = ring[k], q = ring[(k + 1) % 4];
      b.quad(4,
        [p[0], p[1], p[2], u0, 0, x0, y0], [q[0], q[1], q[2], u0, 0, x0, y0],
        [q[0], q[1], q[2], u1, 0, x1, y1], [p[0], p[1], p[2], u1, 0, x1, y1]);
    }
  }
}

function buildGeometry(type) {
  const b = builder();
  if (type === 'ring') {
    addDisc(b); addCylinder(b, 1, 40, 0.95);
  } else if (type === 'beacon') {
    addDisc(b); addCylinder(b, 1, 40, 0.95); addCylinder(b, 2, 12, 1);
  } else if (type === 'arrow') {
    for (const off of [0, 0.5]) {
      addChevron(b, 3, (u, v, w) => [u, v, w], off, off ? 0.8 : 1, 0.09);
      addChevron(b, 3, (u, v, w) => [w, v, u], off, off ? 0.8 : 1, 0.09);
    }
  } else {
    addDisc(b); addCylinder(b, 1, 40, 0.95); addGate(b);
    for (const off of [0, -0.55]) {
      addChevron(b, 5, (u, v, w) => [u, w, -v], off, 1, 0.07);      // lies flat: read from above
      addChevron(b, 5, (u, v, w) => [w, u, -v], off, 1, 0.07);      // stands upright: read from the side
    }
  }
  return b.build();
}

// ---------------------------------------------------------------------------------------------- system
export function createMarkers(game) {
  const scene = game.scene;
  const timeUniform = { value: 0 };
  const geometries = {};             // type → shared BufferGeometry
  const pools = { ring: [], beacon: [], arrow: [], checkpoint: [] };
  const list = [];
  let seed = 0;

  function acquire(type) {
    const pooled = pools[type].pop();
    if (pooled) return pooled;
    if (!geometries[type]) geometries[type] = buildGeometry(type);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: timeUniform, uColor: { value: new THREE.Color() }, uRadius: { value: 3 }, uYaw: { value: 0 },
        uLift: { value: 2.3 }, uSeed: { value: 0 }, uFade: { value: 0 }, uHasNext: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      premultipliedAlpha: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometries[type], material);
    mesh.name = 'marker-' + type;
    mesh.frustumCulled = false;      // vertices are placed by the shader (beam height, distance scaling)
    mesh.renderOrder = 8;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  function release(m) {
    const mesh = m._mesh;
    if (!mesh) return;
    scene.remove(mesh);
    pools[m.type].push(mesh);
    m._mesh = null;
  }

  function finite(v) { return !!v && v.x + v.y + v.z === v.x + v.y + v.z; }

  function add(opts) {
    const o = opts || {};
    const type = TYPES.includes(o.type) ? o.type : 'ring';
    const mesh = acquire(type);
    const u = mesh.material.uniforms;
    const m = {
      type,
      position: new THREE.Vector3(),
      visible: o.visible !== false,
      radius: 3,
      tag: o.tag !== undefined ? o.tag : null,
      target: null,
      next: null,
      color: u.uColor.value,
      setColor(c) { if (c !== undefined && c !== null) u.uColor.value.set(c); return m; },
      setRadius(r) { if (r > 0 && r < 500) { m.radius = r; u.uRadius.value = r; } return m; },
      setNext(v) {
        if (finite(v)) { (m.next || (m.next = new THREE.Vector3())).copy(v); } else m.next = null;
        return m;
      },
      setTarget(t) { m.target = t && t.position ? t : null; return m; },
      remove() { m._dying = true; },
      _mesh: mesh, _fade: 0, _dying: false, _yaw: typeof o.yaw === 'number' ? o.yaw : 0,
    };
    m.setColor(o.color !== undefined && o.color !== null ? o.color : COLORS.sun);
    m.setRadius(o.radius > 0 ? o.radius : 3);
    m.setTarget(o.target);
    if (m.target && finite(m.target.position)) m.position.copy(m.target.position);
    else if (finite(o.position)) m.position.copy(o.position);
    m.setNext(o.next);
    let lift = 2.3;
    if (typeof o.height === 'number') lift = o.height;
    else if (m.target) lift = typeof m.target.height === 'number' ? m.target.height + 0.5 : (m.target.kind === 'vehicle' ? 2.5 : 2.3);
    u.uLift.value = type === 'arrow' ? lift : 0;
    u.uSeed.value = (seed = (seed + 2.399) % 6.283);
    u.uFade.value = 0;
    u.uHasNext.value = 0;
    mesh.visible = false;
    scene.add(mesh);
    list.push(m);
    return m;
  }

  function clear(tag) {
    for (let i = 0; i < list.length; i++) {
      if (tag === undefined || tag === null || list[i].tag === tag) list[i]._dying = true;
    }
  }

  function update(dt) {
    timeUniform.value = game.time.elapsed;
    const d = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i], mesh = m._mesh, u = mesh.material.uniforms;
      if (m._dying) {
        m._fade -= d * FADE_OUT;
        if (m._fade <= 0) {
          release(m);
          list[i] = list[list.length - 1];
          list.pop();
          continue;
        }
      } else if (m._fade < 1) {
        m._fade = Math.min(1, m._fade + d * FADE_IN);
      }
      const t = m.target;
      if (t && finite(t.position)) m.position.copy(t.position);
      const p = m.position;
      if (!finite(p)) { mesh.visible = false; continue; }
      const next = m.next;
      if (next && m.type === 'checkpoint') {
        const dx = next.x - p.x, dz = next.z - p.z;
        if (dx * dx + dz * dz > 0.01) m._yaw = Math.atan2(dx, dz);
        u.uHasNext.value = 1;
      } else {
        u.uHasNext.value = 0;
      }
      u.uYaw.value = m._yaw;
      u.uFade.value = m._fade * m._fade * (3 - 2 * m._fade);
      mesh.visible = !!m.visible;
      const e = mesh.matrix.elements;           // translation only: the shader does the rest
      e[12] = p.x; e[13] = p.y; e[14] = p.z;
      mesh.matrixWorldNeedsUpdate = true;
    }
  }

  function dispose() {
    for (const m of list) release(m);
    list.length = 0;
    for (const type of TYPES) {
      for (const mesh of pools[type]) mesh.material.dispose();
      pools[type].length = 0;
      if (geometries[type]) { geometries[type].dispose(); delete geometries[type]; }
    }
  }

  return { name: 'markers', COLORS, list, add, clear, update, dispose };
}
