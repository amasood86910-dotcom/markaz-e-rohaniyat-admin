'use strict';
// Usage: node scripts/create-admin.js <username> [role]    (password is asked; it is never echoed or stored in shell history)
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), readline = require('node:readline');
const { Store } = require('../src/db');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data'); fs.mkdirSync(DATA, { recursive: true });
let key = process.env.MARKAZ_KEY; if (!key) { const f = path.join(DATA, '.key'); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); key = fs.readFileSync(f, 'utf8').trim(); }
const store = Store(path.join(DATA, 'markaz.db'), { keyHex: key, baseUrl: process.env.PUBLIC_URL || '' });
const ask = (q, hide) => new Promise((ok) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true }); if (hide) { rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); }; } rl.question(q, (a) => { rl.close(); if (hide) console.log(); ok(a); }); });
(async () => {
  const username = process.argv[2] || await ask('Username: '); const role = process.argv[3] || (store.adminCount() ? 'editor' : 'owner');
  const pw = process.env.ADMIN_PASSWORD || await ask('Password (min 12 chars): ', true);
  if (!process.env.ADMIN_PASSWORD) { const pw2 = await ask('Repeat password: ', true); if (pw !== pw2) { console.error('Passwords differ'); process.exit(1); } }
  try { store.createAdmin(username, pw, role); store.audit('cli', 'user.create', `${username} (${role})`, 'local'); console.log(`Created ${role} "${username}". At first login the panel shows the 2-step secret to add to Google Authenticator / Authy.`); }
  catch (e) { console.error('Error:', e.message); process.exit(1); }
})();
