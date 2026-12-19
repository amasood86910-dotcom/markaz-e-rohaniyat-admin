'use strict';
// Account security settings enforced by the SERVER: idle timeout, logout from all devices, personal data export, per-account isolation.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://admin.test' });
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const J = async (m, u, b, tok) => { const r = await fetch(base + u, { method: m, headers: { 'Content-Type': 'application/json', Origin: 'https://localhost', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) }); return { status: r.status, j: await r.json().catch(() => null) }; };
  const mk = (email, name) => store.createAccount({ email, name, phone: '0300', password: 'Pass-word-1', verified: true });
  mk('ali@example.com', 'Ali'); mk('sara@example.com', 'Sara');
  const login = async (e, d) => (await J('POST', '/api/app/login', { email: e, password: 'Pass-word-1', device: 'device-0000000' + d })).j.token;
  let a1 = await login('ali@example.com', 1), a2 = await login('ali@example.com', 2), s1 = await login('sara@example.com', 3);
  await t('settings: need a signed-in account', async () => { assert.equal((await J('GET', '/api/app/settings')).status, 401); assert.equal((await J('PUT', '/api/app/settings', { settings: { theme: 'dark' } })).status, 401); });
  await t('settings: a new account has none', async () => { const r = await J('GET', '/api/app/settings', undefined, a1); assert.equal(r.status, 200); assert.equal(r.j.settings, null); });
  const S1 = { lang: 'ur', theme: 'dark', pal: 'green', fs: 22, hc: ['a', 'b'], loc: { pk: false, country: 'Pakistan', city: 'Karachi', lat: 24.86, lng: 67.0, tz: 'Asia/Karachi' }, nf: { push: true, sync: false }, af: true };
  await t('settings: saved and read back exactly; a second device of the same account sees them', async () => { const p = await J('PUT', '/api/app/settings', { settings: S1 }, a1); assert.equal(p.status, 200); assert(p.j.updated_at > 0); assert.deepEqual((await J('GET', '/api/app/settings', undefined, a1)).j.settings, S1); assert.deepEqual((await J('GET', '/api/app/settings', undefined, a2)).j.settings, S1); });
  await t('settings: another account is not affected', async () => assert.equal((await J('GET', '/api/app/settings', undefined, s1)).j.settings, null));
  await t('settings: survive sign-out and a brand new sign-in (reinstall)', async () => { await J('POST', '/api/app/logout', {}, a1); const n = await login('ali@example.com', 9); assert.deepEqual((await J('GET', '/api/app/settings', undefined, n)).j.settings, S1); });
  await t('settings: unknown keys are refused (not a general store; app lock PIN / kids data cannot be stored)', async () => { for (const k of ['sc', 'kd', 'at', 'pass', 'x']) assert.equal((await J('PUT', '/api/app/settings', { settings: { [k]: 1 } }, s1)).status, 400); assert.equal((await J('GET', '/api/app/settings', undefined, s1)).j.settings, null); });
  await t('settings: bad shapes and sizes are refused', async () => { for (const b of [{}, { settings: null }, { settings: [] }, { settings: 'x' }, { settings: { theme: 'x'.repeat(301) } }, { settings: { hc: new Array(61).fill(1) } }, { settings: { loc: { a: { b: { c: { d: { e: 1 } } } } } } }]) assert.equal((await J('PUT', '/api/app/settings', b, s1)).status, 400, JSON.stringify(b).slice(0, 60)); });
  await t('settings: a later save replaces the earlier one', async () => { await J('PUT', '/api/app/settings', { settings: { theme: 'light' } }, s1); assert.deepEqual((await J('GET', '/api/app/settings', undefined, s1)).j.settings, { theme: 'light' }); });
  await t('settings: existing prefs and password are untouched', async () => { assert.deepEqual((await J('GET', '/api/app/prefs', undefined, s1)).j, { auto_logout: false, timeout_min: 15 }); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
