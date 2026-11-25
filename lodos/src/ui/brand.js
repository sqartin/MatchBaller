// Brand assets for LODOS, hand-drawn as SVG strings (no DOM work at import: tools/shell.mjs imports this file in Node).
//   logoSVG(uid) / LOGO_SVG   wordmark lockup: chamfered heavy letters cut by three wind slits, sitting on a brass skyline rule
//                   (mosque domes + minarets, Galata tower, the Boğaz suspension bridge). Letters use currentColor,
//                   the skyline uses var(--accent) (class "lg-sky").  viewBox 600 × 192.
//   STUDIO_SVG      fictional studio mark "Poyraz" (the north-east wind, lodos's counterpart): compass ring + NE arrow.
//   KEYART_SVG      full-bleed dusk key art for the boot / loading screen (sky, Asian shore, bridge, Old City skyline,
//                   ferry, water reflections). viewBox 1600 × 900, slices to cover.
//   STUDIO_NAME, STUDIO_FULL, COPYRIGHT
export const STUDIO_NAME = 'Poyraz';
export const STUDIO_FULL = 'Poyraz Oyun Stüdyosu';
export const COPYRIGHT = '© 2026 Poyraz Oyun Stüdyosu';

// ---- wordmark: L O D O S (cap height 100, y 30..130), evenodd counters
const LETTERS = [
  'M19 30H45V104H97V130H19Z',
  'M133 30H201L223 52V108L201 130H133L111 108V52ZM145 56L137 64V96L145 104H189L197 96V64L189 56Z',
  'M237 30H311L341 60V100L311 130H237ZM263 56V104H299L315 88V72L299 56Z',
  'M377 30H445L467 52V108L445 130H377L355 108V52ZM389 56L381 64V96L389 104H433L441 96V64L433 56Z',
  'M503 30H581V56H507V67H559L581 89V108L559 130H481V104H555V93H503L481 71V52Z',
].join('');
// tapered wind slits (cut out of the letters through a mask)
const SLITS = 'M0 78.5H262L318 81L262 83.5H0Z M600 43.5H392L336 46L392 48.5H600Z M0 115.5H128L176 118L128 120.5H0Z';

// ---- skyline rule (baseline y 182)
const SKY_FILL = [
  // mosque: drum, main dome, half domes, finial base
  'M98 182V160H142V182Z', 'M98 160A22 22 0 0 1 142 160Z', 'M73 182V170H99V182Z', 'M73 170A13 13 0 0 1 99 170Z',
  'M141 182V170H167V182Z', 'M141 170A13 13 0 0 1 167 170Z', 'M84 182V176H156V182Z',
  // minarets (shaft, balcony, cone)
  'M50 182V128H54V182Z', 'M48 145H56V148H48Z', 'M50 128L52 112L54 128Z',
  'M186 182V128H190V182Z', 'M184 145H192V148H184Z', 'M186 128L188 112L190 128Z',
  // low city blocks
  'M200 182V173H214V182Z', 'M216 182V176H232V182Z', 'M236 182V170H246V182Z', 'M250 182V175H270V182Z', 'M272 182V171H284V182Z',
  // Galata tower
  'M291 182V142H309V182Z', 'M288 142H312V146H288Z', 'M289 142L300 118L311 142Z',
  'M318 182V172H334V182Z', 'M338 182V176H356V182Z', 'M360 182V169H368V182Z', 'M372 182V174H392V182Z', 'M396 182V177H418V182Z',
  // bridge towers + deck
  'M452 182V136H455.5V182Z', 'M457.5 182V136H461V182Z', 'M562 182V136H565.5V182Z', 'M567.5 182V136H571V182Z', 'M428 171H592V173.6H428Z',
].join('');
let hangers = '';
for (let x = 470; x <= 555; x += 9.5) {
  const t = (x - 461) / (562 - 461), y = (1 - t) * (1 - t) * 137 + 2 * (1 - t) * t * 178 + t * t * 137;
  hangers += `M${x.toFixed(1)} ${y.toFixed(1)}V171`;
}
const SKY_STROKE = `M428 168L458 137Q511 219 566 137L592 168 M120 138V130 ${hangers}`;

/** Wordmark lockup; uid keeps the mask id unique when several copies live in the document. */
export function logoSVG(uid = 'lg') {
  return `<svg class="lg" viewBox="0 0 600 192" role="img" aria-label="LODOS" focusable="false">
<defs><mask id="${uid}-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="600" height="192"><rect width="600" height="192" fill="#fff"/><path d="${SLITS}" fill="#000"/></mask></defs>
<path class="lg-word" d="${LETTERS}" fill="currentColor" fill-rule="evenodd" mask="url(#${uid}-cut)"/>
<g class="lg-sky" fill="var(--accent, #e2a640)"><path d="${SKY_FILL}"/><path d="${SKY_STROKE}" fill="none" stroke="var(--accent, #e2a640)" stroke-width="1.6"/><path d="M19 181H581V183.4H19Z"/></g>
</svg>`;
}
export const LOGO_SVG = logoSVG('lg-boot');

export const STUDIO_SVG = `<svg class="st-mark" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
<g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="square">
<circle cx="60" cy="60" r="44"/><path d="M60 6V22"/>
<path d="M86 34L46 74" stroke-width="7"/><path d="M42 58V78H62" stroke-width="7"/></g>
<circle cx="86" cy="34" r="6" fill="var(--accent, #e2a640)"/>
</svg>`;

// ---- key art (dusk over the Golden Horn / Boğaz). Silhouettes are absolute paths in a 1600 × 900 frame.
function mosque(cx, base, s) {
  // a cascade of domes with four minarets, scaled around (cx, base)
  const p = (x, y) => `${(cx + x * s).toFixed(1)} ${(base - y * s).toFixed(1)}`;
  const dome = (x, w, y) => `M${p(x - w, y)}A${(w * s).toFixed(1)} ${(w * s * 0.92).toFixed(1)} 0 0 1 ${p(x + w, y)}Z`;
  const block = (x0, x1, y) => `M${p(x0, 0)}V${(base - y * s).toFixed(1)}H${(cx + x1 * s).toFixed(1)}V${base}Z`;
  const minaret = (x, h) => `M${p(x - 2.2, 0)}V${(base - h * s).toFixed(1)}L${p(x, h + 26)}L${p(x + 2.2, h)}V${base}Z M${p(x - 4, h * 0.72)}h${(8 * s).toFixed(1)}v${(3 * s).toFixed(1)}h${(-8 * s).toFixed(1)}Z M${p(x - 3.6, h * 0.45)}h${(7.2 * s).toFixed(1)}v${(3 * s).toFixed(1)}h${(-7.2 * s).toFixed(1)}Z`;
  return [block(-70, 70, 30), dome(0, 34, 52), block(-34, 34, 52), dome(-46, 20, 30), dome(46, 20, 30), dome(-74, 12, 22), dome(74, 12, 22),
    block(-86, 86, 22), `M${p(-1, 86)}h${(2 * s).toFixed(1)}v${(-12 * s).toFixed(1)}h${(-2 * s).toFixed(1)}Z`,
    minaret(-98, 120), minaret(98, 120), minaret(-62, 96), minaret(62, 96)].join('');
}
function houses(x0, x1, base, seed) {
  let d = '', x = x0, r = seed;
  while (x < x1) {
    r = (r * 9301 + 49297) % 233280;
    const w = 14 + (r % 26), hgt = 10 + ((r >> 3) % 30);
    d += `M${x} ${base}V${base - hgt}H${x + w}V${base}Z`;
    x += w + (r % 3);
  }
  return d;
}
let lights = '';
for (let i = 0; i < 34; i++) { const x = 270 + i * 31 + ((i * 37) % 13); lights += `M${x} ${662 + ((i * 53) % 9)}h${3 + (i % 3)}v2h-${3 + (i % 3)}Z`; }
let refl = '';
for (let i = 0; i < 26; i++) { const y = 700 + i * 8 + i * i * 0.35, w = 180 - i * 5 + ((i * 41) % 40); refl += `M${1080 - w / 2 + ((i * 29) % 30)} ${y.toFixed(0)}h${w}v${1 + (i % 2)}h-${w}Z`; }
let bridgeH = '';
for (let x = 700; x <= 1185; x += 22) {
  const t = (x - 660) / (1230 - 660), y = (1 - t) * (1 - t) * 412 + 2 * (1 - t) * t * 590 + t * t * 412;
  bridgeH += `M${x} ${y.toFixed(1)}V556`;
}
export const KEYART_SVG = `<svg class="ka" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
<defs>
<linearGradient id="ka-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#070a14"/><stop offset=".38" stop-color="#1b1830"/><stop offset=".56" stop-color="#4a2638"/><stop offset=".68" stop-color="#a5482c"/><stop offset=".735" stop-color="#e98d3c"/></linearGradient>
<radialGradient id="ka-sun" cx="1080" cy="640" r="420" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffcf7a" stop-opacity=".95"/><stop offset=".18" stop-color="#f08a3a" stop-opacity=".55"/><stop offset="1" stop-color="#f08a3a" stop-opacity="0"/></radialGradient>
<linearGradient id="ka-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2030"/><stop offset=".25" stop-color="#140f1c"/><stop offset="1" stop-color="#050509"/></linearGradient>
<linearGradient id="ka-vig" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#07080b" stop-opacity=".6"/><stop offset=".3" stop-color="#07080b" stop-opacity="0"/><stop offset=".72" stop-color="#07080b" stop-opacity="0"/><stop offset="1" stop-color="#07080b" stop-opacity=".92"/></linearGradient>
</defs>
<rect width="1600" height="900" fill="url(#ka-sky)"/>
<rect width="1600" height="900" fill="url(#ka-sun)"/>
<path d="M0 600C160 586 300 574 470 580S760 560 900 572 1240 548 1400 566 1560 560 1600 556V700H0Z" fill="#2a1a2c"/>
<g fill="#160f1d"><path d="M660 412V600H668V412ZM1222 412V600H1230V412Z"/><path d="M560 556H1330V562H560Z"/></g>
<path d="M560 520L664 412Q945 768 1226 412L1330 520" fill="none" stroke="#160f1d" stroke-width="3"/>
<path d="${bridgeH}" stroke="#160f1d" stroke-width="1.2"/>
<path d="M600 558H1300" stroke="#ffbf6a" stroke-width="2" stroke-dasharray="2 9" opacity=".8"/>
<path d="M664 410h4v4h-4zM1226 410h4v4h-4z" fill="#ff5a4a"/>
<path fill="#0c0a12" d="M0 900V646H1600V900Z M120 646V600H160V646Z ${houses(230, 520, 646, 7)}"/>
<path fill="#0c0a12" d="${mosque(380, 640, 1.55)}${houses(0, 230, 646, 3)}${houses(520, 900, 648, 11)}"/>
<path fill="#0c0a12" d="M760 648V520H790V648Z M752 520H798V528H752Z M755 520L775 470L795 520Z ${mosque(980, 652, 0.9)}${houses(1100, 1600, 656, 5)}"/>
<path d="${lights}" fill="#ffc46e" opacity=".85"/>
<rect y="652" width="1600" height="248" fill="url(#ka-sea)"/>
<path d="${refl}" fill="#ffb054" opacity=".22"/>
<g transform="translate(720 -14)"><path d="M470 760L520 744H690L716 760Z" fill="#0a0910"/><path d="M528 744V728H668V744Z" fill="#0a0910"/><path d="M590 728V712H612V728Z" fill="#0a0910"/>
<path d="M536 734h120v3H536z" fill="#ffcd7a" opacity=".9"/><path d="M526 750h170v2H526z" fill="#ffcd7a" opacity=".55"/>
<path d="M500 766h200v2H500z M520 772h150v1.5H520z" fill="#ffcd7a" opacity=".22"/></g>
<rect width="1600" height="900" fill="url(#ka-vig)"/>
</svg>`;
