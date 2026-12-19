'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' });
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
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
  const up = (c, buf, name = 'a.mp3') => c.req('POST', '/api/files?name=' + encodeURIComponent(name), buf, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
  const ed = client(); await ed.login('edit');
  console.log('\nUnlimited uploads (no app-level size / storage cap)');
  await t('audio larger than the old 60 MB cap is accepted', async () => { const r = await up(ed, mp3(70e6), 'big.mp3'); assert.equal(r.status, 200, r.text); assert.ok(r.json.size > 69e6); });
  await t('total storage is not capped (old 800 MB cap not enforced; many files)', async () => { for (let i = 0; i < 6; i++) { const r = await up(ed, mp3(20e6), 'm' + i + '.mp3'); assert.equal(r.status, 200, r.text); } const l = await ed.req('GET', '/api/files'); assert.equal(l.json.maxMb, null); assert.equal(l.json.capMb, null); assert.ok(l.json.totalMb > 180); });
  await t('image larger than the old 3 MB cap is accepted', async () => { const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489','hex'), Buffer.alloc(6e6, 7)]); const r = await ed.req('POST', '/api/media', { name: 'big.png', data: png.toString('base64') }); assert.equal(r.status, 200, r.text); });
  await t('a fake file is still refused (content check kept)', async () => { assert.equal((await up(ed, Buffer.from('this is not audio at all, just text'), 'x.mp3')).status, 400); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
