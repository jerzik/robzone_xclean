// Testy NC funkcí: node test/nctools.test.mjs
import { replaceInText, countMatches, editValues, toolCallLines, toolRange, describeToolCall } from '../src/nctools.js';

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
console.log(passed + ' OK, ' + failed + ' chyb');
process.exit(failed ? 1 : 0);
