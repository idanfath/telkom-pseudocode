// The language as a library: require('telkom-pseudocode'). Nothing here needs Node, so a
// bundler can put it in a web page. Running on a Node worker thread is separate:
// require('telkom-pseudocode/lang/run-worker').
'use strict';
const { analyze, analyzeProgram } = require('./analyzer');
const { runProgram } = require('./interpreter');
const { getCompletions, complete } = require('./completion');
const { definitionAt, referencesAt, hoverAt, documentSymbols } = require('./navigate');
const { tokenize, KEYWORDS, BASE_TYPES, BUILTIN_FUNCTIONS } = require('./lexer');
const { findRenameRanges, renameRanges, isValidNewName } = require('./rename');
const { serveRun, runOnceWith, startRunWith } = require('./run-protocol');
const { RunSession } = require('./run-session');
const { format } = require('./format');
const { setLanguage, getLanguage, LANGUAGES } = require('./messages');
const { version } = require('../package.json');

module.exports = {
  version,
  // the language of every message: 'en' (default) or 'id'
  setLanguage, getLanguage, LANGUAGES,
  // words of the language, for highlighting
  tokenize, KEYWORDS, BASE_TYPES, BUILTIN_FUNCTIONS,
  // checking
  analyze, analyzeProgram,
  // running: inline, or on a worker started by the caller (see run-protocol.js)
  runProgram, serveRun, runOnceWith, startRunWith, RunSession,
  // editor features
  format, getCompletions, complete, definitionAt, referencesAt, hoverAt, documentSymbols, findRenameRanges, renameRanges, isValidNewName,
};
