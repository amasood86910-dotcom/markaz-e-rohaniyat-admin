'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path');
const RL = require('./roles'); const K = require('./cryptoutil'), C = require('./content');

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') { try { fs.chmodSync(file, 0o600); } catch {} }
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL COLLATE NOCASE, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('super_admin','admin','content_manager','editor','reviewer','support','islamic_reviewer','mufti','notification_manager','donation_manager','read_only','appointment_manager','event_manager','media_manager')), totp_enc TEXT, totp_ok INTEGER NOT NULL DEFAULT 0, totp_last INTEGER NOT NULL DEFAULT 0,
  fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, pw_changed_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, csrf TEXT NOT NULL,
  created INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires INTEGER NOT NULL, ip TEXT, ua TEXT);
CREATE TABLE IF NOT EXISTS pending(id_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS drafts(section TEXT PRIMARY KEY, json TEXT NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, note TEXT, draft_json TEXT NOT NULL, output_json TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS media(name TEXT PRIMARY KEY, mime TEXT NOT NULL, size INTEGER NOT NULL, orig TEXT, data BLOB NOT NULL, uploaded_by TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, detail TEXT, ip TEXT, prev TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS versions_no_update BEFORE UPDATE ON versions BEGIN SELECT RAISE(ABORT,'versions are immutable'); END;
CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT, phone TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','disabled')), expires_at INTEGER, max_devices INTEGER NOT NULL DEFAULT 2, created_at INTEGER NOT NULL, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS member_devices(token_hash TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, device TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER, ip TEXT);
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', pass TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','blocked')), member_id INTEGER, max_devices INTEGER NOT NULL DEFAULT 3, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_login INTEGER);
CREATE TABLE IF NOT EXISTS account_sessions(token_hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, device TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER, ip TEXT);
CREATE TABLE IF NOT EXISTS account_codes(account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account_id,purpose));
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS ifta_q(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, cat TEXT NOT NULL DEFAULT 'general', title TEXT NOT NULL, body TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'ur', status TEXT NOT NULL DEFAULT 'new', answer TEXT NOT NULL DEFAULT '', answered_by TEXT NOT NULL DEFAULT '', answered_at INTEGER NOT NULL DEFAULT 0, public INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_ifta_acc ON ifta_q(account_id); CREATE INDEX IF NOT EXISTS ix_ifta_st ON ifta_q(status, created_at);
CREATE TABLE IF NOT EXISTS appt(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'meeting', mode TEXT NOT NULL DEFAULT 'visit', day TEXT NOT NULL, slot TEXT NOT NULL DEFAULT 'morning', phone TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', conf_day TEXT NOT NULL DEFAULT '', conf_time TEXT NOT NULL DEFAULT '', staff_note TEXT NOT NULL DEFAULT '', handled_by TEXT NOT NULL DEFAULT '', handled_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_appt_acc ON appt(account_id); CREATE INDEX IF NOT EXISTS ix_appt_st ON appt(status, day);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', body_ur TEXT NOT NULL DEFAULT '', body_en TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', cap INTEGER NOT NULL DEFAULT 0, rsvp INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'draft', by TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_events_day ON events(status, day);
CREATE TABLE IF NOT EXISTS event_rsvp(event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, seats INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, PRIMARY KEY(event_id, account_id));
CREATE INDEX IF NOT EXISTS ix_rsvp_acc ON event_rsvp(account_id);
CREATE TABLE IF NOT EXISTS live_items(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'live', title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', note_ur TEXT NOT NULL DEFAULT '', note_en TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, day TEXT NOT NULL DEFAULT '', start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', by TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_live_st ON live_items(status, day);
CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', msg_ur TEXT NOT NULL, msg_en TEXT NOT NULL, read_at INTEGER NOT NULL DEFAULT 0, push TEXT NOT NULL DEFAULT 'off');
CREATE INDEX IF NOT EXISTS ix_inbox_acc ON inbox(account_id, id);
CREATE TABLE IF NOT EXISTS push_tokens(token TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, platform TEXT NOT NULL DEFAULT 'android', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_pt_acc ON push_tokens(account_id);

CREATE TABLE IF NOT EXISTS email_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, to_mask TEXT, purpose TEXT, ok INTEGER NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS ix_sessions_admin ON sessions(admin_id); CREATE INDEX IF NOT EXISTS ix_sessions_exp ON sessions(expires);
CREATE INDEX IF NOT EXISTS ix_accsess_acc ON account_sessions(account_id); CREATE INDEX IF NOT EXISTS ix_memdev_member ON member_devices(member_id);
CREATE INDEX IF NOT EXISTS ix_acc_login ON accounts(last_login); CREATE INDEX IF NOT EXISTS ix_acc_created ON accounts(created_at); CREATE INDEX IF NOT EXISTS ix_acc_member ON accounts(member_id);
CREATE TABLE IF NOT EXISTS draft_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT, section TEXT NOT NULL, json TEXT NOT NULL, by TEXT, saved_at INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_rev_sec ON draft_revisions(section, id);
CREATE TABLE IF NOT EXISTS trash(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT, label TEXT, json TEXT NOT NULL, by TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_trash_at ON trash(at);
CREATE INDEX IF NOT EXISTS ix_email_at ON email_log(at); CREATE INDEX IF NOT EXISTS ix_audit_at ON audit(at); CREATE INDEX IF NOT EXISTS ix_drafts_upd ON drafts(updated_at);`);

  { // roles: older databases only allow owner/publisher/editor; rebuild the admins table once (backup file first), keeping every row and id
    const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='admins'").get() || {}).sql || '';
    if (/'owner'/.test(sql) || (sql && !/'media_manager'/.test(sql))) {
      if (file !== ':memory:') { try { fs.copyFileSync(file, file + '.before-roles-' + Date.now() + '.bak'); } catch {} }
      db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;');
      try {
        db.exec(`CREATE TABLE admins_new(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL COLLATE NOCASE, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('super_admin','admin','content_manager','editor','reviewer','support','islamic_reviewer','mufti','notification_manager','donation_manager','read_only','appointment_manager','event_manager','media_manager')), totp_enc TEXT, totp_ok INTEGER NOT NULL DEFAULT 0, totp_last INTEGER NOT NULL DEFAULT 0,
  fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, pw_changed_at INTEGER NOT NULL);
INSERT INTO admins_new(id,username,pw_hash,role,totp_enc,totp_ok,totp_last,fails,locked_until,disabled,created_at,pw_changed_at)
 SELECT id,username,pw_hash,CASE role WHEN 'owner' THEN 'super_admin' WHEN 'publisher' THEN 'content_manager' ELSE role END,totp_enc,totp_ok,totp_last,fails,locked_until,disabled,created_at,pw_changed_at FROM admins;
DROP TABLE admins; ALTER TABLE admins_new RENAME TO admins; COMMIT;`);
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} db.exec('PRAGMA foreign_keys=ON;'); throw e; }
      db.exec('PRAGMA foreign_keys=ON;');
      const bad = db.prepare('PRAGMA foreign_key_check').all(); if (bad.length) throw new Error('Role migration left broken references: ' + bad.length);
    }
  }
  { const cols = db.prepare('PRAGMA table_info(members)').all().map((c) => c.name); if (!cols.includes('account_id')) db.exec('ALTER TABLE members ADD COLUMN account_id INTEGER'); if (!cols.includes('auto')) db.exec('ALTER TABLE members ADD COLUMN auto INTEGER NOT NULL DEFAULT 0'); }
  { const cols = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name); if (!cols.includes('idle_min')) db.exec('ALTER TABLE accounts ADD COLUMN idle_min INTEGER NOT NULL DEFAULT 0'); }
  return db;
}

function Store(file, { keyHex, baseUrl }) {
  const db = open(file);
  const q = (sql) => db.prepare(sql);
  let depth = 0;
  const tx = (fn) => { if (depth > 0) return fn(); db.exec('BEGIN IMMEDIATE'); depth++; try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } finally { depth--; } };
  const now = () => Date.now();
  const S = {
    db, tx,
    // ---------- audit ----------
    audit(actor, action, detail = '', ip = '') {
      return tx(() => {
        const last = q('SELECT hash FROM audit ORDER BY id DESC LIMIT 1').get();
        const prev = last ? last.hash : 'GENESIS', at = now(), d = String(detail).slice(0, 1000);
        const hash = K.sha([prev, at, actor || '', action, d, ip || ''].join('\u0001'));
        q('INSERT INTO audit(at,actor,action,detail,ip,prev,hash) VALUES(?,?,?,?,?,?,?)').run(at, actor || '', action, d, ip || '', prev, hash);
      });
    },
    auditByAction(action, limit = 50) { return q('SELECT id,at,actor,action,detail FROM audit WHERE action=? ORDER BY id DESC LIMIT ?').all(action, Math.min(limit, 200)); },
    auditList(limit = 100, offset = 0) { return q('SELECT id,at,actor,action,detail,ip FROM audit ORDER BY id DESC LIMIT ? OFFSET ?').all(Math.min(limit, 500), offset); },
    auditVerify() { let prev = 'GENESIS', n = 0; for (const r of q('SELECT * FROM audit ORDER BY id').all()) { const h = K.sha([prev, r.at, r.actor || '', r.action, r.detail || '', r.ip || ''].join('\u0001')); if (r.prev !== prev || r.hash !== h) return { ok: false, brokenAt: r.id, checked: n }; prev = r.hash; n++; } return { ok: true, checked: n }; },
    // ---------- admins ----------
    adminCount: () => q('SELECT count(*) c FROM admins').get().c,
    createAdmin(username, password, role) {
      if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) throw new C.VErr('Username: 3-32 letters, digits, _ . -');
      role = RL.norm(role); if (!RL.valid(role)) throw new C.VErr('Invalid role');
      const p = K.pwProblem(password); if (p) throw new C.VErr(p);
      if (q('SELECT 1 FROM admins WHERE username=?').get(username)) throw new C.VErr('Username already exists');
      const secret = K.b32enc(require('node:crypto').randomBytes(20));
      const r = q('INSERT INTO admins(username,pw_hash,role,totp_enc,created_at,pw_changed_at) VALUES(?,?,?,?,?,?)').run(username, K.hashPassword(password), role, K.enc(secret, keyHex), now(), now());
      return { id: Number(r.lastInsertRowid), secret };
    },
    adminByName: (u) => q('SELECT * FROM admins WHERE username=?').get(String(u)),
    adminById: (id) => q('SELECT * FROM admins WHERE id=?').get(id),
    adminPublic: (a) => ({ id: a.id, username: a.username, role: a.role, totp: !!a.totp_ok, disabled: !!a.disabled, locked: a.locked_until > now(), created_at: a.created_at }),
    listAdmins: () => q('SELECT * FROM admins ORDER BY id').all().map(S.adminPublic),
    totpSecret: (a) => K.dec(a.totp_enc, keyHex),
    otpauth(a) { const s = S.totpSecret(a); return { secret: s, uri: `otpauth://totp/Markaz%20Admin:${encodeURIComponent(a.username)}?secret=${s}&issuer=Markaz%20Admin&digits=6&period=30` }; },
    // returns {ok} | {error, locked}
    checkPassword(a, password) {
      const t = now();
      if (!a) { K.verifyPassword(password, K.DUMMY); return { ok: false }; }
      if (a.locked_until > t) { K.verifyPassword(password, K.DUMMY); return { ok: false, locked: true }; }
      if (a.disabled) { K.verifyPassword(password, K.DUMMY); return { ok: false }; }
      return { ok: K.verifyPassword(password, a.pw_hash) };
    },
    failed(a) { const f = a.fails + 1; const lock = f >= 5 ? now() + Math.min(60, 15 * 2 ** Math.floor((f - 5) / 5)) * 60000 : 0; q('UPDATE admins SET fails=?,locked_until=? WHERE id=?').run(lock ? 0 : f, lock, a.id); return !!lock; },
    cleared(a) { q('UPDATE admins SET fails=0,locked_until=0 WHERE id=?').run(a.id); },
    setPassword(id, pw) { const p = K.pwProblem(pw); if (p) throw new C.VErr(p); q('UPDATE admins SET pw_hash=?,pw_changed_at=? WHERE id=?').run(K.hashPassword(pw), now(), id); q('DELETE FROM sessions WHERE admin_id=?').run(id); },
    resetTotp(id) { const secret = K.b32enc(require('node:crypto').randomBytes(20)); q('UPDATE admins SET totp_enc=?,totp_ok=0,totp_last=0 WHERE id=?').run(K.enc(secret, keyHex), id); q('DELETE FROM sessions WHERE admin_id=?').run(id); return secret; },
    // returns true when code is valid (and burns the time step so it cannot be reused)
    useTotp(a, code) { const step = K.verifyTotp(S.totpSecret(a), code, a.totp_last); if (!step) return false; q('UPDATE admins SET totp_last=?,totp_ok=1 WHERE id=?').run(step, a.id); return true; },
    patchAdmin(id, { role, disabled }) { if (role) { role = RL.norm(role); if (!RL.valid(role)) throw new C.VErr('Invalid role'); q('UPDATE admins SET role=? WHERE id=?').run(role, id); } if (disabled !== undefined) { q('UPDATE admins SET disabled=? WHERE id=?').run(disabled ? 1 : 0, id); if (disabled) q('DELETE FROM sessions WHERE admin_id=?').run(id); } if (role) q('DELETE FROM sessions WHERE admin_id=?').run(id); },
    activeOwners: () => q("SELECT count(*) c FROM admins WHERE role='super_admin' AND disabled=0").get().c,
    // ---------- pending (between password and TOTP) + sessions ----------
    newPending(adminId) { const t = K.token(); q('DELETE FROM pending WHERE expires<?').run(now()); q('INSERT INTO pending(id_hash,admin_id,expires) VALUES(?,?,?)').run(K.sha(t), adminId, now() + 5 * 60000); return t; },
    getPending(t) { const r = q('SELECT * FROM pending WHERE id_hash=?').get(K.sha(String(t))); return r && r.expires > now() ? r : null; },
    pendingTry(t) { q('UPDATE pending SET tries=tries+1 WHERE id_hash=?').run(K.sha(String(t))); },
    dropPending(t) { q('DELETE FROM pending WHERE id_hash=?').run(K.sha(String(t))); },
    newSession(adminId, ip, ua) { const t = K.token(), csrf = K.token(16), n = now(); q('DELETE FROM sessions WHERE expires<?').run(n);
      const old = q('SELECT id_hash FROM sessions WHERE admin_id=? ORDER BY created DESC').all(adminId); for (const o of old.slice(4)) q('DELETE FROM sessions WHERE id_hash=?').run(o.id_hash); // max 5 sessions
      q('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)').run(K.sha(t), adminId, csrf, n, n, n + 12 * 3600000, ip || '', String(ua || '').slice(0, 200)); return { token: t, csrf }; },
    getSession(t, idleMs = 30 * 60000) { if (!t) return null; const h = K.sha(String(t)), n = now(); const s = q('SELECT s.*,a.username,a.role,a.disabled FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE id_hash=?').get(h);
      if (!s || s.expires < n || n - s.last_seen > idleMs || s.disabled) { if (s) q('DELETE FROM sessions WHERE id_hash=?').run(h); return null; }
      if (n - s.last_seen > 60000) q('UPDATE sessions SET last_seen=? WHERE id_hash=?').run(n, h); return s; },
    dropSession(t) { q('DELETE FROM sessions WHERE id_hash=?').run(K.sha(String(t))); },
    // ---------- drafts ----------
    getDraft() { const o = {}; for (const r of q('SELECT * FROM drafts').all()) o[r.section] = JSON.parse(r.json); for (const n of C.NAMES) if (o[n] === undefined) o[n] = JSON.parse(JSON.stringify(C.DEFAULTS[n])); return o; },
    draftMeta() { const o = {}; for (const r of q('SELECT section,updated_by,updated_at FROM drafts').all()) o[r.section] = r; return o; },
    // Every save keeps the state it replaces as a "revision" (at most one per 5 minutes per section, 10 per section, 40 MB in total), so a wrong save can be undone.
    putSection(name, value, by, opt = {}) { const v = C.clean(name, value), js = JSON.stringify(v);
      return tx(() => {
        const old = q('SELECT json,updated_by,updated_at FROM drafts WHERE section=?').get(name);
        if (old && old.json !== js) {
          const last = q('SELECT at FROM draft_revisions WHERE section=? ORDER BY id DESC LIMIT 1').get(name);
          if (opt.force || !last || now() - last.at > 300000) {
            q('INSERT INTO draft_revisions(section,json,by,saved_at,at) VALUES(?,?,?,?,?)').run(name, old.json, old.updated_by || '', old.updated_at, now());
            q('DELETE FROM draft_revisions WHERE section=? AND id NOT IN (SELECT id FROM draft_revisions WHERE section=? ORDER BY id DESC LIMIT 10)').run(name, name);
            let tot = q('SELECT coalesce(sum(length(json)),0) n FROM draft_revisions').get().n;
            while (tot > 40e6) { const o = q('SELECT id,length(json) n FROM draft_revisions ORDER BY id LIMIT 1').get(); if (!o) break; q('DELETE FROM draft_revisions WHERE id=?').run(o.id); tot -= o.n; }
          }
        }
        q('INSERT INTO drafts(section,json,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(section) DO UPDATE SET json=excluded.json,updated_by=excluded.updated_by,updated_at=excluded.updated_at').run(name, js, by, now()); return v; }); },
    revisions(name) { return q('SELECT id,by,saved_at,at,length(json) bytes,json FROM draft_revisions WHERE section=? ORDER BY id DESC').all(name).map((r) => { let n = null; try { const j = JSON.parse(r.json); n = Array.isArray(j) ? j.length : (j && typeof j === 'object' ? Object.keys(j).length : null); } catch {} return { id: r.id, by: r.by, saved_at: r.saved_at, at: r.at, bytes: r.bytes, items: n }; }); },
    restoreRevision(name, id, by) { const r = q('SELECT json FROM draft_revisions WHERE id=? AND section=?').get(Number(id) || 0, name); if (!r) throw new C.VErr('That earlier version no longer exists'); return S.putSection(name, JSON.parse(r.json), by, { force: true }); },
    seedIfEmpty(obj, by = 'seed') { if (q("SELECT count(*) c FROM drafts WHERE section<>'verification'").get().c || q('SELECT count(*) c FROM versions').get().c) return false; tx(() => { for (const n of C.NAMES) if (obj[n] !== undefined) S.putSection(n, obj[n], by); S.verifyRebaseline('seed'); }); return true; },
    importAll(obj, by) { tx(() => { for (const n of C.NAMES) if (obj[n] !== undefined) S.putSection(n, obj[n], by); if (obj.verification === undefined) S.verifyRebaseline('restore'); }); },
    // everything that exists now (and was never reviewed) is grandfathered as 'legacy'; only NEW or EDITED religious items wait for a reviewer
    verifyRebaseline(by = 'system') { const o = C.cleanAll(S.getDraft()), items = { ...o.verification.items }; let n = 0; for (const sc of C.VSECS) for (const it of o[sc]) { const k = sc + ':' + C.vfp(it); if (!items[k]) { items[k] = { vs: 'legacy', by: 'baseline', at: now(), note: 'Existed before the verification system', src: {}, hist: [] }; n++; } } S.putSection('verification', { base: true, items }, by); return n; },
    verifyEnsure() { if (!q("SELECT 1 FROM drafts WHERE section='verification'").get()) S.verifyRebaseline('system'); },
    // ---------- publish ----------
    currentVersion: () => q('SELECT id,created_at,created_by,note,hash FROM versions ORDER BY id DESC LIMIT 1').get() || null,
    published: () => { const r = q('SELECT output_json,hash,id FROM versions ORDER BY id DESC LIMIT 1').get(); return r || null; },
    preview(opt) { return C.build(S.getDraft(), baseUrl, opt); },
    status() { const cur = S.published(); let draftHash = null, err = null; try { draftHash = K.sha(JSON.stringify(S.preview())); } catch (e) { err = e.message; } return { published: cur ? { id: cur.id, hash: cur.hash } : null, changed: !cur || (draftHash !== null && draftHash !== cur.hash), invalid: err }; },
    publish(by, note) { return tx(() => { const out = S.preview(); const json = JSON.stringify(out); const cleanDraft = C.cleanAll(S.getDraft());
      const r = q('INSERT INTO versions(created_at,created_by,note,draft_json,output_json,hash) VALUES(?,?,?,?,?,?)').run(now(), by, String(note || '').slice(0, 300), JSON.stringify(cleanDraft), json, K.sha(json)); return Number(r.lastInsertRowid); }); },
    versions: () => q('SELECT id,created_at,created_by,note,hash FROM versions ORDER BY id DESC LIMIT 100').all(),
    version: (id) => q('SELECT * FROM versions WHERE id=?').get(id),
    rollback(id, by) { return tx(() => { const v = S.version(id); if (!v) throw new C.VErr('Version not found'); const d = JSON.parse(v.draft_json); for (const n of C.NAMES) { if (n === 'verification' && d[n] === undefined) continue; S.putSection(n, d[n], by); } return S.publish(by, `Rollback to version ${id}`); }); },
    // ---------- members (app users identified by an ID the khanqah hands out) ----------
    signKey: require('node:crypto').createHmac('sha256', Buffer.from(keyHex, 'hex')).update('media-sign-v1').digest(),
    memberCode() { const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', b = require('node:crypto').randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += A[b[i] % 32]; return 'AMR-' + s.slice(0, 4) + '-' + s.slice(4); },
    memberClean(o, cur = {}) {
      const t = (v, max, l) => { v = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim(); if (v.length > max) throw new C.VErr(`${l}: too long (max ${max})`); return v; };
      const out = { name: t(o.name !== undefined ? o.name : cur.name, 80, 'Name'), phone: t(o.phone !== undefined ? o.phone : cur.phone, 30, 'Phone'), note: t(o.note !== undefined ? o.note : cur.note, 300, 'Note') };
      const md = o.max_devices !== undefined ? Number(o.max_devices) : (cur.max_devices || 2); if (!Number.isInteger(md) || md < 1 || md > 10) throw new C.VErr('Devices: a whole number from 1 to 10'); out.max_devices = md;
      let ex = o.expires_at !== undefined ? o.expires_at : cur.expires_at; if (ex === '' || ex == null) ex = null; else if (typeof ex === 'string') { if (!/^\d{4}-\d{2}-\d{2}$/.test(ex)) throw new C.VErr('Expiry: use YYYY-MM-DD'); ex = Date.parse(ex + 'T23:59:59Z'); if (!Number.isFinite(ex)) throw new C.VErr('Expiry: not a valid date'); } else if (!Number.isFinite(ex)) throw new C.VErr('Expiry: not a valid date'); out.expires_at = ex;
      const st = o.status !== undefined ? o.status : (cur.status || 'active'); if (!['active', 'disabled'].includes(st)) throw new C.VErr('Status: active or disabled'); out.status = st; return out; },
    createMember(o) { const v = S.memberClean(o || {}); let code; for (let i = 0; i < 10; i++) { code = S.memberCode(); if (!q('SELECT 1 FROM members WHERE code=?').get(code)) break; }
      const r = q('INSERT INTO members(code,name,phone,note,status,expires_at,max_devices,created_at) VALUES(?,?,?,?,?,?,?,?)').run(code, v.name, v.phone, v.note, v.status, v.expires_at, v.max_devices, now()); return S.memberById(Number(r.lastInsertRowid)); },
    memberById: (id) => q('SELECT * FROM members WHERE id=?').get(id),
    listMembers: () => q('SELECT m.*, (SELECT count(*) FROM member_devices d WHERE d.member_id=m.id) AS devices, (SELECT email FROM accounts a WHERE a.id=m.account_id) AS claimed_by FROM members m WHERE m.auto=0 ORDER BY m.id DESC').all(),
    patchMember(id, o) { const cur = S.memberById(id); if (!cur) throw new C.VErr('No such member'); const v = S.memberClean(o || {}, cur);
      q('UPDATE members SET name=?,phone=?,note=?,status=?,expires_at=?,max_devices=? WHERE id=?').run(v.name, v.phone, v.note, v.status, v.expires_at, v.max_devices, id); if (v.status === 'disabled') q('DELETE FROM member_devices WHERE member_id=?').run(id); return S.memberById(id); },
    // ---- recycle bin: deleting an account / premium code / image first keeps a copy for 90 days, restorable by the owner ----
    trashPut(kind, ref, label, obj, by) { q('INSERT INTO trash(kind,ref,label,json,by,at) VALUES(?,?,?,?,?,?)').run(kind, String(ref), String(label || '').slice(0, 200), JSON.stringify(obj), by || 'system', now()); q('DELETE FROM trash WHERE at<?').run(now() - 90 * 864e5); },
    trashList() { return q('SELECT id,kind,ref,label,by,at,length(json) bytes FROM trash ORDER BY id DESC LIMIT 500').all(); },
    trashRestore(id, by) { return tx(() => {
      const t = q('SELECT * FROM trash WHERE id=?').get(Number(id) || 0); if (!t) throw new C.VErr('Not in the recycle bin (already restored or older than 90 days)'); const o = JSON.parse(t.json);
      const cols = (tbl) => db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name);
      const ins = (tbl, row) => { const cs = cols(tbl).filter((c) => row[c] !== undefined); q(`INSERT INTO ${tbl}(${cs.join(',')}) VALUES(${cs.map(() => '?').join(',')})`).run(...cs.map((c) => (row[c] !== null && typeof row[c] === 'object' && row[c].__b64 !== undefined ? Buffer.from(row[c].__b64, 'base64') : row[c]))); };
      if (t.kind === 'account') {
        if (q('SELECT 1 FROM accounts WHERE email=? COLLATE NOCASE').get(o.account.email)) throw new C.VErr('An account with this e-mail exists now, so this one cannot be restored');
        let a = { ...o.account }; if (q('SELECT 1 FROM accounts WHERE id=?').get(a.id)) delete a.id;
        if (o.member) { const m = { ...o.member }; if (q('SELECT 1 FROM members WHERE code=? COLLATE NOCASE').get(m.code)) { a.member_id = null; } else { if (q('SELECT 1 FROM members WHERE id=?').get(m.id)) delete m.id; ins('members', m); a.member_id = q('SELECT id FROM members WHERE code=? COLLATE NOCASE').get(m.code).id; } }
        else if (a.member_id && !q('SELECT 1 FROM members WHERE id=?').get(a.member_id)) a.member_id = null;
        ins('accounts', a); const nid = q('SELECT id FROM accounts WHERE email=? COLLATE NOCASE').get(a.email).id; if (a.member_id) q('UPDATE members SET account_id=? WHERE id=? AND account_id IS NULL').run(nid, a.member_id);
      } else if (t.kind === 'member') {
        if (q('SELECT 1 FROM members WHERE code=? COLLATE NOCASE').get(o.code)) throw new C.VErr('A premium code with this value exists now'); const m = { ...o, account_id: null }; if (q('SELECT 1 FROM members WHERE id=?').get(m.id)) delete m.id; ins('members', m);
      } else if (t.kind === 'media') {
        if (q('SELECT 1 FROM media WHERE name=?').get(o.name)) throw new C.VErr('An image with this name exists now'); ins('media', { ...o, data: { __b64: o.data64 } });
      } else throw new C.VErr('Unknown item type');
      q('DELETE FROM trash WHERE id=?').run(t.id); return { kind: t.kind, label: t.label }; }); },
    deleteMember(id, by) { return tx(() => { const m = q('SELECT * FROM members WHERE id=?').get(id); if (!m) return 0; S.trashPut('member', m.code, `${m.name || ''} ${m.code}`.trim(), m, by); return q('DELETE FROM members WHERE id=?').run(id).changes; }); },
    resetDevices: (id) => q('DELETE FROM member_devices WHERE member_id=?').run(id).changes,
    memberOk: (m) => !!m && m.status === 'active' && (!m.expires_at || m.expires_at > now()),
    activate(code, device, ip) {
      const bad = () => { const e = new C.VErr('ID not valid, disabled or expired / ID درست نہیں، بند ہے یا میعاد ختم ہو چکی ہے'); e.status = 403; return e; };
      const m = q('SELECT * FROM members WHERE code=?').get(String(code || '').trim().toUpperCase()); if (!S.memberOk(m) || m.account_id) throw bad();
      return tx(() => { const mine = q('SELECT 1 FROM member_devices WHERE member_id=? AND device=?').get(m.id, device);
        if (!mine && q('SELECT count(*) c FROM member_devices WHERE member_id=?').get(m.id).c >= m.max_devices) { const e = new C.VErr('Device limit reached for this ID. Ask the khanqah to reset devices / اس ID کے لیے آلات کی حد پوری ہو گئی'); e.status = 409; throw e; }
        q('DELETE FROM member_devices WHERE member_id=? AND device=?').run(m.id, device);
        const token = require('node:crypto').randomBytes(32).toString('hex');
        q('INSERT INTO member_devices(token_hash,member_id,device,created_at,last_seen,ip) VALUES(?,?,?,?,?,?)').run(K.sha(token), m.id, device, now(), now(), String(ip || '').slice(0, 64));
        q('UPDATE members SET last_seen=? WHERE id=?').run(now(), m.id); return { token, member: { id: m.id, code: m.code, name: m.name || '', expires_at: m.expires_at } }; }); },
    memberByToken(token) { if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null; const h = K.sha(token), d = q('SELECT member_id,last_seen FROM member_devices WHERE token_hash=?').get(h); if (!d) return null;
      const m = S.memberById(d.member_id); if (m && (!d.last_seen || now() - d.last_seen > 60000)) { q('UPDATE member_devices SET last_seen=? WHERE token_hash=?').run(now(), h); q('UPDATE members SET last_seen=? WHERE id=?').run(now(), m.id); } return m || null; },
    // ---------- user accounts (email + password) ----------
    accEmail(e) { e = String(e || '').trim().toLowerCase(); if (e.length > 120 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(e)) throw new C.VErr('Enter a valid email address / درست ای میل لکھیں'); return e; },
    accPw(p) { p = String(p || ''); if (p.length < 8) throw new C.VErr('Password: at least 8 characters / پاس ورڈ کم از کم 8 حروف'); if (p.length > 100) throw new C.VErr('Password too long'); return p; },
    accTxt(v, max, l) { v = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim(); if (v.length > max) throw new C.VErr(`${l}: too long (max ${max})`); return v; },
    accountById: (id) => q('SELECT * FROM accounts WHERE id=?').get(id),
    accountByEmail: (e) => q('SELECT * FROM accounts WHERE email=?').get(String(e || '').trim().toLowerCase()),
    createAccount(o) { const email = S.accEmail(o.email), pw = S.accPw(o.password); if (S.accountByEmail(email)) { const e = new C.VErr('This email is already registered / یہ ای میل پہلے سے رجسٹر ہے'); e.status = 409; throw e; }
      const name = S.accTxt(o.name, 80, 'Name'); if (!name) throw new C.VErr('Enter your name / نام لکھیں'); const phone = S.accTxt(o.phone, 30, 'Phone');
      const r = q('INSERT INTO accounts(email,name,phone,pass,verified,created_at) VALUES(?,?,?,?,?,?)').run(email, name, phone, K.hashPassword(pw), o.verified ? 1 : 0, now()); return S.accountById(Number(r.lastInsertRowid)); },
    accSessions: (id) => q('SELECT count(*) c FROM account_sessions WHERE account_id=?').get(id).c,
    accNewSession(acc, device, ip) { return tx(() => { const mine = q('SELECT 1 FROM account_sessions WHERE account_id=? AND device=?').get(acc.id, device);
        if (!mine && S.accSessions(acc.id) >= acc.max_devices) { const e = new C.VErr('Device limit reached for this account. Sign out on another phone or ask the khanqah to reset devices / اس اکاؤنٹ کے آلات کی حد پوری ہو گئی'); e.status = 409; throw e; }
        q('DELETE FROM account_sessions WHERE account_id=? AND device=?').run(acc.id, device); const token = require('node:crypto').randomBytes(32).toString('hex');
        q('INSERT INTO account_sessions(token_hash,account_id,device,created_at,last_seen,ip) VALUES(?,?,?,?,?,?)').run(K.sha(token), acc.id, device, now(), now(), String(ip || '').slice(0, 64)); q('UPDATE accounts SET last_login=? WHERE id=?').run(now(), acc.id); return token; }); },
    accLogin(email, password, device, ip) { const bad = () => { const e = new C.VErr('Wrong email or password / ای میل یا پاس ورڈ غلط ہے'); e.status = 401; return e; };
      let acc = null; try { acc = S.accountByEmail(S.accEmail(email)); } catch {} const okpw = K.verifyPassword(String(password || '').slice(0, 100), acc ? acc.pass : K.DUMMY); if (!acc || !okpw) throw bad();
      if (acc.status !== 'active') { const e = new C.VErr('This account is blocked. Contact the khanqah / یہ اکاؤنٹ بند ہے'); e.status = 403; throw e; }
      if (!acc.verified) { const e = new C.VErr('Verify your email first / پہلے ای میل کی تصدیق کریں'); e.status = 403; e.need_verify = true; throw e; }
      return { token: S.accNewSession(acc, device, ip), account: acc }; },
    // ---------- Engagement: in-app inbox (always on) + push tokens (push itself only when the server has a Firebase key) ----------
    inboxAdd(accId, kind, ref, ur, en) { return Number(q('INSERT INTO inbox(account_id,created_at,kind,ref,msg_ur,msg_en) VALUES(?,?,?,?,?,?)').run(accId, Date.now(), kind, String(ref || ''), ur, en).lastInsertRowid); },
    inboxList(accId) { return q('SELECT id,created_at,kind,ref,msg_ur,msg_en,read_at FROM inbox WHERE account_id=? ORDER BY id DESC LIMIT 100').all(accId); },
    inboxUnread(accId) { return q('SELECT count(*) c FROM inbox WHERE account_id=? AND read_at=0').get(accId).c; },
    inboxRead(accId, ids) { const t = Date.now(); if (ids === 'all') return q('UPDATE inbox SET read_at=? WHERE account_id=? AND read_at=0').run(t, accId).changes; let n = 0; for (const id of ids) n += q('UPDATE inbox SET read_at=? WHERE id=? AND account_id=? AND read_at=0').run(t, id, accId).changes; return n; },
    inboxPush(id, st) { q('UPDATE inbox SET push=? WHERE id=?').run(st, id); },
    inboxStats() { const r = {}; for (const x of q('SELECT push, count(*) c FROM inbox GROUP BY push').all()) r[x.push] = x.c; return r; },
    pushAdd(accId, token, platform) { q('INSERT INTO push_tokens(token,account_id,platform,created_at) VALUES(?,?,?,?) ON CONFLICT(token) DO UPDATE SET account_id=excluded.account_id, platform=excluded.platform'). run(token, accId, platform, Date.now()); q('DELETE FROM push_tokens WHERE account_id=? AND token NOT IN (SELECT token FROM push_tokens WHERE account_id=? ORDER BY created_at DESC LIMIT 5)').run(accId, accId); },
    pushTokens(accId) { return q('SELECT token FROM push_tokens WHERE account_id=?').all(accId).map((x) => x.token); },
    pushRemove(accId, token) { return q('DELETE FROM push_tokens WHERE token=? AND account_id=?').run(token, accId).changes > 0; },
    pushDrop(token) { q('DELETE FROM push_tokens WHERE token=?').run(token); },
    pushCount() { return q('SELECT count(*) c FROM push_tokens').get().c; },
    evRegistrants(id) { return q('SELECT account_id, seats FROM event_rsvp WHERE event_id=?').all(id); },
    // ---------- Live & Media: staff (permission "media") publish links; everybody can read the published ones ----------
    lvAdd(o, by) { const t = Date.now(); return Number(q('INSERT INTO live_items(created_at,updated_at,kind,title_ur,title_en,note_ur,note_en,url,day,start_time,end_time,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(t, t, o.kind, o.title_ur, o.title_en, o.note_ur, o.note_en, o.url, o.day, o.start_time, o.end_time, o.status, by).lastInsertRowid); },
    lvUpdate(id, o, by) { return q('UPDATE live_items SET updated_at=?,kind=?,title_ur=?,title_en=?,note_ur=?,note_en=?,url=?,day=?,start_time=?,end_time=?,status=?,by=? WHERE id=?').run(Date.now(), o.kind, o.title_ur, o.title_en, o.note_ur, o.note_en, o.url, o.day, o.start_time, o.end_time, o.status, by, id).changes > 0; },
    lvGet(id) { return q('SELECT * FROM live_items WHERE id=?').get(id) || null; },
    lvDelete(id) { return q('DELETE FROM live_items WHERE id=?').run(id).changes > 0; },
    lvAll() { return q('SELECT * FROM live_items ORDER BY CASE status WHEN \'draft\' THEN 0 WHEN \'published\' THEN 1 ELSE 2 END, day DESC, start_time DESC, id DESC LIMIT 300').all(); },
    lvPublic() { return q("SELECT id,kind,title_ur,title_en,note_ur,note_en,url,day,start_time,end_time,status FROM live_items WHERE status IN ('published','ended') ORDER BY day DESC, start_time DESC, id DESC LIMIT 150").all(); },
    // ---------- Majlis & Events: staff (permission "events") publish programmes; signed-in people may register ----------
    evAdd(o, by) { const t = Date.now(); const r = q('INSERT INTO events(created_at,updated_at,title_ur,title_en,body_ur,body_en,day,start_time,end_time,place,city,cap,rsvp,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(t, t, o.title_ur, o.title_en, o.body_ur, o.body_en, o.day, o.start_time, o.end_time, o.place, o.city, o.cap, o.rsvp, o.status, by); return Number(r.lastInsertRowid); },
    evUpdate(id, o, by) { return q('UPDATE events SET updated_at=?,title_ur=?,title_en=?,body_ur=?,body_en=?,day=?,start_time=?,end_time=?,place=?,city=?,cap=?,rsvp=?,status=?,by=? WHERE id=?').run(Date.now(), o.title_ur, o.title_en, o.body_ur, o.body_en, o.day, o.start_time, o.end_time, o.place, o.city, o.cap, o.rsvp, o.status, by, id).changes > 0; },
    evGet(id) { return q('SELECT * FROM events WHERE id=?').get(id) || null; },
    evDelete(id) { return q('DELETE FROM events WHERE id=?').run(id).changes > 0; },
    evSeats(id) { return q('SELECT COALESCE(SUM(seats),0) s FROM event_rsvp WHERE event_id=?').get(id).s; },
    evAll() { return q('SELECT e.*, (SELECT COALESCE(SUM(seats),0) FROM event_rsvp r WHERE r.event_id=e.id) AS seats_taken, (SELECT count(*) FROM event_rsvp r WHERE r.event_id=e.id) AS people FROM events e ORDER BY e.day DESC, e.start_time DESC, e.id DESC LIMIT 300').all(); },
    evPublic(fromDay) { return q("SELECT e.*, (SELECT COALESCE(SUM(seats),0) FROM event_rsvp r WHERE r.event_id=e.id) AS seats_taken FROM events e WHERE e.status IN ('published','cancelled') AND e.day>=? ORDER BY e.day, e.start_time, e.id LIMIT 100").all(fromDay); },
    evPeople(id) { return q('SELECT r.seats, r.created_at, a.name, a.phone FROM event_rsvp r JOIN accounts a ON a.id=r.account_id WHERE r.event_id=? ORDER BY r.created_at').all(id); },
    evMine(accId) { return q('SELECT r.event_id, r.seats, r.created_at FROM event_rsvp r WHERE r.account_id=?').all(accId); },
    evRsvp(accId, id, seats) { return q('INSERT INTO event_rsvp(event_id,account_id,seats,created_at) VALUES(?,?,?,?) ON CONFLICT(event_id,account_id) DO UPDATE SET seats=excluded.seats').run(id, accId, seats, Date.now()); },
    evRsvpHas(accId, id) { return q('SELECT seats FROM event_rsvp WHERE event_id=? AND account_id=?').get(id, accId) || null; },
    evUnrsvp(accId, id) { return q('DELETE FROM event_rsvp WHERE event_id=? AND account_id=?').run(id, accId).changes > 0; },
    // ---------- Appointments: a signed-in person asks for a time; staff with permission "appt" confirm / change / decline ----------
    apptAdd(accId, o) { const r = q('INSERT INTO appt(account_id,created_at,kind,mode,day,slot,phone,note) VALUES(?,?,?,?,?,?,?,?)').run(accId, Date.now(), o.kind, o.mode, o.day, o.slot, o.phone, o.note); return Number(r.lastInsertRowid); },
    apptActive(accId) { return q("SELECT count(*) c FROM appt WHERE account_id=? AND status IN ('pending','confirmed')").get(accId).c; },
    apptCountSince(accId, since) { return q('SELECT count(*) c FROM appt WHERE account_id=? AND created_at>=?').get(accId, since).c; },
    apptDup(accId, day, slot) { return !!q("SELECT 1 FROM appt WHERE account_id=? AND day=? AND slot=? AND status IN ('pending','confirmed')").get(accId, day, slot); },
    apptMine(accId) { return q('SELECT id,created_at,kind,mode,day,slot,phone,note,status,conf_day,conf_time,staff_note FROM appt WHERE account_id=? ORDER BY id DESC LIMIT 100').all(accId); },
    apptCancel(accId, id) { return q("UPDATE appt SET status='cancelled' WHERE id=? AND account_id=? AND status IN ('pending','confirmed')").run(id, accId).changes > 0; },
    apptGet(id) { return q('SELECT * FROM appt WHERE id=?').get(id) || null; },
    apptList(status) { const w = status && status !== 'all' ? ' WHERE p.status=?' : ''; return q('SELECT p.*, a.name AS asker_name FROM appt p JOIN accounts a ON a.id=p.account_id' + w + " ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, p.day, p.id DESC LIMIT 300").all(...(w ? [status] : [])); },
    apptSet(id, { status, conf_day, conf_time, staff_note, by }) { const c = S.apptGet(id); if (!c) return false; q('UPDATE appt SET status=?, conf_day=?, conf_time=?, staff_note=?, handled_by=?, handled_at=? WHERE id=?').run(status, conf_day === undefined ? c.conf_day : conf_day, conf_time === undefined ? c.conf_time : conf_time, staff_note === undefined ? c.staff_note : staff_note, by, Date.now(), id); return true; },
    apptCounts() { const r = {}; for (const x of q('SELECT status, count(*) c FROM appt GROUP BY status').all()) r[x.status] = x.c; return r; },
    // ---------- Islamic Q&A (Dar-ul-Ifta): a signed-in person asks; a scholar (permission "ifta") answers; only answered + public ones are visible to everyone, and never with who asked ----------
    iftaAsk(accId, { cat, title, body, lang }) { const t = Date.now(); const r = q('INSERT INTO ifta_q(account_id,created_at,cat,title,body,lang) VALUES(?,?,?,?,?,?)').run(accId, t, cat, title, body, lang); return Number(r.lastInsertRowid); },
    iftaCountSince(accId, since) { return q('SELECT count(*) c FROM ifta_q WHERE account_id=? AND created_at>=?').get(accId, since).c; },
    iftaDup(accId, title, since) { return !!q('SELECT 1 FROM ifta_q WHERE account_id=? AND title=? AND created_at>=?').get(accId, title, since); },
    iftaMine(accId) { return q("SELECT id,created_at,cat,title,body,lang,status,answer,answered_at,public FROM ifta_q WHERE account_id=? AND status<>'hidden' ORDER BY id DESC LIMIT 100").all(accId); },
    iftaPublic(limit = 100) { return q("SELECT id,created_at,cat,title,body,lang,answer,answered_at FROM ifta_q WHERE status='answered' AND public=1 ORDER BY answered_at DESC LIMIT ?").all(Math.min(Math.max(limit | 0, 1), 200)); },
    iftaWithdraw(accId, id) { return q("DELETE FROM ifta_q WHERE id=? AND account_id=? AND status='new'").run(id, accId).changes > 0; },
    iftaList(status, term) { const w = [], a = []; if (status && status !== 'all') { w.push('status=?'); a.push(status); } if (term) { w.push('(title LIKE ? OR body LIKE ?)'); a.push('%' + term + '%', '%' + term + '%'); } return q('SELECT i.id,i.created_at,i.cat,i.title,i.body,i.lang,i.status,i.answer,i.answered_by,i.answered_at,i.public,i.note,a.name AS asker_name FROM ifta_q i JOIN accounts a ON a.id=i.account_id' + (w.length ? ' WHERE ' + w.map((x) => x.replace(/\b(title|body|status)\b/g, 'i.$1')).join(' AND ') : '') + ' ORDER BY CASE i.status WHEN \'new\' THEN 0 ELSE 1 END, i.id DESC LIMIT 300').all(...a); },
    iftaGet(id) { return q('SELECT * FROM ifta_q WHERE id=?').get(id) || null; },
    iftaAnswer(id, { answer, by, pub }) { return q("UPDATE ifta_q SET answer=?, answered_by=?, answered_at=?, status='answered', public=? WHERE id=?").run(answer, by, Date.now(), pub ? 1 : 0, id).changes > 0; },
    iftaSet(id, { status, note, pub }) { const c = S.iftaGet(id); if (!c) return false; q('UPDATE ifta_q SET status=?, note=?, public=? WHERE id=?').run(status || c.status, note === undefined ? c.note : note, pub === undefined ? c.public : (pub ? 1 : 0), id); return true; },
    iftaCounts() { const r = {}; for (const x of q('SELECT status, count(*) c FROM ifta_q GROUP BY status').all()) r[x.status] = x.c; return r; },
    accountByToken(token) { if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null; const h = K.sha(token), d = q('SELECT account_id,last_seen FROM account_sessions WHERE token_hash=?').get(h); if (!d) return null;
      const a = S.accountById(d.account_id); if (!a || a.status !== 'active') return null; if (a.idle_min > 0 && d.last_seen && now() - d.last_seen > a.idle_min * 60000) { q('DELETE FROM account_sessions WHERE token_hash=?').run(h); return null; } if (!d.last_seen || now() - d.last_seen > 60000) q('UPDATE account_sessions SET last_seen=? WHERE token_hash=?').run(now(), h); return a; },
    accSetIdle: (id, min) => q('UPDATE accounts SET idle_min=? WHERE id=?').run(min, id).changes,
    accDeviceList: (id) => q('SELECT device,created_at,last_seen FROM account_sessions WHERE account_id=? ORDER BY created_at DESC').all(id),
    accLogout: (token) => q('DELETE FROM account_sessions WHERE token_hash=?').run(K.sha(String(token || ''))).changes,
    resetAccountDevices: (id) => q('DELETE FROM account_sessions WHERE account_id=?').run(id).changes,
    accountMember: (a) => (a && a.member_id ? S.memberById(a.member_id) : null),
    accountPremium(a) { const m = S.accountMember(a); return !!m && S.memberOk(m) && m.account_id === a.id; },
    // 6-digit codes (email verification, password reset)
    makeCode(accId, purpose) { const code = String(require('node:crypto').randomInt(0, 1000000)).padStart(6, '0'); q('REPLACE INTO account_codes(account_id,purpose,code_hash,expires_at,tries) VALUES(?,?,?,?,0)').run(accId, purpose, K.sha(code + ':' + accId + ':' + purpose), now() + (purpose === 'verify' ? 24 * 3600000 : 15 * 60000)); return code; },
    useCode(accId, purpose, code) { const r = q('SELECT * FROM account_codes WHERE account_id=? AND purpose=?').get(accId, purpose); const bad = () => { const e = new C.VErr('The code is wrong or expired / کوڈ غلط ہے یا میعاد ختم'); e.status = 400; return e; };
      if (!r || r.expires_at < now() || r.tries >= 5) throw bad(); if (!K.safeEq(r.code_hash, K.sha(String(code || '').trim() + ':' + accId + ':' + purpose))) { q('UPDATE account_codes SET tries=tries+1 WHERE account_id=? AND purpose=?').run(accId, purpose); throw bad(); }
      q('DELETE FROM account_codes WHERE account_id=? AND purpose=?').run(accId, purpose); return true; },
    markVerified: (id) => q('UPDATE accounts SET verified=1 WHERE id=?').run(id).changes,
    accSetPassword(id, pw, keepToken) { pw = S.accPw(pw); return tx(() => { q('UPDATE accounts SET pass=? WHERE id=?').run(K.hashPassword(pw), id); q('DELETE FROM account_sessions WHERE account_id=? AND token_hash<>?').run(id, keepToken ? K.sha(keepToken) : ''); }); },
    // premium comes from a "member" row (so expiry, switch-off and signed links work as before). A premium code can be redeemed onto an account.
    redeem(accId, code) { const bad = () => { const e = new C.VErr('This premium code is not valid, is already used, or has expired / کوڈ درست نہیں، استعمال ہو چکا ہے یا میعاد ختم'); e.status = 403; return e; };
      const m = q('SELECT * FROM members WHERE code=?').get(String(code || '').trim().toUpperCase()); if (!m || m.auto || !S.memberOk(m) || (m.account_id && m.account_id !== accId)) throw bad();
      return tx(() => { const a = S.accountById(accId); if (a.member_id && a.member_id !== m.id) { const old = S.memberById(a.member_id); if (old && old.auto) q('DELETE FROM members WHERE id=?').run(old.id); else if (old) q('UPDATE members SET account_id=NULL WHERE id=?').run(old.id); }
        q('UPDATE members SET account_id=? WHERE id=?').run(accId, m.id); q('UPDATE accounts SET member_id=? WHERE id=?').run(m.id, accId); return S.memberById(m.id); }); },
    setPremium(accId, o) { const a = S.accountById(accId); if (!a) throw new C.VErr('No such account'); const on = o.on === true || o.on === 'true';
      return tx(() => { let m = S.accountMember(a);
        if (!on) { if (m) { if (m.auto) S.patchMember(m.id, { status: 'disabled' }); else { q('UPDATE members SET account_id=NULL WHERE id=?').run(m.id); q('UPDATE accounts SET member_id=NULL WHERE id=?').run(accId); } } return S.accountById(accId); }
        const f = { status: 'active', expires_at: o.until === undefined ? (m ? m.expires_at : null) : o.until, max_devices: a.max_devices };
        if (m) S.patchMember(m.id, f); else { const nm = S.createMember({ name: a.name || a.email, note: 'account ' + a.email, ...f }); q('UPDATE members SET account_id=?, auto=1 WHERE id=?').run(accId, nm.id); q('UPDATE accounts SET member_id=? WHERE id=?').run(nm.id, accId); }
        return S.accountById(accId); }); },
    patchAccount(id, o) { const a = S.accountById(id); if (!a) throw new C.VErr('No such account'); const name = o.name !== undefined ? S.accTxt(o.name, 80, 'Name') : a.name, phone = o.phone !== undefined ? S.accTxt(o.phone, 30, 'Phone') : a.phone, note = o.note !== undefined ? S.accTxt(o.note, 300, 'Note') : a.note;
      const md = o.max_devices !== undefined ? Number(o.max_devices) : a.max_devices; if (!Number.isInteger(md) || md < 1 || md > 10) throw new C.VErr('Devices: a whole number from 1 to 10'); const st = o.status !== undefined ? o.status : a.status; if (!['active', 'blocked'].includes(st)) throw new C.VErr('Status: active or blocked');
      q('UPDATE accounts SET name=?,phone=?,note=?,max_devices=?,status=? WHERE id=?').run(name, phone, note, md, st, id); if (st === 'blocked') S.resetAccountDevices(id); return S.accountById(id); },
    deleteAccount(id, by) { return tx(() => { const a = S.accountById(id); if (!a) return 0; let memRow = null; if (a.member_id) { const m = S.memberById(a.member_id); if (m && m.auto) memRow = q('SELECT * FROM members WHERE id=?').get(m.id); if (m && m.auto) q('DELETE FROM members WHERE id=?').run(m.id); else if (m) q('UPDATE members SET account_id=NULL WHERE id=?').run(m.id); } S.trashPut('account', a.email, `${a.name || ''} ${a.email}`.trim(), { account: q('SELECT * FROM accounts WHERE id=?').get(id), member: memRow }, by || 'user'); return q('DELETE FROM accounts WHERE id=?').run(id).changes; }); },
    listAccounts(search) { const rows = q('SELECT a.id,a.email,a.name,a.phone,a.verified,a.status,a.member_id,a.max_devices,a.note,a.created_at,a.last_login,(SELECT count(*) FROM account_sessions s WHERE s.account_id=a.id) AS devices FROM accounts a ORDER BY a.id DESC').all();
      const t = String(search || '').trim().toLowerCase(); return rows.map((a) => { const m = S.accountMember(a); return { ...a, premium: !!(m && S.memberOk(m)), premium_until: m ? m.expires_at : null, code: m && !m.auto ? m.code : '' }; }).filter((a) => !t || [a.email, a.name, a.phone, a.code].join(' ').toLowerCase().includes(t)); },
    // ---------- media ----------
    mediaBytes() { return Number(q('SELECT COALESCE(SUM(size),0) AS n FROM media').get().n); },
    addMedia(name, mime, buf, orig, by) { q('INSERT INTO media(name,mime,size,orig,data,uploaded_by,at) VALUES(?,?,?,?,?,?,?)').run(name, mime, buf.length, String(orig || '').slice(0, 100), buf, by, now()); },
    getMedia: (name) => q('SELECT name,mime,size,data FROM media WHERE name=?').get(name),
    listMedia: () => q('SELECT name,mime,size,orig,uploaded_by,at FROM media ORDER BY at DESC').all(),
    delMedia(name, by) { return tx(() => { const m = q('SELECT * FROM media WHERE name=?').get(name); if (!m) return 0; const { data, ...rest } = m; S.trashPut('media', name, m.orig || name, { ...rest, data64: Buffer.from(data).toString('base64') }, by); return q('DELETE FROM media WHERE name=?').run(name).changes; }); },
    mediaTotal: () => q('SELECT COALESCE(sum(size),0) s FROM media').get().s,
    close() { db.close(); },
  };
  S.verifyEnsure();
  return S;
}
module.exports = { Store };
