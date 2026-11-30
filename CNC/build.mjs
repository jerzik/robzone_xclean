// Sestavení jednosouborové web aplikace www/index.html (funguje offline).
//   node build.mjs        – jednorázové sestavení
//   node build.mjs --dev  – vývojový server s automatickým obnovením (ladění GUI)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';

const DEV = process.argv.includes('--dev');
const PORT = +(process.env.PORT || 8080);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const common = { bundle: true, format: 'iife', minify: !DEV, sourcemap: DEV ? 'inline' : false, write: false, target: ['es2020', 'chrome90'], legalComments: 'none' };

async function build() {
  const t = Date.now();
  const worker = await esbuild.build({ ...common, sourcemap: false, entryPoints: ['src/worker.js'] });
  const app = await esbuild.build({
    ...common,
    entryPoints: ['src/main.js'],
    loader: { '.H': 'text', '.h': 'text' },
    define: { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text), __VERSION__: JSON.stringify(pkg.version + (DEV ? '-dev' : '')) },
  });
  const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = fs.readFileSync('src/style.css', 'utf8');
  const icon = 'data:image/svg+xml;base64,' + fs.readFileSync('assets/icon.svg').toString('base64');
  let html = fs.readFileSync('src/index.html', 'utf8');
  const raw = f => fs.readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script');
  html = html.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js)
    .replace('/*__THREE__*/', () => raw('vendor/three.min.js')).replace('/*__ORBIT__*/', () => raw('vendor/OrbitControls.js'))
    .replace('/*__SOLID__*/', () => raw('src/addons/solid.js')).replace('/*__CNCEDIT__*/', () => raw('src/addons/cncedit.js'))
    .replace('__ICON__', icon).replaceAll('__VERSION__', pkg.version);
  if (DEV) html = html.replace('</body>', "<script>new EventSource('/__reload').onmessage = () => location.reload();</script>\n</body>");
  fs.mkdirSync('www', { recursive: true });
  fs.writeFileSync(DEV ? 'www/dev.html' : 'www/index.html', html);
  console.log((DEV ? 'www/dev.html ' : 'www/index.html ') + (html.length / 1024).toFixed(0) + ' kB, ' + (Date.now() - t) + ' ms');
}

if (!DEV) {
  await build();
} else {
  const clients = new Set();
  await build();
  http.createServer((req, res) => {
    if (req.url === '/__reload') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync('www/dev.html'));
  }).listen(PORT, '0.0.0.0', () => {
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    console.log(`Vývojový server: http://localhost:${PORT}` + ips.map(ip => `  |  v síti (mobil): http://${ip}:${PORT}`).join(''));
  });
  let timer = 0;
  const onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await build(); for (const c of clients) c.write('data: reload\n\n'); }
      catch (e) { console.error(e.message); }
    }, 120);
  };
  for (const dir of ['src', 'samples', 'assets', 'vendor']) fs.watch(dir, { recursive: true }, onChange);
}
