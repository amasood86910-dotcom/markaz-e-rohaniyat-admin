'use strict';
const assert = require('node:assert/strict'); const WZI = require('../src/wzimport'), C = require('../src/content');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
const csv = (s) => WZI.parseFile('a.csv', Buffer.from(s));
t('template headers + real xlsx', () => { assert.deepEqual(WZI.HEAD, ['title_urdu', 'title_english', 'arabic', 'urdu', 'english', 'source', 'verified', 'audio']); const o = require('../src/faq').readTable('t.xlsx', WZI.templateXlsx()); assert.deepEqual(o.rows[0].map(String), WZI.HEAD); });
t('analyze: new / invalid title / verified without source / duplicate in file / same / different / bad audio', () => {
  const objs = csv('title_urdu,title_english,arabic,urdu,english,source,verified,audio\r\nدرود,Durood,اللهم صل,,,ماخذ,TRUE,\r\n,,x,,,,,\r\nیا حی,Ya Hayyu,,,,,TRUE,\r\nدرود,Durood,اللهم صل,,,,,\r\nموجود,Exists,,,,,,\r\nمختلف,Diff,,new text,,,,\r\nآڈیو,Audio,,,,,,http://x.com/a.mp3\r\n');
  const ex = [{ title_ur: 'موجود', title_en: 'Exists', arabic: '', ur: '', en: '', ref: '', verified: false }, { title_ur: 'مختلف', title_en: 'Diff', arabic: '', ur: 'old', en: '', ref: '', verified: false }];
  const r = WZI.analyze(objs, ex); assert.deepEqual(r.map((x) => x.status), ['ok', 'invalid', 'invalid', 'repeat', 'same', 'conflict', 'invalid']); assert.ok(/verified/.test(r[2].problems.join())); assert.ok(/https/.test(r[6].problems.join())); });
t('merge: verified only with source; imported items pass the real wazaif validator; duplicates prevented; replace only if chosen; existing audio kept', () => {
  const ex = [{ title_ur: 'الف', title_en: 'A', arabic: '', ur: '', en: '', ref: '', verified: false, audio: '/f/' + 'a'.repeat(32) + '.mp3' }];
  const m = WZI.merge(ex, [{ n: 1, action: 'add', title_ur: 'ب', arabic: 'ب', ref: 'کتاب', verified: true }, { n: 2, action: 'add', title_ur: 'ج' }, { n: 3, action: 'add', title_ur: 'الف' }, { n: 4, action: 'update', title_ur: 'الف', ur: 'نیا' }, { n: 5, action: 'skip', title_ur: 'د' }]);
  assert.equal(m.added, 2); assert.equal(m.updated, 1); assert.equal(m.list[0].ur, 'نیا'); assert.ok(m.list[0].audio); assert.equal(m.list[1].verified, true); assert.equal(m.list[2].verified, false); C.cleanAll({ wazaif: m.list }); });
t('limit 300 and invalid rows never added', () => { const big = Array.from({ length: 300 }, (_, i) => ({ title_ur: 'و' + i })); assert.throws(() => WZI.merge(big, [{ action: 'add', title_ur: 'نیا' }]), /Too many/); const m = WZI.merge([], [{ action: 'add', title_ur: '' }]); assert.equal(m.invalid, 1); assert.equal(m.list.length, 0); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
