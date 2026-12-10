'use strict';
const assert = require('node:assert/strict'); const DMI = require('../src/dmimport'), C = require('../src/content');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
const csv = (s) => DMI.parseFile('a.csv', Buffer.from(s));
t('template headers', () => assert.deepEqual(DMI.HEAD, ['urdu', 'english', 'source_urdu', 'source_english', 'enabled']));
t('xlsx template is a real xlsx with those headers', () => { const b = DMI.templateXlsx(); assert.equal(b.slice(0, 2).toString(), 'PK'); const o = require('../src/faq').readTable('t.xlsx', b); assert.deepEqual(o.rows[0].map(String), DMI.HEAD); });
t('csv parse + analyze: new, invalid (no text), duplicate in file, exact duplicate of existing, different from existing', () => {
  const objs = csv('urdu,english,source_urdu,source_english,enabled\r\nپہلا پیغام,First,قرآن,Quran,TRUE\r\n,,x,y,\r\nپہلا پیغام,First,,,\r\nموجود,Exists,,,\r\nدوسرا موجود,Other,,,\r\n');
  const ex = [{ ur: 'موجود', en: 'Exists', source_ur: '', source_en: '' }, { ur: 'دوسرا موجود', en: 'Old english', source_ur: '', source_en: '' }];
  const r = DMI.analyze(objs, ex); assert.deepEqual(r.map((x) => x.status), ['ok', 'invalid', 'repeat', 'same', 'conflict']); assert.equal(r[0].on, true); assert.ok(r[0].notes.length === 0); });
t('merge: adds hidden by default, enabled only when the file says so; duplicates prevented; replace only when chosen; existing hidden state kept', () => {
  const ex = [{ ur: 'الف', en: 'A', source_ur: '', source_en: '', on: false }];
  const m = DMI.merge(ex, [{ n: 1, action: 'add', ur: 'ب', en: 'B', on: false }, { n: 2, action: 'add', ur: 'ج', en: 'C', on: true }, { n: 3, action: 'add', ur: 'الف', en: 'A' }, { n: 4, action: 'update', ur: 'الف', en: 'A new', source_en: 'S' }, { n: 5, action: 'skip', ur: 'د' }]);
  assert.equal(m.added, 2); assert.equal(m.updated, 1); assert.equal(m.skipped, 1); assert.equal(m.list.length, 3); assert.equal(m.list[0].on, false); assert.equal(m.list[0].en, 'A new'); assert.equal(m.list[1].on, false); assert.equal(m.list[2].on, undefined); });
t('merge refuses to exceed 500 and invalid rows are counted, never added', () => { const big = Array.from({ length: 500 }, (_, i) => ({ ur: 'م' + i })); assert.throws(() => DMI.merge(big, [{ action: 'add', ur: 'نیا' }]), /Too many/); const m = DMI.merge([], [{ action: 'add', ur: '', en: '' }]); assert.equal(m.invalid, 1); assert.equal(m.list.length, 0); });
t('validator keeps hidden flag; build() never sends hidden messages to the app but backup keeps them', () => {
  const v = C.cleanAll({ daily_messages: [{ ur: 'ظاہر', en: 'shown' }, { ur: 'چھپا', en: 'hidden', on: false }] }); assert.equal(v.daily_messages[1].on, false);
  const live = C.build(v, 'https://a.test'); assert.deepEqual(live.daily_messages.map((x) => x.en), ['shown']); assert.ok(!('on' in live.daily_messages[0]));
  assert.equal(C.build(v, 'https://a.test', { keepHidden: true }).daily_messages.length, 2); });
t('text limits: 1500 characters', () => assert.throws(() => C.cleanAll({ daily_messages: [{ ur: 'x'.repeat(1501) }] })));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
