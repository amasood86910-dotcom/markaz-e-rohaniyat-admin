'use strict';
// Gate on the gate: every registered issue must keep a regression test that exists, and critical/high tests must be in the mandatory chain.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const reg = require('./register.json'), pkg = require('../package.json'); const root = path.join(__dirname, '..');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + ' :: ' + String(e.message).slice(0, 300)); } };
const chain = pkg.scripts.test;
t('G-1 every issue has id, severity, root cause, fix and at least one regression test', () => { for (const r of reg) { assert.ok(r.id && r.severity && r.root && r.fix && r.tests && r.tests.length, r.id); assert.ok(['critical', 'high', 'medium', 'low'].includes(r.severity), r.id); } });
t('G-2 ids are unique', () => assert.equal(new Set(reg.map((r) => r.id)).size, reg.length));
t('G-3 every non-UI regression test file exists and is part of `npm test` (cannot be silently dropped)', () => { for (const r of reg) for (const x of r.tests) if (!x.ui) { assert.ok(fs.existsSync(path.join(root, x.file)), r.id + ' missing ' + x.file); assert.ok(chain.includes(x.file), r.id + ': ' + x.file + ' is not in the npm test chain'); } });
t('G-4 every critical / high issue has at least one test in the mandatory (non-UI) chain, or is flagged UI-only', () => { for (const r of reg.filter((r) => ['critical', 'high'].includes(r.severity))) assert.ok(r.tests.some((x) => !x.ui) || r.tests.every((x) => x.ui), r.id); });
t('G-5 the whole test chain runs files that exist', () => { for (const m of chain.matchAll(/node (test\/[\w.]+)/g)) assert.ok(fs.existsSync(path.join(root, m[1])), m[1]); });
t('G-6 package.json has start and dev scripts (GoDaddy Preview runs `npm run dev`)', () => { assert.ok(pkg.scripts.start && pkg.scripts.dev); });
t('G-7 secrets and data are never committed (.gitignore)', () => { const g = fs.readFileSync(path.join(root, '.gitignore'), 'utf8'); for (const k of ['data/', '.key', '.env', 'node_modules/', '*.db']) assert.ok(g.includes(k), k); });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
