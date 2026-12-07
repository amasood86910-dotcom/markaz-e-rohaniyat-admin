'use strict';
// Usage: node scripts/import-fatawa.js   (imports src/fatawa_pack.json into the draft "fatawa" section of the local database; duplicates are skipped)
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('../src/db'); const FI = require('../src/fatawa_import');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data'); fs.mkdirSync(DATA, { recursive: true });
let key = process.env.MARKAZ_KEY; if (!key) { const f = path.join(DATA, '.key'); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); key = fs.readFileSync(f, 'utf8').trim(); }
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl: process.env.PUBLIC_URL || '' });
const d = store.getDraft(); const m = FI.merge(d.fatawa || []); const g = d.fatawa_groups || []; const ids = new Set(g.map((x) => x.id));
store.putSection('fatawa', m.items, 'import-cli'); store.putSection('fatawa_groups', g.concat(m.groups.filter((x) => !ids.has(x.id))), 'import-cli'); store.audit('import-cli', 'fatawa.import', `added ${m.added}, updated ${m.updated}, duplicates skipped ${m.skipped - m.updated}, total ${m.items.length}`, 'local');
console.log(`added ${m.added}, updated ${m.updated}, duplicates skipped ${m.skipped - m.updated}, total in draft ${m.items.length}`);
