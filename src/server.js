'use strict';
const MB = require('./members');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const K = require('./cryptoutil'), C = require('./content'), F = require('./files');
const PUB = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const RL = require('./roles');
const SEC0 = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
class HttpErr extends Error { constructor(s, m) { super(m); this.status = s; } }

function createServer(store, opts = {}) {
  const files = opts.files || null, MAXF = Number(opts.maxUploadMb) > 0 ? Number(opts.maxUploadMb) * 1048576 : Infinity, MAXTOTAL = Number(opts.maxTotalMb) > 0 ? Number(opts.maxTotalMb) * 1048576 : Infinity; // no app-level size or storage cap unless MAX_UPLOAD_MB / MAX_FILES_MB are set
  const trustProxy = !!opts.trustProxy, secure = opts.secure !== false;
  const cookieName = secure ? '__Host-sid' : 'sid';
  const SEC = secure ? { ...SEC0, 'Strict-Transport-Security': 'max-age=15552000' } : SEC0; // browsers then refuse plain http for 6 months
  const hits = new Map(); // ip-based rate limits (in memory)
  const limited = (key, max, winMs) => { const n = Date.now(); let h = hits.get(key); if (!h || h.reset < n) { h = { c: 0, reset: n + winMs }; hits.set(key, h); } h.c++; if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < n) hits.delete(k); return h.c > max; };
  const ipOf = (req) => { if (trustProxy) { const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (x) return x.slice(0, 64); } return req.socket.remoteAddress || ''; };
  // Behind the host's TLS proxy: refuse only when the proxy says the browser used plain http. Internal health checks carry no header and must pass.
  const isHttps = (req) => !secure || (trustProxy ? req.headers['x-forwarded-proto'] !== 'http' : !!req.socket.encrypted);

  // responses: gzip for text-like bodies (cached, so a big file is compressed once), and 304 when the browser already has the same ETag
  const zlib = require('node:zlib'), gzCache = new Map(); const COMPRESSIBLE = /^(text\/|application\/(json|javascript)|image\/svg)/;
  const send = (res, status, body, headers = {}, req = null) => { const isObj = typeof body === 'object' && !Buffer.isBuffer(body); let data = isObj ? JSON.stringify(body) : body;
    const h = { ...SEC, ...(isObj ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers };
    if (req && status === 200 && h.ETag && req.headers['if-none-match'] === h.ETag) { delete h['Content-Type']; res.writeHead(304, h); return res.end(); }
    if (req && status === 200 && !h['Content-Encoding'] && COMPRESSIBLE.test(h['Content-Type'] || '') && Buffer.byteLength(data) > 1024) { h.Vary = 'Accept-Encoding';
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { const key = (h.ETag || '') + '|' + (h['Content-Type'] || '') + '|' + Buffer.byteLength(data); let z = h.ETag ? gzCache.get(key) : null; if (!z) { z = zlib.gzipSync(Buffer.isBuffer(data) ? data : Buffer.from(data), { level: 6 }); if (h.ETag) { gzCache.set(key, z); if (gzCache.size > 40) gzCache.delete(gzCache.keys().next().value); } } data = z; h['Content-Encoding'] = 'gzip'; } }
    res.writeHead(status, h); res.end(data); };
  // a backup made on another address holds absolute links (https://old-host/media/x.jpg): make them relative so they work on this server
  const relLinks = (v) => typeof v === 'string' ? v.replace(/^https?:\/\/[^\/\s]+(\/(?:media\/[a-f0-9]{32}\.(?:jpg|png|webp)|f\/[a-f0-9]{32}\.[a-z0-9]{2,4}))$/i, '$1') : Array.isArray(v) ? v.map(relLinks) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, relLinks(x)])) : v;
  const readBody = (req, max) => new Promise((ok, bad) => { const ch = []; let n = 0; let over = false; req.on('data', (d) => { n += d.length; if (over) return; if (n > max) { over = true; ch.length = 0; bad(new HttpErr(413, 'Request too large')); } else ch.push(d); }); req.on('end', () => ok(Buffer.concat(ch))); req.on('error', bad); });
  const readJson = async (req, max = 1.5e6) => { if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpErr(415, 'JSON required'); const b = await readBody(req, max); try { const v = JSON.parse(b.toString('utf8') || '{}'); if (v === null || typeof v !== 'object') throw 0; return v; } catch { throw new HttpErr(400, 'Invalid JSON'); } };
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, v.join('=')]));
  const setCookie = (v, maxAge) => `${cookieName}=${v}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}; Max-Age=${maxAge}`;

  const mediaType = (b) => { if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return ['image/jpeg', 'jpg']; if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return ['image/png', 'png']; if (b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return ['image/webp', 'webp']; return null; };

  const routes = []; // [method, regex, minRole|null(public)|'auth', handler]
  const R = (m, p, role, fn) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), role, fn]);

  // ---------- public ----------
  R('GET', '/content.json', null, (c) => { const p = store.published(); if (!p) return c.send(404, { error: 'Nothing published yet' }); const sp = MB.split(p.hash, p.output_json); c.send(200, sp.pub, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60', ETag: `"${p.hash.slice(0, 32)}${sp.on ? 'm' : ''}"` }); });
  // members-only part of the content: needs the token the app got from /api/app/activate
  const CORSH = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
  const bearer = (c) => { const m = /^Bearer ([a-f0-9]{64})$/.exec(c.req.headers.authorization || ''); return m ? m[1] : ''; };
  R('POST', '/api/app/activate', null, async (c) => {
    if (limited('A' + c.ip, 15, 10 * 60000)) throw new HttpErr(429, 'Too many attempts. Try again later. / بہت زیادہ کوششیں، بعد میں کوشش کریں');
    const b = await readJson(c.req, 1000); const device = String(b.device || ''); if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) throw new HttpErr(400, 'Bad device id');
    let r; try { r = store.activate(b.code, device, c.ip); } catch (e) { if (e.status === 403) store.audit('app', 'member.activate.fail', String(b.code || '').slice(0, 14), c.ip); throw e; }
    store.audit('app', 'member.activate', r.member.code, c.ip); c.send(200, r, { ...CORSH, 'Cache-Control': 'no-store' }); });
  // who is asking? an account token (new) or a legacy member-ID token
  const viewer = (c) => { const t = bearer(c); if (!t) return { kind: 'guest', premium: false }; const a = store.accountByToken(t); if (a) { const m = store.accountMember(a); return { kind: 'account', acc: a, member: m, premium: store.accountPremium(a) }; }
    const m = store.memberByToken(t); if (m) return { kind: 'member', member: m, premium: store.memberOk(m) }; return { kind: 'guest', premium: false, stale: true }; };
  R('GET', '/app/private.json', null, (c) => {
    const v = viewer(c); const H = { ...CORSH, 'Cache-Control': 'no-store' }; const m = v.member;
    if (v.kind === 'guest') return c.send(401, { error: 'Sign in again / دوبارہ لاگ ان کریں' }, H);
    if (!v.premium) return c.send(403, { error: 'Premium needed / پریمیم درکار ہے', code: 'premium' }, H);
    const p = store.published(); if (!p) return c.send(404, { error: 'Nothing published yet' }, H); const sp = MB.split(p.hash, p.output_json);
    c.send(200, { member: { code: m.code, name: m.name || '', expires_at: m.expires_at }, sections: JSON.parse(MB.sign(store.signKey, JSON.stringify(sp.priv), m.id)) }, H); });
  // ---------- user accounts for the app (email + password) ----------
  const mailer = require('./mail'); const mailCfg = mailer.config(process.env);
  const TPL = require('./mailtpl'); const delays = opts.mailRetryDelays || [1500, 4000];
  const transport = opts.sendMail || (mailCfg ? (to, sub, txt, html) => mailer.sendRetry(mailCfg, to, sub, txt, html, { delays }).then((r) => { transport.last = r; return true; }) : null);
  const maskE = (e) => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');
  // one place for every email: the result is true ONLY when the mail server accepted the message; every attempt outcome is written to the email log
  const sendMail = transport ? async (to, purpose, m) => { transport.last = null; try { const r = opts.sendMail ? await opts.sendMail(to, m.subject, m.text, m.html) : await transport(to, m.subject, m.text, m.html); store.db.prepare('INSERT INTO email_log(at,to_mask,purpose,ok,error,attempts) VALUES(?,?,?,1,NULL,?)').run(Date.now(), maskE(to), purpose, (transport.last && transport.last.attempts) || 1); return true; } catch (e) { try { store.db.prepare('INSERT INTO email_log(at,to_mask,purpose,ok,error,attempts) VALUES(?,?,?,0,?,?)').run(Date.now(), maskE(to), purpose, String(e.message).slice(0, 200), e.attempts || 1); } catch {} throw e; } } : null;
  const APPH = { ...CORSH, 'Cache-Control': 'no-store' }; const A = (c, code, body) => c.send(code, body, APPH);
  const devId = (b) => { const d = String(b.device || ''); if (!/^[A-Za-z0-9_-]{8,64}$/.test(d)) throw new HttpErr(400, 'Bad device id'); return d; };
  const fails = new Map(); // wrong-password counter: only failures count, a success clears it
  const failCheck = (key, max) => { const f = fails.get(key); if (f && f.reset > Date.now() && f.n >= max) throw new HttpErr(429, 'Too many wrong attempts. Try again in 15 minutes. / غلط کوششیں بہت ہو گئیں، 15 منٹ بعد کوشش کریں'); };
  const failAdd = (key) => { const n = Date.now(); let f = fails.get(key); if (!f || f.reset < n) { f = { n: 0, reset: n + 900000 }; fails.set(key, f); } f.n++; if (fails.size > 5000) for (const [k, v] of fails) if (v.reset < n) fails.delete(k); };
  const slow = (c, key, n, ms) => { if (limited(key, n, ms)) throw new HttpErr(429, 'Too many attempts. Try again later. / بہت زیادہ کوششیں، بعد میں کوشش کریں'); };
  const mask = (e) => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');
  const accView = (a) => { const m = store.accountMember(a), prem = store.accountPremium(a); return { name: a.name, email: a.email, phone: a.phone, premium: prem, expires_at: prem && m ? m.expires_at : null, code: prem && m && !m.auto ? m.code : '', created_at: a.created_at }; };
  const needAcc = (c) => { const a = store.accountByToken(bearer(c)); if (!a) throw new HttpErr(401, 'Sign in again / دوبارہ لاگ ان کریں'); return a; };
  const mailCode = async (a, purpose) => { const code = store.makeCode(a.id, purpose); await sendMail(a.email, purpose, TPL.codeEmail({ purpose, name: a.name, code })); };
  R('GET', '/api/app/info', null, (c) => A(c, 200, { email_verification: !!sendMail }));
  R('POST', '/api/app/register', null, async (c) => { slow(c, 'RG' + c.ip, 10, 3600000); const b = await readJson(c.req, 2000); const device = devId(b);
    const a = store.createAccount({ name: b.name, email: b.email, phone: b.phone, password: b.password, verified: !sendMail }); store.audit('app', 'account.register', mask(a.email), c.ip); { const nt = opts.notifyEmail !== undefined ? opts.notifyEmail : process.env.ADMIN_NOTIFY_EMAIL; if (sendMail && nt && /^[^\s@<>]+@[^\s@<>]+$/.test(nt)) sendMail(nt, 'admin-notify', TPL.newAccountEmail({ name: a.name, email: a.email })).catch((e) => store.audit('app', 'admin.notify.fail', String(e.message).slice(0, 100), c.ip)); }
    if (!sendMail) return A(c, 200, { token: store.accNewSession(a, device, c.ip), account: accView(a) });
    let sent = true; try { await mailCode(a, 'verify'); } catch (e) { sent = false; store.audit('app', 'account.mail.fail', e.message.slice(0, 120), c.ip); } A(c, 200, { need_verify: true, mail_sent: sent }); });
  R('POST', '/api/app/verify', null, async (c) => { const b = await readJson(c.req, 1000); const device = devId(b); slow(c, 'VF' + c.ip, 20, 3600000); const a = store.accountByEmail(b.email);
    if (!a) throw new HttpErr(400, 'The code is wrong or expired / کوڈ غلط ہے یا میعاد ختم'); store.useCode(a.id, 'verify', b.code); store.markVerified(a.id); A(c, 200, { token: store.accNewSession(a, device, c.ip), account: accView(store.accountById(a.id)) }); });
  R('POST', '/api/app/resend', null, async (c) => { const b = await readJson(c.req, 1000); slow(c, 'RS' + c.ip, 10, 3600000); const a = store.accountByEmail(b.email);
    if (sendMail && a && !a.verified && !limited('RSE' + a.id, 1, 60000)) { try { await mailCode(a, 'verify'); } catch (e) { store.audit('app', 'account.mail.fail', e.message.slice(0, 120), c.ip); } } A(c, 200, { ok: true }); });
  R('POST', '/api/app/login', null, async (c) => { const b = await readJson(c.req, 1000); const device = devId(b); const ek = 'LE' + String(b.email || '').toLowerCase().slice(0, 120), ik = 'LG' + c.ip; slow(c, 'LGA' + c.ip, 200, 900000); failCheck(ek, 8); failCheck(ik, 40);
    try { const r = store.accLogin(b.email, b.password, device, c.ip); fails.delete(ek); store.audit('app', 'account.login', mask(r.account.email), c.ip); A(c, 200, { token: r.token, account: accView(r.account) }); }
    catch (e) { if (e.need_verify) return A(c, 403, { error: e.message, need_verify: true }); if (e.status === 401) { failAdd(ek); failAdd(ik); } throw e; } });
  R('POST', '/api/app/logout', null, (c) => { store.accLogout(bearer(c)); A(c, 200, { ok: true }); });
  R('GET', '/api/app/me', null, (c) => { const a = needAcc(c); A(c, 200, { account: accView(a), email_verification: !!sendMail }); });
  R('POST', '/api/app/forgot', null, async (c) => { const b = await readJson(c.req, 1000); slow(c, 'FG' + c.ip, 10, 3600000); let a = null; try { a = store.accountByEmail(store.accEmail(b.email)); } catch {}
    if (sendMail && a && a.status === 'active' && !limited('FGE' + a.id, 3, 900000)) { try { await mailCode(a, 'reset'); } catch (e) { store.audit('app', 'account.mail.fail', e.message.slice(0, 120), c.ip); } } A(c, 200, { ok: true, email_on: !!sendMail }); });
  R('POST', '/api/app/reset', null, async (c) => { const b = await readJson(c.req, 1000); slow(c, 'RT' + c.ip, 20, 3600000); const a = store.accountByEmail(b.email); if (!a) throw new HttpErr(400, 'The code is wrong or expired / کوڈ غلط ہے یا میعاد ختم');
    store.accPw(b.password); store.useCode(a.id, 'reset', b.code); store.accSetPassword(a.id, b.password); store.markVerified(a.id); store.audit('app', 'account.reset', mask(a.email), c.ip); A(c, 200, { ok: true }); });
  R('POST', '/api/app/password', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 1000); failCheck('PW' + a.id, 8);
    if (!K.verifyPassword(String(b.old || '').slice(0, 100), a.pass)) { failAdd('PW' + a.id); throw new HttpErr(403, 'Old password is wrong / پرانا پاس ورڈ غلط ہے'); } store.accSetPassword(a.id, b.password, bearer(c)); store.audit('app', 'account.password', mask(a.email), c.ip); A(c, 200, { ok: true }); });
  // Security settings of the signed-in account. Enforced here, not only in the app: the idle timeout is checked on every request (db.accountByToken).
  R('GET', '/api/app/prefs', null, (c) => { const a = needAcc(c); A(c, 200, { auto_logout: a.idle_min > 0, timeout_min: a.idle_min > 0 ? a.idle_min : 15 }); });
  R('PUT', '/api/app/prefs', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 500); slow(c, 'PF' + a.id, 60, 3600000);
    const on = b.auto_logout === true, n = Number(b.timeout_min); if (on && !(Number.isInteger(n) && n >= 5 && n <= 120)) throw new HttpErr(400, 'Session timeout must be a whole number from 5 to 120 minutes / سیشن ٹائم آؤٹ 5 سے 120 منٹ کے درمیان ہو');
    store.accSetIdle(a.id, on ? n : 0); store.audit('app', 'account.prefs', mask(a.email), c.ip); A(c, 200, { auto_logout: on, timeout_min: on ? n : 15 }); });
  // Signs the account out on EVERY device, including the one that asks.
  R('POST', '/api/app/logout-all', null, (c) => { const a = needAcc(c); slow(c, 'LA' + a.id, 10, 3600000); const n = store.resetAccountDevices(a.id); store.audit('app', 'account.logout_all', `${mask(a.email)} sessions=${n}`, c.ip); A(c, 200, { ok: true, sessions_closed: n }); });
  // Only the signed-in person's own data. No password hash, no tokens, no other accounts, no admin data.
  // ---------- Islamic Q&A (Dar-ul-Ifta) ----------
  // Asking needs a signed-in (and, when e-mail check is on, e-mail verified) account. Only answered + public questions are visible to everybody, and NEVER with who asked.
  // ---------- Engagement: every important change creates an in-app inbox message; push is sent too when the server has a Firebase key ----------
  const pushSvc = opts.push !== undefined ? opts.push : require('./push').fromEnv(process.env);
  const APP_NAME = ['المصطفیٰ مرکزِ روحانیت', 'Al Mustafa Markaz-e-Rohaniyat'];
  const notify = async (accId, kind, ref, ur, en) => { let id; try { id = store.inboxAdd(accId, kind, ref, ur, en); } catch { return; }
    if (!pushSvc) return store.inboxPush(id, 'off'); const toks = store.pushTokens(accId); if (!toks.length) return store.inboxPush(id, 'none'); let sent = false, err = false;
    for (const t of toks) { const r = await pushSvc.send(t, { title: APP_NAME[0], body: ur + '\n' + en, data: { kind, ref: String(ref || ''), inbox: id } }); if (r.ok) sent = true; else { err = true; if (r.remove) store.pushDrop(t); } }
    store.inboxPush(id, sent ? 'sent' : err ? 'failed' : 'none'); };
  const notifySafe = (...a) => { notify(...a).catch(() => {}); };
  const short = (v, n) => { const t = String(v || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const IFTA_CATS = ['general', 'namaz', 'roza', 'zakat', 'hajj', 'nikah', 'wirasat', 'tasawwuf', 'akhlaq'];
  const clean1 = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‎‏‪-‮⁦-⁩]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
  const iftaPub = (r) => ({ id: r.id, cat: r.cat, title: r.title, body: r.body, answer: r.answer, lang: r.lang, answered_at: r.answered_at });
  R('POST', '/api/app/ifta', null, async (c) => { const a = needAcc(c); if (a.status === 'blocked') throw new HttpErr(403, 'This account cannot ask questions / یہ اکاؤنٹ سوال نہیں بھیج سکتا'); if (sendMail && !a.verified) throw new HttpErr(403, 'Verify your e-mail first / پہلے ای میل کی تصدیق کریں'); slow(c, 'IQ' + c.ip, 30, 86400000); const b = await readJson(c.req, 6000);
    const title = clean1(b.title, 150), body = clean1(b.body, 2000), cat = IFTA_CATS.includes(b.cat) ? b.cat : 'general', lang = b.lang === 'en' ? 'en' : 'ur';
    if (title.length < 5) throw new HttpErr(400, 'Write a short title (5+ letters) / مختصر عنوان لکھیں'); if (body.length < 10) throw new HttpErr(400, 'Write your question (10+ letters) / سوال تفصیل سے لکھیں');
    const day = Date.now() - 86400000; if (store.iftaCountSince(a.id, day) >= 5) throw new HttpErr(429, 'You can send 5 questions a day / روزانہ 5 سوالات بھیج سکتے ہیں'); if (store.iftaDup(a.id, title, day)) throw new HttpErr(409, 'You already sent this question / یہ سوال پہلے بھیج چکے ہیں');
    const id = store.iftaAsk(a.id, { cat, title, body, lang }); store.audit('app:' + a.id, 'ifta.ask', String(id), c.ip); A(c, 200, { ok: true, id }); });
  R('GET', '/api/app/ifta/mine', null, (c) => { const a = needAcc(c); A(c, 200, { questions: store.iftaMine(a.id).map((r) => ({ ...iftaPub(r), status: r.status, created_at: r.created_at })) }); });
  R('GET', '/api/app/ifta/public', null, (c) => { slow(c, 'IP' + c.ip, 300, 600000); A(c, 200, { questions: store.iftaPublic(100).map(iftaPub), categories: IFTA_CATS }); });
  R('POST', '/api/app/ifta/:id/withdraw', null, (c) => { const a = needAcc(c); const id = Number(c.p.id); if (!Number.isInteger(id)) throw new HttpErr(400, 'Bad id'); if (!store.iftaWithdraw(a.id, id)) throw new HttpErr(409, 'Only a question that is not answered yet can be withdrawn / جواب آنے سے پہلے ہی واپس لیا جا سکتا ہے'); A(c, 200, { ok: true }); });
  // admin side: permission "ifta" (Super Admin, Admin, Mufti / Scholar)
  R('GET', '/api/ifta', 'x', (c) => { const st = c.url.searchParams.get('status') || 'new'; if (!['all', 'new', 'answered', 'rejected', 'hidden'].includes(st)) throw new HttpErr(400, 'Bad status'); c.send(200, { questions: store.iftaList(st, clean1(c.url.searchParams.get('q'), 80)), counts: store.iftaCounts(), cats: IFTA_CATS }); });
  R('POST', '/api/ifta/:id/answer', 'x', async (c) => { const id = Number(c.p.id), q0 = Number.isInteger(id) && store.iftaGet(id); if (!q0) throw new HttpErr(404, 'No such question'); const b = await readJson(c.req, 40000); const answer = clean1(b.answer, 20000); if (answer.length < 5) throw new HttpErr(400, 'Write the answer'); const first = q0.status !== 'answered'; store.iftaAnswer(id, { answer, by: c.s.username, pub: b.public === true }); store.audit(c.s.username, 'ifta.answer', String(id), c.ip); if (first) notifySafe(q0.account_id, 'ifta', id, 'آپ کے سوال کا جواب آ گیا ہے: ' + short(q0.title, 60), 'Your question has been answered: ' + short(q0.title, 60)); c.send(200, { ok: true }); });
  R('POST', '/api/ifta/:id/status', 'x', async (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.iftaGet(id)) throw new HttpErr(404, 'No such question'); const b = await readJson(c.req, 3000); if (b.status !== undefined && !['new', 'answered', 'rejected', 'hidden'].includes(b.status)) throw new HttpErr(400, 'Bad status'); store.iftaSet(id, { status: b.status, note: b.note === undefined ? undefined : clean1(b.note, 500), pub: b.public === undefined ? undefined : b.public === true }); store.audit(c.s.username, 'ifta.set', String(id), c.ip); c.send(200, { ok: true }); });
  // ---------- Appointments (app asks for a time; permission "appt" handles it) ----------
  const AP_KINDS = ['meeting', 'consult', 'other'], AP_MODES = ['visit', 'phone', 'online'], AP_SLOTS = ['morning', 'afternoon', 'evening'], AP_ST = ['pending', 'confirmed', 'declined', 'cancelled', 'done'];
  const dayOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
  const today = () => new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10); // Pakistan date
  const apPub = (r) => ({ id: r.id, kind: r.kind, mode: r.mode, day: r.day, slot: r.slot, phone: r.phone, note: r.note, status: r.status, conf_day: r.conf_day, conf_time: r.conf_time, staff_note: r.status === 'declined' || r.status === 'confirmed' ? r.staff_note : '', created_at: r.created_at });
  R('POST', '/api/app/appt', null, async (c) => { const a = needAcc(c); if (a.status === 'blocked') throw new HttpErr(403, 'This account cannot ask for appointments / یہ اکاؤنٹ وقت نہیں لے سکتا'); if (sendMail && !a.verified) throw new HttpErr(403, 'Verify your e-mail first / پہلے ای میل کی تصدیق کریں');
    slow(c, 'AP' + c.ip, 30, 86400000); const b = await readJson(c.req, 4000);
    const kind = AP_KINDS.includes(b.kind) ? b.kind : 'meeting', mode = AP_MODES.includes(b.mode) ? b.mode : 'visit', slot = AP_SLOTS.includes(b.slot) ? b.slot : '', day = clean1(b.day, 10), phone = clean1(b.phone, 20), note = clean1(b.note, 500);
    if (!dayOk(day)) throw new HttpErr(400, 'Choose a valid date / درست تاریخ منتخب کریں'); const t0 = today(), max = new Date(Date.parse(t0 + 'T00:00:00Z') + 60 * 86400000).toISOString().slice(0, 10);
    if (day < t0 || day > max) throw new HttpErr(400, 'Choose a date within the next 60 days / اگلے 60 دن میں سے تاریخ منتخب کریں'); if (!slot) throw new HttpErr(400, 'Choose morning, afternoon or evening / وقت کا حصہ منتخب کریں');
    if (phone && !/^\+?[0-9 \-]{7,20}$/.test(phone)) throw new HttpErr(400, 'Phone number looks wrong / فون نمبر درست نہیں'); if (mode === 'phone' && !phone) throw new HttpErr(400, 'Phone number is needed for a phone call / فون کے لیے نمبر لکھیں');
    if (store.apptActive(a.id) >= 3) throw new HttpErr(429, 'You already have 3 open requests / آپ کی 3 درخواستیں پہلے سے کھلی ہیں'); if (store.apptCountSince(a.id, Date.now() - 86400000) >= 5) throw new HttpErr(429, 'You can send 5 requests a day / روزانہ 5 درخواستیں بھیج سکتے ہیں');
    if (store.apptDup(a.id, day, slot)) throw new HttpErr(409, 'You already asked for this time / اس وقت کی درخواست پہلے سے موجود ہے');
    const id = store.apptAdd(a.id, { kind, mode, day, slot, phone, note }); store.audit('app:' + a.id, 'appt.ask', String(id), c.ip); A(c, 200, { ok: true, id }); });
  R('GET', '/api/app/appt/mine', null, (c) => { const a = needAcc(c); A(c, 200, { appointments: store.apptMine(a.id).map(apPub) }); });
  R('POST', '/api/app/appt/:id/cancel', null, (c) => { const a = needAcc(c); const id = Number(c.p.id); if (!Number.isInteger(id)) throw new HttpErr(400, 'Bad id'); if (!store.apptCancel(a.id, id)) throw new HttpErr(409, 'This request can no longer be cancelled / یہ درخواست اب منسوخ نہیں ہو سکتی'); store.audit('app:' + a.id, 'appt.cancel', String(id), c.ip); A(c, 200, { ok: true }); });
  R('GET', '/api/appt', 'x', (c) => { const st = c.url.searchParams.get('status') || 'pending'; if (!['all', ...AP_ST].includes(st)) throw new HttpErr(400, 'Bad status'); c.send(200, { appointments: store.apptList(st), counts: store.apptCounts() }); });
  R('POST', '/api/appt/:id/status', 'x', async (c) => { const id = Number(c.p.id), r0 = Number.isInteger(id) && store.apptGet(id); if (!r0) throw new HttpErr(404, 'No such request'); const b = await readJson(c.req, 3000);
    if (!AP_ST.includes(b.status)) throw new HttpErr(400, 'Bad status'); const o = { status: b.status, by: c.s.username };
    if (b.status === 'confirmed') { const d = clean1(b.conf_day, 10), tm = clean1(b.conf_time, 5); if (!dayOk(d)) throw new HttpErr(400, 'Confirm with a valid date'); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(tm)) throw new HttpErr(400, 'Confirm with a time like 16:30'); o.conf_day = d; o.conf_time = tm; }
    if (b.status === 'declined' && clean1(b.staff_note, 400).length < 3) throw new HttpErr(400, 'Write a short reason for the person');
    if (b.staff_note !== undefined) o.staff_note = clean1(b.staff_note, 400); store.apptSet(id, o); if (o.status !== r0.status && (o.status === 'confirmed' || o.status === 'declined')) notifySafe(r0.account_id, 'appt', id, o.status === 'confirmed' ? 'آپ کے وقت کی تصدیق ہو گئی: ' + (o.conf_day || '') + ' ' + (o.conf_time || '') : 'آپ کی وقت کی درخواست پر معذرت؛ تفصیل “میری درخواستیں” میں دیکھیں', o.status === 'confirmed' ? 'Your appointment is confirmed: ' + (o.conf_day || '') + ' ' + (o.conf_time || '') : 'Your appointment request could not be accepted; see “My requests” for details'); store.audit(c.s.username, 'appt.' + b.status, String(id), c.ip); c.send(200, { ok: true }); });
  // ---------- Majlis & Events (staff with permission "events" publish; signed-in people register) ----------
  const evClean = (b) => { const o = { title_ur: clean1(b.title_ur, 150), title_en: clean1(b.title_en, 150), body_ur: clean1(b.body_ur, 4000), body_en: clean1(b.body_en, 4000), day: clean1(b.day, 10), start_time: clean1(b.start_time, 5), end_time: clean1(b.end_time, 5), place: clean1(b.place, 200), city: clean1(b.city, 80), cap: Math.max(0, Math.min(100000, Math.floor(Number(b.cap) || 0))), rsvp: b.rsvp === false || b.rsvp === 0 ? 0 : 1, status: ['draft', 'published', 'cancelled'].includes(b.status) ? b.status : 'draft' };
    if (!o.title_ur && !o.title_en) throw new HttpErr(400, 'Write a title (Urdu or English)'); if (!dayOk(o.day)) throw new HttpErr(400, 'Choose a valid date');
    for (const k of ['start_time', 'end_time']) if (o[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(o[k])) throw new HttpErr(400, 'Time must look like 19:30'); if (o.end_time && !o.start_time) throw new HttpErr(400, 'Give a start time too'); if (o.end_time && o.end_time <= o.start_time) throw new HttpErr(400, 'End time must be after the start time'); return o; };
  const evPub = (e) => ({ id: e.id, title_ur: e.title_ur, title_en: e.title_en, body_ur: e.body_ur, body_en: e.body_en, day: e.day, start_time: e.start_time, end_time: e.end_time, place: e.place, city: e.city, rsvp: !!e.rsvp, cancelled: e.status === 'cancelled', seats_left: e.cap > 0 ? Math.max(0, e.cap - e.seats_taken) : null, full: e.cap > 0 && e.seats_taken >= e.cap });
  R('GET', '/api/app/events', null, (c) => { slow(c, 'EV' + c.ip, 300, 600000); A(c, 200, { events: store.evPublic(today()).map(evPub) }); });
  R('GET', '/api/app/events/mine', null, (c) => { const a = needAcc(c); A(c, 200, { registrations: store.evMine(a.id) }); });
  R('POST', '/api/app/events/:id/rsvp', null, async (c) => { const a = needAcc(c); if (a.status === 'blocked') throw new HttpErr(403, 'This account cannot register / یہ اکاؤنٹ رجسٹر نہیں کر سکتا'); if (sendMail && !a.verified) throw new HttpErr(403, 'Verify your e-mail first / پہلے ای میل کی تصدیق کریں');
    slow(c, 'RV' + a.id, 60, 3600000); const id = Number(c.p.id), e = Number.isInteger(id) && store.evGet(id); if (!e || e.status !== 'published') throw new HttpErr(404, 'Programme not found / پروگرام نہیں ملا'); if (!e.rsvp) throw new HttpErr(409, 'Registration is not needed for this programme / اس پروگرام کے لیے رجسٹریشن ضروری نہیں'); if (e.day < today()) throw new HttpErr(409, 'This programme is over / یہ پروگرام ختم ہو چکا ہے');
    const b = await readJson(c.req, 500); const seats = Math.floor(Number(b.seats == null ? 1 : b.seats)); if (!(seats >= 1 && seats <= 5)) throw new HttpErr(400, 'Seats must be 1 to 5 / نشستیں 1 سے 5 تک');
    const mine = store.evRsvpHas(a.id, id); if (e.cap > 0 && store.evSeats(id) - (mine ? mine.seats : 0) + seats > e.cap) throw new HttpErr(409, 'Not enough seats left / اتنی نشستیں باقی نہیں'); store.evRsvp(a.id, id, seats); store.audit('app:' + a.id, 'event.rsvp', id + ' x' + seats, c.ip); A(c, 200, { ok: true, seats }); });
  R('POST', '/api/app/events/:id/unrsvp', null, (c) => { const a = needAcc(c); const id = Number(c.p.id); if (!Number.isInteger(id)) throw new HttpErr(400, 'Bad id'); if (!store.evUnrsvp(a.id, id)) throw new HttpErr(409, 'You are not registered / آپ رجسٹر نہیں ہیں'); A(c, 200, { ok: true }); });
  R('GET', '/api/events', 'x', (c) => c.send(200, { events: store.evAll() }));
  R('POST', '/api/events', 'x', async (c) => { const o = evClean(await readJson(c.req, 20000)); const id = store.evAdd(o, c.s.username); store.audit(c.s.username, 'event.add', String(id), c.ip); c.send(200, { ok: true, id }); });
  R('PUT', '/api/events/:id', 'x', async (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.evGet(id)) throw new HttpErr(404, 'No such programme'); const o = evClean(await readJson(c.req, 20000)); const e0 = store.evGet(id); const t = store.evSeats(id); if (o.cap > 0 && t > o.cap) throw new HttpErr(409, 'Already ' + t + ' seats are registered; capacity cannot be lower'); const regs = o.status === 'cancelled' && e0.status !== 'cancelled' ? store.evRegistrants(id) : []; store.evUpdate(id, o, c.s.username); for (const rg of regs) notifySafe(rg.account_id, 'event', id, 'پروگرام منسوخ ہو گیا: ' + short(o.title_ur || o.title_en, 60), 'A programme you registered for was cancelled: ' + short(o.title_en || o.title_ur, 60)); store.audit(c.s.username, 'event.' + (o.status !== e0.status ? o.status : 'edit'), String(id), c.ip); c.send(200, { ok: true }); });
  R('DELETE', '/api/events/:id', 'x', (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.evGet(id)) throw new HttpErr(404, 'No such programme'); if (store.evSeats(id) > 0) throw new HttpErr(409, 'People have registered: cancel the programme instead of deleting it'); store.evDelete(id); store.audit(c.s.username, 'event.delete', String(id), c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/events/:id/people', 'x', (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.evGet(id)) throw new HttpErr(404, 'No such programme'); c.send(200, { people: store.evPeople(id) }); });
  // ---------- Live & Media (staff with permission "media" publish; everybody reads) ----------
  const LV_KINDS = ['live', 'video', 'audio', 'link'];
  const lvUrl = (u) => { const v = clean1(u, 500); let x; try { x = new URL(v); } catch { throw new HttpErr(400, 'Link must be a full https:// address'); } if (x.protocol !== 'https:' || x.username || x.password || !x.hostname.includes('.')) throw new HttpErr(400, 'Link must be a full https:// address (no password inside)'); return x.href; };
  const lvClean = (b) => { const o = { kind: LV_KINDS.includes(b.kind) ? b.kind : 'live', title_ur: clean1(b.title_ur, 150), title_en: clean1(b.title_en, 150), note_ur: clean1(b.note_ur, 1000), note_en: clean1(b.note_en, 1000), url: lvUrl(b.url), day: clean1(b.day, 10), start_time: clean1(b.start_time, 5), end_time: clean1(b.end_time, 5), status: ['draft', 'published', 'ended'].includes(b.status) ? b.status : 'draft' };
    if (!o.title_ur && !o.title_en) throw new HttpErr(400, 'Write a title (Urdu or English)'); if (o.day && !dayOk(o.day)) throw new HttpErr(400, 'Choose a valid date'); if (o.kind === 'live' && !o.day) throw new HttpErr(400, 'A live session needs a date');
    for (const k of ['start_time', 'end_time']) if (o[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(o[k])) throw new HttpErr(400, 'Time must look like 19:30'); if ((o.start_time || o.end_time) && !o.day) throw new HttpErr(400, 'Choose a date for the time'); if (o.end_time && !o.start_time) throw new HttpErr(400, 'Give a start time too'); if (o.end_time && o.end_time <= o.start_time) throw new HttpErr(400, 'End time must be after the start time'); return o; };
  R('GET', '/api/app/live', null, (c) => { slow(c, 'LV' + c.ip, 300, 600000); const n = new Date(Date.now() + 5 * 3600000).toISOString(); A(c, 200, { now: n.slice(0, 10) + ' ' + n.slice(11, 16), items: store.lvPublic() }); });
  R('GET', '/api/live', 'x', (c) => c.send(200, { items: store.lvAll() }));
  R('POST', '/api/live', 'x', async (c) => { const o = lvClean(await readJson(c.req, 8000)); const id = store.lvAdd(o, c.s.username); store.audit(c.s.username, 'live.add', String(id), c.ip); c.send(200, { ok: true, id }); });
  R('PUT', '/api/live/:id', 'x', async (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.lvGet(id)) throw new HttpErr(404, 'No such item'); const o = lvClean(await readJson(c.req, 8000)); const e0 = store.lvGet(id); store.lvUpdate(id, o, c.s.username); store.audit(c.s.username, 'live.' + (o.status !== e0.status ? o.status : 'edit'), String(id), c.ip); c.send(200, { ok: true }); });
  R('DELETE', '/api/live/:id', 'x', (c) => { const id = Number(c.p.id); if (!Number.isInteger(id) || !store.lvGet(id)) throw new HttpErr(404, 'No such item'); store.lvDelete(id); store.audit(c.s.username, 'live.delete', String(id), c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/app/inbox', null, (c) => { const a = needAcc(c); A(c, 200, { unread: store.inboxUnread(a.id), items: store.inboxList(a.id).map((r) => ({ id: r.id, kind: r.kind, ref: r.ref, msg_ur: r.msg_ur, msg_en: r.msg_en, created_at: r.created_at, read: r.read_at > 0 })) }); });
  R('POST', '/api/app/inbox/read', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 2000); const ids = b.all === true ? 'all' : (Array.isArray(b.ids) ? b.ids.slice(0, 100).map(Number).filter(Number.isInteger) : []); A(c, 200, { ok: true, changed: store.inboxRead(a.id, ids), unread: store.inboxUnread(a.id) }); });
  R('POST', '/api/app/push-token', null, async (c) => { const a = needAcc(c); slow(c, 'PT' + a.id, 30, 3600000); const b = await readJson(c.req, 6000); const token = clean1(b.token, 4096); if (!/^[A-Za-z0-9_:\-.]{20,4096}$/.test(token)) throw new HttpErr(400, 'Bad device token'); store.pushAdd(a.id, token, b.platform === 'ios' ? 'ios' : 'android'); A(c, 200, { ok: true, push_enabled: !!pushSvc }); });
  R('POST', '/api/app/push-token/remove', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 6000); A(c, 200, { ok: true, removed: store.pushRemove(a.id, clean1(b.token, 4096)) }); });
  R('GET', '/api/notify/status', 'x', (c) => c.send(200, { push_configured: !!pushSvc, project: pushSvc ? pushSvc.project : '', devices: store.pushCount(), messages: store.inboxStats() }));
  R('GET', '/api/app/export', null, (c) => { const a = needAcc(c); slow(c, 'EX' + a.id, 10, 3600000); const iso = (t) => (t ? new Date(t).toISOString() : null); const v = accView(a);
    store.audit('app', 'account.export', mask(a.email), c.ip);
    A(c, 200, { exported_at: new Date().toISOString(), format: 'markaz-account-export-1', account: { name: a.name, email: a.email, phone: a.phone, email_verified: !!a.verified, created_at: iso(a.created_at), last_login: iso(a.last_login), auto_logout: a.idle_min > 0, session_timeout_min: a.idle_min > 0 ? a.idle_min : null },
      membership: { premium: v.premium, expires_at: v.expires_at ? iso(v.expires_at) : null }, signed_in_devices: store.accDeviceList(a.id).map((d, i) => ({ device: 'Device ' + (i + 1), signed_in_at: iso(d.created_at), last_seen: iso(d.last_seen) })),
      appointments: store.apptMine(a.id).map((r) => ({ asked_at: iso(r.created_at), requested_day: r.day, slot: r.slot, mode: r.mode, status: r.status, confirmed_for: r.conf_day ? r.conf_day + ' ' + r.conf_time : '' })),
      notifications: store.inboxList(a.id).map((r) => ({ at: iso(r.created_at), kind: r.kind, message_en: r.msg_en, read: r.read_at > 0 })),
      event_registrations: store.evMine(a.id).map((r) => ({ event_id: r.event_id, seats: r.seats, registered_at: iso(r.created_at) })),
      questions: store.iftaMine(a.id).map((r) => ({ asked_at: iso(r.created_at), category: r.cat, title: r.title, question: r.body, status: r.status, answer: r.answer || '' })),
      note: 'Settings, favourites and counters are stored only on your phone and are not on our server.' }); });
  R('POST', '/api/app/redeem', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 500); slow(c, 'RD' + a.id, 10, 900000); const m = store.redeem(a.id, b.code); store.audit('app', 'account.redeem', `${mask(a.email)} ${m.code}`, c.ip); A(c, 200, { account: accView(store.accountById(a.id)) }); });
  R('POST', '/api/app/delete', null, async (c) => { const a = needAcc(c); const b = await readJson(c.req, 1000); failCheck('DL' + a.id, 5);
    if (!K.verifyPassword(String(b.password || '').slice(0, 100), a.pass)) { failAdd('DL' + a.id); throw new HttpErr(403, 'Password is wrong / پاس ورڈ غلط ہے'); } store.deleteAccount(a.id); store.audit('app', 'account.delete', mask(a.email), c.ip); A(c, 200, { ok: true }); });
  // a book's PDF: a short signed link. free books: read-only link for everyone; premium members get a full link (download allowed); premium-only books need a paid account
  R('POST', '/api/app/pdf-link', null, async (c) => { slow(c, 'PL' + c.ip, 120, 600000); const b = await readJson(c.req, 500); const v = viewer(c);
    const p = store.published(); if (!p) throw new HttpErr(404, 'Nothing published yet'); const sp = MB.split(p.hash, p.output_json); const it = sp.libmap[String(b.k || '')]; if (!it) throw new HttpErr(404, 'Book not found');
    const lockedSec = sp.on && sp.locked.includes('library');
    if ((it.premium || lockedSec) && !v.premium) return A(c, v.kind === 'guest' ? 401 : 403, { error: 'This book is for premium members / یہ کتاب پریمیم ممبران کے لیے ہے', code: v.kind === 'guest' ? 'login' : 'premium' });
    if (!it.name) return A(c, 200, { kind: 'ext', url: it.url });
    const mid = v.premium ? v.member.id : -1; A(c, 200, { kind: 'pdf', mode: v.premium ? 'full' : 'read', url: it.url + MB.pdfQuery(store.signKey, it.name, mid), size: undefined }); });
  // may this request fetch the file? public content, a signed members link, or a signed-in admin
  const allowFile = (c, name) => { const p = store.published(); if (p) { const sp = MB.split(p.hash, p.output_json); if (!sp.on || sp.names.has(name)) return 'public'; }
    const mid = MB.check(store.signKey, name, c.url.searchParams); if (mid > 0 && store.memberOk(store.memberById(mid))) return 'member'; if (mid === -1 && /\.pdf$/.test(name)) return 'reader';
    const t = cookies(c.req)[cookieName]; if (t && store.getSession(t)) return 'admin'; throw new HttpErr(403, 'Members only'); };
  R('GET', '/media/:name', null, (c) => { if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(c.p.name)) throw new HttpErr(404, 'Not found'); const m = store.getMedia(c.p.name); if (!m) throw new HttpErr(404, 'Not found'); const who = allowFile(c, c.p.name);
    c.send(200, Buffer.from(m.data), { 'Content-Type': m.mime, 'Cache-Control': who === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': "default-src 'none'; sandbox" }); });
  R('GET', '/f/:name', null, async (c) => { const m = /^([a-f0-9]{32})\.(mp3|aac|m4a|ogg|wav|flac|pdf|mp4|webm)$/.exec(c.p.name); if (!m || !files) throw new HttpErr(404, 'Not found');
    const f = await files.info(m[1]); if (!f || f.ext !== m[2]) throw new HttpErr(404, 'Not found'); const who = allowFile(c, c.p.name);
    const H = { 'Content-Type': F.KINDS[f.ext], 'Accept-Ranges': 'bytes', 'Cache-Control': f.ext === 'pdf' ? 'private, no-store' : who === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', ...(f.ext === 'pdf' ? { 'Content-Disposition': who !== 'reader' && c.url.searchParams.get('dl') === '1' ? `attachment; filename="book.pdf"; filename*=UTF-8''${encodeURIComponent(String(f.orig || 'book.pdf').replace(/[\r\n"]/g, ''))}` : 'inline' } : { 'Content-Security-Policy': "default-src 'none'; sandbox" }) };
    let s = 0, e = f.size - 1, st = 200; const rg = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range || '');
    if (rg && (rg[1] || rg[2])) { if (rg[1]) { s = Number(rg[1]); if (rg[2]) e = Math.min(Number(rg[2]), f.size - 1); } else { s = Math.max(0, f.size - Number(rg[2])); } if (s > e || s >= f.size) return c.send(416, '', { ...H, 'Content-Range': 'bytes */' + f.size }); st = 206; H['Content-Range'] = `bytes ${s}-${e}/${f.size}`; }
    c.send(st, await files.range(m[1], s, e), H); });
  R('GET', '/health', null, (c) => c.send(200, { ok: true }));

  // ---------- login ----------
  R('POST', '/api/login', null, async (c) => {
    if (limited('L' + c.ip, 20, 10 * 60000)) throw new HttpErr(429, 'Too many attempts. Try again later.');
    const b = await readJson(c.req, 4000); const username = String(b.username || '').slice(0, 64), password = String(b.password || '').slice(0, 200);
    const a = store.adminByName(username); const r = store.checkPassword(a, password);
    if (!r.ok) { if (a && !r.locked && !a.disabled) { const nowLocked = store.failed(a); store.audit(username, nowLocked ? 'login.locked' : 'login.fail', '', c.ip); } else store.audit(username.slice(0, 32), 'login.fail', a ? 'locked/disabled' : 'unknown', c.ip);
      throw new HttpErr(401, 'Wrong username or password, or account is locked'); }
    const pending = store.newPending(a.id); const out = { pending, setup: !a.totp_ok };
    if (!a.totp_ok) Object.assign(out, store.otpauth(a)); // first time: show the secret to enrol the authenticator app
    c.send(200, out);
  });
  R('POST', '/api/login/totp', null, async (c) => {
    if (limited('T' + c.ip, 30, 10 * 60000)) throw new HttpErr(429, 'Too many attempts. Try again later.');
    const b = await readJson(c.req, 2000); const p = store.getPending(b.pending); if (!p) throw new HttpErr(401, 'Login expired. Start again.');
    const a = store.adminById(p.admin_id);
    if (p.tries >= 5 || a.locked_until > Date.now()) { store.dropPending(b.pending); throw new HttpErr(401, 'Too many wrong codes. Start again.'); }
    if (!store.useTotp(a, String(b.code || '').replace(/\s/g, ''))) { store.pendingTry(b.pending); const nowLocked = store.failed(a); store.audit(a.username, nowLocked ? 'totp.locked' : 'totp.fail', '', c.ip); throw new HttpErr(401, 'Wrong code'); }
    store.dropPending(b.pending); store.cleared(a);
    const s = store.newSession(a.id, c.ip, c.req.headers['user-agent']); store.audit(a.username, 'login.ok', '', c.ip);
    c.send(200, { user: { username: a.username, role: a.role, perms: RL.perms(a.role) }, csrf: s.csrf }, { 'Set-Cookie': setCookie(s.token, 43200) });
  });

  // ---------- session ----------

  R('GET', '/api/email-log', 'owner', (c) => { const db = store.db; c.send(200, { on: !!sendMail, notify: !!(opts.notifyEmail !== undefined ? opts.notifyEmail : process.env.ADMIN_NOTIFY_EMAIL), rows: db.prepare('SELECT id,at,to_mask,purpose,ok,error,attempts FROM email_log ORDER BY id DESC LIMIT 200').all(), totals: db.prepare('SELECT count(*) n, sum(ok=1) ok, sum(ok=0) failed, sum(attempts>1) retried FROM email_log').get() }); });

  // ---------- Islamic content verification (human review workflow; nothing here is ever decided by AI) ----------
  const vLabel = (it) => { for (const k of ['h', 't', 'title', 'title_ur', 'title_en', 'q', 'n', 'ar', 'ur', 'x']) { let v = it[k]; if (v && typeof v === 'object') v = v.ur || v.en; if (typeof v === 'string' && v.trim()) return v.trim().replace(/\s+/g, ' ').slice(0, 110); } return '(no title)'; };
  const vList = () => { const o = C.cleanAll(store.getDraft()), V = o.verification.items, out = [], cnt = { pending: 0, review: 0, verified: 0, rejected: 0, published: 0, legacy: 0 };
    for (const sc of C.VSECS) o[sc].forEach((it, i) => { const fp = C.vfp(it), r = V[sc + ':' + fp] || null, vs = r ? r.vs : 'pending'; cnt[vs]++; out.push({ section: sc, i, fp, title: vLabel(it), vs, by: r ? r.by : '', at: r ? r.at : 0, note: r ? r.note : '', src: r ? r.src : {}, hist: r ? r.hist : [], hidden: it.on === false }); });
    return { items: out, counts: cnt, sections: C.VSECS }; };
  R('GET', '/api/verify', 'editor', (c) => { const sc = c.url.searchParams.get('section'), vs = c.url.searchParams.get('vs'), q = (c.url.searchParams.get('q') || '').toLowerCase(); const r = vList(); let it = r.items; if (sc) it = it.filter((x) => x.section === sc); if (vs) it = it.filter((x) => x.vs === vs); if (q) it = it.filter((x) => x.title.toLowerCase().includes(q) || Object.values(x.src).join(' ').toLowerCase().includes(q));
    const page = Math.max(1, Number(c.url.searchParams.get('page')) || 1), per = 50; c.send(200, { counts: r.counts, sections: r.sections, total: it.length, page, per, items: it.slice((page - 1) * per, page * per), can: { approve: RL.can(c.s.role, 'approve'), publish: RL.can(c.s.role, 'publish'), edit: RL.can(c.s.role, 'edit') } }); });
  R('POST', '/api/verify', 'auth', async (c) => { const b = await readJson(c.req, 400000); const sc = String(b.section || ''); if (!C.VSECS.includes(sc)) throw new HttpErr(400, 'Unknown section');
    const fps = Array.isArray(b.fps) ? b.fps.map(String).slice(0, 500) : [String(b.fp || '')]; const to = b.to === undefined ? null : String(b.to); const role = c.s.role;
    if (to && !['pending', 'review', 'verified', 'rejected', 'published'].includes(to)) throw new HttpErr(400, 'Unknown status');
    if (to === 'verified' || to === 'rejected') { if (!RL.can(role, 'approve')) throw new HttpErr(403, 'Only an authorised Islamic reviewer / scholar can verify or reject Islamic content'); }
    else if (to === 'published') { if (!RL.can(role, 'publish')) throw new HttpErr(403, 'Only a publisher can mark verified content as published'); }
    else if (!(RL.can(role, 'edit') || RL.can(role, 'approve'))) throw new HttpErr(403, 'Your role cannot do this');
    const o = C.cleanAll(store.getDraft()), cur = o.verification, items = { ...cur.items }; const have = new Set(o[sc].map((it) => C.vfp(it))); let n = 0; const now = Date.now();
    for (const fp of fps) { if (!/^[a-f0-9]{12}$/.test(fp) || !have.has(fp)) continue; const k = sc + ':' + fp; const old = items[k] || { vs: 'pending', by: '', at: 0, note: '', src: {}, hist: [] }; const nx = { ...old, src: { ...old.src }, hist: old.hist.slice(-19) };
      if (b.src && typeof b.src === 'object') { if (!RL.can(role, 'edit') && !RL.can(role, 'approve')) throw new HttpErr(403, 'Your role cannot edit sources'); for (const f of C.VSRC) if (b.src[f] !== undefined) { const v = String(b.src[f]).slice(0, 500); if (v) nx.src[f] = v; else delete nx.src[f]; } if (!to && (old.vs === 'verified' || old.vs === 'published') && !RL.can(role, 'approve')) nx.vs = 'review'; }
      if (to) { if (to === 'published' && old.vs !== 'verified') { if (fps.length === 1) throw new HttpErr(400, 'Only content that is Verified can be published'); continue; } if (to === 'verified' && !Object.keys(nx.src).length && !(b.allowNoSource === true)) { if (fps.length === 1) throw new HttpErr(400, 'Add the source (book / reference) before verifying'); continue; }
        if (old.vs !== to) nx.hist.push({ vs: old.vs, by: old.by, at: old.at }); nx.vs = to; nx.by = c.s.username; nx.at = now; }
      if (b.note !== undefined) nx.note = String(b.note).slice(0, 500); items[k] = nx; n++; }
    if (!n) throw new HttpErr(400, 'Nothing to change (item not found, not allowed, or source missing)');
    store.putSection('verification', { base: true, items }, c.s.username); store.audit(c.s.username, 'verify.' + (to || 'source'), `${sc} x${n}`, c.ip); c.send(200, { changed: n, status: store.status() }); });

  // ---------- scheduled publishing: publishes the whole current draft at the chosen time (same as pressing Publish) ----------
  let schedRun = null; const schedGet = () => { try { const r = store.db.prepare("SELECT v FROM meta WHERE k='sched_pub'").get(); const a = JSON.parse((r && r.v) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
  const schedSet = (a) => store.db.prepare("INSERT INTO meta(k,v) VALUES('sched_pub',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(a));
  const runSched = () => { const a = schedGet(), n = Date.now(), due = a.filter((x) => x.at <= n); if (!due.length) return; schedSet(a.filter((x) => x.at > n)); for (const x of due) { try { const id = store.publish('scheduler(' + x.by + ')', x.note || 'Scheduled publication'); store.audit('scheduler', 'publish.scheduled', `v${id} planned by ${x.by}`, ''); } catch (e) { store.audit('scheduler', 'publish.scheduled.failed', String(e.message).slice(0, 150), ''); } } };
  const schedTimer = setInterval(runSched, 20000); if (schedTimer.unref) schedTimer.unref(); schedRun = runSched;
  R('GET', '/api/publish-schedule', 'editor', (c) => c.send(200, { items: schedGet().sort((x, y) => x.at - y.at), now: Date.now() }));
  R('POST', '/api/publish-schedule', 'publisher', async (c) => { const b = await readJson(c.req, 2000); const at = Number(b.at); const n = Date.now(); if (!Number.isFinite(at) || at < n + 20000) throw new HttpErr(400, 'Choose a time in the future'); if (at > n + 90 * 864e5) throw new HttpErr(400, 'At most 90 days ahead'); const a = schedGet(); if (a.length >= 30) throw new HttpErr(400, 'Too many scheduled publications (max 30)');
    const it = { id: require('node:crypto').randomBytes(6).toString('hex'), at, by: c.s.username, note: String(b.note || '').slice(0, 200) }; a.push(it); schedSet(a); store.audit(c.s.username, 'publish.schedule', new Date(at).toISOString(), c.ip); c.send(200, { item: it }); });
  R('DELETE', '/api/publish-schedule/:id', 'publisher', (c) => { const a = schedGet(), b = a.filter((x) => x.id !== c.p.id); if (a.length === b.length) throw new HttpErr(404, 'Not found'); schedSet(b); store.audit(c.s.username, 'publish.unschedule', c.p.id, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/roles', 'editor', (c) => c.send(200, { roles: Object.entries(RL.ROLES).map(([id, r]) => ({ id, label: r.label, info: r.info, perms: r.perms })), perms: RL.P }));
  R('GET', '/api/dashboard', 'editor', (c) => {
    const db = store.db, one = (sql, ...a) => db.prepare(sql).get(...a), D = 864e5, now = Date.now();
    const draft = store.getDraft(), pubRow = store.published(); let prev = {}; try { prev = store.preview(); } catch {} const pub = pubRow ? JSON.parse(pubRow.output_json) : null;
    const sections = Object.keys(draft).filter((k) => k !== 'protect' && k !== 'verification' && !k.startsWith('_')).map((k) => { const d = draft[k], p = pub ? pub[k] : undefined; const n = (v) => Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : (v ? 1 : 0)); return { k, draft: n(d), published: n(p), changed: pub ? JSON.stringify(prev[k]) !== JSON.stringify(p) : JSON.stringify(prev[k]) !== JSON.stringify(C.clean(k, C.DEFAULTS[k])) }; });
    const lists = sections.filter((x) => Array.isArray(draft[x.k]));
    let books = 0; try { books = (draft.library || []).length; } catch {}
    const cats = ['library_categories', 'media_categories', 'dua_categories', 'ibadat_groups', 'hamd_groups', 'naat_groups', 'seerat_groups', 'rabbana_groups', 'qasas_groups', 'fatawa_groups', 'tabeer_groups', 'ijazat_groups', 'articles_groups'].reduce((a, k) => a + (Array.isArray(draft[k]) ? draft[k].length : 0), 0);
    const acc = { total: one('SELECT count(*) c FROM accounts').c, verified: one('SELECT count(*) c FROM accounts WHERE verified=1').c, blocked: one("SELECT count(*) c FROM accounts WHERE status='blocked'").c, active30: one('SELECT count(*) c FROM accounts WHERE last_login>?', now - 30 * D).c, new7: one('SELECT count(*) c FROM accounts WHERE created_at>?', now - 7 * D).c };
    acc.premium = store.listAccounts('').filter((a) => a.premium).length;
    let email = { sent: 0, failed: 0, last: null }; try { email = { sent: one('SELECT count(*) c FROM email_log WHERE ok=1').c, failed: one('SELECT count(*) c FROM email_log WHERE ok=0').c, last: one('SELECT at,ok,error FROM email_log ORDER BY id DESC LIMIT 1') || null }; } catch {}
    const health = { database: 'ok', integrity: one('PRAGMA quick_check').quick_check, foreign_keys: db.prepare('PRAGMA foreign_key_check').all().length === 0, audit_chain: store.auditVerify ? store.auditVerify() : null, email_on: !!sendMail, backup: opts.backup && opts.backup.enabled ? 'on' : 'off', node: process.version, uptime_s: Math.round(process.uptime()), rss_mb: Math.round(process.memoryUsage().rss / 1048576) };
    c.send(200, { verification: vList().counts, scheduled: schedGet().length, admins: one('SELECT count(*) c, sum(disabled=0) a FROM admins'), accounts: acc, content: { sections: sections.length, lists: lists.length, published_items: lists.reduce((a, x) => a + x.published, 0), draft_items: lists.reduce((a, x) => a + x.draft, 0), pending: sections.filter((x) => x.changed).map((x) => x.k), books, categories: cats, version: pubRow ? pubRow.id : null }, recent_activity: store.auditList(8, 0), recent_updates: db.prepare('SELECT section,updated_by,updated_at FROM drafts ORDER BY updated_at DESC LIMIT 8').all(), email, health });
  });
  R('GET', '/api/me', 'auth', (c) => c.send(200, { user: { username: c.s.username, role: c.s.role, perms: RL.perms(c.s.role) }, csrf: c.s.csrf }));
  R('POST', '/api/logout', 'auth', (c) => { store.dropSession(c.token); store.audit(c.s.username, 'logout', '', c.ip); c.send(200, { ok: true }, { 'Set-Cookie': setCookie('', 0) }); });
  R('POST', '/api/me/password', 'auth', async (c) => { if (limited('P' + c.s.admin_id, 10, 3600000)) throw new HttpErr(429, 'Too many attempts');
    const b = await readJson(c.req, 2000); const a = store.adminById(c.s.admin_id);
    if (!K.verifyPassword(String(b.current || ''), a.pw_hash)) throw new HttpErr(403, 'Current password is wrong');
    store.setPassword(a.id, String(b.next || '')); store.audit(a.username, 'password.change', '', c.ip);
    const s = store.newSession(a.id, c.ip, c.req.headers['user-agent']); c.send(200, { ok: true, csrf: s.csrf }, { 'Set-Cookie': setCookie(s.token, 43200) }); });

  // ---------- content ----------
  R('GET', '/api/draft', 'editor', (c) => c.send(200, { draft: store.getDraft(), meta: store.draftMeta(), status: store.status() }));
  R('POST', '/api/fatawa/import', 'editor', async (c) => { const FI = require('./fatawa_import'); const d = store.getDraft(); const m = FI.merge(d.fatawa || []); const g = d.fatawa_groups || []; const ids = new Set(g.map((x) => x.id)); const g2 = g.concat(m.groups.filter((x) => !ids.has(x.id)));
    store.putSection('fatawa', m.items, c.s.username); store.putSection('fatawa_groups', g2, c.s.username); store.audit(c.s.username, 'fatawa.import', `added ${m.added}, updated ${m.updated}, duplicates skipped ${m.skipped - m.updated}, total ${m.items.length}`, c.ip); c.send(200, { added: m.added, updated: m.updated, skipped: m.skipped, total: m.items.length, status: store.status() }); });
  // ---- FAQ bulk import (same faq section, same draft; nothing here publishes) ----
  const FQ = require('./faq');
  R('POST', '/api/faq/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const name = String(b.name || ''); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 5000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? r : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); } // "re-check" after the administrator corrected records in the preview
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received');
    let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); }
    if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)');
    try { objs = FQ.parseFile(name, buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().faq || []; const recs = FQ.analyze(objs, existing, { allowOneLanguage: !!b.allowOneLanguage });
    const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), duplicate: n('duplicate'), repeat: n('repeat'), existing: existing.length, records: recs, max: FQ.MAX_TOTAL }); });
  R('POST', '/api/faq/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['faq'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The FAQ list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().faq || []; let m; try { m = FQ.merge(existing, items, { allowOneLanguage: !!b.allowOneLanguage }); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false };
      const r = store.putSection('faq', m.list, c.s.username, { force: true }); // one write = all or nothing; the old list is kept in History
      store.audit(c.s.username, 'faq.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, total: m.list.length }), c.ip); return { ...m, saved: true, updated_at: r && r.updated_at }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, total: out.list.length, saved: out.saved, updated_at: (store.draftMeta()['faq'] || {}).updated_at || 0, status: store.status() }); });
  R('GET', '/api/faq/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('faq.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/faq/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'faq-import-template.csv', data: Buffer.from(FQ.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'faq-import-template.json', data: Buffer.from(FQ.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'faq-import-template.xlsx', data: FQ.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  // ---- Ibadaat & Arkan-e-Deen bulk import (same draft section `ibadat`; never publishes) ----
  const IBI = require('./ibimport');
  const ibCats = () => store.getDraft().ibadat_groups || [];
  R('POST', '/api/ibadat/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 5000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, group: r.group_given || r.group } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)');
      try { objs = IBI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().ibadat || []; const recs = IBI.analyze(objs, existing, ibCats()); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: IBI.MAX_TOTAL, categories: IBI.allCats(ibCats()) }); });
  R('POST', '/api/ibadat/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['ibadat'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The Ibadaat list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().ibadat || []; let m; try { m = IBI.merge(existing, items.map((x) => ({ ...x, group: x.group_given || x.group })), ibCats()); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false };
      store.putSection('ibadat', m.list, c.s.username, { force: true }); // one write = all or nothing; the old list stays in History
      store.audit(c.s.username, 'ibadat.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, updated_at: (store.draftMeta()['ibadat'] || {}).updated_at || 0, status: store.status() }); });
  R('GET', '/api/ibadat/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('ibadat.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/ibadat/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'ibadat-import-template.csv', data: Buffer.from(IBI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'ibadat-import-template.json', data: Buffer.from(IBI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'ibadat-import-template.xlsx', data: IBI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  // ---- Chehal Hadees bulk import (draft section `chehal_hadees`; never publishes; imported hadith are UNPUBLISHED unless the file says enabled) ----
  const HDI = require('./hdimport');
  R('POST', '/api/hadees/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 2000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, order: r.order, on: r.on } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)'); try { objs = HDI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().chehal_hadees || []; const recs = HDI.analyze(objs, existing); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: HDI.MAX_TOTAL }); });
  R('POST', '/api/hadees/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['chehal_hadees'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The hadith list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().chehal_hadees || []; let m; try { m = HDI.merge(existing, items); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false }; store.putSection('chehal_hadees', m.list, c.s.username, { force: true });
      store.audit(c.s.username, 'hadees.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, status: store.status() }); });
  R('GET', '/api/hadees/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('hadees.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/hadees/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'chehal-hadees-template.csv', data: Buffer.from(HDI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'chehal-hadees-template.json', data: Buffer.from(HDI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'chehal-hadees-template.xlsx', data: HDI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  // ---- Daily messages bulk import (draft section `daily_messages`; never publishes; imported messages are HIDDEN unless the file says enabled) ----
  const DMI = require('./dmimport');
  R('POST', '/api/messages/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 2000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, order: r.order, on: r.on } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)'); try { objs = DMI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().daily_messages || []; const recs = DMI.analyze(objs, existing); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: DMI.MAX_TOTAL }); });
  R('POST', '/api/messages/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['daily_messages'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The messages list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().daily_messages || []; let m; try { m = DMI.merge(existing, items); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false }; store.putSection('daily_messages', m.list, c.s.username, { force: true });
      store.audit(c.s.username, 'messages.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, status: store.status() }); });
  R('GET', '/api/messages/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('messages.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/messages/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'daily-messages-template.csv', data: Buffer.from(DMI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'daily-messages-template.json', data: Buffer.from(DMI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'daily-messages-template.xlsx', data: DMI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  // ---- Wazaif bulk import (draft section `wazaif`; never publishes; a wazifa is verified only if it names its source) ----
  const WZI = require('./wzimport');
  R('POST', '/api/wazaif/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 2000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, order: r.order, on: r.on } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)'); try { objs = WZI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().wazaif || []; const recs = WZI.analyze(objs, existing); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: WZI.MAX_TOTAL }); });
  R('POST', '/api/wazaif/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['wazaif'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The wazaif list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().wazaif || []; let m; try { m = WZI.merge(existing, items); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false }; store.putSection('wazaif', m.list, c.s.username, { force: true });
      store.audit(c.s.username, 'wazaif.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, status: store.status() }); });
  R('GET', '/api/wazaif/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('wazaif.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/wazaif/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'wazaif-template.csv', data: Buffer.from(WZI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'wazaif-template.json', data: Buffer.from(WZI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'wazaif-template.xlsx', data: WZI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  // ---- Audio duas bulk import (draft section `audio_duas`; never publishes; imported rows are HIDDEN unless the file says enabled) ----
  const ADI = require('./adimport'); const ANI = require('./anbimport');
  R('POST', '/api/audioduas/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 2000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, order: r.order, on: r.on } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)'); try { objs = ADI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().audio_duas || []; const recs = ADI.analyze(objs, existing); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: ADI.MAX_TOTAL }); });
  R('POST', '/api/audioduas/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['audio_duas'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The audio duas list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().audio_duas || []; let m; try { m = ADI.merge(existing, items); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false }; store.putSection('audio_duas', m.list, c.s.username, { force: true });
      store.audit(c.s.username, 'audioduas.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, status: store.status() }); });
  R('GET', '/api/audioduas/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('audioduas.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/audioduas/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'audio-duas-template.csv', data: Buffer.from(ADI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'audio-duas-template.json', data: Buffer.from(ADI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'audio-duas-template.xlsx', data: ADI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  R('POST', '/api/anbiya/import/parse', 'editor', async (c) => { const b = await readJson(c.req, 25e6); let objs;
    if (Array.isArray(b.records)) { if (b.records.length > 2000) throw new HttpErr(400, 'Too many records'); objs = b.records.map((r, i) => ({ ...(r && typeof r === 'object' ? { ...r, order: r.order, on: r.on } : { _bad: 'Item is not an object' }), _row: (r && r.row) || i + 1 })); }
    else { if (typeof b.data !== 'string' || !b.data) throw new HttpErr(400, 'No file received'); let buf; try { buf = Buffer.from(b.data, 'base64'); } catch { throw new HttpErr(400, 'Bad file data'); } if (buf.length > 18e6) throw new HttpErr(413, 'File too large (max 18 MB)'); try { objs = ANI.parseFile(String(b.name || ''), buf); } catch (e) { throw new HttpErr(400, e.message); } }
    const existing = store.getDraft().anbiya || []; const recs = ANI.analyze(objs, existing); const n = (st) => recs.filter((r) => r.status === st).length;
    c.send(200, { total: recs.length, ok: n('ok'), invalid: n('invalid'), same: n('same'), conflict: n('conflict'), repeat: n('repeat'), existing: existing.length, records: recs, max: ANI.MAX_TOTAL }); });
  R('POST', '/api/anbiya/import/commit', 'editor', async (c) => { const b = await readJson(c.req, 25e6); const items = Array.isArray(b.items) ? b.items : null; if (!items || !items.length) throw new HttpErr(400, 'Nothing selected to import');
    if (b.base !== undefined && b.base !== null) { const cur = (store.draftMeta()['anbiya'] || {}).updated_at || 0; if (Number(b.base) !== cur) throw new HttpErr(409, 'The prophets list was changed in another tab or by another admin after you opened it. Nothing was imported. Reload the page and import again.'); }
    const out = store.tx(() => { const existing = store.getDraft().anbiya || []; let m; try { m = ANI.merge(existing, items); } catch (e) { throw new HttpErr(400, e.message); }
      if (m.invalid) throw new HttpErr(400, `${m.invalid} record(s) are invalid, nothing was imported. ` + m.errors.slice(0, 3).join(' | '));
      if (!m.added && !m.updated) return { ...m, saved: false }; store.putSection('anbiya', m.list, c.s.username, { force: true });
      store.audit(c.s.username, 'anbiya.import', JSON.stringify({ file: String(b.file || '').slice(0, 120), added: m.added, updated: m.updated, skipped: m.skipped, prevented: m.prevented, total: m.list.length }), c.ip); return { ...m, saved: true }; });
    c.send(200, { added: out.added, updated: out.updated, skipped: out.skipped, prevented: out.prevented, total: out.list.length, saved: out.saved, status: store.status() }); });
  R('GET', '/api/anbiya/imports', 'editor', (c) => c.send(200, { rows: store.auditByAction('anbiya.import', 50).map((r) => { let d = {}; try { d = JSON.parse(r.detail); } catch {} return { id: r.id, at: r.at, by: r.actor, ...d }; }) }));
  R('GET', '/api/anbiya/template', 'editor', (c) => { const f = c.url.searchParams.get('f'); if (f === 'csv') return c.send(200, { name: 'anbiya-template.csv', data: Buffer.from(ANI.templateCsv()).toString('base64') }); if (f === 'json') return c.send(200, { name: 'anbiya-template.json', data: Buffer.from(ANI.templateJson()).toString('base64') }); if (f === 'xlsx') return c.send(200, { name: 'anbiya-template.xlsx', data: ANI.templateXlsx().toString('base64') }); throw new HttpErr(400, 'f must be xlsx, csv or json'); });
  R('POST', '/api/duas/import', 'editor', async (c) => { const DI = require('./duas_import'); const m = DI.merge(store.getDraft().duas || []); store.putSection('duas', m.items, c.s.username); store.audit(c.s.username, 'duas.import', `added ${m.added}, duplicates skipped ${m.skipped}, total ${m.items.length}`, c.ip); c.send(200, { added: m.added, skipped: m.skipped, total: m.items.length, status: store.status() }); });
  R('PUT', '/api/draft/:section', 'editor', async (c) => { if (!C.NAMES.includes(c.p.section)) throw new HttpErr(404, 'Unknown section'); if (c.p.section === 'verification') throw new HttpErr(403, 'Verification status is changed only on the Verification page, by an authorised reviewer'); if (c.p.section === 'protect' && !RL.can(c.s.role, 'premium')) throw new HttpErr(403, 'Your role cannot change the Premium / security settings');
    const b = await readJson(c.req, 4e6);
    if (c.p.section === 'hijri_anchors') C.hijriAnchorsCheck(C.clean('hijri_anchors', b.value)); // a wrong month start is refused at save time, with an explanation
    // lost-update guard: the page says which version of this section it opened; if another tab / admin saved since, refuse instead of silently overwriting
    if (b.base !== undefined && Number(b.base) !== (((store.draftMeta()[c.p.section]) || {}).updated_at || 0)) throw new HttpErr(409, 'This section was changed in another tab or by another admin after you opened it. Nothing was overwritten. Reload the page to see the latest, then make your change again.');
    const v = store.putSection(c.p.section, b.value, c.s.username); store.audit(c.s.username, 'draft.save', c.p.section, c.ip); c.send(200, { value: v, status: store.status(), updated_at: ((store.draftMeta()[c.p.section]) || {}).updated_at || 0 }); });
  R('GET', '/api/draft/:section/revisions', 'editor', (c) => { if (!C.NAMES.includes(c.p.section)) throw new HttpErr(404, 'Unknown section'); c.send(200, { revisions: store.revisions(c.p.section) }); });
  R('POST', '/api/draft/:section/restore', 'editor', async (c) => { if (!C.NAMES.includes(c.p.section)) throw new HttpErr(404, 'Unknown section'); const b = await readJson(c.req, 1000); const v = store.restoreRevision(c.p.section, b.id, c.s.username); store.audit(c.s.username, 'draft.restore', `${c.p.section} #${Number(b.id) || 0}`, c.ip); c.send(200, { value: v, status: store.status(), updated_at: ((store.draftMeta()[c.p.section]) || {}).updated_at || 0 }); });
  R('GET', '/api/trash', 'owner', (c) => c.send(200, { items: store.trashList() }));
  R('POST', '/api/trash/:id/restore', 'owner', (c) => { const r = store.trashRestore(c.p.id, c.s.username); store.audit(c.s.username, 'trash.restore', `${r.kind}: ${r.label}`, c.ip); c.send(200, { ok: true, ...r }); });
  R('GET', '/api/preview', 'editor', (c) => { try { c.send(200, store.preview()); } catch (e) { throw new HttpErr(400, e.message); } });
  R('POST', '/api/publish', 'publisher', async (c) => { const b = await readJson(c.req, 5000); let id; try { id = store.publish(c.s.username, b.note); } catch (e) { throw new HttpErr(400, 'Cannot publish: ' + e.message); }
    store.audit(c.s.username, 'publish', `v${id} ${String(b.note || '').slice(0, 100)}`, c.ip); c.send(200, { id, status: store.status() }); });
  R('GET', '/api/versions', 'editor', (c) => c.send(200, { versions: store.versions() }));
  R('POST', '/api/versions/:id/rollback', 'publisher', (c) => { const id = store.rollback(Number(c.p.id), c.s.username); store.audit(c.s.username, 'rollback', `to v${c.p.id} -> v${id}`, c.ip); c.send(200, { id, status: store.status() }); });
  R('GET', '/api/versions/:id/download', 'editor', (c) => { const v = store.version(Number(c.p.id)); if (!v) throw new HttpErr(404, 'Not found'); c.send(200, v.output_json, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="content-v${v.id}.json"` }); });
  R('GET', '/api/backup-status', 'publisher', async (c) => { const o = { ...(opts.backup && opts.backup.enabled ? { enabled: true, ...opts.backup.info } : { enabled: false }), filesKind: files ? files.kind : 'none' };
    // data of this site filed under ANOTHER copy name (address / SNAPSHOT_KEY changed) looks "deleted" but is still in MySQL: say so, with the name to use
    try { const P = opts.persist; if (P && P.pool) { const [fl] = await P.pool.query('SELECT app, COUNT(*) AS c FROM markaz_files WHERE app <> ? GROUP BY app', [P.key]); const [sn] = await P.pool.query("SELECT k, LENGTH(bytes) AS n FROM markaz_snapshots WHERE k NOT LIKE '%#%' AND k NOT LIKE '%~prev' AND k <> ?", [P.key]); o.current = P.key; o.otherFiles = fl.map((r) => ({ key: r.app, count: Number(r.c) })); o.otherCopies = sn.map((r) => ({ key: r.k, bytes: Number(r.n) })); } } catch {}
    c.send(200, o); });
  // Shows every copy that exists in MySQL, so data that "disappeared" because the copy name changed (PUBLIC_URL / SNAPSHOT_KEY) can be found again.
  R('GET', '/api/storage-report', 'publisher', async (c) => { const P = opts.persist; if (!P || !P.pool) return c.send(200, { enabled: false });
    const [snaps] = await P.pool.query("SELECT k, saved_at, LENGTH(bytes) AS n FROM markaz_snapshots WHERE k NOT LIKE '%#%' ORDER BY saved_at DESC LIMIT 50");
    let fl = []; try { [fl] = await P.pool.query('SELECT app, COUNT(*) AS c, COALESCE(SUM(size),0) AS s, MAX(saved_at) AS m FROM markaz_files GROUP BY app'); } catch {}
    let bak = []; try { const dd = opts.dataDir || process.env.DATA_DIR || require('node:path').join(__dirname, '..', 'data'); bak = require('node:fs').readdirSync(dd).filter((n) => /\.bak$/.test(n)).map((n) => ({ name: n, mb: Math.round(require('node:fs').statSync(require('node:path').join(dd, n)).size / 1048576 * 10) / 10 })); } catch {}
    c.send(200, { enabled: true, safetyCopies: bak, prevRun: (opts.backup && opts.backup.prevRun) || null, nowMb: Math.round(process.memoryUsage().rss / 1048576), current: P.key, copies: snaps.map((r) => ({ key: r.k, savedAt: Number(r.saved_at), bytes: Number(r.n) })), files: fl.map((r) => ({ key: r.app, count: Number(r.c), bytes: Number(r.s), newest: Number(r.m) })) }); });
  R('POST', '/api/backup-now', 'publisher', async (c) => { if (!opts.backup || !opts.backup.enabled) throw new HttpErr(400, 'MySQL backup is not enabled on this server'); await opts.backup.now(); store.audit(c.s.username, 'backup.now', '', c.ip); c.send(200, { enabled: true, ...opts.backup.info }); });
  R('POST', '/api/import', 'publisher', async (c) => { store.safetyCopy && store.safetyCopy('import'); const b = await readJson(c.req, 450e6); const o = b.content; if (!o || typeof o !== 'object' || Array.isArray(o)) throw new HttpErr(400, 'This is not a backup file');
    const known = C.NAMES.filter((n) => o[n] !== undefined); if (!known.length) throw new HttpErr(400, 'No content found in this file');
    for (const n of known) o[n] = relLinks(o[n]);
    store.importAll(o, c.s.username); let imgs = 0, skipped = 0;
    for (const m of Array.isArray(o.__media) ? o.__media : []) { try { if (!m || !/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(String(m.name))) { skipped++; continue; } const buf = Buffer.from(String(m.b64 || ''), 'base64'); const t = mediaType(buf); if (!buf.length || !t || !String(m.name).endsWith('.' + t[1])) { skipped++; continue; } if (!store.getMedia(m.name)) { store.addMedia(m.name, t[0], buf, m.orig, c.s.username); imgs++; } } catch { skipped++; } }
    store.audit(c.s.username, 'import', known.length + ' sections and ' + imgs + ' images restored from a backup file', c.ip); c.send(200, { ok: true, sections: known.length, images: imgs, imagesSkipped: skipped, status: store.status() }); });
  // Full backup: all draft content PLUS the gallery/other images themselves (the plain export only lists image names, so a restore on a new install lost the pictures)
  R('GET', '/api/export-full', 'editor', (c) => { if (store.mediaBytes() > 80e6) throw new HttpErr(413, 'The images are too big for a single .json file (over 80 MB). Use "Download COMPLETE backup" (.mkbk): it streams everything.'); const o = store.preview({ keepHidden: true }); o.__media = store.listMedia().map((m) => { const r = store.getMedia(m.name); return { name: m.name, mime: m.mime, orig: m.orig || '', b64: Buffer.from(r.data).toString('base64') }; }); c.send(200, JSON.stringify(o), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="markaz-full-backup.json"' }); });
  // COMPLETE backup: one streamed file (.mkbk) holding every image, every audio / video / PDF file and all draft content. Nothing is held in memory but one file at a time.
  // Layout: "MKBK1\n" then records [4-byte header length][header JSON][data bytes]; types media, file, content, end (content is applied last, only if the file is complete).
  R('GET', '/api/backup-all', 'editor', async (c) => { const res = c.res; res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="markaz-complete-backup-' + new Date().toISOString().slice(0, 10) + '.mkbk"', 'Cache-Control': 'no-store' });
    const w = (b) => res.write(b) ? null : new Promise((ok) => res.once('drain', ok)); const rec = (h, data) => { const hb = Buffer.from(JSON.stringify({ ...h, len: data ? data.length : 0 })), l = Buffer.alloc(4); l.writeUInt32BE(hb.length); return Buffer.concat([l, hb]); };
    try { await w('MKBK1\n');
      for (const m of store.listMedia()) { const r = store.getMedia(m.name), d = Buffer.from(r.data); await w(rec({ t: 'media', name: m.name, mime: m.mime, orig: m.orig || '' }, d)); await w(d); }
      let nf = 0; if (files) for (const f of await files.list({ all: true })) { const hb = rec({ t: 'file', id: f.id, ext: f.ext, orig: f.orig || '' }, { length: f.size }); await w(hb); for (let o = 0; o < f.size; o += 4194304) await w(await files.range(f.id, o, Math.min(o + 4194304, f.size) - 1)); nf++; }
      const cj = Buffer.from(JSON.stringify(store.preview({ keepHidden: true }))); await w(rec({ t: 'content' }, cj)); await w(cj); await w(rec({ t: 'end', files: nf })); store.audit(c.s.username, 'backup.complete', nf + ' files', c.ip); res.end(); }
    catch (e) { res.destroy(e); } });
  // Big files (over 64 MB) are restored in resumable 64 MB parts so no single request is long enough for a hosting proxy to cut.
  R('POST', '/api/restore-part', 'publisher', async (c) => { if (!files) throw new HttpErr(400, 'File storage is not available'); const q = c.url.searchParams; const id = String(q.get('id') || ''), ext = String(q.get('ext') || ''), off = Number(q.get('off')), total = Number(q.get('total')), last = q.get('last') === '1';
    if (!/^[a-f0-9]{32}$/.test(id) || !F.KINDS[ext] || !Number.isInteger(off) || off < 0 || off % 1048576 || !Number.isFinite(total) || total <= 0) throw new HttpErr(400, 'Bad part request');
    const body = await readBody(c.req, 80 * 1048576); if (!body.length) throw new HttpErr(400, 'Empty part'); if (off + body.length > total) throw new HttpErr(400, 'Part is larger than the file');
    if (await files.info(id)) return c.send(200, { ok: true, skipped: true });
    if (off === 0 && F.sniff(body.subarray(0, 4096)) !== ext) throw new HttpErr(400, 'This part is not a real ' + ext + ' file');
    const orig = String(q.get('orig') || '').replace(/[\u0000-\u001f<>"\\]/g, '').slice(0, 150); globalThis.__act = 'restore big file ' + Math.floor((off + body.length) * 100 / total) + '%';
    await files.writePart(id, off, body); if (last) { try { await files.finishPart(id, { ext, orig, by: c.s.username }, total); } catch (e) { throw new HttpErr(400, e.message); } store.audit(c.s.username, 'restore.file', `${id}.${ext} ${(total / 1048576).toFixed(1)}MB`, c.ip); console.log('RESTORE big file done ' + id + ' ' + Math.round(total / 1048576) + ' MB'); }
    globalThis.__act = ''; c.send(200, { ok: true, done: last }); });
  R('POST', '/api/restore-all', 'publisher', async (c) => { store.safetyCopy && store.safetyCopy('restore-all'); store.snapPaused = (store.snapPaused || 0) + 1; globalThis.__act = 'restore 0%'; globalThis.__snapAfterMedia = false; // no MySQL database copy while restoring (each copy of a growing database was heavy); one copy is made when the restore ends
    console.log('RESTORE request start, ' + Math.round(Number(c.req.headers['content-length'] || 0) / 1048576) + ' MB' + (c.url.searchParams.get('part') === '1' ? ' (part)' : ''));
    try { return await (async () => { const it = c.req[Symbol.asyncIterator](); let buf = Buffer.alloc(0), done = false;
    let got = 0; const TOT = Number(c.req.headers['content-length'] || 0); const prog = (k) => { got += k; if (TOT) globalThis.__act = 'restore ' + Math.floor(got * 100 / TOT) + '%'; };
    const need = async (n) => { const parts = [buf]; let have = buf.length; while (have < n && !done) { const r = await it.next(); if (r.done) { done = true; break; } parts.push(r.value); have += r.value.length; prog(r.value.length); } const all = parts.length > 1 ? Buffer.concat(parts) : buf; if (all.length < n) throw new HttpErr(400, 'This backup file is incomplete (cut short). Nothing from the text content was applied.'); buf = all.subarray(n); return all.subarray(0, n); };
    // up to `max` bytes without gluing pieces together (used for big files, so memory stays small)
    const pull = async (max) => { if (!buf.length) { const r = await it.next(); if (r.done) { done = true; throw new HttpErr(400, 'This backup file is incomplete (cut short). Nothing from the text content was applied.'); } buf = r.value; prog(r.value.length); } const out = buf.subarray(0, max); buf = buf.subarray(out.length); return out; };
    if ((await need(6)).toString('latin1') !== 'MKBK1\n') throw new HttpErr(400, 'This is not a complete-backup (.mkbk) file');
    let imgs = 0, fls = 0, skipped = 0, content = null, ended = false;
    const partial = c.url.searchParams.get('part') === '1'; // one part of a multi-request restore: running out of data is normal here; the text content is applied by the last request only
    while (!ended) { if (partial) { if (!buf.length && !done) { const r0 = await it.next(); if (r0.done) done = true; else buf = r0.value; } if (!buf.length && done) break; } const hl = (await need(4)).readUInt32BE(0); if (hl > 65536) throw new HttpErr(400, 'Damaged backup file'); const h = JSON.parse((await need(hl)).toString('utf8')); if ((h.t === 'file' || h.t === 'content') && imgs && !globalThis.__snapAfterMedia) { globalThis.__snapAfterMedia = true; try { if (opts.backup && opts.backup.enabled) await opts.backup.now(); } catch {} } // pictures are saved to MySQL once, before the long audio/video part
      if (h.t === 'file') { // streamed: a 500 MB video never sits in memory
        let left = Number(h.len) || 0; const head = left ? await need(Math.min(4096, left)) : Buffer.alloc(0); left -= head.length; const ext = F.sniff(head); let w = null;
        if (files && /^[a-f0-9]{32}$/.test(String(h.id)) && ext && ext === h.ext && !(await files.info(h.id))) w = await files.putStream({ id: h.id, ext, orig: String(h.orig || '').slice(0, 150), by: c.s.username });
        try { if (w) await w.write(head); while (left > 0) { const part = await pull(Math.min(left, 4 * 1048576)); left -= part.length; if (w) await w.write(part); } if (w) await w.finish(); } catch (e) { if (w) await w.abort(); throw e; }
        if (w) fls++; else if (!(files && /^[a-f0-9]{32}$/.test(String(h.id)) && ext && ext === h.ext)) skipped++; continue; }
      const data = h.len ? await need(h.len) : Buffer.alloc(0);
      if (h.t === 'media') { const t = mediaType(data); if (/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(String(h.name)) && t && String(h.name).endsWith('.' + t[1])) { if (!store.getMedia(h.name)) { store.addMedia(h.name, t[0], data, h.orig, c.s.username); imgs++; } } else skipped++; }
      else if (h.t === 'content') content = JSON.parse(data.toString('utf8'));
      else if (h.t === 'end') ended = true; else throw new HttpErr(400, 'Unknown record in backup file'); }
    let sections = 0; if (content && typeof content === 'object') { const known = C.NAMES.filter((n) => content[n] !== undefined); for (const n of known) content[n] = relLinks(content[n]); store.importAll(content, c.s.username); sections = known.length; }
    store.audit(c.s.username, 'restore.complete', `${sections} sections, ${imgs} images, ${fls} files`, c.ip); console.log(`RESTORE request done: ${sections} sections, ${imgs} images, ${fls} files, ${skipped} skipped`); c.send(200, { ok: true, sections, images: imgs, files: fls, skipped, status: store.status() }); })(); } catch (e) { console.log('RESTORE request FAILED: ' + (e && e.message)); throw e; } finally { store.snapPaused = Math.max(0, (store.snapPaused || 1) - 1); globalThis.__act = ''; } });
  R('GET', '/api/export', 'editor', (c) => { c.send(200, JSON.stringify(store.preview({ keepHidden: true }), null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="content-draft.json"' }); });

  // ---------- media ----------
  R('GET', '/api/media', 'editor', (c) => c.send(200, { media: store.listMedia().map((m) => ({ ...m, url: '/media/' + m.name })) }));
  R('POST', '/api/media', 'editor', async (c) => { const b = await readJson(c.req, 150e6); const raw = String(b.data || '').replace(/^data:[^,]*,/, '');
    const buf = Buffer.from(raw, 'base64'); if (!buf.length) throw new HttpErr(400, 'Empty image');
    const IMGMAX = (Number(process.env.MAX_IMAGES_MB) || 200) * 1048576; if (store.mediaBytes() + buf.length > IMGMAX) throw new HttpErr(413, `Gallery images are kept inside the database, which is saved to MySQL as a whole. They would exceed ${IMGMAX / 1048576} MB in total. Make the pictures smaller (about 1 MB each is plenty for a phone) or delete old ones. Audio, video and PDF files have no such limit.`);
    const t = mediaType(buf); if (!t) throw new HttpErr(400, 'Only real JPG, PNG or WebP images are accepted');
    const name = crypto.randomBytes(16).toString('hex') + '.' + t[1]; store.addMedia(name, t[0], buf, b.name, c.s.username); store.audit(c.s.username, 'media.upload', name, c.ip); c.send(200, { name, url: '/media/' + name }); });
  R('DELETE', '/api/media/:name', 'publisher', (c) => { if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(c.p.name)) throw new HttpErr(400, 'Bad name'); const used = JSON.stringify(store.getDraft().gallery).includes(c.p.name); if (used) throw new HttpErr(409, 'This image is used in the gallery draft. Remove it from the gallery first.');
    store.delMedia(c.p.name, c.s.username); store.audit(c.s.username, 'media.delete', c.p.name, c.ip); c.send(200, { ok: true }); });

  // ---------- audio / video files ----------
  R('GET', '/api/files', 'editor', async (c) => { if (!files) return c.send(200, { enabled: false, files: [] }); c.send(200, { enabled: true, kind: files.kind, maxMb: Number.isFinite(MAXF) ? MAXF / 1048576 : null, totalMb: Math.round((await files.total()) / 1048576), capMb: Number.isFinite(MAXTOTAL) ? MAXTOTAL / 1048576 : null, files: (await files.list()).filter((x) => (c.url.searchParams.get('kind') === 'pdf') === (x.ext === 'pdf')).map((x) => ({ ...x, url: `/f/${x.id}.${x.ext}`, mime: F.KINDS[x.ext] })) }); });
  const AI = require('./aiextract'); const aiFetch = opts.aiFetch || fetch, aiEnv = opts.aiEnv || process.env;
  R('GET', '/api/ai/status', 'editor', (c) => c.send(200, AI.status(aiEnv)));
  R('POST', '/api/ai/extract', 'editor', async (c) => { if (limited('A' + c.s.admin_id, 60, 3600000)) throw new HttpErr(429, 'Too many AI requests. Try again later.');
    const buf = await readBody(c.req, 26.5e6); let r; try { r = await AI.extract(buf, { env: aiEnv, fetchImpl: aiFetch, lang: String(c.url.searchParams.get('lang') || '') }); } catch (e) { if (e.status) throw new HttpErr(e.status, e.message); throw new HttpErr(502, 'AI request failed: ' + String(e.message).slice(0, 120)); }
    store.audit(c.s.username || 'admin', 'ai.extract', r.kind + ' · ' + r.text.length + ' chars', c.ip); c.send(200, r); });
  R('POST', '/api/files', 'editor', async (c) => { if (!files) throw new HttpErr(400, 'File storage is not available'); if (limited('U' + c.s.admin_id, 400, 3600000)) throw new HttpErr(429, 'Too many uploads. Try again later.');
    const len = Number(c.req.headers['content-length'] || 0); if (len > MAXF) { throw new HttpErr(413, `File too large (max ${MAXF / 1048576} MB). Use a YouTube / Drive link for bigger videos.`); }
    const it0 = c.req[Symbol.asyncIterator](); const drain = async () => { try { let n = 0; for (;;) { const r = await Promise.race([it0.next(), new Promise((ok) => setTimeout(() => ok({ done: true }), 15000))]); if (r.done) break; n += r.value.length; if (n > 64e6) { c.res.setHeader('Connection', 'close'); break; } } } catch {} };
    try {
    // STREAMED: the upload goes to storage piece by piece, so a 1 GB video never sits in server memory.
    const wantPdf = c.url.searchParams.get('want') === 'pdf'; const it = it0; let first = Buffer.alloc(0), ended = false;
    while (first.length < 4096 && !ended) { const r = await it.next(); if (r.done) ended = true; else first = first.length ? Buffer.concat([first, r.value]) : r.value; }
    const ext = F.sniff(first); if (wantPdf ? ext !== 'pdf' : (!ext || ext === 'pdf')) throw new HttpErr(400, wantPdf ? 'Only real PDF files are accepted here' : 'Only real MP3, AAC, M4A, OGG, WAV, FLAC, MP4 or WebM files are accepted');
    if ((await files.total()) + (len || first.length) > MAXTOTAL) throw new HttpErr(400, 'File storage is full. Delete old files first.');
    const id = F.newId(); const orig = String(c.url.searchParams.get('name') || '').replace(/[\u0000-\u001f<>"\\]/g, '').slice(0, 150);
    const w = await files.putStream({ id, ext, orig, by: c.s.username }); let size = 0;
    try { await w.write(first); size = first.length; if (size > MAXF) throw new HttpErr(413, 'File too large'); if (!ended) for (;;) { const r = await it.next(); if (r.done) break; size += r.value.length; if (size > MAXF) throw new HttpErr(413, 'File too large'); await w.write(r.value); } await w.finish(); } catch (e) { await w.abort(); throw e; }
    store.audit(c.s.username, 'file.upload', `${id}.${ext} ${(size / 1048576).toFixed(1)}MB`, c.ip); c.send(200, { id, ext, url: `/f/${id}.${ext}`, size, orig }); 
    } catch (e) { await drain(); throw e; } });
  R('DELETE', '/api/files/:id', 'publisher', async (c) => { if (!files || !/^[a-f0-9]{32}$/.test(c.p.id)) throw new HttpErr(400, 'Bad id'); const pub = store.published();
    if (JSON.stringify(store.getDraft()).includes(c.p.id) || (pub && pub.output_json.includes(c.p.id))) throw new HttpErr(409, 'This file is used in the draft or the live app. Remove it from the content (and publish) first.');
    await files.del(c.p.id); store.audit(c.s.username, 'file.delete', c.p.id, c.ip); c.send(200, { ok: true }); });

  // ---------- library: import a PDF directory, clean up ----------
  const lib = files ? require('./libimport').createImporter({ files, store, maxFile: MAXF, maxTotal: MAXTOTAL, allowPrivate: process.env.IMPORT_ALLOW_PRIVATE === '1' || opts.allowPrivateImport === true }) : null;
  R('POST', '/api/library/import', 'publisher', async (c) => { if (!lib) throw new HttpErr(400, 'File storage is not available'); const b = await readJson(c.req, 4000); if (limited('LI' + c.s.admin_id, 20, 3600000)) throw new HttpErr(429, 'Too many imports. Try again later.');
    try { const id = lib.start(b.url, { category: b.category, byFolder: b.byFolder === true, createCats: b.createCats !== false }, c.s.username); c.send(200, { id }); } catch (e) { throw new HttpErr(e.status || 400, e.message); } });
  R('GET', '/api/library/import/:id', 'editor', (c) => { const j = lib && lib.get(c.p.id); if (!j) throw new HttpErr(404, 'No such import'); c.send(200, j); });
  R('POST', '/api/library/cleanup', 'publisher', async (c) => { if (!lib) throw new HttpErr(400, 'File storage is not available'); const r = await lib.cleanup(); store.audit(c.s.username, 'library.cleanup', `${r.removed} files ${r.mb} MB`, c.ip); c.send(200, r); });

  // ---------- users & audit ----------
  // ---------- members (owner only) ----------
  const mem = (c) => { const m = store.memberById(Number(c.p.id)); if (!m) throw new HttpErr(404, 'No such member'); return m; };
  R('GET', '/api/members', 'owner', (c) => c.send(200, { members: store.listMembers() }));
  R('POST', '/api/members', 'owner', async (c) => { const b = await readJson(c.req, 4000); const m = store.createMember(b); store.audit(c.s.username, 'member.create', `${m.code} ${m.name}`.trim(), c.ip); c.send(200, { member: m }); });
  R('PATCH', '/api/members/:id', 'owner', async (c) => { const t = mem(c); const b = await readJson(c.req, 4000); const m = store.patchMember(t.id, b); store.audit(c.s.username, 'member.update', `${t.code} ${JSON.stringify(b).slice(0, 150)}`, c.ip); c.send(200, { member: m }); });
  R('POST', '/api/members/:id/reset-devices', 'owner', (c) => { const t = mem(c); store.resetDevices(t.id); store.audit(c.s.username, 'member.reset', t.code, c.ip); c.send(200, { ok: true }); });
  R('DELETE', '/api/members/:id', 'owner', (c) => { const t = mem(c); store.deleteMember(t.id, c.s.username); store.audit(c.s.username, 'member.delete', t.code, c.ip); c.send(200, { ok: true }); });
  // ---------- admin: user accounts ----------
  const acct = (c) => { const a = store.accountById(Number(c.p.id)); if (!a) throw new HttpErr(404, 'No such account'); return a; };
  R('POST', '/api/accounts/test-mail', 'owner', async (c) => { const b = await readJson(c.req, 500); if (!sendMail) throw new HttpErr(400, 'Email is OFF: neither SMTP_HOST nor MAIL_API is set in this app (Preview and Publish have separate secrets)'); if (limited('TM' + c.s.username, 5, 600000)) throw new HttpErr(429, 'Wait a few minutes');
    const to = String(b.to || '').trim(); try { await sendMail(to, 'test', TPL.testEmail()); store.audit(c.s.username, 'account.mail.test', 'accepted by mail server', c.ip); c.send(200, { ok: true, note: 'The mail server accepted the message. If it does not arrive, check spam, and the address.' }); } catch (e) { store.audit(c.s.username, 'account.mail.test', 'fail: ' + String(e.message).slice(0, 150), c.ip); c.send(200, { ok: false, error: String(e.message).slice(0, 300) }); } });
  R('GET', '/api/accounts', 'owner', (c) => c.send(200, { accounts: store.listAccounts(c.url.searchParams.get('q')), email_on: !!sendMail, members_on: true }));
  R('PATCH', '/api/accounts/:id', 'owner', async (c) => { const a = acct(c); const b = await readJson(c.req, 3000); const r = store.patchAccount(a.id, b); store.audit(c.s.username, 'account.update', `${a.email} ${JSON.stringify(b).slice(0, 150)}`, c.ip); c.send(200, { ok: true, status: r.status }); });
  R('POST', '/api/accounts/:id/premium', 'owner', async (c) => { const a = acct(c); const b = await readJson(c.req, 500); let until = b.until === undefined ? undefined : (b.until || null);
    if (typeof until === 'string') { if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new HttpErr(400, 'Expiry: use YYYY-MM-DD'); until = Date.parse(until + 'T23:59:59Z'); if (!Number.isFinite(until)) throw new HttpErr(400, 'Expiry: not a valid date'); }
    store.setPremium(a.id, { on: b.on === true, until }); store.audit(c.s.username, b.on === true ? 'account.premium.on' : 'account.premium.off', `${a.email} until=${until || 'none'}`, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/accounts/:id/verify', 'owner', (c) => { const a = acct(c); store.markVerified(a.id); store.audit(c.s.username, 'account.verify.admin', a.email, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/accounts/:id/reset-devices', 'owner', (c) => { const a = acct(c); store.resetAccountDevices(a.id); store.audit(c.s.username, 'account.devices.reset', a.email, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/accounts/:id/password', 'owner', async (c) => { const a = acct(c); const b = await readJson(c.req, 500); const pw = b.password ? String(b.password) : require('node:crypto').randomBytes(6).toString('base64url');
    store.accSetPassword(a.id, pw); store.markVerified(a.id); store.audit(c.s.username, 'account.password.admin', a.email, c.ip); c.send(200, { ok: true, password: pw }); });
  R('DELETE', '/api/accounts/:id', 'owner', (c) => { const a = acct(c); store.deleteAccount(a.id, c.s.username); store.audit(c.s.username, 'account.delete.admin', a.email, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/users', 'owner', (c) => c.send(200, { users: store.listAdmins() }));
  R('POST', '/api/users', 'owner', async (c) => { const b = await readJson(c.req, 4000); const r = store.createAdmin(String(b.username || ''), String(b.password || ''), String(b.role || 'editor')); store.audit(c.s.username, 'user.create', `${b.username} (${b.role})`, c.ip); c.send(200, { id: r.id, note: 'The new user sees the 2-step setup secret at first login.' }); });
  R('PATCH', '/api/users/:id', 'owner', async (c) => { const id = Number(c.p.id), b = await readJson(c.req, 2000), t = store.adminById(id); if (!t) throw new HttpErr(404, 'No such user');
    const wasOwner = t.role === 'super_admin' && !t.disabled; const losing = (b.role && RL.norm(b.role) !== 'super_admin') || b.disabled === true;
    if (wasOwner && losing && store.activeOwners() <= 1) throw new HttpErr(409, 'You cannot remove the last active Super Admin');
    store.patchAdmin(id, { role: b.role, disabled: b.disabled }); store.audit(c.s.username, 'user.update', `${t.username} ${JSON.stringify({ role: b.role, disabled: b.disabled })}`, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/users/:id/reset-2fa', 'owner', (c) => { const t = store.adminById(Number(c.p.id)); if (!t) throw new HttpErr(404, 'No such user'); store.resetTotp(t.id); store.audit(c.s.username, 'user.reset2fa', t.username, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/users/:id/reset-password', 'owner', async (c) => { const t = store.adminById(Number(c.p.id)); if (!t) throw new HttpErr(404, 'No such user'); const b = await readJson(c.req, 2000); store.setPassword(t.id, String(b.password || '')); store.cleared(t); store.audit(c.s.username, 'user.resetpw', t.username, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/audit', 'owner', (c) => c.send(200, { rows: store.auditList(Number(c.url.searchParams.get('limit')) || 100, Number(c.url.searchParams.get('offset')) || 0), verify: store.auditVerify() }));

  const EXT = require('./ext')({ R, store, C, RL, HttpErr, readJson, opts });
  const serveStatic = (c) => { let p = c.url.pathname === '/' ? '/index.html' : c.url.pathname; const f = path.normalize(path.join(PUB, p)); if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw new HttpErr(404, 'Not found'); const st = fs.statSync(f); c.send(200, fs.readFileSync(f), { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"` }); };

  const handler = async (req, res) => {
    const c = { req, res, ip: ipOf(req), send: (s, b, h) => send(res, s, b, h, req), p: {} };
    try {
      if (!isHttps(req)) { res.writeHead(426, SEC); return res.end('HTTPS required'); }
      if (limited('G' + c.ip, Number(process.env.MARKAZ_RATE_GLOBAL) || 600, 60000)) throw new HttpErr(429, 'Slow down');
      c.url = new URL(req.url, 'http://x'); if (req.url.length > 2000) throw new HttpErr(414, 'URL too long');
      let m = req.method; if (m === 'HEAD') m = 'GET';
      if (m === 'OPTIONS' && (['/content.json', '/app/private.json'].includes(c.url.pathname) || c.url.pathname.startsWith('/api/app/'))) { res.writeHead(204, { ...SEC, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' }); return res.end(); }
      let route = null;
      for (const r of routes) { if (r[0] !== m) continue; const mm = r[1].exec(c.url.pathname); if (mm) { route = r; c.p = { ...mm.groups }; break; } }
      if (!route) { if (m === 'GET' && !c.url.pathname.startsWith('/api/')) return serveStatic(c); throw new HttpErr(404, 'Not found'); }
      if (m !== 'GET' && !c.url.pathname.startsWith('/api/app/')) { // CSRF layer 1 (the app sends no cookies, so the activate call is exempt): Origin must be our own host
        const o = req.headers.origin; if (o) { let h; try { h = new URL(o).host; } catch {} if (h !== req.headers.host) throw new HttpErr(403, 'Bad origin'); } else if (route[2]) throw new HttpErr(403, 'Origin required'); }
      const need = route[2];
      if ((need || /^\/api\/login/.test(c.url.pathname)) && EXT.ipDenied(c.ip)) throw new HttpErr(403, 'This admin panel only accepts connections from approved IP addresses');
      if (need) {
        c.token = cookies(req)[cookieName]; c.s = store.getSession(c.token); if (!c.s) throw new HttpErr(401, 'Please sign in');
        if (m !== 'GET' && !K.safeEq(req.headers['x-csrf-token'] || '', c.s.csrf)) throw new HttpErr(403, 'Bad CSRF token'); // layer 2
        if (need !== 'auth' && !RL.can(c.s.role, RL.need(need, m, c.url.pathname))) throw new HttpErr(403, 'Your role cannot do this');
      }
      await route[3](c);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpErr || e instanceof C.VErr) { if (e.status === 413) { res.on('finish', () => req.destroy()); send(res, 413, { error: e.message }, { Connection: 'close' }); } else send(res, e.status || 400, { error: e.message }); }
      else { console.error('[error]', e && e.stack || e); send(res, 500, { error: 'Server error' }); }
    }
  };
  const srv = http.createServer(handler); srv.routeTable = routes.map(([m, re, role]) => ({ method: m, pattern: re.source, role })); // read-only list, used by the endpoint security test
  srv.runSched = schedRun; return srv;
}
module.exports = { createServer };
