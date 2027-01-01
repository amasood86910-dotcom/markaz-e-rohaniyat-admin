'use strict';
// Donation records (admin only). A private register of donations received OFFLINE (cash, bank, JazzCash, Easypaisa ...) entered by hand, with a numbered receipt.
// Never published to the app or content.json. Wrong entries are VOIDED (reason kept), never deleted. Every add / void / receipt / export is written to the audit log.
module.exports = function donations({ R, store, HttpErr, readJson, RL }) {
  const db = store.db, q = (s) => db.prepare(s);
  db.exec(`CREATE TABLE IF NOT EXISTS donation(id INTEGER PRIMARY KEY AUTOINCREMENT, no TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, d TEXT NOT NULL, donor TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(amount>0), purpose TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'Cash', ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', void INTEGER NOT NULL DEFAULT 0, void_reason TEXT NOT NULL DEFAULT '', void_at INTEGER, void_by TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS ix_donation_d ON donation(d);
    CREATE TRIGGER IF NOT EXISTS donation_no_delete BEFORE DELETE ON donation BEGIN SELECT RAISE(ABORT,'donation records are never deleted: void them instead'); END;`);
  const METHODS = ['Cash', 'Bank', 'JazzCash', 'Easypaisa', 'Cheque', 'Other'];
  const txt = (v, max, label) => { const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); if (s.length > max) throw new HttpErr(400, `${label} is too long (max ${max})`); return s; };
  const validDate = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
  const out = (r) => ({ id: r.id, no: r.no, date: r.d, donor: r.donor, amount: r.amount, purpose: r.purpose, method: r.method, ref: r.ref, note: r.note, void: !!r.void, void_reason: r.void_reason, void_at: r.void_at, void_by: r.void_by, created_by: r.created_by, created_at: r.created_at });
  const purposes = () => { try { return (store.getDraft().donation_purposes || []).map((x) => x.en || x.ur).filter(Boolean); } catch { return []; } };
  const filt = (c) => { const u = c.url.searchParams, w = [], a = []; const purpose = u.get('purpose'), method = u.get('method'), from = u.get('from'), to = u.get('to');
    if (purpose) { w.push('purpose=?'); a.push(txt(purpose, 120, 'Purpose')); } if (method) { w.push('method=?'); a.push(txt(method, 30, 'Method')); }
    if (from) { if (!validDate(from)) throw new HttpErr(400, 'Bad from date'); w.push('d>=?'); a.push(from); } if (to) { if (!validDate(to)) throw new HttpErr(400, 'Bad to date'); w.push('d<=?'); a.push(to); }
    return { where: w.length ? ' WHERE ' + w.join(' AND ') : '', args: a }; };
  R('GET', '/api/donations', 'x', (c) => { const f = filt(c); const lim = Math.min(Number(c.url.searchParams.get('limit')) || 300, 1000);
    const rows = q('SELECT * FROM donation' + f.where + ' ORDER BY d DESC, id DESC LIMIT ?').all(...f.args, lim).map(out);
    const t = q('SELECT COALESCE(SUM(CASE WHEN void=0 THEN amount END),0) total, SUM(CASE WHEN void=0 THEN 1 ELSE 0 END) n, SUM(CASE WHEN void=1 THEN 1 ELSE 0 END) v FROM donation' + f.where).get(...f.args);
    c.send(200, { rows, totals: { total: Number(t.total) || 0, count: Number(t.n) || 0, voided: Number(t.v) || 0 }, purposes: purposes(), methods: METHODS }); });
  R('POST', '/api/donations', 'x', async (c) => { const b = await readJson(c.req, 4000);
    const date = txt(b.date, 10, 'Date'); if (!validDate(date)) throw new HttpErr(400, 'Date must be YYYY-MM-DD');
    const amount = b.amount; if (!Number.isInteger(amount) || amount < 1 || amount > 1e9) throw new HttpErr(400, 'Amount must be a whole number of rupees, 1 or more');
    const method = txt(b.method || 'Cash', 30, 'Method'); if (!METHODS.includes(method)) throw new HttpErr(400, 'Method must be one of: ' + METHODS.join(', '));
    const donor = txt(b.donor, 120, 'Donor name'), purpose = txt(b.purpose, 120, 'Purpose'), ref = txt(b.ref, 80, 'Reference'), note = txt(b.note, 300, 'Note');
    const year = date.slice(0, 4); const n = q("SELECT COUNT(*) c FROM donation WHERE no LIKE ?").get('DON-' + year + '-%').c + 1; const no = 'DON-' + year + '-' + String(n).padStart(4, '0');
    const r = q('INSERT INTO donation(no,created_at,created_by,d,donor,amount,purpose,method,ref,note) VALUES(?,?,?,?,?,?,?,?,?,?)').run(no, Date.now(), c.s.username, date, donor, amount, purpose, method, ref, note);
    store.audit(c.s.username, 'donation.add', `${no} ${amount} PKR`, c.ip); c.send(200, { ok: true, record: out(q('SELECT * FROM donation WHERE id=?').get(Number(r.lastInsertRowid))) }); });
  R('POST', '/api/donations/:id/void', 'x', async (c) => { const id = Number(c.p.id); const cur = Number.isInteger(id) && q('SELECT * FROM donation WHERE id=?').get(id); if (!cur) throw new HttpErr(404, 'No such record');
    if (cur.void) throw new HttpErr(409, 'Already voided'); const b = await readJson(c.req, 1000); const reason = txt(b.reason, 200, 'Reason'); if (reason.length < 3) throw new HttpErr(400, 'A reason of at least 3 letters is required');
    q('UPDATE donation SET void=1, void_reason=?, void_at=?, void_by=? WHERE id=?').run(reason, Date.now(), c.s.username, id); store.audit(c.s.username, 'donation.void', `${cur.no}: ${reason}`, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/donations/export', 'x', (c) => { if (!RL.can(c.s.role, 'donations')) throw new HttpErr(403, 'Your role cannot do this'); /* export alone (content_manager, mufti) must not open donor data */ const f = filt(c); const rows = q('SELECT * FROM donation' + f.where + ' ORDER BY d, id').all(...f.args);
    const cell = (v) => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const csv = '\ufeff' + ['receipt_no,date,donor,amount_pkr,purpose,method,reference,note,status,void_reason,entered_by'].concat(rows.map((r) => [r.no, r.d, r.donor, r.amount, r.purpose, r.method, r.ref, r.note, r.void ? 'void' : 'ok', r.void_reason, r.created_by].map(cell).join(','))).join('\r\n');
    store.audit(c.s.username, 'donation.export', `${rows.length} row(s)`, c.ip); c.send(200, { name: 'donations.csv', csv, rows: rows.length }); });
  R('GET', '/api/donations/:id', 'x', (c) => { const id = Number(c.p.id); const r = Number.isInteger(id) && q('SELECT * FROM donation WHERE id=?').get(id); if (!r) throw new HttpErr(404, 'No such record'); store.audit(c.s.username, 'donation.receipt', r.no, c.ip); c.send(200, { record: out(r) }); });
};
