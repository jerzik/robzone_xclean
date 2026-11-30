// CNC Edit – příkazy a dialogy podle CIMCO Edit v6 (Editor, NC funkce, Backplot, Porovnání souborů).
import { EditorView } from '@codemirror/view';
import { findNext, findPrevious, getSearchQuery } from '@codemirror/search';
import { undo, redo } from '@codemirror/commands';
import {
  renumberAdv, removeNumbers, setBlockSkip, removeEmptyLines, removeComments, insertText, removeText, changeCase,
  mathValues, transformXY, toolCallLines,
} from './nctools.js';
import { toISO } from './iso.js';
import { BUILTIN_MACROS, macroParams, expandMacro, macroFromText } from './macros.js';
import { describe } from './assistant.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmt3 = v => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(3);

// ---------------------------------------------------------------- obecný dialog
export function dialog({ title, body, buttons = [], wide = false, onOpen }) {
  const d = document.createElement('dialog');
  d.className = 'dlg' + (wide ? ' wide' : '');
  d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><div class="dlg-body">${body}</div><div class="dlg-foot"><span class="muted dlg-sum"></span></div></form>`;
  const foot = $('.dlg-foot', d);
  for (const b of buttons) {
    const el = document.createElement('button');
    el.type = b.close ? 'submit' : 'button';
    if (b.close) el.value = 'cancel';
    el.textContent = b.label;
    if (b.primary) el.className = 'primary';
    if (b.onClick) el.addEventListener('click', async e => { e.preventDefault(); const r = await b.onClick(api); if (r !== false && !b.keep) close(); });
    foot.append(el);
  }
  const host = $('#dlg-host') || document.body;
  host.append(d);
  const close = () => { try { d.close(); } catch { /* zavřeno */ } d.remove(); };
  d.addEventListener('close', () => d.remove());
  const api = {
    el: d, close,
    q: s => $(s, d),
    val: s => { const e = $(s, d); return e.type === 'checkbox' ? e.checked : e.value; },
    num: s => { const v = String($(s, d).value).replace(',', '.').trim(); return v === '' ? null : parseFloat(v); },
    sum: t => { $('.dlg-sum', d).textContent = t; },
  };
  d.showModal();
  if (onOpen) onOpen(api);
  return api;
}

const scopeHtml = (name, def = 'all') => `<div class="scope" role="radiogroup" aria-label="Rozsah"><span>Rozsah:</span>
  <label><input type="radio" name="${name}" value="all"${def === 'all' ? ' checked' : ''}> celý program</label>
  <label><input type="radio" name="${name}" value="sel"${def === 'sel' ? ' checked' : ''}> pouze výběr</label>
  <label><input type="radio" name="${name}" value="tool"${def === 'tool' ? ' checked' : ''}> aktuální nástroj</label></div>`;
const radioVal = (api, name) => ($(`input[name="${name}"]:checked`, api.el) || {}).value || 'all';

// ---------------------------------------------------------------- příkazy
export function createCommands(ctx) {
  const { view, toast, settings, saveSettings } = ctx;
  const S = settings;
  const res = () => ctx.getRes();

  /** Nahradí text v rozsahu jako jeden krok zpět. */
  function apply(rg, text, msg) {
    const cur = view.state.sliceDoc(rg.from, rg.to);
    if (cur === text) { toast('Beze změny'); return false; }
    view.dispatch({ changes: { from: rg.from, to: rg.to, insert: text }, userEvent: 'input.nc' });
    if (msg) toast(msg + ' (Ctrl+Z vrátí)');
    return true;
  }
  /** Funkce nad celými řádky v rozsahu (výběr, je‑li, jinak celý program). */
  function onLines(fn, msg, scope) {
    const sel = view.state.selection.main;
    let rg;
    if (scope === 'line' && sel.empty) { const l = view.state.doc.lineAt(sel.head); rg = { from: l.from, to: l.to, line: l.number - 1 }; }
    else rg = ctx.scopeRange(scope && scope !== 'line' ? scope : (sel.empty ? 'all' : 'sel'), true);
    if (!rg) return;
    const r = fn(view.state.sliceDoc(rg.from, rg.to), rg);
    apply(rg, typeof r === 'string' ? r : r.text, typeof msg === 'function' ? msg(r) : msg);
  }

  // ------------------------------------------------ soubory
  function recent() {
    const list = ctx.store.get('recent', []);
    const pop = $('#pop');
    if (!list.length) { toast('Seznam naposledy otevřených souborů je prázdný'); return; }
    pop.innerHTML = '<div class="pop-h">Naposledy otevřené</div>' + list.map((r, i) => `<button data-i="${i}"><b>${esc(r.name)}</b><small>${new Date(r.time).toLocaleString('cs-CZ')} · ${(r.text.length / 1024).toFixed(1)} kB</small></button>`).join('') + '<button class="pop-clear" data-clear>Vymazat seznam</button>';
    const btn = document.querySelector('.rpanel.on [data-cmd="recent"]') || document.querySelector('[data-cmd="recent"]');
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.min(r.left, innerWidth - 320) + 'px'; pop.style.top = r.bottom + 4 + 'px';
    pop.hidden = false;
    const off = e => { if (!pop.contains(e.target) && !e.target.closest('[data-cmd="recent"]')) { pop.hidden = true; document.removeEventListener('pointerdown', off); } };
    setTimeout(() => document.addEventListener('pointerdown', off));
    pop.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      pop.hidden = true;
      if (b.hasAttribute('data-clear')) { ctx.store.set('recent', []); toast('Seznam vymazán'); return; }
      const it = list[+b.dataset.i];
      if (ctx.file.dirty && !confirm('Zahodit neuložené změny?')) return;
      ctx.loadText(new TextEncoder().encode(it.text), it.name);
    };
  }
  async function insertFile(append) {
    const f = await ctx.pickFile(); if (!f) return;
    const { text } = ctx.decode(f.bytes);
    const t = text.replace(/\r\n?/g, '\n');
    if (append) {
      const doc = view.state.doc;
      view.dispatch({ changes: { from: doc.length, insert: (doc.length && !doc.toString().endsWith('\n') ? '\n' : '') + t } });
    } else {
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      view.dispatch({ changes: { from: line.from, insert: t.endsWith('\n') ? t : t + '\n' } });
    }
    toast((append ? 'Připojeno: ' : 'Vloženo: ') + f.name);
  }
  function print() {
    const sel = view.state.selection.main;
    const doc = view.state.doc;
    let a = 1, b = doc.lines;
    if (!sel.empty) { a = doc.lineAt(sel.from).number; b = doc.lineAt(sel.to).number; }
    const rows = [];
    for (let l = a; l <= b; l++) rows.push(`<tr><td>${l}</td><td>${esc(doc.line(l).text) || '&nbsp;'}</td></tr>`);
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ctx.file.name)}</title><style>
      body{font:10.5pt Consolas,"DejaVu Sans Mono",monospace;margin:12mm;color:#000}h1{font:bold 12pt Arial,sans-serif;margin:0 0 4mm;display:flex;justify-content:space-between}
      h1 small{font-weight:normal;color:#555}table{border-collapse:collapse}td{padding:0 6px;white-space:pre;vertical-align:top}td:first-child{color:#888;text-align:right;border-right:1px solid #ccc}
      </style></head><body><h1><span>${esc(ctx.file.name)}${!sel.empty ? ' (ř. ' + a + '–' + b + ')' : ''}</span><small>${new Date().toLocaleString('cs-CZ')} · CNC Edit</small></h1><table>${rows.join('')}</table></body></html>`;
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.append(fr);
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 1500); }, 150);
  }

  // ------------------------------------------------ editace
  async function copy(cut) {
    const sel = view.state.selection.main;
    if (sel.empty) { toast('Není označen text'); return; }
    const t = view.state.sliceDoc(sel.from, sel.to);
    try { await navigator.clipboard.writeText(t); } catch { toast('Schránka není dostupná – použijte Ctrl+C', true); return; }
    if (cut) view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: 'delete.cut' });
    toast(cut ? 'Vyjmuto do schránky' : 'Zkopírováno do schránky');
  }
  async function paste() {
    let t;
    try { t = await navigator.clipboard.readText(); } catch { toast('Prohlížeč nepovolil čtení schránky – použijte Ctrl+V', true); return; }
    view.dispatch(view.state.replaceSelection(t.replace(/\r\n?/g, '\n')));
    view.focus();
  }
  function selectAll() { view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } }); view.focus(); }
  function range() {
    const lines = view.state.doc.toJSON();
    dialog({
      title: 'Označit / smazat rozsah',
      body: `<div class="grid2">
          <label>Druh<select id="rg-type"><option value="line">čísla řádků</option><option value="block">čísla bloků (N)</option><option value="tool">od výměny nástroje do další</option></select></label>
          <label>Od<input id="rg-from" inputmode="numeric" value="${ctx.cursorLine() + 1}"></label>
          <label>Do<input id="rg-to" inputmode="numeric" value="${ctx.cursorLine() + 1}"></label></div>
        <p class="muted">„Od výměny nástroje“ vezme blok od TOOL CALL na kurzoru (nebo před ním) až po další TOOL CALL.</p>`,
      buttons: [
        { label: 'Označit', primary: true, onClick: a => doRange(a, false) },
        { label: 'Smazat', onClick: a => doRange(a, true) },
        { label: 'Zrušit', close: true },
      ],
    });
    function doRange(a, del) {
      const type = a.val('#rg-type');
      let f, t;
      if (type === 'tool') {
        const calls = toolCallLines(lines), cur = ctx.cursorLine();
        f = 0; t = lines.length - 1;
        for (const c of calls) { if (c <= cur) f = c; else { t = c - 1; break; } }
      } else if (type === 'block') {
        const r = res(); if (!r) return false;
        const bf = r.blockNum.indexOf(a.num('#rg-from')), bt = r.blockNum.indexOf(a.num('#rg-to'));
        if (bf < 0 || bt < 0) { toast('Číslo bloku nenalezeno', true); return false; }
        f = r.blockStart[Math.min(bf, bt)]; t = r.blockEnd[Math.max(bf, bt)];
      } else {
        f = Math.max(0, (a.num('#rg-from') || 1) - 1); t = Math.min(lines.length - 1, (a.num('#rg-to') || 1) - 1);
        if (f > t) [f, t] = [t, f];
      }
      const doc = view.state.doc;
      const from = doc.line(f + 1).from, to = doc.line(t + 1).to;
      if (del) {
        const end = t + 1 < doc.lines ? doc.line(t + 2).from : to;
        const start = t + 1 < doc.lines || f === 0 ? from : doc.line(f).to;
        view.dispatch({ changes: { from: start, to: end }, userEvent: 'delete.range' });
        toast(`Smazáno ${t - f + 1} řádků (Ctrl+Z vrátí)`);
      } else {
        view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
        view.focus();
      }
    }
  }
  function findDir(dir) {
    const q = getSearchQuery(view.state);
    if (!q.search) { ctx.openFind(); return; }
    (dir > 0 ? findNext : findPrevious)(view);
  }

  // ------------------------------------------------ číslování bloků
  function renum() {
    const N = S.numbering;
    dialog({
      title: 'Přečíslovat bloky',
      body: `<div class="grid2">
        <label>Počátek<input id="rn-start" type="number" value="${N.start}"></label>
        <label>Interval<select id="rn-step">${[1, 2, 5, 10, 20, 100].map(v => `<option${v === N.step ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Mezer za číslem<input id="rn-space" type="number" min="1" max="8" value="${N.space}"></label></div>
        <div class="opts"><label><input type="checkbox" id="rn-ins"${N.insertMissing ? ' checked' : ''}> vložit čísla do řádků bez čísla (kromě pokračovacích „~“ a prázdných)</label></div>
        <p class="muted">Heidenhain vyžaduje souvislé číslování bloků od 0 s intervalem 1.</p>`,
      buttons: [{ label: 'Přečíslovat', primary: true, onClick: a => {
        Object.assign(N, { start: a.num('#rn-start') || 0, step: +a.val('#rn-step') || 1, space: a.num('#rn-space') || 1, insertMissing: a.val('#rn-ins') });
        saveSettings();
        const t = renumberAdv(view.state.doc.toString(), N);
        if (t === view.state.doc.toString()) { toast('Číslování je v pořádku'); return; }
        apply({ from: 0, to: view.state.doc.length }, t, 'Bloky přečíslovány');
      } }, { label: 'Zrušit', close: true }],
    });
  }

  // ------------------------------------------------ texty
  function textIns() {
    dialog({
      title: 'Vložit / vymazat text',
      body: `<label>Text<input id="tx-text" spellcheck="false" autocomplete="off" placeholder="např. M8"></label>
        <div class="grid2"><label>Kam vložit<select id="tx-where"><option value="end">na konec bloku (před komentář)</option><option value="afterNum">za číslo bloku</option><option value="start">na začátek řádku</option></select></label></div>
        <div class="opts"><label><input type="checkbox" id="tx-re"> mazat jako regulární výraz</label><label><input type="checkbox" id="tx-case" checked> rozlišovat Aa</label></div>
        ${scopeHtml('tx-scope', view.state.selection.main.empty ? 'all' : 'sel')}`,
      buttons: [
        { label: 'Vložit text', primary: true, onClick: a => { const t = a.val('#tx-text'); if (!t) return false; onLines(x => insertText(x, t, a.val('#tx-where')), 'Text vložen', radioVal(a, 'tx-scope')); } },
        { label: 'Vymazat text', onClick: a => { const t = a.val('#tx-text'); if (!t) return false; onLines(x => removeText(x, t, { regexp: a.val('#tx-re'), caseSensitive: a.val('#tx-case') }), r => r.count < 0 ? 'Chybný výraz' : `Vymazáno ${r.count}×`, radioVal(a, 'tx-scope')); } },
        { label: 'Zavřít', close: true },
      ],
    });
  }

  // ------------------------------------------------ posuv / otáčky v %
  function percent(addr) {
    const isF = addr === 'F';
    const o = S[isF ? 'feedAdj' : 'speedAdj'];
    dialog({
      title: isF ? 'Nastavení posuvu' : 'Upravit otáčky',
      body: `<label>${isF ? 'Nová hodnota posuvu' : 'Nová hodnota otáček'} [%]
          <div class="slider"><input type="range" id="pc-r" min="10" max="300" step="1" value="${o.pct}"><input id="pc-v" type="number" min="1" max="1000" value="${o.pct}"></div></label>
        <div class="grid2">
          <label>Minimální hodnota<input id="pc-min" type="number" value="${o.min ?? ''}" placeholder="—"></label>
          <label>Maximální hodnota<input id="pc-max" type="number" value="${o.max ?? ''}" placeholder="—"></label>
          <label>Desetinná místa<select id="pc-dec"><option value="">jako původní</option>${[0, 1, 2, 3].map(v => `<option${o.dec === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
          <label>Jen hodnoty ≥<input id="pc-ge" type="number" value="${o.ge ?? ''}" placeholder="—"></label>
          <label>Jen hodnoty ≤<input id="pc-le" type="number" value="${o.le ?? ''}" placeholder="—"></label></div>
        <p class="muted">${isF ? 'Mění F v mm/min (FMAX, FAUTO, FU a FZ zůstanou beze změny), včetně F v TOOL CALL.' : 'Mění S (otáčky v TOOL CALL).'}</p>
        ${scopeHtml('pc-scope', view.state.selection.main.empty ? 'all' : 'sel')}
        <div class="preview" id="pc-prev"></div>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => { const p = calc(a); if (!p) return false; if (!p.r.count) { toast('Žádná hodnota ke změně'); return false; } apply(p.rg, p.r.text, `Upraveno ${p.r.count} hodnot`); } }, { label: 'Zrušit', close: true }],
      onOpen: a => {
        const sync = src => { if (src === 'r') a.q('#pc-v').value = a.q('#pc-r').value; else a.q('#pc-r').value = a.q('#pc-v').value; calc(a); };
        a.q('#pc-r').addEventListener('input', () => sync('r'));
        a.el.querySelectorAll('input, select').forEach(e => e.id !== 'pc-r' && e.addEventListener('input', () => sync('v')));
        calc(a);
      },
    });
    function calc(a) {
      Object.assign(o, { pct: a.num('#pc-v') || 100, min: a.num('#pc-min'), max: a.num('#pc-max'), dec: a.val('#pc-dec') === '' ? null : +a.val('#pc-dec'), ge: a.num('#pc-ge'), le: a.num('#pc-le') });
      saveSettings();
      const rg = ctx.scopeRange(radioVal(a, 'pc-scope'), true);
      if (!rg) return null;
      const r = mathValues(view.state.sliceDoc(rg.from, rg.to), { addrs: [addr], op: 'pct', value: o.pct, min: o.min, max: o.max, decimals: o.dec, ge: o.ge, le: o.le, lineOffset: rg.line });
      preview(a, '#pc-prev', r);
      return { rg, r };
    }
  }
  function preview(a, sel, r) {
    a.sum(r.count ? `Změní se ${r.count} hodnot` : 'Žádná hodnota ke změně');
    a.q(sel).innerHTML = r.samples.map(s => `ř. ${s.line + 1}:\n  <span class="del">${esc(s.before)}</span>\n  <span class="ins">${esc(s.after)}</span>`).join('\n') + (r.count > r.samples.length ? `\n… a dalších ${r.count - r.samples.length}` : '');
  }

  // ------------------------------------------------ jednoduché matematické funkce
  function values() {
    const o = S.math;
    const ADDR = ['X', 'Y', 'Z', 'F', 'S', 'PA', 'PR', 'R', 'CCA', 'LEN'];
    dialog({
      title: 'Jednoduché matematické funkce',
      wide: true,
      body: `<div class="chk-row">${ADDR.map(a => `<label><input type="checkbox" value="${a}"${o.addrs.includes(a) ? ' checked' : ''}> ${a}</label>`).join('')}</div>
        <label>Další parametry (oddělené čárkou, např. Q200, Q201, DL)<input id="mf-more" value="${esc(o.more || '')}" spellcheck="false"></label>
        <div class="grid2">
          <label>Funkce<select id="mf-op"><option value="add">sčítání (+)</option><option value="sub">odečtení (−)</option><option value="mul">násobení (×)</option><option value="div">dělení (÷)</option><option value="set">nastavit (=)</option></select></label>
          <label>Hodnota<input id="mf-val" type="number" step="any" value="${o.value}"></label>
          <label>Desetinná místa<select id="mf-dec"><option value="">jako původní</option>${[0, 1, 2, 3, 4].map(v => `<option${o.dec === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
          <label>Maximální hodnota<input id="mf-max" type="number" step="any" value="${o.max ?? ''}" placeholder="—"></label>
          <label>Minimální hodnota<input id="mf-min" type="number" step="any" value="${o.min ?? ''}" placeholder="—"></label></div>
        <div class="opts"><label><input type="checkbox" id="mf-strip"${o.strip ? ' checked' : ''}> odstranit koncové nuly</label>
          <label><input type="checkbox" id="mf-inc"${o.inc ? ' checked' : ''}> i přírůstkové IX/IY/IZ (× ÷)</label>
          <label><input type="checkbox" id="mf-blk"${o.blk !== false ? ' checked' : ''}> vynechat BLK FORM</label></div>
        ${scopeHtml('mf-scope', view.state.selection.main.empty ? 'all' : 'sel')}
        <div class="preview" id="mf-prev"></div>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => { const p = calc(a); if (!p) return false; if (!p.r.count) { toast('Žádná hodnota ke změně'); return false; } apply(p.rg, p.r.text, `Upraveno ${p.r.count} hodnot`); } }, { label: 'Zrušit', close: true }],
      onOpen: a => { a.q('#mf-op').value = o.op; a.el.querySelectorAll('input, select').forEach(e => e.addEventListener('input', () => calc(a))); calc(a); },
    });
    function calc(a) {
      const addrs = [...a.el.querySelectorAll('.chk-row input:checked')].map(e => e.value);
      Object.assign(o, { addrs, more: a.val('#mf-more'), op: a.val('#mf-op'), value: a.num('#mf-val') ?? 0, dec: a.val('#mf-dec') === '' ? null : +a.val('#mf-dec'), max: a.num('#mf-max'), min: a.num('#mf-min'), strip: a.val('#mf-strip'), inc: a.val('#mf-inc'), blk: a.val('#mf-blk') });
      saveSettings();
      const all = addrs.concat(String(o.more || '').split(/[,;\s]+/).filter(Boolean));
      const rg = ctx.scopeRange(radioVal(a, 'mf-scope'), true);
      if (!rg) return null;
      const r = mathValues(view.state.sliceDoc(rg.from, rg.to), { addrs: all, op: o.op, value: o.value, min: o.min, max: o.max, decimals: o.dec, stripZeros: o.strip, includeInc: o.inc, skipBlkForm: o.blk, lineOffset: rg.line });
      preview(a, '#mf-prev', r);
      return { rg, r };
    }
  }

  // ------------------------------------------------ natočení / zrcadlení / posunutí
  function transform(type) {
    const o = S.xform;
    const titles = { rotate: 'Natočení', mirror: 'Zrcadlení', shift: 'Posunutí' };
    const fields = type === 'shift'
      ? `<label>Posunutí X<input id="tf-dx" type="number" step="any" value="${o.dx}"></label><label>Posunutí Y<input id="tf-dy" type="number" step="any" value="${o.dy}"></label><label>Posunutí Z<input id="tf-dz" type="number" step="any" value="${o.dz}"></label>`
      : `<label>Střed X<input id="tf-cx" type="number" step="any" value="${o.cx}"></label><label>Střed Y<input id="tf-cy" type="number" step="any" value="${o.cy}"></label><label>${type === 'rotate' ? 'Úhel natočení [°]' : 'Úhel osy zrcadlení [°] (0 = osa X, 90 = osa Y)'}<input id="tf-a" type="number" step="any" value="${type === 'rotate' ? o.angle : o.mangle}"></label>`;
    dialog({
      title: titles[type],
      body: `<div class="grid2">${fields}
          <label>Desetinná místa<select id="tf-dec">${[0, 1, 2, 3, 4].map(v => `<option${o.dec === v ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>
        <div class="opts"><label><input type="checkbox" id="tf-strip"${o.strip ? ' checked' : ''}> odstranit koncové nuly</label>
        ${type === 'shift' ? `<label><input type="checkbox" id="tf-blk"${o.blk !== false ? ' checked' : ''}> neposouvat BLK FORM</label>` : ''}</div>
        <p class="muted">${type === 'mirror' ? 'Zrcadlení obrátí smysl oblouků DR± a korekci RL↔RR. ' : ''}Bloky s jedinou souřadnicí X nebo Y se doplní o druhou (nemodální X/Y), aby obrys zůstal správně.</p>
        ${scopeHtml('tf-scope', view.state.selection.main.empty ? 'all' : 'sel')}
        <div class="preview" id="tf-prev"></div>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => { const p = calc(a); if (!p) return false; if (!p.r.count) { toast('Nic ke změně'); return false; } apply(p.rg, p.r.text, `${titles[type]}: upraveno ${p.r.count} bloků`); if (p.r.warnings.length) setTimeout(() => toast(p.r.warnings[0].msg + (p.r.warnings.length > 1 ? ` (+${p.r.warnings.length - 1})` : '')), 1600); } }, { label: 'Zrušit', close: true }],
      onOpen: a => { a.el.querySelectorAll('input, select').forEach(e => e.addEventListener('input', () => calc(a))); calc(a); },
    });
    function calc(a) {
      if (type === 'shift') Object.assign(o, { dx: a.num('#tf-dx') || 0, dy: a.num('#tf-dy') || 0, dz: a.num('#tf-dz') || 0, blk: a.val('#tf-blk') });
      else { Object.assign(o, { cx: a.num('#tf-cx') || 0, cy: a.num('#tf-cy') || 0 }); if (type === 'rotate') o.angle = a.num('#tf-a') || 0; else o.mangle = a.num('#tf-a') || 0; }
      Object.assign(o, { dec: +a.val('#tf-dec'), strip: a.val('#tf-strip') });
      saveSettings();
      const rg = ctx.scopeRange(radioVal(a, 'tf-scope'), true);
      if (!rg) return null;
      const before = view.state.sliceDoc(rg.from, rg.to);
      const r = transformXY(before, { type, cx: o.cx, cy: o.cy, angle: type === 'rotate' ? o.angle : o.mangle, dx: o.dx, dy: o.dy, dz: o.dz, decimals: o.dec, stripZeros: o.strip, skipBlkForm: o.blk });
      const bl = before.split('\n'), al = r.text.split('\n');
      const samples = [];
      for (let i = 0; i < bl.length && samples.length < 8; i++) if (bl[i] !== al[i]) samples.push({ line: rg.line + i, before: bl[i].trim(), after: al[i].trim() });
      preview(a, '#tf-prev', { count: r.count, samples });
      if (r.warnings.length) a.sum(`Změní se ${r.count} bloků · ⚠ ${r.warnings[0].msg}`);
      return { rg, r };
    }
  }

  // ------------------------------------------------ Heidenhain → ISO
  function toIso() {
    const r = toISO(view.state.doc.toString());
    const name = ctx.file.name.replace(/\.[^.]*$/, '') + '.nc';
    dialog({
      title: 'Převod Heidenhain → ISO',
      wide: true,
      body: `<p class="muted">Výsledek ve formátu ISO (Fanuc): G0/G1/G2/G3, G41/G42/G40, T… M6, S, F, M. Cykly, RND/CHF, LBL a Q parametry jsou ponechány jako komentáře – doplňte je ručně.</p>
        <textarea id="iso-out" spellcheck="false" readonly>${esc(r.text)}</textarea>
        ${r.warnings.length ? `<details><summary>Upozornění (${r.warnings.length})</summary><ul class="warns">${r.warnings.map(w => `<li>ř. ${w.line + 1}: ${esc(w.msg)}</li>`).join('')}</ul></details>` : ''}`,
      buttons: [
        { label: 'Uložit jako…', primary: true, keep: true, onClick: () => { ctx.saveTextAs(name, r.text); } },
        { label: 'Kopírovat', keep: true, onClick: async () => { try { await navigator.clipboard.writeText(r.text); toast('Zkopírováno'); } catch { toast('Schránka nedostupná', true); } } },
        { label: 'Zavřít', close: true },
      ],
    });
  }

  // ------------------------------------------------ informace
  const tmin = min => { const m = Math.floor(min), s = Math.round((min - m) * 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min ${s} s`; };
  function stats() {
    const r = res(); if (!r) return;
    const pb = r.pathBounds, ok = isFinite(pb.min[0]);
    dialog({
      title: 'Statistiky drah nástrojů',
      body: `${ok ? `<table class="tbl"><tr><th></th><th>min</th><th>max</th><th>rozsah</th></tr>${[0, 1, 2].map(a => `<tr><th>${'XYZ'[a]}</th><td>${fmt3(pb.min[a])}</td><td>${fmt3(pb.max[a])}</td><td>${fmt3(pb.max[a] - pb.min[a])}</td></tr>`).join('')}</table>` : '<p>Žádná dráha.</p>'}
        <table class="tbl"><tr><th></th><th>délka [mm]</th><th>čas</th></tr>
          <tr><th>Pracovní posuv</th><td>${r.stats.feedLen.toFixed(1)}</td><td>${tmin(r.stats.feedTime)}</td></tr>
          <tr><th>Rychloposuv FMAX</th><td>${r.stats.rapidLen.toFixed(1)}</td><td>${tmin(r.stats.rapidTime)}</td></tr>
          <tr><th>Celkem</th><td><b>${(r.stats.feedLen + r.stats.rapidLen).toFixed(1)}</b></td><td><b>${tmin(r.stats.feedTime + r.stats.rapidTime)}</b></td></tr></table>
        <p class="muted">Bloků ${r.blockStart.length}, drah ${r.stats.segments}, nástrojů ${r.tools.length}. FMAX počítán ${S.rapidRate} mm/min; FU/FZ nejsou v čase zahrnuty.</p>`,
      buttons: [{ label: 'Zavřít', close: true, primary: true }],
    });
  }
  function toolList() {
    const r = res(); if (!r) return;
    const lines = view.state.doc.toJSON();
    const desc = t => { const l = lines[t.line] || ''; const c = (/;(.*)$/.exec(l) || [])[1]; if (c) return c.trim(); const prev = lines[t.line - 1] || ''; const m = /^\s*\d*\s*\*\s*-?\s*(.*)$/.exec(prev); return m ? m[1].trim() : ''; };
    const rows = r.tools.map((t, i) => ({ n: i + 1, id: t.id, s: t.s ?? '', f: t.f ?? '', line: t.line + 1, len: (t.len || 0).toFixed(0), time: tmin(t.time || 0), d: desc(t) }));
    const asText = rows.map(x => `T${x.id}  S${x.s}  F${x.f}  ř.${x.line}  ${x.len} mm  ${x.time}${x.d ? '  ' + x.d : ''}`).join('\n');
    dialog({
      title: `Seznam nástrojů (${rows.length})`,
      wide: true,
      body: rows.length ? `<table class="tbl"><tr><th>#</th><th>T</th><th>S</th><th>F</th><th>řádek</th><th>dráha</th><th>čas</th><th>popis</th></tr>${rows.map(x => `<tr data-line="${x.line - 1}"><td>${x.n}</td><td><b>${esc(x.id)}</b></td><td>${x.s}</td><td>${x.f}</td><td>${x.line}</td><td>${x.len}</td><td>${x.time}</td><td>${esc(x.d)}</td></tr>`).join('')}</table>` : '<p>Program neobsahuje TOOL CALL.</p>',
      buttons: [
        { label: 'Vložit jako komentář na začátek', onClick: () => {
          const doc = view.state.doc;
          const first = doc.line(Math.min(doc.lines, 2));
          const txt = ['* - SEZNAM NASTROJU', ...rows.map(x => `; T${x.id} S${x.s} F${x.f}${x.d ? ' ' + x.d : ''}`)].join('\n') + '\n';
          view.dispatch({ changes: { from: /BEGIN\s+PGM/i.test(doc.line(1).text) ? first.from : 0, insert: txt } });
          toast('Seznam nástrojů vložen (doporučeno přečíslovat)');
        } },
        { label: 'Kopírovat', keep: true, onClick: async () => { try { await navigator.clipboard.writeText(asText); toast('Zkopírováno'); } catch { toast('Schránka nedostupná', true); } } },
        { label: 'Zavřít', close: true, primary: true },
      ],
      onOpen: a => a.el.querySelectorAll('tr[data-line]').forEach(tr => tr.addEventListener('click', () => { a.close(); ctx.gotoLine(+tr.dataset.line); view.focus(); })),
    });
  }

  // ------------------------------------------------ makra
  const userMacros = () => ctx.store.get('macros', []);
  const allMacros = () => BUILTIN_MACROS.concat(userMacros());
  function fillMacros() {
    const sel = $('#macro-list'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = allMacros().map((m, i) => `<option value="${i}">${m.builtin ? '' : '★ '}${esc(m.name)}</option>`).join('');
    if (cur && +cur < allMacros().length) sel.value = cur;
  }
  function macroIns() {
    const m = allMacros()[+($('#macro-list') || {}).value || 0];
    if (!m) return;
    const params = macroParams(m.body);
    const run = vals => {
      const txt = expandMacro(m.body, vals);
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      const doc = view.state.doc;
      const numbered = /^\s*\d+\s/.test(doc.line(1).text);
      // vložit ZA aktuální řádek
      const at = line.to;
      view.dispatch({ changes: { from: at, insert: '\n' + txt.split('\n').map(l => (numbered && !/^\s+Q\d+=/.test(l) ? '0 ' : '') + l).join('\n') } });
      if (numbered && S.macroRenum) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: renumberAdv(view.state.doc.toString(), S.numbering) } });
      toast('Makro „' + m.name + '“ vloženo');
      view.focus();
    };
    if (!params.length) { run({}); return; }
    dialog({
      title: 'Vložit makro – ' + m.name,
      body: `<div class="grid2">${params.map((p, i) => `<label>${esc(p.name)}${p.desc ? ' <small>' + esc(p.desc) + '</small>' : ''}<input data-p="${i}" value="${esc(p.def)}" spellcheck="false" autocomplete="off"></label>`).join('')}</div>
        <div class="opts"><label><input type="checkbox" id="mc-renum"${S.macroRenum ? ' checked' : ''}> po vložení přečíslovat bloky</label></div>
        <pre class="preview" id="mc-prev"></pre>`,
      buttons: [{ label: 'Vložit', primary: true, onClick: a => { S.macroRenum = a.val('#mc-renum'); saveSettings(); run(vals(a)); } }, { label: 'Zrušit', close: true }],
      onOpen: a => { const upd = () => { a.q('#mc-prev').textContent = expandMacro(m.body, vals(a)); }; a.el.querySelectorAll('input').forEach(e => e.addEventListener('input', upd)); upd(); const f = a.q('input[data-p]'); if (f) f.select(); },
    });
    function vals(a) { const o = {}; a.el.querySelectorAll('input[data-p]').forEach(e => { o[params[+e.dataset.p].name] = e.value; }); return o; }
  }
  function macroNew() {
    const sel = view.state.selection.main;
    if (sel.empty) { toast('Označte v editoru text, ze kterého se vytvoří makro', true); return; }
    const body = macroFromText(view.state.sliceDoc(sel.from, sel.to));
    dialog({
      title: 'Vytvoření nového makra',
      body: `<label>Název makra<input id="mn-name" value="Moje makro"></label>
        <label>Definice makra – proměnné hodnoty nahraďte <code>{{Název|výchozí}}</code>, např. <code>X{{Poloha X|+0}}</code>
        <textarea id="mn-body" spellcheck="false">${esc(body)}</textarea></label>`,
      buttons: [{ label: 'Uložit', primary: true, onClick: a => {
        const name = a.val('#mn-name').trim(); if (!name) return false;
        const list = userMacros(); list.push({ name, body: a.val('#mn-body') }); ctx.store.set('macros', list);
        fillMacros(); $('#macro-list').value = String(allMacros().length - 1); toast('Makro uloženo');
      } }, { label: 'Zrušit', close: true }],
      onOpen: a => a.q('#mn-name').select(),
    });
  }
  function macroDel() {
    const i = +($('#macro-list') || {}).value;
    const m = allMacros()[i];
    if (!m || m.builtin) { toast('Vestavěné makro nelze smazat'); return; }
    if (!confirm('Smazat makro „' + m.name + '“?')) return;
    const list = userMacros(); list.splice(i - BUILTIN_MACROS.length, 1); ctx.store.set('macros', list); fillMacros(); toast('Makro smazáno');
  }

  // ------------------------------------------------ NC pomocník
  let assistOn = !!S.assist;
  function assistUpdate() {
    const el = $('#assist'); if (!el) return;
    el.hidden = !assistOn;
    if (!assistOn) return;
    const st = view.state, head = st.selection.main.head, line = st.doc.lineAt(head);
    const d = describe(line.text, head - line.from);
    el.innerHTML = `<div class="as-title">${esc(d.title || 'Řádek ' + line.number)}</div>` +
      (d.items.length ? `<dl>${d.items.map(x => `<dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd>`).join('')}</dl>` : '<p class="muted">Najeďte kurzorem na slovo (M, F, S, X, Q…).</p>') +
      (d.edit ? `<div class="as-edit"><label>${esc(d.edit.prefix.trim())}<input id="as-val" value="${esc(d.edit.value)}" inputmode="decimal" spellcheck="false"></label><button type="button" id="as-ok">Změnit</button></div>` : '');
    if (d.edit) {
      const doit = () => {
        let v = $('#as-val').value.trim().replace(',', '.');
        if (!/^[+-]?\d*\.?\d+$/.test(v)) { toast('Zadejte číslo', true); return; }
        if (d.edit.signed && !/^[+-]/.test(v)) v = '+' + v;
        const cur = view.state.doc.lineAt(view.state.selection.main.head);
        view.dispatch({ changes: { from: cur.from + d.edit.from, to: cur.from + d.edit.to, insert: d.edit.prefix + v } });
        view.focus();
      };
      $('#as-ok').onclick = doit;
      $('#as-val').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doit(); } });
    }
  }
  function assistToggle() { assistOn = !assistOn; S.assist = assistOn; saveSettings(); assistUpdate(); ctx.refreshToggles(); }

  // ------------------------------------------------ obrobek (polotovar)
  function stockSetup() {
    const r = res();
    const o = S.stock;
    const blk = r && r.blkStock && r.blkStock.type === 'box' ? r.blkStock : null;
    const pb = r && isFinite(r.pathBounds.min[0]) ? r.pathBounds : null;
    const cur = r && r.stock ? r.stock : null;
    const v = (i, k) => (o.min && o.mode === 'manual' ? o[k][i] : cur ? cur[k][i] : 0);
    dialog({
      title: 'Nastavení obrobku',
      body: `<div class="scope" role="radiogroup"><span>Polotovar:</span>
          <label><input type="radio" name="st-mode" value="auto"${o.mode === 'auto' ? ' checked' : ''}> automaticky (BLK FORM, jinak rozsah dráhy)</label>
          <label><input type="radio" name="st-mode" value="blk"${o.mode === 'blk' ? ' checked' : ''}> jen BLK FORM</label>
          <label><input type="radio" name="st-mode" value="path"${o.mode === 'path' ? ' checked' : ''}> rozsah dráhy + přídavek</label>
          <label><input type="radio" name="st-mode" value="manual"${o.mode === 'manual' ? ' checked' : ''}> ručně</label></div>
        <label>Přídavek k rozsahu dráhy [mm]<input id="st-margin" type="number" step="any" value="${o.margin}"></label>
        <table class="tbl stock"><tr><th></th><th>min</th><th>max</th></tr>${[0, 1, 2].map(i => `<tr><th>${'XYZ'[i]}</th><td><input id="st-min${i}" type="number" step="any" value="${fmt3(v(i, 'min'))}"></td><td><input id="st-max${i}" type="number" step="any" value="${fmt3(v(i, 'max'))}"></td></tr>`).join('')}</table>
        <div class="btnrow"><button type="button" id="st-m5">−5 %</button><button type="button" id="st-p5">+5 %</button><button type="button" id="st-round">Zaokrouhlit</button>
          <button type="button" id="st-fromblk"${blk ? '' : ' disabled'}>Z BLK FORM</button><button type="button" id="st-frompath"${pb ? '' : ' disabled'}>Z rozsahu dráhy</button></div>
        <p class="muted">BLK FORM v programu: ${blk ? blk.min.map((x, i) => `${'XYZ'[i]} ${x}…${blk.max[i]}`).join(', ') : 'není'}. Nastavení platí pro náhled drah i Solid model a ukládá se v prohlížeči.</p>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => {
        o.mode = radioVal(a, 'st-mode'); o.margin = a.num('#st-margin') || 0;
        o.min = [0, 1, 2].map(i => a.num('#st-min' + i) || 0); o.max = [0, 1, 2].map(i => a.num('#st-max' + i) || 0);
        saveSettings(); ctx.runParse(); toast('Nastavení obrobku uloženo');
      } }, { label: 'Zrušit', close: true }],
      onOpen: a => {
        const set = (mn, mx) => { for (let i = 0; i < 3; i++) { a.q('#st-min' + i).value = fmt3(mn[i]); a.q('#st-max' + i).value = fmt3(mx[i]); } a.q('input[value="manual"]').checked = true; };
        const get = () => [[0, 1, 2].map(i => a.num('#st-min' + i) || 0), [0, 1, 2].map(i => a.num('#st-max' + i) || 0)];
        const scale = f => { const [mn, mx] = get(); const c = mn.map((x, i) => (x + mx[i]) / 2), h = mn.map((x, i) => (mx[i] - x) / 2 * f); set(c.map((x, i) => x - h[i]), c.map((x, i) => x + h[i])); };
        a.q('#st-m5').onclick = () => scale(0.95);
        a.q('#st-p5').onclick = () => scale(1.05);
        a.q('#st-round').onclick = () => { const [mn, mx] = get(); set(mn.map(Math.floor), mx.map(Math.ceil)); };
        a.q('#st-fromblk').onclick = () => blk && set(blk.min, blk.max);
        a.q('#st-frompath').onclick = () => { if (!pb) return; const m = a.num('#st-margin') || 0; set(pb.min.map(x => x - m), pb.max.map((x, i) => (i === 2 ? Math.max(x, 0) : x + m))); };
      },
    });
  }

  // ------------------------------------------------ nastavení vykreslení
  function plotSetup() {
    const P = S;
    dialog({
      title: 'Nastavení vykreslení drah',
      body: `<div class="grid2">
          <label>Rychloposuv FMAX [mm/min]<input id="ps-rr" type="number" min="100" step="500" value="${P.rapidRate}"></label>
          <label>Krok oblouku [°]<input id="ps-arc" type="number" min="0.5" max="15" step="0.5" value="${P.arcStep}"></label>
          <label>Výška odjetí M91/M92/M140 nad polotovar [mm]<input id="ps-safe" type="number" step="1" value="${P.safeOffset}"></label>
          <label>Rychlost simulace (celý program za) [s]<input id="ps-simt" type="number" min="3" max="600" value="${P.simSeconds}"></label></div>
        <div class="opts">
          <label><input type="checkbox" id="ps-skip"${P.skipHidden ? ' checked' : ''}> přeskakovat bloky označené „/“</label>
          <label><input type="checkbox" id="ps-cyc"${P.showCycles ? ' checked' : ''}> zobrazit cykly</label>
          <label><input type="checkbox" id="ps-tool"${P.showTool ? ' checked' : ''}> zobrazit nástroj</label></div>
        <label>Znak přeskočení „/“ vkládat<select id="ps-skippos"><option value="after"${P.skipPos === 'after' ? ' selected' : ''}>za číslo bloku (12 /L …)</option><option value="before"${P.skipPos === 'before' ? ' selected' : ''}>na začátek řádku (/12 L …)</option></select></label>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => {
        Object.assign(P, { rapidRate: a.num('#ps-rr') || 10000, arcStep: a.num('#ps-arc') || 3, safeOffset: a.num('#ps-safe') ?? 50, simSeconds: a.num('#ps-simt') || 30,
          skipHidden: a.val('#ps-skip'), showCycles: a.val('#ps-cyc'), showTool: a.val('#ps-tool'), skipPos: a.val('#ps-skippos') });
        saveSettings(); ctx.applyViewSettings(); ctx.runParse();
      } }, { label: 'Zrušit', close: true }],
    });
  }

  // ------------------------------------------------ nastavení editoru
  function settingsDlg() {
    dialog({
      title: 'Nastavení',
      body: `<h3>Obecné</h3><div class="grid2">
          <label>Motiv<select id="se-theme"><option value="light">světlý (CIMCO)</option><option value="dark">tmavý</option></select></label>
          <label>Velikost písma<input id="se-font" type="number" min="9" max="28" value="${S.font}"></label>
          <label>Jeden prst v náhledu<select id="se-finger"><option value="rotate">otáčí</option><option value="pan">posouvá</option></select></label></div>
        <h3>Aktuální soubor</h3><div class="grid2">
          <label>Kódování při uložení<select id="se-enc"><option value="utf-8">UTF-8</option><option value="windows-1250">Windows-1250</option></select></label>
          <label>Konce řádků<select id="se-eol"><option value="crlf">CRLF (Windows)</option><option value="lf">LF</option></select></label></div>
        <h3>Číslování bloků</h3><div class="grid2">
          <label>Počátek<input id="se-ns" type="number" value="${S.numbering.start}"></label>
          <label>Interval<input id="se-nstep" type="number" min="1" value="${S.numbering.step}"></label></div>
        <div class="opts"><label><input type="checkbox" id="se-nins"${S.numbering.insertMissing ? ' checked' : ''}> při přečíslování vkládat chybějící čísla</label>
          <label><input type="checkbox" id="se-mren"${S.macroRenum ? ' checked' : ''}> po vložení makra přečíslovat</label></div>
        <p class="muted">Vykreslení a obrobek nastavíte na kartě Backplot (Nastavení, Nastavení obrobku).</p>`,
      buttons: [{ label: 'OK', primary: true, onClick: a => {
        S.font = a.num('#se-font') || 14; S.oneFinger = a.val('#se-finger');
        Object.assign(S.numbering, { start: a.num('#se-ns') || 0, step: a.num('#se-nstep') || 1, insertMissing: a.val('#se-nins') });
        S.macroRenum = a.val('#se-mren');
        ctx.file.enc = a.val('#se-enc'); ctx.file.eol = a.val('#se-eol') === 'lf' ? '\n' : '\r\n';
        saveSettings(); ctx.applyTheme(a.val('#se-theme')); ctx.applyFont(); ctx.applyViewSettings(); ctx.setDirty(true);
      } }, { label: 'Zrušit', close: true }],
      onOpen: a => { a.q('#se-theme').value = ctx.theme(); a.q('#se-finger').value = S.oneFinger; a.q('#se-enc').value = ctx.file.enc; a.q('#se-eol').value = ctx.file.eol === '\n' ? 'lf' : 'crlf'; },
    });
  }

  // ------------------------------------------------ backplot – další
  function exportDxf() {
    const r = res(); if (!r || !r.segStart.length) { toast('Žádná dráha'); return; }
    const txt = ctx.viewer.exportDXF(r.tools.map(t => t.id));
    ctx.saveTextAs(ctx.file.name.replace(/\.[^.]*$/, '') + '.dxf', txt);
  }
  function exportPng() {
    const kvs = $('#kvs-wrap');
    const cv = kvs && !kvs.hidden ? $('#kvs-canvas') : null;
    const url = cv ? cv.toDataURL('image/png') : ctx.viewer.toPNG();
    const a = document.createElement('a'); a.href = url; a.download = ctx.file.name.replace(/\.[^.]*$/, '') + '.png'; document.body.append(a); a.click(); a.remove();
  }
  function fullscreen() {
    const el = $('#viewPane');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => toast('Celá obrazovka není dostupná', true));
  }

  // ------------------------------------------------ porovnání souborů
  async function cmpFile() {
    const f = await ctx.pickFile(); if (!f) return;
    const { text } = ctx.decode(f.bytes);
    ctx.compare.open(view.state.doc.toString(), ctx.file.name, text.replace(/\r\n?/g, '\n'), f.name);
    ctx.compareName = f.name;
    ctx.selectTab('cmp');
  }
  function cmpOrig() {
    ctx.compare.open(view.state.doc.toString(), ctx.file.name + ' (aktuální)', (ctx.file.original || '').replace(/\r\n?/g, '\n'), ctx.file.name + ' (při otevření)');
    ctx.compareName = ctx.file.name;
    ctx.selectTab('cmp');
  }
  const needCmp = fn => () => { if (!ctx.compare.active) { toast('Nejdřív spusťte porovnání (Se souborem / S původním)'); return; } fn(); };

  return {
    commands: {
      recent, insertFile: () => insertFile(false), appendFile: () => insertFile(true), print, settings: settingsDlg,
      paste, copy: () => copy(false), cut: () => copy(true), selectAll, range, findNext: () => findDir(1), findPrev: () => findDir(-1),
      undo: () => undo(view), redo: () => redo(view),
      renum, unnum: () => apply({ from: 0, to: view.state.doc.length }, removeNumbers(view.state.doc.toString()), 'Čísla bloků odstraněna'),
      skipOn: () => onLines(t => setBlockSkip(t, true, S.skipPos), 'Vložen znak přeskočení „/“', 'line'),
      skipOff: () => onLines(t => setBlockSkip(t, false), 'Znaky přeskočení „/“ vymazány', 'line'),
      noEmpty: () => onLines(removeEmptyLines, 'Prázdné řádky odstraněny'),
      noComments: () => {
        dialog({ title: 'Vymazat komentáře', body: `<p>Odstraní komentáře za „;“ (pokračovací „~“ zůstanou).</p><div class="opts"><label><input type="checkbox" id="nc-st"> i strukturní řádky „*“</label></div>${scopeHtml('nc-scope', view.state.selection.main.empty ? 'all' : 'sel')}`,
          buttons: [{ label: 'Vymazat', primary: true, onClick: a => onLines(t => removeComments(t, { structure: a.val('#nc-st') }), 'Komentáře vymazány', radioVal(a, 'nc-scope')) }, { label: 'Zrušit', close: true }] });
      },
      textIns, upper: () => onLines(t => changeCase(t, true), 'Převedeno na VELKÁ písmena'), lower: () => onLines(t => changeCase(t, false), 'Převedeno na malá písmena'),
      feedAdj: () => percent('F'), speedAdj: () => percent('S'), values,
      rotate: () => transform('rotate'), mirror: () => transform('mirror'), shift: () => transform('shift'), toIso,
      stats, toolList, macroIns, macroNew, macroDel, assist: assistToggle,
      stockSetup, plotSetup, exportDxf, exportPng, fullscreen,
      cmpFile, cmpOrig,
      cmpEnd: needCmp(() => ctx.compare.close(true)),
      cmpFirst: needCmp(() => ctx.compare.go('first')), cmpLast: needCmp(() => ctx.compare.go('last')),
      cmpNext: needCmp(() => ctx.compare.go('next')), cmpPrev: needCmp(() => ctx.compare.go('prev')),
      cmpSyncL: needCmp(() => ctx.compare.sync('left')), cmpSyncR: needCmp(() => ctx.compare.sync('right')),
      cmpSaveR: needCmp(() => ctx.saveTextAs(ctx.compareName || 'PRAVY.H', ctx.compare.rightText().replace(/\n/g, ctx.file.eol))),
      cmpNums: () => { S.cmp.ignoreNums = !S.cmp.ignoreNums; saveSettings(); ctx.compare.setOption('ignoreNums', S.cmp.ignoreNums); },
      cmpSpace: () => { S.cmp.ignoreSpace = !S.cmp.ignoreSpace; saveSettings(); ctx.compare.setOption('ignoreSpace', S.cmp.ignoreSpace); },
      cmpWords: () => { S.cmp.onlyChanges = !S.cmp.onlyChanges; saveSettings(); ctx.compare.setOption('onlyChanges', S.cmp.onlyChanges); },
    },
    fillMacros, assistUpdate, assistOn: () => assistOn,
  };
}
