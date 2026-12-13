'use strict';
// putStream on the MySQL file store (fake pool): chunks are exactly 1 MB, meta row appears only after the last chunk, abort removes everything.
const assert = require('node:assert/strict'), crypto = require('node:crypto');
(async () => {
  const chunks = [], metas = []; const pool = { async query() {}, async execute(sql, a) {
    if (/^INSERT INTO markaz_file_chunks/.test(sql)) chunks.push({ id: a[0], idx: a[1], n: a[2].length, b: Buffer.from(a[2]) });
    else if (/^INSERT INTO markaz_files/.test(sql)) metas.push({ id: a[0], size: a[4] });
    else if (/^DELETE FROM markaz_file_chunks/.test(sql)) { for (let i = chunks.length - 1; i >= 0; i--) if (chunks[i].id === a[0]) chunks.splice(i, 1); }
    else if (/^DELETE FROM markaz_files/.test(sql)) { for (let i = metas.length - 1; i >= 0; i--) if (metas[i].id === a[0]) metas.splice(i, 1); }
    return [[]]; } };
  const F = await require('../src/files').open({ mysql: { pool }, appKey: 'k' }); assert.equal(F.kind, 'mysql');
  const data = crypto.randomBytes(2.5 * 1048576 + 17); const id = 'a'.repeat(32); const w = await F.putStream({ id, ext: 'wav', orig: 'x', by: 'u' });
  for (let o = 0; o < data.length; o += 700001) await w.write(data.subarray(o, o + 700001)); assert.equal(metas.length, 0, 'not visible before finish'); await w.finish();
  assert.deepEqual(chunks.map((c) => c.n), [1048576, 1048576, 524288 + 17]); assert.deepEqual(chunks.map((c) => c.idx), [0, 1, 2]); assert.ok(Buffer.concat(chunks.map((c) => c.b)).equals(data), 'bytes identical'); assert.equal(metas[0].size, data.length);
  const w2 = await F.putStream({ id: 'b'.repeat(32), ext: 'wav', orig: 'x', by: 'u' }); await w2.write(crypto.randomBytes(1500000)); await w2.abort(); assert.ok(!chunks.some((c) => c.id === 'b'.repeat(32)) && metas.length === 1, 'abort leaves nothing');
  console.log('1 group passed, 0 failed');
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
