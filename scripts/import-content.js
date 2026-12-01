'use strict';
// Usage: node scripts/import-content.js path/to/content.json    -> loads every section into the DRAFT (nothing is published).
const fs = require('node:fs'), path = require('node:path');
const { Store } = require('../src/db');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const f = process.argv[2]; if (!f) { console.error('Usage: node scripts/import-content.js content.json'); process.exit(1); }
let key = process.env.MARKAZ_KEY || fs.readFileSync(path.join(DATA, '.key'), 'utf8').trim();
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl: process.env.PUBLIC_URL || '' });
try { store.importAll(JSON.parse(fs.readFileSync(f, 'utf8')), 'import'); store.audit('cli', 'import', path.basename(f), 'local'); console.log('Imported into the draft. Review it in the panel, then publish.'); } catch (e) { console.error('Import failed (nothing changed):', e.message); process.exit(1); }
