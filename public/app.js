'use strict';
const $app = document.getElementById('app');
let csrf = '', me = null, draft = null, status = null, meta = {};
const h = (tag, a, ...kids) => { const e = document.createElement(tag); for (const k in (a || {})) { const v = a[k]; if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
const toast = (m, bad) => { const t = document.getElementById('toast'); t.textContent = m; t.className = 'on' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), bad ? 5000 : 2200); };
async function api(method, url, body) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; csrf = ''; loginView('Session ended. Please sign in again.'); throw new Error('signed out'); }
  if (!r.ok) throw new Error(j.error || 'Error ' + r.status);
  return j;
}
const fmt = (t) => t ? new Date(t).toLocaleString() : '';

// ---------- schemas (what each content section looks like) ----------
const formOpts = () => [['', 'None (show the list of forms instead)'], ...((draft && draft.forms) || []).map((f) => [f.id, `${f.t} · #${f.id}`])];
const BI = (label, rows = 4) => ({ t: 'bi', label, rows });
const T = (k, label, o = {}) => ({ k, t: 'text', label, ...o });
const SCHEMA = {
  daily_message: { ...BI('', 4), label: 'روزانہ پیغام', en: 'Daily message (home page)' },
  khanqah: { ...BI('', 10), label: 'خانقاہ کا تعارف', en: 'About the Khanqah' },
  murshid: { label: 'مرشد کا تعارف', en: 'Murshid biography (verified text only)', t: 'obj', f: [{ k: 'bio', ...BI('Biography', 12) }] },
  wazaif: { label: 'وظائف', en: 'Wazaif / Zikr', t: 'list', title: (i) => (i.title_ur || i.title_en || '(untitled)') + (i.verified ? '' : '  · unverified'), blank: () => ({ title_ur: '', title_en: '', arabic: '', ur: '', en: '', ref: '', verified: false }),
    f: [T('title_ur', 'Title (Urdu)'), T('title_en', 'Title (English)'), { k: 'arabic', t: 'area', label: 'Arabic text', cls: 'ar', dir: 'rtl' }, { k: 'ur', t: 'area', label: 'Urdu meaning / instructions', dir: 'rtl' }, { k: 'en', t: 'area', label: 'English meaning / instructions' }, T('ref', 'Source / ijazat (required if verified)'), { k: 'verified', t: 'bool', label: 'Verified by the Khanqah (shows without the "unverified" notice)' }] },
  library: { label: 'اسلامی لائبریری', en: 'Library: books by category (bulk upload)', t: 'custom' },
  media: { label: 'آڈیو و ویڈیو بیانات', en: 'Audio / video bayanat, hikayaat, malfoozat by category (bulk upload)', t: 'custom' },
  menu_forms: { label: 'مینو کے فارمز', en: 'Home menu shortcuts: which form opens directly', t: 'obj', f: [
    { k: 'guidance', t: 'select', label: 'روحانی رہنمائی (Spiritual guidance) opens this form', opts: formOpts },
    { k: 'meeting', t: 'select', label: 'ملاقات و ٹوکن (Meetings & token) opens this form', opts: formOpts }] },
  announcements: { label: 'اعلانات', en: 'Announcements & events', t: 'list', title: (i) => (i.date ? i.date + ' · ' : '') + (i.title || '(untitled)'), blank: () => ({ title: '', type: 'Announcement', body: '', date: new Date().toISOString().slice(0, 10) }),
    f: [T('title', 'Title'), T('type', 'Type (e.g. Announcement, Event, Majlis)'), { k: 'date', t: 'date', label: 'Date' }, { k: 'body', t: 'area', label: 'Details', dir: 'auto' }] },
  forms: { label: 'فارمز', en: 'Forms (open inside the app; they keep their own database)', t: 'list', title: (i) => (i.t || '(untitled)') + ' · #' + (i.id || ''), blank: () => ({ id: '', t: '', d: '', n: [], f: [], u: 'https://' }),
    f: [T('id', 'Form id'), T('t', 'Title'), T('d', 'Short description'), { k: 'u', t: 'text', label: 'Form link (https://)', dir: 'ltr' }, { k: 'lg', t: 'select', label: 'Language', opts: [['', 'Urdu (default)'], ['en', 'English']] }, { k: 'n', t: 'lines', label: 'Notices shown above the form (one per line)' },
      { k: 'f', t: 'json', label: 'Fields (advanced). Each field: ["type","label",required(1/0),[options for type s]]. Types: t text, n number, p phone, e email, d date, m time, s select, ad address, a long text, sg signature, r rating' }] },
  silsila: { label: 'سلسلہ کے وظائف', en: 'Silsila routine (steps with counters)', t: 'list', title: (i) => (i.h || '(untitled group)') + ` · ${(i.steps || []).length} steps`, blank: () => ({ h: '', steps: [] }),
    f: [T('h', 'Heading'), { k: 'steps', t: 'list', label: 'Steps', title: (s) => `${s.t || '(untitled)'} × ${s.n || 1}`, blank: () => ({ t: '', n: 3, x: '' }),
      f: [T('t', 'Title (e.g. Surah Fatiha)'), { k: 'n', t: 'num', label: 'Repeat count', min: 1, max: 100000 }, { k: 'x', t: 'area', label: 'Arabic text (shown full-page)', cls: 'ar', dir: 'rtl' }, { k: 'chk', t: 'bool', label: 'Tick-box instead of counter (for a dua)' }] }] },
  amaliyat: info('عملیات', 'Amaliyat'), bayat: info('بیعت', 'Bayat'), taweezat: info('تعویذات', 'Taweezat'),
  gallery: { label: 'تصاویر', en: 'Murshid photo gallery', t: 'gallery' },
  bank: { ...BI('', 5), label: 'عطیات / بینک', en: 'Donations: bank details' },
  quran_tr: { label: 'قرآن کا ترجمہ', en: 'Quran translation edition', t: 'select', opts: [['ur.jalandhry', 'Urdu – Fateh Muhammad Jalandhry'], ['ur.junagarhi', 'Urdu – Junagarhi'], ['ur.maududi', 'Urdu – Maududi'], ['en.sahih', 'English – Sahih International'], ['en.pickthall', 'English – Pickthall']] },
  hijri_anchors: { label: 'ہجری تاریخ', en: 'Hijri date anchors (set after moon sighting)', t: 'list', title: (i) => `${i.g} → ${i.y}/${i.m}`, blank: () => ({ g: new Date().toISOString().slice(0, 10), y: 1448, m: 1 }),
    f: [{ k: 'g', t: 'date', label: 'Gregorian date of the 1st of the Hijri month' }, { k: 'y', t: 'num', label: 'Hijri year', min: 1400, max: 1600 }, { k: 'm', t: 'num', label: 'Hijri month (1=Muharram … 12=Dhul Hijjah)', min: 1, max: 12 }] },
};
function info(label, en) { return { label, en: en + ' (verified text only)', t: 'list', title: (i) => (i.h && (i.h.ur || i.h.en)) || '(untitled)', blank: () => ({ h: { ur: '', en: '' }, x: { ur: '', en: '' } }), f: [{ k: 'h', ...BI('Heading', 2) }, { k: 'x', ...BI('Text', 8) }] }; }
const ORDER = ['daily_message', 'khanqah', 'murshid', 'wazaif', 'silsila', 'library', 'media', 'announcements', 'forms', 'menu_forms', 'amaliyat', 'bayat', 'taweezat', 'gallery', 'bank', 'quran_tr', 'hijri_anchors'];

// ---------- generic editor ----------
function field(sc, obj, key, onChange) {
  const set = (v) => { obj[key] = v; onChange(); };
  const lab = (c) => h('div', null, sc.label ? h('label', null, sc.label) : null, c);
  switch (sc.t) {
    case 'text': return lab(h('input', { type: 'text', value: obj[key] ?? '', dir: sc.dir || 'auto', maxlength: 2000, onchange: (e) => set(e.target.value) }));
    case 'date': return lab(h('input', { type: 'date', value: obj[key] ?? '', onchange: (e) => set(e.target.value) }));
    case 'num': return lab(h('input', { type: 'number', value: obj[key] ?? '', min: sc.min, max: sc.max, onchange: (e) => set(Number(e.target.value)) }));
    case 'area': return lab(h('textarea', { class: sc.cls || '', dir: sc.dir || 'auto', onchange: (e) => set(e.target.value) }, obj[key] ?? ''));
    case 'bool': return h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: !!obj[key], onchange: (e) => set(e.target.checked) }), ' ', sc.label);
    case 'select': { const o = [...(typeof sc.opts === 'function' ? sc.opts() : sc.opts)]; const cur = obj[key] || ''; if (cur && !o.some(([v]) => v === cur)) o.push([cur, cur + ' (not found)']); const s = h('select', { onchange: (e) => set(e.target.value) }, o.map(([v, t]) => h('option', { value: v, selected: cur === v }, t))); return lab(s); }
    case 'lines': return lab(h('textarea', { dir: 'auto', onchange: (e) => set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean)) }, (obj[key] || []).join('\n')));
    case 'json': { const ta = h('textarea', { class: 'code', spellcheck: 'false', onchange: (e) => { try { set(JSON.parse(e.target.value || '[]')); ta.style.outline = ''; } catch { ta.style.outline = '2px solid #b3261e'; toast('Fields: invalid JSON', true); } } }, JSON.stringify(obj[key] ?? [], null, 1)); return lab(ta); }
    case 'bi': { obj[key] = obj[key] && typeof obj[key] === 'object' ? obj[key] : { ur: '', en: '' }; const v = obj[key];
      return h('div', null, sc.label ? h('label', null, sc.label) : null, h('div', { class: 'bi' }, h('div', null, h('small', null, 'اردو'), h('textarea', { dir: 'rtl', rows: sc.rows, onchange: (e) => { v.ur = e.target.value; onChange(); } }, v.ur || '')), h('div', null, h('small', null, 'English'), h('textarea', { dir: 'ltr', rows: sc.rows, onchange: (e) => { v.en = e.target.value; onChange(); } }, v.en || '')))); }
    case 'obj': { obj[key] = obj[key] || {}; return h('div', null, sc.f.map((f) => field(f, obj[key], f.k, onChange))); }
    case 'list': return listEd(sc, obj, key, onChange);
  }
  return null;
}
function listEd(sc, parent, key, onChange) {
  parent[key] = parent[key] || []; const arr = parent[key]; const box = h('div');
  const draw = () => { box.replaceChildren(...arr.map((it, i) => {
    const d = h('details', { class: 'item' }); if (arr.length <= 1) d.open = true;
    const t = h('span', { class: 't' }, sc.title(it));
    const tools = h('span', { class: 'tools' }, [['↑', -1], ['↓', 1]].map(([s, dlt]) => h('button', { class: 'sec2 sm', title: 'Move', type: 'button', onclick: (e) => { e.preventDefault(); const j = i + dlt; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; onChange(); draw(); } }, s)),
      h('button', { class: 'danger sm', type: 'button', title: 'Delete', onclick: (e) => { e.preventDefault(); if (confirm('Delete this item?')) { arr.splice(i, 1); onChange(); draw(); } } }, '✕'));
    d.append(h('summary', null, h('span', null, i + 1 + '.'), t, tools), h('div', { class: 'body' }, sc.f.map((f) => field(f, it, f.k, () => { t.textContent = sc.title(it); onChange(); }))));
    return d; }), h('button', { class: 'sec2', type: 'button', onclick: () => { arr.push(sc.blank()); onChange(); draw(); box.lastChild.previousSibling && (box.lastChild.previousSibling.open = true); } }, '+ Add')); };
  draw(); return h('div', null, sc.label ? h('label', null, sc.label) : null, box);
}
function galleryEd(parent, key, onChange) {
  parent[key] = parent[key] || []; const arr = parent[key]; const box = h('div');
  const draw = () => box.replaceChildren(...arr.map((g, i) => { g.c = g.c || { ur: '', en: '' };
    return h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', { class: 'row sp' }, h('b', null, `Photo ${i + 1}`), h('span', { class: 'tools' },
      h('button', { class: 'sec2 sm', type: 'button', onclick: () => { if (i > 0) { [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]]; onChange(); draw(); } } }, '↑'),
      h('button', { class: 'danger sm', type: 'button', onclick: () => { arr.splice(i, 1); onChange(); draw(); } }, '✕'))),
      g.u && g.u.startsWith('/media/') ? h('img', { src: g.u, alt: '', class: 'thumbs-img', width: 160 }) : null,
      field({ t: 'text', label: 'Image link (https://… or an uploaded image)', dir: 'ltr' }, g, 'u', onChange),
      field({ t: 'bi', label: 'Caption', rows: 2 }, g, 'c', onChange))); }));
  const pick = h('button', { class: 'sec2', type: 'button', onclick: async () => { const m = await mediaPicker(); if (m) { arr.push({ u: m, c: { ur: '', en: '' } }); onChange(); draw(); } } }, '+ Add from uploaded images');
  draw(); return h('div', null, box, h('div', { class: 'row' }, pick, h('button', { class: 'sec2', type: 'button', onclick: () => { arr.push({ u: 'https://', c: { ur: '', en: '' } }); onChange(); draw(); } }, '+ Add by link')), h('p', { class: 'mu' }, 'Upload images on the Images page first, then add them here.'));
}
function mediaPicker() { return new Promise(async (ok) => { const { media } = await api('GET', '/api/media'); const box = h('div', { class: 'card' }, h('h3', null, 'Choose an image'), media.length ? h('div', { class: 'thumbs' }, media.map((m) => h('figure', { onclick: () => { box.remove(); ok(m.url); } }, h('img', { src: m.url, alt: '' }), h('figcaption', null, m.orig || m.name)))) : h('p', { class: 'mu' }, 'No images uploaded yet.'), h('button', { class: 'sec2', onclick: () => { box.remove(); ok(null); } }, 'Cancel')); document.querySelector('main').prepend(box); box.scrollIntoView(); }); }

// ---------- views ----------
function shell(active, ...content) {
  const tabs = [['#/', 'Dashboard'], ['#/images', 'Images'], ['#/versions', 'Versions'], ...(me.role === 'owner' ? [['#/users', 'Users'], ['#/audit', 'Audit log']] : []), ['#/account', 'Account']];
  $app.replaceChildren(h('header', { class: 'top' }, h('b', null, 'المصطفیٰ مرکزِ روحانیت · Admin'), h('span', { class: 'sp' }), h('span', null, `${me.username} (${me.role})`), h('button', { class: 'sec2 sm', onclick: logout }, 'Sign out')),
    h('nav', { class: 'side' }, tabs.map(([href, t]) => h('a', { href, class: active === href ? 'on' : '' }, t))), h('main', null, ...content));
}
async function logout() { try { await api('POST', '/api/logout', {}); } catch {} me = null; csrf = ''; loginView(); }
function loginView(msg) {
  let pending = null; const err = h('div', { class: 'err' }, msg || ''); const box = h('div', { class: 'card' });
  const step1 = () => { const u = h('input', { type: 'text', autocomplete: 'username', maxlength: 64 }), p = h('input', { type: 'password', autocomplete: 'current-password', maxlength: 200 });
    const go = async () => { err.textContent = ''; try { const r = await api('POST', '/api/login', { username: u.value, password: p.value }); pending = r.pending; step2(r); } catch (e) { err.textContent = e.message; } };
    p.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    box.replaceChildren(h('label', null, 'Username'), u, h('label', null, 'Password'), p, h('div', { class: 'row' }, h('button', { onclick: go }, 'Continue')), err); u.focus(); };
  const step2 = (r) => { const c = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, placeholder: '123456' });
    const go = async () => { err.textContent = ''; try { const x = await api('POST', '/api/login/totp', { pending, code: c.value }); csrf = x.csrf; me = x.user; route(); } catch (e) { err.textContent = e.message; if (/start again|expired/i.test(e.message)) step1(); } };
    c.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    box.replaceChildren(r.setup ? h('div', null, h('h3', null, 'Set up 2-step verification'), h('p', { class: 'mu' }, 'Open Google Authenticator / Microsoft Authenticator / Authy → add account → "Enter a setup key". Account: Markaz Admin. Type: time-based. Key:'), h('div', { class: 'secret' }, r.secret), h('p', { class: 'mu' }, 'Keep this key private. It is shown only until your first successful sign-in.')) : null,
      h('label', null, '6-digit code from your authenticator app'), c, h('div', { class: 'row' }, h('button', { onclick: go }, 'Sign in')), err); c.focus(); };
  $app.replaceChildren(h('div', { class: 'login' }, h('h1', null, 'Markaz Admin'), box)); step1();
}

async function loadDraft() { const r = await api('GET', '/api/draft'); draft = r.draft; status = r.status; meta = r.meta; }
async function dashboard() {
  await loadDraft();
  const can = me.role !== 'editor'; const note = h('input', { type: 'text', placeholder: 'What changed? (optional)', maxlength: 200 });
  const pub = h('button', { class: 'gold', disabled: !can || !status.changed || !!status.invalid, onclick: async () => { if (!confirm('Publish to the live app now?')) return; try { await api('POST', '/api/publish', { note: note.value }); toast('Published ✔'); dashboard(); } catch (e) { toast(e.message, true); } } }, 'Publish to app');
  shell('#/', h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('div', null, h('h2', null, 'Publishing'),
    status.invalid ? h('span', { class: 'tag bad' }, 'Draft has an error: ' + status.invalid) : status.changed ? h('span', { class: 'tag warn' }, status.published ? 'Unpublished changes' : 'Nothing published yet') : h('span', { class: 'tag' }, `Live: version ${status.published.id}, no pending changes`),
    h('p', { class: 'mu' }, 'Edits are saved as a draft. The mobile app only sees them after you publish.')), h('div', null, can ? [note, h('div', { class: 'row' }, pub) ] : h('span', { class: 'mu' }, 'Editors cannot publish. Ask a publisher.'))),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: '/content.json', target: '_blank', rel: 'noopener' }, 'Open live content.json'), h('a', { class: 'btn', href: '/api/export', download: 'markaz-backup-' + new Date().toISOString().slice(0, 10) + '.json' }, 'Download backup'))),
    h('div', { class: 'card' }, h('h3', null, 'Backup & restore'), h('p', { class: 'mu' }, 'Your content lives on the server disk. The hosting service may reset that disk when the admin code is redeployed, so download a backup after each editing session and before any update. Uploaded images are not included in the backup.'),
      h('p', { class: 'mu', id: 'bk' }, 'Checking server copy…'),
      can ? h('div', { class: 'row rowg' }, (() => { const f = h('input', { type: 'file', accept: 'application/json,.json' });
        return [f, h('button', { class: 'sec2', onclick: async () => { const x = f.files[0]; if (!x) return toast('Choose a backup file first', true); if (!confirm('Replace the current draft with this backup? (Nothing is published until you press Publish.)')) return; try { const j = JSON.parse(await x.text()); const r = await api('POST', '/api/import', { content: j }); toast(`Restored ${r.sections} sections into the draft`); dashboard(); } catch (e) { toast(e.message, true); } } }, 'Restore from backup')]; })()) : h('p', { class: 'mu' }, 'Publishers and owners can restore.')),
    h('div', { class: 'grid' }, ORDER.map((k) => { const m = meta[k]; return h('a', { class: 'sec', href: '#/edit/' + k }, h('b', null, SCHEMA[k].label), h('span', null, SCHEMA[k].en), h('div', { class: 'mu' }, m ? `Edited ${fmt(m.updated_at)} by ${m.updated_by}` : 'Not edited yet')); })));
  showBackup();
}

async function showBackup() { const el = document.getElementById('bk'); if (!el) return; try { const r = await api('GET', '/api/backup-status'); el.replaceChildren(...[r.enabled ? h('span', { class: r.error ? 'tag bad' : 'tag' }, r.error ? 'Server copy FAILED: ' + r.error : r.savedAt ? `Server copy (MySQL) saved ${fmt(r.savedAt)} · ${(r.bytes / 1024).toFixed(0)} KB` : 'Server copy (MySQL) is on; first copy not saved yet') : h('span', { class: 'tag warn' }, 'Server copy (MySQL) is OFF: use Download backup regularly'), ' ', r.enabled && me.role !== 'editor' ? h('button', { class: 'sec2 sm', onclick: async () => { try { await api('POST', '/api/backup-now', {}); toast('Copy saved'); showBackup(); } catch (e) { toast(e.message, true); } } }, 'Save copy now') : null].filter(Boolean)); } catch { el.textContent = ''; } }
async function editSection(name) {
  const sc = SCHEMA[name]; if (!sc) return (location.hash = '#/'); await loadDraft();
  if (name === 'library' || name === 'media') return catEditor(name);
  const holder = { v: JSON.parse(JSON.stringify(draft[name])) }; let dirty = false; const st = h('span', { class: 'mu' }, 'Saved');
  const mark = () => { dirty = true; st.textContent = 'Unsaved changes'; st.className = 'dirty'; };
  const body = sc.t === 'gallery' ? galleryEd(holder, 'v', mark) : field({ ...sc, label: '' }, holder, 'v', mark);
  const save = h('button', { onclick: async () => { try { const r = await api('PUT', '/api/draft/' + name, { value: holder.v }); holder.v = r.value; status = r.status; dirty = false; st.textContent = 'Saved to draft ✔ (publish from Dashboard to send to the app)'; st.className = 'mu'; toast('Saved'); window.onbeforeunload = null; } catch (e) { toast(e.message, true); } } }, 'Save draft');
  window.onbeforeunload = () => (dirty ? 'Unsaved changes' : undefined);
  shell('#/', h('p', null, h('a', { href: '#/' }, '← Dashboard')), h('div', { class: 'card' }, h('h2', null, sc.label), h('p', { class: 'mu' }, sc.en), body), h('div', { class: 'bar' }, save, st));
}

// ---------- library / media: categories + bulk upload ----------
const arabicRe = /[\u0600-\u06FF]/;
const slug = (x) => ((x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'c') + '-' + Math.random().toString(36).slice(2, 6);
function parseTable(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const first = text.split('\n').find((l) => l.trim()) || ''; const cnt = (d) => first.split(d).length - 1;
  const delim = cnt('\t') ? '\t' : cnt('|') ? '|' : cnt(',') ? ',' : '\t';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); cell = ''; rows.push(row); row = []; }
    else cell += c; }
  row.push(cell); rows.push(row);
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
const HN = { title: ['title', 'عنوان', 'name'], category: ['category', 'کیٹیگری', 'زمرہ'], url: ['url', 'link', 'لنک'], text: ['text', 'متن'], author: ['author', 'مصنف'] };
const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };
function catEditor(kind) {
  const lib = kind === 'library'; const sc = SCHEMA[kind];
  const cats = JSON.parse(JSON.stringify(draft[kind + '_categories'] || [])); const items = JSON.parse(JSON.stringify(draft[kind] || []));
  let dirty = false, flt = '__all', q = '', limit = 50, pending = null; const st = h('span', { class: 'mu' }, 'Saved');
  const mark = () => { dirty = true; st.textContent = 'Unsaved changes'; st.className = 'dirty'; };
  const cname = (c) => (c ? c.ur || c.en : '');
  const catOf = (v) => { const k = (v || '').trim().toLowerCase(); return k ? cats.find((c) => c.id === v || (c.ur || '').toLowerCase() === k || (c.en || '').toLowerCase() === k) : null; };
  const catSel = (cur, onc, extra = []) => { const o = [...extra, ...cats.map((c) => [c.id, cname(c)])]; if (cur && !cats.some((c) => c.id === cur) && !extra.some(([v]) => v === cur)) o.push([cur, cur + ' (not in list)']); return h('select', { onchange: (e) => onc(e.target.value) }, o.map(([v, t]) => h('option', { value: v, selected: cur === v }, t))); };
  const catBox = h('div'), bulkBox = h('div'), listBox = h('div');
  const drawCats = () => catBox.replaceChildren(...cats.map((c, i) => { const n = items.filter((x) => x.category === c.id).length;
    return h('div', { class: 'row rowg catrow' }, h('span', null, i + 1 + '.'),
      h('input', { type: 'text', dir: 'rtl', placeholder: 'نام (اردو)', value: c.ur || '', maxlength: 100, onchange: (e) => { c.ur = e.target.value; mark(); drawBulk(); drawList(); } }),
      h('input', { type: 'text', dir: 'ltr', placeholder: 'Name (English)', value: c.en || '', maxlength: 100, onchange: (e) => { c.en = e.target.value; mark(); drawBulk(); drawList(); } }),
      h('span', { class: 'mu' }, n + ' items'),
      [['↑', -1], ['↓', 1]].map(([t, d]) => h('button', { class: 'sec2 sm', type: 'button', onclick: () => { const j = i + d; if (j < 0 || j >= cats.length) return; [cats[i], cats[j]] = [cats[j], cats[i]]; mark(); drawAll(); } }, t)),
      h('button', { class: 'danger sm', type: 'button', onclick: () => { if (!confirm(`Delete category "${cname(c)}"?` + (n ? ` Its ${n} items will become uncategorised (they are not deleted).` : ''))) return; items.forEach((x) => { if (x.category === c.id) x.category = ''; }); cats.splice(i, 1); mark(); drawAll(); } }, '✕')); }),
    h('button', { class: 'sec2', type: 'button', onclick: () => { cats.push({ id: slug(''), ur: '', en: '' }); mark(); drawCats(); } }, '+ Add category'));
  const drawBulk = () => {
    const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain' }); const ta = h('textarea', { class: 'code', rows: 6, spellcheck: 'false', dir: 'auto', placeholder: lib ? 'Title | Category | https://link | Author\nOr just: Title | https://link  (and choose a category below)' : 'Title | Category | https://link | Text (optional)\nOr just: Title | https://link  (and choose a category below)' });
    file.onchange = () => { const f = file.files[0]; if (!f) return; if (f.size > 3e6) return toast('File too large (max 3 MB)', true); const r = new FileReader(); r.onload = () => { ta.value = String(r.result); }; r.readAsText(f, 'utf-8'); };
    const sel = catSel('__col', () => {}, [['__col', 'Use the category column in the file / text']]);
    const out = h('div');
    const preview = h('button', { type: 'button', onclick: () => {
      let rows = parseTable(ta.value || ''); if (!rows.length) return toast('Nothing to add. Paste rows or choose a file first.', true);
      const head = rows[0].map((x) => x.toLowerCase()); let cols = null;
      if (head.some((x) => HN.title.includes(x))) { cols = {}; head.forEach((x, i) => { for (const k in HN) if (HN[k].includes(x) && cols[k] === undefined) cols[k] = i; }); rows = rows.slice(1); }
      const forced = sel.value !== '__col' ? sel.value : null; const newCats = []; const ok = [], bad = []; const seen = new Set(items.map((x) => (x.title + '|' + x.url).toLowerCase())); let dup = 0;
      rows.forEach((r, n) => { let o;
        if (cols) o = { title: r[cols.title] || '', category: r[cols.category] || '', url: r[cols.url] || '', text: r[cols.text] || '', author: r[cols.author] || '' };
        else { const hasCat = !/^https?:\/\//i.test(r[1] || ''); const e = hasCat ? r[3] : r[2]; o = { title: r[0] || '', category: hasCat ? r[1] || '' : '', url: hasCat ? r[2] || '' : r[1] || '', text: lib ? '' : e || '', author: lib ? e || '' : '' }; }
        const why = !o.title ? 'no title' : o.title.length > 200 ? 'title too long' : o.url && !isHttps(o.url) ? 'link must start with https://' : lib && !o.url ? 'no link' : !lib && !o.url && !o.text ? 'no link or text' : null;
        if (why) return bad.push(`Row ${n + 1 + (cols ? 1 : 0)}: ${why} (${o.title.slice(0, 40)})`);
        let cid = '';
        if (forced) cid = forced; else if (o.category) { let c = catOf(o.category) || newCats.find((x) => (x.ur || x.en).toLowerCase() === o.category.toLowerCase()); if (!c) { c = { id: slug(arabicRe.test(o.category) ? '' : o.category), [arabicRe.test(o.category) ? 'ur' : 'en']: o.category }; newCats.push(c); } cid = c.id; }
        const k = (o.title + '|' + o.url).toLowerCase(); if (seen.has(k)) { dup++; return; } seen.add(k);
        ok.push(lib ? { title: o.title, category: cid, author: o.author, url: o.url } : { title: o.title, category: cid, url: o.url, text: o.text }); });
      pending = { ok, bad, newCats }; out.replaceChildren(h('div', { class: 'card' }, h('b', null, `${ok.length} ready to add`), dup ? h('div', { class: 'mu' }, `${dup} duplicates skipped (same title and link already exist).`) : null,
        newCats.length ? h('div', { class: 'mu' }, 'New categories will be created: ' + newCats.map((c) => c.ur || c.en).join('، ')) : null,
        bad.length ? h('div', { class: 'tag bad blk' }, `${bad.length} rows have problems and will be skipped:`, h('ul', null, bad.slice(0, 8).map((x) => h('li', null, x)), bad.length > 8 ? h('li', null, `…and ${bad.length - 8} more`) : null)) : null,
        ok.length ? h('button', { type: 'button', onclick: () => { if (items.length + pending.ok.length > 3000) return toast('Limit is 3000 items', true); cats.push(...pending.newCats); items.push(...pending.ok); toast(`${pending.ok.length} items added. Press Save draft.`); pending = null; mark(); drawAll(); } }, `Add ${ok.length} items`) : null)); } }, 'Check rows');
    const tpl = h('a', { class: 'btn', href: '#', onclick: (e) => { e.preventDefault(); const csv = '﻿' + (lib ? 'title,category,url,author\n"Example book","' + (cname(cats[0]) || 'Category') + '",https://example.com/book.pdf,"Author name"\n' : 'title,category,url,text\n"Example audio","' + (cname(cats[0]) || 'Category') + '",https://example.com/audio.mp3,\n"Example hikayat","' + (cname(cats[2]) || 'Category') + '",,"Text of the story here"\n'); const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: kind + '-template.csv' }); document.body.append(a); a.click(); a.remove(); } }, 'Download CSV template');
    bulkBox.replaceChildren(h('p', { class: 'mu' }, 'One item per line, separated by | or comma or tab (or upload a CSV from Excel). Links must be https://. ' + (lib ? '' : 'For hikayaat / malfoozat you can put the text instead of a link.')), ta, h('div', { class: 'row' }, file, tpl), h('label', null, 'Category for these rows'), sel, h('p'), preview, out); };
  const drawList = () => {
    const f = h('select', { onchange: (e) => { flt = e.target.value; limit = 50; drawList(); } }, [['__all', `All (${items.length})`], ['', `Uncategorised (${items.filter((x) => !catOf(x.category)).length})`], ...cats.map((c) => [c.id, `${cname(c)} (${items.filter((x) => x.category === c.id).length})`])].map(([v, t]) => h('option', { value: v, selected: flt === v }, t)));
    const s = h('input', { type: 'search', placeholder: 'Search title…', value: q, onchange: (e) => { q = e.target.value; limit = 50; drawList(); } });
    const shown = items.map((it, i) => [it, i]).filter(([it]) => (flt === '__all' || (flt === '' ? !catOf(it.category) : it.category === flt)) && (!q || (it.title || '').toLowerCase().includes(q.toLowerCase())));
    const rows = shown.slice(0, limit).map(([it, i]) => { const d = h('details', { class: 'item' }); const t = h('span', { class: 't' }, it.title || '(untitled)');
      const lab = (txt, el) => h('div', null, h('label', null, txt), el);
      const inp = (k, o = {}) => h('input', { type: 'text', value: it[k] || '', maxlength: 2000, dir: o.dir || 'auto', onchange: (e) => { it[k] = e.target.value; if (k === 'title') t.textContent = it.title || '(untitled)'; mark(); } });
      d.append(h('summary', null, h('span', null, i + 1 + '.'), t, h('span', { class: 'mu' }, cname(catOf(it.category)) || ''), h('span', { class: 'tools' }, h('button', { class: 'danger sm', type: 'button', onclick: (e) => { e.preventDefault(); if (confirm('Delete this item?')) { items.splice(i, 1); mark(); drawAll(); } } }, '✕'))),
        h('div', { class: 'body' }, lab('Title', inp('title')), lab('Category', catSel(catOf(it.category) ? catOf(it.category).id : it.category || '', (v) => { it.category = v; mark(); drawCats(); }, [['', '— none —']])), lib ? lab('Author (optional)', inp('author')) : null,
          lab('Link (https://)' + (lib ? '' : ' — audio / video / page'), inp('url', { dir: 'ltr' })), lib ? null : lab('Text (for hikayaat / malfoozat; optional if there is a link)', h('textarea', { dir: 'auto', rows: 6, onchange: (e) => { it.text = e.target.value; mark(); } }, it.text || '')))); return d; });
    listBox.replaceChildren(...[h('div', { class: 'row rowg' }, f, s, h('span', { class: 'mu' }, `${shown.length} shown`),
      shown.length && flt !== '__all' ? h('button', { class: 'danger sm', type: 'button', onclick: () => { if (!confirm(`Delete all ${shown.length} items shown here? This cannot be undone before you save.`)) return; const del = new Set(shown.map(([, i]) => i)); const keep = items.filter((_, i) => !del.has(i)); items.length = 0; items.push(...keep); mark(); drawAll(); } }, 'Delete all shown') : null),
      ...rows, shown.length > limit ? h('button', { class: 'sec2', type: 'button', onclick: () => { limit += 100; drawList(); } }, `Show more (${shown.length - limit} left)`) : null, h('button', { class: 'sec2', type: 'button', onclick: () => { items.unshift({ title: '', category: flt !== '__all' ? flt : '', ...(lib ? { author: '', url: 'https://' } : { url: '', text: '' }) }); mark(); flt = '__all'; q = ''; drawAll(); const d0 = listBox.querySelector('details'); if (d0) d0.open = true; } }, '+ Add one item')].filter(Boolean)); };
  const drawAll = () => { drawCats(); drawBulk(); drawList(); };
  const save = h('button', { onclick: async () => { try { await api('PUT', `/api/draft/${kind}_categories`, { value: cats }); const r = await api('PUT', '/api/draft/' + kind, { value: items }); status = r.status; dirty = false; st.textContent = 'Saved to draft ✔ (publish from Dashboard to send to the app)'; st.className = 'mu'; toast('Saved'); window.onbeforeunload = null; } catch (e) { toast(e.message, true); } } }, 'Save draft');
  window.onbeforeunload = () => (dirty ? 'Unsaved changes' : undefined);
  drawAll();
  shell('#/', h('p', null, h('a', { href: '#/' }, '← Dashboard')), h('div', { class: 'card' }, h('h2', null, sc.label), h('p', { class: 'mu' }, sc.en)),
    h('div', { class: 'card' }, h('h3', null, '1. Categories'), h('p', { class: 'mu' }, lib ? 'These appear as a dropdown in the app Library. Add, rename, reorder.' : 'These appear as the buttons at the top of the Audio & Video page, in this order.'), catBox),
    h('div', { class: 'card' }, h('h3', null, '2. Bulk add'), bulkBox),
    h('div', { class: 'card' }, h('h3', null, '3. Items'), listBox), h('div', { class: 'bar' }, save, st));
}
async function images() {
  const { media } = await api('GET', '/api/media'); const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
  const up = h('button', { onclick: async () => { const f = file.files[0]; if (!f) return toast('Choose an image first', true); if (f.size > 3 * 1048576) return toast('Max 3 MB. Resize the photo first.', true);
    const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(f); });
    try { await api('POST', '/api/media', { name: f.name, data }); toast('Uploaded'); images(); } catch (e) { toast(e.message, true); } } }, 'Upload');
  shell('#/images', h('div', { class: 'card' }, h('h2', null, 'Images'), h('p', { class: 'mu' }, 'JPG, PNG or WebP, up to 3 MB. Files are checked by content, not by name. After uploading, add them in Gallery.'), h('div', { class: 'row' }, file, up)),
    h('div', { class: 'thumbs' }, media.map((m) => h('figure', null, h('img', { src: m.url, alt: '' }), h('figcaption', null, `${m.orig || ''} · ${(m.size / 1024).toFixed(0)} KB`), me.role !== 'editor' ? h('button', { class: 'danger sm', onclick: async () => { if (confirm('Delete this image?')) try { await api('DELETE', '/api/media/' + m.name); images(); } catch (e) { toast(e.message, true); } } }, 'Delete') : null))));
}
async function versions() {
  const { versions: vs } = await api('GET', '/api/versions'); const can = me.role !== 'editor';
  shell('#/versions', h('div', { class: 'card' }, h('h2', null, 'Published versions'), h('p', { class: 'mu' }, 'Rolling back loads that version into the draft and publishes it as a new version.'),
    h('table', null, h('tr', null, ['#', 'When', 'By', 'Note', ''].map((x) => h('th', null, x))), vs.map((v, i) => h('tr', null, h('td', null, v.id, i === 0 ? h('span', { class: 'tag' }, 'live') : null), h('td', null, fmt(v.created_at)), h('td', null, v.created_by), h('td', null, v.note), h('td', null, h('a', { href: `/api/versions/${v.id}/download` }, 'download'), ' ', can && i > 0 ? h('button', { class: 'sec2 sm', onclick: async () => { if (confirm(`Roll back to version ${v.id}?`)) try { await api('POST', `/api/versions/${v.id}/rollback`, {}); toast('Rolled back'); versions(); } catch (e) { toast(e.message, true); } } }, 'Roll back') : null))))));
}
async function users() {
  const { users: us } = await api('GET', '/api/users'); const un = h('input', { type: 'text', maxlength: 32 }), pw = h('input', { type: 'password', autocomplete: 'new-password' }), role = h('select', null, ['editor', 'publisher', 'owner'].map((r) => h('option', { value: r }, r)));
  const act = (fn) => async () => { try { await fn(); users(); } catch (e) { toast(e.message, true); } };
  shell('#/users', h('div', { class: 'card' }, h('h2', null, 'Users'), h('p', { class: 'mu' }, 'editor: edit drafts and upload images · publisher: also publish, roll back, delete images · owner: also manage users and see the audit log.'),
    h('table', null, h('tr', null, ['User', 'Role', '2-step', 'Status', ''].map((x) => h('th', null, x))), us.map((u) => h('tr', null, h('td', null, u.username), h('td', null, h('select', { onchange: (ev) => act(() => api('PATCH', '/api/users/' + u.id, { role: ev.target.value }))() }, ['editor', 'publisher', 'owner'].map((r) => h('option', { value: r, selected: r === u.role }, r)))), h('td', null, u.totp ? 'enrolled' : 'pending'), h('td', null, u.disabled ? h('span', { class: 'tag bad' }, 'disabled') : u.locked ? h('span', { class: 'tag warn' }, 'locked') : h('span', { class: 'tag' }, 'active')),
      h('td', { class: 'row' }, h('button', { class: 'sec2 sm', onclick: act(() => api('PATCH', '/api/users/' + u.id, { disabled: !u.disabled })) }, u.disabled ? 'Enable' : 'Disable'), h('button', { class: 'sec2 sm', onclick: act(async () => { if (confirm('Reset 2-step for ' + u.username + '? They must enrol again.')) await api('POST', `/api/users/${u.id}/reset-2fa`, {}); }) }, 'Reset 2-step'),
        h('button', { class: 'sec2 sm', onclick: act(async () => { const p = prompt('New temporary password for ' + u.username + ' (min 12 chars)'); if (p) await api('POST', `/api/users/${u.id}/reset-password`, { password: p }); }) }, 'Set password')))))),
    h('div', { class: 'card' }, h('h3', null, 'Add user'), h('label', null, 'Username'), un, h('label', null, 'Temporary password (min 12 chars, 3 character types)'), pw, h('label', null, 'Role'), role, h('p'), h('button', { onclick: act(async () => { await api('POST', '/api/users', { username: un.value, password: pw.value, role: role.value }); toast('User created. They will set up 2-step at first sign-in.'); }) }, 'Create')));
}
async function audit() {
  const r = await api('GET', '/api/audit?limit=200');
  shell('#/audit', h('div', { class: 'card' }, h('h2', null, 'Audit log'), r.verify.ok ? h('span', { class: 'tag' }, `Chain intact (${r.verify.checked} entries)`) : h('span', { class: 'tag bad' }, `TAMPERING DETECTED at entry ${r.verify.brokenAt}`),
    h('table', null, h('tr', null, ['When', 'Who', 'Action', 'Detail', 'IP'].map((x) => h('th', null, x))), r.rows.map((x) => h('tr', null, h('td', null, fmt(x.at)), h('td', null, x.actor), h('td', null, x.action), h('td', null, x.detail), h('td', null, x.ip))))));
}
function account() {
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nw = h('input', { type: 'password', autocomplete: 'new-password' });
  shell('#/account', h('div', { class: 'card' }, h('h2', null, 'Change password'), h('label', null, 'Current password'), cur, h('label', null, 'New password (min 12 chars)'), nw, h('p'), h('button', { onclick: async () => { try { const r = await api('POST', '/api/me/password', { current: cur.value, next: nw.value }); csrf = r.csrf; cur.value = nw.value = ''; toast('Password changed. Other sessions were signed out.'); } catch (e) { toast(e.message, true); } } }, 'Change')));
}
async function route() {
  window.onbeforeunload = null;
  try {
    if (!me) { try { const r = await api('GET', '/api/me'); me = r.user; csrf = r.csrf; } catch { return loginView(); } }
    const hsh = location.hash || '#/';
    if (hsh.startsWith('#/edit/')) return await editSection(hsh.slice(7));
    return await ({ '#/images': images, '#/versions': versions, '#/users': users, '#/audit': audit, '#/account': account }[hsh] || dashboard)();
  } catch (e) { if (e.message !== 'signed out') toast(e.message, true); }
}
addEventListener('hashchange', route); route();
