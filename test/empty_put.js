'use strict';
// Audit fix: a PUT /api/draft/<section> without "value" (empty / wrong body) used to reset the section to its default. Now refused, section unchanged.
const assert = require('node:assert'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const PW = 'Str0ng-Passw0rd!';
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'http://127.0.0.1' }); store.createAdmin('boss', PW, 'super_admin'); store.verifyRebaseline('test');
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const J = { 'content-type': 'application/json', origin: base };
  let r = await fetch(base + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ username: 'boss', password: PW }) }); const l = await r.json();
  const code = K.hotp(K.b32dec(store.totpSecret(store.adminByName('boss'))), Math.floor(Date.now() / 30000));
  r = await fetch(base + '/api/login/totp', { method: 'POST', headers: J, body: JSON.stringify({ pending: l.pending, code }) }); const j = await r.json(); const cookie = r.headers.get('set-cookie').split(';')[0];
  const put = (sec, body) => fetch(base + '/api/draft/' + sec, { method: 'PUT', headers: { ...J, cookie, 'x-csrf-token': j.csrf }, body });
  const get = async () => (await (await fetch(base + '/api/draft', { headers: { cookie } })).json());
  await t('a normal save works', async () => { const x = await put('khanqah', JSON.stringify({ value: { ur: '', en: '<p>kept</p>' } })); assert.equal(x.status, 200); });
  for (const [n, body] of [['empty object', '{}'], ['no body', ''], ['wrong key', JSON.stringify({ val: { en: 'x' } })]]) await t('refused (400) and section unchanged: ' + n, async () => { const x = await put('khanqah', body); assert.equal(x.status, 400); const d = await get(); const k = d.khanqah || (d.draft && d.draft.khanqah); assert.match(k.en, /kept/); });
  await t('explicit empty value is still allowed (deliberate clear)', async () => { const x = await put('khanqah', JSON.stringify({ value: { ur: '', en: '' } })); assert.equal(x.status, 200); });
  console.log(pass + ' passed'); srv.close(); process.exit(process.exitCode || 0);
})();
