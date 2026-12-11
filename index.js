'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('./src/db'), { createServer } = require('./src/server'), { prepare, startSnapshots } = require('./src/persist');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
(async () => {
const prep = await prepare(DATA); console.log(prep.note);
let key; try { key = await require('./src/keystore').resolveKey({ dataDir: DATA, dbFile: path.join(DATA, 'markaz.db'), persist: prep.persist }); } catch (e) { console.error('STOPPED: ' + e.message); process.exit(1); }
const baseUrl = process.env.PUBLIC_URL || '';
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl });
try { const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed', 'content.json'), 'utf8')); if (store.seedIfEmpty(seed)) { store.audit('system', 'seed', 'initial draft imported from seed/content.json', 'local'); console.log('First run: draft filled from seed/content.json (not published yet).'); } } catch (e) { console.error('Seed skipped:', e.message); }
const insecure = process.env.ALLOW_INSECURE_HTTP === '1'; // local testing only
const backup = { enabled: !!prep.persist, info: { savedAt: 0, bytes: 0, error: '' }, now: async () => {} };
const files = await require('./src/files').open({ mysql: prep.persist, dir: path.join(DATA, 'files'), appKey: prep.persist ? prep.persist.key : 'local' });
console.log('Audio/video storage: ' + (files.kind === 'mysql' ? 'MySQL (survives publish)' : 'server disk ONLY (wiped on publish; enable MySQL)'));
const server = createServer(store, { trustProxy: process.env.TRUST_PROXY !== '0', secure: !insecure, backup, files, maxUploadMb: process.env.MAX_UPLOAD_MB, maxTotalMb: process.env.MAX_FILES_MB });
server.headersTimeout = 15000; server.requestTimeout = 0; // no time limit: very large audio/video uploads may take long
const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Markaz admin listening on ${port}${insecure ? ' (INSECURE LOCAL MODE)' : ''}; admins: ${store.adminCount()}`));
// First admin without a terminal: set ADMIN_USERNAME + ADMIN_PASSWORD once, start, then DELETE both variables.
if (!store.adminCount() && process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  try { store.createAdmin(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD, 'owner'); store.audit('system', 'user.create', `${process.env.ADMIN_USERNAME} (owner, from environment)`, 'local'); console.log('Owner created from environment. Now remove ADMIN_USERNAME and ADMIN_PASSWORD.'); }
  catch (e) { console.error('Could not create owner:', e.message); }
}
if (!store.adminCount()) console.log('No admin yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (or run node scripts/create-admin.js).');
if (!baseUrl) console.log('Warning: PUBLIC_URL is not set (needed for gallery image links), e.g. https://admin.markazerohaniyat.com');
if (prep.persist) { const snaps = startSnapshots(store, prep.persist, DATA, { every: 5000, synced: prep.synced }); backup.info = snaps.info; backup.now = snaps.now; snaps.now();
  const bye = async () => { try { await snaps.now(); } catch {} process.exit(0); }; process.on('SIGTERM', bye); process.on('SIGINT', bye); }
})().catch((e) => { console.error('Startup failed:', e); process.exit(1); });
