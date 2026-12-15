#!/usr/bin/env node
// tpseudo: run or check Telkom pseudocode files from a terminal.
//
//   tpseudo [run] <file>      check the file, then run it; input() reads from stdin
//   tpseudo check <file>...   report errors and warnings without running ('-' reads stdin)
//   tpseudo format <file>...  fix indentation, spacing and keyword case in place ('-': stdin to stdout)
//
// Exit codes: 0 ok, 1 static errors (format --check: a file needs formatting), 2 runtime error,
// 3 usage or file error, 130 interrupted.
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { analyze } = require('../lang/analyzer');
const { format } = require('../lang/format');
const { startRun } = require('../lang/run-worker');
const { m, setLanguage, LANGUAGES } = require('../lang/messages');

const EXIT = { OK: 0, STATIC: 1, RUNTIME: 2, USAGE: 3 };

const usage = () => m`Usage:
  tpseudo [run] <file>       check the file, then run it (input() reads stdin)
  tpseudo check <file>...    report errors and warnings without running
                             (use - as the file to check what is piped in)
  tpseudo format <file>...   fix indentation, spacing and keyword case in place
                             (- formats what is piped in and prints it; also: fmt)

Options:
  --max-steps <n>   stop the program after n steps (default 10000000, 0 = no limit)
  --no-check        run even when the checker finds errors
  --check           format: change nothing, list the files that need formatting
  --no-color        plain output (also when NO_COLOR is set)
  --lang <en|id>    language of the messages (default: TPSEUDO_LANG, else the system's)
  -h, --help        show this help
  -v, --version     show the version

Exit codes: 0 ok, 1 static errors (or files to format), 2 runtime error, 3 usage or file error`;

function parseArgs(argv) {
  const o = { cmd: 'run', files: [], maxSteps: undefined, check: true, color: undefined, checkOnly: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--no-check') o.check = false;
    else if (a === '--check') o.checkOnly = true;
    else if (a === '--no-color') o.color = false;
    else if (a === '--lang' || a.startsWith('--lang=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
      if (!LANGUAGES.includes(v)) throw new Error(m`--lang needs one of ${LANGUAGES.join(', ')}, got '${v ?? ''}'`);
      setLanguage(v);
    } else if (a === '--max-steps' || a.startsWith('--max-steps=')) {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
      const n = Number(v);
      if (v === undefined || !Number.isInteger(n) || n < 0) throw new Error(m`--max-steps needs a whole number, got '${v ?? ''}'`);
      o.maxSteps = n === 0 ? Infinity : n;
    } else if (a === '--') rest.push(...argv.slice(i + 1)), i = argv.length;
    else if (a.startsWith('-') && a !== '-') throw new Error(m`Unknown option '${a}'`);
    else rest.push(a);
  }
  if (rest[0] === 'fmt') rest[0] = 'format';
  if (rest[0] === 'run' || rest[0] === 'check' || rest[0] === 'format') o.cmd = rest.shift();
  o.files = rest;
  return o;
}

// Source text from a file, or from stdin for '-'. UTF-8 by default; a byte order mark marks
// UTF-16, as Windows Notepad's "Unicode" saves it. (The parser drops a UTF-8 mark itself.)
function readSource(f) {
  const buf = fs.readFileSync(f === '-' ? 0 : f);
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  return buf.toString('utf8');
}

// Before any option is read: TPSEUDO_LANG, else the locale (id_ID.UTF-8 -> id).
function systemLanguage(env) {
  const locale = env.TPSEUDO_LANG || env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
  return /^id(?![a-z])/i.test(locale) ? 'id' : 'en';
}

function main() {
  setLanguage(systemLanguage(process.env));
  let o;
  try { o = parseArgs(process.argv.slice(2)); }
  catch (e) { process.stderr.write(`tpseudo: ${e.message}\n\n${usage()}\n`); return EXIT.USAGE; }
  if (o.help) { process.stdout.write(usage() + '\n'); return EXIT.OK; }
  if (o.version) { process.stdout.write(require('../package.json').version + '\n'); return EXIT.OK; }

  const useColor = o.color ?? (!process.env.NO_COLOR && process.stderr.isTTY);
  const paint = (code) => (s) => useColor ? `\x1b[${code}m${s}\x1b[0m` : s;
  const c = { red: paint(31), yellow: paint(33), dim: paint(2), bold: paint(1) };

  if (!o.files.length) { process.stderr.write(`tpseudo: ${m`no file given`}\n\n${usage()}\n`); return EXIT.USAGE; }
  if (o.cmd === 'run' && o.files.length > 1) { process.stderr.write(`tpseudo: ${m`run takes one file`}\n`); return EXIT.USAGE; }
  if (o.cmd === 'run' && o.files[0] === '-') { process.stderr.write(`tpseudo: ${m`run needs a file — stdin is the program's input (use 'check -' to check piped code)`}\n`); return EXIT.USAGE; }

  const sources = [];
  for (const f of o.files) {
    try { sources.push({ file: f === '-' ? '<stdin>' : f, text: readSource(f) }); }
    catch (e) { process.stderr.write(`tpseudo: ${m`cannot read ${f}: ${e.code === 'ENOENT' ? m`no such file` : e.message}`}\n`); return EXIT.USAGE; }
  }

  if (o.cmd === 'format') return formatFiles(o.files, sources, o.checkOnly, c);

  const report = (file, d) => {
    const kind = d.sev === 0 ? c.red(m`error`) : c.yellow(m`warning`);
    process.stderr.write(`${c.bold(`${file}:${d.line + 1}:${d.col + 1}`)}: ${kind}: ${d.msg}\n`);
  };

  if (o.cmd === 'check') {
    let errors = 0, warnings = 0;
    for (const { file, text } of sources) {
      for (const d of analyze(text)) {
        report(file, d);
        if (d.sev === 0) errors++; else warnings++;
      }
    }
    const count = [errors === 1 ? m`1 error` : m`${errors} errors`, warnings === 1 ? m`1 warning` : m`${warnings} warnings`].join(', ');
    process.stderr.write((errors || warnings ? count : c.dim(m`No problems found.`)) + '\n');
    return errors ? EXIT.STATIC : EXIT.OK;
  }

  const { file, text } = sources[0];
  if (o.check) {
    const errors = analyze(text).filter(d => d.sev === 0);
    if (errors.length) {
      for (const d of errors) report(file, d);
      process.stderr.write(c.red(m`Cannot run: ${errors.length} error(s).`) + '\n');
      return EXIT.STATIC;
    }
  }
  return run(text, o, c);
}

// Rewrites each file in place (keeping its line endings); '-' goes from stdin to stdout. With
// --check nothing is written: the files that would change are listed and the exit code is 1.
function formatFiles(names, sources, checkOnly, c) {
  let changed = 0;
  sources.forEach(({ file, text }, i) => {
    const out = format(text);
    if (names[i] === '-') {
      if (checkOnly) { if (out !== text) { changed++; process.stderr.write(`${file}\n`); } }
      else process.stdout.write(out);
      return;
    }
    if (out === text) return;
    changed++;
    if (checkOnly) process.stderr.write(`${file}\n`);
    else { fs.writeFileSync(names[i], out); process.stderr.write(c.dim(m`formatted ${file}`) + '\n'); }
  });
  if (checkOnly) {
    process.stderr.write(changed ? c.yellow(m`${changed} file(s) need formatting`) + '\n' : c.dim(m`All files are formatted.`) + '\n');
    return changed ? EXIT.STATIC : EXIT.OK;
  }
  return EXIT.OK;
}

function run(text, o, c) {
  return new Promise((resolve) => {
    const interactive = process.stdin.isTTY && process.stdout.isTTY; // show a '> ' prompt only to a person at a terminal
    const queue = []; // lines typed or piped that the program has not read yet
    let waiting = false, inputEnded = false;

    const rl = readline.createInterface({ input: process.stdin }); // no output: the terminal's own line editing applies
    const feed = () => {
      if (!waiting) return;
      if (queue.length) { waiting = false; handle.sendLine(queue.shift()); }
      else if (inputEnded) { waiting = false; handle.endInput(); }
    };
    rl.on('line', (line) => { queue.push(line); feed(); });
    rl.on('close', () => { inputEnded = true; feed(); });

    const handle = startRun(text, {
      onOutput: (line) => process.stdout.write(line + '\n'),
      onNeedInput: () => {
        waiting = true;
        if (interactive && !queue.length && !inputEnded) process.stdout.write(c.dim('> '));
        feed();
      },
      onDone: (result) => {
        rl.close();
        process.stdin.destroy();
        if (result && result.error) {
          const hint = result.error.code === 'step-limit' ? m` — raise it with --max-steps` : '';
          process.stderr.write(c.red(m`Runtime error at line ${result.error.line + 1}: ${result.error.msg}` + hint) + '\n');
          resolve(EXIT.RUNTIME);
        } else if (result && result.staticErrors) {
          process.stderr.write(c.red(m`Cannot run: ${result.staticErrors.length} error(s).`) + '\n');
          resolve(EXIT.STATIC);
        } else resolve(EXIT.OK);
      },
    }, { maxSteps: o.maxSteps, ignoreStatic: !o.check });

    process.once('SIGINT', () => {
      handle.kill();
      process.stderr.write('\n' + c.dim(m`--- stopped ---`) + '\n');
      process.exit(130);
    });
  });
}

// When bundled into one file (bun build --compile), the runner's worker thread loads this same
// file; only the main thread is the CLI.
if (require('worker_threads').isMainThread) Promise.resolve(main()).then((code) => { process.exitCode = code; });
