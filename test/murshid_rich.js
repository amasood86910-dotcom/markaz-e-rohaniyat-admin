'use strict';
// Murshid biography as an HTML editor: formatting kept, dangerous markup removed, plain text still accepted, empty = empty, ur/en independent, other fields untouched.
const assert = require('node:assert'), C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const V = (bio) => C.clean('murshid', { bio });
t('plain text (today\'s saved data) is accepted unchanged', () => { const r = V({ ur: 'line 1\n\nline 2', en: 'Hello\nWorld' }); assert.equal(r.bio.en, 'Hello\nWorld'); assert.equal(r.bio.ur, 'line 1\n\nline 2'); });
t('formatting is kept', () => { const r = V({ ur: '', en: '<h3>T</h3><p>a <b>b</b> <i>i</i> <u>u</u></p><ul><li>x</li></ul><blockquote>q</blockquote>' }).bio.en; for (const tag of ['<h3>', '<b>', '<i>', '<u>', '<ul>', '<li>', '<blockquote>']) assert.ok(r.includes(tag), tag); });
t('script / iframe / form / event handlers / javascript: links are removed', () => { const r = V({ ur: '', en: '<p onclick="x()">a</p><script>alert(1)</script><iframe src="//e"></iframe><form><input></form><a href="javascript:alert(1)">l</a><img src=x onerror=alert(1)>' }).bio.en; assert.ok(!/script|iframe|<form|onclick|onerror|javascript:/i.test(r), r); assert.ok(r.includes('a')); });
t('empty editor (only empty tags) = empty; ur and en independent', () => { assert.equal(V({ ur: '<p><br></p>', en: '' }).bio.ur, ''); const r = V({ ur: '<p>اردو</p>', en: '' }); assert.equal(r.bio.en, ''); assert.ok(r.bio.ur.includes('اردو')); });
t('too long refused; missing bio still becomes {ur,en}', () => { assert.throws(() => V({ ur: '', en: 'x'.repeat(40001) })); assert.deepEqual(Object.keys(C.clean('murshid', {}).bio).sort(), ['en', 'ur']); });
console.log(pass + ' passed');
