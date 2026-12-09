// The formatter: the course's style, never a change in meaning, and formatted code stays put.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { format } = require('./lang/format.js');
const { analyze } = require('./lang/analyzer.js');
const { tokenize } = require('./lang/lexer.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const same = (input, want, msg) => { const got = format(input); ok(got === want, msg, '\n--- got ---\n' + got + '--- want ---\n' + want); };
const lines = (...l) => l.join('\n') + '\n';

// indentation, keyword case, spacing
same(
  lines('PROGRAM t', 'Kamus', 'a,b:integer', 'Algoritma', 'a=1', 'b=a*-2+(3-1)', 'output( "x",a )', 'ENDPROGRAM'),
  lines('program t', 'kamus', '  a, b : integer', 'algoritma', '  a = 1', '  b = a * -2 + (3 - 1)', '  output("x", a)', 'endprogram'),
  'indents sections, lowercases keywords, spaces operators');

// blocks
same(
  lines('program t', 'kamus', 'i : integer', 'algoritma', 'if i>0 then', 'output(i)', 'else if i==0 then', 'output(0)', 'else', 'output(-i)', 'endif',
    'for i=1 to 3 do', 'while i<3 do', 'i=i+1', 'endwhile', 'endfor', 'repeat', 'i=i-1', 'until i<=0', 'endprogram'),
  lines('program t', 'kamus', '  i : integer', 'algoritma', '  if i > 0 then', '    output(i)', '  else if i == 0 then', '    output(0)', '  else', '    output(-i)', '  endif',
    '  for i = 1 to 3 do', '    while i < 3 do', '      i = i + 1', '    endwhile', '  endfor', '  repeat', '    i = i - 1', '  until i <= 0', 'endprogram'),
  'if / else if / else, nested loops, repeat-until');

// case: labels one step in, their statements two
same(
  lines('program t', 'kamus', 'n : integer', 'algoritma', 'case n of', '1:', 'output("satu")', '2 : output("dua")', 'else :', 'output("lain")', 'endcase', 'endprogram'),
  lines('program t', 'kamus', '  n : integer', 'algoritma', '  case n of', '    1:', '      output("satu")', '    2: output("dua")', '    else:', '      output("lain")', '  endcase', 'endprogram'),
  'case labels and branches');

// records, ranges, pointers, address-of, header arrows
same(
  lines('program t', 'kamus', 'constant MAX:integer=3', 'type P:<', 'x:integer,', 'next : pointer to P', '>', 'arr : array [0..MAX-1] of integer', 'umur:integer[0..100]', 'q : pointer to P',
    'algoritma', 'allocate(q)', 'q->x=1', 'q -> next = NIL', 'output(&umur)', 'deallocate(q)', 'endprogram', '',
    'function f(a: integer, b : integer)->integer', 'algoritma', 'return a+b', 'endfunction'),
  lines('program t', 'kamus', '  constant MAX : integer = 3', '  type P : <', '    x : integer,', '    next : pointer to P', '  >', '  arr : array[0..MAX-1] of integer', '  umur : integer[0..100]', '  q : pointer to P',
    'algoritma', '  allocate(q)', '  q->x = 1', '  q->next = NIL', '  output(&umur)', '  deallocate(q)', 'endprogram', '',
    'function f(a: integer, b : integer) -> integer', 'algoritma', '  return a + b', 'endfunction'),
  'records, ranges, pointer fields, header spacing kept');

// comments, multi-line comments untouched inside, blank lines
same(
  lines('', '', 'program t', '{ header }', '', 'kamus', '', '  n : integer  { count }', '', 'algoritma', '   { a note', '      kept as written }', 'n = 1', '', '', 'output(n)', '', 'endprogram', '', '', ''),
  lines('program t', '{ header }', 'kamus', '  n : integer { count }', 'algoritma', '  { a note', '      kept as written }', '  n = 1', '', '  output(n)', 'endprogram'),
  'comments kept, blank lines only where the checker allows them');

// CRLF stays CRLF, a BOM goes
ok(format('﻿program t\r\nkamus\r\nalgoritma\r\nendprogram\r\n') === 'program t\r\nkamus\r\nalgoritma\r\nendprogram\r\n', 'keeps CRLF line endings');

// a line the lexer cannot read keeps its own text and is only re-indented
same(lines('program t', 'kamus', 'algoritma', 'x = 2 ^ 3', 'output("open', 'endprogram'),
  lines('program t', 'kamus', 'algoritma', '  x = 2 ^ 3', '  output("open', 'endprogram'), 'lines with lexer errors keep their spacing');

// every sample: formatted twice is formatted once, tokens and problems unchanged
const samples = [];
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.pseudo') && samples.push(join(d, e.name)); };
walk(join(root, 'samples'));
const toks = (t) => tokenize(t).lines.flat().map(k => k.kind + ':' + k.text).join(' ');
const probs = (t) => analyze(t).map(d => d.msg).filter(m => !/^Blank line|^Keywords are lowercase/.test(m)).sort().join('\n');
for (const f of samples) {
  const src = readFileSync(f, 'utf8');
  const once = format(src);
  ok(format(once) === once, `idempotent: ${f.slice(root.length + 1)}`);
  ok(toks(once) === toks(src), `same tokens: ${f.slice(root.length + 1)}`);
  ok(probs(once) === probs(src), `same problems: ${f.slice(root.length + 1)}`, '\n' + probs(src) + '\n---\n' + probs(once));
}

if (fails) { console.error(`\n${fails} format check(s) failed`); process.exit(1); }
console.log('\nAll format checks passed.');
