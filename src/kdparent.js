'use strict';
// Kids Parent Facility (free, optional, attached to the existing app account). Independent of Premium: nothing here reads or writes membership / payment / Premium data.
// Layers: General Account (accounts) -> Parent Facility (kd_parent, after consent) -> Premium (separate, untouched).
const crypto = require('node:crypto');
const KINDS_R1 = ['school', 'madrasa', 'hifz', 'exam'];
const CONSENT_VERSION = 1;
const MAX_CHILDREN = 10, MAX_RECORDS = 3000, MAX_PAYLOAD = 4096;
const E = (status, msg) => Object.assign(new Error(msg), { status });
const encB = (key, plain, aad) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); const ct = Buffer.concat([c.update(plain), c.final()]); return `e2$${iv.toString('base64')}$${c.getAuthTag().toString('base64')}$${ct.toString('base64')}`; };
const decB = (key, s, aad) => { const [v, iv, tag, ct] = String(s).split('$'); if (v !== 'e2') throw new Error('bad format'); const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64')); d.setAAD(Buffer.from(aad)); d.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]); };
const newUid = () => crypto.randomBytes(16).toString('base64url'); // 22 URL-safe characters
const UID = /^[A-Za-z0-9_-]{22}$/;
const str = (v, max, name, req) => { const s = v == null ? '' : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim(); if (req && !s) throw E(400, name + ' is required / ' + name + ' ضروری ہے'); if ([...s].length > max) throw E(400, name + ' is too long (max ' + max + ') / ' + name + ' بہت لمبا ہے'); return s; };
const num = (v, name) => { if (v === '' || v == null) return ''; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e6) throw E(400, name + ' must be a number / ' + name + ' عدد ہونا چاہیے'); return n; };
const oneOf = (v, list, name) => { const s = String(v == null ? '' : v); if (!list.includes(s)) throw E(400, name + ' is not valid / ' + name + ' درست نہیں'); return s; };
const SPEC = {
  school: (o) => ({ school_name: str(o.school_name, 100, 'School name', 1), class_or_grade: str(o.class_or_grade, 50, 'Class'), term_or_year: str(o.term_or_year, 30, 'Term'), note: str(o.note, 500, 'Note') }),
  madrasa: (o) => ({ madrasa_name: str(o.madrasa_name, 100, 'Madrasa name', 1), teacher: str(o.teacher, 80, 'Teacher'), level_or_book: str(o.level_or_book, 80, 'Level'), note: str(o.note, 500, 'Note') }),
  hifz: (o) => ({ surah_or_para: str(o.surah_or_para, 80, 'Surah / Para', 1), from: str(o.from, 30, 'From'), to: str(o.to, 30, 'To'), kind: oneOf(o.kind || 'new', ['new', 'revision'], 'Kind'), status: oneOf(o.status || 'in_progress', ['in_progress', 'completed'], 'Status'), teacher_remark: str(o.teacher_remark, 300, 'Teacher remark') }),
  exam: (o) => ({ exam_name: str(o.exam_name, 100, 'Exam name', 1), subject: str(o.subject, 80, 'Subject'), marks: num(o.marks, 'Marks'), total: num(o.total, 'Total'), grade: str(o.grade, 20, 'Grade'), note: str(o.note, 300, 'Note') }),
};
const okDate = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s && +s.slice(0, 4) >= 1990 && +s.slice(0, 4) <= 2100; };
const mask = (e) => { e = String(e || ''); const [u, d = ''] = e.split('@'); return (u.slice(0, 1) || '?') + '***@' + (d.slice(0, 1) || '?') + '***' + (d.includes('.') ? d.slice(d.lastIndexOf('.')) : ''); };

function attach(S, { q, tx }) {
  let ring = null;
  const needRing = () => { if (!ring) throw E(503, 'Key store not ready / کی اسٹور تیار نہیں'); return ring; };
  const dekOf = (acc) => { const p = q('SELECT dek_wrapped FROM kd_parent WHERE account_id=?').get(acc); if (!p) throw E(404, 'Parent Facility is not active / پیرنٹ سہولت فعال نہیں'); const kek = needRing().get(acc); if (!kek) throw E(503, 'Keys for this account are not available / اس اکاؤنٹ کی چابیاں دستیاب نہیں'); try { return decB(kek, p.dek_wrapped, 'kdw|' + acc); } catch { throw E(503, 'Keys for this account are not available / اس اکاؤنٹ کی چابیاں دستیاب نہیں'); } };
  const nameOf = (dek, acc, uid, which, enc) => { if (!enc) return ''; try { return decB(dek, enc, `kdc|${acc}|${uid}|${which}`).toString('utf8'); } catch { return ''; } };
  const childRow = (acc, uid) => { if (!UID.test(String(uid))) throw E(404, 'Child not found / بچہ نہیں ملا'); const c = q('SELECT * FROM kd_child WHERE uid=? AND account_id=?').get(uid, acc); if (!c) throw E(404, 'Child not found / بچہ نہیں ملا'); return c; };
  const outChild = (dek, acc, c) => ({ uid: c.uid, nickname: nameOf(dek, acc, c.uid, 'nick', c.nick_enc), full_name: nameOf(dek, acc, c.uid, 'full', c.full_enc), birth_year: c.birth_year, shared: !!c.shared, archived: c.archived_at != null, created_at: c.created_at, records: q('SELECT count(*) n FROM kd_record WHERE child_id=?').get(c.id).n });
  const outRec = (dek, acc, c, r) => { let d = {}; try { d = JSON.parse(decB(dek, r.payload_enc, `kdr|${acc}|${c.uid}|${r.id}|${r.kind}`).toString('utf8')); } catch { d = { _unreadable: true }; } return { id: r.id, kind: r.kind, date: r.rec_date, data: d, rev: r.rev, created_at: r.created_at, updated_at: r.updated_at }; };
  const writable = (acc, c) => { const m = S.kdMeta(acc); if (m.blocked) throw E(403, 'This account is blocked by the administrator; you can still view, export or delete your data / اکاؤنٹ بلاک ہے، آپ ڈیٹا دیکھ، ایکسپورٹ یا حذف کر سکتے ہیں'); if (c && m.removed.includes(c.uid)) throw E(403, 'This child was removed by the administrator; you can still view, export or delete the data / اس بچے کو ایڈمن نے ہٹایا ہے'); };
  const trg = (e) => { const m = String(e && e.message || ''); if (/limit: 10 active/.test(m)) return E(409, 'Maximum 10 active children / زیادہ سے زیادہ 10 فعال بچے'); if (/limit: 3000/.test(m)) return E(409, 'Maximum 3000 records per child / ایک بچے کے زیادہ سے زیادہ 3000 ریکارڈ'); return e; };
  const wrapT = (fn) => { try { return fn(); } catch (e) { throw trg(e); } };
  const P = {
    consentVersion: CONSENT_VERSION, kinds: KINDS_R1, limits: { children: MAX_CHILDREN, records: MAX_RECORDS, payload: MAX_PAYLOAD },
    useRing(r) { ring = r; },
    ringKind: () => (ring ? ring.kind : 'none'),
    status(acc) { const p = q('SELECT relation,consent_ver,consent_at,active,created_at FROM kd_parent WHERE account_id=?').get(acc); const m = S.kdMeta(acc); return p ? { active: !!p.active, relation: p.relation, consent_ver: p.consent_ver, consent_at: p.consent_at, blocked: m.blocked, kinds: KINDS_R1, limits: P.limits } : { active: false, kinds: KINDS_R1, limits: P.limits, consent_ver_required: CONSENT_VERSION }; },
    async activate(acc, relation, consentVer, agreed) {
      if (agreed !== true) throw E(400, 'Consent is required / رضامندی ضروری ہے');
      if (Number(consentVer) !== CONSENT_VERSION) throw E(400, 'Consent version mismatch / رضامندی کا ورژن مختلف ہے');
      relation = oneOf(relation || '', ['', 'father', 'mother', 'guardian', 'other'], 'Relation');
      if (needRing().wasErased(acc)) throw E(409, 'This account was erased; create a fresh account / یہ اکاؤنٹ مٹایا جا چکا ہے');
      const ex = q('SELECT 1 x FROM kd_parent WHERE account_id=?').get(acc);
      if (ex) { q('UPDATE kd_parent SET active=1,relation=?,updated_at=? WHERE account_id=?').run(relation, Date.now(), acc); return P.status(acc); }
      const kek = crypto.randomBytes(32), dek = crypto.randomBytes(32);
      await needRing().put(acc, kek);
      const t = Date.now();
      try { q('INSERT INTO kd_parent(account_id,relation,consent_ver,consent_at,dek_wrapped,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)').run(acc, relation, CONSENT_VERSION, t, encB(kek, dek, 'kdw|' + acc), t, t); }
      catch (e) { try { await needRing().del(acc); } catch {} throw e; }
      return P.status(acc);
    },
    setRelation(acc, relation) { dekOf(acc); relation = oneOf(relation || '', ['', 'father', 'mother', 'guardian', 'other'], 'Relation'); q('UPDATE kd_parent SET relation=?,updated_at=? WHERE account_id=?').run(relation, Date.now(), acc); return P.status(acc); },
    children(acc, all) { const dek = dekOf(acc); return q('SELECT * FROM kd_child WHERE account_id=?' + (all ? '' : ' AND archived_at IS NULL') + ' ORDER BY id').all(acc).map((c) => outChild(dek, acc, c)); },
    addChild(acc, o) {
      const dek = dekOf(acc); writable(acc, null); o = o || {};
      const nick = str(o.nickname, 40, 'Nickname'), full = str(o.full_name, 80, 'Full name');
      if (!nick && !full) throw E(400, 'Give a nickname or a full name / عرفی نام یا پورا نام لکھیں');
      let by = null; if (o.birth_year !== '' && o.birth_year != null) { by = Number(o.birth_year); if (!Number.isInteger(by) || by < 1990 || by > 2100) throw E(400, 'Birth year is not valid / پیدائش کا سال درست نہیں'); }
      const uid = newUid(), t = Date.now();
      return wrapT(() => tx(() => { q('INSERT INTO kd_child(uid,account_id,nick_enc,full_enc,birth_year,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(uid, acc, nick ? encB(dek, Buffer.from(nick), `kdc|${acc}|${uid}|nick`) : '', full ? encB(dek, Buffer.from(full), `kdc|${acc}|${uid}|full`) : '', by, t, t); return outChild(dek, acc, childRow(acc, uid)); }));
    },
    editChild(acc, uid, o) {
      const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); o = o || {};
      const cur = outChild(dek, acc, c);
      const nick = 'nickname' in o ? str(o.nickname, 40, 'Nickname') : cur.nickname, full = 'full_name' in o ? str(o.full_name, 80, 'Full name') : cur.full_name;
      if (!nick && !full) throw E(400, 'Give a nickname or a full name / عرفی نام یا پورا نام لکھیں');
      let by = c.birth_year; if ('birth_year' in o) { if (o.birth_year === '' || o.birth_year == null) by = null; else { by = Number(o.birth_year); if (!Number.isInteger(by) || by < 1990 || by > 2100) throw E(400, 'Birth year is not valid / پیدائش کا سال درست نہیں'); } }
      q('UPDATE kd_child SET nick_enc=?,full_enc=?,birth_year=?,updated_at=? WHERE id=?').run(nick ? encB(dek, Buffer.from(nick), `kdc|${acc}|${uid}|nick`) : '', full ? encB(dek, Buffer.from(full), `kdc|${acc}|${uid}|full`) : '', by, Date.now(), c.id);
      return outChild(dek, acc, childRow(acc, uid));
    },
    setShare(acc, uid, on) { const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); q('UPDATE kd_child SET shared=?,updated_at=? WHERE id=?').run(on === true ? 1 : 0, Date.now(), c.id); return outChild(dek, acc, childRow(acc, uid)); },
    archive(acc, uid) { const dek = dekOf(acc); const c = childRow(acc, uid); q('UPDATE kd_child SET archived_at=?,shared=0,updated_at=? WHERE id=?').run(Date.now(), Date.now(), c.id); return outChild(dek, acc, childRow(acc, uid)); },
    restore(acc, uid) { const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); wrapT(() => q('UPDATE kd_child SET archived_at=NULL,updated_at=? WHERE id=?').run(Date.now(), c.id)); return outChild(dek, acc, childRow(acc, uid)); },
    records(acc, uid, kind) { const dek = dekOf(acc); const c = childRow(acc, uid); const rows = kind ? q('SELECT * FROM kd_record WHERE child_id=? AND kind=? ORDER BY rec_date DESC,id DESC').all(c.id, oneOf(kind, KINDS_R1, 'Kind')) : q('SELECT * FROM kd_record WHERE child_id=? ORDER BY rec_date DESC,id DESC').all(c.id); return rows.map((r) => outRec(dek, acc, c, r)); },
    addRecord(acc, uid, o) {
      const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); o = o || {};
      if (c.archived_at != null) throw E(409, 'This child is archived; restore first / بچہ آرکائیو ہے، پہلے بحال کریں');
      const kind = oneOf(o.kind, KINDS_R1, 'Record type'); if (!okDate(o.date)) throw E(400, 'Date must be YYYY-MM-DD / تاریخ درست نہیں');
      const data = SPEC[kind](o.data || {}); const pl = Buffer.from(JSON.stringify(data)); if (pl.length > MAX_PAYLOAD) throw E(413, 'Record is too large (max 4 KB) / ریکارڈ بہت بڑا ہے');
      return wrapT(() => tx(() => { const t = Date.now(); const id = Number(q('INSERT INTO kd_record(child_id,account_id,kind,rec_date,payload_enc,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(c.id, acc, kind, o.date, 'x', t, t).lastInsertRowid); q('UPDATE kd_record SET payload_enc=? WHERE id=?').run(encB(dek, pl, `kdr|${acc}|${uid}|${id}|${kind}`), id); return outRec(dek, acc, c, q('SELECT * FROM kd_record WHERE id=?').get(id)); }));
    },
    recOf(acc, id) { const r = q('SELECT * FROM kd_record WHERE id=? AND account_id=?').get(Number(id) || 0, acc); if (!r) throw E(404, 'Record not found / ریکارڈ نہیں ملا'); const c = q('SELECT * FROM kd_child WHERE id=?').get(r.child_id); return { r, c }; },
    editRecord(acc, id, o) {
      const dek = dekOf(acc); const { r, c } = P.recOf(acc, id); writable(acc, c); o = o || {};
      if (c.archived_at != null) throw E(409, 'This child is archived; restore first / بچہ آرکائیو ہے، پہلے بحال کریں');
      const date = 'date' in o ? o.date : r.rec_date; if (!okDate(date)) throw E(400, 'Date must be YYYY-MM-DD / تاریخ درست نہیں');
      const data = SPEC[r.kind](o.data || {}); const pl = Buffer.from(JSON.stringify(data)); if (pl.length > MAX_PAYLOAD) throw E(413, 'Record is too large (max 4 KB) / ریکارڈ بہت بڑا ہے');
      q('UPDATE kd_record SET rec_date=?,payload_enc=?,rev=rev+1,updated_at=? WHERE id=?').run(date, encB(dek, pl, `kdr|${acc}|${c.uid}|${r.id}|${r.kind}`), Date.now(), r.id);
      return outRec(dek, acc, c, q('SELECT * FROM kd_record WHERE id=?').get(r.id));
    },
    deleteRecord(acc, id) { dekOf(acc); const { r } = P.recOf(acc, id); q('DELETE FROM kd_record WHERE id=?').run(r.id); return true; },
    exportAll(acc) { const dek = dekOf(acc); const p = P.status(acc); const kids = q('SELECT * FROM kd_child WHERE account_id=? ORDER BY id').all(acc); return { format: 'markaz-kids-parent-export', version: 1, exported_at: new Date().toISOString(), parent: { relation: p.relation, consent_ver: p.consent_ver, consent_at: p.consent_at }, children: kids.map((c) => ({ ...outChild(dek, acc, c), records: q('SELECT * FROM kd_record WHERE child_id=? ORDER BY rec_date,id').all(c.id).map((r) => outRec(dek, acc, c, r)) })) }; },
    // Erase everything the parent created (parent, children, records) AND the older kd_sync / kd_meta backup data, destroy the key, remember the erasure in the independent ledger.
    async deleteAll(acc, emailForAudit, ip) {
      const had = !!q('SELECT 1 x FROM kd_parent WHERE account_id=?').get(acc) || !!S.kdGet(acc) || !!q('SELECT 1 x FROM kd_meta WHERE account_id=?').get(acc);
      await needRing().ledgerAdd(acc);
      tx(() => { q('DELETE FROM kd_parent WHERE account_id=?').run(acc); q('DELETE FROM kd_sync WHERE account_id=?').run(acc); q('DELETE FROM kd_meta WHERE account_id=?').run(acc); });
      await needRing().del(acc);
      S.audit('app', 'kids.parent.deleteall', 'account ' + mask(emailForAudit) + ' at ' + new Date().toISOString(), ip || '');
      return { ok: true, had };
    },
    // Called at start-up and after any restore: re-apply the ledger so a restored old copy can never bring erased data back to life.
    reapply() { let n = 0; if (!ring) return 0; for (const acc of ring.erased()) { const had = q('SELECT 1 x FROM kd_parent WHERE account_id=?').get(acc) || q('SELECT 1 x FROM kd_sync WHERE account_id=?').get(acc) || q('SELECT 1 x FROM kd_meta WHERE account_id=?').get(acc); if (had) { tx(() => { q('DELETE FROM kd_parent WHERE account_id=?').run(acc); q('DELETE FROM kd_sync WHERE account_id=?').run(acc); q('DELETE FROM kd_meta WHERE account_id=?').run(acc); }); n++; } } return n; },
    // ---- admin, read-only. Visible only if: account not blocked, child shared, not archived, uid not in the admin-removed list. ----
    sharedList() { const rows = q("SELECT c.uid,c.account_id,c.id,c.nick_enc,c.full_enc,c.birth_year,c.updated_at,a.email,a.name FROM kd_child c JOIN kd_parent p ON p.account_id=c.account_id JOIN accounts a ON a.id=c.account_id WHERE c.shared=1 AND c.archived_at IS NULL AND p.active=1 ORDER BY c.updated_at DESC").all(); const out = []; for (const c of rows) { const m = S.kdMeta(c.account_id); if (m.blocked || m.removed.includes(c.uid)) continue; let dek; try { dek = dekOf(c.account_id); } catch { continue; } out.push({ acc: c.account_id, uid: c.uid, parent_name: c.name, parent_email: c.email, nickname: nameOf(dek, c.account_id, c.uid, 'nick', c.nick_enc), full_name: nameOf(dek, c.account_id, c.uid, 'full', c.full_enc), birth_year: c.birth_year, records: q('SELECT count(*) n FROM kd_record WHERE child_id=?').get(c.id).n, updated_at: c.updated_at }); } return out; },
    sharedRecords(acc, uid) { acc = Number(acc) || 0; if (!UID.test(String(uid))) return null; const c = q('SELECT * FROM kd_child WHERE uid=? AND account_id=? AND shared=1 AND archived_at IS NULL').get(uid, acc); if (!c) return null; const m = S.kdMeta(acc); if (m.blocked || m.removed.includes(uid)) return null; const dek = dekOf(acc); return { child: outChild(dek, acc, c), records: q('SELECT * FROM kd_record WHERE child_id=? ORDER BY rec_date DESC,id DESC').all(c.id).map((r) => outRec(dek, acc, c, r)) }; },
    // Account deletion (by the user or by the owner) must also erase the Parent Facility key: ledger first (so a crash cannot leave readable data), then the account, then the key.
    async deletingAccount(acc, fn) { const had = !!q('SELECT 1 x FROM kd_parent WHERE account_id=?').get(acc); if (had && ring) await ring.ledgerAdd(acc); const r = fn(); if (had && ring) { await ring.del(acc); S.audit('system', 'kids.parent.erased.with.account', 'account ' + acc, ''); } return r; },
    mask,
  };
  return P;
}
module.exports = { attach, CONSENT_VERSION, KINDS_R1, UID };
