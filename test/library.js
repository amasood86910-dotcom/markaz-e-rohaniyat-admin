'use strict';
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Store } = require('../src/db'), { createServer } = require('../src/server'), K = require('../src/cryptoutil');
let pass = 0, fail = 0; const t = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e.stack || e).split('\n').slice(0, 3).join('\n      ')); } };

(async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const store = Store(':memory:', { keyHex: key, baseUrl: 'https://admin.test' });
  const files = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mf' + Date.now() }); const srv = createServer(store, { testFreeReg: true, secure: false, trustProxy: false, files, maxUploadMb: 1, maxTotalMb: 6, allowPrivateImport: true }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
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

  const pdf = (n, tag = 'x') => Buffer.concat([Buffer.from('%PDF-1.4\n% ' + tag + '\n'), Buffer.alloc(n, 0x20), Buffer.from('\n%%EOF')]);
  const upPdf = (c, buf, name = 'b.pdf', want = true) => c.req('POST', '/api/files?name=' + encodeURIComponent(name) + (want ? '&want=pdf' : ''), buf, { raw: true });
  const ed = client(); await ed.login('edit'); const pub = client(); await pub.login('pub');
  // a tiny web server that looks like an Apache directory listing
  const http = require('node:http');
  const P = { '/books/a.pdf': pdf(2000, 'a'), '/books/Hadith/h1.pdf': pdf(3000, 'h1'), '/books/Hadith/h2.pdf': pdf(3000, 'h2'), '/books/Seerah/%D8%B3%DB%8C%D8%B1%D8%AA/s1.pdf': pdf(1000, 's1'), '/books/new%20folder/n1.pdf': pdf(1500, 'n1'), '/books/Fake/fake.pdf': Buffer.from('not a pdf at all, just text'), '/books/Fake/big.pdf': pdf(1.3e6, 'big') };
  const page = (links) => '<html><head><title>Index of</title></head><body><h1>Index of /books</h1><a href="?C=N;O=D">Name</a><a href="../">Parent Directory</a><a href="https://other.example/x.pdf">ext</a>' + links.map((l) => `<a href="${l}">${l}</a>`).join('') + '</body></html>';
  const L = { '/books/': page(['a.pdf', 'Hadith/', 'Seerah/', 'new%20folder/', 'Fake/']), '/books/Hadith/': page(['h1.pdf', 'h2.pdf']), '/books/Seerah/': page(['%D8%B3%DB%8C%D8%B1%D8%AA/']), '/books/Seerah/%D8%B3%DB%8C%D8%B1%D8%AA/': page(['s1.pdf']), '/books/new%20folder/': page(['n1.pdf']), '/books/Fake/': page(['fake.pdf', 'big.pdf']), '/empty/': page(['readme.txt']) };
  const web = http.createServer((q, r) => { if (q.url === '/redir/') { r.writeHead(302, { Location: 'http://127.0.0.1:' + web.address().port + '/books/' }); return r.end(); } const u = q.url.split('?')[0]; if (L[u]) { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(L[u]); } if (P[u]) { r.writeHead(200, { 'Content-Type': 'application/pdf' }); return r.end(P[u]); } r.writeHead(404); r.end('no'); });
  await new Promise((r) => web.listen(0, '127.0.0.1', r)); const WB = 'http://127.0.0.1:' + web.address().port;
  const wait = async (c, id) => { for (let i = 0; i < 200; i++) { const r = await c.req('GET', '/api/library/import/' + id); if (r.json && r.json.state !== 'running') return r.json; await new Promise((x) => setTimeout(x, 50)); } throw new Error('import did not finish'); };

  { const boss = client(); await boss.login('boss'); await boss.req('PUT', '/api/draft/protect', { value: { members_on: false } }); await pub.req('POST', '/api/publish', { note: 'open' }); }
  console.log('\nLibrary: defaults, PDF upload');
  await t('the 8 standard categories are there by default', async () => { const d = store.getDraft().library_categories; assert.equal(d.length, 8); assert.deepEqual(d.map((c) => c.id), ['quran', 'hadith', 'duas', 'tasawwuf', 'fiqh', 'wazaif', 'seerah', 'naat']); assert.ok(d[0].ur.includes('قرآن') && d[0].en === 'Holy Quran'); });
  let u1;
  await t('upload a real PDF (checked by content)', async () => { const r = await upPdf(ed, pdf(5000), 'کتاب 1.pdf'); assert.equal(r.status, 200, r.text); assert.match(r.json.url, /^\/f\/[a-f0-9]{32}\.pdf$/); u1 = r.json; });
  await t('fake PDF (text renamed .pdf) is refused', async () => { assert.equal((await upPdf(ed, Buffer.from('hello this is just text, not a pdf'), 'x.pdf')).status, 400); });
  await t('an mp3 cannot sneak in as a library PDF, and a PDF is not accepted on the audio page', async () => { assert.equal((await upPdf(ed, Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(100)]), 'a.pdf')).status, 400); assert.equal((await upPdf(ed, pdf(500), 'a.pdf', false)).status, 400); });
  await t('lists: PDFs only on the library list, audio list stays clean', async () => { const a = await ed.req('GET', '/api/files?kind=pdf'); assert.equal(a.json.files.length, 1); const b = await ed.req('GET', '/api/files'); assert.equal(b.json.files.filter((x) => x.ext === 'pdf').length, 0); });
  await t('a book can point to the stored PDF; link becomes absolute on publish', async () => { const r = await pub.req('PUT', '/api/draft/library', { value: [{ title: 'کتاب 1', category: 'quran', author: 'A', url: u1.url, file: 'کتاب 1.pdf', size: 5000 }] }); assert.equal(r.status, 200, r.text); const o = store.preview(); assert.equal(o.library[0].url, 'https://admin.test' + u1.url); assert.equal(o.library[0].size, 5000); });
  await t('the PDF is served with the right type and works with Range', async () => { const r = await fetch(base + u1.url); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf'); assert.equal(r.headers.get('content-disposition'), 'inline'); const g = await fetch(base + u1.url, { headers: { Range: 'bytes=0-4' } }); assert.equal(g.status, 206); assert.equal(await g.text(), '%PDF-'); });
  await t('made-up /f/ pdf path is refused', async () => { assert.equal((await pub.req('PUT', '/api/draft/library', { value: [{ title: 'x', url: '/f/../../etc/passwd.pdf' }] })).status, 400); });

  console.log('\nLibrary: import from a directory');
  await t('editor cannot start an import (publisher only); anonymous neither', async () => { assert.equal((await ed.req('POST', '/api/library/import', { url: WB + '/books/' })).status, 403); assert.equal((await client().req('POST', '/api/library/import', { url: WB + '/books/' })).status, 401); });
  await t('bad addresses are refused', async () => { for (const u of ['', 'ftp://x/y/', 'not a url', 'file:///etc/']) assert.equal((await pub.req('POST', '/api/library/import', { url: u })).status, 400, u); });
  let job;
  await t('import: folders become categories (existing matched, new created), files stored and listed', async () => {
    const r = await pub.req('POST', '/api/library/import', { url: WB + '/books', byFolder: true, createCats: true }); assert.equal(r.status, 200, r.text);
    assert.equal((await pub.req('POST', '/api/library/import', { url: WB + '/books/' })).status, 409); // one at a time
    job = await wait(pub, r.json.id); assert.equal(job.state, 'done', JSON.stringify(job)); });
  await t('result counts: 5 good PDFs, the fake and the oversize one failed with a reason', async () => { assert.equal(job.total, 7); assert.equal(job.added, 5); assert.equal(job.failed, 2); assert.ok(job.errors.some((e) => e.includes('fake.pdf') && e.includes('not a real PDF'))); assert.ok(job.errors.some((e) => e.includes('big.pdf') && /Too large/.test(e))); });
  await t('files are in storage and books are in the draft with sizes and source', async () => { const d = store.getDraft(); assert.equal(d.library.length, 6); const h1 = d.library.find((b) => b.title === 'h1'); assert.equal(h1.size, P['/books/Hadith/h1.pdf'].length); assert.equal(h1.from, WB + '/books/Hadith/h1.pdf'); assert.match(h1.url, /^\/f\/[a-f0-9]{32}\.pdf$/); const f = await fetch(base + h1.url); assert.equal((await f.arrayBuffer()).byteLength, h1.size); });
  await t('category by folder: "Hadith" matched the existing Hadith category, "Seerah" matched, a new category was created for "new folder"', async () => { const d = store.getDraft(); const by = (t) => d.library.find((b) => b.title === t).category; assert.equal(by('h1'), 'hadith'); assert.equal(by('h2'), 'hadith'); assert.equal(by('s1'), 'seerah'); assert.equal(by('a'), ''); const nc = d.library_categories.find((c) => c.id === by('n1')); assert.ok(nc && nc.en === 'new folder'); assert.equal(d.library_categories.length, 9); assert.deepEqual(job.newCats, ['new folder']); });
  await t('running the same import again adds nothing (duplicates skipped)', async () => { const r = await pub.req('POST', '/api/library/import', { url: WB + '/books/', byFolder: true }); const j = await wait(pub, r.json.id); assert.equal(j.added, 0); assert.equal(j.skipped, 5); assert.equal(store.getDraft().library.length, 6); });
  await t('import into one chosen category without folder mapping', async () => { store.putSection('library', [], 'x'); const r = await pub.req('POST', '/api/library/import', { url: WB + '/books/Hadith/', category: 'duas' }); const j = await wait(pub, r.json.id); assert.equal(j.added, 2); assert.ok(store.getDraft().library.every((b) => b.category === 'duas')); });
  await t('unknown category is refused', async () => { assert.equal((await pub.req('POST', '/api/library/import', { url: WB + '/books/', category: 'nope' })).status, 400); });
  await t('a page with no PDFs gives a clear error and changes nothing', async () => { const n = store.getDraft().library.length; const r = await pub.req('POST', '/api/library/import', { url: WB + '/empty/' }); const j = await wait(pub, r.json.id); assert.equal(j.state, 'error'); assert.match(j.error, /No PDF files/); assert.equal(store.getDraft().library.length, n); });
  await t('redirects are followed (to the same kind of safe address)', async () => { store.putSection('library', [], 'x'); const r = await pub.req('POST', '/api/library/import', { url: WB + '/redir/', category: 'fiqh' }); const j = await wait(pub, r.json.id); assert.equal(j.state, 'done', JSON.stringify(j)); assert.ok(j.added >= 1); });
  await t('the import is written to the audit log', async () => { assert.ok(store.db.prepare("SELECT count(*) c FROM audit WHERE action='library.import'").get().c >= 3); });
  await t('the storage cap stops an import cleanly (rest reported as failed)', async () => { store.putSection('library', [], 'x'); const cap = 6 * 1048576; while (cap - (await files.total()) > 1040000) await upPdf(ed, pdf(1000000, 'f' + Math.random())); const left = cap - (await files.total()); assert.equal((await upPdf(ed, pdf(left - 4500, 'fill'))).status, 200); const r = await pub.req('POST', '/api/library/import', { url: WB + '/books/Hadith/' }); const j = await wait(pub, r.json.id); assert.equal(j.added, 1); assert.equal(j.failed, 1); assert.ok(j.errors.some((e) => /full/.test(e)), JSON.stringify(j.errors)); });

  console.log('\nLibrary: safety and cleanup');
  await t('without the test switch, local / private addresses are blocked (SSRF)', async () => {
    const store2 = Store(':memory:', { keyHex: crypto.randomBytes(32).toString('hex'), baseUrl: 'https://admin.test' }); const files2 = await require('../src/files').open({ dir: require('node:os').tmpdir() + '/mg' + Date.now() });
    const imp = require('../src/libimport').createImporter({ files: files2, store: store2, maxFile: 1e6, maxTotal: 5e6, allowPrivate: false });
    for (const u of [WB + '/books/', 'http://localhost:1/x/', 'http://169.254.169.254/latest/', 'http://10.0.0.5/a/', 'http://[::1]/a/']) { const id = imp.start(u, {}, 'x'); let j; for (let i = 0; i < 100; i++) { j = imp.get(id); if (j.state !== 'running') break; await new Promise((r) => setTimeout(r, 30)); } assert.equal(j.state, 'error', u); assert.match(j.error, /not allowed|Cannot read/, u); }
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.64.0.1']) assert.equal(imp.isPrivate(ip), true, ip); for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111']) assert.equal(imp.isPrivate(ip), false, ip); });
  await t('cleanup removes only PDFs that no book uses (draft or live)', async () => { store.putSection('library', [{ title: 'keep', url: u1.url }], 'x'); const before = (await ed.req('GET', '/api/files?kind=pdf')).json.files.length; assert.ok(before > 3); const r = await pub.req('POST', '/api/library/cleanup', {}); assert.equal(r.status, 200); assert.equal(r.json.removed, before - 1); assert.equal((await fetch(base + u1.url)).status, 200); assert.equal((await ed.req('GET', '/api/files?kind=pdf')).json.files.length, 1); assert.equal((await ed.req('POST', '/api/library/cleanup', {})).status, 403); });
  await t('deleting a PDF still in use is refused', async () => { assert.equal((await pub.req('DELETE', '/api/files/' + u1.id)).status, 409); });
  web.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
