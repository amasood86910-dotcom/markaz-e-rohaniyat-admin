'use strict';
const MB = require('./members');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const K = require('./cryptoutil'), C = require('./content'), F = require('./files');
const PUB = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const ROLE = { editor: 1, publisher: 2, owner: 3 };
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
class HttpErr extends Error { constructor(s, m) { super(m); this.status = s; } }

function createServer(store, opts = {}) {
  const files = opts.files || null, MAXF = (Number(opts.maxUploadMb) || 60) * 1048576, MAXTOTAL = (Number(opts.maxTotalMb) || 800) * 1048576;
  const trustProxy = !!opts.trustProxy, secure = opts.secure !== false;
  const cookieName = secure ? '__Host-sid' : 'sid';
  const hits = new Map(); // ip-based rate limits (in memory)
  const limited = (key, max, winMs) => { const n = Date.now(); let h = hits.get(key); if (!h || h.reset < n) { h = { c: 0, reset: n + winMs }; hits.set(key, h); } h.c++; if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < n) hits.delete(k); return h.c > max; };
  const ipOf = (req) => { if (trustProxy) { const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (x) return x.slice(0, 64); } return req.socket.remoteAddress || ''; };
  // Behind the host's TLS proxy: refuse only when the proxy says the browser used plain http. Internal health checks carry no header and must pass.
  const isHttps = (req) => !secure || (trustProxy ? req.headers['x-forwarded-proto'] !== 'http' : !!req.socket.encrypted);

  const send = (res, status, body, headers = {}) => { const isObj = typeof body === 'object' && !Buffer.isBuffer(body); const data = isObj ? JSON.stringify(body) : body;
    res.writeHead(status, { ...SEC, ...(isObj ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers }); res.end(data); };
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
  R('GET', '/app/private.json', null, (c) => {
    const m = store.memberByToken(bearer(c)); const H = { ...CORSH, 'Cache-Control': 'no-store' };
    if (!m) return c.send(401, { error: 'Sign in again / دوبارہ ID درج کریں' }, H); if (!store.memberOk(m)) return c.send(403, { error: 'Membership ended / رکنیت ختم ہو چکی ہے' }, H);
    const p = store.published(); if (!p) return c.send(404, { error: 'Nothing published yet' }, H); const sp = MB.split(p.hash, p.output_json);
    c.send(200, { member: { code: m.code, name: m.name || '', expires_at: m.expires_at }, sections: JSON.parse(MB.sign(store.signKey, JSON.stringify(sp.priv), m.id)) }, H); });
  // may this request fetch the file? public content, a signed members link, or a signed-in admin
  const allowFile = (c, name) => { const p = store.published(); if (p) { const sp = MB.split(p.hash, p.output_json); if (!sp.on || sp.names.has(name)) return 'public'; }
    const mid = MB.check(store.signKey, name, c.url.searchParams); if (mid && store.memberOk(store.memberById(mid))) return 'member';
    const t = cookies(c.req)[cookieName]; if (t && store.getSession(t)) return 'admin'; throw new HttpErr(403, 'Members only'); };
  R('GET', '/media/:name', null, (c) => { if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(c.p.name)) throw new HttpErr(404, 'Not found'); const m = store.getMedia(c.p.name); if (!m) throw new HttpErr(404, 'Not found'); const who = allowFile(c, c.p.name);
    c.send(200, Buffer.from(m.data), { 'Content-Type': m.mime, 'Cache-Control': who === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': "default-src 'none'; sandbox" }); });
  R('GET', '/f/:name', null, async (c) => { const m = /^([a-f0-9]{32})\.(mp3|aac|m4a|ogg|wav|flac|pdf|mp4|webm)$/.exec(c.p.name); if (!m || !files) throw new HttpErr(404, 'Not found');
    const f = await files.info(m[1]); if (!f || f.ext !== m[2]) throw new HttpErr(404, 'Not found'); const who = allowFile(c, c.p.name);
    const H = { 'Content-Type': F.KINDS[f.ext], 'Accept-Ranges': 'bytes', 'Cache-Control': who === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=3600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', ...(f.ext === 'pdf' ? { 'Content-Disposition': 'inline' } : { 'Content-Security-Policy': "default-src 'none'; sandbox" }) };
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
    c.send(200, { user: { username: a.username, role: a.role }, csrf: s.csrf }, { 'Set-Cookie': setCookie(s.token, 43200) });
  });

  // ---------- session ----------
  R('GET', '/api/me', 'auth', (c) => c.send(200, { user: { username: c.s.username, role: c.s.role }, csrf: c.s.csrf }));
  R('POST', '/api/logout', 'auth', (c) => { store.dropSession(c.token); store.audit(c.s.username, 'logout', '', c.ip); c.send(200, { ok: true }, { 'Set-Cookie': setCookie('', 0) }); });
  R('POST', '/api/me/password', 'auth', async (c) => { if (limited('P' + c.s.admin_id, 10, 3600000)) throw new HttpErr(429, 'Too many attempts');
    const b = await readJson(c.req, 2000); const a = store.adminById(c.s.admin_id);
    if (!K.verifyPassword(String(b.current || ''), a.pw_hash)) throw new HttpErr(403, 'Current password is wrong');
    store.setPassword(a.id, String(b.next || '')); store.audit(a.username, 'password.change', '', c.ip);
    const s = store.newSession(a.id, c.ip, c.req.headers['user-agent']); c.send(200, { ok: true, csrf: s.csrf }, { 'Set-Cookie': setCookie(s.token, 43200) }); });

  // ---------- content ----------
  R('GET', '/api/draft', 'editor', (c) => c.send(200, { draft: store.getDraft(), meta: store.draftMeta(), status: store.status() }));
  R('PUT', '/api/draft/:section', 'editor', async (c) => { if (!C.NAMES.includes(c.p.section)) throw new HttpErr(404, 'Unknown section'); if (c.p.section === 'protect' && c.s.role !== 'owner') throw new HttpErr(403, 'Only an owner can change security settings');
    const b = await readJson(c.req, 4e6); const v = store.putSection(c.p.section, b.value, c.s.username); store.audit(c.s.username, 'draft.save', c.p.section, c.ip); c.send(200, { value: v, status: store.status() }); });
  R('GET', '/api/preview', 'editor', (c) => { try { c.send(200, store.preview()); } catch (e) { throw new HttpErr(400, e.message); } });
  R('POST', '/api/publish', 'publisher', async (c) => { const b = await readJson(c.req, 5000); let id; try { id = store.publish(c.s.username, b.note); } catch (e) { throw new HttpErr(400, 'Cannot publish: ' + e.message); }
    store.audit(c.s.username, 'publish', `v${id} ${String(b.note || '').slice(0, 100)}`, c.ip); c.send(200, { id, status: store.status() }); });
  R('GET', '/api/versions', 'editor', (c) => c.send(200, { versions: store.versions() }));
  R('POST', '/api/versions/:id/rollback', 'publisher', (c) => { const id = store.rollback(Number(c.p.id), c.s.username); store.audit(c.s.username, 'rollback', `to v${c.p.id} -> v${id}`, c.ip); c.send(200, { id, status: store.status() }); });
  R('GET', '/api/versions/:id/download', 'editor', (c) => { const v = store.version(Number(c.p.id)); if (!v) throw new HttpErr(404, 'Not found'); c.send(200, v.output_json, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="content-v${v.id}.json"` }); });
  R('GET', '/api/backup-status', 'publisher', (c) => c.send(200, opts.backup && opts.backup.enabled ? { enabled: true, ...opts.backup.info } : { enabled: false }));
  R('POST', '/api/backup-now', 'publisher', async (c) => { if (!opts.backup || !opts.backup.enabled) throw new HttpErr(400, 'MySQL backup is not enabled on this server'); await opts.backup.now(); store.audit(c.s.username, 'backup.now', '', c.ip); c.send(200, { enabled: true, ...opts.backup.info }); });
  R('POST', '/api/import', 'publisher', async (c) => { const b = await readJson(c.req, 4e6); const o = b.content; if (!o || typeof o !== 'object' || Array.isArray(o)) throw new HttpErr(400, 'This is not a backup file');
    const known = C.NAMES.filter((n) => o[n] !== undefined); if (!known.length) throw new HttpErr(400, 'No content found in this file');
    store.importAll(o, c.s.username); store.audit(c.s.username, 'import', known.length + ' sections restored from a backup file', c.ip); c.send(200, { ok: true, sections: known.length, status: store.status() }); });
  R('GET', '/api/export', 'editor', (c) => { c.send(200, JSON.stringify(store.preview(), null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="content-draft.json"' }); });

  // ---------- media ----------
  R('GET', '/api/media', 'editor', (c) => c.send(200, { media: store.listMedia().map((m) => ({ ...m, url: '/media/' + m.name })) }));
  R('POST', '/api/media', 'editor', async (c) => { const b = await readJson(c.req, 5.2e6); const raw = String(b.data || '').replace(/^data:[^,]*,/, ''); if (raw.length > 4.5e6) throw new HttpErr(413, 'Image too large (max 3 MB)');
    const buf = Buffer.from(raw, 'base64'); if (!buf.length || buf.length > 3 * 1024 * 1024) throw new HttpErr(413, 'Image must be 1 byte - 3 MB');
    const t = mediaType(buf); if (!t) throw new HttpErr(400, 'Only real JPG, PNG or WebP images are accepted');
    if (store.mediaTotal() + buf.length > 200 * 1024 * 1024) throw new HttpErr(400, 'Media storage is full');
    const name = crypto.randomBytes(16).toString('hex') + '.' + t[1]; store.addMedia(name, t[0], buf, b.name, c.s.username); store.audit(c.s.username, 'media.upload', name, c.ip); c.send(200, { name, url: '/media/' + name }); });
  R('DELETE', '/api/media/:name', 'publisher', (c) => { if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(c.p.name)) throw new HttpErr(400, 'Bad name'); const used = JSON.stringify(store.getDraft().gallery).includes(c.p.name); if (used) throw new HttpErr(409, 'This image is used in the gallery draft. Remove it from the gallery first.');
    store.delMedia(c.p.name); store.audit(c.s.username, 'media.delete', c.p.name, c.ip); c.send(200, { ok: true }); });

  // ---------- audio / video files ----------
  R('GET', '/api/files', 'editor', async (c) => { if (!files) return c.send(200, { enabled: false, files: [] }); c.send(200, { enabled: true, kind: files.kind, maxMb: MAXF / 1048576, totalMb: Math.round((await files.total()) / 1048576), capMb: MAXTOTAL / 1048576, files: (await files.list()).filter((x) => (c.url.searchParams.get('kind') === 'pdf') === (x.ext === 'pdf')).map((x) => ({ ...x, url: `/f/${x.id}.${x.ext}`, mime: F.KINDS[x.ext] })) }); });
  R('POST', '/api/files', 'editor', async (c) => { if (!files) throw new HttpErr(400, 'File storage is not available'); if (limited('U' + c.s.admin_id, 400, 3600000)) throw new HttpErr(429, 'Too many uploads. Try again later.');
    const len = Number(c.req.headers['content-length'] || 0); if (len > MAXF) { throw new HttpErr(413, `File too large (max ${MAXF / 1048576} MB). Use a YouTube / Drive link for bigger videos.`); }
    const buf = await readBody(c.req, MAXF); const ext = F.sniff(buf); const wantPdf = c.url.searchParams.get('want') === 'pdf'; if (wantPdf ? ext !== 'pdf' : (!ext || ext === 'pdf')) throw new HttpErr(400, wantPdf ? 'Only real PDF files are accepted here' : 'Only real MP3, AAC, M4A, OGG, WAV, FLAC, MP4 or WebM files are accepted');
    if ((await files.total()) + buf.length > MAXTOTAL) throw new HttpErr(400, 'File storage is full. Delete old files first.');
    const id = F.newId(); const orig = String(c.url.searchParams.get('name') || '').replace(/[\u0000-\u001f<>"\\]/g, '').slice(0, 150);
    await files.put({ id, ext, orig, by: c.s.username }, buf); store.audit(c.s.username, 'file.upload', `${id}.${ext} ${(buf.length / 1048576).toFixed(1)}MB`, c.ip); c.send(200, { id, ext, url: `/f/${id}.${ext}`, size: buf.length, orig }); });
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
  R('DELETE', '/api/members/:id', 'owner', (c) => { const t = mem(c); store.deleteMember(t.id); store.audit(c.s.username, 'member.delete', t.code, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/users', 'owner', (c) => c.send(200, { users: store.listAdmins() }));
  R('POST', '/api/users', 'owner', async (c) => { const b = await readJson(c.req, 4000); const r = store.createAdmin(String(b.username || ''), String(b.password || ''), String(b.role || 'editor')); store.audit(c.s.username, 'user.create', `${b.username} (${b.role})`, c.ip); c.send(200, { id: r.id, note: 'The new user sees the 2-step setup secret at first login.' }); });
  R('PATCH', '/api/users/:id', 'owner', async (c) => { const id = Number(c.p.id), b = await readJson(c.req, 2000), t = store.adminById(id); if (!t) throw new HttpErr(404, 'No such user');
    const wasOwner = t.role === 'owner' && !t.disabled; const losing = (b.role && b.role !== 'owner') || b.disabled === true;
    if (wasOwner && losing && store.activeOwners() <= 1) throw new HttpErr(409, 'You cannot remove the last active owner');
    store.patchAdmin(id, { role: b.role, disabled: b.disabled }); store.audit(c.s.username, 'user.update', `${t.username} ${JSON.stringify({ role: b.role, disabled: b.disabled })}`, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/users/:id/reset-2fa', 'owner', (c) => { const t = store.adminById(Number(c.p.id)); if (!t) throw new HttpErr(404, 'No such user'); store.resetTotp(t.id); store.audit(c.s.username, 'user.reset2fa', t.username, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/users/:id/reset-password', 'owner', async (c) => { const t = store.adminById(Number(c.p.id)); if (!t) throw new HttpErr(404, 'No such user'); const b = await readJson(c.req, 2000); store.setPassword(t.id, String(b.password || '')); store.cleared(t); store.audit(c.s.username, 'user.resetpw', t.username, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/audit', 'owner', (c) => c.send(200, { rows: store.auditList(Number(c.url.searchParams.get('limit')) || 100, Number(c.url.searchParams.get('offset')) || 0), verify: store.auditVerify() }));

  const serveStatic = (c) => { let p = c.url.pathname === '/' ? '/index.html' : c.url.pathname; const f = path.normalize(path.join(PUB, p)); if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw new HttpErr(404, 'Not found'); c.send(200, fs.readFileSync(f), { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); };

  const handler = async (req, res) => {
    const c = { req, res, ip: ipOf(req), send: (s, b, h) => send(res, s, b, h), p: {} };
    try {
      if (!isHttps(req)) { res.writeHead(426, SEC); return res.end('HTTPS required'); }
      if (limited('G' + c.ip, 600, 60000)) throw new HttpErr(429, 'Slow down');
      c.url = new URL(req.url, 'http://x'); if (req.url.length > 2000) throw new HttpErr(414, 'URL too long');
      let m = req.method; if (m === 'HEAD') m = 'GET';
      if (m === 'OPTIONS' && ['/content.json', '/app/private.json', '/api/app/activate'].includes(c.url.pathname)) { res.writeHead(204, { ...SEC, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' }); return res.end(); }
      let route = null;
      for (const r of routes) { if (r[0] !== m) continue; const mm = r[1].exec(c.url.pathname); if (mm) { route = r; c.p = { ...mm.groups }; break; } }
      if (!route) { if (m === 'GET' && !c.url.pathname.startsWith('/api/')) return serveStatic(c); throw new HttpErr(404, 'Not found'); }
      if (m !== 'GET' && c.url.pathname !== '/api/app/activate') { // CSRF layer 1 (the app sends no cookies, so the activate call is exempt): Origin must be our own host
        const o = req.headers.origin; if (o) { let h; try { h = new URL(o).host; } catch {} if (h !== req.headers.host) throw new HttpErr(403, 'Bad origin'); } else if (route[2]) throw new HttpErr(403, 'Origin required'); }
      const need = route[2];
      if (need) {
        c.token = cookies(req)[cookieName]; c.s = store.getSession(c.token); if (!c.s) throw new HttpErr(401, 'Please sign in');
        if (m !== 'GET' && !K.safeEq(req.headers['x-csrf-token'] || '', c.s.csrf)) throw new HttpErr(403, 'Bad CSRF token'); // layer 2
        if (need !== 'auth' && ROLE[c.s.role] < ROLE[need]) throw new HttpErr(403, 'Your role cannot do this');
      }
      await route[3](c);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpErr || e instanceof C.VErr) { if (e.status === 413) { res.on('finish', () => req.destroy()); send(res, 413, { error: e.message }, { Connection: 'close' }); } else send(res, e.status || 400, { error: e.message }); }
      else { console.error('[error]', e && e.stack || e); send(res, 500, { error: 'Server error' }); }
    }
  };
  return http.createServer(handler);
}
module.exports = { createServer };
