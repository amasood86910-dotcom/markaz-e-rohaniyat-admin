'use strict';
// Keeps a copy of the whole SQLite database inside the hosting's managed MySQL, because the web host
// wipes the app folder on every publish. Optional: with no DB_* variables the panel runs exactly as before.
const fs = require('node:fs'), path = require('node:path');

const cfgFrom = (env) => env.DB_HOST ? { host: env.DB_HOST, port: Number(env.DB_PORT) || 3306, user: env.DB_USER || env.DB_USERNAME, password: env.DB_PASSWORD, database: env.DB_NAME || env.DB_DATABASE } : null;

async function openMysql(env = process.env, driver) {
  const cfg = cfgFrom(env);
  if (!cfg) return { enabled: false, reason: 'DB_HOST is not set' };
  if (!cfg.user || !cfg.database) return { enabled: false, reason: 'DB_USER / DB_NAME (or DB_USERNAME / DB_DATABASE) are not set' };
  let mysql = driver; if (!mysql) { try { mysql = require('mysql2/promise'); } catch { return { enabled: false, reason: 'the mysql2 package is not installed' }; } }
  let lastErr;
  for (const ssl of [undefined, { minVersion: 'TLSv1.2' }]) {
    let pool;
    try {
      pool = mysql.createPool({ ...cfg, ssl, connectionLimit: 2, connectTimeout: 10000 });
      await pool.query('CREATE TABLE IF NOT EXISTS markaz_snapshot (id TINYINT NOT NULL PRIMARY KEY, saved_at BIGINT NOT NULL, bytes LONGBLOB NOT NULL)');
      return {
        enabled: true, tls: !!ssl,
        async load() { const [r] = await pool.query('SELECT saved_at, bytes FROM markaz_snapshot WHERE id = 1'); return r && r[0] ? { savedAt: Number(r[0].saved_at), bytes: Buffer.from(r[0].bytes) } : null; },
        async save(buf) { await pool.execute('REPLACE INTO markaz_snapshot (id, saved_at, bytes) VALUES (1, ?, ?)', [Date.now(), buf]); },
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
  let note = 'MySQL backup is ON' + (p.tls ? ' (TLS)' : '') + '.';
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
