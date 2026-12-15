<p align="center">
  <img src="https://raw.githubusercontent.com/idanfath/telkom-pseudocode/main/images/icon.png" width="96" alt="">
</p>

<h1 align="center">Telkom Pseudocode</h1>

<p align="center">
  Write, check and run Telkom University pseudocode: <a href="https://pseudo.zidanbox.com">in your browser</a>, in VS Code, in a terminal, or through your AI assistant.
</p>

<p align="center">
  <a href="https://pseudo.zidanbox.com"><img src="https://img.shields.io/badge/try%20online-pseudo.zidanbox.com-c8102e" alt="Try online at pseudo.zidanbox.com"></a>
  <a href="https://github.com/idanfath/telkom-pseudocode/actions/workflows/ci.yml"><img src="https://github.com/idanfath/telkom-pseudocode/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/telkom-pseudocode"><img src="https://img.shields.io/npm/v/telkom-pseudocode?color=cb3837" alt="npm"></a>
  <a href="https://github.com/idanfath/telkom-pseudocode/releases/latest"><img src="https://img.shields.io/github/v/release/idanfath/telkom-pseudocode" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

```
program Halo
kamus
  nama : string
algoritma
  output("Siapa namamu?")
  input(nama)
  output("Halo, " + nama)
endprogram
```

```console
$ tpseudo halo.pseudo
Siapa namamu?
> Budi Santoso
Halo, Budi Santoso
```

## Try it online

Open **[pseudo.zidanbox.com](https://pseudo.zidanbox.com)** to write, check and run Telkom pseudocode right in your browser — nothing to install, no account, runs locally on the page ([web repo](https://github.com/idanfath/telkom-pseudocode-web)).

[![Telkom Pseudocode web editor](https://raw.githubusercontent.com/idanfath/telkom-pseudocode/main/images/web.png)](https://pseudo.zidanbox.com)

## What's inside

| | |
|---|---|
| **Web editor** | [pseudo.zidanbox.com](https://pseudo.zidanbox.com) — browser editor with live diagnostics, interactive terminal, sample gallery and shareable links ([source](https://github.com/idanfath/telkom-pseudocode-web)). |
| **Checker** | Catches syntax, name and type errors and the course's style rules, as you type. |
| **Runner** | Runs programs with live output; `input(...)` waits for you to type. Overflow, out-of-bounds, `NIL` and endless loops become clear errors with a line number. |
| **VS Code extension** | Highlighting, snippets, live checking, completion, hover, go to definition, rename, outline, a ▶ Run button and a step debugger. |
| **`tpseudo` command line** | Checks and runs files in any terminal. Works on its own, no Node needed. |
| **Agent skill** | Teaches Claude, Codex, Cursor and others the format, and has them check their answers with `tpseudo`. |
| **Library** | The same checker and runner as a package, for building your own tools (powers the web editor). |

All of them share one checker and one runner, so a program behaves the same everywhere:

```mermaid
flowchart LR
  core["<b>lang/</b><br>lexer → parser → analyzer → interpreter"]
  core --> web["Web editor<br>(pseudo.zidanbox.com)"]
  core --> ext["VS Code extension"]
  core --> cli["tpseudo"]
  core --> lib["npm library"]
  cli --> skill["Agent skill<br>(checks its answers)"]
```

![Live checking and diagnostics](https://raw.githubusercontent.com/idanfath/telkom-pseudocode/main/images/diagnostics.png)

![Running a program in the terminal](https://raw.githubusercontent.com/idanfath/telkom-pseudocode/main/images/runner.png)

## Install

**VS Code extension.** Download the `.vsix` from the [latest release](https://github.com/idanfath/telkom-pseudocode/releases/latest), then Extensions view → `...` → *Install from VSIX...*, or:

```bash
code --install-extension telkom-pseudocode-<version>.vsix
```

**Command line.** With Node 18+:

```bash
npm i -g telkom-pseudocode          # installs tpseudo
npx telkom-pseudocode main.pseudo   # or run once without installing
```

Without Node, download a standalone `tpseudo` for Windows, Linux or macOS from the [latest release](https://github.com/idanfath/telkom-pseudocode/releases/latest). It bundles its own runtime, so it is large (60–95 MB, or 15–37 MB as `.zip` / `.tar.xz`).

**Agent skill.**

```bash
npx skills add idanfath/telkom-pseudocode                                  # Claude Code, Codex, Cursor and other agents
/plugin install telkom-pseudocode --marketplace idanfath/telkom-pseudocode  # inside Claude Code, as a plugin
```

On claude.ai, upload [`telkom-pseudocode-skill.zip`](https://github.com/idanfath/telkom-pseudocode/releases/latest/download/telkom-pseudocode-skill.zip) under Settings → Capabilities → Skills.

## Editor features

<details open>
<summary><b>Live checking</b>, as you type (also <i>Telkom Pseudocode: Check File</i>)</summary>

- Syntax of every statement and declaration, unclosed blocks, misplaced `else` / `endif`.
- Undeclared names, unknown types, duplicate declarations, reserved words used as names.
- **Types**: wrong-type assignments, arguments and return values, non-boolean conditions, `integer / integer`, comparing structs or arrays, `.` on a pointer and `->` on a struct, wrong argument counts, assigning to a constant.
- Course structure rules: no blank lines between `program` / `kamus` / `algoritma` / `endprogram`, a blank line between units, procedure `I.S.` / `F.S.`, parameter modes, `<-`, `output("x" + number)`, `array[0..MAX]`, `for ... to n`.
- Variables that may be read before they are assigned, and declarations that are never used.
- Functions that can reach `endfunction` without a `return`, duplicate `case` labels, integer constants outside the 32-bit range.

</details>

<details open>
<summary><b>Run</b> (▶ button, <code>Ctrl+F5</code>, or <i>Telkom Pseudocode: Run File</i>)</summary>

The program runs in a terminal. Output appears as it is printed and `input(...)` waits for you to type a line. `Ctrl+C` stops it. Checker errors block the run; runtime errors print as `Runtime error at line N: message`.

</details>

<details open>
<summary><b>Debug</b> (<code>F5</code>, the debug button, or <i>Telkom Pseudocode: Debug File</i>)</summary>

Click left of a line number for a breakpoint, then press `F5`; no `launch.json` needed. Without a breakpoint the program stops on its first instruction. While it is stopped, VS Code shows the variables (arrays, records and what pointers point at open up) and the call stack, and `F10` / `F11` / `Shift+F11` step over, into and out of a call. Hover a variable for its value, or add things like `arr[i]` or `p->info` to Watch. Output and `input(...)` stay in the same terminal as Run. Changing a variable's value and conditional breakpoints are not supported.

In a `launch.json`: `"type": "telkom-pseudocode"`, `"request": "launch"`, `"program": "${file}"` and `"stopOnEntry"`.

</details>

<details>
<summary><b>Code intelligence</b></summary>

- **Completion**: declared variables with their types, functions and procedures with their parameters, struct fields after `.` and `->` through any chain (`p->next->`, `d[i].`, `((L.first)->next)->`), types inside `kamus`.
- **Hover** shows a name's declaration as written: a variable's type, a constant's value, a struct's fields, a subprogram's header.
- **Go to Definition** (`F12`), **Find All References** (`Shift+F12`) and **Rename** (`F2`) for variables, constants, parameters, loop variables, types, functions and procedures, with scope and shadowing respected.
- **Outline** and breadcrumbs (`Ctrl+Shift+O`): the program, each function and procedure, and what each `kamus` declares.

</details>

<details>
<summary><b>Format Document</b> (<code>Shift+Alt+F</code>)</summary>

Fixes indentation (two spaces per block; `case` labels one step in, their statements two), keyword case (`PROGRAM` → `program`), spacing around operators and after commas, and the blank lines the checker forbids. Comments stay as written. A line is only re-spaced when it still reads as exactly the same tokens afterwards, so formatting never changes what a program does.

</details>

<details>
<summary><b>Editing</b></summary>

Highlighting for comments `{ }`, strings, chars, numbers, keywords, types, `NIL` and operators; `{ }` comment toggle, bracket matching, indentation and folding for every block; snippets for `program`, `function`, `procedure`, `if`, `case`, `for`, `while`, `repeat`, `array`, `struct`, `sll`, `output`.

</details>

**Settings**: `telkomPseudocode.maxSteps`, how many steps a run may take before it is reported as a possible infinite loop (`0` = no limit). `telkomPseudocode.language`, the language of problems, run errors, hovers and completion: `id`, `en`, or `auto` to follow VS Code's display language.

## Command line

```bash
tpseudo main.pseudo                 # check, then run; input() reads what you type
tpseudo main.pseudo < input.txt     # or reads from a file
tpseudo check a.pseudo b.pseudo     # errors and warnings, no run
tpseudo check - < code.txt          # check code piped in on stdin
tpseudo format a.pseudo b.pseudo    # fix indentation, spacing and keyword case in place (also: fmt)
tpseudo format --check *.pseudo     # list the files that need it, change nothing
tpseudo format - < messy.txt        # format what is piped in, print it
```

| Option | |
|---|---|
| `--max-steps <n>` | stop after `n` steps (default 10,000,000; `0` = no limit) |
| `--no-check` | run even when the checker finds errors |
| `--check` | `format` only: change nothing, list the files that need formatting (exit `1` if any) |
| `--no-color` | plain output (also when `NO_COLOR` is set) |
| `--lang <en\|id>` | language of the messages (default: `TPSEUDO_LANG`, else the system's: Indonesian for an `id` locale, English otherwise) |

Errors go to stderr as `file:line:col: error: message`, program output to stdout. Files may be UTF-8 (with or without a byte order mark) or UTF-16, as Windows Notepad saves them.

| Exit code | Meaning |
|---|---|
| `0` | ok |
| `1` | checker errors (`format --check`: files need formatting) |
| `2` | runtime error |
| `3` | bad arguments or unreadable file |
| `130` | stopped with `Ctrl+C` |

## How programs run

- **Input** is separated by spaces, on one line or several: `input(a, b)` accepts `3 4` or `3`, Enter, `4`. A `string` that is the last variable of an `input(...)` takes the rest of its line, so `input(nama)` reads `Budi Santoso` whole.
- Every variable, pointers included, must be assigned before it is read (`p = NIL` to start a pointer empty).
- `integer` is 32-bit, `-2147483648..2147483647` (unconfirmed). A result outside that range is an `Integer overflow` error, not a wrong number; use `real` for bigger values.
- Coercions: `integer → real`, and `char → string` on assignment to a string variable. Nothing else converts.
- Assigning a struct copies it. Arrays cannot be assigned whole; as parameters they are copied for `in` and shared for `in/out`.
- Array bounds are constant expressions over declared constants: `array[0..MAX-1]`.
- Subprograms see the program's `kamus`; their own `kamus` shadows it.
- A subrange `integer[0..100]` is enforced on assignment and input.
- `&x` prints as a hex address, stable within a run.
- A `for` loop that never runs still leaves its variable at the start value.
- Memory allocated and never deallocated prints a warning at the end.
- Limits: 1000 nested calls and 10,000,000 steps (one statement or one pass of a loop). Change the step limit with the `telkomPseudocode.maxSteps` setting or `tpseudo --max-steps`.
- `function` / `procedure` headers inside `kamus` (prototype style from some course material) are accepted and ignored; declare the subprogram itself outside the program block.
- Keywords are lowercase. `PROGRAM` or `Integer` is reported with the spelling to use.

## Unconfirmed rules

These follow the course material as far as it goes. Course modules differ; your lecturer's version wins.

- `integer` is 32-bit.
- `s[i]` reads a `char`, which becomes a 1-character `string` when assigned to a string variable. `s[i] = "a"` writes; `s[i] = 'a'` is a type error. `"abc" + s[i]` is a type error (string `+` needs two strings).
- `integer / integer` is not allowed (use `div`); `real div real` is.
- `div` and `mod` both truncate toward zero: `-7 div 3 = -2`, `-7 mod 3 = -1`.
- `repeat` runs at least once and stops when its condition is true.

## Not done yet

- The names of commands and settings in VS Code's own menus are in English only.

## Agent skill

[`skills/telkom-pseudocode/SKILL.md`](skills/telkom-pseudocode/SKILL.md) teaches an AI assistant the format: types, `kamus` declarations, control flow, functions and procedures, pointers, linked lists, and the common mistakes. It loads when you mention pseudocode, `kamus`, `algoritma` and similar, or ask to convert code to or from pseudocode.

After writing a program, function or procedure, the assistant runs `npx telkom-pseudocode check` (or `tpseudo check`) on it and fixes what the checker reports. Without Node or network access it falls back to the written rules. Every example in the skill is checked by `npm run check`, so the skill and the checker cannot drift apart unnoticed.

## Use as a library

```bash
npm i telkom-pseudocode
```

```js
const { analyze, runProgram } = require('telkom-pseudocode');

analyze(source);                    // [{ line, col, endCol, sev, msg }]  0-based; sev 0 = error
runProgram(source, '3 4');          // { output: [...], error, staticErrors, leaks }  input given up front
format(source);                     // the same program in the course's style
```

The main entry needs nothing from Node, so a bundler can put it in a web page. It also has completion (`getCompletions`), hover, definition, references, outline and rename, as the extension uses them.

**Messages** are in English. `setLanguage('id')` switches everything the library says (problems, run errors, hovers, completion) to Indonesian, runs on a worker included; `getLanguage()` tells which is on.

**Interactive runs** happen on a worker, so an endless program can be stopped and `input()` can wait for a line. The messages live in [`lang/run-protocol.js`](lang/run-protocol.js); only starting the worker differs by platform:

```mermaid
sequenceDiagram
  participant Main as Main thread<br>startRunWith()
  participant W as Worker<br>serveRun()
  Main->>W: start { text, opts, shared }
  W-->>Main: out "Siapa namamu?"
  W-->>Main: need-input
  Note over W: blocked in Atomics.wait
  Main->>W: line via SharedArrayBuffer + Atomics.notify
  W-->>Main: done { result }
```

- **Node**: `require('telkom-pseudocode/lang/run-worker')` gives `startRun(text, handlers, opts)` on `worker_threads`.
- **Browser**: start a Web Worker that calls `serveRun(event.data, postMessage)`, and pass a `spawn(data, events)` function for it to `startRunWith`. Interactive input uses `SharedArrayBuffer`, so the page must be cross-origin isolated (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`). Without that, `runOnceWith` still runs with all input given up front.

**Debugging** a run: pass `debug: { breakpoints: [lines], pauseAtStart: true }` in the options of `startRunWith` (or `startRun`) and an `onPause` handler. The run stops before a line runs, and `onPause` gets `{ line, depth, breakpoint, frames, ran }`: `frames` are the program and each active call, innermost last, with their variables (arrays, records and pointers as nested items); `ran` lists the lines that ran since the stop before (the result has it too, for the last stretch). Go on with `resume('step' | 'over' | 'out' | 'continue')`; `setBreakpoints(lines)` changes the breakpoints at any time, and `pause()` stops a running program before its next step. Lines are 0-based. The pause uses the same `Atomics.wait` as `input()`, so it needs the same cross-origin isolation in a browser. Inline, `runProgram(text, input, { onStep })` calls `onStep({ line, depth, snapshot })` before every step.

## Development

No dependencies and no build step. `npm run check` runs every check: grammar, checker, runner, completion, rename, formatter, debugger, messages in both languages, navigation, extension wiring, the VS Code debugger, the command line, the skill's examples, and a robustness pass that feeds thousands of half-typed programs to all of them.

The language lives in `lang/` and does not import VS Code:

| File | Job |
|---|---|
| `lexer.js` | text → tokens; the one list of reserved words |
| `parser.js` | tokens → one syntax tree for the file; recovers at every line |
| `types.js` | what a type is and which types fit together |
| `analyzer.js` | tree → model: scopes, types, every diagnostic, every reference |
| `interpreter.js` | runs the analyzed tree |
| `run-protocol.js` | running on a worker, independent of platform |
| `run-worker.js` | the same on a Node worker thread |
| `run-session.js` | a run in a terminal: echo, line editing, `Ctrl+C` |
| `completion.js`, `rename.js`, `navigate.js` | lookups into the model: completion, rename, definition, references, hover, outline |
| `messages.js`, `messages-id.js` | every message: written in English as ``m`...` `` where it is used, with its Indonesian text in the second file (`npm run check` fails when one is missing) |
| `index.js` | the library's public entry |

`bin/tpseudo.js` is the command line. `debug-adapter.js` speaks the Debug Adapter Protocol for the debugger. `extension.js` only connects these to VS Code: press `F5` in VS Code to open an Extension Development Host and try a file from `samples/`. `npm link` puts your working copy's `tpseudo` on your PATH.

`skills/telkom-pseudocode/` is the agent skill and `.claude-plugin/` lists it as a Claude Code plugin. Its code blocks are tagged for `scripts/check-skill.mjs`: ` ```pseudo ` must pass the checker, ` ```pseudo wrong ` must fail it, ` ```pseudo fragment ` is not checked, and ` ```pseudo kamus name=x ` / `uses=x` share declarations between blocks.

CI runs `npm run check` on Linux, Windows and macOS, then builds the standalone executables once and runs the command-line checks with each one on a clean machine of its own OS.

### Release

```bash
npx @vscode/vsce package     # telkom-pseudocode-<version>.vsix: the editor extension
npm stage publish            # the command line and library on npm (see .npmignore);
                             # then approve it with 2FA: npm stage approve <id>, or npmjs.com → Staged Packages
npm run build:bin            # dist/tpseudo-<platform> standalone executables (needs Bun), plus .tar.xz / .zip of each
npm run build:skill          # dist/telkom-pseudocode-skill.zip: the skill for claude.ai
```

`npm run build:bin linux-x64` builds one platform only. To check a built executable: `TPSEUDO_BIN=dist/tpseudo-linux-x64 node scripts/check-cli.mjs`.

## License

[MIT](LICENSE)
