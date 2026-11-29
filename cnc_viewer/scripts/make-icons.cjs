// Vykreslí assets/icon.svg do PNG (Windows ikona + Android ikony) pomocí Playwright/Chromium.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.svg'), 'utf8');
  const b = await chromium.launch();
  const p = await b.newPage();
  async function render(size, out, pad = 0, bg = 'transparent') {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:${bg}"><div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center">${svg.replace('<svg ', `<svg width="${size - 2 * pad}" height="${size - 2 * pad}" `)}</div></body></html>`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await p.screenshot({ path: out, omitBackground: bg === 'transparent' });
  }
  await render(512, path.join(__dirname, '..', 'assets', 'icon.png'));
  // Android – klasické ikony a popředí adaptivní ikony (bezpečná zóna 66 %)
  const res = path.join(__dirname, '..', 'assets', 'android', 'res');
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, f] of Object.entries(dens)) {
    await render(Math.round(48 * f), path.join(res, 'mipmap-' + d, 'ic_launcher.png'));
    await render(Math.round(48 * f), path.join(res, 'mipmap-' + d, 'ic_launcher_round.png'));
    await render(Math.round(108 * f), path.join(res, 'mipmap-' + d, 'ic_launcher_foreground.png'), Math.round(108 * f * 0.17));
  }
  await b.close();
})();
