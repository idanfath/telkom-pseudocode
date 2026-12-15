// Messages in Indonesian: every m`...` in the code has a translation with the same values in it,
// no translation is left over, no message skips m`...`, and the checker, the runner, completion
// and hover really answer in the chosen language.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const lib = require('./lang/index.js');
const id = require('./lang/messages-id.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const read = (f) => readFileSync(join(root, f), 'utf8');

// ---------- the code's templates, as messages.js's keys ----------
const FILES = [...readdirSync(join(root, 'lang')).filter(f => !f.startsWith('messages-')).map(f => `lang/${f}`), 'bin/tpseudo.js', 'extension.js', 'debug-adapter.js'];
/** Reads the template that starts at src[i] (after its opening backtick): its key, and where it ends. */
function template(src, i) {
  let key = '', n = 0;
  for (; src[i] !== '`'; i++) {
    if (i >= src.length) throw new Error('unclosed template');
    if (src[i] === '\\') { i++; key += src[i] === 'n' ? '\n' : src[i]; continue; }
    if (src[i] !== '$' || src[i + 1] !== '{') { key += src[i]; continue; }
    key += `{${n++}}`;
    let depth = 1;
    for (i += 2; ; i++) {
      if (src[i] === '`') i = template(src, i + 1).end;
      else if (src[i] === "'") i = src.indexOf("'", i + 1);
      else if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) break;
    }
  }
  return { key, end: i };
}
const keys = new Map(); // key -> where
for (const f of FILES) {
  const src = read(f).split('\n').map(l => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l)).join('\n');
  for (const hit of src.matchAll(/(?<![\w$`])m`/g)) {
    const at = `${f}:${src.slice(0, hit.index).split('\n').length}`;
    keys.set(template(src, hit.index + 2).key, at);
  }
  // a message written without m
  src.replace(/\bm`[^`]*`/g, 'M').split('\n').forEach((l, n) => {
    if (/(\b(error|warning|note|fail|lineErr|tokErr)\(|new (RTError|SyntaxErr)\()[^;]*?(,|\?|:) (?:`|'[^']*[a-z]{2} |"[^"]*[a-z]{2} )/.test(l)) ok(false, `${f}:${n + 1}: a message without m\`...\``, l.trim());
  });
}
const holes = (s) => [...new Set(s.match(/\{\d\}/g))].sort().join();
const missing = [...keys].filter(([k]) => !(k in id));
ok(missing.length === 0, `all ${keys.size} messages have an Indonesian one`, '\n' + missing.map(([k, at]) => `  ${at}: ${k}`).join('\n'));
const wrong = [...keys].filter(([k]) => k in id && holes(k) !== holes(id[k]));
ok(wrong.length === 0, 'translations use the same values', '\n' + wrong.map(([k]) => `  ${k} / ${id[k]}`).join('\n'));
const extra = Object.keys(id).filter(k => !keys.has(k));
ok(extra.length === 0, 'no leftover translations', '\n' + extra.map(k => `  ${k}`).join('\n'));

// ---------- the same findings in both languages ----------
const inLang = (lang, fn) => { lib.setLanguage(lang); try { return fn(); } finally { lib.setLanguage('en'); } };
const samples = ['samples/bad.pseudo', 'samples/linkedlist.pseudo', 'samples/all-constructs.pseudo', ...readdirSync(join(root, 'samples/run')).map(f => `samples/run/${f}`)];
{
  const where = (d) => `${d.line}:${d.col}:${d.endCol}:${d.sev}`;
  let found = 0;
  const bad = [];
  for (const f of samples) {
    const src = read(f), lines = src.split('\n');
    for (let n = 0; n <= lines.length; n++) { // whole, and with each line missing
      const text = n === lines.length ? src : [...lines.slice(0, n), ...lines.slice(n + 1)].join('\n');
      const en = lib.analyze(text), ind = inLang('id', () => lib.analyze(text));
      found += en.length;
      if (en.map(where).join() !== ind.map(where).join()) bad.push(`${f} without line ${n + 1}: other places`);
      en.forEach((d, i) => { if (ind[i] && d.msg === ind[i].msg) bad.push(`${f} without line ${n + 1}: ${d.msg}`); });
    }
  }
  ok(bad.length === 0, `${found} problems in damaged samples: same places, all translated`, '\n' + bad.slice(0, 10).join('\n'));
}
for (const f of samples.filter(f => /err_/.test(f))) {
  const opts = { ignoreStatic: true, maxSteps: 2000 };
  const en = lib.runProgram(read(f), '', opts), ind = lib.runProgram(read(f), '', { ...opts, lang: 'id' });
  ok(en.error && ind.error && en.error.line === ind.error.line && en.error.msg !== ind.error.msg, `${f}: ${ind.error && ind.error.msg}`, JSON.stringify([en.error, ind.error]));
}
ok(lib.getLanguage() === 'en', 'a run in Indonesian leaves the library in its own language');
lib.setLanguage('xx');
ok(lib.getLanguage() === 'en', 'an unknown language is ignored');

// ---------- everything else that talks ----------
{
  const prog = 'program t\nkamus\n  n : integer\nalgoritma\n  n = 1\n  output(n)\nendprogram\n';
  const hover = inLang('id', () => lib.hoverAt(prog, 4, 2));
  ok(hover.note === 'Variabel, global, dideklarasikan di program', 'hover', JSON.stringify(hover));
  ok(/kata kunci/.test(inLang('id', () => lib.isValidNewName('if'))), 'rename');
  const out = inLang('id', () => lib.getCompletions(prog, 5, 2)).find(i => i.label === 'output');
  ok(out && /Cetak/.test(out.doc), 'completion', JSON.stringify(out));
}
{ // a run on a worker: the worker has its own copy of the library
  const { runInWorker } = require('./lang/run-worker.js');
  const { RunSession } = lib;
  const prog = 'program t\nkamus\n  n : integer\nalgoritma\n  n = 1\n  output(n div 0)\nendprogram\n';
  lib.setLanguage('id');
  const r = await runInWorker(prog);
  ok(r.error && r.error.msg === 'Pembagian dengan nol', 'a worker gets the language', JSON.stringify(r));
  let screen = '';
  await new Promise((onEnd) => new RunSession(prog, (d) => { screen += d; }, { onEnd }).start());
  ok(screen.includes('Error saat berjalan di baris 6: Pembagian dengan nol'), 'the terminal session', JSON.stringify(screen));
  lib.setLanguage('en');
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nAll message checks passed.');
process.exit(0);
