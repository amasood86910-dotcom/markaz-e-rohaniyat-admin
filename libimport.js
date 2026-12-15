'use strict';
// Library import: reads a web directory listing (Apache / nginx "Index of ..." page), downloads every PDF found
// and stores it in the file storage (MySQL when available). Sub-folders can become categories.
// Safety: the admin chooses the address, so the server refuses private / internal addresses (SSRF), limits sizes and counts,
// checks that each file really is a PDF, and runs one import at a time.
const http = require('node:http'), https = require('node:https'), dns = require('node:dns'), net = require('node:net'), crypto = require('node:crypto');
const F = require('./files');
const MAX_FILES = 500, MAX_DIRS = 60, MAX_DEPTH = 3, MAX_HTML = 2 * 1048576;
const arabicRe = /[؀-ۿ]/;

const isPrivate = (ip) => {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  const x = ip.toLowerCase(); if (x === '::1' || x === '::') return true; if (x.startsWith('::ffff:')) return isPrivate(x.slice(7)); return /^(fc|fd|fe[89ab])/.test(x);
};
const safeLookup = (allowPrivate) => (host, o, cb) => dns.lookup(host, { ...o, all: true }, (err, list) => {
  if (err) return cb(err);
  const ok = list.filter((a) => allowPrivate || !isPrivate(a.address)); if (!ok.length) return cb(new Error('This address is not allowed (private or internal network)'));
  if (o && o.all) return cb(null, ok); cb(null, ok[0].address, ok[0].family); });

function fetchBuf(u, { max, timeout, allowPrivate, hops = 3 }) {
  return new Promise((ok, bad) => {
    let url; try { url = new URL(u); } catch { return bad(new Error('Not a valid link')); }
    if (!/^https?:$/.test(url.protocol)) return bad(new Error('Only http:// or https:// links are allowed'));
    if (url.username || url.password) return bad(new Error('Link must not contain a password'));
    if (net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && !allowPrivate && isPrivate(url.hostname.replace(/^\[|\]$/g, ''))) return bad(new Error('This address is not allowed (private or internal network)'));
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, { lookup: safeLookup(allowPrivate), timeout, headers: { 'User-Agent': 'MarkazLibraryImport/1', Accept: '*/*' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); if (hops <= 0) return bad(new Error('Too many redirects')); return fetchBuf(new URL(res.headers.location, url).toString(), { max, timeout, allowPrivate, hops: hops - 1 }).then(ok, bad); }
      if (res.statusCode !== 200) { res.resume(); return bad(new Error('Server answered ' + res.statusCode)); }
      const len = Number(res.headers['content-length'] || 0); if (len > max) { res.resume(); return bad(new Error(`Too large (max ${Math.round(max / 1048576)} MB)`)); }
      const ch = []; let n = 0; res.on('data', (d) => { n += d.length; if (n > max) { req.destroy(new Error(`Too large (max ${Math.round(max / 1048576)} MB)`)); return; } ch.push(d); });
      res.on('end', () => ok({ buf: Buffer.concat(ch), url: url.toString(), type: String(res.headers['content-type'] || '') })); res.on('error', bad); });
    req.on('timeout', () => req.destroy(new Error('Timed out'))); req.on('error', bad);
  });
}

// returns { dirs: [url], pdfs: [url] } for one listing page
function parseListing(html, pageUrl) {
  const base = new URL(pageUrl), dirs = new Set(), pdfs = new Set();
  for (const m of html.matchAll(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const href = (m[1] ?? m[2] ?? '').trim(); if (!href || href[0] === '#' || /^(mailto|javascript):/i.test(href)) continue;
    let u; try { u = new URL(href, base); } catch { continue; }
    if (u.origin !== base.origin) continue; u.hash = '';
    if (u.search && /^\?[CDMNOS]=/.test(u.search)) continue; // sort links of the listing page
    const path = decodeURIComponent(u.pathname.replace(/%(?![0-9a-f]{2})/gi, '%25'));
    if (/\.pdf$/i.test(path)) { u.search = ''; pdfs.add(u.toString()); }
    else if (u.pathname.endsWith('/') && u.pathname.length > base.pathname.length && u.pathname.startsWith(base.pathname)) dirs.add(u.toString());
  }
  return { dirs: [...dirs], pdfs: [...pdfs] };
}
const nameOf = (u) => { let n = new URL(u).pathname.split('/').filter(Boolean).pop() || ''; try { n = decodeURIComponent(n); } catch {} return n; };
const titleOf = (u) => nameOf(u).replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Untitled';
const norm = (x) => String(x || '').toLowerCase().replace(/[_\-+]+/g, ' ').replace(/\s+/g, ' ').trim();
const slug = (x) => ((x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'c') + '-' + crypto.randomBytes(2).toString('hex');

function createImporter({ files, store, maxFile, maxTotal, allowPrivate = false }) {
  const jobs = new Map(); let running = null;
  const prune = () => { if (jobs.size > 20) for (const [k, j] of jobs) if (j.state !== 'running' && jobs.size > 20) jobs.delete(k); };

  async function run(job, rootUrl, o, by) {
    const log = (m) => { if (job.notes.length < 40) job.notes.push(m); };
    try {
      const cats = JSON.parse(JSON.stringify(store.getDraft().library_categories || [])), items = JSON.parse(JSON.stringify(store.getDraft().library || []));
      const known = new Set(items.map((x) => x.from).filter(Boolean));
      const findCat = (name) => { const k = norm(name); return cats.find((c) => c.id === name || norm(c.ur) === k || norm(c.en) === k || norm(c.id) === k); };
      // 1. collect pdf links (listing pages, up to MAX_DEPTH folders deep); first-level folder = category
      const found = []; const queue = [{ url: rootUrl, depth: 0, folder: '' }]; const seenDir = new Set([rootUrl]); let dirsRead = 0;
      while (queue.length && found.length < MAX_FILES) {
        const d = queue.shift(); if (++dirsRead > MAX_DIRS) { log('Stopped reading folders (limit ' + MAX_DIRS + ').'); break; }
        let page; try { page = await fetchBuf(d.url, { max: MAX_HTML, timeout: 30000, allowPrivate }); } catch (e) { if (d.depth === 0) throw new Error('Cannot read the directory: ' + e.message); log('Folder skipped: ' + nameOf(d.url) + ' (' + e.message + ')'); continue; }
        const L = parseListing(page.buf.toString('utf8'), page.url);
        for (const p of L.pdfs) if (found.length < MAX_FILES) found.push({ url: p, folder: d.folder });
        if (d.depth < MAX_DEPTH) for (const sd of L.dirs) if (!seenDir.has(sd)) { seenDir.add(sd); queue.push({ url: sd, depth: d.depth + 1, folder: d.depth === 0 ? nameOf(sd) : d.folder }); }
      }
      if (!found.length) throw new Error('No PDF files were found at this address. It must be a folder listing page that shows links to .pdf files.');
      job.total = found.length;
      // 2. download and store each pdf
      for (const f of found) {
        job.current = nameOf(f.url);
        try {
          if (known.has(f.url)) { job.skipped++; job.done++; continue; }
          const r = await fetchBuf(f.url, { max: maxFile, timeout: 180000, allowPrivate });
          if (F.sniff(r.buf) !== 'pdf') throw new Error('not a real PDF');
          if ((await files.total()) + r.buf.length > maxTotal) throw new Error('storage is full');
          const id = F.newId(); await files.put({ id, ext: 'pdf', orig: nameOf(f.url).slice(0, 150), by }, r.buf);
          let cat = o.category || '';
          if (o.byFolder && f.folder) { let c = findCat(f.folder); if (!c && o.createCats) { const nm = f.folder.replace(/[_]+/g, ' ').trim(); c = { id: slug(arabicRe.test(nm) ? '' : nm), ur: arabicRe.test(nm) ? nm : '', en: arabicRe.test(nm) ? '' : nm }; if (cats.length < 100) { cats.push(c); job.newCats.push(nm); } else c = null; } if (c) cat = c.id; }
          items.push({ title: titleOf(f.url), category: cat, author: '', url: `/f/${id}.pdf`, file: nameOf(f.url).slice(0, 200), from: f.url, size: r.buf.length });
          known.add(f.url); job.added++; job.done++;
        } catch (e) { job.failed++; job.done++; if (job.errors.length < 30) job.errors.push(`${nameOf(f.url)}: ${e.message}`); }
        if (items.length > 3000) { log('Library limit (3000 books) reached.'); break; }
      }
      // 3. save to the draft (one write)
      if (job.added) { store.putSection('library_categories', cats, by); store.putSection('library', items, by); }
      store.audit(by, 'library.import', `${rootUrl} added=${job.added} skipped=${job.skipped} failed=${job.failed}`, '');
      job.state = 'done';
    } catch (e) { job.state = 'error'; job.error = e.message; store.audit(by, 'library.import.fail', `${rootUrl} ${e.message}`.slice(0, 300), ''); }
    finally { job.current = ''; job.ended = Date.now(); running = null; }
  }
  return {
    start(rawUrl, o, by) {
      if (running) throw Object.assign(new Error('An import is already running. Wait for it to finish.'), { status: 409 });
      let u; try { u = new URL(String(rawUrl || '').trim()); } catch { throw Object.assign(new Error('Enter a valid directory link (https://...)'), { status: 400 }); }
      if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http:// or https:// links are allowed'), { status: 400 });
      if (!u.pathname.endsWith('/')) u.pathname += '/'; u.hash = '';
      const cat = String(o.category || ''); const cats = store.getDraft().library_categories || [];
      if (cat && !cats.some((c) => c.id === cat)) throw Object.assign(new Error('Unknown category'), { status: 400 });
      const id = crypto.randomBytes(8).toString('hex'); const job = { id, state: 'running', url: u.toString(), total: 0, done: 0, added: 0, skipped: 0, failed: 0, errors: [], notes: [], newCats: [], current: '', started: Date.now() };
      jobs.set(id, job); prune(); running = id; run(job, u.toString(), { category: cat, byFolder: !!o.byFolder, createCats: o.createCats !== false }, by); return id;
    },
    get: (id) => jobs.get(id) || null,
    // delete stored PDFs that no book (draft or live app) points to
    async cleanup() {
      const old = store.db.prepare('SELECT output_json FROM versions ORDER BY id DESC LIMIT 10').all().map((r) => r.output_json).join(' '); const used = JSON.stringify(store.getDraft().library) + old; let n = 0, bytes = 0;
      for (const f of await files.list()) if (f.ext === 'pdf' && !used.includes(f.id)) { await files.del(f.id); n++; bytes += f.size; }
      return { removed: n, mb: Math.round(bytes / 1048576 * 10) / 10 };
    },
    isPrivate,
  };
}
module.exports = { createImporter, parseListing, isPrivate };
