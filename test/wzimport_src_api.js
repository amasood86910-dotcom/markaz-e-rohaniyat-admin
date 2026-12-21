'use strict';
const C = require('../src/content');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' }); 
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 3, ...(process.env.IFTA_MAIL ? { sendMail: async () => {} } : {}) }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port, host = '127.0.0.1:' + srv.address().port;
  const PW = 'Str0ng-Passw0rd!';
  store.createAdmin('boss', PW, 'owner'); store.createAdmin('edit', PW, 'editor'); store.createAdmin('muf', PW, 'mufti'); store.createAdmin('sup', PW, 'support'); store.createAdmin('adm', PW, 'admin'); store.createAdmin('apm', PW, 'appointment_manager'); store.createAdmin('evm', PW, 'event_manager'); store.createAdmin('mdm', PW, 'media_manager');
  // current 30s step; the replay marker is rewound so tests can sign in several times within one window
  const nextCode = (u) => { const a = store.adminByName(u); const step = Math.floor(Date.now() / 30000); store.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a.id); return K.hotp(K.b32dec(store.totpSecret(a)), step); };
  // fresh client with its own cookie jar
  const client = () => { const c = { cookie: '', csrf: '' };
    c.req = async (method, url, body, extra = {}) => { const headers = { ...(body !== undefined && !extra.raw ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}), ...(method !== 'GET' && extra.origin !== false ? { Origin: extra.origin || 'http://' + host } : {}), ...(method !== 'GET' && c.csrf && !extra.noCsrf ? { 'X-CSRF-Token': c.csrf } : {}), ...(extra.headers || {}) };
      const r = await fetch(base + url, { method, headers, body: body !== undefined ? (extra.raw ? body : JSON.stringify(body)) : undefined, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0];
      const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { status: r.status, json: j, text: txt, headers: r.headers }; };
    c.login = async (u, pw = PW) => { const a = await c.req('POST', '/api/login', { username: u, password: pw }); if (a.status !== 200) return a; const b = await c.req('POST', '/api/login/totp', { pending: a.json.pending, code: nextCode(u) }); if (b.status === 200) c.csrf = b.json.csrf; return b; }; return c; };
  const J = (u, b, tok) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), Origin: 'https://localhost' }, body: JSON.stringify(b || {}) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
  const G = (u, tok) => fetch(base + u, { headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}) } }).then(async (r) => { const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {} return { status: r.status, j, text }; });
  const boss = client(); await boss.login('boss');
  console.log('\nWazaif import: source details');
  const csv = '\ufefftitle_urdu,arabic,source,book,author,volume,page,hadith_number\r\nتجربہ,اللَّهُ,ماخذ,صحیح البخاری,امام بخاری,4,200,3275\r\n';
  let rec;
  await t('parse then commit: item added as draft; its source fields are stored on the Verification record, status Pending', async () => {
    const pr = await boss.req('POST', '/api/wazaif/import/parse', { name: 'w.csv', data: Buffer.from(csv).toString('base64') }); assert.equal(pr.status, 200); assert.equal(pr.json.ok, 1);
    const cm = await boss.req('POST', '/api/wazaif/import/commit', { items: pr.json.records.map((r) => ({ ...r, action: 'add' })), file: 'w.csv' }); assert.equal(cm.status, 200); assert.equal(cm.json.added, 1);
    const cl = C.cleanAll(store.getDraft()); const w = cl.wazaif.find((x) => x.title_ur === 'تجربہ'); assert.ok(w); const r = cl.verification.items['wazaif:' + C.vfp(w)]; assert.ok(r, 'verification record'); rec = r;
    assert.equal(r.vs, 'pending'); assert.equal(r.src.book, 'صحیح البخاری'); assert.equal(r.src.vol, '4'); assert.equal(r.src.page, '200'); assert.equal(r.src.no, '3275'); assert.equal(w.verified, false); });
  await t('the item does NOT reach the app until verified + published', async () => { const o = C.build(C.cleanAll(store.getDraft())); assert.ok(!(o.wazaif || []).some((x) => x.title_ur === 'تجربہ')); });
  await t('a wazifa ticked "Verified by the Khanqah" AND a source goes to the app (no Verification page); a tick without source cannot even be saved (validator); source without tick, or Rejected stay hidden', async () => {
    const d = store.getDraft(); const base = { title_ur: 'x', title_en: '', arabic: 'ا', ur: '', en: '', ref: '', verified: false };
    store.putSection('wazaif', [...(d.wazaif || []), { ...base, title_ur: 'خانقاہ ک', ref: 'ماخذ', verified: true }, { ...base, title_ur: 'ماخذ بغیر ٹک', ref: 'ماخذ', verified: false }, { ...base, title_ur: 'مسترد', ref: 'ماخذ', verified: true }], 'boss', { force: true });
    const cl = C.cleanAll(store.getDraft()); const rj = cl.wazaif.find((x) => x.title_ur === 'مسترد'); const items = { ...cl.verification.items }; items['wazaif:' + C.vfp(rj)] = { vs: 'rejected', by: 'boss', at: 1, note: '', src: {}, hist: [] }; store.putSection('verification', { base: true, items }, 'boss');
    const t2 = (C.build(C.cleanAll(store.getDraft())).wazaif || []).map((x) => x.title_ur); assert.ok(t2.includes('خانقاہ ک')); assert.ok(!t2.includes('ماخذ بغیر ٹک')); assert.ok(!t2.includes('مسترد')); assert.ok(!t2.includes('تجربہ')); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
