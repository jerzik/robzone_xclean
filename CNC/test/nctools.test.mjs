// Testy NC funkcí: node test/nctools.test.mjs
import { replaceInText, countMatches, editValues, toolCallLines, toolRange, describeToolCall, renumberAdv, removeNumbers, setBlockSkip, removeComments, insertText, mathValues, transformXY } from '../src/nctools.js';
import { toISO } from '../src/iso.js';
import { diffLines, normalizeLine } from '../src/compare.js';
import { interpret } from '../src/parser.js';
import fs from 'node:fs';

let failed = 0, passed = 0;
const ok = (c, m) => { if (c) passed++; else { failed++; console.error('✗ ' + m); } };
const P = ['0 BEGIN PGM T MM', '1 BLK FORM 0.1 Z X+0 Y+0 Z-20', '2 TOOL CALL 1 Z S3000 F500', '3 L X+10.5 Y-2 R0 FMAX M3',
  '4 L IX+5 F800 ; X+99 komentář', '5 CC X+20 Y+0', '6 C X+20 Y+20 DR+ F6000.', '7 TOOL CALL 2 Z S8000', '8 L X+1 Y+2 F250', '9 Q200=+2 ;BEZP', '10 END PGM T MM'].join('\n');

ok(countMatches(P, 'tool call') === 2, 'počet bez rozlišení velikosti');
ok(countMatches(P, 'tool call', { caseSensitive: true }) === 0, 'rozlišení velikosti');
ok(countMatches(P, 'BLK', { wholeWord: true }) === 1 && countMatches(P, 'BL', { wholeWord: true }) === 0, 'celé slovo');
{
  const r = replaceInText(P, [{ find: 'F800', replace: 'F1000' }, { find: 'M3\\b', replace: 'M13' }], { regexp: true });
  ok(r.counts.join() === '1,1' && /F1000/.test(r.text) && /M13/.test(r.text), 'hromadné nahrazení ' + r.counts);
}
{
  const r = replaceInText('L X+10 Y+20', [{ find: 'X([+-][\\d.]+)', replace: 'Y$1' }], { regexp: true });
  ok(r.text === 'L Y+10 Y+20', 'skupiny $1: ' + r.text);
}
{
  const r = editValues(P, { addr: 'X', op: 'add', value: 10 });
  ok(r.count === 4, 'posun X (bez BLK FORM, IX, komentáře): ' + r.count);
  ok(/L X\+20\.5 Y-2/.test(r.text) && /CC X\+30/.test(r.text) && /BLK FORM 0\.1 Z X\+0/.test(r.text) && /IX\+5/.test(r.text) && /X\+99 komentář/.test(r.text), 'obsah posunu X');
}
{
  const r = editValues(P, { addr: 'F', op: 'mul', value: 1.5 });
  ok(r.count === 4 && /F750\b/.test(r.text) && /F1200/.test(r.text) && /F9000\./.test(r.text) && /FMAX/.test(r.text), 'F ×1,5: ' + r.count + ' ' + r.text.match(/F\S+/g));
}
{
  const r = editValues(P, { addr: 'Y', op: 'set', value: -3.25 });
  ok(/L X\+10\.5 Y-3\.25/.test(r.text), 'nastavení Y');
}
{
  const r = editValues(P, { addr: 'Q200', op: 'set', value: 5 });
  ok(/Q200=\+5 ;BEZP/.test(r.text), 'Q parametr: ' + r.text.split('\n')[9]);
}
{
  const r = editValues(P, { addr: 'X', op: 'mul', value: 2, includeInc: true });
  ok(/IX\+10/.test(r.text), 'měřítko i pro IX');
}
const L = P.split('\n');
ok(toolCallLines(L).join() === '2,7', 'TOOL CALL řádky');
ok(toolRange(L, 5).join() === '2,6' && toolRange(L, 9).join() === '7,10', 'rozsah nástroje');
ok(describeToolCall(L[2]) === 'T1 · S3000 · F500', 'popis nástroje: ' + describeToolCall(L[2]));
// --- funkce podle CIMCO
{
  const t = '0 BEGIN PGM T MM\n1 CYCL DEF 200 ~\n  Q200=+2 ;A\nL X+1\n\n7 END PGM T MM';
  const r = renumberAdv(t, { start: 10, step: 10, insertMissing: true });
  ok(r === '10 BEGIN PGM T MM\n20 CYCL DEF 200 ~\n  Q200=+2 ;A\n30 L X+1\n\n40 END PGM T MM', 'přečíslování s vložením: ' + JSON.stringify(r));
  ok(removeNumbers('12 L X+1\n  Q200=2\n13') === 'L X+1\n  Q200=2\n', 'odstranění čísel');
  const sk = setBlockSkip('5 L X+1\n6 L Y+2', true);
  ok(sk === '5 /L X+1\n6 /L Y+2' && setBlockSkip(sk, false) === '5 L X+1\n6 L Y+2', 'přeskočení bloků: ' + sk);
  ok(removeComments('1 CYCL DEF 200 ~\n  Q200=+2 ;BEZP ~\n  Q201=-5 ;HL\n2 L X+1 ; konec') === '1 CYCL DEF 200 ~\n  Q200=+2 ~\n  Q201=-5\n2 L X+1', 'odstranění komentářů');
  ok(insertText('1 L X+1\n2 L Y+1 ;k', 'M8', 'end') === '1 L X+1 M8\n2 L Y+1 M8 ;k', 'vložení textu na konec');
}
{
  const r = mathValues(P, { addrs: ['F'], op: 'pct', value: 50, min: 300 });
  ok(/F300\b/.test(r.text) && /F400\b/.test(r.text) && /F3000\./.test(r.text), 'posuv 50 % s minimem 300: ' + r.text.match(/F[\d.]+/g));
  const r2 = mathValues(P, { addrs: ['S'], op: 'pct', value: 110, le: 5000 });
  ok(/S3300/.test(r2.text) && /S8000/.test(r2.text), 'otáčky 110 % jen ≤ 5000');
  const r3 = mathValues('L X+10.5 Y+2', { addrs: ['X', 'Y'], op: 'div', value: 2, decimals: 3 });
  ok(r3.text === 'L X+5.250 Y+1.000', 'dělení s 3 des. místy: ' + r3.text);
}
{
  const src = '1 L X+10 Y+0 R0 FMAX\n2 L X+20\n3 CC X+15 Y+0\n4 C X+10 Y+0 DR+ RL';
  const r = transformXY(src, { type: 'rotate', cx: 0, cy: 0, angle: 90, decimals: 3, stripZeros: true });
  const L = r.text.split('\n');
  ok(/X\+0 Y\+10/.test(L[0]) && /X\+0 Y\+20/.test(L[1]) && /CC X\+0 Y\+15/.test(L[2]), 'natočení o 90° (doplní modální Y): ' + r.text);
  const mr = transformXY(src, { type: 'mirror', cx: 0, cy: 0, angle: 90, decimals: 3, stripZeros: true });
  ok(/X-20/.test(mr.text) && /DR- RR/.test(mr.text), 'zrcadlení přes osu Y obrátí DR a RL→RR: ' + mr.text);
  const sh = transformXY(src, { type: 'shift', dx: 5, dy: -5, decimals: 3, stripZeros: true });
  ok(/1 L X\+15 Y-5/.test(sh.text) && /2 L X\+25$/.test(sh.text.split('\n')[1]), 'posunutí: ' + sh.text);
}
{
  const demo = fs.readFileSync(new URL('../samples/DEMO.H', import.meta.url), 'utf8');
  const iso = toISO(demo);
  ok(/T3 M6/.test(iso.text) && /G2 X\+?50 Y70 I-10 J0|G2 X50 Y70 I-10 J0/.test(iso.text) && /G2 X10 Y10 R40/.test(iso.text) && /M30/.test(iso.text), 'převod do ISO');
  ok(iso.warnings.length > 0, 'ISO: varování u cyklů/LBL (' + iso.warnings.length + ')');
  const hidden = interpret('0 BEGIN PGM T MM\n1 TOOL CALL 1 Z\n2 L X+0 Y+0 Z+0 FMAX\n3 /L X+50\n/4 L Y+50\n5 END PGM T MM', { skipHidden: true });
  ok(hidden.segStart.length === 0, 'přeskočené bloky / se nevykonají');
  const shown = interpret('0 BEGIN PGM T MM\n1 TOOL CALL 1 Z\n2 L X+0 Y+0 Z+0 FMAX\n3 /L X+50\n5 END PGM T MM');
  ok(shown.segStart.length === 1 && shown.warnings.length === 0, 'bez přepínače se / bloky vykonají');
}
{
  const a = ['A', 'B', 'C', 'D', 'E'], b = ['A', 'X', 'C', 'E', 'F'];
  ok(JSON.stringify(diffLines(a, b)) === JSON.stringify([{ a0: 1, a1: 2, b0: 1, b1: 2 }, { a0: 3, a1: 4, b0: 3, b1: 3 }, { a0: 5, a1: 5, b0: 4, b1: 5 }]), 'diff řádků: ' + JSON.stringify(diffLines(a, b)));
  const n = s => s.split('\n').map(l => normalizeLine(l));
  ok(diffLines(n('1 L X+1\n2 L Y+2'), n('10  L X+1\n20 L  Y+2')).length === 0, 'přečíslování a mezery se ignorují');
  const big = Array.from({ length: 3000 }, (_, i) => 'L X+' + i), big2 = big.slice(); big2[1500] = 'L X+zmena'; big2.splice(2500, 1);
  ok(diffLines(big, big2).length === 2, 'diff velkého souboru');
}
console.log(passed + ' OK, ' + failed + ' chyb');
process.exit(failed ? 1 : 0);
