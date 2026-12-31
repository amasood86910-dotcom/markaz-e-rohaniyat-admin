'use strict';
// Rishta-e-Azdwaj Phase 2A: messages, only between two profiles whose interest was ACCEPTED (mutual), never between others.
// Text is encrypted at rest (key MARKAZ_RZ_KEY). The audit/notifications never carry message text. Kept 12 months, then purged.
module.exports = function rzMsg(x) {
  const { R, HttpErr, readJson, A, slow, db, q, tx, gate, notify, needKey, me, blocked, planOf, spend, accOf, encS, decS, now, DAY } = x;
  const KEEP = 365 * DAY, MAXLEN = 1000, PAGE = 50;
  db.exec(`
CREATE TABLE IF NOT EXISTS rz_msg(id INTEGER PRIMARY KEY AUTOINCREMENT, interest_id INTEGER NOT NULL REFERENCES rz_interest(id) ON DELETE CASCADE, from_profile INTEGER NOT NULL REFERENCES rz_profile(id) ON DELETE CASCADE, to_profile INTEGER NOT NULL REFERENCES rz_profile(id) ON DELETE CASCADE, body_enc TEXT NOT NULL, idem TEXT, created_at INTEGER NOT NULL, read_at INTEGER NOT NULL DEFAULT 0, UNIQUE(from_profile, idem));
CREATE INDEX IF NOT EXISTS ix_rz_msg_i ON rz_msg(interest_id, id);
CREATE INDEX IF NOT EXISTS ix_rz_msg_to ON rz_msg(to_profile, read_at);
CREATE INDEX IF NOT EXISTS ix_rz_msg_at ON rz_msg(created_at);
`);
  const purge = () => { try { q('DELETE FROM rz_msg WHERE created_at<?').run(now() - KEEP); } catch { /* retried on next call */ } };
  // the conversation exists only for an accepted interest that involves me, with nobody blocked
  const convo = (p, id) => {
    const i = q('SELECT * FROM rz_interest WHERE id=? AND (from_profile=? OR to_profile=?)').get(Number(id), p.id, p.id);
    if (!i) throw new HttpErr(404, 'No such conversation / ایسی گفتگو نہیں');
    if (i.status !== 'accepted') throw new HttpErr(403, 'Messages open only after both sides have accepted / پیغامات باہمی منظوری کے بعد کھلتے ہیں');
    const oid = i.from_profile === p.id ? i.to_profile : i.from_profile;
    if (blocked(p.id, oid)) throw new HttpErr(403, 'Not available / دستیاب نہیں');
    const o = q('SELECT id,profile_no,status FROM rz_profile WHERE id=?').get(oid);
    if (!o || o.status !== 'approved') throw new HttpErr(403, 'Not available / دستیاب نہیں');
    return { i, o };
  };
  R('GET', '/api/app/rz/messages', null, (c) => {
    purge(); const a0 = gate(c); const { p } = me(a0);
    const rows = q("SELECT i.id,i.from_profile,i.to_profile FROM rz_interest i WHERE i.status='accepted' AND (i.from_profile=? OR i.to_profile=?)").all(p.id, p.id);
    const out = [];
    for (const i of rows) {
      const oid = i.from_profile === p.id ? i.to_profile : i.from_profile; if (blocked(p.id, oid)) continue;
      const o = q("SELECT profile_no FROM rz_profile WHERE id=? AND status='approved'").get(oid); if (!o) continue;
      const last = q('SELECT created_at FROM rz_msg WHERE interest_id=? ORDER BY id DESC LIMIT 1').get(i.id);
      const unread = q('SELECT COUNT(*) n FROM rz_msg WHERE interest_id=? AND to_profile=? AND read_at=0').get(i.id, p.id).n;
      out.push({ interest_id: i.id, with: o.profile_no, last_at: last ? last.created_at : 0, unread });
    }
    out.sort((a, b) => b.last_at - a.last_at); A(c, 200, { rows: out });
  });
  R('GET', '/api/app/rz/messages/:id', null, (c) => {
    needKey(); const a0 = gate(c); const { p } = me(a0); const { i, o } = convo(p, c.p.id);
    const after = Math.max(0, Number(c.url.searchParams.get('after')) || 0);
    const rows = q('SELECT id,from_profile,body_enc,created_at,read_at FROM rz_msg WHERE interest_id=? AND id>? ORDER BY id LIMIT ?').all(i.id, after, PAGE);
    const msgs = rows.map((m) => { let text = ''; try { text = decS(m.body_enc, 'msg:' + i.id).t; } catch { text = ''; } return { id: m.id, mine: m.from_profile === p.id, text, at: m.created_at, read: m.read_at > 0 }; });
    q('UPDATE rz_msg SET read_at=? WHERE interest_id=? AND to_profile=? AND read_at=0').run(now(), i.id, p.id);
    A(c, 200, { with: o.profile_no, rows: msgs, more: rows.length === PAGE });
  });
  R('POST', '/api/app/rz/messages/:id', null, async (c) => {
    needKey(); const a0 = gate(c); const { p } = me(a0); slow(c, 'RZM' + a0.id, 300, 3600000);
    const b = await readJson(c.req, 4000); const text = String(b.text === undefined ? '' : b.text).replace(/\r/g, '').trim();
    if (!text) throw new HttpErr(400, 'Write a message first / پہلے پیغام لکھیں'); if (text.length > MAXLEN) throw new HttpErr(400, 'Message is too long (max ' + MAXLEN + ') / پیغام بہت لمبا ہے');
    const idem = String(b.idem || '').slice(0, 60); const { i, o } = convo(p, c.p.id);
    if (idem) { const d = q('SELECT id FROM rz_msg WHERE from_profile=? AND idem=?').get(p.id, idem); if (d) return A(c, 200, { ok: true, duplicate: true, id: d.id }); }
    const plan = planOf(a0);
    const id = tx(() => { spend(a0, plan, 'messaging'); return Number(q('INSERT INTO rz_msg(interest_id,from_profile,to_profile,body_enc,idem,created_at) VALUES(?,?,?,?,?,?)').run(i.id, p.id, o.id, encS({ t: text }, 'msg:' + i.id), idem || null, now()).lastInsertRowid); });
    const oa = accOf(o.id); if (oa) notify(oa, 'message', String(i.id), 'نیا پیغام', 'New message');
    A(c, 200, { ok: true, id });
  });
  // own account's messages are included in the data export and removed with the profile (cascade); nothing else reads them
  return { purge };
};
