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
        async load() { let [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshots WHERE k = ?', [key]);
          if (!r || !r[0]) { try { [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshot WHERE id = 1'); } catch { r = []; } } // copy made by the first version of this feature
          return r && r[0] ? { savedAt: Number(r[0].saved_at), bytes: Buffer.from(r[0].bytes) } : null; },
        async save(buf) { await pool.execute('REPLACE INTO markaz_snapshots (k, saved_at, bytes) VALUES (?, ?, ?)', [key, Date.now(), buf]); },
        async close() { try { await pool.end(); } catch {} },
      };
    } catch (e) { lastErr = e; try { pool && await pool.end(); } catch {} }
  }
  return { enabled: false, reason: 'could not connect: ' + (lastErr && (lastErr.code || lastErr.message)) };
}

// Before the database file is opened: if the file is missing (fresh deploy) and MySQL holds a copy, restore it.
async function prepare(dataDir, env = process.env, driver) {
  const db = path.join(dataDir, 'markaz.db'); const p = await openMysql(env, driver);
  if (!p.enabled) return { persist: null, note: 'MySQL backup is OFF (' + p.reason + '): data lives on this server\'s disk only.' };
  let note = 'MySQL backup is ON, connection: ' + p.mode + ' [copy name ' + p.key + '].';
  if (!fs.existsSync(db)) {
    let snap = null; try { snap = await p.load(); } catch (e) { return { persist: null, note: 'MySQL backup could not be read (' + (e.code || e.message) + '); starting with an empty database is NOT safe, so backup is disabled.', failed: true }; }
    if (snap) { for (const x of ['', '-wal', '-shm']) fs.rmSync(db + x, { force: true }); fs.writeFileSync(db, snap.bytes, { mode: 0o600 }); note += ` Database restored from the copy saved ${new Date(snap.savedAt).toISOString()}.`; }
    else note += ' No saved copy yet.';
  }
  return { persist: p, note };
}

// After the store is open: save a consistent copy whenever something changed (checked every few seconds).
function startSnapshots(store, persist, dataDir, { every = 15000, log = console.log } = {}) {
  const tmp = path.join(dataDir, 'snapshot.tmp'); let last = -1, busy = false, timer; const info = { savedAt: 0, bytes: 0, error: '' };
  const once = async (force) => {
    if (busy) return; const tc = Number(store.db.prepare('SELECT total_changes() AS n').get().n); if (!force && tc === last) return; busy = true;
    try { fs.rmSync(tmp, { force: true }); store.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); const buf = fs.readFileSync(tmp); fs.rmSync(tmp, { force: true }); await persist.save(buf); last = tc; info.savedAt = Date.now(); info.bytes = buf.length; info.error = ''; }
    catch (e) { info.error = String(e.code || e.message); log('MySQL backup failed: ' + info.error); } finally { busy = false; }
  };
  timer = setInterval(() => once(false), every); timer.unref();
  return { now: () => once(true), stop: () => clearInterval(timer), info };
}
module.exports = { prepare, startSnapshots, openMysql, cfgFrom };
