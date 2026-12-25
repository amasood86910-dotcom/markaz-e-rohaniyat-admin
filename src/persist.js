'use strict';
// Keeps a copy of the whole SQLite database inside the hosting's managed MySQL, because the web host
// wipes the app folder on every publish. Optional: with no DB_* variables the panel runs exactly as before.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const cfgFrom = (env) => env.DB_HOST ? { host: env.DB_HOST, port: Number(env.DB_PORT) || 3306, user: env.DB_USER || env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_NAME || env.DB_DATABASE } : null;

// Each app (preview / live) keeps its own copy, named after its PUBLIC_URL, so two apps sharing one MySQL database never overwrite each other.
const snapKey = (env) => env.SNAPSHOT_KEY || crypto.createHash('sha1').update(String(env.PUBLIC_URL || 'default').replace(/\/+$/, '').toLowerCase()).digest('hex').slice(0, 12);

async function openMysql(env = process.env, driver) {
  const key = snapKey(env);
  const cfg = cfgFrom(env);
  if (!cfg) return { enabled: false, reason: 'DB_HOST is not set' };
  if (!cfg.user || !cfg.database) return { enabled: false, reason: 'DB_USER / DB_NAME (or DB_USERNAME / DB_DATABASE) are not set' };
  let mysql = driver; if (!mysql) { try { mysql = require('mysql2/promise'); } catch { return { enabled: false, reason: 'the mysql2 package is not installed' }; } }
  let lastErr;
  // MySQL 8 refuses password login without encryption unless it hands out its RSA key, so try encrypted first.
  for (const [mode, ssl] of [['TLS', { minVersion: 'TLSv1.2' }], ['TLS (certificate not verified)', { minVersion: 'TLSv1.2', rejectUnauthorized: false }], ['plain', undefined]]) {
    let pool;
    try {
      pool = mysql.createPool({ ...cfg, ssl, connectionLimit: 2, connectTimeout: 10000 });
      await pool.query('CREATE TABLE IF NOT EXISTS markaz_snapshots (k VARCHAR(32) NOT NULL PRIMARY KEY, saved_at BIGINT NOT NULL, bytes LONGBLOB NOT NULL)');
      const c1 = await pool.getConnection(), c2 = await pool.getConnection(); c1.release(); c2.release(); // two real logins, as later saves will use
      return {
        enabled: true, mode, key, pool,
        // A big database copy is stored as 2 MB pieces (hosting MySQL often limits one statement to 4-16 MB, which silently stopped backups once uploaded photos made the copy large).
        async unpack(row) { const b = Buffer.from(row.bytes); if (b.subarray(0, 9).toString('latin1') !== 'MKPARTS1:') return { savedAt: Number(row.saved_at), bytes: b };
          const m = JSON.parse(b.subarray(9).toString('utf8')); const parts = []; for (let i = 0; i < m.n; i++) { const [r] = await pool.query('SELECT bytes FROM markaz_snapshots WHERE k = ?', [m.id + '.' + i]); if (!r || !r[0]) throw new Error('backup piece ' + i + ' of ' + m.n + ' is missing'); parts.push(Buffer.from(r[0].bytes)); }
          const all = Buffer.concat(parts); if (all.length !== m.size) throw new Error('backup pieces do not add up'); return { savedAt: Number(row.saved_at), bytes: all }; },
        async load() { let [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshots WHERE k = ?', [key]);
          if (!r || !r[0]) { try { [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshot WHERE id = 1'); } catch { r = []; } } // copy made by the first version of this feature
          return r && r[0] ? await this.unpack(r[0]) : null; },
        // reads ANY stored copy by its exact name (for the admin's "Saved copies" tools); pieces are put back together
        async loadCopy(name) { const [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshots WHERE k = ?', [name]); return r && r[0] ? await this.unpack(r[0]) : null; },
        async peek() { const [r] = await pool.query('SELECT saved_at FROM markaz_snapshots WHERE k = ?', [key]); return r && r[0] ? Number(r[0].saved_at) : 0; },
        async loadPrev() { const [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshots WHERE k = ?', [key + '~prev']); return r && r[0] ? await this.unpack(r[0]) : null; },
        // Keeps one older restore point: before the current copy is replaced, a copy that is at least 10 minutes old is moved to "<key>~prev".
        async save(buf) { return this.saveSrc({ size: buf.length, whole: () => buf, piece: (i, P) => buf.subarray(i * P, (i + 1) * P) }); },
        // big databases: read the temp copy piece by piece from disk instead of loading it all into memory
        async saveFile(file, name) { const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; try { return await this.saveSrc({ size, whole: () => { const b = Buffer.alloc(size); fs.readSync(fd, b, 0, size, 0); return b; }, piece: (i, P) => { const n = Math.min(P, size - i * P), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, i * P); return b; } }, name); } finally { fs.closeSync(fd); } },
        async saveSrc(src, name = key) { const buf = { length: src.size }; const now = Date.now(); if (name === key) { try { await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) SELECT ?, saved_at, bytes FROM markaz_snapshots WHERE k = ? AND saved_at < ?', [key + '~prev', key, now - 600000]); } catch {}
          // History: the first save of a new day files the LAST state of the day before as "<key>~dYYYYMMDD" (14 days kept), so one bad overwrite can never erase everything.
          try { const [ex] = await pool.query('SELECT saved_at FROM markaz_snapshots WHERE k = ?', [key]); const day = (ms) => new Date(ms + 5 * 3600000).toISOString().slice(0, 10).replace(/-/g, ''); if (ex && ex[0] && day(Number(ex[0].saved_at)) < day(now)) { await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) SELECT ?, saved_at, bytes FROM markaz_snapshots WHERE k = ?', [key + '~d' + day(Number(ex[0].saved_at)), key]); }
            await pool.execute("DELETE FROM markaz_snapshots WHERE k LIKE ? AND k NOT LIKE '%#%' AND saved_at < ?", [key + '~d%', now - 15 * 86400000]); } catch {} }
          const PIECE = 2097152;
          if (buf.length <= PIECE || name.length > 20) { await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) VALUES (?, ?, ?)', [name, now, src.whole()]); return now; }
          const id = name + '#' + String(now % 1e7).padStart(7, '0'), n = Math.ceil(buf.length / PIECE); // new piece set; the old one stays valid until the marker below switches over
          for (let i = 0; i < n; i++) await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) VALUES (?, ?, ?)', [id + '.' + i, now, src.piece(i, PIECE)]);
          await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) VALUES (?, ?, ?)', [name, now, Buffer.concat([Buffer.from('MKPARTS1:'), Buffer.from(JSON.stringify({ id, n, size: buf.length }))])]);
          try { // forget piece sets that neither the current copy nor the older restore point uses
            const live = new Set(); const [mk] = await pool.query('SELECT k FROM markaz_snapshots WHERE k LIKE ?', [key + '~%']); for (const kk of [key, ...(mk || []).map((x) => String(x.k)).filter((x) => !x.includes('#'))]) { const [r] = await pool.query('SELECT bytes FROM markaz_snapshots WHERE k = ?', [kk]); if (r && r[0]) { const b = Buffer.from(r[0].bytes); if (b.subarray(0, 9).toString('latin1') === 'MKPARTS1:') live.add(JSON.parse(b.subarray(9).toString('utf8')).id); } }
            for (const pre of [key + '#%', key + '~aside#%']) { const [ks] = await pool.query('SELECT k FROM markaz_snapshots WHERE k LIKE ?', [pre]); for (const r of ks || []) if (!live.has(String(r.k).replace(/\.\d+$/, ''))) await pool.execute('DELETE FROM markaz_snapshots WHERE k = ?', [r.k]); } } catch {}
          return now; },
        // The encryption key of the stored 2-step secrets is kept next to the data copy so a restore can never produce unreadable secrets. Never overwritten.
        async loadKey() { await pool.query('CREATE TABLE IF NOT EXISTS markaz_keys (k VARCHAR(32) NOT NULL PRIMARY KEY, kv VARCHAR(128) NOT NULL)'); const [r] = await pool.query('SELECT kv FROM markaz_keys WHERE k = ?', [key]); return r && r[0] ? String(r[0].kv) : null; },
        async saveKey(hex) { await pool.query('CREATE TABLE IF NOT EXISTS markaz_keys (k VARCHAR(32) NOT NULL PRIMARY KEY, kv VARCHAR(128) NOT NULL)'); await pool.execute('INSERT IGNORE INTO markaz_keys (k, kv) VALUES (?, ?)', [key, hex]); },
        // Kids Parent Facility: per-parent key-wrapping keys and the erasure ledger live in their OWN tables. They are never part of markaz_snapshots, a .mkbk backup or any export.
        async kdLoad() { await pool.query('CREATE TABLE IF NOT EXISTS markaz_kd_keyring (app VARCHAR(32) NOT NULL, acc BIGINT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (app, acc))'); await pool.query('CREATE TABLE IF NOT EXISTS markaz_kd_ledger (app VARCHAR(32) NOT NULL, acc BIGINT NOT NULL, at_ms BIGINT NOT NULL, PRIMARY KEY (app, acc))'); const [a] = await pool.query('SELECT acc, v FROM markaz_kd_keyring WHERE app = ?', [key]); const [b] = await pool.query('SELECT acc, at_ms FROM markaz_kd_ledger WHERE app = ?', [key]); return { ring: (a || []).map((r) => [Number(r.acc), String(r.v)]), ledger: (b || []).map((r) => [Number(r.acc), Number(r.at_ms)]) }; },
        async kdPut(acc, v) { await pool.execute('REPLACE INTO markaz_kd_keyring (app, acc, v) VALUES (?, ?, ?)', [key, acc, v]); },
        async kdDel(acc) { await pool.execute('DELETE FROM markaz_kd_keyring WHERE app = ? AND acc = ?', [key, acc]); },
        async kdLedgerAdd(acc, at) { await pool.execute('INSERT IGNORE INTO markaz_kd_ledger (app, acc, at_ms) VALUES (?, ?, ?)', [key, acc, at]); },
        async close() { try { await pool.end(); } catch {} },
      };
    } catch (e) { lastErr = e; try { pool && await pool.end(); } catch {} }
  }
  return { enabled: false, reason: 'could not connect: ' + (lastErr && (lastErr.code || lastErr.message)) };
}

// The small file next to the database that remembers which MySQL copy this disk is in step with.
const syncFile = (dataDir) => path.join(dataDir, 'markaz.sync');
const readSync = (dataDir) => { try { const j = JSON.parse(fs.readFileSync(syncFile(dataDir), 'utf8')); return Number(j.savedAt) || 0; } catch { return -1; } }; // -1 = no record
const writeSync = (dataDir, savedAt) => { try { fs.writeFileSync(syncFile(dataDir), JSON.stringify({ savedAt })); } catch {} };

// Before the database file is opened.
//  - file missing (fresh deploy): restore the MySQL copy;
//  - file present but the MySQL copy is NEWER than what this disk last saved/restored (another running copy, e.g. preview/live sharing one backup, saved after us):
//    keep the old file aside as markaz.db.before-restore-<time>.bak and load the newer copy, so a stale disk can never overwrite newer data;
//  - SNAPSHOT_RESTORE=prev: emergency lever, loads the older restore point instead.
async function prepare(dataDir, env = process.env, driver) {
  const db = path.join(dataDir, 'markaz.db'); const p = await openMysql(env, driver);
  if (!p.enabled) return { persist: null, note: 'MySQL backup is OFF (' + p.reason + '): data lives on this server\'s disk only.' };
  let note = 'MySQL backup is ON, connection: ' + p.mode + ' [copy name ' + p.key + '].'; let synced = readSync(dataDir), conflict = '';
  const restore = (snap, why) => { for (const x of ['', '-wal', '-shm']) fs.rmSync(db + x, { force: true }); fs.writeFileSync(db, snap.bytes, { mode: 0o600 }); synced = snap.savedAt; writeSync(dataDir, snap.savedAt); note += ` Database restored ${why} (copy saved ${new Date(snap.savedAt).toISOString()}).`; };
  const setAside = () => { const stamp = new Date().toISOString().replace(/[:.]/g, '-'), keep = db + '.before-restore-' + stamp + '.bak'; try { fs.copyFileSync(db, keep); for (const x of ['-wal', '-shm']) if (fs.existsSync(db + x)) fs.copyFileSync(db + x, keep + x); } catch {} return keep; };
  let snap = null;
  try { snap = env.SNAPSHOT_RESTORE === 'prev' ? await p.loadPrev() : await p.load(); }
  catch (e) { if (!fs.existsSync(db)) return { persist: null, note: 'MySQL backup could not be read (' + (e.code || e.message) + '); starting with an empty database is NOT safe, so backup is disabled.', failed: true }; note += ' (MySQL copy could not be read just now: ' + (e.code || e.message) + ')'; }
  if (!fs.existsSync(db)) { if (snap) restore(snap, env.SNAPSHOT_RESTORE === 'prev' ? 'from the OLDER restore point (SNAPSHOT_RESTORE=prev)' : 'because this server had no database file'); else note += ' No saved copy yet.'; }
  else if (snap) {
    let mt = 0; for (const x of ['', '-wal']) { try { mt = Math.max(mt, fs.statSync(db + x).mtimeMs); } catch {} }
    const forced = env.SNAPSHOT_RESTORE === 'prev' || env.SNAPSHOT_RESTORE === 'latest';
    const copyIsNewer = forced || (synced >= 0 && snap.savedAt > synced); // only with a record of our own last sync can "newer" be told apart safely
    if (copyIsNewer) { try { if (fs.statSync(db).size < 150e6) await p.saveFile(db, p.key + '~aside'); } catch {} /* the displaced local database is also kept in MySQL (the host wipes its disk) */ const keep = setAside(); restore(snap, env.SNAPSHOT_RESTORE === 'prev' ? 'from the OLDER restore point (SNAPSHOT_RESTORE=prev)' : forced ? 'from the latest MySQL copy (SNAPSHOT_RESTORE=latest)' : 'because the MySQL copy was newer than this server\'s file'); note += ' The previous local file was kept as ' + path.basename(keep) + '.'; conflict = 'newer-copy'; }
    else if (synced < 0) { synced = snap.savedAt; writeSync(dataDir, synced); note += ` Kept this server's own database file (no sync record yet); the MySQL copy from ${new Date(snap.savedAt).toISOString()} will be replaced by it on the next save. If this server's data looks OLD, set SNAPSHOT_RESTORE=latest once, restart, then remove it.`; }
  }
  return { persist: p, note, synced, conflict };
}

// A copy is only uploaded if it opens, passes SQLite's own integrity check and still has the core tables, so a damaged database can never replace a good backup.
function verifySnapshot(file) {
  let d; try { d = new (require('node:sqlite').DatabaseSync)(file, { readOnly: true }); const ic = d.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]); if (ic.length !== 1 || ic[0] !== 'ok') return 'integrity_check: ' + ic.slice(0, 2).join('; ');
    for (const t of ['admins', 'drafts', 'versions', 'audit']) if (!d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)) return 'table missing: ' + t; return ''; }
  catch (e) { return 'cannot open: ' + String(e.message).slice(0, 80); } finally { try { d && d.close(); } catch {} }
}

// After the store is open: save a consistent copy whenever something changed (checked every few seconds).
function startSnapshots(store, persist, dataDir, { every = 15000, log = console.log, synced } = {}) {
  const tmp = path.join(dataDir, 'snapshot.tmp'); let last = -1, busy = false, timer; const info = { savedAt: 0, bytes: 0, error: '', conflict: false, dirtyAt: 0, lastTry: 0 };
  let mine = synced === undefined ? Math.max(readSync(dataDir), 0) : Math.max(synced, 0); // savedAt of the MySQL copy this process last wrote or loaded
  const once = async (force) => {
    if (busy || (store.snapPaused && !force)) return; const tc = Number(store.db.prepare('SELECT total_changes() AS n').get().n); if (!force && tc === last) return; if (!info.dirtyAt) info.dirtyAt = Date.now(); info.lastTry = Date.now(); busy = true;
    try {
      const cur = await persist.peek(); // has another running copy saved to the same backup since we did?
      if (cur && cur > mine) { info.conflict = true; info.error = 'NOT SAVED: another running copy (preview/live?) saved to the same MySQL backup after this one. This copy refused to overwrite it. Restart this app to load the newer data, and give preview and live different PUBLIC_URL (or SNAPSHOT_KEY) values.'; log('MySQL backup: ' + info.error); return; }
      fs.rmSync(tmp, { force: true }); store.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); const bad = verifySnapshot(tmp); if (bad) { fs.rmSync(tmp, { force: true }); info.error = 'NOT SAVED: the copy failed its own check (' + bad + '). The existing backup was left untouched.'; log('MySQL backup: ' + info.error); return; }
      const bsz = fs.statSync(tmp).size; const at = persist.saveFile ? await persist.saveFile(tmp) : await persist.save(fs.readFileSync(tmp)); fs.rmSync(tmp, { force: true }); mine = Number(at) || Date.now(); writeSync(dataDir, mine); last = tc; info.savedAt = mine; info.bytes = bsz; info.error = ''; info.conflict = false; info.dirtyAt = 0;
    } catch (e) { info.error = String(e.code || e.message); log('MySQL backup failed: ' + info.error); } finally { busy = false; }
  };
  timer = setInterval(() => once(false), every); timer.unref();
  return { now: () => once(true), stop: () => clearInterval(timer), info };
}
module.exports = { verifySnapshot, prepare, startSnapshots, openMysql, cfgFrom };
