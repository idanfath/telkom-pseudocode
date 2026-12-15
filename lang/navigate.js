// Navigation: go to definition, find references, hover, outline. No VS Code import.
// Like rename, these are lookups in what the analyzer already recorded: model.refs maps
// every written name to its declaration, and each declaration knows its type.
//   definitionAt(text, line, char) -> Span | null
//   referencesAt(text, line, char, includeDeclaration = true) -> Span[]
//   hoverAt(text, line, char) -> {range: Span, code: string, note: string} | null
//   documentSymbols(text) -> OutlineItem[]
// None of them throw: any failure means "nothing here".
'use strict';
const { analyzeProgram } = require('./analyzer');
const { m, kindName } = require('./messages');
const T = require('./types');

/**
 * @typedef {import('./parser').Span} Span
 * @typedef {{name: string, detail: string, kind: 'program'|'function'|'procedure'|'var'|'const'|'type',
 *   range: {line: number, col: number, endLine: number, endCol: number}, selection: Span, children: OutlineItem[]}} OutlineItem
 */

const safe = (fn, fallback) => (...a) => { try { return fn(...a); } catch { return fallback; } };

function hitAt(model, line, char) {
  return model.refs.find(r => r.line === line && char >= r.col && char <= r.endCol) || null;
}
// where a declared name is introduced
const declSpan = (sym) => sym.span || (sym.unit && sym.unit.nameSpan) || null;
const plainSpan = (s) => ({ line: s.line, col: s.col, endCol: s.endCol });

function definitionAt(text, line, char) {
  const hit = hitAt(analyzeProgram(text), line, char);
  const span = hit && declSpan(hit.target);
  return span ? plainSpan(span) : null;
}

function referencesAt(text, line, char, includeDeclaration = true) {
  const hit = hitAt(analyzeProgram(text), line, char);
  if (!hit) return [];
  const decl = declSpan(hit.target);
  const seen = new Set();
  return hit.target.refs
    .filter(r => includeDeclaration || !decl || r.line !== decl.line || r.col !== decl.col)
    .filter(r => { const k = `${r.line}:${r.col}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .map(plainSpan)
    .sort((a, b) => a.line - b.line || a.col - b.col);
}

// ---------- describing declarations ----------
function literal(v) {
  if (!v) return '?';
  if (v.type.k === 'string') return JSON.stringify(v.value);
  if (v.type.k === 'char') return `'${v.value}'`;
  return String(v.value);
}
const srcOf = (rawLines, node) => (node && node.span && node.k !== 'bad' ? (rawLines[node.span.line] || '').slice(node.span.col, node.span.endCol).trim() : '?');
// a subprogram header as written, so parameter types keep their declared names
function signature(sub, rawLines) {
  const u = sub.unit;
  const params = u.params.map(p => (p.mode ? `${p.mode} ` : '') + `${p.name} : ${srcOf(rawLines, p.type)}`).join(', ');
  return `${u.kind} ${u.name}(${params})` + (u.kind === 'function' ? ` -> ${srcOf(rawLines, u.retType)}` : '');
}
// a type declaration as written, so aliases such as Infotype keep their names
function typeBody(sym, rawLines) {
  const node = sym.node;
  if (!node) return T.describe(sym.resolved || T.UNKNOWN);
  if (node.k !== 'struct') return srcOf(rawLines, node);
  const fields = node.fields.map(f => `  ${f.name} : ${srcOf(rawLines, f.type)}`);
  return fields.length ? `<\n${fields.join(',\n')}\n>` : '< >';
}
// the type of a variable, constant or parameter as written in its declaration
function declaredType(sym, rawLines) {
  const u = sym.unit;
  const node = u && (sym.kind === 'param' ? u.params : u.decls).find(d => d.name === sym.name && d.span === sym.span);
  const text = node && node.type && node.type.k !== 'bad' ? srcOf(rawLines, node.type) : '';
  return text || T.describe(sym.value ? sym.value.type : sym.type);
}
function where(sym) {
  if (!sym.unit) return '';
  return sym.unit.kind === 'program' ? m`global, declared in the program` : m`local to ${kindName(sym.unit.kind)} ${sym.unit.name}`;
}
/** @returns {{code: string, note: string}} */
function describeSym(sym, rawLines) {
  switch (sym.kind) {
    case 'var': return { code: `${sym.name} : ${declaredType(sym, rawLines)}`, note: m`Variable, ${where(sym)}` };
    case 'const': return { code: `constant ${sym.name} : ${declaredType(sym, rawLines)} = ${literal(sym.value)}`, note: m`Constant, ${where(sym)}` };
    case 'param': return { code: `${sym.unit.kind === 'procedure' ? sym.mode + ' ' : ''}${sym.name} : ${declaredType(sym, rawLines)}`, note: m`Parameter of ${kindName(sym.unit.kind)} ${sym.unit.name}` };
    case 'loopvar': return { code: `${sym.name} : integer`, note: m`Loop variable that is not declared in kamus` };
    case 'type': return { code: `type ${sym.name} : ${typeBody(sym, rawLines)}`, note: m`Type, ${where(sym)}` };
    case 'sub': return { code: signature(sym, rawLines), note: sym.unit.kind === 'function' ? m`Function` : m`Procedure` };
    case 'program': return { code: `program ${sym.name}`, note: m`Program` };
  }
  return { code: sym.name, note: '' };
}

function hoverAt(text, line, char) {
  const model = analyzeProgram(text);
  const hit = hitAt(model, line, char);
  if (!hit) return null;
  return { range: plainSpan(hit), ...describeSym(hit.target, model.ast.rawLines) };
}

// ---------- outline ----------
function documentSymbols(text) {
  const model = analyzeProgram(text);
  const { rawLines } = model.ast;
  const items = [];
  for (const u of model.ast.units) {
    if (!u.nameSpan) continue;
    const scope = model.scopes.get(u);
    const children = [];
    for (const d of u.decls) {
      if (d.dup) continue;
      const sym = d.kind === 'type' ? model.typeTable.get(d.name) : scope.syms.get(d.name);
      if (!sym) continue;
      const end = d.kind === 'type' && d.type.k === 'struct' ? structEnd(rawLines, d.line) : d.line;
      children.push({
        name: d.name, kind: d.kind, detail: d.kind === 'type' ? (sym.resolved && sym.resolved.k === 'struct' ? 'struct' : T.describe(sym.resolved || T.UNKNOWN)) : T.describe(sym.type),
        range: { line: d.line, col: 0, endLine: end, endCol: (rawLines[end] || '').length },
        selection: plainSpan(d.span), children: [],
      });
    }
    items.push({
      name: u.name, kind: u.kind, detail: u.sub ? signature(u.sub, rawLines).replace(/^\w+ \w+/, '') : '',
      range: { line: u.startLine, col: 0, endLine: u.endLine, endCol: (rawLines[u.endLine] || '').length },
      selection: plainSpan(u.nameSpan), children,
    });
  }
  return items;
}
// a struct type declaration runs to the line holding its closing '>'
function structEnd(rawLines, start) {
  for (let n = start; n < rawLines.length && n < start + 200; n++) if (/^\s*>/.test(rawLines[n]) || (n === start && />\s*$/.test(rawLines[n]))) return n;
  return start;
}

module.exports = {
  definitionAt: safe(definitionAt, null),
  referencesAt: safe(referencesAt, []),
  hoverAt: safe(hoverAt, null),
  documentSymbols: safe(documentSymbols, []),
  raw: { definitionAt, referencesAt, hoverAt, documentSymbols }, // the throwing versions, for tests
};
