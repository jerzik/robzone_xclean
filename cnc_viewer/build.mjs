// Sestavení jednosouborové aplikace www/index.html (funguje offline)
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const common = { bundle: true, format: 'iife', minify: true, write: false, target: ['es2020', 'chrome90'], legalComments: 'none' };

const worker = await esbuild.build({ ...common, entryPoints: ['src/worker.js'] });
const app = await esbuild.build({
  ...common,
  entryPoints: ['src/main.js'],
  loader: { '.H': 'text', '.h': 'text' },
  define: { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text), __VERSION__: JSON.stringify(pkg.version) },
});
const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync('src/style.css', 'utf8');
const icon = fs.existsSync('assets/icon.svg') ? 'data:image/svg+xml;base64,' + fs.readFileSync('assets/icon.svg').toString('base64') : '';
let html = fs.readFileSync('src/index.html', 'utf8');
html = html.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js).replace('__ICON__', icon).replaceAll('__VERSION__', pkg.version);
fs.mkdirSync('www', { recursive: true });
fs.writeFileSync('www/index.html', html);
console.log('www/index.html', (html.length / 1024).toFixed(0) + ' kB');
