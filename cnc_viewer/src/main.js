// KlarView – hlavní aplikace
import { EditorState, StateField, StateEffect, RangeSetBuilder, Prec } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { klartext, klartextHighlight, editorTheme } from './klartext.js';
import { interpret, renumber, K_RAPID, K_LINE, K_ARC, K_CYCLE } from './parser.js';
import { Viewer } from './viewer.js';
import DEMO from '../samples/DEMO.H';

const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';
const $ = s => document.querySelector(s);
const isNative = Capacitor.isNativePlatform();
const native = window.klarNative || null; // Electron
const store = {
  get(k, d) { try { const v = localStorage.getItem('klarview.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('klarview.' + k, JSON.stringify(v)); } catch { /* bez úložiště */ } },
};

// ------------------------------------------------------------------ stav
const file = { name: 'DEMO.H', path: null, handle: null, enc: 'utf-8', eol: '\r\n', dirty: false };
const settings = Object.assign({ colorMode: 'type', showRapid: true, showStock: true, rapidRate: 10000, font: 14, split: 42, oneFinger: 'rotate', simSpeed: 1 }, store.get('settings', {}));
let res = null;
let pickedBlock = -1;

// ------------------------------------------------------------------ editor
const setPicked = StateEffect.define();
const pickedField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setPicked)) {
      if (!e.value) deco = Decoration.none;
      else {
        const b = new RangeSetBuilder();
        const doc = tr.state.doc;
        for (let l = e.value.from; l <= e.value.to && l <= doc.lines; l++) b.add(doc.line(l).from, doc.line(l).from, Decoration.line({ class: 'cm-picked' }));
        deco = b.finish();
      }
    }
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});
const setWarn = StateEffect.define();
const warnField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setWarn)) {
      const b = new RangeSetBuilder();
      const doc = tr.state.doc;
      for (const l of e.value) if (l >= 1 && l <= doc.lines) b.add(doc.line(l).from, doc.line(l).from, Decoration.line({ class: 'cm-warnline', attributes: { title: 'Varování – viz panel Info' } }));
      deco = b.finish();
    }
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});

let parseTimer = 0, saveTimer = 0, suppressCursorSync = false;
const appKeys = Prec.highest(keymap.of([
  { key: 'Mod-s', preventDefault: true, run: () => { saveFile(false); return true; } },
  { key: 'Mod-Shift-s', preventDefault: true, run: () => { saveFile(true); return true; } },
  { key: 'Mod-o', preventDefault: true, run: () => { openFile(); return true; } },
]));

const extensions = [
      appKeys, lineNumbers(), highlightActiveLineGutter(), history(), drawSelection(), highlightActiveLine(),
      highlightSelectionMatches(), search({ top: true }),
      keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
      klartext, klartextHighlight, editorTheme, pickedField, warnField,
      EditorView.updateListener.of(u => {
        if (u.docChanged) {
          setDirty(true);
          clearTimeout(parseTimer);
          const n = u.state.doc.lines;
          parseTimer = setTimeout(runParse, n > 50000 ? 900 : n > 5000 ? 450 : 250);
          clearTimeout(saveTimer);
          saveTimer = setTimeout(autosave, 1500);
        }
        if (u.selectionSet || u.docChanged) {
          updateCursorStatus();
          if (!suppressCursorSync && u.selectionSet && !u.docChanged) syncFromCursor();
        }
      }),
];
const view = new EditorView({ parent: $('#editor'), state: EditorState.create({ doc: '', extensions }) });

/** Nový dokument (bez historie zpět). */
function setDoc(text) {
  view.setState(EditorState.create({ doc: text, extensions }));
  view.scrollDOM.scrollTop = 0;
  updateCursorStatus();
}
const docText = () => view.state.doc.toString();

// ------------------------------------------------------------------ náhled
const viewer = new Viewer($('#view'), {
  onPick(seg) {
    if (seg < 0 || !res) { pickedBlock = -1; viewer.setHighlightBlock(-1); view.dispatch({ effects: setPicked.of(null) }); showHud(-1); return; }
    selectBlock(res.segBlock[seg], true);
    showHud(seg);
  },
  onHover(seg) { if (seg >= 0) showHud(seg, true); else showHud(pickedSeg(), false); },
});
viewer.colorMode = settings.colorMode;
viewer.showRapid = settings.showRapid;
viewer.showStock = settings.showStock;
viewer.oneFinger = settings.oneFinger;

function pickedSeg() {
  if (!res || pickedBlock < 0) return -1;
  for (let s = 0; s < res.segBlock.length; s++) if (res.segBlock[s] === pickedBlock) return s;
  return -1;
}

function selectBlock(b, fromView) {
  if (!res || b < 0 || b >= res.blockStart.length) return;
  pickedBlock = b;
  viewer.setHighlightBlock(b);
  const doc = view.state.doc;
  const from = res.blockStart[b] + 1, to = Math.min(res.blockEnd[b] + 1, doc.lines);
  if (from > doc.lines) return;
  const line = doc.line(from);
  suppressCursorSync = true;
  view.dispatch({
    effects: [setPicked.of({ from, to }), EditorView.scrollIntoView(line.from, { y: 'center' })],
    selection: { anchor: line.from },
  });
  suppressCursorSync = false;
  if (fromView && matchMedia('(pointer: fine)').matches) view.focus();
}

function syncFromCursor() {
  if (!res) return;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number - 1;
  if (line >= res.lineToBlock.length) return;
  const b = res.lineToBlock[line];
  pickedBlock = b;
  viewer.setHighlightBlock(b);
  view.dispatch({ effects: setPicked.of({ from: res.blockStart[b] + 1, to: res.blockEnd[b] + 1 }) });
  showHud(pickedSeg());
}

const fmt = v => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(3);
function showHud(seg, hover) {
  const el = $('#hud');
  if (!res || seg < 0) { el.hidden = true; return; }
  const b = res.segBlock[seg];
  const ln = res.blockStart[b] + 1;
  const doc = view.state.doc;
  const text = ln <= doc.lines ? doc.line(ln).text.trim() : '';
  const e = (res.segStart[seg] + res.segLen[seg] - 1) * 3;
  const kind = ['FMAX', 'Přímka', 'Oblouk', 'Cyklus'][res.segKind[seg]];
  const tool = res.tools[res.segTool[seg]];
  const f = res.segFeed[seg];
  el.innerHTML = '';
  const t = document.createElement('div'); t.className = 'hud-code'; t.textContent = text.length > 90 ? text.slice(0, 90) + '…' : text;
  const i = document.createElement('div'); i.className = 'hud-info';
  i.textContent = `ř. ${ln} · ${kind} · X ${fmt(res.pts[e])}  Y ${fmt(res.pts[e + 1])}  Z ${fmt(res.pts[e + 2])}` +
    (f > 0 ? ` · F${Math.round(f)}` : '') + (tool ? ` · T${tool.id}` : '') + ` · L ${res.segLength[seg].toFixed(2)}`;
  el.append(t, i);
  el.classList.toggle('hover', !!hover);
  el.hidden = false;
}

// ------------------------------------------------------------------ interpret (Web Worker)
let worker = null, reqId = 0, gotFirst = false;
try {
  /* global __WORKER_SRC__ */
  const url = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: 'text/javascript' }));
  worker = new Worker(url);
  worker.onmessage = e => { if (e.data.id === reqId) onResult(e.data.result); };
  worker.onerror = () => { worker = null; runParse(); };
} catch { worker = null; }

function parseOpts() { return { rapidRate: +settings.rapidRate || 10000 }; }
function runParse() {
  const id = ++reqId;
  const text = docText();
  $('#st-parse').textContent = 'počítám…';
  if (worker) worker.postMessage({ id, text, opts: parseOpts() });
  else setTimeout(() => { if (id === reqId) onResult(interpret(text, parseOpts())); }, 0);
}

function onResult(r) {
  const keep = gotFirst;
  gotFirst = true;
  res = r;
  viewer.setData(r, keep);
  const n = r.segStart.length;
  const sl = $('#sim');
  sl.max = n;
  if (!playing && (simAtEnd || +sl.value > n)) { sl.value = n; viewer.setSim(-1); }
  buildCum();
  if (pickedBlock >= r.blockStart.length) pickedBlock = -1;
  viewer.setHighlightBlock(pickedBlock);
  showHud(pickedSeg());
  view.dispatch({ effects: setWarn.of([...new Set(r.warnings.map(w => w.line + 1))]) });
  renderInfo();
  $('#st-parse').textContent = `${r.blockStart.length} bloků · ${n} drah · ${r.ms} ms`;
  const wc = $('#st-warn');
  wc.textContent = r.warnings.length ? `⚠ ${r.warnings.length}` : '✓';
  wc.classList.toggle('bad', r.warnings.length > 0);
  wc.title = r.warnings.length ? 'Varování interpretu – klikněte pro seznam' : 'Bez varování';
}

// ------------------------------------------------------------------ simulace
let playing = false, simAtEnd = true, cum = new Float64Array(0), simDist = 0, lastT = 0, lastSimBlock = -1;
function buildCum() {
  const n = res.segStart.length;
  cum = new Float64Array(n + 1);
  for (let s = 0; s < n; s++) cum[s + 1] = cum[s] + Math.max(res.segLength[s], 1e-6);
}
function simTo(n, frac) {
  if (!res) return;
  const max = res.segStart.length;
  n = Math.max(0, Math.min(max, n));
  $('#sim').value = n;
  simAtEnd = n >= max && !frac;
  viewer.simFrac = frac || 0;
  viewer.setSim(simAtEnd ? -1 : n);
  const s = Math.min(n, max - 1);
  if (s >= 0) {
    const b = res.segBlock[s];
    if (b !== lastSimBlock && !simAtEnd) { lastSimBlock = b; selectBlock(b, false); showHud(s); }
  }
}
function play() {
  if (!res || !res.segStart.length) return;
  if (simAtEnd) { simDist = 0; simTo(0); }
  playing = true; $('#b-play').classList.add('on'); $('#b-play').innerHTML = ICON.pause;
  lastT = performance.now();
  requestAnimationFrame(tick);
}
function pause() { playing = false; $('#b-play').classList.remove('on'); $('#b-play').innerHTML = ICON.play; }
function tick(t) {
  if (!playing || !res) return;
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  const total = cum[cum.length - 1] || 1;
  simDist += dt * total / 30 * settings.simSpeed;
  if (simDist >= total) { simTo(res.segStart.length); pause(); return; }
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= simDist) lo = m; else hi = m; }
  const frac = (simDist - cum[lo]) / (cum[lo + 1] - cum[lo]);
  simTo(lo, frac);
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ soubory
function decode(bytes) {
  let u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) u8 = u8.subarray(3);
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), enc: 'utf-8' }; }
  catch { return { text: new TextDecoder('windows-1250').decode(u8), enc: 'windows-1250' }; }
}
let rev1250 = null;
function encode(text, enc) {
  if (enc !== 'windows-1250') return new TextEncoder().encode(text);
  if (!rev1250) {
    rev1250 = new Map();
    const dec = new TextDecoder('windows-1250');
    for (let b = 0x80; b < 256; b++) { const ch = dec.decode(new Uint8Array([b])); if (ch !== '�') rev1250.set(ch, b); }
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i] = c < 128 ? c : (rev1250.get(text[i]) ?? 63); }
  return out;
}
function outputBytes() {
  const text = view.state.doc.toJSON().join(file.eol);
  return encode(text, file.enc);
}

function loadText(bytes, name, extra = {}) {
  const { text, enc } = decode(bytes);
  file.name = name || 'PROGRAM.H';
  file.path = extra.path || null;
  file.handle = extra.handle || null;
  file.enc = enc;
  file.eol = /\r\n/.test(text) ? '\r\n' : (/\n/.test(text) ? '\n' : '\r\n');
  gotFirst = false;
  pickedBlock = -1;
  pause(); simAtEnd = true;
  setDoc(text);
  setDirty(false);
  autosave();
  runParse();
  toast('Načteno: ' + file.name + (enc !== 'utf-8' ? ' (' + enc + ')' : ''));
}

async function openFile() {
  try {
    if (native) {
      const r = await native.open();
      if (r) loadText(r.data, r.name, { path: r.path });
      return;
    }
    if (window.showOpenFilePicker && !isNative) {
      const [h] = await window.showOpenFilePicker({ multiple: false });
      const f = await h.getFile();
      loadText(new Uint8Array(await f.arrayBuffer()), f.name, { handle: h });
      return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; console.warn(e); }
  $('#file-input').click();
}
$('#file-input').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) loadText(new Uint8Array(await f.arrayBuffer()), f.name);
});

const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

async function saveFile(as) {
  const bytes = outputBytes();
  try {
    if (native) {
      const r = as || !file.path ? await native.saveAs(file.name, bytes) : await native.save(file.path, bytes);
      if (r) { file.path = r.path; file.name = r.name; setDirty(false); toast('Uloženo: ' + r.path); }
      return;
    }
    if (isNative) {
      const path = 'KlarView/' + file.name;
      try {
        const r = await Filesystem.writeFile({ path, data: b64(bytes), directory: Directory.Documents, recursive: true });
        setDirty(false); toast('Uloženo do Dokumenty/' + path);
        void r;
      } catch (err) {
        await Filesystem.writeFile({ path: file.name, data: b64(bytes), directory: Directory.Cache });
        const { uri } = await Filesystem.getUri({ path: file.name, directory: Directory.Cache });
        await Share.share({ title: file.name, files: [uri] });
        setDirty(false);
      }
      return;
    }
    if (window.showSaveFilePicker) {
      let h = file.handle;
      if (as || !h) h = await window.showSaveFilePicker({ suggestedName: file.name });
      const w = await h.createWritable();
      await w.write(bytes); await w.close();
      file.handle = h; file.name = h.name; setDirty(false); toast('Uloženo: ' + h.name);
      return;
    }
    let name = file.name;
    if (as) { const n = prompt('Název souboru:', name); if (!n) return; name = n; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    file.name = name; setDirty(false);
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast('Uložení selhalo: ' + (e && e.message ? e.message : e), true);
  }
}

async function shareFile() {
  const bytes = outputBytes();
  try {
    if (isNative) {
      await Filesystem.writeFile({ path: file.name, data: b64(bytes), directory: Directory.Cache });
      const { uri } = await Filesystem.getUri({ path: file.name, directory: Directory.Cache });
      await Share.share({ title: file.name, files: [uri] });
      return;
    }
    const f = new File([bytes], file.name, { type: 'text/plain' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: file.name });
    else saveFile(true);
  } catch (e) { if (e && e.name !== 'AbortError') toast('Sdílení selhalo: ' + e.message, true); }
}

function newFile() {
  if (file.dirty && !confirm('Zahodit neuložené změny?')) return;
  const nl = '\r\n';
  const t = ['0  BEGIN PGM NOVY MM', '1  BLK FORM 0.1 Z  X+0  Y+0  Z-20', '2  BLK FORM 0.2  X+100  Y+100  Z+0',
    '3  TOOL CALL 1 Z S3000 F500', '4  L  Z+100 R0 FMAX M3', '5  L  X+0  Y+0 R0 FMAX', '6  L  Z+2 R0 FMAX',
    '7  L  Z+100 R0 FMAX M30', '8  END PGM NOVY MM', ''].join(nl);
  loadText(new TextEncoder().encode(t), 'NOVY.H');
  setDirty(true);
}

function setDirty(d) {
  file.dirty = d;
  window.__klarDirty = d;
  $('#st-file').textContent = file.name + (d ? ' •' : '');
  $('#st-file').title = file.path || file.name;
  document.title = (d ? '• ' : '') + file.name + ' – KlarView';
  if (native && native.setTitle) native.setTitle(document.title);
}
function autosave() { store.set('autosave', { text: docText(), name: file.name, enc: file.enc, eol: file.eol, dirty: file.dirty }); }

// ------------------------------------------------------------------ info panel
function renderInfo() {
  if (!res) return;
  const r = res;
  const el = $('#info-body');
  const t = (min) => { const m = Math.floor(min), s = Math.round((min - m) * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min ${s} s`; };
  const pb = r.pathBounds;
  const ok = isFinite(pb.min[0]);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  el.innerHTML = `
    <section><h3>Program</h3>
      <dl><dt>Název</dt><dd>${esc(r.pgmName || '–')}</dd><dt>Jednotky</dt><dd>${r.units}</dd>
      <dt>Řádků / bloků</dt><dd>${r.lineCount} / ${r.blockStart.length}</dd>
      <dt>Polotovar</dt><dd>${r.stock ? (r.stock.type === 'cyl' ? `válec R${r.stock.r}` : r.stock.min.map((v, i) => `${'XYZ'[i]} ${v}…${r.stock.max[i]}`).join(', ')) : '–'}</dd></dl>
    </section>
    <section><h3>Rozsah dráhy</h3>
      ${ok ? `<table class="ext"><tr><th></th><th>min</th><th>max</th><th>rozměr</th></tr>${[0, 1, 2].map(a => `<tr><th>${'XYZ'[a]}</th><td>${fmt(pb.min[a])}</td><td>${fmt(pb.max[a])}</td><td>${fmt(pb.max[a] - pb.min[a])}</td></tr>`).join('')}</table>` : '<p>Žádná dráha.</p>'}
    </section>
    <section><h3>Délky a čas (odhad)</h3>
      <dl><dt>Pracovní posuv</dt><dd>${r.stats.feedLen.toFixed(1)} mm · ${t(r.stats.feedTime)}</dd>
      <dt>Rychloposuv FMAX</dt><dd>${r.stats.rapidLen.toFixed(1)} mm · ${t(r.stats.rapidTime)}</dd>
      <dt>Celkem</dt><dd><b>${t(r.stats.feedTime + r.stats.rapidTime)}</b></dd></dl>
      <p class="muted">FMAX počítán ${settings.rapidRate} mm/min, posuvy FU/FZ nejsou v čase zahrnuty.</p>
    </section>
    <section><h3>Nástroje (${r.tools.length})</h3>
      ${r.tools.length ? `<table class="tools"><tr><th>T</th><th>S</th><th>F</th><th>dráha</th><th>čas</th></tr>${r.tools.map((x, i) => `<tr data-line="${x.line}"><td><span class="sw" style="background:${toolColor(i)}"></span>${esc(x.id)}</td><td>${x.s ?? ''}</td><td>${x.f ?? ''}</td><td>${(x.len || 0).toFixed(0)}</td><td>${t(x.time || 0)}</td></tr>`).join('')}</table>` : '<p>Žádné TOOL CALL.</p>'}
    </section>
    <section><h3>Varování (${r.warnings.length})</h3>
      ${r.warnings.length ? `<ul class="warns">${r.warnings.map(w => `<li data-line="${w.line}"><b>ř. ${w.line + 1}</b> ${esc(w.msg)}</li>`).join('')}</ul>` : '<p>Program byl interpretován bez varování.</p>'}
    </section>
    <section><h3>Nastavení</h3>
      <label class="row"><span>Barvy drah</span><select id="set-color"><option value="type">podle typu pohybu</option><option value="tool">podle nástroje</option></select></label>
      <label class="row"><span>Zobrazit FMAX</span><input type="checkbox" id="set-rapid"></label>
      <label class="row"><span>Zobrazit polotovar</span><input type="checkbox" id="set-stock"></label>
      <label class="row"><span>Jeden prst v náhledu</span><select id="set-finger"><option value="rotate">otáčí</option><option value="pan">posouvá</option></select></label>
      <label class="row"><span>Rychloposuv [mm/min]</span><input type="number" id="set-rr" min="100" step="500"></label>
      <label class="row"><span>Velikost písma</span><input type="number" id="set-font" min="9" max="28"></label>
      <label class="row"><span>Kódování při uložení</span><select id="set-enc"><option value="utf-8">UTF-8</option><option value="windows-1250">Windows-1250</option></select></label>
      <label class="row"><span>Konce řádků</span><select id="set-eol"><option value="\r\n">CRLF (Windows)</option><option value="\n">LF</option></select></label>
    </section>
    <p class="muted">KlarView ${VERSION} · Heidenhain Klartext, 3 osy. Zobrazení je orientační – vždy ověřte simulací na stroji.</p>`;
  const bind = (id, prop, apply, kind = 'value') => {
    const e = $(id); e[kind] = kind === 'checked' ? !!settings[prop] : settings[prop];
    e.addEventListener('change', () => { settings[prop] = kind === 'checked' ? e.checked : (e.type === 'number' ? +e.value : e.value); store.set('settings', settings); apply && apply(); });
  };
  bind('#set-color', 'colorMode', () => viewer.setColorMode(settings.colorMode));
  bind('#set-rapid', 'showRapid', () => { viewer.showRapid = settings.showRapid; viewer.redraw(); }, 'checked');
  bind('#set-stock', 'showStock', () => { viewer.showStock = settings.showStock; viewer.redraw(); }, 'checked');
  bind('#set-finger', 'oneFinger', () => { viewer.oneFinger = settings.oneFinger; });
  bind('#set-rr', 'rapidRate', runParse);
  bind('#set-font', 'font', applyFont);
  const enc = $('#set-enc'); enc.value = file.enc; enc.onchange = () => { file.enc = enc.value; setDirty(true); };
  const eol = $('#set-eol'); eol.value = file.eol; eol.onchange = () => { file.eol = eol.value; setDirty(true); };
  el.querySelectorAll('[data-line]').forEach(li => li.addEventListener('click', () => {
    const ln = +li.dataset.line;
    const b = res.lineToBlock[ln];
    selectBlock(b, true);
    if (matchMedia('(max-width: 900px)').matches) toggleInfo(false);
  }));
}
const TOOL_COLORS = ['#4fb3ff', '#4ade80', '#fbbf24', '#f472b6', '#a78bfa', '#2dd4bf', '#fb923c', '#a3e635', '#60a5fa', '#f87171'];
const toolColor = i => TOOL_COLORS[(i + 1) % TOOL_COLORS.length];
function toggleInfo(force) {
  const a = $('#info');
  const show = force ?? a.hidden;
  a.hidden = !show;
  $('#b-info').classList.toggle('on', show);
}
function applyFont() { document.documentElement.style.setProperty('--ed-font', settings.font + 'px'); view.requestMeasure(); }

// ------------------------------------------------------------------ toolbar
const ICON = {
  open: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 19z"/><path d="M5.6 11.4A2 2 0 0 1 7.5 10H22l-2.6 8.6a2 2 0 0 1-1.9 1.4H3z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v6h9V3M7 21v-7h10v7" fill="none"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
};

function bindToolbar() {
  const on = (id, fn) => $(id).addEventListener('click', fn);
  on('#b-new', newFile);
  on('#b-open', openFile);
  on('#b-save', () => saveFile(false));
  on('#b-saveas', () => saveFile(true));
  on('#b-share', shareFile);
  on('#b-undo', () => undo(view));
  on('#b-redo', () => redo(view));
  on('#b-find', () => { openSearchPanel(view); });
  on('#b-renum', () => {
    const cur = docText();
    const nt = renumber(cur.replace(/\r\n/g, '\n'), 0);
    if (nt !== cur) { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nt } }); toast('Bloky přečíslovány'); }
    else toast('Číslování je v pořádku');
  });
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => viewer.setView(b.dataset.view)));
  on('#b-fit', () => viewer.fit());
  on('#b-info', () => toggleInfo());
  on('#info-close', () => toggleInfo(false));
  on('#st-warn', () => toggleInfo(true));
  on('#b-play', () => (playing ? pause() : play()));
  on('#b-start', () => { pause(); simDist = 0; simTo(0); });
  on('#b-end', () => { pause(); simTo(res ? res.segStart.length : 0); });
  on('#b-prev', () => { pause(); const n = +$('#sim').value; simTo(n - 1); simDist = cum[Math.max(0, n - 1)] || 0; });
  on('#b-next', () => { pause(); const n = +$('#sim').value; simTo(n + 1); simDist = cum[Math.min(cum.length - 1, n + 1)] || 0; });
  $('#sim').addEventListener('input', e => { pause(); const n = +e.target.value; simDist = cum[n] || 0; simTo(n); });
  const sp = $('#sim-speed');
  sp.value = String(settings.simSpeed);
  sp.addEventListener('change', () => { settings.simSpeed = +sp.value; store.set('settings', settings); });
  $('#b-play').innerHTML = ICON.play;
  if (!isNative && !navigator.canShare) $('#b-share').hidden = true;
}

// ------------------------------------------------------------------ rozdělení plochy
function bindSplit() {
  const main = $('#main'), div = $('#divider');
  const apply = () => main.style.setProperty('--split', settings.split + '%');
  apply();
  div.addEventListener('pointerdown', e => {
    div.setPointerCapture(e.pointerId);
    const rect = main.getBoundingClientRect();
    const portrait = getComputedStyle(main).flexDirection.startsWith('column');
    const move = ev => {
      let p = portrait ? ((rect.bottom - ev.clientY) / rect.height) * 100 : ((ev.clientX - rect.left) / rect.width) * 100;
      settings.split = Math.max(15, Math.min(85, p));
      apply();
    };
    const up = () => { div.removeEventListener('pointermove', move); div.removeEventListener('pointerup', up); store.set('settings', settings); };
    div.addEventListener('pointermove', move);
    div.addEventListener('pointerup', up);
  });
}

// ------------------------------------------------------------------ různé
let toastTimer = 0;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.classList.toggle('bad', !!bad); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 3200);
}
function updateCursorStatus() {
  const h = view.state.selection.main.head;
  const l = view.state.doc.lineAt(h);
  $('#st-pos').textContent = `ř. ${l.number}, sl. ${h - l.from + 1}`;
}

document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', async e => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) loadText(new Uint8Array(await f.arrayBuffer()), f.name);
});
window.addEventListener('beforeunload', e => { if (file.dirty && !native && !isNative) { autosave(); e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.hidden) autosave(); });
document.addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('.cm-editor, input, select, textarea')) return;
  if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.key === 'f' || e.key === 'F') viewer.fit();
});

// ------------------------------------------------------------------ start
bindToolbar();
bindSplit();
applyFont();
$('#ver').textContent = VERSION;
(async () => {
  if (native && native.initial) {
    const r = await native.initial();
    if (r) { loadText(r.data, r.name, { path: r.path }); return; }
  }
  const a = store.get('autosave', null);
  if (a && a.text) {
    gotFirst = false;
    file.name = a.name || 'PROGRAM.H'; file.enc = a.enc || 'utf-8'; file.eol = a.eol || '\r\n';
    setDoc(a.text); setDirty(!!a.dirty); runParse();
    return;
  }
  loadText(new TextEncoder().encode(DEMO), 'DEMO.H');
})();
if (native && native.onOpen) native.onOpen(r => loadText(r.data, r.name, { path: r.path }));
void K_RAPID; void K_LINE; void K_ARC; void K_CYCLE;
