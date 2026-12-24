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
    const KS = ['kd_items', 'kd_quiz', 'kd_deeds'];

  // D-12 (R5.3) backend: feature_ctl validator, OFF removes the stored content from the published files, default changes nothing, backup keeps the data.
  await put('library', [{ title: 'SECRET-LIB-BOOK', url: 'https://example.org/b.pdf' }]);
  await put('wazaif', [{ title_en: 'SECRET-WAZIFA', ur: 'x', verified: true, ref: 'Test source' }]);
  await put('media', [{ title: 'PUBLIC-MEDIA', url: 'https://example.org/m.mp3' }]);
  await t('default: no feature_ctl stored -> content.json has an empty feature_ctl and every section is sent as before', async () => { await put('protect', { members_on: false }); assert.equal((await boss.req('POST', '/api/publish', { note: 'f0' })).status, 200); const r = await getJ('/content.json'); assert.deepEqual(r.j.feature_ctl, {}); assert.ok(r.x.includes('SECRET-LIB-BOOK')); assert.ok(r.x.includes('SECRET-WAZIFA')); });
  await t('validator: only known features; Ilm-us-Saat is refused here (it has its own switch); long messages refused; defaults are not stored', async () => { assert.throws(() => C.clean('feature_ctl', { nope: { on: false } }), /unknown feature/); assert.throws(() => C.clean('feature_ctl', { hora: { on: false } }), /own settings/); assert.throws(() => C.clean('feature_ctl', { lib: { on: false, msg_en: 'x'.repeat(301) } }), /too long/); assert.deepEqual(C.clean('feature_ctl', { lib: { on: true }, kh: {} }), {}); assert.deepEqual(C.clean('feature_ctl', { lib: { on: false, msg_en: 'Back soon' } }), { lib: { on: false, msg_ur: '', msg_en: 'Back soon' } }); });
  await t('an editor may save feature_ctl to the draft (normal CMS permission); the draft API rejects a bad value with 400', async () => { assert.equal((await ed.req('PUT', '/api/draft/feature_ctl', { value: { lib: { on: false } } })).status, 200); assert.equal((await ed.req('PUT', '/api/draft/feature_ctl', { value: { zzz: { on: false } } })).status, 400); });
  await put('feature_ctl', { lib: { on: false, msg_en: 'Library is being updated.' }, wazaif: { on: false } });
  await t('before Publish nothing changes for the app (draft is not public)', async () => { const r = await getJ('/content.json'); assert.ok(r.x.includes('SECRET-LIB-BOOK')); assert.deepEqual(r.j.feature_ctl, {}); });
  assert.equal((await boss.req('POST', '/api/publish', { note: 'f1' })).status, 200);
  await t('after Publish: the OFF features are listed with their message AND their stored content is gone from the public file (library, wazaif); other features untouched', async () => { const r = await getJ('/content.json'); assert.equal(r.j.feature_ctl.lib.on, false); assert.equal(r.j.feature_ctl.lib.msg_en, 'Library is being updated.'); assert.ok(!r.x.includes('SECRET-LIB-BOOK')); assert.ok(!r.x.includes('SECRET-WAZIFA')); assert.deepEqual(r.j.library, []); assert.deepEqual(r.j.wazaif, []); assert.ok(r.x.includes('PUBLIC-MEDIA'), 'media is a different feature and stays'); });
  await t('premium + OFF: a Premium member does not receive the content of an OFF feature either (private file)', async () => { await put('protect', { members_on: true, prem_lib: true, prem_wazaif: true }); assert.equal((await boss.req('POST', '/api/publish', { note: 'f2' })).status, 200); const M = (await boss.req('POST', '/api/members', { name: 'Feat Member', phone: '0300', max_devices: 2 })).json.member; const a1 = await act(M.code, 'device-FEAT0001'); const pv = await getJ('/app/private.json', { Authorization: 'Bearer ' + a1.j.token }); assert.equal(pv.status, 200); assert.ok(!JSON.stringify(pv.j).includes('SECRET-LIB-BOOK')); assert.ok(!JSON.stringify(pv.j).includes('SECRET-WAZIFA')); });
  await t('switching a feature back ON restores its content (nothing was deleted from the draft)', async () => { await put('protect', { members_on: false }); await put('feature_ctl', {}); assert.equal((await boss.req('POST', '/api/publish', { note: 'f3' })).status, 200); const r = await getJ('/content.json'); assert.ok(r.x.includes('SECRET-LIB-BOOK')); assert.ok(r.x.includes('SECRET-WAZIFA')); assert.deepEqual(r.j.feature_ctl, {}); });
  await t('the backup build (keepHidden) keeps the data of an OFF feature', async () => { const d = C.cleanAll({ feature_ctl: { lib: { on: false } }, library: [{ title: 'KEEP-ME', url: 'https://example.org/b.pdf' }] }); const b = C.build({ feature_ctl: { lib: { on: false } }, library: [{ title: 'KEEP-ME', url: 'https://example.org/b.pdf' }] }, 'https://admin.test', { keepHidden: true }); assert.equal(b.library.length, 1); assert.equal(C.build({ feature_ctl: { lib: { on: false } }, library: [{ title: 'KEEP-ME', url: 'https://example.org/b.pdf' }] }, 'https://admin.test').library.length, 0); });
  await t('Kids: an OFF Kids feature empties the three Kids sections in the published file', async () => { const o = C.build({ feature_ctl: { kd: { on: false } }, kd_deeds: [{ id: 'own1', kind: 'deed', title_en: 'KD', on: true }] }, 'https://admin.test'); assert.deepEqual(o.kd_deeds, []); assert.deepEqual(o.kd_items, []); assert.deepEqual(o.kd_quiz, []); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
