'use strict';
// Where the encryption key for the stored 2-step secrets comes from, and how it survives a server reset.
// ROOT CAUSE of the risk: the key used to live only in <data>/.key. The database is restored from MySQL after a reset,
// the .key file is not, so a NEW random key was made and every admin's 2-step secret became unreadable (nobody could log in).
// Rule now: the key is kept in three places (env MARKAZ_KEY, <data>/.key, MySQL table markaz_keys) and the one that really
// decrypts the existing admins is chosen. A key is never overwritten, only added.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), K = require('./cryptoutil');
const HEX = /^[0-9a-f]{64}$/i;
const works = (dbFile, key) => { // true if this key decrypts an existing admin's secret (or there is no admin yet to prove otherwise)
  let raw; try { const { DatabaseSync } = require('node:sqlite'); if (!fs.existsSync(dbFile)) return true; raw = new DatabaseSync(dbFile, { readOnly: true }); const a = raw.prepare('SELECT totp_enc FROM admins WHERE totp_enc IS NOT NULL LIMIT 1').get(); if (!a) return true; try { K.dec(a.totp_enc, key); return true; } catch { return false; } } catch { return true; } finally { try { raw && raw.close(); } catch {} } };
async function resolveKey({ env = process.env, dataDir, dbFile, persist, log = console.log }) {
  const f = path.join(dataDir, '.key'), cand = [];
  const add = (src, k) => { k = (k || '').trim(); if (k && !cand.some((c) => c.k === k)) cand.push({ src, k }); };
  add('MARKAZ_KEY', env.MARKAZ_KEY);
  if (env.MARKAZ_KEY && !HEX.test(env.MARKAZ_KEY.trim())) throw new Error('MARKAZ_KEY must be 64 hex characters');
  let mk = null; if (persist && persist.loadKey) { try { mk = await persist.loadKey(); } catch (e) { log('Key backup in MySQL could not be read: ' + e.message); } }
  add('MySQL', mk); try { add('key file', fs.readFileSync(f, 'utf8')); } catch {}
  const ok = cand.filter((c) => HEX.test(c.k)); let pick = ok.find((c) => works(dbFile, c.k)), created = false;
  if (!pick) { if (ok.length) throw new Error('None of the stored keys (' + ok.map((c) => c.src).join(', ') + ') can decrypt the admins in this database. Nothing was changed. Set MARKAZ_KEY to the original key, or restore the matching database copy (SNAPSHOT_RESTORE=prev).'); pick = { src: 'new', k: crypto.randomBytes(32).toString('hex') }; created = true; }
  if (!fs.existsSync(f) || created) { try { fs.writeFileSync(f, pick.k, { mode: 0o600 }); } catch {} }
  if (persist && persist.saveKey && !mk) { try { await persist.saveKey(pick.k); log('Encryption key backed up in MySQL (survives a server reset).'); } catch (e) { log('Key backup in MySQL FAILED: ' + e.message); } }
  if (pick.src !== 'new') log('Encryption key source: ' + pick.src);
  return pick.k;
}
module.exports = { resolveKey, works };
