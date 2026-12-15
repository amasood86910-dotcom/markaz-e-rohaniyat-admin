'use strict';
const c = require('node:crypto');
const N = 32768, R = 8, P = 1;
const hashPassword = (pw) => {
  const salt = c.randomBytes(16);
  const h = c.scryptSync(pw, salt, 64, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return `s1$${salt.toString('base64')}$${h.toString('base64')}`;
};
const verifyPassword = (pw, stored) => {
  try {
    const [v, s, h] = String(stored).split('$');
    if (v !== 's1') return false;
    const exp = Buffer.from(h, 'base64');
    const got = c.scryptSync(pw, Buffer.from(s, 'base64'), exp.length, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
    return c.timingSafeEqual(exp, got);
  } catch { return false; }
};
// dummy hash so unknown usernames cost the same time as known ones
const DUMMY = hashPassword('dummy-password-for-timing');
const pwProblem = (pw) => {
  if (typeof pw !== 'string' || pw.length < 12) return 'Password must be at least 12 characters';
  if (pw.length > 200) return 'Password too long';
  let k = 0; if (/[a-z]/.test(pw)) k++; if (/[A-Z]/.test(pw)) k++; if (/\d/.test(pw)) k++; if (/[^A-Za-z0-9]/.test(pw)) k++;
  if (k < 3) return 'Use at least 3 of: lowercase, uppercase, digits, symbols';
  if (/^(.)\1+$/.test(pw) || /password|12345678|qwerty|markaz/i.test(pw)) return 'Password is too guessable';
  return null;
};
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = (buf) => { let bits = 0, v = 0, o = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { o += A[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) o += A[(v << (5 - bits)) & 31]; return o; };
const b32dec = (s) => { let bits = 0, v = 0; const o = []; for (const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const hotp = (secret, counter) => {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = c.createHmac('sha1', secret).update(b).digest(); const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
};
// returns the matched time step (so it can be stored and never reused) or null
const verifyTotp = (secretB32, code, lastStep = 0, now = Date.now()) => {
  if (!/^\d{6}$/.test(String(code))) return null;
  const s = b32dec(secretB32), step = Math.floor(now / 30000);
  for (const d of [-1, 0, 1]) { const t = step + d; if (t > lastStep && c.timingSafeEqual(Buffer.from(hotp(s, t)), Buffer.from(String(code)))) return t; }
  return null;
};
const enc = (plain, keyHex) => { const iv = c.randomBytes(12), k = c.createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv); const ct = Buffer.concat([k.update(plain, 'utf8'), k.final()]); return `e1$${iv.toString('base64')}$${k.getAuthTag().toString('base64')}$${ct.toString('base64')}`; };
const dec = (s, keyHex) => { const [v, iv, tag, ct] = String(s).split('$'); if (v !== 'e1') throw new Error('bad'); const d = c.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8'); };
const sha = (x) => c.createHash('sha256').update(x).digest('hex');
const token = (n = 32) => c.randomBytes(n).toString('base64url');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && c.timingSafeEqual(x, y); };
module.exports = { hashPassword, verifyPassword, DUMMY, pwProblem, b32enc, b32dec, hotp, verifyTotp, enc, dec, sha, token, safeEq };
