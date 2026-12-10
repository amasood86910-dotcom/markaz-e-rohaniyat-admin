'use strict';
// Generic Excel / CSV / JSON bulk-import panel used on a list page (e.g. Wazaif).
// cfg: { api:'/api/wazaif', section:'wazaif', noun:'wazaif', cols:'title_urdu, …', text:(x)=>main text, sub:(x)=>small line, isDirty:()=>bool, save:async()=>{}, onDone:async()=>{} }
function bulkPanel(cfg) {
  const imp = { recs: null, file: '', filter: 'all', info: null, result: null }; const box = h('div', { class: 'card', style: 'background:#faf9f4' });
  const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const download = async (f) => { try { const r = await api('GET', cfg.api + '/template?f=' + f); const bin = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)); const a = h('a', { href: URL.createObjectURL(new Blob([bin])), download: r.name }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast(e.message, true); } };
  const loadFile = async (file) => { if (!file) return; imp.result = null; if (!/\.(xlsx|csv|json)$/i.test(file.name)) { toast('Unsupported file type. Use .xlsx, .csv or .json', true); return; } if (file.size > 14e6) { toast('File too large (max 14 MB)', true); return; }
    try { if (cfg.isDirty && cfg.isDirty()) await cfg.save(); const r = await api('POST', cfg.api + '/import/parse', { name: file.name, data: b64(await file.arrayBuffer()) }); imp.file = file.name; imp.filter = 'all'; imp.info = r; imp.recs = r.records.map((x) => ({ ...x, include: x.status === 'ok', action: x.status === 'conflict' ? 'skip' : 'add' })); draw(); } catch (e) { toast(e.message, true); } };
  const commit = async () => { const items = imp.recs.filter((x) => x.include && (x.status === 'ok' || (x.status === 'conflict' && x.action === 'update'))).map((x) => ({ ...x, action: x.status === 'conflict' ? 'update' : 'add' })); if (!items.length) { toast('Nothing selected', true); return; }
    const upd = items.filter((x) => x.action === 'update').length; if (!confirm(`Import ${items.length - upd} new ${cfg.noun}` + (upd ? ` and REPLACE ${upd} existing` : '') + ` into the draft?\n\nNothing reaches the app until you publish. The previous list is kept in History.`)) return;
    try { const r = await api('POST', cfg.api + '/import/commit', { items, base: seen[cfg.section] || 0, file: imp.file }); status = r.status; imp.result = r; imp.recs = null; imp.info = null; draw(); if (cfg.onDone) await cfg.onDone(r); } catch (e) { toast(e.message, true); } };
  const chipS = { ok: 'background:#e3f4e6', invalid: 'background:#fde8e8', same: 'background:#eee', conflict: 'background:#fff3cd', repeat: 'background:#fff3cd' }, lab = { ok: 'New', invalid: 'Invalid', same: 'Already there', conflict: 'Different from existing', repeat: 'Repeated in file' };
  const draw = () => { const file = h('input', { type: 'file', accept: '.xlsx,.csv,.json' }); file.addEventListener('change', () => loadFile(file.files[0]));
    const parts = [h('h3', null, `Bulk import (Excel / CSV): add many ${cfg.noun} at once`), h('p', { class: 'mu' }, `Columns: ${cfg.cols}. Existing items are never overwritten or deleted unless you choose “Replace”. Nothing reaches the app until you publish.`),
      h('div', { class: 'row' }, h('span', { class: 'mu' }, '1. Empty template:'), h('button', { class: 'sm sec2', type: 'button', onclick: () => download('xlsx') }, 'Excel (.xlsx)'), h('button', { class: 'sm sec2', type: 'button', onclick: () => download('csv') }, 'CSV'), h('button', { class: 'sm sec2', type: 'button', onclick: () => download('json') }, 'JSON')), h('p', null, h('b', null, '2. Choose your filled file: '), file)];
    if (imp.result) { const r = imp.result; parts.push(h('div', { class: 'card', style: 'background:#e8f5ec' }, h('b', null, 'Import finished: '), `added ${r.added}, replaced ${r.updated}, skipped ${r.skipped}, duplicates prevented ${r.prevented}. The list now has ${r.total}.`)); }
    if (imp.recs) { const R = imp.recs, cnt = (s) => R.filter((x) => x.status === s).length, sel = R.filter((x) => x.include && (x.status === 'ok' || (x.status === 'conflict' && x.action === 'update'))).length, rows = R.filter((x) => imp.filter === 'all' || x.status === imp.filter);
      const fb = (k, t, n) => h('button', { class: 'sm ' + (imp.filter === k ? '' : 'sec2'), type: 'button', onclick: () => { imp.filter = k; draw(); } }, `${t} (${n})`);
      parts.push(h('div', null, h('h3', null, `3. Preview: ${imp.file}`), h('p', null, `${imp.info.total} records: `, h('b', null, `${cnt('ok')} new`), `, ${cnt('invalid')} invalid, ${cnt('same')} already there, ${cnt('conflict')} different, ${cnt('repeat')} repeated.`),
        h('div', { class: 'row' }, fb('all', 'All', R.length), fb('ok', 'New', cnt('ok')), fb('invalid', 'Invalid', cnt('invalid')), fb('conflict', 'Different', cnt('conflict')), fb('same', 'Already there', cnt('same'))),
        h('div', { style: 'overflow-x:auto;margin-top:8px' }, h('table', null, h('thead', null, h('tr', null, ['Use', '#', 'Status', 'Item', 'Problems / notes'].map((t) => h('th', null, t)))), h('tbody', null, rows.slice(0, 600).map((x) => h('tr', { style: chipS[x.status] }, h('td', null, (x.status === 'ok' || x.status === 'conflict') ? (() => { const c = h('input', { type: 'checkbox' }); c.checked = x.include; c.addEventListener('change', () => { x.include = c.checked; draw(); }); return c; })() : ''), h('td', null, String(x.row)), h('td', null, lab[x.status]),
          h('td', null, h('div', { dir: 'rtl', style: 'text-align:right' }, (cfg.text(x) || '—').slice(0, 90)), h('div', { class: 'mu' }, cfg.sub ? cfg.sub(x) : '')), h('td', null, ...x.problems.map((p) => h('div', { style: 'color:#b3261e' }, p)), ...x.notes.map((p) => h('div', { class: 'mu' }, p)),
            x.status === 'conflict' ? (() => { const s = h('select', null, h('option', { value: 'skip' }, 'Keep the existing one'), h('option', { value: 'update' }, 'Replace the existing one')); s.value = x.action; s.addEventListener('change', () => { x.action = s.value; draw(); }); return s; })() : null)))))),
        h('div', { class: 'bar' }, h('button', { type: 'button', disabled: !sel, onclick: commit }, `4. Import ${sel} selected record(s)`), h('button', { type: 'button', class: 'sec2', onclick: () => { imp.recs = null; imp.info = null; draw(); } }, 'Cancel')))); }
    box.replaceChildren(...parts); };
  draw(); return box;
}

// Upload several images at once (Images page and Gallery). Returns { urls:[…], errors:[…] }; one bad file never stops the others.
async function uploadImages(fileList, onProgress) {
  const out = { urls: [], errors: [] }, files = [...fileList]; let n = 0;
  for (const f of files) { n++; if (onProgress) onProgress(n, files.length, f.name);
    if (!/^image\/(jpeg|png|webp)$/.test(f.type) && !/\.(jpe?g|png|webp)$/i.test(f.name)) { out.errors.push(`${f.name}: only JPG, PNG or WebP`); continue; }
    if (f.size > 3 * 1048576) { out.errors.push(`${f.name}: larger than 3 MB`); continue; }
    try { const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); }); const r = await api('POST', '/api/media', { name: f.name, data }); out.urls.push(r.url); } catch (e) { out.errors.push(`${f.name}: ${e.message}`); } }
  return out;
}
