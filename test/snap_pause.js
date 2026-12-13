'use strict';
// While a restore runs, no MySQL database copy is made (each copy of a growing database was heavy); one copy is made right after.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../src/db'), { startSnapshots } = require('../src/persist');
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://admin.test' }); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfsp')); let saves = 0;
  const persist = { async peek() { return 0; }, async saveFile(f) { saves++; assert.ok(fs.statSync(f).size > 0); return Date.now(); }, async save() { saves++; return Date.now(); } };
  const s = startSnapshots(store, persist, dir, { every: 40, log: () => {}, synced: 0 }); await new Promise((r) => setTimeout(r, 200)); const base = saves;
  store.snapPaused = 1; store.audit('t', 'x', 'change while restoring', 'l'); await new Promise((r) => setTimeout(r, 300)); assert.equal(saves, base, 'no copy while paused');
  store.snapPaused = 0; await new Promise((r) => setTimeout(r, 300)); assert.ok(saves > base, 'a copy is made after the restore'); clearInterval(s.timer);
  console.log('1 group passed, 0 failed'); process.exit(0);
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
