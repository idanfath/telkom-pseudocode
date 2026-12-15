// VS Code wiring only: diagnostics, Check File, Run File (in a terminal), the debugger, completion,
// rename, go to definition, find references, hover and outline.
// Everything about the language itself lives in lang/ and has no VS Code dependency.
let vscode;
try { vscode = require('vscode'); } catch { vscode = null; }
const { analyze } = require('./lang/analyzer');
const { tokenize } = require('./lang/lexer');
const { RunSession } = require('./lang/run-session');
const { getCompletions } = require('./lang/completion');
const { findRenameRanges, isValidNewName } = require('./lang/rename');
const { definitionAt, referencesAt, hoverAt, documentSymbols } = require('./lang/navigate');
const { format } = require('./lang/format');
const { m, setLanguage } = require('./lang/messages');
const { DebugAdapter } = require('./debug-adapter');

const LANG = 'telkom-pseudocode';
const SEL = { language: LANG };
const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

// input(...) as code, not inside a comment or string
const callsInput = (text) => tokenize(text).lines.some(l => l.some(t => t.kind === 'keyword' && t.text === 'input'));

function toVsDiag(d) {
  const line = Math.max(0, d.line);
  const col = Math.max(0, d.col);
  const range = new vscode.Range(line, col, line, Math.max(col + 1, d.endCol || col + 1));
  const sev = d.sev === 0 ? vscode.DiagnosticSeverity.Error
    : d.sev === 1 ? vscode.DiagnosticSeverity.Warning
    : vscode.DiagnosticSeverity.Information;
  const diag = new vscode.Diagnostic(range, d.msg, sev);
  diag.source = LANG;
  return diag;
}

// a document's path as the debugger names it: the file, or the whole address of an unsaved one
const pathOf = (uri) => (uri.scheme === 'file' ? uri.fsPath : uri.toString());
const setting = (key) => vscode.workspace.getConfiguration('telkomPseudocode').get(key);

function activate(context) {
  // ---------- the language of messages ----------
  const applyLanguage = () => {
    const chosen = setting('language');
    setLanguage(chosen === 'id' || chosen === 'en' ? chosen : /^id\b/i.test(vscode.env.language) ? 'id' : 'en');
  };
  applyLanguage();

  // ---------- live diagnostics ----------
  const collection = vscode.languages.createDiagnosticCollection(LANG);
  const refresh = (doc) => {
    if (!doc || doc.languageId !== LANG) return;
    collection.set(doc.uri, analyze(doc.getText()).map(toVsDiag));
  };
  const timers = new Map(); // per document, so typing in one file never cancels another's refresh
  const schedule = (doc) => {
    const key = String(doc.uri);
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); refresh(doc); }, 300));
  };
  context.subscriptions.push(
    collection,
    { dispose: () => timers.forEach(clearTimeout) },
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidSaveTextDocument(refresh),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('telkomPseudocode.language')) return;
      applyLanguage();
      vscode.workspace.textDocuments.forEach(refresh);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => collection.delete(doc.uri)),
  );
  for (const doc of vscode.workspace.textDocuments || []) refresh(doc); // documents opened before activation

  // ---------- Check File ----------
  const checkOut = vscode.window.createOutputChannel('Telkom Pseudocode');
  context.subscriptions.push(checkOut, vscode.commands.registerCommand('telkomPseudocode.checkFile', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { vscode.window.showInformationMessage(m`No active editor.`); return; }
    const found = analyze(editor.document.getText());
    checkOut.clear();
    if (found.length === 0) checkOut.appendLine(m`OK: no issues found.`);
    else {
      checkOut.appendLine(m`Found ${found.length} issue(s):`);
      found.forEach(d => checkOut.appendLine(` - ${m`line ${d.line + 1}: ${d.msg}`}`));
    }
    checkOut.show(true);
  }));

  // ---------- one terminal, reused by Run File and the debugger ----------
  const screen = new vscode.EventEmitter(); // text for the terminal
  let terminal = null, opened = false, session = null;
  let whenOpen = null; // who waits for the terminal to open: told true, or false when it never will
  const settle = (ready) => { const tell = whenOpen; whenOpen = null; if (tell) tell(ready); };
  const closeRun = () => {
    if (session) session.kill();
    session = null; terminal = null; opened = false;
    settle(false);
  };
  /** Show the terminal, then call then(true); a later call before it has opened takes over. */
  const showTerminal = (text, then) => {
    settle(false);
    if (!terminal) {
      terminal = vscode.window.createTerminal({
        name: 'Telkom Pseudocode',
        pty: {
          onDidWrite: screen.event,
          open: () => { opened = true; settle(true); },
          close: closeRun, // the user closed the terminal: stop whatever is running
          handleInput: (data) => { if (session) session.handleInput(data); },
        },
      });
    }
    terminal.show(!callsInput(text)); // take keyboard focus only when the program will ask for input
    if (opened) then(true);
    else whenOpen = then;
  };
  /** A program on a clear screen, not started yet. The one before it is stopped. */
  const newSession = (text, options = {}) => {
    if (session) session.kill();
    screen.fire(CLEAR_SCREEN);
    const n = Number(setting('maxSteps') ?? NaN);
    const maxSteps = n === 0 ? Infinity : Number.isInteger(n) && n > 0 ? n : undefined;
    session = new RunSession(text, (data) => screen.fire(data), {
      ...options, opts: { maxSteps, ...options.opts }, limitHint: m` — raise it with the telkomPseudocode.maxSteps setting`,
    });
    return session;
  };
  context.subscriptions.push(screen, { dispose: () => { const t = terminal; closeRun(); if (t) t.dispose(); } });

  // ---------- Run File, Debug File ----------
  const activeProgram = () => {
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.languageId === LANG) return editor.document;
    vscode.window.showInformationMessage(m`Open a .pseudo file first.`);
    return null;
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('telkomPseudocode.runFile', () => {
      const doc = activeProgram();
      if (!doc) return;
      const text = doc.getText();
      showTerminal(text, (ready) => { if (ready) newSession(text).start(); });
    }),
    vscode.commands.registerCommand('telkomPseudocode.debugFile', () => {
      const doc = activeProgram();
      if (doc) return vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(doc.uri), launchConfig(doc));
    }),
  );

  // ---------- debugger (debug-adapter.js): F5, Debug File or a launch.json entry ----------
  const launchConfig = (doc) => ({
    type: LANG, request: 'launch', name: 'Debug Telkom Pseudocode', program: pathOf(doc.uri),
    stopOnEntry: !hasBreakpoint(doc.uri), // with nowhere to stop, it would just run
  });
  const hasBreakpoint = (uri) => vscode.debug.breakpoints
    .some(b => b.enabled && b.location && String(b.location.uri) === String(uri));
  const readProgram = async (path) => { // the editor's text when the file is open, saved or not
    const doc = vscode.workspace.textDocuments.find(d => pathOf(d.uri) === path);
    return (doc || await vscode.workspace.openTextDocument(vscode.Uri.file(path))).getText();
  };
  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider(LANG, {
      resolveDebugConfiguration(folder, config) {
        // the program talks in the terminal: keep the Debug Console from opening over it
        const defaults = { internalConsoleOptions: 'neverOpen' };
        if (config.type || config.request || config.name) return { ...defaults, ...config };
        const doc = activeProgram(); // F5 without a launch.json
        return doc ? { ...defaults, ...config, ...launchConfig(doc) } : undefined;
      },
    }),
    vscode.debug.registerDebugAdapterDescriptorFactory(LANG, {
      createDebugAdapterDescriptor() {
        const messages = new vscode.EventEmitter();
        const adapter = new DebugAdapter((message) => messages.fire(message), {
          readFile: readProgram,
          start: (text, options) => new Promise((resolve) => showTerminal(text, (ready) => resolve(ready ? newSession(text, options) : null))),
        });
        return new vscode.DebugAdapterInlineImplementation({
          onDidSendMessage: messages.event,
          handleMessage: (message) => { adapter.handle(message); },
          dispose: () => { adapter.dispose(); messages.dispose(); },
        });
      },
    }),
  );

  // ---------- completion ----------
  const KIND_MAP = {
    var: 'Variable', func: 'Function', proc: 'Function', builtin: 'Function',
    keyword: 'Keyword', type: 'Class', field: 'Field', const: 'Constant',
  };
  const toVsItem = (i) => {
    const item = new vscode.CompletionItem(i.label, vscode.CompletionItemKind[KIND_MAP[i.kind] || 'Text']);
    item.detail = i.detail || '';
    if (i.doc) item.documentation = new vscode.MarkdownString(i.doc);
    if (i.isSnippet) item.insertText = new vscode.SnippetString(i.insert);
    else if (i.insert && i.insert !== i.label) item.insertText = i.insert;
    item.sortText = i.sort || i.label;
    return item;
  };
  context.subscriptions.push(vscode.languages.registerCompletionItemProvider(SEL, {
    provideCompletionItems: (doc, pos) => getCompletions(doc.getText(), pos.line, pos.character).map(toVsItem),
  }, '.', '>'));

  // ---------- rename ----------
  const renameAt = (doc, pos) => {
    const r = findRenameRanges(doc.getText(), pos.line, pos.character);
    if (!r || !r.ranges.length) throw new Error(m`Cannot rename this symbol.`);
    return r;
  };
  context.subscriptions.push(vscode.languages.registerRenameProvider(SEL, {
    prepareRename(doc, pos) {
      const r = renameAt(doc, pos);
      const here = r.ranges.find(q => q.line === pos.line && pos.character >= q.col && pos.character <= q.endCol) || r.ranges[0];
      return { range: new vscode.Range(here.line, here.col, here.line, here.endCol), placeholder: r.name };
    },
    provideRenameEdits(doc, pos, newName) {
      const invalid = isValidNewName(newName);
      if (invalid) throw new Error(invalid);
      const edit = new vscode.WorkspaceEdit();
      for (const q of renameAt(doc, pos).ranges) edit.replace(doc.uri, new vscode.Range(q.line, q.col, q.line, q.endCol), newName);
      return edit;
    },
  }));

  // ---------- Format Document (Shift+Alt+F) ----------
  // The course's style: two spaces per level whatever the editor's tab size is.
  context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider(SEL, {
    provideDocumentFormattingEdits(doc) {
      const text = doc.getText();
      const out = format(text);
      if (out === text) return [];
      return [vscode.TextEdit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), out)];
    },
  }));

  // ---------- definition, references, hover, outline ----------
  const range = (s) => new vscode.Range(s.line, s.col, s.endLine ?? s.line, s.endCol);
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(SEL, {
      provideDefinition(doc, pos) {
        const s = definitionAt(doc.getText(), pos.line, pos.character);
        return s ? new vscode.Location(doc.uri, range(s)) : null;
      },
    }),
    vscode.languages.registerReferenceProvider(SEL, {
      provideReferences: (doc, pos, ctx) => referencesAt(doc.getText(), pos.line, pos.character, !ctx || ctx.includeDeclaration !== false)
        .map(s => new vscode.Location(doc.uri, range(s))),
    }),
    vscode.languages.registerHoverProvider(SEL, {
      provideHover(doc, pos) {
        const h = hoverAt(doc.getText(), pos.line, pos.character);
        if (!h) return null;
        const md = new vscode.MarkdownString();
        md.appendCodeblock(h.code, LANG);
        if (h.note) md.appendText(h.note);
        return new vscode.Hover(md, range(h.range));
      },
    }),
    vscode.languages.registerDocumentSymbolProvider(SEL, {
      provideDocumentSymbols(doc) {
        const KIND = { program: 'Module', function: 'Function', procedure: 'Method', var: 'Variable', const: 'Constant', type: 'Struct' };
        const toSym = (i) => {
          const sym = new vscode.DocumentSymbol(i.name, i.detail, vscode.SymbolKind[KIND[i.kind]], range(i.range), range(i.selection));
          sym.children = i.children.map(toSym);
          return sym;
        };
        return documentSymbols(doc.getText()).map(toSym);
      },
    }),
  );
}

function deactivate() {}

// kept for node-side tests (no vscode needed)
function checkDocument(doc) {
  return analyze(typeof doc === 'string' ? doc : doc.getText()).map(d => `${d.line + 1}: ${d.msg}`);
}

module.exports = { activate, deactivate, checkDocument };
