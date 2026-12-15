// The debugger: onStep sees every step with the variables, and a run on a worker pauses,
// steps (into, over, out) and stops at breakpoints.
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { runProgram } = require('./lang/interpreter.js');
const { startRun } = require('./lang/run-worker.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const lines = (...l) => l.join('\n') + '\n';

const prog = lines(
  'program t',            // 0
  'kamus',                // 1
  '  type P : <',         // 2
  '    x : integer,',     // 3
  '    s : string',       // 4
  '  >',                  // 5
  '  n : integer',        // 6
  '  arr : array[1..3] of integer', // 7
  '  rec : P',            // 8
  '  q : pointer to integer', // 9
  'algoritma',            // 10
  '  n = 2',              // 11
  '  arr[1] = n',         // 12
  '  rec.s = "hi"',       // 13
  '  allocate(q)',        // 14
  '  *q = f(n)',          // 15
  '  output(*q)',         // 16
  '  deallocate(q)',      // 17
  'endprogram',           // 18
  '',                     // 19
  'function f(a : integer) -> integer', // 20
  'kamus',                // 21
  '  b : integer',        // 22
  'algoritma',            // 23
  '  b = a * 10',         // 24
  '  return b',           // 25
  'endfunction');         // 26

// ---------- onStep, inline ----------
{
  const steps = [];
  let inside = null, before = null;
  const r = runProgram(prog, '', {
    onStep: ({ line, depth, snapshot }) => {
      steps.push([line, depth]);
      if (line === 25) inside = snapshot();
      if (line === 16) before = snapshot();
    },
  });
  ok(r.error === null && r.output.join() === '20', 'a program with onStep runs as usual', JSON.stringify(r));
  ok(JSON.stringify(steps) === JSON.stringify([[11, 0], [12, 0], [13, 0], [14, 0], [15, 0], [24, 1], [25, 1], [16, 0], [17, 0]]), 'one step per statement, with the call depth', JSON.stringify(steps));
  ok(inside && inside.length === 2 && inside[1].name === 'f' && inside[1].kind === 'function', 'the snapshot has the program and the call');
  const fv = Object.fromEntries(inside[1].vars.map(v => [v.name, v]));
  ok(fv.a.value === '2' && fv.b.value === '20' && fv.b.type === 'integer', 'a call\'s parameters and locals', JSON.stringify(inside[1].vars));
  const pv = Object.fromEntries(before[0].vars.map(v => [v.name, v]));
  ok(pv.arr.value === '[3]' && pv.arr.items[0].name === '[1]' && pv.arr.items[0].value === '2' && pv.arr.items[1].value === null, 'arrays: elements by index, null when not assigned', JSON.stringify(pv.arr));
  ok(pv.rec.items.find(i => i.name === 's').value === '"hi"', 'records: fields, strings quoted', JSON.stringify(pv.rec));
  ok(pv.q.value === '→' && pv.q.items[0].value === '20', 'pointers: what they point at', JSON.stringify(pv.q));
}
// a for loop stops once on its header before the first pass, then once per pass
{
  const steps = [];
  runProgram(lines('program t', 'kamus', '  i : integer', 'algoritma', '  for i = 1 to 2 do', '    output(i)', '  endfor', 'endprogram'), '', { onStep: ({ line }) => steps.push(line) });
  ok(JSON.stringify(steps) === '[4,5,4,5]', 'for: header, body, header, body', JSON.stringify(steps));
}
// output(&x) prints the same address with the debugger looking at pointers
{
  const p = lines('program t', 'kamus', '  x : integer', '  p : pointer to integer', 'algoritma', '  p = &x', '  x = 1', '  output(&x)', 'endprogram');
  const plain = runProgram(p).output;
  const watched = runProgram(p, '', { onStep: ({ snapshot }) => snapshot() }).output;
  ok(plain.join() === watched.join(), 'looking at variables does not change the program', plain + ' / ' + watched);
}

// ---------- pausing on a worker ----------
const debugRun = (text, debug, plan) => new Promise((resolve) => {
  const pauses = [], out = [];
  const ctl = startRun(text, {
    onOutput: (l) => out.push(l),
    onNeedInput: () => {},
    onPause: (p) => { pauses.push(p); const next = plan.shift(); if (typeof next === 'function') next(ctl); else ctl.resume(next || 'continue'); },
    onDone: (r) => resolve({ pauses, out, r }),
  }, { debug });
});
{
  const { pauses, out, r } = await debugRun(prog, { pauseAtStart: true }, ['step', 'over', 'over', 'over', 'step', 'out', 'continue']);
  const where = pauses.map(p => `${p.line}@${p.depth}`).join(' ');
  ok(where === '11@0 12@0 13@0 14@0 15@0 24@1 16@0', 'step, over, into a call, out of it', where);
  ok(pauses[5].frames.at(-1).name === 'f' && pauses[5].frames.length === 2, 'a pause carries the call stack');
  ok(r && r.error === null && out.join() === '20', 'the run finishes after continue', JSON.stringify(r));
  ok(JSON.stringify([...pauses.map(p => p.ran), r.ran]) === '[[],[11],[12],[13],[14],[15],[24,25],[16,17]]', 'each stop tells which lines ran since the last one', JSON.stringify([...pauses.map(p => p.ran), r.ran]));
}
{
  const { pauses } = await debugRun(prog, { breakpoints: [24, 17] }, ['continue', 'continue']);
  ok(pauses.map(p => p.line).join() === '24,17' && pauses.every(p => p.breakpoint), 'continue stops at each breakpoint');
}
{
  const loop = lines('program t', 'kamus', '  i : integer', 'algoritma', '  for i = 1 to 5 do', '    output(i)', '  endfor', 'endprogram');
  const { pauses, out } = await debugRun(loop, { breakpoints: [5] }, ['continue', (ctl) => { ctl.setBreakpoints([]); ctl.resume('continue'); }]);
  ok(pauses.length === 2 && out.length === 5, 'breakpoints can be cleared while paused', `${pauses.length} pauses, ${out.length} lines`);
}
{
  // pause an endless loop from outside
  const endless = lines('program t', 'kamus', '  i : integer', 'algoritma', '  i = 0', '  while true do', '    i = 1 - i', '  endwhile', 'endprogram');
  const at = await new Promise((resolve) => {
    const ctl = startRun(endless, { onOutput() {}, onNeedInput() {}, onPause: (p) => { ctl.pause(); resolve(p.line); ctl.kill(); }, onDone() {} }, { maxSteps: Infinity, debug: {} });
    setTimeout(() => ctl.pause(), 100);
  });
  ok(at === 5 || at === 6, 'a running program can be paused', String(at));
}
{
  // stop while paused
  const r = await new Promise((resolve) => {
    const ctl = startRun(prog, { onOutput() {}, onNeedInput() {}, onPause: () => ctl.kill(), onDone: resolve }, { debug: { pauseAtStart: true } });
  });
  ok(r === null, 'a paused run can be stopped');
}
{
  // no debug option: no pauses, even with onPause given
  let paused = false;
  const r = await new Promise((resolve) => startRun(prog, { onOutput() {}, onNeedInput() {}, onPause: () => { paused = true; }, onDone: resolve }));
  ok(!paused && r.error === null, 'a normal run never pauses');
}

if (fails) { console.error(`\n${fails} debug check(s) failed`); process.exit(1); }
console.log('\nAll debug checks passed.');
