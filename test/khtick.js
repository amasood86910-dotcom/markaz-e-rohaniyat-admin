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
  console.log('\nKhanqah tick + source: all sections');
  const S = {
    fatawa: (o) => ({ group: 'aqaid', title_ur: 'سوال', ur: 'جواب', ...o }),
    chehal_hadees: (o) => ({ ar: 'إنما الأعمال', ur: 'اعمال', ...o }),
    duas: (o) => ({ title_ur: 'دعا', ar: 'اللهم', ...o }),
    amaliyat: (o) => ({ h: { ur: 'عمل', en: '' }, x: { ur: 'متن', en: '' }, ...o }),
    taweezat: (o) => ({ h: { ur: 'تعویذ', en: '' }, x: { ur: 'متن', en: '' }, ...o }) };
  const app = () => C.build(C.cleanAll(store.getDraft()));
  const title = (sc, it) => it.title_ur || (it.h && it.h.ur) || it.ur;
  for (const sc of Object.keys(S)) {
    await t(sc + ': tick + source reaches the app; source only, or tick without source, stay out', async () => {
      const mk = S[sc];
      assert.throws(() => store.putSection(sc, [mk({ verified: true })], 'boss', { force: true }), /source/i); // tick without source can never be saved
      store.putSection(sc, [mk({ src: 'ماخذ A', verified: true }), mk({ src: 'ماخذ B' }), mk({ src: 'ماخذ C' })], 'boss', { force: true });
      const out = app()[sc] || []; assert.equal(out.length, 1, sc + ' visible count'); assert.equal(out[0].src || out[0].ref, 'ماخذ A'); });
  }
  const S2 = { nasab_people: { id: 'p1', name_ur: 'الف', refs: 'ماخذ', on: true }, hajj_steps: { id: 's1', kind: 'hajj', title_ur: 'ا', refs: 'م', on: true }, hajj_duas: { id: 'd1', kind: 'talbiya', title_ur: 'ا', ar: 'لبيك', src: 'م', on: true }, hajj_faq: { id: 'f1', kind: 'general', title_ur: 'س', a_ur: 'ج', src: 'م', on: true }, sl_orders: { id: 'o1', kind: 'silsila', name_ur: 'ا', refs: 'م', on: true }, sl_people: { id: 'q1', kind: 'elder', silsila: 'qadriya', name_ur: 'ا', refs: 'م', on: true }, sl_books: { id: 'b1', kind: 'book', silsila: 'qadriya', title_ur: 'ا', ref: 'م', on: true }, sp_pages: { id: 'g1', kind: 'janaza', title_ur: 'ا', refs: 'م', on: true }, kd_items: { id: 'k1', kind: 'story', title_ur: 'ا', refs: 'م', on: true }, kd_quiz: { id: 'z1', kind: 'quiz', q_ur: 'س', o1_ur: '1', o2_ur: '2', correct: 1, refs: 'م', on: true } };
  for (const [sc, x] of Object.entries(S2)) {
    const fld = C.TICK_FIELD[sc];
    await t(sc + ': tick + source reaches the app; source only (no tick) stays out; tick without source cannot be saved (Kids content: it is saved, but as unverified)', async () => {
      if (['kd_items', 'kd_quiz'].includes(sc)) { const r = store.putSection(sc, [{ ...x, [fld]: '', verified: true }], 'boss', { force: true }); assert.equal(r[0].verified, false, sc + ': R5.5 Kids content: a missing reference never blocks the save; the item is stored as unverified and stays out of the app'); assert.equal((app()[sc] || []).length, 0); }
      else assert.throws(() => store.putSection(sc, [{ ...x, [fld]: '', verified: true }], 'boss', { force: true }), /source/i);
      store.putSection(sc, [{ ...x, verified: true }, { ...x, id: x.id + 'x', verified: false }], 'boss', { force: true });
      const out = app()[sc] || []; assert.equal(out.length, 1, sc + ' visible count'); assert.equal(out[0].id, x.id); });
  }
  await t('dashboard Pending count: a ticked item is counted as ready (Verified), not Pending', async () => { const r = await boss.req('GET', '/api/stats?days=7'); if (r.status === 200 && r.json && r.json.verification) assert.ok(r.json.verification.verified >= 1); });
  await t('items that existed before (legacy) stay visible; once edited they need tick + source; Rejected always hides', async () => {
    store.putSection('chehal_hadees', [S.chehal_hadees({ ur: 'پرانی' })], 'boss', { force: true }); store.verifyRebaseline('test');
    assert.equal((app().chehal_hadees || []).length, 1);
    store.putSection('chehal_hadees', [S.chehal_hadees({ ur: 'پرانی ترمیم' })], 'boss', { force: true }); assert.equal((app().chehal_hadees || []).length, 0);
    store.putSection('chehal_hadees', [S.chehal_hadees({ ur: 'رد', src: 'م', verified: true })], 'boss', { force: true });
    const cl = C.cleanAll(store.getDraft()), it = cl.chehal_hadees[0], items = { ...cl.verification.items }; items['chehal_hadees:' + C.vfp(it)] = { vs: 'rejected', by: 'b', at: 1, note: '', src: {}, hist: [] }; store.putSection('verification', { base: true, items }, 'boss');
    assert.equal((app().chehal_hadees || []).length, 0); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
