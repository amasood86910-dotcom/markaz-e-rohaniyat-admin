'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Store } = require('./src/db'), { createServer } = require('./src/server'), { prepare, startSnapshots } = require('./src/persist');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
(async () => {
let prep = await prepare(DATA);
// MySQL is configured but cannot be reached (host waking up, brief outage): do NOT start with an empty disk, that is what made photos / audio look "removed" and lost new uploads.
if (process.env.DB_HOST && !prep.persist && process.env.ALLOW_START_WITHOUT_MYSQL !== '1') {
  const tries = Number(process.env.MYSQL_RETRIES) || 8, wait = Number(process.env.MYSQL_RETRY_MS) || 8000;
  for (let i = 1; i <= tries && !prep.persist; i++) { console.log(`MySQL is not reachable yet (${prep.note}) - retry ${i}/${tries}`); await new Promise((r) => setTimeout(r, wait)); prep = await prepare(DATA); }
  if (!prep.persist) { console.error('STOPPED: MySQL is configured (DB_HOST) but cannot be reached, so the panel will not start with an empty disk (new uploads would be lost and existing media would look deleted). Last reason: ' + prep.note + ' Check DB_HOST / DB_USER / DB_PASSWORD / DB_NAME, then restart. (Set ALLOW_START_WITHOUT_MYSQL=1 only to start without MySQL on purpose.)'); process.exit(1); }
}
console.log(prep.note);
let key; try { key = await require('./src/keystore').resolveKey({ dataDir: DATA, dbFile: path.join(DATA, 'markaz.db'), persist: prep.persist }); } catch (e) { console.error('STOPPED: ' + e.message); process.exit(1); }
const baseUrl = process.env.PUBLIC_URL || '';
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl });
try { const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed', 'content.json'), 'utf8')); if (store.seedIfEmpty(seed)) { store.audit('system', 'seed', 'initial draft imported from seed/content.json', 'local'); console.log('First run: draft filled from seed/content.json (not published yet).'); } } catch (e) { console.error('Seed skipped:', e.message); }
try { const kr = await require('./src/kdkeys').create({ persist: prep.persist, dataDir: DATA, keyHex: key }); store.kp.useRing(kr); const n = store.kp.reapply(); console.log('Kids Parent Facility keyring: ' + kr.kind + (n ? '; erasure ledger re-applied to ' + n + ' account(s)' : '')); } catch (e) { console.error('Kids Parent Facility keyring could not start (feature stays unavailable):', e.message); }
const insecure = process.env.ALLOW_INSECURE_HTTP === '1'; // local testing only
const backup = { enabled: !!prep.persist, info: { savedAt: 0, bytes: 0, error: '' }, now: async () => {} };
const files = await require('./src/files').open({ mysql: prep.persist, dir: path.join(DATA, 'files'), appKey: prep.persist ? prep.persist.key : 'local' });
const rzFiles = await require('./src/files').open({ mysql: prep.persist, dir: path.join(DATA, 'rzfiles'), appKey: (prep.persist ? prep.persist.key : 'local') + '-rz' });
console.log('Audio/video storage: ' + (files.kind === 'mysql' ? 'MySQL (survives publish)' : 'server disk ONLY (wiped on publish; enable MySQL)'));
const server = createServer(store, { trustProxy: process.env.TRUST_PROXY !== '0', secure: !insecure, backup, files, rzFiles, persist: prep.persist, dataDir: DATA, maxUploadMb: process.env.MAX_UPLOAD_MB, maxTotalMb: process.env.MAX_FILES_MB });
server.headersTimeout = 15000; server.requestTimeout = 0; // no time limit: very large audio/video uploads may take long
const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Markaz admin listening on ${port}${insecure ? ' (INSECURE LOCAL MODE)' : ''}; admins: ${store.adminCount()}`));
// First admin without a terminal: set ADMIN_USERNAME + ADMIN_PASSWORD once, start, then DELETE both variables.
// Black box: a small heartbeat file (every 3 s) so that, after an unexpected restart, the Storage report can say HOW the previous run ended (host killed it / asked it to stop / crashed) and what it was doing and how much memory it used.
const HBF = require('path').join(DATA, 'heartbeat.json'); let prevRun = null;
try { const o = JSON.parse(require('fs').readFileSync(HBF, 'utf8')); if (o && o.t) prevRun = { at: o.t, clean: !!o.clean, how: o.how || (o.clean ? 'stopped normally' : 'KILLED / no goodbye (out of memory, host limit or power cut)'), rssMb: o.rssMb, buffersMb: o.buffersMb, doing: o.act || '' }; } catch {}
backup.prevRun = prevRun;
const beat = (extra) => { try { const m = process.memoryUsage(); require('fs').writeFileSync(HBF, JSON.stringify({ t: Date.now(), rssMb: Math.round(m.rss / 1048576), buffersMb: Math.round(m.arrayBuffers / 1048576), act: globalThis.__act || '', clean: false, ...extra })); } catch {} };
beat(); setInterval(beat, 3000).unref();
for (const sg of ['SIGTERM', 'SIGINT']) process.on(sg, () => { beat({ clean: true, how: 'The host asked the app to stop (' + sg + ': restart / deploy / platform limit)' }); if (process.listenerCount(sg) <= 1) setTimeout(() => process.exit(0), 50); });
process.on('uncaughtException', (e) => { console.error('CRASH:', e); beat({ clean: true, how: 'CRASHED: ' + String(e && e.message).slice(0, 200) }); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('UNHANDLED:', e); beat({ clean: true, how: 'unhandled error: ' + String(e && e.message || e).slice(0, 200) }); });
if (!store.adminCount() && process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  try { store.createAdmin(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD, 'owner'); store.audit('system', 'user.create', `${process.env.ADMIN_USERNAME} (owner, from environment)`, 'local'); console.log('Owner created from environment. Now remove ADMIN_USERNAME and ADMIN_PASSWORD.'); }
  catch (e) { console.error('Could not create owner:', e.message); }
}
if (!store.adminCount()) console.log('No admin yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (or run node scripts/create-admin.js).');
if (!baseUrl) console.log('Warning: PUBLIC_URL is not set (needed for gallery image links), e.g. https://admin.markazerohaniyat.com');
if (prep.persist) { const snaps = startSnapshots(store, prep.persist, DATA, { every: 5000, synced: prep.synced }); backup.info = snaps.info; backup.now = snaps.now; snaps.now();
  const bye = async () => { beat({ clean: true, how: 'The host asked the app to stop (SIGTERM: restart / deploy / platform limit)' }); try { await snaps.now(); } catch {} beat({ clean: true, how: 'The host asked the app to stop (SIGTERM: restart / deploy / platform limit)' }); process.exit(0); }; process.on('SIGTERM', bye); process.on('SIGINT', bye); }
})().catch((e) => { console.error('Startup failed:', e); process.exit(1); });
