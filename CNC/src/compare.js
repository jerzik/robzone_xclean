// CNC Edit – porovnání souborů (podle CIMCO Edit, kap. 3.4): dva editory vedle sebe, rozdíly, přechody, synchronizace.
import { EditorState, StateField, StateEffect, RangeSetBuilder } from '@codemirror/state';
import { EditorView, lineNumbers, Decoration, drawSelection, highlightActiveLine, keymap } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap } from '@codemirror/commands';

// ---------------------------------------------------------------- Myers diff (řádky)
export function diffLines(a, b) {
  // vrací seznam úseků {a0, a1, b0, b1} se změnami (polootevřené intervaly)
  const N = a.length, M = b.length, MAX = N + M;
  if (!MAX) return [];
  // zkrácení společného začátku a konce
  let s = 0; while (s < N && s < M && a[s] === b[s]) s++;
  let e = 0; while (e < N - s && e < M - s && a[N - 1 - e] === b[M - 1 - e]) e++;
  const A = a.slice(s, N - e), B = b.slice(s, M - e);
  const n = A.length, m = B.length;
  if (!n && !m) return [];
  if (!n || !m) return [{ a0: s, a1: s + n, b0: s, b1: s + m }];
  if ((n + 1) * (m + 1) > 4e7) return [{ a0: s, a1: s + n, b0: s, b1: s + m }]; // příliš velké – jeden blok
  const max = n + m, off = max;
  const v = new Int32Array(2 * max + 2);
  const trace = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { found = true; break; }
    }
    if (trace.length > 20000) break;
  }
  if (!found) return [{ a0: s, a1: s + n, b0: s, b1: s + m }];
  // zpětný průchod → editační skript
  const ops = []; // [type, ai, bi] type: 0 shoda, 1 smazání (a), 2 vložení (b)
  let x = n, y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const vv = trace[d];
    const k = x - y;
    const prevK = (k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1])) ? k + 1 : k - 1;
    const px = vv[off + prevK], py = px - prevK;
    while (x > px && y > py) { ops.push([0, x - 1, y - 1]); x--; y--; }
    if (x === px) ops.push([2, x, y - 1]); else ops.push([1, x - 1, y]);
    x = px; y = py;
  }
  while (x > 0 && y > 0) { ops.push([0, x - 1, y - 1]); x--; y--; }
  ops.reverse();
  const hunks = [];
  let cur = null, ai = 0, bi = 0;
  for (const [t] of ops) {
    if (t === 0) { if (cur) { hunks.push(cur); cur = null; } ai++; bi++; continue; }
    if (!cur) cur = { a0: ai, a1: ai, b0: bi, b1: bi };
    if (t === 1) { ai++; cur.a1 = ai; } else { bi++; cur.b1 = bi; }
  }
  if (cur) hunks.push(cur);
  return hunks.map(h => ({ a0: h.a0 + s, a1: h.a1 + s, b0: h.b0 + s, b1: h.b1 + s }));
}

/** Rozdíl slov ve dvou řádcích → rozsahy (offsety) změněných slov v obou. */
export function diffWords(la, lb) {
  const tok = s => { const out = []; const re = /\S+/g; let m; while ((m = re.exec(s))) out.push({ t: m[0], i: m.index }); return out; };
  const A = tok(la), B = tok(lb);
  const h = diffLines(A.map(x => x.t), B.map(x => x.t));
  const ra = [], rb = [];
  for (const x of h) {
    for (let i = x.a0; i < x.a1; i++) ra.push([A[i].i, A[i].i + A[i].t.length]);
    for (let i = x.b0; i < x.b1; i++) rb.push([B[i].i, B[i].i + B[i].t.length]);
  }
  return [ra, rb];
}

export function normalizeLine(l, { ignoreNums = true, ignoreSpace = true, ignoreCase = false } = {}) {
  let s = l;
  if (ignoreNums) s = s.replace(/^\s*\/?\s*\d+(\s+|$)/, '').replace(/^\/\s*/, '');
  if (ignoreSpace) s = s.replace(/\s+/g, ' ').trim();
  if (ignoreCase) s = s.toUpperCase();
  return s;
}

// ---------------------------------------------------------------- UI
const setDeco = StateEffect.define();
const decoField = StateField.define({
  create: () => Decoration.none,
  update(d, tr) { d = d.map(tr.changes); for (const e of tr.effects) if (e.is(setDeco)) d = e.value; return d; },
  provide: f => EditorView.decorations.from(f),
});

export class Compare {
  /**
   * host: element, opts: { extensions: () => [], onExit(leftText, changed), toast }
   */
  constructor(host, opts) {
    this.host = host;
    this.opts = opts;
    this.settings = Object.assign({ ignoreNums: true, ignoreSpace: true, ignoreCase: false, onlyChanges: true }, opts.settings || {});
    this.hunks = [];
    this.cur = -1;
    this.active = false;
  }

  open(leftText, leftName, rightText, rightName) {
    this.close(false);
    this.active = true;
    this.origLeft = leftText;
    this.host.hidden = false;
    this.host.innerHTML = `
      <div class="cmp-head"><span class="cmp-name l"></span><span class="cmp-stat"></span><span class="cmp-name r"></span></div>
      <div class="cmp-panes"><div class="cmp-pane l"></div><div class="cmp-gap"></div><div class="cmp-pane r"></div></div>`;
    this.host.querySelector('.cmp-name.l').textContent = leftName;
    this.host.querySelector('.cmp-name.r').textContent = rightName;
    const mk = (doc, parent) => new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [lineNumbers(), history(), drawSelection(), highlightActiveLine(), keymap.of([...defaultKeymap, ...historyKeymap]),
          ...this.opts.extensions(), decoField,
          EditorView.updateListener.of(u => { if (u.docChanged) this.schedule(); })],
      }),
    });
    this.left = mk(leftText, this.host.querySelector('.cmp-pane.l'));
    this.right = mk(rightText, this.host.querySelector('.cmp-pane.r'));
    let syncing = false;
    const sync = (from, to) => () => {
      if (syncing) return; syncing = true;
      const top = from.lineBlockAtHeight(from.scrollDOM.scrollTop).from;
      const line = from.state.doc.lineAt(top).number - 1;
      const other = this.mapLine(line, from === this.left);
      const t = to.state.doc.line(Math.min(to.state.doc.lines, other + 1));
      to.scrollDOM.scrollTop = to.lineBlockAt(t.from).top;
      requestAnimationFrame(() => { syncing = false; });
    };
    this.left.scrollDOM.addEventListener('scroll', sync(this.left, this.right));
    this.right.scrollDOM.addEventListener('scroll', sync(this.right, this.left));
    this.recompute();
    this.go('first');
  }

  close(apply = true) {
    if (!this.active) return;
    const text = this.left.state.doc.toString();
    const changed = text !== this.origLeft;
    this.left.destroy(); this.right.destroy();
    this.left = this.right = null;
    this.active = false;
    this.host.hidden = true;
    this.host.innerHTML = '';
    if (apply && this.opts.onExit) this.opts.onExit(text, changed);
  }

  schedule() { clearTimeout(this._t); this._t = setTimeout(() => this.recompute(), 200); }

  recompute() {
    if (!this.active) return;
    const la = this.left.state.doc.toJSON(), lb = this.right.state.doc.toJSON();
    const na = la.map(l => normalizeLine(l, this.settings)), nb = lb.map(l => normalizeLine(l, this.settings));
    this.hunks = diffLines(na, nb);
    if (this.cur >= this.hunks.length) this.cur = this.hunks.length - 1;
    this.paint();
    const st = this.host.querySelector('.cmp-stat');
    if (st) st.textContent = this.hunks.length ? `${this.cur >= 0 ? this.cur + 1 + '/' : ''}${this.hunks.length} rozdílů` : 'soubory jsou shodné';
  }

  paint() {
    const build = (view, side) => {
      const doc = view.state.doc;
      const b = new RangeSetBuilder();
      const marks = [];
      this.hunks.forEach((h, i) => {
        const [s, e] = side === 'l' ? [h.a0, h.a1] : [h.b0, h.b1];
        const cls = 'cmp-line ' + (i === this.cur ? 'cmp-cur ' : '') + (h.a1 - h.a0 && h.b1 - h.b0 ? 'cmp-chg' : side === 'l' ? 'cmp-del' : 'cmp-ins');
        for (let l = s; l < e && l < doc.lines; l++) {
          const line = doc.line(l + 1);
          marks.push([line.from, line.from, Decoration.line({ class: cls })]);
          // slova
          const k = l - s, other = side === 'l' ? h.b0 + k : h.a0 + k, oe = side === 'l' ? h.b1 : h.a1;
          if (this.settings.onlyChanges && other < oe) {
            const od = (side === 'l' ? this.right : this.left).state.doc;
            if (other < od.lines) {
              const [ra, rb] = diffWords(line.text, od.line(other + 1).text);
              for (const [f, t] of side === 'l' ? ra : rb) marks.push([line.from + f, line.from + t, Decoration.mark({ class: 'cmp-word' })]);
            }
          }
        }
        if (s === e && s <= doc.lines) {
          const line = doc.line(Math.max(1, Math.min(doc.lines, s + (s === doc.lines ? 0 : 1))));
          marks.push([line.from, line.from, Decoration.line({ class: 'cmp-gapline' + (s === doc.lines ? ' after' : '') + (i === this.cur ? ' cmp-cur' : '') })]);
        }
      });
      marks.sort((x, y) => x[0] - y[0] || (x[2].startSide - y[2].startSide));
      for (const [f, t, d] of marks) { try { b.add(f, t, d); } catch { /* překryv */ } }
      view.dispatch({ effects: setDeco.of(b.finish()) });
    };
    build(this.left, 'l');
    build(this.right, 'r');
  }

  /** Mapování řádku jedné strany na druhou (pro synchronní posun). */
  mapLine(line, fromLeft) {
    let delta = 0;
    for (const h of this.hunks) {
      const [s, e, os, oe] = fromLeft ? [h.a0, h.a1, h.b0, h.b1] : [h.b0, h.b1, h.a0, h.a1];
      if (line < s) break;
      if (line < e) return os + Math.min(line - s, Math.max(0, oe - os - 1));
      delta = oe - e;
    }
    return Math.max(0, line + delta);
  }

  go(where) {
    if (!this.active) return;
    const n = this.hunks.length;
    if (!n) { this.opts.toast && this.opts.toast('Soubory jsou shodné'); return; }
    if (where === 'first') this.cur = 0;
    else if (where === 'last') this.cur = n - 1;
    else if (where === 'next') { if (this.cur >= n - 1) { this.opts.toast && this.opts.toast('Poslední rozdíl'); return; } this.cur++; }
    else if (where === 'prev') { if (this.cur <= 0) { this.opts.toast && this.opts.toast('První rozdíl'); return; } this.cur--; }
    const h = this.hunks[this.cur];
    const scroll = (view, l) => { const d = view.state.doc; const line = d.line(Math.max(1, Math.min(d.lines, l + 1))); view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) }); };
    scroll(this.left, h.a0); scroll(this.right, h.b0);
    this.paint();
    const st = this.host.querySelector('.cmp-stat');
    if (st) st.textContent = `${this.cur + 1}/${n} rozdílů`;
  }

  /** Synchronizace aktuálního rozdílu: dir 'left' = zprava doleva, 'right' = zleva doprava. */
  sync(dir) {
    if (!this.active || this.cur < 0 || !this.hunks[this.cur]) return;
    const h = this.hunks[this.cur];
    const [src, dst, s0, s1, d0, d1] = dir === 'left' ? [this.right, this.left, h.b0, h.b1, h.a0, h.a1] : [this.left, this.right, h.a0, h.a1, h.b0, h.b1];
    const sd = src.state.doc, dd = dst.state.doc;
    const lines = [];
    for (let l = s0; l < s1; l++) lines.push(sd.line(l + 1).text);
    let from, to, insert;
    if (d1 > d0) {
      from = dd.line(d0 + 1).from; to = dd.line(d1).to;
      insert = lines.join('\n');
      if (!lines.length) { // smazat řádky včetně konce řádku
        if (d1 < dd.lines) to = dd.line(d1 + 1).from; else if (d0 > 0) from = dd.line(d0).to;
      }
    } else {
      if (d0 < dd.lines) { from = to = dd.line(d0 + 1).from; insert = lines.join('\n') + '\n'; }
      else { from = to = dd.length; insert = (dd.length ? '\n' : '') + lines.join('\n'); }
    }
    dst.dispatch({ changes: { from, to, insert } });
    this.recompute();
    if (this.cur >= this.hunks.length) this.cur = this.hunks.length - 1;
    if (this.hunks.length) this.go(this.cur < 0 ? 'first' : 'stay');
  }

  setOption(k, v) { this.settings[k] = v; if (this.active) this.recompute(); }
  rightText() { return this.right ? this.right.state.doc.toString() : ''; }
}
