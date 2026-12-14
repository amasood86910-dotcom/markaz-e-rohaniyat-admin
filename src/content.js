'use strict';
const PAGES = [["kh", "خانقاہ کا تعارف", "Khanqah introduction", 0, null], ["mu", "مرشد کا تعارف", "Murshid introduction", 0, null], ["wazaif", "وظائف و اذکار", "Wazaif and azkar", 0, "wazaif"], ["quran", "قرآنِ مجید", "Quran", 0, null], ["hadith", "کتبِ حدیث", "Hadith books", 0, null], ["meet", "ملاقات و ٹوکن", "Appointments and token", 0, null], ["lib", "اسلامی لائبریری", "Islamic library", 0, "library"], ["av", "آڈیو و ویڈیو بیانات", "Audio and video bayanat", 0, "media"], ["don", "عطیات", "Donations", 0, null], ["ann", "اعلانات و تقریبات", "Announcements", 0, null], ["hl", "حرمین شریفین لائیو", "Haramain live", 0, null], ["ct", "رابطہ", "Contact", 0, null], ["amal", "عملیات (اور روحانی ٹولز کا صفحہ)", "Amaliyat (and the spiritual tools page)", 0, "amaliyat"], ["bayat", "بیعت", "Bayat", 0, "bayat"], ["gal", "مرشد کی گیلری", "Murshid gallery", 0, "gallery"], ["taw", "تعویذات", "Taweezat", 0, "taweezat"], ["track", "نماز ٹریکر", "Namaz tracker", 0, null], ["pray", "نماز کے اوقات", "Prayer times", 0, null], ["qibla", "قبلہ", "Qibla", 0, null], ["tsb", "تسبیح", "Tasbeeh", 0, null], ["na", "اسماءُ الحسنیٰ", "Asma-ul-Husna", 0, null], ["nn", "اسمائے نبی ﷺ", "Asma-un-Nabi", 0, null], ["dua", "دعائیں", "Duas", 0, null], ["ib", "عبادات و ارکانِ دین", "Ibadaat", 0, null], ["zk", "زکوٰۃ کیلکولیٹر", "Zakat calculator", 0, null], ["hm", "حمدِ باری تعالیٰ", "Hamd", 0, null], ["nt", "نعتِ رسول ﷺ", "Naat", 0, null], ["sr", "سیرتِ نبوی ﷺ", "Seerah", 0, null], ["rb", "چالیس رَبَّنَا دعائیں", "40 Rabbana duas", 0, null], ["qa", "قصص الانبیاء", "Stories of the Prophets", 0, null], ["fa", "فتاویٰ (فقہِ حنفی)", "Fatawa (Hanafi)", 0, null], ["ij", "اجازت و ماخذ", "Source / Ijazat", 0, null], ["ar", "اسلامی مضامین", "Islamic Articles", 0, null], ["tb", "تعبیرُ الرؤیا", "Dream interpretation", 0, null], ["rh_hor", "لائیو ہوروسکوپ", "Live Horoscope", 0, null], ["rh_abj", "ابجد کیلکولیٹر", "Abjad calculator", 0, null], ["rh_num", "علم الاعداد", "Numerology", 0, null], ["rh_sa", "سیاروں کے اوقات", "Planetary hours", 0, null], ["rh_tal", "موجودہ وقت کا چارٹ", "Current time chart", 0, null], ["rh_cal", "سیاروں کا کیلنڈر", "Planetary calendar", 0, null], ["rh_man", "منازلِ قمر", "Lunar mansions", 0, null], ["rh_shq", "قمر در عقرب/ثور", "Moon in Taurus / Scorpio", 0, null], ["rh_shh", "شرف و ہبوط", "Exaltation and fall", 0, null], ["rh_ecl", "گرہن", "Eclipses", 0, null], ["rh_rij", "رجال الغیب", "Rijal-ul-Ghaib", 0, null], ["rh_tash", "روحانی تجزیہ (ابجد)", "Spiritual analysis (abjad)", 0, null], ["rh_rish", "موافقت", "Compatibility", 0, null], ["rh_mast", "ماسٹر رپورٹ", "Master report", 0, null]]; // [id, Urdu, English, premium by default (1/0), data section it also hides from the public file]
const SEC_PAGE = { silsila: 'wazaif', rh_notes: 'amal', rh_unsar: 'amal', rh_report: 'amal' }; for (const p of PAGES) if (p[4]) SEC_PAGE[p[4]] = p[0];
const LOCKABLE = ['wazaif', 'silsila', 'amaliyat', 'bayat', 'taweezat', 'gallery', 'media', 'library', 'rh_notes', 'rh_unsar', 'rh_report']; // sections that members-only mode can hide from the public file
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
const FILE_RE = /^\/f\/[a-f0-9]{32}\.(mp3|aac|m4a|ogg|wav|flac|pdf|mp4|webm)$/;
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
    for (const k of ['inst', 'no', 'lang', 'madhab', 'date', 'imported', 'perm', 'eid', 'hash']) { const v = str(x[k], 300, `${L} ${k}`); if (v) o[k] = v; }
    const lk = url(x.link, L + ' original link'); if (lk) o.link = lk;
    const qn = str(x.question, 20000, L + ' question', { multi: true }), an = str(x.answer, 40000, L + ' answer', { multi: true }), rf = str(x.refs, 3000, L + ' references', { multi: true }), rg = str(x.rights, 500, L + ' rights status');
    if (qn) o.question = qn; if (an) o.answer = an; if (rf) o.refs = rf; if (rg) o.rights = rg;
    const ct = str(x.content_type, 20, L + ' content type') || ((qn || an) ? 'full_text' : (o.link ? 'link_only' : '')); if (ct && !['full_text', 'link_only'].includes(ct)) throw new VErr(`${L}: content type must be full_text or link_only`); if (ct) o.content_type = ct;
    if (ct === 'full_text') { if (!qn || !an) throw new VErr(`${L}: a full_text fatwa needs both the question and the answer`); if (!/^permitted/i.test(rg)) throw new VErr(`${L}: full text may only be stored when rights status starts with "permitted" (name who gave the permission)`); if (!lk || !o.inst) throw new VErr(`${L}: full text needs the original link and the institution`); }
    if (ct === 'link_only' && (qn || an)) throw new VErr(`${L}: a link_only record must not contain the question/answer text`);
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    if (needSrc && (o.ar || o.ur || o.en) && !o.src) throw new VErr(`${L}: a source (book name and page) is required for this text`);
    if (!needSrc && (o.ar || o.ur || o.en) && !o.poet && !o.src) throw new VErr(`${L}: give the poet/author name or a source`);
    return o; });
}

// ---- Qasas ul Anbiya library (sub-menu inside the existing Qasas menu). Only status "pub" reaches the app. Nothing is pre-filled: texts come from the admin / reviewed sources.
const ANB_TOPICS = ['story', 'nasab', 'wiladat', 'nubuwwat', 'dawat', 'qaum', 'quran', 'moajzat', 'duas', 'wafat', 'asbaq', 'ikhtilaf', 'refs'];
const ANB_NAMES = [['آدم', 'Adam'], ['ادریس', 'Idris'], ['نوح', 'Nuh'], ['ہود', 'Hud'], ['صالح', 'Salih'], ['ابراہیم', 'Ibrahim'], ['لوط', 'Lut'], ['اسماعیل', 'Ismail'], ['اسحاق', 'Ishaq'], ['یعقوب', 'Yaqub'], ['یوسف', 'Yusuf'], ['ایوب', 'Ayyub'], ['شعیب', 'Shuaib'], ['موسیٰ', 'Musa'], ['ہارون', 'Harun'], ['ذوالکفل', 'Dhul-Kifl'], ['داؤد', 'Dawud'], ['سلیمان', 'Sulaiman'], ['الیاس', 'Ilyas'], ['الیسع', 'Alyasa'], ['یونس', 'Yunus'], ['زکریا', 'Zakariyya'], ['یحییٰ', 'Yahya'], ['عیسیٰ', 'Isa']];
const ANB_DEFAULT = () => ANB_NAMES.map(([u, e]) => ({ name_ur: 'حضرت ' + u + ' علیہ السلام', name_en: 'Prophet ' + e + ' (peace be upon him)', st: 'draft' })).concat([{ name_ur: 'حضرت محمد مصطفیٰ صلی اللہ علیہ وسلم', name_en: 'Prophet Muhammad (peace and blessings be upon him)', st: 'draft' }]);
function anbiya(v) {
  const seen = new Set();
  return arr(v, 60, 'Prophets').map((x, i) => { x = obj(x, 'Item'); const L = `Prophet chapter #${i + 1}`;
    const o = { name_ur: str(x.name_ur, 200, L + ' name (Urdu)'), name_en: str(x.name_en, 200, L + ' name (English)'), intro_ur: str(x.intro_ur, 2000, L + ' intro (Urdu)', { multi: true }), intro_en: str(x.intro_en, 2000, L + ' intro (English)', { multi: true }) };
    if (!o.name_ur && !o.name_en) throw new VErr(`${L}: a name is required`);
    const key = (o.name_ur || o.name_en).replace(/\s+/g, ' ').toLowerCase(); if (seen.has(key)) throw new VErr(`${L}: duplicate chapter "${o.name_ur || o.name_en}"`); seen.add(key);
    for (const t of ANB_TOPICS) for (const l of ['ur', 'en']) { const val = str(x[t + '_' + l], 60000, `${L} ${t} (${l})`, { multi: true }); if (val) o[t + '_' + l] = val; }
    const ay = str(x.ayat, 120000, L + ' Quran verses', { multi: true }); if (ay) { ay.split('\n').map((z) => z.trim()).filter(Boolean).forEach((ln, j) => { const ref = ln.split('|')[0].trim(); if (!/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ref)) throw new VErr(`${L}, verse line ${j + 1}: start with the reference like 2:30 or 2:30-33, then | Arabic | Urdu | English`); }); o.ayat = ay; }
    const ah = str(x.ahadees, 120000, L + ' hadith', { multi: true }); if (ah) { ah.split('\n').map((z) => z.trim()).filter(Boolean).forEach((ln, j) => { const p = ln.split('|').map((z) => z.trim()); if (p.length < 4 || !p[0] || !p[1]) throw new VErr(`${L}, hadith line ${j + 1}: write  Book | Hadith number | Grade | Urdu | English  (book and number are required; nothing is invented)`); }); o.ahadees = ah; }
    o.st = ['draft', 'pub', 'off'].includes(x.st) ? x.st : 'draft'; if (x.verified === true) o.verified = true;
    if (o.st === 'pub' && !o.verified) throw new VErr(`${L}: tick "Reviewed by an aalim" before publishing`);
    return o; });
}

// ---- Islamic content verification: religious items reach the app only when a human reviewer verified them and a publisher published them.
const VSECS = ['fatawa', 'wazaif', 'amaliyat', 'chehal_hadees', 'taweezat', 'duas'];
const VSTAT = ['pending', 'review', 'verified', 'rejected', 'published', 'legacy'];
const VSRC = ['book', 'author', 'publisher', 'edition', 'vol', 'page', 'no', 'chapter', 'grade', 'muhaddith', 'ruling', 'topic', 'mufti', 'ref', 'surah', 'ayah'];
const vfp = (it) => { const { on, ...r } = it || {}; return require('node:crypto').createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 12); };
function verification(v) { v = obj(v || {}, 'Verification'); const src = obj(v.items || {}, 'Verification items'), items = {}; const keys = Object.keys(src); if (keys.length > 30000) throw new VErr('Too many verification records');
  for (const k of keys) { if (!/^[a-z_]{3,20}:[a-f0-9]{12}$/.test(k) || !VSECS.includes(k.split(':')[0])) continue; const r = obj(src[k], 'Verification record'); if (!VSTAT.includes(r.vs)) throw new VErr('Verification: invalid status'); const s2 = {}; const sr = obj(r.src || {}, 'Verification source'); for (const f of VSRC) if (sr[f] !== undefined && String(sr[f]) !== '') s2[f] = str(sr[f], 500, 'Verification ' + f);
    items[k] = { vs: r.vs, by: str(r.by || '', 60, 'by'), at: Number(r.at) || 0, note: str(r.note || '', 500, 'note'), src: s2, hist: arr(r.hist || [], 30, 'history').map((h) => ({ vs: VSTAT.includes(h && h.vs) ? h.vs : 'pending', by: str((h && h.by) || '', 60, 'by'), at: Number(h && h.at) || 0 })) }; }
  return { base: !!v.base, items }; }

const SECTIONS = {
  daily_message: (v) => bi(v, 3000, 'Daily message'),
  verification: (v) => verification(v),
  // maintenance mode and force update: both OFF by default. The app shows a full-screen notice only when switched on here and published.
  app_control: (v) => { v = obj(v || {}, 'App control'); const m = obj(v.maintenance || {}, 'Maintenance'), f = obj(v.force_update || {}, 'Force update'); const mv = str(f.min_version || '', 20, 'Minimum version'); if (mv && !/^\d{1,4}(\.\d{1,4}){0,3}$/.test(mv)) throw new VErr('Minimum version must look like 1.2.3');
    if (f.on === true && !mv) throw new VErr('Force update needs a minimum version');
    return { maintenance: { on: m.on === true, ur: str(m.ur || '', 600, 'Maintenance message (Urdu)', { multi: true }), en: str(m.en || '', 600, 'Maintenance message (English)', { multi: true }) }, force_update: { on: f.on === true, min_version: mv, ur: str(f.ur || '', 600, 'Update message (Urdu)', { multi: true }), en: str(f.en || '', 600, 'Update message (English)', { multi: true }) } }; },
  khanqah: (v) => bi(v, 12000, 'About Khanqah'),
  bank: (v) => bi(v, 3000, 'Bank details'),
  murshid: (v) => ({ bio: bi(obj(v, 'Murshid').bio, 12000, 'Murshid biography') }),
  wazaif: (v) => arr(v, 300, 'Wazaif').map((w, i) => { w = obj(w, 'Wazifa'); const L = `Wazifa #${i + 1}`;
    const o = { title_ur: str(w.title_ur, 200, L + ' title (Urdu)'), title_en: str(w.title_en, 200, L + ' title (English)'), arabic: str(w.arabic, 8000, L + ' Arabic', { multi: true }), ur: str(w.ur, 5000, L + ' Urdu', { multi: true }), en: str(w.en, 5000, L + ' English', { multi: true }), ref: str(w.ref, 500, L + ' source'), verified: w.verified === true }; { const au = url(w.audio, L + ' audio', { allowFile: true }); if (au) o.audio = au; }
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    if (o.verified && !o.ref) throw new VErr(`${L}: a verified wazifa must name its source/ijazat`);
    return o; }),
  library_categories: (v) => catList(v, 'Library category'),
  media_categories: (v) => catList(v, 'Media category'),
  library: (v) => arr(v, 3000, 'Library').map((x, i) => { x = obj(x, 'Book'); const L = `Book #${i + 1}`;
    const o = { title: str(x.title, 200, L + ' title', { req: true }), category: str(x.category, 100, L + ' category'), author: str(x.author, 200, L + ' author'), url: url(x.url, L + ' link', { req: true, allowFile: true }) };
    const fl = str(x.file, 200, L + ' file name'); if (fl) o.file = fl; const fr = str(x.from, 1000, L + ' source'); if (fr) o.from = fr; if (x.premium === true) o.premium = true; const sz = Number(x.size); if (Number.isFinite(sz) && sz > 0) o.size = Math.round(sz);
    return o; }),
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
    for (const k of ['eid', 'hash', 'kind', 'rights']) { const v = str(x[k], 300, `${L} ${k}`); if (v) o[k] = v; }
    const lk = url(x.link, L + ' original link'); if (lk) o.link = lk;
    if (o.kind && !['quran', 'sunnah'].includes(o.kind)) throw new VErr(`${L}: kind must be quran or sunnah`);
    if (!o.ref && !o.ar && !o.link) throw new VErr(`${L}: give a Quran reference (e.g. 2:201), the Arabic text, or an original link`);
    if (o.ar && !o.ref && !o.src) throw new VErr(`${L}: Arabic text without a Quran reference needs its source (hadith book and number)`);
    return o; }),
  ibadat_groups: (v) => catList(v, 'Ibadaat section'),
  ibadat: (v) => arr(v, 2000, 'Ibadaat').map((x, i) => { x = obj(x, 'Topic'); const L = `Ibadaat topic #${i + 1}`;
    const ref = str(x.ref, 20, L + ' Quran reference'); if (ref && !/^\d{1,3}:\d{1,3}(-\d{1,3})?$/.test(ref)) throw new VErr(`${L}: Quran reference must look like 1:1-7`);
    const o = { group: str(x.group, 100, L + ' section', { req: true }), title_ur: str(x.title_ur, 200, L + ' title (Urdu)'), title_en: str(x.title_en, 200, L + ' title (English)'), ref, ar: str(x.ar, 8000, L + ' Arabic', { multi: true }), ur: str(x.ur, 20000, L + ' Urdu text', { multi: true }), en: str(x.en, 20000, L + ' English text', { multi: true }), src: str(x.src, 300, L + ' source') };
    if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`);
    // optional, added later (old topics have none of these and stay exactly as they were): stable key, explanation, hidden/draft, needs-scholar-review
    const key = str(x.key, 80, L + ' key'); if (key) { if (!/^[a-z0-9_.-]{1,80}$/.test(key)) throw new VErr(`${L}: key may only use a-z 0-9 _ . -`); o.key = key; }
    const eu = str(x.ex_ur, 20000, L + ' explanation (Urdu)', { multi: true }), ee = str(x.ex_en, 20000, L + ' explanation (English)', { multi: true }); if (eu) o.ex_ur = eu; if (ee) o.ex_en = ee;
    const su = str(x.sub_ur, 100, L + ' sub-category (Urdu)'), se = str(x.sub_en, 100, L + ' sub-category (English)'); if (su) o.sub_ur = su; if (se) o.sub_en = se;
    const au = url(x.audio, L + ' audio', { allowFile: true }), im = url(x.img, L + ' image'); if (au) o.audio = au; if (im) o.img = im;
    if (x.on === false) o.on = false; if (x.rv === true) o.rv = true;
    return o; }),
  hamd_groups: (v) => catList(v, 'Hamd section'),
  naat_groups: (v) => catList(v, 'Naat section'),
  seerat_groups: (v) => catList(v, 'Seerat section'),
  hamd: (v) => sxList(v, 'Hamd', false),
  naat: (v) => sxList(v, 'Naat', false),
  seerat: (v) => sxList(v, 'Seerat', true),
  rabbana: (v) => sxList(v, 'Rabbana dua', true), rabbana_groups: (v) => catList(v, 'Rabbana section'),
  ijazat: (v) => sxList(v, 'Ijazat', true), ijazat_groups: (v) => catList(v, 'Ijazat section'), articles: (v) => sxList(v, 'Articles', true), articles_groups: (v) => catList(v, 'Articles section'),
  qasas: (v) => sxList(v, 'Qasas', true), qasas_groups: (v) => catList(v, 'Qasas section'),
  anbiya,
  fatawa: (v) => sxList(v, 'Fatawa', true), fatawa_groups: (v) => catList(v, 'Fatawa section'),
  tabeer: (v) => sxList(v, 'Tabeer', true), tabeer_groups: (v) => catList(v, 'Tabeer section'),
  protect: (v) => { v = obj(v, 'Content protection'); const prem = {}, locks = {}; // premium switch per page; a page's data section is hidden from the public file whenever its page is premium
    for (const p of PAGES) prem['prem_' + p[0]] = v['prem_' + p[0]] === undefined ? p[3] === 1 : v['prem_' + p[0]] === true;
    for (const p of PAGES) if (p[0].startsWith('rh_')) prem['prem_' + p[0]] = prem.prem_amal === true; // the spiritual tools inside Amaliyat follow Amaliyat: one switch
    for (const s of LOCKABLE) locks['lock_' + s] = prem['prem_' + SEC_PAGE[s]] === true;
    const on = (k) => v[k] === true, def = (k) => v[k] !== false; // *_on / wm_move default to ON
    const num = (k, lo, hi, d, label) => { const n = v[k] == null || v[k] === '' ? d : Number(v[k]); if (!Number.isInteger(n) || n < lo || n > hi) throw new VErr(`Content protection: ${label} must be a whole number from ${lo} to ${hi}`); return n; };
    return { allow_screenshot: on('allow_screenshot'), allow_select: on('allow_select'), allow_copy: on('allow_copy'), allow_longpress: on('allow_longpress'), allow_image_download: on('allow_image_download'), allow_audio_download: on('allow_audio_download'), allow_video_download: on('allow_video_download'), allow_cast: on('allow_cast'), allow_pdf_download: on('allow_pdf_download'), allow_print: on('allow_print'), allow_share: on('allow_share'),
      wm_on: on('wm_on'), wm: str(v.wm, 200, 'Watermark text'), wm_opacity: num('wm_opacity', 3, 30, 9, 'watermark strength'), wm_move: def('wm_move'), wm_user: on('wm_user'), members_on: v.members_on !== false, ...prem, ...locks, premium_name_ur: str(v.premium_name_ur, 80, 'Premium name (Urdu)'), premium_name_en: str(v.premium_name_en, 80, 'Premium name (English)'), premium_price: str(v.premium_price, 80, 'Premium price text'), premium_info_ur: str(v.premium_info_ur, 600, 'Premium details (Urdu)', { multi: true }), premium_info_en: str(v.premium_info_en, 600, 'Premium details (English)', { multi: true }), premium_wa: str(v.premium_wa, 20, 'Premium WhatsApp number'),
      copyright_on: def('copyright_on'), copyright: str(v.copyright, 300, 'Copyright footer'), expire_days: num('expire_days', 0, 3650, 0, 'expiry days'),
      app_lock: on('app_lock'), lock_msg_ur: str(v.lock_msg_ur, 300, 'Lock message (Urdu)'), lock_msg_en: str(v.lock_msg_en, 300, 'Lock message (English)') }; },
  rh_notes: (v) => arr(v, 600, 'Ruhaniyat notes').map((x, i) => { x = obj(x, 'Note'); const L = `Note #${i + 1}`;
    const o = { k: str(x.k, 80, L + ' key'), ur: str(x.ur, 8000, L + ' text (Urdu)', { multi: true }), en: str(x.en, 8000, L + ' text (English)', { multi: true }), src: str(x.src, 300, L + ' source') };
    if (!/^[a-z]+(-[a-z0-9]+)*$/.test(o.k)) throw new VErr(`${L}: key must look like manzil-1, burj-0, adad-5, hour-Sun, rijal-12, rishta-fire-water`);
    if (!o.ur && !o.en) throw new VErr(`${L}: text is required`);
    return o; }),
  rh_unsar: (v) => arr(v, 8, 'Letter elements').map((x, i) => { x = obj(x, 'Element'); const L = `Element #${i + 1}`;
    const o = { k: str(x.k, 10, L + ' key'), letters: str(x.letters, 60, L + ' letters'), ur: str(x.ur, 4000, L + ' text (Urdu)', { multi: true }), en: str(x.en, 4000, L + ' text (English)', { multi: true }), src: str(x.src, 300, L + ' source') };
    if (!['fire', 'air', 'water', 'earth'].includes(o.k)) throw new VErr(`${L}: key must be fire, air, water or earth`);
    o.letters = o.letters.replace(/[^\u0600-\u06FF]/g, '');
    if (!o.letters) throw new VErr(`${L}: letters are required`);
    return o; }),
  rh_report: (v) => { const KEYS = ["adad_tafseel", "shakhsiyat", "mental", "emotional", "decision", "leadership", "strength", "weakness", "mistakes", "hidden_talent", "learning", "career", "communication", "business", "job", "unsuitable_career", "financial", "investment", "marriage", "relationship", "family", "friendship", "health", "food", "sleep", "self_improvement", "life_mission", "daily", "monthly", "professional_summary", "lucky_color", "unlucky_color", "lucky_day", "unlucky_day", "lucky_stone", "unlucky_stone", "lucky_number", "unlucky_number", "lucky_direction", "unlucky_direction"]; const seen = new Set(); return arr(v, 9, 'Report').map((x, i) => { x = obj(x, 'Report'); const L = `Report #${i + 1}`;
    const n = Number(x.n); if (!Number.isInteger(n) || n < 1 || n > 9) throw new VErr(`${L}: number must be 1 to 9`);
    if (seen.has(n)) throw new VErr(`${L}: number ${n} is already used`); seen.add(n);
    const o = { n, src: str(x.src, 300, L + ' source') };
    for (const k of KEYS) o[k] = str(x[k], 3000, `${L} ${k}`, { multi: true });
    return o; }); },
  daily_messages: (v) => arr(v, 500, 'Daily messages').map((x, i) => { x = obj(x, 'Daily message'); const o = { ur: str(x.ur, 1500, `Daily message #${i + 1} (Urdu)`, { multi: true }), en: str(x.en, 1500, `Daily message #${i + 1} (English)`, { multi: true }), source_ur: str(x.source_ur, 300, `Daily message #${i + 1} source (Urdu)`), source_en: str(x.source_en, 300, `Daily message #${i + 1} source (English)`) }; if (x.on === false) o.on = false; if (!o.ur && !o.en) throw new VErr(`Daily message #${i + 1}: text is required`); return o; }),
  faq: (v) => arr(v, 1000, 'FAQ').map((x, i) => { x = obj(x, 'FAQ'); const L = `FAQ #${i + 1}`;
    const o = { q_ur: str(x.q_ur, 500, L + ' question (Urdu)'), q_en: str(x.q_en, 500, L + ' question (English)'), a_ur: str(x.a_ur, 8000, L + ' answer (Urdu)', { multi: true }), a_en: str(x.a_en, 8000, L + ' answer (English)', { multi: true }) };
    if (!o.q_ur && !o.q_en) throw new VErr(`${L}: a question is required`);
    if (!o.a_ur && !o.a_en) throw new VErr(`${L}: an answer is required`);
    // optional, added later: category (Urdu / English) and an off switch. Old records have neither and stay exactly as they were.
    const cu = str(x.cat_ur, 120, L + ' category (Urdu)'), ce = str(x.cat_en, 120, L + ' category (English)'); if (cu) o.cat_ur = cu; if (ce) o.cat_en = ce;
    if (x.on === false) o.on = false;
    return o; }),
  haramain_live: (v) => arr(v, 12, 'Haramain live').map((x, i) => { x = obj(x, 'Stream'); const L = `Stream #${i + 1}`; const o = { place: ['makkah', 'madinah', 'other'].includes(x.place) ? x.place : 'other', title_ur: str(x.title_ur, 120, L + ' title (Urdu)'), title_en: str(x.title_en, 120, L + ' title (English)'), url: url(x.url, L + ' link', { req: true }), note_ur: str(x.note_ur, 400, L + ' note (Urdu)', { multi: true }), note_en: str(x.note_en, 400, L + ' note (English)', { multi: true }) }; if (!o.title_ur && !o.title_en) throw new VErr(`${L}: a title is required`); return o; }),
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
      return { t: str(s.t, 200, `${L} step #${j + 1} title`, { req: true }), n, ...(str(s.x, 12000, `${L} step #${j + 1} text`, { multi: true }) ? { x: str(s.x, 12000, 'text', { multi: true }) } : {}), ...(s.chk === true ? { chk: true } : {}), ...(url(s.audio, `${L} step #${j + 1} audio`, { allowFile: true }) ? { audio: url(s.audio, 'audio', { allowFile: true }) } : {}) }; }) }; }),
  arabic_audio: (v) => { const seen = new Set(); return arr(v, 400, 'Arabic audio').map((x, i) => { x = obj(x, 'Audio'); const L = `Audio #${i + 1}`; const key = str(x.key, 12, L + ' key', { req: true }); if (!/^(s([1-9]|[1-9]\d|10\d|11[0-4])|z[a-z0-9_-]{1,10})$/i.test(key)) throw new VErr(`${L}: key must be s1..s114 (surah number) or z<id> (zikar)`); if (seen.has(key)) throw new VErr(`${L}: a second audio for "${key}" - one audio per item`); seen.add(key); const au = url(x.audio, L + ' audio', { req: true, allowFile: true }); const o = { key, audio: au }; if (x.on === false) o.on = false; return o; }); },
  // "Check for updates" in the app compares the installed version with this. Empty version = nothing announced (the app then says so honestly).
  app_update: (v) => { v = obj(v, 'App update'); const ver = str(v.version, 20, 'Latest version'); if (ver && !/^\d+(\.\d+){0,3}$/.test(ver)) throw new VErr('Latest version must look like 1.2.3 (numbers and dots only)');
    let build = 0; if (v.build !== undefined && v.build !== null && String(v.build).trim() !== '') { build = Number(v.build); if (!Number.isInteger(build) || build < 0 || build > 9999999) throw new VErr('Latest build number must be a whole number'); }
    return { version: ver, build, url: url(v.url, 'Update link'), note_ur: str(v.note_ur, 1000, 'Update note (Urdu)'), note_en: str(v.note_en, 1000, 'Update note (English)') }; },
  audio_cfg: (v) => { v = obj(v, 'Audio settings'); return { surah_cdn: v.surah_cdn === true }; },
  amaliyat: (v) => infoList(v, 'Amaliyat'),
  bayat: (v) => infoList(v, 'Bayat'),
  taweezat: (v) => taweezList(v), taweezat_groups: (v) => catList(v, 'Taweezat section'),
  bank_accounts: (v) => arr(v, 50, 'Bank accounts').map((x, i) => { x = obj(x, 'Account'); const L = `Account #${i + 1}`; return { label: bi(x.label, 120, L + ' label'), bank: str(x.bank, 120, L + ' bank'), title: str(x.title, 160, L + ' account title'), no: str(x.no, 80, L + ' account number'), iban: str(x.iban, 60, L + ' IBAN'), branch: str(x.branch, 120, L + ' branch'), note: bi(x.note, 500, L + ' note'), on: x.on !== false }; }),
  donation_purposes: (v) => arr(v, 30, 'Donation purposes').map((x, i) => { x = obj(x, 'Purpose'); const L = `Purpose #${i + 1}`; return { ur: str(x.ur, 120, L + ' (Urdu)'), en: str(x.en, 120, L + ' (English)') }; }).filter((x) => x.ur || x.en),
  gallery: (v) => arr(v, Infinity, 'Gallery').map((g, i) => { g = obj(g, 'Photo'); return { u: url(g.u, `Photo #${i + 1}`, { req: true, allowMedia: true }), c: bi(g.c, 300, `Photo #${i + 1} caption`) }; }),
  quran_tr: (v) => { const s = str(v, 40, 'Quran translation edition', { req: true }); if (!/^[a-z]{2}\.[a-z0-9]+$/.test(s)) throw new VErr('Quran translation edition: format like ur.jalandhry'); return s; },
  // Chehal Hadees: its own menu (inside the Rabbana page) with its own settings and hadith list
  // Audio duas: a menu card in "Prayer and daily worship". Items stay hidden (on:false) until the admin publishes them.
  audio_duas_cfg: (v) => { v = obj(v, 'Audio duas menu'); return { on: v.on !== false, ur: str(v.ur, 100, 'Menu name (Urdu)') || 'آڈیو دعائیں', en: str(v.en, 100, 'Menu name (English)') || 'Audio Duas', icon: str(v.icon, 8, 'Icon') || '🎧', desc_ur: str(v.desc_ur, 20000, 'Description (Urdu)', { multi: true }), desc_en: str(v.desc_en, 20000, 'Description (English)', { multi: true }) }; },
  audio_duas: (v) => arr(v, 500, 'Audio duas').map((x, i) => { x = obj(x, 'Audio dua'); const L = `Audio dua #${i + 1}`;
    const o = { title_ur: str(x.title_ur, 200, L + ' title (Urdu)'), title_en: str(x.title_en, 200, L + ' title (English)'), ar: str(x.ar, 8000, L + ' Arabic', { multi: true }), ur: str(x.ur, 5000, L + ' Urdu', { multi: true }), en: str(x.en, 5000, L + ' English', { multi: true }), src: str(x.src, 500, L + ' source') };
    const au = url(x.audio, L + ' audio', { allowFile: true }); if (au) o.audio = au; if (x.on === false) o.on = false;
    if (!o.title_ur && !o.title_en && !o.ar) throw new VErr(`${L}: a title (or the Arabic text) is required`); return o; }),
  chehal_hadees_cfg: (v) => { v = obj(v, 'Chehal Hadees menu'); const o = Number(v.order); return { on: v.on !== false, ur: str(v.ur, 100, 'Menu name (Urdu)') || 'چالیس حدیث', en: str(v.en, 100, 'Menu name (English)') || 'Chehal Hadees', order: Number.isFinite(o) ? Math.max(-99, Math.min(99, Math.trunc(o))) : 1, icon: str(v.icon, 8, 'Icon') || '📜', desc_ur: str(v.desc_ur, 20000, 'Description (Urdu)', { multi: true }), desc_en: str(v.desc_en, 20000, 'Description (English)', { multi: true }) }; },
  chehal_hadees: (v) => arr(v, 500, 'Hadith list').map((x, i) => { x = obj(x, 'Hadith'); const L = `Hadith #${i + 1}`;
    const o = { ar: str(x.ar, 8000, L + ' Arabic', { multi: true }), ur: str(x.ur, 20000, L + ' Urdu', { multi: true }), en: str(x.en, 20000, L + ' English', { multi: true }), book: str(x.book, 200, L + ' book'), chapter: str(x.chapter, 200, L + ' chapter'), number: str(x.number, 40, L + ' number'), src: str(x.src, 300, L + ' source') };
    if (!o.ar && !o.ur && !o.en) throw new VErr(`${L}: the hadith needs some text (Arabic, Urdu or English)`);
    const au = url(x.audio, L + ' audio', { allowFile: true }); if (au) o.audio = au; if (x.on === false) o.on = false; return o; }),
  // global Hijri day adjustment (moon-sighting difference). Used by the app as the default for users who have not chosen their own.
  hijri_settings: (v) => { v = obj(v, 'Hijri settings'); const raw = v.adjust; const a = raw === '' || raw === undefined || raw === null ? 0 : Number(raw);
    if (!Number.isInteger(a) || a < -3 || a > 3) throw new VErr('Hijri adjustment must be a whole number from -3 to +3 days'); return { on: v.on === true, adjust: a, note: str(v.note, 300, 'Note'), maghrib: v.maghrib !== false }; },
  hijri_anchors: (v) => (arr(v, 200, 'Hijri anchors').map((a, i) => { a = obj(a, 'Anchor'); const g = dateStr(a.g, `Anchor #${i + 1} date`); const y = Number(a.y), m = Number(a.m);
    if (!g) throw new VErr(`Anchor #${i + 1}: date required`);
    if (!Number.isInteger(y) || y < 1400 || y > 1600) throw new VErr(`Anchor #${i + 1}: year 1400-1600`);
    if (!Number.isInteger(m) || m < 1 || m > 12) throw new VErr(`Anchor #${i + 1}: month 1-12`);
    return { g, y, m }; }).sort((a, b) => (a.g < b.g ? -1 : 1))),
};
// Sanity check for Hijri month starts: official starts already known to the app (Ruet-e-Hilal) take part, so a wrong date cannot slip in.
const HIJRI_KNOWN = [{ g: '2026-10-13', y: 1448, m: 5 }, { g: '2026-11-12', y: 1448, m: 6 }];
function hijriAnchorsCheck(list) { const idx = (a) => a.y * 12 + a.m, day = (g) => Date.parse(g + 'T00:00:00Z') / 864e5;
  const all = [...HIJRI_KNOWN]; for (const a of list) { const k = all.find((x) => idx(x) === idx(a)); if (k) { if (k.g !== a.g) throw new VErr(`Hijri anchor ${a.g} (month ${a.m}/${a.y}) conflicts with the official start of that month (${k.g}). A month start is the date of its 1st day: check the date and the month number.`); } else all.push(a); }
  all.sort((x, y) => (x.g < y.g ? -1 : 1)); for (let i = 1; i < all.length; i++) { const dm = idx(all[i]) - idx(all[i - 1]), dd = day(all[i].g) - day(all[i - 1].g); if (dm < 1 || dd < 29 * dm || dd > 30 * dm) throw new VErr(`Hijri anchors ${all[i - 1].g} (month ${all[i - 1].m}) and ${all[i].g} (month ${all[i].m}) cannot both be right: ${dd} days between them for ${dm} month(s). A Hijri month has 29 or 30 days.`); } return list; }
function catList(v, name) { const seen = new Set(); return arr(v, 100, name).map((c, i) => { c = obj(c, 'Category'); const L = `${name} #${i + 1}`;
  const o = { id: str(c.id, 40, L + ' id', { req: true }), ur: str(c.ur, 100, L + ' name (Urdu)'), en: str(c.en, 100, L + ' name (English)') };
  if (!/^[a-z0-9_-]{1,40}$/.test(o.id)) throw new VErr(`${L}: invalid id`);
  if (seen.has(o.id)) throw new VErr(`${L}: duplicate id`); seen.add(o.id);
  if (!o.ur && !o.en) throw new VErr(`${L}: a name is required`);
  return o; }); }
// Safe HTML for taweezat: only a short allow-list of tags, no attributes except dir, no scripts/styles/links/images/events.
const OKTAG = new Set(['b', 'strong', 'i', 'em', 'u', 'p', 'br', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'blockquote', 'hr', 'div', 'span', 'sup', 'sub', 'table', 'thead', 'tbody', 'tr', 'td', 'th']);
function cleanHtml(h) { h = String(h == null ? '' : h).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|svg|math|form|textarea|select|button|head|title|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
  return h.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (m, tag, attrs) => { tag = tag.toLowerCase(); if (!OKTAG.has(tag)) return ''; if (m[1] === '/') return '</' + tag + '>'; const d = /\bdir\s*=\s*["']?(rtl|ltr)/i.exec(attrs); return '<' + tag + (d ? ' dir="' + d[1].toLowerCase() + '"' : '') + (tag === 'br' || tag === 'hr' ? '/' : '') + '>'; }).replace(/<(?![a-zA-Z\/])/g, '&lt;'); }
function taweezList(v) { return arr(v, 500, 'Taweezat').map((x, i) => { x = obj(x, 'Item'); const L = `Taweezat #${i + 1}`; const o = { h: bi(x.h, 300, L + ' heading'), x: bi(x.x, 12000, L + ' text') };
  if (x.g) { o.g = str(x.g, 40, L + ' category'); if (!/^[a-z0-9_-]{1,40}$/.test(o.g)) throw new VErr(`${L}: invalid category`); }
  const hh = obj(x.html || {}, L + ' html'); const h = { ur: cleanHtml(str(hh.ur, 60000, L + ' html (Urdu)', { multi: true })), en: cleanHtml(str(hh.en, 60000, L + ' html (English)', { multi: true })) }; if (h.ur || h.en) o.html = h; return o; }); }
function infoList(v, name) { return arr(v, 300, name).map((x, i) => { x = obj(x, 'Item'); const L = `${name} #${i + 1}`; return { h: bi(x.h, 300, L + ' heading'), x: bi(x.x, 12000, L + ' text') }; }); }

const DEFAULTS = { verification: { base: false, items: {} }, app_control: { maintenance: { on: false, ur: '', en: '' }, force_update: { on: false, min_version: '', ur: '', en: '' } }, taweezat_groups: [], bank_accounts: [], donation_purposes: [], anbiya: ANB_DEFAULT(), audio_duas: [], audio_duas_cfg: { on: true, ur: 'آڈیو دعائیں', en: 'Audio Duas', icon: '🎧', desc_ur: '', desc_en: '' }, app_update: { version: '', build: 0, url: '', note_ur: '', note_en: '' }, arabic_audio: [], audio_cfg: { surah_cdn: false }, chehal_hadees: [], chehal_hadees_cfg: { on: true, ur: 'چالیس حدیث', en: 'Chehal Hadees', order: 1, icon: '📜', desc_ur: '', desc_en: '' }, hijri_settings: { on: false, adjust: 0, note: '', maghrib: true }, protect: { members_on: true, ...Object.fromEntries(PAGES.map((p) => ['prem_' + p[0], p[3] === 1])), ...Object.fromEntries(LOCKABLE.map((s) => ['lock_' + s, PAGES.find((p) => p[0] === SEC_PAGE[s])[3] === 1])), premium_name_ur: 'پریمیم ممبرشپ', premium_name_en: 'Premium Membership', premium_price: '', premium_info_ur: '', premium_info_en: '', premium_wa: '', allow_screenshot: false, allow_select: false, allow_copy: false, allow_longpress: false, allow_image_download: false, allow_audio_download: false, allow_video_download: false, allow_cast: false, allow_pdf_download: false, allow_print: false, allow_share: false, wm_on: false, wm: '© Copyright 2026-2027, Al-Mustafa Markaz-e-Rohaniyat. All Rights Reserved', wm_opacity: 9, wm_move: true, wm_user: false, copyright_on: true, copyright: '© 2026 المصطفیٰ مرکزِ روحانیت، جملہ حقوق محفوظ ہیں', expire_days: 0, app_lock: false, lock_msg_ur: 'یہ ایپ عارضی طور پر بند ہے۔', lock_msg_en: 'This app is temporarily unavailable.' }, rh_notes: [], rh_unsar: [], rh_report: require('./rh_report_seed.json'), daily_message: { ur: '', en: '' }, khanqah: { ur: '', en: '' }, bank: { ur: '', en: '' }, murshid: { bio: { ur: '', en: '' } }, wazaif: [], library: [], media: [], names_allah: [], names_nabi: [], duas: [], dua_categories: [], ibadat: [], ibadat_groups: [], hamd: [], hamd_groups: [], ijazat: [], ijazat_groups: [], articles: [], articles_groups: [], naat: [], naat_groups: [], seerat: [], seerat_groups: [], rabbana: [], rabbana_groups: [], qasas: [], qasas_groups: [], fatawa: [], fatawa_groups: [], tabeer: [], tabeer_groups: [], faq: [], daily_messages: [], social_links: [{ title: 'Facebook', url: 'https://www.facebook.com/adil.86910' }, { title: 'Facebook page', url: 'https://www.facebook.com/tassawufandislam' }, { title: 'WhatsApp channel', url: 'https://whatsapp.com/channel/0029VaCnr8lEVccFQf4Pph34' }, { title: 'WhatsApp group', url: 'https://chat.whatsapp.com/LVkj6NCOYJkFrL32ws5u7b?s=cl&p=a&iam=2' }], haramain_live: [], zakat_rates: { silver_tola: '', gold_tola: '', updated: '' }, library_categories: [{ id: 'quran', ur: 'قرآنِ مجید', en: 'Holy Quran' }, { id: 'hadith', ur: 'احادیثِ مبارکہ', en: 'Hadith' }, { id: 'duas', ur: 'دعائیں اور اذکار', en: 'Duas & Azkar' }, { id: 'tasawwuf', ur: 'تصوف و روحانیت', en: 'Tasawwuf & Spirituality' }, { id: 'fiqh', ur: 'فقہ و شرعی مسائل', en: 'Fiqh & Islamic Rulings' }, { id: 'wazaif', ur: 'وظائف و اوراد', en: 'Wazaif & Awraad' }, { id: 'seerah', ur: 'سیرت النبی ﷺ', en: 'Seerah' }, { id: 'naat', ur: 'نعت و منقبت', en: 'Naat & Manqabat' }], media_categories: [{ id: 'audio', ur: 'آڈیو بیانات', en: 'Audio Bayanat' }, { id: 'video', ur: 'ویڈیو بیانات', en: 'Video Bayanat' }, { id: 'hikayat', ur: 'حکایات', en: 'Hikayaat' }, { id: 'malfoozat', ur: 'ملفوظات', en: 'Malfoozat' }], menu_forms: { guidance: '12867', meeting: '12867' }, form_links: { guidance: '', meeting: '', bayat: '', contact: '', amaliyat: '', taweezat: '' }, announcements: [], forms: [], silsila: [], amaliyat: [], bayat: [], taweezat: [], gallery: [], quran_tr: 'ur.jalandhry', hijri_anchors: [] };
const NAMES = Object.keys(SECTIONS);
const clean = (name, v) => { if (!SECTIONS[name]) throw new VErr('Unknown section'); return SECTIONS[name](v); };
const cleanAll = (draft) => { const o = {}; for (const n of NAMES) o[n] = clean(n, draft[n] === undefined ? DEFAULTS[n] : draft[n]); return o; };
// final file for the app: gallery images made absolute so the WebView can load them
const build = (draft, baseUrl, opt) => { // opt.keepHidden: used by the backup download so hidden (draft) topics / FAQs are not lost
  const o = cleanAll(draft);
  if (!(opt && opt.keepHidden)) { const V = o.verification; if (V.base) for (const sc of VSECS) o[sc] = o[sc].filter((it) => { const r = V.items[sc + ':' + vfp(it)]; return !!r && (r.vs === 'published' || r.vs === 'legacy'); }); delete o.verification; } // unverified religious items never reach the app
  o.gallery = o.gallery.map((g) => ({ ...g, u: g.u.startsWith('/media/') ? baseUrl.replace(/\/$/, '') + g.u : g.u }));
  const base = String(baseUrl || '').replace(/\/$/, ''); const abs = (v) => typeof v === 'string' ? (FILE_RE.test(v) ? base + v : v) : Array.isArray(v) ? v.map(abs) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, abs(x)])) : v;
  for (const k of ['media', 'library', 'names_allah', 'names_nabi', 'duas', 'hamd', 'naat', 'seerat', 'rabbana', 'qasas', 'fatawa', 'tabeer', 'ijazat', 'articles', 'ibadat', 'chehal_hadees', 'wazaif', 'silsila', 'arabic_audio', 'audio_duas']) o[k] = abs(o[k]);
  if (!(opt && opt.keepHidden)) o.arabic_audio = o.arabic_audio.filter((a) => a.on !== false).map(({ on, ...a }) => a);
  if (Array.isArray(o.anbiya) && !(opt && opt.keepHidden)) o.anbiya = o.anbiya.filter((a) => a.st === 'pub').map(({ st, verified, ...a }) => a); // only reviewed + published chapters reach the app
  if (!(opt && opt.keepHidden)) o.audio_duas = o.audio_duas.filter((d) => d.on !== false).map(({ on, ...d }) => d); // hidden audio duas never reach the app
  if (!(opt && opt.keepHidden)) o.chehal_hadees = o.chehal_hadees.filter((h) => h.on !== false).map(({ on, ...h }) => h); // unpublished hadith never reach the app
  if (Array.isArray(o.ibadat) && !(opt && opt.keepHidden)) o.ibadat = o.ibadat.filter((t) => t.on !== false).map(({ on, ...t }) => t); // hidden / draft topics never reach the app
  if (Array.isArray(o.daily_messages) && !(opt && opt.keepHidden)) o.daily_messages = o.daily_messages.filter((m) => m.on !== false).map(({ on, ...m }) => m); // hidden messages never reach the app
  if (!(opt && opt.keepHidden)) o.faq = o.faq.filter((f) => f.on !== false).map(({ on, ...f }) => f); // switched-off FAQs never reach the app
  if (!o.hijri_anchors.length) delete o.hijri_anchors; // app falls back to its built-in anchors
  return o;
};
const LIB_CATS = [{ id: 'quran', ur: 'قرآنِ مجید', en: 'Holy Quran' }, { id: 'hadith', ur: 'احادیثِ مبارکہ', en: 'Hadith' }, { id: 'duas', ur: 'دعائیں اور اذکار', en: 'Duas & Azkar' }, { id: 'tasawwuf', ur: 'تصوف و روحانیت', en: 'Tasawwuf & Spirituality' }, { id: 'fiqh', ur: 'فقہ و شرعی مسائل', en: 'Fiqh & Islamic Rulings' }, { id: 'wazaif', ur: 'وظائف و اوراد', en: 'Wazaif & Awraad' }, { id: 'seerah', ur: 'سیرت النبی ﷺ', en: 'Seerah' }, { id: 'naat', ur: 'نعت و منقبت', en: 'Naat & Manqabat' }];
module.exports = { VSECS, VSTAT, VSRC, vfp, hijriAnchorsCheck, LIB_CATS, PAGES, LOCKABLE, VErr, SECTIONS, NAMES, DEFAULTS, clean, cleanAll, build };
