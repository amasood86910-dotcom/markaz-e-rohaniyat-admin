'use strict';
// A multi-hundred-MB file inside a .mkbk must be restored WITHOUT holding it in memory (this was the cause of the server restarting at 82% on a 2 GB restore).
const assert = require('node:assert/strict'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
(async () => {
  const store = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://admin.test' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfbig')); const files = await require('../src/files').open({ dir: dir + '/f' });
  const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  store.createAdmin('pub', 'Str0ng-Passw0rd!', 'publisher'); const a = store.adminByName('pub'); const step = Math.floor(Date.now() / 30000); store.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, a.id);
  const j = (r) => r.json(); let cookie = '';
  const l = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username: 'pub', password: 'Str0ng-Passw0rd!' }) }); const lj = await j(l);
  const t2 = await fetch(base + '/api/login/totp', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ pending: lj.pending, code: K.hotp(K.b32dec(store.totpSecret(a)), step) }) }); cookie = t2.headers.get('set-cookie').split(';')[0]; const csrf = (await j(t2)).csrf;
  // build the backup on disk: 2 files of 220 MB each (WAV header + noise-free zeros), then an empty content record and the end record
  const MB = 220, N = 2, bk = path.join(dir, 'big.mkbk'); const fd = fs.openSync(bk, 'w'); const w = (b) => fs.writeSync(fd, b); w(Buffer.from('MKBK1\n'));
  const hdr = (o) => { const b = Buffer.from(JSON.stringify(o)); const l4 = Buffer.alloc(4); l4.writeUInt32BE(b.length); return Buffer.concat([l4, b]); };
  const ids = []; const zero = Buffer.alloc(1048576);
  for (let i = 0; i < N; i++) { const id = crypto.randomBytes(16).toString('hex'); ids.push(id); const len = MB * 1048576; w(hdr({ t: 'file', id, ext: 'wav', orig: 'big' + i + '.wav', len })); const head = Buffer.alloc(1048576); head.write('RIFF', 0); head.writeUInt32LE(len - 8, 4); head.write('WAVEfmt ', 8); w(head); for (let k = 1; k < MB; k++) w(zero); }
  w(hdr({ t: 'end', len: 0 })); fs.closeSync(fd);
  const http = require('node:http'); const post = (file) => new Promise((ok, bad) => { const q = http.request(base + '/api/restore-all', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: cookie, 'X-CSRF-Token': csrf, Origin: base, 'Content-Length': fs.statSync(file).size } }, (res) => { let t = ''; res.on('data', (d) => (t += d)); res.on('end', () => ok({ status: res.statusCode, json: async () => JSON.parse(t) })); }); q.on('error', bad); fs.createReadStream(file).pipe(q); });
  let peak = 0, pk2 = 0; const iv = setInterval(() => { const m = process.memoryUsage(); peak = Math.max(peak, m.rss); pk2 = Math.max(pk2, m.arrayBuffers); }, 50); const base0 = process.memoryUsage().rss;
  const r = await post(bk); const rj = await r.json(); clearInterval(iv);
  assert.equal(r.status, 200, JSON.stringify(rj)); assert.equal(rj.files, N);
  for (const id of ids) { const info = await files.info(id); assert.ok(info && info.size === MB * 1048576, 'stored full size'); }
  console.log('  arrayBuffers peak MB', (pk2 / 1048576).toFixed(0)); const grow = (peak - base0) / 1048576; console.log('  memory growth during a ' + N * MB + ' MB restore: ' + grow.toFixed(0) + ' MB');
  assert.ok(grow < 200, 'memory grew by ' + grow.toFixed(0) + ' MB (the old code needed the whole file in memory)');
  // restoring again skips existing files (resume) and a cut-short file leaves no half-stored file
  const r2 = await post(bk); const r2j = await r2.json(); assert.equal(r2j.files, 0, 'second run restores nothing new');
  const cut = path.join(dir, 'cut.mkbk'); const sz = fs.statSync(bk).size; const nid = crypto.randomBytes(16).toString('hex'); const f2 = fs.openSync(cut, 'w'); const hb = Buffer.from(JSON.stringify({ t: 'file', id: nid, ext: 'wav', orig: 'x', len: 50 * 1048576 })); const l4 = Buffer.alloc(4); l4.writeUInt32BE(hb.length); const hd = Buffer.alloc(1048576); hd.write('RIFF', 0); hd.write('WAVEfmt ', 8); fs.writeSync(f2, Buffer.concat([Buffer.from('MKBK1\n'), l4, hb, hd, Buffer.alloc(5e6)])); fs.closeSync(f2);
  const r3 = await post(cut); assert.equal(r3.status, 400); assert.equal(await files.info(nid), null, 'no half file visible'); assert.ok(!fs.existsSync(dir + '/f/' + nid + '.bin'), 'partial data removed');
  console.log('1 group passed, 0 failed'); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
