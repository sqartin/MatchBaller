// Inlines the UI fonts (Barlow / Barlow Condensed, SIL OFL 1.1, from the @fontsource packages) as data: URIs
// so the standalone page and the Android app look right offline.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RANGES = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
const FACES = [
  ['barlow', 'Barlow', 400, 'normal'], ['barlow', 'Barlow', 500, 'normal'], ['barlow', 'Barlow', 600, 'normal'], ['barlow', 'Barlow', 700, 'normal'],
  ['barlow-condensed', 'Barlow Condensed', 500, 'normal'], ['barlow-condensed', 'Barlow Condensed', 600, 'normal'], ['barlow-condensed', 'Barlow Condensed', 700, 'normal'],
  ['barlow-condensed', 'Barlow Condensed', 600, 'italic'], ['barlow-condensed', 'Barlow Condensed', 700, 'italic'],
];

/** @returns {Promise<string>} CSS with @font-face rules, or '' when the font packages are not installed. */
export async function inlineFontCSS() {
  let css = '';
  try {
    for (const [pkg, family, weight, style] of FACES) {
      for (const subset of Object.keys(RANGES)) {
        const file = path.join(root, 'node_modules', '@fontsource', pkg, 'files', `${pkg}-${subset}-${weight}-${style}.woff2`);
        const b64 = (await readFile(file)).toString('base64');
        css += `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${RANGES[subset]}}\n`;
      }
    }
  } catch (err) {
    console.warn('[fonts] not inlined:', err.message);
    return '';
  }
  return css;
}
