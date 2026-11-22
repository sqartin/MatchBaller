// Production / dev build. Output (dist/):
//   game.js        bundled game (three + cannon-es + src)
//   index.html     standalone page that loads ./game.js
//   lodos.html     single self-contained file (JS inlined) — works from file:// and offline
//   artifact.html  page fragment for publishing (loads ./game.js as a sibling file)
import { build } from 'esbuild';
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { artifactHTML, standaloneHTML } from './tools/shell.mjs';
import { inlineFontCSS } from './tools/fonts.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes('--dev');
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });

const t0 = Date.now();
await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: !dev,
  sourcemap: dev ? 'linked' : false,
  legalComments: 'none',
  outfile: path.join(dist, 'game.js'),
  logLevel: 'warning',
  define: { __DEV__: dev ? 'true' : 'false' },
});
const js = await readFile(path.join(dist, 'game.js'), 'utf8');
const fontCSS = await inlineFontCSS();
await writeFile(path.join(dist, 'index.html'), standaloneHTML('<script src="game.js"></script>', { fontCSS }));
await writeFile(path.join(dist, 'artifact.html'), artifactHTML('<script src="game.js"></script>'));
const inline = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
await writeFile(path.join(dist, 'lodos.html'), standaloneHTML(`<script>${inline}</script>`, { fontCSS }));
const size = (await stat(path.join(dist, 'game.js'))).size;
console.log(`[build] ${dev ? 'dev' : 'prod'} game.js ${(size / 1024).toFixed(0)} KB in ${Date.now() - t0} ms`);
