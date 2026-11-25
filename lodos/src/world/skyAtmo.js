// skyAtmo — scene-wide atmosphere for every lit / fogged three.js material, owned by sky.js.
//
// three's linear fog (scene.fog) is replaced, for every built-in material and every onBeforeCompile material built on
// one (buildings, terrain, props, vehicles, characters ...), by:
//   · aerial perspective with a per-pixel horizon colour: warm toward the sun, blue away from it (the same azimuth
//     blend as skyDome.js skyBase(), so fogged geometry melts into the dome / ocean horizon in every direction)
//   · exponential HEIGHT fog (analytic integral along the view ray): ground haze, morning mist, rain murk, fog banks
//     that thin out with altitude — with a Mie-like in-scattering lobe tinted by the sun colour (dusk haze glows
//     toward the sun) and a warm city-light glow at night
//   · drifting CLOUD SHADOWS on the sun / moon light (procedural value noise in world space, no texture)
//   · a soft fade at the edge of the sun's shadow frustum instead of a hard line where the shadow map ends
//
// How: the fog / light shader chunks are patched ONCE (installAtmosphere) and a set of vec4 uniforms is added to every
// ShaderLib entry and to UniformsLib.fog. Their values are plain {x,y,z,w} objects: three's uniform cloning copies
// non-three objects by reference, so ONE object per uniform drives every material and every program, with no per-
// material bookkeeping. A material that lacks the uniforms (a ShaderMaterial with hand-written fog uniforms) reads
// zeros, and zero means "exactly three's legacy fog, no cloud shadow". No textures / samplers are involved.
//
// API
//   installAtmosphere()            idempotent; call before any program is compiled (sky does it in createSky)
//   ATMO                           the shared values (write them; sky.js does every frame):
//     sun     xyz true sun direction, w 1 = atmosphere on (0 = legacy fog everywhere)
//     toward  rgb horizon colour toward the sun's azimuth, w height-fog density at y = 0 (1/m)
//     away    rgb horizon colour away from the sun,         w height-fog falloff (1/m, 1/scale height)
//     glow    rgb sun glow added near the sun's azimuth (skyBase's uGlow), w unused
//     scatter rgb in-scattered sun light in the height fog (Mie lobe), w unused
//     city    rgb offset added to the per-pixel horizon colour (sky.js: forward fog colour − per-pixel model straight
//             ahead, so the view direction matches three's fog incl. the night city glow), w unused
//     cloud   xy noise offset (wrapped, cells), z shadow strength 0..1, w coverage threshold 0..1
//     misc    x cloud noise scale (cells per metre), y shadow-edge fade start (0.5 = off), zw unused
//     sky     skyline fog cap (core/lod.js skylineMaterial → atmoSkyCap()): x distance where the cap starts (fog far),
//             y distance where it reaches 1 (fully fogged, before the skyline proxies are dropped), z cap at x (keep
//             1 − z of the own colour), w height band (m): parts below it sink into the haze (cap → 1 at y = 0).
//             y ≤ x = legacy constant cap 0.8.
//   ATMO_CLOUD_PERIOD              noise period in cells (wrap cloud.xy with it)
// Colour space (wave 3 fog pass): three applies fog after tone mapping + output encoding; the atmosphere colours are
// scene-linear like the dome, so the fog target is tone-mapped / encoded here the same way (composer presets render
// linear to a target: then both are identities and the post pass maps everything alike).
// Fog distance (wave 3 fog pass): vFogDepth is the RADIAL eye distance (length of the view-space position), not the view
// depth, so the fog reaches full density at the same distance in every screen direction — what is cut off at a distance
// (terrain / building chunks at drawDistance + 10…15 m) is fully fogged at the screen edges too, not only in the centre.
import * as THREE from 'three';

export const ATMO_CLOUD_PERIOD = 64;

const v4 = () => ({ x: 0, y: 0, z: 0, w: 0 });
export const ATMO = {
  sun: v4(), toward: v4(), away: v4(), glow: v4(), scatter: v4(), city: v4(), cloud: v4(), misc: { x: 1 / 260, y: 0.5, z: 0, w: 0 },
  sky: { x: 0, y: 0, z: 0.8, w: 40 },
};
const NAMES = {
  atmoSun: 'sun', atmoToward: 'toward', atmoAway: 'away', atmoGlow: 'glow', atmoScatter: 'scatter', atmoCity: 'city', atmoCloud: 'cloud', atmoMisc: 'misc',
  atmoSky: 'sky',
};

const PARS_VERTEX = /* glsl */`
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vAtmoW;
#endif
`;

const VERTEX = /* glsl */`
#ifdef USE_FOG
	vFogDepth = length( mvPosition.xyz );
	// world position from the view-space one (the view matrix is a rigid transform): works for instancing / skinning
	vAtmoW = ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
#endif
`;

const PARS_FRAGMENT = /* glsl */`
#ifdef USE_FOG
	#define ATMO_FOG 1
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vAtmoW;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	uniform vec4 atmoSun;
	uniform vec4 atmoToward;
	uniform vec4 atmoAway;
	uniform vec4 atmoGlow;
	uniform vec4 atmoScatter;
	uniform vec4 atmoCity;
	uniform vec4 atmoCloud;
	uniform vec4 atmoMisc;
	uniform vec4 atmoSky;

	// fog-factor cap of the skyline materials (core/lod.js): far silhouettes keep a little of their own colour beyond
	// the fog far plane, fade out completely before they are dropped, and their lower parts sink into the ground haze
	float atmoSkyCap() {
		if ( atmoSky.y <= atmoSky.x ) return 0.8;
		float t = smoothstep( atmoSky.x, atmoSky.y, vFogDepth );
		float low = 1.0 - smoothstep( 0.0, atmoSky.w, vAtmoW.y );
		return mix( atmoSky.z, 1.0, max( t * t, low * low * 0.7 ) );
	}

	float atmoHash( vec2 p ) {
		vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
		p3 += dot( p3, p3.yzx + 33.33 );
		return fract( ( p3.x + p3.y ) * p3.z );
	}
	// periodic value noise (period ${ATMO_CLOUD_PERIOD} cells) so the JS side can wrap the drift offset
	float atmoNoise( vec2 p ) {
		vec2 i = floor( p ), f = fract( p );
		f = f * f * ( 3.0 - 2.0 * f );
		vec2 i0 = mod( i, ${ATMO_CLOUD_PERIOD}.0 ), i1 = mod( i + 1.0, ${ATMO_CLOUD_PERIOD}.0 );
		float a = atmoHash( i0 ), b = atmoHash( vec2( i1.x, i0.y ) ), c = atmoHash( vec2( i0.x, i1.y ) ), d = atmoHash( i1 );
		return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
	}
	// 1 = full sun, 1 - strength under a cloud
	float atmoCloudShadow() {
		if ( atmoCloud.z < 0.002 ) return 1.0;
		vec2 p = vAtmoW.xz * atmoMisc.x + atmoCloud.xy;
		float n = atmoNoise( p ) * 0.68 + atmoNoise( p * 2.31 + vec2( 17.3, 5.1 ) ) * 0.32;
		return 1.0 - atmoCloud.z * smoothstep( atmoCloud.w, atmoCloud.w + 0.16, n );
	}
#endif
`;

const FRAGMENT = /* glsl */`
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	if ( atmoSun.w > 0.5 ) {
		vec3 aRay = vAtmoW - cameraPosition;
		float aLen = max( length( aRay ), 1e-3 );
		vec3 aDir = aRay / aLen;
		vec2 aH = aDir.xz * inversesqrt( max( dot( aDir.xz, aDir.xz ), 1e-6 ) );
		vec2 aS = atmoSun.xz * inversesqrt( max( dot( atmoSun.xz, atmoSun.xz ), 1e-6 ) );
		float aAz = dot( aH, aS ) * 0.5 + 0.5;
		aAz = aAz * aAz * ( 0.35 + 0.65 * aAz );
		float aSd = max( dot( vec3( aH.x, 0.0, aH.y ), atmoSun.xyz ), 0.0 );
		float s2 = aSd * aSd; float s4 = s2 * s2; float s8 = s4 * s4; float s16 = s8 * s8; float s64 = s16 * s16 * s16 * s16;
		vec3 aFog = mix( atmoAway.rgb, atmoToward.rgb, aAz ) + atmoGlow.rgb * ( s8 * 0.085 + s64 * 0.20 ) + atmoCity.rgb;
		// height fog: density d0 * exp(-k y), integrated from the camera to the fragment
		float aK = atmoAway.w;
		float aKy = aK * aRay.y;
		float aOd = atmoToward.w * aLen * exp( - aK * max( cameraPosition.y, -2.0 ) ) * ( abs( aKy ) > 1e-3 ? ( 1.0 - exp( - aKy ) ) / aKy : 1.0 );
		float aHf = 1.0 - exp( - min( aOd, 30.0 ) );
		float aMu = max( dot( aDir, atmoSun.xyz ), 0.0 );
		float m2 = aMu * aMu; float m4 = m2 * m2; float m8 = m4 * m4; float m32 = m8 * m8 * m8 * m8;
		vec3 aHaze = aFog + atmoScatter.rgb * ( 0.04 + m8 * 0.5 + m32 * 1.1 );
		// both layers in one blend: mix(mix(c, aFog, f), aHaze, h) = mix(c, T, w). The fog colours are scene-linear
		// radiance (like the sky dome) while this chunk runs after three's tone mapping + output encoding: convert the
		// target the same way, so fogged geometry lands exactly on the dome / ocean horizon (without it, presets that
		// render straight to the screen — potato / low — got raw linear values: saturated dark-blue silhouettes)
		float aW = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - aHf );
		vec3 aT = ( aFog * ( fogFactor * ( 1.0 - aHf ) ) + aHaze * aHf ) / max( aW, 1e-4 );
		#ifdef TONE_MAPPING
			aT = toneMapping( aT );
		#endif
		aT = linearToOutputTexel( vec4( aT, 1.0 ) ).rgb;
		gl_FragColor.rgb = mix( gl_FragColor.rgb, aT, aW );
	} else {
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	}
#endif
`;

const SHADOW_EDGE = /* glsl */`
// soft end of the sun's shadow map (atmoMisc.y = where the fade starts in shadow-map uv distance from the centre)
float atmoShadowEdge( float s, vec4 sc ) {
#ifdef ATMO_FOG
	vec2 e = abs( sc.xy - 0.5 );
	return mix( s, 1.0, smoothstep( atmoMisc.y, 0.5, max( e.x, e.y ) ) );
#else
	return s;
#endif
}
`;

let installed = false;

/** Patch the shader chunks and the ShaderLib uniforms once. Safe to call many times. */
export function installAtmosphere() {
  if (installed) return true;
  const C = THREE.ShaderChunk;
  const lightsBefore = C.lights_fragment_begin, parsBefore = C.lights_pars_begin;
  const shadowCall = 'getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )';
  const dirInfo = 'light.color = directionalLight.color;';
  // only patch what still looks like the r172 chunks; anything unexpected keeps three's originals
  if (typeof lightsBefore !== 'string' || typeof parsBefore !== 'string' || !lightsBefore.includes(shadowCall) || !parsBefore.includes(dirInfo)) {
    installed = true;
    return false;
  }
  C.fog_pars_vertex = PARS_VERTEX;
  C.fog_vertex = VERTEX;
  C.fog_pars_fragment = PARS_FRAGMENT;
  C.fog_fragment = FRAGMENT;
  C.lights_pars_begin = SHADOW_EDGE + parsBefore.replace(dirInfo,
    `${dirInfo}\n\t\t#ifdef ATMO_FOG\n\t\tlight.color *= atmoCloudShadow();\n\t\t#endif`);
  C.lights_fragment_begin = lightsBefore.replace(shadowCall, `atmoShadowEdge( ${shadowCall}, vDirectionalShadowCoord[ i ] )`);
  const add = (u) => { if (u && typeof u === 'object') for (const n in NAMES) u[n] = { value: ATMO[NAMES[n]] }; };
  for (const k in THREE.ShaderLib) add(THREE.ShaderLib[k] && THREE.ShaderLib[k].uniforms);
  add(THREE.UniformsLib.fog);
  installed = true;
  return true;
}

/** Turn the whole atmosphere off (legacy fog), e.g. when the sky is disposed. */
export function resetAtmosphere() {
  for (const k in ATMO) { const o = ATMO[k]; if (k !== 'misc') { o.x = o.y = o.z = o.w = 0; } }
  ATMO.misc.y = 0.5;
  ATMO.sky.z = 0.8; ATMO.sky.w = 40;
}
