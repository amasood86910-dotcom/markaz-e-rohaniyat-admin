'use strict';
// Rishte-e-Azdwaj (Matrimonial) - PHASE 1A: tables, Super-Admin permission layer, packages, add-ons, server-side pricing, orders.
// Owner-approved 29 Dec 2026 (additive tables "rz_*"; per-Admin permission layer; offline payment with Admin approval).
// Rules kept here:
//  - nothing about prices, durations, facilities, limits or eligibility is fixed in code: all of it is Admin data;
//  - the server calculates every total; the client only sends ids;
//  - an add-on already included in the package is never charged;
//  - Matrimonial Admin access is DENIED by default; only a Super Admin can grant, change, revoke or suspend it; every change is logged;
//  - permissions are read from the database on every request, so a revoke or suspend works at once;
//  - no Premium switch here: Premium stays in the existing Premium / Feature control rows (key "rz").
const DAY = 864e5;
// The catalogue of facilities the server understands (what a facility MEANS). Which package has which facility, and the limits, are Admin data.
const FACILITIES = [
  { k: 'profile', core: 1, ur: 'مکمل پروفائل بنانا اور انتظام', en: 'Profile creation and management' },
  { k: 'search_basic', core: 1, lim: 'per day', ur: 'بنیادی رشتہ تلاش', en: 'Basic match search' },
  { k: 'suggestions', core: 1, lim: 'per week', ur: 'موزوں رشتوں کی تجاویز', en: 'Suitable match suggestions' },
  { k: 'interest_send', core: 1, lim: 'per month', ur: 'دلچسپی بھیجنا', en: 'Send interest requests' },
  { k: 'interest_receive', core: 1, ur: 'دلچسپی وصول کرنا', en: 'Receive interest requests' },
  { k: 'shortlist', core: 1, lim: 'max saved', ur: 'پسندیدہ فہرست', en: 'Shortlist' },
  { k: 'privacy_basic', core: 1, ur: 'بنیادی پرائیویسی', en: 'Basic privacy controls' },
  { k: 'supervision', core: 1, ur: 'مرکز کی نگرانی میں سروس', en: 'Service under Markaz supervision' },
  { k: 'messaging', lim: 'messages per day', ur: 'باہمی منظوری کے بعد پیغامات', en: 'Messages after mutual acceptance' },
  { k: 'search_enhanced', lim: 'per day', ur: 'بہتر تلاش', en: 'Enhanced search / preferences' },
  { k: 'visibility_improved', ur: 'بہتر پروفائل نمائش', en: 'Improved profile visibility' },
  { k: 'visibility_priority', ur: 'ترجیحی پروفائل نمائش', en: 'Priority profile visibility' },
  { k: 'priority_interest', lim: 'per month', ur: 'ترجیحی دلچسپی', en: 'Priority interest requests' },
  { k: 'match_comparison', ur: 'رشتوں کا موازنہ', en: 'Match comparison' },
  { k: 'staff_priority', ur: 'عملے سے ترجیحی مدد', en: 'Priority assistance from Markaz staff' },
  { k: 'matchmaking_assist', ur: 'خصوصی رشتہ سازی میں مدد', en: 'Personal matchmaking assistance' },
  { k: 'family_coordination', ur: 'خاندانی رابطہ کاری میں مدد', en: 'Family coordination assistance' },
  { k: 'personal_guidance', ur: 'ذاتی رہنمائی', en: 'Personalised guidance' },
];
const FKEYS = new Set(FACILITIES.map((f) => f.k)), CORE = FACILITIES.filter((f) => f.core).map((f) => f.k);
// The 14 Matrimonial Admin permissions (independent switches).
const PERMS = [
  ['rz.profiles.view', 'View Profiles'], ['rz.profiles.create', 'Create Profiles'], ['rz.profiles.edit', 'Edit Profiles'], ['rz.verify', 'Verify Profiles'],
  ['rz.requests', 'Manage Requests'], ['rz.family', 'Manage Family Coordination'], ['rz.packages', 'Manage Packages'], ['rz.addons', 'Manage Add-ons'],
  ['rz.payments', 'Manage Payments'], ['rz.reports', 'View Reports'], ['rz.privacy', 'Manage Privacy'], ['rz.sensitive', 'View Sensitive Information'],
  ['rz.export', 'Export Data'], ['rz.audit', 'View Audit Logs'],
];
const PKEYS = new Set(PERMS.map((p) => p[0]));

module.exports = function rz({ R, store, HttpErr, readJson, A, slow, accOf, RL, opts, readBody, push }) {
  const db = store.db, C = require('./content');
  const now = () => Date.now();
  db.exec(`
CREATE TABLE IF NOT EXISTS rz_admin_perm(admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, perm TEXT NOT NULL, granted_by TEXT NOT NULL, granted_at INTEGER NOT NULL, PRIMARY KEY(admin_id, perm));
CREATE TABLE IF NOT EXISTS rz_admin_state(admin_id INTEGER PRIMARY KEY REFERENCES admins(id) ON DELETE CASCADE, suspended INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rz_perm_hist(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, admin_id INTEGER NOT NULL, admin_name TEXT NOT NULL, perm TEXT NOT NULL, change TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
CREATE TRIGGER IF NOT EXISTS rz_perm_hist_no_update BEFORE UPDATE ON rz_perm_hist BEGIN SELECT RAISE(ABORT,'permission history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS rz_perm_hist_no_delete BEFORE DELETE ON rz_perm_hist BEGIN SELECT RAISE(ABORT,'permission history is append-only'); END;
CREATE TABLE IF NOT EXISTS rz_package(id INTEGER PRIMARY KEY AUTOINCREMENT, name_ur TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '', desc_ur TEXT NOT NULL DEFAULT '', desc_en TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL CHECK(price>=0), currency TEXT NOT NULL DEFAULT 'PKR', duration_days INTEGER NOT NULL CHECK(duration_days>0), upgrade_rank INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rz_package_facility(package_id INTEGER NOT NULL REFERENCES rz_package(id) ON DELETE CASCADE, fkey TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, lim INTEGER, PRIMARY KEY(package_id, fkey));
CREATE TABLE IF NOT EXISTS rz_addon(id INTEGER PRIMARY KEY AUTOINCREMENT, name_ur TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '', desc_ur TEXT NOT NULL DEFAULT '', desc_en TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL CHECK(price>=0), currency TEXT NOT NULL DEFAULT 'PKR', duration_days INTEGER, qty_limit INTEGER, kind TEXT NOT NULL DEFAULT 'service' CHECK(kind IN('service','extension')), eligible_all INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rz_addon_opt(addon_id INTEGER NOT NULL REFERENCES rz_addon(id) ON DELETE CASCADE, days INTEGER NOT NULL CHECK(days>0), price INTEGER NOT NULL CHECK(price>=0), PRIMARY KEY(addon_id, days));
CREATE TABLE IF NOT EXISTS rz_addon_pkg(addon_id INTEGER NOT NULL REFERENCES rz_addon(id) ON DELETE CASCADE, package_id INTEGER NOT NULL REFERENCES rz_package(id) ON DELETE CASCADE, mode TEXT NOT NULL CHECK(mode IN('eligible','included')), PRIMARY KEY(addon_id, package_id));
CREATE TABLE IF NOT EXISTS rz_order(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL, kind TEXT NOT NULL CHECK(kind IN('new','upgrade','addons')), pkg_id INTEGER REFERENCES rz_package(id), pkg_name TEXT NOT NULL DEFAULT '', pkg_price INTEGER NOT NULL DEFAULT 0, addons_total INTEGER NOT NULL DEFAULT 0, fees INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'PKR', pay_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(pay_status IN('unpaid','reported','received')), pay_method TEXT NOT NULL DEFAULT '', pay_ref TEXT NOT NULL DEFAULT '', pay_note TEXT NOT NULL DEFAULT '', admin_status TEXT NOT NULL DEFAULT 'pending' CHECK(admin_status IN('pending','approved','rejected','cancelled')), admin_by TEXT NOT NULL DEFAULT '', admin_at INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rz_order_item(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES rz_order(id) ON DELETE CASCADE, addon_id INTEGER, name_ur TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'service', days INTEGER, price INTEGER NOT NULL DEFAULT 0, included INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rz_sub(account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, pkg_id INTEGER NOT NULL REFERENCES rz_package(id), start_at INTEGER NOT NULL, expiry_at INTEGER NOT NULL, order_id INTEGER, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rz_sub_addon(id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, addon_id INTEGER NOT NULL REFERENCES rz_addon(id), start_at INTEGER NOT NULL, expiry_at INTEGER, order_id INTEGER);
CREATE INDEX IF NOT EXISTS ix_rz_order_acc ON rz_order(account_id, created_at);
CREATE INDEX IF NOT EXISTS ix_rz_order_st ON rz_order(admin_status, created_at);
CREATE INDEX IF NOT EXISTS ix_rz_sub_exp ON rz_sub(expiry_at);
CREATE INDEX IF NOT EXISTS ix_rz_subadd_acc ON rz_sub_addon(account_id, addon_id);
CREATE INDEX IF NOT EXISTS ix_rz_pkgfac ON rz_package_facility(package_id);
`);
  const q = (s) => db.prepare(s);
  const tx = (fn) => store.tx(fn);
  const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
  const int = (v, lo, hi, what) => { const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v; if (!Number.isSafeInteger(n) || n < lo || n > hi) throw new HttpErr(400, `${what} must be a whole number from ${lo} to ${hi}`); return n; };
  const optInt = (v, lo, hi, what) => (v === null || v === undefined || v === '' ? null : int(v, lo, hi, what));
  const meta = (k) => { const r = q('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : ''; };
  const setMeta = (k, v) => q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v);
  const mask = (e) => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');

  // ---------------------------------------------------------------- Admin authorization (default deny, database read on every request)
  const isSuper = (c) => RL.norm(c.s.role) === 'super_admin';
  const adminCan = (c, perm) => {
    if (isSuper(c)) return true;
    if (meta('rz_suspended') === '1') return false;
    const st = q('SELECT suspended FROM rz_admin_state WHERE admin_id=?').get(c.s.admin_id); if (st && st.suspended) return false;
    return !!q('SELECT 1 FROM rz_admin_perm WHERE admin_id=? AND perm=?').get(c.s.admin_id, perm);
  };
  const need = (c, perm) => { if (!adminCan(c, perm)) { try { store.audit(c.s.username, 'rz.denied', perm, c.ip); } catch {} throw new HttpErr(403, 'Matrimonial permission required'); } };
  const needSuper = (c) => { if (!isSuper(c)) { try { store.audit(c.s.username, 'rz.denied', 'super-admin only', c.ip); } catch {} throw new HttpErr(403, 'Only a Super Admin can do this'); } };
  const myPerms = (c) => (isSuper(c) ? PERMS.map((p) => p[0]) : (meta('rz_suspended') === '1' || (q('SELECT suspended FROM rz_admin_state WHERE admin_id=?').get(c.s.admin_id) || {}).suspended ? [] : q('SELECT perm FROM rz_admin_perm WHERE admin_id=?').all(c.s.admin_id).map((r) => r.perm)));

  R('GET', '/api/rz/me', 'auth', (c) => c.send(200, { super: isSuper(c), perms: myPerms(c), all: PERMS.map(([k, t]) => ({ k, t })), module_suspended: meta('rz_suspended') === '1' }));
  R('GET', '/api/rz/admins', 'owner', (c) => { needSuper(c); const rows = store.listAdmins().map((a) => ({ id: a.id, username: a.username, role: a.role, super: RL.norm(a.role) === 'super_admin', perms: q('SELECT perm FROM rz_admin_perm WHERE admin_id=?').all(a.id).map((r) => r.perm), suspended: !!(q('SELECT suspended FROM rz_admin_state WHERE admin_id=?').get(a.id) || {}).suspended })); c.send(200, { admins: rows, all: PERMS.map(([k, t]) => ({ k, t })), module_suspended: meta('rz_suspended') === '1' }); });
  R('PUT', '/api/rz/admins/:id/perms', 'owner', async (c) => {
    needSuper(c); const b = await readJson(c.req, 4000); const id = Number(c.p.id); const t = store.adminById(id); if (!t) throw new HttpErr(404, 'No such admin');
    if (RL.norm(t.role) === 'super_admin') throw new HttpErr(400, 'A Super Admin already has every permission');
    if (!Array.isArray(b.perms) || b.perms.some((p) => !PKEYS.has(p))) throw new HttpErr(400, 'Unknown permission'); const want = new Set(b.perms); const susp = b.suspended === true ? 1 : 0;
    const reason = clean(b.reason, 200); if (reason.length < 3) throw new HttpErr(400, 'A reason is required (recorded in the permission history)');
    const have = new Set(q('SELECT perm FROM rz_admin_perm WHERE admin_id=?').all(id).map((r) => r.perm)); const st0 = !!(q('SELECT suspended FROM rz_admin_state WHERE admin_id=?').get(id) || {}).suspended; const t0 = now(); let n = 0;
    tx(() => {
      for (const p of want) if (!have.has(p)) { q('INSERT INTO rz_admin_perm(admin_id,perm,granted_by,granted_at) VALUES(?,?,?,?)').run(id, p, c.s.username, t0); q('INSERT INTO rz_perm_hist(at,actor,admin_id,admin_name,perm,change,reason) VALUES(?,?,?,?,?,?,?)').run(t0, c.s.username, id, t.username, p, 'granted', reason); n++; }
      for (const p of have) if (!want.has(p)) { q('DELETE FROM rz_admin_perm WHERE admin_id=? AND perm=?').run(id, p); q('INSERT INTO rz_perm_hist(at,actor,admin_id,admin_name,perm,change,reason) VALUES(?,?,?,?,?,?,?)').run(t0, c.s.username, id, t.username, p, 'revoked', reason); n++; }
      if (!!susp !== st0) { q('INSERT INTO rz_admin_state(admin_id,suspended,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(admin_id) DO UPDATE SET suspended=excluded.suspended, updated_by=excluded.updated_by, updated_at=excluded.updated_at').run(id, susp, c.s.username, t0); q('INSERT INTO rz_perm_hist(at,actor,admin_id,admin_name,perm,change,reason) VALUES(?,?,?,?,?,?,?)').run(t0, c.s.username, id, t.username, '(all Matrimonial)', susp ? 'suspended' : 'resumed', reason); n++; }
    });
    store.audit(c.s.username, 'rz.perm.change', `${t.username}: ${n} change(s)`, c.ip); c.send(200, { ok: true, changes: n });
  });
  R('PUT', '/api/rz/module', 'owner', async (c) => { needSuper(c); const b = await readJson(c.req, 600); const on = b.suspended === true; const reason = clean(b.reason, 200); if (reason.length < 3) throw new HttpErr(400, 'A reason is required'); setMeta('rz_suspended', on ? '1' : '0'); q('INSERT INTO rz_perm_hist(at,actor,admin_id,admin_name,perm,change,reason) VALUES(?,?,?,?,?,?,?)').run(now(), c.s.username, 0, '(all Admins)', '(module)', on ? 'suspended' : 'resumed', reason); store.audit(c.s.username, 'rz.module.' + (on ? 'suspend' : 'resume'), '', c.ip); c.send(200, { ok: true, suspended: on }); });
  R('GET', '/api/rz/perm-hist', 'auth', (c) => { if (!isSuper(c)) need(c, 'rz.audit'); const lim = Math.min(Number(c.url.searchParams.get('limit')) || 100, 500); c.send(200, { rows: q('SELECT * FROM rz_perm_hist ORDER BY id DESC LIMIT ?').all(lim) }); });

  // ---------------------------------------------------------------- Packages
  const facOf = (pid) => q('SELECT fkey,enabled,lim FROM rz_package_facility WHERE package_id=?').all(pid).map((f) => ({ k: f.fkey, on: !!f.enabled, lim: f.lim }));
  const pkgOut = (p) => ({ id: p.id, name_ur: p.name_ur, name_en: p.name_en, desc_ur: p.desc_ur, desc_en: p.desc_en, price: p.price, currency: p.currency, duration_days: p.duration_days, upgrade_rank: p.upgrade_rank, sort: p.sort, active: !!p.active, facilities: facOf(p.id) });
  const pkgIn = (b) => {
    const o = { name_ur: clean(b.name_ur, 80), name_en: clean(b.name_en, 80), desc_ur: clean(b.desc_ur, 600), desc_en: clean(b.desc_en, 600), price: int(b.price, 0, 100000000, 'Price'), currency: clean(b.currency || 'PKR', 8) || 'PKR', duration_days: int(b.duration_days, 1, 3650, 'Duration (days)'), upgrade_rank: int(b.upgrade_rank === undefined ? 0 : b.upgrade_rank, 0, 1000, 'Upgrade rank'), sort: int(b.sort === undefined ? 0 : b.sort, 0, 100000, 'Display order'), active: b.active === false ? 0 : 1 };
    if (!o.name_ur && !o.name_en) throw new HttpErr(400, 'Package name is required');
    const seen = new Set(), fac = [];
    for (const f of (Array.isArray(b.facilities) ? b.facilities : [])) { if (!f || !FKEYS.has(f.k) || seen.has(f.k)) throw new HttpErr(400, 'Unknown or repeated facility'); seen.add(f.k); fac.push({ k: f.k, on: CORE.includes(f.k) ? 1 : (f.on === false ? 0 : 1), lim: optInt(f.lim, 0, 100000000, 'Limit') }); }
    for (const k of CORE) if (!seen.has(k)) fac.push({ k, on: 1, lim: null }); // core facilities are in EVERY package and cannot be switched off
    return { o, fac };
  };
  const savePkg = (id, o, fac) => tx(() => {
    const t = now(); if (id) { q('UPDATE rz_package SET name_ur=?,name_en=?,desc_ur=?,desc_en=?,price=?,currency=?,duration_days=?,upgrade_rank=?,sort=?,active=?,updated_at=? WHERE id=?').run(o.name_ur, o.name_en, o.desc_ur, o.desc_en, o.price, o.currency, o.duration_days, o.upgrade_rank, o.sort, o.active, t, id); q('DELETE FROM rz_package_facility WHERE package_id=?').run(id); }
    else id = Number(q('INSERT INTO rz_package(name_ur,name_en,desc_ur,desc_en,price,currency,duration_days,upgrade_rank,sort,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(o.name_ur, o.name_en, o.desc_ur, o.desc_en, o.price, o.currency, o.duration_days, o.upgrade_rank, o.sort, o.active, t, t).lastInsertRowid);
    for (const f of fac) q('INSERT INTO rz_package_facility(package_id,fkey,enabled,lim) VALUES(?,?,?,?)').run(id, f.k, f.on, f.lim); return id;
  });
  R('GET', '/api/rz/catalogue', 'auth', (c) => { if (!adminCan(c, 'rz.packages') && !adminCan(c, 'rz.addons')) need(c, 'rz.packages'); c.send(200, { facilities: FACILITIES, core: CORE }); });
  R('GET', '/api/rz/packages', 'auth', (c) => { need(c, 'rz.packages'); c.send(200, { packages: q('SELECT * FROM rz_package ORDER BY sort,id').all().map(pkgOut), facilities: FACILITIES }); });
  R('POST', '/api/rz/packages', 'auth', async (c) => { need(c, 'rz.packages'); const { o, fac } = pkgIn(await readJson(c.req, 20000)); const id = savePkg(0, o, fac); store.audit(c.s.username, 'rz.package.create', `#${id} ${o.name_en || o.name_ur} price ${o.price}`, c.ip); c.send(200, { ok: true, id }); });
  R('PUT', '/api/rz/packages/:id', 'auth', async (c) => { need(c, 'rz.packages'); const id = Number(c.p.id); const cur = q('SELECT * FROM rz_package WHERE id=?').get(id); if (!cur) throw new HttpErr(404, 'No such package'); const { o, fac } = pkgIn(await readJson(c.req, 20000)); savePkg(id, o, fac); store.audit(c.s.username, 'rz.package.update', `#${id} price ${cur.price}->${o.price} days ${cur.duration_days}->${o.duration_days} active ${cur.active}->${o.active}`, c.ip); c.send(200, { ok: true }); });

  // ---------------------------------------------------------------- Add-ons
  const optsOf = (id) => q('SELECT days,price FROM rz_addon_opt WHERE addon_id=? ORDER BY days').all(id);
  const modesOf = (id) => q('SELECT package_id,mode FROM rz_addon_pkg WHERE addon_id=?').all(id);
  const addonOut = (a) => ({ id: a.id, name_ur: a.name_ur, name_en: a.name_en, desc_ur: a.desc_ur, desc_en: a.desc_en, price: a.price, currency: a.currency, duration_days: a.duration_days, qty_limit: a.qty_limit, kind: a.kind, eligible_all: !!a.eligible_all, sort: a.sort, active: !!a.active, options: optsOf(a.id), packages: modesOf(a.id) });
  const addonIn = (b) => {
    const o = { name_ur: clean(b.name_ur, 80), name_en: clean(b.name_en, 80), desc_ur: clean(b.desc_ur, 600), desc_en: clean(b.desc_en, 600), price: int(b.price, 0, 100000000, 'Price'), currency: clean(b.currency || 'PKR', 8) || 'PKR', duration_days: optInt(b.duration_days, 1, 3650, 'Duration (days)'), qty_limit: optInt(b.qty_limit, 1, 1000, 'Quantity limit'), kind: b.kind === 'extension' ? 'extension' : 'service', eligible_all: b.eligible_all === false ? 0 : 1, sort: int(b.sort === undefined ? 0 : b.sort, 0, 100000, 'Display order'), active: b.active === false ? 0 : 1 };
    if (!o.name_ur && !o.name_en) throw new HttpErr(400, 'Add-on name is required');
    const od = new Set(), opts = []; for (const x of (Array.isArray(b.options) ? b.options : [])) { const d = int(x && x.days, 1, 3650, 'Option days'); if (od.has(d)) throw new HttpErr(400, 'Repeated duration option'); od.add(d); opts.push({ days: d, price: int(x.price, 0, 100000000, 'Option price') }); }
    if (o.kind === 'extension' && !opts.length) throw new HttpErr(400, 'A Package Extension needs at least one duration option (days)');
    const pm = new Map(); for (const x of (Array.isArray(b.packages) ? b.packages : [])) { const pid = Number(x && x.package_id); if (!Number.isInteger(pid) || !q('SELECT 1 FROM rz_package WHERE id=?').get(pid)) throw new HttpErr(400, 'Unknown package in eligibility'); if (!['eligible', 'included'].includes(x.mode)) throw new HttpErr(400, 'Bad eligibility mode'); pm.set(pid, x.mode); }
    if (o.kind === 'extension' && [...pm.values()].includes('included')) throw new HttpErr(400, 'A Package Extension cannot be "included" in a package');
    return { o, opts, pm };
  };
  const saveAddon = (id, o, opts, pm) => tx(() => {
    const t = now(); if (id) { q('UPDATE rz_addon SET name_ur=?,name_en=?,desc_ur=?,desc_en=?,price=?,currency=?,duration_days=?,qty_limit=?,kind=?,eligible_all=?,sort=?,active=?,updated_at=? WHERE id=?').run(o.name_ur, o.name_en, o.desc_ur, o.desc_en, o.price, o.currency, o.duration_days, o.qty_limit, o.kind, o.eligible_all, o.sort, o.active, t, id); q('DELETE FROM rz_addon_opt WHERE addon_id=?').run(id); q('DELETE FROM rz_addon_pkg WHERE addon_id=?').run(id); }
    else id = Number(q('INSERT INTO rz_addon(name_ur,name_en,desc_ur,desc_en,price,currency,duration_days,qty_limit,kind,eligible_all,sort,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(o.name_ur, o.name_en, o.desc_ur, o.desc_en, o.price, o.currency, o.duration_days, o.qty_limit, o.kind, o.eligible_all, o.sort, o.active, t, t).lastInsertRowid);
    for (const x of opts) q('INSERT INTO rz_addon_opt(addon_id,days,price) VALUES(?,?,?)').run(id, x.days, x.price); for (const [pid, m] of pm) q('INSERT INTO rz_addon_pkg(addon_id,package_id,mode) VALUES(?,?,?)').run(id, pid, m); return id;
  });
  R('GET', '/api/rz/addons', 'auth', (c) => { need(c, 'rz.addons'); c.send(200, { addons: q('SELECT * FROM rz_addon ORDER BY sort,id').all().map(addonOut), packages: q('SELECT id,name_ur,name_en FROM rz_package ORDER BY sort,id').all() }); });
  R('POST', '/api/rz/addons', 'auth', async (c) => { need(c, 'rz.addons'); const { o, opts, pm } = addonIn(await readJson(c.req, 20000)); const id = saveAddon(0, o, opts, pm); store.audit(c.s.username, 'rz.addon.create', `#${id} ${o.name_en || o.name_ur} price ${o.price}`, c.ip); c.send(200, { ok: true, id }); });
  R('PUT', '/api/rz/addons/:id', 'auth', async (c) => { need(c, 'rz.addons'); const id = Number(c.p.id); const cur = q('SELECT * FROM rz_addon WHERE id=?').get(id); if (!cur) throw new HttpErr(404, 'No such add-on'); const { o, opts, pm } = addonIn(await readJson(c.req, 20000)); saveAddon(id, o, opts, pm); store.audit(c.s.username, 'rz.addon.update', `#${id} price ${cur.price}->${o.price} active ${cur.active}->${o.active}`, c.ip); c.send(200, { ok: true }); });

  // ---------------------------------------------------------------- Server-side pricing (the client sends only ids)
  const subOf = (accId) => { const s = q('SELECT s.*,p.upgrade_rank,p.name_ur,p.name_en FROM rz_sub s JOIN rz_package p ON p.id=s.pkg_id WHERE s.account_id=?').get(accId); return s ? { ...s, active: s.expiry_at > now() } : null; };
  const addonState = (a, pkgId) => { // for ONE package: 'included' (free), 'eligible' (can be bought) or null (not offered)
    const r = pkgId ? q('SELECT mode FROM rz_addon_pkg WHERE addon_id=? AND package_id=?').get(a.id, pkgId) : null;
    if (r && r.mode === 'included') return 'included'; if (r && r.mode === 'eligible') return 'eligible'; return a.eligible_all ? 'eligible' : null;
  };
  const quote = (accId, body) => {
    const kind = ['new', 'upgrade', 'addons'].includes(body.kind) ? body.kind : null; if (!kind) throw new HttpErr(400, 'Bad order kind');
    const sub = subOf(accId), live = sub && sub.active; let pkg = null;
    if (kind === 'new') { if (live) throw new HttpErr(409, 'You already have an active package. Use upgrade or add-ons / آپ کا پیکج پہلے سے فعال ہے'); pkg = q('SELECT * FROM rz_package WHERE id=?').get(Number(body.pkg_id)); if (!pkg || !pkg.active) throw new HttpErr(400, 'This package is not available / یہ پیکج دستیاب نہیں'); }
    else if (kind === 'upgrade') { if (!live) throw new HttpErr(409, 'You have no active package to upgrade'); pkg = q('SELECT * FROM rz_package WHERE id=?').get(Number(body.pkg_id)); if (!pkg || !pkg.active) throw new HttpErr(400, 'This package is not available / یہ پیکج دستیاب نہیں'); if (!(pkg.upgrade_rank > sub.upgrade_rank)) throw new HttpErr(400, 'This is not an upgrade of your current package'); }
    else { if (!live) throw new HttpErr(409, 'You need an active package first / پہلے پیکج درکار ہے'); pkg = q('SELECT * FROM rz_package WHERE id=?').get(sub.pkg_id); }
    const items = [], seen = new Set(); let addons = 0;
    for (const x of (Array.isArray(body.addons) ? body.addons : []).slice(0, 20)) {
      const id = Number(x && x.id); if (!Number.isInteger(id) || seen.has(id)) throw new HttpErr(400, 'Bad or repeated add-on'); seen.add(id);
      const a = q('SELECT * FROM rz_addon WHERE id=?').get(id); if (!a || !a.active) throw new HttpErr(400, 'This add-on is not available / یہ اضافی خدمت دستیاب نہیں');
      const st = addonState(a, pkg.id); if (!st) throw new HttpErr(400, 'This add-on is not available for this package / یہ خدمت اس پیکج کے لیے دستیاب نہیں');
      if (st === 'included') { if (kind === 'addons') throw new HttpErr(400, 'Already included in your package - no charge / آپ کے پیکج میں شامل ہے'); items.push({ addon_id: a.id, name_ur: a.name_ur, name_en: a.name_en, kind: a.kind, days: null, price: 0, included: 1 }); continue; }
      if (a.kind === 'extension' && kind !== 'addons') throw new HttpErr(400, 'Package extension is a separate operation / توسیع الگ عمل ہے');
      const ops = optsOf(a.id); let days = a.duration_days, price = a.price;
      if (ops.length) { const d = Number(x.days); const o = ops.find((y) => y.days === d); if (!o) throw new HttpErr(400, 'Choose a duration for this add-on'); days = o.days; price = o.price; }
      if (a.qty_limit) { const n = q('SELECT count(*) n FROM rz_sub_addon WHERE account_id=? AND addon_id=? AND (expiry_at IS NULL OR expiry_at>?)').get(accId, a.id, now()).n; if (n >= a.qty_limit) throw new HttpErr(409, 'You already have the maximum of this add-on / اس خدمت کی حد پوری ہے'); }
      items.push({ addon_id: a.id, name_ur: a.name_ur, name_en: a.name_en, kind: a.kind, days, price, included: 0 }); addons += price;
    }
    if (kind === 'addons' && !items.length) throw new HttpErr(400, 'Choose at least one add-on');
    const pkgPrice = kind === 'addons' ? 0 : pkg.price, fees = 0, total = pkgPrice + addons + fees;
    return { kind, pkg_id: pkg.id, pkg_name: kind === 'addons' ? '' : (pkg.name_en || pkg.name_ur), pkg_price: pkgPrice, addons_total: addons, fees, total, currency: pkg.currency, items };
  };

  // ---------------------------------------------------------------- Orders: Admin side (offline payment is checked and approved by an authorised Admin)
  const orderOut = (o, withAcc) => { const r = { id: o.id, kind: o.kind, pkg_id: o.pkg_id, pkg_name: o.pkg_name, pkg_price: o.pkg_price, addons_total: o.addons_total, fees: o.fees, total: o.total, currency: o.currency, pay_status: o.pay_status, pay_method: o.pay_method, pay_ref: o.pay_ref, pay_note: o.pay_note, admin_status: o.admin_status, admin_by: o.admin_by, admin_at: o.admin_at, reason: o.reason, created_at: o.created_at, items: q('SELECT addon_id,name_ur,name_en,kind,days,price,included FROM rz_order_item WHERE order_id=? ORDER BY id').all(o.id) }; if (withAcc) { const a = o.account_id ? store.accountById(o.account_id) : null; r.account = a ? { id: a.id, name: a.name, email: mask(a.email) } : null; } return r; };
  R('GET', '/api/rz/orders', 'auth', (c) => { need(c, 'rz.payments'); const st = c.url.searchParams.get('status'); const lim = Math.min(Number(c.url.searchParams.get('limit')) || 100, 300); const rows = (['pending', 'approved', 'rejected', 'cancelled'].includes(st) ? q('SELECT * FROM rz_order WHERE admin_status=? ORDER BY id DESC LIMIT ?').all(st, lim) : q('SELECT * FROM rz_order ORDER BY id DESC LIMIT ?').all(lim)); c.send(200, { orders: rows.map((o) => orderOut(o, true)) }); });
  R('POST', '/api/rz/orders/:id/approve', 'auth', async (c) => {
    need(c, 'rz.payments'); const id = Number(c.p.id); const b = await readJson(c.req, 600);
    const out = tx(() => {
      const o = q('SELECT * FROM rz_order WHERE id=?').get(id); if (!o) throw new HttpErr(404, 'No such order'); if (o.admin_status !== 'pending') throw new HttpErr(409, 'This order is already decided'); if (!o.account_id) throw new HttpErr(409, 'The account of this order no longer exists');
      if (o.pay_status !== 'reported' && b.payment_received !== true) throw new HttpErr(409, 'The user has not reported a payment. Tick "payment received" only if you have checked it yourself');
      const t = now(), items = q('SELECT * FROM rz_order_item WHERE order_id=?').all(id);
      if (o.kind === 'new' || o.kind === 'upgrade') { const p = q('SELECT * FROM rz_package WHERE id=?').get(o.pkg_id); q('INSERT INTO rz_sub(account_id,pkg_id,start_at,expiry_at,order_id,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET pkg_id=excluded.pkg_id,start_at=excluded.start_at,expiry_at=excluded.expiry_at,order_id=excluded.order_id,updated_at=excluded.updated_at').run(o.account_id, p.id, t, t + p.duration_days * DAY, id, t); }
      for (const it of items) { if (it.included) continue; if (it.kind === 'extension') { const s = q('SELECT expiry_at FROM rz_sub WHERE account_id=?').get(o.account_id); if (!s) throw new HttpErr(409, 'No package to extend'); q('UPDATE rz_sub SET expiry_at=?,updated_at=? WHERE account_id=?').run(Math.max(s.expiry_at, t) + it.days * DAY, t, o.account_id); } else q('INSERT INTO rz_sub_addon(account_id,addon_id,start_at,expiry_at,order_id) VALUES(?,?,?,?,?)').run(o.account_id, it.addon_id, t, it.days ? t + it.days * DAY : null, id); }
      q("UPDATE rz_order SET admin_status='approved',pay_status='received',admin_by=?,admin_at=?,updated_at=? WHERE id=?").run(c.s.username, t, t, id); return o;
    });
    store.audit(c.s.username, 'rz.order.approve', `#${id} total ${out.total} ${out.currency}`, c.ip); c.send(200, { ok: true });
  });
  R('POST', '/api/rz/orders/:id/reject', 'auth', async (c) => { need(c, 'rz.payments'); const id = Number(c.p.id); const b = await readJson(c.req, 600); const reason = clean(b.reason, 200); if (reason.length < 3) throw new HttpErr(400, 'A reason is required'); const o = q('SELECT * FROM rz_order WHERE id=?').get(id); if (!o) throw new HttpErr(404, 'No such order'); if (o.admin_status !== 'pending') throw new HttpErr(409, 'This order is already decided'); q("UPDATE rz_order SET admin_status='rejected',admin_by=?,admin_at=?,reason=?,updated_at=? WHERE id=?").run(c.s.username, now(), reason, now(), id); store.audit(c.s.username, 'rz.order.reject', `#${id}`, c.ip); c.send(200, { ok: true }); });
  R('GET', '/api/rz/subs', 'auth', (c) => { need(c, 'rz.reports'); const lim = Math.min(Number(c.url.searchParams.get('limit')) || 200, 500); const t = now(); c.send(200, { subs: q('SELECT s.account_id,s.pkg_id,s.start_at,s.expiry_at,p.name_ur,p.name_en FROM rz_sub s JOIN rz_package p ON p.id=s.pkg_id ORDER BY s.expiry_at LIMIT ?').all(lim).map((s) => ({ ...s, days_left: Math.max(0, Math.ceil((s.expiry_at - t) / DAY)), active: s.expiry_at > t })), counts: { active: q('SELECT count(*) n FROM rz_sub WHERE expiry_at>?').get(t).n, expiring7: q('SELECT count(*) n FROM rz_sub WHERE expiry_at>? AND expiry_at<?').get(t, t + 7 * DAY).n, pending_orders: q("SELECT count(*) n FROM rz_order WHERE admin_status='pending'").get().n } }); });

  // ---------------------------------------------------------------- App side (signed-in member). Respects the EXISTING Premium / Feature-control settings for the feature key "rz".
  const pubCfg = () => { const p = store.published(); if (!p) return {}; try { return JSON.parse(p.output_json) || {}; } catch { return {}; } };
  const gate = (c, lite) => {
    const a = accOf(c); if (!a) throw new HttpErr(401, 'Sign in again / دوبارہ لاگ ان کریں'); if (a.status !== 'active') throw new HttpErr(403, 'This account cannot use this service / یہ اکاؤنٹ یہ سروس استعمال نہیں کر سکتا');
    if (meta('rz_suspended') === '1') throw new HttpErr(503, 'This service is paused for now / یہ سروس فی الحال بند ہے');
    const j = pubCfg(), fc = (j.feature_ctl || {}).rz; if (fc && fc.on === false) throw new HttpErr(403, fc.msg_en || fc.msg_ur || 'This feature is switched off / یہ سہولت بند ہے');
    const dflt = ((C.PAGES.find((p) => p[0] === 'rz') || [0, 0, 0, 1])[3]) === 1, pr = j.protect || {}, prem = pr.prem_rz === undefined ? dflt : pr.prem_rz === true;
    if (prem && !lite && !store.accountPremium(a)) throw new HttpErr(403, 'Premium membership is required / پریمیم ممبرشپ درکار ہے');
    return a;
  };
  const mySub = (a) => { const s = subOf(a.id); const t = now(); return { sub: s ? { pkg_id: s.pkg_id, name_ur: s.name_ur, name_en: s.name_en, start_at: s.start_at, expiry_at: s.expiry_at, days_left: Math.max(0, Math.ceil((s.expiry_at - t) / DAY)), active: s.active, facilities: s.active ? facOf(s.pkg_id) : [] } : null, addons: q('SELECT sa.addon_id,sa.start_at,sa.expiry_at,a.name_ur,a.name_en FROM rz_sub_addon sa JOIN rz_addon a ON a.id=sa.addon_id WHERE sa.account_id=? AND (sa.expiry_at IS NULL OR sa.expiry_at>?)').all(a.id, t) }; };
  R('GET', '/api/app/rz/packages', null, (c) => { const a = gate(c); slow(c, 'RZP' + a.id, 120, 600000); const s = subOf(a.id), pk = q('SELECT * FROM rz_package WHERE active=1 ORDER BY sort,id').all(); const ad = q('SELECT * FROM rz_addon WHERE active=1 ORDER BY sort,id').all(); const out = { facilities: FACILITIES, packages: pk.map(pkgOut), mine: mySub(a), addons: ad.map((x) => ({ ...addonOut(x), packages: undefined, state: pk.map((p) => ({ package_id: p.id, state: addonState(x, p.id) })) })) }; A(c, 200, out); });
  R('GET', '/api/app/rz/sub', null, (c) => { const a = gate(c); A(c, 200, mySub(a)); });
  R('POST', '/api/app/rz/quote', null, async (c) => { const a = gate(c); slow(c, 'RZQ' + a.id, 120, 600000); const b = await readJson(c.req, 3000); const r = quote(a.id, b); A(c, 200, { quote: r }); });
  R('POST', '/api/app/rz/orders', null, async (c) => {
    const a = gate(c); slow(c, 'RZO' + a.id, 20, 3600000); const b = await readJson(c.req, 3000);
    const id = tx(() => { const r = quote(a.id, b); if (q("SELECT count(*) n FROM rz_order WHERE account_id=? AND admin_status='pending'").get(a.id).n >= 3) throw new HttpErr(409, 'You already have 3 requests waiting for approval / آپ کی 3 درخواستیں زیرِ جائزہ ہیں'); const t = now();
      const oid = Number(q('INSERT INTO rz_order(account_id,kind,pkg_id,pkg_name,pkg_price,addons_total,fees,total,currency,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(a.id, r.kind, r.pkg_id, r.pkg_name, r.pkg_price, r.addons_total, r.fees, r.total, r.currency, t, t).lastInsertRowid);
      for (const it of r.items) q('INSERT INTO rz_order_item(order_id,addon_id,name_ur,name_en,kind,days,price,included) VALUES(?,?,?,?,?,?,?,?)').run(oid, it.addon_id, it.name_ur, it.name_en, it.kind, it.days, it.price, it.included); return oid; });
    store.audit('app', 'rz.order.create', `#${id}`, c.ip); A(c, 200, { ok: true, order: orderOut(q('SELECT * FROM rz_order WHERE id=?').get(id)) });
  });
  R('GET', '/api/app/rz/orders', null, (c) => { const a = gate(c); A(c, 200, { orders: q('SELECT * FROM rz_order WHERE account_id=? ORDER BY id DESC LIMIT 50').all(a.id).map((o) => orderOut(o)) }); });
  const own = (c, a) => { const o = q('SELECT * FROM rz_order WHERE id=? AND account_id=?').get(Number(c.p.id), a.id); if (!o) throw new HttpErr(404, 'No such order'); return o; }; // ownership is checked in the query itself
  R('POST', '/api/app/rz/orders/:id/pay', null, async (c) => { const a = gate(c); slow(c, 'RZY' + a.id, 30, 3600000); const o = own(c, a); const b = await readJson(c.req, 2000); if (o.admin_status !== 'pending') throw new HttpErr(409, 'This order is already decided'); const ref = clean(b.reference, 80), method = clean(b.method, 40); if (ref.length < 3) throw new HttpErr(400, 'Payment reference is required / ادائیگی کا حوالہ درکار ہے'); q("UPDATE rz_order SET pay_status='reported',pay_method=?,pay_ref=?,pay_note=?,updated_at=? WHERE id=?").run(method, ref, clean(b.note, 300), now(), o.id); store.audit('app', 'rz.order.paid-report', `#${o.id}`, c.ip); A(c, 200, { ok: true }); });
  R('POST', '/api/app/rz/orders/:id/cancel', null, (c) => { const a = gate(c); const o = own(c, a); if (o.admin_status !== 'pending') throw new HttpErr(409, 'This order is already decided'); q("UPDATE rz_order SET admin_status='cancelled',updated_at=? WHERE id=?").run(now(), o.id); store.audit('app', 'rz.order.cancel', `#${o.id}`, c.ip); A(c, 200, { ok: true }); });
  require('./rz_profile')({ R, store, HttpErr, readJson, A, slow, db, q, tx, clean, int, meta, setMeta, gate, need, adminCan, isSuper, mask, opts: opts || {}, readBody, push });
  return { FACILITIES, PERMS, quote };
};
module.exports.FACILITIES = FACILITIES; module.exports.PERMS = PERMS;
