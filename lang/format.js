// Formatter: indentation, spacing and keyword case in the course's style.
//
//   format(text, { indent: 2 }) -> text
//
// - program / function / procedure, kamus, algoritma and end* start at column 0; what is inside
//   them is indented one step, and each if / while / for / repeat / case block one more. In a
//   case, the labels (1:, else:) are one step in and their statements two.
// - Keywords take their proper case (PROGRAM -> program, nil -> NIL).
// - Spacing: one space around operators and after commas, none inside brackets, in a range
//   (array[0..MAX-1]) or around p->field; ' : ' in declarations, '1:' in case labels. A parameter list keeps the
//   spacing written before its ':' (both 'a: integer' and 'a : integer' are in the course).
// - Blank lines: none at the start, at the end, or where the checker forbids them (next to
//   kamus / algoritma / end*); more than one in a row become one.
// - Comments are kept as written. The lines inside a multi-line { comment } are not touched.
//
// Formatting never changes what a line means: each re-spaced line is tokenized again and must
// give the same tokens as before, or the line keeps its own spacing and is only re-indented.
'use strict';
const { tokenizeLine, UNIT_OPEN, UNIT_CLOSE, BASE_TYPES } = require('./lexer');

const SECTION_OPEN = ['kamus', 'dictionary', 'algoritma', 'algorithm'];
const CLOSERS = { endif: 'if', endwhile: 'while', endfor: 'for', endcase: 'case', until: 'repeat' };
const CALLABLE = new Set(['output', 'input', 'allocate', 'deallocate', 'len']);
const UNARY = new Set(['-', '+', '*', '&']);
// array[0..9] and a subrange integer[0..100]: the bracket sits on the word
const RANGE_WORDS = new Set(['array', ...BASE_TYPES]);
// the checker's blank-line rule (parser.js)
const NO_BLANK_BEFORE = /^\s*(kamus|algoritma|dictionary|algorithm|endprogram|endfunction|endprocedure)\b/;
const NO_BLANK_AFTER = /^\s*(kamus|algoritma|dictionary|algorithm)\b/;

/**
 * @param {string} text
 * @param {{indent?: number}} [opts] spaces per level (default 2)
 * @returns {string}
 */
function format(text, opts = {}) {
  const unit = ' '.repeat(opts.indent ?? 2);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const raw = text.replace(/^﻿/, '').split(/\r?\n/);
  const out = [];

  const comment = { inComment: false };
  let section = ''; // '', 'kamus', 'algoritma'
  /** @type {{kind: string, branch?: boolean}[]} */
  let stack = [];
  const depth = () => (section ? 1 : 0) + stack.reduce((n, b) => n + (b.kind === 'case' ? (b.branch ? 2 : 1) : 1), 0);

  for (const line of raw) {
    const startsInComment = comment.inComment;
    const toks = tokenizeLine(line, 0, comment);
    if (startsInComment) {
      // inside a { multi-line comment }: as written
      out.push(line.replace(/\s+$/, ''));
      continue;
    }
    if (!toks.length) {
      out.push('');
      continue;
    }
    const code = toks.filter((t) => t.kind !== 'comment');
    const first = code[0]?.text;
    const has = (w) => code.some((t) => t.kind === 'keyword' && t.text === w);
    let level;
    let caseLabel = false;

    if (!code.length) {
      level = depth(); // a comment line: where the next statement would go
    } else if (UNIT_OPEN.includes(first) || UNIT_CLOSE.includes(first)) {
      section = '';
      stack = [];
      level = 0;
    } else if (SECTION_OPEN.includes(first)) {
      section = first;
      stack = [];
      level = 0;
    } else if (CLOSERS[first]) {
      const want = CLOSERS[first];
      const at = stack.map((b) => b.kind).lastIndexOf(want);
      if (at >= 0) stack.length = at;
      level = depth();
    } else if (first === '>' && stack.at(-1)?.kind === 'record') {
      stack.pop();
      level = depth();
    } else if (stack.at(-1)?.kind === 'case' && code.some((t) => t.kind === 'sep' && t.text === ':')) {
      // a case label: 1:, 'a':, else:
      const c = stack.at(-1);
      c.branch = false;
      level = depth();
      c.branch = true;
      caseLabel = true;
    } else if (first === 'else' && stack.at(-1)?.kind === 'if') {
      level = depth() - 1;
    } else {
      level = depth();
    }

    // blocks this line opens
    if (code.length && !caseLabel) {
      if (first === 'if' && !has('endif')) stack.push({ kind: 'if' });
      else if ((first === 'while' || first === 'for') && !has('end' + first)) stack.push({ kind: first });
      else if (first === 'repeat' && !has('until')) stack.push({ kind: 'repeat' });
      else if (first === 'case' && !has('endcase')) stack.push({ kind: 'case', branch: false });
      else if (code.at(-1).kind === 'op' && code.at(-1).text === '<' && has('type')) stack.push({ kind: 'record' });
    }

    const indent = unit.repeat(Math.max(0, level));
    // trailing spaces belong to a string left open at the end of the line
    const openString = toks.at(-1).kind === 'error' && toks.at(-1).text.startsWith('"');
    const content = openString ? line.trimStart() : line.trim();
    const spaced = respace(toks, line, { caseLabel, header: UNIT_OPEN.includes(first), kamus: section === 'kamus' || section === 'dictionary' });
    out.push(indent + (spaced !== null && sameTokens(spaced, content) ? spaced : content));
  }

  return blankLines(out).join(eol) + eol;
}

/** One line from its tokens with standard spacing, or null when the line has a lexer error. */
function respace(toks, line, ctx) {
  if (toks.some((t) => t.kind === 'error')) return null;
  const src = (t) => (t.kind === 'keyword' || t.kind === 'constant' ? t.text : line.slice(t.col, t.col + t.text.length));
  const end = (t) => t.col + (t.badCase ?? t.text).length;
  let s = '';
  let prev = null;
  let prevUnary = false;
  let arrowIsReturn = false;
  let range = 0; // inside array[lo..hi]: no spaces at all, as in array[0..MAX-1]
  for (const t of toks) {
    const isOp = (x, ...texts) => x && (x.kind === 'op' || x.kind === 'sep') && texts.includes(x.text);
    const unary =
      t.kind === 'op' &&
      UNARY.has(t.text) &&
      (!prev || (prev.kind === 'op' && !isOp(prev, ')', ']')) || prev.kind === 'sep' || prev.kind === 'keyword');
    let gap = ' ';
    if (!prev) gap = '';
    else if (t.kind === 'comment' || prev.kind === 'comment') gap = ' ';
    else if (isOp(t, ')', ']', ',', ';', '.')) gap = '';
    else if (isOp(prev, '(', '[', '.')) gap = '';
    else if (isOp(t, '..') || isOp(prev, '..')) gap = '';
    else if (isOp(t, '->')) {
      arrowIsReturn = ctx.header && isOp(prev, ')');
      gap = arrowIsReturn ? ' ' : '';
    } else if (isOp(prev, '->')) gap = arrowIsReturn ? ' ' : '';
    else if (isOp(t, '(')) gap = prev.kind === 'ident' || (prev.kind === 'keyword' && CALLABLE.has(prev.text)) || isOp(prev, ')') ? '' : ' ';
    else if (isOp(t, '[')) gap = prev.kind === 'ident' || isOp(prev, ']', ')') || (prev.kind === 'keyword' && RANGE_WORDS.has(prev.text)) ? '' : ' ';
    else if (prevUnary) gap = '';
    else if (range && t.kind !== 'keyword' && prev.kind !== 'keyword') gap = '';
    else if (isOp(t, ':')) {
      if (ctx.caseLabel) gap = '';
      else if (ctx.header) gap = t.col > end(prev) ? ' ' : '';
      else gap = ' ';
    }
    s += gap + src(t);
    if (isOp(t, '[') && prev?.kind === 'keyword' && RANGE_WORDS.has(prev.text)) range = 1;
    else if (range && isOp(t, '[')) range++;
    else if (range && isOp(t, ']')) range--;
    prev = t;
    prevUnary = unary;
  }
  return s;
}

/** Whether two versions of a line read as the same tokens. */
function sameTokens(a, b) {
  const ta = tokenizeLine(a, 0, { inComment: false });
  const tb = tokenizeLine(b, 0, { inComment: false });
  return ta.length === tb.length && ta.every((t, i) => t.kind === tb[i].kind && t.text === tb[i].text);
}

function blankLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l !== '') {
      out.push(l);
      continue;
    }
    const prev = out.at(-1);
    let j = i + 1;
    while (j < lines.length && lines[j] === '') j++;
    const next = lines[j];
    if (prev === undefined || next === undefined) continue; // start or end of the file
    if (prev === '') continue; // already one
    if (NO_BLANK_AFTER.test(prev) || NO_BLANK_BEFORE.test(next)) continue;
    out.push('');
  }
  return out;
}

module.exports = { format };
