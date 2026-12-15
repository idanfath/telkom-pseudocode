// Messages in English and Indonesian.
//
// Code writes every message in English, as a tagged template:  m`Unknown field '${name}'`
// In English that is the message. In Indonesian the template, with its values as {0}, {1}...,
// is looked up in lang/messages-id.js; one that is missing there stays English, and
// `npm run check` (scripts/check-messages.mjs) fails.
//
// The language is one setting for the whole library: setLanguage('id'). A program that runs on a
// worker has its own copy of the library, so run-protocol.js sends the language along.
'use strict';
const id = require('./messages-id');

/** @typedef {'en'|'id'} Lang */
/** @type {readonly Lang[]} */
const LANGUAGES = Object.freeze(['en', 'id']);
/** @type {Lang} */
let language = 'en';

/** The language of every message from here on. Anything but a known language is ignored. */
function setLanguage(lang) {
  if (LANGUAGES.includes(lang)) language = lang;
}
const getLanguage = () => language;

const keyOf = (strings) => strings.reduce((key, s, i) => `${key}{${i - 1}}${s}`);

/** Template tag: the message in the current language. */
function m(strings, ...values) {
  const text = language === 'id' ? id[keyOf(strings)] : undefined;
  if (text === undefined) return strings.reduce((out, s, i) => out + values[i - 1] + s);
  return values.length ? text.replace(/\{(\d)\}/g, (_, i) => String(values[i])) : text;
}

/** What a unit is called in a sentence ("this function"), not the keyword as written in code. */
const kindName = (kind) => (kind === 'function' ? m`function` : kind === 'procedure' ? m`procedure` : m`program`);

module.exports = { m, keyOf, setLanguage, getLanguage, LANGUAGES, kindName };
