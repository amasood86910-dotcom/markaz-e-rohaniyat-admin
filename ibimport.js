'use strict';
// Ibadaat & Arkan-e-Deen: bulk import (xlsx / csv / json). Same safety rules as the FAQ import:
// preview first, never overwrite existing topics without an explicit choice, one transaction, server re-checks everything.
const F = require('./faq');
const MAX_TOTAL = 2000;
const ALIAS = { group: ['category', 'section', 'group', 'category_id', 'category_name'], key: ['key', 'id', 'topic_key'], title_ur: ['title_urdu', 'title_ur'], title_en: ['title_english', 'title_en'], ar: ['arabic', 'arabic_text', 'ar'], ur: ['urdu', 'urdu_text', 'urdu_translation', 'ur'], en: ['english', 'english_text', 'english_translation', 'en'], sub_ur: ['sub_urdu', 'sub_ur', 'subcategory_urdu'], sub_en: ['sub_english', 'sub_en', 'subcategory_english'], ex_ur: ['explanation_urdu', 'ex_ur'], ex_en: ['explanation_english', 'ex_en'], ref: ['quran_reference', 'reference', 'ref'], src: ['source', 'src'], order: ['display_order', 'order'], audio: ['audio', 'audio_url'], img: ['image', 'img', 'image_url'], on: ['enabled', 'on'], rv: ['needs_review', 'review', 'rv'] };
const HEAD = ['category', 'key', 'title_urdu', 'title_english', 'arabic', 'urdu', 'english', 'explanation_urdu', 'explanation_english', 'sub_urdu', 'sub_english', 'quran_reference', 'source', 'display_order', 'enabled', 'needs_review'];
const BUILTIN = [{ id: 'wudu', ur: 'وضو کا طریقہ', en: 'Method of Wudu' }, { id: 'ghusl', ur: 'غسل کا طریقہ', en: 'Method of Ghusl' }, { id: 'janabat', ur: 'غسلِ جنابت کا طریقہ', en: 'Ghusl-e-Janabat' }, { id: 'mayyit', ur: 'میت کو غسل دینے کا طریقہ', en: 'Bathing the deceased' }, { id: 'namaz', ur: 'نماز کا طریقہ', en: 'Method of Salah' }, { id: 'iman', ur: 'ایمان و کلمہ', en: 'Iman & Kalima' }, { id: 'roza', ur: 'روزہ', en: 'Fasting (Sawm)' }, { id: 'zakat', ur: 'زکوٰۃ', en: 'Zakah' }, { id: 'hajj', ur: 'حج', en: 'Hajj' }, { id: 'umra', ur: 'عمرہ', en: 'Umrah' }, { id: 'janaza', ur: 'نمازِ جنازہ', en: 'Janazah prayer' }];
const lc = (s) => F.key(s);
const allCats = (extra) => { const m = new Map(BUILTIN.map((c) => [c.id, { ...c }])); for (const c of extra || []) m.set(c.id, { ...(m.get(c.id) || {}), ...c }); return [...m.values()]; };
const findGroup = (v, cats) => { const x = F.norm(v); if (!x) return null; for (const c of cats) if (c.id === String(v).trim().toLowerCase() || F.norm(c.ur) === x || F.norm(c.en) === x) return c.id; return null; };

function toObjects(t) {
  const map = (get) => { const o = {}; for (const [f, names] of Object.entries(ALIAS)) for (const n of names) { const v = get(n); if (v !== undefined && v !== null) { o[f] = typeof v === 'object' ? JSON.stringify(v) : v; break; } } return o; };
  if (t.objs) return t.objs.map((x, i) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return { _row: i + 1, _bad: 'Item is not an object' }; const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v])); return { _row: i + 1, ...map((n) => lk[lc(n)]) }; });
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty'); const head = rows[0].map(lc);
  const col = (n) => head.indexOf(lc(n)); const has = (f) => ALIAS[f].some((n) => col(n) >= 0);
  if (!has('group')) throw new Error('No category column found. Expected the headers: ' + HEAD.join(', ')); if (!has('title_ur') && !has('title_en')) throw new Error('No title column found. Expected the headers: ' + HEAD.join(', '));
  return rows.slice(1).map((r, i) => ({ _row: i + 2, ...map((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) }));
}
function normalize(o, cats) {
  const group = findGroup(o.group, cats); const ord = o.order === undefined || o.order === null || String(o.order).trim() === '' ? null : Number(String(o.order).trim());
  return { group: group || '', group_given: F.clean(o.group), key: F.clean(o.key).toLowerCase(), title_ur: F.clean(o.title_ur), title_en: F.clean(o.title_en), ar: F.clean(o.ar), ur: F.clean(o.ur), en: F.clean(o.en), ex_ur: F.clean(o.ex_ur), ex_en: F.clean(o.ex_en), audio: F.clean(o.audio), img: F.clean(o.img), sub_ur: F.clean(o.sub_ur), sub_en: F.clean(o.sub_en), ref: F.clean(o.ref), src: F.clean(o.src), order: ord, on: F.truthy(o.on), rv: o.rv === true || /^(1|true|yes|y|review|needs)/i.test(String(o.rv || '').trim()) };
}
function check(r, o) {
  const problems = [], notes = []; if (o && o._bad) return { problems: [o._bad], notes };
  if (!r.group) problems.push(r.group_given ? `Unknown category “${r.group_given}”` : 'Category is missing');
  if (!r.title_ur && !r.title_en) problems.push('A title (Urdu or English) is required');
  if (r.title_ur.length > 200 || r.title_en.length > 200) problems.push('A title is longer than 200 characters');
  if (r.ar.length > 8000) problems.push('Arabic text is longer than 8000 characters'); for (const k of ['ur', 'en', 'ex_ur', 'ex_en']) if (r[k].length > 20000) problems.push('A text field is longer than 20000 characters');
  if (r.src.length > 300) problems.push('Source is longer than 300 characters');
  if (r.ref && !/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(r.ref)) problems.push('Quran reference must look like 1:1-7');
  if (r.key && !/^[a-z0-9_.-]{1,80}$/.test(r.key)) problems.push('key may only use a-z 0-9 _ . - (max 80)');
  if (r.order !== null && (!Number.isFinite(r.order) || r.order < 0 || r.order > 100000)) problems.push('display_order must be a number between 0 and 100000');
  if (r.ar && !/[؀-ۿ]/.test(r.ar)) notes.push('The Arabic field has no Arabic letters (columns swapped?)');
  if (r.ar && !/[ً-ْ]/.test(r.ar)) notes.push('The Arabic text has no harakat (zabar/zer/pesh)');
  if (!r.ar && !r.ur && !r.en && !r.ref && !r.ex_ur && !r.ex_en) notes.push('No content yet (title only)');
  return { problems, notes };
}
const CONTENT = ['title_ur', 'title_en', 'ar', 'ur', 'en', 'ex_ur', 'ex_en', 'sub_ur', 'sub_en', 'audio', 'img', 'ref', 'src'];
const sameContent = (a, b) => CONTENT.every((k) => F.norm(a[k]) === F.norm(b[k]));
const tkeys = (t) => [t.title_ur && F.norm(t.title_ur), t.title_en && F.norm(t.title_en)].filter(Boolean);
function indexExisting(existing) { const byKey = new Map(), byTitle = new Map(); existing.forEach((t, i) => { if (t.key) byKey.set(t.group + '\u0001' + t.key, i); for (const k of tkeys(t)) { const kk = t.group + '\u0001' + k; if (!byTitle.has(kk)) byTitle.set(kk, i); } }); return { byKey, byTitle }; }
const findExisting = (ix, r) => { if (r.key && ix.byKey.has(r.group + '\u0001' + r.key)) return ix.byKey.get(r.group + '\u0001' + r.key); for (const k of tkeys(r)) { const kk = r.group + '\u0001' + k; if (ix.byTitle.has(kk)) return ix.byTitle.get(kk); } return undefined; };

// status: ok | invalid | same (already there, identical: prevented) | conflict (already there, different: existing kept) | repeat (twice in the file)
function analyze(objs, existing, extraCats) {
  const cats = allCats(extraCats), ix = indexExisting(existing || []), seen = new Map();
  return objs.map((o, i) => { const r = normalize(o, cats), c = check(r, o); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; }
    const hit = findExisting(ix, r); if (hit !== undefined) { const e = existing[hit]; rec.status = sameContent(e, r) ? 'same' : 'conflict'; rec.dup = { index: hit, title_ur: e.title_ur, title_en: e.title_en, ar: e.ar || '', ur: e.ur || '', en: e.en || '' }; return rec; }
    const ks = [r.key && r.group + '\u0001k' + r.key, ...tkeys(r).map((k) => r.group + '\u0001' + k)].filter(Boolean); let rep = null; for (const k of ks) if (seen.has(k)) { rep = seen.get(k); break; }
    if (rep !== null) { rec.status = 'repeat'; rec.notes.push('Same topic as record #' + rep + ' in this file'); return rec; }
    ks.forEach((k) => seen.set(k, rec.n)); return rec; });
}
function merge(existing, items, extraCats) {
  if (!Array.isArray(items)) throw new Error('Nothing to import'); const cats = allCats(extraCats), list = existing.map((x) => ({ ...x })); const ix = indexExisting(list);
  const res = { added: 0, updated: 0, skipped: 0, prevented: 0, invalid: 0, errors: [] }, toAdd = [], addKeys = new Set();
  for (const it of items) {
    if (!it || it.action === 'skip') { res.skipped++; continue; } const r = normalize(it, cats), c = check(r);
    if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    const hit = findExisting(ix, r);
    if (hit !== undefined) { if (sameContent(list[hit], r)) { res.prevented++; continue; } if (it.action !== 'update') { res.skipped++; continue; }
      const cur = list[hit], nw = { ...cur, group: r.group, title_ur: r.title_ur, title_en: r.title_en, ref: r.ref, ar: r.ar, ur: r.ur, en: r.en, src: r.src }; for (const k of ['ex_ur', 'ex_en', 'sub_ur', 'sub_en', 'audio', 'img']) if (r[k]) nw[k] = r[k]; else delete nw[k]; if (r.key && !cur.key) nw.key = r.key; if (r.rv) nw.rv = true; else delete nw.rv; list[hit] = nw; res.updated++; continue; }
    const ks = [r.key && r.group + '\u0001k' + r.key, ...tkeys(r).map((k) => r.group + '\u0001' + k)].filter(Boolean); if (ks.some((k) => addKeys.has(k))) { res.prevented++; continue; } ks.forEach((k) => addKeys.add(k));
    const o = { group: r.group, title_ur: r.title_ur, title_en: r.title_en, ref: r.ref, ar: r.ar, ur: r.ur, en: r.en, src: r.src }; if (r.key) o.key = r.key; if (r.ex_ur) o.ex_ur = r.ex_ur; if (r.ex_en) o.ex_en = r.ex_en; if (r.audio) o.audio = r.audio; if (r.img) o.img = r.img; if (r.sub_ur) o.sub_ur = r.sub_ur; if (r.sub_en) o.sub_en = r.sub_en; if (!r.on) o.on = false; if (r.rv) o.rv = true;
    toAdd.push({ o, ord: r.order, seq: toAdd.length }); }
  toAdd.sort((a, b) => (a.ord === null && b.ord === null ? a.seq - b.seq : a.ord === null ? 1 : b.ord === null ? -1 : a.ord - b.ord || a.seq - b.seq)); for (const t of toAdd) { list.push(t.o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many topics: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`);
  return { list, ...res };
}
const parseFile = (name, buf, extraCats) => toObjects(F.readTable(name, buf));
const templateCsv = () => '﻿' + HEAD.join(',') + '\r\n';
const templateJson = () => JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'enabled' ? true : h === 'needs_review' ? true : '']))], null, 2);
const templateXlsx = () => F.xlsxFromHeaders(HEAD);
module.exports = { analyze, merge, parseFile, toObjects, normalize, check, templateCsv, templateJson, templateXlsx, HEAD, MAX_TOTAL, allCats, BUILTIN };
