'use strict';
const C = require('../src/content');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const SENT = []; let MODE = 'ok'; globalThis.__PUSH = { project: 'demo-proj', async send(token, m) { SENT.push({ token, m }); if (MODE === 'dead') return { ok: false, remove: true, error: 'UNREGISTERED' }; if (MODE === 'fail') return { ok: false, error: 'UNAVAILABLE' }; return { ok: true }; } };
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' }); 
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 3, push: globalThis.__PUSH, ...(process.env.IFTA_MAIL ? { sendMail: async () => {} } : {}) }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port, host = '127.0.0.1:' + srv.address().port;
  const PW = 'Str0ng-Passw0rd!';
  store.createAdmin('nmg', PW, 'notification_manager'); store.createAdmin('boss', PW, 'owner'); store.createAdmin('edit', PW, 'editor'); store.createAdmin('muf', PW, 'mufti'); store.createAdmin('sup', PW, 'support'); store.createAdmin('adm', PW, 'admin'); store.createAdmin('apm', PW, 'appointment_manager'); store.createAdmin('evm', PW, 'event_manager'); store.createAdmin('mdm', PW, 'media_manager');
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
  const reg = async (n, email) => (await J('/api/app/register', { name: n, email, password: 'Pass-word-1', device: 'device-' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') })).j.token;
  const ali = await reg('Ali Khan', 'ali@example.com'), sara = await reg('Sara', 'sara@example.com');
  const muf = client(); await muf.login('muf'); const ed = client(); await ed.login('edit'); const sup = client(); await sup.login('sup'); const adm = client(); await adm.login('adm'); const apm = client(); await apm.login('apm'); const evm = client(); await evm.login('evm'); const mdm = client(); await mdm.login('mdm'); const boss = client(); await boss.login('boss');

  store.createAdmin('isr', PW, 'islamic_reviewer'); const isr = client(); await isr.login('isr'); store.createAdmin('tch', PW, 'teacher'); store.createAdmin('tch2', PW, 'teacher'); const tch = client(); await tch.login('tch'); const tch2 = client(); await tch2.login('tch2');


  const cid = store.acCourseAdd({ title_ur: '', title_en: 'Paid course', desc_ur: '', desc_en: '', level: 'beginner', teacher: '', sort: 1, status: 'published' }, 'adm', 'tch');
  const sid = store.accountByEmail('ali@example.com').id, sar = store.accountByEmail('sara@example.com').id;
  const day = new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
  const pay = (body, tok = ali) => J(`/api/app/academy/${cid}/pay`, body, tok);
  const inbox = (acc) => store.inboxList(acc).filter((x) => x.kind === 'academy');
  await t('only the Admin can read or set the fee, the payments and the due list: teachers, scholars, reviewers get 403; a negative or fractional fee is refused', async () => {
    for (const c of [tch, tch2, isr, muf]) { assert.equal((await c.req('GET', `/api/academy/courses/${cid}/fees`)).status, 403); assert.equal((await c.req('PUT', `/api/academy/courses/${cid}/fee`, { amount: 100 })).status, 403); }
    for (const b of [{ amount: -1 }, { amount: 10.5 }, { amount: 'abc' }, { amount: 99999999 }]) assert.equal((await adm.req('PUT', `/api/academy/courses/${cid}/fee`, b)).status, 400);
    assert.equal((await adm.req('PUT', `/api/academy/courses/${cid}/fee`, { amount: 5000, note_en: 'Meezan Bank test account', note_ur: 'بینک' })).status, 200); assert.equal((await adm.req('GET', `/api/academy/courses/${cid}/fees`)).json.fee.amount, 5000); });
  await t('a free course (fee 0) accepts no payment report; not enrolled = 403; a visitor = 401', async () => { store.acEnroll(cid, sid); await adm.req('PUT', `/api/academy/courses/${cid}/fee`, { amount: 0 }); assert.equal((await pay({ amount: 100, ref: 'TX1234', paid_on: day })).status, 409); assert.equal((await G(`/api/app/academy/${cid}/extras`, ali)).j.fee, null); await adm.req('PUT', `/api/academy/courses/${cid}/fee`, { amount: 5000, note_en: 'Meezan Bank test account' }); assert.equal((await pay({ amount: 100, ref: 'TX1234', paid_on: day }, sara)).status, 403); assert.equal((await J(`/api/app/academy/${cid}/pay`, {})).status, 401); });
  await t('the student sees the fee and the bank note; the report is checked: amount, reference, date (not future, not older than 120 days)', async () => {
    const x = (await G(`/api/app/academy/${cid}/extras`, ali)).j.fee; assert.equal(x.amount, 5000); assert.equal(x.paid, 0); assert.match(x.note_en, /Meezan/);
    const bad = [{ amount: 0, ref: 'TX1234', paid_on: day }, { amount: 5.5, ref: 'TX1234', paid_on: day }, { amount: 100, ref: 'ab', paid_on: day }, { amount: 100, ref: '<script>', paid_on: day }, { amount: 100, ref: 'TX1234', paid_on: '2099-01-01' }, { amount: 100, ref: 'TX1234', paid_on: '2020-01-01' }, { amount: 100, ref: 'TX1234', paid_on: 'x' }];
    for (const b of bad) assert.equal((await pay(b)).status, 400, JSON.stringify(b)); });
  let p1;
  await t('a good report is saved as Pending; the same reference twice is refused; it unlocks nothing', async () => { const r = await pay({ amount: 2000, ref: 'TX-AB1234', paid_on: day }); assert.equal(r.status, 200); p1 = r.j.id; assert.equal((await pay({ amount: 2000, ref: 'tx-ab1234', paid_on: day })).status, 409); const m = (await G(`/api/app/academy/${cid}/extras`, ali)).j.fee; assert.equal(m.paid, 0); assert.equal(m.payments[0].status, 'pending'); assert.equal(m.payments[0].receipt, null); });
  await t('at most 5 payments can wait for checking per student', async () => { for (let i = 0; i < 4; i++) assert.equal((await pay({ amount: 10, ref: 'WAIT-' + i + 'XYZ', paid_on: day })).status, 200); assert.equal((await pay({ amount: 10, ref: 'WAIT-9XYZ', paid_on: day })).status, 429); });
  await t('Admin list shows pending first with names; receive: receipt number, student told, amount can be corrected; deciding twice is refused', async () => {
    const l = (await adm.req('GET', `/api/academy/courses/${cid}/fees`)).json; assert.equal(l.payments[0].status, 'pending'); assert.equal(l.payments.find((x) => x.id === p1).name, 'Ali Khan');
    const r = await adm.req('POST', `/api/academy/pays/${p1}/receive`, { amount: 2500 }); assert.equal(r.status, 200); assert.match(r.json.receipt, /^MKR-\d{6}$/); assert.equal(store.acPayGet(p1).amount, 2500); assert.ok(inbox(sid).some((x) => /fee payment was received/.test(x.msg_en) && x.msg_en.includes(r.json.receipt))); assert.equal((await adm.req('POST', `/api/academy/pays/${p1}/receive`, {})).status, 409); assert.equal((await adm.req('POST', `/api/academy/pays/${p1}/reject`, { reason: 'x' })).status, 409);
    const w2 = store.acPayList(cid).find((x) => x.ref === 'WAIT-1XYZ'); assert.equal((await adm.req('POST', `/api/academy/pays/${w2.id}/receive`, { amount: -5 })).status, 400); });
  await t('due list: fee minus received; pending shown separately; teachers cannot see it; rejecting needs a reason and tells the student; a rejected reference can be used again', async () => {
    const d = (await adm.req('GET', `/api/academy/courses/${cid}/fees`)).json.due.find((x) => x.id === sid); assert.equal(d.paid, 2500); assert.equal(d.due, 2500); assert.equal(d.pending, 4);
    const w = store.acPayList(cid).find((x) => x.ref === 'WAIT-0XYZ'); assert.equal((await adm.req('POST', `/api/academy/pays/${w.id}/reject`, { reason: '' })).status, 400); assert.equal((await adm.req('POST', `/api/academy/pays/${w.id}/reject`, { reason: 'Not found in the bank statement' })).status, 200); assert.ok(inbox(sid).some((x) => /not accepted/.test(x.msg_en))); assert.equal((await pay({ amount: 10, ref: 'WAIT-0XYZ', paid_on: day })).status, 200); assert.equal((await tch.req('POST', `/api/academy/pays/${w.id}/receive`, {})).status, 403); });
  await t('paying more than the fee leaves due at 0 (never negative); the unpaid student is not blocked from lessons or quizzes', async () => { const id = store.acPayAdd(cid, sid, { amount: 9000, ref: 'BIG-0001', paid_on: day }); store.acPayDecide(id, 'received', 'adm', null, ''); assert.equal(store.acFeeDue(cid).find((x) => x.id === sid).due, 0); store.acEnroll(cid, sar); assert.equal((await G(`/api/app/academy/${cid}/extras`, sara)).status, 200); assert.equal(store.acFeeDue(cid).find((x) => x.id === sar).due, 5000); });
  await t('a course with payment records cannot be deleted; the audit log names who set the fee and who received payments', async () => { assert.equal((await adm.req('DELETE', `/api/academy/courses/${cid}`)).status, 409); const a = store.db.prepare("SELECT actor, action FROM audit WHERE action LIKE 'academy.fee.%'").all(); assert.ok(a.some((x) => x.action === 'academy.fee.set')); assert.ok(a.some((x) => x.action === 'academy.fee.receive')); assert.ok(a.some((x) => x.action === 'academy.fee.reject')); assert.ok(a.some((x) => x.actor === 'app:' + sid && x.action === 'academy.fee.report')); });
  await t('the payment report is rate limited per student', async () => { let last = 0; for (let i = 0; i < 25; i++) last = (await pay({ amount: 5, ref: 'RL-' + i + '-ABCD', paid_on: day })).status; assert.equal(last, 429); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
