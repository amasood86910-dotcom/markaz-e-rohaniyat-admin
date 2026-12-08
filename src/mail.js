'use strict';
// Minimal SMTP sender (no packages). Set these secrets to turn email on:
//   SMTP_HOST, SMTP_PORT (465 = SSL, 587 = STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM (e.g. "Markaz <no-reply@markazerohaniyat.com>")
// Without SMTP_HOST email is off: accounts are accepted without email verification and passwords are reset by the admin.
const net = require('node:net'), tls = require('node:tls');
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const clean = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();

// Option B (use when the host blocks outgoing SMTP ports, "connect EACCES ...:465"): send through an email company's HTTPS API (port 443).
//   MAIL_API = resend | brevo,  MAIL_API_KEY = the key,  SMTP_FROM = a sender the company has verified
function config(env = process.env) {
  if (env.MAIL_API_KEY && /^(resend|brevo)$/i.test(env.MAIL_API || '')) return { api: env.MAIL_API.toLowerCase(), key: env.MAIL_API_KEY, from: env.SMTP_FROM || '' };
  if (!env.SMTP_HOST) return null;
  return { host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 465), user: env.SMTP_USER || '', pass: env.SMTP_PASS || '', from: env.SMTP_FROM || env.SMTP_USER || '', insecure: env.SMTP_INSECURE === '1' };
}

async function sendApi(cfg, to, subject, text, html) {
  const addr = (/<([^>]+)>/.exec(cfg.from) || [null, cfg.from])[1], nm = (/^\s*"?([^"<]*?)"?\s*</.exec(cfg.from) || [null, ''])[1].trim();
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(to) || !/^[^\s@<>]+@[^\s@<>]+$/.test(addr || '')) throw new Error('Bad email address (set SMTP_FROM to a verified sender)');
  const f = cfg.fetch || fetch; let r;
  const req = cfg.api === 'brevo'
    ? ['https://api.brevo.com/v3/smtp/email', { 'api-key': cfg.key }, { sender: { email: addr, ...(nm ? { name: nm } : {}) }, to: [{ email: to }], subject: clean(subject), textContent: text, ...(html ? { htmlContent: html } : {}) }]
    : ['https://api.resend.com/emails', { authorization: 'Bearer ' + cfg.key }, { from: cfg.from, to: [to], subject: clean(subject), text, ...(html ? { html } : {}) }];
  try { r = await f(req[0], { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...req[1] }, body: JSON.stringify(req[2]), signal: AbortSignal.timeout(cfg.timeoutMs || 15000) }); }
  catch (e) { const x = new Error('Email service unreachable: ' + (e.cause && e.cause.code || e.message)); x.temp = true; throw x; }
  if (r.status >= 200 && r.status < 300) return true;
  let m = ''; try { m = String((await r.json()).message || '').slice(0, 160); } catch {}
  const x = new Error(`Email service said (${r.status}): ${m || 'refused'}`); x.smtp = r.status; x.temp = r.status >= 500 || r.status === 429; throw x;
}
function send(cfg, to, subject, text, html) {
  if (cfg.api) return sendApi(cfg, to, subject, text, html);
  return new Promise((ok, bad) => {
    const addr = (/<([^>]+)>/.exec(cfg.from) || [null, cfg.from])[1];
    if (!/^[^\s@<>]+@[^\s@<>]+$/.test(to) || !/^[^\s@<>]+@[^\s@<>]+$/.test(addr)) return bad(new Error('Bad email address'));
    let sock, buf = '', waiter = null, done = false, upgraded = false;
    const fail = (e) => { if (done) return; done = true; try { sock.destroy(); } catch {} e = e instanceof Error ? e : new Error(String(e)); if (e.temp === undefined) e.temp = true; /* network trouble: worth retrying */ bad(e); };
    const timer = setTimeout(() => fail(new Error('Email server timed out')), cfg.timeoutMs || 15000);
    const hook = () => { sock.setEncoding('utf8'); sock.on('data', (d) => { buf += d; pump(); }); sock.on('error', fail); sock.on('close', () => { if (!done) fail(new Error('Email server closed the connection')); }); };
    const pump = () => { if (!waiter) return; const lines = buf.split('\r\n'); // a reply is finished by a line "NNN text" (no dash)
      for (let i = 0; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) { const reply = lines.slice(0, i + 1); buf = lines.slice(i + 1).join('\r\n'); const w = waiter; waiter = null; w({ code: Number(reply[i].slice(0, 3)), text: reply.join('\n') }); return; } };
    const read = () => new Promise((r) => { waiter = r; pump(); });
    const cmd = async (line, expect) => { sock.write(line + '\r\n'); const r = await read(); if (expect && !expect.includes(r.code)) { const e = new Error('Email server said: ' + r.text.slice(0, 120)); e.smtp = r.code; e.temp = r.code >= 400 && r.code < 500; throw e; } return r; };
    (async () => {
      sock = cfg.port === 465 ? tls.connect({ host: cfg.host, port: 465, servername: cfg.host, rejectUnauthorized: !cfg.insecure }) : net.connect({ host: cfg.host, port: cfg.port });
      hook(); let r = await read(); if (r.code !== 220) throw new Error('Email server said: ' + r.text.slice(0, 120));
      r = await cmd('EHLO markaz.local', [250]);
      if (cfg.port !== 465 && /STARTTLS/i.test(r.text)) { await cmd('STARTTLS', [220]); sock.removeAllListeners('data'); sock.removeAllListeners('close'); sock.removeAllListeners('error'); buf = ''; sock = tls.connect({ socket: sock, servername: cfg.host, rejectUnauthorized: !cfg.insecure }); hook(); upgraded = true; r = await cmd('EHLO markaz.local', [250]); }
      if (cfg.user) { if (/AUTH[^\n]*PLAIN/i.test(r.text)) await cmd('AUTH PLAIN ' + b64('\0' + cfg.user + '\0' + cfg.pass), [235]); else { await cmd('AUTH LOGIN', [334]); await cmd(b64(cfg.user), [334]); await cmd(b64(cfg.pass), [235]); } }
      await cmd('MAIL FROM:<' + addr + '>', [250]); await cmd('RCPT TO:<' + to + '>', [250, 251]); await cmd('DATA', [354]);
      const dom = (addr.split('@')[1] || 'localhost'), mid = `<${require('node:crypto').randomBytes(12).toString('hex')}@${dom}>`, wrap = (x) => (b64(x).match(/.{1,76}/g) || []).join('\r\n');
      const head = [`From: ${enc(clean(cfg.from)).replace(/^(.*)(<.*)$/, '$1$2')}`, `To: <${to}>`, `Subject: ${enc(clean(subject))}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${mid}`, 'Auto-Submitted: auto-generated', 'MIME-Version: 1.0'];
      let body; if (html) { const bd = 'mk_' + require('node:crypto').randomBytes(8).toString('hex'); head.push(`Content-Type: multipart/alternative; boundary="${bd}"`); body = [`--${bd}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(text), `--${bd}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(html), `--${bd}--`].join('\r\n'); }
      else { head.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'); body = wrap(text); }
      const msg = head.join('\r\n') + '\r\n\r\n' + body;
      await cmd(msg + '\r\n.', [250]); sock.write('QUIT\r\n'); done = true; clearTimeout(timer); sock.end(); ok(true);
    })().catch((e) => { clearTimeout(timer); fail(e); });
  });
}
// retries only temporary trouble (network, timeouts, SMTP 4xx); a refusal like 550 or a wrong password is final
async function sendRetry(cfg, to, subject, text, html, { delays = [1500, 4000], transport = send } = {}) {
  let last; for (let i = 0; i <= delays.length; i++) { try { await transport(cfg, to, subject, text, html); return { attempts: i + 1 }; } catch (e) { last = e; e.attempts = i + 1; if (e.temp !== true || i === delays.length) break; await new Promise((r) => setTimeout(r, delays[i])); } }
  throw last;
}
module.exports = { config, send, sendRetry };
