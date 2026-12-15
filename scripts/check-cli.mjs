// Runs the tpseudo CLI as a real process: output, exit codes, piped input.
// TPSEUDO_BIN=path/to/binary checks a compiled build (bun build --compile) instead of bin/tpseudo.js.
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'tpseudo.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const tp = (args, input = '', env = {}) => {
  const [cmd, pre] = process.env.TPSEUDO_BIN ? [process.env.TPSEUDO_BIN, []] : [process.execPath, [cli]];
  const r = spawnSync(cmd, [...pre, ...args], { cwd: root, input, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', TPSEUDO_LANG: 'en', ...env }, timeout: 20000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const show = (r) => JSON.stringify(r);

let r = tp(['samples/run/run_hello.pseudo'], 'Budi 7\n');
ok(r.code === 0 && r.out === 'Halo Dunia\nNama: Budi\nn: 7\n', 'run by default, input from stdin', show(r));

r = tp(['run', 'samples/run/run_hello.pseudo'], 'Budi\n7\n');
ok(r.code === 0 && r.out.endsWith('n: 7\n'), 'run subcommand, input over several lines', show(r));

r = tp(['samples/run/run_hello.pseudo'], 'Budi 7');
ok(r.code === 0 && r.out.endsWith('n: 7\n'), 'last line without newline', show(r));

r = tp(['samples/run/err_noinput.pseudo']);
ok(r.code === 2 && r.err.includes('Not enough input values'), 'end of input is a runtime error', show(r));

r = tp(['samples/run/err_divzero.pseudo']);
ok(r.code === 2 && r.err.includes('Runtime error at line 5: Division by zero'), 'runtime error exits 2', show(r));

r = tp(['--max-steps', '10', 'samples/run/run_fact.pseudo']);
ok(r.code === 2 && r.err.includes('Execution limit exceeded after 10 steps') && r.err.includes('raise it with --max-steps'), '--max-steps', show(r));

r = tp(['samples/bad.pseudo']);
ok(r.code === 1 && r.out === '' && r.err.includes("samples/bad.pseudo:4:3: error: Duplicate declaration 'x'") && r.err.includes('Cannot run'), 'static errors block the run, exit 1', show(r));

r = tp(['check', 'samples/bad.pseudo']);
ok(r.code === 1 && r.err.includes('warning:') && /9 errors, 2 warnings/.test(r.err), 'check lists errors and warnings', show(r));

r = tp(['check', 'samples/hello.pseudo', 'samples/all-constructs.pseudo']);
ok(r.code === 0, 'check clean files exits 0', show(r));

r = tp(['samples/run/run_leak.pseudo']);
ok(r.code === 0 && r.out.includes('never deallocated'), 'leak warning printed', show(r));

r = tp(['missing.pseudo']);
ok(r.code === 3 && r.err.includes('cannot read'), 'missing file exits 3', show(r));

r = tp(['--bogus']);
ok(r.code === 3 && r.err.includes("Unknown option '--bogus'"), 'unknown option exits 3', show(r));

r = tp(['run', 'a.pseudo', 'b.pseudo']);
ok(r.code === 3, 'run takes one file', show(r));

r = tp(['--help']);
ok(r.code === 0 && r.out.includes('Usage:'), '--help', show(r));

// encodings Windows editors save: UTF-8 with a byte order mark, UTF-16 (Notepad's "Unicode")
{
  const dir = mkdtempSync(join(tmpdir(), 'tpseudo-check-'));
  const hello = readFileSync(join(root, 'samples/run/run_hello.pseudo'), 'utf8');
  const enc = {
    'utf8-bom': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(hello, 'utf8')]),
    'utf16le': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(hello, 'utf16le')]),
    'utf16be': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(hello, 'utf16le').swap16()]),
  };
  for (const [name, bytes] of Object.entries(enc)) {
    const f = join(dir, name + '.pseudo');
    writeFileSync(f, bytes);
    r = tp([f], 'Budi 7\n');
    ok(r.code === 0 && r.out === 'Halo Dunia\nNama: Budi\nn: 7\n', `runs a ${name} file`, show(r));
  }
  rmSync(dir, { recursive: true, force: true });
}

r = tp(['check', '-'], readFileSync(join(root, 'samples/bad.pseudo'), 'utf8'));
ok(r.code === 1 && r.err.includes("<stdin>:4:3: error: Duplicate declaration 'x'"), "check - reads the code from stdin", show(r));

r = tp(['run', '-']);
ok(r.code === 3 && r.err.includes("stdin is the program's input"), 'run - is refused', show(r));

// Indonesian: --lang, TPSEUDO_LANG, or the system's locale
r = tp(['--lang', 'id', 'samples/run/err_divzero.pseudo']);
ok(r.code === 2 && r.err.includes('Error saat berjalan di baris 5: Pembagian dengan nol'), '--lang id', show(r));
r = tp(['check', 'samples/bad.pseudo'], '', { TPSEUDO_LANG: 'id' });
ok(r.code === 1 && /9 error, 2 peringatan/.test(r.err) && r.err.includes('peringatan:'), 'TPSEUDO_LANG=id', show(r));
r = tp(['--bogus'], '', { TPSEUDO_LANG: '', LC_ALL: 'id_ID.UTF-8' });
ok(r.code === 3 && r.err.includes('Pemakaian:'), 'an Indonesian locale', show(r));
r = tp(['--lang=en', '--max-steps', '10', 'samples/run/run_fact.pseudo'], '', { TPSEUDO_LANG: 'id' });
ok(r.code === 2 && r.err.includes('raise it with --max-steps'), '--lang beats TPSEUDO_LANG', show(r));
r = tp(['--lang', 'fr', 'samples/hello.pseudo']);
ok(r.code === 3 && r.err.includes("got 'fr'"), 'an unknown language is refused', show(r));

// format: in place, --check, stdin to stdout, the fmt alias
{
  const messy = 'PROGRAM t\nkamus\nn:integer\nalgoritma\nn=1\nendprogram\n';
  const tidy = 'program t\nkamus\n  n : integer\nalgoritma\n  n = 1\nendprogram\n';
  const dir = mkdtempSync(join(tmpdir(), 'tpseudo-fmt-'));
  const f = join(dir, 'a.pseudo');
  writeFileSync(f, messy);
  r = tp(['format', '--check', f]);
  ok(r.code === 1 && r.err.includes('a.pseudo') && readFileSync(f, 'utf8') === messy, 'format --check lists the file, changes nothing, exits 1', show(r));
  r = tp(['format', f]);
  ok(r.code === 0 && readFileSync(f, 'utf8') === tidy, 'format rewrites the file', show(r));
  r = tp(['fmt', '--check', f]);
  ok(r.code === 0, 'fmt --check: nothing left to do', show(r));
  rmSync(dir, { recursive: true, force: true });
  r = tp(['format', '-'], messy);
  ok(r.code === 0 && r.out === tidy, 'format - prints the formatted stdin', show(r));
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nall CLI checks passed');
