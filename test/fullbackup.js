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

  const png = () => Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489','hex'), crypto.randomBytes(3000)]);
  const pub = client(); await pub.login('pub'); let names = [];
  console.log('\nFull backup keeps gallery images across installations');
  await t('upload 3 gallery images and put them in the gallery', async () => { for (let i = 0; i < 3; i++) { const r = await pub.req('POST', '/api/media', { name: 'p' + i + '.png', data: png().toString('base64') }); assert.equal(r.status, 200, r.text); names.push(r.json.name); } const g = names.map((n, i) => ({ u: '/media/' + n, c: { ur: 'تصویر ' + i, en: 'Photo ' + i } })); const r = await pub.req('PUT', '/api/draft/gallery', { value: g }); assert.equal(r.status, 200, r.text); });
  let full;
  await t('full backup contains the pictures themselves', async () => { const r = await pub.req('GET', '/api/export-full'); assert.equal(r.status, 200); full = JSON.parse(r.text); assert.equal(full.__media.length, 3); assert.ok(full.__media.every((m) => m.b64.length > 3000)); assert.ok(full.gallery[0].u.startsWith('https://admin.test/media/')); });
  await t('restore on a NEW empty server (other address) brings every picture back', async () => {
    const store2 = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://new-host.example' }); store2.createAdmin('pub', PW, 'publisher');
    const srv2 = createServer(store2, { secure: false, trustProxy: false }); await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
    assert.equal(store2.listMedia().length, 0);
    const base2 = 'http://127.0.0.1:' + srv2.address().port, host2 = '127.0.0.1:' + srv2.address().port; const c2 = { cookie: '', csrf: '' };
    c2.req = async (method, url, body) => { const headers = { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(c2.cookie ? { Cookie: c2.cookie } : {}), ...(method !== 'GET' ? { Origin: 'http://' + host2 } : {}), ...(method !== 'GET' && c2.csrf ? { 'X-CSRF-Token': c2.csrf } : {}) }; const r = await fetch(base2 + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) c2.cookie = sc.split(';')[0]; const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { status: r.status, json: j, text: txt }; };
    const a1 = await c2.req('POST', '/api/login', { username: 'pub', password: PW }); assert.equal(a1.status, 200, a1.text);
    const ad = store2.adminByName('pub'); const step = Math.floor(Date.now() / 30000); store2.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, ad.id);
    const b1 = await c2.req('POST', '/api/login/totp', { pending: a1.json.pending, code: K.hotp(K.b32dec(store2.totpSecret(ad)), step) }); assert.equal(b1.status, 200, b1.text); c2.csrf = b1.json.csrf;
    const ir = await c2.req('POST', '/api/import', { content: full }); assert.equal(ir.status, 200, ir.text); assert.equal(ir.json.images, 3);
    assert.equal(store2.listMedia().length, 3); for (const n of names) { const m = store2.getMedia(n); assert.ok(m && m.data.length > 3000); }
    const gd = store2.getDraft().gallery; assert.equal(gd.length, 3); assert.ok(gd.every((x) => x.u.startsWith('/media/')), JSON.stringify(gd[0]));
     srv2.close(); });
  await t('COMPLETE backup (.mkbk): images + audio + video + pdf survive a restore on an empty server', async () => {
    const mp3b = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), crypto.randomBytes(9e6)]);
    const mp4b = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.from([0, 0, 0, 0]), crypto.randomBytes(5e6)]);
    const pdfb = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(20000)]);
    const ids = []; for (const [b, n] of [[mp3b, 'a.mp3'], [mp4b, 'v.mp4'], [pdfb, 'b.pdf']]) { const r = await pub.req('POST', '/api/files?name=' + n + (n.endsWith('.pdf') ? '&want=pdf' : ''), b, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }); assert.equal(r.status, 200, r.text); ids.push([r.json.id, r.json.size, r.json.ext]); }
    const dl = await fetch(base + '/api/backup-all', { headers: { Cookie: pub.cookie } }); assert.equal(dl.status, 200); const bk = Buffer.from(await dl.arrayBuffer()); assert.equal(bk.subarray(0, 6).toString(), 'MKBK1\n'); assert.ok(bk.length > 14e6);
    const store3 = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://third.example' }); store3.createAdmin('pub', PW, 'publisher');
    const files3 = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf3' + Date.now() }); const srv3 = createServer(store3, { secure: false, trustProxy: false, files: files3 }); await new Promise((r) => srv3.listen(0, '127.0.0.1', r));
    const b3 = 'http://127.0.0.1:' + srv3.address().port, h3 = '127.0.0.1:' + srv3.address().port; const c3 = { cookie: '', csrf: '' };
    const rq = async (method, url, body, raw) => { const headers = { ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...(c3.cookie ? { Cookie: c3.cookie } : {}), ...(method !== 'GET' ? { Origin: 'http://' + h3 } : {}), ...(method !== 'GET' && c3.csrf ? { 'X-CSRF-Token': c3.csrf } : {}) }; const r = await fetch(b3 + url, { method, headers, body: body !== undefined ? (raw ? body : JSON.stringify(body)) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) c3.cookie = sc.split(';')[0]; const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { status: r.status, json: j, text: txt }; };
    const a1 = await rq('POST', '/api/login', { username: 'pub', password: PW }); const ad = store3.adminByName('pub'); const step = Math.floor(Date.now() / 30000); store3.db.prepare('UPDATE admins SET totp_last=? WHERE id=?').run(step - 1, ad.id);
    const b1 = await rq('POST', '/api/login/totp', { pending: a1.json.pending, code: K.hotp(K.b32dec(store3.totpSecret(ad)), step) }); c3.csrf = b1.json.csrf;
    { let o = 6; const L = []; while (o < bk.length) { const hl = bk.readUInt32BE(o); const h = JSON.parse(bk.subarray(o + 4, o + 4 + hl)); L.push(h.t + ':' + h.len); o += 4 + hl + h.len; }  } const cut = await rq('POST', '/api/restore-all', bk.subarray(0, bk.length - 40), true); assert.equal(cut.status, 400, 'a cut-short file is refused'); assert.equal((store3.getDraft().gallery || []).length, 0, 'nothing applied from a broken file');
    const ok = await rq('POST', '/api/restore-all', bk, true); assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.skipped, 0); assert.equal(store3.listMedia().length, 3);
    for (const [id, size, ext] of ids) { const inf = await files3.info(id); assert.ok(inf && inf.size === size && inf.ext === ext, 'file ' + id); }
    const sha = (b) => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
    for (const n of names) assert.equal(sha(store3.getMedia(n).data), sha(store.getMedia(n).data), 'image bytes identical: ' + n);
    const orig = { [ids[0][0]]: mp3b, [ids[1][0]]: mp4b, [ids[2][0]]: pdfb }; for (const [id, size] of ids) assert.equal(sha(await files3.range(id, 0, size - 1)), sha(orig[id]), 'file bytes identical: ' + id);
    const dj = JSON.stringify(store3.getDraft().gallery.map((g) => g.c)), dj0 = JSON.stringify(store.getDraft().gallery.map((g) => g.c)); assert.equal(dj, dj0, 'gallery captions identical');
    assert.equal(store3.getDraft().gallery.length, 3); assert.ok(store3.getDraft().gallery.every((g) => g.u.startsWith('/media/'))); srv3.close(); });
  await t('security: backup / restore need the right role, login and CSRF token', async () => {
    const anon = client(); assert.equal((await anon.req('GET', '/api/backup-all')).status, 401); assert.equal((await anon.req('POST', '/api/restore-all', Buffer.from('MKBK1\n'), { raw: true })).status, 401);
    const ed2 = client(); await ed2.login('edit'); assert.equal((await ed2.req('POST', '/api/restore-all', Buffer.from('MKBK1\n'), { raw: true })).status, 403, 'editor cannot restore');
    assert.equal((await pub.req('POST', '/api/restore-all', Buffer.from('MKBK1\n'), { raw: true, noCsrf: true })).status, 403, 'CSRF token required');
    assert.equal((await pub.req('POST', '/api/restore-all', Buffer.from('MKBK1\n'), { raw: true, origin: 'http://evil.example' })).status, 403, 'foreign origin refused');
    assert.equal((await pub.req('POST', '/api/restore-all', Buffer.from('JUNKJUNKJUNK'), { raw: true })).status, 400, 'non-backup file refused'); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
