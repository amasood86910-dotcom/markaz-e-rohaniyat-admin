'use strict';
// Usage: node scripts/import-duas.js  (adds src/duas_pack.json to the draft "duas" section of the local database; duplicates skipped)
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'); const { Store } = require('../src/db'); const DI = require('../src/duas_import');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data'); fs.mkdirSync(DATA, { recursive: true });
let key = process.env.MARKAZ_KEY; if (!key) { const f = path.join(DATA, '.key'); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); key = fs.readFileSync(f, 'utf8').trim(); }
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl: process.env.PUBLIC_URL || '' });
const m = DI.merge(store.getDraft().duas || []); store.putSection('duas', m.items, 'import-cli'); store.audit('import-cli', 'duas.import', `added ${m.added}, duplicates skipped ${m.skipped}, total ${m.items.length}`, 'local');
console.log(`added ${m.added}, duplicates skipped ${m.skipped}, total in draft ${m.items.length}`);
