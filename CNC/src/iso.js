// CNC Edit – převod Heidenhain Klartext → ISO (G-kód, styl Fanuc). Základní konverze pro 3 osy.
import { splitBlocks } from './parser.js';

const DEG = Math.PI / 180;
const f3 = v => { const r = Math.round(v * 1000) / 1000; return (Object.is(r, -0) ? 0 : r).toFixed(3).replace(/\.?0+$/, '') || '0'; };

export function toISO(text, { step = 10, start = 10, progNo = 1000 } = {}) {
  const { blocks } = splitBlocks(text);
  const out = [];
  const warnings = [];
  let n = start;
  const emit = s => { out.push('N' + n + ' ' + s); n += step; };
  const comment = s => out.push('(' + s.replace(/[()]/g, '').replace(/\s+/g, ' ').trim() + ')');
  const pos = { X: 0, Y: 0, Z: 0 };
  let cc = null, tan = null, gmode = null, comp = 'G40', unit = 'G21', feed = null, toolDone = false, lastS = null;
  const warn = (b, msg) => { if (warnings.length < 300) warnings.push({ line: b.start, msg }); };

  const num = s => { const m = /^([+-]?)(\d*\.?\d+)$/.exec(s); return m ? (m[1] === '-' ? -1 : 1) * parseFloat(m[2]) : NaN; };
  function words(code) {
    const w = { abs: {}, inc: {}, M: [], other: [] };
    for (const t of code.split(/\s+/).slice(1)) {
      let m;
      if ((m = /^(I?)([XYZ])(.+)$/i.exec(t)) && !isNaN(num(m[3]))) { (m[1] ? w.inc : w.abs)[m[2].toUpperCase()] = num(m[3]); continue; }
      if ((m = /^(I?)(PA|PR)(.+)$/i.exec(t)) && !isNaN(num(m[3]))) { w[(m[1] ? 'i' : '') + m[2].toLowerCase()] = num(m[3]); continue; }
      if ((m = /^DR([+-])$/i.exec(t))) { w.dr = m[1] === '+' ? 1 : -1; continue; }
      if ((m = /^R([0LR])$/i.exec(t))) { w.comp = 'R' + m[1].toUpperCase(); continue; }
      if ((m = /^R(.+)$/i.exec(t)) && !isNaN(num(m[1]))) { w.r = num(m[1]); continue; }
      if (/^FMAX$/i.test(t)) { w.fmax = true; continue; }
      if (/^FAUTO$/i.test(t)) continue;
      if ((m = /^F([UZ]?)(.+)$/i.exec(t)) && !isNaN(num(m[2]))) { w.f = num(m[2]); w.fm = m[1]; continue; }
      if ((m = /^M(\d+)$/i.exec(t))) { w.M.push(+m[1]); continue; }
      if ((m = /^S(.+)$/i.exec(t)) && !isNaN(num(m[1]))) { w.s = num(m[1]); continue; }
      w.other.push(t);
    }
    return w;
  }
  const target = w => {
    const p = { ...pos };
    for (const a of ['X', 'Y', 'Z']) { if (w.abs[a] != null) p[a] = w.abs[a]; if (w.inc[a] != null) p[a] += w.inc[a]; }
    return p;
  };
  const xyz = (p, w, all) => ['X', 'Y', 'Z'].filter(a => all || w.abs[a] != null || w.inc[a] != null).map(a => a + f3(p[a])).join(' ');
  const mstr = w => w.M.filter(m => ![91, 92, 99, 89].includes(m)).map(m => 'M' + m).join(' ');
  const compG = w => { if (!w.comp) return ''; const g = w.comp === 'RL' ? 'G41' : w.comp === 'RR' ? 'G42' : 'G40'; if (g === comp) return ''; comp = g; return g; };
  const feedStr = w => { if (w.f == null || w.fmax) return ''; if (w.fm) { warn(curB, 'F' + w.fm + ' převeden jako F (zkontrolujte G95).'); } if (w.f === feed) return ''; feed = w.f; return 'F' + f3(w.f); };
  const setTan = (a, b) => { const dx = b.X - a.X, dy = b.Y - a.Y, l = Math.hypot(dx, dy); if (l > 1e-9) tan = [dx / l, dy / l]; };
  function arc(w, p, center, ccw) {
    const g = ccw ? 'G3' : 'G2';
    const I = center[0] - pos.X, J = center[1] - pos.Y;
    const parts = [g, 'X' + f3(p.X), 'Y' + f3(p.Y)];
    if (Math.abs(p.Z - pos.Z) > 1e-9) parts.push('Z' + f3(p.Z));
    parts.push('I' + f3(I), 'J' + f3(J));
    const ae = Math.atan2(p.Y - center[1], p.X - center[0]);
    tan = ccw ? [-Math.sin(ae), Math.cos(ae)] : [Math.sin(ae), -Math.cos(ae)];
    gmode = g;
    return parts;
  }
  let curB = null;

  out.push('%');
  for (const b of blocks) {
    curB = b;
    const code = b.code.replace(/^\/\s*/, '');
    const src = b.src;
    if (!code) continue;
    if (code[0] === '*') { comment(src.replace(/^\*\s*-?\s*/, '')); continue; }
    const head = code.split(' ')[0];
    let m;
    if ((m = /^BEGIN PGM\s+(\S+)\s*(MM|INCH)?/.exec(code))) {
      unit = m[2] === 'INCH' ? 'G20' : 'G21';
      out.push('O' + progNo + ' (' + (src.split(/\s+/)[2] || m[1]) + ')');
      emit(unit + ' G17 G90 G40 G80');
      continue;
    }
    if (/^END PGM/.test(code)) { continue; }
    if (/^BLK FORM/.test(code)) { comment(src); continue; }
    if (/^TOOL CALL/.test(code)) {
      const t = (/TOOL CALL\s+("[^"]*"|\d+)/.exec(code) || [])[1];
      const w = words(code.replace(/^TOOL CALL\s+("[^"]*"|\d+)?\s*[XYZ]?/, 'TC'));
      if (/TOOL CALL\s+\S+\s+[XY]\b/.test(code)) warn(b, 'Osa nástroje X/Y – převod počítá s G17 (osa Z).');
      if (t) { emit('T' + t.replace(/"/g, '') + ' M6'); toolDone = true; }
      if (w.s != null) { emit('S' + f3(w.s)); lastS = w.s; }
      if (w.f != null) feed = null;
      continue;
    }
    if (/^TOOL DEF/.test(code)) { comment(src); continue; }
    if (head === 'CC') {
      const w = words(code);
      const p = target(w);
      cc = [p.X, p.Y];
      continue;
    }
    if (head === 'L' || head === 'LP') {
      const w = words(code);
      let p;
      if (head === 'LP') {
        if (!cc) { warn(b, 'LP bez pólu CC.'); cc = [0, 0]; }
        const pr0 = Math.hypot(pos.X - cc[0], pos.Y - cc[1]), pa0 = Math.atan2(pos.Y - cc[1], pos.X - cc[0]) / DEG;
        const pr = w.pr != null ? w.pr : pr0 + (w.ipr || 0), pa = w.pa != null ? w.pa : pa0 + (w.ipa || 0);
        p = { ...pos, X: cc[0] + pr * Math.cos(pa * DEG), Y: cc[1] + pr * Math.sin(pa * DEG) };
        if (w.abs.Z != null) p.Z = w.abs.Z; if (w.inc.Z != null) p.Z += w.inc.Z;
        w.abs.X = p.X; w.abs.Y = p.Y;
      } else p = target(w);
      const M = w.M;
      if (M.includes(91) || M.includes(92)) { emit('G53 G0 ' + xyz(p, w) + (mstr(w) ? ' ' + mstr(w) : '')); warn(b, 'M91/M92 převedeno na G53 (strojní souřadnice).'); pos.Z = p.Z; continue; }
      const parts = [];
      const g = w.fmax ? 'G0' : 'G1';
      const c = compG(w);
      if (c) parts.push(c);
      if (g !== gmode) { parts.push(g); gmode = g; }
      const coords = xyz(p, w, false);
      if (coords) parts.push(coords);
      const fs = feedStr(w); if (fs) parts.push(fs);
      const ms = mstr(w); if (ms) parts.push(ms);
      if (M.includes(99)) warn(b, 'M99 (volání cyklu) nepřeveden – doplňte cyklus ručně.');
      if (parts.length) emit(parts.join(' '));
      if (coords) setTan(pos, p);
      Object.assign(pos, p);
      continue;
    }
    if (head === 'C' || head === 'CR' || head === 'CT' || head === 'CP') {
      const w = words(code);
      let p = target(w), center, ccw = (w.dr || -1) > 0;
      const parts = [];
      const c = compG(w); if (c) parts.push(c);
      if (head === 'C') {
        if (!cc) { warn(b, 'C bez středu CC.'); cc = [pos.X, pos.Y]; }
        center = cc;
        parts.push(...arc(w, p, center, ccw));
      } else if (head === 'CP') {
        if (!cc) { warn(b, 'CP bez pólu CC.'); cc = [0, 0]; }
        const r = Math.hypot(pos.X - cc[0], pos.Y - cc[1]);
        const a0 = Math.atan2(pos.Y - cc[1], pos.X - cc[0]);
        let sw = w.ipa != null ? w.ipa * DEG : ((w.pa || 0) * DEG - a0);
        if (w.ipa == null) { if (ccw) while (sw <= 1e-9) sw += 2 * Math.PI; else while (sw >= -1e-9) sw -= 2 * Math.PI; }
        if (Math.abs(sw) > 2 * Math.PI + 1e-6) warn(b, 'CP se šroubovicí přes více otáček – převeden jen jeden oblouk.');
        p = { ...pos, X: cc[0] + r * Math.cos(a0 + sw), Y: cc[1] + r * Math.sin(a0 + sw) };
        if (w.abs.Z != null) p.Z = w.abs.Z; if (w.inc.Z != null) p.Z += w.inc.Z;
        parts.push(...arc(w, p, cc, sw > 0));
      } else if (head === 'CR') {
        const g = ccw ? 'G3' : 'G2';
        parts.push(g, 'X' + f3(p.X), 'Y' + f3(p.Y));
        if (Math.abs(p.Z - pos.Z) > 1e-9) parts.push('Z' + f3(p.Z));
        parts.push('R' + f3(w.r ?? 0));
        gmode = g;
        // tečna na konci
        const d = Math.hypot(p.X - pos.X, p.Y - pos.Y), r = Math.abs(w.r || 0);
        if (d > 1e-9 && r > 1e-9) {
          const h = Math.sqrt(Math.max(0, r * r - d * d / 4)), ux = -(p.Y - pos.Y) / d, uy = (p.X - pos.X) / d;
          const sg = ((w.r || 0) > 0) === ccw ? 1 : -1;
          const cx = (pos.X + p.X) / 2 + sg * h * ux, cy = (pos.Y + p.Y) / 2 + sg * h * uy;
          const ae = Math.atan2(p.Y - cy, p.X - cx);
          tan = ccw ? [-Math.sin(ae), Math.cos(ae)] : [Math.sin(ae), -Math.cos(ae)];
        }
      } else {
        if (!tan) { warn(b, 'CT bez předchozího prvku – převedeno jako G1.'); parts.push('G1', xyz(p, w, false)); gmode = 'G1'; }
        else {
          const ex = p.X - pos.X, ey = p.Y - pos.Y, nx = -tan[1], ny = tan[0];
          const den = 2 * (nx * ex + ny * ey);
          if (Math.abs(den) < 1e-9) { parts.push('G1', xyz(p, w, false)); gmode = 'G1'; }
          else { const k = (ex * ex + ey * ey) / den; parts.push(...arc(w, p, [pos.X + nx * k, pos.Y + ny * k], k > 0)); }
        }
      }
      const fs = feedStr(w); if (fs) parts.push(fs);
      const ms = mstr(w); if (ms) parts.push(ms);
      emit(parts.join(' '));
      Object.assign(pos, p);
      continue;
    }
    if (head === 'RND' || head === 'CHF') { comment(src); warn(b, head + ' (zaoblení/sražení rohu) nepřevedeno – doplňte ručně (,R / ,C).'); continue; }
    if (/^(CYCL|PATTERN|CONTOUR)/.test(code)) { comment(src); warn(b, 'Cyklus „' + src.slice(0, 40) + '“ nepřeveden – doplňte G81/G83… ručně.'); continue; }
    if (/^(LBL|CALL)/.test(code)) { comment(src); warn(b, 'Návěští / volání podprogramu nepřevedeno (' + src.slice(0, 30) + ').'); continue; }
    if (/^(FN|Q[LR]?\d|IF)/.test(code)) { comment(src); warn(b, 'Q parametry nepřevedeny (' + src.slice(0, 30) + ').'); continue; }
    if (/^(APPR|DEP)/.test(code)) {
      const w = words(code.replace(/^(APPR|DEP)\s+\S+/, 'X'));
      const p = target(w);
      if (w.abs.X != null || w.abs.Y != null || w.abs.Z != null) {
        const parts = [];
        const c = compG(w); if (c) parts.push(c);
        parts.push('G1', xyz(p, w, false)); gmode = 'G1';
        const fs = feedStr(w); if (fs) parts.push(fs);
        emit(parts.join(' '));
        Object.assign(pos, p);
      }
      warn(b, head + ' převedeno zjednodušeně jako přímka.');
      continue;
    }
    if (/^STOP|^M\d/.test(code)) { const w = words('X ' + code.replace(/^STOP/, '')); emit(mstr(w) || 'M0'); continue; }
    comment(src);
    warn(b, 'Blok „' + head + '“ nepřeveden.');
  }
  if (!out.some(l => /\bM30\b|\bM2\b/.test(l))) emit('M30');
  out.push('%');
  void toolDone; void lastS;
  return { text: out.join('\n'), warnings };
}
