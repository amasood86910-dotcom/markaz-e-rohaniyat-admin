'use strict';
// Stage 5: the same rich-text allow-list now protects FAQ answers and Kids lesson text (plain text stays untouched).
const C = require('../src/content'), assert = require('node:assert/strict');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n      ' + String(e.message).split('\n')[0]); } };
const faq = (a) => C.clean('faq', [{ q_ur: 'س', q_en: 'Q', a_ur: a, a_en: a }])[0];
const kd = (b) => C.clean('kd_items', [{ id: 'x1', kind: 'story', seq: 1, title_en: 'T', body_en: b, body_ur: b, on: false }])[0];
const AR = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';
t('FAQ answer: bold, lists and headings are kept', () => { const a = faq('<h3>Title</h3><p>One <b>bold</b></p><ul><li>a</li></ul>').a_en; assert.match(a, /<h3>Title<\/h3>/); assert.match(a, /<b>bold<\/b>/); assert.match(a, /<li>a<\/li>/); });
t('scripts, event handlers, iframes, links and styles are stripped from FAQ and Kids text', () => { for (const f of [(x) => faq(x).a_en, (x) => kd(x).body_en]) { const o = f('<p onclick="x()" style="color:red">hi</p><script>alert(1)</script><iframe src="//e"></iframe><img src=x onerror=alert(1)><a href="javascript:alert(1)">l</a>'); assert.ok(!/script|onclick|onerror|iframe|javascript:|style=|<img|<a /i.test(o), o); assert.match(o, /hi/); } });
t('Arabic with full diacritics survives byte for byte (no normalising, no stripping)', () => { assert.ok(faq('<p dir="rtl">' + AR + '</p>').a_ur.includes(AR)); assert.ok(kd('<p>' + AR + '</p>').body_ur.includes(AR)); });
t('plain text (the old format) is stored exactly as typed, including line breaks and a lone "<"', () => { assert.equal(faq('line1\nline2 a < b').a_en, 'line1\nline2 a < b'); assert.equal(kd('x\ny').body_en, 'x\ny'); });
t('dir="rtl"/"ltr" is the only attribute kept', () => { const o = faq('<p dir="rtl" class="z" id="q">x</p>').a_en; assert.match(o, /<p dir="rtl">x<\/p>/); });
t('titles stay plain text (no rich text in titles)', () => { assert.equal(C.clean('kd_items', [{ id: 'x2', kind: 'story', seq: 1, title_en: 'a <b>b</b>', on: false }])[0].title_en, 'a <b>b</b>'.replace(/<[^>]*>/g, (m) => m) ); });
t('Academy lesson text uses the same cleaner (exported helper)', () => { assert.equal(C.richStr('plain\ntext'), 'plain\ntext'); assert.equal(C.richStr('<p><br></p>'), ''); assert.equal(C.richStr('<p>a</p><script>x</script>'), '<p>a</p>'); });
const BAD = '<p onclick="x()">ok <b>b</b></p><script>alert(1)</script>';
t('Hajj, special topics, Silsila, Nasab: prose fields are cleaned; plain text, titles and sources stay as typed', () => {
  const chk = (sec, rec, fields) => { const o = C.clean(sec, [{ id: 'z1', on: false, seq: 1, ...rec, ...Object.fromEntries(fields.map((f) => [f, BAD])) }])[0]; for (const f of fields) { assert.ok(!/script|onclick/.test(o[f]), sec + '.' + f + ' ' + o[f]); assert.match(o[f], /<b>b<\/b>/); } return o; };
  chk('hajj_steps', { kind: 'hajj', title_en: 'T' }, ['desc_en', 'how_ur', 'mistakes_en']);
  chk('hajj_places', { kind: 'hajj', name_en: 'P', lat: 21, lng: 39 }, ['info_en', 'importance_ur', 'rites_en']);
  chk('hajj_faq', { kind: 'general', title_en: 'Q' }, ['a_en', 'a_ur']);
  chk('sp_pages', { kind: C.SP_KINDS ? C.SP_KINDS[0] : 'janaza', title_en: 'T' }, ['body_en', 'body_ur']);
  chk('sl_orders', { kind: 'silsila', name_en: 'N' }, ['intro_en', 'teachings_ur']);
  chk('sl_people', { kind: 'founder', silsila: 'qadri', name_en: 'S' }, ['bio_en']);
  chk('sl_books', { kind: 'book', silsila: 'qadri', title_en: 'B' }, ['desc_en']);
  chk('nasab_people', { kind: 'prophet', name_en: 'N' }, ['bio_en', 'events_ur', 'dnote_en']);
  assert.equal(C.clean('hajj_faq', [{ id: 'z2', kind: 'general', title_en: 'a <b>x</b>', a_en: 'line1\nline2', on: false }])[0].title_en, 'a <b>x</b>');
});
t('Seerah/Qasas/Fatawa/Articles: Urdu/English text and fatwa question/answer are cleaned; Hamd/Naat (poetry) stay exactly as typed', () => {
  const o = C.clean('seerat', [{ group: 'hayat', title_en: 'T', ur: BAD, en: BAD, src: 'Book p1' }])[0]; for (const f of ['ur', 'en']) { assert.ok(!/script|onclick/.test(o[f])); assert.match(o[f], /<b>b<\/b>/); }
  const h = C.clean('hamd', [{ group: 'hamd', title_en: 'T', poet: 'P', ur: BAD, en: 'a\nb' }])[0]; assert.equal(h.ur, BAD); assert.equal(h.en, 'a\nb');
  const f = C.clean('fatawa', [{ group: 'zakat', title_en: 'Q', content_type: 'full_text', rights: 'permitted by X', link: 'https://example.org/a', inst: 'I', question: '<p>q <i>i</i></p><script>1</script>', answer: BAD, src: 's' }])[0]; assert.ok(!/script/.test(f.question + f.answer)); assert.match(f.answer, /<b>b<\/b>/);
});
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
