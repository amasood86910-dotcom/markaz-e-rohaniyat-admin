'use strict';
// Merges the bundled, real-source fatwa pack (src/fatawa_pack.json) into the draft "fatawa" list without duplicates.
// A record is a duplicate when its external id, its normalised source URL or its content hash already exists.
const fs = require('node:fs'), path = require('node:path');
const PACK = path.join(__dirname, 'fatawa_pack.json');
const normUrl = (u) => { try { const x = new URL(u); let p = x.pathname; try { p = decodeURIComponent(p); } catch {} return (x.hostname.replace(/^www\./, '') + p.replace(/\/+$/, '') + x.search).toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
const key = (x) => normUrl(x.link) + (x.no ? '#' + x.no : ''); // several fatwas can share one listing page: the fatwa number tells them apart
const loadPack = () => JSON.parse(fs.readFileSync(PACK, 'utf8'));
function merge(existing, pack) {
  pack = pack || loadPack(); const have = { e: new Set(), u: new Set(), h: new Set() };
  for (const x of existing) { if (x.eid) have.e.add(x.eid); if (x.link) have.u.add(key(x)); if (x.hash) have.h.add(x.hash); }
  const out = existing.slice(), added = [], dup = []; let updated = 0; const byE = new Map(out.map((x, i) => [x.eid, i]));
  for (const it of pack.items) { if (it.eid && byE.has(it.eid)) { const cur = out[byE.get(it.eid)]; let ch = false; for (const k of ['content_type', 'rights']) if (!cur[k] && it[k]) { cur[k] = it[k]; ch = true; } if (ch) updated++; dup.push(it.eid); continue; } const hit = have.e.has(it.eid) || have.u.has(key(it)) || have.h.has(it.hash); if (hit) { dup.push(it.eid); continue; } have.e.add(it.eid); have.u.add(key(it)); have.h.add(it.hash); out.push(it); added.push(it.eid); }
  return { items: out, updated, added: added.length, skipped: dup.length, groups: Object.entries(pack.cats).map(([id, ur]) => ({ id, ur, en: id })) };
}
module.exports = { merge, loadPack, normUrl };
