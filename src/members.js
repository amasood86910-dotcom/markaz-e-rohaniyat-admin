'use strict';
// Members-only mode: splits the published content into a public part and a members-only part,
// and signs the audio / video / image links inside the members-only part so they stop working when a member is switched off.
const crypto = require('node:crypto');
const { LOCKABLE } = require('./content');
const NAME_RE = /(?:https?:\/\/[^"\\\s]*)?\/(f|media)\/([a-f0-9]{32}\.[a-z0-9]{2,4})/g;
const TTL_MS = 6 * 3600 * 1000;

const sig = (key, name, e, m) => crypto.createHmac('sha256', key).update(`${name}|${e}|${m}`).digest('hex').slice(0, 32);
const sign = (key, json, memberId, now = Date.now()) => { const e = now + TTL_MS; return json.replace(NAME_RE, (u, kind, name) => `${u}?e=${e}&m=${memberId}&s=${sig(key, name, e, memberId)}`); };
// returns the member id when the link is signed correctly and not expired, else 0
const check = (key, name, q, now = Date.now()) => { const e = Number(q.get('e')), m = Number(q.get('m')), s = String(q.get('s') || ''); if (!Number.isInteger(e) || !Number.isInteger(m) || e < now || !/^[a-f0-9]{32}$/.test(s)) return 0;
  const want = sig(key, name, e, m); return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s)) ? m : 0; };

// Library books: the app never sees a file link in the content. Each book gets a key k; the app asks /api/app/pdf-link for a short signed link
// (read-only for free books, full for paid members, refused for premium-only books).
const PDF_RE = /\/f\/([a-f0-9]{32}\.pdf)$/;
const kOf = (u) => crypto.createHash('sha256').update(String(u)).digest('hex').slice(0, 16);
function libPrep(lib, on = true) { const map = {}; const items = lib.map((b0) => { const b = on ? b0 : { ...b0, premium: false }; const k = kOf(b.url), m = PDF_RE.exec(b.url); map[k] = { name: m ? m[1] : '', url: b.url, premium: b.premium === true };
  const o = { title: b.title, category: b.category || '', author: b.author || '', k }; if (b.size) o.size = b.size; if (b.file) o.file = b.file; if (b.premium) o.premium = true; if (!m && !b.premium) o.url = b.url; return o; }); return { items, map }; }
const PDF_TTL_MS = 2 * 3600 * 1000;
// query string for one signed file link. mid > 0: paid member (may download); mid = -1: reader (read only)
const pdfQuery = (key, name, mid, now = Date.now()) => { const e = now + PDF_TTL_MS; return `?e=${e}&m=${mid}&s=${sig(key, name, e, mid)}`; };

const cache = { hash: null, v: null };
// out = published content (object). Returns { pub (JSON string), priv (object), names (Set of file names that stay public), locked (array) }
function split(hash, outputJson) {
  if (cache.hash === hash && cache.v) return cache.v;
  const o = JSON.parse(outputJson), pr = o.protect || {};
  const on = pr.members_on !== false; const locked = on ? LOCKABLE.filter((s) => pr['lock_' + s] !== false) : [];
  let libmap = {}; if (Array.isArray(o.library)) { const lp = libPrep(o.library, pr.members_on !== false); o.library = lp.items; libmap = lp.map; }
  const priv = {}; for (const s of locked) { if (s in o) priv[s] = o[s]; delete o[s]; }
  if (on) { o.members_on = true; o.protected_sections = locked; }
  const pub = JSON.stringify(o); const names = new Set(); for (const m of pub.matchAll(NAME_RE)) names.add(m[2]);
  cache.hash = hash; cache.v = { pub, priv, names, locked, on, libmap }; return cache.v;
}
module.exports = { split, sign, check, TTL_MS, pdfQuery, libPrep, kOf };
