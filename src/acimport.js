'use strict';
// Online Academy bulk upload from a file (.xlsx, .csv or .json): courses, lessons, quizzes, assignments, live classes.
// Safety rules (same spirit as the other importers):
//  - everything arrives as DRAFT. Nothing is published, approved or sent to students by an upload;
//  - every row goes through the SAME cleaning / checking code as the admin forms (the server passes it in as `clean`);
//  - if any row is invalid nothing at all is saved (all or nothing); the preview shows the row numbers;
//  - an item that already exists (same title) is skipped, never overwritten, so a corrected file can be uploaded again safely;
//  - templates contain only the header row: no sample lesson, no sample religious text.
const F = require('./faq'); const ACC = require('./accats');
const MAX_ROWS = 300;
const LEVELS = ['beginner', 'intermediate', 'advanced'];

// type -> { head: the headers of the template, alias: internal field -> accepted header names }
const TYPES = {
  courses: {
    label: 'Courses',
    head: ['title_urdu', 'title_english', 'category', 'description_urdu', 'description_english', 'level', 'teacher_name', 'owner_login', 'order'],
    alias: { title_ur: ['title_urdu', 'title_ur', 'urdu_title'], title_en: ['title_english', 'title_en', 'english_title'], desc_ur: ['description_urdu', 'desc_ur', 'description_ur'], desc_en: ['description_english', 'desc_en', 'description_en'], level: ['level'], category: ['category'], teacher: ['teacher_name', 'teacher'], owner: ['owner_login', 'owner'], sort: ['order', 'sort', 'display_order'] },
    need: ['title_ur', 'title_en'],
  },
  lessons: {
    label: 'Lessons',
    head: ['order', 'title_urdu', 'title_english', 'lesson_urdu', 'lesson_english', 'source', 'video_link'],
    alias: { sort: ['order', 'sort', 'display_order'], title_ur: ['title_urdu', 'title_ur', 'urdu_title'], title_en: ['title_english', 'title_en', 'english_title'], body_ur: ['lesson_urdu', 'body_ur', 'text_urdu', 'lesson_text_urdu'], body_en: ['lesson_english', 'body_en', 'text_english', 'lesson_text_english'], source: ['source', 'reference', 'hawala'], video_url: ['video_link', 'video_url', 'video'] },
    need: ['title_ur', 'title_en'],
  },
  quizzes: {
    label: 'Quizzes',
    head: ['quiz_title_urdu', 'quiz_title_english', 'pass_percent', 'question_urdu', 'question_english', 'answers_urdu', 'answers_english', 'correct_answer_number', 'explanation_urdu', 'explanation_english', 'order'],
    alias: { title_ur: ['quiz_title_urdu', 'title_urdu', 'title_ur'], title_en: ['quiz_title_english', 'title_english', 'title_en'], pass_pct: ['pass_percent', 'pass_pct', 'pass'], q_ur: ['question_urdu', 'q_ur'], q_en: ['question_english', 'q_en'], opts_ur: ['answers_urdu', 'opts_ur', 'options_urdu'], opts_en: ['answers_english', 'opts_en', 'options_english'], correct: ['correct_answer_number', 'correct', 'correct_answer'], expl_ur: ['explanation_urdu', 'expl_ur'], expl_en: ['explanation_english', 'expl_en'], sort: ['order', 'sort', 'display_order'] },
    need: ['q_ur', 'q_en'],
  },
  assignments: {
    label: 'Assignments',
    head: ['order', 'title_urdu', 'title_english', 'instructions_urdu', 'instructions_english', 'due_date', 'max_marks'],
    alias: { sort: ['order', 'sort', 'display_order'], title_ur: ['title_urdu', 'title_ur'], title_en: ['title_english', 'title_en'], body_ur: ['instructions_urdu', 'body_ur', 'text_urdu'], body_en: ['instructions_english', 'body_en', 'text_english'], due_day: ['due_date', 'due_day', 'due'], max_grade: ['max_marks', 'max_grade', 'marks'] },
    need: ['title_ur', 'title_en'],
  },
  live: {
    label: 'Live classes',
    head: ['title_urdu', 'title_english', 'date', 'start_time', 'end_time', 'class_link', 'note', 'recording_link'],
    alias: { title_ur: ['title_urdu', 'title_ur'], title_en: ['title_english', 'title_en'], day: ['date', 'day'], start_time: ['start_time', 'start'], end_time: ['end_time', 'end'], link: ['class_link', 'link', 'meeting_link'], note: ['note'], recording_url: ['recording_link', 'recording_url', 'recording'] },
    need: ['title_ur', 'title_en'],
  },
};

const hasType = (t) => Object.prototype.hasOwnProperty.call(TYPES, t);
const lc = (s) => F.key(s);
const cell = (v) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : String(v));

// rows (array of arrays) or objects (JSON) -> objects with internal field names and _row (the row number in the file)
function toObjects(type, t) {
  const T = TYPES[type]; const fields = Object.keys(T.alias);
  const pick = (get) => { const o = {}; for (const f of fields) for (const n of T.alias[f]) { const v = get(n); if (v !== undefined && v !== null) { o[f] = cell(v); break; } } return o; };
  if (t.objs) {
    return t.objs.map((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return { _row: i + 1, _bad: 'Item is not an object' };
      const lk = Object.fromEntries(Object.entries(x).map(([k, v]) => [lc(k), v]));
      const o = { _row: i + 1, ...pick((n) => lk[lc(n)]) };
      if (type === 'quizzes' && Array.isArray(x.questions)) o._questions = x.questions; // a whole quiz as one JSON object
      if (type === 'quizzes' && Array.isArray(x.questions)) { for (const k of ['title_ur', 'title_en']) if (o[k] === undefined) o[k] = cell(lk[k === 'title_ur' ? 'title_urdu' : 'title_english'] || lk[k]); }
      return o;
    });
  }
  const rows = t.rows; if (!rows.length) throw new Error('The file is empty');
  let hi = rows.findIndex((r) => r.some((c) => cell(c).trim()) && !cell(r[0]).trim().startsWith('#')); if (hi < 0) throw new Error('The file is empty');
  const head = rows[hi].map(lc); const col = (n) => head.indexOf(lc(n));
  const known = fields.some((f) => T.alias[f].some((n) => col(n) >= 0));
  if (!known) throw new Error('No known column found in the first row. Download the template for "' + T.label + '" and keep its header row. Expected: ' + T.head.join(', '));
  const out = [];
  rows.slice(hi + 1).forEach((r, i) => {
    if (!r.some((c) => cell(c).trim())) return; // empty line
    if (cell(r[0]).trim().startsWith('#')) return; // comment line
    out.push({ _row: hi + i + 2, ...pick((n) => { const c = col(n); return c >= 0 ? (r[c] === undefined ? '' : r[c]) : undefined; }) });
  });
  return out;
}

function parseFile(type, name, buf) {
  if (!hasType(type)) throw new Error('Unknown upload type');
  const objs = toObjects(type, F.readTable(name, buf));
  if (!objs.length) throw new Error('The file has the header row but no data rows');
  if (objs.length > MAX_ROWS) throw new Error('Too many rows (' + objs.length + '). At most ' + MAX_ROWS + ' rows in one upload; split the file.');
  return objs;
}

const norm = (s) => F.norm(s);
const idsOf = (title_ur, title_en, extra) => { const a = []; if (title_ur) a.push('u' + norm(title_ur) + (extra || '')); if (title_en) a.push('e' + norm(title_en) + (extra || '')); return a; };
const split = (v) => cell(v).split(/\||\n/).map((x) => x.trim()).filter(Boolean);
const num = (v) => { const s = cell(v).trim(); return s === '' ? undefined : Number(s); };

// turns the file rows into the input of the admin form of that type (one entry per item to create; quiz rows are grouped)
function toInputs(type, objs, ctx) {
  const items = [];
  if (type === 'quizzes') {
    const groups = new Map();
    for (const o of objs) {
      if (o._bad) { items.push({ rows: [o._row], bad: o._bad }); continue; }
      if (o._questions) { // JSON: a whole quiz in one object
        items.push({ rows: [o._row], input: { title_ur: o.title_ur, title_en: o.title_en, pass_pct: num(o.pass_pct), sort: num(o.sort), questions: o._questions.map((k) => (k && typeof k === 'object' ? { ...k, correct: Number(k.correct) - 1 } : k)) } }); continue; // answer numbers start at 1, as in the CSV
      }
      const k = norm(o.title_ur || '') + '|' + norm(o.title_en || '');
      if (!groups.has(k)) { const g = { rows: [], input: { title_ur: o.title_ur || '', title_en: o.title_en || '', pass_pct: num(o.pass_pct), sort: num(o.sort), questions: [] } }; groups.set(k, g); items.push(g); }
      const g = groups.get(k); g.rows.push(o._row);
      const c = num(o.correct); const ok = c !== undefined && Number.isInteger(c);
      g.input.questions.push({ q_ur: o.q_ur, q_en: o.q_en, opts_ur: split(o.opts_ur), opts_en: split(o.opts_en), correct: ok ? c - 1 : NaN, expl_ur: o.expl_ur, expl_en: o.expl_en });
      if (g.input.pass_pct === undefined) g.input.pass_pct = num(o.pass_pct);
      if (g.input.sort === undefined) g.input.sort = num(o.sort);
    }
    return items;
  }
  for (const o of objs) {
    if (o._bad) { items.push({ rows: [o._row], bad: o._bad }); continue; }
    const i = { ...o }; delete i._row;
    if (type === 'courses') { i.status = 'draft'; if (i.sort !== undefined) i.sort = num(i.sort); }
    if (type === 'lessons') { i.sort = num(i.sort); }
    if (type === 'assignments') { i.sort = num(i.sort); i.max_grade = num(i.max_grade); }
    if (type === 'live') { i.status = 'draft'; }
    items.push({ rows: [o._row], input: i });
  }
  return items;
}

// ctx: { clean: (input) => cleaned (throws an Error with a readable message), existing: [{ur,en,day?,start?}], today: 'YYYY-MM-DD', ownerOk: (login) => login | throws }
function analyze(type, objs, ctx) {
  const T = TYPES[type]; const existing = new Set(); const seen = new Set();
  const ex = (ctx.existing || []); for (const e of ex) for (const k of idsOf(e.ur, e.en, type === 'live' ? '|' + (e.day || '') + '|' + (e.start || '') : '')) existing.add(k);
  return toInputs(type, objs, ctx).map((it, n) => {
    const rec = { n: n + 1, row: it.rows[0], rows: it.rows, status: 'ok', problems: [], notes: [], title: '', value: null };
    if (it.bad) { rec.status = 'invalid'; rec.problems.push(it.bad); return rec; }
    const i = it.input; rec.title = (i.title_en || i.title_ur || (type === 'quizzes' ? '' : (i.q_en || i.q_ur)) || '').slice(0, 120);
    try {
      if (type === 'courses' && i.level !== undefined && i.level !== '') { const lv = cell(i.level).trim().toLowerCase(); if (!LEVELS.includes(lv)) throw new Error('level must be beginner, intermediate or advanced'); i.level = lv; }
      if (type === 'courses' && i.category !== undefined) { const ck = ACC.find(i.category); if (ck === null) throw new Error('category must be one of: ' + ACC.KEYS.join(', ') + ' (or its English name)'); i.category = ck; }
      if (type === 'courses') { if (i.owner && ctx.ownerOk) i.owner = ctx.ownerOk(cell(i.owner).trim()); else delete i.owner; }
      const v = ctx.clean(i);
      // the admin forms cut over-long text silently; an upload must not lose text, so it is refused instead
      const cut = (raw, got, nm) => { if (cell(raw).replace(/\r\n?/g, '\n').trim().length - cell(got).length > 5) throw new Error(nm + ' is too long (it would be cut after ' + cell(got).length + ' characters)'); };
      for (const k of Object.keys(v)) if (typeof v[k] === 'string' && i[k] !== undefined) cut(i[k], v[k], k);
      if (type === 'quizzes') v.questions.forEach((q, j) => { const r = i.questions[j]; if (r) for (const k of ['q_ur', 'q_en', 'expl_ur', 'expl_en']) if (r[k] !== undefined) cut(r[k], q[k], 'Question ' + (j + 1) + ' ' + k); });
      if (type === 'live' && v.day < ctx.today) throw new Error('The date is in the past');
      if (type === 'lessons' && !v.source) rec.notes.push('No source: write one before sending the lesson for review');
      if (type === 'quizzes') rec.notes.push(v.questions.length + ' question(s)');
      rec.value = v; if (type === 'courses' && i.owner) rec.value.owner = i.owner;
      const keys = idsOf(v.title_ur, v.title_en, type === 'live' ? '|' + v.day + '|' + v.start_time : '');
      if (keys.some((k) => existing.has(k))) { rec.status = 'exists'; rec.notes.push('Already exists: skipped (never overwritten)'); return rec; }
      if (keys.some((k) => seen.has(k))) { rec.status = 'repeat'; rec.notes.push('Same title appears again in this file: skipped'); return rec; }
      keys.forEach((k) => seen.add(k));
    } catch (e) { rec.status = 'invalid'; rec.problems.push(e.message); }
    return rec;
  });
}

const csvCell = F.csvCell;
const templateCsv = (type) => '﻿' + TYPES[type].head.join(',') + '\r\n';
const templateXlsx = (type) => F.xlsxFromHeaders(TYPES[type].head);
const templateJson = (type) => JSON.stringify(type === 'quizzes'
  ? [{ title_urdu: '', title_english: '', pass_percent: 60, questions: [{ q_ur: '', q_en: '', opts_ur: ['', ''], opts_en: ['', ''], correct: 1, expl_ur: '', expl_en: '' }] }]
  : [Object.fromEntries(TYPES[type].head.map((h) => [h, '']))], null, 2);

module.exports = { TYPES, MAX_ROWS, hasType, parseFile, analyze, templateCsv, templateXlsx, templateJson, csvCell };
