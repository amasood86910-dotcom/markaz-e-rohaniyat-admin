'use strict';
// Audio / video file storage. Files are kept OUTSIDE the SQLite snapshot (they would make it huge):
// in MySQL, cut into 1 MB pieces, so they survive every GoDaddy publish. Without MySQL they go to DATA_DIR/files
// (fine for testing, but the host wipes that folder on publish).
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const CH = 1024 * 1024;
const KINDS = { mp3: 'audio/mpeg', aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm' };
// Decide the real type from the first bytes (the file name and the browser's claim are not trusted).
function sniff(b) {
  if (b.length < 12) return null;
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (b.subarray(0, 3).toString('latin1') === 'ID3') return 'mp3';
  if (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0) return (b[1] & 0x06) === 0 ? 'aac' : 'mp3';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return b.subarray(8, 12).toString('latin1') === 'M4A ' ? 'm4a' : 'mp4';
  if (b.subarray(0, 4).toString('latin1') === 'OggS') return 'ogg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE') return 'wav';
  if (b.subarray(0, 4).toString('latin1') === 'fLaC') return 'flac';
  if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'webm';
  return null;
}
async function open({ mysql, dir, appKey }) {
  if (mysql && mysql.pool) {
    const P = mysql.pool;
    await P.query('CREATE TABLE IF NOT EXISTS markaz_files (id CHAR(32) NOT NULL PRIMARY KEY, app VARCHAR(32) NOT NULL, ext VARCHAR(8) NOT NULL, orig VARCHAR(200), size BIGINT NOT NULL, by_user VARCHAR(64), saved_at BIGINT NOT NULL, KEY app_at (app, saved_at))');
    await P.query('CREATE TABLE IF NOT EXISTS markaz_file_chunks (id CHAR(32) NOT NULL, idx INT NOT NULL, bytes MEDIUMBLOB NOT NULL, PRIMARY KEY (id, idx))');
    return { kind: 'mysql',
      async put(m, buf) { await P.execute('INSERT INTO markaz_files (id, app, ext, orig, size, by_user, saved_at) VALUES (?,?,?,?,?,?,?)', [m.id, appKey, m.ext, m.orig, buf.length, m.by, Date.now()]);
        try { for (let i = 0, n = 0; i < buf.length; i += CH, n++) await P.execute('INSERT INTO markaz_file_chunks (id, idx, bytes) VALUES (?,?,?)', [m.id, n, buf.subarray(i, i + CH)]); }
        catch (e) { await this.del(m.id); throw e; } },
      // streaming write for very large restores: nothing larger than one 1 MB chunk is held in memory; the file only becomes visible (meta row) after the last chunk
      async putStream(m) { await P.execute('DELETE FROM markaz_file_chunks WHERE id = ?', [m.id]); let acc = [], accN = 0, n = 0, total = 0; const self = this;
        const flush = async () => { if (!accN) return; const b = acc.length > 1 ? Buffer.concat(acc) : acc[0]; acc = []; accN = 0; await P.execute('INSERT INTO markaz_file_chunks (id, idx, bytes) VALUES (?,?,?)', [m.id, n++, b]); };
        return { async write(b) { total += b.length; acc.push(b); accN += b.length; if (accN >= CH) { const all = Buffer.concat(acc); acc = []; accN = 0; let o = 0; for (; all.length - o >= CH; o += CH) await P.execute('INSERT INTO markaz_file_chunks (id, idx, bytes) VALUES (?,?,?)', [m.id, n++, all.subarray(o, o + CH)]); if (o < all.length) { acc.push(all.subarray(o)); accN = all.length - o; } } },
          async finish() { await flush(); await P.execute('INSERT INTO markaz_files (id, app, ext, orig, size, by_user, saved_at) VALUES (?,?,?,?,?,?,?)', [m.id, appKey, m.ext, m.orig, total, m.by, Date.now()]); },
          async abort() { await self.del(m.id).catch(() => {}); } }; },
      // resumable big-file restore: parts of N x 1 MB are written at their offset; the file becomes visible only at finishPart
      async writePart(id, off, buf) { if (off % CH) throw new Error('part offset must be a multiple of 1 MB'); const i0 = off / CH; await P.execute('DELETE FROM markaz_file_chunks WHERE id = ? AND idx >= ?', [id, i0]); let n = 0; for (let o = 0; o < buf.length; o += CH, n++) await P.execute('INSERT INTO markaz_file_chunks (id, idx, bytes) VALUES (?,?,?)', [id, i0 + n, buf.subarray(o, o + CH)]); },
      async finishPart(id, m, total) { const [r] = await P.execute('SELECT COALESCE(SUM(LENGTH(bytes)),0) AS s FROM markaz_file_chunks WHERE id = ?', [id]); if (Number(r[0].s) !== total) { await this.del(id); throw new Error('file parts do not add up (' + r[0].s + ' of ' + total + ')'); } await P.execute('INSERT INTO markaz_files (id, app, ext, orig, size, by_user, saved_at) VALUES (?,?,?,?,?,?,?)', [id, appKey, m.ext, m.orig, total, m.by, Date.now()]); },
      async info(id) { const [r] = await P.execute('SELECT id, ext, orig, size, by_user, saved_at FROM markaz_files WHERE id = ?', [id]); return r[0] ? { id: r[0].id, ext: r[0].ext, orig: r[0].orig, size: Number(r[0].size), by: r[0].by_user, at: Number(r[0].saved_at) } : null; },
      async range(id, s, e) { const [r] = await P.execute('SELECT idx, bytes FROM markaz_file_chunks WHERE id = ? AND idx BETWEEN ? AND ? ORDER BY idx', [id, Math.floor(s / CH), Math.floor(e / CH)]);
        const all = Buffer.concat(r.map((x) => Buffer.from(x.bytes))); const off = Math.floor(s / CH) * CH; return all.subarray(s - off, e - off + 1); },
      async list(o) { const [r] = await P.execute('SELECT id, ext, orig, size, by_user, saved_at FROM markaz_files WHERE app = ? ORDER BY saved_at DESC' + (o && o.all ? '' : ' LIMIT 2000'), [appKey]); return r.map((x) => ({ id: x.id, ext: x.ext, orig: x.orig, size: Number(x.size), by: x.by_user, at: Number(x.saved_at) })); },
      async total() { const [r] = await P.execute('SELECT COALESCE(SUM(size),0) s FROM markaz_files WHERE app = ?', [appKey]); return Number(r[0].s); },
      async del(id) { await P.execute('DELETE FROM markaz_file_chunks WHERE id = ?', [id]); await P.execute('DELETE FROM markaz_files WHERE id = ?', [id]); } };
  }
  fs.mkdirSync(dir, { recursive: true });
  const meta = (id) => { try { return JSON.parse(fs.readFileSync(path.join(dir, id + '.json'), 'utf8')); } catch { return null; } };
  return { kind: 'disk',
    async put(m, buf) { fs.writeFileSync(path.join(dir, m.id + '.bin'), buf); fs.writeFileSync(path.join(dir, m.id + '.json'), JSON.stringify({ id: m.id, ext: m.ext, orig: m.orig, size: buf.length, by: m.by, at: Date.now() })); },
    async putStream(m) { const bin = path.join(dir, m.id + '.bin'); const fd = fs.openSync(bin, 'w'); let total = 0; let closed = false; const close = () => { if (!closed) { closed = true; fs.closeSync(fd); } };
      return { async write(b) { fs.writeSync(fd, b, 0, b.length); total += b.length; }, async finish() { close(); fs.writeFileSync(path.join(dir, m.id + '.json'), JSON.stringify({ id: m.id, ext: m.ext, orig: m.orig, size: total, by: m.by, at: Date.now() })); }, async abort() { try { close(); } catch {} fs.rmSync(bin, { force: true }); } }; },
    async writePart(id, off, buf) { const f = path.join(dir, id + '.bin'); const fd = fs.openSync(f, off === 0 ? 'w' : 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, off); } finally { fs.closeSync(fd); } },
    async finishPart(id, m, total) { const f = path.join(dir, id + '.bin'); if (!fs.existsSync(f) || fs.statSync(f).size !== total) { fs.rmSync(f, { force: true }); throw new Error('file parts do not add up'); } fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({ id, ext: m.ext, orig: m.orig, size: total, by: m.by, at: Date.now() })); },
    async info(id) { return meta(id); },
    async range(id, s, e) { const fd = fs.openSync(path.join(dir, id + '.bin'), 'r'); try { const b = Buffer.alloc(e - s + 1); fs.readSync(fd, b, 0, b.length, s); return b; } finally { fs.closeSync(fd); } },
    async list() { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => meta(f.slice(0, -5))).filter(Boolean).sort((a, b) => b.at - a.at); },
    async total() { return (await this.list()).reduce((s, x) => s + x.size, 0); },
    async del(id) { fs.rmSync(path.join(dir, id + '.bin'), { force: true }); fs.rmSync(path.join(dir, id + '.json'), { force: true }); } };
}
module.exports = { open, sniff, KINDS, newId: () => crypto.randomBytes(16).toString('hex') };
