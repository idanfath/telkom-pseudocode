// Extension wiring against a fake `vscode` module: activation, Run in a terminal, Check File, rename,
// definition, references, hover, outline.
// Also the terminal session on its own (lang/run-session.js needs no VS Code).
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// wait until cond() holds (the runner works on another thread)
const until = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await sleep(10); return cond(); };
// what a terminal would show: colour codes dropped, backspace-erase applied
const plain = (s) => {
  s = s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  while (/[^\x08]\x08 \x08/.test(s)) s = s.replace(/[^\x08]\x08 \x08/, '');
  return s;
};

// One shared object: extension.js captures `vscode` once at load; each scenario refills it.
const vscode = {};
const Module = require('module');
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : origLoad.call(this, req, ...rest); };
const ext = require('./extension.js');

function scenario({ docs = [], active = null, config = {}, language = 'en', breakpoints = [] } = {}) {
  const log = { channels: [], sets: new Map(), terminals: [], handlers: {}, commands: {}, rename: null, providers: {} };
  const ev = (name) => (fn) => { log.handlers[name] = fn; return { dispose() {} }; };
  const disposable = { dispose() {} };
  Object.assign(vscode, {
    Range: class { constructor(...a) { this.a = a; } },
    Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
    CompletionItem: class { constructor(label, kind) { Object.assign(this, { label, kind }); } },
    CompletionItemKind: {},
    SnippetString: class { constructor(v) { this.value = v; } },
    MarkdownString: class {
      constructor(v = '') { this.value = v; }
      appendCodeblock(code, lang) { this.value += `\n\`\`\`${lang}\n${code}\n\`\`\`\n`; return this; }
      appendText(t) { this.value += t; return this; }
    },
    Location: class { constructor(uri, range) { Object.assign(this, { uri, range }); } },
    Hover: class { constructor(contents, range) { Object.assign(this, { contents, range }); } },
    DocumentSymbol: class { constructor(name, detail, kind, range, selectionRange) { Object.assign(this, { name, detail, kind, range, selectionRange, children: [] }); } },
    SymbolKind: { Module: 1, Method: 5, Function: 11, Variable: 12, Constant: 13, Struct: 22 },
    TextEdit: { replace: (range, newText) => ({ range, newText }) },
    WorkspaceEdit: class { constructor() { this.edits = []; } replace(uri, range, text) { this.edits.push(text); } },
    EventEmitter: class {
      constructor() { this.listeners = []; this.event = (fn) => { this.listeners.push(fn); return disposable; }; }
      fire(data) { for (const fn of this.listeners) fn(data); }
      dispose() {}
    },
    env: { language },
    Uri: { file: (path) => uriOf(path) },
    DebugAdapterInlineImplementation: class { constructor(implementation) { this.implementation = implementation; } },
    debug: {
      breakpoints,
      registerDebugConfigurationProvider: (type, p) => { log.providers.debugConfig = p; return disposable; },
      registerDebugAdapterDescriptorFactory: (type, f) => { log.providers.debugAdapter = f; return disposable; },
      startDebugging: (folder, cfg) => { log.debugging = cfg; return Promise.resolve(true); },
    },
    languages: {
      createDiagnosticCollection: () => ({ set: (uri, ds) => log.sets.set(uri, ds), delete: (uri) => log.sets.delete(uri), dispose() {} }),
      registerCompletionItemProvider: () => disposable,
      registerRenameProvider: (sel, p) => { log.rename = p; return disposable; },
      registerDefinitionProvider: (sel, p) => { log.providers.definition = p; return disposable; },
      registerReferenceProvider: (sel, p) => { log.providers.references = p; return disposable; },
      registerHoverProvider: (sel, p) => { log.providers.hover = p; return disposable; },
      registerDocumentSymbolProvider: (sel, p) => { log.providers.symbols = p; return disposable; },
      registerDocumentFormattingEditProvider: (sel, p) => { log.providers.format = p; return disposable; },
    },
    workspace: {
      textDocuments: docs,
      getConfiguration: (section) => ({ get: (key) => config[`${section}.${key}`] }),
      getWorkspaceFolder: () => undefined,
      onDidChangeConfiguration: ev('config'),
      onDidOpenTextDocument: ev('open'), onDidChangeTextDocument: ev('change'),
      onDidSaveTextDocument: ev('save'), onDidCloseTextDocument: ev('close'),
    },
    window: {
      activeTextEditor: active ? { document: active } : undefined,
      createOutputChannel: (name) => {
        const ch = { name, lines: [], clear() { this.lines = []; }, appendLine(l) { this.lines.push(l); }, show() {}, dispose() {} };
        log.channels.push(ch);
        return ch;
      },
      // a terminal that records what the extension writes, like the real one would display it
      createTerminal: ({ name, pty }) => {
        const term = { name, pty, screen: '', focus: null, show(preserveFocus) { this.focus = !preserveFocus; }, dispose() { pty.close(); } };
        pty.onDidWrite((data) => { term.screen = data.includes('\x1b[2J') ? '' : term.screen + data; });
        log.terminals.push(term);
        return term;
      },
      showErrorMessage: () => {},
      showInformationMessage: () => {},
    },
    commands: { registerCommand: (id, fn) => { log.commands[id] = fn; return disposable; } },
  });
  ext.activate({ subscriptions: [] });
  log.run = () => log.commands['telkomPseudocode.runFile']();
  log.term = () => log.terminals[log.terminals.length - 1];
  log.lines = () => plain(log.term().screen).split('\r\n').filter(l => l !== '');
  return log;
}
const doc = (uri, text, languageId = 'telkom-pseudocode') => ({ uri, languageId, getText: () => text, positionAt: (o) => o });
const uriOf = (path) => ({ scheme: 'file', fsPath: path, toString: () => 'file://' + path });
const prog = (algo, kamus = '  n : integer') => `program t\nkamus\n${kamus}\nalgoritma\n${algo}\nendprogram`;

// Format Document: one edit with the formatted text, none when it is formatted already
{
  const log = scenario({ docs: [] });
  const messy = 'PROGRAM t\nkamus\nn:integer\nalgoritma\nn=1\nendprogram\n';
  const edits = log.providers.format.provideDocumentFormattingEdits(doc('f', messy));
  ok(edits.length === 1 && edits[0].newText === prog('  n = 1', '  n : integer') + '\n', 'format document gives the formatted text', JSON.stringify(edits));
  ok(log.providers.format.provideDocumentFormattingEdits(doc('g', edits[0].newText)).length === 0, 'format document leaves formatted code alone');
}
// activation: every open pseudocode document gets diagnostics, not only the active one
{
  const a = doc('a', prog('  n = 1')), b = doc('b', prog('  n = 2')), c = doc('c', 'hello', 'plaintext');
  const log = scenario({ docs: [a, b, c], active: a });
  ok(log.sets.has('a') && log.sets.has('b') && !log.sets.has('c'), 'activation refreshes all open .pseudo documents');
}
// edits in two documents within the debounce window refresh both
{
  const a = doc('a', prog('  n = 1')), b = doc('b', prog('  n = 2'));
  const log = scenario({ docs: [] });
  log.handlers.change({ document: a });
  log.handlers.change({ document: b });
  await sleep(400);
  ok(log.sets.has('a') && log.sets.has('b'), 'debounce is per document');
}
// Run: output goes to a terminal, input is asked for when the program reaches it
{
  const log = scenario({ active: doc('p', prog('  output("Berapa?")\n  input(n)\n  output(n * 2)')) });
  log.run();
  const term = log.term();
  ok(term && term.name === 'Telkom Pseudocode' && term.focus === true, 'run opens a terminal and focuses it when the program reads input');
  ok(term.screen === '', 'nothing runs before the terminal is open');
  term.pty.open();
  ok(await until(() => plain(term.screen).includes('> ')), 'program prints, then waits for input', JSON.stringify(term.screen));
  ok(log.lines()[0] === 'Berapa?', 'output appears before input is given', JSON.stringify(log.lines()));
  term.pty.handleInput('2');
  term.pty.handleInput('x');
  term.pty.handleInput('\x7f'); // backspace
  term.pty.handleInput('1\r');
  ok(await until(() => plain(term.screen).includes('--- done ---')), 'run finishes after the input line', JSON.stringify(term.screen));
  ok(JSON.stringify(log.lines()) === JSON.stringify(['Berapa?', '> 21', '42', '--- done ---']), 'typed line is echoed, edited with backspace and used', JSON.stringify(log.lines()));

  // a second run reuses the terminal and starts from a clean screen
  log.run();
  ok(log.terminals.length === 1, 'the terminal is reused');
  ok(await until(() => plain(term.screen).includes('> ')), 'second run reaches input');
  ok(JSON.stringify(log.lines()) === JSON.stringify(['Berapa?', '> ']), 'screen is cleared between runs', JSON.stringify(log.lines()));
  term.pty.handleInput('\x03'); // Ctrl+C
  ok(plain(term.screen).includes('--- stopped ---'), 'Ctrl+C stops the program', JSON.stringify(term.screen));

  // closing the terminal: the next run opens a new one
  term.pty.close();
  log.run();
  ok(log.terminals.length === 2, 'a closed terminal is replaced');
  log.term().pty.close();
}
// Run: no input -> editor keeps focus; runtime and static errors are shown in the terminal
{
  let log = scenario({ active: doc('p', prog('  n = 1\n  output(n div 0)')) });
  log.run(); log.term().pty.open();
  ok(log.term().focus === false, 'a program without input leaves focus in the editor');
  ok(await until(() => plain(log.term().screen).includes('Runtime error at line 6: Division by zero')), 'runtime error is reported with its line', JSON.stringify(log.term().screen));

  log = scenario({ active: doc('p', prog('  n = "satu"')) });
  log.run(); log.term().pty.open();
  ok(/Cannot run: 1 error/.test(plain(log.term().screen)) && /line 5: Type mismatch/.test(plain(log.term().screen)), 'static errors block the run and are listed', JSON.stringify(log.term().screen));

  log = scenario({ active: doc('p', prog('  { input(n) nanti }\n  n = 3\n  output("input(", n)')) });
  log.run(); log.term().pty.open();
  ok(log.term().focus === false, 'input( in a comment or string is not an input call');
  ok(await until(() => plain(log.term().screen).includes('--- done ---')) && log.lines()[0] === 'input( 3', 'and the program runs', JSON.stringify(log.lines()));
}
// Run: an endless program can be stopped; lines typed ahead are kept for later input()
{
  const { RunSession } = require('./lang/run-session.js');
  let screen = '', ended = 'no';
  let s = new RunSession(prog('  n = 0\n  while true do\n    n = n + 0\n  endwhile'), (d) => { screen += d; }, { onEnd: (r) => { ended = r; }, opts: { maxSteps: 1e12 } });
  s.start();
  await sleep(100);
  s.kill();
  ok(ended === null && !s.running, 'kill stops an endless loop');

  screen = ''; ended = 'no';
  s = new RunSession(prog('  input(a)\n  input(b)\n  output(a + b)', '  a, b : integer'), (d) => { screen += d; }, { onEnd: (r) => { ended = r; } });
  s.start();
  s.handleInput('3\r4\r'); // both lines before the program asked for either
  ok(await until(() => ended !== 'no') && ended.output[0] === '7', 'type-ahead lines feed later input calls', JSON.stringify(ended));
}
// Check File writes to one output channel, created once
{
  const log = scenario({ active: doc('p', prog('  n = 1\n  output(n)')) });
  log.commands['telkomPseudocode.checkFile']();
  log.commands['telkomPseudocode.checkFile']();
  ok(log.channels.length === 1 && log.channels[0].name === 'Telkom Pseudocode', 'one output channel for Check File', JSON.stringify(log.channels.map(c => c.name)));
  ok(JSON.stringify(log.channels[0].lines) === JSON.stringify(['OK: no issues found.']), 'Check File output is cleared between checks', JSON.stringify(log.channels[0].lines));
}
// rename: the box opens on the word under the cursor; reserved words are refused
{
  const p = doc('p', prog('  n = 1\n  output(n)'));
  const log = scenario({ active: p });
  const prep = log.rename.prepareRename(p, { line: 4, character: 2 });
  ok(prep.placeholder === 'n' && JSON.stringify(prep.range.a) === '[4,2,4,3]', 'prepareRename gives the range and the current name', JSON.stringify(prep));
  let msg = '';
  try { log.rename.provideRenameEdits(p, { line: 4, character: 2 }, 'if'); } catch (e) { msg = e.message; }
  ok(/reserved/.test(msg), 'rename to a reserved word is refused', msg);
  const edit = log.rename.provideRenameEdits(p, { line: 4, character: 2 }, 'nilai');
  ok(edit.edits.length === 3, 'rename to a valid name edits every use', JSON.stringify(edit.edits));
  msg = '';
  try { log.rename.prepareRename(p, { line: 3, character: 2 }); } catch (e) { msg = e.message; }
  ok(/Cannot rename/.test(msg), 'a keyword cannot be renamed', msg);
}

// definition, references, hover, outline: positions turned into VS Code objects
{
  const p = doc('p', prog('  n = 1\n  output(n)'));
  const log = scenario({ active: p });
  const def = log.providers.definition.provideDefinition(p, { line: 5, character: 9 });
  ok(def && def.uri === 'p' && JSON.stringify(def.range.a) === '[2,2,2,3]', 'definition jumps to the kamus declaration', JSON.stringify(def));
  ok(log.providers.definition.provideDefinition(p, { line: 3, character: 2 }) === null, 'no definition on a keyword');
  const refs = log.providers.references.provideReferences(p, { line: 4, character: 2 }, { includeDeclaration: true });
  ok(refs.length === 3 && refs.every(r => r.uri === 'p'), 'references include the declaration', JSON.stringify(refs));
  ok(log.providers.references.provideReferences(p, { line: 4, character: 2 }, { includeDeclaration: false }).length === 2, 'references without the declaration');
  const hover = log.providers.hover.provideHover(p, { line: 4, character: 2 });
  ok(hover && hover.contents.value.includes('n : integer') && hover.contents.value.includes('Variable'), 'hover shows the type', JSON.stringify(hover));
  const syms = log.providers.symbols.provideDocumentSymbols(p);
  ok(syms.length === 1 && syms[0].name === 't' && syms[0].kind === 1 && syms[0].children[0].name === 'n' && syms[0].children[0].kind === 12, 'outline: the program and its kamus', JSON.stringify(syms));
}
// Run: the maxSteps setting reaches the runner, and the limit error says where to change it
{
  const log = scenario({ active: doc('p', prog('  n = 0\n  while n < 1000 do\n    n = n + 1\n  endwhile\n  output(n)')), config: { 'telkomPseudocode.maxSteps': 50 } });
  log.run(); log.term().pty.open();
  ok(await until(() => plain(log.term().screen).includes('Runtime error')) && plain(log.term().screen).includes('after 50 steps') && plain(log.term().screen).includes('telkomPseudocode.maxSteps setting'), 'maxSteps setting limits the run', JSON.stringify(log.term().screen));
  log.term().pty.close();
}

// the language: VS Code's own, or the setting, which applies at once
{
  const p = doc('p', prog('  n = "satu"'));
  const config = { 'telkomPseudocode.language': 'auto' };
  const log = scenario({ docs: [p], active: p, config, language: 'id' });
  ok(log.sets.get('p')[0].message.startsWith('Tipe tidak cocok'), 'problems follow the display language', log.sets.get('p')[0].message);
  config['telkomPseudocode.language'] = 'en';
  log.handlers.config({ affectsConfiguration: () => true });
  ok(log.sets.get('p')[0].message.startsWith('Type mismatch'), 'the language setting refreshes the problems', log.sets.get('p')[0].message);
}
// the debugger: F5 without a launch.json, the same terminal, variables, and the terminal closing
{
  const p = doc(uriOf('/x/p.pseudo'), prog('  input(n)\n  output(n * 2)\n  n = 5'));
  const log = scenario({ docs: [p], active: p });
  const cfg = log.providers.debugConfig.resolveDebugConfiguration(undefined, {});
  ok(cfg.type === 'telkom-pseudocode' && cfg.program === '/x/p.pseudo' && cfg.stopOnEntry === true, 'F5 debugs the open file', JSON.stringify(cfg));
  const own = { type: 'telkom-pseudocode', request: 'launch', name: 'mine', program: 'a' };
  const got = log.providers.debugConfig.resolveDebugConfiguration(undefined, own);
  ok(Object.keys(own).every(k => got[k] === own[k]) && got.internalConsoleOptions === 'neverOpen', 'a launch.json entry is used as written; the Debug Console stays away from the terminal', JSON.stringify(got));
  log.commands['telkomPseudocode.debugFile']();
  ok(log.debugging && log.debugging.program === '/x/p.pseudo', 'Debug File starts the debugger');

  const start = () => {
    const adapter = log.providers.debugAdapter.createDebugAdapterDescriptor().implementation;
    const seen = [];
    adapter.onDidSendMessage((msg) => seen.push(msg));
    let seq = 0;
    const ask = async (command, args) => { const n = ++seq; adapter.handleMessage({ type: 'request', seq: n, command, arguments: args }); await until(() => seen.some(m => m.request_seq === n)); return seen.find(m => m.request_seq === n); };
    const event = (name) => until(() => seen.some(m => m.event === name));
    return { adapter, seen, ask, event };
  };
  let s = start();
  await s.ask('initialize', {});
  const launched = s.ask('launch', cfg);
  await s.event('initialized');
  await s.ask('configurationDone');
  await until(() => log.term());
  log.term().pty.open();
  await launched;
  ok(await s.event('stopped'), 'stops on the first instruction');
  await s.ask('next');
  ok(await until(() => plain(log.term().screen).includes('> ')), 'input() asks in the terminal', JSON.stringify(log.term().screen));
  log.term().pty.handleInput('21\r');
  ok(await until(() => s.seen.filter(m => m.event === 'stopped').length === 2), 'and the step ends after the line is typed');
  await s.ask('continue');
  ok(await s.event('terminated') && plain(log.term().screen).includes('42'), 'the program runs to its end', JSON.stringify(log.term().screen));

  s = start();
  const again = s.ask('launch', cfg);
  await s.event('initialized');
  await s.ask('configurationDone');
  await again;
  await s.event('stopped');
  ok(log.terminals.length === 1, 'the debugger uses the terminal of Run File');
  log.term().pty.close();
  ok(await s.event('terminated'), 'closing the terminal ends the debugger');
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nAll extension checks passed.');
process.exit(0);
