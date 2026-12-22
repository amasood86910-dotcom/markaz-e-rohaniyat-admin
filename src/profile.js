'use strict';
// Member profile: the 27 approved fields. Stored in table acct_profiles (+ accounts.name / accounts.phone / accounts.email which already exist) and acct_picture.
// The app draws its form from SCHEMA; the server accepts ONLY these keys and values. Age is never stored: it is calculated from the date of birth.
const O = (a) => a.map(([k, ur, en]) => ({ k, ur, en }));
const LANGS = O([['ur', 'اردو', 'Urdu'], ['pa', 'پنجابی', 'Punjabi'], ['sd', 'سندھی', 'Sindhi'], ['ps', 'پشتو', 'Pashto'], ['bl', 'بلوچی', 'Balochi'], ['sk', 'سرائیکی', 'Saraiki'], ['hk', 'ہندکو', 'Hindko'], ['ks', 'کشمیری', 'Kashmiri'], ['en', 'انگریزی', 'English'], ['ar', 'عربی', 'Arabic'], ['other', 'دیگر', 'Other']]);
const LEVEL4 = O([['none', 'کوئی نہیں', 'None'], ['basic', 'بنیادی', 'Basic'], ['mid', 'درمیانی', 'Intermediate'], ['adv', 'اعلیٰ', 'Advanced']]);
// Locations: suggestions only. Any text may be typed, so a place that is not listed can always be entered.
const LOC = { countries: ['Pakistan', 'India', 'Bangladesh', 'Afghanistan', 'Saudi Arabia', 'United Arab Emirates', 'Qatar', 'Kuwait', 'Oman', 'Bahrain', 'United Kingdom', 'United States', 'Canada', 'Australia', 'Malaysia', 'Turkey', 'Germany', 'France', 'Italy', 'Spain', 'South Africa'],
  provinces: { Pakistan: ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Gilgit-Baltistan', 'Azad Jammu and Kashmir', 'Islamabad Capital Territory'] },
  cities: { Punjab: ['Lahore', 'Faisalabad', 'Rawalpindi', 'Multan', 'Gujranwala', 'Sialkot', 'Bahawalpur', 'Sargodha', 'Sahiwal', 'Jhang', 'Gujrat', 'Sheikhupura', 'Rahim Yar Khan', 'Dera Ghazi Khan', 'Okara'], Sindh: ['Karachi', 'Hyderabad', 'Sukkur', 'Larkana', 'Mirpurkhas', 'Nawabshah'], 'Khyber Pakhtunkhwa': ['Peshawar', 'Mardan', 'Abbottabad', 'Swat', 'Kohat', 'Mansehra', 'Dera Ismail Khan'], Balochistan: ['Quetta', 'Gwadar', 'Turbat', 'Khuzdar', 'Sibi'], 'Gilgit-Baltistan': ['Gilgit', 'Skardu', 'Hunza'], 'Azad Jammu and Kashmir': ['Muzaffarabad', 'Mirpur', 'Kotli', 'Rawalakot'], 'Islamabad Capital Territory': ['Islamabad'] } };
const F = [
  // A. Personal
  { id: 'full_name', sec: 'A', t: 'text', max: 80, ur: 'مکمل نام', en: 'Full name', col: 'accounts.name' },
  { id: 'father_name', sec: 'A', t: 'text', max: 80, ur: 'والد کا نام', en: "Father's name" },
  { id: 'picture', sec: 'A', t: 'picture', ur: 'پروفائل تصویر', en: 'Profile picture' },
  { id: 'dob', sec: 'A', t: 'date', ur: 'تاریخ پیدائش', en: 'Date of birth' },
  { id: 'age', sec: 'A', t: 'auto', ur: 'عمر (خود بخود)', en: 'Age (automatic)' },
  { id: 'gender', sec: 'A', t: 'select', ur: 'جنس (اختیاری)', en: 'Gender (optional)', opts: O([['m', 'مرد', 'Male'], ['f', 'عورت', 'Female']]) },
  { id: 'marital', sec: 'A', t: 'select', ur: 'ازدواجی حیثیت', en: 'Marital status', opts: O([['single', 'غیر شادی شدہ', 'Single'], ['married', 'شادی شدہ', 'Married'], ['widowed', 'بیوہ / رنڈوا', 'Widowed'], ['divorced', 'طلاق یافتہ', 'Divorced']]) },
  { id: 'country', sec: 'A', t: 'loc', max: 60, ur: 'ملک', en: 'Country' },
  { id: 'province', sec: 'A', t: 'loc', max: 60, ur: 'صوبہ', en: 'Province / state' },
  { id: 'city', sec: 'A', t: 'loc', max: 60, ur: 'شہر', en: 'City' },
  { id: 'area', sec: 'A', t: 'text', max: 80, ur: 'علاقہ', en: 'Area' },
  { id: 'mother_tongue', sec: 'A', t: 'select', other: true, ur: 'مادری زبان', en: 'Mother tongue', opts: LANGS },
  { id: 'langs', sec: 'A', t: 'multi', other: true, ur: 'دیگر پسندیدہ زبانیں', en: 'Other preferred languages', opts: LANGS },
  { id: 'contact', sec: 'A', t: 'phone', ur: 'رابطہ نمبر', en: 'Contact number', col: 'accounts.phone' },
  { id: 'whatsapp', sec: 'A', t: 'phone', ur: 'واٹس ایپ نمبر', en: 'WhatsApp number' },
  { id: 'email', sec: 'A', t: 'email', ur: 'ای میل ایڈریس', en: 'Email address', col: 'accounts.email' },
  // B. Education and work
  { id: 'edu_qual', sec: 'B', t: 'select', other: true, ur: 'تعلیمی قابلیت', en: 'Educational qualification', opts: O([['none', 'کوئی رسمی تعلیم نہیں', 'No formal education'], ['primary', 'پرائمری', 'Primary'], ['middle', 'مڈل', 'Middle'], ['matric', 'میٹرک', 'Matric'], ['inter', 'انٹرمیڈیٹ', 'Intermediate'], ['bachelor', 'بیچلر', "Bachelor's"], ['master', 'ماسٹر', "Master's"], ['mphil', 'ایم فل', 'MPhil'], ['phd', 'پی ایچ ڈی', 'PhD'], ['diploma', 'ڈپلومہ / سرٹیفکیٹ', 'Diploma / certificate'], ['other', 'دیگر', 'Other']]) },
  { id: 'edu_current', sec: 'B', t: 'select', other: true, ur: 'موجودہ تعلیم', en: 'Current education', opts: O([['no', 'فی الحال نہیں پڑھ رہا/رہی', 'Not studying now'], ['school', 'اسکول', 'School'], ['college', 'کالج', 'College'], ['university', 'یونیورسٹی', 'University'], ['madrasa', 'مدرسہ / دینی ادارہ', 'Madrasa / religious institute'], ['other', 'دیگر', 'Other']]) },
  { id: 'edu_field', sec: 'B', t: 'text', max: 80, ur: 'شعبہ تعلیم', en: 'Field of education' },
  { id: 'skills', sec: 'B', t: 'multi', other: true, ur: 'پیشہ ورانہ مہارت', en: 'Professional skills', opts: O([['it', 'کمپیوٹر / آئی ٹی', 'Computer / IT'], ['teach', 'تدریس', 'Teaching'], ['med', 'طب / صحت', 'Medicine / health'], ['eng', 'انجینئرنگ', 'Engineering'], ['acc', 'اکاؤنٹنگ', 'Accounting'], ['design', 'ڈیزائن', 'Design'], ['write', 'تحریر / صحافت', 'Writing / media'], ['biz', 'کاروبار', 'Business'], ['agri', 'زراعت', 'Agriculture'], ['trade', 'ہنر / دستکاری', 'Trades / crafts'], ['other', 'دیگر', 'Other']]) },
  { id: 'employment', sec: 'B', t: 'select', detail: true, ur: 'ملازمت یا کاروبار', en: 'Employment or business', opts: O([['job', 'ملازمت', 'Employed'], ['biz', 'اپنا کاروبار', 'Own business'], ['student', 'طالب علم', 'Student'], ['home', 'گھریلو', 'Homemaker'], ['retired', 'ریٹائرڈ', 'Retired'], ['none', 'فی الحال نہیں', 'Not working now'], ['other', 'دیگر', 'Other']]) },
  // C. Religious education
  { id: 'rel_level', sec: 'C', t: 'select', other: true, ur: 'دینی تعلیم کی سطح', en: 'Religious education level', opts: O([['none', 'کوئی نہیں', 'None'], ['basic', 'بنیادی (ناظرہ / بنیادی مسائل)', 'Basic (Nazra / basic rulings)'], ['hifz', 'حفظِ قرآن', 'Hifz of the Quran'], ['dars', 'درسِ نظامی (جاری / ادھورا)', 'Dars-e-Nizami (ongoing / partial)'], ['alim', 'عالم / عالمہ کورس مکمل', 'Alim / Alima course completed'], ['special', 'تخصص / افتاء', 'Takhassus / Ifta'], ['other', 'دیگر', 'Other']]) },
  { id: 'quran_read', sec: 'C', t: 'select', ur: 'قرآن پاک پڑھنے کی صلاحیت', en: 'Quran reading ability', opts: O([['no', 'نہیں پڑھ سکتا/سکتی', 'Cannot read'], ['learning', 'سیکھ رہا/رہی ہوں', 'Learning'], ['slow', 'آہستہ پڑھ لیتا/لیتی ہوں', 'Can read slowly'], ['fluent', 'روانی سے پڑھتا/پڑھتی ہوں', 'Can read fluently'], ['hafiz', 'حافظِ قرآن', 'Hafiz of the Quran']]) },
  { id: 'tajweed', sec: 'C', t: 'select', ur: 'تجوید سے واقفیت', en: 'Knowledge of Tajweed', opts: LEVEL4 },
  { id: 'arabic', sec: 'C', t: 'select', ur: 'عربی زبان سے واقفیت', en: 'Arabic language proficiency', opts: O([['none', 'کوئی نہیں', 'None'], ['letters', 'حروف پہچانتا/پہچانتی ہوں', 'Can recognise letters'], ['read', 'پڑھ لیتا/لیتی ہوں', 'Can read'], ['understand', 'سمجھ لیتا/لیتی ہوں', 'Can understand'], ['speak', 'بول اور لکھ سکتا/سکتی ہوں', 'Can speak and write']]) },
  { id: 'lang_ur', sec: 'C', t: 'select', ur: 'اردو کی مہارت', en: 'Urdu proficiency', opts: O([['basic', 'بنیادی', 'Basic'], ['good', 'اچھی', 'Good'], ['fluent', 'روانی', 'Fluent']]) },
  { id: 'lang_en', sec: 'C', t: 'select', ur: 'انگلش کی مہارت', en: 'English proficiency', opts: O([['basic', 'بنیادی', 'Basic'], ['good', 'اچھی', 'Good'], ['fluent', 'روانی', 'Fluent']]) },
  { id: 'madrasa', sec: 'C', t: 'select', detail: true, ur: 'کیا کسی مدرسے یا دینی ادارے سے تعلیم حاصل کی ہے؟', en: 'Studied at a madrasa or Islamic institution?', opts: O([['yes', 'جی ہاں', 'Yes'], ['no', 'نہیں', 'No']]) },
];
const SECTIONS = [{ id: 'A', ur: 'ذاتی معلومات', en: 'Personal information' }, { id: 'B', ur: 'تعلیمی و پیشہ ورانہ معلومات', en: 'Education and work' }, { id: 'C', ur: 'دینی تعلیمی معلومات', en: 'Religious education' }];
// stored columns of acct_profiles (everything except what lives in accounts / acct_picture / is calculated)
const COLS = []; for (const f of F) { if (f.col || f.t === 'picture' || f.t === 'auto') continue; COLS.push(f.id); if (f.other) COLS.push(f.id + '_other'); if (f.detail) COLS.push(f.id + '_detail'); }
const SCHEMA = { version: 2, sections: SECTIONS, fields: F, loc: LOC };
const bad = (m) => Object.assign(new Error(m), { status: 400 });
const clean1 = (v, max) => String(v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const realDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; };
const ageOf = (dob, now = new Date()) => { if (!dob || !realDate(dob)) return null; const y = +dob.slice(0, 4), mo = +dob.slice(5, 7), d = +dob.slice(8, 10); let a = now.getUTCFullYear() - y; if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) a--; return a; };
// returns { accounts: {name?, phone?}, prof: {col: value} } ; only keys that were sent are returned (so a save never blanks what was not sent)
function clean(data, now = new Date()) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : null; if (!d) throw bad('Profile data is missing');
  const known = new Set(); for (const f of F) { known.add(f.id); if (f.other) known.add(f.id + '_other'); if (f.detail) known.add(f.id + '_detail'); }
  for (const k of Object.keys(d)) if (!known.has(k)) throw bad('Unknown field: ' + String(k).slice(0, 24));
  const out = { accounts: {}, prof: {} };
  for (const f of F) {
    if (f.t === 'picture' || f.t === 'auto' || f.t === 'email') { if (d[f.id] !== undefined && f.t !== 'picture') throw bad(f.id === 'age' ? 'Age is calculated from the date of birth and cannot be entered' : 'Email cannot be changed here'); continue; }
    const v = d[f.id]; if (v === undefined) { if (f.other && d[f.id + '_other'] !== undefined || f.detail && d[f.id + '_detail'] !== undefined) { /* handled below */ } else continue; }
    let val = '';
    if (v !== undefined) {
      if (v === null || v === '' || (Array.isArray(v) && !v.length)) val = f.t === 'multi' ? '[]' : '';
      else if (f.t === 'text' || f.t === 'loc') { if (typeof v !== 'string') throw bad('Bad value for ' + f.id); val = clean1(v, f.max); }
      else if (f.t === 'phone') { if (typeof v !== 'string') throw bad('Bad value for ' + f.id); val = clean1(v, 20); if (val && !/^\+?[0-9 \-]{7,20}$/.test(val)) throw bad('Phone number looks wrong / فون نمبر درست نہیں'); }
      else if (f.t === 'date') { if (typeof v !== 'string' || !realDate(v)) throw bad('Date of birth is not a valid date / تاریخ پیدائش درست نہیں'); const a = ageOf(v, now); if (v > now.toISOString().slice(0, 10) || a < 3 || a > 120) throw bad('Date of birth is not possible / تاریخ پیدائش ممکن نہیں'); val = v; }
      else if (f.t === 'select') { if (typeof v !== 'string' || !f.opts.some((o) => o.k === v)) throw bad('Unknown option for ' + f.id); val = v; }
      else if (f.t === 'multi') { if (!Array.isArray(v)) throw bad('Bad value for ' + f.id); const a = [...new Set(v.map(String))]; if (a.some((x) => !f.opts.some((o) => o.k === x))) throw bad('Unknown option for ' + f.id); val = JSON.stringify(a); }
      if (f.col === 'accounts.name') { if (val.length >= 2) out.accounts.name = val; else if (val) throw bad('Name is too short / نام بہت چھوٹا ہے'); continue; }
      if (f.col === 'accounts.phone') { out.accounts.phone = val; continue; }
      out.prof[f.id] = val;
    }
    if (f.other && d[f.id + '_other'] !== undefined) { const o = d[f.id + '_other']; if (o !== null && typeof o !== 'string') throw bad('Bad value'); out.prof[f.id + '_other'] = clean1(o || '', 60); }
    if (f.detail && d[f.id + '_detail'] !== undefined) { const o = d[f.id + '_detail']; if (o !== null && typeof o !== 'string') throw bad('Bad value'); out.prof[f.id + '_detail'] = clean1(o || '', 100); }
  }
  return out;
}
// the 25 fields that count for "profile completion" (age and email are automatic)
const COUNTED = ['full_name', 'father_name', 'picture', 'dob', 'gender', 'marital', 'country', 'province', 'city', 'area', 'mother_tongue', 'langs', 'contact', 'whatsapp', 'edu_qual', 'edu_current', 'edu_field', 'skills', 'employment', 'rel_level', 'quran_read', 'tajweed', 'arabic', 'lang', 'madrasa'];
// v = flat view (see view()); returns 0..100
const completion = (v) => { let n = 0; for (const k of COUNTED) { if (k === 'lang') { if (v.lang_ur && v.lang_en) n++; } else if (k === 'langs' || k === 'skills') { if (Array.isArray(v[k]) && v[k].length) n++; } else if (k === 'picture') { if (v.has_picture) n++; } else if (v[k]) n++; } return Math.round(n * 100 / COUNTED.length); };
// flat, parsed view of one member: accounts + acct_profiles + picture flag; JSON columns become arrays; age is calculated now
function view(acc, row, hasPic, now = new Date()) {
  const v = { full_name: acc.name || '', contact: acc.phone || '', email: acc.email || '', has_picture: !!hasPic };
  for (const c of COLS) v[c] = row && row[c] != null ? row[c] : (c === 'langs' || c === 'skills' ? '[]' : '');
  for (const c of ['langs', 'skills']) { try { v[c] = JSON.parse(v[c] || '[]'); } catch { v[c] = []; } }
  v.age = ageOf(v.dob, now); v.completion = completion(v); v.updated_at = row ? row.updated_at : 0; return v;
}
// profile picture: a real JPEG / PNG / WebP, small. The app shrinks the picture before sending it.
const PIC_MAX = 300000;
function picture(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || '')); if (!m) throw bad('The picture must be a JPG, PNG or WebP image / تصویر JPG، PNG یا WebP ہو');
  const b = Buffer.from(m[2], 'base64'); if (b.length < 100 || b.length > PIC_MAX) throw bad('The picture must be under 300 KB / تصویر 300 KB سے کم ہو');
  const ok = m[1] === 'image/png' ? b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47])) : m[1] === 'image/jpeg' ? (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) : (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP');
  if (!ok) throw bad('This file is not a real picture / فائل تصویر نہیں'); return { mime: m[1], data: b };
}
module.exports = { SCHEMA, F, COLS, COUNTED, clean, view, completion, ageOf, picture, PIC_MAX };
