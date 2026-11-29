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
