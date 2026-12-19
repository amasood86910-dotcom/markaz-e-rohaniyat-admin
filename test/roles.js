'use strict';
// Roles: permission matrix through the real server + one-time migration of an OLD database (owner/publisher/editor).
const assert = require('node:assert'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite'); const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil'), RL = require('../src/roles');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const PW = 'Str0ng-Passw0rd!'; const key = crypto.randomBytes(32).toString('hex');
(async () => {
  // ---- migration of a database made by the previous version ----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roles-')), file = path.join(dir, 'old.db');
  { const d = new DatabaseSync(file); d.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE admins(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL COLLATE NOCASE, pw_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('owner','publisher','editor')), totp_enc TEXT, totp_ok INTEGER NOT NULL DEFAULT 0, totp_last INTEGER NOT NULL DEFAULT 0, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, pw_changed_at INTEGER NOT NULL);
CREATE TABLE sessions(id_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, csrf TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL, ip TEXT, ua TEXT);
INSERT INTO admins(username,pw_hash,role,totp_enc,totp_ok,created_at,pw_changed_at) VALUES('olduser','hashA','owner','encA',1,1,1),('pubuser','hashB','publisher','encB',1,2,2),('eduser','hashC','editor','encC',0,3,3);
INSERT INTO sessions VALUES('s1',1,'c',1,1,9999999999999,'ip','ua');`); d.close(); }
  await t('old database is migrated: roles mapped, ids/passwords/sessions kept, backup file written, no broken references', () => {
    const s = Store(file, { keyHex: key, baseUrl: 'http://x' }); const r = s.db.prepare('SELECT id,username,pw_hash,role,totp_ok FROM admins ORDER BY id').all();
    assert.deepStrictEqual(r.map((x) => [x.id, x.username, x.pw_hash, x.role, x.totp_ok]), [[1, 'olduser', 'hashA', 'super_admin', 1], [2, 'pubuser', 'hashB', 'content_manager', 1], [3, 'eduser', 'hashC', 'editor', 0]]);
    assert.strictEqual(s.db.prepare('SELECT count(*) c FROM sessions').get().c, 1); assert.strictEqual(s.db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert(fs.readdirSync(dir).some((f) => /before-roles/.test(f)), 'backup missing'); s.db.close(); });
  await t('migration is safe to run twice (no change, no second backup)', () => { const baks = () => fs.readdirSync(dir).filter((f) => /before-roles/.test(f)).length, n = baks(); const s = Store(file, { keyHex: key, baseUrl: 'http://x' }); assert.strictEqual(s.db.prepare("SELECT count(*) c FROM admins WHERE role='super_admin'").get().c, 1); assert.strictEqual(baks(), n); s.db.close(); });
  await t('old role names still work when creating users; invalid role refused', () => { const s = Store(':memory:', { keyHex: key, baseUrl: 'http://x' }); s.createAdmin('abc1', PW, 'owner'); assert.strictEqual(s.adminByName('abc1').role, 'super_admin'); assert.throws(() => s.createAdmin('abc2', PW, 'god'), /Invalid role/); });
  // ---- permission matrix through the server ----
  const store = Store(':memory:', { keyHex: key, baseUrl: 'http://127.0.0.1' }); const names = Object.keys(RL.ROLES); names.forEach((r) => store.createAdmin('u_' + r, PW, r));
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const login = async (u) => { let r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ username: u, password: PW }) }); const l = await r.json(); const code = K.hotp(K.b32dec(store.totpSecret(store.adminByName(u))), Math.floor(Date.now() / 30000)); r = await fetch(base + '/api/login/totp', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ pending: l.pending, code }) }); const j = await r.json(); return { cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), csrf: j.csrf, me: j.user }; };
  const call = (s, m, u, body) => fetch(base + u, { method: m, headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, origin: base, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.status);
  const S = {}; for (const r of names) S[r] = await login('u_' + r);
  const probes = [
    ['read drafts', 'GET', '/api/draft', undefined, ['super_admin', 'admin', 'content_manager', 'editor', 'reviewer', 'support', 'islamic_reviewer', 'mufti', 'notification_manager', 'donation_manager', 'read_only', 'appointment_manager', 'event_manager', 'media_manager', 'teacher']],
    ['dashboard', 'GET', '/api/dashboard', undefined, ['super_admin', 'admin', 'content_manager', 'editor', 'reviewer', 'support', 'islamic_reviewer', 'mufti', 'notification_manager', 'donation_manager', 'read_only', 'appointment_manager', 'event_manager', 'media_manager', 'teacher']],
    ['edit a draft section', 'PUT', '/api/draft/faq', { value: [] }, ['super_admin', 'admin', 'content_manager', 'editor', 'mufti']],
    ['change Premium switches', 'PUT', '/api/draft/protect', { value: {} }, ['super_admin', 'admin']],
    ['publish', 'POST', '/api/publish', { note: 'x' }, ['super_admin', 'admin', 'content_manager']],
    ['list app accounts', 'GET', '/api/accounts', undefined, ['super_admin', 'admin', 'support']],
    ['list premium codes', 'GET', '/api/members', undefined, ['super_admin', 'admin', 'support']],
    ['audit log', 'GET', '/api/audit', undefined, ['super_admin', 'admin']],
    ['list admin users', 'GET', '/api/users', undefined, ['super_admin']],
    ['create admin user', 'POST', '/api/users', { username: 'zz_new', password: 'short', role: 'editor' }, ['super_admin']],
    ['send test email', 'POST', '/api/accounts/test-mail', { to: 'a@b.c' }, ['super_admin']],
    ['AI/bulk text extraction (edit)', 'POST', '/api/ai/extract', undefined, ['super_admin', 'admin', 'content_manager', 'editor', 'mufti']],
  ];
  for (const [label, m, u, body, allowed] of probes) await t(`${label}: allowed only for ${allowed.join(', ')}`, async () => {
    for (const r of names) { const st = await call(S[r], m, u, body); const ok = allowed.includes(r); if (ok) assert.notStrictEqual(st, 403, `${r} must be allowed (got ${st})`); else assert.strictEqual(st, 403, `${r} must be denied (got ${st})`); } });
  await t('logged-out and bad-CSRF requests are still refused', async () => { assert.strictEqual((await fetch(base + '/api/draft')).status, 401); const s = S.editor; assert.strictEqual((await fetch(base + '/api/draft/faq', { method: 'PUT', headers: { cookie: s.cookie, 'x-csrf-token': 'bad', origin: base, 'content-type': 'application/json' }, body: '{"value":[]}' })).status, 403); });
  await t('/api/me lists the permissions of the role; /api/roles describes all 15 roles', async () => { assert.deepStrictEqual(S.reviewer.me.perms, ['read']); const r = await (await fetch(base + '/api/roles', { headers: { cookie: S.editor.cookie } })).json(); assert.strictEqual(r.roles.length, 15); });
  await t('the last Super Admin cannot be demoted or disabled', async () => { const id = store.adminByName('u_super_admin').id; assert.strictEqual(await call(S.super_admin, 'PATCH', '/api/users/' + id, { role: 'admin' }), 409); assert.strictEqual(await call(S.super_admin, 'PATCH', '/api/users/' + id, { disabled: true }), 409); });
  await t('dashboard numbers are real (counts from the database)', async () => { const r = await (await fetch(base + '/api/dashboard', { headers: { cookie: S.reviewer.cookie } })).json(); assert.strictEqual(r.admins.c, 15); assert.strictEqual(r.health.integrity, 'ok'); assert.strictEqual(r.health.foreign_keys, true); assert(Array.isArray(r.recent_activity) && r.recent_activity.length > 0); });
  await t('"waiting to publish" is empty on a fresh database, lists only the edited section, and is empty again after publishing', async () => {
    const dash = async () => (await (await fetch(base + '/api/dashboard', { headers: { cookie: S.super_admin.cookie } })).json()).content.pending;
    assert.deepStrictEqual(await dash(), []);
    assert.strictEqual(await call(S.super_admin, 'PUT', '/api/draft/faq', { value: [{ q_ur: 'سوال', q_en: 'Q', a_ur: 'جواب', a_en: 'A' }] }), 200); assert.deepStrictEqual(await dash(), ['faq']);
    assert.strictEqual(await call(S.super_admin, 'POST', '/api/publish', { note: 't' }), 200); assert.deepStrictEqual(await dash(), []); });
  srv.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
