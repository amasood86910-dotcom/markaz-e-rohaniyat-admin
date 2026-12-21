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
  console.log('\nComplete backup also carries admin users / roles / premium codes / app accounts');
  const mk = (name, tail) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), name)); const st = Store(path.join(dir, 'markaz.db'), { keyHex: key, baseUrl: 'https://admin.test' }); return { dir, st }; };
  const A = mk('bu-a-'); const B = mk('bu-b-');
  const sA = createServer(A.st, { secure: false, trustProxy: false, dataDir: A.dir }); await new Promise((r) => sA.listen(0, '127.0.0.1', r));
  const sB = createServer(B.st, { secure: false, trustProxy: false, dataDir: B.dir }); await new Promise((r) => sB.listen(0, '127.0.0.1', r));
  const mkClient = (st, srvx) => { const b = 'http://127.0.0.1:' + srvx.address().port, hs = '127.0.0.1:' + srvx.address().port; const c = { cookie: '', csrf: '' };
    c.req = async (method, url, body, raw) => { const headers = { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}), ...(method !== 'GET' ? { Origin: 'http://' + hs } : {}), ...(method !== 'GET' && c.csrf ? { 'X-CSRF-Token': c.csrf } : {}) }; const r = await fetch(b + url, { method, headers, body: body !== undefined ? (raw ? body : JSON.stringify(body)) : undefined, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0]; const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch {} return { status: r.status, json: j, buf, text: buf.toString('utf8') }; };
    c.login = async (u) => { const a = await c.req('POST', '/api/login', { username: u, password: PW }); if (a.status !== 200) return a; const a0 = st.adminByName(u); const step = Math.floor(Date.now() / 30000); st.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a0.id); const r = await c.req('POST', '/api/login/totp', { pending: a.json.pending, code: K.hotp(K.b32dec(st.totpSecret(a0)), step) }); if (r.status === 200) c.csrf = r.json.csrf; return r; }; return c; };
  A.st.createAdmin('boss', PW, 'owner'); A.st.createAdmin('roleedit', PW, 'editor'); A.st.createAdmin('roleteach', PW, 'teacher'); A.st.createAdmin('rolemufti', PW, 'mufti');
  A.st.createMember({ name: 'Code One', note: 'n' }); A.st.createAccount({ email: 'ali@example.com', password: PW, name: 'Ali' });
  B.st.createAdmin('boss', PW, 'owner'); B.st.createAdmin('roleedit', PW, 'admin'); // same username already exists here with another role: must stay untouched
  let file;
  await t('backup-all now contains a "db" record, without pictures or login sessions', async () => { const c = mkClient(A.st, sA); assert.equal((await c.login('boss')).status, 200); const r = await c.req('GET', '/api/backup-all'); assert.equal(r.status, 200); file = r.buf; assert.ok(file.includes(Buffer.from('"t":"db"')), 'no db record'); });
  await t('restore on a server that lost its roles adds back the missing admins (roles kept), premium codes and accounts; existing ones are not changed', async () => {
    const c = mkClient(B.st, sB); assert.equal((await c.login('boss')).status, 200); const r = await c.req('POST', '/api/restore-all', file, true); assert.equal(r.status, 200, r.text); assert.ok(r.json.users, 'users counts missing'); assert.equal(r.json.users.admins, 2); assert.equal(r.json.users.members, 1); assert.equal(r.json.users.accounts, 1);
    const roles = Object.fromEntries(B.st.db.prepare('SELECT username, role FROM admins').all().map((x) => [x.username, x.role])); assert.deepEqual(roles, { boss: 'super_admin', roleedit: 'admin', roleteach: 'teacher', rolemufti: 'mufti' }, JSON.stringify(roles)); assert.ok(B.st.accountByEmail('ali@example.com')); assert.equal(B.st.db.prepare('SELECT count(*) AS n FROM members').get().n, 1); });
  await t('a second restore of the same file adds nothing again (no duplicates)', async () => { const c = mkClient(B.st, sB); assert.equal((await c.login('boss')).status, 200); const r = await c.req('POST', '/api/restore-all', file, true); assert.equal(r.status, 200, r.text); assert.deepEqual([r.json.users.admins, r.json.users.members, r.json.users.accounts], [0, 0, 0]); });
  await t('the restored admin can sign in again with the same password (2-step re-enrolled or kept)', async () => { const a = await mkClient(B.st, sB).req('POST', '/api/login', { username: 'roleteach', password: PW }); assert.equal(a.status, 200, a.text); });
  await t('FULL restore without MySQL is refused and changes nothing', async () => { const c = mkClient(B.st, sB); assert.equal((await c.login('boss')).status, 200); const r = await c.req('POST', '/api/restore-all?full=1', file, true); assert.equal(r.status, 400, r.text); assert.match(r.text, /MySQL/); });
  await t('FULL restore: the whole database inside the backup is filed in MySQL as the newest copy, current one archived, saving frozen, red alert raised', async () => {
    const C = mk('bu-c-'); C.st.createAdmin('boss', PW, 'owner'); const calls = []; let captured = null; const { verifySnapshot } = require('../src/persist'); const bk = { enabled: true, info: { error: '' } };
    const persist = { key: 'fulltest0001', saveFile: async (f, name) => { calls.push({ name: name || 'main', bad: verifySnapshot(f) }); if (!name) captured = fs.readFileSync(f); return Date.now(); } };
    const sC = createServer(C.st, { secure: false, trustProxy: false, dataDir: C.dir, persist, backup: bk }); await new Promise((r) => sC.listen(0, '127.0.0.1', r)); const c = mkClient(C.st, sC); assert.equal((await c.login('boss')).status, 200);
    const r = await c.req('POST', '/api/restore-all?full=1', file, true); assert.equal(r.status, 200, r.text); assert.equal(r.json.fullDb, true); assert.equal(r.json.restartRequired, true);
    assert.deepEqual(calls.map((x) => x.name), ['fulltest0001~aside', 'main']); assert.ok(calls.every((x) => x.bad === ''), 'both copies pass the integrity check');
    const S = require('node:sqlite').DatabaseSync, tf = path.join(C.dir, 'chk.db'); fs.writeFileSync(tf, captured); const d = new S(tf, { readOnly: true }); const names = d.prepare('SELECT username FROM admins ORDER BY username').all().map((x) => x.username); const accs = d.prepare('SELECT email FROM accounts').all().map((x) => x.email); const hasSess = d.prepare('SELECT count(*) AS n FROM sessions').get().n; d.close();
    assert.deepEqual(names, ['boss', 'roleedit', 'rolemufti', 'roleteach']); assert.deepEqual(accs, ['ali@example.com']); assert.equal(hasSess, 0, 'login sessions are not carried');
    assert.ok(C.st.snapPaused >= 1e6, 'saving frozen until restart'); assert.match(bk.info.error, /RESTART the app now/); sC.close(); });
  console.log(`\n${pass} passed, ${fail} failed`); sA.close(); sB.close(); process.exit(fail ? 1 : 0);
})();
