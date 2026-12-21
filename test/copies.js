'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' });
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port, host = '127.0.0.1:' + srv.address().port;
  const PW = 'Str0ng-Passw0rd!';
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  console.log('\nSaved copies in MySQL: look inside, bring back only what is missing');
  const mk = (name, tail) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), name)); const st = Store(path.join(dir, 'markaz.db'), { keyHex: key, baseUrl: 'https://admin.test' }); return { dir, st }; };
  const A = mk('bu-a-'); const B = mk('bu-b-');
  const sA = createServer(A.st, { secure: false, trustProxy: false, dataDir: A.dir }); await new Promise((r) => sA.listen(0, '127.0.0.1', r));
  const sB = createServer(B.st, { secure: false, trustProxy: false, dataDir: B.dir }); await new Promise((r) => sB.listen(0, '127.0.0.1', r));
  const mkClient = (st, srvx) => { const b = 'http://127.0.0.1:' + srvx.address().port, hs = '127.0.0.1:' + srvx.address().port; const c = { cookie: '', csrf: '' };
    c.req = async (method, url, body, raw) => { const headers = { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}), ...(method !== 'GET' ? { Origin: 'http://' + hs } : {}), ...(method !== 'GET' && c.csrf ? { 'X-CSRF-Token': c.csrf } : {}) }; const r = await fetch(b + url, { method, headers, body: body !== undefined ? (raw ? body : JSON.stringify(body)) : undefined, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0]; const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch {} return { status: r.status, json: j, buf, text: buf.toString('utf8') }; };
    c.login = async (u) => { const a = await c.req('POST', '/api/login', { username: u, password: PW }); if (a.status !== 200) return a; const a0 = st.adminByName(u); const step = Math.floor(Date.now() / 30000); st.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a0.id); const r = await c.req('POST', '/api/login/totp', { pending: a.json.pending, code: K.hotp(K.b32dec(st.totpSecret(a0)), step) }); if (r.status === 200) c.csrf = r.json.csrf; return r; }; return c; };

  // "copy" = an old database that still had roles + kal's data; "live" = the current one with only the owner
  const COPY = A; const LIVE = B;
  COPY.st.createAdmin('boss', PW, 'owner'); COPY.st.createAdmin('roleteach', PW, 'teacher'); COPY.st.createMember({ name: 'Code One', note: 'n' }); COPY.st.createAccount({ email: 'ali@example.com', password: PW, name: 'Ali' });
  LIVE.st.createAdmin('boss', PW, 'owner');
  COPY.st.putSection('faq', [{ q_en: 'Q one', a_en: 'A one' }, { q_en: 'Q two', a_en: 'A two' }], 'boss'); LIVE.st.putSection('faq', [{ q_en: 'Q one', a_en: 'A one' }], 'boss');
  const snap = path.join(COPY.dir, 'snap.db'); COPY.st.db.exec(`VACUUM INTO '${snap}'`); const bytes = fs.readFileSync(snap);
  const persist = { key: 'livecopy0001', loadCopy: async (n) => n === 'livecopy0001~aside' ? { savedAt: 1766300000000, bytes } : null, saveFile: async () => Date.now() };
  const sL = createServer(LIVE.st, { secure: false, trustProxy: false, dataDir: LIVE.dir, persist, backup: { enabled: true, info: { error: '' } } }); await new Promise((r) => sL.listen(0, '127.0.0.1', r));
  const c = mkClient(LIVE.st, sL); assert.equal((await c.login('boss')).status, 200);
  let ins;
  await t('look inside the ~aside copy: counts, admin names and the sections that differ', async () => { const r = await c.req('POST', '/api/copies/inspect', { name: 'livecopy0001~aside' }); assert.equal(r.status, 200, r.text); ins = r.json; assert.equal(ins.counts.admins, 2); assert.equal(ins.counts.members, 1); assert.equal(ins.counts.accounts, 1); assert.ok(ins.admins.some((a) => a.username === 'roleteach' && a.role === 'teacher')); const f = ins.sections.find((x) => x.section === 'faq'); assert.ok(f, 'faq differs'); assert.equal(f.copyItems, 2); assert.equal(f.nowItems, 1); assert.ok(!JSON.stringify(ins).includes('hash'), 'no password hashes are shown'); });
  await t('inspect changes nothing', async () => { assert.equal(LIVE.st.db.prepare('SELECT count(*) n FROM admins').get().n, 1); assert.equal(LIVE.st.db.prepare('SELECT count(*) n FROM members').get().n, 0); });
  await t('unknown or badly named copy is refused', async () => { assert.equal((await c.req('POST', '/api/copies/inspect', { name: 'nope' })).status, 404); assert.equal((await c.req('POST', '/api/copies/inspect', { name: '../etc/passwd' })).status, 400); });
  await t('merge without the confirm word is refused', async () => { assert.equal((await c.req('POST', '/api/copies/merge', { name: 'livecopy0001~aside', users: true })).status, 400); });
  await t('merge adds the missing admin users, codes, accounts and the ticked section; the replaced section version is kept as a revision', async () => { const r = await c.req('POST', '/api/copies/merge', { name: 'livecopy0001~aside', users: true, sections: ['faq'], confirm: 'MERGE' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.admins, 1); assert.equal(r.json.members, 1); assert.equal(r.json.accounts, 1); assert.equal(r.json.sections, 1);
    assert.equal(JSON.parse(LIVE.st.db.prepare("SELECT json FROM drafts WHERE section='faq'").get().json).length, 2); const rev = LIVE.st.db.prepare("SELECT json FROM draft_revisions WHERE section='faq' ORDER BY id DESC").all(); assert.ok(rev.some((x) => JSON.parse(x.json).length === 1), 'old version kept'); assert.ok(LIVE.st.db.prepare("SELECT 1 FROM audit WHERE action='copy.merge'").get()); });
  await t('the merged admin can sign in; a second merge adds nothing', async () => { const a = await mkClient(LIVE.st, sL).req('POST', '/api/login', { username: 'roleteach', password: PW }); assert.equal(a.status, 200, a.text); const r = await c.req('POST', '/api/copies/merge', { name: 'livecopy0001~aside', users: true, sections: ['faq'], confirm: 'MERGE' }); assert.equal(r.json.admins + r.json.members + r.json.accounts + r.json.sections, 0); });
  await t('a non-owner cannot use these tools', async () => { const e = mkClient(LIVE.st, sL); LIVE.st.createAdmin('someeditor', PW, 'editor'); assert.equal((await e.login('someeditor')).status, 200); assert.equal((await e.req('POST', '/api/copies/inspect', { name: 'livecopy0001~aside' })).status, 403); });
  await t('make the whole copy live: needs the RESTORE word, files it as newest, freezes saving', async () => { assert.equal((await c.req('POST', '/api/copies/restore-full', { name: 'livecopy0001~aside' })).status, 400); const r = await c.req('POST', '/api/copies/restore-full', { name: 'livecopy0001~aside', confirm: 'RESTORE' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.restartRequired, true); assert.ok(LIVE.st.snapPaused >= 1e6); });
  console.log(`\n${pass} passed, ${fail} failed`); sL.close(); process.exit(fail ? 1 : 0);
})();
