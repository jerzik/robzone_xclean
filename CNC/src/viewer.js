// KlarView – 3D náhled drah (Canvas 2D, ortografická projekce)
import { K_RAPID, K_LINE, K_ARC, K_CYCLE } from './parser.js';

const DEG = Math.PI / 180;
export const VIEWS = {
  iso: [-45, 54.7356],
  top: [0, 0],
  front: [0, 90],
  right: [-90, 90],
  left: [90, 90],
  back: [180, 90],
  bottom: [0, 180],
};
// barvy převzaté z CSS proměnných aktuálního motivu (--vw-*)
const COLOR_KEYS = ['bg1', 'bg2', 'rapid', 'line', 'arc', 'cycle', 'hl', 'hlGlow', 'hover', 'future', 'dim', 'stock', 'stockFill', 'tool', 'toolTip'];
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const o = {};
  for (const k of COLOR_KEYS) o[k] = cs.getPropertyValue('--vw-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())).trim() || '#888';
  return o;
}
const TOOL_COLORS = ['#4fb3ff', '#4ade80', '#fbbf24', '#f472b6', '#a78bfa', '#2dd4bf', '#fb923c', '#a3e635', '#60a5fa', '#f87171'];

export class Viewer {
  constructor(canvas, cb = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.cb = cb;
    this.data = null;
    this.yaw = VIEWS.iso[0] * DEG;
    this.tilt = VIEWS.iso[1] * DEG;
    this.scale = 1;
    this.panX = 0; this.panY = 0;
    this.tgt = [0, 0, 0];
    this.sim = -1; // počet zobrazených segmentů (-1 = vše)
    this.hlBlock = -1;
    this.hoverSeg = -1;
    this.colorMode = 'type';
    this.showRapid = true;
    this.showStock = true;
    this.showFuture = true;
    this.showTool = true;
    this.showCycles = true;
    this.showBBox = false;
    this.mode = null; // 'zoomBox' | 'measure'
    this.measure = [];
    this.box = null;
    this.oneFinger = 'rotate';
    this.simFrac = 0;
    this.focusTool = -1;
    this.col = readColors();
    this.userView = false;
    this.proj = new Float32Array(0);
    this.projDirty = true;
    this.needs = false;
    this.W = 1; this.H = 1; this.dpr = 1;
    this._ptr = new Map();
    this._bindEvents();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas);
    this.resize();
  }

  // ------------------------------------------------------------ data
  setData(d, keepView) {
    const first = !this.data;
    this.data = d;
    this.proj = new Float32Array((d.pts.length / 3) * 2);
    this.projDirty = true;
    if (this.sim > d.segStart.length) this.sim = -1;
    if (first || !keepView) { this.userView = false; this.fit(); }
    this.redraw();
  }
  setSim(n) { this.sim = n; this.redraw(); }
  setHighlightBlock(b) { if (b !== this.hlBlock) { this.hlBlock = b; this.redraw(); } }
  setColorMode(m) { this.colorMode = m; this.redraw(); }
  refreshColors() { this.col = readColors(); this.redraw(); }
  setFocusTool(t) { if (t !== this.focusTool) { this.focusTool = t; this.redraw(); } }
  kindColor(k) { const c = this.col; return k === K_RAPID ? c.rapid : k === K_ARC ? c.arc : k === K_CYCLE ? c.cycle : c.line; }
  setView(name) {
    const v = VIEWS[name]; if (!v) return;
    this.yaw = v[0] * DEG; this.tilt = v[1] * DEG; this.projDirty = true; this.fit();
  }

  fit() {
    const d = this.data;
    const b = d ? d.bounds : { min: [-50, -50, -50], max: [50, 50, 50] };
    const bb = this.showStock || !d ? b : d.pathBounds;
    const min = isFinite(bb.min[0]) ? bb.min : b.min, max = isFinite(bb.max[0]) ? bb.max : b.max;
    this.tgt = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    let w = 0, h = 0;
    for (let i = 0; i < 8; i++) {
      const p = [(i & 1 ? max : min)[0], (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]];
      const r = this.rot(p[0] - this.tgt[0], p[1] - this.tgt[1], p[2] - this.tgt[2]);
      w = Math.max(w, Math.abs(r[0])); h = Math.max(h, Math.abs(r[1]));
    }
    const pad = 0.86;
    this.scale = Math.min((this.W * pad) / (2 * w || 1), (this.H * pad) / (2 * h || 1));
    if (!isFinite(this.scale) || this.scale <= 0) this.scale = 1;
    this.panX = 0; this.panY = 0;
    this.projDirty = true;
    this.redraw();
  }

  rot(x, y, z) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), ct = Math.cos(this.tilt), st = Math.sin(this.tilt);
    const x1 = x * cy - y * sy, y1 = x * sy + y * cy;
    return [x1, y1 * ct + z * st, -y1 * st + z * ct];
  }
  toScreen(x, y, z) {
    const r = this.rot(x - this.tgt[0], y - this.tgt[1], z - this.tgt[2]);
    return [this.W / 2 + this.panX + r[0] * this.scale, this.H / 2 + this.panY - r[1] * this.scale];
  }

  project() {
    if (!this.projDirty || !this.data) return;
    const P = this.data.pts, out = this.proj;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), ct = Math.cos(this.tilt), st = Math.sin(this.tilt);
    const s = this.scale, ox = this.W / 2 + this.panX, oy = this.H / 2 + this.panY;
    const [tx, ty, tz] = this.tgt;
    for (let i = 0, j = 0; i < P.length; i += 3, j += 2) {
      const x = P[i] - tx, y = P[i + 1] - ty, z = P[i + 2] - tz;
      const x1 = x * cy - y * sy, y1 = x * sy + y * cy;
      out[j] = ox + x1 * s;
      out[j + 1] = oy - (y1 * ct + z * st) * s;
    }
    this.projDirty = false;
  }

  resize() {
    const r = this.c.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const W = Math.max(1, r.width), H = Math.max(1, r.height);
    const changed = W !== this.W || H !== this.H;
    this.W = W; this.H = H; this.dpr = dpr;
    this.c.width = Math.round(W * dpr); this.c.height = Math.round(H * dpr);
    this.projDirty = true;
    if (changed && this.data && !this.userView) { this.fit(); return; }
    this.redraw();
  }

  redraw() {
    if (this.needs) return;
    this.needs = true;
    requestAnimationFrame(() => { this.needs = false; this.render(); });
  }

  // ------------------------------------------------------------ kreslení
  render() {
    const { ctx, W, H } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    const C = this.col;
    g.addColorStop(0, C.bg1);
    g.addColorStop(1, C.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const d = this.data;
    if (!d) return;
    this.project();
    if (this.showStock && d.stock) this.drawStock(d.stock);
    this.drawOrigin();

    const nSeg = d.segStart.length;
    const simEnd = this.sim < 0 ? nSeg : Math.min(this.sim, nSeg);
    const pr = this.proj;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // budoucí část simulace
    if (simEnd < nSeg && this.showFuture) {
      ctx.beginPath();
      for (let s = simEnd; s < nSeg; s++) {
        if (this.hidden(s)) continue;
        this.pathSeg(s);
      }
      ctx.strokeStyle = C.future; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.stroke();
    }

    // skupiny podle barvy
    const groups = new Map();
    for (let s = 0; s < simEnd; s++) {
      const k = d.segKind[s];
      if (this.hidden(s)) continue;
      let key;
      if (this.focusTool >= 0 && d.segTool[s] !== this.focusTool) key = 'd';
      else if (k === K_RAPID) key = 'r';
      else if (this.colorMode === 'tool') key = 't' + (d.segTool[s] + 1) % TOOL_COLORS.length;
      else key = 'k' + k;
      let arr = groups.get(key);
      if (!arr) groups.set(key, (arr = []));
      arr.push(s);
    }
    for (const [key, arr] of groups) {
      ctx.beginPath();
      for (const s of arr) this.pathSeg(s);
      if (key === 'd') { ctx.strokeStyle = C.dim; ctx.setLineDash([]); ctx.lineWidth = 1; ctx.globalAlpha = 1; }
      else if (key === 'r') { ctx.strokeStyle = C.rapid; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.1; ctx.globalAlpha = 0.9; }
      else {
        ctx.setLineDash([]); ctx.lineWidth = 1.5; ctx.globalAlpha = 1;
        ctx.strokeStyle = key[0] === 't' ? TOOL_COLORS[+key.slice(1)] : this.kindColor(+key.slice(1));
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.setLineDash([]);

    // zvýraznění bloku
    if (this.hlBlock >= 0) {
      ctx.beginPath();
      let any = false;
      for (let s = 0; s < nSeg; s++) if (d.segBlock[s] === this.hlBlock) { this.pathSeg(s); any = true; }
      if (any) {
        ctx.strokeStyle = C.hlGlow; ctx.lineWidth = 8; ctx.stroke();
        ctx.strokeStyle = C.hl; ctx.lineWidth = 2.6; ctx.stroke();
        ctx.fillStyle = C.hl;
        for (let s = 0; s < nSeg; s++) if (d.segBlock[s] === this.hlBlock) {
          const e = (d.segStart[s] + d.segLen[s] - 1) * 2;
          ctx.beginPath(); ctx.arc(pr[e], pr[e + 1], 3.5, 0, 7); ctx.fill();
        }
      }
    }
    if (this.hoverSeg >= 0 && this.hoverSeg < nSeg) {
      ctx.beginPath(); this.pathSeg(this.hoverSeg);
      ctx.strokeStyle = C.hover; ctx.lineWidth = 2; ctx.stroke();
    }

    // nástroj na konci simulace (včetně rozpracovaného segmentu)
    if (this.sim >= 0) {
      let tp = null;
      if (simEnd < nSeg && this.simFrac > 0) {
        const part = this.partial(simEnd, this.simFrac);
        ctx.beginPath();
        part.forEach((q, i) => { const sc = this.toScreen(q[0], q[1], q[2]); i ? ctx.lineTo(sc[0], sc[1]) : ctx.moveTo(sc[0], sc[1]); });
        const k = d.segKind[simEnd];
        ctx.strokeStyle = k === K_RAPID ? C.rapid : (this.colorMode === 'tool' ? TOOL_COLORS[(d.segTool[simEnd] + 1) % TOOL_COLORS.length] : this.kindColor(k));
        ctx.setLineDash(k === K_RAPID ? [5, 4] : []); ctx.lineWidth = k === K_RAPID ? 1 : 1.6; ctx.stroke(); ctx.setLineDash([]);
        tp = part[part.length - 1];
      } else if (simEnd > 0) {
        const e = d.segStart[simEnd - 1] + d.segLen[simEnd - 1] - 1;
        tp = [d.pts[e * 3], d.pts[e * 3 + 1], d.pts[e * 3 + 2]];
      } else if (nSeg) {
        const e = d.segStart[0];
        tp = [d.pts[e * 3], d.pts[e * 3 + 1], d.pts[e * 3 + 2]];
      }
      if (tp && this.showTool) this.drawTool(tp[0], tp[1], tp[2]);
    }
    if (this.showBBox) this.drawBBox();
    this.drawMeasure();
    if (this.box) {
      const [x0, y0, x1, y1] = this.box;
      ctx.setLineDash([5, 3]); ctx.strokeStyle = C.hl; ctx.lineWidth = 1.5;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.setLineDash([]);
    }
    this.drawTriad();
  }

  hidden(s) {
    const k = this.data.segKind[s];
    return this.showPaths === false || (k === K_RAPID && !this.showRapid) || (k === K_CYCLE && !this.showCycles);
  }

  /** Body segmentu s do zlomku délky f (0..1). */
  partial(s, f) {
    const d = this.data, P = d.pts;
    const st = d.segStart[s], n = d.segLen[s];
    const goal = d.segLength[s] * f;
    const out = [[P[st * 3], P[st * 3 + 1], P[st * 3 + 2]]];
    let acc = 0;
    for (let k = 1; k < n; k++) {
      const i0 = (st + k - 1) * 3, i1 = (st + k) * 3;
      const L = Math.hypot(P[i1] - P[i0], P[i1 + 1] - P[i0 + 1], P[i1 + 2] - P[i0 + 2]);
      if (acc + L >= goal) {
        const t = L > 0 ? (goal - acc) / L : 0;
        out.push([P[i0] + (P[i1] - P[i0]) * t, P[i0 + 1] + (P[i1 + 1] - P[i0 + 1]) * t, P[i0 + 2] + (P[i1 + 2] - P[i0 + 2]) * t]);
        return out;
      }
      acc += L;
      out.push([P[i1], P[i1 + 1], P[i1 + 2]]);
    }
    return out;
  }

  pathSeg(s) {
    const d = this.data, pr = this.proj, ctx = this.ctx;
    let j = d.segStart[s] * 2;
    const n = d.segLen[s];
    ctx.moveTo(pr[j], pr[j + 1]);
    for (let k = 1; k < n; k++) { j += 2; ctx.lineTo(pr[j], pr[j + 1]); }
  }

  drawStock(st) {
    const ctx = this.ctx;
    ctx.strokeStyle = this.col.stock; ctx.lineWidth = 1; ctx.setLineDash([]);
    ctx.fillStyle = this.col.stockFill;
    if (st.type === 'cyl') {
      const ax = { X: [1, 2, 0], Y: [2, 0, 1], Z: [0, 1, 2] }[st.axis];
      for (const c of [st.min[ax[2]], st.max[ax[2]]]) for (const r of [st.r, st.ri].filter(Boolean)) {
        ctx.beginPath();
        for (let k = 0; k <= 72; k++) {
          const a = (k / 72) * 2 * Math.PI, p = [0, 0, 0];
          p[ax[0]] = r * Math.cos(a); p[ax[1]] = r * Math.sin(a); p[ax[2]] = c;
          const q = this.toScreen(...p);
          k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]);
        }
        ctx.stroke();
      }
      return;
    }
    const { min, max } = st;
    const P = i => this.toScreen((i & 1 ? max : min)[0], (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]);
    const E = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    ctx.beginPath();
    for (const [a, b] of E) { const p = P(a), q = P(b); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
    // horní plocha
    const top = [4, 5, 7, 6].map(P);
    ctx.beginPath(); top.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill();
  }

  axisDirs(len) {
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(v => { const r = this.rot(...v); return [r[0] * len, -r[1] * len, r[2]]; });
  }

  /** Nulový bod obrobku – výrazný osový kříž se šipkami a značkou (jako v CAM/CIMCO). */
  drawOrigin() {
    const ctx = this.ctx;
    const o = this.toScreen(0, 0, 0);
    const L = Math.max(46, Math.min(90, Math.min(this.W, this.H) * 0.09));
    const dirs = this.axisDirs(L);
    const cols = ['#ff2d2d', '#14c934', '#2f7bff'];
    const order = [0, 1, 2].sort((a, b) => dirs[a][2] - dirs[b][2]);
    ctx.setLineDash([]);
    ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const i of order) {
      const [dx, dy] = dirs[i];
      const len = Math.hypot(dx, dy);
      if (len < 3) continue;
      const ux = dx / len, uy = dy / len;
      const ex = o[0] + dx, ey = o[1] + dy;
      // obrys pro čitelnost na libovolném pozadí
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 5.5;
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(ex - ux * 8, ey - uy * 8); ctx.stroke();
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(ex - ux * 8, ey - uy * 8); ctx.stroke();
      // šipka
      ctx.beginPath();
      ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * 11 - uy * 5, ey - uy * 11 + ux * 5); ctx.lineTo(ex - ux * 11 + uy * 5, ey - uy * 11 - ux * 5); ctx.closePath();
      ctx.fillStyle = cols[i]; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1; ctx.fill(); ctx.stroke();
      // popisek
      const lx = ex + ux * 11, ly = ey + uy * 11;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.strokeText('XYZ'[i], lx, ly);
      ctx.fillStyle = '#fff'; ctx.fillText('XYZ'[i], lx, ly);
    }
    // značka nulového bodu (kruh se čtvrtinami)
    const r = 8;
    ctx.beginPath(); ctx.arc(o[0], o[1], r + 1.5, 0, 7); ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fill();
    for (let q = 0; q < 4; q++) {
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.arc(o[0], o[1], r, q * Math.PI / 2, (q + 1) * Math.PI / 2); ctx.closePath();
      ctx.fillStyle = q % 2 ? '#ffffff' : '#111111'; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(o[0], o[1], r, 0, 7); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
    // popisek na opačnou stranu, než míří osy
    let sx = 0, sy = 0;
    for (const [dx, dy] of dirs) { const l = Math.hypot(dx, dy) || 1; sx += dx / l; sy += dy / l; }
    const sl = Math.hypot(sx, sy) || 1;
    const lx = o[0] - (sx / sl) * (r + 16), ly = o[1] - (sy / sl) * (r + 12);
    ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.strokeText('W0', lx, ly);
    ctx.fillStyle = '#fff'; ctx.fillText('W0', lx, ly);
  }

  /** Hraniční box dráhy s rozměry. */
  drawBBox() {
    const d = this.data, b = d && d.pathBounds;
    if (!b || !isFinite(b.min[0])) return;
    const ctx = this.ctx, { min, max } = b;
    const P = i => this.toScreen((i & 1 ? max : min)[0], (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]);
    const E = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    ctx.setLineDash([6, 4]); ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (const [a, c] of E) { const p = P(a), q = P(c); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke(); ctx.setLineDash([]);
    const lab = (i, j, txt) => {
      const p = P(i), q = P(j);
      const x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2;
      ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(txt).width + 10;
      ctx.fillStyle = 'rgba(20,20,20,0.75)'; ctx.fillRect(x - w / 2, y - 9, w, 18);
      ctx.fillStyle = '#ffb020'; ctx.fillText(txt, x, y);
    };
    lab(0, 1, 'X ' + (max[0] - min[0]).toFixed(3));
    lab(0, 2, 'Y ' + (max[1] - min[1]).toFixed(3));
    lab(0, 4, 'Z ' + (max[2] - min[2]).toFixed(3));
  }

  /** Měření vzdálenosti mezi dvěma body dráhy. */
  drawMeasure() {
    if (!this.measure.length) return;
    const ctx = this.ctx;
    const s = this.measure.map(p => this.toScreen(p[0], p[1], p[2]));
    if (s.length === 2) {
      ctx.strokeStyle = '#000'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(s[0][0], s[0][1]); ctx.lineTo(s[1][0], s[1][1]); ctx.stroke();
      ctx.strokeStyle = '#ffe600'; ctx.lineWidth = 2; ctx.stroke();
    }
    for (const p of s) {
      ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.fillStyle = '#ffe600'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  /** Nejbližší vrchol dráhy (pro měření). */
  snapPoint(mx, my, tol = 18) {
    const d = this.data;
    if (!d) return null;
    this.project();
    const pr = this.proj;
    let best = -1, bd = tol * tol;
    for (let i = 0; i < pr.length; i += 2) {
      const dx = pr[i] - mx, dy = pr[i + 1] - my, q = dx * dx + dy * dy;
      if (q < bd) { bd = q; best = i / 2; }
    }
    return best < 0 ? null : [d.pts[best * 3], d.pts[best * 3 + 1], d.pts[best * 3 + 2]];
  }

  setMode(m) {
    this.mode = this.mode === m ? null : m;
    this.measure = []; this.box = null;
    this.c.style.cursor = this.mode === 'measure' ? 'copy' : this.mode === 'zoomBox' ? 'zoom-in' : 'crosshair';
    this.redraw();
    return this.mode;
  }

  zoomBy(f) { this.userView = true; this.zoomAt(this.W / 2, this.H / 2, f); }

  zoomToBox(x0, y0, x1, y1) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    if (w < 8 || h < 8) return;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const f = Math.min(this.W / w, this.H / h) * 0.95;
    // posunout střed výběru do středu a zvětšit
    this.panX += this.W / 2 - cx; this.panY += this.H / 2 - cy;
    this.zoomAt(this.W / 2, this.H / 2, f);
    this.userView = true;
  }

  /** Export drah do DXF (R12, entity LINE, vrstvy podle typu pohybu a nástroje). */
  exportDXF(toolNames) {
    const d = this.data;
    if (!d) return '';
    const kinds = ['FMAX', 'POSUV', 'OBLOUK', 'CYKLUS'];
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    const n = v => (Math.round(v * 10000) / 10000).toString();
    for (let s = 0; s < d.segStart.length; s++) {
      const t = d.segTool[s];
      const layer = (toolNames && toolNames[t] != null ? 'T' + String(toolNames[t]).replace(/[^\w-]/g, '_') + '_' : '') + kinds[d.segKind[s]];
      const color = [1, 5, 3, 6][d.segKind[s]];
      const st = d.segStart[s], len = d.segLen[s];
      for (let k = 1; k < len; k++) {
        const a = (st + k - 1) * 3, b = (st + k) * 3;
        out.push('0', 'LINE', '8', layer, '62', String(color), '10', n(d.pts[a]), '20', n(d.pts[a + 1]), '30', n(d.pts[a + 2]), '11', n(d.pts[b]), '21', n(d.pts[b + 1]), '31', n(d.pts[b + 2]));
      }
    }
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\r\n');
  }

  toPNG() { this.render(); return this.c.toDataURL('image/png'); }

  drawTriad() {
    const ctx = this.ctx;
    const narrow = this.W < 760 || this.H > this.W;
    const o = [44, this.H - (narrow ? 104 : 44)];
    const dirs = this.axisDirs(30);
    const cols = ['#ef4444', '#22c55e', '#3b82f6'];
    const order = [0, 1, 2].sort((a, b) => dirs[a][2] - dirs[b][2]);
    ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const i of order) {
      const dv = dirs[i];
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(o[0] + dv[0], o[1] + dv[1]); ctx.stroke();
      ctx.fillStyle = cols[i];
      ctx.fillText('XYZ'[i], o[0] + dv[0] * 1.3, o[1] + dv[1] * 1.3);
    }
  }

  drawTool(x, y, z) {
    const ctx = this.ctx;
    const p = this.toScreen(x, y, z);
    const up = this.axisDirs(46)[2];
    ctx.strokeStyle = this.col.tool; ctx.lineWidth = 7; ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + up[0], p[1] + up[1]); ctx.stroke();
    ctx.globalAlpha = 1; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + up[0], p[1] + up[1]); ctx.stroke();
    ctx.fillStyle = this.col.toolTip; ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fill();
  }

  // ------------------------------------------------------------ výběr
  pick(mx, my, tol) {
    const d = this.data;
    if (!d) return -1;
    this.project();
    const pr = this.proj;
    const nSeg = d.segStart.length;
    const simEnd = this.sim < 0 ? nSeg : Math.min(this.sim, nSeg);
    let best = -1, bestD = tol * tol;
    for (let s = 0; s < simEnd; s++) {
      if (this.hidden(s)) continue;
      let j = d.segStart[s] * 2;
      const n = d.segLen[s];
      let ax = pr[j], ay = pr[j + 1];
      for (let k = 1; k < n; k++) {
        j += 2;
        const bx = pr[j], by = pr[j + 1];
        const dx = bx - ax, dy = by - ay;
        const L2 = dx * dx + dy * dy;
        let t = L2 > 0 ? ((mx - ax) * dx + (my - ay) * dy) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + t * dx - mx, ey = ay + t * dy - my;
        const dd = ex * ex + ey * ey;
        // rychloposuvům mírně nižší priorita
        const pen = d.segKind[s] === K_RAPID ? dd * 1.6 + 4 : dd;
        if (pen < bestD) { bestD = pen; best = s; }
        ax = bx; ay = by;
      }
    }
    return best;
  }

  // ------------------------------------------------------------ ovládání myší / dotykem
  _bindEvents() {
    const c = this.c;
    c.style.touchAction = 'none';
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      if (this.mode === 'zoomBox' && e.button === 0) { this.box = [e.offsetX, e.offsetY, e.offsetX, e.offsetY]; this._ptr.set(e.pointerId, { box: true }); return; }
      this._ptr.set(e.pointerId, { x: e.offsetX, y: e.offsetY, sx: e.offsetX, sy: e.offsetY, t: performance.now(), btn: e.button, type: e.pointerType });
      if (this._ptr.size === 2) this._pinch = this._pinchState();
      this._moved = false;
    });
    c.addEventListener('pointermove', e => {
      const p = this._ptr.get(e.pointerId);
      if (p && p.box) { this.box[2] = e.offsetX; this.box[3] = e.offsetY; this.redraw(); return; }
      if (!p) {
        if (e.pointerType === 'mouse' && this.data) {
          const s = this.pick(e.offsetX, e.offsetY, 8);
          if (s !== this.hoverSeg) { this.hoverSeg = s; this.redraw(); this.cb.onHover && this.cb.onHover(s); }
        }
        return;
      }
      const dx = e.offsetX - p.x, dy = e.offsetY - p.y;
      p.x = e.offsetX; p.y = e.offsetY;
      if (Math.hypot(p.x - p.sx, p.y - p.sy) > 6) { this._moved = true; this.userView = true; }
      if (this._ptr.size >= 2) {
        const st = this._pinchState();
        if (this._pinch) {
          const f = st.dist / (this._pinch.dist || 1);
          this.zoomAt(st.cx, st.cy, f);
          this.panX += st.cx - this._pinch.cx; this.panY += st.cy - this._pinch.cy;
        }
        this._pinch = st;
        this.projDirty = true; this.redraw();
        return;
      }
      const pan = p.btn === 2 || p.btn === 1 || e.shiftKey || (p.type !== 'mouse' && this.oneFinger === 'pan');
      if (pan) { this.panX += dx; this.panY += dy; }
      else { this.yaw += dx * 0.008; this.tilt -= dy * 0.008; }
      this.projDirty = true; this.redraw();
    });
    const end = e => {
      const p = this._ptr.get(e.pointerId);
      if (!p) return;
      if (p.box) {
        this._ptr.delete(e.pointerId);
        const b = this.box; this.box = null;
        if (b) this.zoomToBox(b[0], b[1], b[2], b[3]);
        this.mode = null; this.c.style.cursor = 'crosshair'; this.cb.onMode && this.cb.onMode(null);
        this.redraw();
        return;
      }
      this._ptr.delete(e.pointerId);
      if (this._ptr.size < 2) this._pinch = null;
      if (!this._moved && this._ptr.size === 0 && performance.now() - p.t < 600 && e.type === 'pointerup') {
        const tol = p.type === 'mouse' ? 9 : 22;
        if (this.mode === 'measure') {
          const q = this.snapPoint(e.offsetX, e.offsetY, tol + 8);
          if (q) {
            if (this.measure.length >= 2) this.measure = [];
            this.measure.push(q);
            this.cb.onMeasure && this.cb.onMeasure(this.measure);
            this.redraw();
          }
          return;
        }
        const s = this.pick(e.offsetX, e.offsetY, tol);
        this.cb.onPick && this.cb.onPick(s);
      }
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => { if (this.hoverSeg >= 0 && !this._ptr.size) { this.hoverSeg = -1; this.redraw(); this.cb.onHover && this.cb.onHover(-1); } });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      this.userView = true;
      this.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
    }, { passive: false });
    c.addEventListener('dblclick', () => this.fit());
  }

  _pinchState() {
    const a = [...this._ptr.values()];
    return { cx: (a[0].x + a[1].x) / 2, cy: (a[0].y + a[1].y) / 2, dist: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
  }

  zoomAt(mx, my, f) {
    const ns = Math.max(1e-4, Math.min(1e5, this.scale * f));
    const rx = (mx - this.W / 2 - this.panX) / this.scale, ry = (my - this.H / 2 - this.panY) / this.scale;
    this.scale = ns;
    this.panX = mx - this.W / 2 - rx * ns; this.panY = my - this.H / 2 - ry * ns;
    this.projDirty = true; this.redraw();
  }
}
