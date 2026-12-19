'use strict';
const C = require('../src/content');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' }); const mails = []; const sendMail = async (to, sub, txt) => { if (to.startsWith('fail@')) throw new Error('smtp down'); mails.push({ to, sub, txt }); };
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 3, sendMail }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port, host = '127.0.0.1:' + srv.address().port;
  const PW = 'Str0ng-Passw0rd!';
  store.createAdmin('boss', PW, 'owner'); store.createAdmin('edit', PW, 'editor'); store.createAdmin('pub', PW, 'publisher');
  // current 30s step; the replay marker is rewound so tests can sign in several times within one window
  const nextCode = (u) => { const a = store.adminByName(u); const step = Math.floor(Date.now() / 30000); store.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a.id); return K.hotp(K.b32dec(store.totpSecret(a)), step); };
  // fresh client with its own cookie jar
  const client = () => { const c = { cookie: '', csrf: '' };
    c.req = async (method, url, body, extra = {}) => { const headers = { ...(body !== undefined && !extra.raw ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}), ...(method !== 'GET' && extra.origin !== false ? { Origin: extra.origin || 'http://' + host } : {}), ...(method !== 'GET' && c.csrf && !extra.noCsrf ? { 'X-CSRF-Token': c.csrf } : {}), ...(extra.headers || {}) };
      const r = await fetch(base + url, { method, headers, body: body !== undefined ? (extra.raw ? body : JSON.stringify(body)) : undefined, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0];
      const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { status: r.status, json: j, text: txt, headers: r.headers }; };
    c.login = async (u, pw = PW) => { const a = await c.req('POST', '/api/login', { username: u, password: pw }); if (a.status !== 200) return a; const b = await c.req('POST', '/api/login/totp', { pending: a.json.pending, code: nextCode(u) }); if (b.status === 200) c.csrf = b.json.csrf; return b; }; return c; };

  const boss = client(); await boss.login('boss'); const ed = client(); await ed.login('edit'); const pub = client(); await pub.login('pub');
  const D = (n) => 'device-' + String(n).padStart(8, '0'); const J = (u, b, tok) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), Origin: 'https://localhost' }, body: JSON.stringify(b || {}) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null), h: r.headers }));
  const G = (u, tok) => fetch(base + u, { headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}) } }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
  const lastCode = (to) => { const m = [...mails].reverse().find((x) => x.to === to); return m ? /code: (\d{6})/.exec(m.sub)[1] : null; };
  const EM = 'ali@example.com', PWD = 'Pass-word-1';

  const PROT = async (v) => { await boss.req('PUT', '/api/draft/protect', { value: v }); assert.equal((await pub.req('POST', '/api/publish', { note: 'p' })).status, 200); };
  const REG = (email, code) => J('/api/app/register', { name: 'U', email, password: PWD, device: D(9), ...(code === undefined ? {} : { code }) });
  const mkCode = async (o = {}) => (await boss.req('POST', '/api/members', { name: 'C', expires_at: '2099-01-01', max_devices: 2, ...o })).json.member;
  console.log('\nRegistration needs Premium (memberships ON)');
  await t('nothing published yet: registration without a code or a payment is refused (never free)', async () => { const r = await REG('p0@example.com'); assert.equal(r.status, 403); assert.ok(!store.accountByEmail('p0@example.com')); });
  await PROT({ members_on: true });
  await t('memberships ON: no code -> refused (403) and NO account is created', async () => { const r = await REG('p1@example.com'); assert.equal(r.status, 403); assert.match(r.j.error, /premium code|پریمیم کوڈ/i); assert.equal(store.accountByEmail('p1@example.com'), undefined); assert.ok(!store.accountByEmail('p1@example.com')); });
  await t('memberships ON: a wrong code -> refused, no account', async () => { const r = await REG('p2@example.com', 'AMR-0000-0000'); assert.equal(r.status, 403); assert.ok(!store.accountByEmail('p2@example.com')); });
  let good;
  await t('memberships ON: a valid code creates the account AND it is premium at once; the code is now claimed', async () => { good = await mkCode(); const r = await REG('p3@example.com', good.code.toLowerCase()); assert.equal(r.status, 200, JSON.stringify(r.j)); const a = store.accountByEmail('p3@example.com'); assert.ok(a); assert.equal(store.accountPremium(a), true); const ml = (await boss.req('GET', '/api/members')).json.members.find((x) => x.code === good.code); assert.equal(ml.claimed_by, 'p3@example.com'); });
  await t('the same code cannot start a second account (403, no second account)', async () => { const r = await REG('p4@example.com', good.code); assert.equal(r.status, 403); assert.ok(!store.accountByEmail('p4@example.com')); });
  await t('an expired code and a switched-off code are refused', async () => { const old = await mkCode({ expires_at: '2020-01-01' }); const r1 = await REG('p5@example.com', old.code); assert.ok([400, 403].includes(r1.status)); const off = await mkCode(); await boss.req('PATCH', '/api/members/' + off.id, { status: 'disabled' }); const r2 = await REG('p6@example.com', off.code); assert.equal(r2.status, 403); assert.ok(!store.accountByEmail('p5@example.com') && !store.accountByEmail('p6@example.com')); });
  await t('an auto-premium row (made by the owner for an account) can never be used as a registration code', async () => { const a = store.accountByEmail('p3@example.com'); const m = store.accountMember(a); assert.equal(store.codeUsable(m.code), false); });
  await PROT({ members_on: true, reg_code: false });
  await t('owner switch "registration needs a code" OFF does NOT open free registration any more', async () => { const r = await REG('p7@example.com'); assert.equal(r.status, 403); assert.ok(!store.accountByEmail('p7@example.com')); });
  await PROT({ members_on: false });
  await t('memberships OFF: registration is still refused without a code or payment (OFF only opens Kids)', async () => { const r = await REG('p8@example.com'); assert.equal(r.status, 403); assert.ok(!store.accountByEmail('p8@example.com')); });
  await PROT({ members_on: true });
  await t('a legacy non-premium account (made before this rule) still signs in, stays non-premium (Guest-level) until it redeems a code', async () => { store.createAccount({ name: 'Old', email: 'p7@example.com', password: PWD, verified: true }); const c = await mkCode(); const lg = await J('/api/app/login', { email: 'p7@example.com', password: PWD, device: D(9) }); assert.equal(lg.status, 200, JSON.stringify(lg.j)); assert.equal(store.accountPremium(store.accountByEmail('p7@example.com')), false); const r = await J('/api/app/redeem', { code: c.code }, lg.j.token); assert.equal(r.status, 200); assert.equal(r.j.account.premium, true); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
