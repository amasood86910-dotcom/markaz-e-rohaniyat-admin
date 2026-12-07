'use strict';
// Merges src/duas_pack.json into the draft "duas" list. Duplicate = same eid or same hash (hash covers kind + title + link; a chapter record and an entry may share one sunnah.com link). Existing records are never overwritten.
const fs = require('node:fs'), path = require('node:path'); 
const loadPack = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'duas_pack.json'), 'utf8'));
function merge(existing, pack) { pack = pack || loadPack(); const have = { e: new Set(existing.map((x) => x.eid).filter(Boolean)), h: new Set(existing.map((x) => x.hash).filter(Boolean)) };
  const out = existing.slice(); let added = 0, skipped = 0;
  for (const it of pack.items) { if (have.e.has(it.eid) || have.h.has(it.hash)) { skipped++; continue; } have.e.add(it.eid); have.h.add(it.hash); out.push(it); added++; }
  return { items: out, added, skipped }; }
module.exports = { merge, loadPack };
