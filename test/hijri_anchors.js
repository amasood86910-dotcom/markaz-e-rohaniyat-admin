// Hijri anchors: a wrong month start must be refused at save time (real bug: {g:2026-12-09,m:6} made every date show "1 Jumada al-Thani").
const assert = require('node:assert'); const C = require('../src/content');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + e.message.slice(0, 200)); } };
const ok = (l) => C.hijriAnchorsCheck(C.clean('hijri_anchors', l));
t('the bad anchor from the real phone is refused with an explanation', () => assert.throws(() => ok([{ g: '2026-12-09', y: 1448, m: 6 }]), /conflicts with the official start/));
t('correct next month start (1 Rajab on 11 or 12 Dec 2026) is accepted', () => { ok([{ g: '2026-12-11', y: 1448, m: 7 }]); ok([{ g: '2026-12-12', y: 1448, m: 7 }]); });
t('a start 38 days after the previous month is refused', () => assert.throws(() => ok([{ g: '2026-12-20', y: 1448, m: 7 }]), /29 or 30 days/));
t('two months in a row must be 29-30 days apart; same month twice is refused', () => { ok([{ g: '2026-12-11', y: 1448, m: 7 }, { g: '2027-01-10', y: 1448, m: 8 }]); assert.throws(() => ok([{ g: '2026-12-11', y: 1448, m: 7 }, { g: '2026-12-12', y: 1448, m: 7 }])); });
t('empty list is fine; stored old data still loads (cleanAll does not throw)', () => { ok([]); C.cleanAll({ hijri_anchors: [{ g: '2026-12-09', y: 1448, m: 6 }] }); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
