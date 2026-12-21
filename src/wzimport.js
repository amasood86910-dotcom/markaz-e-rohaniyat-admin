'use strict';
// Wazaif bulk import (xlsx / csv / json). Same safety rules as the other importers: the file can never silently replace or delete
// anything; duplicates are never added twice; a wazifa is "verified" only if it names its source (as the editor already requires).
const F = require('./faq'); const MAX_TOTAL = 300;
const ALIAS = { title_ur: ['title_urdu', 'title_ur', 'urdu_title', 'naam'], title_en: ['title_english', 'title_en', 'english_title'], arabic: ['arabic', 'arabic_text', 'ar'], ur: ['urdu', 'urdu_meaning', 'ur', 'urdu_instructions'], en: ['english', 'english_meaning', 'en', 'english_instructions'], ref: ['source', 'reference', 'ref', 'ijazat', 'source_ijazat'], verified: ['verified'], audio: ['audio', 'audio_url'], ...Object.fromEntries(Object.entries({ book: ['book', 'book_reference'], author: ['author'], publisher: ['publisher'], edition: ['edition', 'edition_year'], vol: ['volume', 'vol'], page: ['page'], no: ['hadith_number', 'item_number', 'hadith_no'], chapter: ['chapter', 'bab'], grade: ['grade', 'grade_of_hadith'], muhaddith: ['muhaddith_ruling', 'ruling_of_muhaddith', 'muhaddith'], ruling: ['ruling'], topic: ['fiqh_topic', 'topic'], mufti: ['mufti', 'mufti_author'], ref: ['other_reference', 'other_ref', 'link'], surah: ['surah'], ayah: ['ayah'] }).map(([k, v]) => ['s_' + k, v])) };
// Source details (same 16 fields as the Verification page). Imported only as source notes: the item stays Pending, never verified automatically.
const SRCCOLS = { book: ['book', 'book_reference'], author: ['author'], publisher: ['publisher'], edition: ['edition', 'edition_year'], vol: ['volume', 'vol'], page: ['page'], no: ['hadith_number', 'item_number', 'hadith_no'], chapter: ['chapter', 'bab'], grade: ['grade', 'grade_of_hadith'], muhaddith: ['muhaddith_ruling', 'ruling_of_muhaddith', 'muhaddith'], ruling: ['ruling'], topic: ['fiqh_topic', 'topic'], mufti: ['mufti', 'mufti_author'], ref: ['other_reference', 'other_ref', 'link'], surah: ['surah'], ayah: ['ayah'] };
const SRCHEAD = ['book', 'author', 'publisher', 'edition', 'volume', 'page', 'hadith_number', 'chapter', 'grade', 'muhaddith_ruling', 'ruling', 'fiqh_topic', 'mufti', 'other_reference', 'surah', 'ayah'];
const HEAD = ['title_urdu', 'title_english', 'arabic', 'urdu', 'english', 'source', 'verified', 'audio', ...SRCHEAD];
const lc = (s) => F.key(s);
function toObjects(t) { const map = (get) => { const o = {}; for (const [f, ns] of Object.entries(ALIAS)) for (const n of ns) { const v = get(n); if (v !== undefined && v !== null) { o[f] = v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => (!x || typeof x !== 'object' || Array.isArray(x)) ? { _row: i + 1, _bad: 'Item is not an object' } : (() => { const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; })());
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc); const col = (n) => head.indexOf(lc(n));
  if (!['title_urdu', 'title_english', 'title_ur', 'title_en'].some((n) => col(n) >= 0)) throw new Error('No title column found. Expected the headers: ' + HEAD.join(', '));
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) })); }
const normSrc = (o) => { const src = {}; for (const k of Object.keys(SRCCOLS)) { const v = F.clean(o['s_' + k] !== undefined ? o['s_' + k] : (o.src && o.src[k]) || ''); if (v) src[k] = v; } return src; };
function normalize(o) { return { src: normSrc(o), title_ur: F.clean(o.title_ur), title_en: F.clean(o.title_en), arabic: F.clean(o.arabic), ur: F.clean(o.ur), en: F.clean(o.en), ref: F.clean(o.ref), audio: F.clean(o.audio), verified: o.verified !== undefined && o.verified !== null && String(o.verified).trim() !== '' && F.truthy(o.verified) }; }
function check(r, o) { const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.title_ur && !r.title_en) problems.push('A title (Urdu or English) is required');
  if (r.title_ur.length > 200 || r.title_en.length > 200) problems.push('A title is longer than 200 characters');
  if (r.arabic.length > 8000) problems.push('Arabic text is longer than 8000 characters'); if (r.ur.length > 5000 || r.en.length > 5000) problems.push('A meaning/instructions text is longer than 5000 characters'); if (r.ref.length > 500) problems.push('The source is longer than 500 characters');
  for (const [k, v] of Object.entries(r.src || {})) if (v.length > 500) problems.push('Source detail "' + k + '" is longer than 500 characters');
  if (r.verified && !r.ref) problems.push('Marked verified but no source/ijazat is given (a verified wazifa must name its source)');
  if (r.audio && !/^(https:\/\/[^\s'"<>]+|\/f\/[a-f0-9]{32}\.(mp3|aac|m4a|ogg|wav|flac|mp4|webm))$/.test(r.audio)) problems.push('Audio must be an https:// link or an uploaded file path');
  if (r.arabic && !/[؀-ۿ]/.test(r.arabic)) notes.push('The Arabic field has no Arabic letters (columns swapped?)'); if (r.arabic && !/[ً-ْ]/.test(r.arabic)) notes.push('The Arabic text has no harakat');
  if (!r.ref) notes.push('No source/ijazat: it will show as unverified'); return { problems, notes }; }
const ids = (t) => { const a = []; if (t.arabic) a.push('a' + F.norm(t.arabic)); const ti = t.title_ur || t.title_en; if (ti) a.push('t' + F.norm(ti)); return a; };
const same = (a, b) => ['title_ur', 'title_en', 'arabic', 'ur', 'en', 'ref', 'audio'].every((k) => F.norm(a[k] || '') === F.norm(b[k] || ''));
const index = (list) => { const m = new Map(); list.forEach((t, i) => ids(t).forEach((k) => { if (!m.has(k)) m.set(k, i); })); return m; };
const find = (m, r) => { for (const k of ids(r)) if (m.has(k)) return m.get(k); return undefined; };
function analyze(objs, existing) { const ix = index(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; } const hit = find(ix, r);
    if (hit !== undefined) { rec.status = same(existing[hit], r) ? 'same' : 'conflict'; rec.dup = { index: hit, title: existing[hit].title_ur || existing[hit].title_en || '' }; return rec; }
    const ks = ids(r); const rep = ks.map((k) => seen.get(k)).find((x) => x !== undefined); if (rep !== undefined) { rec.status = 'repeat'; rec.notes.push('Same wazifa as record #' + rep + ' in this file'); return rec; } ks.forEach((k) => seen.set(k, rec.n)); return rec; }); }
function merge(existing, items) { if (!Array.isArray(items)) throw new Error('Nothing to import'); const list = existing.map((x) => ({ ...x })); const ix = index(list); const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [], srcs: [] }, add = new Set();
  for (const it of items) { if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it), c = check(r); if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = find(ix, r);
    if (hit !== undefined) { if (same(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; } const nw = { title_ur: r.title_ur, title_en: r.title_en, arabic: r.arabic, ur: r.ur, en: r.en, ref: r.ref, verified: r.verified }; if (r.audio) nw.audio = r.audio; else if (list[hit].audio) nw.audio = list[hit].audio; list[hit] = nw; res.updated++; if (Object.keys(r.src).length) res.srcs.push({ idx: hit, src: r.src }); continue; }
    const ks = ids(r); if (ks.some((k) => add.has(k))) { res.prevented++; continue; } ks.forEach((k) => add.add(k));
    const o = { title_ur: r.title_ur, title_en: r.title_en, arabic: r.arabic, ur: r.ur, en: r.en, ref: r.ref, verified: r.verified }; if (r.audio) o.audio = r.audio; list.push(o); res.added++; if (Object.keys(r.src).length) res.srcs.push({ idx: list.length - 1, src: r.src }); }
  if (list.length > MAX_TOTAL) throw new Error(`Too many wazaif: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`); return { list, ...res }; }
const parseFile = (name, buf) => toObjects(F.readTable(name, buf));
module.exports = { analyze, merge, SRCHEAD, parseFile, templateCsv: () => '﻿' + HEAD.join(',') + '\r\n', templateJson: () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'verified' ? false : '']))], null, 2), templateXlsx: () => F.xlsxFromHeaders(HEAD), HEAD, MAX_TOTAL };
