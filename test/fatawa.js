'use strict';
const assert = require('node:assert'); const FI = require('../src/fatawa_import'); const C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const pack = FI.loadPack();
t('pack has >=100 records, all with a real https link, id, hash and link-only permission', () => { assert(pack.items.length >= 100); for (const i of pack.items) { assert(/^https:\/\//.test(i.link) && i.eid && i.hash && i.perm === 'link' && !i.ur && !i.en && !i.ar, i.eid); } });
t('every record belongs to one of the 12 categories', () => { for (const i of pack.items) assert(pack.cats[i.group], i.eid); assert.strictEqual(Object.keys(pack.cats).length, 12); });
t('records pass the admin validator (extra fields kept)', () => { const v = C.clean('fatawa', pack.items); assert.strictEqual(v.length, pack.items.length); assert(v[0].link && v[0].inst && v[0].lang && v[0].eid); });
t('import twice adds nothing the second time (dedupe by id, URL, hash)', () => { const a = FI.merge([]); const b = FI.merge(a.items); assert.strictEqual(a.added, pack.items.length); assert.strictEqual(b.added, 0); assert.strictEqual(b.skipped, pack.items.length); });
t('same URL in another form is still a duplicate; same page with a different fatwa number is not', () => { const x = pack.items[0]; const r = FI.merge([{ ...x, eid: 'other', hash: 'zz', link: x.link.replace('https://', 'https://www.').replace(/\/$/, '') }]); assert(r.skipped >= 1); const d = pack.items.filter((i) => i.link === 'https://darulifta.dud.edu.in/faq/104'); assert.strictEqual(d.length, 2); assert.strictEqual(FI.merge([]).added, pack.items.length); });
console.log(`\n${pass} passed`);
t('full_text is refused without permission, accepted only with "permitted" + question + answer + link + institution', () => {
  const base = { group: 'namaz', title_en: 'T', link: 'https://example.org/f/1', inst: 'X', question: 'Q', answer: 'A', content_type: 'full_text' };
  assert.throws(() => C.clean('fatawa', [{ ...base, rights: 'unverified' }]), /permitted/);
  assert.throws(() => C.clean('fatawa', [{ ...base, rights: 'permitted — letter 1', answer: '' }]), /both the question and the answer/);
  assert.throws(() => C.clean('fatawa', [{ group: 'namaz', title_en: 'T', link: 'https://example.org/f/1', content_type: 'link_only', question: 'Q' }]), /link_only/);
  const ok = C.clean('fatawa', [{ ...base, rights: 'permitted — written permission from X, 2026-12-01' }]); assert.strictEqual(ok[0].content_type, 'full_text');
});
t('every bundled record is link_only with an explicit rights status', () => { for (const i of pack.items) assert(i.content_type === 'link_only' && /^(blocked|unverified)/.test(i.rights), i.eid); });
console.log('guards ok');
