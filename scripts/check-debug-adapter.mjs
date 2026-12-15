// The VS Code debugger's protocol side (debug-adapter.js), driven as the editor drives it:
// breakpoints, stepping, the stack, variables, evaluate, pause and stopping. No VS Code needed.
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const { DebugAdapter, stopLines } = require('./debug-adapter.js');
const { runProgram } = require('./lang/interpreter.js');
const { RunSession } = require('./lang/run-session.js');

let fails = 0;
const ok = (cond, msg, extra = '') => { if (!cond) { fails++; console.error('FAIL:', msg, extra); } else console.log('ok:', msg); };
const until = async (cond, ms = 5000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 5)); return cond(); };
const lines = (...l) => l.join('\n') + '\n';

const prog = lines(
  'program t',                          // 1
  'kamus',                              // 2
  '  type P : <',                       // 3
  '    x : integer,',                   // 4
  '    next : pointer to P',            // 5
  '  >',                                // 6
  '  n : integer',                      // 7
  '  arr : array[1..3] of integer',     // 8
  '  q : pointer to P',                 // 9
  'algoritma',                          // 10
  '  n = 2',                            // 11
  '  arr[n] = 7',                       // 12
  '  allocate(q)',                      // 13
  '  q->x = f(n)',                      // 14
  '',                                   // 15
  '  output(q->x)',                     // 16
  '  deallocate(q)',                    // 17
  'endprogram',                         // 18
  '',                                   // 19
  'function f(a : integer) -> integer', // 20
  'kamus',                              // 21
  '  b : integer',                      // 22
  'algoritma',                          // 23
  '  b = a * 10',                       // 24
  '  return b',                         // 25
  'endfunction');                       // 26

/** An editor connected to a new adapter. */
function editor(text) {
  const seen = [];
  let seq = 0, screen = '';
  const adapter = new DebugAdapter((msg) => seen.push(JSON.parse(JSON.stringify(msg))), {
    readFile: () => text,
    start: (source, options) => new RunSession(source, (d) => { screen += d; }, options),
  });
  const ask = async (command, args) => {
    const n = ++seq;
    adapter.handle({ type: 'request', seq: n, command, arguments: args });
    await until(() => seen.some(m => m.request_seq === n));
    const r = seen.find(m => m.request_seq === n);
    return r.success ? r.body || {} : { failed: r.message };
  };
  const events = (name) => seen.filter(m => m.event === name);
  let stops = 0;
  const stopped = async () => { stops++; await until(() => events('stopped').length >= stops || events('terminated').length); return (events('stopped')[stops - 1] || { body: null }).body; };
  const launch = async (breakpoints, args = {}) => {
    await ask('initialize', { linesStartAt1: true });
    const launched = ask('launch', { program: '/x/t.pseudo', ...args });
    await until(() => events('initialized').length);
    const set = await ask('setBreakpoints', { source: { path: '/x/t.pseudo' }, breakpoints: breakpoints.map(line => ({ line })) });
    await ask('setExceptionBreakpoints', { filters: [] });
    await ask('configurationDone');
    await launched;
    return set.breakpoints;
  };
  const stack = async () => (await ask('stackTrace', { threadId: 1 })).stackFrames.map(f => `${f.name}:${f.line}`).join(' ');
  return { adapter, seen, ask, events, stopped, launch, stack, screen: () => screen };
}

// a breakpoint can only sit on a line the interpreter stops on, and on all of those
{
  const text = lines('program t', 'kamus', '  i, n : integer', 'algoritma', '  n = 0', '  repeat', '    n = n + 1', '  until n > 2', '  for i = 1 to 2 do', '    case i of',
    '      1:', '        output(1)', '      else:', '        output(2)', '    endcase', '  endfor', '  while n > 0 do', '    if n == 2 then', '      n = 0', '    else', '      n = n - 1', '    endif', '  endwhile', 'endprogram');
  const hit = new Set();
  runProgram(text, '', { onStep: ({ line }) => hit.add(line) });
  ok(JSON.stringify(stopLines(text)) === JSON.stringify([...hit].sort((a, b) => a - b)), 'stopLines gives the lines a run stops on', JSON.stringify([stopLines(text), [...hit]]));
}
{
  const e = editor(prog);
  const set = await e.launch([15, 24, 26]);
  ok(set[0].verified && set[0].line === 16 && set[1].line === 24 && !set[2].verified, 'a breakpoint on a line that never runs moves down, or is refused', JSON.stringify(set));
  let stop = await e.stopped();
  ok(stop.reason === 'breakpoint' && await e.stack() === 'f:24 t:14', 'stops in the function, with the call stack', JSON.stringify(stop) + await e.stack());

  const local = (await e.ask('scopes', { frameId: 1 })).scopes;
  ok(local.map(s => s.name).join() === 'Local,Global', 'a call shows its own variables and the global ones');
  const vars = async (ref) => (await e.ask('variables', { variablesReference: ref })).variables;
  const own = await vars(local[0].variablesReference);
  ok(own.map(v => `${v.name}=${v.value}`).join() === 'b=(no value yet),a=2', 'locals and parameters', JSON.stringify(own));
  const arr = (await vars(local[1].variablesReference)).find(v => v.name === 'arr');
  ok((await vars(arr.variablesReference)).map(v => v.value).join() === '(no value yet),7,(no value yet)', 'an array opens to its elements');

  const value = async (expression, frameId) => { const r = await e.ask('evaluate', { expression, frameId }); return r.failed || r.result; };
  ok(await value('a', 1) === '2' && await value('n', 1) === '2' && await value('arr[n]', 1) === '7' && await value('arr[2]', 0) === '7', 'evaluate: locals, globals, elements');
  ok(await value('q->x', 1) === '(no value yet)' && await value('(*q).x', 1) === '(no value yet)', 'evaluate: through a pointer', await value('(*q).x', 1));
  ok(/not a variable/.test(await value('a', 0)) && /Only variables/.test(await value('a + 1', 1)) && /Only variables/.test(await value('', 1)), 'evaluate: anything else is refused');

  await e.ask('stepOut');
  stop = await e.stopped();
  ok(stop.reason === 'breakpoint' && await e.stack() === 't:16', 'step out', await e.stack());
  ok(await value('q->x') === '20', 'the result arrived');
  await e.ask('next');
  stop = await e.stopped();
  ok(stop.reason === 'step' && await e.stack() === 't:17', 'step over');
  await e.ask('continue');
  ok(await e.stopped() === null && e.events('exited')[0].body.exitCode === 0 && e.events('terminated').length === 1, 'runs to the end, once', JSON.stringify(e.events('terminated')));
  ok(/20\r\n.*--- done ---/s.test(e.screen()), 'output goes to the terminal', JSON.stringify(e.screen()));
  ok((await e.ask('stackTrace', { threadId: 1 })).stackFrames.length === 0 && /not paused/.test((await e.ask('evaluate', { expression: 'n' })).failed), 'nothing is shown after the end');
}
{ // stopOnEntry, step into, changing breakpoints while stopped
  const e = editor(prog);
  await e.launch([], { stopOnEntry: true });
  ok((await e.stopped()).description === 'Paused at the start' && await e.stack() === 't:11', 'stop on entry');
  const b = await e.ask('setBreakpoints', { source: { path: '/x/t.pseudo' }, breakpoints: [{ line: 14 }] });
  ok(b.breakpoints[0].verified, 'breakpoints can change during a run');
  await e.ask('continue');
  await e.stopped();
  await e.ask('stepIn');
  await e.stopped();
  ok(await e.stack() === 'f:24 t:14', 'step into a function', await e.stack());
  await e.ask('disconnect');
  ok(await until(() => e.events('terminated').length === 1), 'disconnect stops a paused program');
}
{ // pause an endless program
  const e = editor(lines('program t', 'kamus', '  n : integer', 'algoritma', '  n = 0', '  while true do', '    n = 1 - n', '  endwhile', 'endprogram'));
  await e.launch([]);
  await new Promise(r => setTimeout(r, 100));
  await e.ask('pause');
  const stop = await e.stopped();
  ok(stop && stop.reason === 'pause', 'pause', JSON.stringify(stop));
  await e.ask('terminate');
  ok(await until(() => e.events('terminated').length === 1), 'terminate');
}
{ // a program with errors, a run error, running without the debugger, another file
  let e = editor(lines('program t', 'kamus', 'algoritma', '  x = 1', 'endprogram'));
  await e.launch([4]);
  ok(await e.stopped() === null && /Cannot run: 1 error/.test(e.screen()) && e.events('exited')[0].body.exitCode === 1, 'checker errors end the session', e.screen());
  e = editor(lines('program t', 'kamus', 'algoritma', '  output(1 div 0)', 'endprogram'));
  await e.launch([4], { noDebug: true });
  ok(await e.stopped() === null && /line 4: Division by zero/.test(e.screen()), 'without debugging it never stops; run errors are in the terminal', e.screen());
  e = editor(prog);
  await e.ask('initialize', {});
  ok(/open a .pseudo file/.test((await e.ask('launch', {})).failed), 'no program to debug');
  e.adapter.program = '/x/t.pseudo';
  const b = await e.ask('setBreakpoints', { source: { path: '/x/other.pseudo' }, breakpoints: [{ line: 11 }] });
  ok(b.breakpoints[0].verified === false, 'breakpoints in another file do not count');
}

if (fails) { console.error(`\n${fails} failure(s)`); process.exit(1); }
console.log('\nAll debug adapter checks passed.');
process.exit(0);
