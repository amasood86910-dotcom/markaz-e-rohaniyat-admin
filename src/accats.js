'use strict';
// Online Academy: the 8 course categories (a course may also have none). Keys are stored; the labels are shown in the admin and the app.
const CATS = [
  { key: 'quran', ur: 'قرآنی علوم', en: 'Quran Studies' },
  { key: 'fiqh', ur: 'حنفی فقہ', en: 'Hanafi Fiqh' },
  { key: 'hadith', ur: 'علومِ حدیث', en: 'Hadith Studies' },
  { key: 'seerah', ur: 'سیرت و تاریخِ اسلام', en: 'Seerah and Islamic History' },
  { key: 'arabic', ur: 'عربی زبان', en: 'Arabic Language' },
  { key: 'women_children', ur: 'خواتین و بچے', en: 'Women and Children' },
  { key: 'tasawwuf', ur: 'روحانیت و تصوف', en: 'Spirituality and Tasawwuf' },
  { key: 'advanced', ur: 'اعلیٰ اسلامی علوم', en: 'Advanced Islamic Studies' },
];
const KEYS = CATS.map((c) => c.key);
// accepts the key, the English or the Urdu name (any case); '' means no category; returns null when unknown
const find = (v) => { const s = String(v == null ? '' : v).trim().toLowerCase().replace(/[\s-]+/g, '_'); if (!s) return ''; const c = CATS.find((x) => x.key === s || x.en.toLowerCase().replace(/[\s-]+/g, '_') === s || x.ur.replace(/[\s-]+/g, '_') === String(v).trim().replace(/[\s-]+/g, '_')); return c ? c.key : null; };
module.exports = { CATS, KEYS, find };
