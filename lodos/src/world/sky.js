// sky — the whole atmosphere of Lodos Körfezi: time of day, sun / moon path, sky dome (stars, clouds), light rig
// (one directional sun/moon + hemisphere), shadows, fog, tone-mapping exposure, weather (rain, wetness, wind,
// lightning), the ocean surface and the sky reflection probe (scene.environment).
// Helpers: skyPalette.js (colour script), skyDome.js (dome shader), skyNoise.js (noise textures),
//          skyPhoto.js (photographic HDR keyframes: blend, alignment, normalisation, CPU light tables),
//          weather.js (weather state), weatherRain.js (rain streaks), ocean.js (sea surface).
//
// Photographic sky: when game.assets.available, the dome, the ocean reflections, the fog / horizon colour, the
// hemisphere light chroma and the reflection probe all come from the Poly Haven panoramas (cross-faded by the clock,
// blended to 'overcast' by cloud cover, normalised to this module's exposure). The art-directed procedural dome stays
// as the fallback (no assets, or sky.setPhotoEnabled(false)).
//
// Contract (ARCHITECTURE.md "sky"): timeOfDay, setTime, timeScale, setTimePaused, sunDirection, nightFactor, isNight,
//   weather, setWeather, rain, wetness, wind, sun, hemi, uniforms, setShadowFocus, events 'time:hour', 'weather:changed'.
//
// Beyond the contract
//   sky.sunVector / sky.moonVector   true unit directions to the sun / moon (sunDirection is the LIGHT direction:
//                                    whichever body is lighting the scene, never lower than ~8° so shadows stay sane)
//   sky.sunElevation                 radians, negative below the horizon
//   sky.exposure                     base exposure written to renderer.toneMappingExposure every update
//   sky.lightning 0..1               current flash strength;   event 'sky:lightning' { distance, delay }
//   sky.timePaused                   bool (read only, use setTimePaused)
//   sky.weatherTypes                 ['clear', 'cloudy', 'rain', 'storm', 'fog']
//   sky.fog                          the THREE.Fog instance assigned to scene.fog
//   sky.ocean, sky.dome              render objects (ocean.mesh, dome.mesh) for debugging / cutscenes
//   sky.seaLevel                     -0.5
//   sky.refreshEnvironment()         force a reflection-probe update right now
//   sky.envRefreshCount              number of probe refreshes so far (diagnostics)
//   sky.rebakeShore()                re-read the world's water queries (call if the world changes after init)
//   sky.dispose()
//   sky.photoActive                  bool: the photographic sky is on screen right now
//   sky.setPhotoEnabled(bool)        allow / forbid the photographic sky (A/B comparisons, debugging)
//   sky.skyReady(timeoutMs) → Promise<bool>   resolves once the panoramas the current time / weather need are resident
//   sky.photoStats()                 { resident keys, loads, evictions, misses, weights, ... } (diagnostics, allocates)
//   uniforms.sunColor                = light colour × intensity (same convention as three's own light uniform)
//   uniforms.ambient (Color)         hemisphere sky colour × intensity
//   uniforms.lightning (float)       flash 0..1
//   uniforms.cloudShadow (float)     current cloud-shadow strength 0..1 (the shadows themselves are built into the
//                                    shared light / fog shader chunks, see skyAtmo.js)
//   uniforms.cityGlow (Color)        night city-light glow on the haze / low clouds (scene-referred, 0 by day)
//   sky.atmosphere                   the live skyAtmo.js values (height fog, in-scattering, cloud shadows) — read only
//   sky.setAtmosphereEnabled(bool)   A/B switch: false = three's plain linear fog and no cloud shadows (debug / comparisons)
//   sky.cityLights                   fx/cityLights.js: clustered fake street / sign / traffic / headlight lighting for
//                                    every lit material at night (updated in sky.lateUpdate). See that file's header.
// Atmosphere (skyAtmo.js): every built-in / onBeforeCompile material gets aerial perspective with a sun-tinted,
// per-direction horizon colour, height fog with in-scattering, night city glow, drifting cloud shadows and a soft
// edge on the sun's shadow map. Cloud shadows are off on 'low'.
// Fog pass (wave 3): fog.far = game.quality.drawDistance every frame (so it follows the quality governor; shorter in
// haze / rain / fog banks), measured as RADIAL distance (skyAtmo.js), so every cut-off at drawDistance + 10…15 m
// (terrain / building chunks, vehicles) is fully fogged in every screen direction; the fog target is tone-mapped like
// the dome; the dome's horizon haze band (skyDome.js uHazeBand) and the ocean land on the same colour, so far
// silhouettes melt into the sky; skyline HLOD proxies / landmark far meshes fade out before profile.skyline and sink
// into the ground haze (ATMO.sky). Night haze keeps its blue (less desaturation by night).
import * as THREE from 'three';
import { clamp, clamp01, lerp, smoothstep, DEG } from '../core/util.js';
import { isLowEnd } from '../core/config.js';
import { createCloudNoise, createWaveNoise } from './skyNoise.js';
import { createPalette, SUN_SWITCH_ELEV } from './skyPalette.js';
import { createSkyUniforms, createSkyDome } from './skyDome.js';
import { createOcean } from './ocean.js';
import { createWeather, WEATHER_TYPES } from './weather.js';
import { createRain } from './weatherRain.js';
import { createSkyPhoto } from './skyPhoto.js';
import { installAtmosphere, resetAtmosphere, ATMO, ATMO_CLOUD_PERIOD } from './skyAtmo.js';
import { SKYLINE_FOG_CAP as SKYLINE_CAP } from '../core/lod.js';
import { installCityLights, createCityLights } from '../fx/cityLights.js';

const SUNRISE = 5.8;                 // hours: the sun crosses the horizon due east
const SUNSET = 19.7;                 // ... and due west, over the sea
const SUN_TILT = 25 * DEG;           // culmination leans south (+Z)
const MOON_TILT = 38 * DEG;
const MOON_LEAD = 0.25;              // rad: the moon is already up when the sun sets
const NIGHT_START_Y = Math.sin(2 * DEG);
const NIGHT_FULL_Y = Math.sin(-12 * DEG);
const LIGHT_MIN_Y = 0.14;            // lowest light elevation used for shading (keeps shadows finite)
const SEA_LEVEL = -0.5;
const ENV_MIN_INTERVAL = 6;          // seconds (real time) between reflection-probe refreshes
const ENV_ANGLE_COS = Math.cos(3.5 * DEG);
const START_TIME = 17.5;
const PHOTO_ON_LOW = false;          // measured ~10-15 % more expensive per frame (tests/harness/sky_cost.js): 'low' keeps the procedural sky
const PHOTO_STAR_GAIN = 0.75;        // the night photograph already carries a faint star field

/** Sun orbit angle: 0 at sunrise (east), PI at sunset (west), PI..2PI below the horizon. */
function sunAngle(h) {
  if (h >= SUNRISE && h <= SUNSET) return ((h - SUNRISE) / (SUNSET - SUNRISE)) * Math.PI;
  const night = 24 - (SUNSET - SUNRISE);
  const since = h > SUNSET ? h - SUNSET : h + 24 - SUNSET;
  return Math.PI + (since / night) * Math.PI;
}
function orbit(angle, tilt, out) {
  const s = Math.sin(angle);
  return out.set(Math.cos(angle), s * Math.cos(tilt), s * Math.sin(tilt));
}
const wrap01 = (v) => v - Math.floor(v);

export function createSky(game) {
  const scene = game.scene;
  const palette = createPalette();

  // ---- objects that other modules may bind to right after creation
  const sunDirection = new THREE.Vector3(-0.6, 0.5, 0.3).normalize();
  const sunVector = new THREE.Vector3();
  const moonVector = new THREE.Vector3();
  const wind = new THREE.Vector3(2.9, 0, 0.8);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.name = 'sky-sun';
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
  hemi.name = 'sky-hemi';
  const fog = new THREE.Fog(0x8fb4d4, 60, 480);
  const uniforms = {
    time: { value: 0 },
    night: { value: 0 },
    wetness: { value: 0 },
    rain: { value: 0 },
    wind: { value: wind },
    sunDir: { value: sunDirection },
    sunColor: { value: new THREE.Color(1, 1, 1) },
    fogColor: { value: fog.color },
    ambient: { value: new THREE.Color(0.5, 0.6, 0.8) },
    lightning: { value: 0 },
    cloudShadow: { value: 0 },
    cityGlow: { value: new THREE.Color(0, 0, 0) },
  };
  installAtmosphere();
  installCityLights();
  const cityLights = createCityLights(game);
  const atmoCloud = [0.37, 0.71];
  let atmoOn = true;       // wrapped cloud-shadow drift (noise cells)
  const weather = createWeather(game, { wind });

  // ---- lazily built render resources (init)
  let cloudTex = null, waveTex = null, skyU = null, dome = null, ocean = null, rain = null;
  let envScene = null, cubeRT = null, cubeCam = null, pmrem = null, pmremRT = null;
  let envPhase = 0, envTime = -1e9, envLuma = 0.3, envHas = false, envForce = true;
  const envSun = new THREE.Vector3();
  let envCover = -1, envDark = -1, envFog = -1;
  let photo = null, photoOn = false, photoEnabled = true;
  let envPhotoA = '', envPhotoB = '', envPhotoT = 0, envPhotoO = 0;
  const photoIn = { hour: 0, sunVector: null, moonVector: null, cover: 0, fog: 0, target: 0.3, prefetchOvercast: false };
  const _pc = new THREE.Color();
  let built = false;
  const offs = [];

  // ---- scratch
  const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _fwd = new THREE.Vector3(1, 0, 0);
  const _focus = new THREE.Vector3(), _snapped = new THREE.Vector3();
  const _rainColor = new THREE.Color();
  const UP = new THREE.Vector3(0, 1, 0);
  let focusFrame = -10;
  let shadowSize = 70, shadowTexel = 0.1, lightDist = 270;
  let lastHour = Math.floor(START_TIME);
  let lastValidTime = START_TIME;
  let pixelAngle = 0.002;
  const cloudOff = [0.13, 0.57, 0.71, 0.29];
  const palIn = { sunY: 0, moonY: 0, dawn: 0, cover: 0, dark: 0, fog: 0, flash: 0 };

  // ------------------------------------------------------------------ astronomy + colour script
  function evalHorizon(dx, dz, out) {
    // mirrors skyBase() in skyDome.js for a horizontal direction
    const az0 = (dx * skyAzX + dz * skyAzZ) * 0.5 + 0.5;
    const az = az0 * az0 * (0.35 + 0.65 * az0);
    const a = palette.horAway, b = palette.horSun, g = palette.glow, m = palette.moonGlow;
    const sd = Math.max(dx * sunVector.x + dz * sunVector.z, 0);
    const s8 = Math.pow(sd, 8), s64 = Math.pow(sd, 64);
    const gs = s8 * 0.085 + s64 * 0.20;
    const md = Math.max(dx * moonVector.x + dz * moonVector.z, 0);
    const m8 = Math.pow(md, 8), m32 = Math.pow(md, 32);
    const ms = m8 + m32 * 2.5 + Math.pow(md, 128) * 5;
    out.r = a.r + (b.r - a.r) * az + g.r * gs + m.r * ms;
    out.g = a.g + (b.g - a.g) * az + g.g * gs + m.g * ms;
    out.b = a.b + (b.b - a.b) * az + g.b * gs + m.b * ms;
    return out;
  }
  let skyAzX = -1, skyAzZ = 0;

  /** Recompute everything that depends on time / weather (no time advance). Safe before init. */
  function recompute() {
    const h = sky.timeOfDay;
    const a = sunAngle(h);
    orbit(a, SUN_TILT, sunVector);
    orbit(a - Math.PI + MOON_LEAD, MOON_TILT, moonVector);
    sky.sunElevation = Math.asin(clamp(sunVector.y, -1, 1));
    const night = smoothstep(NIGHT_START_Y, NIGHT_FULL_Y, sunVector.y);
    sky.nightFactor = night;
    sky.isNight = night > 0.5;

    const wp = weather.p;
    palIn.sunY = sunVector.y; palIn.moonY = moonVector.y; palIn.dawn = h < 12.75 ? 1 : 0;
    palIn.cover = wp.cover; palIn.dark = wp.dark; palIn.fog = wp.fog; palIn.flash = weather.flash;
    palette.update(palIn);
    const hl = Math.hypot(sunVector.x, sunVector.z);
    if (hl > 1e-3) { skyAzX = sunVector.x / hl; skyAzZ = sunVector.z / hl; }

    // --- photographic sky: blend + normalise the keyframes for this moment
    let usePhoto = false;
    if (built && photo && photoEnabled && photo.available && (PHOTO_ON_LOW || !isLowEnd(game.quality))) {
      photoIn.hour = h; photoIn.sunVector = sunVector; photoIn.moonVector = moonVector;
      photoIn.cover = wp.cover; photoIn.fog = wp.fog; photoIn.target = palette.luma;
      photoIn.prefetchOvercast = weather.type !== 'clear';
      photo.update(photoIn);
      usePhoto = photo.active;
    }
    if (built && usePhoto !== photoOn) {
      photoOn = usePhoto;
      dome.setPhoto(usePhoto);
      ocean.setPhoto(usePhoto);
      envForce = true;
    }
    sky.photoActive = usePhoto;

    // --- directional light: sun by day, moon by night; both are exactly 0 at the hand-over
    const useSun = palette.elevation > SUN_SWITCH_ELEV;
    const src = useSun ? sunVector : moonVector;
    const ly = Math.max(src.y, LIGHT_MIN_Y);
    const sh = Math.hypot(src.x, src.z);
    const k = sh > 1e-4 ? Math.sqrt(1 - ly * ly) / sh : 0;
    sunDirection.set(src.x * k, ly, src.z * k);
    if (k === 0) sunDirection.set(0, 1, 0);
    const flash = weather.flash;
    const lc = useSun ? palette.sunLight : palette.moonLight;
    sun.color.setRGB(lerp(lc.r, 0.78, flash * 0.7), lerp(lc.g, 0.85, flash * 0.7), lerp(lc.b, 1.0, flash * 0.7));
    sun.intensity = (useSun ? palette.sunIntensity : palette.moonIntensity) + flash * 1.3;
    hemi.color.copy(palette.hemiSky);
    hemi.groundColor.copy(palette.hemiGround);
    if (usePhoto) {
      // ambient chroma from the photographed sky, at the luminance the light rig is tuned for
      photo.irradiance(_pc);
      const lp = _pc.r * 0.2126 + _pc.g * 0.7152 + _pc.b * 0.0722;
      if (lp > 1e-6) {
        const hs = hemi.color, hg = hemi.groundColor;
        const ls = hs.r * 0.2126 + hs.g * 0.7152 + hs.b * 0.0722;
        const lg = hg.r * 0.2126 + hg.g * 0.7152 + hg.b * 0.0722;
        // (wave 3 lighting pass: 0.85 → 0.6 by day — the photographed fill was a saturated blue that turned every shadow blue)
        const ks = (0.6 - 0.2 * night) * (1 - flash), kg = 0.35 * (1 - night) * (1 - flash);
        hs.r += (_pc.r * ls / lp - hs.r) * ks; hs.g += (_pc.g * ls / lp - hs.g) * ks; hs.b += (_pc.b * ls / lp - hs.b) * ks;
        hg.r += (_pc.r * lg / lp - hg.r) * kg; hg.g += (_pc.g * lg / lp - hg.g) * kg; hg.b += (_pc.b * lg / lp - hg.b) * kg;
      }
    }
    hemi.intensity = palette.hemiIntensity;
    placeLight();

    // --- fog: horizon colour in the viewing direction (cheap directional in-scattering)
    const cam = game.camera;
    const e = cam.matrixWorld.elements;
    const fx = -e[8], fz = -e[10];
    const fl = Math.hypot(fx, fz);
    if (fl > 0.05) _fwd.set(fx / fl, 0, fz / fl);
    if (usePhoto) photo.horizon(_fwd.x, _fwd.z, fog.color);
    else {
      evalHorizon(_fwd.x, _fwd.z, fog.color);
      // the procedural horizon is a saturated sky blue; real haze over a city is greyer — desaturate it so the
      // far shore / skyline fades into a believable haze instead of flat blue cut-outs (low-end sky path)
      // (wave 3 fog pass: less at night, so the night haze stays a deep blue instead of turning grey)
      const fc = fog.color, lum = fc.r * 0.2126 + fc.g * 0.7152 + fc.b * 0.0722, k = 0.3 * (1 - 0.7 * night);
      fc.r += (lum - fc.r) * k; fc.g += (lum - fc.g) * k; fc.b += (lum - fc.b) * k;
    }
    fog.color.add(uniforms.cityGlow.value);
    const dd = Math.max(game.quality.viewCap ? 20 : 60, game.quality.drawDistance || 480);
    const far = wp.haze > 1e-6 ? Math.min(dd, 1 / wp.haze) : dd;
    const clear = 1 - clamp01(wp.fog);
    fog.far = far;
    // short user view distance: the camera clips at the fog wall (camera.js), the dome is not drawn, the clear colour
    // (scene.background = fog.color) is the whiteout behind the fog
    if (dome && dome.mesh) dome.mesh.visible = !(game.quality.viewCap && (game.quality.drawDistance || 480) <= 250);
    fog.near = far * (0.01 + 0.32 * clear * clear);   // (fog pass: later start, still opaque at far — honest, tone-mapped fog read too milky)

    // --- exposure
    sky.exposure = palette.exposure;
    game.renderer.toneMappingExposure = palette.exposure;

    // --- public state + shared uniforms
    sky.rain = wp.rain;
    sky.wetness = weather.wetness;
    sky.lightning = flash;
    uniforms.time.value = game.time.elapsed;
    uniforms.night.value = night;
    uniforms.wetness.value = weather.wetness;
    uniforms.rain.value = wp.rain;
    uniforms.sunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
    uniforms.ambient.value.copy(hemi.color).multiplyScalar(hemi.intensity);
    uniforms.lightning.value = flash;
    updateAtmosphere(usePhoto, night, wp, h);

    if (!built) return;
    // --- dome / ocean / probe uniforms
    skyU.uZenith.value.copy(palette.zenith);
    skyU.uUpper.value.copy(palette.upper);
    skyU.uMidSun.value.copy(palette.midSun);
    skyU.uMidAway.value.copy(palette.midAway);
    skyU.uHorSun.value.copy(palette.horSun);
    skyU.uHorAway.value.copy(palette.horAway);
    skyU.uGlow.value.copy(palette.glow);
    skyU.uSunDir.value.copy(sunVector);
    skyU.uSunAz.value.set(skyAzX, skyAzZ);
    skyU.uMoonDir.value.copy(moonVector);
    skyU.uMoonGlow.value.copy(palette.moonGlow);
    skyU.uCloudLit.value.copy(palette.cloudLit);
    skyU.uCloudShade.value.copy(palette.cloudShade);
    skyU.uSunDisc.value.copy(palette.sunDisc);
    skyU.uMoonDisc.value.copy(palette.moonDisc);
    skyU.uEnvGround.value.copy(palette.envGround);
    skyU.uCityGlow.value.copy(uniforms.cityGlow.value);
    const ov = palette.overcast;
    skyU.uCloudA.value.set(0.68 - 0.44 * wp.cover - 0.10 * wp.dark, lerp(0.10, 0.22, ov), (0.92 + 0.08 * ov) * (1 - 0.8 * wp.fog), wp.cirrus);
    skyU.uFlash.value.set(weather.flashDir.x, weather.flashDir.y, weather.flashDir.z, flash);
    skyU.uStars.value.x = palette.stars;
    skyU.uPhotoMisc.value.y = PHOTO_STAR_GAIN;
    skyU.uStars.value.z = 0.0215 * (1 + 0.45 * (1 - smoothstep(0, 0.45, sunVector.y)));   // the low sun looks bigger

    const ou = ocean.uniforms;
    ou.uWaterDeep.value.copy(palette.waterDeep);
    ou.uWaterShallow.value.copy(palette.waterShallow);
    ou.uFoamColor.value.copy(palette.foam);
    ou.uFogRange.value.set(fog.near, fog.far);
    ou.uOcean.value.set(lerp(0.55, 1.45, wp.sea), lerp(0.66, 0.34, wp.sea), wp.rain, 0);
    const el = palette.elevation;
    if (el > -3) {
      // sun glitter, gone by the time the disc is under the horizon
      const gk = 0.075 * smoothstep(-2, 1.5, el);
      ou.uLightDir.value.copy(sunVector);
      if (ou.uLightDir.value.y < 0.02) { ou.uLightDir.value.y = 0.02; ou.uLightDir.value.normalize(); }
      ou.uGlitter.value.copy(palette.sunDisc).multiplyScalar(gk);
    } else {
      const gk = 0.55 * smoothstep(-4, -9, el);
      ou.uLightDir.value.copy(moonVector);
      if (ou.uLightDir.value.y < 0.02) { ou.uLightDir.value.y = 0.02; ou.uLightDir.value.normalize(); }
      ou.uGlitter.value.copy(palette.moonDisc).multiplyScalar(gk);
    }
    const cl = palette.cloudLit, cs = palette.cloudShade;
    ou.uCloudRefl.value.set(cl.r * 0.4 + cs.r * 0.6, cl.g * 0.4 + cs.g * 0.6, cl.b * 0.4 + cs.b * 0.6,
      (ov * 0.85 + (1 - ov) * wp.cover * 0.25) * (1 - 0.8 * wp.fog));

    // reflections follow the sky brightness between probe refreshes (and on presets that never refresh)
    if (envHas) scene.environmentIntensity = clamp(palette.luma / envLuma, 0.05, 4);
  }

  // ------------------------------------------------------------------ atmosphere (skyAtmo.js)
  const _ta = new THREE.Color(), _tb = new THREE.Color();
  function updateAtmosphere(usePhoto, night, wp, hour) {
    const A = ATMO, q = game.quality || {};
    const el = palette.elevation;
    // horizon colours toward / away from the sun's azimuth (what skyBase() / the photo dome show at h = 0)
    if (usePhoto) {
      photo.horizon(skyAzX, skyAzZ, _ta); photo.horizon(-skyAzX, -skyAzZ, _tb);
      A.glow.x = palette.glow.r * 0.35; A.glow.y = palette.glow.g * 0.35; A.glow.z = palette.glow.b * 0.35;
    } else {
      _ta.copy(palette.horSun); _tb.copy(palette.horAway);
      A.glow.x = palette.glow.r; A.glow.y = palette.glow.g; A.glow.z = palette.glow.b;
    }
    A.sun.x = sunVector.x; A.sun.y = sunVector.y; A.sun.z = sunVector.z; A.sun.w = atmoOn ? 1 : 0;
    A.toward.x = _ta.r; A.toward.y = _ta.g; A.toward.z = _ta.b;
    A.away.x = _tb.r; A.away.y = _tb.g; A.away.z = _tb.b;
    // height fog: a thin coastal haze, thicker with a low sun, morning mist, rain murk and fog banks
    const low = 1 - smoothstep(3, 28, el);
    const mist = hour < 12.75 ? smoothstep(-8, 1, el) * (1 - smoothstep(9, 22, el)) : 0;
    A.toward.w = 1 / 12000 + low * (1 / 6000) + mist * (1 / 800) + wp.rain * (1 / 230) + wp.fog * (1 / 90) + night * (1 / 8000);
    A.away.w = 1 / lerp(lerp(36, 28, mist), 22, wp.fog);
    // in-scattered sun light in the haze: strongest at golden hour, gone at night / under a thick deck
    const lit = (1 - night) * (1 - 0.75 * palette.overcast) * (1 - weather.flash);
    const sk = lit * (0.02 + 0.10 * low + 0.08 * mist) / Math.max(0.5, palette.exposure);
    A.scatter.x = sun.color.r * sun.intensity * sk; A.scatter.y = sun.color.g * sun.intensity * sk; A.scatter.z = sun.color.b * sun.intensity * sk;
    // city lights reflected by the haze and the low cloud base
    const murk = Math.max(wp.cover * 0.7, wp.rain, wp.fog);
    const cg = night * (0.30 + 0.70 * murk) * 0.034;
    uniforms.cityGlow.value.setRGB(cg * 1.0, cg * 0.56, cg * 0.30);
    // anchor the per-pixel horizon colour on the forward fog colour (what three's plain fog showed straight ahead,
    // city glow included): the view direction keeps its look, the sides shift warm toward / blue away from the sun
    let az = (_fwd.x * skyAzX + _fwd.z * skyAzZ) * 0.5 + 0.5;
    az = az * az * (0.35 + 0.65 * az);
    const sd = Math.max(_fwd.x * sunVector.x + _fwd.z * sunVector.z, 0);
    const s8 = Math.pow(sd, 8), gk = s8 * 0.085 + Math.pow(sd, 64) * 0.20;
    A.city.x = fog.color.r - (_tb.r + (_ta.r - _tb.r) * az + A.glow.x * gk);
    A.city.y = fog.color.g - (_tb.g + (_ta.g - _tb.g) * az + A.glow.y * gk);
    A.city.z = fog.color.b - (_tb.b + (_ta.b - _tb.b) * az + A.glow.z * gk);
    // drifting cloud shadows: broken cloud casts them, a full deck (or night) does not
    const cover = wp.cover;
    const cs = (isLowEnd(q) ? 0 : 1) * (1 - night) * smoothstep(0.05, 0.35, cover) * (1 - 0.8 * smoothstep(0.82, 1, cover)) * (1 - 0.6 * wp.fog);
    A.cloud.z = atmoOn ? cs * 0.62 : 0;
    A.cloud.w = lerp(0.54, 0.36, clamp01((cover - 0.2) / 0.75));
    A.cloud.x = atmoCloud[0]; A.cloud.y = atmoCloud[1];
    A.misc.y = sun.castShadow ? 0.40 : 0.5;
    uniforms.cloudShadow.value = A.cloud.z;
    // skyline proxies (core/lod.js): fully fogged before they are dropped, bases sink into the ground haze
    const lod = game.lod, pr = lod && !lod.isStub && lod.profile ? lod.profile : null;
    const skyEnd = q.viewCap ? fog.far + 3 : Math.max(fog.far * 1.6, (pr && pr.skyline ? Math.max(pr.skyline, q.drawDistance || 0) : 1700) * 0.85);
    A.sky.x = atmoOn ? fog.far : 0; A.sky.y = atmoOn ? skyEnd : 0;
    A.sky.z = SKYLINE_CAP; A.sky.w = 18 + 60 * Math.max(wp.fog, wp.rain * 0.5);
    // sky dome horizon haze band (skyDome.js skyHaze): as high as the far silhouettes, thicker in rain / fog banks
    if (skyU) {
      const hb = skyU.uHazeBand.value;
      hb.x = 0.03 + 0.05 * wp.rain + 0.18 * wp.fog + 0.015 * mist;
      hb.y = atmoOn ? 1 : 0;
      skyU.uSkyAlpha.value = q.postfx ? 0 : 1;   // sky marker only where postfx reads it (composer tiers)
      const camY = Math.max(game.camera.position.y, -2);
      const hz = 1 - Math.exp(-Math.min(30, A.toward.w * fog.far * 2 * Math.exp(-A.away.w * camY)));
      hb.z = Number.isFinite(hz) ? hz : 0;
    }
  }

  // ------------------------------------------------------------------ shadows
  function configureShadows() {
    const q = game.quality;
    const on = !!q.shadows && q.shadowMapSize > 0 && q.shadowDistance > 0;
    const sh = sun.shadow;
    if (sh.map) { sh.map.dispose(); sh.map = null; }
    sun.castShadow = on;
    if (!on) return;
    shadowSize = q.shadowDistance;
    const size = q.shadowMapSize;
    shadowTexel = (2 * shadowSize) / size;
    lightDist = shadowSize + 200;                  // room for towers between the light and the focus
    const c = sh.camera;
    c.left = -shadowSize; c.right = shadowSize; c.top = shadowSize; c.bottom = -shadowSize;
    c.near = 1; c.far = lightDist + shadowSize + 40;
    c.updateProjectionMatrix();
    sh.mapSize.set(size, size);
    // back faces are rendered into the map, so only a hair of bias is needed (no peter-panning under cars)
    sh.bias = -(shadowTexel * 0.35) / (c.far - c.near);
    sh.normalBias = shadowTexel * 0.55;
    // softer penumbra on the PCF path (phones; same tap count, wider offsets — PCFSoft ignores it)
    sh.radius = 2;
    sh.needsUpdate = true;
  }

  /** Put the light on the focus point, snapped to shadow-map texels in light space (no shimmer while moving). */
  function placeLight() {
    if (game.time.frame - focusFrame > 2) {
      // nobody is steering the shadow focus: follow the camera
      const cam = game.camera;
      _focus.set(cam.position.x + _fwd.x * Math.min(shadowSize * 0.4, 24), 0, cam.position.z + _fwd.z * Math.min(shadowSize * 0.4, 24));
    }
    _snapped.copy(_focus);
    if (sun.castShadow) {
      _x.crossVectors(UP, sunDirection);
      const xl = _x.length();
      if (xl > 1e-4) {
        _x.multiplyScalar(1 / xl);
        _y.crossVectors(sunDirection, _x);
        const fx = Math.round(_focus.dot(_x) / shadowTexel) * shadowTexel;
        const fy = Math.round(_focus.dot(_y) / shadowTexel) * shadowTexel;
        const fz = _focus.dot(sunDirection);
        _snapped.set(
          _x.x * fx + _y.x * fy + sunDirection.x * fz,
          _x.y * fx + _y.y * fy + sunDirection.y * fz,
          _x.z * fx + _y.z * fy + sunDirection.z * fz,
        );
      }
    }
    sun.target.position.copy(_snapped);
    sun.position.copy(_snapped).addScaledVector(sunDirection, lightDist);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ reflection probe
  function buildEnvTargets() {
    const size = Math.max(16, game.quality.envMapSize | 0 || 64);
    if (cubeRT && cubeRT.width === size) return;
    if (cubeRT) cubeRT.dispose();
    if (pmremRT) { pmremRT.dispose(); pmremRT = null; }
    cubeRT = new THREE.WebGLCubeRenderTarget(size, {
      type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    cubeRT.texture.name = 'sky-env-cube';
    cubeCam = new THREE.CubeCamera(1, 400, cubeRT);
    envPhase = 0;
    envForce = true;
  }

  function envCapture() {
    cubeCam.update(game.renderer, envScene);
  }
  function envFilter() {
    pmremRT = pmrem.fromCubemap(cubeRT.texture, pmremRT);
    pmremRT.texture.name = 'sky-env-pmrem';
    scene.environment = pmremRT.texture;
    scene.environmentIntensity = 1;
    envLuma = Math.max(1e-4, palette.luma);
    envHas = true;
    envSun.copy(sunVector);
    envCover = weather.p.cover; envDark = weather.p.dark; envFog = weather.p.fog;
    if (photo) { const sg = photo.signature; envPhotoA = sg.a; envPhotoB = sg.b; envPhotoT = sg.t; envPhotoO = sg.o; }
    envTime = game.time.realElapsed;
    sky.envRefreshCount++;
  }
  function envStale() {
    if (!envHas) return true;
    if (weather.flash > 0.02) return false;                      // never bake a lightning flash into the probe
    if (envSun.dot(sunVector) < ENV_ANGLE_COS) return true;
    const p = weather.p;
    if (Math.abs(p.cover - envCover) > 0.07 || Math.abs(p.dark - envDark) > 0.07 || Math.abs(p.fog - envFog) > 0.08) return true;
    if (photoOn) {
      const sg = photo.signature;
      if (sg.a !== envPhotoA || sg.b !== envPhotoB || Math.abs(sg.t - envPhotoT) > 0.2 || Math.abs(sg.o - envPhotoO) > 0.15) return true;
    }
    const ratio = palette.luma / envLuma;
    return ratio > 1.3 || ratio < 0.77;
  }
  /** Two-frame refresh (cube faces, then PMREM) so neither step shows up as a hitch. */
  function updateEnv() {
    if (!built || game.contextLost) return;
    if (envPhase === 1) { envFilter(); envPhase = 0; return; }
    const allowed = envForce || (game.quality.envMapUpdate && game.time.realElapsed - envTime >= ENV_MIN_INTERVAL && envStale());
    if (!allowed) return;
    envForce = false;
    envCapture();
    envPhase = 1;
  }

  // ------------------------------------------------------------------ quality / viewport
  function applyQuality() {
    const q = game.quality;
    dome.setLayers(q.cloudLayers || 1);
    ocean.setDetail(q.oceanDetail || 0);
    rain.setCount(q.rainDrops || 300);
    if (photo) photo.setBudget(isLowEnd(q) || q.name === 'medium' ? 3 : 5);
    configureShadows();
    buildEnvTargets();
    onResize();
  }
  function onResize() {
    const v = game.viewport;
    const px = Math.max(120, v.height * v.pixelRatio);
    pixelAngle = (game.camera.fov * DEG) / px;
    if (built) skyU.uStars.value.y = clamp(1.35 * pixelAngle * 72, 0.07, 0.2);
  }

  function emitHour() {
    const hour = Math.floor(sky.timeOfDay) % 24;
    if (hour !== lastHour) { lastHour = hour; game.events.emit('time:hour', { hour }); }
  }
  function sanitizeTime() {
    let t = sky.timeOfDay;
    if (!Number.isFinite(t)) t = lastValidTime;
    t %= 24; if (t < 0) t += 24;
    sky.timeOfDay = t; lastValidTime = t;
  }

  const sky = {
    name: 'sky',
    timeOfDay: START_TIME,
    timeScale: 1,
    timePaused: false,
    sunDirection, sunVector, moonVector, sunElevation: 0,
    nightFactor: 0, isNight: false,
    weather: 'clear', weatherTypes: WEATHER_TYPES,
    rain: 0, wetness: 0, wind, lightning: 0,
    sun, hemi, fog, uniforms,
    exposure: 1,
    seaLevel: SEA_LEVEL,
    ocean: null, dome: null,
    envRefreshCount: 0,
    photoActive: false,
    atmosphere: ATMO,
    cityLights,

    async init() {
      cloudTex = createCloudNoise(isLowEnd(game.quality) ? 128 : 256);
      waveTex = createWaveNoise(128);
      const maxAniso = game.renderer.capabilities.getMaxAnisotropy();
      waveTex.anisotropy = Math.min(4, maxAniso);
      skyU = createSkyUniforms(cloudTex);
      dome = createSkyDome(skyU, { layers: game.quality.cloudLayers || 1 });
      ocean = createOcean({ skyUniforms: skyU, waveTex, level: SEA_LEVEL, detail: game.quality.oceanDetail || 0 });
      rain = createRain({ count: game.quality.rainDrops || 300 });
      ocean.bakeShore(game.world);
      sky.ocean = ocean; sky.dome = dome;

      scene.add(dome.mesh, ocean.mesh, rain.mesh, sun, sun.target, hemi);
      scene.fog = fog;
      scene.background = fog.color;

      envScene = new THREE.Scene();
      envScene.add(dome.envMesh);
      pmrem = new THREE.PMREMGenerator(game.renderer);
      photo = createSkyPhoto(game, skyU);
      built = true;
      applyQuality();

      offs.push(
        game.events.on('quality:changed', () => { applyQuality(); recompute(); }),
        game.events.on('resize', onResize),
        game.events.on('app:contextrestored', () => { envForce = true; envPhase = 0; }),
      );

      recompute();
      // the panoramas for the start time (short timeout: the procedural sky covers a slow disk / network)
      if (photo.available) { await photo.ready(4000); if (!built) return; recompute(); }
      // first probe right away so the very first frame has reflections
      envCapture(); envFilter(); envPhase = 0; envForce = false;
      recompute();
    },

    /** A/B switch for the skyAtmo.js atmosphere (false = three's plain linear fog, no cloud shadows). */
    setAtmosphereEnabled(on) { atmoOn = !!on; recompute(); },
    setPhotoEnabled(on) { photoEnabled = !!on; recompute(); envForce = true; },
    skyReady(timeoutMs = 8000) {
      if (!built || !photo || !photoEnabled) return Promise.resolve(false);
      return photo.ready(timeoutMs).then((ok) => { recompute(); return ok && photo.active; });
    },
    photoStats() { return photo ? { active: photoOn, ...photo.stats() } : { active: false }; },

    /** Set the clock (float hours, wraps). Everything derived is valid immediately. */
    setTime(h) {
      if (!Number.isFinite(+h)) return;
      sky.timeOfDay = +h;
      sanitizeTime();
      emitHour();
      recompute();
    },
    setTimePaused(paused) { sky.timePaused = !!paused; },

    /** Change the weather with a smooth transition (seconds of game time). */
    setWeather(type, transitionSec = 12) {
      if (!weather.set(type, transitionSec)) return;
      sky.weather = type;
      game.events.emit('weather:changed', { weather: type });
      if (transitionSec <= 0) recompute();
    },

    /** Centre of the shadow frustum (cameraRig calls this every frame). */
    setShadowFocus(position) {
      if (!position || !Number.isFinite(position.x + position.y + position.z)) return;
      _focus.copy(position);
      focusFrame = game.time.frame;
      placeLight();
    },

    refreshEnvironment() {
      if (!built || game.contextLost) return;
      envCapture(); envFilter(); envPhase = 0; envForce = false;
    },
    rebakeShore() { return built ? ocean.bakeShore(game.world) : false; },

    update(dt) {
      if (!(dt >= 0)) dt = 0;
      // somebody assigned sky.weather directly: treat it like setWeather()
      if (sky.weather !== weather.type) {
        if (weather.set(sky.weather, 12)) game.events.emit('weather:changed', { weather: weather.type });
        else sky.weather = weather.type;
      }
      sanitizeTime();
      if (!sky.timePaused && Number.isFinite(sky.timeScale)) {
        sky.timeOfDay += (dt * sky.timeScale) / 60;
        sanitizeTime();
      }
      emitHour();

      weather.update(dt, (1 - sky.nightFactor) * (1 - palette.overcast));
      recompute();
      if (!built) return;

      // clouds drift downwind; the detail layer runs ahead a little so the shapes keep evolving
      const cs = 0.0006 * dt;
      cloudOff[0] = wrap01(cloudOff[0] - wind.x * cs);
      cloudOff[1] = wrap01(cloudOff[1] - wind.z * cs);
      cloudOff[2] = wrap01(cloudOff[2] - wind.x * cs * 4.6);
      cloudOff[3] = wrap01(cloudOff[3] - wind.z * cs * 4.6);
      skyU.uCloudOff.value.set(cloudOff[0], cloudOff[1], cloudOff[2], cloudOff[3]);
      // cloud shadows travel downwind at ~the wind speed of the cloud layer (cells = metres / 260)
      const ak = (dt * 2.2) / 260;
      atmoCloud[0] = (atmoCloud[0] - wind.x * ak) % ATMO_CLOUD_PERIOD; if (atmoCloud[0] < 0) atmoCloud[0] += ATMO_CLOUD_PERIOD;
      atmoCloud[1] = (atmoCloud[1] - wind.z * ak) % ATMO_CLOUD_PERIOD; if (atmoCloud[1] < 0) atmoCloud[1] += ATMO_CLOUD_PERIOD;

      ocean.advance(dt, wind, 1);

      const wp = weather.p;
      const fc = fog.color, flash = weather.flash;
      _rainColor.setRGB(
        fc.r * 0.55 + hemi.color.r * hemi.intensity * 0.30 + 0.02 + flash * 0.5,
        fc.g * 0.55 + hemi.color.g * hemi.intensity * 0.30 + 0.025 + flash * 0.55,
        fc.b * 0.55 + hemi.color.b * hemi.intensity * 0.30 + 0.03 + flash * 0.6,
      );
      rain.update(dt, wp.rain, wind, game.camera, pixelAngle, _rainColor);

      updateEnv();
    },

    /** City lights follow the camera of THIS frame (cameraRig moved it in its lateUpdate / the harness placed it). */
    lateUpdate() { cityLights.update(); },

    dispose() {
      cityLights.dispose();
      for (const off of offs) off();
      offs.length = 0;
      scene.remove(sun, sun.target, hemi);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (scene.fog === fog) scene.fog = null;
      if (scene.background === fog.color) scene.background = null;
      if (!built) return;
      built = false;
      scene.remove(dome.mesh, ocean.mesh, rain.mesh);
      if (pmremRT && scene.environment === pmremRT.texture) { scene.environment = null; scene.environmentIntensity = 1; }
      dome.dispose(); ocean.dispose(); rain.dispose();
      if (photo) { photo.dispose(); photo = null; }
      photoOn = false; sky.photoActive = false;
      cloudTex.dispose(); waveTex.dispose();
      if (cubeRT) cubeRT.dispose();
      if (pmremRT) pmremRT.dispose();
      pmrem.dispose();
      cubeRT = pmremRT = pmrem = cubeCam = envScene = null;
      envHas = false;
      sky.ocean = null; sky.dome = null;
      resetAtmosphere();
    },
  };

  recompute();
  return sky;
}
