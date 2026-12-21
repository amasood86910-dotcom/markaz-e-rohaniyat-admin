'use strict';
// Admin extensions (phase 3-6): analytics for the dashboard, unified content list (search / filter / export / duplicates / visibility),
// security centre (login history, suspicious activity, sessions, IP allow-list), daily automatic database copy, safety copy before restore.
// Nothing here changes existing routes; every route asks the same role system as the rest of the panel.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');

const DAY = 864e5;
const ON_SECS = ['chehal_hadees', 'audio_duas', 'ibadat', 'faq', 'daily_messages', 'arabic_audio', 'calendar_events', 'hajj_steps', 'hajj_duas', 'hajj_places', 'hajj_faq', 'hajj_checklist', 'nasab_people', 'sl_orders', 'sl_people', 'sl_books', 'sp_pages', 'kd_items', 'kd_quiz', 'kd_deeds']; // list sections whose items have an on/off switch
const LISTS_SKIP = new Set(['verification', 'protect', 'gallery']);

const label = (it) => { for (const k of ['h', 't', 'title', 'title_ur', 'title_en', 'q', 'q_ur', 'q_en', 'n', 'name', 'ur', 'en', 'ar', 'x']) { let v = it[k]; if (v && typeof v === 'object') v = v.ur || v.en; if (typeof v === 'string' && v.trim()) return v.trim().replace(/\s+/g, ' ').slice(0, 120); } return '(no title)'; };
// Arabic / Urdu friendly normalisation for duplicate detection and search: no harakat, one form of alef / yeh / heh, no punctuation, lower case
const norm = (s) => String(s || '').normalize('NFKD').replace(/[ً-ٰٟۖ-ۭـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ةہۃ]/g, 'ہ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
const flat = (v, pre, out) => { if (v === null || v === undefined) return; if (Array.isArray(v)) { out[pre] = v.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' | '); return; } if (typeof v === 'object') { for (const k of Object.keys(v)) flat(v[k], pre ? pre + '.' + k : k, out); return; } out[pre] = String(v); };
const csvCell = (v) => { v = String(v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; /* formula injection guard for Excel */ return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

function ipv4ToInt(ip) { const p = ip.split('.').map(Number); return p.length === 4 && p.every((x) => x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null; }
const clean = (ip) => String(ip || '').replace(/^::ffff:/, '');
function ipMatch(ip, rule) { ip = clean(ip); rule = String(rule).trim(); if (!rule) return false; if (!rule.includes('/')) return clean(rule) === ip; const [b, bits] = rule.split('/'); const n = Number(bits); if (net.isIPv4(clean(b)) && net.isIPv4(ip) && n >= 0 && n <= 32) { const m = n === 0 ? 0 : (~0 << (32 - n)) >>> 0; return ((ipv4ToInt(ip) & m) >>> 0) === ((ipv4ToInt(clean(b)) & m) >>> 0); } return false; }
const validRule = (r) => { r = String(r).trim(); if (!r || r.length > 64) return false; if (!r.includes('/')) return net.isIP(clean(r)) > 0; const [b, bits] = r.split('/'); return net.isIPv4(clean(b)) && /^\d{1,2}$/.test(bits) && Number(bits) <= 32; };

module.exports = function ext({ R, store, C, RL, HttpErr, readJson, opts }) {
  const db = store.db;
  const metaGet = (k, d) => { try { const r = db.prepare('SELECT v FROM meta WHERE k=?').get(k); return r ? JSON.parse(r.v) : d; } catch { return d; } };
  const metaSet = (k, v) => db.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v));
  const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
  const range = (c) => { const to = Number(c.url.searchParams.get('to')) || Date.now(); let from = Number(c.url.searchParams.get('from')) || to - 30 * DAY; if (from > to) from = to - DAY; if (to - from > 366 * DAY) from = to - 366 * DAY; return [from, to]; };
  const isList = (v) => Array.isArray(v) && v.length && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));

  // ---------- IP allow-list (admin panel only; the app and the public content file are never affected) ----------
  const allowList = () => metaGet('ip_allow', []);
  const ipDenied = (ip) => { if (process.env.MARKAZ_IP_ALLOW_OFF === '1') return false; const l = allowList(); return l.length > 0 && !l.some((r) => ipMatch(ip, r)); };

  // ---------- analytics ----------
  R('GET', '/api/analytics', 'editor', (c) => {
    const [from, to] = range(c); const days = {}; for (let t = from; t <= to + DAY; t += DAY) days[dayKey(t)] = { d: dayKey(t), registrations: 0, admin_actions: 0, logins_ok: 0, logins_failed: 0, published: 0 };
    const add = (t, k) => { const d = days[dayKey(t)]; if (d) d[k]++; };
    for (const r of db.prepare('SELECT created_at t FROM accounts WHERE created_at BETWEEN ? AND ?').all(from, to)) add(r.t, 'registrations');
    for (const r of db.prepare('SELECT at t, action a FROM audit WHERE at BETWEEN ? AND ?').all(from, to)) { if (r.a === 'login.ok') add(r.t, 'logins_ok'); else if (r.a === 'login.fail' || r.a === 'login.locked') add(r.t, 'logins_failed'); else { add(r.t, 'admin_actions'); if (r.a === 'publish' || r.a === 'publish.scheduled') add(r.t, 'published'); } }
    const o = C.cleanAll(store.getDraft()); const sections = []; for (const k of Object.keys(o)) if (!LISTS_SKIP.has(k) && isList(o[k])) sections.push({ k, n: o[k].length });
    sections.sort((a, b) => b.n - a.n);
    const acc = { total: db.prepare('SELECT count(*) c FROM accounts').get().c, active: db.prepare('SELECT count(*) c FROM accounts WHERE last_login>?').get(Date.now() - 30 * DAY).c, blocked: db.prepare("SELECT count(*) c FROM accounts WHERE status='blocked'").get().c };
    acc.inactive = Math.max(0, acc.total - acc.active - acc.blocked); const V = { pending: 0, review: 0, verified: 0, rejected: 0, published: 0, legacy: 0 };
    for (const sc of C.VSECS) for (const it of o[sc]) { const r = o.verification.items[sc + ':' + C.vfp(it)]; const vs = r ? r.vs : 'pending'; if (vs === 'pending' && it.verified === true) V.verified++; else V[vs]++; } // an item with the Khanqah tick + source is ready, not pending
    c.send(200, { from, to, days: Object.values(days), sections: sections.slice(0, 15), accounts: acc, verification: V, totals: { items: sections.reduce((a, x) => a + x.n, 0) } });
  });

  // ---------- unified content list ----------
  const listSections = () => { const o = C.cleanAll(store.getDraft()); return Object.keys(o).filter((k) => !LISTS_SKIP.has(k) && isList(o[k])).map((k) => ({ k, n: o[k].length })); };
  R('GET', '/api/cms/sections', 'editor', (c) => c.send(200, { sections: listSections(), on_switch: ON_SECS }));
  const cmsRows = (sec, q, state) => { const o = C.cleanAll(store.getDraft()); const names = sec ? [sec] : Object.keys(o).filter((k) => !LISTS_SKIP.has(k) && isList(o[k])); const rows = []; const nq = norm(q);
    for (const k of names) { if (!o[k] || !Array.isArray(o[k])) continue; o[k].forEach((it, i) => { const hidden = it.on === false; if (state === 'hidden' && !hidden) return; if (state === 'visible' && hidden) return; const title = label(it); if (nq) { const hay = norm(title + ' ' + JSON.stringify(it)); if (!hay.includes(nq)) return; } rows.push({ section: k, i, title, group: typeof it.group === 'string' ? it.group : (it.g || ''), hidden, can_hide: ON_SECS.includes(k) }); }); }
    return rows; };
  R('GET', '/api/cms/list', 'editor', (c) => { const sp = c.url.searchParams, sec = sp.get('section') || '', rows = cmsRows(sec, sp.get('q') || '', sp.get('state') || ''); const page = Math.max(1, Number(sp.get('page')) || 1), per = Math.min(200, Number(sp.get('per')) || 50); c.send(200, { total: rows.length, page, per, rows: rows.slice((page - 1) * per, page * per) }); });
  R('GET', '/api/cms/duplicates', 'editor', (c) => { const sec = c.url.searchParams.get('section') || '', o = C.cleanAll(store.getDraft()); const names = sec ? [sec] : listSections().map((x) => x.k); const out = [];
    for (const k of names) { if (!Array.isArray(o[k])) continue; const m = new Map(); o[k].forEach((it, i) => { const t = norm(label(it)); if (!t || t === norm('(no title)')) return; const body = norm(it.ur || it.en || it.x && (it.x.ur || it.x.en || it.x) || it.answer || ''); const key = t + '|' + body.slice(0, 80); if (!m.has(key)) m.set(key, []); m.get(key).push({ i, title: label(it) }); }); for (const [, v] of m) if (v.length > 1) out.push({ section: k, items: v }); }
    c.send(200, { clusters: out.slice(0, 300), total: out.length }); });
  R('GET', '/api/cms/export', 'editor', (c) => { const sec = c.url.searchParams.get('section') || ''; const o = C.cleanAll(store.getDraft()); if (!sec || !isList(o[sec]) || LISTS_SKIP.has(sec)) throw new HttpErr(400, 'Choose a list section');
    const rows = o[sec].map((it) => { const f = {}; flat(it, '', f); return f; }); const cols = []; for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
    const body = '﻿' + [cols.map(csvCell).join(','), ...rows.map((r) => cols.map((k) => csvCell(r[k])).join(','))].join('\r\n') + '\r\n'; store.audit(c.s.username, 'export.csv', sec + ' x' + rows.length, c.ip);
    c.send(200, body, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${sec}-${dayKey(Date.now())}.csv"` }); });
  R('POST', '/api/cms/visibility', 'editor', async (c) => { const b = await readJson(c.req, 50000); const sec = String(b.section || ''); if (!ON_SECS.includes(sec)) throw new HttpErr(400, 'This section has no show/hide switch'); const idx = Array.isArray(b.idx) ? b.idx.map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 500) : []; if (!idx.length || typeof b.on !== 'boolean') throw new HttpErr(400, 'Nothing to change');
    const cur = JSON.parse(JSON.stringify(store.getDraft()[sec] || [])); let n = 0; for (const i of idx) if (cur[i]) { cur[i].on = b.on; n++; } if (!n) throw new HttpErr(400, 'Nothing to change'); store.putSection(sec, cur, c.s.username); store.audit(c.s.username, b.on ? 'cms.show' : 'cms.hide', sec + ' x' + n, c.ip); c.send(200, { changed: n, status: store.status() }); });

  // ---------- security centre ----------
  const autoDir = () => (opts.dataDir ? path.join(opts.dataDir, 'auto-backups') : null);
  const listBackups = () => { const d = autoDir(); if (!d || !fs.existsSync(d)) return []; return fs.readdirSync(d).filter((f) => /\.db$/.test(f)).map((f) => { const st = fs.statSync(path.join(d, f)); return { name: f, bytes: st.size, at: st.mtimeMs }; }).sort((a, b) => b.at - a.at); };
  const dbCopy = (kind) => { const d = autoDir(); if (!d) throw new HttpErr(400, 'This server has no data folder (in-memory test database)'); fs.mkdirSync(d, { recursive: true }); const name = `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`; const f = path.join(d, name); db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); try { fs.chmodSync(f, 0o600); } catch {} return name; };
  const prune = () => { const d = autoDir(); if (!d) return; const mine = listBackups().filter((x) => /^auto-/.test(x.name)); for (const x of mine.slice(7)) { try { fs.unlinkSync(path.join(d, x.name)); } catch {} } }; // only rotates the panel's OWN daily copies (keeps the newest 7)
  const autoTick = () => { try { if (!autoDir()) return; const last = metaGet('auto_backup_at', 0); if (Date.now() - last < DAY) return; dbCopy('auto'); metaSet('auto_backup_at', Date.now()); store.audit('system', 'backup.auto', '', ''); prune(); if (opts.backup && opts.backup.enabled) opts.backup.now().catch(() => {}); } catch (e) { try { store.audit('system', 'backup.auto.failed', String(e.message).slice(0, 150), ''); } catch {} } };
  const t1 = setTimeout(autoTick, 90000), t2 = setInterval(autoTick, 3600000); if (t1.unref) t1.unref(); if (t2.unref) t2.unref();
  // safety copy before a restore (at most one every 10 minutes, so a many-part restore makes one copy, not dozens)
  store.safetyCopy = (why) => { try { if (!autoDir()) return null; const last = metaGet('safety_at', 0); if (Date.now() - last < 600000) return null; const n = dbCopy('before-restore'); metaSet('safety_at', Date.now()); store.audit('system', 'backup.safety', why + ' -> ' + n, ''); const sf = listBackups().filter((x) => /^before-restore-/.test(x.name)); for (const x of sf.slice(5)) { try { fs.unlinkSync(path.join(autoDir(), x.name)); } catch {} } return n; } catch { return null; } };

  const suspicious = () => { const rows = db.prepare("SELECT at,actor,action,ip FROM audit WHERE action IN('login.fail','login.locked') AND at>? ORDER BY at").all(Date.now() - DAY); const by = new Map(); const out = [];
    for (const r of rows) for (const key of ['ip:' + (r.ip || '?'), 'user:' + (r.actor || '?')]) { const a = by.get(key) || []; a.push(r.at); by.set(key, a); }
    for (const [key, a] of by) { let best = 0, j = 0; for (let i = 0; i < a.length; i++) { while (a[i] - a[j] > 15 * 60000) j++; best = Math.max(best, i - j + 1); } if (best >= 5) out.push({ who: key, attempts_15min: best, last: a[a.length - 1] }); }
    return out.sort((x, y) => y.last - x.last); };
  R('GET', '/api/security', 'owner', (c) => { const logins = db.prepare("SELECT at,actor,action,ip FROM audit WHERE action IN('login.ok','login.fail','login.locked') ORDER BY id DESC LIMIT 60").all();
    const sessions = db.prepare('SELECT s.id_hash h, a.username u, a.role r, s.ip ip, s.ua ua, s.created cr, s.last_seen ls FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.expires>? ORDER BY s.last_seen DESC LIMIT 100').all(Date.now()).map((x) => ({ id: x.h.slice(0, 16), username: x.u, role: x.r, ip: x.ip, ua: String(x.ua || '').slice(0, 90), created: x.cr, last_seen: x.ls, mine: x.h === require('./cryptoutil').sha(String(c.token)) }));
    const failed24 = db.prepare("SELECT count(*) c FROM audit WHERE action IN('login.fail','login.locked') AND at>?").get(Date.now() - DAY).c;
    c.send(200, { logins, sessions, failed24, suspicious: suspicious(), ip_allow: allowList(), your_ip: clean(c.ip), ip_override: process.env.MARKAZ_IP_ALLOW_OFF === '1', backups: listBackups(), last_auto: metaGet('auto_backup_at', 0), auto_on: !!autoDir(), audit_chain: store.auditVerify ? store.auditVerify() : null }); });
  R('POST', '/api/security/sessions/:id/revoke', 'owner', (c) => { const id = String(c.p.id); if (!/^[a-f0-9]{16}$/.test(id)) throw new HttpErr(400, 'Bad id'); const mine = require('./cryptoutil').sha(String(c.token)); if (mine.startsWith(id)) throw new HttpErr(400, 'That is your own session: use Sign out'); const r = db.prepare('DELETE FROM sessions WHERE id_hash LIKE ?').run(id + '%'); if (!r.changes) throw new HttpErr(404, 'Session not found'); store.audit(c.s.username, 'session.revoke', id, c.ip); c.send(200, { ok: true }); });
  R('POST', '/api/security/ip-allow', 'owner', async (c) => { const b = await readJson(c.req, 4000); const list = (Array.isArray(b.list) ? b.list : []).map((x) => String(x).trim()).filter(Boolean); if (list.length > 50) throw new HttpErr(400, 'At most 50 entries'); for (const r of list) if (!validRule(r)) throw new HttpErr(400, 'Not a valid IP or IPv4 range: ' + r.slice(0, 40));
    if (list.length && !list.some((r) => ipMatch(c.ip, r))) throw new HttpErr(400, `Your own address (${clean(c.ip)}) is not in the list: you would lock yourself out. Add it first.`); metaSet('ip_allow', list); store.audit(c.s.username, 'ip.allow.set', list.length ? list.join(', ').slice(0, 300) : 'disabled', c.ip); c.send(200, { ip_allow: list }); });
  R('POST', '/api/security/backup-now', 'publisher', (c) => { const n = dbCopy('manual'); store.audit(c.s.username, 'backup.db.manual', n, c.ip); c.send(200, { name: n, backups: listBackups() }); });

  return { ipDenied, autoTick, norm, ipMatch };
};
