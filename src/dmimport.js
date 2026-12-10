'use strict';
// Daily messages bulk import (xlsx / csv / json). Same safety rules as the Hadees importer:
// nothing is published by an import (messages stay hidden unless the file says enabled), duplicates are never added twice,
// existing messages are only replaced when the admin explicitly chooses "replace".
const F = require('./faq'); const MAX_TOTAL = 500;
const ALIAS = { ur: ['urdu', 'urdu_message', 'ur', 'message_urdu'], en: ['english', 'english_message', 'en', 'message_english'], source_ur: ['source_urdu', 'source_ur', 'reference_urdu'], source_en: ['source_english', 'source_en', 'reference_english', 'reference', 'source'], on: ['enabled', 'published', 'on'] };
const HEAD = ['urdu', 'english', 'source_urdu', 'source_english', 'enabled'];
const lc = (s) => F.key(s);
function toObjects(t) { const map = (get) => { const o = {}; for (const [f, ns] of Object.entries(ALIAS)) for (const n of ns) { const v = get(n); if (v !== undefined && v !== null) { o[f] = v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => (!x || typeof x !== 'object' || Array.isArray(x)) ? { _row: i + 1, _bad: 'Item is not an object' } : (() => { const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; })());
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc); const col = (n) => head.indexOf(lc(n));
  if (!['urdu', 'english', 'ur', 'en'].some((n) => col(n) >= 0)) throw new Error('No message column found. Expected the headers: ' + HEAD.join(', '));
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) })); }
function normalize(o) { return { ur: F.clean(o.ur), en: F.clean(o.en), source_ur: F.clean(o.source_ur), source_en: F.clean(o.source_en), on: o.on !== undefined && o.on !== null && String(o.on).trim() !== '' && F.truthy(o.on) }; }
function check(r, o) { const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.ur && !r.en) problems.push('The message needs text (Urdu or English)');
  if (r.ur.length > 1500 || r.en.length > 1500) problems.push('A message is longer than 1500 characters');
  if (r.source_ur.length > 300 || r.source_en.length > 300) problems.push('A source is longer than 300 characters');
  if (r.ur && !/[؀-ۿ]/.test(r.ur)) notes.push('The Urdu field has no Urdu letters (columns swapped?)');
  if (!r.source_ur && !r.source_en) notes.push('No source: add one before publishing'); return { problems, notes }; }
const ids = (t) => { const a = []; if (t.ur) a.push('u' + F.norm(t.ur)); if (t.en) a.push('e' + F.norm(t.en)); return a; };
const same = (a, b) => ['ur', 'en', 'source_ur', 'source_en'].every((k) => F.norm(a[k] || '') === F.norm(b[k] || ''));
const index = (list) => { const m = new Map(); list.forEach((t, i) => ids(t).forEach((k) => { if (!m.has(k)) m.set(k, i); })); return m; };
const find = (m, r) => { for (const k of ids(r)) if (m.has(k)) return m.get(k); return undefined; };
function analyze(objs, existing) { const ix = index(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; } const hit = find(ix, r);
    if (hit !== undefined) { rec.status = same(existing[hit], r) ? 'same' : 'conflict'; rec.dup = { index: hit, ur: existing[hit].ur || '', en: existing[hit].en || '' }; return rec; }
    const ks = ids(r); const rep = ks.map((k) => seen.get(k)).find((x) => x !== undefined); if (rep !== undefined) { rec.status = 'repeat'; rec.notes.push('Same message as record #' + rep + ' in this file'); return rec; } ks.forEach((k) => seen.set(k, rec.n)); return rec; }); }
function merge(existing, items) { if (!Array.isArray(items)) throw new Error('Nothing to import'); const list = existing.map((x) => ({ ...x })); const ix = index(list); const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [] }, add = new Set();
  for (const it of items) { if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it), c = check(r); if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = find(ix, r);
    if (hit !== undefined) { if (same(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; } const nw = { ur: r.ur, en: r.en, source_ur: r.source_ur, source_en: r.source_en }; if (list[hit].on === false) nw.on = false; list[hit] = nw; res.updated++; continue; }
    const ks = ids(r); if (ks.some((k) => add.has(k))) { res.prevented++; continue; } ks.forEach((k) => add.add(k));
    const o = { ur: r.ur, en: r.en, source_ur: r.source_ur, source_en: r.source_en }; if (!r.on) o.on = false; list.push(o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many messages: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`); return { list, ...res }; }
const parseFile = (name, buf) => toObjects(F.readTable(name, buf));
module.exports = { analyze, merge, parseFile, templateCsv: () => '﻿' + HEAD.join(',') + '\r\n', templateJson: () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'enabled' ? false : '']))], null, 2), templateXlsx: () => F.xlsxFromHeaders(HEAD), HEAD, MAX_TOTAL };
