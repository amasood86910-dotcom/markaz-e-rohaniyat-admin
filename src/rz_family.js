'use strict';
// Rishte-e-Azdwaj Phase 2B: family / guardian supervision. The member invites a guardian with a ONE-TIME code (stored only as a hash, valid 7 days).
// The guardian signs in with his own account and sees ONLY what the member allowed (view-only; never messages, never contact details of others).
// The member can switch it off at any time. Every change is written to an append-only history. Admin sees the links with permission rz.family.
const crypto = require('node:crypto');
module.exports = function rzFamily(x) {
  const { R, store, HttpErr, readJson, A, slow, db, q, tx, gate, need, needKey, me, myProfile, encS, decS, clean, now, DAY } = x;
  db.exec(`
CREATE TABLE IF NOT EXISTS rz_family(id INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES rz_profile(id) ON DELETE CASCADE, who_enc TEXT NOT NULL, can_interests INTEGER NOT NULL DEFAULT 0, can_notify INTEGER NOT NULL DEFAULT 0, code_hash TEXT NOT NULL, code_exp INTEGER NOT NULL, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, status TEXT NOT NULL DEFAULT 'invited' CHECK(status IN('invited','active','revoked')), created_at INTEGER NOT NULL, linked_at INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS ux_rz_fam_code ON rz_family(code_hash);
CREATE INDEX IF NOT EXISTS ix_rz_fam_p ON rz_family(profile_id, status);
CREATE INDEX IF NOT EXISTS ix_rz_fam_a ON rz_family(account_id, status);
CREATE TABLE IF NOT EXISTS rz_family_hist(id INTEGER PRIMARY KEY AUTOINCREMENT, family_id INTEGER NOT NULL REFERENCES rz_family(id) ON DELETE CASCADE, at INTEGER NOT NULL, event TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS rz_family_hist_nu BEFORE UPDATE ON rz_family_hist BEGIN SELECT RAISE(ABORT,'history is append-only'); END;
`);
  const MAXF = 4, RELS = ['father', 'mother', 'brother', 'sister', 'uncle', 'aunt', 'guardian', 'other'];
  const H = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const ev = (id, e) => q('INSERT INTO rz_family_hist(family_id,at,event) VALUES(?,?,?)').run(id, now(), e);
  const who = (r) => { try { return decS(r.who_enc, 'fam:' + r.profile_id); } catch { return { name: '', relation: '' }; } };
  const view = (r) => ({ id: r.id, ...who(r), can_interests: !!r.can_interests, can_notify: !!r.can_notify, status: r.status, created_at: r.created_at, linked_at: r.linked_at, invite_expired: r.status === 'invited' && r.code_exp < now() });
  const bool = (v) => (v === true || v === 1 || v === 'true' ? 1 : 0);
  R('GET', '/api/app/rz/family', null, (c) => { needKey(); const a = gate(c); const p = myProfile(a); if (!p) return A(c, 200, { rows: [] }); A(c, 200, { rows: q("SELECT * FROM rz_family WHERE profile_id=? AND status<>'revoked' ORDER BY id").all(p.id).map(view), relations: RELS }); });
  R('POST', '/api/app/rz/family', null, async (c) => {
    needKey(); const a = gate(c); const { p } = me(a); slow(c, 'RZF' + a.id, 20, 3600000); const b = await readJson(c.req, 1500);
    const name = clean(b.name, 80), rel = String(b.relation || ''); if (name.length < 2) throw new HttpErr(400, 'Write the guardian\'s name / سرپرست کا نام لکھیں'); if (!RELS.includes(rel)) throw new HttpErr(400, 'Choose the relation / رشتہ منتخب کریں');
    if (q("SELECT COUNT(*) n FROM rz_family WHERE profile_id=? AND status<>'revoked'").get(p.id).n >= MAXF) throw new HttpErr(409, 'At most ' + MAXF + ' family members / زیادہ سے زیادہ ' + MAXF + ' افراد');
    const code = crypto.randomBytes(6).toString('hex').toUpperCase();
    const id = tx(() => { const i = Number(q('INSERT INTO rz_family(profile_id,who_enc,can_interests,can_notify,code_hash,code_exp,created_at) VALUES(?,?,?,?,?,?,?)').run(p.id, encS({ name, relation: rel }, 'fam:' + p.id), bool(b.can_interests), bool(b.can_notify), H(code), now() + 7 * DAY, now()).lastInsertRowid); ev(i, 'invited'); return i; });
    store.audit('app', 'rz.family.invite', `fam ${id}`, c.ip); A(c, 200, { ok: true, id, code, valid_days: 7 }); // the code is shown ONCE
  });
  R('POST', '/api/app/rz/family/:id/revoke', null, (c) => { needKey(); const a = gate(c); const { p } = me(a); const r = q('SELECT * FROM rz_family WHERE id=? AND profile_id=?').get(Number(c.p.id), p.id); if (!r) throw new HttpErr(404, 'Not found / نہیں ملا'); if (r.status === 'revoked') return A(c, 200, { ok: true, duplicate: true }); tx(() => { q("UPDATE rz_family SET status='revoked',revoked_at=?,account_id=NULL WHERE id=?").run(now(), r.id); ev(r.id, 'revoked by member'); }); store.audit('app', 'rz.family.revoke', `fam ${r.id}`, c.ip); A(c, 200, { ok: true }); });
  R('POST', '/api/app/rz/family/:id/permissions', null, async (c) => { needKey(); const a = gate(c); const { p } = me(a); const r = q("SELECT * FROM rz_family WHERE id=? AND profile_id=? AND status<>'revoked'").get(Number(c.p.id), p.id); if (!r) throw new HttpErr(404, 'Not found / نہیں ملا'); const b = await readJson(c.req, 300); tx(() => { q('UPDATE rz_family SET can_interests=?,can_notify=? WHERE id=?').run(bool(b.can_interests), bool(b.can_notify), r.id); ev(r.id, 'permissions changed'); }); A(c, 200, { ok: true }); });
  // the guardian side: any ACTIVE account may redeem (no Premium needed for a guardian); 10 tries per hour
  R('POST', '/api/app/rz/family/redeem', null, async (c) => {
    needKey(); const a = gate(c, true); slow(c, 'RZR' + a.id, 10, 3600000); const b = await readJson(c.req, 200); const code = String(b.code || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '');
    const r = code.length === 12 ? q('SELECT * FROM rz_family WHERE code_hash=?').get(H(code)) : null;
    if (!r || r.status !== 'invited' || r.code_exp < now()) throw new HttpErr(404, 'This code is not valid / یہ کوڈ درست نہیں');
    const own = q('SELECT account_id FROM rz_profile WHERE id=?').get(r.profile_id); if (own && own.account_id === a.id) throw new HttpErr(403, 'You cannot be your own guardian / آپ اپنے سرپرست نہیں بن سکتے');
    tx(() => { q("UPDATE rz_family SET status='active',account_id=?,linked_at=?,code_exp=0 WHERE id=?").run(a.id, now(), r.id); ev(r.id, 'linked by guardian'); }); store.audit('app', 'rz.family.link', `fam ${r.id}`, c.ip); A(c, 200, { ok: true });
  });
  R('GET', '/api/app/rz/family/supervised', null, (c) => {
    needKey(); const a = gate(c, true);
    const rows = q("SELECT f.*, p.profile_no, p.status pstatus, p.completion, p.gender, p.account_id oacc FROM rz_family f JOIN rz_profile p ON p.id=f.profile_id WHERE f.account_id=? AND f.status='active'").all(a.id);
    A(c, 200, { rows: rows.map((r) => { const w = who(r); const o = { family_id: r.id, profile_no: r.profile_no, gender: r.gender, status: r.pstatus, completion: r.completion, my_relation: w.relation, since: r.linked_at, can_interests: !!r.can_interests };
      if (r.can_interests) o.interests = q('SELECT i.status,i.created_at,i.from_profile=? mine,o.profile_no with_no FROM rz_interest i JOIN rz_profile o ON o.id=(CASE WHEN i.from_profile=? THEN i.to_profile ELSE i.from_profile END) WHERE i.from_profile=? OR i.to_profile=? ORDER BY i.id DESC LIMIT 50').all(r.profile_id, r.profile_id, r.profile_id, r.profile_id).map((i) => ({ with: i.with_no, sent_by_member: !!i.mine, status: i.status, at: i.created_at }));
      return o; }) });
  });
  // Admin (permission rz.family): who is linked to a profile; no names of guardians are returned without rz.sensitive
  R('GET', '/api/rz/family', 'auth', (c) => { need(c, 'rz.family'); const pid = Number(c.url.searchParams.get('profile_id')); if (!pid) throw new HttpErr(400, 'profile_id is required'); c.send(200, { rows: q('SELECT id,can_interests,can_notify,status,created_at,linked_at,revoked_at FROM rz_family WHERE profile_id=? ORDER BY id').all(pid) }); });
};
