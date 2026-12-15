// Runs a program on a Node worker thread (worker_threads). The worker has a bigger stack, so
// recursion reaches the runner's own depth limit, and a long or endless program never blocks
// the editor: it can simply be terminated. The messages themselves are in run-protocol.js;
// a web page uses that file with a Web Worker instead of this one.
//
//   runInWorker(text, input, opts)  -> Promise<result>     all input given up front
//   startRun(text, handlers, opts)  -> {sendLine, endInput, kill}   interactive: output arrives
//                                                          line by line, input is asked for when needed
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { m } = require('./messages');
const { serveRun, runOnceWith, startRunWith } = require('./run-protocol');

const STACK_MB = 64;

if (!isMainThread && workerData && workerData.telkomRun) serveRun(workerData, (message) => parentPort.postMessage(message));

// A standalone build (bun build --compile) bundles this file as its own entry point, listed
// after the CLI in scripts/build-bin.mjs. There __filename is the path on the machine that
// built it, so the worker is named by its path inside the bundle instead: next to the
// executable's own entry, e.g. /$bunfs/root/lang/run-worker.js (B:\~BUN\root\... on Windows).
const IN_BUN_BINARY = typeof Bun !== 'undefined' && /^(\/\$bunfs\/|[A-Z]:[\\/]~BUN[\\/])/.test(Bun.main);
const WORKER_FILE = IN_BUN_BINARY ? Bun.main.replace(/[^\\/]*$/, '') + 'lang/run-worker.js' : __filename;

/** The spawn function run-protocol.js expects, on worker_threads. */
function spawnNode(data, events) {
  const w = new Worker(WORKER_FILE, { workerData: { telkomRun: true, ...data }, resourceLimits: { stackSizeMb: STACK_MB } });
  w.on('message', events.message);
  w.once('error', (e) => events.failure(m`Interpreter crash: ${e && e.message}`));
  w.once('exit', (code) => events.failure(m`Runner stopped unexpectedly (exit ${code})`));
  return { terminate: () => { w.terminate(); } };
}

const runInWorker = (text, input = '', opts = {}) => runOnceWith(spawnNode, text, input, opts);
const startRun = (text, handlers, opts = {}) => startRunWith(spawnNode, text, handlers, opts);

module.exports = { runInWorker, startRun, spawnNode };
