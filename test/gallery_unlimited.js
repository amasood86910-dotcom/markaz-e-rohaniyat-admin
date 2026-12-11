'use strict';
const assert = require('node:assert/strict'); const C = require('../src/content');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
t('gallery has no 200-photo limit (1000 photos accepted)', () => { const g = Array.from({ length: 1000 }, (_, i) => ({ u: 'https://x.example/p' + i + '.jpg', c: { ur: '', en: '' } })); assert.equal(C.SECTIONS.gallery(g).length, 1000); });
t('a bad photo is still refused', () => assert.throws(() => C.SECTIONS.gallery([{ u: 'javascript:alert(1)' }]), /./));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
