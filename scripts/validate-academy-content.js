#!/usr/bin/env node
'use strict';
// Checks Academy content files (courses / lessons / quizzes / assignments / teacher model answers) BEFORE they are uploaded in the admin.
// It only reads files: it never touches the database and never uploads anything.
//   node scripts/validate-academy-content.js <folder> [--json report.json]
// File names decide the kind: *courses*, *lessons*, *quizzes* (or *quiz*), *assignments*, *model-answers*. (.csv, .xlsx or .json). Files named *SKELETON* or *TEMPLATE* are skipped.
const fs = require('node:fs'), path = require('node:path');
const ACI = require('../src/acimport'), ACC = require('../src/accats'), F = require('../src/faq');
const HEAD_EN = ['Learning Objectives', 'Main Lesson', 'Arabic Text', 'Explanation', 'Key Points', 'Practical Examples', 'Summary', 'Revision Questions', 'References'];
const HEAD_UR = ['سبق کے مقاصد', 'بنیادی مضمون', 'عربی متن', 'وضاحت', 'اہم نکات', 'عملی مثالیں', 'خلاصہ', 'اعادہ کے سوالات', 'حوالہ جات'];
const NEED = [0, 4, 6, 7, 8]; // required headings: objectives, key points, summary, revision questions, references
const URDU = /[\u0600-\u06FF]/, URDU_G = /[\u0600-\u06FF]/g;
const PENDING = /pending verification|tasdeeq talab|تصدیق طلب/i;
const PAGEREF = /(\b(vol(ume)?|p{1,2}|pg|page)\.?\s*\d+)|(جلد\s*[\d۰-۹]+)|(صفحہ\s*[\d۰-۹]+)|(\bص\s*[\d۰-۹]+)/i;
const n = (x) => String(x == null ? '' : x);
const kindOf = (f) => { const l = f.toLowerCase(); if (/skeleton|template/.test(l)) return null; if (/model-?answer/.test(l)) return 'model'; if (/lessons?/.test(l)) return 'lessons'; if (/quiz/.test(l)) return 'quizzes'; if (/assign/.test(l)) return 'assignments'; if (/course/.test(l)) return 'courses'; return null; };

function validate(dir) {
  const R = { files: [], errors: [], warnings: [], info: [], counts: {} };
  const err = (f, row, m) => R.errors.push({ file: f, row, msg: m }), warn = (f, row, m) => R.warnings.push({ file: f, row, msg: m });
  const sets = {}; const models = [];
  for (const f of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, f); if (!fs.statSync(full).isFile() || !/\.(csv|xlsx|json)$/i.test(f)) continue; const k = kindOf(f); if (!k) { if (/skeleton|template/i.test(f)) R.info.push(f + ': skipped (skeleton or template)'); continue; }
    try {
      const buf = fs.readFileSync(full);
      if (k === 'model') { const t = F.readTable(f, buf); const rows = t.rows || []; const head = (rows[0] || []).map((x) => F.key(x)); const g = (r, name) => n(r[head.indexOf(name)]); rows.slice(1).forEach((r, i) => { if (r.some((c) => n(c).trim())) models.push({ f, row: i + 2, course: g(r, 'course_number'), title: g(r, 'assignment_title_english'), answer: g(r, 'model_answer'), key: g(r, 'expected_key_points') }); }); R.files.push({ file: f, kind: k, rows: models.filter((m) => m.f === f).length }); continue; }
      const objs = ACI.parseFile(k, f, buf); sets[k] = (sets[k] || []).concat(objs.map((o) => ({ ...o, _f: f }))); R.files.push({ file: f, kind: k, rows: objs.length });
    } catch (e) { err(f, 0, e.message); }
  }
  const seen = (arr, keyf, f, what) => { const s = new Map(); for (const o of arr) { const kk = keyf(o); if (!kk) continue; if (s.has(kk)) err(o._f, o._row, what + ' is repeated (also at row ' + s.get(kk) + ')'); else s.set(kk, o._row); } };
  const titleKey = (o) => F.norm(o.title_ur || '') + '|' + F.norm(o.title_en || '');
  // ---- courses
  for (const o of sets.courses || []) {
    if (!o.title_ur) err(o._f, o._row, 'Urdu course name is missing'); else if (!URDU.test(o.title_ur)) err(o._f, o._row, 'Urdu course name has no Urdu letters (Roman Urdu?)'); if (!o.title_en) err(o._f, o._row, 'English course name is missing');
    if (o.category !== undefined && ACC.find(o.category) === null) err(o._f, o._row, 'category is not one of: ' + ACC.KEYS.join(', ')); if (o.level && !['beginner', 'intermediate', 'advanced'].includes(n(o.level).toLowerCase())) err(o._f, o._row, 'level must be beginner, intermediate or advanced');
    for (const [fld, lbl] of [['desc_ur', 'Urdu'], ['desc_en', 'English']]) { const d = n(o[fld]).trim(); if (!d) err(o._f, o._row, lbl + ' description is missing'); else { if (d.length > 8000) err(o._f, o._row, lbl + ' description is longer than 8000 characters'); else if (d.length < 300) warn(o._f, o._row, lbl + ' description is very short (' + d.length + ' characters)'); } }
    if (o.desc_ur && !URDU.test(o.desc_ur)) err(o._f, o._row, 'Urdu description has no Urdu letters'); }
  seen(sets.courses || [], titleKey, 'courses', 'Course');
  // ---- lessons
  const L = sets.lessons || []; let pend = 0, pages = 0; let last = -1;
  for (const o of L) {
    const at = (m) => err(o._f, o._row, m), wn = (m) => warn(o._f, o._row, m);
    if (!o.title_ur) at('Urdu lesson title is missing'); else if (!URDU.test(o.title_ur)) at('Urdu lesson title has no Urdu letters (Roman Urdu?)'); if (!o.title_en) at('English lesson title is missing'); else if (!/^Module\s+\d+\s*:/i.test(o.title_en)) wn('English title does not start with "Module N:" (module grouping)');
    if (n(o.title_ur).length > 150 || n(o.title_en).length > 150) at('A lesson title is longer than 150 characters');
    const bu = n(o.body_ur).trim(), be = n(o.body_en).trim();
    if (!bu) at('Urdu lesson content is missing'); if (!be) at('English lesson content is missing');
    if (bu) { if (!URDU.test(bu)) at('Urdu lesson content has no Urdu letters (Roman Urdu?)'); else { const share = (bu.match(URDU_G) || []).length / bu.replace(/\s/g, '').length; if (share < 0.4) wn('Urdu lesson content is mostly not Urdu script'); } if (bu.length < 200) at('Urdu lesson content is only ' + bu.length + ' characters: not a lesson'); else if (bu.length < 800) wn('Urdu lesson content looks short (' + bu.length + ' characters)'); if (bu.length > 20000) at('Urdu lesson content is longer than 20000 characters: split it into two lessons'); }
    if (be) { if (be.length < 200) at('English lesson content is only ' + be.length + ' characters: not a lesson'); else if (be.length < 800) wn('English lesson content looks short (' + be.length + ' characters)'); if (be.length > 20000) at('English lesson content is longer than 20000 characters: split it into two lessons'); if (bu && be.length < 0.4 * bu.length) wn('English text is much shorter than the Urdu text (' + be.length + ' vs ' + bu.length + '): is it a complete translation?'); }
    for (const i of NEED) { if (bu && !bu.includes(HEAD_UR[i])) wn('Urdu content has no heading "' + HEAD_UR[i] + '"'); if (be && !new RegExp(HEAD_EN[i].replace(/ /g, '\\s+'), 'i').test(be)) wn('English content has no heading "' + HEAD_EN[i] + '"'); }
    const src = n(o.source).trim(); if (!src) at('Reference (source) is missing: a lesson cannot be sent for review without it'); if (src.length > 500) at('Source is longer than 500 characters');
    if (PENDING.test(src) || PENDING.test(bu) || PENDING.test(be)) pend++; if (PAGEREF.test(src) || PAGEREF.test(bu + ' ' + be)) pages++;
    if (o.video_url && !/^https:\/\/\S+$/i.test(n(o.video_url)) && !/^\/media\/[\w.\-]+$/.test(n(o.video_url))) at('Video link must start with https://');
    const so = Number(o.sort); if (o.sort !== undefined && o.sort !== '') { if (!Number.isFinite(so)) at('Order is not a number'); else { if (so <= last) wn('Order ' + so + ' is not higher than the one before it'); last = so; } } }
  seen(L, titleKey, 'lessons', 'Lesson title');
  if (pend) R.info.push(pend + ' lesson(s) carry "Pending Verification": they need your reference check before approval');
  if (pages) R.info.push(pages + ' lesson(s) quote a page or volume number: the system cannot verify these, so check each one against the real book');
  // ---- quizzes (rows are questions; rows with the same quiz title form one quiz)
  const groups = new Map(); for (const o of sets.quizzes || []) { const k = o._f + '|' + titleKey(o); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
  for (const [, rows] of groups) { const f = rows[0]._f; const r0 = rows[0]._row; if (!rows[0].title_ur && !rows[0].title_en) err(f, r0, 'Quiz title is missing'); else if (!rows[0].title_ur || !rows[0].title_en) err(f, r0, 'Quiz needs both an Urdu and an English title');
    if (rows.length > 50) err(f, r0, 'A quiz has ' + rows.length + ' questions (maximum 50)'); const pp = Number(rows[0].pass_pct === undefined || rows[0].pass_pct === '' ? 60 : rows[0].pass_pct); if (!(pp >= 1 && pp <= 100)) err(f, r0, 'Pass percentage must be 1 to 100');
    const pos = []; const qseen = new Map();
    for (const o of rows) { const at = (m) => err(f, o._row, 'Question: ' + m);
      if (!n(o.q_ur).trim() || !n(o.q_en).trim()) at('write the question in Urdu and in English'); else if (!URDU.test(o.q_ur)) at('the Urdu question has no Urdu letters');
      const ou = n(o.opts_ur).split(/\||\n/).map((x) => x.trim()).filter(Boolean), oe = n(o.opts_en).split(/\||\n/).map((x) => x.trim()).filter(Boolean);
      if (!ou.length || !oe.length) at('give the answers in Urdu and in English'); if (ou.length !== oe.length) at('Urdu has ' + ou.length + ' answers, English has ' + oe.length); const cnt = Math.max(ou.length, oe.length); if (cnt < 2 || cnt > 6) at('needs 2 to 6 answers (has ' + cnt + ')');
      if (new Set(oe.map((x) => x.toLowerCase())).size !== oe.length) at('two answers are the same'); const c = Number(o.correct); if (!(Number.isInteger(c) && c >= 1 && c <= cnt)) at('the correct answer number must be between 1 and ' + cnt); else pos.push(c);
      if (!n(o.expl_ur).trim() && !n(o.expl_en).trim()) at('the explanation of the correct answer is missing'); else if (!n(o.expl_ur).trim() || !n(o.expl_en).trim()) warn(f, o._row, 'the explanation is in one language only');
      const qk = F.norm(o.q_en || o.q_ur); if (qseen.has(qk)) at('the same question appears again (row ' + qseen.get(qk) + ')'); else qseen.set(qk, o._row); }
    if (pos.length >= 6) { const top = Math.max(...[1, 2, 3, 4, 5, 6].map((p) => pos.filter((x) => x === p).length)); if (top / pos.length > 0.7) warn(f, r0, 'Quiz "' + (rows[0].title_en || rows[0].title_ur) + '": ' + Math.round(100 * top / pos.length) + '% of the correct answers are in the same position (answer-key pattern)'); } }
  seen([...groups.values()].map((r) => r[0]), (o) => o._f + '|' + titleKey(o), 'quizzes', 'Quiz title');
  // ---- assignments
  const AS = sets.assignments || []; const leak = /model answer|answer key|marking guidance|نمونہ جواب|اشارۂ جواب|مارکنگ گائیڈ/i;
  for (const o of AS) { const at = (m) => err(o._f, o._row, m);
    if (!o.title_ur || !o.title_en) at('Assignment needs an Urdu and an English title'); const iu = n(o.body_ur).trim(), ie = n(o.body_en).trim(); if (!iu || !ie) at('Instructions are needed in Urdu and in English'); if (iu && !URDU.test(iu)) at('Urdu instructions have no Urdu letters'); if (iu.length > 5000 || ie.length > 5000) at('Instructions are longer than 5000 characters');
    const mg = Number(o.max_grade === undefined || o.max_grade === '' ? 100 : o.max_grade); if (!(Number.isInteger(mg) && mg >= 1 && mg <= 1000)) at('Maximum marks must be a whole number 1 to 1000'); if (o.due_day && !/^\d{4}-\d{2}-\d{2}$/.test(n(o.due_day))) at('Due date must look like 2026-12-31');
    if (leak.test(iu + ' ' + ie)) at('The student text mentions a model answer / marking guidance: keep those in the teacher-only file only'); }
  seen(AS, titleKey, 'assignments', 'Assignment title');
  // ---- model answers must never appear in student-visible text
  const student = [...AS.map((o) => n(o.body_en) + ' ' + n(o.body_ur)), ...L.map((o) => n(o.body_en) + ' ' + n(o.body_ur))].map((x) => F.norm(x));
  for (const m of models) { const a = F.norm(m.answer).slice(0, 80), kk = F.norm(m.key).slice(0, 60); if (!n(m.answer).trim()) warn(m.f, m.row, 'Model answer is empty');
    if (a.length >= 30 && student.some((x) => x.includes(a))) err(m.f, m.row, 'The start of this model answer appears inside student-visible text (assignment or lesson)'); if (kk.length >= 30 && student.some((x) => x.includes(kk))) err(m.f, m.row, 'The key points of this model answer appear inside student-visible text');
    if (m.title && AS.length && !AS.some((o) => F.norm(o.title_en) === F.norm(m.title))) warn(m.f, m.row, 'No assignment with this English title was found in the assignments file'); }
  R.counts = { courses: (sets.courses || []).length, lessons: L.length, quizzes: groups.size, quiz_questions: (sets.quizzes || []).length, assignments: AS.length, model_answers: models.length };
  R.ok = R.errors.length === 0; return R;
}
module.exports = { validate, HEAD_EN, HEAD_UR };
if (require.main === module) {
  const dir = process.argv[2]; if (!dir || !fs.existsSync(dir)) { console.error('Usage: node scripts/validate-academy-content.js <folder> [--json report.json]'); process.exit(2); }
  const r = validate(dir); const j = process.argv.indexOf('--json'); if (j > 0 && process.argv[j + 1]) fs.writeFileSync(process.argv[j + 1], JSON.stringify(r, null, 1));
  console.log('Files checked:'); r.files.forEach((f) => console.log('  ' + f.kind.padEnd(12) + f.file + ' (' + f.rows + ' rows)')); console.log('Counts: ' + JSON.stringify(r.counts));
  const show = (t, a) => { if (a.length) { console.log('\n' + t + ' (' + a.length + '):'); a.slice(0, 200).forEach((x) => console.log('  ' + x.file + (x.row ? ' row ' + x.row : '') + ': ' + x.msg)); if (a.length > 200) console.log('  …and ' + (a.length - 200) + ' more (see --json)'); } };
  show('ERRORS (must be fixed before upload)', r.errors); show('WARNINGS (please look)', r.warnings); if (r.info.length) { console.log('\nNOTES:'); r.info.forEach((x) => console.log('  ' + x)); }
  console.log('\nVERDICT: ' + (r.ok ? 'READY FOR THE UPLOAD CHECK (this is not a religious approval)' : 'NOT READY: fix the errors above')); process.exit(r.ok ? 0 : 1);
}
