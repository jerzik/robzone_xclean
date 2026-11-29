// Web Worker – interpret běží mimo hlavní vlákno, UI zůstává plynulé i u velkých programů.
import { interpret } from './parser.js';

self.onmessage = e => {
  const { id, text, opts } = e.data;
  let result;
  try {
    result = interpret(text, opts);
  } catch (err) {
    result = interpret('', opts);
    result.warnings.push({ block: 0, line: 0, msg: 'Interní chyba interpretu: ' + err.message });
  }
  const transfer = [result.pts, result.segStart, result.segLen, result.segKind, result.segBlock, result.segTool, result.segFeed, result.segArc, result.segLength, result.lineToBlock, result.blockStart, result.blockEnd, result.blockNum].map(a => a.buffer);
  self.postMessage({ id, result }, transfer);
};
