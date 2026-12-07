'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { prepare, startSnapshots, openMysql } = require('../src/persist');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
// in-memory stand-in for mysql2/promise (what the real driver returns for the same calls)
const fake = () => { const st = { rows: {}, legacy: null }; return { st, createPool: () => ({ async query(sql, a) { if (/CREATE TABLE/.test(sql)) return [[]]; if (/FROM markaz_snapshots/.test(sql)) { const r = st.rows[a[0]]; return [r ? [{ saved_at: r.at, bytes: r.bytes }] : []]; } if (/FROM markaz_snapshot WHERE/.test(sql)) return [st.legacy ? [{ saved_at: st.legacy.at, bytes: st.legacy.bytes }] : []]; throw new Error('?'); }, async execute(sql, [k, at, bytes]) { st.rows[k] = { at, bytes: Buffer.from(bytes) }; return [{}]; }, async getConnection() { return { release() {} }; }, async end() {} }) }; };
const env = { DB_HOST: 'h', DB_PORT: '3306', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'd' };
(async () => {
  const key = crypto.randomBytes(32).toString('hex'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')); const d = fake();
  await t('without DB_* variables backup is off and nothing breaks', async () => { const r = await prepare(dir, {}, d); assert.equal(r.persist, null); assert.match(r.note, /OFF/); });
  await t('missing mysql2 package is reported, not fatal', async () => { const r = await openMysql(env); assert.equal(r.enabled, false); assert.match(r.reason, /mysql2/); });
  await t('wipe + redeploy: admin, draft and published version come back from MySQL', async () => {
    let r = await prepare(dir, env, d); assert.ok(r.persist); assert.match(r.note, /No saved copy/);
    let store = Store(path.join(dir, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); store.createAdmin('boss', 'Str0ng-Passw0rd!', 'owner');
    store.putSection('daily_message', { ur: 'پیغام', en: 'msg' }, 'boss'); store.putSection('murshid', { bio: { ur: 'سوانح', en: 'bio' } }, 'boss'); store.publish('boss', 'v1');
    const s = startSnapshots(store, r.persist, dir, { every: 1e9 }); await s.now(); s.stop(); assert.ok(s.info.savedAt > 0 && s.info.bytes > 1000 && s.info.error === ''); assert.equal(Object.keys(d.st.rows).length, 1); assert.ok(Object.values(d.st.rows)[0].bytes.length > 1000);
    store.close(); for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true }); // the host wipes the folder
    r = await prepare(dir, env, d); assert.match(r.note, /restored/);
    store = Store(path.join(dir, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' });
    assert.equal(store.adminCount(), 1); assert.equal(store.getDraft().murshid.bio.en, 'bio'); assert.equal(store.getDraft().daily_message.en, 'msg'); assert.ok(store.status().published); store.close();
  });
  await t('an existing local database is never overwritten by the copy', async () => { const r = await prepare(dir, env, d); assert.doesNotMatch(r.note, /restored/); });
  await t('preview and live (different PUBLIC_URL) keep separate copies in one database', async () => {
    const a = await prepare(fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')), { ...env, PUBLIC_URL: 'https://live.example' }, d), b = await prepare(fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')), { ...env, PUBLIC_URL: 'https://preview.example' }, d);
    assert.notEqual(a.persist.key, b.persist.key); await a.persist.save(Buffer.from('LIVE')); await b.persist.save(Buffer.from('PREVIEW'));
    assert.equal((await a.persist.load()).bytes.toString(), 'LIVE'); assert.equal((await b.persist.load()).bytes.toString(), 'PREVIEW'); });
  await t('a copy made by the first version (legacy table) is still found once', async () => { const d2 = fake(); d2.st.legacy = { at: 5, bytes: Buffer.from('OLD') }; const p = await openMysql({ ...env, PUBLIC_URL: 'https://n.example' }, d2); assert.equal((await p.load()).bytes.toString(), 'OLD'); });
  await t('encrypted connection is tried first; falls back when the server has no TLS; reports the failure otherwise', async () => {
    const mk = (okIf) => ({ createPool: (c) => ({ async query() { if (!okIf(c.ssl)) throw Object.assign(new Error('x'), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' }); return [[]]; }, async getConnection() { return { release() {} }; }, async end() {} }) });
    let p = await openMysql(env, mk((ssl) => !!ssl)); assert.equal(p.enabled, true); assert.equal(p.mode, 'TLS');
    p = await openMysql(env, mk((ssl) => !ssl || ssl.rejectUnauthorized === false)); assert.equal(p.mode, 'TLS (certificate not verified)');
    p = await openMysql(env, mk((ssl) => !ssl)); assert.equal(p.mode, 'plain');
    p = await openMysql(env, mk(() => false)); assert.equal(p.enabled, false); assert.match(p.reason, /PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED/); });
  await t('unreadable MySQL copy disables backup instead of silently starting empty', async () => { const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')); const bad = { createPool: () => ({ async query(sql) { if (/CREATE/.test(sql)) return [[]]; throw Object.assign(new Error('x'), { code: 'ECONNRESET' }); }, async getConnection() { return { release() {} }; }, async end() {} }) }; const r = await prepare(dir2, env, bad); assert.equal(r.persist, null); assert.ok(r.failed); });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
