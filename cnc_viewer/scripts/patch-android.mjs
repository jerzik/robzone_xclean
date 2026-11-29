// Úprava vygenerovaného Android projektu (ikony, barva pozadí ikony).
import fs from 'node:fs';
import path from 'node:path';

const src = 'assets/android/res';
const dst = 'android/app/src/main/res';
if (!fs.existsSync(dst)) { console.error('Nejdřív spusťte: npx cap add android'); process.exit(1); }
for (const dir of fs.readdirSync(src)) {
  for (const f of fs.readdirSync(path.join(src, dir))) {
    fs.mkdirSync(path.join(dst, dir), { recursive: true });
    fs.copyFileSync(path.join(src, dir, f), path.join(dst, dir, f));
  }
}
const bg = path.join(dst, 'values', 'ic_launcher_background.xml');
fs.writeFileSync(bg, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#101826</color>\n</resources>\n');
console.log('Android projekt upraven (ikony).');
