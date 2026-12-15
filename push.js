'use strict';
// Push notifications through Firebase Cloud Messaging (HTTP v1). OFF unless the owner puts a service-account key in the server's
// environment (FCM_SERVICE_ACCOUNT_JSON, or FCM_SERVICE_ACCOUNT_B64 = the same JSON base64-encoded). The key never goes to the app
// and is never logged. Nothing here is faked: send() reports what Google answered.
const crypto = require('node:crypto');
const b64u = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function parseKey(env) {
  let raw = env.FCM_SERVICE_ACCOUNT_JSON || '';
  if (!raw && env.FCM_SERVICE_ACCOUNT_B64) { try { raw = Buffer.from(env.FCM_SERVICE_ACCOUNT_B64, 'base64').toString('utf8'); } catch { return null; } }
  if (!raw) return null;
  try { const k = JSON.parse(raw); if (k && k.client_email && k.private_key && k.project_id) return k; } catch {}
  return null;
}

// returns null when not configured (the app then works with the in-app inbox only)
function create(key, opts = {}) {
  if (!key) return null;
  const f = opts.fetch || globalThis.fetch, now = opts.now || Date.now;
  let tok = null, exp = 0;
  const access = async () => {
    if (tok && now() < exp - 60000) return tok;
    const t = Math.floor(now() / 1000), head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' })), claim = b64u(JSON.stringify({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 }));
    const sig = b64u(crypto.sign('RSA-SHA256', Buffer.from(head + '.' + claim), key.private_key));
    const r = await f('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claim + '.' + sig });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.access_token) throw new Error('Google sign-in for push failed (' + r.status + ')');
    tok = j.access_token; exp = now() + (Number(j.expires_in) || 3600) * 1000; return tok;
  };
  return {
    project: key.project_id,
    // -> { ok:true } | { ok:false, remove:true } (token is dead, delete it) | { ok:false, error }
    async send(token, { title, body, data }) {
      try {
        const a = await access();
        const r = await f('https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(key.project_id) + '/messages:send', { method: 'POST', headers: { Authorization: 'Bearer ' + a, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { token, notification: { title: String(title).slice(0, 100), body: String(body).slice(0, 300) }, data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])), android: { priority: 'HIGH' } } }) });
        if (r.ok) return { ok: true };
        const j = await r.json().catch(() => ({})), st = j && j.error && j.error.status;
        if (r.status === 404 || st === 'NOT_FOUND' || st === 'UNREGISTERED' || (r.status === 400 && st === 'INVALID_ARGUMENT')) return { ok: false, remove: true, error: st || String(r.status) };
        return { ok: false, error: st || String(r.status) };
      } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 120) }; }
    },
  };
}
module.exports = { parseKey, create, fromEnv: (env, opts) => create(parseKey(env || process.env), opts) };
