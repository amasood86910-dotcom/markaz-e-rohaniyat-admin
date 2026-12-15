'use strict';
// Chehal Hadees bulk import (xlsx / csv / json): same safety rules as the other importers.
const F = require('./faq'); const MAX_TOTAL = 500;
const ALIAS = { number: ['number', 'hadith_number', 'no'], book: ['book', 'book_name'], chapter: ['chapter', 'bab'], ar: ['arabic', 'arabic_text', 'ar'], ur: ['urdu', 'urdu_translation', 'ur'], en: ['english', 'english_translation', 'en'], src: ['source', 'reference', 'src'], audio: ['audio', 'audio_url'], order: ['display_order', 'order'], on: ['enabled', 'published', 'on'] };
const HEAD = ['number', 'book', 'chapter', 'arabic', 'urdu', 'english', 'source', 'audio', 'display_order', 'enabled'];
const lc = (s) => F.key(s);
function toObjects(t) { const map = (get) => { const o = {}; for (const [f, ns] of Object.entries(ALIAS)) for (const n of ns) { const v = get(n); if (v !== undefined && v !== null) { o[f] = v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => (!x || typeof x !== 'object' || Array.isArray(x)) ? { _row: i + 1, _bad: 'Item is not an object' } : (() => { const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; })());
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc); const col = (n) => head.indexOf(lc(n));
  if (!['arabic', 'urdu', 'english', 'ar', 'ur', 'en'].some((n) => col(n) >= 0)) throw new Error('No text column found. Expected the headers: ' + HEAD.join(', '));
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) })); }
function normalize(o) { const ord = o.order === undefined || o.order === null || String(o.order).trim() === '' ? null : Number(String(o.order).trim());
  return { number: F.clean(o.number), book: F.clean(o.book), chapter: F.clean(o.chapter), ar: F.clean(o.ar), ur: F.clean(o.ur), en: F.clean(o.en), src: F.clean(o.src), audio: F.clean(o.audio), order: ord, on: o.on !== undefined && o.on !== null && String(o.on).trim() !== '' && F.truthy(o.on) }; }
function check(r, o) { const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.ar && !r.ur && !r.en) problems.push('The hadith needs some text (Arabic, Urdu or English)');
  if (r.ar.length > 8000) problems.push('Arabic text is longer than 8000 characters'); if (r.ur.length > 20000 || r.en.length > 20000) problems.push('A translation is longer than 20000 characters');
  if (r.book.length > 200 || r.chapter.length > 200 || r.number.length > 40 || r.src.length > 300) problems.push('Book/chapter/number/source is too long');
  if (r.audio && !/^(https:\/\/[^\s'"<>]+|\/f\/[a-f0-9]{32}\.(mp3|aac|m4a|ogg|wav|flac|mp4|webm))$/.test(r.audio)) problems.push('Audio must be an https:// link or an uploaded file path');
  if (r.order !== null && (!Number.isFinite(r.order) || r.order < 0 || r.order > 100000)) problems.push('display_order must be a number between 0 and 100000');
  if (r.ar && !/[؀-ۿ]/.test(r.ar)) notes.push('The Arabic field has no Arabic letters (columns swapped?)'); if (r.ar && !/[ً-ْ]/.test(r.ar)) notes.push('The Arabic text has no harakat');
  if (!r.book && !r.number && !r.src) notes.push('No book / number / source: add it before publishing'); return { problems, notes }; }
const ids = (t) => { const a = []; if (t.number && t.book) a.push('n' + F.norm(t.book) + '|' + F.norm(t.number)); if (t.ar) a.push('a' + F.norm(t.ar)); else if (t.ur) a.push('u' + F.norm(t.ur)); else if (t.en) a.push('e' + F.norm(t.en)); return a; };
const same = (a, b) => ['ar', 'ur', 'en', 'book', 'chapter', 'number', 'src', 'audio'].every((k) => F.norm(a[k] || '') === F.norm(b[k] || ''));
const index = (list) => { const m = new Map(); list.forEach((t, i) => ids(t).forEach((k) => { if (!m.has(k)) m.set(k, i); })); return m; };
const find = (m, r) => { for (const k of ids(r)) if (m.has(k)) return m.get(k); return undefined; };
function analyze(objs, existing) { const ix = index(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; } const hit = find(ix, r);
    if (hit !== undefined) { rec.status = same(existing[hit], r) ? 'same' : 'conflict'; rec.dup = { index: hit, ar: existing[hit].ar || '', ur: existing[hit].ur || '' }; return rec; }
    const ks = ids(r); const rep = ks.map((k) => seen.get(k)).find((x) => x !== undefined); if (rep !== undefined) { rec.status = 'repeat'; rec.notes.push('Same hadith as record #' + rep + ' in this file'); return rec; } ks.forEach((k) => seen.set(k, rec.n)); return rec; }); }
function merge(existing, items) { if (!Array.isArray(items)) throw new Error('Nothing to import'); const list = existing.map((x) => ({ ...x })); const ix = index(list); const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [] }, toAdd = [], add = new Set();
  for (const it of items) { if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it), c = check(r); if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = find(ix, r);
    if (hit !== undefined) { if (same(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; } const nw = { ar: r.ar, ur: r.ur, en: r.en, book: r.book, chapter: r.chapter, number: r.number, src: r.src }; if (r.audio) nw.audio = r.audio; else if (list[hit].audio) nw.audio = list[hit].audio; if (list[hit].on === false) nw.on = false; list[hit] = nw; res.updated++; continue; }
    const ks = ids(r); if (ks.some((k) => add.has(k))) { res.prevented++; continue; } ks.forEach((k) => add.add(k));
    const o = { ar: r.ar, ur: r.ur, en: r.en, book: r.book, chapter: r.chapter, number: r.number, src: r.src }; if (r.audio) o.audio = r.audio; if (!r.on) o.on = false; toAdd.push({ o, ord: r.order, seq: toAdd.length }); }
  toAdd.sort((a, b) => (a.ord === null && b.ord === null ? a.seq - b.seq : a.ord === null ? 1 : b.ord === null ? -1 : a.ord - b.ord || a.seq - b.seq)); for (const t of toAdd) { list.push(t.o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many hadith: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`); return { list, ...res }; }
const parseFile = (name, buf) => toObjects(F.readTable(name, buf));
module.exports = { analyze, merge, parseFile, templateCsv: () => '﻿' + HEAD.join(',') + '\r\n', templateJson: () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'enabled' ? false : '']))], null, 2), templateXlsx: () => F.xlsxFromHeaders(HEAD), HEAD, MAX_TOTAL };
