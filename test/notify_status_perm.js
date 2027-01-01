'use strict';
// Audit fix: Notification Manager (notify) can open the Notifications page (status call); roles with accounts keep access; others still refused.
const assert = require('node:assert'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil'), RL = require('../src/roles');
let pass = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const PW = 'Str0ng-Passw0rd!';
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'http://127.0.0.1' });
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port; const J = { 'content-type': 'application/json', origin: base };
  const status = async (role) => { const u = 'u_' + role; store.createAdmin(u, PW, role); let r = await fetch(base + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ username: u, password: PW }) }); const l = await r.json();
    const code = K.hotp(K.b32dec(store.totpSecret(store.adminByName(u))), Math.floor(Date.now() / 30000)); r = await fetch(base + '/api/login/totp', { method: 'POST', headers: J, body: JSON.stringify({ pending: l.pending, code }) }); const cookie = r.headers.get('set-cookie').split(';')[0];
    return (await fetch(base + '/api/notify/status', { headers: { cookie } })).status; };
  const exp = { super_admin: 200, admin: 200, notification_manager: 200, support: 200 };
  for (const role of Object.keys(RL.ROLES)) await t(role + ' -> ' + (exp[role] || 403), async () => { assert.equal(await status(role), exp[role] || 403); });
  console.log(pass + ' passed'); srv.close(); process.exit(process.exitCode || 0);
})();
