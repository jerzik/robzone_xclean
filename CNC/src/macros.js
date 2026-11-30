// CNC Edit – makra (podle CIMCO Edit, kap. 3.2.5). Parametry: {{Název|výchozí|popis}}; číslo bloku se doplní přečíslováním.

export const BUILTIN_MACROS = [
  { name: 'Začátek programu', builtin: true, body: [
    'BEGIN PGM {{Název programu|PROGRAM}} MM',
    'BLK FORM 0.1 Z X{{Polotovar X min|+0}} Y{{Polotovar Y min|+0}} Z{{Polotovar Z min|-20}}',
    'BLK FORM 0.2 X{{Polotovar X max|+100}} Y{{Polotovar Y max|+100}} Z{{Polotovar Z max|+0}}',
  ].join('\n') },
  { name: 'Výměna nástroje', builtin: true, body: [
    '* - {{Popis operace|FREZOVANI}}',
    'TOOL CALL {{Číslo nástroje|1}} Z S{{Otáčky S|3000}} F{{Posuv F|500}}',
    'L Z+{{Bezpečná výška Z|100}} R0 FMAX M{{Vřeteno M3/M4|3}}',
    'L X{{Najetí X|+0}} Y{{Najetí Y|+0}} R0 FMAX M8',
  ].join('\n') },
  { name: 'Konec programu', builtin: true, body: [
    'L Z+{{Odjetí Z|100}} R0 FMAX M5',
    'L Z-1 R0 FMAX M91',
    'L M30',
    'END PGM {{Název programu|PROGRAM}} MM',
  ].join('\n') },
  { name: 'Přímka posuvem', builtin: true, body: 'L X{{X|+0}} Y{{Y|+0}} Z{{Z|+0}} R{{Korekce 0/L/R|0}} F{{Posuv|500}}' },
  { name: 'Kruh se středem CC', builtin: true, body: 'CC X{{Střed X|+0}} Y{{Střed Y|+0}}\nC X{{Konec X|+0}} Y{{Konec Y|+0}} DR{{Směr +/-|-}}' },
  { name: 'Vrtání – cyklus 200', builtin: true, body: [
    'CYCL DEF 200 VRTANI ~',
    '  Q200=+{{Bezpečná vzdálenost Q200|2}} ;BEZPECNA VZDALENOST ~',
    '  Q201={{Hloubka Q201|-10}} ;HLOUBKA ~',
    '  Q206=+{{Posuv přísuvu Q206|150}} ;POSUV PRISUVU DO HLOUBKY ~',
    '  Q202=+{{Hloubka přísuvu Q202|5}} ;HLOUBKA PRISUVU ~',
    '  Q210=+0 ;CASOVA PRODLEVA NAHORE ~',
    '  Q203=+{{Povrch Q203|0}} ;SOURADNICE POVRCHU ~',
    '  Q204=+{{2. bezp. vzdálenost Q204|50}} ;2. BEZPECNA VZDALENOST ~',
    '  Q211=+0 ;CASOVA PRODLEVA DOLE',
    'L X{{Poloha X|+0}} Y{{Poloha Y|+0}} R0 FMAX M99',
  ].join('\n') },
  { name: 'Pravoúhlá kapsa – cyklus 251', builtin: true, body: [
    'CYCL DEF 251 PRAVOUHLA KAPSA ~',
    '  Q215=+0 ;ROZSAH OBRABENI ~',
    '  Q218=+{{Délka Q218|40}} ;DELKA 1. STRANY ~',
    '  Q219=+{{Šířka Q219|20}} ;DELKA 2. STRANY ~',
    '  Q220=+{{Rádius rohu Q220|3}} ;RADIUS ROHU ~',
    '  Q368=+0.2 ;PRIDAVEK PRO STRANU ~',
    '  Q224=+0 ;UHEL NATOCENI ~',
    '  Q367=+0 ;POLOHA KAPSY ~',
    '  Q207=+{{Posuv frézování Q207|500}} ;POSUV FREZOVANI ~',
    '  Q351=+1 ;ZPUSOB FREZOVANI ~',
    '  Q201={{Hloubka Q201|-10}} ;HLOUBKA ~',
    '  Q202=+{{Hloubka přísuvu Q202|3}} ;HLOUBKA PRISUVU ~',
    '  Q369=+0.1 ;PRIDAVEK NA DNO ~',
    '  Q206=+150 ;POSUV PRISUVU DO HLOUBKY ~',
    '  Q338=+0 ;PRISUV NA CISTO ~',
    '  Q200=+2 ;BEZPECNA VZDALENOST ~',
    '  Q203=+0 ;SOURADNICE POVRCHU ~',
    '  Q204=+50 ;2. BEZPECNA VZDALENOST ~',
    '  Q370=+1 ;PREKRYTI DRAHY ~',
    '  Q366=+1 ;ZANOROVANI ~',
    '  Q385=+500 ;POSUV NA CISTO',
    'L X{{Střed X|+0}} Y{{Střed Y|+0}} R0 FMAX M99',
  ].join('\n') },
  { name: 'Kruhová kapsa – cyklus 252', builtin: true, body: [
    'CYCL DEF 252 KRUHOVA KAPSA ~',
    '  Q215=+0 ;ROZSAH OBRABENI ~',
    '  Q223=+{{Průměr Q223|30}} ;PRUMER KRUHU ~',
    '  Q368=+0.2 ;PRIDAVEK PRO STRANU ~',
    '  Q207=+{{Posuv frézování Q207|500}} ;POSUV FREZOVANI ~',
    '  Q351=+1 ;ZPUSOB FREZOVANI ~',
    '  Q201={{Hloubka Q201|-10}} ;HLOUBKA ~',
    '  Q202=+{{Hloubka přísuvu Q202|3}} ;HLOUBKA PRISUVU ~',
    '  Q369=+0.1 ;PRIDAVEK NA DNO ~',
    '  Q206=+150 ;POSUV PRISUVU DO HLOUBKY ~',
    '  Q338=+0 ;PRISUV NA CISTO ~',
    '  Q200=+2 ;BEZPECNA VZDALENOST ~',
    '  Q203=+0 ;SOURADNICE POVRCHU ~',
    '  Q204=+50 ;2. BEZPECNA VZDALENOST ~',
    '  Q370=+1 ;PREKRYTI DRAHY ~',
    '  Q366=+1 ;ZANOROVANI ~',
    '  Q385=+500 ;POSUV NA CISTO',
    'L X{{Střed X|+0}} Y{{Střed Y|+0}} R0 FMAX M99',
  ].join('\n') },
  { name: 'Rastr na kruhu – cyklus 220', builtin: true, body: [
    'CYCL DEF 220 RASTR NA KRUHU ~',
    '  Q216=+{{Střed X Q216|0}} ;STRED 1. OSY ~',
    '  Q217=+{{Střed Y Q217|0}} ;STRED 2. OSY ~',
    '  Q244=+{{Průměr roztečné kružnice Q244|50}} ;PRUMER ROZTEC. KRUHU ~',
    '  Q245=+{{Start úhel Q245|0}} ;STARTOVNI UHEL ~',
    '  Q246=+360 ;KONCOVY UHEL ~',
    '  Q247=+0 ;UHLOVA ROZTEC ~',
    '  Q241=+{{Počet děr Q241|6}} ;POCET OBRABENI ~',
    '  Q200=+2 ;BEZPECNA VZDALENOST ~',
    '  Q203=+0 ;SOURADNICE POVRCHU ~',
    '  Q204=+50 ;2. BEZPECNA VZDALENOST ~',
    '  Q301=+1 ;NAJET BEZPEC. VYSKU ~',
    '  Q365=+0 ;ZPUSOB POJEZDU',
  ].join('\n') },
  { name: 'Posunutí nulového bodu – cyklus 7', builtin: true, body: [
    'CYCL DEF 7.0 POSUNUTI NULOVEHO BODU',
    'CYCL DEF 7.1 X{{Posun X|+0}}',
    'CYCL DEF 7.2 Y{{Posun Y|+0}}',
    'CYCL DEF 7.3 Z{{Posun Z|+0}}',
  ].join('\n') },
  { name: 'Opakování části programu', builtin: true, body: 'LBL {{Návěští|1}}\n; ... opakovaná část ...\nCALL LBL {{Návěští|1}} REP {{Počet opakování|2}}' },
];

const PARAM_RE = /\{\{([^|}]+)(?:\|([^|}]*))?(?:\|([^}]*))?\}\}/g;

/** Seznam parametrů makra (unikátně podle názvu). */
export function macroParams(body) {
  const seen = new Map();
  for (const m of body.matchAll(PARAM_RE)) if (!seen.has(m[1])) seen.set(m[1], { name: m[1], def: m[2] ?? '', desc: m[3] ?? '' });
  return [...seen.values()];
}

/** Dosazení hodnot. Číslo hned za X/Y/Z nebo „=“ dostane znaménko „+“ (Klartext). */
export function expandMacro(body, values) {
  return body.replace(PARAM_RE, (all, name, def, desc, off, str) => {
    let v = values[name] != null && values[name] !== '' ? String(values[name]).trim() : (def ?? '');
    if (/[XYZ=]/.test(str[off - 1] || '') && /^\d/.test(v)) v = '+' + v;
    return v;
  });
}

/** Makro z označeného textu (bez čísel bloků). */
export function macroFromText(text) {
  return text.split('\n').map(l => l.replace(/^\s*\d+\s+/, '')).join('\n').trim();
}
