'use strict';
// FAQ bulk import: file reading (CSV / JSON / XLSX), validation, duplicate detection and the merge itself.
// Nothing here touches the database: the server calls analyze() for the preview and merge() inside ONE transaction.
const zlib = require('node:zlib');

const MAX_Q = 500, MAX_A = 8000, MAX_CAT = 120, MAX_TOTAL = 1000, MAX_ROWS = 5000;

// ---- text helpers ---------------------------------------------------------------------------------------------
// Key used to decide "same question": ignores case, spaces, Arabic/Urdu marks (harakat), tatweel, trailing ? ؟ . and
// the Arabic/Persian/Urdu letter variants (ي ی ې, ك ک, ە ہ ھ).
const norm = (s) => String(s || '').normalize('NFKC').replace(/[ً-ٰٟۖ-ۭـ]/g, '')
  .replace(/[يیېۍ]/g, 'ی').replace(/[كک]/g, 'ک').replace(/[ةۃہەھ]/g, 'ہ').replace(/[أإآ]/g, 'ا')
  .replace(/[\s​-‏‪-‮]+/g, ' ').replace(/[?؟.!۔:,،"'“”]+\s*$/g, '').trim().toLowerCase();
const clean = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/^﻿/, '').trim();

// ---- CSV ------------------------------------------------------------------------------------------------------
function parseCsv(text) {
  text = String(text).replace(/^﻿/, ''); const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; if (rows.length > MAX_ROWS + 1) throw new Error('Too many rows (max ' + MAX_ROWS + ')'); }
    else cell += c;
  }
  if (q) throw new Error('The CSV file has an opening quote that is never closed');
  row.push(cell); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

// ---- XLSX (minimal reader: first sheet, text/number cells) ----------------------------------------------------
function unzip(buf) {
  const MAXU = 60e6; let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Not a valid .xlsx file (zip structure not found)');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const files = {}; let total = 0;
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged .xlsx file');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
    if (!/^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    total += usize; if (total > MAXU) throw new Error('The .xlsx file is too large when unpacked');
    const ln = buf.readUInt16LE(lo + 26), le = buf.readUInt16LE(lo + 28), ds = lo + 30 + ln + le, raw = buf.subarray(ds, ds + csize);
    files[name] = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAXU }) : (() => { throw new Error('Unsupported compression in .xlsx'); })();
  }
  return files;
}
const unxml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
const colIdx = (ref) => { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const textOf = (x) => { let t = ''; for (const m of x.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) t += m[1]; return unxml(t); };
function parseXlsx(buf) {
  const f = unzip(buf); const sstXml = f['xl/sharedStrings.xml'] ? f['xl/sharedStrings.xml'].toString('utf8') : ''; const sst = [...sstXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  let sheet = null; const wb = f['xl/workbook.xml'], rels = f['xl/_rels/workbook.xml.rels'];
  if (wb && rels) { const s = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb.toString('utf8')); if (s) { const r = new RegExp('<Relationship\\b[^>]*Id="' + s[1] + '"[^>]*>').exec(rels.toString('utf8')); const t = r && /Target="([^"]+)"/.exec(r[0]); if (t) sheet = f['xl/' + t[1].replace(/^\/?(xl\/)?/, '')]; } }
  if (!sheet) { const k = Object.keys(f).filter((x) => x.startsWith('xl/worksheets/')).sort()[0]; sheet = k && f[k]; }
  if (!sheet) throw new Error('No worksheet found in the .xlsx file');
  const rows = [];
  for (const rm of sheet.toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = cm[1], ref = /\br="([A-Z]+\d+)"/.exec(at); if (!ref) continue; const type = (/\bt="([^"]+)"/.exec(at) || [])[1], body = cm[2] || ''; let v = '';
      if (type === 's') { const m = /<v>([\s\S]*?)<\/v>/.exec(body); v = m ? sst[+m[1]] || '' : ''; }
      else if (type === 'inlineStr') v = textOf(body); else { const m = /<v>([\s\S]*?)<\/v>/.exec(body); v = m ? unxml(m[1]) : ''; }
      row[colIdx(ref[1])] = v;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    if (row.some((x) => String(x).trim() !== '')) rows.push(row); if (rows.length > MAX_ROWS + 1) throw new Error('Too many rows (max ' + MAX_ROWS + ')');
  }
  return rows;
}

// ---- table -> records -------------------------------------------------------------------------------------------
const ALIAS = { q_ur: ['question_urdu', 'q_ur', 'question_ur', 'urdu_question', 'سوال'], q_en: ['question_english', 'q_en', 'question_en', 'english_question'], a_ur: ['answer_urdu', 'a_ur', 'answer_ur', 'urdu_answer', 'جواب'], a_en: ['answer_english', 'a_en', 'answer_en', 'english_answer'], order: ['display_order', 'order', 'sequence', 'sort'], cat_ur: ['category_urdu', 'cat_ur', 'category_ur'], cat_en: ['category_english', 'cat_en', 'category_en'], cat: ['category'], on: ['enabled', 'on', 'active', 'status'] };
const key = (s) => String(s || '').replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');
function rowsToObjects(rows) {
  if (!rows.length) throw new Error('The file is empty');
  const head = rows[0].map(key), col = {};
  for (const [f, names] of Object.entries(ALIAS)) { const i = head.findIndex((h) => names.map(key).includes(h)); if (i >= 0) col[f] = i; }
  if (col.q_ur === undefined && col.q_en === undefined) throw new Error('No question column found. Expected the headers: question_urdu, question_english, answer_urdu, answer_english (display_order optional)');
  if (col.a_ur === undefined && col.a_en === undefined) throw new Error('No answer column found. Expected the headers: question_urdu, question_english, answer_urdu, answer_english (display_order optional)');
  return rows.slice(1).map((r, i) => { const o = { _row: i + 2 }; for (const [f, c] of Object.entries(col)) o[f] = r[c] === undefined ? '' : r[c]; return o; });
}
function jsonToObjects(text) {
  let j; try { j = JSON.parse(String(text).replace(/^﻿/, '')); } catch (e) { throw new Error('Invalid JSON: ' + e.message); }
  if (j && !Array.isArray(j) && Array.isArray(j.faq)) j = j.faq; if (j && !Array.isArray(j) && Array.isArray(j.items)) j = j.items;
  if (!Array.isArray(j)) throw new Error('JSON must be a list of FAQ objects (or {"faq": [...]})');
  if (j.length > MAX_ROWS) throw new Error('Too many records (max ' + MAX_ROWS + ')');
  return j.map((x, i) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return { _row: i + 1, _bad: 'Item is not an object' }; const o = { _row: i + 1 }; const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [key(k), v]));
    for (const [f, names] of Object.entries(ALIAS)) for (const n of names) { const v = lk[key(n)]; if (v !== undefined && v !== null) { o[f] = typeof v === 'object' ? JSON.stringify(v) : v; break; } } return o; });
}
function parseFile(name, buf) {
  const ext = (/\.([a-z0-9]+)$/i.exec(String(name || '')) || [])[1]; const e = (ext || '').toLowerCase();
  if (!['xlsx', 'csv', 'json'].includes(e)) throw new Error('Unsupported file type. Use .xlsx, .csv or .json');
  if (!buf || !buf.length) throw new Error('The file is empty');
  if (e === 'xlsx') { if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('This is not a real .xlsx file (an old .xls or a renamed file?). Save it as .xlsx or .csv'); return rowsToObjects(parseXlsx(buf)); }
  const text = buf.toString('utf8'); if (text.includes('\u0000')) throw new Error('This file is not text. Is it really a .' + e + ' file?');
  return e === 'csv' ? rowsToObjects(parseCsv(text)) : jsonToObjects(text);
}

// ---- validation -------------------------------------------------------------------------------------------------
const truthy = (v) => v === undefined || v === null || v === '' ? true : !/^(0|false|no|off|disabled?|inactive|hidden|n)$/i.test(String(v).trim());
function normalize(o) {
  let cat_ur = clean(o.cat_ur), cat_en = clean(o.cat_en);
  if (o.cat && !cat_ur && !cat_en) { const parts = String(o.cat).split('|').map(clean); if (parts.length > 1) { cat_ur = parts[0]; cat_en = parts.slice(1).join(' | '); } else if (/[؀-ۿ]/.test(parts[0])) cat_ur = parts[0]; else cat_en = parts[0]; }
  const ord = o.order === undefined || o.order === null || String(o.order).trim() === '' ? null : Number(String(o.order).trim());
  return { q_ur: clean(o.q_ur), q_en: clean(o.q_en), a_ur: clean(o.a_ur), a_en: clean(o.a_en), cat_ur, cat_en, order: ord, on: truthy(o.on) };
}
// problems = block the import of this record; notes = shown but allowed
function check(r, { allowOneLanguage = false } = {}) {
  const problems = [], notes = [];
  if (r._bad) return { problems: [r._bad], notes };
  const miss = []; if (!r.q_ur) miss.push('Urdu question'); if (!r.q_en) miss.push('English question'); if (!r.a_ur) miss.push('Urdu answer'); if (!r.a_en) miss.push('English answer');
  if ((!r.q_ur && !r.q_en)) problems.push('Both questions are missing'); if ((!r.a_ur && !r.a_en)) problems.push('Both answers are missing');
  if (miss.length && !problems.length) (allowOneLanguage ? notes : problems).push('Missing: ' + miss.join(', '));
  else if (miss.length && problems.length) problems.push('Missing: ' + miss.join(', '));
  if (r.q_ur.length > MAX_Q || r.q_en.length > MAX_Q) problems.push('A question is longer than ' + MAX_Q + ' characters');
  if (r.a_ur.length > MAX_A || r.a_en.length > MAX_A) problems.push('An answer is longer than ' + MAX_A + ' characters');
  if (r.cat_ur.length > MAX_CAT || r.cat_en.length > MAX_CAT) problems.push('A category name is longer than ' + MAX_CAT + ' characters');
  if (r.order !== null && (!Number.isFinite(r.order) || r.order < 0 || r.order > 100000)) problems.push('display_order must be a number between 0 and 100000');
  if (r.q_ur && !/[؀-ۿ]/.test(r.q_ur)) notes.push('The Urdu question has no Urdu/Arabic letters (columns swapped?)');
  if (r.q_en && /[؀-ۿ]/.test(r.q_en) && !/[A-Za-z]/.test(r.q_en)) notes.push('The English question looks like Urdu (columns swapped?)');
  return { problems, notes };
}
const keysOf = (r) => [r.q_ur && norm(r.q_ur), r.q_en && norm(r.q_en)].filter(Boolean);

// Preview: every record gets status ok | invalid | duplicate (of an existing FAQ) | repeat (same question earlier in the file)
function analyze(objs, existing, opt = {}) {
  const seen = new Map(); const ex = new Map(); (existing || []).forEach((f, i) => keysOf(f).forEach((k) => { if (!ex.has(k)) ex.set(k, i); }));
  return objs.map((o, i) => {
    const r = normalize(o); const c = check(r, opt); const rec = { n: i + 1, row: o._row || i + 1, ...r, problems: c.problems, notes: c.notes, status: 'ok', dup: null };
    if (c.problems.length) { rec.status = 'invalid'; return rec; }
    const ks = keysOf(r); let hit = null; for (const k of ks) if (ex.has(k)) { hit = ex.get(k); break; }
    if (hit !== null) { rec.status = 'duplicate'; rec.dup = { index: hit, q_ur: existing[hit].q_ur, q_en: existing[hit].q_en, a_ur: existing[hit].a_ur, a_en: existing[hit].a_en, same_answer: norm(existing[hit].a_ur) === norm(r.a_ur) && norm(existing[hit].a_en) === norm(r.a_en) }; return rec; }
    let rep = null; for (const k of ks) if (seen.has(k)) { rep = seen.get(k); break; }
    if (rep !== null) { rec.status = 'repeat'; rec.notes.push('Same question as record #' + rep + ' in this file'); return rec; }
    ks.forEach((k) => seen.set(k, rec.n)); return rec;
  });
}

// Merge. `items` = what the administrator confirmed: [{ ...fields, action: 'add' | 'update' | 'skip' }]. Everything is re-checked here
// (the browser is not trusted). Returns the complete new list + counts, or throws before anything is saved.
function merge(existing, items, opt = {}) {
  if (!Array.isArray(items)) throw new Error('Nothing to import');
  const list = existing.map((x) => ({ ...x })); const idx = new Map(); list.forEach((f, i) => keysOf(f).forEach((k) => { if (!idx.has(k)) idx.set(k, i); }));
  const res = { added: 0, updated: 0, skipped: 0, invalid: 0, errors: [] }; const toAdd = []; const addKeys = new Set();
  for (const it of items) {
    if (!it || it.action === 'skip') { res.skipped++; continue; }
    const r = normalize(it); const c = check(r, opt);
    if (c.problems.length) { res.invalid++; res.errors.push(`Record ${it.n || '?'}: ${c.problems.join('; ')}`); continue; }
    let hit; for (const k of keysOf(r)) if (idx.has(k)) { hit = idx.get(k); break; }
    if (hit !== undefined) {
      if (it.action !== 'update') { res.skipped++; continue; } // never overwrite without an explicit confirmation
      const cur = list[hit]; list[hit] = { ...cur, q_ur: r.q_ur, q_en: r.q_en, a_ur: r.a_ur, a_en: r.a_en, ...(r.cat_ur || r.cat_en ? { cat_ur: r.cat_ur, cat_en: r.cat_en } : {}) }; res.updated++; continue;
    }
    const ks = keysOf(r); if (ks.some((k) => addKeys.has(k))) { res.skipped++; continue; }
    ks.forEach((k) => addKeys.add(k)); const o = { q_ur: r.q_ur, q_en: r.q_en, a_ur: r.a_ur, a_en: r.a_en }; if (r.cat_ur) o.cat_ur = r.cat_ur; if (r.cat_en) o.cat_en = r.cat_en; if (!r.on) o.on = false;
    toAdd.push({ o, ord: r.order, seq: toAdd.length });
  }
  toAdd.sort((a, b) => (a.ord === null && b.ord === null ? a.seq - b.seq : a.ord === null ? 1 : b.ord === null ? -1 : a.ord - b.ord || a.seq - b.seq));
  for (const t of toAdd) { list.push(t.o); res.added++; }
  if (list.length > MAX_TOTAL) throw new Error(`Too many FAQs: the list would have ${list.length} (max ${MAX_TOTAL}). Nothing was changed.`);
  return { list, ...res };
}

// ---- templates --------------------------------------------------------------------------------------------------
const HEAD = ['question_urdu', 'question_english', 'answer_urdu', 'answer_english', 'display_order', 'category_urdu', 'category_english', 'enabled'];
const csvCell = (v) => /[",\n\r]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
function templateCsv() { return '﻿' + HEAD.join(',') + '\r\n'; }
function templateJson() { return JSON.stringify([Object.fromEntries(HEAD.map((h) => [h, h === 'enabled' ? true : '']))], null, 2); }
const colLetter = (i) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }; // A..Z, AA, AB ... (a template can have more than 26 columns)
function xlsxFromHeaders(head) { // header row only (no sample text)
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const cells = head.map((h, i) => `<c r="${colLetter(i)}1" t="inlineStr"><is><t>${esc(h)}</t></is></c>`).join('');
  const files = { '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="FAQ" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cells}</row></sheetData></worksheet>` };
  return zipStore(files);
}
const templateXlsx = () => xlsxFromHeaders(HEAD);
function zipStore(files) { // uncompressed zip (enough for a tiny template)
  const parts = [], cen = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), data = Buffer.from(text), crc = zlib.crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nb, data); cen.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(cen.length / 2, 8); end.writeUInt16LE(cen.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

// generic table reader for other import modules (returns rows as arrays, or objects for JSON)
function readTable(name, buf) {
  const ext = (/\.([a-z0-9]+)$/i.exec(String(name || '')) || [])[1]; const e = (ext || '').toLowerCase();
  if (!['xlsx', 'csv', 'json'].includes(e)) throw new Error('Unsupported file type. Use .xlsx, .csv or .json');
  if (!buf || !buf.length) throw new Error('The file is empty');
  if (e === 'xlsx') { if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('This is not a real .xlsx file (an old .xls or a renamed file?). Save it as .xlsx or .csv'); return { rows: parseXlsx(buf) }; }
  const text = buf.toString('utf8'); if (text.includes('\u0000')) throw new Error('This file is not text. Is it really a .' + e + ' file?');
  if (e === 'csv') return { rows: parseCsv(text) };
  let j; try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (er) { throw new Error('Invalid JSON: ' + er.message); }
  if (j && !Array.isArray(j)) j = j.items || j.ibadat || j.records || j; if (!Array.isArray(j)) throw new Error('JSON must be a list of objects');
  if (j.length > MAX_ROWS) throw new Error('Too many records (max ' + MAX_ROWS + ')'); return { objs: j };
}
module.exports = { xlsxFromHeaders, readTable, key, clean, truthy, norm, parseCsv, parseXlsx, parseFile, analyze, merge, normalize, check, templateCsv, templateJson, templateXlsx, zipStore, csvCell, HEAD, MAX_TOTAL, MAX_Q, MAX_A };
