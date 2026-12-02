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
'use strict';

const CHUNK_BYTES = 64 * 1024; // a longer input line crosses over in several chunks
// shared control words: [0] 0 = worker is waiting, 1 = the last chunk of a line is ready,
// 2 = no more input, 3 = a chunk is ready and more follow; [1] byte length of the chunk
const WAITING = 0, READY = 1, CLOSED = 2, PART = 3;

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
  const { text, input = '', opts = {}, shared } = data;
  const io = {};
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
  post({ type: 'done', result: runProgram(text, input, { ...opts, ...io }) });
}

const crash = (msg) => ({ output: [], error: { line: 0, msg }, staticErrors: null, leaks: 0 });

/** Run with all input given up front. Resolves to the run result. */
function runOnceWith(spawn, text, input = '', opts = {}) {
  return new Promise((resolve) => {
    let done = false, w = null;
    const finish = (result) => { if (!done) { done = true; resolve(result); if (w) w.terminate(); } };
    try {
      w = spawn({ text, input, opts, shared: null }, {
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
 * @param {{onOutput: (line: string) => void, onNeedInput: () => void, onDone: (result: any) => void}} handlers
 *   onDone gets the run result, or null when the run was killed
 * @param {object} [opts] runProgram options
 * @returns {{sendLine: (line: string) => void, endInput: () => void, kill: () => void}}
 */
function startRunWith(spawn, text, handlers, opts = {}) {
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
  const w = spawn({ text, input: '', opts, shared }, {
    message: (m) => {
      if (finished) return;
      if (m.type === 'out') handlers.onOutput(m.line);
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
  };
}

module.exports = { serveRun, runOnceWith, startRunWith, crash };
