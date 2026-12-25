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
  role TEXT NOT NULL CHECK(role IN('super_admin','admin','content_manager','editor','reviewer','support','islamic_reviewer','mufti','notification_manager','donation_manager','read_only','appointment_manager','event_manager','media_manager','teacher')), totp_enc TEXT, totp_ok INTEGER NOT NULL DEFAULT 0, totp_last INTEGER NOT NULL DEFAULT 0,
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
CREATE TABLE IF NOT EXISTS user_data(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, rev INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, blob TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kd_sync(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, rev INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, blob TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kd_meta(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, share INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, removed TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL DEFAULT 0, blocked_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS acct_picture(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, mime TEXT NOT NULL, data BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS bcast(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'broadcast', by TEXT NOT NULL DEFAULT '', msg_ur TEXT NOT NULL DEFAULT '', msg_en TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT 'all', recipients INTEGER NOT NULL DEFAULT 0, dedupe TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS reminders(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, at_time TEXT NOT NULL, msg_ur TEXT NOT NULL DEFAULT '', msg_en TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT 'all', enabled INTEGER NOT NULL DEFAULT 1, last_day TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS ac_courses(id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', desc_ur TEXT NOT NULL DEFAULT '', desc_en TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'beginner', teacher TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', by TEXT, owner TEXT);
CREATE TABLE IF NOT EXISTS ac_lessons(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', body_ur TEXT NOT NULL DEFAULT '', body_en TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', video_url TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', review_by TEXT, review_at INTEGER, review_note TEXT NOT NULL DEFAULT '', by TEXT);
CREATE INDEX IF NOT EXISTS ix_ac_lessons_course ON ac_lessons(course_id, sort);
CREATE TABLE IF NOT EXISTS ac_enroll(course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(course_id, account_id));
CREATE INDEX IF NOT EXISTS ix_ac_enroll_acc ON ac_enroll(account_id);
CREATE TABLE IF NOT EXISTS ac_progress(account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, lesson_id INTEGER NOT NULL REFERENCES ac_lessons(id) ON DELETE CASCADE, done_at INTEGER NOT NULL, PRIMARY KEY(account_id, lesson_id));
CREATE TABLE IF NOT EXISTS ac_quizzes(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', pass_pct INTEGER NOT NULL DEFAULT 60, sort INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', review_by TEXT, review_at INTEGER, review_note TEXT NOT NULL DEFAULT '', by TEXT);
CREATE INDEX IF NOT EXISTS ix_ac_quizzes_course ON ac_quizzes(course_id, sort);
CREATE TABLE IF NOT EXISTS ac_questions(id INTEGER PRIMARY KEY AUTOINCREMENT, quiz_id INTEGER NOT NULL REFERENCES ac_quizzes(id) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0, q_ur TEXT NOT NULL DEFAULT '', q_en TEXT NOT NULL DEFAULT '', opts_ur TEXT NOT NULL DEFAULT '[]', opts_en TEXT NOT NULL DEFAULT '[]', correct INTEGER NOT NULL DEFAULT 0, expl_ur TEXT NOT NULL DEFAULT '', expl_en TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_ac_questions_quiz ON ac_questions(quiz_id, sort);
CREATE TABLE IF NOT EXISTS ac_attempts(id INTEGER PRIMARY KEY AUTOINCREMENT, quiz_id INTEGER NOT NULL REFERENCES ac_quizzes(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, score INTEGER NOT NULL, total INTEGER NOT NULL, pct INTEGER NOT NULL, passed INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ac_attempts ON ac_attempts(quiz_id, account_id);
CREATE TABLE IF NOT EXISTS ac_assignments(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', body_ur TEXT NOT NULL DEFAULT '', body_en TEXT NOT NULL DEFAULT '', due_day TEXT NOT NULL DEFAULT '', max_grade INTEGER NOT NULL DEFAULT 100, sort INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', by TEXT);
CREATE INDEX IF NOT EXISTS ix_ac_assign_course ON ac_assignments(course_id, sort);
CREATE TABLE IF NOT EXISTS ac_submissions(assignment_id INTEGER NOT NULL REFERENCES ac_assignments(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, text TEXT NOT NULL DEFAULT '', submitted_at INTEGER NOT NULL, grade INTEGER, feedback TEXT NOT NULL DEFAULT '', graded_by TEXT, graded_at INTEGER, PRIMARY KEY(assignment_id, account_id));
CREATE TABLE IF NOT EXISTS ac_certs(id INTEGER PRIMARY KEY AUTOINCREMENT, serial TEXT UNIQUE NOT NULL, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE RESTRICT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, name TEXT NOT NULL, course_ur TEXT NOT NULL DEFAULT '', course_en TEXT NOT NULL DEFAULT '', issued_at INTEGER NOT NULL, issued_by TEXT NOT NULL, revoked_at INTEGER, revoked_by TEXT, revoked_reason TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS ux_ac_certs_one ON ac_certs(course_id, account_id);
CREATE INDEX IF NOT EXISTS ix_ac_certs_acc ON ac_certs(account_id);
CREATE TABLE IF NOT EXISTS ac_live(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE RESTRICT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0, title_ur TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', recording_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', remind_sent INTEGER NOT NULL DEFAULT 0, by TEXT);
CREATE INDEX IF NOT EXISTS ix_ac_live_course ON ac_live(course_id, day);
CREATE TABLE IF NOT EXISTS ac_attend(live_id INTEGER NOT NULL REFERENCES ac_live(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(live_id, account_id));
CREATE TABLE IF NOT EXISTS ac_fee(course_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL DEFAULT 0, note_ur TEXT NOT NULL DEFAULT '', note_en TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS ac_pay(id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES ac_courses(id) ON DELETE RESTRICT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, ref TEXT NOT NULL, paid_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','received','rejected')), receipt TEXT UNIQUE, created_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT, reason TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_ac_pay_course ON ac_pay(course_id, status);
CREATE INDEX IF NOT EXISTS ix_ac_pay_acc ON ac_pay(account_id);
CREATE TABLE IF NOT EXISTS pay_req(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, plan_id TEXT NOT NULL DEFAULT '', plan_name TEXT NOT NULL DEFAULT '', days INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT '', amount TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT '', txn_id TEXT NOT NULL DEFAULT '', paid_on TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','cancelled')), reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, reviewed_at INTEGER, reviewed_by TEXT, premium_from INTEGER, premium_until INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_txn ON pay_req(lower(method), lower(txn_id)) WHERE txn_id<>'' AND status IN('pending','approved');
CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_one_pending ON pay_req(account_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS ix_pay_acc ON pay_req(account_id, status);
CREATE TABLE IF NOT EXISTS pay_proof(pay_id INTEGER PRIMARY KEY REFERENCES pay_req(id) ON DELETE CASCADE, mime TEXT NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS email_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, to_mask TEXT, purpose TEXT, ok INTEGER NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS ix_sessions_admin ON sessions(admin_id); CREATE INDEX IF NOT EXISTS ix_sessions_exp ON sessions(expires);
CREATE INDEX IF NOT EXISTS ix_accsess_acc ON account_sessions(account_id); CREATE INDEX IF NOT EXISTS ix_memdev_member ON member_devices(member_id);
CREATE INDEX IF NOT EXISTS ix_acc_login ON accounts(last_login); CREATE INDEX IF NOT EXISTS ix_acc_created ON accounts(created_at); CREATE INDEX IF NOT EXISTS ix_acc_member ON accounts(member_id);
CREATE TABLE IF NOT EXISTS draft_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT, section TEXT NOT NULL, json TEXT NOT NULL, by TEXT, saved_at INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_rev_sec ON draft_revisions(section, id);
CREATE TABLE IF NOT EXISTS trash(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT, label TEXT, json TEXT NOT NULL, by TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_trash_at ON trash(at);
CREATE INDEX IF NOT EXISTS ix_email_at ON email_log(at); CREATE INDEX IF NOT EXISTS ix_audit_at ON audit(at); CREATE INDEX IF NOT EXISTS ix_drafts_upd ON drafts(updated_at);`);

  db.exec(require('./kdparent_sql')); // Kids Parent Facility tables (additive; CREATE IF NOT EXISTS)
  { // member profile table: columns come from the approved field list; additive only (CREATE IF NOT EXISTS + ADD COLUMN), never touches existing tables or rows
    const PC = require('./profile').COLS; db.exec(`CREATE TABLE IF NOT EXISTS acct_profiles(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, ${PC.map((c) => c + " TEXT NOT NULL DEFAULT ''").join(', ')}, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`);
    const have = new Set(db.prepare('PRAGMA table_info(acct_profiles)').all().map((r) => r.name)); for (const c of PC) if (!have.has(c)) db.exec(`ALTER TABLE acct_profiles ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`); db.exec('CREATE INDEX IF NOT EXISTS ix_prof_place ON acct_profiles(country, city)'); }
  { const cc = db.prepare('PRAGMA table_info(ac_courses)').all(); if (cc.length && !cc.some((c) => c.name === 'owner')) db.exec('ALTER TABLE ac_courses ADD COLUMN owner TEXT'); } // Academy: the teacher who owns a course
  { const cc = db.prepare('PRAGMA table_info(ac_courses)').all(); if (cc.length && !cc.some((c) => c.name === 'category')) db.exec("ALTER TABLE ac_courses ADD COLUMN category TEXT NOT NULL DEFAULT ''"); } // Academy: one of 8 categories (empty = none); a plain added column, no table rebuild, every row kept
  { // roles: older databases only allow owner/publisher/editor; rebuild the admins table once (backup file first), keeping every row and id
    const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='admins'").get() || {}).sql || '';
    if (/'owner'/.test(sql) || (sql && !/'teacher'/.test(sql))) {
      if (file !== ':memory:') { try { fs.copyFileSync(file, file + '.before-roles-' + Date.now() + '.bak'); } catch {} }
      db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;');
      try {
        db.exec(`CREATE TABLE admins_new(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL COLLATE NOCASE, pw_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('super_admin','admin','content_manager','editor','reviewer','support','islamic_reviewer','mufti','notification_manager','donation_manager','read_only','appointment_manager','event_manager','media_manager','teacher')), totp_enc TEXT, totp_ok INTEGER NOT NULL DEFAULT 0, totp_last INTEGER NOT NULL DEFAULT 0,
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
  { const cols = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name); if (!cols.includes('settings')) db.exec("ALTER TABLE accounts ADD COLUMN settings TEXT NOT NULL DEFAULT ''"); if (!cols.includes('settings_at')) db.exec('ALTER TABLE accounts ADD COLUMN settings_at INTEGER NOT NULL DEFAULT 0'); } // display settings of a registered account (theme, colours, font size ...); one small JSON text, restored on a new phone after sign-in
  return db;
}

// ---- Kids shared progress (K11): decode the parent's MKB1 backup code into a short, read-only summary; never returns the raw code ----
const kdDecode = (code) => { try { const m = /^MKB1\.([A-Za-z0-9_-]+)\.([0-9a-f]{1,8})$/.exec(String(code)); if (!m) return null; const o = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); return o && Array.isArray(o.c) ? { o, crc: m[2], p: m[1] } : null; } catch { return null; } };
const kdStrip = (code, removed) => { const d = kdDecode(code); if (!d) return null; const o = { ...d.o, c: d.o.c.filter((c) => c && !removed.includes(c.i)) }; const p = Buffer.from(JSON.stringify(o), 'utf8').toString('base64url'); return 'MKB1.' + p + '.' + require('node:zlib').crc32(p).toString(16).padStart(8, '0'); };
const kdDay = (n) => { const s = String(n); return /^\d{8}$/.test(s) ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6) : ''; };
const kdSum = (code) => { const d = kdDecode(code); if (!d) return []; return d.o.c.filter((c) => c && typeof c === 'object').slice(0, 5).map((c) => { const dd = Array.isArray(c.d) ? c.d : []; const ls = Array.isArray(c.l) ? c.l : []; const days = dd.map((e) => e && e[0]).concat(ls).filter((x) => Number.isInteger(x)); const q = Array.isArray(c.q) ? c.q : [0, 0, 0]; return { id: String(c.i || '').slice(0, 40), nickname: String(c.n || '').slice(0, 20), avatar: String(c.a || '').slice(0, 8), deeds: dd.reduce((a, e) => a + (Array.isArray(e && e[1]) ? e[1].length : 0), 0), active_days: dd.length, last_active: days.length ? kdDay(Math.max(...days)) : '', quizzes: q[0] | 0, quiz_best: q[1] | 0, lessons_done: Array.isArray(c.m) ? c.m.length : 0, daily_lessons: ls.length, recent_scores: (Array.isArray(c.h) ? c.h : []).slice(-5).map((e) => ({ date: e && Number.isFinite(e[0]) ? new Date(e[0] * 1000).toISOString().slice(0, 10) : '', pct: e && e[1] | 0 })) }; }); };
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
      } else if (t.kind === 'academy.course') {
        const c0 = { ...o.course }; if (q('SELECT 1 FROM ac_courses WHERE id=?').get(c0.id)) delete c0.id; ins('ac_courses', c0); const nid = c0.id || Number(q('SELECT max(id) AS m FROM ac_courses').get().m);
        for (const l of o.lessons || []) { const l0 = { ...l, course_id: nid }; if (q('SELECT 1 FROM ac_lessons WHERE id=?').get(l0.id)) delete l0.id; ins('ac_lessons', l0); }
      } else if (t.kind === 'academy.live') {
        if (!q('SELECT 1 FROM ac_courses WHERE id=?').get(o.course_id)) throw new C.VErr('The course of this session is gone (restore the course first)'); const l0 = { ...o }; if (q('SELECT 1 FROM ac_live WHERE id=?').get(l0.id)) delete l0.id; ins('ac_live', l0);
      } else if (t.kind === 'academy.quiz') {
        if (!q('SELECT 1 FROM ac_courses WHERE id=?').get(o.quiz.course_id)) throw new C.VErr('The course of this quiz is gone (restore the course first)'); const z = { ...o.quiz }; if (q('SELECT 1 FROM ac_quizzes WHERE id=?').get(z.id)) delete z.id; ins('ac_quizzes', z); const nz = z.id || Number(q('SELECT max(id) AS m FROM ac_quizzes').get().m);
        for (const k of o.questions || []) { const k0 = { ...k, quiz_id: nz, opts_ur: JSON.stringify(k.opts_ur), opts_en: JSON.stringify(k.opts_en) }; delete k0.id; ins('ac_questions', k0); }
      } else if (t.kind === 'academy.assignment') {
        if (!q('SELECT 1 FROM ac_courses WHERE id=?').get(o.course_id)) throw new C.VErr('The course of this assignment is gone (restore the course first)'); const a0 = { ...o }; if (q('SELECT 1 FROM ac_assignments WHERE id=?').get(a0.id)) delete a0.id; ins('ac_assignments', a0);
      } else if (t.kind === 'academy.lesson') {
        if (!q('SELECT 1 FROM ac_courses WHERE id=?').get(o.course_id)) throw new C.VErr('The course of this lesson is gone (restore the course first)'); const l0 = { ...o, status: o.status === 'published' ? 'approved' : o.status }; if (q('SELECT 1 FROM ac_lessons WHERE id=?').get(l0.id)) delete l0.id; ins('ac_lessons', l0);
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
    // ---------- My Islamic Dashboard sync: one encrypted blob per account (the admin panel has no route that reads it) ----------
    udGet(accId) { const r = q('SELECT rev,updated_at,blob FROM user_data WHERE account_id=?').get(accId); if (!r) return null; let data = null; try { data = JSON.parse(K.dec(r.blob, keyHex)); } catch {} return { rev: r.rev, updated_at: r.updated_at, data }; },
    udPut(accId, baseRev, data) { return tx(() => { const r = q('SELECT rev FROM user_data WHERE account_id=?').get(accId); const cur = r ? r.rev : 0; if (Number(baseRev) !== cur) return { conflict: true, rev: cur }; const nr = cur + 1, blob = K.enc(JSON.stringify(data), keyHex); if (r) q('UPDATE user_data SET rev=?,updated_at=?,blob=? WHERE account_id=?').run(nr, Date.now(), blob, accId); else q('INSERT INTO user_data(account_id,rev,updated_at,blob) VALUES(?,?,?,?)').run(accId, nr, Date.now(), blob); return { conflict: false, rev: nr }; }); },
    udDelete(accId) { return q('DELETE FROM user_data WHERE account_id=?').run(accId).changes > 0; },
    kdGet(accId) { const r = q('SELECT rev,updated_at,blob FROM kd_sync WHERE account_id=?').get(accId); if (!r) return null; let code = null; try { code = K.dec(r.blob, keyHex); } catch {} return { rev: r.rev, updated_at: r.updated_at, code }; },
    kdPut(accId, baseRev, code) { return tx(() => { const r = q('SELECT rev FROM kd_sync WHERE account_id=?').get(accId); const cur = r ? r.rev : 0; if (Number(baseRev) !== cur) return { conflict: true, rev: cur }; const nr = cur + 1, blob = K.enc(String(code), keyHex); if (r) q('UPDATE kd_sync SET rev=?,updated_at=?,blob=? WHERE account_id=?').run(nr, Date.now(), blob, accId); else q('INSERT INTO kd_sync(account_id,rev,updated_at,blob) VALUES(?,?,?,?)').run(accId, nr, Date.now(), blob); return { conflict: false, rev: nr }; }); },
    kdDelete(accId) { return q('DELETE FROM kd_sync WHERE account_id=?').run(accId).changes > 0; },
    kdCount() { return q('SELECT COUNT(*) AS n FROM kd_sync').get().n; },
    kdMeta(accId) { const r = q('SELECT share,blocked,removed,blocked_by FROM kd_meta WHERE account_id=?').get(accId); let removed = []; try { removed = JSON.parse(r ? r.removed : '[]'); } catch {} return { share: !!(r && r.share && !r.blocked), blocked: !!(r && r.blocked), removed: Array.isArray(removed) ? removed : [], blocked_by: r ? r.blocked_by : '' }; },
    kdSetShare(accId, on) { const m = this.kdMeta(accId); const v = on && !m.blocked ? 1 : 0; q('INSERT INTO kd_meta(account_id,share,updated_at) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET share=?,updated_at=?').run(accId, v, Date.now(), v, Date.now()); return !!v; },
    kdSetBlocked(accId, blocked, by) { q('INSERT INTO kd_meta(account_id,share,blocked,updated_at,blocked_by) VALUES(?,0,?,?,?) ON CONFLICT(account_id) DO UPDATE SET blocked=?,share=CASE WHEN ?=1 THEN 0 ELSE share END,updated_at=?,blocked_by=?').run(accId, blocked ? 1 : 0, Date.now(), by || '', blocked ? 1 : 0, blocked ? 1 : 0, Date.now(), by || ''); },
    kdRemoveChild(accId, childId) { const m = this.kdMeta(accId); const rem = [...new Set([...m.removed, String(childId)])].slice(-50); q('INSERT INTO kd_meta(account_id,removed,updated_at) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET removed=?,updated_at=?').run(accId, JSON.stringify(rem), Date.now(), JSON.stringify(rem), Date.now()); const g = this.kdGet(accId); if (g && g.code) { const code = kdStrip(g.code, rem); if (code && code !== g.code) q('UPDATE kd_sync SET rev=rev+1,updated_at=?,blob=? WHERE account_id=?').run(Date.now(), K.enc(code, keyHex), accId); } return rem; },
    kdShared() { return q('SELECT m.account_id AS id, a.name AS name, a.email AS email, s.updated_at AS synced, m.blocked AS blocked FROM kd_meta m JOIN accounts a ON a.id=m.account_id LEFT JOIN kd_sync s ON s.account_id=m.account_id WHERE m.share=1 OR m.blocked=1 ORDER BY s.updated_at DESC').all(); },
    kp: null, // Parent Facility (src/kdparent.js), attached below
    kdSummary(accId) { const g = this.kdGet(accId); if (!g || !g.code) return []; const m = this.kdMeta(accId); return kdSum(g.code).filter((c) => !m.removed.includes(c.id)); },
    // ---------- broadcasts (to every active app account), live-start notices and daily reminders ----------
    accIds(aud) { return q(aud === 'premium' ? "SELECT id FROM accounts WHERE status='active' AND member_id IS NOT NULL" : "SELECT id FROM accounts WHERE status='active'").all().map((x) => x.id); },
    bcSeen(key) { return !!q('SELECT 1 x FROM bcast WHERE dedupe=?').get(key); },
    bcAdd(o) { return Number(q('INSERT INTO bcast(created_at,kind,by,msg_ur,msg_en,audience,recipients,dedupe) VALUES(?,?,?,?,?,?,?,?)').run(Date.now(), o.kind, o.by, o.ur, o.en, o.audience, o.n, o.dedupe || null).lastInsertRowid); },
    bcList() { return q('SELECT id,created_at,kind,by,msg_ur,msg_en,audience,recipients FROM bcast ORDER BY id DESC LIMIT 100').all(); },
    remAll() { return q('SELECT * FROM reminders ORDER BY at_time, id').all(); },
    remGet(id) { return q('SELECT * FROM reminders WHERE id=?').get(id); },
    remAdd(o, by) { return Number(q('INSERT INTO reminders(created_at,at_time,msg_ur,msg_en,audience,enabled,by) VALUES(?,?,?,?,?,?,?)').run(Date.now(), o.at_time, o.ur, o.en, o.audience, o.enabled ? 1 : 0, by).lastInsertRowid); },
    remUpdate(id, o) { return q('UPDATE reminders SET at_time=?,msg_ur=?,msg_en=?,audience=?,enabled=? WHERE id=?').run(o.at_time, o.ur, o.en, o.audience, o.enabled ? 1 : 0, id).changes > 0; },
    remDelete(id) { return q('DELETE FROM reminders WHERE id=?').run(id).changes > 0; },
    remMark(id, day) { q('UPDATE reminders SET last_day=? WHERE id=?').run(day, id); },
    pushCount() { return q('SELECT count(*) c FROM push_tokens').get().c; },
    evRegistrants(id) { return q('SELECT account_id, seats FROM event_rsvp WHERE event_id=?').all(id); },
    // ---------- Live & Media: staff (permission "media") publish links; everybody can read the published ones ----------
    lvAdd(o, by) { const t = Date.now(); return Number(q('INSERT INTO live_items(created_at,updated_at,kind,title_ur,title_en,note_ur,note_en,url,day,start_time,end_time,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(t, t, o.kind, o.title_ur, o.title_en, o.note_ur, o.note_en, o.url, o.day, o.start_time, o.end_time, o.status, by).lastInsertRowid); },
    lvUpdate(id, o, by) { return q('UPDATE live_items SET updated_at=?,kind=?,title_ur=?,title_en=?,note_ur=?,note_en=?,url=?,day=?,start_time=?,end_time=?,status=?,by=? WHERE id=?').run(Date.now(), o.kind, o.title_ur, o.title_en, o.note_ur, o.note_en, o.url, o.day, o.start_time, o.end_time, o.status, by, id).changes > 0; },
    lvGet(id) { return q('SELECT * FROM live_items WHERE id=?').get(id) || null; },
    lvDelete(id) { return q('DELETE FROM live_items WHERE id=?').run(id).changes > 0; },
    lvAll() { return q('SELECT * FROM live_items ORDER BY CASE status WHEN \'draft\' THEN 0 WHEN \'published\' THEN 1 ELSE 2 END, day DESC, start_time DESC, id DESC LIMIT 300').all(); },
    lvPublic() { return q("SELECT id,kind,title_ur,title_en,note_ur,note_en,url,day,start_time,end_time,status FROM live_items WHERE status IN ('published','ended') ORDER BY day DESC, start_time DESC, id DESC LIMIT 150").all(); },
    // ---------- Online Academy (Phase 1): courses, lessons with a review workflow, enrolment, progress ----------
    acCourseAll() { return q('SELECT c.*, (SELECT count(*) FROM ac_lessons l WHERE l.course_id=c.id) AS lessons, (SELECT count(*) FROM ac_lessons l WHERE l.course_id=c.id AND l.status=\'published\') AS lessons_pub, (SELECT count(*) FROM ac_enroll e WHERE e.course_id=c.id) AS students FROM ac_courses c ORDER BY c.sort, c.id').all(); },
    acCoursePublic() { return q("SELECT c.id,c.title_ur,c.title_en,c.desc_ur,c.desc_en,c.level,c.teacher,c.category,(SELECT count(*) FROM ac_lessons l WHERE l.course_id=c.id AND l.status='published') AS lessons FROM ac_courses c WHERE c.status='published' ORDER BY c.sort, c.id").all(); },
    acCourseGet(id) { return q('SELECT * FROM ac_courses WHERE id=?').get(id) || null; },
    acCourseAdd(o, by, owner) { const t = Date.now(); return Number(q('INSERT INTO ac_courses(created_at,updated_at,title_ur,title_en,desc_ur,desc_en,level,teacher,sort,status,by,owner,category) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(t, t, o.title_ur, o.title_en, o.desc_ur, o.desc_en, o.level, o.teacher, o.sort, o.status, by, owner || null, o.category || '').lastInsertRowid); },
    acCourseUpdate(id, o, by, owner) { return q('UPDATE ac_courses SET updated_at=?,title_ur=?,title_en=?,desc_ur=?,desc_en=?,level=?,teacher=?,sort=?,status=?,by=?,owner=COALESCE(?,owner),category=? WHERE id=?').run(Date.now(), o.title_ur, o.title_en, o.desc_ur, o.desc_en, o.level, o.teacher, o.sort, o.status, by, owner === undefined ? null : owner, o.category || '', id).changes > 0; },
    acCourseStudents(id) { return q('SELECT count(*) AS n FROM ac_enroll WHERE course_id=?').get(id).n; },
    acCourseDelete(id) { return q('DELETE FROM ac_courses WHERE id=?').run(id).changes > 0; },
    acLessons(courseId) { return q('SELECT * FROM ac_lessons WHERE course_id=? ORDER BY sort, id').all(courseId); },
    acLessonsPublic(courseId) { return q("SELECT id,title_ur,title_en,body_ur,body_en,source,video_url,sort FROM ac_lessons WHERE course_id=? AND status='published' ORDER BY sort, id").all(courseId); },
    acLessonGet(id) { return q('SELECT * FROM ac_lessons WHERE id=?').get(id) || null; },
    acLessonAdd(cid, o, by) { const t = Date.now(); return Number(q("INSERT INTO ac_lessons(course_id,created_at,updated_at,title_ur,title_en,body_ur,body_en,source,video_url,sort,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,'draft',?)").run(cid, t, t, o.title_ur, o.title_en, o.body_ur, o.body_en, o.source, o.video_url, o.sort, by).lastInsertRowid); },
    // a change of the text sends the lesson back to Draft: approved wording is never silently altered
    acLessonUpdate(id, o, by) { const old = q('SELECT * FROM ac_lessons WHERE id=?').get(id); const changed = ['title_ur', 'title_en', 'body_ur', 'body_en', 'source', 'video_url'].some((k) => old[k] !== o[k]); q('UPDATE ac_lessons SET updated_at=?,title_ur=?,title_en=?,body_ur=?,body_en=?,source=?,video_url=?,sort=?,by=?,status=CASE WHEN ? THEN \'draft\' ELSE status END, review_note=CASE WHEN ? THEN \'\' ELSE review_note END WHERE id=?').run(Date.now(), o.title_ur, o.title_en, o.body_ur, o.body_en, o.source, o.video_url, o.sort, by, changed ? 1 : 0, changed ? 1 : 0, id); return { reset: changed && old.status !== 'draft' }; },
    acLessonStatus(id, status, by, note) { return q('UPDATE ac_lessons SET status=?, review_by=?, review_at=?, review_note=?, updated_at=? WHERE id=?').run(status, by || null, Date.now(), String(note || '').slice(0, 500), Date.now(), id).changes > 0; },
    acLessonDelete(id) { return q('DELETE FROM ac_lessons WHERE id=?').run(id).changes > 0; },
    acLessonDone(lessonId) { return q('SELECT count(*) AS n FROM ac_progress WHERE lesson_id=?').get(lessonId).n; },
    acEnroll(cid, acc) { q('INSERT OR IGNORE INTO ac_enroll(course_id,account_id,created_at) VALUES(?,?,?)').run(cid, acc, Date.now()); },
    acUnenroll(cid, acc) { return q('DELETE FROM ac_enroll WHERE course_id=? AND account_id=?').run(cid, acc).changes > 0; },
    acEnrolled(cid, acc) { return !!q('SELECT 1 FROM ac_enroll WHERE course_id=? AND account_id=?').get(cid, acc); },
    acMine(acc) { return q("SELECT e.course_id, e.created_at, (SELECT count(*) FROM ac_lessons l WHERE l.course_id=e.course_id AND l.status='published') AS lessons, (SELECT count(*) FROM ac_progress p JOIN ac_lessons l ON l.id=p.lesson_id WHERE p.account_id=e.account_id AND l.course_id=e.course_id AND l.status='published') AS done FROM ac_enroll e JOIN ac_courses c ON c.id=e.course_id AND c.status='published' WHERE e.account_id=? ORDER BY e.created_at DESC").all(acc); },
    acDoneIds(acc, cid) { return q('SELECT p.lesson_id FROM ac_progress p JOIN ac_lessons l ON l.id=p.lesson_id WHERE p.account_id=? AND l.course_id=?').all(acc, cid).map((r) => r.lesson_id); },
    acMarkDone(acc, lid) { q('INSERT OR IGNORE INTO ac_progress(account_id,lesson_id,done_at) VALUES(?,?,?)').run(acc, lid, Date.now()); },
    acStudents(cid) { return q('SELECT a.id, a.name, a.phone, e.created_at, (SELECT count(*) FROM ac_progress p JOIN ac_lessons l ON l.id=p.lesson_id WHERE p.account_id=a.id AND l.course_id=e.course_id) AS done FROM ac_enroll e JOIN accounts a ON a.id=e.account_id WHERE e.course_id=? ORDER BY e.created_at').all(cid); },
    // ---------- Academy: quizzes (multiple choice, same review workflow as lessons) and assignments (written, graded by the teacher) ----------
    acQuizzes(cid) { return q('SELECT z.*, (SELECT count(*) FROM ac_questions k WHERE k.quiz_id=z.id) AS n, (SELECT count(*) FROM ac_attempts a WHERE a.quiz_id=z.id) AS attempts FROM ac_quizzes z WHERE z.course_id=? ORDER BY z.sort, z.id').all(cid); },
    acQuizGet(id) { return q('SELECT * FROM ac_quizzes WHERE id=?').get(id) || null; },
    acQuestions(qid) { return q('SELECT * FROM ac_questions WHERE quiz_id=? ORDER BY sort, id').all(qid).map((k) => ({ ...k, opts_ur: JSON.parse(k.opts_ur), opts_en: JSON.parse(k.opts_en) })); },
    acQuizAdd(cid, o, by) { return tx(() => { const t = Date.now(); const id = Number(q("INSERT INTO ac_quizzes(course_id,created_at,updated_at,title_ur,title_en,pass_pct,sort,status,by) VALUES(?,?,?,?,?,?,?,'draft',?)").run(cid, t, t, o.title_ur, o.title_en, o.pass_pct, o.sort, by).lastInsertRowid); S.acQSet(id, o.questions); return id; }); },
    acQSet(id, qs) { qs.forEach((k, i) => q('INSERT INTO ac_questions(quiz_id,sort,q_ur,q_en,opts_ur,opts_en,correct,expl_ur,expl_en) VALUES(?,?,?,?,?,?,?,?,?)').run(id, i + 1, k.q_ur, k.q_en, JSON.stringify(k.opts_ur), JSON.stringify(k.opts_en), k.correct, k.expl_ur, k.expl_en)); },
    // any change of the wording sends the quiz back to Draft (a scholar approved those exact questions)
    acQuizUpdate(id, o, by) { return tx(() => { const old = q('SELECT * FROM ac_quizzes WHERE id=?').get(id); const oldQ = JSON.stringify(S.acQuestions(id).map((k) => [k.q_ur, k.q_en, k.opts_ur, k.opts_en, k.correct, k.expl_ur, k.expl_en])); const newQ = JSON.stringify(o.questions.map((k) => [k.q_ur, k.q_en, k.opts_ur, k.opts_en, k.correct, k.expl_ur, k.expl_en])); const changed = oldQ !== newQ || old.title_ur !== o.title_ur || old.title_en !== o.title_en || old.pass_pct !== o.pass_pct;
      if (oldQ !== newQ) { q('DELETE FROM ac_questions WHERE quiz_id=?').run(id); S.acQSet(id, o.questions); }
      q("UPDATE ac_quizzes SET updated_at=?,title_ur=?,title_en=?,pass_pct=?,sort=?,by=?,status=CASE WHEN ? THEN 'draft' ELSE status END, review_note=CASE WHEN ? THEN '' ELSE review_note END WHERE id=?").run(Date.now(), o.title_ur, o.title_en, o.pass_pct, o.sort, by, changed ? 1 : 0, changed ? 1 : 0, id); return { reset: changed && old.status !== 'draft', attemptsAffected: changed ? q('SELECT count(*) n FROM ac_attempts WHERE quiz_id=?').get(id).n : 0 }; }); },
    acQuizStatus(id, status, by, note) { return q('UPDATE ac_quizzes SET status=?, review_by=?, review_at=?, review_note=?, updated_at=? WHERE id=?').run(status, by || null, Date.now(), String(note || '').slice(0, 500), Date.now(), id).changes > 0; },
    acQuizDelete(id) { return q('DELETE FROM ac_quizzes WHERE id=?').run(id).changes > 0; },
    acQuizPublic(cid, acc) { return q("SELECT z.id,z.title_ur,z.title_en,z.pass_pct,(SELECT count(*) FROM ac_questions k WHERE k.quiz_id=z.id) AS n,(SELECT max(pct) FROM ac_attempts a WHERE a.quiz_id=z.id AND a.account_id=?) AS best,(SELECT max(passed) FROM ac_attempts a WHERE a.quiz_id=z.id AND a.account_id=?) AS passed FROM ac_quizzes z WHERE z.course_id=? AND z.status='published' ORDER BY z.sort,z.id").all(acc, acc, cid); },
    acAttemptAdd(qid, acc, score, total, pct, passed) { return Number(q('INSERT INTO ac_attempts(quiz_id,account_id,created_at,score,total,pct,passed) VALUES(?,?,?,?,?,?,?)').run(qid, acc, Date.now(), score, total, pct, passed ? 1 : 0).lastInsertRowid); },
    acAttempts(qid, acc) { return q('SELECT created_at,score,total,pct,passed FROM ac_attempts WHERE quiz_id=? AND account_id=? ORDER BY id DESC LIMIT 20').all(qid, acc); },
    acQuizResults(cid) { return q("SELECT z.id AS quiz_id, a.id AS account_id, a.name, max(t.pct) AS best, count(t.id) AS tries, max(t.passed) AS passed FROM ac_quizzes z JOIN ac_attempts t ON t.quiz_id=z.id JOIN accounts a ON a.id=t.account_id WHERE z.course_id=? GROUP BY z.id, a.id ORDER BY z.id, a.name").all(cid); },
    acAssignments(cid) { return q('SELECT s.*, (SELECT count(*) FROM ac_submissions m WHERE m.assignment_id=s.id) AS submitted, (SELECT count(*) FROM ac_submissions m WHERE m.assignment_id=s.id AND m.grade IS NULL) AS to_grade FROM ac_assignments s WHERE s.course_id=? ORDER BY s.sort, s.id').all(cid); },
    acAssignGet(id) { return q('SELECT * FROM ac_assignments WHERE id=?').get(id) || null; },
    acAssignAdd(cid, o, by) { const t = Date.now(); return Number(q("INSERT INTO ac_assignments(course_id,created_at,updated_at,title_ur,title_en,body_ur,body_en,due_day,max_grade,sort,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,'draft',?)").run(cid, t, t, o.title_ur, o.title_en, o.body_ur, o.body_en, o.due_day, o.max_grade, o.sort, by).lastInsertRowid); },
    acAssignUpdate(id, o, by) { return q('UPDATE ac_assignments SET updated_at=?,title_ur=?,title_en=?,body_ur=?,body_en=?,due_day=?,max_grade=?,sort=?,by=? WHERE id=?').run(Date.now(), o.title_ur, o.title_en, o.body_ur, o.body_en, o.due_day, o.max_grade, o.sort, by, id).changes > 0; },
    acAssignStatus(id, status) { return q('UPDATE ac_assignments SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), id).changes > 0; },
    acAssignDelete(id) { return q('DELETE FROM ac_assignments WHERE id=?').run(id).changes > 0; },
    acAssignPublic(cid, acc) { return q("SELECT s.id,s.title_ur,s.title_en,s.body_ur,s.body_en,s.due_day,s.max_grade,m.text AS my_text,m.submitted_at AS my_at,m.grade AS my_grade,m.feedback AS my_feedback FROM ac_assignments s LEFT JOIN ac_submissions m ON m.assignment_id=s.id AND m.account_id=? WHERE s.course_id=? AND s.status='published' ORDER BY s.sort,s.id").all(acc, cid); },
    acSubmit(aid, acc, text) { q('INSERT INTO ac_submissions(assignment_id,account_id,text,submitted_at) VALUES(?,?,?,?) ON CONFLICT(assignment_id,account_id) DO UPDATE SET text=excluded.text, submitted_at=excluded.submitted_at').run(aid, acc, text, Date.now()); },
    acSubGet(aid, acc) { return q('SELECT * FROM ac_submissions WHERE assignment_id=? AND account_id=?').get(aid, acc) || null; },
    acSubs(aid) { return q('SELECT m.account_id, a.name, a.phone, m.text, m.submitted_at, m.grade, m.feedback, m.graded_by FROM ac_submissions m JOIN accounts a ON a.id=m.account_id WHERE m.assignment_id=? ORDER BY m.submitted_at').all(aid); },
    acGrade(aid, acc, grade, feedback, by) { return q('UPDATE ac_submissions SET grade=?, feedback=?, graded_by=?, graded_at=? WHERE assignment_id=? AND account_id=?').run(grade, feedback, by, Date.now(), aid, acc).changes > 0; },
    // ---------- Academy: certificates (issued by Admin only; eligibility is computed here from the real records; never deleted, only revoked) ----------
    acProgress(cid, acc) { const L = q("SELECT id FROM ac_lessons WHERE course_id=? AND status='published'").all(cid).map((r) => r.id), Z = q("SELECT id FROM ac_quizzes WHERE course_id=? AND status='published'").all(cid).map((r) => r.id), A = q("SELECT id FROM ac_assignments WHERE course_id=? AND status='published'").all(cid).map((r) => r.id);
      const has = (sql, ids) => ids.length ? q(sql.replace('#', ids.map(() => '?').join(','))).get(acc, ...ids).n : 0;
      const dl = has('SELECT count(DISTINCT lesson_id) n FROM ac_progress WHERE account_id=? AND lesson_id IN (#)', L), pz = has('SELECT count(DISTINCT quiz_id) n FROM ac_attempts WHERE account_id=? AND passed=1 AND quiz_id IN (#)', Z), ga = has('SELECT count(*) n FROM ac_submissions WHERE account_id=? AND grade IS NOT NULL AND assignment_id IN (#)', A);
      const total = L.length + Z.length + A.length; return { lessons: [dl, L.length], quizzes: [pz, Z.length], assignments: [ga, A.length], eligible: total > 0 && dl === L.length && pz === Z.length && ga === A.length }; },
    acCertEligible(cid) { return q('SELECT a.id, a.name, a.phone FROM ac_enroll e JOIN accounts a ON a.id=e.account_id WHERE e.course_id=? ORDER BY a.name').all(cid).map((a) => ({ ...a, progress: S.acProgress(cid, a.id), cert: q('SELECT id,serial,issued_at,revoked_at FROM ac_certs WHERE course_id=? AND account_id=?').get(cid, a.id) || null })); },
    acCertIssue(cid, acc, by, serial) { const c = q('SELECT * FROM ac_courses WHERE id=?').get(cid), a = q('SELECT name FROM accounts WHERE id=?').get(acc); return Number(q('INSERT INTO ac_certs(serial,course_id,account_id,name,course_ur,course_en,issued_at,issued_by) VALUES(?,?,?,?,?,?,?,?)').run(serial, cid, acc, a.name, c.title_ur, c.title_en, Date.now(), by).lastInsertRowid); },
    acCertGet(id) { return q('SELECT * FROM ac_certs WHERE id=?').get(id) || null; },
    acCertBySerial(sn) { return q('SELECT serial,name,course_ur,course_en,issued_at,revoked_at FROM ac_certs WHERE serial=?').get(String(sn)) || null; },
    acCertMine(cid, acc) { return q('SELECT serial,name,course_ur,course_en,issued_at,revoked_at FROM ac_certs WHERE course_id=? AND account_id=?').get(cid, acc) || null; },
    acCertRevoke(id, by, reason) { return q('UPDATE ac_certs SET revoked_at=?, revoked_by=?, revoked_reason=? WHERE id=? AND revoked_at IS NULL').run(Date.now(), by, reason, id).changes > 0; },
    acCertCount(cid) { return q('SELECT count(*) n FROM ac_certs WHERE course_id=?').get(cid).n; },
    // ---------- Academy: live classes (scheduled sessions with a meeting link; the link is only given to enrolled students inside the time window; "Join" records who opened it) ----------
    acLiveAll(cid) { return q('SELECT l.*, (SELECT count(*) FROM ac_attend a WHERE a.live_id=l.id) AS joined FROM ac_live l WHERE l.course_id=? ORDER BY l.day DESC, l.start_time DESC').all(cid); },
    acLiveGet(id) { return q('SELECT * FROM ac_live WHERE id=?').get(id) || null; },
    acLiveAdd(cid, o, by) { const t = Date.now(); return Number(q('INSERT INTO ac_live(course_id,created_at,updated_at,title_ur,title_en,note,day,start_time,end_time,link,recording_url,status,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(cid, t, t, o.title_ur, o.title_en, o.note, o.day, o.start_time, o.end_time, o.link, o.recording_url, o.status, by).lastInsertRowid); },
    acLiveUpdate(id, o, by, resetRemind) { return q('UPDATE ac_live SET updated_at=?,title_ur=?,title_en=?,note=?,day=?,start_time=?,end_time=?,link=?,recording_url=?,status=?,by=?,remind_sent=CASE WHEN ? THEN 0 ELSE remind_sent END WHERE id=?').run(Date.now(), o.title_ur, o.title_en, o.note, o.day, o.start_time, o.end_time, o.link, o.recording_url, o.status, by, resetRemind ? 1 : 0, id).changes > 0; },
    acLiveDelete(id) { return q('DELETE FROM ac_live WHERE id=?').run(id).changes > 0; },
    acFeeGet(cid) { return q('SELECT * FROM ac_fee WHERE course_id=?').get(cid) || { course_id: cid, amount: 0, note_ur: '', note_en: '', updated_at: 0, updated_by: '' }; },
    acFeeSet(cid, o, by) { q('INSERT INTO ac_fee(course_id,amount,note_ur,note_en,updated_at,updated_by) VALUES(?,?,?,?,?,?) ON CONFLICT(course_id) DO UPDATE SET amount=excluded.amount,note_ur=excluded.note_ur,note_en=excluded.note_en,updated_at=excluded.updated_at,updated_by=excluded.updated_by').run(cid, o.amount, o.note_ur, o.note_en, Date.now(), by); },
    acPayAdd(cid, acc, o) { const a = q('SELECT name FROM accounts WHERE id=?').get(acc); return Number(q('INSERT INTO ac_pay(course_id,account_id,name,amount,ref,paid_on,created_at) VALUES(?,?,?,?,?,?,?)').run(cid, acc, a ? a.name : '', o.amount, o.ref, o.paid_on, Date.now()).lastInsertRowid); },
    // ---- offline Premium payments: a request is only a record. Premium is granted solely by payApprove (a separate admin action) ----
    // READ-ONLY report: accounts without an active Premium (older accounts made before the payment rule, expired, disabled). Nothing is changed by calling it.
    legacyAccounts(limit) { const rows = q('SELECT id,email,name,phone,created_at,last_login,verified,status FROM accounts ORDER BY id').all(); const out = []; let total = 0;
      for (const a of rows) { if (S.accountPremium(a)) continue; total++; if (out.length < (limit || 500)) { const p = q("SELECT COUNT(*) n FROM pay_req WHERE account_id=? AND status='pending'").get(a.id).n; out.push({ ...a, pending_payment: p > 0 }); } }
      return { total, all: rows.length, accounts: out }; },
    payPending(acc) { return q("SELECT * FROM pay_req WHERE account_id=? AND status='pending'").get(acc) || null; },
    payGet(id) { return q('SELECT r.*, a.email, a.name, a.phone FROM pay_req r LEFT JOIN accounts a ON a.id=r.account_id WHERE r.id=?').get(id) || null; },
    payMine(acc) { return q('SELECT id,plan_name,days,method,amount,currency,txn_id,paid_on,status,reason,created_at,reviewed_at,premium_until FROM pay_req WHERE account_id=? ORDER BY id DESC LIMIT 10').all(acc); },
    payList(f) { f = f || {}; const w = [], a = []; if (f.status && f.status !== 'all') { w.push('r.status=?'); a.push(f.status); } if (f.method) { w.push('r.method=?'); a.push(f.method); } if (f.from) { w.push('r.created_at>=?'); a.push(f.from); } if (f.to) { w.push('r.created_at<=?'); a.push(f.to); }
      if (f.user) { w.push("(a.email LIKE ? OR a.name LIKE ? OR a.phone LIKE ?)"); const l = '%' + String(f.user).replace(/[%_]/g, '') + '%'; a.push(l, l, l); }
      return q('SELECT r.id,r.account_id,r.plan_name,r.days,r.method,r.amount,r.currency,r.txn_id,r.status,r.reason,r.created_at,r.reviewed_at,r.reviewed_by,r.premium_until,(SELECT 1 FROM pay_proof p WHERE p.pay_id=r.id) AS has_proof, a.email,a.name,a.phone FROM pay_req r LEFT JOIN accounts a ON a.id=r.account_id' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + " ORDER BY (r.status='pending') DESC, r.id DESC LIMIT 500").all(...a); },
    payCounts() { const o = { pending: 0, approved: 0, rejected: 0, cancelled: 0 }; for (const r of q('SELECT status, COUNT(*) n FROM pay_req GROUP BY status').all()) o[r.status] = r.n; const t = q("SELECT currency, COUNT(*) n FROM pay_req WHERE status='pending' GROUP BY currency").all(); o.pending_by_currency = t; return o; },
    payProof(id) { return q('SELECT mime,data FROM pay_proof WHERE pay_id=?').get(id) || null; },
    payTxnUsed(method, txn) { return !!q("SELECT 1 FROM pay_req WHERE lower(method)=lower(?) AND lower(txn_id)=lower(?) AND status IN('pending','approved')").get(method, txn); },
    payAdd(acc, o) { return tx(() => { const id = Number(q("INSERT INTO pay_req(account_id,plan_id,plan_name,days,method,amount,currency,txn_id,paid_on,note,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)").run(acc, o.plan_id, o.plan_name, o.days, o.method, o.amount, o.currency, o.txn_id, o.paid_on, o.note, Date.now()).lastInsertRowid); if (o.proof) q('INSERT INTO pay_proof(pay_id,mime,data) VALUES(?,?,?)').run(id, o.proof.mime, o.proof.data); return id; }); },
    payCancel(id, acc) { return q("UPDATE pay_req SET status='cancelled', reviewed_at=? WHERE id=? AND account_id=? AND status='pending'").run(Date.now(), id, acc).changes === 1; },
    payReject(id, by, why) { return q("UPDATE pay_req SET status='rejected', reviewed_by=?, reviewed_at=?, reason=? WHERE id=? AND status='pending'").run(by, Date.now(), why, id).changes === 1; },
    // one transaction: the status flip and the Premium grant succeed or fail together; approving twice changes nothing and throws
    payApprove(id, by) { return tx(() => { const r = S.payGet(id); if (!r || !r.account_id) throw new C.VErr('No such payment, or its account was removed'); const a = S.accountById(r.account_id); if (!a) throw new C.VErr('The account was removed');
      if (!(r.days >= 1)) throw new C.VErr('This payment has no valid plan duration');
      const f = q("UPDATE pay_req SET status='approved', reviewed_by=?, reviewed_at=? WHERE id=? AND status='pending'").run(by, Date.now(), id); if (f.changes !== 1) throw new C.VErr('This payment is not pending (already approved, rejected or cancelled)');
      const m = S.accountMember(a); const from = Math.max(Date.now(), m && m.expires_at && S.memberOk(m) ? m.expires_at : 0); const until = from + r.days * 86400000;
      S.setPremium(a.id, { on: true, until }); q('UPDATE pay_req SET premium_from=?, premium_until=? WHERE id=?').run(from, until, id); return { from, until }; }); },
    acPayGet(id) { return q('SELECT * FROM ac_pay WHERE id=?').get(id) || null; },
    acPayList(cid) { return q('SELECT p.*, a.phone FROM ac_pay p LEFT JOIN accounts a ON a.id=p.account_id WHERE p.course_id=? ORDER BY (p.status=\'pending\') DESC, p.id DESC').all(cid); },
    acPayMine(cid, acc) { return q('SELECT id,amount,ref,paid_on,status,receipt,reason,created_at FROM ac_pay WHERE course_id=? AND account_id=? ORDER BY id DESC').all(cid, acc); },
    acPayRefUsed(cid, ref) { return !!q('SELECT 1 FROM ac_pay WHERE course_id=? AND lower(ref)=lower(?) AND status<>\'rejected\'').get(cid, ref); },
    acPayPendingCount(cid, acc) { return q("SELECT count(*) n FROM ac_pay WHERE course_id=? AND account_id=? AND status='pending'").get(cid, acc).n; },
    acPayDecide(id, status, by, amount, reason) { const r = q("UPDATE ac_pay SET status=?, decided_at=?, decided_by=?, reason=?, amount=COALESCE(?,amount), receipt=? WHERE id=? AND status='pending'").run(status, Date.now(), by, reason || '', amount == null ? null : amount, status === 'received' ? 'MKR-' + String(id).padStart(6, '0') : null, id); return r.changes > 0; },
    acPayCount(cid) { return q('SELECT count(*) n FROM ac_pay WHERE course_id=?').get(cid).n; },
    acPayReceivedTotal(cid, acc) { return q("SELECT COALESCE(sum(amount),0) n FROM ac_pay WHERE course_id=? AND account_id=? AND status='received'").get(cid, acc).n; },
    acFeeDue(cid) { const f = q('SELECT amount FROM ac_fee WHERE course_id=?').get(cid); const fee = f ? f.amount : 0; if (!fee) return []; return q("SELECT a.id, a.name, a.phone, COALESCE((SELECT sum(p.amount) FROM ac_pay p WHERE p.course_id=e.course_id AND p.account_id=a.id AND p.status='received'),0) AS paid, (SELECT count(*) FROM ac_pay p WHERE p.course_id=e.course_id AND p.account_id=a.id AND p.status='pending') AS pending FROM ac_enroll e JOIN accounts a ON a.id=e.account_id WHERE e.course_id=? ORDER BY a.name").all(cid).map((r) => ({ ...r, due: Math.max(0, fee - r.paid) })); },
    acLiveCount(cid) { return q('SELECT count(*) n FROM ac_live WHERE course_id=?').get(cid).n; },
    acLivePublic(cid, acc, fromDay) { return q("SELECT l.id,l.title_ur,l.title_en,l.note,l.day,l.start_time,l.end_time,l.status,(l.link<>'') AS has_link,l.recording_url,(SELECT count(*) FROM ac_attend a WHERE a.live_id=l.id AND a.account_id=?) AS joined FROM ac_live l WHERE l.course_id=? AND l.status IN('published','cancelled') AND l.day>=? ORDER BY l.day, l.start_time").all(acc, cid, fromDay); },
    acLiveEnrolledIds(cid) { return q('SELECT account_id FROM ac_enroll WHERE course_id=?').all(cid).map((r) => r.account_id); },
    acAttendAdd(lid, acc) { q('INSERT OR IGNORE INTO ac_attend(live_id,account_id,at) VALUES(?,?,?)').run(lid, acc, Date.now()); },
    acAttendList(lid) { return q('SELECT a.id AS account_id, a.name, t.at FROM ac_attend t JOIN accounts a ON a.id=t.account_id WHERE t.live_id=? ORDER BY t.at').all(lid); },
    acLiveRemindDue(days) { return q("SELECT l.*, c.status AS course_status FROM ac_live l JOIN ac_courses c ON c.id=l.course_id WHERE l.status='published' AND l.remind_sent=0 AND l.day IN (" + days.map(() => '?').join(',') + ')').all(...days).filter((l) => l.course_status === 'published'); },
    acLiveRemindMark(id) { q('UPDATE ac_live SET remind_sent=1 WHERE id=?').run(id); },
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
    // Member profile (27 approved fields): accounts.name / phone / email + acct_profiles (one row per account) + acct_picture. Age is calculated, never stored.
    profView(id) { const a = S.accountById(id); if (!a) return null; const row = q('SELECT * FROM acct_profiles WHERE account_id=?').get(id); const pic = q('SELECT 1 FROM acct_picture WHERE account_id=?').get(id); return require('./profile').view(a, row, !!pic); },
    profSave(id, cl) { return tx(() => { const t = now(); if (cl.accounts.name !== undefined) q('UPDATE accounts SET name=? WHERE id=?').run(cl.accounts.name, id); if (cl.accounts.phone !== undefined) q('UPDATE accounts SET phone=? WHERE id=?').run(cl.accounts.phone, id);
      const ks = Object.keys(cl.prof); q('INSERT OR IGNORE INTO acct_profiles(account_id,created_at,updated_at) VALUES(?,?,?)').run(id, t, t);
      if (ks.length) q(`UPDATE acct_profiles SET ${ks.map((k) => k + '=?').join(',')}, updated_at=? WHERE account_id=?`).run(...ks.map((k) => cl.prof[k]), t, id); else q('UPDATE acct_profiles SET updated_at=? WHERE account_id=?').run(t, id); return t; }); },
    profErase(id) { return tx(() => q('DELETE FROM acct_profiles WHERE account_id=?').run(id).changes + q('DELETE FROM acct_picture WHERE account_id=?').run(id).changes); },
    picSet(id, mime, data) { q('INSERT INTO acct_picture(account_id,mime,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET mime=excluded.mime,data=excluded.data,updated_at=excluded.updated_at').run(id, mime, data, now()); },
    picGet(id) { return q('SELECT mime,data FROM acct_picture WHERE account_id=?').get(id) || null; },
    picDel(id) { return q('DELETE FROM acct_picture WHERE account_id=?').run(id).changes; },
    // Admin: every account with its profile; filters are exact matches (places: case-insensitive)
    profList(f = {}) { const rows = q('SELECT id FROM accounts ORDER BY id DESC').all(); const out = []; const low = (x) => String(x || '').toLowerCase();
      for (const r of rows) { const v = S.profView(r.id); if (!v) continue; if (f.q && !low([v.full_name, v.email, v.contact, v.whatsapp, v.city, v.country].join(' ')).includes(low(f.q))) continue;
        let ok = true; for (const k of ['country', 'province', 'city']) if (f[k] && low(v[k]) !== low(f[k])) ok = false; for (const k of ['gender', 'marital', 'edu_qual', 'edu_current', 'employment', 'rel_level', 'quran_read', 'tajweed', 'arabic', 'madrasa', 'lang_ur', 'lang_en', 'mother_tongue']) if (f[k] && v[k] !== f[k]) ok = false;
        if (f.skill && !v.skills.includes(f.skill)) ok = false; if (f.min && v.completion < Number(f.min)) ok = false; if (f.min_age && !(v.age != null && v.age >= Number(f.min_age))) ok = false; if (f.max_age && !(v.age != null && v.age <= Number(f.max_age))) ok = false; if (ok) out.push(v), v.id = r.id; } return out; },
    accSettingsGet: (id) => { const r = q('SELECT settings, settings_at FROM accounts WHERE id=?').get(id); if (!r || !r.settings) return { settings: null, updated_at: r ? r.settings_at : 0 }; try { return { settings: JSON.parse(r.settings), updated_at: r.settings_at }; } catch { return { settings: null, updated_at: r.settings_at }; } },
    accSettingsSet: (id, json) => { const at = now(); q('UPDATE accounts SET settings=?, settings_at=? WHERE id=?').run(json, at, id); return at; },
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
    // registration with premium: a code can start an account only if it is a real, unused, unexpired, non-auto code
    codeUsable(code) { const m = q('SELECT * FROM members WHERE code=?').get(String(code || '').trim().toUpperCase()); return !!m && !m.auto && S.memberOk(m) && !m.account_id; },
    dropAccount: (id) => q('DELETE FROM accounts WHERE id=?').run(id).changes,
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
  S.kp = require('./kdparent').attach(S, { q, tx });
  return S;
}
module.exports = { Store };
