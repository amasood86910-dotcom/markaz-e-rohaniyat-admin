'use strict';
// putStream on the MySQL file store (fake pool): chunks are exactly 1 MB, meta row appears only after the last chunk, abort removes everything.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
(async () => {
  const chunks = [], metas = []; const pool = { async query() {}, async execute(sql, a) {
    if (/^INSERT INTO markaz_file_chunks/.test(sql)) chunks.push({ id: a[0], idx: a[1], n: a[2].length, b: Buffer.from(a[2]) });
    else if (/^INSERT INTO markaz_files/.test(sql)) metas.push({ id: a[0], size: a[4] });
    else if (/^DELETE FROM markaz_file_chunks WHERE id = \? AND idx >= \?/.test(sql)) { for (let i = chunks.length - 1; i >= 0; i--) if (chunks[i].id === a[0] && chunks[i].idx >= a[1]) chunks.splice(i, 1); }
    else if (/^SELECT COALESCE\(SUM\(LENGTH/.test(sql)) return [[{ s: chunks.filter((c) => c.id === a[0]).reduce((n, c) => n + c.n, 0) }]];
    else if (/^DELETE FROM markaz_file_chunks/.test(sql)) { for (let i = chunks.length - 1; i >= 0; i--) if (chunks[i].id === a[0]) chunks.splice(i, 1); }
    else if (/^DELETE FROM markaz_files/.test(sql)) { for (let i = metas.length - 1; i >= 0; i--) if (metas[i].id === a[0]) metas.splice(i, 1); }
    return [[]]; } };
  const F = await require('../src/files').open({ mysql: { pool }, appKey: 'k' }); assert.equal(F.kind, 'mysql');
  const data = crypto.randomBytes(2.5 * 1048576 + 17); const id = 'a'.repeat(32); const w = await F.putStream({ id, ext: 'wav', orig: 'x', by: 'u' });
  for (let o = 0; o < data.length; o += 700001) await w.write(data.subarray(o, o + 700001)); assert.equal(metas.length, 0, 'not visible before finish'); await w.finish();
  assert.deepEqual(chunks.map((c) => c.n), [1048576, 1048576, 524288 + 17]); assert.deepEqual(chunks.map((c) => c.idx), [0, 1, 2]); assert.ok(Buffer.concat(chunks.map((c) => c.b)).equals(data), 'bytes identical'); assert.equal(metas[0].size, data.length);
  const w2 = await F.putStream({ id: 'b'.repeat(32), ext: 'wav', orig: 'x', by: 'u' }); await w2.write(crypto.randomBytes(1500000)); await w2.abort(); assert.ok(!chunks.some((c) => c.id === 'b'.repeat(32)) && metas.length === 1, 'abort leaves nothing');
  // resumable big-file parts: out-of-order retry of a part overwrites its own chunks, size is verified at the end
  const pid = 'c'.repeat(32), big = crypto.randomBytes(3 * 1048576 + 5); await F.writePart(pid, 0, big.subarray(0, 1048576)); await F.writePart(pid, 1048576, big.subarray(1048576, 2 * 1048576)); await F.writePart(pid, 1048576, big.subarray(1048576, 2 * 1048576)); // retried part
  await F.writePart(pid, 2 * 1048576, big.subarray(2 * 1048576)); await F.finishPart(pid, { ext: 'wav', orig: 'x', by: 'u' }, big.length); const mine = chunks.filter((c) => c.id === pid).sort((x, y) => x.idx - y.idx); assert.deepEqual(mine.map((c) => c.idx), [0, 1, 2, 3]); assert.ok(Buffer.concat(mine.map((c) => c.b)).equals(big), 'parts reassemble byte-identical'); assert.ok(metas.some((m) => m.id === pid && m.size === big.length));
  const bad = 'd'.repeat(32); await F.writePart(bad, 0, crypto.randomBytes(1048576)); await assert.rejects(F.finishPart(bad, { ext: 'wav', orig: 'x', by: 'u' }, 5e6), /do not add up/); assert.ok(!chunks.some((c) => c.id === bad) && !metas.some((m) => m.id === bad), 'incomplete file leaves nothing');
  console.log('1 group passed, 0 failed');
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
