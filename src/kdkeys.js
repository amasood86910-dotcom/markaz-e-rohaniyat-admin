'use strict';
// Kids Parent Facility: keyring (one random key-encryption key per parent) and erasure ledger.
// Stored OUTSIDE the SQLite database and its snapshots/backups: in MySQL tables markaz_kd_keyring / markaz_kd_ledger when MySQL is configured,
// otherwise in two small files next to (not inside) the database. Every key is itself encrypted with the master key and bound to the account id.
// Reads are synchronous (memory cache loaded at start); writes are saved to the store first and only then cached.
const fs = require('node:fs'), path = require('node:path'), K = require('./cryptoutil');
async function create({ persist, dataDir, keyHex }) {
  const ring = new Map(), ledger = new Map();
  let ringFile = null, ledFile = null;
  const saveFile = (f, o) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, f); };
  if (persist && persist.kdLoad) { const r = await persist.kdLoad(); for (const [a, v] of r.ring) ring.set(a, v); for (const [a, t] of r.ledger) ledger.set(a, t); }
  else if (dataDir) { ringFile = path.join(dataDir, 'kd_keyring.json'); ledFile = path.join(dataDir, 'kd_ledger.json');
    try { for (const [a, v] of Object.entries(JSON.parse(fs.readFileSync(ringFile, 'utf8')))) ring.set(Number(a), v); } catch {} try { for (const [a, t] of Object.entries(JSON.parse(fs.readFileSync(ledFile, 'utf8')))) ledger.set(Number(a), t); } catch {} }
  const seal = (acc, kek) => K.enc(JSON.stringify({ a: acc, k: kek.toString('hex') }), keyHex);
  return {
    kind: persist && persist.kdLoad ? 'mysql' : (dataDir ? 'file' : 'memory'),
    get(acc) { const v = ring.get(Number(acc)); if (!v) return null; try { const o = JSON.parse(K.dec(v, keyHex)); if (o.a !== Number(acc)) return null; return Buffer.from(o.k, 'hex'); } catch { return null; } },
    async put(acc, kek) { acc = Number(acc); const v = seal(acc, kek); if (persist && persist.kdPut) await persist.kdPut(acc, v); ring.set(acc, v); if (ringFile) saveFile(ringFile, Object.fromEntries(ring)); },
    async del(acc) { acc = Number(acc); if (persist && persist.kdDel) await persist.kdDel(acc); ring.delete(acc); if (ringFile) saveFile(ringFile, Object.fromEntries(ring)); },
    erased: () => [...ledger.keys()],
    wasErased: (acc) => ledger.has(Number(acc)),
    async ledgerAdd(acc) { acc = Number(acc); const at = Date.now(); if (persist && persist.kdLedgerAdd) await persist.kdLedgerAdd(acc, at); ledger.set(acc, at); if (ledFile) saveFile(ledFile, Object.fromEntries(ledger)); },
  };
}
module.exports = { create };
