// Go to definition, find references, hover and outline (lang/navigate.js, no VS Code needed).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { definitionAt, referencesAt, hoverAt, documentSymbols } = require('./lang/navigate.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const list = readFileSync(join(root, 'samples/linkedlist.pseudo'), 'utf8');
const at = (text, needle, nth = 0, offset = 0) => { // position of the nth occurrence of needle
  const lines = text.split('\n');
  let seen = 0;
  for (let l = 0; l < lines.length; l++) for (let c = lines[l].indexOf(needle); c !== -1; c = lines[l].indexOf(needle, c + 1)) if (seen++ === nth) return [l, c + offset];
  throw new Error(`no ${needle} #${nth}`);
};
const S = (s) => s && `${s.line}:${s.col}-${s.endCol}`;

// definition: a use leads to the declaration, wherever it is
ok(S(definitionAt(list, ...at(list, 'Create_List(L)'))) === '50:10-21', 'a procedure call goes to its header');
ok(S(definitionAt(list, ...at(list, 'p = New_Element'))) === '21:2-3', 'a variable goes to its kamus line');
ok(S(definitionAt(list, ...at(list, 'MAX-1'))) === '2:11-14', 'a constant in an array bound goes to the constant');
ok(S(definitionAt(list, ...at(list, 'pointer to ElmList', 0, 11))) === '10:7-14', 'a type name goes to the type');
ok(definitionAt(list, ...at(list, 'algoritma')) === null, 'nothing on a keyword');
ok(definitionAt(list, ...at(list, '"char:"', 0, 2)) === null, 'nothing inside a string');
{ // shadowing: a function's own p is a different p
  const [l, c] = at(list, 'p : Address', 1);
  const uses = referencesAt(list, l, c + 0);
  ok(uses.length > 1 && uses.every(u => u.line > 58 && u.line < 68), 'references of a local stay inside its function', JSON.stringify(uses));
}

// references
{
  const all = referencesAt(list, ...at(list, 'type Address', 0, 5));
  const noDecl = referencesAt(list, ...at(list, 'type Address', 0, 5), false);
  ok(all.length === noDecl.length + 1 && !noDecl.some(r => r.line === 9), 'references with and without the declaration', JSON.stringify(all));
  ok(JSON.stringify(all) === JSON.stringify([...all].sort((a, b) => a.line - b.line || a.col - b.col)), 'references come in source order');
}

// hover: declarations as written, aliases kept
const H = (needle, nth = 0, offset = 0) => { const h = hoverAt(list, ...at(list, needle, nth, offset)); return h && h.code; };
ok(H('p = New_Element') === 'p : Address', 'hover: a variable shows its declared type');
ok(H('MAX-1') === 'constant MAX : integer = 100', 'hover: a constant shows its value');
ok(H('Create_List(L)') === 'procedure Create_List(in/out L : List)', 'hover: a procedure shows its header with modes');
ok(H('New_Element(42)') === 'function New_Element(data : Infotype) -> Address', 'hover: a function shows its header and return type');
ok(H('ElmList : <', 0) === 'type ElmList : <\n  info : Infotype,\n  next : Address\n>', 'hover: a struct shows its fields');
ok(H('in/out L', 0, 7) === 'in/out L : List', 'hover: a parameter shows its mode');
ok(H('demo_list') === 'program demo_list', 'hover: the program name');
{
  const h = hoverAt(list, ...at(list, 'p : Address', 1));
  ok(h && h.note === 'Variable, local to function New_Element', 'hover: says where a local lives', JSON.stringify(h));
}

// outline
{
  const syms = documentSymbols(list);
  ok(JSON.stringify(syms.map(s => `${s.kind} ${s.name}`)) === JSON.stringify(['program demo_list', 'procedure Create_List', 'function New_Element', 'function search']), 'outline lists every unit', JSON.stringify(syms.map(s => s.name)));
  const prog = syms[0];
  ok(prog.range.line === 0 && prog.range.endLine === 48 && S(prog.selection) === '0:8-17', 'a unit spans header to end keyword');
  const mhs = prog.children.find(c => c.name === 'Mahasiswa');
  ok(mhs && mhs.kind === 'type' && mhs.range.line === 4 && mhs.range.endLine === 7, 'a struct type spans its fields', JSON.stringify(mhs));
  ok(prog.children.find(c => c.name === 'p').detail === 'pointer to ElmList', 'kamus entries carry their type');
  ok(syms[2].detail === '(data : Infotype) -> Address', 'a function carries its signature');
}

// half-typed or broken code never throws
for (const text of ['', 'program', 'program x\nkamus\n  a : \nalgoritma\n  a = ', '{ unclosed', 'function f(\n']) {
  ok(Array.isArray(documentSymbols(text)) && Array.isArray(referencesAt(text, 0, 0)) && hoverAt(text, 0, 3) !== undefined && definitionAt(text, 99, 99) === null, `no crash on ${JSON.stringify(text)}`);
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nAll navigation checks passed.');
