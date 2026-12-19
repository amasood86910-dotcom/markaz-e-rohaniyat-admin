'use strict';
// A single big audio/video upload must be streamed to storage (no whole-file buffer), and the guards must refuse oversize gallery totals / giant JSON exports with a clear message.
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://admin.test' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfup')); const files = await require('../src/files').open({ dir: dir + '/f' });
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  store.createAdmin('edit1', 'Str0ng-Passw0rd!', 'publisher'); const a = store.adminByName('edit1'); const step = Math.floor(Date.now() / 30000); store.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a.id);
  const jp = async (u, o) => { const r = await fetch(base + u, o); return r; };
  const l = await (await jp('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username: 'edit1', password: 'Str0ng-Passw0rd!' }) })).json();
  const t2 = await jp('/api/login/totp', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ pending: l.pending, code: K.hotp(K.b32dec(store.totpSecret(a)), step) }) }); const cookie = t2.headers.get('set-cookie').split(';')[0]; const csrf = (await t2.json()).csrf;
  const big = path.join(dir, 'big.wav'); const MB = 300; { const fd = fs.openSync(big, 'w'); const h = Buffer.alloc(1048576); h.write('RIFF', 0); h.writeUInt32LE(MB * 1048576 - 8, 4); h.write('WAVEfmt ', 8); fs.writeSync(fd, h); const z = Buffer.alloc(1048576); for (let i = 1; i < MB; i++) fs.writeSync(fd, z); fs.closeSync(fd); }
  const up = (file, q = '') => new Promise((ok, bad) => { const rq = http.request(base + '/api/files' + q, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie, 'X-CSRF-Token': csrf, Origin: base, 'Content-Length': fs.statSync(file).size } }, (res) => { let t = ''; res.on('data', (d) => (t += d)); res.on('end', () => ok({ status: res.statusCode, j: JSON.parse(t || '{}') })); }); rq.on('error', bad); fs.createReadStream(file).pipe(rq); });
  let pk = 0; const base0 = process.memoryUsage().arrayBuffers; const iv = setInterval(() => { pk = Math.max(pk, process.memoryUsage().arrayBuffers); }, 40);
  const r = await up(big, '?name=big.wav'); clearInterval(iv); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.size, MB * 1048576);
  const grow = (pk - base0) / 1048576; console.log('  300 MB upload: server buffer growth ' + grow.toFixed(0) + ' MB'); assert.ok(grow < 100, 'growth ' + grow);
  const info = await files.info(r.j.id); assert.equal(info.size, MB * 1048576); const back = await files.range(r.j.id, 0, 11); assert.equal(back.toString('latin1', 0, 4), 'RIFF');
  // not a real media file -> refused, nothing stored
  const junk = path.join(dir, 'x.wav'); fs.writeFileSync(junk, Buffer.from('this is not audio '.repeat(2000))); const bad = await up(junk); assert.equal(bad.status, 400); assert.equal((await files.list()).length, 1);
  // pdf-only endpoint
  const pdf = path.join(dir, 'a.pdf'); fs.writeFileSync(pdf, Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(5000)])); assert.equal((await up(pdf)).status, 400); assert.equal((await up(pdf, '?want=pdf')).status, 200);
  // gallery guard
  process.env.MAX_IMAGES_MB = '1'; const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489', 'hex'), crypto.randomBytes(1.5e6)]);
  const m = await jp('/api/media', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf, Origin: base }, body: JSON.stringify({ name: 'p.png', data: png.toString('base64') }) }); assert.equal(m.status, 413); assert.match((await m.json()).error, /Make the pictures smaller/); delete process.env.MAX_IMAGES_MB;
  console.log('1 group passed, 0 failed'); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
