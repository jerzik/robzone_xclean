// Jednoduché testy interpretu: node test/parser.test.mjs
import fs from 'node:fs';
import { interpret, splitBlocks, evalExpr, renumber, K_RAPID, K_LINE, K_ARC, K_CYCLE } from '../src/parser.js';

let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) passed++; else { failed++; console.error('✗ ' + msg); } }
const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
function lastPt(r) { const n = r.pts.length; return [r.pts[n - 3], r.pts[n - 2], r.pts[n - 1]]; }
function segEnd(r, s) { const i = (r.segStart[s] + r.segLen[s] - 1) * 3; return [r.pts[i], r.pts[i + 1], r.pts[i + 2]]; }
function segsOfBlock(r, b) { const out = []; for (let s = 0; s < r.segBlock.length; s++) if (r.segBlock[s] === b) out.push(s); return out; }
const prog = body => '0 BEGIN PGM T MM\n1 TOOL CALL 1 Z S1000\n2 L X+0 Y+0 Z+10 R0 FMAX\n' + body + '\n99 END PGM T MM\n';

// výrazy
ok(near(evalExpr('+5 + +3', () => 0), 8), 'FN1 součet');
ok(near(evalExpr('SQRT (9+16)', () => 0), 5), 'SQRT');
ok(near(evalExpr('SIN 30', () => 0), 0.5), 'SIN ve stupních');
ok(near(evalExpr('Q1 * 2 + Q2', n => ({ Q1: 3, Q2: 1 })[n] || 0), 7), 'Q parametry');
ok(near(evalExpr('+3 LEN +4', () => 0), 5), 'LEN');
ok(near(evalExpr('10 DIV 4', () => 0), 2.5), 'DIV');

// pokračovací řádky
{
  const { blocks, lineToBlock } = splitBlocks('5 CYCL DEF 200 VRTANI ~\n  Q200=+2 ;X ~\n  Q201=-10 ;Y\n6 L X+1');
  ok(blocks.length === 2 && blocks[0].start === 0 && blocks[0].end === 2, 'spojení řádků s ~');
  ok(lineToBlock[2] === 0 && lineToBlock[3] === 1, 'mapa řádek→blok');
  ok(/Q201=-10/.test(blocks[0].code) && !/;/.test(blocks[0].code), 'odstranění komentářů');
}

// FMAX není modální
{
  const r = interpret(prog('3 L X+10 FMAX\n4 L X+20 F100\n5 L X+30 FMAX\n6 L X+40'));
  const k = [3, 4, 5, 6].map(b => r.segKind[segsOfBlock(r, b)[0]]);
  ok(k.join() === [K_RAPID, K_LINE, K_RAPID, K_LINE].join(), 'FMAX jen v bloku: ' + k.join());
}

// inkrementální pohyb
{
  const r = interpret(prog('3 L IX+5 IY+7 F100\n4 L IZ-3'));
  const e = lastPt(r);
  ok(near(e[0], 5) && near(e[1], 7) && near(e[2], 7), 'IX/IY/IZ ' + e.join());
}

// kruh C kolem CC, plný kruh
{
  const r = interpret(prog('3 L X+10 Y+0 F100\n4 CC X+0 Y+0\n5 C X+0 Y+10 DR+\n6 C X+0 Y+10 DR+'));
  const s5 = segsOfBlock(r, 5)[0], s6 = segsOfBlock(r, 6)[0];
  ok(r.segKind[s5] === K_ARC, 'C je oblouk');
  // čtvrtkruh proti směru: polovina bodů má x>0, y>0
  const mid = r.segStart[s5] + Math.floor(r.segLen[s5] / 2);
  ok(r.pts[mid * 3] > 6 && r.pts[mid * 3 + 1] > 6, 'DR+ = CCW');
  ok(near(r.segLength[s6], 2 * Math.PI * 10, 0.1), 'plný kruh délka ' + r.segLength[s6]);
}

// CR – R+ menší oblouk, R- větší
{
  const r = interpret(prog('3 L X+10 Y+0 F100\n4 CR X+0 Y+10 R+10 DR+\n5 L X+10 Y+0\n6 CR X+0 Y+10 R-10 DR+'));
  const a = r.segLength[segsOfBlock(r, 4)[0]], b = r.segLength[segsOfBlock(r, 6)[0]];
  ok(near(a, Math.PI * 5, 0.05), 'CR R+ čtvrtkruh ' + a);
  ok(near(b, Math.PI * 15, 0.1), 'CR R- třičtvrtě kruh ' + b);
}

// CT tečně
{
  const r = interpret(prog('3 L X+0 Y+0 F100\n4 L X+10\n5 CT X+20 Y+10'));
  const s = segsOfBlock(r, 5)[0];
  ok(near(r.segLength[s], Math.PI * 5, 0.05), 'CT čtvrtkruh r10 ' + r.segLength[s]);
}

// RND mezi přímkami
{
  const r = interpret(prog('3 L X+0 Y+0 F100\n4 L X+20\n5 RND R5\n6 L Y+20'));
  const s4 = segsOfBlock(r, 4)[0];
  ok(near(segEnd(r, s4)[0], 15), 'RND zkrátí předchozí přímku');
  const s5 = segsOfBlock(r, 5);
  ok(s5.length === 1 && near(r.segLength[s5[0]], Math.PI * 2.5, 0.05), 'RND oblouk');
}

// opakování části programu a podprogram
{
  const r = interpret(prog('3 LBL 1\n4 L IX+1 F100\n5 CALL LBL 1 REP 2\n6 CALL LBL 9\n7 L M30\n8 LBL 9\n9 L IY+5\n10 LBL 0'));
  const e = lastPt(r);
  ok(near(e[0], 3) && near(e[1], 5), 'REP 2 = 3 průchody + podprogram: ' + e.join());
}

// Q parametry v souřadnicích + podmíněný skok
{
  const r = interpret(prog('3 Q1 = 0\n4 LBL 5\n5 Q1 = Q1 + 2\n6 L X+Q1 F100\n7 FN 12: IF +Q1 LT +10 GOTO LBL 5'));
  ok(near(lastPt(r)[0], 10), 'smyčka FN 12 → X10');
}

// posunutí nulového bodu + rotace
{
  const r = interpret(prog('3 CYCL DEF 7.0 NULLPUNKT\n4 CYCL DEF 7.1 X+100\n5 CYCL DEF 10.0 ROTATION\n6 CYCL DEF 10.1 ROT+90\n7 L X+10 Y+0 F100'));
  const e = lastPt(r);
  ok(near(e[0], 100) && near(e[1], 10), 'datum shift + rotace ' + e.join());
}

// vrtací cyklus 200 + M99
{
  const r = interpret(prog('3 CYCL DEF 200 VRTANI ~\n Q200=+2 ;A ~\n Q201=-15 ;B ~\n Q203=+0 ;C ~\n Q204=+50 ;D\n4 L X+5 Y+5 FMAX M99'));
  let minZ = Infinity; for (let i = 2; i < r.pts.length; i += 3) minZ = Math.min(minZ, r.pts[i]);
  ok(near(minZ, -15), 'cyklus 200 hloubka ' + minZ);
  ok(segsOfBlock(r, 4).some(s => r.segKind[s] === K_CYCLE), 'cyklus 200 zařazen k bloku M99');
}

// M91 odjezd
{
  const r = interpret(prog('3 L Z-1 R0 FMAX M91'));
  ok(lastPt(r)[2] > 40, 'M91 → bezpečná výška');
}

// ukázkový program
{
  const txt = fs.readFileSync(new URL('../samples/DEMO.H', import.meta.url), 'utf8');
  const r = interpret(txt);
  ok(r.tools.length === 4, 'demo: 4 nástroje (' + r.tools.length + ')');
  ok(r.stock && r.stock.max[0] === 120, 'demo: polotovar');
  ok(r.warnings.length === 0, 'demo bez varování: ' + JSON.stringify(r.warnings));
  ok(r.segKind.includes(K_CYCLE) && r.segKind.includes(K_ARC), 'demo: oblouky i cykly');
  ok(renumber(txt) === txt, 'renumber zachová správné číslování');
  console.log('demo: ' + r.stats.segments + ' segmentů, ' + r.stats.points + ' bodů, ' + r.ms + ' ms, čas ' + (r.stats.feedTime + r.stats.rapidTime).toFixed(2) + ' min');
}

// výkon: velký program
{
  const lines = ['0 BEGIN PGM BIG MM', '1 TOOL CALL 1 Z S1000', '2 L X+0 Y+0 Z+5 R0 FMAX'];
  for (let i = 0; i < 200000; i++) lines.push((i + 3) + ' L X' + (i % 2 ? '+100' : '+0') + ' Y+' + (i * 0.01).toFixed(3) + ' Z-1 F1000');
  const t = Date.now();
  const r = interpret(lines.join('\n'));
  console.log('200k bloků: ' + (Date.now() - t) + ' ms, ' + r.stats.segments + ' segmentů');
  ok(r.stats.segments > 199990, 'velký program');
}

console.log(passed + ' OK, ' + failed + ' chyb');
process.exit(failed ? 1 : 0);
