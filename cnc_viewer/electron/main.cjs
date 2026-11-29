// KlarView – desktopová verze (Windows) postavená na Electronu
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const FILTERS = [
  { name: 'Heidenhain Klartext', extensions: ['h', 'H'] },
  { name: 'NC programy', extensions: ['h', 'H', 'nc', 'txt', 'tap'] },
  { name: 'Všechny soubory', extensions: ['*'] },
];
let win = null;
let pendingFile = fileFromArgv(process.argv);
let forceClose = false;

function fileFromArgv(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2).filter(a => !a.startsWith('-'));
  const f = args.find(a => { try { return fs.statSync(a).isFile(); } catch { return false; } });
  return f ? path.resolve(f) : null;
}
function readFile(p) {
  return { path: p, name: path.basename(p), data: new Uint8Array(fs.readFileSync(p)) };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 640, minHeight: 420,
    backgroundColor: '#0f131b', title: 'KlarView',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('close', async e => {
    if (forceClose) return;
    e.preventDefault();
    const dirty = await win.webContents.executeJavaScript('!!window.__klarDirty').catch(() => false);
    if (dirty) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['Zavřít bez uložení', 'Zrušit'], defaultId: 1, cancelId: 1,
        title: 'KlarView', message: 'Program obsahuje neuložené změny. Opravdu zavřít?',
      });
      if (r !== 0) return;
    }
    forceClose = true;
    win.close();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    const f = fileFromArgv(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (f) win.webContents.send('open-file', readFile(f));
    }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}

ipcMain.handle('initial', () => {
  if (!pendingFile) return null;
  const f = pendingFile; pendingFile = null;
  try { return readFile(f); } catch { return null; }
});
ipcMain.handle('open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Otevřít NC program', properties: ['openFile'], filters: FILTERS });
  if (r.canceled || !r.filePaths.length) return null;
  return readFile(r.filePaths[0]);
});
ipcMain.handle('save', async (_e, p, data) => {
  fs.writeFileSync(p, Buffer.from(data));
  return { path: p, name: path.basename(p) };
});
ipcMain.handle('saveAs', async (_e, name, data) => {
  const r = await dialog.showSaveDialog(win, { title: 'Uložit NC program', defaultPath: name, filters: FILTERS });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, Buffer.from(data));
  return { path: r.filePath, name: path.basename(r.filePath) };
});
ipcMain.on('title', (_e, t) => { if (win) win.setTitle(String(t)); });
