// KlarView – textové NC funkce: hledání, hromadné nahrazení, úprava hodnot, nástroje.

export function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Regulární výraz pro hledání podle voleb. */
export function buildRegex(find, { regexp = false, caseSensitive = false, wholeWord = false } = {}) {
  let src = regexp ? find : escapeRe(find);
  if (wholeWord) src = '(?<![\\w])(?:' + src + ')(?![\\w])';
  return new RegExp(src, 'g' + (caseSensitive ? '' : 'i') + 'm');
}

/** Rozvinutí náhrady ($&, $1…$9, \n, \t) pro regulární výrazy. */
export function expandReplacement(rep, m, regexp) {
  if (!regexp) return rep;
  return rep.replace(/\$(\$|&|\d{1,2})|\\([nt\\])/g, (all, d, esc) => {
    if (esc) return esc === 'n' ? '\n' : esc === 't' ? '\t' : '\\';
    if (d === '$') return '$';
    if (d === '&') return m[0];
    const v = m[+d];
    return v == null ? '' : v;
  });
}

/** Postupné nahrazení více dvojic. Vrací nový text a počty pro každou dvojici (-1 = chybný výraz). */
export function replaceInText(text, pairs, opts = {}) {
  const counts = [];
  let out = text;
  for (const p of pairs) {
    if (!p.find) { counts.push(0); continue; }
    let re;
    try { re = buildRegex(p.find, opts); } catch { counts.push(-1); continue; }
    let n = 0, last = 0, res = '';
    for (const m of out.matchAll(re)) {
      res += out.slice(last, m.index) + expandReplacement(p.replace ?? '', m, opts.regexp);
      last = m.index + m[0].length;
      n++;
    }
    out = res + out.slice(last);
    counts.push(n);
  }
  return { text: out, counts };
}

/** Počet shod (bez nahrazení). */
export function countMatches(text, find, opts = {}) {
  if (!find) return 0;
  let re;
  try { re = buildRegex(find, opts); } catch { return -1; }
  let n = 0;
  for (const m of text.matchAll(re)) { n++; if (m[0] === '') break; }
  return n;
}

// ---------------------------------------------------------------- úprava hodnot
function splitComment(line) {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ';' && !q) return [line.slice(0, i), line.slice(i)];
  }
  return [line, ''];
}

function fmtNum(v, orig, hadSign) {
  const dec0 = (orig.split('.')[1] || '').length;
  const r = Math.round(v * 1e4) / 1e4;
  const s = String(Math.abs(r));
  const need = s.includes('e') ? 4 : (s.split('.')[1] || '').length;
  const d = Math.max(dec0, Math.min(4, need));
  let out = Math.abs(r).toFixed(d);
  if (d === 0 && orig.endsWith('.')) out += '.';
  const sign = r < 0 ? '-' : (hadSign ? '+' : '');
  return sign + out;
}

/**
 * Hromadná úprava číselných hodnot adresy (X, Y, Z, F, S, PA, R, Q200 …).
 * op: 'add' | 'mul' | 'set'. Vrací { text, count, samples }.
 */
export function editValues(text, { addr, op, value, includeInc = false, skipBlkForm = true, lineOffset = 0 }) {
  addr = String(addr || '').trim().toUpperCase();
  if (!addr || !isFinite(value)) return { text, count: 0, samples: [] };
  const isQ = /^Q[LR]?\d+$/.test(addr);
  const re = isQ
    ? new RegExp('(^|[\\s(])()(' + addr + ')(\\s*=\\s*)([+-]?)(\\d+\\.?\\d*|\\.\\d+)(?=[\\s~)]|$)', 'g')
    : new RegExp('(^|[\\s(])(I?)(' + escapeRe(addr) + ')()([+-]?)(\\d+\\.?\\d*|\\.\\d+)(?=[\\s~)]|$)', 'g');
  const rx = new RegExp(re.source, 'gi');
  const signed = /^(X|Y|Z|PA|PR|Q[LR]?\d+)$/.test(addr);
  let count = 0;
  const samples = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const [code, comment] = splitComment(lines[i]);
    if (skipBlkForm && /^[XYZ]$/.test(addr) && /BLK\s+FORM/i.test(code)) continue;
    let changed = false;
    const nc = code.replace(rx, (all, pre, inc, a, eq, sign, num) => {
      if (inc && (!includeInc || op !== 'mul')) return all; // přírůstek: jen násobení (měřítko)
      const v = (sign === '-' ? -1 : 1) * parseFloat(num);
      const nv = op === 'add' ? v + value : op === 'mul' ? v * value : value;
      if (nv === v) return all;
      changed = true; count++;
      return pre + inc + a + eq + fmtNum(nv, num, sign !== '' || signed);
    });
    if (changed) {
      if (samples.length < 6) samples.push({ line: i + lineOffset, before: lines[i].trim(), after: (nc + comment).trim() });
      lines[i] = nc + comment;
    }
  }
  return { text: lines.join('\n'), count, samples };
}

// ---------------------------------------------------------------- nástroje
export const TOOL_CALL_RE = /^\s*(?:\d+\s+)?TOOL\s+CALL\b/i;

/** Indexy řádků (0‑based) s TOOL CALL. */
export function toolCallLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) if (TOOL_CALL_RE.test(lines[i])) out.push(i);
  return out;
}

/** Rozsah řádků [od, do] aktuálního nástroje kolem řádku `line`. */
export function toolRange(lines, line) {
  const calls = toolCallLines(lines);
  let from = 0, to = lines.length - 1;
  for (const c of calls) { if (c <= line) from = c; else { to = c - 1; break; } }
  return [from, to];
}

/** Popis TOOL CALL řádku: T, S, F. */
export function describeToolCall(line) {
  const m = /TOOL\s+CALL\s+("[^"]*"|\S+)?/i.exec(line) || [];
  const t = (m[1] || '').replace(/"/g, '');
  const s = /\bS\s*([+-]?[\d.]+)/i.exec(line);
  const f = /\bF\s*([+-]?[\d.]+)/i.exec(line);
  return 'T' + t + (s ? ' · S' + s[1] : '') + (f ? ' · F' + f[1] : '');
}

// ================================================================ funkce podle CIMCO Edit (NC funkce)
const NUM = '(\\d+\\.?\\d*|\\.\\d+)';
const lead = /^(\s*)(\d+)(\s*)/;

/** Rozdělí řádek na [prefix (mezery + číslo bloku + mezery), kód, komentář]. */
export function splitLine(line) {
  const m = lead.exec(line);
  const pre = m && (m[3] || m[0].length === line.length) ? m[0] : (m ? m[0] : '');
  const rest = line.slice(pre.length);
  const [code, comment] = splitCommentPublic(rest);
  return { pre, num: m ? +m[2] : null, code, comment };
}
function splitCommentPublic(s) {
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') q = !q;
    else if (c === ';' && !q) return [s.slice(0, i), s.slice(i)];
  }
  return [s, ''];
}
/** Je řádek pokračováním předchozího bloku (předchozí končí "~")? */
function continuationFlags(lines) {
  const f = new Array(lines.length).fill(false);
  for (let i = 1; i < lines.length; i++) f[i] = /~\s*$/.test(lines[i - 1]);
  return f;
}

/** Přečíslování s nastavením (počátek, krok, vložit chybějící čísla). */
export function renumberAdv(text, { start = 0, step = 1, insertMissing = false, space = 1 } = {}) {
  const lines = text.split('\n');
  const cont = continuationFlags(lines);
  let n = start;
  const sp = ' '.repeat(Math.max(1, space));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const m = /^(\s*)(\d+)(?=\s|$)/.exec(l);
    if (m) { lines[i] = m[1] + n + l.slice(m[0].length); n += step; }
    else if (insertMissing && !cont[i] && l.trim() !== '') { lines[i] = n + sp + l.replace(/^\s+/, ''); n += step; }
  }
  return lines.join('\n');
}

/** Odstraní čísla bloků. */
export function removeNumbers(text) {
  return text.split('\n').map(l => l.replace(/^(\s*)\d+\s+(?=\S)/, '$1').replace(/^(\s*)\d+\s*$/, '$1')).join('\n');
}

/** Přeskočení bloků „/“ (pos: 'after' = za číslem bloku, 'before' = na začátku řádku). */
export function setBlockSkip(text, on, pos = 'after') {
  const lines = text.split('\n');
  const cont = continuationFlags(lines);
  return lines.map((l, i) => {
    if (cont[i] || l.trim() === '') return l;
    if (on && /^\s*\d*\s*(BEGIN\s+PGM|END\s+PGM|\*|;)/i.test(l)) return l;
    const hasBefore = /^\s*\//.test(l);
    const m = /^(\s*)(\d+)(\s*)(\/\s*)?/.exec(l);
    if (!on) {
      if (hasBefore) return l.replace(/^(\s*)\/\s*/, '$1');
      if (m && m[4]) return m[1] + m[2] + m[3] + l.slice(m[0].length);
      return l;
    }
    if (hasBefore || (m && m[4])) return l;
    if (pos === 'before' || !m) return l.replace(/^(\s*)/, '$1/');
    return m[1] + m[2] + (m[3] || ' ') + '/' + l.slice(m[0].length);
  }).join('\n');
}

export function removeEmptyLines(text) {
  return text.split('\n').filter(l => l.trim() !== '').join('\n');
}

/** Vymaže komentáře „;…“ (pokračovací „~“ zachová); volitelně i strukturní řádky „*“. */
export function removeComments(text, { structure = false } = {}) {
  const out = [];
  for (const l of text.split('\n')) {
    const p = splitLine(l);
    if (structure && /^\s*\*/.test(p.code)) continue;
    if (!p.comment) { out.push(l); continue; }
    const tilde = /~\s*$/.test(p.comment) ? ' ~' : '';
    const code = (p.pre + p.code).replace(/\s+$/, '');
    if (code.trim() === '' && !tilde) continue;
    out.push(code + tilde);
  }
  return out.join('\n');
}

/** Vloží text na pozici: 'start' | 'afterNum' | 'end'. */
export function insertText(text, str, where = 'end') {
  if (!str) return text;
  return text.split('\n').map(l => {
    if (l.trim() === '') return l;
    if (where === 'start') return str + l;
    if (where === 'afterNum') { const m = /^(\s*\d+\s+)/.exec(l); return m ? m[1] + str + l.slice(m[1].length) : str + l; }
    const p = splitLine(l);
    if (p.comment) return (p.pre + p.code).replace(/\s+$/, '') + ' ' + str + ' ' + p.comment;
    return l.replace(/\s+$/, '') + ' ' + str;
  }).join('\n');
}
export function removeText(text, str, { regexp = false, caseSensitive = true } = {}) {
  if (!str) return { text, count: 0 };
  let re;
  try { re = buildRegex(str, { regexp, caseSensitive }); } catch { return { text, count: -1 }; }
  let count = 0;
  const t = text.split('\n').map(l => l.replace(re, () => { count++; return ''; }).replace(/ {2,}(?=\S)/g, m => (l.startsWith(m) ? m : ' '))).join('\n');
  return { text: t, count };
}

/** Velká / malá písmena. */
export function changeCase(text, upper) { return upper ? text.toUpperCase() : text.toLowerCase(); }

// ---------------------------------------------------------------- matematické funkce (posuv %, otáčky %, + − × ÷)
function fmtFixed(v, { decimals = null, orig = '', stripZeros = false, sign = false } = {}) {
  let d = decimals;
  if (d == null) {
    const dec0 = (orig.split('.')[1] || '').length;
    const r = Math.round(v * 1e4) / 1e4;
    const s = String(Math.abs(r));
    const need = s.includes('e') ? 4 : (s.split('.')[1] || '').length;
    d = Math.max(dec0, Math.min(4, need));
  }
  let out = Math.abs(v).toFixed(d);
  if (stripZeros && out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  else if (d === 0 && orig.endsWith('.')) out += '.';
  if (Number(out) === 0) return (sign ? '+' : '') + out;
  return (v < 0 ? '-' : sign ? '+' : '') + out;
}

/**
 * Obecná úprava hodnot adres (Jednoduché matematické funkce / Nastavení posuvu / Upravit otáčky).
 * opts: addrs[], op ('add'|'sub'|'mul'|'div'|'set'|'pct'), value, min, max (ořez výsledku), ge, le (jen hodnoty v rozsahu),
 *       decimals (null = jako původní), stripZeros, includeInc, skipBlkForm, lineOffset
 */
export function mathValues(text, o) {
  const addrs = (o.addrs || []).map(a => String(a).trim().toUpperCase()).filter(Boolean);
  if (!addrs.length || !isFinite(o.value)) return { text, count: 0, samples: [] };
  const qAddrs = addrs.filter(a => /^Q[LR]?\d+$/.test(a));
  const wAddrs = addrs.filter(a => !/^Q[LR]?\d+$/.test(a)).sort((a, b) => b.length - a.length);
  const res = [];
  if (wAddrs.length) res.push(new RegExp('(^|[\\s(])(I?)(' + wAddrs.map(escapeRe).join('|') + ')()([+-]?)' + NUM + '(?=[\\s~)]|$)', 'gi'));
  if (qAddrs.length) res.push(new RegExp('(^|[\\s(])()(' + qAddrs.join('|') + ')(\\s*=\\s*)([+-]?)' + NUM + '(?=[\\s~)]|$)', 'gi'));
  let count = 0;
  const samples = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const p = splitLine(lines[i]);
    if (o.skipBlkForm !== false && /BLK\s+FORM/i.test(p.code) && addrs.some(a => /^[XYZ]$/.test(a))) continue;
    let changed = false;
    let code = p.code;
    for (const re of res) {
      code = code.replace(re, (all, pre, inc, a, eq, sign, num) => {
        if (inc && !o.includeInc) return all;
        const v = (sign === '-' ? -1 : 1) * parseFloat(num);
        if (o.ge != null && o.ge !== '' && v < +o.ge) return all;
        if (o.le != null && o.le !== '' && v > +o.le) return all;
        let nv;
        switch (o.op) {
          case 'add': nv = inc ? v : v + o.value; break;
          case 'sub': nv = inc ? v : v - o.value; break;
          case 'mul': nv = v * o.value; break;
          case 'div': nv = o.value ? v / o.value : v; break;
          case 'pct': nv = v * o.value / 100; break;
          default: nv = inc ? v : o.value;
        }
        if (o.min != null && o.min !== '' && nv < +o.min) nv = +o.min;
        if (o.max != null && o.max !== '' && nv > +o.max) nv = +o.max;
        const signed = sign !== '' || /^(X|Y|Z|PA|PR|Q[LR]?\d+)$/i.test(a);
        const s = fmtFixed(nv, { decimals: o.decimals == null || o.decimals === '' ? null : +o.decimals, orig: num, stripZeros: o.stripZeros, sign: signed });
        const before = sign + num;
        if (s === before || (sign === '' && s === '+' + num)) return all;
        changed = true; count++;
        return pre + inc + a + eq + s;
      });
    }
    if (changed) {
      const nl = p.pre + code + p.comment;
      if (samples.length < 8) samples.push({ line: i + (o.lineOffset || 0), before: lines[i].trim(), after: nl.trim() });
      lines[i] = nl;
    }
  }
  return { text: lines.join('\n'), count, samples };
}

// ---------------------------------------------------------------- natočení / zrcadlení / posunutí obrysu (X, Y, Z)
const COORD_HEADS = /^(L|C|CC|CR|CT|APPR|DEP|FL|FLT|FC|FCT|FPOL|CYCL\s+CALL\s+POS)\b/i;
/**
 * Geometrická transformace programu v rovině XY.
 * t: { type: 'rotate'|'mirror'|'shift', cx, cy, angle, dx, dy, dz, decimals, stripZeros, skipBlkForm }
 * Hlídá modální souřadnice – když je v bloku jen X nebo jen Y, doplní druhou (jinak by se bod natočil špatně).
 */
export function transformXY(text, t) {
  const lines = text.split('\n');
  const cur = { X: 0, Y: 0, Z: 0 };
  const known = { X: false, Y: false };
  const ang = (t.angle || 0) * Math.PI / 180;
  const cs = Math.cos(ang), sn = Math.sin(ang);
  const cx = +t.cx || 0, cy = +t.cy || 0;
  const warnings = [];
  let count = 0;
  const point = (x, y) => {
    if (t.type === 'rotate') { const dx = x - cx, dy = y - cy; return [cx + dx * cs - dy * sn, cy + dx * sn + dy * cs]; }
    if (t.type === 'mirror') {
      // osa zrcadlení: bod (cx, cy), úhel ang → odraz
      const c2 = Math.cos(2 * ang), s2 = Math.sin(2 * ang);
      const dx = x - cx, dy = y - cy;
      return [cx + dx * c2 + dy * s2, cy + dx * s2 - dy * c2];
    }
    return [x + (+t.dx || 0), y + (+t.dy || 0)];
  };
  const vec = (x, y) => {
    if (t.type === 'rotate') return [x * cs - y * sn, x * sn + y * cs];
    if (t.type === 'mirror') { const c2 = Math.cos(2 * ang), s2 = Math.sin(2 * ang); return [x * c2 + y * s2, x * s2 - y * c2]; }
    return [x, y];
  };
  const fmt = (v, orig) => fmtFixed(v, { decimals: t.decimals == null || t.decimals === '' ? null : +t.decimals, orig: orig || '0.000', stripZeros: t.stripZeros, sign: true });
  const wordRe = /(^|\s)(I?)([XYZ])([+-]?)(\d+\.?\d*|\.\d+)(?=\s|$|~)/gi;
  let warnedCycle = false, warnedPolar = false;
  for (let i = 0; i < lines.length; i++) {
    const p = splitLine(lines[i]);
    const code = p.code;
    const head = (/^\s*\/?\s*([A-Z]+(?:\s+CALL\s+POS)?)/i.exec(code) || [])[1] || '';
    if (/^CYCL\s+DEF\s+(7|8|10|11|26|22[01])\b/i.test(code.trim()) && !warnedCycle) { warnings.push({ line: i, msg: 'Cykly s vlastními souřadnicemi (7, 8, 10, 11, 220, 221…) nebyly upraveny.' }); warnedCycle = true; }
    if (/^\s*\/?\s*(LP|CP)\b/i.test(code) && t.type !== 'shift' && !warnedPolar) { warnings.push({ line: i, msg: 'Polární LP/CP: upraven jen úhel PA a pól CC.' }); warnedPolar = true; }
    const isBlk = /BLK\s+FORM/i.test(code);
    if (isBlk && (t.skipBlkForm !== false || t.type !== 'shift')) continue;
    if (!COORD_HEADS.test(code.trim().replace(/^\//, '').trim()) && !isBlk && !/^\s*\/?\s*(LP|CP)\b/i.test(code)) continue;
    // najdi slova
    const words = {};
    let m;
    wordRe.lastIndex = 0;
    while ((m = wordRe.exec(code))) {
      const ax = m[3].toUpperCase();
      words[(m[2] ? 'I' : '') + ax] = { idx: m.index + m[1].length, len: m[0].length - m[1].length, v: (m[4] === '-' ? -1 : 1) * parseFloat(m[5]), num: m[5] };
    }
    const isCC = /^\s*\/?\s*CC\b/i.test(code);
    let nc = code;
    const repl = []; // [idx, len, text]
    if (t.type === 'shift') {
      for (const ax of ['X', 'Y', 'Z']) {
        const w = words[ax];
        if (!w) continue;
        const d = ax === 'X' ? +t.dx || 0 : ax === 'Y' ? +t.dy || 0 : +t.dz || 0;
        if (!d) continue;
        repl.push([w.idx, w.len, ax + fmt(w.v + d, w.num)]);
      }
    } else {
      const hasAbs = words.X || words.Y, hasInc = words.IX || words.IY;
      if (hasAbs && !hasInc) {
        const x = words.X ? words.X.v : cur.X, y = words.Y ? words.Y.v : cur.Y;
        if ((!words.X && !known.X) || (!words.Y && !known.Y)) warnings.push({ line: i, msg: 'Chybí předchozí souřadnice ' + (!words.X ? 'X' : 'Y') + ' – počítáno s 0.' });
        const [nx, ny] = point(x, y);
        const tx = 'X' + fmt(nx, words.X && words.X.num), ty = 'Y' + fmt(ny, words.Y && words.Y.num);
        if (words.X && words.Y) { repl.push([words.X.idx, words.X.len, tx]); repl.push([words.Y.idx, words.Y.len, ty]); }
        else if (words.X) repl.push([words.X.idx, words.X.len, tx + ' ' + ty]);
        else repl.push([words.Y.idx, words.Y.len, tx + ' ' + ty]);
      } else if (hasInc && !hasAbs) {
        const x = words.IX ? words.IX.v : 0, y = words.IY ? words.IY.v : 0;
        const [nx, ny] = vec(x, y);
        const tx = 'IX' + fmt(nx, words.IX && words.IX.num), ty = 'IY' + fmt(ny, words.IY && words.IY.num);
        if (words.IX && words.IY) { repl.push([words.IX.idx, words.IX.len, tx]); repl.push([words.IY.idx, words.IY.len, ty]); }
        else if (words.IX) repl.push([words.IX.idx, words.IX.len, tx + ' ' + ty]);
        else repl.push([words.IY.idx, words.IY.len, tx + ' ' + ty]);
      } else if (hasInc && hasAbs) warnings.push({ line: i, msg: 'Kombinace absolutních a přírůstkových souřadnic v rovině – blok ponechán.' });
      // polární úhel PA
      if (/^\s*\/?\s*(LP|CP)\b/i.test(code)) {
        nc = nc.replace(/(\s)(I?)PA([+-]?)(\d+\.?\d*|\.\d+)/i, (all, s, inc, sg, num) => {
          const v = (sg === '-' ? -1 : 1) * parseFloat(num);
          const nv = t.type === 'rotate' ? (inc ? v : v + t.angle) : (inc ? -v : 2 * t.angle - v);
          return s + inc + 'PA' + fmt(nv, num);
        });
      }
      if (t.type === 'mirror') {
        nc = nc.replace(/\bDR([+-])/gi, (a, s) => 'DR' + (s === '+' ? '-' : '+'));
        nc = nc.replace(/(\s)R([LR])(?=\s|$)/gi, (a, s, lr) => s + 'R' + (lr.toUpperCase() === 'L' ? 'R' : 'L'));
      }
    }
    if (repl.length) {
      repl.sort((a, b) => b[0] - a[0]);
      // nc může obsahovat úpravy PA/DR (nemění pozice slov X/Y před nimi? – PA/DR jsou za souřadnicemi, nahrazujeme v původním kódu a pak znovu)
      let base = code;
      for (const [idx, len, txt] of repl) base = base.slice(0, idx) + txt + base.slice(idx + len);
      if (t.type === 'mirror') {
        base = base.replace(/\bDR([+-])/gi, (a, s) => 'DR' + (s === '+' ? '-' : '+'));
        base = base.replace(/(\s)R([LR])(?=\s|$)/gi, (a, s, lr) => s + 'R' + (lr.toUpperCase() === 'L' ? 'R' : 'L'));
      }
      nc = base;
    }
    if (nc !== code) { lines[i] = p.pre + nc + p.comment; count++; }
    // sledování modální polohy (z původních hodnot)
    if (!isCC) {
      for (const ax of ['X', 'Y', 'Z']) {
        if (words[ax]) { cur[ax] = words[ax].v; if (ax !== 'Z') known[ax] = true; }
        if (words['I' + ax]) cur[ax] += words['I' + ax].v;
      }
    }
  }
  return { text: lines.join('\n'), count, warnings };
}
