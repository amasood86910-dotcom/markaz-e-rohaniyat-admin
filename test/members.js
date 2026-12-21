'use strict';
const C = require('../src/content');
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

  const boss = client(); await boss.login('boss'); const ed = client(); await ed.login('edit');
  const mp3 = (n) => Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(n, 0x55)]);
  const up = async (c, name) => (await c.req('POST', '/api/files?name=' + encodeURIComponent(name), mp3(2000), { raw: true, headers: { 'Content-Type': 'application/octet-stream' } })).json;
  const pubF = await up(boss, 'public.mp3'), privF = await up(boss, 'private.mp3');
  // public naat uses public.mp3; the locked "media" section uses private.mp3 ; a locked wazeefa has text
  const put = async (s, v) => { const r = await boss.req('PUT', '/api/draft/' + s, { value: v }); if (r.status !== 200) throw new Error(s + ': ' + r.text); return r; };
  const puts = [];
  await put('naat', [{ group: 'naat', title_ur: 'نعت', audio: pubF.url }]); await put('media', [{ title: 'Secret', category: 'x', url: privF.url }]);
  await put('wazaif', [{ title_ur: 'خفیہ وظیفہ', title_en: 'SECRET-WAZIFA', text_ur: 'متن', ref: 'ماخذ', verified: true }]); store.verifyRebaseline('test'); // this test is about locked sections, not review: treat the sample wazifa as already verified
  await put('protect', { members_on: true, prem_wazaif: true, prem_av: true, prem_amal: true, prem_bayat: true, prem_gal: true, prem_taw: true });
  const pubd = await boss.req('POST', '/api/publish', { note: 'm' });
  const getJ = async (u, h = {}) => { const r = await fetch(base + u, { headers: h }); const x = await r.text(); let j = null; try { j = JSON.parse(x); } catch {} return { status: r.status, j, x, headers: r.headers }; };

  console.log('\nMembers');
  await t('publish works and public file lists protected sections', async () => { assert.equal(pubd.status, 200, pubd.text); const r = await getJ('/content.json'); assert.equal(r.status, 200); assert.ok(r.j.protected_sections.includes('wazaif') && r.j.protected_sections.includes('media')); });
  await t('public content.json no longer contains locked sections or their text', async () => { const r = await getJ('/content.json'); assert.ok(!('wazaif' in r.j) && !('media' in r.j)); assert.ok(!r.x.includes('SECRET-WAZIFA')); assert.ok(r.x.includes(pubF.id)); assert.ok(!r.x.includes(privF.id)); });
  await t('private file refused without membership; public file still opens', async () => { assert.equal((await fetch(base + privF.url)).status, 403); assert.equal((await fetch(base + pubF.url)).status, 200); });
  await t('private.json needs a token', async () => { assert.equal((await getJ('/app/private.json')).status, 401); assert.equal((await getJ('/app/private.json', { Authorization: 'Bearer ' + 'a'.repeat(64) })).status, 401); });
  await t('only an owner can manage members', async () => { assert.equal((await ed.req('GET', '/api/members')).status, 403); assert.equal((await ed.req('POST', '/api/members', { name: 'x' })).status, 403); });
  const mk = await boss.req('POST', '/api/members', { name: 'Ali', phone: '0300', max_devices: 2 }); const M = mk.json && mk.json.member;
  await t('owner creates a member with a random ID', async () => { assert.equal(mk.status, 200); assert.match(M.code, /^AMR-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/); });
  const act = (code, dev = 'device-AAAA1111') => fetch(base + '/api/app/activate', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'capacitor://localhost' }, body: JSON.stringify({ code, device: dev }) }).then(async (r) => ({ status: r.status, j: await r.json(), h: r.headers }));
  await t('wrong ID is refused (403)', async () => { assert.equal((await act('AMR-ZZZZ-ZZZZ')).status, 403); assert.equal((await act('')).status, 403); });
  const a1 = await act(M.code.toLowerCase());
  await t('app can activate from its own origin (no cookie, lower-case ID ok)', async () => { assert.equal(a1.status, 200); assert.match(a1.j.token, /^[a-f0-9]{64}$/); assert.equal(a1.h.get('access-control-allow-origin'), '*'); });
  await t('bad device id is refused', async () => { assert.equal((await act(M.code, 'x')).status, 400); });
  const B = { Authorization: 'Bearer ' + a1.j.token };
  const pv = await getJ('/app/private.json', B);
  await t('member gets locked sections with signed links', async () => { assert.equal(pv.status, 200); assert.equal(pv.j.sections.wazaif[0].title_en, 'SECRET-WAZIFA'); const u = pv.j.sections.media[0].url; assert.match(u, /\?e=\d+&m=\d+&s=[a-f0-9]{32}$/); assert.equal(pv.headers.get('cache-control'), 'no-store'); });
  const su = pv.j.sections.media[0].url.replace('https://admin.test', '');
  await t('signed link opens the private file', async () => { const r = await fetch(base + su); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mpeg'); assert.match(r.headers.get('cache-control'), /^private/); });
  await t('tampered signature, other file or expired link is refused', async () => { assert.equal((await fetch(base + su.replace(/s=([a-f0-9])/, (m, c) => 's=' + (c === '0' ? '1' : '0')))).status, 403); assert.equal((await fetch(base + pubF.url.replace(/^/, '') .replace(pubF.id, privF.id).replace('/f/', '/f/') + '?e=1&m=1&s=' + '0'.repeat(32))).status, 403);
    const MBm = require('../src/members'); const old = MBm.sign(store.signKey, '/f/' + privF.id + '.mp3', M.id, Date.now() - 7 * 3600e3); assert.equal((await fetch(base + old)).status, 403); });
  await t('a link signed for one member id is not valid for another', async () => { const q = su.replace(/m=\d+/, 'm=' + (M.id + 1)); assert.equal((await fetch(base + q)).status, 403); });
  await t('device limit: 2 devices ok, 3rd refused (409), same device again ok', async () => { assert.equal((await act(M.code, 'device-BBBB2222')).status, 200); assert.equal((await act(M.code, 'device-CCCC3333')).status, 409); assert.equal((await act(M.code, 'device-AAAA1111')).status, 200); });
  await t('owner resets devices, a new device then works', async () => { assert.equal((await boss.req('POST', `/api/members/${M.id}/reset-devices`)).status, 200); assert.equal((await getJ('/app/private.json', B)).status, 401); assert.equal((await act(M.code, 'device-CCCC3333')).status, 200); });
  const a2 = await act(M.code, 'device-DDDD4444'); const B2 = { Authorization: 'Bearer ' + a2.j.token };
  await t('disabling a member ends token and signed links at once', async () => { assert.equal((await boss.req('PATCH', `/api/members/${M.id}`, { status: 'disabled' })).status, 200); assert.equal((await getJ('/app/private.json', B2)).status, 401); assert.equal((await fetch(base + su)).status, 403); assert.equal((await act(M.code, 'device-EEEE5555')).status, 403); });
  await t('enable again + expiry in the past blocks; future allows', async () => { await boss.req('PATCH', `/api/members/${M.id}`, { status: 'active', expires_at: '2020-01-01' }); assert.equal((await act(M.code, 'device-FFFF6666')).status, 403); await boss.req('PATCH', `/api/members/${M.id}`, { expires_at: '2099-01-01' }); assert.equal((await act(M.code, 'device-FFFF6666')).status, 200); });
  await t('bad inputs are rejected (devices, expiry, status)', async () => { for (const b of [{ max_devices: 0 }, { max_devices: 'x' }, { expires_at: 'tomorrow' }, { status: 'banana' }]) assert.equal((await boss.req('PATCH', `/api/members/${M.id}`, b)).status, 400, JSON.stringify(b)); });
  await t('activation attempts are rate limited', async () => { let last = 0; for (let i = 0; i < 20; i++) last = (await act('AMR-AAAA-AAAA')).status; assert.equal(last, 429); });
  await t('admin can still open private files while signed in (thumbnails)', async () => { assert.equal((await boss.req('GET', privF.url)).status, 200); });
  await t('unlocking a section in protect moves it back to the public file', async () => { const p = (await boss.req('GET', '/api/draft')).json; const cur = p.protect || p.draft && p.draft.protect; await put('protect', { ...(cur || {}), prem_wazaif: false }); await boss.req('POST', '/api/publish', { note: 'u' }); const r = await getJ('/content.json'); assert.ok(r.x.includes('SECRET-WAZIFA')); assert.ok(r.j.protected_sections.includes('media') && !r.j.protected_sections.includes('wazaif')); });
  await t('premium settings: package text kept, defaults free for new pages, all pages free until the admin ticks them', async () => { const o = C.cleanAll({}).protect; assert.equal(o.prem_wazaif, false); assert.equal(o.prem_fa, false); assert.equal(o.prem_rh_hor, false); assert.equal(o.lock_gallery, false); const q = C.clean('protect', { premium_name_en: 'Gold', premium_wa: '923001234567', prem_fa: true }); assert.equal(q.premium_name_en, 'Gold'); assert.equal(q.prem_fa, true); });
  await t('a page switched to free also moves its data section to the public file; premium moves it back', async () => { const cur = (await boss.req('GET', '/api/draft')).json.protect; await put('protect', { ...cur, members_on: true, prem_gal: false, prem_av: true }); await boss.req('POST', '/api/publish', { note: 'p1' }); let r = await getJ('/content.json'); assert.ok(!r.j.protected_sections.includes('gallery') && r.j.protected_sections.includes('media')); await put('protect', { ...cur, members_on: true, prem_gal: true, prem_av: true }); await boss.req('POST', '/api/publish', { note: 'p2' }); r = await getJ('/content.json'); assert.ok(r.j.protected_sections.includes('gallery')); assert.equal(r.j.protect.prem_gal, true); });
  await t('new sections (rabbana, qasas, fatawa, tabeer) validate and need a source', async () => { for (const s of ['rabbana', 'qasas', 'fatawa', 'tabeer']) { assert.equal((await boss.req('PUT', '/api/draft/' + s, { value: [{ group: 'x', title_ur: 'عنوان', ur: 'متن' }] })).status, 400, s); assert.equal((await boss.req('PUT', '/api/draft/' + s, { value: [{ group: 'x', title_ur: 'عنوان', ur: 'متن', src: 'کتاب ج1 ص2' }] })).status, 200, s); } assert.equal((await boss.req('PUT', '/api/draft/fatawa_groups', { value: [{ id: 'q', ur: 'ا', en: 'a' }] })).status, 200); });
  await t('members_on off = everything public again (old behaviour)', async () => { const cur = (await boss.req('GET', '/api/draft')).json.protect; await put('protect', { ...cur, members_on: false }); await boss.req('POST', '/api/publish', { note: 'off' }); const r = await getJ('/content.json'); assert.ok('media' in r.j && !r.j.protected_sections); assert.equal((await fetch(base + privF.url)).status, 200); });
  await t('deleting a member removes its devices', async () => { assert.equal((await boss.req('DELETE', `/api/members/${M.id}`)).status, 200); assert.equal((await getJ('/app/private.json', B2)).status, 401); });
  await t('audit log records member actions without tokens', async () => { const a = (await boss.req('GET', '/api/audit')).json; const s = JSON.stringify(a); assert.ok(s.includes('member.create') && s.includes('member.activate')); assert.ok(!s.includes(a1.j.token)); });
  console.log(`\n${pass} passed, ${fail} failed`); srv.close(); process.exit(fail ? 1 : 0);
})();
