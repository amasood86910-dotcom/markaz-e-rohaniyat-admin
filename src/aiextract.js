'use strict';
// AI text extraction for the admin: images and scanned PDFs (vision model), audio and video (speech-to-text).
// Nothing is bundled: the admin sends the file to the provider you configure with environment variables, and shows the text it returns.
//   Images / PDF : ANTHROPIC_API_KEY  (optional AI_VISION_MODEL, ANTHROPIC_BASE_URL)
//   Audio / video: AI_STT_KEY or OPENAI_API_KEY  (optional AI_STT_URL, AI_STT_MODEL; OpenAI-compatible /audio/transcriptions)
const PROMPT = 'Transcribe ALL the text in this file exactly as written. Keep the original language and script (Urdu, Arabic, English...), keep Arabic diacritics (harakat), keep paragraph breaks. Do NOT translate, summarize, correct, explain or add anything. If a word is unreadable write [unclear]. Output only the transcribed text.';
const MAX_VISION = 20 * 1048576, MAX_STT = 25 * 1048576;
function sniff(b) {
  const s = (a, o = 0) => a.every((x, i) => b[o + i] === x);
  if (s([0x89, 0x50, 0x4e, 0x47])) return { kind: 'image', mime: 'image/png' };
  if (s([0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg' };
  if (s([0x47, 0x49, 0x46, 0x38])) return { kind: 'image', mime: 'image/gif' };
  if (s([0x52, 0x49, 0x46, 0x46]) && s([0x57, 0x45, 0x42, 0x50], 8)) return { kind: 'image', mime: 'image/webp' };
  if (s([0x25, 0x50, 0x44, 0x46])) return { kind: 'pdf', mime: 'application/pdf' };
  if (s([0x52, 0x49, 0x46, 0x46]) && s([0x57, 0x41, 0x56, 0x45], 8)) return { kind: 'audio', mime: 'audio/wav', ext: 'wav' };
  if (s([0x49, 0x44, 0x33]) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  if (s([0x4f, 0x67, 0x67, 0x53])) return { kind: 'audio', mime: 'audio/ogg', ext: 'ogg' };
  if (s([0x66, 0x4c, 0x61, 0x43])) return { kind: 'audio', mime: 'audio/flac', ext: 'flac' };
  if (s([0x66, 0x74, 0x79, 0x70], 4)) { const brand = b.slice(8, 12).toString('latin1'); return /^M4A|^M4B/.test(brand) ? { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' } : { kind: 'video', mime: 'video/mp4', ext: 'mp4' }; }
  if (s([0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  return null;
}
function status(env = process.env) { return { vision: !!env.ANTHROPIC_API_KEY, speech: !!(env.AI_STT_KEY || env.OPENAI_API_KEY) }; }
async function extract(buf, { env = process.env, fetchImpl = fetch, lang = '' } = {}) {
  const t = sniff(buf); if (!t) throw Object.assign(new Error('Unsupported file. Use PNG, JPG, WebP, GIF, PDF, MP3, M4A, WAV, OGG, FLAC, MP4 or WebM.'), { status: 400 });
  if (t.kind === 'image' || t.kind === 'pdf') {
    if (!env.ANTHROPIC_API_KEY) throw Object.assign(new Error('AI reading of images/PDFs is not switched on: set ANTHROPIC_API_KEY on the server.'), { status: 501 });
    if (buf.length > MAX_VISION) throw Object.assign(new Error('File too large for AI reading (max 20 MB).'), { status: 413 });
    const base = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
    const block = { type: t.kind === 'pdf' ? 'document' : 'image', source: { type: 'base64', media_type: t.mime, data: buf.toString('base64') } };
    const r = await fetchImpl(base + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: env.AI_VISION_MODEL || 'claude-sonnet-5-5', max_tokens: 16000, messages: [{ role: 'user', content: [block, { type: 'text', text: PROMPT }] }] }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error('AI provider said: ' + String((j.error && j.error.message) || r.status).slice(0, 200)), { status: 502 });
    const text = (j.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
    return { text, kind: t.kind, truncated: j.stop_reason === 'max_tokens' };
  }
  const key = env.AI_STT_KEY || env.OPENAI_API_KEY; if (!key) throw Object.assign(new Error('Audio/video to text is not switched on: set AI_STT_KEY (or OPENAI_API_KEY) on the server.'), { status: 501 });
  if (buf.length > MAX_STT) throw Object.assign(new Error('Audio/video too large for transcription (max 25 MB). Cut it into parts.'), { status: 413 });
  const fd = new FormData(); fd.append('file', new Blob([buf], { type: t.mime }), 'audio.' + t.ext); fd.append('model', env.AI_STT_MODEL || 'whisper-1'); fd.append('response_format', 'json'); if (/^[a-z]{2}$/.test(lang)) fd.append('language', lang);
  const r = await fetchImpl(env.AI_STT_URL || 'https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: fd });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error('AI provider said: ' + String((j.error && j.error.message) || r.status).slice(0, 200)), { status: 502 });
  return { text: String(j.text || '').trim(), kind: t.kind, truncated: false };
}
module.exports = { extract, status, sniff };
