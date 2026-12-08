'use strict';
// Production configuration check. Run on the server (GoDaddy shell/Runtime) or locally with the same variables:  node scripts/check-env.js
// Exit 1 on any FAIL. WARN = works but not recommended. Prints names only, never values.
const E = process.env, out = []; const add = (lvl, msg) => out.push([lvl, msg]);
const has = (k) => !!(E[k] && String(E[k]).trim());
if (!has('PUBLIC_URL')) add('FAIL', 'PUBLIC_URL is not set (links, CORS and the snapshot key depend on it)'); else if (!/^https:\/\//i.test(E.PUBLIC_URL)) add('FAIL', 'PUBLIC_URL must start with https://');
if (E.ALLOW_INSECURE_HTTP) add('FAIL', 'ALLOW_INSECURE_HTTP is set: remove it in production');
if (has('ADMIN_PASSWORD') || has('ADMIN_USERNAME')) add('FAIL', 'ADMIN_USERNAME / ADMIN_PASSWORD still set: they were only for the first start, delete both from Preview and Publish secrets');
const db = ['DB_HOST', 'DB_USER' , 'DB_PASSWORD', 'DB_NAME'].map((k) => [k, has(k) || (k === 'DB_USER' && has('DB_USERNAME')) || (k === 'DB_NAME' && has('DB_DATABASE'))]);
const miss = db.filter((x) => !x[1]).map((x) => x[0]); if (miss.length === 4) add('FAIL', 'No MySQL settings: data lives on the server disk only and can be lost on redeploy'); else if (miss.length) add('FAIL', 'MySQL settings incomplete, missing: ' + miss.join(', '));
if (has('MARKAZ_KEY') && !/^[0-9a-f]{64}$/i.test(E.MARKAZ_KEY)) add('FAIL', 'MARKAZ_KEY must be 64 hex characters');
if (!has('MARKAZ_KEY')) add('WARN', 'MARKAZ_KEY not set: the key is generated into the data folder; make sure that folder is part of the MySQL snapshot flow');
if (has('SNAPSHOT_RESTORE')) add('WARN', 'SNAPSHOT_RESTORE=' + E.SNAPSHOT_RESTORE + ' is set: use it for one start only, then remove');
const api = /^(resend|brevo)$/i.test(E.MAIL_API || '') && has('MAIL_API_KEY'), smtp = has('SMTP_HOST');
if (!api && !smtp) add('WARN', 'E-mail is off (neither MAIL_API+MAIL_API_KEY nor SMTP_HOST): password-reset and verification mails will not be sent'); else if (!has('SMTP_FROM')) add('FAIL', 'SMTP_FROM is not set');
if (smtp && !api) add('WARN', 'SMTP only: GoDaddy blocks ports 465/587, prefer MAIL_API=brevo or resend');
if (E.MAIL_API && !/^(resend|brevo)$/i.test(E.MAIL_API)) add('FAIL', 'MAIL_API must be resend or brevo');
if (E.TRUST_PROXY !== undefined && !/^(0|1|true|false)$/i.test(E.TRUST_PROXY)) add('WARN', 'TRUST_PROXY has an unusual value');
if (/^(development|test)$/i.test(E.NODE_ENV || '')) add('WARN', 'NODE_ENV is ' + E.NODE_ENV);
const major = +process.versions.node.split('.')[0]; if (major < 22) add('FAIL', 'Node ' + process.versions.node + ': needs Node 22 or newer (node:sqlite)');
if (!out.length) add('OK', 'all production settings look right');
for (const [l, m] of out) console.log(l.padEnd(5) + m);
const fails = out.filter((x) => x[0] === 'FAIL').length; console.log(fails ? `\n${fails} FAIL: fix before going live` : '\nno FAIL'); process.exit(fails ? 1 : 0);
