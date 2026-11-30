// KlarView – zvýraznění syntaxe Heidenhain Klartext pro CodeMirror 6
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Tag } from '@lezer/highlight';
import { EditorView } from '@codemirror/view';

export const T = {
  blocknum: Tag.define(), comment: Tag.define(), structure: Tag.define(), keyword: Tag.define(),
  pathfn: Tag.define(), fmax: Tag.define(), feed: Tag.define(), mfunc: Tag.define(), mend: Tag.define(),
  axisX: Tag.define(), axisY: Tag.define(), axisZ: Tag.define(), axisOther: Tag.define(),
  spindle: Tag.define(), comp: Tag.define(), dir: Tag.define(), qparam: Tag.define(),
  number: Tag.define(), string: Tag.define(), tool: Tag.define(), cycle: Tag.define(), label: Tag.define(), skipmark: Tag.define(),
};

const KEYWORDS = /^(BEGIN\s+PGM|END\s+PGM|BLK\s+FORM|TOOL\s+DEF|PATTERN\s+DEF|CONTOUR\s+DEF|SEL\s+\w+|CALL\s+PGM|PLANE\s+\w+|TRANS\s+\w+|FUNCTION\s+\w+|STOP|DECLARE\s+\w+|FN\s*\d+\s*:?|IF|GOTO|REP|EQU|NE|GT|LT|SYSREAD|DIV|LEN|ANG|APPR\s+\w+|DEP\s+\w+|MM|INCH)\b/;
const PATHFN = /^(LP|L|CC|CR|CT|CP|C|RND|CHF|FPOL|FLT|FL|FCT|FC|FSELECT)\b/;

const parser = {
  name: 'klartext',
  startState: () => ({ first: true, head: true, inQ: false }),
  token(stream, st) {
    if (stream.sol()) { st.first = true; st.head = true; }
    if (stream.eatSpace()) return null;
    const ch = stream.peek();
    if (ch === ';') { stream.skipToEnd(); return 'comment'; }
    if (ch === '~') { stream.next(); return 'comment'; }
    if (st.first && ch === '/') { stream.next(); return 'skipmark'; }
    if (st.first && stream.match(/^\d+(?=\s|$)/)) { st.first = false; return 'blocknum'; }
    st.first = false;
    if (st.head && ch === '/') { stream.next(); return 'skipmark'; }
    if (st.head && ch === '*') { stream.skipToEnd(); return 'structure'; }
    const wasHead = st.head;
    st.head = false;
    if (ch === '"') { stream.next(); stream.match(/^[^"]*"?/); return 'string'; }
    if (stream.match(/^TOOL\s+CALL\b/)) return 'tool';
    if (stream.match(/^CYCL\s+(DEF|CALL)(\s+(PAT|POS))?\b/)) return 'cycle';
    if (stream.match(/^(CALL\s+)?LBL\b/)) return 'label';
    if (stream.match(/^FMAX\b/)) return 'fmax';
    if (stream.match(/^M(30|2|0|1)\b/)) return 'mend';
    if (stream.match(/^M\d+\b/)) return 'mfunc';
    if (stream.match(KEYWORDS)) return 'keyword';
    if (wasHead && stream.match(PATHFN)) return 'pathfn';
    if (stream.match(/^F(AUTO|U|Z)?(?=[+-]?[\d.Q]|\b)[+-]?(\d*\.?\d+|Q[LR]?\d+)?/)) return 'feed';
    if (stream.match(/^S[+-]?(\d*\.?\d+|Q[LR]?\d+)/)) return 'spindle';
    if (stream.match(/^(R0|RL|RR)\b/)) return 'comp';
    if (stream.match(/^DR[+-]/)) return 'dir';
    if (stream.match(/^I?X(?=[+-]|\d|Q|\b)[+-]?(\d*\.?\d+|Q[LR]?\d+)?/)) return 'axisX';
    if (stream.match(/^I?Y(?=[+-]|\d|Q|\b)[+-]?(\d*\.?\d+|Q[LR]?\d+)?/)) return 'axisY';
    if (stream.match(/^I?Z(?=[+-]|\d|Q|\b)[+-]?(\d*\.?\d+|Q[LR]?\d+)?/)) return 'axisZ';
    if (stream.match(/^(I?(PA|PR|A|B|C|U|V|W)|CC[XYZ]|R|LEN|CCA|MB|ROT|IROT|SCL)[+-]?(\d*\.?\d+|Q[LR]?\d+)/)) return 'axisOther';
    if (stream.match(/^Q[LRS]?\d+/)) return 'qparam';
    if (stream.match(/^[+-]?\d*\.?\d+/)) return 'number';
    stream.next();
    return null;
  },
  tokenTable: T,
  languageData: { commentTokens: { line: ';' } },
};

export const klartext = StreamLanguage.define(parser);

export const klartextHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: T.blocknum, color: 'var(--hl-blocknum)' },
  { tag: T.comment, color: 'var(--hl-comment)', fontStyle: 'italic' },
  { tag: T.structure, color: 'var(--hl-structure)', fontWeight: '700', fontStyle: 'italic' },
  { tag: T.keyword, color: 'var(--hl-keyword)', fontWeight: '600' },
  { tag: T.tool, color: 'var(--hl-tool)', fontWeight: '700', backgroundColor: 'var(--hl-tool-bg)' },
  { tag: T.cycle, color: 'var(--hl-cycle)', fontWeight: '700' },
  { tag: T.label, color: 'var(--hl-label)', fontWeight: '700' },
  { tag: T.pathfn, color: 'var(--hl-pathfn)', fontWeight: '700' },
  { tag: T.fmax, color: 'var(--hl-fmax)', fontWeight: '700', backgroundColor: 'var(--hl-fmax-bg)', borderRadius: '3px' },
  { tag: T.feed, color: 'var(--hl-feed)', fontWeight: '600' },
  { tag: T.mfunc, color: 'var(--hl-m)', fontWeight: '700' },
  { tag: T.mend, color: 'var(--hl-mend)', fontWeight: '700', backgroundColor: 'var(--hl-mend-bg)' },
  { tag: T.axisX, color: 'var(--hl-x)' },
  { tag: T.axisY, color: 'var(--hl-y)' },
  { tag: T.axisZ, color: 'var(--hl-z)' },
  { tag: T.axisOther, color: 'var(--hl-axis)' },
  { tag: T.spindle, color: 'var(--hl-spindle)', fontWeight: '600' },
  { tag: T.comp, color: 'var(--hl-comp)' },
  { tag: T.dir, color: 'var(--hl-comp)', fontWeight: '700' },
  { tag: T.qparam, color: 'var(--hl-q)', fontWeight: '600' },
  { tag: T.number, color: 'var(--hl-number)' },
  { tag: T.string, color: 'var(--hl-string)' },
  { tag: T.skipmark, color: '#fff', backgroundColor: '#7c3aed', fontWeight: '700', borderRadius: '2px' },
]));

export const editorTheme = dark => EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--ed-font, 14px)', backgroundColor: 'var(--ed-bg)', color: 'var(--ed-fg)' },
  '.cm-scroller': { fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace', lineHeight: '1.5' },
  '.cm-gutters': { backgroundColor: 'var(--ed-gutter)', color: 'var(--ed-gutter-fg)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-active)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ed-active)' },
  '.cm-picked': { backgroundColor: 'var(--ed-picked) !important', boxShadow: 'inset 3px 0 0 var(--ed-picked-bar)' },
  '.cm-warnline': { textDecoration: 'underline wavy rgba(255,170,0,.7)', textUnderlineOffset: '3px' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--ed-cursor)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--ed-sel) !important' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--fg)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-searchMatch': { backgroundColor: 'rgba(255,200,0,.25)' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgba(255,140,0,.5)' },
}, { dark });
