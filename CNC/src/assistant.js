// CNC Edit – NC pomocník: popis slova a bloku Heidenhain Klartext pod kurzorem.

export const M_CODES = {
  0: 'Stop programu, vřeteno stop, chlazení vyp.', 1: 'Volitelný stop programu', 2: 'Konec programu (návrat na začátek dle MP)',
  3: 'Vřeteno zap. ve směru hodin (CW)', 4: 'Vřeteno zap. proti směru hodin (CCW)', 5: 'Vřeteno stop', 6: 'Výměna nástroje',
  8: 'Chlazení zap.', 9: 'Chlazení vyp.', 13: 'Vřeteno CW + chlazení zap.', 14: 'Vřeteno CCW + chlazení zap.', 19: 'Orientace vřetena',
  30: 'Konec programu', 89: 'Modální volání cyklu (po každém polohovacím bloku)', 91: 'Souřadnice v bloku vztažené k nulovému bodu stroje',
  92: 'Souřadnice v bloku vztažené k pevné poloze stroje', 94: 'Zkrácení zobrazení rotační osy pod 360°', 97: 'Obrábění malých obrysových schodků',
  98: 'Úplné obrábění otevřených rohů obrysu', 99: 'Volání cyklu po bloku (blokové)', 101: 'Automatická výměna za sesterský nástroj zap.',
  102: 'Automatická výměna sesterského nástroje vyp.', 103: 'Snížení posuvu při zanořování (M103 F..)', 104: 'Opětovná aktivace posledního vztažného bodu',
  105: 'Obrábění s druhým faktorem kv', 106: 'Obrábění s prvním faktorem kv', 107: 'Potlačení chybového hlášení u sesterských nástrojů',
  108: 'Zrušení M107', 109: 'Konstantní posuv na břitu na obloucích', 110: 'Konstantní posuv jen na vnitřních obloucích', 111: 'Zrušení M109/M110',
  112: 'Vkládání přechodových oblouků (starší)', 113: 'Zrušení M112', 114: 'Automatická korekce geometrie při naklápění', 115: 'Zrušení M114',
  116: 'Posuv rotačních os v mm/min', 117: 'Zrušení M116', 118: 'Superpozice ručního kolečka během programu', 120: 'Předvídání obrysu s korekcí (LOOK AHEAD)',
  126: 'Pojezd rotačních os optimalizovanou dráhou', 127: 'Zrušení M126', 128: 'Zachování polohy špičky nástroje (TCPM)', 129: 'Zrušení M128',
  130: 'Přímka v nenaklopeném systému', 134: 'Přesné zastavení na netangenciálních přechodech', 135: 'Zrušení M134', 136: 'Posuv F v mm/ot',
  137: 'Zrušení M136', 138: 'Výběr naklápěcích os', 140: 'Odjetí od obrysu ve směru osy nástroje (M140 MB…)', 141: 'Potlačení dotykové sondy',
  142: 'Smazání modálních programových informací', 143: 'Smazání základního natočení', 144: 'Zohlednění kinematiky v poloze', 145: 'Zrušení M144',
  148: 'Automatické odjetí při NC stop (LIFTOFF)', 149: 'Zrušení M148', 197: 'Zaoblení rohů (TNC 640)',
};

export const CYCLES = {
  1: 'Hluboké vrtání (starý)', 2: 'Řezání závitu (starý)', 4: 'Frézování kapsy (starý)', 5: 'Kruhová kapsa (starý)',
  7: 'Posunutí nulového bodu', 8: 'Zrcadlení', 9: 'Časová prodleva', 10: 'Natočení', 11: 'Změna měřítka', 12: 'Volání programu', 13: 'Orientace vřetena',
  14: 'Obrys (SL)', 19: 'Naklopení roviny obrábění', 20: 'Data obrysu (SL)', 21: 'Předvrtání (SL)', 22: 'Hrubování (SL)', 23: 'Dokončení dna (SL)',
  24: 'Dokončení stěn (SL)', 25: 'Otevřený obrys', 26: 'Změna měřítka pro osy', 27: 'Plášť válce', 32: 'Tolerance',
  200: 'Vrtání', 201: 'Vystružování', 202: 'Vyvrtávání', 203: 'Univerzální vrtání', 204: 'Zpětné zahlubování', 205: 'Univerzální hluboké vrtání',
  206: 'Řezání závitu s vyrovnávací hlavou', 207: 'Řezání závitu bez vyrovnávací hlavy', 208: 'Frézování otvorů (šroubovice)', 209: 'Řezání závitu s lomem třísky',
  220: 'Rastr bodů na kruhu', 221: 'Rastr bodů v řadách', 225: 'Gravírování', 230: 'Řádkování', 232: 'Čelní frézování', 240: 'Vystředění',
  241: 'Vrtání jedním břitem', 247: 'Nastavení vztažného bodu', 251: 'Pravoúhlá kapsa', 252: 'Kruhová kapsa', 253: 'Frézování drážky',
  254: 'Kruhová drážka', 256: 'Pravoúhlý čep', 257: 'Kruhový čep', 262: 'Frézování závitu', 263: 'Frézování závitu se zahloubením',
  264: 'Vrtací frézování závitu', 265: 'Šroubovicové vrtací frézování závitu', 267: 'Frézování vnějšího závitu', 270: 'Data obrysového tahu',
  271: 'OCM data obrysu', 272: 'OCM hrubování', 273: 'OCM dokončení dna', 274: 'OCM dokončení stěn', 275: 'Trochoidální drážka',
};

export const Q_PARAMS = {
  200: 'Bezpečná vzdálenost (přírůstkově od povrchu)', 201: 'Hloubka (přírůstkově od povrchu, záporná)', 202: 'Hloubka přísuvu',
  203: 'Souřadnice povrchu obrobku', 204: '2. bezpečná vzdálenost', 205: 'Minimální hloubka přísuvu', 206: 'Posuv přísuvu do hloubky',
  207: 'Posuv frézování', 208: 'Posuv vyjetí', 209: 'Počet lomů třísky', 210: 'Časová prodleva nahoře', 211: 'Časová prodleva dole',
  212: 'Úbytek přísuvu', 213: 'Počet lomů třísky před vyjetím', 214: 'Směr vyjetí', 215: 'Rozsah obrábění (0 = hrubování i dokončení)',
  216: 'Střed 1. osy', 217: 'Střed 2. osy', 218: 'Délka (1. strana)', 219: 'Šířka (2. strana)', 220: 'Rádius rohu', 221: 'Přídavek 1. osa',
  223: 'Průměr kruhu', 224: 'Úhel natočení', 225: 'Startovní bod 1. osy', 226: 'Startovní bod 2. osy', 237: 'Rozteč v 1. ose', 238: 'Rozteč ve 2. ose',
  239: 'Stoupání závitu', 241: 'Počet obrábění', 242: 'Počet sloupců', 243: 'Počet řádků', 244: 'Průměr roztečné kružnice',
  245: 'Startovní úhel', 246: 'Koncový úhel', 247: 'Úhlová rozteč', 253: 'Posuv předpolohování', 255: 'Přesné zastavení / prodleva',
  256: 'Hodnota vyjetí při lomu třísky', 301: 'Najetí na bezpečnou výšku (0 = bezp. vzdál., 1 = 2. bezp. vzdál.)', 334: 'Přísuv na šroubovici',
  335: 'Jmenovitý průměr', 338: 'Přísuv při dokončování', 342: 'Průměr předvrtání', 343: 'Volba průměr/hloubka', 344: 'Průměr (vystředění)',
  351: 'Způsob frézování (+1 sousledné, -1 nesousledné)', 365: 'Způsob pojezdu (0 přímka, 1 kruh)', 366: 'Zanořování (0 kolmo, 1 šroubovice, 2 kývavě)',
  367: 'Poloha kapsy vůči nástroji', 368: 'Přídavek na stěnu', 369: 'Přídavek na dno', 370: 'Faktor překrytí dráhy', 385: 'Posuv dokončování',
  395: 'Vztažná hloubka', 424: 'Rozměr polotovaru 1', 425: 'Rozměr polotovaru 2', 437: 'Startovní poloha (čep)', 439: 'Vztah posuvu',
  1: 'Hloubka frézování (SL)', 2: 'Faktor překrytí (SL)', 3: 'Přídavek na stěnu (SL)', 4: 'Přídavek na dno (SL)', 5: 'Souřadnice povrchu (SL)',
  6: 'Bezpečná vzdálenost (SL)', 7: 'Bezpečná výška (SL)', 8: 'Rádius zaoblení (SL)', 9: 'Smysl otáčení (SL)', 10: 'Hloubka přísuvu (SL)',
  11: 'Posuv přísuvu (SL)', 12: 'Posuv hrubování (SL)', 13: 'Hrubovací nástroj (SL)', 14: 'Přídavek na dokončení (SL)', 18: 'Předhrubovací nástroj (SL)', 19: 'Posuv kývání (SL)',
};

const FUNCS = {
  L: 'L – přímka (lineární pohyb)', LP: 'LP – přímka v polárních souřadnicích (PR, PA od pólu CC)', C: 'C – kruhový oblouk kolem středu CC',
  CC: 'CC – střed kruhu / pól', CR: 'CR – kruhový oblouk s poloměrem (R+ ≤ 180°, R- > 180°)', CT: 'CT – kruhový oblouk s tangenciálním napojením',
  CP: 'CP – kruhový oblouk v polárních souřadnicích', RND: 'RND – zaoblení rohu', CHF: 'CHF – sražení rohu', APPR: 'APPR – najetí na obrys',
  DEP: 'DEP – odjetí od obrysu', FPOL: 'FPOL – pól pro volné programování FK', FL: 'FL – přímka FK', FLT: 'FLT – tečná přímka FK',
  FC: 'FC – kruh FK', FCT: 'FCT – tečný kruh FK', LBL: 'LBL – návěští (LBL 0 = konec podprogramu)', 'CALL LBL': 'CALL LBL – volání podprogramu / opakování (REP)',
  'TOOL CALL': 'TOOL CALL – vyvolání nástroje (číslo/název, osa, S otáčky, F posuv, DL/DR delta)', 'TOOL DEF': 'TOOL DEF – předvolba nástroje',
  'BLK FORM': 'BLK FORM – definice polotovaru (0.1 = MIN bod, 0.2 = MAX bod)', 'BEGIN PGM': 'BEGIN PGM – začátek programu (název, jednotky)',
  'END PGM': 'END PGM – konec programu', 'CYCL DEF': 'CYCL DEF – definice cyklu', 'CYCL CALL': 'CYCL CALL – volání cyklu (POS, PAT)',
  'CALL PGM': 'CALL PGM – volání externího programu', 'PATTERN DEF': 'PATTERN DEF – definice rastru bodů', STOP: 'STOP – zastavení programu',
  FN: 'FN – funkce Q parametrů', PLANE: 'PLANE – naklopení roviny obrábění', 'TRANS DATUM': 'TRANS DATUM – posunutí nulového bodu',
};

/** Popis slova (tokenu) a bloku. Vrací { title, items:[{k, v}], edit:{from,to,addr,value} }. */
export function describe(lineText, col) {
  const code = lineText.replace(/;.*$/, '');
  const comment = (/;(.*)$/.exec(lineText) || [])[1];
  const body = code.replace(/^\s*\/?\s*\d+\s*\/?\s*/, '');
  const up = body.toUpperCase();
  const items = [];
  let title = '';
  let m;
  if ((m = /^(CALL LBL|TOOL CALL|TOOL DEF|BLK FORM|BEGIN PGM|END PGM|CYCL DEF|CYCL CALL|CALL PGM|PATTERN DEF|TRANS DATUM|PLANE)/.exec(up))) title = FUNCS[m[1]] || m[1];
  else if ((m = /^\*/.exec(up))) title = 'Strukturní komentář (členění programu)';
  else if ((m = /^(LP|L|CC|CR|CT|CP|C|RND|CHF|APPR|DEP|FPOL|FLT|FL|FCT|FC|LBL|STOP|FN)\b/.exec(up))) title = FUNCS[m[1]];
  else if (/^Q[LR]?\d+\s*=/.test(up)) title = 'Přiřazení Q parametru (vzorec)';
  else if (/^\s*Q\d+\s*=/.test(code)) title = 'Parametr cyklu';
  if ((m = /^CYCL DEF\s+(\d+)/.exec(up))) title = 'CYCL DEF ' + m[1] + ' – ' + (CYCLES[+m[1]] || 'cyklus');
  if (/^\s*\/|^\s*\d+\s*\//.test(code)) items.push({ k: '/', v: 'Blok se přeskočí při zapnutém přeskakování bloků' });
  // slovo pod kurzorem
  const re = /"[^"]*"|\S+/g;
  let tok = null;
  while ((m = re.exec(lineText))) { if (col >= m.index && col <= m.index + m[0].length) { tok = { t: m[0], from: m.index, to: m.index + m[0].length }; break; } }
  let edit = null;
  if (tok && !(comment && tok.from >= lineText.indexOf(';'))) {
    const t = tok.t.toUpperCase();
    let d = null;
    if ((m = /^M(\d+)$/.exec(t))) d = 'M' + m[1] + ' – ' + (M_CODES[+m[1]] || 'přídavná funkce stroje');
    else if (t === 'FMAX') d = 'FMAX – rychloposuv (platí jen v tomto bloku)';
    else if (t === 'FAUTO') d = 'FAUTO – posuv z TOOL CALL';
    else if ((m = /^F([UZ]?)([+-]?[\d.]+)$/.exec(t))) d = m[1] === 'U' ? 'FU – posuv na otáčku [mm/ot]' : m[1] === 'Z' ? 'FZ – posuv na zub [mm/zub]' : 'F – posuv [mm/min]';
    else if ((m = /^S([+-]?[\d.]+)$/.exec(t))) d = 'S – otáčky vřetena [ot/min]';
    else if ((m = /^(I?)([XYZ])([+-]?[\d.]+|[+-]?Q[LR]?\d+)$/.exec(t))) d = (m[1] ? 'Přírůstková' : 'Absolutní') + ' souřadnice ' + m[2];
    else if ((m = /^(I?)(PA|PR)/.exec(t))) d = (m[2] === 'PA' ? 'Polární úhel' : 'Polární rádius') + (m[1] ? ' (přírůstkově)' : '');
    else if (t === 'R0') d = 'R0 – bez korekce rádiusu';
    else if (t === 'RL') d = 'RL – korekce rádiusu vlevo od obrysu';
    else if (t === 'RR') d = 'RR – korekce rádiusu vpravo od obrysu';
    else if (/^R[+-]?[\d.]+$/.test(t)) d = 'R – poloměr';
    else if (t === 'DR+') d = 'DR+ – kruh proti směru hodin';
    else if (t === 'DR-') d = 'DR- – kruh ve směru hodin';
    else if ((m = /^Q[LR]?(\d+)(=|$)/.exec(t))) d = 'Q' + m[1] + (Q_PARAMS[+m[1]] ? ' – ' + Q_PARAMS[+m[1]] : ' – Q parametr');
    else if (/^(LEN|CCA)/.test(t)) d = t.startsWith('LEN') ? 'LEN – délka najetí/odjetí' : 'CCA – středový úhel';
    else if (/^\d+$/.test(t) && tok.from === lineText.search(/\d/)) d = 'Číslo bloku';
    if (d) items.unshift({ k: tok.t, v: d });
    const nm = /^(I?[A-Z]+|Q[LR]?\d+\s*=\s*)([+-]?)(\d*\.?\d+)$/i.exec(tok.t);
    if (nm && !/^\d/.test(tok.t)) edit = { from: tok.from, to: tok.to, prefix: nm[1], value: (nm[2] === '-' ? '-' : '') + nm[3], signed: nm[2] !== '' };
  }
  if (comment && comment.trim()) items.push({ k: ';', v: comment.trim() });
  return { title, items, edit };
}
