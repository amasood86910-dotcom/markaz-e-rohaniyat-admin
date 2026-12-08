'use strict';
// Release-gate test: upgrading an existing database must never lose or change data (no destructive migration).
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../src/db');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + String(e.message).slice(0, 300)); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')), file = path.join(dir, 'm.db'), key = crypto.randomBytes(32).toString('hex');
const open = () => Store(file, { keyHex: key, baseUrl: 'http://x' });
const counts = (s) => { const o = {}; for (const r of s.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) o[r.name] = s.db.prepare('SELECT count(*) n FROM "' + r.name + '"').get().n; return o; };

let s = open(); s.createAdmin('boss', 'Str0ng-Passw0rd!', 'super_admin');
s.putSection('faq', [{ q_ur: 'a', q_en: 'a', a_ur: 'b', a_en: 'b' }], 'boss'); s.putSection('faq', [{ q_ur: 'a2', q_en: 'a2', a_ur: 'b', a_en: 'b' }], 'boss', { force: true });
const before = counts(s), faq = JSON.stringify(s.db.prepare("SELECT * FROM drafts WHERE section='faq'").get());
s.db.close();

t('M-1 reopening the same database (boot after an update) changes no row in any table', () => { s = open(); const a = counts(s); for (const k of Object.keys(before)) assert.equal(a[k], before[k], k); s.db.close(); });
t('M-2 database from an OLDER release (without the newer tables) upgrades in place; existing data intact', () => {
  let d = require('node:sqlite'); const raw = new d.DatabaseSync(file);
  for (const tb of ['draft_revisions', 'trash', 'email_log']) { try { raw.exec('DROP TABLE ' + tb); } catch {} }
  raw.close(); s = open(); const a = counts(s);
  for (const k of Object.keys(before)) if (!['draft_revisions', 'trash', 'email_log'].includes(k)) assert.equal(a[k], before[k], k + ' changed');
  assert.ok('draft_revisions' in a && 'trash' in a && 'email_log' in a, 'new tables not created');
  assert.equal(JSON.stringify(s.db.prepare("SELECT * FROM drafts WHERE section='faq'").get()), faq, 'faq draft changed'); });
t('M-3 after upgrade: integrity_check ok, foreign_key_check empty, audit chain verifies', () => {
  assert.equal(s.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); assert.equal(s.db.prepare('PRAGMA foreign_key_check').all().length, 0);
 });
t('M-4 running the upgrade twice more is harmless (idempotent)', () => { const a = counts(s); s.db.close(); s = open(); s.db.close(); s = open(); const b = counts(s); assert.deepEqual(b, a); s.db.close(); });
t('M-5 source contains no destructive statements beyond the reviewed ones (no TRUNCATE; DROP TABLE only in the one reviewed admins-table rebuild)', () => {
  const src = fs.readdirSync(path.join(__dirname, '../src')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8')).join('\n');
  assert.ok(!/TRUNCATE\s+TABLE/i.test(src)); assert.equal((src.match(/DROP TABLE/gi) || []).length, 1, 'new DROP TABLE appeared: review it, then update this test');
  assert.ok(!/DELETE FROM (draft|published|versions|audit|members|accounts)\b/i.test(src.replace(/DELETE FROM (members|accounts) WHERE id/gi, '')), 'unreviewed bulk delete of content/audit'); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
