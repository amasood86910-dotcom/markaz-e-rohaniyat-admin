'use strict';
// Email templates: plain-text part + mobile-friendly HTML part (table layout, inline styles, works in Gmail/Outlook/phone clients).
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BRAND_UR = 'المصطفیٰ مرکزِ روحانیت', BRAND_EN = 'Al Mustafa Markaz-e-Rohaniyat';
function layout(title, blocks) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F8F5EC"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F5EC"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e7e1d0;border-radius:12px;overflow:hidden;font-family:Segoe UI,Tahoma,Arial,sans-serif;color:#23272b">
<tr><td style="background:#064E3B;padding:18px 20px;text-align:center"><div style="font-size:22px;color:#C8A45D;line-height:1.6">${BRAND_UR}</div><div style="font-size:13px;color:#ffffff">${BRAND_EN}</div></td></tr>
<tr><td style="padding:20px;font-size:15px;line-height:1.8">${blocks}</td></tr>
<tr><td style="padding:12px 20px;background:#f3efe2;font-size:12px;color:#6b7076;text-align:center">This is an automatic message, please do not reply. / یہ خودکار پیغام ہے، جواب نہ دیں۔</td></tr>
</table></td></tr></table></body></html>`;
}
const box = (code) => `<div style="margin:16px 0;text-align:center"><span style="display:inline-block;font-size:30px;letter-spacing:6px;font-weight:700;color:#064E3B;background:#f3efe2;border:1px dashed #C8A45D;border-radius:10px;padding:10px 22px;font-family:Consolas,monospace" dir="ltr">${esc(code)}</span></div>`;
const rtl = (x) => `<p dir="rtl" style="text-align:right;margin:0 0 10px">${x}</p>`, ltr = (x) => `<p dir="ltr" style="text-align:left;margin:0 0 10px">${x}</p>`;
function codeEmail({ purpose, name, code }) {
  const v = purpose === 'verify', ur = v ? 'ای میل کی تصدیق' : 'پاس ورڈ بدلنے', en = v ? 'Email verification' : 'Password reset', valid = v ? '24 hours' : '15 minutes', validUr = v ? '24 گھنٹے' : '15 منٹ';
  const subject = `${en} code: ${code}`;
  const text = `السلام علیکم ${name || ''},\n\n${ur} کا کوڈ: ${code}\n${en} code: ${code}\n\nThis code is valid for ${valid}. / یہ کوڈ ${validUr} کے لیے درست ہے۔\nIf you did not ask for this, ignore this email. / اگر آپ نے یہ نہیں مانگا تو اس ای میل کو نظر انداز کریں۔\n\n${BRAND_UR}`;
  const html = layout(subject, rtl(`السلام علیکم ${esc(name || '')}،`) + rtl(`${ur} کا کوڈ:`) + box(code) + ltr(`${esc(en)} code above. Valid for ${valid}.`) + rtl(`یہ کوڈ ${validUr} کے لیے درست ہے۔ اگر آپ نے یہ نہیں مانگا تو اس ای میل کو نظر انداز کریں۔`));
  return { subject, text, html };
}
function testEmail() {
  const subject = 'Test email / ٹیسٹ ای میل', text = 'This is a test email from the Markaz admin. If you can read it, email sending works.\nیہ ٹیسٹ ای میل ہے۔ اگر آپ یہ پڑھ رہے ہیں تو ای میل بھیجنا درست کام کر رہا ہے۔';
  return { subject, text, html: layout(subject, ltr('This is a test email from the Markaz admin. If you can read it, email sending works.') + rtl('یہ ٹیسٹ ای میل ہے۔ اگر آپ یہ پڑھ رہے ہیں تو ای میل بھیجنا درست کام کر رہا ہے۔')) };
}
function newAccountEmail({ name, email }) {
  const subject = 'New app account / نیا اکاؤنٹ', text = `A new app account was created.\nName: ${name}\nEmail: ${email}\n\nنیا اکاؤنٹ بنا ہے۔`;
  return { subject, text, html: layout(subject, ltr('A new app account was created.') + ltr(`<b>Name:</b> ${esc(name)}<br><b>Email:</b> ${esc(email)}`) + rtl('ایپ میں نیا اکاؤنٹ بنا ہے۔')) };
}
module.exports = { codeEmail, testEmail, newAccountEmail, esc };
