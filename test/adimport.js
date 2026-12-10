'use strict';
const assert = require('node:assert/strict'); const AD = require('../src/adimport'), C = require('../src/content');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
const csv = (s) => AD.parseFile('a.csv', Buffer.from(s));
t('template headers + real xlsx', () => { assert.deepEqual(AD.HEAD, ['title_urdu', 'title_english', 'arabic', 'urdu', 'english', 'source', 'audio', 'enabled']); const o = require('../src/faq').readTable('t.xlsx', AD.templateXlsx()); assert.deepEqual(o.rows[0].map(String), AD.HEAD); });
t('analyze: new, bad audio link, no title, repeated, same', () => {
  const objs = csv('title_urdu,title_english,arabic,urdu,english,source,audio,enabled\r\nدعا,Dua,رَبَّنَا,,,,https://x.com/a.mp3,\r\nخراب,Bad,x,,,,ftp://x/a.mp3,\r\n,,,,,,,\r\nدعا,Dua,رَبَّنَا,,,,https://x.com/a.mp3,\r\nموجود,Exists,,,,,https://x.com/e.mp3,\r\n');
  const ex = [{ title_ur: 'موجود', title_en: 'Exists', ar: '', ur: '', en: '', src: '', audio: 'https://x.com/e.mp3' }];
  const r = AD.analyze(objs, ex); assert.equal(r[0].status, 'ok'); assert.equal(r[1].status, 'invalid'); assert.ok(r.some((x) => x.status === 'repeat')); assert.ok(r.some((x) => x.status === 'same')); });
t('merge: imported stay hidden unless enabled; passes the real validator; duplicates prevented; limit 500', () => {
  const m = AD.merge([], [{ n: 1, action: 'add', title_ur: 'الف', ar: 'ا', audio: 'https://x.com/a.mp3' }, { n: 2, action: 'add', title_ur: 'ب', audio: 'https://x.com/b.mp3', on: true }, { n: 3, action: 'add', title_ur: 'الف', ar: 'ا', audio: 'https://x.com/a.mp3' }]);
  assert.equal(m.added, 2); assert.equal(m.list[0].on, false); assert.ok(m.list[1].on !== false); C.cleanAll({ audio_duas: m.list });
  const big = Array.from({ length: 500 }, (_, i) => ({ title_ur: 'و' + i })); assert.throws(() => AD.merge(big, [{ action: 'add', title_ur: 'نیا' }]), /Too many/); });
t('published file drops hidden items and keeps https audio', () => { const d = C.cleanAll({ audio_duas: [{ title_ur: 'a', ar: 'x', audio: 'https://x.com/a.mp3' }, { title_ur: 'b', ar: 'y', on: false }] }); const o = C.build(d, 'https://h.example', {}); assert.equal(o.audio_duas.length, 1); assert.equal(o.audio_duas[0].audio, 'https://x.com/a.mp3'); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
