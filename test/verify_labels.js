'use strict';
// R10.4: the Verification page shows a readable title for Silsila records (name_en / name_ur), not "(no title)".
const assert = require('node:assert'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const PW = 'Str0ng-Passw0rd!'; const key = crypto.randomBytes(32).toString('hex');
(async () => {
  const store = Store(':memory:', { keyHex: key, baseUrl: 'http://127.0.0.1' }); store.createAdmin('u_super_admin', PW, 'super_admin'); store.verifyRebaseline('test');
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  let r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ username: 'u_super_admin', password: PW }) }); const l = await r.json();
  const code = K.hotp(K.b32dec(store.totpSecret(store.adminByName('u_super_admin'))), Math.floor(Date.now() / 30000));
  r = await fetch(base + '/api/login/totp', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ pending: l.pending, code }) }); const j = await r.json(); const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const get = async (u) => (await fetch(base + u, { headers: { cookie, origin: base } })).json();
  store.putSection('sl_orders', [{ id: 'qadriya', seq: 1, name_en: 'Qadria order', on: false, verified: false }], 'seed');
  store.putSection('sl_people', [{ id: 'p1', kind: 'elder', silsila: 'qadriya', seq: 1, name_en: 'Test Shaykh', on: false, verified: false }, { id: 'p2', kind: 'elder', silsila: 'qadriya', seq: 2, name_ur: 'نام', on: false, verified: false }], 'seed');
  store.putSection('sl_books', [{ id: 'b1', kind: 'book', silsila: 'qadriya', seq: 1, title_en: 'Test Book', on: false, verified: false }], 'seed');
  await t('Silsila records get readable titles on the Verification page', async () => { const v = await get('/api/verify?per=200'); const by = (s) => v.items.filter((x) => x.section === s).map((x) => x.title); assert.deepStrictEqual(by('sl_orders'), ['Qadria order']); assert.deepStrictEqual(by('sl_people'), ['Test Shaykh', 'نام']); assert.deepStrictEqual(by('sl_books'), ['Test Book']); assert.ok(!v.items.some((x) => x.title === '(no title)')); });
  await t('they stay Pending and hidden', async () => { const v = await get('/api/verify?per=200'); assert.ok(v.items.every((x) => x.vs === 'pending' && x.hidden === true)); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); store.close(); process.exit(fail ? 1 : 0);
})();
