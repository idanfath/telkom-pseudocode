// Runs a program on a worker thread. The worker has a bigger stack, so recursion reaches the
// runner's own depth limit, and a long or endless program never blocks the editor: it can
// simply be terminated.
//
//   runInWorker(text, input, opts)  -> Promise<result>     all input given up front
//   startRun(text, handlers, opts)  -> {sendLine, kill}    interactive: output arrives line by
//                                                          line, input is asked for when needed
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

const STACK_MB = 64;
const CHUNK_BYTES = 64 * 1024; // a longer input line crosses over in several chunks
// shared control words: [0] 0 = worker is waiting, 1 = the last chunk of a line is ready,
// 2 = no more input, 3 = a chunk is ready and more follow; [1] byte length of the chunk
const WAITING = 0, READY = 1, CLOSED = 2, PART = 3;

if (!isMainThread && workerData && workerData.telkomRun) {
  const { runProgram } = require('./interpreter');
  const { text, input, opts, shared } = workerData;
  const io = {};
  if (shared) {
    const ctl = new Int32Array(shared, 0, 2);
    const bytes = new Uint8Array(shared, 8);
    io.onOutput = (line) => parentPort.postMessage({ type: 'out', line });
    io.readLine = () => { // blocks this thread until the main thread hands over a line
      Atomics.store(ctl, 0, WAITING);
      parentPort.postMessage({ type: 'need-input' });
      const chunks = [];
      for (;;) {
        Atomics.wait(ctl, 0, WAITING);
        const state = Atomics.load(ctl, 0);
        if (state === CLOSED) return null;
        chunks.push(Buffer.from(bytes.slice(0, Atomics.load(ctl, 1))));
        // decoded only once whole, so a character split across chunks comes out intact
        if (state === READY) return Buffer.concat(chunks).toString('utf8');
        Atomics.store(ctl, 0, WAITING);
        parentPort.postMessage({ type: 'next-chunk' });
      }
    };
  }
  parentPort.postMessage({ type: 'done', result: runProgram(text, input, { ...opts, ...io }) });
}

const crash = (msg) => ({ output: [], error: { line: 0, msg }, staticErrors: null, leaks: 0 });

// A standalone build (bun build --compile) bundles this file as its own entry point, listed
// after the CLI in scripts/build-bin.mjs. There __filename is the path on the machine that
// built it, so the worker is named by its path inside the bundle instead: next to the
// executable's own entry, e.g. /$bunfs/root/lang/run-worker.js (B:\~BUN\root\... on Windows).
const IN_BUN_BINARY = typeof Bun !== 'undefined' && /^(\/\$bunfs\/|[A-Z]:[\\/]~BUN[\\/])/.test(Bun.main);
const WORKER_FILE = IN_BUN_BINARY ? Bun.main.replace(/[^\\/]*$/, '') + 'lang/run-worker.js' : __filename;

function spawn(text, input, opts, shared) {
  return new Worker(WORKER_FILE, { workerData: { telkomRun: true, text, input, opts, shared }, resourceLimits: { stackSizeMb: STACK_MB } });
}

function runInWorker(text, input = '', opts = {}) {
  return new Promise((resolve) => {
    let w;
    try { w = spawn(text, input, opts, null); }
    catch { resolve(require('./interpreter').runProgram(text, input, opts)); return; } // no worker support: run inline
    w.once('message', (m) => resolve(m.result));
    w.once('error', (e) => resolve(crash('Interpreter crash: ' + (e && e.message))));
    w.once('exit', (code) => resolve(crash(`Runner stopped unexpectedly (exit ${code})`)));
  });
}

/**
 * @param {string} text
 * @param {{onOutput: (line: string) => void, onNeedInput: () => void, onDone: (result: any) => void}} handlers
 *   onDone gets the run result, or null when the run was killed
 * @param {object} [opts] runProgram options
 * @returns {{sendLine: (line: string) => void, endInput: () => void, kill: () => void}}
 */
function startRun(text, handlers, opts = {}) {
  const shared = new SharedArrayBuffer(8 + CHUNK_BYTES);
  const ctl = new Int32Array(shared, 0, 2);
  const bytes = new Uint8Array(shared, 8);
  let finished = false;
  let chunks = []; // the rest of the line being handed over
  const finish = (result) => { if (!finished) { finished = true; handlers.onDone(result); } };
  const w = spawn(text, '', opts, shared);
  w.on('message', (m) => {
    if (finished) return;
    if (m.type === 'out') handlers.onOutput(m.line);
    else if (m.type === 'need-input') handlers.onNeedInput();
    else if (m.type === 'next-chunk') sendChunk();
    else if (m.type === 'done') finish(m.result);
  });
  w.once('error', (e) => finish(crash('Interpreter crash: ' + (e && e.message))));
  w.once('exit', (code) => finish(crash(`Runner stopped unexpectedly (exit ${code})`)));
  const wake = (state) => { Atomics.store(ctl, 0, state); Atomics.notify(ctl, 0); };
  const sendChunk = () => {
    const data = chunks.shift();
    bytes.set(data);
    Atomics.store(ctl, 1, data.length);
    wake(chunks.length ? PART : READY);
  };
  return {
    sendLine(line) {
      const data = Buffer.from(line, 'utf8');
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

module.exports = { runInWorker, startRun };
