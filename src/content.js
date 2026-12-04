'use strict';
// Validation + building of the content.json the mobile app downloads.
class VErr extends Error { constructor(m) { super(m); this.status = 400; } }
const ctl = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‎‏‪-‮⁦-⁩]/g; // control + bidi override chars
const str = (v, max, label, { req = false, multi = false } = {}) => {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new VErr(`${label}: must be text`);
  let s = v.replace(/\r\n?/g, '\n').replace(ctl, '');
  if (!multi) s = s.replace(/\n+/g, ' ');
  s = s.trim();
  if (s.length > max) throw new VErr(`${label}: too long (max ${max})`);
  if (req && !s) throw new VErr(`${label}: required`);
  return s;
};
const FILE_RE = /^\/f\/[a-f0-9]{32}\.(mp3|aac|m4a|ogg|wav|flac|mp4|webm)$/;
const url = (v, label, { req = false, allowMedia = false, allowFile = false } = {}) => {
  const s = str(v, 1000, label, { req });
  if (!s) return '';
  if (allowMedia && /^\/media\/[a-f0-9]{32}\.(jpg|png|webp)$/.test(s)) return s;
  if (allowFile && FILE_RE.test(s)) return s;
  let u; try { u = new URL(s); } catch { throw new VErr(`${label}: not a valid link`); }
  if (u.protocol !== 'https:') throw new VErr(`${label}: only https:// links are allowed`);
  if (u.username || u.password) throw new VErr(`${label}: link must not contain credentials`);
  return u.toString();
};
const arr = (v, max, label) => { if (v == null) return []; if (!Array.isArray(v)) throw new VErr(`${label}: must be a list`); if (v.length > max) throw new VErr(`${label}: too many items (max ${max})`); return v; };
const obj = (v, label) => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) throw new VErr(`${label}: invalid`); return v; };
const bi = (v, max, label) => { v = obj(v, label); return { ur: str(v.ur, max, label + ' (Urdu)', { multi: true }), en: str(v.en, max, label + ' (English)', { multi: true }) }; };
const dateStr = (v, label) => { const s = str(v, 10, label); if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new VErr(`${label}: use YYYY-MM-DD`); return s; };

const FIELD_TYPES = ['t', 'n', 'sg', 'r', 'p', 'e', 'd', 'm', 's', 'ad', 'a'];
const namesList = (v, lbl) => arr(v, 400, lbl).map((x, i) => { x = obj(x, 'Name'); const L = `${lbl} #${i + 1}`;
  return { ar: str(x.ar, 200, L + ' Arabic', { req: true }), tr: str(x.tr, 200, L + ' transliteration'), ur: str(x.ur, 1000, L + ' Urdu meaning', { multi: true }), en: str(x.en, 1000, L + ' English meaning', { multi: true }), audio: url(x.audio, L + ' audio link', { allowFile: true }) }; });

// Hamd / Naat / Seerat items. For Seerat a source (book + page) is REQUIRED whenever text is given, so nothing unverified is published.
function sxList(v, name, needSrc) {
  return arr(v, 3000, name).map((x, i) => { x = obj(x, 'Item'); const L = `${name} item #${i + 1}`;
    const ref = str(x.ref, 20, L + ' Quran reference'); if (ref && !/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ref)) throw new VErr(`${L}: Quran reference must look like 1:1-7`);
    const o = { group: str(x.group, 100, L + ' section', { req: true }), title_ur: str(x.title_ur, 200, L + ' title (Urdu)'), title_en: str(x.title_en, 200, L + ' title (English)'), poet: str(x.poet, 200, L + ' poet / author'), ref, ar: str(x.ar, 20000, L + ' Arabic', { multi: true }), ur: str(x.ur, 40000, L + ' Urdu text', { multi: true }), en: str(x.en, 40000, L + ' English text', { multi: true }), src: str(x.src, 300, L + ' source'), audio: url(x.audio, L + ' audio link', { allowFile: true }) };
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    if (needSrc && (o.ar || o.ur || o.en) && !o.src) throw new VErr(`${L}: a source (book name and page) is required for Seerat text`);
    if (!needSrc && (o.ar || o.ur || o.en) && !o.poet && !o.src) throw new VErr(`${L}: give the poet/author name or a source`);
    return o; });
}

const SECTIONS = {
  daily_message: (v) => bi(v, 3000, 'Daily message'),
  khanqah: (v) => bi(v, 12000, 'About Khanqah'),
  bank: (v) => bi(v, 3000, 'Bank details'),
  murshid: (v) => ({ bio: bi(obj(v, 'Murshid').bio, 12000, 'Murshid biography') }),
  wazaif: (v) => arr(v, 300, 'Wazaif').map((w, i) => { w = obj(w, 'Wazifa'); const L = `Wazifa #${i + 1}`;
    const o = { title_ur: str(w.title_ur, 200, L + ' title (Urdu)'), title_en: str(w.title_en, 200, L + ' title (English)'), arabic: str(w.arabic, 8000, L + ' Arabic', { multi: true }), ur: str(w.ur, 5000, L + ' Urdu', { multi: true }), en: str(w.en, 5000, L + ' English', { multi: true }), ref: str(w.ref, 500, L + ' source'), verified: w.verified === true };
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    if (o.verified && !o.ref) throw new VErr(`${L}: a verified wazifa must name its source/ijazat`);
    return o; }),
  library_categories: (v) => catList(v, 'Library category'),
  media_categories: (v) => catList(v, 'Media category'),
  library: (v) => arr(v, 3000, 'Library').map((x, i) => { x = obj(x, 'Book'); const L = `Book #${i + 1}`;
    return { title: str(x.title, 200, L + ' title', { req: true }), category: str(x.category, 100, L + ' category'), author: str(x.author, 200, L + ' author'), url: url(x.url, L + ' link', { req: true }) }; }),
  media: (v) => arr(v, 3000, 'Media').map((x, i) => { x = obj(x, 'Item'); const L = `Media #${i + 1}`;
    const o = { title: str(x.title, 200, L + ' title', { req: true }), category: str(x.category, 100, L + ' category'), url: url(x.url, L + ' link', { allowFile: true }), text: str(x.text, 20000, L + ' text', { multi: true }) };
    if (!o.url && !o.text) throw new VErr(`${L}: add a link or some text`);
    return o; }),
  names_allah: (v) => namesList(v, 'Allah names'),
  names_nabi: (v) => namesList(v, 'Nabi names'),
  dua_categories: (v) => catList(v, 'Dua category'),
  duas: (v) => arr(v, 1000, 'Duas').map((x, i) => { x = obj(x, 'Dua'); const L = `Dua #${i + 1}`;
    const ref = str(x.ref, 20, L + ' Quran reference'); if (ref && !/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ref)) throw new VErr(`${L}: Quran reference must look like 2:201 or 3:191-194`);
    const o = { title_ur: str(x.title_ur, 200, L + ' title (Urdu)'), title_en: str(x.title_en, 200, L + ' title (English)'), cat: str(x.cat, 100, L + ' category'), ref, ar: str(x.ar, 4000, L + ' Arabic', { multi: true }), ur: str(x.ur, 4000, L + ' Urdu', { multi: true }), en: str(x.en, 4000, L + ' English', { multi: true }), src: str(x.src, 300, L + ' source'), audio: url(x.audio, L + ' audio link', { allowFile: true }) };
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    if (!o.ref && !o.ar) throw new VErr(`${L}: give a Quran reference (e.g. 2:201) or the Arabic text`);
    return o; }),
  ibadat_groups: (v) => catList(v, 'Ibadaat section'),
  ibadat: (v) => arr(v, 1500, 'Ibadaat').map((x, i) => { x = obj(x, 'Topic'); const L = `Ibadaat topic #${i + 1}`;
    const ref = str(x.ref, 20, L + ' Quran reference'); if (ref && !/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ref)) throw new VErr(`${L}: Quran reference must look like 1:1-7`);
    const o = { group: str(x.group, 100, L + ' section', { req: true }), title_ur: str(x.title_ur, 200, L + ' title (Urdu)'), title_en: str(x.title_en, 200, L + ' title (English)'), ref, ar: str(x.ar, 8000, L + ' Arabic', { multi: true }), ur: str(x.ur, 20000, L + ' Urdu text', { multi: true }), en: str(x.en, 20000, L + ' English text', { multi: true }), src: str(x.src, 300, L + ' source') };
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    return o; }),
  hamd_groups: (v) => catList(v, 'Hamd section'),
  naat_groups: (v) => catList(v, 'Naat section'),
  seerat_groups: (v) => catList(v, 'Seerat section'),
  hamd: (v) => sxList(v, 'Hamd', false),
  naat: (v) => sxList(v, 'Naat', false),
  seerat: (v) => sxList(v, 'Seerat', true),
  rh_notes: (v) => arr(v, 600, 'Ruhaniyat notes').map((x, i) => { x = obj(x, 'Note'); const L = `Note #${i + 1}`;
    const o = { k: str(x.k, 80, L + ' key'), ur: str(x.ur, 8000, L + ' text (Urdu)', { multi: true }), en: str(x.en, 8000, L + ' text (English)', { multi: true }), src: str(x.src, 300, L + ' source') };
    if (!/^[a-z]+(-[a-z0-9]+)*$/.test(o.k)) throw new VErr(`${L}: key must look like manzil-1, burj-0, adad-5, hour-Sun, rijal-12, rishta-fire-water`);
    if (!o.ur && !o.en) throw new VErr(`${L}: text is required`);
    return o; }),
  faq: (v) => arr(v, 300, 'FAQ').map((x, i) => { x = obj(x, 'FAQ'); const L = `FAQ #${i + 1}`;
    const o = { q_ur: str(x.q_ur, 500, L + ' question (Urdu)'), q_en: str(x.q_en, 500, L + ' question (English)'), a_ur: str(x.a_ur, 8000, L + ' answer (Urdu)', { multi: true }), a_en: str(x.a_en, 8000, L + ' answer (English)', { multi: true }) };
    if (!o.q_ur && !o.q_en) throw new VErr(`${L}: a question is required`);
    if (!o.a_ur && !o.a_en) throw new VErr(`${L}: an answer is required`);
    return o; }),
  social_links: (v) => arr(v, 30, 'Social links').map((x, i) => { x = obj(x, 'Link'); const L = `Link #${i + 1}`; return { title: str(x.title, 100, L + ' title', { req: true }), url: url(x.url, L + ' link', { req: true }) }; }),
  zakat_rates: (v) => { v = obj(v, 'Zakat rates'); const num = (x, l) => { const t = String(x == null ? '' : x).replace(/,/g, '').trim(); if (!t) return ''; const n = Number(t); if (!isFinite(n) || n < 0 || n > 1e9) throw new VErr(`${l}: enter a number (price per tola)`); return String(n); };
    return { silver_tola: num(v.silver_tola, 'Silver price per tola'), gold_tola: num(v.gold_tola, 'Gold price per tola'), updated: str(v.updated, 60, 'Rates last updated') }; },
  form_links: (v) => { v = obj(v, 'Form links'); const o = {}; for (const [k, l] of [['guidance', 'Spiritual guidance'], ['meeting', 'Meetings & token'], ['bayat', "Bai't"], ['contact', 'Contact / website'], ['amaliyat', 'Amaliyat'], ['taweezat', 'Taweezat']]) o[k] = url(v[k], l + ' form link'); return o; },
  menu_forms: (v) => { v = obj(v, 'Menu forms'); return { guidance: str(v.guidance, 20, 'Spiritual guidance form'), meeting: str(v.meeting, 20, 'Meetings & token form') }; },
  announcements: (v) => arr(v, 200, 'Announcements').map((a, i) => { a = obj(a, 'Announcement'); const L = `Announcement #${i + 1}`;
    return { title: str(a.title, 200, L + ' title', { req: true }), type: str(a.type, 40, L + ' type'), body: str(a.body, 4000, L + ' body', { multi: true }), date: dateStr(a.date, L + ' date') }; }),
  forms: (v) => arr(v, 40, 'Forms').map((f, i) => { f = obj(f, 'Form'); const L = `Form #${i + 1}`;
    const fields = arr(f.f, 150, L + ' fields').map((x, j) => { if (!Array.isArray(x) || x.length < 3) throw new VErr(`${L} field #${j + 1}: must be [type,label,required,(options)]`);
      const ty = str(x[0], 4, 'type'); if (!FIELD_TYPES.includes(ty)) throw new VErr(`${L} field #${j + 1}: unknown type "${ty}" (use ${FIELD_TYPES.join(', ')})`);
      const r = [ty, str(x[1], 300, `${L} field #${j + 1} label`, { req: true }), x[2] ? 1 : 0];
      if (ty === 's') r.push(arr(x[3], 400, `${L} field #${j + 1} options`).map((o) => str(o, 300, 'option', { req: true })));
      return r; });
    const notes = arr(f.n, 10, L + ' notes').map((n) => str(n, 800, 'note', { multi: true })).filter(Boolean);
    return { id: str(f.id, 20, L + ' id', { req: true }), t: str(f.t, 200, L + ' title', { req: true }), d: str(f.d, 600, L + ' description'), ...(notes.length ? { n: notes } : {}), f: fields, u: url(f.u, L + ' link', { req: true }), ...(f.lg === 'en' || f.lg === 'ur' ? { lg: f.lg } : {}) }; }),
  silsila: (v) => arr(v, 30, 'Silsila').map((g, i) => { g = obj(g, 'Group'); const L = `Silsila group #${i + 1}`;
    return { h: str(g.h, 200, L + ' heading', { req: true }), steps: arr(g.steps, 100, L + ' steps').map((s, j) => { s = obj(s, 'Step'); const n = Number(s.n);
      if (!Number.isInteger(n) || n < 1 || n > 100000) throw new VErr(`${L} step #${j + 1}: count must be a whole number 1 - 100000`);
      return { t: str(s.t, 200, `${L} step #${j + 1} title`, { req: true }), n, ...(str(s.x, 12000, `${L} step #${j + 1} text`, { multi: true }) ? { x: str(s.x, 12000, 'text', { multi: true }) } : {}), ...(s.chk === true ? { chk: true } : {}) }; }) }; }),
  amaliyat: (v) => infoList(v, 'Amaliyat'),
  bayat: (v) => infoList(v, 'Bayat'),
  taweezat: (v) => infoList(v, 'Taweezat'),
  gallery: (v) => arr(v, 200, 'Gallery').map((g, i) => { g = obj(g, 'Photo'); return { u: url(g.u, `Photo #${i + 1}`, { req: true, allowMedia: true }), c: bi(g.c, 300, `Photo #${i + 1} caption`) }; }),
  quran_tr: (v) => { const s = str(v, 40, 'Quran translation edition', { req: true }); if (!/^[a-z]{2}\.[a-z0-9]+$/.test(s)) throw new VErr('Quran translation edition: format like ur.jalandhry'); return s; },
  hijri_anchors: (v) => arr(v, 200, 'Hijri anchors').map((a, i) => { a = obj(a, 'Anchor'); const g = dateStr(a.g, `Anchor #${i + 1} date`); const y = Number(a.y), m = Number(a.m);
    if (!g) throw new VErr(`Anchor #${i + 1}: date required`);
    if (!Number.isInteger(y) || y < 1400 || y > 1600) throw new VErr(`Anchor #${i + 1}: year 1400-1600`);
    if (!Number.isInteger(m) || m < 1 || m > 12) throw new VErr(`Anchor #${i + 1}: month 1-12`);
    return { g, y, m }; }).sort((a, b) => (a.g < b.g ? -1 : 1)),
};
function catList(v, name) { const seen = new Set(); return arr(v, 100, name).map((c, i) => { c = obj(c, 'Category'); const L = `${name} #${i + 1}`;
  const o = { id: str(c.id, 40, L + ' id', { req: true }), ur: str(c.ur, 100, L + ' name (Urdu)'), en: str(c.en, 100, L + ' name (English)') };
  if (!/^[a-z0-9_-]{1,40}$/.test(o.id)) throw new VErr(`${L}: invalid id`);
  if (seen.has(o.id)) throw new VErr(`${L}: duplicate id`); seen.add(o.id);
  if (!o.ur && !o.en) throw new VErr(`${L}: a name is required`);
  return o; }); }
function infoList(v, name) { return arr(v, 300, name).map((x, i) => { x = obj(x, 'Item'); const L = `${name} #${i + 1}`; return { h: bi(x.h, 300, L + ' heading'), x: bi(x.x, 12000, L + ' text') }; }); }

const DEFAULTS = { rh_notes: [], daily_message: { ur: '', en: '' }, khanqah: { ur: '', en: '' }, bank: { ur: '', en: '' }, murshid: { bio: { ur: '', en: '' } }, wazaif: [], library: [], media: [], names_allah: [], names_nabi: [], duas: [], dua_categories: [], ibadat: [], ibadat_groups: [], hamd: [], hamd_groups: [], naat: [], naat_groups: [], seerat: [], seerat_groups: [], faq: [], social_links: [], zakat_rates: { silver_tola: '', gold_tola: '', updated: '' }, library_categories: [{ id: 'quran', ur: 'قرآن', en: 'Quran' }, { id: 'hadith', ur: 'حدیث', en: 'Hadith' }, { id: 'fiqh', ur: 'فقہ', en: 'Fiqh' }, { id: 'tasawwuf', ur: 'تصوف', en: 'Tasawwuf' }], media_categories: [{ id: 'audio', ur: 'آڈیو بیانات', en: 'Audio Bayanat' }, { id: 'video', ur: 'ویڈیو بیانات', en: 'Video Bayanat' }, { id: 'hikayat', ur: 'حکایات', en: 'Hikayaat' }, { id: 'malfoozat', ur: 'ملفوظات', en: 'Malfoozat' }], menu_forms: { guidance: '12867', meeting: '12867' }, form_links: { guidance: '', meeting: '', bayat: '', contact: '', amaliyat: '', taweezat: '' }, announcements: [], forms: [], silsila: [], amaliyat: [], bayat: [], taweezat: [], gallery: [], quran_tr: 'ur.jalandhry', hijri_anchors: [] };
const NAMES = Object.keys(SECTIONS);
const clean = (name, v) => { if (!SECTIONS[name]) throw new VErr('Unknown section'); return SECTIONS[name](v); };
const cleanAll = (draft) => { const o = {}; for (const n of NAMES) o[n] = clean(n, draft[n] === undefined ? DEFAULTS[n] : draft[n]); return o; };
// final file for the app: gallery images made absolute so the WebView can load them
const build = (draft, baseUrl) => {
  const o = cleanAll(draft);
  o.gallery = o.gallery.map((g) => ({ ...g, u: g.u.startsWith('/media/') ? baseUrl.replace(/\/$/, '') + g.u : g.u }));
  const base = String(baseUrl || '').replace(/\/$/, ''); const abs = (v) => typeof v === 'string' ? (FILE_RE.test(v) ? base + v : v) : Array.isArray(v) ? v.map(abs) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, abs(x)])) : v;
  for (const k of ['media', 'names_allah', 'names_nabi', 'duas', 'hamd', 'naat', 'seerat']) o[k] = abs(o[k]);
  if (!o.hijri_anchors.length) delete o.hijri_anchors; // app falls back to its built-in anchors
  return o;
};
module.exports = { VErr, SECTIONS, NAMES, DEFAULTS, clean, cleanAll, build };
