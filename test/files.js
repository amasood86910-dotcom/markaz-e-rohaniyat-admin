'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' });
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 3 }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port, host = '127.0.0.1:' + srv.address().port;
  const PW = 'Str0ng-Passw0rd!';
  store.createAdmin('boss', PW, 'owner'); store.createAdmin('edit', PW, 'editor'); store.createAdmin('pub', PW, 'publisher');
  // current 30s step; the replay marker is rewound so tests can sign in several times within one window
  const nextCode = (u) => { const a = store.adminByName(u); const step = Math.floor(Date.now() / 30000); store.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a.id); return K.hotp(K.b32dec(store.totpSecret(a)), step); };
  // fresh client with its own cookie jar
  const client = () => { const c = { cookie: '', csrf: '' };
    c.req = async (method, url, body, extra = {}) => { const headers = { ...(body !== undefined && !extra.raw ? { 'Content-Type': 'application/json' } : {}), ...(c.cookie ? { Cookie: c.cookie } : {}), ...(method !== 'GET' && extra.origin !== false ? { Origin: extra.origin || 'http://' + host } : {}), ...(method !== 'GET' && c.csrf && !extra.noCsrf ? { 'X-CSRF-Token': c.csrf } : {}), ...(extra.headers || {}) };
      const r = await fetch(base + url, { method, headers, body: body !== undefined ? (extra.raw ? body : JSON.stringify(body)) : undefined, redirect: 'manual' }); const sc = r.headers.get('set-cookie'); if (sc) c.cookie = sc.split(';')[0];
      const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { status: r.status, json: j, text: txt, headers: r.headers }; };
    c.login = async (u, pw = PW) => { const a = await c.req('POST', '/api/login', { username: u, password: pw }); if (a.status !== 200) return a; const b = await c.req('POST', '/api/login/totp', { pending: a.json.pending, code: nextCode(u) }); if (b.status === 200) c.csrf = b.json.csrf; return b; }; return c; };

  const mp3 = (n) => Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(n, 0x55)]);
  const up = (c, buf, name = 'a.mp3', extra = {}) => c.req('POST', '/api/files?name=' + encodeURIComponent(name), buf, { raw: true, headers: { 'Content-Type': 'application/octet-stream' }, ...extra });
  const ed = client(); await ed.login('edit'); const pub = client(); await pub.login('pub');
  console.log('\nAudio / video upload');
  let f1, f2;
  await t('editor uploads an mp3 (checked by content)', async () => { const r = await up(ed, mp3(300000), 'نعت 1.mp3'); assert.equal(r.status, 200, r.text); assert.match(r.json.url, /^\/f\/[a-f0-9]{32}\.mp3$/); f1 = r.json; });
  await t('bulk: several files one after another', async () => { const r = await up(ed, Buffer.concat([Buffer.from('\x00\x00\x00\x18ftypmp42'), Buffer.alloc(5000, 1)]), 'v.mp4'); assert.equal(r.status, 200); f2 = r.json; assert.match(f2.url, /\.mp4$/); const l = await ed.req('GET', '/api/files'); assert.equal(l.json.files.length, 2); });
  await t('fake file (text renamed .mp3) is refused', async () => { const r = await up(ed, Buffer.from('this is not audio at all, just text'), 'x.mp3'); assert.equal(r.status, 400); });
  await t('HTML / script renamed to .mp3 is refused', async () => { assert.equal((await up(ed, Buffer.from('<html><script>alert(1)</script></html>'), 'x.mp3')).status, 400); });
  await t('file over the size limit is refused', async () => { assert.equal((await up(ed, mp3(1.2e6))).status, 413); });
  await t('upload without CSRF token is refused', async () => { assert.equal((await up(ed, mp3(2000), 'a.mp3', { noCsrf: true })).status, 403); });
  await t('anonymous cannot upload or list', async () => { const a = client(); assert.equal((await up(a, mp3(2000))).status, 401); assert.equal((await a.req('GET', '/api/files')).status, 401); });
  { const boss = client(); await boss.login('boss'); await boss.req('PUT', '/api/draft/protect', { value: { members_on: false } }); await pub.req('POST', '/api/publish', { note: 'open' }); } // members-only mode is tested in test/members.js
  await t('public GET serves the file with audio type and CORS', async () => { const r = await fetch(base + f1.url); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mpeg'); assert.equal(r.headers.get('access-control-allow-origin'), '*'); assert.equal((await r.arrayBuffer()).byteLength, 300010); });
  await t('Range request (seeking) returns 206 with the right bytes', async () => { const r = await fetch(base + f1.url, { headers: { Range: 'bytes=100-199' } }); assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 100-199/300010'); assert.equal((await r.arrayBuffer()).byteLength, 100); const s = await fetch(base + f1.url, { headers: { Range: 'bytes=-10' } }); assert.equal(s.status, 206); assert.equal((await s.arrayBuffer()).byteLength, 10); const bad = await fetch(base + f1.url, { headers: { Range: 'bytes=999999-' } }); assert.equal(bad.status, 416); });
  await t('wrong extension / unknown id give 404', async () => { assert.equal((await fetch(base + f1.url.replace('.mp3', '.mp4'))).status, 404); assert.equal((await fetch(base + '/f/' + 'a'.repeat(32) + '.mp3')).status, 404); });
  await t('total storage cap is enforced', async () => { for (let i = 0; i < 4; i++) await up(ed, mp3(900000)); const r = await up(ed, mp3(900000)); assert.equal(r.status, 400); assert.match(r.json.error, /full/); });
  await t('file link is accepted in draft and made absolute on publish', async () => { const r = await pub.req('PUT', '/api/draft/naat', { value: [{ group: 'naat', title_ur: 'نعت', poet: 'X', audio: f1.url }] }); assert.equal(r.status, 200, r.text); const out = store.preview(); assert.equal(out.naat[0].audio, 'https://admin.test' + f1.url); });
  await t('a made-up /f/ path or external http is refused', async () => { assert.equal((await pub.req('PUT', '/api/draft/naat', { value: [{ group: 'naat', title_ur: 'a', audio: '/f/../../etc/passwd' }] })).status, 400); assert.equal((await pub.req('PUT', '/api/draft/naat', { value: [{ group: 'naat', title_ur: 'a', audio: 'http://x.com/a.mp3' }] })).status, 400); });
  await t('editor cannot delete; used file cannot be deleted; unused can', async () => { assert.equal((await ed.req('DELETE', '/api/files/' + f2.id)).status, 403); assert.equal((await pub.req('DELETE', '/api/files/' + f1.id)).status, 409); const d = await pub.req('DELETE', '/api/files/' + f2.id); assert.equal(d.status, 200); assert.equal((await fetch(base + f2.url)).status, 404); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
