'use strict';
// Audio duas bulk import (xlsx / csv / json). The audio itself cannot live inside Excel: give an https:// link or the /f/... path of a file
// already uploaded in the admin (or upload many audio files at once on the page, then fill in the texts). Imported rows stay HIDDEN unless enabled = TRUE.
const F = require('./faq'); const MAX_TOTAL = 500;
const ALIAS = { title_ur: ['title_urdu', 'title_ur', 'urdu_title', 'naam'], title_en: ['title_english', 'title_en', 'english_title'], ar: ['arabic', 'arabic_text', 'ar'], ur: ['urdu', 'urdu_translation', 'ur'], en: ['english', 'english_translation', 'en'], src: ['source', 'reference', 'src'], audio: ['audio', 'audio_url', 'audio_link'], on: ['enabled', 'published', 'on'] };
const HEAD = ['title_urdu', 'title_english', 'arabic', 'urdu', 'english', 'source', 'audio', 'enabled'];
const lc = (s) => F.key(s);
function toObjects(t) { const map = (get) => { const o = {}; for (const [f, ns] of Object.entries(ALIAS)) for (const n of ns) { const v = get(n); if (v !== undefined && v !== null) { o[f] = v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => (!x || typeof x !== 'object' || Array.isArray(x)) ? { _row: i + 1, _bad: 'Item is not an object' } : (() => { const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; })());
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc); const col = (n) => head.indexOf(lc(n));
  if (!['title_urdu', 'title_english', 'title_ur', 'title_en', 'arabic'].some((n) => col(n) >= 0)) throw new Error('No title column found. Expected the headers: ' + HEAD.join(', '));
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) })); }
function normalize(o) { return { title_ur: F.clean(o.title_ur), title_en: F.clean(o.title_en), ar: F.clean(o.ar), ur: F.clean(o.ur), en: F.clean(o.en), src: F.clean(o.src), audio: F.clean(o.audio), on: o.on !== undefined && o.on !== null && String(o.on).trim() !== '' && F.truthy(o.on) }; }
function check(r, o) { const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.title_ur && !r.title_en && !r.ar) problems.push('A title (Urdu or English) or the Arabic text is required');
  if (r.title_ur.length > 200 || r.title_en.length > 200) problems.push('A title is longer than 200 characters');
  if (r.ar.length > 8000) problems.push('Arabic text is longer than 8000 characters'); if (r.ur.length > 5000 || r.en.length > 5000) problems.push('A translation is longer than 5000 characters'); if (r.src.length > 500) problems.push('The source is longer than 500 characters');
  if (r.audio && !/^(https:\/\/[^\s'"<>]+|\/f\/[a-f0-9]{32}\.(mp3|aac|m4a|ogg|wav|flac|mp4|webm))$/.test(r.audio)) problems.push('Audio must be an https:// link or the path of an uploaded file');
  if (r.ar && !/[؀-ۿ]/.test(r.ar)) notes.push('The Arabic field has no Arabic letters (columns swapped?)'); if (r.ar && !/[ً-ْ]/.test(r.ar)) notes.push('The Arabic text has no harakat');
  if (!r.audio) notes.push('No audio yet: it will not play in the app until you add one'); if (!r.src) notes.push('No source: add it before publishing'); return { problems, notes }; }
const ids = (t) => { const a = []; if (t.audio) a.push('u' + t.audio); if (t.ar) a.push('a' + F.norm(t.ar)); const ti = t.title_ur || t.title_en; if (ti) a.push('t' + F.norm(ti)); return a; };
const same = (a, b) => ['title_ur', 'title_en', 'ar', 'ur', 'en', 'src', 'audio'].every((k) => F.norm(a[k] || '') === F.norm(b[k] || ''));
const index = (list) => { const m = new Map(); list.forEach((t, i) => ids(t).forEach((k) => { if (!m.has(k)) m.set(k, i); })); return m; };
const find = (m, r) => { for (const k of ids(r)) if (m.has(k)) return m.get(k); return undefined; };
function analyze(objs, existing) { const ix = index(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; } const hit = find(ix, r);
    if (hit !== undefined) { rec.status = same(existing[hit], r) ? 'same' : 'conflict'; rec.dup = { index: hit, title: existing[hit].title_ur || existing[hit].title_en || '' }; return rec; }
    const ks = ids(r); const rep = ks.map((k) => seen.get(k)).find((x) => x !== undefined); if (rep !== undefined) { rec.status = 'repeat'; rec.notes.push('Same dua as record #' + rep + ' in this file'); return rec; } ks.forEach((k) => seen.set(k, rec.n)); return rec; }); }
function merge(existing, items) { if (!Array.isArray(items)) throw new Error('Nothing to import'); const list = existing.map((x) => ({ ...x })); const ix = index(list); const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [] }, add = new Set();
  for (const it of items) { if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it), c = check(r); if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = find(ix, r);
    if (hit !== undefined) { if (same(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; } const nw = { title_ur: r.title_ur, title_en: r.title_en, ar: r.ar, ur: r.ur, en: r.en, src: r.src }; if (r.audio) nw.audio = r.audio; else if (list[hit].audio) nw.audio = list[hit].audio; if (list[hit].on === false) nw.on = false; list[hit] = nw; res.updated++; continue; }
    const ks = ids(r); if (ks.some((k) => add.has(k))) { res.prevented++; continue; } ks.forEach((k) => add.add(k));
    const o = { title_ur: r.title_ur, title_en: r.title_en, ar: r.ar, ur: r.ur, en: r.en, src: r.src }; if (r.audio) o.audio = r.audio; if (!r.on) o.on = false; list.push(o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many audio duas: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`); return { list, ...res }; }
const parseFile = (name, buf) => toObjects(F.readTable(name, buf));
module.exports = { analyze, merge, parseFile, templateCsv: () => '﻿' + HEAD.join(',') + '\r\n', templateJson: () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'enabled' ? false : '']))], null, 2), templateXlsx: () => F.xlsxFromHeaders(HEAD), HEAD, MAX_TOTAL };
