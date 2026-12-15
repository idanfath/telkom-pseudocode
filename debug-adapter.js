// The debugger for VS Code: answers the Debug Adapter Protocol with the library's debugger
// (run-protocol.js). It knows the protocol but not VS Code, so scripts/check-debug-adapter.mjs
// can drive it without an editor. extension.js gives it a run in the terminal and a way to read files.
//
// Everything here is one "thread". A stop arrives with every call's variables already in it
// (snapshot in interpreter.js), so stack, scopes, variables and evaluate only look things up.
'use strict';
const { tokenize } = require('./lang/lexer');
const { parse, parseExprTokens } = require('./lang/parser');
const { m } = require('./lang/messages');

const THREAD = 1;

/** The 0-based lines a run can stop on, sorted: those the interpreter calls onStep for. */
function stopLines(text) {
  const lines = new Set();
  const walk = (stmts) => {
    for (const s of stmts) {
      lines.add(s.line);
      if (s.k === 'repeat' && s.untilLine >= 0) lines.add(s.untilLine);
      for (const b of s.branches || []) walk(b.body);
      if (s.body) walk(s.body);
      if (s.else) walk(s.else);
    }
  };
  for (const u of parse(text).units) walk(u.body);
  return [...lines].sort((a, b) => a - b);
}

class DebugAdapter {
  /**
   * @param {(message: object) => void} send a protocol message for the editor
   * @param {{readFile: (path: string) => Promise<string>|string,
   *   start: (text: string, options: {opts: object, onPause: Function, onEnd: Function}) => Promise<{resume: Function,
   *     pause: Function, setBreakpoints: Function, kill: Function, start: Function}|null>}} host
   *   start() gives a RunSession that is not running yet (null: it was cancelled)
   */
  constructor(send, host) {
    this.send = send;
    this.host = host;
    this.seq = 1;
    this.base = 1; // the editor counts lines and columns from 1, unless it says otherwise
    this.program = null;
    this.text = null;
    this.breakpoints = []; // 0-based lines
    this.session = null;
    this.stop = null; // the last pause: {line, depth, breakpoint, frames}
    this.refs = []; // variablesReference - 1 -> the variables it stands for
    this.reason = 'entry';
    this.ended = false;
    this.configured = new Promise((resolve) => { this.configurationDone = resolve; });
  }

  async handle(request) {
    if (request.type !== 'request') return;
    const response = { type: 'response', request_seq: request.seq, command: request.command, success: true };
    let after = null;
    try {
      const run = REQUESTS[request.command];
      if (!run) throw new Error(m`Not supported: ${request.command}`);
      const result = await run.call(this, request.arguments || {});
      if (typeof result === 'function') after = result; // what must happen once the answer is out
      else if (result) response.body = result;
    } catch (e) {
      response.success = false;
      response.message = e.message;
    }
    this.post(response);
    if (after) after();
  }

  post(message) { this.send({ seq: this.seq++, ...message }); }
  event(event, body) { this.post({ type: 'event', event, body }); }

  async launch({ program, stopOnEntry, noDebug }) {
    if (!program) throw new Error(m`No program to debug: open a .pseudo file first.`);
    this.program = program;
    this.text = await this.host.readFile(program);
    this.event('initialized'); // now the editor sends the breakpoints, then configurationDone
    await this.configured;
    if (this.ended) return;
    const opts = noDebug ? {} : { debug: { breakpoints: this.breakpoints, pauseAtStart: !!stopOnEntry } };
    const session = await this.host.start(this.text, {
      opts,
      onPause: (pause) => this.paused(pause),
      onEnd: (result) => this.finish(result && !result.error && !result.staticErrors ? 0 : 1),
    });
    if (!session) { this.finish(1); return; }
    if (this.ended) { session.kill(); return; } // stopped while the terminal was opening
    this.session = session;
    return () => session.start();
  }

  paused(pause) {
    this.stop = pause;
    this.refs = [];
    const stopped = { reason: pause.breakpoint ? 'breakpoint' : this.reason, threadId: THREAD, allThreadsStopped: true };
    // VS Code opens its variables only for a 'breakpoint', and at the start is when they are wanted
    if (stopped.reason === 'entry') Object.assign(stopped, { reason: 'breakpoint', description: m`Paused at the start` });
    this.event('stopped', stopped);
  }

  resume(mode, reason) {
    if (!this.stop) return;
    this.stop = null;
    this.reason = reason;
    // after the answer: the run may stop again at once, and that must not overtake it
    return () => { if (this.session) this.session.resume(mode); };
  }

  finish(exitCode) {
    if (this.ended) return;
    this.ended = true;
    this.stop = null;
    this.event('exited', { exitCode });
    this.event('terminated');
  }

  /** Stop the program; safe to call at any time. */
  dispose() {
    this.configurationDone();
    const session = this.session;
    this.session = null;
    if (session) session.kill();
    this.finish(1);
  }

  // ---------- what a stop shows ----------
  /** The stack, innermost first: each call with the line it is on now. */
  frames() {
    if (!this.stop) return [];
    return this.stop.frames.map((f, depth) => ({ ...f, depth })).reverse();
  }
  ref(vars, more) {
    return this.refs.push({ vars, more: more || 0 });
  }
  variable(v) {
    return {
      name: v.name, type: v.type, value: v.value === null ? m`(no value yet)` : v.value,
      variablesReference: v.items && v.items.length ? this.ref(v.items, v.more) : 0,
      ...(v.const && { presentationHint: { attributes: ['constant'] } }),
    };
  }

  /** A variable, or a part of one: n, arr[i], rec.name, p->next->info, *p. Nothing is computed or run. */
  lookUp(expression, frameId) {
    const toks = tokenize(String(expression).trim()).lines[0].filter(t => t.kind !== 'comment');
    const e = toks.length ? parseExprTokens(toks) : null;
    if (!e) throw new Error(m`Only variables can be shown here, like n, arr[i] or p->info`);
    const frames = this.stop ? this.stop.frames : [];
    const frame = frames[frameId === undefined ? frames.length - 1 : frameId];
    if (!frame) throw new Error(m`The program is not paused`);
    const item = (v, name) => v.items && v.items.find(i => i.name === name);
    const find = (x) => {
      const missing = () => new Error(m`'${expression}' is not a variable here`);
      let v;
      switch (x.k) {
        case 'name': v = frame.vars.find(i => i.name === x.name) || frames[0].vars.find(i => i.name === x.name); break;
        case 'deref': v = item(find(x.operand), '*'); break;
        case 'field': { const base = find(x.base), owner = x.arrow ? item(base, '*') : base; v = owner && item(owner, x.name); break; }
        case 'index': v = item(find(x.base), `[${x.index.k === 'num' ? x.index.value : find(x.index).value}]`); break;
        default: throw new Error(m`Only variables can be shown here, like n, arr[i] or p->info`);
      }
      if (!v) throw missing();
      return v;
    };
    return find(e);
  }
}

const REQUESTS = {
  initialize({ linesStartAt1 }) {
    this.base = linesStartAt1 === false ? 0 : 1;
    return { supportsConfigurationDoneRequest: true, supportsEvaluateForHovers: true, supportsTerminateRequest: true };
  },
  launch(args) { return this.launch(args); },
  configurationDone() { this.configurationDone(); },
  async setBreakpoints({ source, breakpoints = [] }) {
    if (this.program && source.path && !samePath(source.path, this.program)) { // another file: it is not running
      return { breakpoints: breakpoints.map(b => ({ verified: false, line: b.line })) };
    }
    const lines = stopLines(this.text ?? await this.host.readFile(source.path));
    // a breakpoint on a line that never runs (kamus, endif, a blank line) moves down to the next that does
    const at = breakpoints.map(b => lines.find(l => l >= b.line - this.base));
    this.breakpoints = at.filter(l => l !== undefined);
    if (this.session) this.session.setBreakpoints(this.breakpoints);
    return { breakpoints: at.map((l, i) => (l === undefined ? { verified: false, line: breakpoints[i].line } : { verified: true, line: l + this.base })) };
  },
  setExceptionBreakpoints() {},
  threads() { return { threads: [{ id: THREAD, name: 'program' }] }; },
  stackTrace({ startFrame = 0, levels = 0 }) {
    const all = this.frames();
    const source = { name: String(this.program).split(/[\\/]/).pop(), path: this.program };
    const some = all.slice(startFrame, levels ? startFrame + levels : undefined);
    return {
      stackFrames: some.map(f => ({ id: f.depth, name: f.name, source, line: f.line + this.base, column: this.base })),
      totalFrames: all.length,
    };
  },
  scopes({ frameId }) {
    const frames = this.stop ? this.stop.frames : [];
    const scope = (name, depth) => ({ name, presentationHint: depth === frameId ? 'locals' : 'globals', variablesReference: this.ref(frames[depth].vars), expensive: false });
    if (!frames[frameId]) return { scopes: [] };
    return { scopes: frameId === 0 ? [scope(m`Variables`, 0)] : [scope(m`Local`, frameId), scope(m`Global`, 0)] };
  },
  variables({ variablesReference }) {
    const group = this.refs[variablesReference - 1];
    if (!group) return { variables: [] };
    const variables = group.vars.map(v => this.variable(v));
    if (group.more) variables.push({ name: '…', value: m`${group.more} more`, variablesReference: 0 });
    return { variables };
  },
  evaluate({ expression, frameId }) {
    const { value, type, variablesReference } = this.variable(this.lookUp(expression, frameId));
    return { result: value, type, variablesReference };
  },
  continue() { return this.resume('continue', 'pause'); },
  next() { return this.resume('over', 'step'); },
  stepIn() { return this.resume('step', 'step'); },
  stepOut() { return this.resume('out', 'step'); },
  pause() { this.reason = 'pause'; if (this.session) this.session.pause(); },
  terminate() { return () => this.dispose(); },
  disconnect() { return () => this.dispose(); },
};

// Windows paths may differ in case only (c:\ and C:\)
const samePath = (a, b) => a === b || (/^[a-z]:/i.test(a) && a.toLowerCase() === b.toLowerCase());

module.exports = { DebugAdapter, stopLines };
