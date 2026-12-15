'use strict';
// ہجری تاریخ · Hijri date: ONE page for everything about the Hijri date.
// Stored in two sections as before (`hijri_anchors`, `hijri_settings`) so nothing already published or saved changes.
const HJ_MONTHS = ['Muharram', 'Safar', "Rabi' al-Awwal", "Rabi' al-Thani", 'Jumada al-Ula', 'Jumada al-Thani', 'Rajab', "Sha'ban", 'Ramadan', 'Shawwal', "Dhul Qa'dah", 'Dhul Hijjah'];
const HJ_MONTHS_UR = ['محرم', 'صفر', 'ربیع الاول', 'ربیع الثانی', 'جمادی الاولیٰ', 'جمادی الثانی', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذیقعدہ', 'ذوالحجہ'];
const HJ_KNOWN = [{ g: '2026-10-13', y: 1448, m: 5 }, { g: '2026-11-12', y: 1448, m: 6 }];
const hjName = (m) => `${m}. ${HJ_MONTHS[m - 1] || '?'} · ${HJ_MONTHS_UR[m - 1] || ''}`;
const hjDay = (g) => Date.parse(g + 'T00:00:00Z') / 864e5;
// same rule as the server and the app: a month start must fit 29-30 days after the previous known month
function hjProblems(list) {
  const idx = (a) => a.y * 12 + a.m, out = list.map(() => ''), all = HJ_KNOWN.map((a) => ({ ...a, k: 1 }));
  list.forEach((a, i) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(a.g || '')) { out[i] = 'Choose a date'; return; }
    const k = HJ_KNOWN.find((x) => idx(x) === idx(a)); if (k) { if (k.g !== a.g) out[i] = `Wrong: the official start of this month is ${k.g}`; return; } });
  const rest = list.map((a, i) => ({ a, i })).filter(({ i }) => !out[i] && !HJ_KNOWN.some((x) => idx(x) === idx(list[i]))).sort((p, q) => (p.a.g < q.a.g ? -1 : 1));
  const seq = [...HJ_KNOWN]; rest.forEach(({ a, i }) => { const prev = seq.filter((x) => x.g < a.g).sort((p, q) => (p.g < q.g ? 1 : -1))[0]; if (prev) { const dm = idx(a) - idx(prev), dd = hjDay(a.g) - hjDay(prev.g); if (dm < 1 || dd < 29 * dm || dd > 30 * dm) { out[i] = `Does not fit: ${dd} days after ${prev.g} (month ${prev.m}) for ${dm} month(s). A month has 29 or 30 days. Check the date and the month.`; return; } } seq.push(a); });
  return out;
}

async function hijriPage() {
  await loadDraft();
  const holder = { a: JSON.parse(JSON.stringify(draft.hijri_anchors || [])), s: Object.assign({ on: false, adjust: 0, note: '', maghrib: true }, JSON.parse(JSON.stringify(draft.hijri_settings || {}))) };
  let dirty = false; const st = h('span', { class: 'mu' }, 'Saved'), body = h('div', null), histBox = h('div', null);
  const mark = () => { dirty = true; st.textContent = 'Unsaved changes'; st.className = 'dirty'; window.__pend = async () => { await save(true); }; window.onbeforeunload = () => 'Unsaved changes'; };
  const save = async (quiet) => {
    const pr = hjProblems(holder.a); if (pr.some(Boolean)) { const m = 'Fix or delete the red rows first (they would be ignored by the app).'; if (quiet) throw new Error(m); toast(m, true); return; }
    try { await api('PUT', '/api/draft/hijri_anchors', { value: holder.a.slice().sort((p, q) => (p.g < q.g ? -1 : 1)) }); const r = await api('PUT', '/api/draft/hijri_settings', { value: holder.s }); status = r.status; dirty = false; window.__pend = null; window.onbeforeunload = null; st.textContent = 'Saved to the draft'; st.className = 'mu'; if (!quiet) toast('Saved to the draft. Press “Publish to app” on the Dashboard to send it to phones.'); }
    catch (e) { if (quiet) throw e; toast(e.message, true); } };
  const allMonths = () => [...HJ_KNOWN, ...holder.a.filter((a) => /^\d{4}-\d\d-\d\d$/.test(a.g || ''))].sort((p, q) => (p.g < q.g ? -1 : 1));
  const draw = () => {
    const pr = hjProblems(holder.a), last = allMonths().slice(-1)[0], nm = last ? (last.m % 12) + 1 : 1, ny = last ? last.y + (last.m === 12 ? 1 : 0) : 1448;
    const qm = h('select', null, ...HJ_MONTHS.map((n, i) => h('option', { value: i + 1 }, hjName(i + 1)))); qm.value = String(nm);
    const qy = h('input', { type: 'number', value: ny, min: 1400, max: 1600, style: 'width:90px' });
    const qd = h('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
    const add = h('button', { onclick: () => { const a = { g: qd.value, y: Number(qy.value), m: Number(qm.value) }; if (!a.g) return toast('Choose the date of the 1st', true); holder.a.push(a); mark(); const p2 = hjProblems(holder.a); if (p2[holder.a.length - 1]) toast(p2[holder.a.length - 1], true); draw(); } }, 'Add');
    const rows = holder.a.map((a, i) => { const m = h('select', null, ...HJ_MONTHS.map((n, k) => h('option', { value: k + 1 }, hjName(k + 1)))); m.value = String(a.m); m.addEventListener('change', () => { a.m = Number(m.value); mark(); draw(); });
      const y = h('input', { type: 'number', value: a.y, min: 1400, max: 1600, style: 'width:90px' }); y.addEventListener('change', () => { a.y = Number(y.value); mark(); draw(); });
      const d = h('input', { type: 'date', value: a.g }); d.addEventListener('change', () => { a.g = d.value; mark(); draw(); });
      return h('div', { class: 'card', style: 'margin-bottom:6px;padding:8px;' + (pr[i] ? 'border-color:#b3261e;background:#fdf0ef' : '') }, h('div', { class: 'row' }, m, y, h('span', { class: 'mu' }, '1st day on'), d, h('button', { class: 'sm danger', onclick: () => { if (!confirm('Remove this month start from the draft?')) return; holder.a.splice(i, 1); mark(); draw(); } }, 'Delete')), pr[i] ? h('div', { style: 'color:#b3261e;font-size:.85rem;margin-top:4px', role: 'alert' }, '⚠ ' + pr[i]) : null); });
    const s = holder.s, on = h('input', { type: 'checkbox' }); on.checked = s.on === true; on.addEventListener('change', () => { s.on = on.checked; mark(); });
    const adj = h('input', { type: 'number', min: -3, max: 3, step: 1, value: s.adjust, style: 'width:90px' }); adj.addEventListener('input', () => { s.adjust = adj.value === '' ? 0 : Number(adj.value); mark(); });
    const mg = h('input', { type: 'checkbox' }); mg.checked = s.maghrib !== false; mg.addEventListener('change', () => { s.maghrib = mg.checked; mark(); });
    const note = h('input', { type: 'text', maxlength: 300, value: s.note || '' }); note.addEventListener('input', () => { s.note = note.value; mark(); });
    body.replaceChildren(
      h('div', { class: 'card' }, h('h3', null, '1. A new month started (after moon sighting)'), h('p', { class: 'mu' }, 'When the moon is sighted, add the month here: choose the month, the year, and the date on which its 1st day falls (the day that begins at Maghrib the evening before). Example: the moon was sighted on 10 Dec evening, so 1 Rajab 1448 = 11 Dec 2026.'),
        h('div', { class: 'row' }, qm, qy, h('span', { class: 'mu' }, '1st day on'), qd, add)),
      h('div', { class: 'card' }, h('h3', null, 'Month starts you have added'), h('p', { class: 'mu' }, 'Official built-in starts (cannot be changed): ' + HJ_KNOWN.map((k) => `${HJ_MONTHS[k.m - 1]} ${k.y} = ${k.g}`).join(' · ')), holder.a.length ? rows : h('p', { class: 'mu' }, 'None yet.')),
      h('div', { class: 'card' }, h('h3', null, '2. When does the date change?'), h('label', { class: 'blk' }, mg, ' The Hijri date changes at Maghrib (sunset) at the user’s place, as the Islamic day begins at sunset. Untick = it changes at midnight.')),
      h('div', { class: 'card' }, h('h3', null, '3. Day adjustment (only for months you have not added above)'), h('p', { class: 'mu' }, 'Use this only if the app’s calculated date is a day off in months without a sighting entry. Month starts you add in section 1 always win.'), h('label', { class: 'blk' }, on, ' Use this adjustment as the default for all users'), h('label', null, 'Adjustment in days (-3 … +3)'), adj, h('label', null, 'Internal note (why / who decided)'), note),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('button', { onclick: () => save(false) }, 'Save to draft'), st, h('button', { class: 'sm sec2', onclick: () => showHistory('hijri_anchors', histBox, () => dirty) }, 'History (month starts)')), histBox)); };
  shell('#/', h('p', null, h('a', { href: '#/' }, '← Dashboard')), h('div', { class: 'card' }, h('h2', null, 'ہجری تاریخ · Hijri date'), h('p', { class: 'mu' }, 'Everything about the Hijri date is on this one page: new month starts after moon sighting, the Maghrib change, and the day adjustment. Nothing reaches the app until you press “Publish to app” on the Dashboard.')), body);
  draw();
}
