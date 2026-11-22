#!/usr/bin/env node
// Renders the launcher icons (legacy + adaptive layers) from inline SVG with headless Chromium. Run once: node android/make-icons.mjs
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));

// 108x108 design grid (adaptive icon); the inner 72 is always visible.
const BG = `
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0d3550"/><stop offset=".55" stop-color="#1a5a6e"/><stop offset=".62" stop-color="#e98a3c"/><stop offset=".66" stop-color="#ffb23e"/>
  </linearGradient>
  <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#127f86"/><stop offset="1" stop-color="#06111b"/></linearGradient>
  <radialGradient id="sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff3c9"/><stop offset=".55" stop-color="#ffc45c"/><stop offset="1" stop-color="#ffb23e" stop-opacity="0"/></radialGradient>
</defs>
<rect width="108" height="108" fill="url(#sky)"/>
<circle cx="70" cy="66" r="26" fill="url(#sun)"/>
<rect y="66" width="108" height="42" fill="url(#sea)"/>
<g stroke="#ffd58a" stroke-linecap="round" opacity=".55">
  <line x1="58" y1="71" x2="82" y2="71" stroke-width="1.4"/><line x1="62" y1="76" x2="78" y2="76" stroke-width="1.2"/><line x1="66" y1="81" x2="75" y2="81" stroke-width="1"/>
</g>`;
const FG = `
<g transform="translate(54 54) skewX(-10) translate(-54 -54)">
  <path d="M35 28 h13 v39 h25 v13 h-38 z" fill="#f4fbfb"/>
  <path d="M35 28 h13 v39 h25 v13 h-38 z" fill="none" stroke="#06111b" stroke-opacity=".28" stroke-width="1.2"/>
</g>
<g stroke-linecap="round" fill="none">
  <path d="M55 36 h24" stroke="#1fd6c7" stroke-width="4"/>
  <path d="M58 45 h17" stroke="#1fd6c7" stroke-width="4" opacity=".8"/>
  <path d="M56 54 h10" stroke="#ffb23e" stroke-width="4"/>
</g>`;
const svg = (inner, clip) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="100%" height="100%">${clip ? `<defs><clipPath id="c"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs><g clip-path="url(#c)">${inner}</g>` : inner}</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
async function render(file, size, html, transparent) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:${transparent ? 'transparent' : '#06111b'}"><div style="width:${size}px;height:${size}px">${html}</div></body>`);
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
