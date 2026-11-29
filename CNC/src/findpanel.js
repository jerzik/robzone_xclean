// KlarView – panel Hledat / Nahradit pro CodeMirror (česky, s počtem shod a nahrazením ve výběru)
import { SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, closeSearchPanel } from '@codemirror/search';
import { expandReplacement } from './nctools.js';

const LIMIT = 100000;

export function createFindPanel(view, hooks = {}) {
  const dom = document.createElement('div');
  dom.className = 'kv-find';
  dom.innerHTML = `
    <div class="kv-row">
      <input class="kv-in" name="find" placeholder="Hledat" aria-label="Hledat" autocomplete="off" spellcheck="false">
      <span class="kv-count" aria-live="polite"></span>
      <button name="prev" title="Předchozí (Shift+Enter)">▲</button>
      <button name="next" title="Další (Enter)">▼</button>
      <button name="close" class="kv-x" title="Zavřít (Esc)">✕</button>
    </div>
    <div class="kv-row">
      <input class="kv-in" name="replace" placeholder="Nahradit čím" aria-label="Nahradit" autocomplete="off" spellcheck="false">
      <button name="one" title="Nahradit aktuální shodu">Nahradit</button>
      <button name="all" title="Nahradit všechny shody">Vše</button>
    </div>
    <div class="kv-row kv-opts">
      <label title="Rozlišovat velká a malá písmena"><input type="checkbox" name="case">Aa</label>
      <label title="Celá slova"><input type="checkbox" name="word">Celé slovo</label>
      <label title="Regulární výraz (náhrada podporuje $1, $&amp;)"><input type="checkbox" name="re">.* Regex</label>
      <label title="Nahradit vše jen v označeném textu"><input type="checkbox" name="sel">Ve výběru</label>
      <button name="bulk" class="kv-link" title="Více náhrad najednou">Hromadně…</button>
    </div>`;
  const $ = n => dom.querySelector(`[name="${n}"]`);
  const fIn = $('find'), rIn = $('replace');
  fIn.setAttribute('main-field', 'true');

  const q0 = getSearchQuery(view.state);
  fIn.value = q0.search; rIn.value = q0.replace;
  $('case').checked = q0.caseSensitive; $('word').checked = q0.wholeWord; $('re').checked = q0.regexp;

  function query() {
    return new SearchQuery({ search: fIn.value, replace: rIn.value, caseSensitive: $('case').checked, regexp: $('re').checked, wholeWord: $('word').checked });
  }
  function commit() {
    const q = query();
    if (!q.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(q) });
    updateCount();
  }
  function updateCount() {
    const q = query();
    const el = dom.querySelector('.kv-count');
    fIn.classList.toggle('bad', !!fIn.value && !q.valid);
    if (!q.valid || !fIn.value) { el.textContent = ''; return; }
    let n = 0, cur = 0;
    const sel = view.state.selection.main;
    const it = q.getCursor(view.state);
    for (let r = it.next(); !r.done && n < LIMIT; r = it.next()) {
      n++;
      if (r.value.from === sel.from && r.value.to === sel.to) cur = n;
    }
    el.textContent = n ? (cur ? cur + '/' : '') + n + (n >= LIMIT ? '+' : '') : 'nenalezeno';
    el.classList.toggle('none', !n);
  }
  function replaceAll() {
    const q = query();
    if (!q.valid || !fIn.value) return;
    const state = view.state;
    const sel = state.selection.main;
    const inSel = $('sel').checked && !sel.empty;
    const it = inSel ? q.getCursor(state, sel.from, sel.to) : q.getCursor(state);
    const changes = [];
    for (let r = it.next(); !r.done; r = it.next()) {
      const v = r.value;
      const ins = q.regexp ? expandReplacement(rIn.value, v.match, true) : rIn.value;
      changes.push({ from: v.from, to: v.to, insert: ins });
    }
    if (!changes.length) { hooks.toast && hooks.toast('Nic k nahrazení'); return; }
    view.dispatch({ changes, userEvent: 'input.replace.all' });
    hooks.toast && hooks.toast('Nahrazeno ' + changes.length + '×' + (inSel ? ' ve výběru' : ''));
    updateCount();
  }

  fIn.addEventListener('input', commit);
  rIn.addEventListener('input', commit);
  for (const n of ['case', 'word', 're']) $(n).addEventListener('change', commit);
  fIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); (e.shiftKey ? findPrevious : findNext)(view); updateCount(); }
  });
  rIn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); if (e.ctrlKey || e.metaKey) replaceAll(); else replaceNext(view); updateCount(); }
  });
  dom.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closeSearchPanel(view); view.focus(); } });
  $('prev').onclick = () => { commit(); findPrevious(view); updateCount(); };
  $('next').onclick = () => { commit(); findNext(view); updateCount(); };
  $('one').onclick = () => { commit(); replaceNext(view); updateCount(); };
  $('all').onclick = () => { commit(); replaceAll(); };
  $('close').onclick = () => { closeSearchPanel(view); view.focus(); };
  $('bulk').onclick = () => hooks.bulk && hooks.bulk(fIn.value, rIn.value);

  return {
    dom,
    top: true,
    mount() {
      const sel = view.state.selection.main;
      if (!sel.empty && sel.to - sel.from < 200) {
        const t = view.state.sliceDoc(sel.from, sel.to);
        if (!t.includes('\n')) { fIn.value = t; commit(); }
      }
      updateCount();
      const focus = dom.dataset.focus === 'replace' ? rIn : fIn;
      focus.focus(); focus.select();
    },
    update(u) {
      if (u.docChanged || u.selectionSet) updateCount();
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(setSearchQuery)) {
        const q = e.value;
        if (q.search !== fIn.value) fIn.value = q.search;
        if (q.replace !== rIn.value) rIn.value = q.replace;
      }
    },
  };
}
