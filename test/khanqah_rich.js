'use strict';
// Khanqah intro page as an HTML editor: formatting kept, dangerous markup removed, plain text still accepted, empty editor = empty, both languages independent.
const assert = require('node:assert'), C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const V = (x) => C.clean('khanqah', x);
t('plain text (today\'s saved data) is accepted unchanged', () => { const r = V({ ur: 'line 1\n\nline 2', en: 'Hello\nWorld' }); assert.equal(r.en, 'Hello\nWorld'); assert.equal(r.ur, 'line 1\n\nline 2'); });
t('formatting is kept: b, i, u, h3, p, ul/li, blockquote', () => { const h = '<h3>T</h3><p>a <b>b</b> <i>i</i> <u>u</u></p><ul><li>x</li></ul><blockquote>q</blockquote>'; const r = V({ ur: '', en: h }); for (const tag of ['<h3>', '<b>', '<i>', '<u>', '<ul>', '<li>', '<blockquote>']) assert.ok(r.en.includes(tag), tag); });
t('script / iframe / form / event handlers / javascript: links are removed', () => { const r = V({ ur: '', en: '<p onclick="x()">a</p><script>alert(1)</script><iframe src="//e"></iframe><form><input></form><a href="javascript:alert(1)">l</a><img src=x onerror=alert(1)>' }).en; assert.ok(!/script|iframe|<form|onclick|onerror|javascript:/i.test(r), r); assert.ok(r.includes('a')); });
t('an editor left with only empty tags counts as empty', () => { assert.equal(V({ ur: '<p><br></p>', en: '<div>&nbsp;</div>' }).ur, ''); });
t('Urdu and English are independent', () => { const r = V({ ur: '<p>اردو</p>', en: '' }); assert.equal(r.en, ''); assert.ok(r.ur.includes('اردو')); });
t('too long is refused, not cut', () => { assert.throws(() => V({ ur: '', en: 'x'.repeat(40001) })); });
t('unknown / missing shape still becomes {ur,en}', () => { const r = V({}); assert.deepEqual(Object.keys(r).sort(), ['en', 'ur']); });
console.log(pass + ' passed');
