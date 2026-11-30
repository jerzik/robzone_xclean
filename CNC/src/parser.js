// KlarView – interpret Heidenhain Klartext (dialog), 3 osy.
// Převádí program na seznam drah (polyline ve 3D) s vazbou na bloky zdrojového kódu.

export const K_RAPID = 0; // FMAX
export const K_LINE = 1;  // přímka posuvem
export const K_ARC = 2;   // kruhový oblouk / RND
export const K_CYCLE = 3; // pohyby generované cykly

const DEG = Math.PI / 180;
const AXIS_INDEX = { X: 0, Y: 1, Z: 2 };
// [osa1 roviny, osa2 roviny, osa nástroje]
const PLANES = { Z: [0, 1, 2], Y: [2, 0, 1], X: [1, 2, 0] };

// ---------------------------------------------------------------- bloky
function findComment(s) {
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') q = !q;
    else if (ch === ';' && !q) return i;
  }
  return -1;
}

/** Rozdělí text na logické bloky (spojí řádky ukončené "~"). */
export function splitBlocks(text) {
  const lines = text.split(/\r\n|\n|\r/);
  const blocks = [];
  const lineToBlock = new Int32Array(lines.length);
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const parts = [];
    for (;;) {
      let t = lines[i].replace(/\s+$/, '');
      let cont = false;
      if (t.endsWith('~')) { cont = true; t = t.slice(0, -1); }
      const ci = findComment(t);
      parts.push(ci >= 0 ? t.slice(0, ci) : t);
      lineToBlock[i] = blocks.length;
      i++;
      if (!cont || i >= lines.length) break;
    }
    let raw = parts.join(' ').trim();
    let num = null, skip = false;
    if (raw[0] === '/') { skip = true; raw = raw.slice(1).trim(); }
    const m = /^(\d+)(?:\s+|$)/.exec(raw);
    if (m) { num = +m[1]; raw = raw.slice(m[0].length); }
    if (raw[0] === '/') { skip = true; raw = raw.slice(1).trim(); }
    blocks.push({ start, end: i - 1, num, skip, src: raw, code: raw.toUpperCase().replace(/\s+/g, ' ').trim() });
  }
  return { lines, blocks, lineToBlock };
}

// ---------------------------------------------------------------- výrazy (Q parametry)
const FUNCS = {
  SIN: x => Math.sin(x * DEG), COS: x => Math.cos(x * DEG), TAN: x => Math.tan(x * DEG),
  ASIN: x => Math.asin(x) / DEG, ACOS: x => Math.acos(x) / DEG, ATAN: x => Math.atan(x) / DEG,
  SQRT: Math.sqrt, SQ: x => x * x, ABS: Math.abs, INT: Math.trunc, NEG: x => -x,
  FRAC: x => x - Math.trunc(x), LN: Math.log, LOG: Math.log10, EXP: Math.exp, SGN: Math.sign,
};
const TOKEN_RE = /\s*(\d+\.?\d*(?:E[+-]?\d+)?|\.\d+(?:E[+-]?\d+)?|Q[LRS]?\d+|[A-Z]+|[-+*/^()%])/y;

export function evalExpr(src, qget) {
  const toks = [];
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < src.length) {
    const li = TOKEN_RE.lastIndex;
    const m = TOKEN_RE.exec(src);
    if (!m) {
      if (/^\s*$/.test(src.slice(li))) break;
      throw new Error('nerozpoznaný výraz „' + src.slice(li) + '“');
    }
    toks.push(m[1]);
  }
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') { const o = next(); const r = term(); v = o === '+' ? v + r : v - r; }
    return v;
  }
  function term() {
    let v = power();
    for (;;) {
      const o = peek();
      if (o === '*' || o === '/' || o === 'DIV' || o === '%' || o === 'MOD' || o === 'LEN' || o === 'ANG') {
        next();
        const r = power();
        if (o === '*') v *= r;
        else if (o === '/' || o === 'DIV') v = v / r;
        else if (o === 'LEN') v = Math.hypot(v, r);
        else if (o === 'ANG') v = Math.atan2(r, v) / DEG;
        else v = v % r;
      } else return v;
    }
  }
  function power() {
    const b = unary();
    if (peek() === '^') { next(); return Math.pow(b, power()); }
    return b;
  }
  function unary() {
    const t = peek();
    if (t === '+') { next(); return unary(); }
    if (t === '-') { next(); return -unary(); }
    return primary();
  }
  function primary() {
    const t = next();
    if (t === undefined) throw new Error('neúplný výraz');
    if (t === '(') { const v = expr(); if (next() !== ')') throw new Error('chybí „)“'); return v; }
    if (/^[\d.]/.test(t)) return parseFloat(t);
    if (t[0] === 'Q') return qget(t);
    if (t === 'PI') return Math.PI;
    const f = FUNCS[t];
    if (f) return f(unary());
    throw new Error('neznámá funkce ' + t);
  }
  const v = expr();
  if (p < toks.length) throw new Error('nadbytečné „' + toks[p] + '“');
  return v;
}

const NUM_RE = /^([+-]?)(\d+\.?\d*(?:E[+-]?\d+)?|\.\d+(?:E[+-]?\d+)?)$/;
const QREF_RE = /^([+-]?)(Q[LR]?\d+)$/;
function evalValue(s, qget) {
  let m = NUM_RE.exec(s);
  if (m) return parseFloat(m[1] + m[2]);
  m = QREF_RE.exec(s);
  if (m) return (m[1] === '-' ? -1 : 1) * qget(m[2]);
  return evalExpr(s, qget);
}

// ---------------------------------------------------------------- vektory
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

const MERGE_NEXT = /^(LEN|CCA|PA|IPA|PR|IPR|F|R|MB|S|ROT|IROT|SCL)$/;
const SILENT = /^(FUNCTION|LIFTOFF|DECLARE|TCH|FN|QS|STRING|SPEC|M120|SEL TOOL|TOOL DEF|POLARKIN|FIXTURE|PRESET|WAIT|REPORT|FEED|OPEN|CLOSE|MONITORING|CALL)/;

// ---------------------------------------------------------------- interpret
export function interpret(text, opts = {}) {
  const tStart = Date.now();
  const { lines, blocks, lineToBlock } = splitBlocks(text);
  const maxSteps = opts.maxSteps ?? 3_000_000;
  const maxPts = opts.maxPts ?? 8_000_000;
  const arcStep = (opts.arcStepDeg ?? 3) * DEG;
  const rapidRate = opts.rapidRate ?? 10000;
  const safeOffset = opts.safeOffset ?? 50;

  // návěští
  const labels = new Map();
  for (let bi = 0; bi < blocks.length; bi++) {
    const m = /^LBL\s*"?([^"\s]+)"?/.exec(blocks[bi].code);
    if (m && m[1] !== '0' && !labels.has(m[1])) labels.set(m[1], bi);
  }

  const Q = new Map();
  const qget = n => Q.get(n) ?? 0;
  const ev = s => evalValue(s, qget);

  // výstup
  const pts = [];
  const segStart = [], segLen = [], segKind = [], segBlock = [], segTool = [], segFeed = [], segArc = [];
  const warnings = [];
  const warnKeys = new Set();
  const tools = [];
  let stock = null;
  let units = 'MM';
  let pgmName = '';
  let overflow = false;

  // stav stroje
  let axis = 'Z';
  let plane = PLANES.Z;
  const tr = { shift: [0, 0, 0], mirror: [1, 1, 1], rot: 0, scale: [1, 1, 1] };
  let wpos = [0, 0, 0];
  let ppos = [0, 0, 0];
  const known = [false, false, false];
  let pole = null; // [a, b] v souřadnicích programu
  let lastTan = null; // [ta, tb]
  let lastDir = -1;
  let comp = 'R0';
  let feed = null, feedMode = '', fAuto = null;
  let curTool = -1;
  let curBlock = 0;
  let lastSeg = -1;
  let pending = null; // RND / CHF
  let maxC = -Infinity;
  let cycles = { mach: null, sl: null, contour: [], pattern: [] };
  let m89 = false;
  let contourMode = null; // {c, penUp}
  let steps = 0;
  let stopped = false;

  function warn(bi, msg, key) {
    if (key) { if (warnKeys.has(key)) return; warnKeys.add(key); }
    if (warnings.length < 400) warnings.push({ block: bi, line: blocks[bi] ? blocks[bi].start : 0, msg });
  }

  // ------------------------------------------------ transformace souřadnic (cykly 7, 8, 10, 11, 26)
  function toWorld(p) {
    const q = [p[0] * tr.scale[0] * tr.mirror[0], p[1] * tr.scale[1] * tr.mirror[1], p[2] * tr.scale[2] * tr.mirror[2]];
    if (tr.rot) {
      const [ia, ib] = plane;
      const c = Math.cos(tr.rot * DEG), s = Math.sin(tr.rot * DEG);
      const a = q[ia], b = q[ib];
      q[ia] = a * c - b * s; q[ib] = a * s + b * c;
    }
    return [q[0] + tr.shift[0], q[1] + tr.shift[1], q[2] + tr.shift[2]];
  }
  function toProg(w) {
    const q = [w[0] - tr.shift[0], w[1] - tr.shift[1], w[2] - tr.shift[2]];
    if (tr.rot) {
      const [ia, ib] = plane;
      const c = Math.cos(-tr.rot * DEG), s = Math.sin(-tr.rot * DEG);
      const a = q[ia], b = q[ib];
      q[ia] = a * c - b * s; q[ib] = a * s + b * c;
    }
    for (let i = 0; i < 3; i++) { const f = tr.scale[i] * tr.mirror[i]; q[i] = f ? q[i] / f : q[i]; }
    return q;
  }
  const transformChanged = () => { ppos = toProg(wpos); };
  const scaleF = () => Math.abs(tr.scale[plane[0]]);

  // ------------------------------------------------ výstup segmentů
  function addSeg(kind, flat) {
    if (overflow) return -1;
    if (pts.length + flat.length > maxPts * 3) { overflow = true; warn(curBlock, 'Příliš mnoho bodů dráhy – zobrazení bylo zkráceno.'); return -1; }
    segStart.push(pts.length / 3); segLen.push(flat.length / 3); segKind.push(kind);
    segBlock.push(curBlock); segTool.push(curTool);
    segFeed.push(kind === K_RAPID ? -1 : (feedMode === '' && feed ? feed : 0));
    segArc.push(NaN, NaN, NaN, NaN);
    for (let i = 0; i < flat.length; i++) pts.push(flat[i]);
    return segStart.length - 1;
  }
  const allKnown = () => known[0] && known[1] && known[2];
  const segKindFor = kind => (contourMode ? K_CYCLE : kind);

  function setTangentFromLine(p0, p1) {
    const [ia, ib] = plane;
    const da = p1[ia] - p0[ia], db = p1[ib] - p0[ib];
    const l = Math.hypot(da, db);
    if (l > 1e-9) lastTan = [da / l, db / l];
  }

  /** Přímý pohyb na bod v souřadnicích programu. */
  function moveTo(np, kind, draw = allKnown()) {
    if (contourMode) {
      np = np.slice(); np[plane[2]] = contourMode.c;
      if (contourMode.penUp) { draw = false; contourMode.penUp = false; }
    }
    const nw = toWorld(np);
    if (draw && vlen(sub(nw, wpos)) > 1e-9) {
      let done = false;
      if (pending) done = applyCorner(nw, segKindFor(kind));
      if (!done) lastSeg = addSeg(segKindFor(kind), [wpos[0], wpos[1], wpos[2], nw[0], nw[1], nw[2]]);
      setTangentFromLine(ppos, np);
    } else if (pending && draw) {
      // nulový pohyb – zaoblení zůstává čekat
      ppos = np; wpos = nw; return;
    }
    pending = null;
    ppos = np; wpos = nw;
    const c = nw[plane[2]]; if (c > maxC) maxC = c;
  }

  /** Pohyb ve světových souřadnicích (M91/M92, M140). */
  function moveWorld(nw, kind) {
    const np = toProg(nw);
    if (allKnown() && vlen(sub(nw, wpos)) > 1e-9) lastSeg = addSeg(kind, [...wpos, ...nw]);
    pending = null;
    ppos = np; wpos = nw;
  }

  function applyCorner(P2, kind) {
    const pc = pending; pending = null;
    if (lastSeg < 0 || segLen[lastSeg] !== 2 || segKind[lastSeg] === K_ARC) {
      warn(pc.bi, pc.type + ': zaoblení/sražení je zobrazeno jen mezi dvěma přímkami.', 'corner-' + pc.bi);
      return false;
    }
    const s0 = segStart[lastSeg] * 3;
    const P0 = [pts[s0], pts[s0 + 1], pts[s0 + 2]];
    const P1 = wpos.slice();
    const v1 = sub(P0, P1), v2 = sub(P2, P1);
    const l1 = vlen(v1), l2 = vlen(v2);
    if (l1 < 1e-9 || l2 < 1e-9) return false;
    const u1 = mul(v1, 1 / l1), u2 = mul(v2, 1 / l2);
    const theta = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2))));
    if (theta < 1e-4 || Math.PI - theta < 1e-4) return false;
    let t;
    const r = pc.v * scaleF();
    if (pc.type === 'RND') t = r / Math.tan(theta / 2);
    else t = r;
    if (t > l1 + 1e-6 || t > l2 + 1e-6) {
      warn(pc.bi, pc.type + ' ' + pc.v + ' je větší než sousední prvky obrysu.');
      return false;
    }
    const T1 = add(P1, mul(u1, t)), T2 = add(P1, mul(u2, t));
    pts[s0 + 3] = T1[0]; pts[s0 + 4] = T1[1]; pts[s0 + 5] = T1[2];
    const saveB = curBlock; curBlock = pc.bi;
    if (pc.type === 'RND') {
      const C = add(P1, mul(norm(add(u1, u2)), r / Math.sin(theta / 2)));
      const n = Math.max(4, Math.ceil((Math.PI - theta) / arcStep));
      const a = sub(T1, C), b = sub(T2, C);
      const flat = [];
      for (let i = 0; i <= n; i++) {
        const s = i / n;
        const v = norm(add(mul(a, 1 - s), mul(b, s)));
        flat.push(C[0] + v[0] * r, C[1] + v[1] * r, C[2] + v[2] * r);
      }
      const si = addSeg(contourMode ? K_CYCLE : K_ARC, flat);
      if (si >= 0) { segArc[si * 4] = C[0]; segArc[si * 4 + 1] = C[1]; segArc[si * 4 + 2] = C[2]; segArc[si * 4 + 3] = r; }
    } else {
      addSeg(kind === K_RAPID ? K_LINE : kind, [...T1, ...T2]);
    }
    curBlock = saveB;
    lastSeg = addSeg(kind, [...T2, ...P2]);
    return true;
  }

  /** Oblouk kolem středu (ca, cb) v rovině, úhel sweep [rad], koncový bod endP (program). */
  function arcTo(ca, cb, sweep, endP, kind, draw = allKnown()) {
    const [ia, ib, ic] = plane;
    if (contourMode) {
      endP = endP.slice(); endP[ic] = contourMode.c;
      if (contourMode.penUp) { draw = false; contourMode.penUp = false; }
    }
    if (pending) { warn(pending.bi, pending.type + ': zaoblení/sražení je zobrazeno jen mezi dvěma přímkami.', 'corner-' + pending.bi); pending = null; }
    const r0 = Math.hypot(ppos[ia] - ca, ppos[ib] - cb);
    const r1 = Math.hypot(endP[ia] - ca, endP[ib] - cb);
    const a0 = Math.atan2(ppos[ib] - cb, ppos[ia] - ca);
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / arcStep));
    if (draw) {
      const flat = [wpos[0], wpos[1], wpos[2]];
      for (let i = 1; i <= n; i++) {
        const s = i / n;
        let p;
        if (i === n) p = endP;
        else {
          const a = a0 + sweep * s, r = r0 + (r1 - r0) * s;
          p = [0, 0, 0];
          p[ia] = ca + r * Math.cos(a); p[ib] = cb + r * Math.sin(a); p[ic] = ppos[ic] + (endP[ic] - ppos[ic]) * s;
        }
        const w = toWorld(p);
        flat.push(w[0], w[1], w[2]);
      }
      lastSeg = addSeg(contourMode ? K_CYCLE : (kind === K_RAPID ? K_RAPID : K_ARC), flat);
      if (lastSeg >= 0) {
        const cp = [0, 0, 0]; cp[ia] = ca; cp[ib] = cb; cp[ic] = ppos[ic];
        const cw = toWorld(cp);
        segArc[lastSeg * 4] = cw[0]; segArc[lastSeg * 4 + 1] = cw[1]; segArc[lastSeg * 4 + 2] = cw[2]; segArc[lastSeg * 4 + 3] = r1 * scaleF();
      }
    }
    const ae = a0 + sweep;
    lastTan = sweep > 0 ? [-Math.sin(ae), Math.cos(ae)] : [Math.sin(ae), -Math.cos(ae)];
    ppos = endP.slice(); wpos = toWorld(endP);
    return { r0, r1 };
  }

  function sweepTo(ca, cb, endP, ccw) {
    const [ia, ib] = plane;
    const a0 = Math.atan2(ppos[ib] - cb, ppos[ia] - ca);
    const a1 = Math.atan2(endP[ib] - cb, endP[ia] - ca);
    if (Math.hypot(endP[ia] - ppos[ia], endP[ib] - ppos[ib]) < 1e-4) return ccw ? 2 * Math.PI : -2 * Math.PI;
    let sw = a1 - a0;
    if (ccw) { while (sw <= 1e-12) sw += 2 * Math.PI; } else { while (sw >= -1e-12) sw -= 2 * Math.PI; }
    return sw;
  }

  // ------------------------------------------------ slova bloku
  function tokenize(s) { return s.match(/"[^"]*"|\S+/g) || []; }
  function parseWords(toks, bi) {
    const w = { abs: [null, null, null], inc: [null, null, null], M: [] };
    for (let i = 0; i < toks.length; i++) {
      let t = toks[i];
      try {
        if (MERGE_NEXT.test(t) && i + 1 < toks.length && /^[+-]?[\d.Q(]/.test(toks[i + 1])) t += toks[++i];
        let m;
        if ((m = /^(I?)([XYZ])(.+)$/.exec(t))) { (m[1] ? w.inc : w.abs)[AXIS_INDEX[m[2]]] = ev(m[3]); continue; }
        if ((m = /^(I?)(PA|PR)(.+)$/.exec(t))) { w[(m[1] ? 'i' : '') + m[2].toLowerCase()] = ev(m[3]); continue; }
        if ((m = /^DR([+-])$/.exec(t))) { w.dr = m[1] === '+' ? 1 : -1; continue; }
        if ((m = /^R([0LR])$/.exec(t))) { w.comp = 'R' + m[1]; continue; }
        if ((m = /^R(.+)$/.exec(t))) { w.r = ev(m[1]); continue; }
        if (t === 'FMAX') { w.fmax = true; continue; }
        if (t === 'FAUTO') { w.fauto = true; continue; }
        if ((m = /^F([UZ]?)(.+)$/.exec(t))) { w.f = ev(m[2]); w.fmode = m[1]; continue; }
        if ((m = /^M(\d+)$/.exec(t))) { w.M.push(+m[1]); continue; }
        if (t === 'MB' && toks[i + 1] === 'MAX') { w.mbmax = true; i++; continue; }
        if (t === 'MBMAX') { w.mbmax = true; continue; }
        if ((m = /^MB(.+)$/.exec(t))) { w.mb = ev(m[1]); continue; }
        if ((m = /^LEN(.+)$/.exec(t))) { w.len = ev(m[1]); continue; }
        if ((m = /^CCA(.+)$/.exec(t))) { w.cca = ev(m[1]); continue; }
        if ((m = /^CC([XYZ])(.+)$/.exec(t))) { (w.cc || (w.cc = [null, null, null]))[AXIS_INDEX[m[1]]] = ev(m[2]); continue; }
        if ((m = /^S(.+)$/.exec(t))) { w.s = ev(m[1]); continue; }
        if (/^I?[ABCUVW][+-]/.test(t)) { w.rotary = true; continue; }
      } catch (e) {
        warn(bi, 'Nelze vyhodnotit „' + t + '“: ' + e.message);
      }
    }
    return w;
  }
  function target(w) {
    const np = ppos.slice();
    for (let a = 0; a < 3; a++) {
      if (w.abs[a] != null) np[a] = w.abs[a];
      if (w.inc[a] != null) np[a] += w.inc[a];
    }
    return np;
  }
  function markKnown(w) {
    for (let a = 0; a < 3; a++) if (w.abs[a] != null || w.inc[a] != null) known[a] = true;
  }
  function applyFeed(w) {
    if (w.f != null) { feed = w.f; feedMode = w.fmode || ''; }
    else if (w.fauto && fAuto != null) { feed = fAuto; feedMode = ''; }
    if (w.comp) comp = w.comp;
  }
  function safeC() {
    const ic = plane[2];
    const base = stock ? Math.max(stock.max[ic], stock.min[ic]) : Math.max(0, isFinite(maxC) ? maxC : 0);
    return base + safeOffset;
  }

  // ------------------------------------------------ cykly
  function cycParams(cyc, extra) {
    const P = Object.assign({}, cyc.p, extra || {});
    return (n, d = 0) => (P[n] !== undefined ? P[n] : (Q.has('Q' + n) ? Q.get('Q' + n) : d));
  }

  function lineP(a, b, c) { const p = [0, 0, 0]; p[plane[0]] = a; p[plane[1]] = b; p[plane[2]] = c; return p; }

  function emitPoly(list, kind) {
    // list: body programu – nakreslí polyline, nemění pozici
    if (list.length < 2) return;
    const flat = [];
    for (const p of list) { const w = toWorld(p); flat.push(w[0], w[1], w[2]); }
    addSeg(kind, flat);
  }

  function outlineRect(ca, cb, L, W, rCorner, angDeg, c) {
    const out = [];
    const hl = L / 2, hw = W / 2;
    const r = Math.max(0, Math.min(rCorner || 0, hl, hw));
    const ca2 = Math.cos(angDeg * DEG), sa2 = Math.sin(angDeg * DEG);
    const local = [];
    if (r < 1e-6) local.push([hl, hw], [-hl, hw], [-hl, -hw], [hl, -hw], [hl, hw]);
    else {
      const corners = [[hl - r, hw - r, 0], [-hl + r, hw - r, 90], [-hl + r, -hw + r, 180], [hl - r, -hw + r, 270]];
      for (const [x, y, a0] of corners) for (let k = 0; k <= 6; k++) { const a = (a0 + k * 15) * DEG; local.push([x + r * Math.cos(a), y + r * Math.sin(a)]); }
      local.push(local[0]);
    }
    for (const [x, y] of local) out.push(lineP(ca + x * ca2 - y * sa2, cb + x * sa2 + y * ca2, c));
    return out;
  }
  function outlineCircle(ca, cb, r, c) {
    const out = [];
    const n = Math.max(24, Math.ceil(360 / 5));
    for (let k = 0; k <= n; k++) { const a = (k / n) * 2 * Math.PI; out.push(lineP(ca + r * Math.cos(a), cb + r * Math.sin(a), c)); }
    return out;
  }

  /** Provede obráběcí cyklus na aktuální poloze v rovině. */
  function runCycle(cyc, opt = {}) {
    const g = cycParams(cyc, opt.extra);
    const [ia, ib, ic] = plane;
    const a = ppos[ia], b = ppos[ib];
    const surf = opt.surface != null ? opt.surface : g(203, 0);
    const setup = Math.abs(g(200, 2));
    const clr = surf + setup;
    const clr2 = surf + Math.max(g(204, 0), setup);
    const depth = g(201, 0);
    const bottom = surf + depth;
    const finalC = opt.retract === 'setup' ? clr : clr2;
    const num = cyc.num;
    const draw = allKnown() || (known[ia] && known[ib]);
    const saveKnown = known[ic];
    known[ic] = true;
    if (!saveKnown) { ppos = lineP(a, b, clr2); wpos = toWorld(ppos); }

    const moveC = (c, kind) => moveTo(lineP(a, b, c), kind, draw);
    moveC(clr, K_RAPID);

    if ((num >= 200 && num <= 209 && num !== 208) || num === 240 || num === 241) {
      let d = bottom;
      if (num === 240 && g(343, 0) === 1) d = surf - Math.abs(g(344, 0)) / 2; // středění na průměr (přibližně)
      moveC(d, K_CYCLE);
      moveC(clr, K_RAPID);
    } else if (num === 208) {
      const r = Math.abs(g(335, 0)) / 2;
      const pitch = Math.abs(g(334, 0.5)) || 0.5;
      if (r > 1e-6 && draw) {
        const pl = [lineP(a, b, clr)];
        let c = clr;
        const turns = Math.min(2000, Math.ceil((clr - bottom) / pitch));
        const nPer = 48;
        pl.push(lineP(a + r, b, clr));
        for (let k = 1; k <= turns * nPer; k++) {
          const ang = (k / nPer) * 2 * Math.PI;
          c = Math.max(bottom, clr - (k / nPer) * pitch);
          pl.push(lineP(a + r * Math.cos(ang), b + r * Math.sin(ang), c));
        }
        for (let k = 1; k <= nPer; k++) { const ang = (k / nPer) * 2 * Math.PI; pl.push(lineP(a + r * Math.cos(ang), b + r * Math.sin(ang), bottom)); }
        pl.push(lineP(a, b, bottom));
        emitPoly(pl, K_CYCLE);
        ppos = lineP(a, b, bottom); wpos = toWorld(ppos);
      } else moveC(bottom, K_CYCLE);
      moveC(clr, K_RAPID);
    } else if (num === 251 || num === 256 || num === 253 || num === 252 || num === 257) {
      let top, bot;
      if (num === 252 || num === 257) {
        const r = Math.abs(g(223, 0)) / 2;
        top = outlineCircle(a, b, r, surf); bot = outlineCircle(a, b, r, bottom);
      } else {
        const L = Math.abs(g(218, 0)), W = Math.abs(g(219, 0));
        const rc = num === 253 ? Math.min(L, W) / 2 : g(220, 0);
        top = outlineRect(a, b, L, W, rc, g(224, 0), surf); bot = outlineRect(a, b, L, W, rc, g(224, 0), bottom);
      }
      if (draw) {
        emitPoly(bot, K_CYCLE);
        emitPoly(top, K_CYCLE);
        const step = Math.max(1, Math.floor(top.length / 4));
        for (let k = 0; k < top.length - 1; k += step) emitPoly([top[k], bot[k]], K_CYCLE);
      }
      moveC(bottom, K_CYCLE);
      moveC(clr, K_RAPID);
    } else if ((num >= 20 && num <= 25) || (num >= 270 && num <= 276)) {
      // SL cykly – kontury z podprogramů
      const sl = cycles.sl ? cycParams(cycles.sl) : g;
      const d = sl(1, depth) || depth;
      const s = sl(5, surf);
      drawContours(s + d);
      moveC(clr, K_RAPID);
    } else {
      warn(cyc.bi, 'Cyklus ' + num + ' se zobrazuje jen jako poloha volání.', 'cyc-' + num);
      moveC(surf, K_CYCLE);
      moveC(clr, K_RAPID);
    }
    if (finalC > clr + 1e-9) moveC(finalC, K_RAPID);
  }

  function drawContours(level) {
    const list = cycles.contour;
    if (!list.length) { warn(curBlock, 'SL cyklus bez definice obrysu (CYCL DEF 14 / CONTOUR DEF).', 'sl-nocontour'); return; }
    const save = { ppos: ppos.slice(), wpos: wpos.slice(), known: known.slice(), lastTan, pole, lastSeg, curBlock, feed, comp };
    for (const name of list) {
      const bi = labels.get(String(name));
      if (bi === undefined) { warn(curBlock, 'Obrys LBL ' + name + ' nebyl nalezen.'); continue; }
      contourMode = { c: level, penUp: true };
      known[0] = known[1] = known[2] = true;
      ppos[plane[2]] = level; wpos = toWorld(ppos);
      execute(bi + 1, true);
      contourMode = null;
    }
    ppos = save.ppos; wpos = save.wpos; known.splice(0, 3, ...save.known);
    lastTan = save.lastTan; pole = save.pole; lastSeg = save.lastSeg; curBlock = save.curBlock; feed = save.feed; comp = save.comp;
    pending = null;
  }

  /** Přejezd mezi body rastru v bezpečné výšce. */
  function travelTo(a, b, cTravel) {
    const [ia, ib, ic] = plane;
    if (!known[ic]) { known[ic] = true; ppos[ic] = cTravel; wpos = toWorld(ppos); }
    if (ppos[ic] < cTravel - 1e-9) moveTo(lineP(ppos[ia], ppos[ib], cTravel), K_RAPID, allKnown());
    const draw = allKnown();
    known[ia] = known[ib] = true;
    moveTo(lineP(a, b, ppos[ic]), K_RAPID, draw);
  }

  function callCycle(bi, opt = {}) {
    const cyc = cycles.mach;
    if (!cyc) { warn(bi, 'Volání cyklu bez definice CYCL DEF.'); return; }
    if ((cyc.num >= 20 && cyc.num <= 25) || cyc.num >= 270) { runCycle(cyc, opt); return; }
    runCycle(cyc, opt);
  }

  function runPattern(pc, bi) {
    const cyc = cycles.mach;
    if (!cyc) { warn(bi, 'Cyklus ' + pc.num + ': chybí předchozí obráběcí cyklus.'); return; }
    const g = cycParams(pc);
    const surf = g(203, 0), setup = Math.abs(g(200, 2)), sec = Math.max(g(204, 0), setup);
    const travelC = surf + (g(301, 0) === 1 ? sec : setup);
    const points = [];
    if (pc.num === 220) {
      const ca = g(216, 0), cb = g(217, 0), r = g(244, 0) / 2;
      const n = Math.max(1, Math.round(g(241, 1)));
      const a0 = g(245, 0), a1 = g(246, 360);
      let st = g(247, 0);
      if (!st) st = Math.abs(Math.abs(a1 - a0) % 360) < 1e-9 ? 360 / n : (a1 - a0) / Math.max(1, n - 1);
      for (let k = 0; k < n; k++) { const ang = (a0 + k * st) * DEG; points.push([ca + r * Math.cos(ang), cb + r * Math.sin(ang)]); }
    } else {
      const sa = g(225, 0), sb = g(226, 0), dx = g(237, 0), dy = g(238, 0);
      const nx = Math.max(1, Math.round(g(242, 1))), ny = Math.max(1, Math.round(g(243, 1)));
      const rot = g(224, 0) * DEG, c = Math.cos(rot), s = Math.sin(rot);
      for (let j = 0; j < ny; j++) for (let k0 = 0; k0 < nx; k0++) {
        const k = j % 2 ? nx - 1 - k0 : k0;
        const x = k * dx, y = j * dy;
        points.push([sa + x * c - y * s, sb + x * s + y * c]);
      }
    }
    const extra = { 200: setup, 203: surf, 204: g(204, 0) };
    points.forEach(([a, b], k) => {
      travelTo(a, b, travelC);
      runCycle(cyc, { extra, retract: k === points.length - 1 ? 'clr2' : (g(301, 0) === 1 ? 'clr2' : 'setup') });
    });
  }

  function runPatternDef(bi, kindMove) {
    const pat = cycles.pattern;
    if (!pat.length) { warn(bi, 'CYCL CALL PAT bez PATTERN DEF.'); return; }
    const cyc = cycles.mach;
    if (!cyc) { warn(bi, 'CYCL CALL PAT bez definice cyklu.'); return; }
    const g = cycParams(cyc);
    const travelC = g(203, 0) + Math.max(g(204, 0), Math.abs(g(200, 2)));
    pat.forEach((p, k) => {
      travelTo(p[0], p[1], Math.max(travelC, p[2] + Math.abs(g(200, 2))));
      runCycle(cyc, { surface: p[2] + g(203, 0), retract: k === pat.length - 1 ? 'clr2' : 'clr2' });
    });
  }

  function parsePatternDef(code, bi) {
    const pat = [];
    const [ia, ib, ic] = plane;
    let last = ppos.slice();
    const re = /(POS|CIRC|ROW)\d+\s*\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(code))) {
      const w = parseWords(tokenize(m[2].replace(/\bD\s*(?=[+-]?\d)/, 'D').replace(/\b(NUM|START|END|ROT)\s+/g, '$1')), bi);
      const get = (re2, d) => { const mm = re2.exec(m[2]); return mm ? ev(mm[1]) : d; };
      if (m[1] === 'POS') {
        const p = last.slice();
        for (let a = 0; a < 3; a++) { if (w.abs[a] != null) p[a] = w.abs[a]; if (w.inc[a] != null) p[a] += w.inc[a]; }
        pat.push([p[ia], p[ib], w.abs[ic] != null ? w.abs[ic] : 0]);
        last = p;
      } else if (m[1] === 'CIRC') {
        const ca = w.abs[ia] ?? 0, cb = w.abs[ib] ?? 0, c = w.abs[ic] ?? 0;
        const d = get(/\bD\s*([+-]?[\d.]+)/, 0), st = get(/START\s*([+-]?[\d.]+)/, 0), n = Math.round(get(/NUM\s*([+-]?[\d.]+)/, 1));
        const en = get(/END\s*([+-]?[\d.]+)/, null);
        const step = en == null || Math.abs(en - st) % 360 < 1e-9 ? 360 / n : (en - st) / Math.max(1, n - 1);
        for (let k = 0; k < n; k++) { const a = (st + k * step) * DEG; pat.push([ca + d / 2 * Math.cos(a), cb + d / 2 * Math.sin(a), c]); }
      } else {
        const sa = w.abs[ia] ?? 0, sb = w.abs[ib] ?? 0, c = w.abs[ic] ?? 0;
        const d = get(/\bD\s*([+-]?[\d.]+)/, 0), n = Math.round(get(/NUM\s*([+-]?[\d.]+)/, 1)), rot = get(/ROT\s*([+-]?[\d.]+)/, 0) * DEG;
        for (let k = 0; k < n; k++) pat.push([sa + k * d * Math.cos(rot), sb + k * d * Math.sin(rot), c]);
      }
    }
    if (/FRAME|PAT\d|PATTERN DEF.*\bPAT/.test(code)) warn(bi, 'PATTERN DEF: podporovány jsou POS, CIRC a ROW.', 'patdef');
    return pat;
  }

  function cycDef(code, bi) {
    let m = /^CYCL DEF (\d+)\.(\d+)\s*(.*)$/.exec(code);
    if (m) {
      const num = +m[1], sub = +m[2], rest = m[3];
      if (sub === 0) {
        if (num === 8) tr._mirrorPending = true;
        return;
      }
      const toks = tokenize(rest);
      switch (num) {
        case 7: {
          if (/#/.test(rest)) { warn(bi, 'Posunutí nulového bodu z tabulky (#) nelze zobrazit.', 'dtab'); return; }
          const w = parseWords(toks, bi);
          for (let a = 0; a < 3; a++) { if (w.abs[a] != null) tr.shift[a] = w.abs[a]; if (w.inc[a] != null) tr.shift[a] += w.inc[a]; }
          transformChanged();
          return;
        }
        case 8: {
          const ax = toks.filter(t => /^[XYZ]$/.test(t));
          tr.mirror = [1, 1, 1];
          for (const t of ax) tr.mirror[AXIS_INDEX[t]] = -1;
          transformChanged();
          return;
        }
        case 10: {
          const mm = /(I?)ROT\s*([^\s]+)/.exec(rest);
          if (mm) { const v = ev(mm[2]); tr.rot = mm[1] ? tr.rot + v : v; transformChanged(); }
          return;
        }
        case 11: {
          const mm = /SCL\s*([^\s]+)/.exec(rest);
          if (mm) { const v = ev(mm[1]); tr.scale = [v, v, v]; transformChanged(); }
          return;
        }
        case 26: {
          const w = parseWords(toks, bi);
          for (let a = 0; a < 3; a++) if (w.abs[a] != null) tr.scale[a] = w.abs[a];
          transformChanged();
          return;
        }
        case 14: {
          cycles.contour = (rest.match(/\d+/g) || []).map(String);
          return;
        }
        case 9: case 13: case 32: return;
        case 19: warn(bi, 'Cyklus 19 (naklopení roviny) není u 3osého zobrazení podporován.', 'c19'); return;
        default: warn(bi, 'Starý cyklus ' + num + ' se nezobrazuje.', 'old-' + num); return;
      }
    }
    m = /^CYCL DEF (\d+)\b/.exec(code);
    if (!m) return;
    const num = +m[1];
    const p = {};
    const re = /\bQ(\d+)\s*=\s*([^\s]+)/g;
    let mm;
    while ((mm = re.exec(code))) {
      try { const v = ev(mm[2]); p[+mm[1]] = v; Q.set('Q' + mm[1], v); } catch (e) { warn(bi, 'Q' + mm[1] + ': ' + e.message); }
    }
    const cyc = { num, p, bi };
    if (num === 220 || num === 221) { runPattern(cyc, bi); return; }
    if (num === 20) { cycles.sl = cyc; return; }
    if ([9, 13, 32, 247, 248, 7, 8, 10, 11, 26].includes(num)) return;
    cycles.mach = cyc;
  }

  function cycCall(code, bi) {
    const rest = code.replace(/^CYCL CALL\s*/, '');
    const w = parseWords(tokenize(rest.replace(/^(PAT|POS)\s*/, '')), bi);
    applyFeed(w);
    if (/^PAT/.test(rest)) { runPatternDef(bi); return w; }
    if (/^POS/.test(rest)) {
      const [ia, ib, ic] = plane;
      const np = target(w);
      const surface = w.abs[ic] != null ? w.abs[ic] : (w.inc[ic] != null ? np[ic] : null);
      const cyc = cycles.mach;
      const clr = cyc ? cycParams(cyc)(203, 0) + Math.max(cycParams(cyc)(204, 0), Math.abs(cycParams(cyc)(200, 2))) : ppos[ic];
      travelTo(np[ia], np[ib], Math.max(ppos[ic], (surface ?? 0) + (cyc ? Math.abs(cycParams(cyc)(200, 2)) : 0), clr));
      callCycle(bi, { surface });
      return w;
    }
    callCycle(bi);
    return w;
  }

  // ------------------------------------------------ hlavní smyčka
  function execute(startPc, subMode) {
    const frames = [];
    const repCount = new Map();
    let pc = startPc;
    while (pc < blocks.length && !stopped) {
      if (++steps > maxSteps) { warn(pc, 'Překročen limit kroků (nekonečná smyčka?). Zobrazení bylo zastaveno.'); stopped = true; break; }
      if (overflow) { stopped = true; break; }
      const b = blocks[pc];
      const code = b.code;
      let next = pc + 1;
      curBlock = pc;
      if (!code || code[0] === '*' || (b.skip && opts.skipHidden)) { pc = next; continue; }
      const toks = tokenize(code);
      const head = toks[0];
      let w = null;
      let mWords = null;

      try {
        if (head === 'L' || head === 'LP' || head === 'C' || head === 'CR' || head === 'CT' || head === 'CP' || head === 'CC') {
          w = parseWords(toks.slice(1), pc);
          motion(head, w, pc);
          mWords = w;
        } else if (head === 'RND' || head === 'CHF') {
          w = parseWords(toks.slice(1), pc);
          let v = w.r;
          if (head === 'CHF') { const t = toks.find((x, i) => i > 0 && /^[+-]?[\d.]|^Q/.test(x)); v = t ? ev(t) : 0; }
          if (v != null && v > 0 && !contourMode?.penUp) pending = { type: head, v, bi: pc };
          if (w.f != null) { /* posuv pro zaoblení */ }
        } else if (head === 'APPR' || head === 'DEP') {
          w = parseWords(toks.slice(2), pc);
          apprDep(head, toks[1] || '', w, pc);
          mWords = w;
        } else if (/^F(L|LT|C|CT|POL|SELECT|LCT)$/.test(head)) {
          w = parseWords(toks.slice(1), pc);
          fk(head, w, pc);
          mWords = w;
        } else if (head === 'LBL') {
          if (/^LBL\s*"?0"?$/.test(code)) {
            if (frames.length) {
              const f = frames[frames.length - 1];
              if (f.remain > 0) { f.remain--; next = f.target + 1; }
              else { frames.pop(); next = f.ret; }
            } else if (subMode) return 'ret';
          }
        } else if (/^CALL LBL/.test(code)) {
          const m = /^CALL LBL\s*"?([^"\s]+)"?(?:\s+REP\s*(\d+))?/.exec(code);
          const target = m ? labels.get(m[1]) : undefined;
          if (target === undefined) warn(pc, 'Návěští LBL ' + (m ? m[1] : '?') + ' nenalezeno.');
          else {
            const rep = m[2] != null ? +m[2] : null;
            if (rep != null && target < pc) {
              let remain = repCount.has(pc) ? repCount.get(pc) : rep;
              if (remain > 0) { repCount.set(pc, remain - 1); next = target + 1; } else repCount.delete(pc);
            } else {
              if (frames.length > 60) { warn(pc, 'Příliš hluboké vnoření podprogramů.'); stopped = true; break; }
              frames.push({ ret: pc + 1, target, remain: rep || 0 });
              next = target + 1;
            }
          }
        } else if (/^CALL PGM/.test(code)) {
          warn(pc, 'Volání externího programu (CALL PGM) se nezobrazuje.', 'callpgm-' + code);
        } else if (/^FN\s*\d+/.test(code)) {
          const r = fn(code, pc);
          if (r != null) next = r;
        } else if (/^Q[LR]?\d+\s*=/.test(code)) {
          const m = /^(Q[LR]?\d+)\s*=\s*(.*)$/.exec(code);
          Q.set(m[1], evalExpr(m[2], qget));
        } else if (/^IF\s/.test(code)) {
          const r = ifJump(code, pc);
          if (r != null) next = r;
        } else if (/^TOOL CALL/.test(code)) {
          toolCall(code, pc);
        } else if (/^TOOL DEF/.test(code)) {
          /* předvolba nástroje */
        } else if (/^BLK FORM/.test(code)) {
          blkForm(code, pc);
        } else if (/^CYCL DEF/.test(code)) {
          cycDef(code, pc);
        } else if (/^CYCL CALL/.test(code)) {
          mWords = cycCall(code, pc);
        } else if (/^PATTERN DEF/.test(code)) {
          cycles.pattern = parsePatternDef(code, pc);
        } else if (/^CONTOUR DEF/.test(code)) {
          cycles.contour = (code.match(/LBL\s*"?(\w+)"?/g) || []).map(s => s.replace(/LBL\s*"?/, '').replace(/"/g, ''));
        } else if (/^BEGIN PGM/.test(code)) {
          const m = /^BEGIN PGM\s+(\S+)\s*(MM|INCH)?/.exec(code);
          if (m) { pgmName = b.src.split(/\s+/)[2] || m[1]; if (m[2]) units = m[2]; }
        } else if (/^END PGM/.test(code)) {
          if (!subMode && !frames.length) return 'end';
        } else if (/^TRANS DATUM/.test(code)) {
          if (/RESET/.test(code)) tr.shift = [0, 0, 0];
          else if (/TABLE/.test(code)) warn(pc, 'TRANS DATUM TABLE nelze zobrazit.', 'tdt');
          else {
            const ww = parseWords(tokenize(code.replace(/^TRANS DATUM\s*(AXIS)?/, '')), pc);
            for (let a = 0; a < 3; a++) { if (ww.abs[a] != null) tr.shift[a] = ww.abs[a]; if (ww.inc[a] != null) tr.shift[a] += ww.inc[a]; }
          }
          transformChanged();
        } else if (/^PLANE/.test(code)) {
          if (!/^PLANE RESET/.test(code)) warn(pc, 'Funkce PLANE (naklopení) není u 3osého zobrazení podporována.', 'plane');
        } else if (/^(STOP|M\d+)/.test(code)) {
          mWords = parseWords(toks, pc);
        } else if (/^SEL (PATTERN|CONTOUR|PGM|TABLE)/.test(code)) {
          warn(pc, code.split(' ').slice(0, 2).join(' ') + ' (externí soubor) se nezobrazuje.', 'sel-' + toks[1]);
        } else if (!SILENT.test(code)) {
          warn(pc, 'Neznámý blok „' + head + '“ – přeskočen.', 'unk-' + head);
        }
      } catch (e) {
        warn(pc, 'Chyba: ' + e.message);
      }

      const M = mWords ? mWords.M : [];
      if (M.includes(99)) { m89 = false; callCycle(pc); }
      else if (M.includes(89)) { m89 = true; callCycle(pc); }
      else if (m89 && head === 'L' && w && (w.abs.some(v => v != null) || w.inc.some(v => v != null))) callCycle(pc);
      if ((M.includes(2) || M.includes(30)) && !subMode && !frames.length) return 'end';
      pc = next;
    }
    return 'eof';
  }

  function motion(head, w, bi) {
    applyFeed(w);
    const kind = w.fmax ? K_RAPID : K_LINE;
    const [ia, ib, ic] = plane;
    if (head === 'CC') {
      const np = target(w);
      pole = [np[ia], np[ib]];
      return;
    }
    if (head === 'L') {
      if (w.M.includes(91) || w.M.includes(92)) {
        const draw = allKnown();
        if (w.abs[ic] != null || w.inc[ic] != null) {
          const nw = wpos.slice(); nw[ic] = safeC();
          known[ic] = true;
          if (draw) moveWorld(nw, K_RAPID); else { wpos = nw; ppos = toProg(nw); }
        }
        return;
      }
      const draw = allKnown();
      markKnown(w);
      moveTo(target(w), kind, draw);
      if (w.M.includes(140)) {
        const nw = wpos.slice();
        nw[ic] = w.mb != null && !w.mbmax ? nw[ic] + w.mb : Math.max(nw[ic], safeC());
        moveWorld(nw, K_RAPID);
      }
      return;
    }
    if (head === 'LP') {
      if (!pole) { warn(bi, 'LP bez pólu CC.', 'lp-nopole'); pole = [0, 0]; }
      const pr0 = Math.hypot(ppos[ia] - pole[0], ppos[ib] - pole[1]);
      const pa0 = Math.atan2(ppos[ib] - pole[1], ppos[ia] - pole[0]) / DEG;
      const pr = w.pr != null ? w.pr : pr0 + (w.ipr || 0);
      const pa = w.pa != null ? w.pa : pa0 + (w.ipa || 0);
      const np = ppos.slice();
      np[ia] = pole[0] + pr * Math.cos(pa * DEG);
      np[ib] = pole[1] + pr * Math.sin(pa * DEG);
      if (w.abs[ic] != null) np[ic] = w.abs[ic];
      if (w.inc[ic] != null) np[ic] += w.inc[ic];
      const draw = allKnown();
      known[ia] = known[ib] = true;
      moveTo(np, kind, draw);
      return;
    }
    // kruhové pohyby
    const np = target(w);
    const draw = allKnown();
    markKnown(w);
    if (w.dr) lastDir = w.dr;
    const ccw = (w.dr || lastDir) > 0;
    if (head === 'C') {
      if (!pole) { warn(bi, 'Kruh C bez středu CC.'); moveTo(np, kind, draw); return; }
      const sw = sweepTo(pole[0], pole[1], np, ccw);
      const { r0, r1 } = arcTo(pole[0], pole[1], sw, np, kind, draw);
      if (Math.abs(r0 - r1) > 0.01 && !contourMode) warn(bi, 'Rozdíl poloměrů oblouku ' + Math.abs(r0 - r1).toFixed(3) + ' (start R' + r0.toFixed(3) + ', konec R' + r1.toFixed(3) + ').');
      return;
    }
    if (head === 'CR') {
      const R = w.r;
      if (R == null) { warn(bi, 'CR bez poloměru R.'); moveTo(np, kind, draw); return; }
      const sa = ppos[ia], sb = ppos[ib], ea = np[ia], eb = np[ib];
      const dx = ea - sa, dy = eb - sb;
      const d = Math.hypot(dx, dy);
      if (d < 1e-9) { warn(bi, 'CR: koncový bod je shodný se startem.'); return; }
      const r = Math.abs(R);
      let h2 = r * r - d * d / 4;
      if (h2 < 0) { if (h2 < -1e-4 * Math.max(1, r * r)) warn(bi, 'CR: poloměr R' + r + ' je menší než polovina tětivy (' + (d / 2).toFixed(3) + ').'); h2 = 0; }
      const h = Math.sqrt(h2);
      const ux = -dy / d, uy = dx / d;
      const sgn = (R > 0) === ccw ? 1 : -1;
      const ca = (sa + ea) / 2 + sgn * h * ux, cb = (sb + eb) / 2 + sgn * h * uy;
      pole = pole; // CR nemění CC
      arcTo(ca, cb, sweepTo(ca, cb, np, ccw), np, kind, draw);
      return;
    }
    if (head === 'CT') {
      if (!lastTan) { warn(bi, 'CT bez předchozího prvku – zobrazeno jako přímka.'); moveTo(np, kind, draw); return; }
      const ex = np[ia] - ppos[ia], ey = np[ib] - ppos[ib];
      const nx = -lastTan[1], ny = lastTan[0];
      const den = 2 * (nx * ex + ny * ey);
      if (Math.abs(den) < 1e-9) { moveTo(np, kind, draw); return; }
      const k = (ex * ex + ey * ey) / den;
      const ca = ppos[ia] + nx * k, cb = ppos[ib] + ny * k;
      arcTo(ca, cb, sweepTo(ca, cb, np, k > 0), np, kind, draw);
      return;
    }
    if (head === 'CP') {
      if (!pole) { warn(bi, 'CP bez pólu CC.'); return; }
      const a0 = Math.atan2(ppos[ib] - pole[1], ppos[ia] - pole[0]);
      const r = Math.hypot(ppos[ia] - pole[0], ppos[ib] - pole[1]);
      let sw;
      if (w.ipa != null) {
        sw = w.ipa * DEG;
        if (w.dr && Math.sign(sw) !== w.dr) sw = Math.abs(sw) * w.dr;
      } else {
        const pa = (w.pa ?? 0) * DEG;
        const e = ppos.slice(); e[ia] = pole[0] + r * Math.cos(pa); e[ib] = pole[1] + r * Math.sin(pa);
        sw = sweepTo(pole[0], pole[1], e, ccw);
      }
      const e = ppos.slice();
      e[ia] = pole[0] + r * Math.cos(a0 + sw); e[ib] = pole[1] + r * Math.sin(a0 + sw);
      if (w.abs[ic] != null) e[ic] = w.abs[ic];
      if (w.inc[ic] != null) e[ic] = ppos[ic] + w.inc[ic];
      arcTo(pole[0], pole[1], sw, e, kind, draw);
    }
  }

  function apprDep(head, type, w, bi) {
    applyFeed(w);
    const kind = w.fmax ? K_RAPID : K_LINE;
    const [ia, ib] = plane;
    const draw = allKnown();
    const hasXY = w.abs[ia] != null || w.abs[ib] != null || w.inc[ia] != null || w.inc[ib] != null;
    if (head === 'APPR' || hasXY) {
      markKnown(w);
      moveTo(target(w), kind, draw);
      if (head === 'APPR') warn(bi, 'APPR je zobrazeno zjednodušeně (přímka do startovního bodu).', 'appr');
      return;
    }
    if (!lastTan) return;
    const side = comp === 'RR' ? -1 : 1;
    const nL = [-lastTan[1] * side, lastTan[0] * side];
    if (type === 'LT' || type === 'LN') {
      const L = Math.abs(w.len ?? 0);
      const d = type === 'LT' ? lastTan : nL;
      const np = ppos.slice(); np[ia] += d[0] * L; np[ib] += d[1] * L;
      if (w.abs[plane[2]] != null) np[plane[2]] = w.abs[plane[2]];
      moveTo(np, kind, draw);
    } else if (type === 'CT') {
      const R = Math.abs(w.r ?? 0), cca = (w.cca ?? 90) * DEG;
      if (R < 1e-9) return;
      const ca = ppos[ia] + nL[0] * R, cb = ppos[ib] + nL[1] * R;
      const sw = cca * side;
      const a0 = Math.atan2(ppos[ib] - cb, ppos[ia] - ca);
      const e = ppos.slice(); e[ia] = ca + R * Math.cos(a0 + sw); e[ib] = cb + R * Math.sin(a0 + sw);
      arcTo(ca, cb, sw, e, kind, draw);
    }
    comp = 'R0';
  }

  function fk(head, w, bi) {
    applyFeed(w);
    const kind = w.fmax ? K_RAPID : K_LINE;
    const [ia, ib] = plane;
    if (head === 'FPOL') { const np = target(w); pole = [np[ia], np[ib]]; return; }
    const hasEnd = (w.abs[ia] != null || w.inc[ia] != null) && (w.abs[ib] != null || w.inc[ib] != null);
    if ((head === 'FL' || head === 'FLT') && hasEnd) { const draw = allKnown(); markKnown(w); moveTo(target(w), kind, draw); return; }
    if ((head === 'FC' || head === 'FCT') && hasEnd && w.cc && w.cc[ia] != null && w.cc[ib] != null) {
      const np = target(w); const draw = allKnown(); markKnown(w);
      if (w.dr) lastDir = w.dr;
      arcTo(w.cc[ia], w.cc[ib], sweepTo(w.cc[ia], w.cc[ib], np, (w.dr || lastDir) > 0), np, kind, draw);
      return;
    }
    warn(bi, 'Volné programování obrysu (FK) je podporováno jen při úplně zadaných bodech.', 'fk');
  }

  function fn(code, bi) {
    const m = /^FN\s*(\d+)\s*:?\s*(.*)$/.exec(code);
    if (!m) return null;
    const n = +m[1], body = m[2];
    if (n <= 8 || n === 13) {
      const mm = /^(Q[LR]?\d+)\s*=\s*(.*)$/.exec(body);
      if (mm) Q.set(mm[1], evalExpr(mm[2], qget));
      return null;
    }
    if (n >= 9 && n <= 12) return ifJump(body, bi);
    if (n === 14) { warn(bi, 'FN 14: chybové hlášení programu.'); return null; }
    if (n === 18) {
      const mm = /(Q[LR]?\d+)\s*=/.exec(body);
      if (mm) Q.set(mm[1], 0);
      warn(bi, 'FN 18 SYSREAD – systémová data nejsou k dispozici, použita 0.', 'fn18');
      return null;
    }
    return null;
  }

  function ifJump(body, bi) {
    const m = /IF\s+(.+?)\s+(EQU|EQ|NE|GT|LT)\s+(.+?)\s+GOTO\s+(?:LBL\s*)?"?([^"\s]+)"?/.exec(body);
    if (!m) { warn(bi, 'Nerozpoznaná podmínka.'); return null; }
    const a = evalExpr(m[1], qget), b = evalExpr(m[3], qget);
    const eps = 1e-9;
    const ok = m[2] === 'EQU' || m[2] === 'EQ' ? Math.abs(a - b) < eps : m[2] === 'NE' ? Math.abs(a - b) >= eps : m[2] === 'GT' ? a > b : a < b;
    if (!ok) return null;
    const t = labels.get(m[4]);
    if (t === undefined) { warn(bi, 'Návěští LBL ' + m[4] + ' nenalezeno.'); return null; }
    return t + 1;
  }

  function toolCall(code, bi) {
    const rest = tokenize(code.replace(/^TOOL CALL\s*/, ''));
    let id = null, name = null, ax = null;
    const w = parseWords(rest.filter(t => !/^[XYZ]$/.test(t) && !/^"/.test(t) && !/^D[LR]/.test(t)), bi);
    for (const t of rest) {
      if (/^"/.test(t)) name = t.replace(/"/g, '');
      else if (/^\d+(\.\d+)?$/.test(t) && id == null && name == null && ax == null) id = t;
      else if (/^Q[LR]?\d+$/.test(t) && id == null) id = String(qget(t));
      else if (/^[XYZ]$/.test(t)) ax = t;
    }
    if (ax && ax !== axis) { axis = ax; plane = PLANES[ax]; transformChanged(); }
    if (w.f != null) fAuto = w.f;
    if (id != null || name != null) {
      const label = name != null ? name : id;
      tools.push({ id: label, s: w.s ?? null, f: w.f ?? null, axis, block: bi, line: blocks[bi].start });
      curTool = tools.length - 1;
    } else if (curTool >= 0 && w.s != null) {
      tools[curTool].s = tools[curTool].s ?? w.s;
    }
  }

  function blkForm(code, bi) {
    let m = /^BLK FORM 0\.1\s+([XYZ])\s*(.*)$/.exec(code);
    if (m) {
      const w = parseWords(tokenize(m[2]), bi);
      const min = [0, 0, 0];
      for (let a = 0; a < 3; a++) if (w.abs[a] != null) min[a] = w.abs[a];
      stock = { type: 'box', axis: m[1], min, max: min.slice(), block: bi };
      return;
    }
    m = /^BLK FORM 0\.2\s*(.*)$/.exec(code);
    if (m && stock && stock.type === 'box') {
      const w = parseWords(tokenize(m[1]), bi);
      for (let a = 0; a < 3; a++) {
        if (w.abs[a] != null) stock.max[a] = w.abs[a];
        if (w.inc[a] != null) stock.max[a] = stock.min[a] + w.inc[a];
      }
      for (let a = 0; a < 3; a++) if (stock.min[a] > stock.max[a]) { const t = stock.min[a]; stock.min[a] = stock.max[a]; stock.max[a] = t; }
      return;
    }
    m = /^BLK FORM CYLINDER\s+([XYZ])\s*(.*)$/.exec(code);
    if (m) {
      const R = /\bR\s*([+-]?[\d.]+)/.exec(m[2]), L = /\bL\s*([+-]?[\d.]+)/.exec(m[2]);
      const D = /DIST\s*([+-]?[\d.]+)/.exec(m[2]), RI = /RI\s*([+-]?[\d.]+)/.exec(m[2]);
      const r = R ? Math.abs(+R[1]) : 0, l = L ? Math.abs(+L[1]) : 0, dist = D ? +D[1] : 0;
      const pl = PLANES[m[1]];
      const min = [0, 0, 0], max = [0, 0, 0];
      min[pl[0]] = -r; max[pl[0]] = r; min[pl[1]] = -r; max[pl[1]] = r; min[pl[2]] = dist - l; max[pl[2]] = dist;
      stock = { type: 'cyl', axis: m[1], r, ri: RI ? Math.abs(+RI[1]) : 0, min, max, block: bi };
    }
  }

  // ------------------------------------------------ běh
  execute(0, false);

  // ------------------------------------------------ výsledky
  const P = Float32Array.from(pts);
  const nSeg = segStart.length;
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = 0; i < P.length; i += 3) {
    for (let a = 0; a < 3; a++) { const v = P[i + a]; if (v < bounds.min[a]) bounds.min[a] = v; if (v > bounds.max[a]) bounds.max[a] = v; }
  }
  const pathBounds = { min: bounds.min.slice(), max: bounds.max.slice() };
  if (stock) for (let a = 0; a < 3; a++) { bounds.min[a] = Math.min(bounds.min[a], stock.min[a]); bounds.max[a] = Math.max(bounds.max[a], stock.max[a]); }
  if (!isFinite(bounds.min[0])) { bounds.min = [-50, -50, -50]; bounds.max = [50, 50, 50]; }

  const stats = { rapidLen: 0, feedLen: 0, feedTime: 0, rapidTime: 0, segments: nSeg, points: P.length / 3, steps };
  const segLength = new Float32Array(nSeg);
  for (let s = 0; s < nSeg; s++) {
    let L = 0;
    const st = segStart[s] * 3, n = segLen[s];
    for (let j = 1; j < n; j++) {
      const i0 = st + (j - 1) * 3, i1 = st + j * 3;
      L += Math.hypot(P[i1] - P[i0], P[i1 + 1] - P[i0 + 1], P[i1 + 2] - P[i0 + 2]);
    }
    segLength[s] = L;
    if (segKind[s] === K_RAPID) { stats.rapidLen += L; stats.rapidTime += L / rapidRate; }
    else { stats.feedLen += L; if (segFeed[s] > 0) stats.feedTime += L / segFeed[s]; }
  }
  // délky drah podle nástroje
  for (const t of tools) { t.len = 0; t.time = 0; }
  for (let s = 0; s < nSeg; s++) {
    const t = tools[segTool[s]];
    if (!t) continue;
    t.len += segLength[s];
    if (segKind[s] === K_RAPID) t.time += segLength[s] / rapidRate; else if (segFeed[s] > 0) t.time += segLength[s] / segFeed[s];
  }

  return {
    lineCount: lines.length,
    blockStart: Int32Array.from(blocks.map(b => b.start)),
    blockEnd: Int32Array.from(blocks.map(b => b.end)),
    blockNum: Int32Array.from(blocks.map(b => (b.num == null ? -1 : b.num))),
    lineToBlock,
    pts: P,
    segStart: Uint32Array.from(segStart),
    segLen: Uint32Array.from(segLen),
    segKind: Uint8Array.from(segKind),
    segBlock: Int32Array.from(segBlock),
    segTool: Int16Array.from(segTool),
    segFeed: Float32Array.from(segFeed),
    segArc: Float32Array.from(segArc),
    segLength,
    tools, stock, warnings, bounds, pathBounds, stats, units, pgmName,
    ms: Date.now() - tStart,
  };
}

/** Přečíslování bloků (řádky začínající číslem bloku). */
export function renumber(text, start = 0) {
  let n = start;
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  return text.split(/\r\n|\n|\r/).map(line => {
    const m = /^(\s*)(\d+)(?=\s|$)/.exec(line);
    return m ? m[1] + String(n++) + line.slice(m[0].length) : line;
  }).join(eol);
}
