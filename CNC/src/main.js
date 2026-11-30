// KlarView – hlavní aplikace (web)
import { EditorState, StateField, StateEffect, RangeSetBuilder, Prec, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel, searchPanelOpen } from '@codemirror/search';
import { klartext, klartextHighlight, editorTheme } from './klartext.js';
import { interpret, K_RAPID } from './parser.js';
import { Viewer } from './viewer.js';
import { createFindPanel } from './findpanel.js';
import { replaceInText, toolCallLines, toolRange, describeToolCall } from './nctools.js';
import { Compare } from './compare.js';
import { createCommands } from './commands.js';
import DEMO from '../samples/DEMO.H';

const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('klarview.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('klarview.' + k, JSON.stringify(v)); } catch { /* bez úložiště */ } },
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ------------------------------------------------------------------ ikony (24×24, obrys)
const I = {
  new: '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v5h5M12 11v6M9 14h6"/>',
  open: '<path d="M3 7V5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v2"/><path d="M3 19l2.6-7.8A2 2 0 0 1 7.5 10H22l-2.6 8.6a2 2 0 0 1-1.9 1.4H5a2 2 0 0 1-2-2V7"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>',
  saveas: '<path d="M14 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v4"/><path d="M7 3v5h8V3M7 21v-7h5M15 21l6-6-2-2-6 6v2z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  find: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>',
  replace: '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l3 3M14 21h7M18 18l3 3-3 3"/>',
  bulk: '<path d="M4 5h9M4 10h9M4 15h6"/><path d="M14 13l3 3 5-6"/><path d="M15 5h5M15 9h3"/>',
  goto: '<path d="M4 12h12M12 6l6 6-6 6"/><path d="M20 4v16"/>',
  toolPrev: '<path d="M8 3v7M5 3h6l-1 7H6zM8 10v4"/><path d="M8 14a2 2 0 0 0 0 4"/><path d="M21 12h-7M17 8l-4 4 4 4"/>',
  toolNext: '<path d="M16 3v7M13 3h6l-1 7h-4zM16 10v4"/><path d="M16 14a2 2 0 0 1 0 4"/><path d="M3 12h7M7 8l4 4-4 4"/>',
  fontDown: '<path d="M4 18l5-12 5 12M5.7 14h6.6"/><path d="M16 12h5"/>',
  fontUp: '<path d="M4 18l5-12 5 12M5.7 14h6.6"/><path d="M16 12h5M18.5 9.5v5"/>',
  renum: '<path d="M4 6h2v5M4 11h4M5 15.5a1.5 1.5 0 0 1 3 .5c0 1.5-3 2-3 4h3M12 7h8M12 12h8M12 17h8"/>',
  values: '<path d="M4 7h7M4 12h5M4 17h7"/><path d="M15 9V5M13 7h4M14 17h4M20 15l-4 4"/>',
  iso: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  top: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16"/><path d="M12 14l0 0"/>',
  front: '<path d="M4 8l4-4h12v12l-4 4H4z"/><path d="M4 8h12v12M16 8l4-4"/>',
  right: '<path d="M20 8l-4-4H4v12l4 4h12z"/><path d="M20 8H8v12M8 8L4 4"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  rapid: '<path d="M3 18l18-12" stroke-dasharray="3 3"/><path d="M15 6h6v6"/>',
  stock: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  colors: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" class="f"/>',
  focus: '<circle cx="12" cy="12" r="3"/><path d="M3 9V5a2 2 0 0 1 2-2h4M15 3h4a2 2 0 0 1 2 2v4M21 15v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4"/>',
  theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  themeDark: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  play: '<path d="M7 4l13 8-13 8z" class="f"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z" class="f"/>',
  start: '<path d="M6 5v14" /><path d="M19 5l-10 7 10 7z" class="f"/>',
  end: '<path d="M18 5v14"/><path d="M5 5l10 7-10 7z" class="f"/>',
  stepPrev: '<path d="M16 5l-9 7 9 7z" class="f"/>',
  stepNext: '<path d="M8 5l9 7-9 7z" class="f"/>',
  recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/><path d="M3 5v4h4"/>',
  insertFile: '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v5h5M8 14h8M12 10v8"/>',
  appendFile: '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v5h5M8 18h8M12 11v5l-2-2M12 16l2-2"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="1.5"/><path d="M6 14h12v7H6z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 4h6v3H9z"/><path d="M9 12h6M9 16h4"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>',
  cut: '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8.2 16L19 3M15.8 16L5 3"/>',
  selectAll: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 2"/><path d="M7 8h10M7 12h10M7 16h6"/>',
  range: '<path d="M4 6h16M4 12h10M4 18h16"/><path d="M18 9v6M16 13l2 2 2-2"/>',
  findPrev: '<circle cx="10" cy="11" r="6"/><path d="M14.5 15.5L19 20"/><path d="M20 7l-3-3-3 3"/>',
  findNext: '<circle cx="10" cy="11" r="6"/><path d="M14.5 15.5L19 20"/><path d="M14 4l3 3 3-3"/>',
  unnum: '<path d="M4 6h2v5M4 11h4M12 7h8M12 12h8M12 17h8"/><path d="M3 15l6 6M9 15l-6 6"/>',
  skipOn: '<path d="M14 4L8 20"/><path d="M15 12h6"/>',
  skipOff: '<path d="M14 4L8 20" stroke-dasharray="2 3"/><path d="M15 9l5 5M20 9l-5 5"/>',
  noEmpty: '<path d="M4 6h16M4 18h16"/><path d="M8 10l8 4M16 10l-8 4"/>',
  noComments: '<path d="M8 4c-2 4-2 12 0 16"/><path d="M12 9l6 6M18 9l-6 6"/>',
  textIns: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  upper: '<path d="M3 18L7.5 6 12 18M4.7 14h5.6"/><path d="M14 18V6h4a3 3 0 0 1 0 6h-4 4.5a3 3 0 0 1 0 6z"/>',
  lower: '<path d="M8 18v-6a2.5 2.5 0 0 0-5 0M8 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0"/><path d="M12 6v12M12 15a3 3 0 1 0 6 0 3 3 0 1 0-6 0"/>',
  feedAdj: '<path d="M3 17h7M14 7h7"/><path d="M5 7l5 5-5 5"/><text x="13" y="21" font-size="9" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">F%</text>',
  speedAdj: '<circle cx="9" cy="10" r="6"/><path d="M9 6v4l3 2"/><text x="13" y="22" font-size="9" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">S%</text>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/><circle cx="12" cy="12" r="1.5" class="f"/>',
  mirror: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 6L3 18h6zM15 6l6 12h-6z"/>',
  shift: '<path d="M5 12h14M15 8l4 4-4 4"/><path d="M12 5v14M8 9l4-4 4 4" opacity=".5"/>',
  toIso: '<path d="M4 7h11M11 3l4 4-4 4"/><text x="3" y="21" font-size="8.5" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">ISO</text>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  toolList: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4v5M3 4h2M4 10v4M4 16v4"/>',
  macroIns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  macroNew: '<rect x="3" y="4" width="14" height="14" rx="2"/><path d="M7 9l3 2-3 2"/><path d="M19 14v6M16 17h6"/>',
  macroDel: '<rect x="3" y="4" width="14" height="14" rx="2"/><path d="M7 9l3 2-3 2"/><path d="M16 17h6"/>',
  assist: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.5"/>',
  stockSetup: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/><circle cx="18" cy="18" r="3" class="f"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M8 11h6M11 8v6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M8 11h6"/>',
  zoomBox: '<rect x="3" y="3" width="12" height="12" stroke-dasharray="3 2"/><circle cx="16" cy="16" r="4"/><path d="M21 21l-2-2"/>',
  viewReset: '<path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/><path d="M12 8l3.5 2v4L12 16l-3.5-2v-4z"/>',
  bottom: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 15h16"/>',
  back: '<path d="M20 8l-4-4H4v12l4 4h12z"/><path d="M8 8h12v12M8 8L4 4"/>',
  left: '<path d="M4 8l4-4h12v12l-4 4H4z"/><path d="M4 8h12v12M16 8l4-4"/>',
  measure: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>',
  bbox: '<rect x="4" y="4" width="16" height="16" stroke-dasharray="3 2"/><path d="M8 16l3-6 2 3 2-2 2 5"/>',
  paths: '<path d="M3 19c3-9 6 3 9-6s6-3 9-9"/>',
  cycles: '<path d="M12 3v10"/><path d="M9 10l3 3 3-3"/><ellipse cx="12" cy="18" rx="7" ry="3"/>',
  future: '<path d="M3 18c4-8 7-2 10-8" /><path d="M13 10c3-5 5-4 8-6" stroke-dasharray="2 2"/>',
  tool: '<path d="M9 2h6v6H9zM10 8h4v9l-2 4-2-4z"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  dxf: '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><text x="5.5" y="18" font-size="6.5" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">DXF</text>',
  png: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  dro: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6 10h4M6 14h4M13 10h5M13 14h5"/>',
  cmpFile: '<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M5 8h3M5 12h3M16 8h3M16 12h3M16 16h3"/>',
  cmpOrig: '<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M17.5 9v4l2 1"/>',
  cmpEnd: '<rect x="3" y="4" width="7" height="16" rx="1"/><path d="M14 8l6 8M20 8l-6 8"/>',
  cmpFirst: '<path d="M6 4v16M18 6l-8 6 8 6"/>', cmpPrev: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  cmpNext: '<path d="M12 5v14M6 13l6 6 6-6"/>', cmpLast: '<path d="M18 4v16M6 6l8 6-8 6"/>',
  syncL: '<rect x="3" y="4" width="7" height="16" rx="1"/><path d="M21 12h-8M16 8l-4 4 4 4"/>',
  syncR: '<rect x="14" y="4" width="7" height="16" rx="1"/><path d="M3 12h8M8 8l4 4-4 4"/>',
  space: '<path d="M4 10v4h16v-4"/>', words: '<path d="M3 7h6M3 12h6M3 17h4"/><rect x="11" y="9.5" width="10" height="5" rx="1" class="f" opacity=".45"/>',
  nextCut: '<path d="M4 18L14 8"/><path d="M15 6l5 5-5 5z" class="f"/>', nextZ: '<path d="M5 5h10L5 15h10"/><path d="M19 8v10M16 15l3 3 3-3"/>',
  nextTool: '<path d="M7 3v7M4 3h6l-1 7H5zM7 10v4"/><path d="M14 7l6 5-6 5z" class="f"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[name] || ''}</svg>`;
function paintIcons(root = document) {
  for (const b of root.querySelectorAll('[data-icon]')) {
    const label = b.textContent.trim();
    b.innerHTML = svg(b.dataset.icon) + (label ? `<span>${esc(label)}</span>` : '');
    if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.title || label);
  }
}

// ------------------------------------------------------------------ stav
const file = { name: 'DEMO.H', handle: null, enc: 'utf-8', eol: '\r\n', dirty: false };
const settings = Object.assign({
  colorMode: 'type', showRapid: true, showStock: true, rapidRate: 10000, font: 14, split: 42, oneFinger: 'rotate', simSpeed: 1,
  tab: 'edit', focusTool: false, bulkRows: [{ find: '', replace: '' }, { find: '', replace: '' }], bulkOpts: {},
  arcStep: 3, safeOffset: 50, simSeconds: 30, skipHidden: false, skipPos: 'after', showCycles: true, showTool: true, showFuture: true, showPaths: true, showBBox: false, showDro: true,
  macroRenum: true, assist: false,
  numbering: { start: 0, step: 1, space: 1, insertMissing: true },
  feedAdj: { pct: 100, min: null, max: null, dec: null, ge: null, le: null },
  speedAdj: { pct: 100, min: null, max: null, dec: null, ge: null, le: null },
  math: { addrs: ['F'], more: '', op: 'mul', value: 1.1, dec: null, max: null, min: null, strip: false, inc: false, blk: true },
  xform: { cx: 0, cy: 0, angle: 90, mangle: 90, dx: 0, dy: 0, dz: 0, dec: 3, strip: true, blk: true },
  stock: { mode: 'auto', margin: 2, min: null, max: null },
  cmp: { ignoreNums: true, ignoreSpace: true, onlyChanges: true },
}, store.get('settings', {}));
for (const [k, v] of Object.entries({ numbering: { start: 0, step: 1, space: 1, insertMissing: true }, stock: { mode: 'auto', margin: 2 }, cmp: { ignoreNums: true, ignoreSpace: true, onlyChanges: true } })) settings[k] = Object.assign({}, v, settings[k]);
const saveSettings = () => store.set('settings', settings);
let theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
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
      for (const l of e.value) if (l >= 1 && l <= doc.lines) b.add(doc.line(l).from, doc.line(l).from, Decoration.line({ class: 'cm-warnline', attributes: { title: 'Varování – viz panel Informace' } }));
      deco = b.finish();
    }
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});

let parseTimer = 0, saveTimer = 0, suppressCursorSync = false, wantReplace = false;
const run = fn => () => { fn(); return true; };
const appKeys = Prec.highest(keymap.of([
  { key: 'Mod-s', preventDefault: true, run: run(() => saveFile(false)) },
  { key: 'Mod-Shift-s', preventDefault: true, run: run(() => saveFile(true)) },
  { key: 'Mod-o', preventDefault: true, run: run(() => openFile()) },
  { key: 'Mod-h', preventDefault: true, run: run(() => openReplace()) },
  { key: 'Mod-Shift-h', preventDefault: true, run: run(() => openBulk()) },
  { key: 'Mod-g', preventDefault: true, run: run(() => openGoto()) },
  { key: 'Mod-j', preventDefault: true, run: run(() => openGoto()) },
  { key: 'Mod-m', preventDefault: true, run: run(() => cmd('range')) },
  { key: 'Mod-p', preventDefault: true, run: run(() => cmd('print')) },
  { key: 'Mod-u', preventDefault: true, run: run(() => cmd('upper')) },
  { key: 'Mod-Shift-u', preventDefault: true, run: run(() => cmd('lower')) },
  { key: 'Mod-Shift-a', preventDefault: true, run: run(() => cmd('assist')) },
  { key: 'Alt-PageDown', preventDefault: true, run: run(() => jumpTool(1)) },
  { key: 'Alt-PageUp', preventDefault: true, run: run(() => jumpTool(-1)) },
]));
const themeComp = new Compartment();
const searchExt = search({
  top: true,
  createPanel: v => {
    const p = createFindPanel(v, { toast, bulk: (f, r) => openBulk(f, r) });
    if (wantReplace) p.dom.dataset.focus = 'replace';
    wantReplace = false;
    return p;
  },
});
const extensions = () => [
  appKeys, lineNumbers(), highlightActiveLineGutter(), history(), drawSelection(), highlightActiveLine(),
  highlightSelectionMatches(), searchExt,
  keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
  klartext, klartextHighlight, themeComp.of(editorTheme(theme === 'dark')), pickedField, warnField,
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
      if (typeof extra !== 'undefined' && extra) extra.assistUpdate();
    }
  }),
];
const view = new EditorView({ parent: $('#editor'), state: EditorState.create({ doc: '', extensions: extensions() }) });

/** Nový dokument (bez historie zpět). */
function setDoc(text) {
  view.setState(EditorState.create({ doc: text, extensions: extensions() }));
  view.scrollDOM.scrollTop = 0;
  updateCursorStatus();
}
const docText = () => view.state.doc.toString();
const cursorLine = () => view.state.doc.lineAt(view.state.selection.main.head).number - 1;

// ------------------------------------------------------------------ náhled
const viewer = new Viewer($('#view'), {
  onPick(seg) {
    if (seg < 0 || !res) { pickedBlock = -1; viewer.setHighlightBlock(-1); view.dispatch({ effects: setPicked.of(null) }); showHud(-1); updateDro(); return; }
    selectBlock(res.segBlock[seg], true);
  },
  onHover(seg) { if (seg >= 0) showHud(seg, true); else showHud(firstSegOf(pickedBlock), false); },
});
viewer.colorMode = settings.colorMode;
viewer.showRapid = settings.showRapid;
viewer.showStock = settings.showStock;
viewer.oneFinger = settings.oneFinger;
viewer.cb.onMeasure = pts => {
  const el = $('#hud');
  if (pts.length < 2) { el.innerHTML = '<div class="hud-code">Měření: bod 1 = X ' + fmt(pts[0][0]) + ' Y ' + fmt(pts[0][1]) + ' Z ' + fmt(pts[0][2]) + '</div><div class="hud-info">Klikněte na druhý bod dráhy</div>'; el.hidden = false; return; }
  const [a, b] = pts, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  el.innerHTML = `<div class="hud-code">Vzdálenost ${Math.hypot(dx, dy, dz).toFixed(3)} mm</div><div class="hud-info">XY ${Math.hypot(dx, dy).toFixed(3)} · ZX ${Math.hypot(dx, dz).toFixed(3)} · ΔX ${dx.toFixed(3)} ΔY ${dy.toFixed(3)} ΔZ ${dz.toFixed(3)}</div>`;
  el.hidden = false;
};
viewer.cb.onMode = () => refreshToggles();
function applyViewSettings() {
  Object.assign(viewer, { showCycles: settings.showCycles, showTool: settings.showTool, showFuture: settings.showFuture, showBBox: settings.showBBox, showPaths: settings.showPaths, oneFinger: settings.oneFinger });
  $('#dro').hidden = !settings.showDro;
  viewer.redraw();
  window.dispatchEvent(new Event('resize'));
}

function firstSegOf(b) {
  if (!res || b < 0) return -1;
  for (let s = 0; s < res.segBlock.length; s++) if (res.segBlock[s] === b) return s;
  return -1;
}
function lastSegOf(b) {
  if (!res || b < 0) return -1;
  for (let s = res.segBlock.length - 1; s >= 0; s--) if (res.segBlock[s] === b) return s;
  return -1;
}
/** Index nástroje (res.tools) platného na řádku. */
function toolAtLine(line) {
  if (!res) return -1;
  let t = -1;
  res.tools.forEach((x, i) => { if (x.line <= line) t = i; });
  return t;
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
  afterSelect();
  if (fromView && matchMedia('(pointer: fine)').matches) view.focus();
}

function syncFromCursor() {
  if (!res) return;
  const line = cursorLine();
  if (line >= res.lineToBlock.length) return;
  const b = res.lineToBlock[line];
  pickedBlock = b;
  viewer.setHighlightBlock(b);
  view.dispatch({ effects: setPicked.of({ from: res.blockStart[b] + 1, to: res.blockEnd[b] + 1 }) });
  afterSelect();
}
function afterSelect() {
  showHud(firstSegOf(pickedBlock));
  if (!playing) updateDro();
  const t = toolAtLine(cursorLine());
  viewer.setFocusTool(settings.focusTool ? t : -1);
  const sel = $('#tool-list');
  if (t >= 0 && res.tools[t]) sel.value = String(res.tools[t].line);
}

const fmt = v => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(3);
function showHud(seg, hover) {
  const el = $('#hud');
  if (!res || seg < 0) { el.hidden = true; return; }
  const b = res.segBlock[seg];
  const ln = res.blockStart[b] + 1;
  const doc = view.state.doc;
  const text = ln <= doc.lines ? doc.line(ln).text.trim() : '';
  const kind = ['FMAX', 'přímka', 'oblouk', 'cyklus'][res.segKind[seg]];
  el.innerHTML = `<div class="hud-code">${esc(text.length > 90 ? text.slice(0, 90) + '…' : text)}</div><div class="hud-info">ř. ${ln} · ${kind} · délka ${res.segLength[seg].toFixed(2)}</div>`;
  el.classList.toggle('hover', !!hover);
  el.hidden = false;
}

/** Panel souřadnic (jako DRO v Cimco). */
function updateDro(seg, point, dist) {
  const set = (id, v) => { $(id).textContent = v; };
  if (!res || !res.segStart.length) { for (const id of ['x', 'y', 'z', 'ccx', 'ccy', 'r', 'tool', 'feed', 's', 'dist', 'total', 'line']) set('#d-' + id, ''); return; }
  const n = res.segStart.length;
  if (seg == null) {
    seg = pickedBlock >= 0 ? lastSegOf(pickedBlock) : -1;
    if (seg < 0) seg = n - 1;
  }
  if (!point) { const e = (res.segStart[seg] + res.segLen[seg] - 1) * 3; point = [res.pts[e], res.pts[e + 1], res.pts[e + 2]]; }
  if (dist == null) dist = cum[seg + 1] || 0;
  set('#d-x', fmt(point[0])); set('#d-y', fmt(point[1])); set('#d-z', fmt(point[2]));
  const a = res.segArc, k = seg * 4;
  const isArc = a && !isNaN(a[k + 3]);
  set('#d-ccx', isArc ? fmt(a[k]) : ''); set('#d-ccy', isArc ? fmt(a[k + 1]) : ''); set('#d-r', isArc ? fmt(a[k + 3]) : '');
  const t = res.tools[res.segTool[seg]];
  set('#d-tool', t ? t.id : '–');
  set('#d-s', t && t.s != null ? String(t.s) : '');
  const f = res.segFeed[seg];
  set('#d-feed', res.segKind[seg] === K_RAPID ? 'FMAX' : f > 0 ? String(Math.round(f * 1000) / 1000) : '');
  set('#d-dist', dist.toFixed(3));
  set('#d-total', (cum[n] || 0).toFixed(3));
  const b = res.segBlock[seg];
  set('#d-line', (res.blockStart[b] + 1) + (res.blockNum[b] >= 0 ? ' / N' + res.blockNum[b] : ''));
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

function parseOpts() { return { rapidRate: +settings.rapidRate || 10000, arcStepDeg: +settings.arcStep || 3, safeOffset: +settings.safeOffset || 0, skipHidden: !!settings.skipHidden }; }

/** Polotovar podle nastavení obrobku (BLK FORM / rozsah dráhy / ručně). */
function applyStock(r) {
  r.blkStock = r.stock;
  const o = settings.stock;
  let st = r.stock;
  const fromPath = () => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let s = 0; s < r.segStart.length; s++) {
      if (r.segKind[s] === K_RAPID) continue;
      const a = r.segStart[s] * 3, e = a + r.segLen[s] * 3;
      for (let i = a; i < e; i += 3) for (let k = 0; k < 3; k++) { const v = r.pts[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
    }
    if (!isFinite(mn[0])) return null;
    const m = +o.margin || 0;
    const top = mn[2] < 0 ? 0 : mx[2];
    return { type: 'box', axis: 'Z', min: [mn[0] - m, mn[1] - m, mn[2] - m], max: [mx[0] + m, mx[1] + m, top], source: 'path' };
  };
  if (o.mode === 'path' || (o.mode === 'auto' && !st)) st = fromPath();
  else if (o.mode === 'manual' && o.min && o.max) st = { type: 'box', axis: 'Z', min: o.min.slice(), max: o.max.slice(), source: 'manual' };
  r.stock = st;
  if (st) for (let a = 0; a < 3; a++) { r.bounds.min[a] = Math.min(r.bounds.min[a], st.min[a]); r.bounds.max[a] = Math.max(r.bounds.max[a], st.max[a]); }
}
function runParse() {
  const id = ++reqId;
  const text = docText();
  $('#st-parse').textContent = 'počítám…';
  if (worker) worker.postMessage({ id, text, opts: parseOpts() });
  else setTimeout(() => { if (id === reqId) onResult(interpret(text, parseOpts())); }, 0);
}

function onResult(r) {
  applyStock(r);
  window.__kvLast = r;
  try { window.dispatchEvent(new CustomEvent('kv:parsed', { detail: r })); } catch { /* starý prohlížeč */ }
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
  view.dispatch({ effects: setWarn.of([...new Set(r.warnings.map(w => w.line + 1))]) });
  fillToolList();
  afterSelect();
  renderInfo();
  $('#st-parse').textContent = `${r.blockStart.length} bloků · ${n} drah · ${r.ms} ms`;
  const wc = $('#st-warn');
  wc.textContent = r.warnings.length ? `⚠ ${r.warnings.length} varování` : '✓ bez varování';
  wc.classList.toggle('bad', r.warnings.length > 0);
}

function fillToolList() {
  const sel = $('#tool-list');
  sel.innerHTML = res.tools.length
    ? res.tools.map((t, i) => `<option value="${t.line}">${i + 1}. T${esc(t.id)}${t.s != null ? ' S' + t.s : ''}${t.f != null ? ' F' + t.f : ''} · ř. ${t.line + 1}</option>`).join('')
    : '<option value="">žádný TOOL CALL</option>';
}

// ------------------------------------------------------------------ simulace
let playing = false, simAtEnd = true, cum = new Float64Array(1), simDist = 0, lastT = 0, lastSimBlock = -1;
function buildCum() {
  const n = res.segStart.length;
  cum = new Float64Array(n + 1);
  for (let s = 0; s < n; s++) cum[s + 1] = cum[s] + res.segLength[s];
}
function simTo(n, frac) {
  if (!res) return;
  const max = res.segStart.length;
  n = Math.max(0, Math.min(max, n));
  $('#sim').value = n;
  simAtEnd = n >= max && !frac;
  viewer.simFrac = frac || 0;
  viewer.setSim(simAtEnd ? -1 : n);
  if (!max) return;
  if (simAtEnd) { updateDro(max - 1); return; }
  const s = Math.min(n, max - 1);
  const b = res.segBlock[s];
  if (b !== lastSimBlock) { lastSimBlock = b; selectBlock(b, false); }
  if (frac) {
    const part = viewer.partial(s, frac);
    updateDro(s, part[part.length - 1], cum[s] + res.segLength[s] * frac);
  } else updateDro(n > 0 ? n - 1 : 0, n > 0 ? null : startPoint(), n > 0 ? cum[n] : 0);
}
const startPoint = () => { const e = res.segStart[0] * 3; return [res.pts[e], res.pts[e + 1], res.pts[e + 2]]; };
function setPlayIcon() { const b = $('#b-play'); b.innerHTML = svg(playing ? 'pause' : 'play'); b.classList.toggle('on', playing); }
function play() {
  if (!res || !res.segStart.length) return;
  if (simAtEnd) { simDist = 0; simTo(0); }
  playing = true; setPlayIcon();
  lastT = performance.now();
  requestAnimationFrame(tick);
}
function pause() { playing = false; setPlayIcon(); }
function tick(t) {
  if (!playing || !res) return;
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  const total = cum[cum.length - 1] || 1;
  simDist += dt * total / (+settings.simSeconds || 30) * settings.simSpeed;
  if (simDist >= total) { simTo(res.segStart.length); pause(); return; }
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= simDist) lo = m; else hi = m; }
  const frac = cum[lo + 1] > cum[lo] ? (simDist - cum[lo]) / (cum[lo + 1] - cum[lo]) : 0;
  simTo(lo, frac);
  requestAnimationFrame(tick);
}
/** Posun simulace na konec dalšího segmentu splňujícího podmínku. */
function simSeek(test, what) {
  if (!res) return;
  pause();
  const n = res.segStart.length;
  let s = Math.min(+$('#sim').value, n);
  if (s >= n) s = 0;
  for (let k = s; k < n; k++) if (test(k)) { simDist = cum[k + 1]; simTo(k + 1); return; }
  toast('Žádný další ' + what);
}
function simSeekZ() {
  if (!res) return;
  pause();
  const n = res.segStart.length;
  let s = Math.min(+$('#sim').value, n);
  if (s >= n) s = 0;
  const zEnd = k => res.pts[(res.segStart[k] + res.segLen[k] - 1) * 3 + 2];
  const z0 = s > 0 ? zEnd(s - 1) : res.pts[res.segStart[0] * 3 + 2];
  for (let k = s; k < n; k++) {
    const z = zEnd(k);
    if (Math.abs(z - z0) > 1e-4 && res.segKind[k] !== K_RAPID) { simDist = cum[k + 1]; simTo(k + 1); toast('Úroveň Z ' + fmt(z)); return; }
  }
  toast('Žádná další úroveň Z');
}
function simStep(d) {
  pause();
  const n = Math.max(0, Math.min(res ? res.segStart.length : 0, +$('#sim').value + d));
  simDist = cum[n] || 0;
  simTo(n);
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
const outputBytes = () => encode(view.state.doc.toJSON().join(file.eol), file.enc);

function loadText(bytes, name, extra = {}) {
  const { text, enc } = decode(bytes);
  file.name = name || 'PROGRAM.H';
  file.handle = extra.handle || null;
  file.enc = enc;
  file.eol = /\r\n/.test(text) ? '\r\n' : (/\n/.test(text) ? '\n' : '\r\n');
  gotFirst = false;
  pickedBlock = -1;
  pause(); simAtEnd = true;
  setDoc(text);
  file.original = text;
  setDirty(false);
  autosave();
  addRecent(file.name, text);
  runParse();
  toast('Načteno: ' + file.name + (enc !== 'utf-8' ? ' (' + enc + ')' : ''));
}

async function openFile() {
  try {
    if (window.showOpenFilePicker) {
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

async function saveFile(as) {
  const bytes = outputBytes();
  try {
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
    const f = new File([bytes], file.name, { type: 'text/plain' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: file.name });
    else saveFile(true);
  } catch (e) { if (e && e.name !== 'AbortError') toast('Sdílení selhalo: ' + e.message, true); }
}

function newFile() {
  if (file.dirty && !confirm('Zahodit neuložené změny?')) return;
  const t = ['0  BEGIN PGM NOVY MM', '1  BLK FORM 0.1 Z  X+0  Y+0  Z-20', '2  BLK FORM 0.2  X+100  Y+100  Z+0',
    '3  TOOL CALL 1 Z S3000 F500', '4  L  Z+100 R0 FMAX M3', '5  L  X+0  Y+0 R0 FMAX', '6  L  Z+2 R0 FMAX',
    '7  L  Z+100 R0 FMAX M30', '8  END PGM NOVY MM', ''].join('\r\n');
  loadText(new TextEncoder().encode(t), 'NOVY.H');
  setDirty(true);
}

function setDirty(d) {
  file.dirty = d;
  $('#st-file').textContent = file.name + (d ? ' •' : '');
  $('#doc-name').textContent = file.name + (d ? ' *' : '');
  $('#doc-meta').textContent = (file.enc === 'utf-8' ? 'UTF-8' : 'Win-1250') + ' · ' + (file.eol === '\r\n' ? 'CRLF' : 'LF');
  document.title = (d ? '• ' : '') + file.name + ' – KlarView';
}
function autosave() { store.set('autosave', { text: docText(), name: file.name, enc: file.enc, eol: file.eol, dirty: file.dirty, original: file.original && file.original.length < 300000 ? file.original : null }); }

// ------------------------------------------------------------------ nástroje: předchozí / další
function gotoLine(i) {
  const doc = view.state.doc;
  i = Math.max(0, Math.min(doc.lines - 1, i));
  const line = doc.line(i + 1);
  view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
}
function jumpTool(dir) {
  const lines = view.state.doc.toJSON();
  const calls = toolCallLines(lines);
  if (!calls.length) { toast('Program neobsahuje TOOL CALL'); return; }
  const cur = cursorLine();
  const target = dir > 0 ? calls.find(c => c > cur) : [...calls].reverse().find(c => c < cur);
  if (target == null) { toast(dir > 0 ? 'Už je poslední nástroj' : 'Už je první nástroj'); return; }
  pause();
  gotoLine(target);
  toast(`${calls.indexOf(target) + 1}/${calls.length}  ${describeToolCall(lines[target])}`);
}

// ------------------------------------------------------------------ hledání / nahrazení
function openFind() { view.focus(); openSearchPanel(view); }
function openReplace() {
  if (searchPanelOpen(view.state)) { const r = view.dom.querySelector('.kv-find [name="replace"]'); if (r) { r.focus(); r.select(); } return; }
  wantReplace = true;
  openSearchPanel(view);
}

/** Rozsah pro hromadné operace. lines=true → celé řádky. */
function scopeRange(scope, lines) {
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  if (scope === 'sel') {
    if (sel.empty) { toast('Nejdřív označte text v editoru', true); return null; }
    if (!lines) return { from: sel.from, to: sel.to, line: doc.lineAt(sel.from).number - 1 };
    const a = doc.lineAt(sel.from), b = doc.lineAt(sel.to);
    return { from: a.from, to: b.to, line: a.number - 1 };
  }
  if (scope === 'tool') {
    const [f, t] = toolRange(doc.toJSON(), cursorLine());
    return { from: doc.line(f + 1).from, to: doc.line(t + 1).to, line: f };
  }
  return { from: 0, to: doc.length, line: 0 };
}
const radio = name => (document.querySelector(`input[name="${name}"]:checked`) || {}).value || 'all';

// --- hromadné nahrazení
function renderBulkRows() {
  const box = $('#bulk-rows');
  box.innerHTML = '';
  settings.bulkRows.forEach((r, i) => {
    const row = document.createElement('div');
    row.className = 'pair';
    row.innerHTML = `<input placeholder="hledat" value="${esc(r.find)}" data-k="find" aria-label="Hledat ${i + 1}" spellcheck="false" autocomplete="off">
      <span class="arrow">→</span>
      <input placeholder="nahradit" value="${esc(r.replace)}" data-k="replace" aria-label="Nahradit ${i + 1}" spellcheck="false" autocomplete="off">
      <span class="cnt"></span><button type="button" title="Odebrat řádek" aria-label="Odebrat řádek">✕</button>`;
    row.querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => { r[inp.dataset.k] = inp.value; saveSettings(); bulkPreview(); }));
    row.querySelector('button').onclick = () => { settings.bulkRows.splice(i, 1); if (!settings.bulkRows.length) settings.bulkRows.push({ find: '', replace: '' }); saveSettings(); renderBulkRows(); bulkPreview(); };
    box.append(row);
  });
}
function bulkOpts() { return { caseSensitive: $('#bulk-case').checked, wholeWord: $('#bulk-word').checked, regexp: $('#bulk-re').checked }; }
function bulkPreview() {
  const rg = scopeRange(radio('bulk-scope'), false);
  const cells = $$('#bulk-rows .cnt');
  if (!rg) { cells.forEach(c => (c.textContent = '')); $('#bulk-sum').textContent = ''; return null; }
  const text = view.state.sliceDoc(rg.from, rg.to);
  const r = replaceInText(text, settings.bulkRows, bulkOpts());
  r.counts.forEach((n, i) => { const c = cells[i]; if (!c) return; c.textContent = n < 0 ? 'chyba' : settings.bulkRows[i].find ? n + '×' : ''; c.classList.toggle('bad', n < 0); });
  const sum = r.counts.reduce((a, b) => a + Math.max(0, b), 0);
  $('#bulk-sum').textContent = `Celkem ${sum} náhrad`;
  return { rg, r, sum };
}
function openBulk(find, replace) {
  if (find) {
    const empty = settings.bulkRows.find(r => !r.find);
    if (empty) { empty.find = find; empty.replace = replace || ''; } else settings.bulkRows.push({ find, replace: replace || '' });
  }
  Object.assign(settings.bulkOpts, {});
  $('#bulk-case').checked = !!settings.bulkOpts.caseSensitive;
  $('#bulk-word').checked = !!settings.bulkOpts.wholeWord;
  $('#bulk-re').checked = !!settings.bulkOpts.regexp;
  renderBulkRows();
  $('#dlg-bulk').showModal();
  bulkPreview();
}
function bindBulk() {
  $('#bulk-add').onclick = () => { settings.bulkRows.push({ find: '', replace: '' }); saveSettings(); renderBulkRows(); $$('#bulk-rows input[data-k="find"]').pop().focus(); };
  for (const id of ['#bulk-case', '#bulk-word', '#bulk-re']) $(id).addEventListener('change', () => { settings.bulkOpts = bulkOpts(); saveSettings(); bulkPreview(); });
  $$('input[name="bulk-scope"]').forEach(r => r.addEventListener('change', bulkPreview));
  $('#bulk-preview').onclick = bulkPreview;
  $('#bulk-apply').onclick = () => {
    const p = bulkPreview();
    if (!p) return;
    if (!p.sum) { toast('Nic k nahrazení'); return; }
    view.dispatch({ changes: { from: p.rg.from, to: p.rg.to, insert: p.r.text }, userEvent: 'input.replace.all' });
    $('#dlg-bulk').close();
    toast(`Hromadně nahrazeno ${p.sum}× (Ctrl+Z vrátí)`);
  };
}

// --- přejít na
function openGoto() { const i = $('#goto-in'); i.value = ''; $('#dlg-goto').showModal(); i.focus(); }
function bindGoto() {
  $('#goto-form').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const v = $('#goto-in').value.trim();
    let m = /^N\s*(\d+)$/i.exec(v);
    if (m && res) {
      const n = +m[1];
      const b = res.blockNum.indexOf(n);
      if (b < 0) { e.preventDefault(); toast('Blok N' + n + ' nenalezen', true); return; }
      setTimeout(() => selectBlock(b, true));
      return;
    }
    m = /^\d+$/.exec(v);
    if (m) { setTimeout(() => { gotoLine(+v - 1); view.focus(); }); return; }
    e.preventDefault(); toast('Zadejte číslo řádku nebo N + číslo bloku', true);
  });
}

// ------------------------------------------------------------------ info panel
function renderInfo() {
  if (!res) return;
  const r = res;
  const el = $('#info-body');
  const t = min => { const m = Math.floor(min), s = Math.round((min - m) * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min ${s} s`; };
  const pb = r.pathBounds;
  const ok = isFinite(pb.min[0]);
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
    <section><h3>Nastavení</h3><p><button type="button" class="lnk" data-cmd="settings">Nastavení editoru…</button> · <button type="button" class="lnk" data-cmd="plotSetup">Vykreslení…</button> · <button type="button" class="lnk" data-cmd="stockSetup">Obrobek…</button></p>
      <p class="muted">Polotovar: ${r.stock ? (r.stock.source === 'path' ? 'z rozsahu dráhy' : r.stock.source === 'manual' ? 'ruční' : 'BLK FORM') : 'není'}</p></section>
    <p class="muted">CNC Edit ${VERSION} · Heidenhain Klartext, 3 osy. Zobrazení je orientační – vždy ověřte simulací na stroji.</p>`;
  el.querySelectorAll('[data-line]').forEach(li => li.addEventListener('click', () => {
    selectBlock(res.lineToBlock[+li.dataset.line], true);
    if (matchMedia('(max-width: 900px)').matches) toggleInfo(false);
  }));
}
const TOOL_COLORS = ['#4fb3ff', '#4ade80', '#fbbf24', '#f472b6', '#a78bfa', '#2dd4bf', '#fb923c', '#a3e635', '#60a5fa', '#f87171'];
const toolColor = i => TOOL_COLORS[(i + 1) % TOOL_COLORS.length];
function toggleInfo(force) {
  const a = $('#info');
  const show = force ?? a.hidden;
  a.hidden = !show;
}
function applyFont() { document.documentElement.style.setProperty('--ed-font', settings.font + 'px'); view.requestMeasure(); }

// ------------------------------------------------------------------ motiv
function applyTheme(t) {
  theme = t === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  store.set('theme', theme);
  view.dispatch({ effects: themeComp.reconfigure(editorTheme(theme === 'dark')) });
  viewer.refreshColors();
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#10151e' : '#f3f4f6';
  for (const b of $$('[data-cmd="theme"]')) { b.dataset.icon = theme === 'dark' ? 'theme' : 'themeDark'; b.innerHTML = svg(b.dataset.icon); }
}

// ------------------------------------------------------------------ ribbon a příkazy
const COMMANDS = {
  new: newFile, open: openFile, save: () => saveFile(false), saveas: () => saveFile(true), share: shareFile,
  info: () => toggleInfo(),
  undo: () => undo(view), redo: () => redo(view),
  find: openFind, replace: openReplace, bulk: () => openBulk(), goto: openGoto,
  toolPrev: () => jumpTool(-1), toolNext: () => jumpTool(1),
  fontDown: () => { settings.font = Math.max(9, settings.font - 1); saveSettings(); applyFont(); },
  fontUp: () => { settings.font = Math.min(28, settings.font + 1); saveSettings(); applyFont(); },
  'view-iso': () => viewer.setView('iso'), 'view-top': () => viewer.setView('top'), 'view-front': () => viewer.setView('front'), 'view-right': () => viewer.setView('right'),
  'view-bottom': () => viewer.setView('bottom'), 'view-back': () => viewer.setView('back'), 'view-left': () => viewer.setView('left'),
  fit: () => viewer.fit(),
  viewReset: () => { viewer.setView('iso'); viewer.userView = false; viewer.fit(); },
  zoomIn: () => viewer.zoomBy(1.35), zoomOut: () => viewer.zoomBy(1 / 1.35),
  zoomBox: () => { viewer.setMode('zoomBox'); if (viewer.mode) toast('Tažením v náhledu označte oblast'); },
  measure: () => { if (viewer.setMode('measure')) toast('Klikněte na dva body dráhy'); else $('#hud').hidden = true; },
  toggleBBox: () => { settings.showBBox = !settings.showBBox; applyViewSettings(); },
  togglePaths: () => { settings.showPaths = !settings.showPaths; applyViewSettings(); },
  toggleCycles: () => { settings.showCycles = !settings.showCycles; applyViewSettings(); },
  toggleFuture: () => { settings.showFuture = !settings.showFuture; applyViewSettings(); },
  toggleTool: () => { settings.showTool = !settings.showTool; applyViewSettings(); },
  toggleDro: () => { settings.showDro = !settings.showDro; applyViewSettings(); },
  simNextCut: () => simSeek(s => res.segKind[s] !== K_RAPID, 'řezný pohyb'),
  simNextZ: () => simSeekZ(),
  simNextTool: () => { const n = Math.min(+$('#sim').value, res ? res.segStart.length - 1 : 0); const t0 = res && res.segTool[Math.max(0, n - 1)]; simSeek(s => res.segTool[s] !== t0, 'nástroj'); },
  toggleRapid: () => { settings.showRapid = !settings.showRapid; viewer.showRapid = settings.showRapid; viewer.redraw(); },
  toggleStock: () => { settings.showStock = !settings.showStock; viewer.showStock = settings.showStock; viewer.redraw(); },
  toggleColors: () => { settings.colorMode = settings.colorMode === 'tool' ? 'type' : 'tool'; viewer.setColorMode(settings.colorMode); },
  toggleFocus: () => { settings.focusTool = !settings.focusTool; afterSelect(); },
  theme: () => applyTheme(theme === 'dark' ? 'light' : 'dark'),
  simStart: () => { pause(); simDist = 0; simTo(0); },
  simEnd: () => { pause(); simTo(res ? res.segStart.length : 0); },
  simPrev: () => simStep(-1), simNext: () => simStep(1),
  simPlay: () => (playing ? pause() : play()),
};
function refreshToggles() {
  const st = { toggleRapid: settings.showRapid, toggleStock: settings.showStock, toggleColors: settings.colorMode === 'tool', toggleFocus: settings.focusTool,
    togglePaths: settings.showPaths, toggleCycles: settings.showCycles, toggleFuture: settings.showFuture, toggleTool: settings.showTool, toggleBBox: settings.showBBox,
    toggleDro: settings.showDro, zoomBox: viewer.mode === 'zoomBox', measure: viewer.mode === 'measure', assist: typeof extra !== 'undefined' && extra && extra.assistOn(),
    cmpNums: settings.cmp.ignoreNums, cmpSpace: settings.cmp.ignoreSpace, cmpWords: settings.cmp.onlyChanges };
  for (const b of $$('button.toggle')) b.classList.toggle('on', !!st[b.dataset.cmd]);
}
function selectTab(t, fromClick) {
  const rib = $('#ribbon');
  if (fromClick && settings.tab === t) rib.classList.toggle('collapsed');
  else rib.classList.remove('collapsed');
  settings.tab = t; saveSettings();
  for (const b of $$('.tab')) { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
  for (const p of $$('.rpanel')) p.classList.toggle('on', p.dataset.panel === t);
}
function bindRibbon() {
  paintIcons();
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-cmd]');
    if (!b) return;
    const f = COMMANDS[b.dataset.cmd];
    if (f) { f(); refreshToggles(); }
  });
  for (const b of $$('.tab')) b.addEventListener('click', () => selectTab(b.dataset.tab, true));
  selectTab(settings.tab || 'edit');
  refreshToggles();
  $('#tool-list').addEventListener('change', e => { if (e.target.value !== '') { pause(); gotoLine(+e.target.value); view.focus(); } });
  $('#info-close').onclick = () => toggleInfo(false);
  $('#st-warn').onclick = () => toggleInfo(true);
  $('#sim').addEventListener('input', e => { pause(); const n = +e.target.value; simDist = cum[n] || 0; simTo(n); });
  const sp = $('#sim-speed');
  sp.value = String(settings.simSpeed);
  sp.addEventListener('change', () => { settings.simSpeed = +sp.value; saveSettings(); });
  if (!navigator.canShare) $$('.share-btn').forEach(b => (b.hidden = true));
  setPlayIcon();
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
      const p = portrait ? ((rect.bottom - ev.clientY) / rect.height) * 100 : ((ev.clientX - rect.left) / rect.width) * 100;
      settings.split = Math.max(15, Math.min(85, p));
      apply();
    };
    const up = () => { div.removeEventListener('pointermove', move); div.removeEventListener('pointerup', up); saveSettings(); };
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
  const st = view.state;
  const h = st.selection.main.head;
  const l = st.doc.lineAt(h);
  $('#st-pos').textContent = `Ř. ${l.number}/${st.doc.lines}, Sl. ${h - l.from + 1}`;
  const bytes = st.doc.length + (st.doc.lines - 1) * (file.eol.length - 1);
  $('#st-size').textContent = bytes.toLocaleString('cs-CZ') + ' B';
}

document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', async e => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) loadText(new Uint8Array(await f.arrayBuffer()), f.name);
});
window.addEventListener('beforeunload', e => { if (file.dirty) { autosave(); e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.hidden) autosave(); });
document.addEventListener('keydown', e => {
  if (compare.active && (e.ctrlKey || e.metaKey) && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    cmd({ ArrowUp: 'cmpPrev', ArrowDown: 'cmpNext', ArrowLeft: 'cmpSyncL', ArrowRight: 'cmpSyncR' }[e.key]);
    return;
  }
  if (e.key === 'Escape' && viewer.mode) { viewer.mode = null; viewer.setMode(null); refreshToggles(); $('#hud').hidden = true; }
  if (e.key === 'F3' && !(e.target.closest && e.target.closest('.cm-editor'))) { e.preventDefault(); cmd(e.shiftKey ? 'findPrev' : 'findNext'); return; }
  if (e.target.closest && e.target.closest('.cm-editor, input, select, textarea, dialog')) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); saveFile(e.shiftKey); }
  else if (mod && k === 'o') { e.preventDefault(); openFile(); }
  else if (mod && k === 'f') { e.preventDefault(); openFind(); }
  else if (mod && k === 'h') { e.preventDefault(); e.shiftKey ? openBulk() : openReplace(); }
  else if (mod && (k === 'g' || k === 'j')) { e.preventDefault(); openGoto(); }
  else if (mod && k === 'p') { e.preventDefault(); cmd('print'); }
  else if (mod && k === 'm') { e.preventDefault(); cmd('range'); }
  else if (e.altKey && e.key === 'PageDown') { e.preventDefault(); jumpTool(1); }
  else if (e.altKey && e.key === 'PageUp') { e.preventDefault(); jumpTool(-1); }
  else if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
  else if (k === 'f' && !mod) viewer.fit();
});

// ------------------------------------------------------------------ rozšíření (CIMCO funkce)
function addRecent(name, text) {
  if (text.length > 400000) return;
  const list = store.get('recent', []).filter(r => r.name !== name);
  list.unshift({ name, text, time: Date.now() });
  while (list.length > 8 || JSON.stringify(list).length > 2500000) list.pop();
  store.set('recent', list);
}
function pickFile() {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.onchange = async () => { const f = inp.files[0]; resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null); };
    inp.click();
  });
}
async function saveTextAs(name, text) {
  const bytes = encode(text, file.enc);
  try {
    if (window.showSaveFilePicker) {
      const h = await window.showSaveFilePicker({ suggestedName: name });
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      toast('Uloženo: ' + h.name); return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function cmd(name) { const f = COMMANDS[name]; if (f) { f(); refreshToggles(); } }
const compare = new Compare($('#compare'), {
  extensions: () => [klartext, klartextHighlight, editorTheme(theme === 'dark')],
  settings: settings.cmp,
  toast,
  onExit(text, changed) {
    if (changed) { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); toast('Změny z porovnání převzaty do editoru (Ctrl+Z vrátí)'); }
    selectTab('edit');
  },
});
const extra = createCommands({
  view, viewer, toast, settings, saveSettings, store, file, compare,
  getRes: () => res, scopeRange, cursorLine, gotoLine, loadText, decode, pickFile, saveTextAs, runParse,
  openFind, selectTab, setDirty, applyFont, applyViewSettings, refreshToggles,
  applyTheme: t => applyTheme(t), theme: () => theme,
});
Object.assign(COMMANDS, extra.commands);

// ------------------------------------------------------------------ start
bindRibbon();
extra.fillMacros();
applyViewSettings();
extra.assistUpdate();
bindSplit();
bindBulk();
bindGoto();
applyFont();
applyTheme(theme);
$('#ver').textContent = VERSION;
if (/(^|\.)jerzik\.cz$/.test(location.hostname)) { const b = $('#brand'); b.href = '/cnc/'; b.title = 'Zpět na jerzik.cz / CNC'; }
(() => {
  const a = store.get('autosave', null);
  if (a && a.text) {
    gotFirst = false;
    file.name = a.name || 'PROGRAM.H'; file.enc = a.enc || 'utf-8'; file.eol = a.eol || '\r\n';
    setDoc(a.text); file.original = a.original || a.text; setDirty(!!a.dirty); runParse();
    return;
  }
  loadText(new TextEncoder().encode(DEMO), 'DEMO.H');
})();
