#!/usr/bin/env node
// Renders the launcher icons (legacy + adaptive layers) from inline SVG with headless Chromium. Run once: node android/make-icons.mjs
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));

// 108x108 design grid (adaptive icon); the inner 72 is always visible, the inner 66 circle survives every mask.
// Art direction matches the game's wordmark: night ink, a dusk band on the horizon, the chamfered "L" of LODOS cut by
// a wind slit, and the brass skyline rule (mosque, minarets, bridge) from the logo.
const BG = `
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#07080b"/><stop offset=".55" stop-color="#151320"/><stop offset=".74" stop-color="#4a2638"/><stop offset=".86" stop-color="#b4522e"/><stop offset="1" stop-color="#e98d3c"/>
  </linearGradient>
</defs>
<rect width="108" height="108" fill="url(#sky)"/>`;
const FG = `
<defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="108" height="108"><rect width="108" height="108" fill="#fff"/><path d="M0 45.4H58L74 46.4L58 47.4H0Z" fill="#000"/></mask></defs>
<g transform="translate(54 54) scale(.8) translate(-54 -52)"><path d="M37 22H48V53H71V63H37Z" fill="#ece5d8" mask="url(#cut)"/>
<g transform="translate(0 6)"><g fill="#e2a640">
  <path d="M33 80V76H75V80Z"/>
  <path d="M43 76V70.5A5 5 0 0 1 53 70.5V76Z M39 76V73.4A2.6 2.6 0 0 1 44.2 73.4V76Z M51.8 76V73.4A2.6 2.6 0 0 1 57 73.4V76Z"/>
  <path d="M36.6 76V64.5L37.3 61L38 64.5V76Z M58 76V64.5L58.7 61L59.4 64.5V76Z"/>
  <path d="M64 76V66H65.2V76Z M72 76V66H73.2V76Z M61 73.4H76V74.2H61Z"/>
</g>
<path d="M61 72L64.6 66.3Q68.6 73.5 72.6 66.3L76 72" fill="none" stroke="#e2a640" stroke-width=".6"/></g></g>`;
const svg = (inner, clip) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="100%" height="100%">${clip ? `<defs><clipPath id="c"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs><g clip-path="url(#c)">${inner}</g>` : inner}</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
async function render(file, size, html, transparent) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:${transparent ? 'transparent' : '#07080b'}"><div style="width:${size}px;height:${size}px">${html}</div></body>`);
  await mkdir(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, omitBackground: !!transparent });
}
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(dens)) {
  const dir = path.join(here, 'res', `mipmap-${d}`);
  // legacy icon: the visible 72dp centre of the composition, rounded, scaled to 48dp
  const legacy = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="100%" height="100%"><defs><clipPath id="c"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs><g clip-path="url(#c)">${BG}${FG}</g></svg>`;
  await render(path.join(dir, 'ic_launcher.png'), Math.round(48 * k), legacy, true);
  await render(path.join(dir, 'ic_launcher_background.png'), Math.round(108 * k), svg(BG), false);
  await render(path.join(dir, 'ic_launcher_foreground.png'), Math.round(108 * k), svg(FG), true);
}
await render(path.join(here, 'icon-512.png'), 512, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="100%" height="100%">${BG}${FG}</svg>`, false);
await browser.close();
console.log('icons written');
