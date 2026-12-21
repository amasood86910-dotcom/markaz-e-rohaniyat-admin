'use strict';
// Shajra-e-Nasab of the Prophet (nasab_people): validator, tree integrity, disputed notes, no image, Islamic verification gate.
const assert = require('node:assert'); const C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const bad = (v, re) => assert.throws(() => C.clean('nasab_people', v), (e) => e instanceof C.VErr && re.test(e.message));
t('nasab_people exists, EMPTY by default (nothing built in) and under Islamic verification', () => { assert.ok(C.NAMES.includes('nasab_people')); assert.deepStrictEqual(C.DEFAULTS.nasab_people, []); assert.ok(C.VSECS.includes('nasab_people')); assert.ok(!C.NAMES.includes('nasab_list_')); });
t('a person: names in 3 languages, family section, kinds, dates as text, references kept; starts as Draft', () => { const [p] = C.clean('nasab_people', [{ id: 'p1', kind: 'ancestor', grp: 'banu_hashim', name_ur: 'ا', name_en: 'A', name_ar: 'ا', born: 'as sourced', bio_en: 'b', events_en: 'e', refs: 'Book, vol 1, p 2' }]); assert.strictEqual(p.on, false); assert.strictEqual(p.grp, 'banu_hashim'); assert.strictEqual(p.refs, 'Book, vol 1, p 2'); assert.strictEqual(p.disputed, false); });
t('kind, family section and name are validated', () => { bad([{ id: 'p1', kind: 'king', name_en: 'A' }], /kind must be/); bad([{ id: 'p1', grp: 'zzz', name_en: 'A' }], /family section/); bad([{ id: 'p1' }], /name is required/); });
t('there is NO image field: a picture can never be attached (no picture of the Prophet or the Sahaba)', () => { const [p] = C.clean('nasab_people', [{ id: 'p1', name_en: 'A', img: 'https://x.example/a.png', image: 'x' }]); assert.ok(!('img' in p) && !('image' in p)); });
t('tree integrity: self-parent and circles are refused; a missing parent just makes a root', () => { bad([{ id: 'p1', name_en: 'A', parent: 'p1' }], /own parent/); bad([{ id: 'a1', name_en: 'A', parent: 'b1' }, { id: 'b1', name_en: 'B', parent: 'c1' }, { id: 'c1', name_en: 'C', parent: 'a1' }], /circle/); assert.doesNotThrow(() => C.clean('nasab_people', [{ id: 'a1', name_en: 'A', parent: 'ghost' }])); });
t('a disputed person needs a note explaining what is disputed', () => { bad([{ id: 'p1', name_en: 'A', disputed: true }], /explain what is disputed/); const [p] = C.clean('nasab_people', [{ id: 'p1', name_en: 'A', disputed: true, dnote_en: 'Scholars differ above Adnan' }]); assert.strictEqual(p.disputed, true); });
t('ids and duplicates are checked', () => { bad([{ id: 'Bad Id', name_en: 'A' }], /id uses lowercase/); bad([{ id: 'p1', name_en: 'A' }, { id: 'p1', name_en: 'B' }], /duplicate id/); });
t('verification gate: nothing reaches the app unless Verified + Published; Draft never; editing sends it back', () => {
  const base = { nasab_people: [{ id: 'p1', name_en: 'N', refs: 'R', on: true }] }; const cl = C.cleanAll(base);
  const ver = (ok) => ({ base: true, items: ok ? { ['nasab_people:' + C.vfp(cl.nasab_people[0])]: { vs: 'published' } } : {} });
  assert.strictEqual(C.build({ ...base, verification: ver(false) }, 'https://x.example').nasab_people.length, 0);
  assert.strictEqual(C.build({ ...base, verification: ver(true) }, 'https://x.example').nasab_people.length, 0, 'Published alone is not enough'); assert.strictEqual(C.build({ nasab_people: [{ ...base.nasab_people[0], verified: true }], verification: ver(false) }, 'https://x.example').nasab_people.length, 1);
  assert.strictEqual(C.build({ nasab_people: [{ ...base.nasab_people[0], bio_en: 'edited' }], verification: ver(true) }, 'https://x.example').nasab_people.length, 0);
  const draft = { nasab_people: [{ id: 'p1', name_en: 'N' }] }; assert.strictEqual(C.build(draft, 'https://x.example').nasab_people.length, 0); assert.strictEqual(C.build(draft, 'https://x.example', { keepHidden: true }).nasab_people.length, 1); });
console.log(`\n${pass} passed`);
