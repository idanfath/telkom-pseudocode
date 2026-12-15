// One run of a program in a terminal: prints output as it happens, collects typed lines
// and hands them to input(). Knows nothing about VS Code; it only needs a write(data)
// function for terminal output and gets keystrokes through handleInput(data).
'use strict';
const { analyze } = require('./analyzer');
const { m } = require('./messages');

const RED = '\x1b[31m', DIM = '\x1b[2m', RESET = '\x1b[0m';
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

class RunSession {
  /**
   * @param {string} text program source
   * @param {(data: string) => void} write raw terminal output
   * @param {{onEnd?: (result: any) => void, onPause?: (pause: object) => void, opts?: object, limitHint?: string,
   *   startRun?: Function}} [options]
   *   limitHint is added to the step-limit error, to say where the limit is set;
   *   startRun starts the program (default: lang/run-worker.js, a Node worker thread; a web
   *   page passes run-protocol.js's startRunWith bound to its own Web Worker); with
   *   opts.debug the run is debugged and onPause hears where it stopped (see run-protocol.js)
   */
  constructor(text, write, options = {}) {
    this.text = text;
    this.write = write;
    this.onEnd = options.onEnd || (() => {});
    this.onPause = options.onPause || (() => {});
    this.opts = options.opts || {};
    this.limitHint = options.limitHint || '';
    this.startRun = options.startRun || null;
    this.running = false;
    this.waiting = false; // the program is blocked in input()
    this.line = ''; // what the user is typing
    this.queue = []; // finished lines the program has not read yet
    this.run = null;
  }

  start() {
    const errors = analyze(this.text).filter(d => d.sev === 0);
    if (errors.length) {
      this.write(`${RED}${m`Cannot run: ${errors.length} error(s). Fix them first (see the Problems panel).`}${RESET}\r\n`);
      for (const d of errors.slice(0, 10)) this.write(`  ${m`line ${d.line + 1}: ${d.msg}`}\r\n`);
      if (errors.length > 10) this.write(`  ${m`... and ${errors.length - 10} more`}\r\n`);
      this.onEnd({ output: [], error: null, staticErrors: errors, leaks: 0 });
      return;
    }
    this.running = true;
    const startRun = this.startRun || require('./run-worker').startRun;
    this.run = startRun(this.text, {
      onOutput: (line) => this.write(crlf(line) + '\r\n'),
      onNeedInput: () => {
        this.waiting = true;
        if (this.queue.length) this.feed();
        else if (!this.line) this.write(`${DIM}> ${RESET}`);
      },
      onDone: (result) => this.finish(result),
      onPause: (pause) => this.onPause(pause),
    }, this.opts);
  }

  feed() {
    if (!this.waiting || !this.queue.length) return;
    this.waiting = false;
    this.run.sendLine(this.queue.shift());
  }

  finish(result) {
    if (!this.running) return;
    this.running = false;
    if (result && result.error) {
      const hint = result.error.code === 'step-limit' ? this.limitHint : '';
      this.write(`${RED}${m`Runtime error at line ${result.error.line + 1}: ${result.error.msg}`}${hint}${RESET}\r\n`);
    }
    else if (result && result.staticErrors) this.write(`${RED}${m`Cannot run: ${result.staticErrors.length} error(s).`}${RESET}\r\n`);
    else if (result) this.write(`${DIM}${m`--- done ---`}${RESET}\r\n`);
    this.onEnd(result);
  }

  /** Keystrokes from the terminal. */
  handleInput(data) {
    if (!this.running) return;
    if (data.startsWith('\x1b')) return; // arrow keys and other escape sequences
    for (const ch of data.replace(/\r\n/g, '\r')) {
      if (ch === '\x03') { // Ctrl+C
        this.write('^C\r\n');
        this.kill();
        this.write(`${DIM}${m`--- stopped ---`}${RESET}\r\n`);
        return;
      }
      if (ch === '\r' || ch === '\n') {
        this.write('\r\n');
        this.queue.push(this.line);
        this.line = '';
        this.feed();
      } else if (ch === '\x7f' || ch === '\b') {
        if (!this.line) continue;
        this.line = [...this.line].slice(0, -1).join('');
        this.write('\b \b');
      } else if (ch >= ' ' || ch === '\t') {
        this.line += ch;
        this.write(ch);
      }
    }
  }

  /** Debugging: go on from a pause ('step', 'over', 'out' or 'continue'). */
  resume(mode) {
    if (this.run && this.running && this.run.resume) this.run.resume(mode);
  }

  /** Debugging: stop before the next step. */
  pause() {
    if (this.run && this.running && this.run.pause) this.run.pause();
  }

  /** Debugging: the lines (0-based) to stop at. */
  setBreakpoints(lines) {
    if (this.run && this.running && this.run.setBreakpoints) this.run.setBreakpoints(lines);
  }

  /** Stop the program, if it is still running. */
  kill() {
    if (this.run && this.running) this.run.kill();
  }
}

module.exports = { RunSession };
