'use strict';
// Qasas ul Anbiya bulk import (xlsx / csv / json). One row = one prophet chapter. Imported chapters are ALWAYS saved as Draft (never published here).
// A chapter that already exists (same name) is never overwritten unless the admin chooses "update"; an update fills only the cells that are not empty.
const F = require('./faq'); const MAX_TOTAL = 60;
const TOPICS = ['story', 'nasab', 'wiladat', 'nubuwwat', 'dawat', 'qaum', 'quran', 'moajzat', 'duas', 'wafat', 'asbaq', 'ikhtilaf', 'refs'];
const FIELDS = ['name_ur', 'name_en', 'intro_ur', 'intro_en', ...TOPICS.flatMap((t) => [t + '_ur', t + '_en']), 'ayat', 'ahadees'];
const HEAD = ['name_urdu', 'name_english', 'intro_urdu', 'intro_english', ...TOPICS.flatMap((t) => [t + '_urdu', t + '_english']), 'ayat', 'ahadees'];
const lc = (s) => F.key(s);
const col = (f) => (f === 'ayat' || f === 'ahadees') ? [f] : [f, f.replace(/_ur$/, '_urdu').replace(/_en$/, '_english')];
function toObjects(t) { const map = (get) => { const o = {}; for (const f of FIELDS) for (const n of col(f)) { const v = get(n); if (v !== undefined && v !== null) { o[f] = v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => (!x || typeof x !== 'object' || Array.isArray(x)) ? { _row: i + 1, _bad: 'Item is not an object' } : (() => { const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; })());
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc); const ci = (n) => head.indexOf(lc(n));
  if (!['name_urdu', 'name_english', 'name_ur', 'name_en'].some((n) => ci(n) >= 0)) throw new Error('No name column found. Expected the headers: ' + HEAD.slice(0, 4).join(', ') + ' ...');
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = ci(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) })); }
const ML = new Set(['ayat', 'ahadees', 'intro_ur', 'intro_en', ...TOPICS.flatMap((t) => [t + '_ur', t + '_en'])]);
const cl = (v, f) => (ML.has(f) ? String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim() : F.clean(v));
function normalize(o) { const r = {}; for (const f of FIELDS) r[f] = cl(o[f], f); return r; }
function check(r, o) { const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.name_ur && !r.name_en) problems.push('A name (Urdu or English) is required');
  r.ayat.split('\n').map((z) => z.trim()).filter(Boolean).forEach((ln, j) => { if (!/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ln.split('|')[0].trim())) problems.push(`Verse line ${j + 1} must start with a reference like 2:30`); });
  r.ahadees.split('\n').map((z) => z.trim()).filter(Boolean).forEach((ln, j) => { const p = ln.split('|').map((z) => z.trim()); if (p.length < 4 || !p[0] || !p[1]) problems.push(`Hadith line ${j + 1} needs: Book | Number | Grade | Urdu | English`); });
  if (FIELDS.some((f) => r[f].length > 120000)) problems.push('A cell is too long'); if (!r.refs_ur && !r.refs_en && !r.ayat && !r.ahadees) notes.push('No references yet: add sources before publishing'); return { problems, notes }; }
const nm = (t) => F.norm(t.name_ur || t.name_en || '');
const same = (a, b) => FIELDS.every((k) => F.norm(String(a[k] || '')) === F.norm(String(b[k] || '')));
const index = (list) => { const m = new Map(); list.forEach((t, i) => { if (nm(t)) m.set('u' + F.norm(t.name_ur || ''), i); if (t.name_en) m.set('e' + F.norm(t.name_en), i); }); return m; };
const find = (m, r) => { for (const k of [r.name_ur && 'u' + F.norm(r.name_ur), r.name_en && 'e' + F.norm(r.name_en)]) if (k && m.has(k)) return m.get(k); return undefined; };
function analyze(objs, existing) { const ix = index(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, title: r.name_ur || r.name_en, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; } const hit = find(ix, r);
    if (hit !== undefined) { rec.status = same(existing[hit], r) ? 'same' : 'conflict'; rec.dup = { index: hit, title: existing[hit].name_ur || existing[hit].name_en }; return rec; }
    const k = nm(r); if (seen.has(k)) { rec.status = 'repeat'; rec.notes.push('Same prophet as record #' + seen.get(k) + ' in this file'); return rec; } seen.set(k, rec.n); return rec; }); }
function merge(existing, items) { if (!Array.isArray(items)) throw new Error('Nothing to import'); const list = existing.map((x) => ({ ...x })); const ix = index(list); const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [] }, add = new Set();
  for (const it of items) { if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it), c = check(r); if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = find(ix, r);
    if (hit !== undefined) { if (same(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; } const cur = list[hit]; let ch = false; for (const f of FIELDS) if (r[f] && r[f] !== cur[f]) { cur[f] = r[f]; ch = true; } if (ch) { cur.st = 'draft'; delete cur.verified; res.updated++; } else res.prevented++; continue; }
    const k = nm(r); if (add.has(k)) { res.prevented++; continue; } add.add(k); const o = {}; for (const f of FIELDS) if (r[f]) o[f] = r[f]; o.st = 'draft'; list.push(o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many chapters: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`); return { list, ...res }; }
const parseFile = (name, buf) => toObjects(F.readTable(name, buf));
module.exports = { analyze, merge, parseFile, templateCsv: () => '﻿' + HEAD.join(',') + '\r\n', templateJson: () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, '']))], null, 2), templateXlsx: () => F.xlsxFromHeaders(HEAD), HEAD, MAX_TOTAL };
