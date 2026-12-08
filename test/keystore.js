'use strict';
// Regression for RCA-05: after a server reset (disk wiped, database restored from MySQL) admins must still be able to log in.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../src/db'), { resolveKey } = require('../src/keystore');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + String(e.message).slice(0, 300)); } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ks-')); const fake = () => { let kv = null; return { get kv() { return kv; }, loadKey: async () => kv, saveKey: async (h) => { if (!kv) kv = h; } }; };
const quiet = () => {};
(async () => {
  const dir = tmp(), db = path.join(dir, 'markaz.db'), mysql = fake(), PW = 'Str0ng-Passw0rd!';
  let key = await resolveKey({ env: {}, dataDir: dir, dbFile: db, persist: mysql, log: quiet });
  await t('K-1 first start: key is created, saved in the data folder AND in MySQL', () => { assert.match(key, /^[0-9a-f]{64}$/); assert.equal(fs.readFileSync(path.join(dir, '.key'), 'utf8'), key); assert.equal(mysql.kv, key); });
  let s = Store(db, { keyHex: key, baseUrl: 'http://x' }); s.createAdmin('boss', PW, 'super_admin'); const secret = s.totpSecret(s.adminByName('boss')); s.db.close();
  await t('K-2 RESET: .key file lost, database kept -> the same key comes back from MySQL, 2-step secret still readable', async () => {
    fs.rmSync(path.join(dir, '.key')); const k2 = await resolveKey({ env: {}, dataDir: dir, dbFile: db, persist: mysql, log: quiet }); assert.equal(k2, key);
    const s2 = Store(db, { keyHex: k2, baseUrl: 'http://x' }); assert.equal(s2.totpSecret(s2.adminByName('boss')), secret); s2.db.close(); });
  await t('K-3 a WRONG key in the file is ignored when another source decrypts (no new random key is made)', async () => {
    fs.writeFileSync(path.join(dir, '.key'), crypto.randomBytes(32).toString('hex')); const k3 = await resolveKey({ env: {}, dataDir: dir, dbFile: db, persist: mysql, log: quiet }); assert.equal(k3, key); });
  await t('K-4 the key stored in MySQL is never overwritten by a different key', async () => { await mysql.saveKey(crypto.randomBytes(32).toString('hex')); assert.equal(mysql.kv, key); });
  await t('K-5 no source can decrypt: startup REFUSES with a clear message instead of making a new key (nothing is changed)', async () => {
    const d2 = tmp(), m2 = fake(); await m2.saveKey(crypto.randomBytes(32).toString('hex'));
    await assert.rejects(resolveKey({ env: {}, dataDir: d2, dbFile: db, persist: m2, log: quiet }), /None of the stored keys/); assert.ok(!fs.existsSync(path.join(d2, '.key'))); });
  await t('K-6 MARKAZ_KEY from the environment wins when it is the right one, and is validated', async () => {
    assert.equal(await resolveKey({ env: { MARKAZ_KEY: key }, dataDir: tmp(), dbFile: db, persist: null, log: quiet }), key);
    await assert.rejects(resolveKey({ env: { MARKAZ_KEY: 'abc' }, dataDir: tmp(), dbFile: db, persist: null, log: quiet }), /64 hex/); });
  await t('K-7 works without MySQL (local run): key file only', async () => { const d = tmp(); const k = await resolveKey({ env: {}, dataDir: d, dbFile: path.join(d, 'x.db'), persist: null, log: quiet }); assert.equal(fs.readFileSync(path.join(d, '.key'), 'utf8'), k); });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
