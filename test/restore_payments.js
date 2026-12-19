'use strict';
// Stage 2: a database copy (the same VACUUM INTO the MySQL snapshot uses) restores accounts, Premium, payments and proofs exactly.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('../src/db');
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };
(async () => {
  const key = crypto.randomBytes(32).toString('hex'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp')), f1 = path.join(dir, 'a.db'), f2 = path.join(dir, 'copy.db');
  const s = Store(f1, { keyHex: key, baseUrl: 'https://admin.test' });
  const a = s.createAccount({ name: 'A', phone: '0300', email: 'a@test.pk', password: 'Str0ng-Passw0rd!' }), b = s.createAccount({ name: 'B', phone: '0301', email: 'b@test.pk', password: 'Str0ng-Passw0rd!' });
  const aid = a.id || a, bid = b.id || b;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pid = s.payAdd(aid, { plan_id: 'p1', plan_name: '1 Year', days: 365, method: 'bank', amount: 5000, currency: 'PKR', txn_id: 'TX-1', paid_on: '2026-12-01', note: '', proof: { mime: 'image/png', data: png } });
  const id1 = pid.id || pid; s.payApprove(id1, 'boss');
  s.payAdd(bid, { plan_id: 'p1', plan_name: '1 Year', days: 365, method: 'wallet', amount: 5000, currency: 'PKR', txn_id: 'TX-2', paid_on: '2026-12-02', note: '' });
  s.db.exec(`VACUUM INTO '${f2.replace(/'/g, "''")}'`); s.db.close();
  const r = Store(f2, { keyHex: key, baseUrl: 'https://admin.test' });
  await t('restored copy keeps both accounts and the Premium that approval granted', () => { assert.ok(r.accountByEmail('a@test.pk') && r.accountByEmail('b@test.pk')); assert.equal(!!r.accountPremium(r.accountByEmail('a@test.pk')), true); assert.equal(!!r.accountPremium(r.accountByEmail('b@test.pk')), false); });
  await t('payments keep their status, amounts and transaction ids; the pending one is still pending', () => { const l = r.payList({}); const rows = l.rows || l; assert.equal(rows.length, 2); const by = Object.fromEntries(rows.map((x) => [x.txn_id, x.status])); assert.deepEqual(by, { 'TX-1': 'approved', 'TX-2': 'pending' }); });
  await t('the payment screenshot comes back byte for byte', () => { const p = r.payProof(id1); assert.ok(p); assert.equal(p.mime, 'image/png'); assert.ok(Buffer.from(p.data).equals(png)); });
  await t('duplicate-protection indexes survive: the same transaction id is still refused', () => { assert.throws(() => r.payAdd(r.accountByEmail('b@test.pk').id, { plan_id: 'p1', plan_name: 'x', days: 30, method: 'wallet', amount: 1, currency: 'PKR', txn_id: 'TX-2', paid_on: '2026-12-03', note: '' }), /UNIQUE|pending/i); });
  await t('integrity and foreign keys are clean after restore', () => { assert.equal(r.db.prepare('PRAGMA quick_check').get().quick_check, 'ok'); assert.equal(r.db.prepare('PRAGMA foreign_key_check').all().length, 0); });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
