'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { prepare, startSnapshots, openMysql } = require('../src/persist');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
// in-memory stand-in for mysql2/promise (what the real driver returns for the same calls)
const fake = () => { const st = { rows: {}, legacy: null }; return { st, createPool: () => ({ async query(sql, a) { if (/CREATE TABLE/.test(sql)) return [[]]; if (/FROM markaz_snapshots WHERE k LIKE/.test(sql)) { const pre = String(a[0]).slice(0, -1); return [Object.keys(st.rows).filter((k) => k.startsWith(pre)).map((k) => ({ k }))]; } if (/FROM markaz_snapshots/.test(sql)) { const r = st.rows[a[0]]; return [r ? [{ saved_at: r.at, bytes: r.bytes }] : []]; } if (/FROM markaz_snapshot WHERE/.test(sql)) return [st.legacy ? [{ saved_at: st.legacy.at, bytes: st.legacy.bytes }] : []]; throw new Error('?'); }, async execute(sql, a) { if (/^DELETE FROM markaz_snapshots WHERE k LIKE/.test(sql)) { const pre = String(a[0]).slice(0, -1); for (const k of Object.keys(st.rows)) if (k.startsWith(pre) && !k.includes('#') && st.rows[k].at < a[1]) delete st.rows[k]; return [{}]; } if (/^DELETE FROM markaz_snapshots/.test(sql)) { delete st.rows[a[0]]; return [{}]; } if (st.max && a.some((x) => Buffer.isBuffer(x) && x.length > st.max)) throw Object.assign(new Error('Got a packet bigger than max_allowed_packet'), { code: 'ER_NET_PACKET_TOO_LARGE' }); if (/SELECT \?, saved_at, bytes FROM/.test(sql)) { const [nk, ck, before] = a; const r = st.rows[ck]; if (r && (before === undefined || r.at < before)) st.rows[nk] = { at: r.at, bytes: Buffer.from(r.bytes) }; return [{}]; } const [k, at, bytes] = a; st.rows[k] = { at, bytes: Buffer.from(bytes) }; return [{}]; }, async getConnection() { return { release() {} }; }, async end() {} }) }; };
const env = { DB_HOST: 'h', DB_PORT: '3306', DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'd' };
(async () => {
  const key = crypto.randomBytes(32).toString('hex'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')); const d = fake();
  await t('without DB_* variables backup is off and nothing breaks', async () => { const r = await prepare(dir, {}, d); assert.equal(r.persist, null); assert.match(r.note, /OFF/); });
  await t('missing mysql2 package is reported, not fatal', async () => {
    // Make the package look absent whether or not it is installed (CI runs npm install, so it IS installed there).
    const Module = require('module'); const load = Module._load;
    Module._load = function (request, ...rest) { if (request === 'mysql2/promise') { const e = new Error("Cannot find module 'mysql2/promise'"); e.code = 'MODULE_NOT_FOUND'; throw e; } return load.call(this, request, ...rest); };
    try { const r = await openMysql(env); assert.equal(r.enabled, false); assert.match(r.reason, /mysql2/); } finally { Module._load = load; }
  });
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
  // ---- the "published app restart wiped my changes" family: two running copies sharing one MySQL backup, stale disks ----
  const mkdb = (dd, name, val) => { const st = Store(path.join(dd, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); st.createAdmin('boss', 'Str0ng-Passw0rd!', 'owner'); st.putSection('daily_message', { ur: val, en: val }, 'boss'); return st; };
  const dm = (dd) => { const st = Store(path.join(dd, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); const v = st.getDraft().daily_message.en; st.close(); return v; };
  await t('stale copy cannot overwrite newer data: app B (older disk) is refused when app A saved after it', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-')), dB = fs.mkdtempSync(path.join(os.tmpdir(), 'mzB-'));
    let a = await prepare(dA, e, d1); const sa = mkdb(dA, 'a', 'V1'); let sn = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: a.synced, log() {} }); await sn.now(); // A saved V1
    let b = await prepare(dB, e, d1); assert.match(b.note, /restored/); const sb = Store(path.join(dB, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); // B starts from V1
    const snB = startSnapshots(sb, b.persist, dB, { every: 1e9, synced: b.synced, log() {} });
    sa.putSection('daily_message', { ur: 'V2', en: 'V2' }, 'boss'); await sn.now(); assert.equal(sn.info.error, ''); // A saves V2 (newer)
    sb.putSection('daily_message', { ur: 'STALE', en: 'STALE' }, 'boss'); await snB.now(); // B tries to save its own stale state
    assert.equal(snB.info.conflict, true); assert.match(snB.info.error, /NOT SAVED/);
    const left = await b.persist.load(); const chk = fs.mkdtempSync(path.join(os.tmpdir(), 'mzC-')); fs.writeFileSync(path.join(chk, 'markaz.db'), left.bytes); assert.equal(dm(chk), 'V2', 'the backup still holds A\'s V2'); sa.close(); sb.close(); });
  await t('restart of an app with an OLDER disk loads the newer MySQL copy and keeps the old file aside', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same2.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-')), dB = fs.mkdtempSync(path.join(os.tmpdir(), 'mzB-'));
    let a = await prepare(dA, e, d1); const sa = mkdb(dA, 'a', 'V1'); const sn = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: a.synced, log() {} }); await sn.now();
    const b = await prepare(dB, e, d1); const sb = Store(path.join(dB, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); sb.close(); // B = V1 disk
    await new Promise((r) => setTimeout(r, 15)); sa.putSection('daily_message', { ur: 'V2', en: 'V2' }, 'boss'); await sn.now(); sa.close();
    const b2 = await prepare(dB, e, d1); assert.match(b2.note, /newer than this server/); assert.match(b2.note, /before-restore/); assert.equal(dm(dB), 'V2');
    assert.ok(fs.readdirSync(dB).some((f) => /before-restore.*\.bak$/.test(f))); });
  await t('upgrade case: disk with no sync record that is NEWER than the MySQL copy is kept (not replaced)', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same3.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-'));
    const p = await openMysql(e, d1); await p.save(Buffer.from('OLD-COPY-NOT-A-DB')); d1.st.rows[p.key].at = Date.now() - 3600000; // an hour-old copy
    const s0 = mkdb(dA, 'a', 'LOCAL-NEW'); s0.close(); const r = await prepare(dA, e, d1); assert.doesNotMatch(r.note, /restored/); assert.equal(dm(dA), 'LOCAL-NEW');
    const s1 = Store(path.join(dA, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); const sn = startSnapshots(s1, r.persist, dA, { every: 1e9, synced: r.synced, log() {} }); await sn.now(); assert.equal(sn.info.error, ''); assert.ok((await p.load()).bytes.length > 1000); s1.close(); });
  await t('upgrade case: disk with no sync record is kept even if older (cannot be told apart safely); SNAPSHOT_RESTORE=latest loads the MySQL copy and keeps the file aside', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same4.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-')), dB = fs.mkdtempSync(path.join(os.tmpdir(), 'mzB-'));
    const s0 = mkdb(dB, 'b', 'OLD-DISK'); s0.close();
    const a = await prepare(dA, e, d1); const sa = mkdb(dA, 'a', 'NEWER-COPY'); const sn = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: a.synced, log() {} }); await sn.now(); sa.close();
    let r = await prepare(dB, e, d1); assert.match(r.note, /Kept this server's own database/); assert.equal(dm(dB), 'OLD-DISK');
    fs.rmSync(path.join(dB, 'markaz.sync'), { force: true }); r = await prepare(dB, { ...e, SNAPSHOT_RESTORE: 'latest' }, d1); assert.match(r.note, /latest MySQL copy/); assert.equal(dm(dB), 'NEWER-COPY'); assert.ok(fs.readdirSync(dB).some((f) => /before-restore.*\.bak$/.test(f))); });
  await t('older restore point: after a quiet period the previous copy is kept as "~prev" and SNAPSHOT_RESTORE=prev loads it', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same5.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-')), dB = fs.mkdtempSync(path.join(os.tmpdir(), 'mzB-'));
    const a = await prepare(dA, e, d1); const sa = mkdb(dA, 'a', 'GOOD'); const sn = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: a.synced, log() {} }); await sn.now();
    d1.st.rows[a.persist.key].at = Date.now() - 1800000; /* the GOOD copy is now 30 min old */ sn.info.savedAt = 0; await (async () => { /* pretend same process: refresh what it believes */ })();
    const sync = JSON.parse(fs.readFileSync(path.join(dA, 'markaz.sync'), 'utf8')); sync.savedAt = d1.st.rows[a.persist.key].at; fs.writeFileSync(path.join(dA, 'markaz.sync'), JSON.stringify(sync));
    const sn2 = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: sync.savedAt, log() {} }); sa.putSection('daily_message', { ur: 'BAD', en: 'BAD' }, 'boss'); await sn2.now(); assert.equal(sn2.info.error, ''); sa.close();
    assert.ok(d1.st.rows[a.persist.key + '~prev'], 'previous copy kept');
    const r = await prepare(dB, { ...e, SNAPSHOT_RESTORE: 'prev' }, d1); assert.match(r.note, /OLDER restore point/); assert.equal(dm(dB), 'GOOD'); });
  await t('a damaged database copy is never uploaded: valid copy passes, truncated / garbage / missing-table copies are refused', async () => {
    const { verifySnapshot } = require('../src/persist'); const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'mzV-')), f = path.join(dd, 'a.db'); const st = mkdb(dd, 'a', 'OK'); st.db.exec(`VACUUM INTO '${path.join(dd, 'copy.db')}'`); st.close();
    assert.equal(verifySnapshot(path.join(dd, 'copy.db')), ''); const good = fs.readFileSync(path.join(dd, 'copy.db'));
    fs.writeFileSync(f, good.subarray(0, Math.floor(good.length / 2))); assert.notEqual(verifySnapshot(f), ''); fs.writeFileSync(f, crypto.randomBytes(5000)); assert.notEqual(verifySnapshot(f), '');
    const { DatabaseSync } = require('node:sqlite'); const x = new DatabaseSync(f.replace('a.db', 'b.db')); x.exec('CREATE TABLE junk(a)'); x.close(); assert.match(verifySnapshot(f.replace('a.db', 'b.db')), /table missing/); assert.notEqual(verifySnapshot(path.join(dd, 'nope.db')), ''); });
  await t('snapshot saver: a copy that fails its check leaves the existing MySQL backup untouched', async () => {
    const d1 = fake(), e = { ...env, PUBLIC_URL: 'https://same6.example' }, dA = fs.mkdtempSync(path.join(os.tmpdir(), 'mzA-')); const a = await prepare(dA, e, d1); const sa = mkdb(dA, 'a', 'GOODCOPY'); const sn = startSnapshots(sa, a.persist, dA, { every: 1e9, synced: a.synced, log() {} }); await sn.now(); assert.equal(sn.info.error, ''); const goodLen = d1.st.rows[a.persist.key].bytes.length;
    const real = sa.db.exec.bind(sa.db); const fakeStore = { db: { prepare: (q) => sa.db.prepare(q), exec: (q) => { if (/VACUUM INTO/.test(q)) fs.writeFileSync(path.join(dA, 'snapshot.tmp'), crypto.randomBytes(3000)); else real(q); } } }; sa.putSection('daily_message', { ur: 'x', en: 'x' }, 'boss');
    const sn2 = startSnapshots(fakeStore, a.persist, dA, { every: 1e9, synced: sn.info.savedAt, log() {} }); sn2.info.error = ''; await sn2.now(); assert.match(sn2.info.error, /failed its own check/); assert.equal(d1.st.rows[a.persist.key].bytes.length, goodLen); sa.close(); });
  await t('a database copy bigger than the MySQL packet limit is saved in pieces and restored byte-for-byte', async () => {
    const dB = fake(); dB.st.max = 4 * 1048576; const e = { ...env, PUBLIC_URL: 'https://big.example' }; const p = await openMysql(e, dB); const big = crypto.randomBytes(7 * 1048576 + 123);
    await assert.rejects(async () => { const q = await openMysql({ ...e, PUBLIC_URL: 'https://x.example' }, (() => { const d = fake(); d.st.max = 1; return d; })()); await q.save(Buffer.alloc(10)); }, /packet/);
    const at1 = await p.save(big); let got = await p.load(); assert.ok(got.bytes.equals(big)); assert.equal(got.savedAt, at1);
    const big2 = crypto.randomBytes(5 * 1048576); await new Promise((r) => setTimeout(r, 5)); await p.save(big2); got = await p.load(); assert.ok(got.bytes.equals(big2));
    const sets = new Set(Object.keys(dB.st.rows).filter((k) => k.includes('#')).map((k) => k.replace(/\.\d+$/, ''))); assert.ok(sets.size <= 2, 'old piece sets are cleaned up: ' + sets.size);
    for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5)); await p.save(crypto.randomBytes(5 * 1048576)); } const s2 = new Set(Object.keys(dB.st.rows).filter((k) => k.includes('#')).map((k) => k.replace(/\.\d+$/, ''))); assert.ok(s2.size <= 2, 'no piece sets pile up: ' + s2.size);
    const small = Buffer.from('tiny'); await p.save(small); assert.ok((await p.load()).bytes.equals(small), 'small copy stays a single row'); });
  await t('history: the first save of a new day files the last state of the day before as ~dYYYYMMDD; 14 days kept, older removed', async () => {
    const dH = fake(); const r = await prepare(fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')), { ...env, SNAPSHOT_KEY: 'hist00000001' }, dH); const p = r.persist; const k = 'hist00000001', DAY = 86400000;
    dH.st.rows[k] = { at: Date.now() - 2 * DAY, bytes: Buffer.from('OLD-DAY-STATE') }; dH.st.rows[k + '~d20200101'] = { at: Date.now() - 30 * DAY, bytes: Buffer.from('ancient') };
    await p.save(Buffer.from('TODAY-1')); const tags = Object.keys(dH.st.rows).filter((x) => x.startsWith(k + '~d')); assert.equal(tags.length, 1, 'one history row, the ancient one removed: ' + tags); assert.equal(dH.st.rows[tags[0]].bytes.toString(), 'OLD-DAY-STATE');
    await p.save(Buffer.from('TODAY-2')); assert.equal(Object.keys(dH.st.rows).filter((x) => x.startsWith(k + '~d')).length, 1, 'a second save on the same day adds nothing'); assert.equal((await p.load()).bytes.toString(), 'TODAY-2'); });
  await t('a local database displaced by a newer MySQL copy is also kept in MySQL (~aside), not only on the wiped disk', async () => {
    const dA = fake(), dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')), e2 = { ...env, SNAPSHOT_KEY: 'aside0000001' }; let r = await prepare(dir2, e2, dA);
    const s1 = Store(path.join(dir2, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); s1.createAdmin('local', 'Str0ng-Passw0rd!', 'owner'); const sn = startSnapshots(s1, r.persist, dir2, { every: 1e9 }); await sn.now(); sn.stop(); s1.close();
    await new Promise((x) => setTimeout(x, 20)); dA.st.rows['aside0000001'] = { at: Date.now() + 5000, bytes: Buffer.from('OTHER-COPY-NEWER') }; // another running copy saved later
    r = await prepare(dir2, e2, dA); assert.match(r.note, /newer/); assert.ok(dA.st.rows['aside0000001~aside'], 'displaced local file archived in MySQL'); assert.ok(dA.st.rows['aside0000001~aside'].bytes.length > 1000); });
  await t('save status: dirtyAt is set while changes are unsaved and cleared after a good save', async () => {
    const dD = fake(), dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'mz-')); const r = await prepare(dir3, { ...env, SNAPSHOT_KEY: 'dirty0000001' }, dD); const s = Store(path.join(dir3, 'markaz.db'), { keyHex: key, baseUrl: 'https://x' }); s.createAdmin('dirty1', 'Str0ng-Passw0rd!', 'owner');
    const sn = startSnapshots(s, r.persist, dir3, { every: 1e9 }); const real = r.persist.saveFile; r.persist.saveFile = async () => { throw new Error('MYSQL DOWN'); }; await sn.now(); assert.ok(sn.info.dirtyAt > 0 && /MYSQL DOWN/.test(sn.info.error)); r.persist.saveFile = real; await sn.now(); sn.stop(); assert.equal(sn.info.dirtyAt, 0); assert.equal(sn.info.error, ''); s.close(); });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
