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

const cache = { hash: null, v: null };
// out = published content (object). Returns { pub (JSON string), priv (object), names (Set of file names that stay public), locked (array) }
function split(hash, outputJson) {
  if (cache.hash === hash && cache.v) return cache.v;
  const o = JSON.parse(outputJson), pr = o.protect || {};
  const on = pr.members_on !== false; const locked = on ? LOCKABLE.filter((s) => pr['lock_' + s] !== false) : [];
  const priv = {}; for (const s of locked) { if (s in o) priv[s] = o[s]; delete o[s]; }
  if (on) { o.members_on = true; o.protected_sections = locked; }
  const pub = JSON.stringify(o); const names = new Set(); for (const m of pub.matchAll(NAME_RE)) names.add(m[2]);
  cache.hash = hash; cache.v = { pub, priv, names, locked, on }; return cache.v;
}
module.exports = { split, sign, check, TTL_MS };
