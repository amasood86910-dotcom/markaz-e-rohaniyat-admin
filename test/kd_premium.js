'use strict';
const C = require('../src/content');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' });
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 3 }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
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

  const boss = client(); await boss.login('boss'); const ed = client(); await ed.login('edit');
  const put = async (s, v) => { const r = await boss.req('PUT', '/api/draft/' + s, { value: v }); if (r.status !== 200) throw new Error(s + ': ' + r.text); return r; };
  const getJ = async (u, h = {}) => { const r = await fetch(base + u, { headers: h }); const x = await r.text(); let j = null; try { j = JSON.parse(x); } catch {} return { status: r.status, j, x, headers: r.headers }; };
  const act = (code, dev) => fetch(base + '/api/app/activate', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'capacitor://localhost' }, body: JSON.stringify({ code, device: dev }) }).then(async (r) => ({ status: r.status, j: await r.json() }));
  await put('kd_deeds', [{ id: 'own1', kind: 'deed', title_en: 'SECRET-KIDS-DEED', on: true }]);
  const KS = ['kd_items', 'kd_quiz', 'kd_deeds'];

  console.log('\nKids is Premium-only (server side)');
  await t('Kids is a premium page by default and its three sections are lockable', async () => { assert.ok(C.PAGES.some((p) => p[0] === 'kd' && p[3] === 1)); for (const s of KS) assert.ok(C.LOCKABLE.includes(s), s); const pr = C.clean('protect', { members_on: true }); assert.equal(pr.prem_kd, true); for (const s of KS) assert.equal(pr['lock_' + s], true, s); });
  await put('protect', { members_on: true });
  assert.equal((await boss.req('POST', '/api/publish', { note: 'k1' })).status, 200);
  await t('memberships ON: the public content.json has no Kids sections and no Kids text; it lists them as protected', async () => { const r = await getJ('/content.json'); assert.equal(r.status, 200); for (const s of KS) assert.ok(!(s in r.j), s); assert.ok(!r.x.includes('SECRET-KIDS-DEED')); for (const s of KS) assert.ok(r.j.protected_sections.includes(s), s); });
  await t('guest and a made-up token cannot get the Kids content (401)', async () => { assert.equal((await getJ('/app/private.json')).status, 401); assert.equal((await getJ('/app/private.json', { Authorization: 'Bearer ' + 'b'.repeat(64) })).status, 401); });
  const M = (await boss.req('POST', '/api/members', { name: 'Kids Parent', phone: '0300', max_devices: 2 })).json.member; const a1 = await act(M.code, 'device-KIDS0001'); const B = { Authorization: 'Bearer ' + a1.j.token };
  await t('an active Premium member receives the Kids sections', async () => { const pv = await getJ('/app/private.json', B); assert.equal(pv.status, 200); assert.equal(pv.j.sections.kd_deeds[0].title_en, 'SECRET-KIDS-DEED'); });
  await t('disabled / expired membership: the Kids content stops at once (401)', async () => { assert.equal((await boss.req('PATCH', '/api/members/' + M.id, { status: 'disabled' })).status, 200); assert.equal((await getJ('/app/private.json', B)).status, 401); assert.equal((await boss.req('PATCH', '/api/members/' + M.id, { status: 'active' })).status, 200); const again = await act(M.code, 'device-KIDS0002'); assert.equal(again.status, 200); assert.equal((await getJ('/app/private.json', { Authorization: 'Bearer ' + again.j.token })).status, 200, 'renewal / re-enable restores access with a fresh sign-in'); });
  await t('owner can switch Kids to public (prem_kd off): then the sections are in the public file again', async () => { await put('protect', { members_on: true, prem_kd: false }); assert.equal((await boss.req('POST', '/api/publish', { note: 'k2' })).status, 200); const r = await getJ('/content.json'); assert.ok('kd_deeds' in r.j); assert.ok(r.x.includes('SECRET-KIDS-DEED')); });
  await t('memberships OFF: Kids content stays public (the agreed rule)', async () => { await put('protect', { members_on: false }); assert.equal((await boss.req('POST', '/api/publish', { note: 'k3' })).status, 200); const r = await getJ('/content.json'); assert.ok('kd_deeds' in r.j); assert.ok(!r.j.protected_sections); });
  await t('the existing locked sections are unchanged (wazaif still follows its own switch)', async () => { assert.ok(C.LOCKABLE.includes('wazaif')); assert.equal(C.clean('protect', { members_on: true, prem_wazaif: true }).lock_wazaif, true); assert.equal(C.clean('protect', { members_on: true, prem_wazaif: false }).lock_wazaif, false); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
