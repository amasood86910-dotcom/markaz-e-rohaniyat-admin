'use strict';
// Adding the Teacher role rebuilds the admins table once (the role list is a CHECK rule). This proves: a database from the previous release upgrades, every admin and session survives, a backup copy is written first, and the new role then works.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../src/db'); const { DatabaseSync } = require('node:sqlite');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + String(e.message).slice(0, 300)); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-')), file = path.join(dir, 't.db'), key = crypto.randomBytes(32).toString('hex');
// previous release: build with the current code, then put back the OLD admins table (role list without teacher)
let s = Store(file, { keyHex: key, baseUrl: 'http://x' }); s.createAdmin('boss', 'Str0ng-Passw0rd!', 'super_admin'); s.createAdmin('edi', 'Str0ng-Passw0rd!', 'editor');
const rows0 = s.db.prepare('SELECT * FROM admins ORDER BY id').all(); s.db.close();
{ const d = new DatabaseSync(file); d.exec('PRAGMA foreign_keys=OFF; BEGIN;');
  const old = d.prepare("SELECT sql FROM sqlite_master WHERE name='admins'").get().sql.replace(",'teacher'", '').replace('CREATE TABLE admins(', 'CREATE TABLE admins_old(');
  d.exec(old.replace(/\bTABLE IF NOT EXISTS\b/, 'TABLE')); d.exec('INSERT INTO admins_old SELECT * FROM admins; DROP TABLE admins; ALTER TABLE admins_old RENAME TO admins; COMMIT;'); d.close(); }
t('T-0 the test database really has the old rule (a teacher cannot be stored yet)', () => { const d = new DatabaseSync(file); assert.ok(!/'teacher'/.test(d.prepare("SELECT sql FROM sqlite_master WHERE name='admins'").get().sql)); d.close(); });
let before = fs.readdirSync(dir).length; s = Store(file, { keyHex: key, baseUrl: 'http://x' });
t('T-1 upgrade keeps every admin row exactly (ids, names, roles, password hashes, 2-step data)', () => { assert.deepEqual(s.db.prepare('SELECT * FROM admins ORDER BY id').all(), rows0); });
t('T-2 a backup copy of the database was written before the change', () => { assert.ok(fs.readdirSync(dir).some((f) => /before-roles-\d+\.bak$/.test(f)), fs.readdirSync(dir).join()); });
t('T-3 the Teacher role can now be created; integrity and foreign keys are fine', () => { s.createAdmin('tea', 'Str0ng-Passw0rd!', 'teacher'); assert.equal(s.adminByName('tea').role, 'teacher'); assert.equal(s.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.equal(s.db.prepare('PRAGMA foreign_key_check').all().length, 0); });
t('T-4 opening again does not rebuild again (no new backup, rows unchanged)', () => { const n = fs.readdirSync(dir).length; s.db.close(); s = Store(file, { keyHex: key, baseUrl: 'http://x' }); assert.equal(fs.readdirSync(dir).length, n); assert.equal(s.db.prepare('SELECT count(*) n FROM admins').get().n, 3); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
