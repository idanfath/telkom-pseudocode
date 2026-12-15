// How a program runs on a worker, with nothing tied to one platform. Starting the worker is
// left to the caller: lang/run-worker.js does it with Node's worker_threads, a web page does
// it with a Web Worker. Both sides then speak the same messages.
//
// Worker side:  serveRun(data, post)            runs the program, sends messages with post()
// Main side:    startRunWith(spawn, text, handlers, opts)   interactive run
//               runOnceWith(spawn, text, input, opts)       all input given up front
//
// spawn(data, events) starts a worker that calls serveRun(data, post), wires the worker's
// messages to events.message(m) and its crash or exit to events.failure(msg), and returns
// { terminate() }. data is plain and structured-cloneable; data.shared is a
// SharedArrayBuffer for interactive runs (a web page needs cross-origin isolation for it).
//
// input() blocks the worker with Atomics.wait on the shared buffer until the main thread
// hands over a line, so the interpreter stays synchronous.
//
// Debugging works the same way. startRunWith(..., { debug: { breakpoints, pauseAtStart } })
// gives the worker a second shared buffer. Before each step the worker decides whether to
// stop (a breakpoint, or the step the last command asked for); if so it posts 'paused' with
// the variables and waits until resume(mode) puts a command in that buffer. The breakpoints
// live there too, so they can change while the program runs.
'use strict';
const { getLanguage } = require('./messages');

const CHUNK_BYTES = 64 * 1024; // a longer input line crosses over in several chunks
// shared control words: [0] 0 = worker is waiting, 1 = the last chunk of a line is ready,
// 2 = no more input, 3 = a chunk is ready and more follow; [1] byte length of the chunk
const WAITING = 0, READY = 1, CLOSED = 2, PART = 3;
// debug buffer, Int32: [0] command (0 = worker is paused, else one of RESUME, or PAUSE while it
// runs: stop before the next step), [1] number of
// breakpoints, [2...] their 0-based lines
const MAX_BREAKPOINTS = 1024;
const RESUME = { step: 1, over: 2, out: 3, continue: 4 };
const PAUSE = 5;
const MODE = ['', 'step', 'over', 'out', 'continue'];

const concat = (chunks) => {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
};

/**
 * Worker side: run the program described by data and report through post().
 * @param {{text: string, input?: string, opts?: object, shared?: SharedArrayBuffer|null}} data
 * @param {(message: object) => void} post
 */
function serveRun(data, post) {
  const { runProgram } = require('./interpreter');
  const { text, input = '', opts = {}, shared, debug } = data;
  const io = {};
  const stepper = debug && debugStepper(debug, post);
  if (stepper) io.onStep = stepper.onStep;
  if (shared) {
    const ctl = new Int32Array(shared, 0, 2);
    const bytes = new Uint8Array(shared, 8);
    io.onOutput = (line) => post({ type: 'out', line });
    io.readLine = () => { // blocks this thread until the main thread hands over a line
      Atomics.store(ctl, 0, WAITING);
      post({ type: 'need-input' });
      const chunks = [];
      for (;;) {
        Atomics.wait(ctl, 0, WAITING);
        const state = Atomics.load(ctl, 0);
        if (state === CLOSED) return null;
        chunks.push(bytes.slice(0, Atomics.load(ctl, 1))); // a copy: decoders refuse shared memory
        // decoded only once whole, so a character split across chunks comes out intact
        if (state === READY) return new TextDecoder().decode(concat(chunks));
        Atomics.store(ctl, 0, WAITING);
        post({ type: 'next-chunk' });
      }
    };
  }
  const result = runProgram(text, input, { ...opts, ...io });
  if (stepper) result.ran = stepper.takeRan();
  post({ type: 'done', result });
}

/** Worker side: the interpreter's onStep, pausing where the main thread asked. */
function debugStepper({ shared, pauseAtStart }, post) {
  const dbg = new Int32Array(shared);
  let mode = pauseAtStart ? 'step' : 'continue';
  let from = 0; // the call depth of the last pause
  const ran = new Set(); // the lines run since the last pause
  const takeRan = () => { const list = [...ran]; ran.clear(); return list; };
  const onStep = ({ line, depth, snapshot }) => {
    let breakpoint = false;
    const n = Atomics.load(dbg, 1);
    for (let i = 0; i < n && !breakpoint; i++) breakpoint = dbg[2 + i] === line;
    const stop = breakpoint || Atomics.load(dbg, 0) === PAUSE || mode === 'step' || (mode === 'over' && depth <= from) || (mode === 'out' && depth < from);
    if (!stop) { ran.add(line); return; }
    Atomics.store(dbg, 0, 0);
    post({ type: 'paused', line, depth, breakpoint, frames: snapshot(), ran: takeRan() });
    ran.add(line);
    // wait for a command; a wake-up without one (a browser may give those) is not a resume
    while (Atomics.load(dbg, 0) === 0) Atomics.wait(dbg, 0, 0);
    mode = MODE[Atomics.load(dbg, 0)] || 'continue';
    from = depth;
  };
  return { onStep, takeRan };
}

const crash = (msg) => ({ output: [], error: { line: 0, msg }, staticErrors: null, leaks: 0 });

/** Run with all input given up front. Resolves to the run result. */
function runOnceWith(spawn, text, input = '', opts = {}) {
  return new Promise((resolve) => {
    let done = false, w = null;
    const finish = (result) => { if (!done) { done = true; resolve(result); if (w) w.terminate(); } };
    try {
      w = spawn({ text, input, opts: { lang: getLanguage(), ...opts }, shared: null }, {
        message: (m) => { if (m.type === 'done') finish(m.result); },
        failure: (msg) => finish(crash(msg)),
      });
    } catch { // no worker support: run inline
      finish(require('./interpreter').runProgram(text, input, opts));
    }
  });
}

/**
 * Interactive run: output arrives line by line, input is asked for when needed.
 * @param {Function} spawn see the top of this file
 * @param {string} text
 * @param {{onOutput: (line: string) => void, onNeedInput: () => void, onDone: (result: any) => void,
 *   onPause?: (pause: {line: number, depth: number, breakpoint: boolean, frames: object[],
 *   ran: number[]}) => void}} handlers
 *   onDone gets the run result, or null when the run was killed; onPause is called when a
 *   debugged run stops (frames: see snapshot in interpreter.js; ran: the lines that ran since the
 *   stop before). The result of a debugged run has ran too, for the lines after its last stop
 * @param {object} [opts] runProgram options, plus debug: {breakpoints?: number[], pauseAtStart?: boolean}
 *   to run under the debugger (0-based lines)
 * @returns {{sendLine: (line: string) => void, endInput: () => void, kill: () => void,
 *   pause: () => void, resume: (mode: 'step'|'over'|'out'|'continue') => void, setBreakpoints: (lines: number[]) => void}}
 */
function startRunWith(spawn, text, handlers, opts = {}) {
  const { debug, ...runOpts } = opts;
  const dbgShared = debug ? new SharedArrayBuffer(4 * (2 + MAX_BREAKPOINTS)) : null;
  const dbg = dbgShared && new Int32Array(dbgShared);
  const setBreakpoints = (lines) => {
    if (!dbg) return;
    const list = [...new Set(lines)].slice(0, MAX_BREAKPOINTS);
    list.forEach((l, i) => Atomics.store(dbg, 2 + i, l));
    Atomics.store(dbg, 1, list.length);
  };
  if (debug) {
    Atomics.store(dbg, 0, RESUME.continue);
    setBreakpoints(debug.breakpoints || []);
  }
  const shared = new SharedArrayBuffer(8 + CHUNK_BYTES);
  const ctl = new Int32Array(shared, 0, 2);
  const bytes = new Uint8Array(shared, 8);
  let finished = false;
  let chunks = []; // the rest of the line being handed over
  const finish = (result) => { if (!finished) { finished = true; handlers.onDone(result); } };
  const wake = (state) => { Atomics.store(ctl, 0, state); Atomics.notify(ctl, 0); };
  const sendChunk = () => {
    const data = chunks.shift();
    bytes.set(data);
    Atomics.store(ctl, 1, data.length);
    wake(chunks.length ? PART : READY);
  };
  const data = { text, input: '', opts: { lang: getLanguage(), ...runOpts }, shared };
  if (debug) data.debug = { shared: dbgShared, pauseAtStart: !!debug.pauseAtStart };
  const w = spawn(data, {
    message: (m) => {
      if (finished) return;
      if (m.type === 'out') handlers.onOutput(m.line);
      else if (m.type === 'paused') { if (handlers.onPause) handlers.onPause(m); }
      else if (m.type === 'need-input') handlers.onNeedInput();
      else if (m.type === 'next-chunk') sendChunk();
      else if (m.type === 'done') { finish(m.result); w.terminate(); }
    },
    failure: (msg) => finish(crash(msg)),
  });
  return {
    sendLine(line) {
      const data = new TextEncoder().encode(line);
      chunks = [];
      for (let i = 0; i < data.length; i += CHUNK_BYTES) chunks.push(data.subarray(i, i + CHUNK_BYTES));
      if (!chunks.length) chunks.push(data);
      sendChunk();
    },
    /** No more input will come: input() now sees end of input instead of waiting. */
    endInput() {
      if (!finished) wake(CLOSED);
    },
    kill() {
      if (finished) return;
      finish(null);
      wake(CLOSED);
      w.terminate();
    },
    /** Let a paused run go on: one step, over a call, out of the call, or to the next breakpoint. */
    resume(mode = 'continue') {
      if (!dbg || finished) return;
      Atomics.store(dbg, 0, RESUME[mode] || RESUME.continue);
      Atomics.notify(dbg, 0);
    },
    /** Stop a debugged run before its next step (onPause follows). Nothing happens if it is paused already. */
    pause() {
      if (!dbg || finished) return;
      // only over a running command, never over the 0 a paused worker waits on
      for (let now = Atomics.load(dbg, 0); now !== 0 && now !== PAUSE;) {
        const was = Atomics.compareExchange(dbg, 0, now, PAUSE);
        if (was === now) return;
        now = was;
      }
    },
    setBreakpoints,
  };
}

module.exports = { serveRun, runOnceWith, startRunWith, crash };
