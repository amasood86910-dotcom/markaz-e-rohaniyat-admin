'use strict';
// Kids Parent Facility (free, optional, attached to the existing app account). Independent of Premium: nothing here reads or writes membership / payment / Premium data.
// Layers: General Account (accounts) -> Parent Facility (kd_parent, after consent) -> Premium (separate, untouched).
const crypto = require('node:crypto');
const KINDS_R1 = ['school', 'madrasa', 'hifz', 'exam', 'certificate', 'achievement']; // school / madrasa / hifz / exam + certificate + achievement (all already allowed by the kd_record CHECK)
const CONSENT_VERSION = 2; // v2 (27 Dec 2026): wording now covers the full profile, photo and uploaded documents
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
  school: (o) => ({ school_name: str(o.school_name, 100, 'School name', 1), class_or_grade: str(o.class_or_grade, 50, 'Class'), section: str(o.section, 20, 'Section'), roll_no: str(o.roll_no, 20, 'Roll no'), class_teacher: str(o.class_teacher, 80, 'Class teacher'), term_or_year: str(o.term_or_year, 30, 'Term'), attendance_pct: num(o.attendance_pct, 'Attendance'), position: str(o.position, 20, 'Position'), result: oneOf(o.result || '', ['', 'pass', 'fail', 'promoted', 'pending'], 'Result'), fee_note: str(o.fee_note, 200, 'Fee note'), note: str(o.note, 800, 'Note') }),
  madrasa: (o) => ({ madrasa_name: str(o.madrasa_name, 100, 'Madrasa name', 1), teacher: str(o.teacher, 80, 'Teacher'), class_or_grade: str(o.class_or_grade, 50, 'Class'), level_or_book: str(o.level_or_book, 80, 'Level'), timing: str(o.timing, 60, 'Timing'), attendance_pct: num(o.attendance_pct, 'Attendance'), tajweed_level: str(o.tajweed_level, 60, 'Tajweed level'), behaviour: str(o.behaviour, 200, 'Behaviour'), note: str(o.note, 800, 'Note') }),
  hifz: (o) => ({ surah_or_para: str(o.surah_or_para, 80, 'Surah / Para', 1), from: str(o.from, 30, 'From'), to: str(o.to, 30, 'To'), kind: oneOf(o.kind || 'new', ['new', 'revision', 'sabqi', 'manzil'], 'Kind'), status: oneOf(o.status || 'in_progress', ['in_progress', 'completed'], 'Status'), lines_or_pages: num(o.lines_or_pages, 'Lines / pages'), mistakes: num(o.mistakes, 'Mistakes'), grade: str(o.grade, 20, 'Grade'), teacher: str(o.teacher, 80, 'Teacher'), teacher_remark: str(o.teacher_remark, 400, 'Teacher remark') }),
  exam: (o) => ({ exam_name: str(o.exam_name, 100, 'Exam name', 1), exam_type: oneOf(o.exam_type || '', ['', 'monthly', 'term', 'annual', 'test', 'other'], 'Exam type'), institute: str(o.institute, 100, 'School / Madrasa'), subject: str(o.subject, 80, 'Subject'), marks: num(o.marks, 'Marks'), total: num(o.total, 'Total'), grade: str(o.grade, 20, 'Grade'), position: str(o.position, 20, 'Position'), remark: str(o.remark, 300, 'Remark'), note: str(o.note, 500, 'Note') }),
  certificate: (o) => ({ title: str(o.title, 120, 'Title', 1), issued_by: str(o.issued_by, 100, 'Issued by'), note: str(o.note, 500, 'Note') }),
  achievement: (o) => ({ title: str(o.title, 120, 'Title', 1), field: oneOf(o.field || 'other', ['quran', 'study', 'sports', 'art', 'character', 'other'], 'Field'), level: str(o.level, 60, 'Level'), note: str(o.note, 500, 'Note') }),
};
// Full child profile (kept in its own encrypted record, one per child; additive table kd_child_detail)
const BLOOD = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const DETAIL = (o) => { o = o || {}; const bd = o.birth_date == null ? '' : String(o.birth_date); if (bd && !okDate(bd)) throw E(400, 'Date of birth must be YYYY-MM-DD / تاریخ پیدائش درست نہیں');
  return { gender: oneOf(o.gender || '', ['', 'male', 'female'], 'Gender'), birth_date: bd, blood_group: oneOf(o.blood_group || '', BLOOD, 'Blood group'), class_now: str(o.class_now, 50, 'Class'), school_name: str(o.school_name, 100, 'School'), madrasa_name: str(o.madrasa_name, 100, 'Madrasa'), father_name: str(o.father_name, 80, 'Father name'), mother_name: str(o.mother_name, 80, 'Mother name'), guardian_phone: str(o.guardian_phone, 30, 'Guardian phone'), address: str(o.address, 300, 'Address'), allergies: str(o.allergies, 300, 'Allergies'), medical_note: str(o.medical_note, 500, 'Medical note'), special_note: str(o.special_note, 500, 'Special needs note'), notes: str(o.notes, 1000, 'Notes') }; };
const FILE_CAP = { photo: 307200, report: 1048576, document: 1048576 }, PARENT_BYTES = 20971520;
const MAGIC = { 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, 'image/png': (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a, 'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' };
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
  const trg = (e) => { const m = String(e && e.message || ''); if (/limit: 10 active/.test(m)) return E(409, 'Maximum 10 active children / زیادہ سے زیادہ 10 فعال بچے'); if (/limit: 3000/.test(m)) return E(409, 'Maximum 3000 records per child / ایک بچے کے زیادہ سے زیادہ 3000 ریکارڈ'); if (/limit: 20 files/.test(m)) return E(409, 'Maximum 20 files (photo, report cards, documents) per child / ایک بچے کی زیادہ سے زیادہ 20 فائلیں'); return e; };
  const wrapT = (fn) => { try { return fn(); } catch (e) { throw trg(e); } };
  const detOf = (dek, acc, c) => { const r = q('SELECT detail_enc FROM kd_child_detail WHERE child_id=?').get(c.id); if (!r) return DETAIL({}); try { return { ...DETAIL({}), ...JSON.parse(decB(dek, r.detail_enc, `kdd|${acc}|${c.uid}`).toString('utf8')) }; } catch { return { _unreadable: true }; } };
  const fileName = (dek, acc, c, f) => { try { return decB(dek, f.name_enc, `kdn|${acc}|${c.uid}|${f.id}`).toString('utf8'); } catch { return ''; } };
  const outFile = (dek, acc, c, f) => ({ id: f.id, kind: f.kind, mime: f.mime, size: f.size, name: fileName(dek, acc, c, f), record_id: f.record_id, created_at: f.created_at });
  const filesOf = (dek, acc, c) => q('SELECT id,kind,mime,size,name_enc,record_id,created_at FROM kd_file WHERE child_id=? ORDER BY id').all(c.id).map((f) => outFile(dek, acc, c, f));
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
    // ---- full profile of a child (own encrypted record) ----
    detail(acc, uid) { const dek = dekOf(acc); const c = childRow(acc, uid); return detOf(dek, acc, c); },
    setDetail(acc, uid, o) {
      const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c);
      if (c.archived_at != null) throw E(409, 'This child is archived; restore first / بچہ آرکائیو ہے، پہلے بحال کریں');
      const d = DETAIL({ ...detOf(dek, acc, c), ...(o || {}) }); const pl = Buffer.from(JSON.stringify(d)); if (pl.length > 8000) throw E(413, 'Profile is too large / پروفائل بہت بڑی ہے');
      q('INSERT INTO kd_child_detail(child_id,account_id,detail_enc,updated_at) VALUES(?,?,?,?) ON CONFLICT(child_id) DO UPDATE SET detail_enc=excluded.detail_enc,updated_at=excluded.updated_at').run(c.id, acc, encB(dek, pl, `kdd|${acc}|${uid}`), Date.now());
      q('UPDATE kd_child SET updated_at=? WHERE id=?').run(Date.now(), c.id);
      return d;
    },
    // ---- Kids progress (weekly goal, good deeds, quiz results, certificates, ...): the server is the only copy; the phone is just a cache ----
    progress(acc) {
      const dek = dekOf(acc); const out = {};
      for (const r of q('SELECT c.uid,p.rev,p.prog_enc FROM kd_child_progress p JOIN kd_child c ON c.id=p.child_id AND c.account_id=p.account_id WHERE p.account_id=? AND c.archived_at IS NULL').all(acc)) {
        try { out[r.uid] = { rev: r.rev, data: JSON.parse(decB(dek, r.prog_enc, `kdp|${acc}|${r.uid}`).toString('utf8')) }; } catch (e) { /* unreadable row: skipped, never crashes the list */ }
      }
      return out;
    },
    setProgress(acc, uid, o) {
      const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); o = o || {};
      if (c.archived_at != null) throw E(409, 'This child is archived; restore first / بچہ آرکائیو ہے، پہلے بحال کریں');
      const d = o.data; if (!d || typeof d !== 'object' || Array.isArray(d)) throw E(400, 'Progress must be an object / ڈیٹا درست نہیں');
      const pl = Buffer.from(JSON.stringify(d)); if (pl.length > 60000) throw E(413, 'Progress is too large / ڈیٹا بہت بڑا ہے');
      const cur = q('SELECT rev,prog_enc FROM kd_child_progress WHERE child_id=? AND account_id=?').get(c.id, acc);
      const base = Number.isInteger(o.base_rev) ? o.base_rev : 0;
      if ((cur ? cur.rev : 0) !== base) { let data = null; try { data = JSON.parse(decB(dek, cur.prog_enc, `kdp|${acc}|${uid}`).toString('utf8')); } catch (e) { /* ignore */ } const e = E(409, 'Newer data exists / نیا ڈیٹا موجود ہے'); e.extra = { rev: cur ? cur.rev : 0, data }; throw e; }
      const rev = base + 1;
      q('INSERT INTO kd_child_progress(child_id,account_id,rev,prog_enc,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(child_id) DO UPDATE SET rev=excluded.rev,prog_enc=excluded.prog_enc,updated_at=excluded.updated_at').run(c.id, acc, rev, encB(dek, pl, `kdp|${acc}|${uid}`), Date.now());
      return { rev };
    },
    // ---- files: profile photo, report cards, documents (JPEG / PNG / PDF; encrypted with the parent key; never shown to anyone but the parent) ----
    files(acc, uid) { const dek = dekOf(acc); const c = childRow(acc, uid); return filesOf(dek, acc, c); },
    addFile(acc, uid, o) {
      const dek = dekOf(acc); const c = childRow(acc, uid); writable(acc, c); o = o || {};
      if (c.archived_at != null) throw E(409, 'This child is archived; restore first / بچہ آرکائیو ہے، پہلے بحال کریں');
      const kind = oneOf(o.kind, ['photo', 'report', 'document'], 'File type'), mime = oneOf(o.mime, ['image/jpeg', 'image/png', 'application/pdf'], 'File format');
      if (kind === 'photo' && mime === 'application/pdf') throw E(400, 'A photo must be JPEG or PNG / تصویر JPEG یا PNG ہو');
      const b64 = String(o.data || ''); if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw E(400, 'File data is not valid / فائل درست نہیں');
      const buf = Buffer.from(b64, 'base64'); if (!buf.length) throw E(400, 'The file is empty / فائل خالی ہے');
      if (buf.length > FILE_CAP[kind]) throw E(413, `This file is too large (max ${Math.round(FILE_CAP[kind] / 1024)} KB) / فائل بہت بڑی ہے`);
      if (!MAGIC[mime](buf)) throw E(400, 'The file content does not match its format / فائل کا مواد فارمیٹ سے نہیں ملتا');
      let rid = null; if (o.record_id != null && o.record_id !== '') { const r = q('SELECT id FROM kd_record WHERE id=? AND child_id=?').get(Number(o.record_id) || 0, c.id); if (!r) throw E(404, 'Record not found / ریکارڈ نہیں ملا'); rid = r.id; }
      const name = str(o.name, 80, 'File name').replace(/[\\/:*?"<>|]/g, '_');
      const used = Number(q('SELECT COALESCE(sum(size),0) n FROM kd_file WHERE account_id=?').get(acc).n); if (used + buf.length > PARENT_BYTES) throw E(413, 'Storage limit (20 MB) reached; delete some files / 20 MB کی حد پوری ہو گئی');
      return wrapT(() => tx(() => {
        if (kind === 'photo') q("DELETE FROM kd_file WHERE child_id=? AND kind='photo'").run(c.id); // one photo per child; a new one replaces the old
        const t = Date.now(); const id = Number(q('INSERT INTO kd_file(child_id,account_id,record_id,kind,mime,size,name_enc,data,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(c.id, acc, rid, kind, mime, buf.length, '', Buffer.from('x'), t).lastInsertRowid);
        q('UPDATE kd_file SET data=?,name_enc=? WHERE id=?').run(Buffer.from(encB(dek, buf, `kdf|${acc}|${uid}|${id}|${kind}`)), name ? encB(dek, Buffer.from(name), `kdn|${acc}|${uid}|${id}`) : '', id);
        return outFile(dek, acc, c, q('SELECT id,kind,mime,size,name_enc,record_id,created_at FROM kd_file WHERE id=?').get(id)); }));
    },
    getFile(acc, id) { const dek = dekOf(acc); const f = q('SELECT * FROM kd_file WHERE id=? AND account_id=?').get(Number(id) || 0, acc); if (!f) throw E(404, 'File not found / فائل نہیں ملی'); const c = q('SELECT * FROM kd_child WHERE id=?').get(f.child_id); let data; try { data = decB(dek, Buffer.from(f.data).toString('utf8'), `kdf|${acc}|${c.uid}|${f.id}|${f.kind}`); } catch { throw E(503, 'This file cannot be read / فائل پڑھی نہیں جا سکتی'); } return { ...outFile(dek, acc, c, f), data }; },
    deleteFile(acc, id) { dekOf(acc); const f = q('SELECT id FROM kd_file WHERE id=? AND account_id=?').get(Number(id) || 0, acc); if (!f) throw E(404, 'File not found / فائل نہیں ملی'); q('DELETE FROM kd_file WHERE id=?').run(f.id); return true; },
    exportAll(acc) { const dek = dekOf(acc); const p = P.status(acc); const kids = q('SELECT * FROM kd_child WHERE account_id=? ORDER BY id').all(acc); return { format: 'markaz-kids-parent-export', version: 1, exported_at: new Date().toISOString(), parent: { relation: p.relation, consent_ver: p.consent_ver, consent_at: p.consent_at }, children: kids.map((c) => ({ ...outChild(dek, acc, c), records: q('SELECT * FROM kd_record WHERE child_id=? ORDER BY rec_date,id').all(c.id).map((r) => outRec(dek, acc, c, r)), detail: detOf(dek, acc, c), progress: ((r) => { try { return r ? { rev: r.rev, data: JSON.parse(decB(dek, r.prog_enc, `kdp|${acc}|${c.uid}`).toString('utf8')) } : null; } catch { return null; } })(q('SELECT rev,prog_enc FROM kd_child_progress WHERE child_id=?').get(c.id)), files: q('SELECT * FROM kd_file WHERE child_id=? ORDER BY id').all(c.id).map((f) => { const o = outFile(dek, acc, c, f); try { o.data_base64 = decB(dek, Buffer.from(f.data).toString('utf8'), `kdf|${acc}|${c.uid}|${f.id}|${f.kind}`).toString('base64'); } catch { o.unreadable = true; } return o; }) })) }; },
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
    sharedRecords(acc, uid) { acc = Number(acc) || 0; if (!UID.test(String(uid))) return null; const c = q('SELECT * FROM kd_child WHERE uid=? AND account_id=? AND shared=1 AND archived_at IS NULL').get(uid, acc); if (!c) return null; const m = S.kdMeta(acc); if (m.blocked || m.removed.includes(uid)) return null; const dek = dekOf(acc); return { child: outChild(dek, acc, c), records: q('SELECT * FROM kd_record WHERE child_id=? ORDER BY rec_date DESC,id DESC').all(c.id).map((r) => outRec(dek, acc, c, r)), detail: detOf(dek, acc, c), files: filesOf(dek, acc, c).map(({ id, kind, mime, size, record_id }) => ({ id, kind, mime, size, record_id })) }; },
    // Account deletion (by the user or by the owner) must also erase the Parent Facility key: ledger first (so a crash cannot leave readable data), then the account, then the key.
    async deletingAccount(acc, fn) { const had = !!q('SELECT 1 x FROM kd_parent WHERE account_id=?').get(acc); if (had && ring) await ring.ledgerAdd(acc); const r = fn(); if (had && ring) { await ring.del(acc); S.audit('system', 'kids.parent.erased.with.account', 'account ' + acc, ''); } return r; },
    mask,
  };
  return P;
}
module.exports = { attach, CONSENT_VERSION, KINDS_R1, UID };
