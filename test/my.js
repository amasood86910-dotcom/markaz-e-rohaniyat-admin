'use strict';
// My Islamic Dashboard config (my_cfg): validator, defaults, published as-is. (Personal data never reaches the server.)
const assert = require('node:assert'); const C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const bad = (v, re) => assert.throws(() => C.clean('my_cfg', v), (e) => e instanceof C.VErr && re.test(e.message));
t('my_cfg exists, empty by default, not under Islamic verification (it holds switches and one text)', () => { assert.ok(C.NAMES.includes('my_cfg')); assert.deepStrictEqual(C.DEFAULTS.my_cfg, {}); assert.ok(!C.VSECS.includes('my_cfg')); });
t('history length: empty or a whole number 20-500; anything else is refused', () => { assert.strictEqual(C.clean('my_cfg', {}).hist_max, ''); assert.strictEqual(C.clean('my_cfg', { hist_max: '20' }).hist_max, 20); assert.strictEqual(C.clean('my_cfg', { hist_max: 500 }).hist_max, 500); for (const v of ['19', '501', '1.5', 'abc', '-3']) bad({ hist_max: v }, /whole number from 20 to 500/); });
t('twelve hide switches are booleans (off unless explicitly true); courses text in Urdu and English kept', () => { const o = C.clean('my_cfg', { off_audio: true, off_courses: 'yes', courses_ur: 'اردو', courses_en: 'English' }); assert.strictEqual(o.off_audio, true); assert.strictEqual(o.off_courses, false); assert.strictEqual(o.off_bookmarks, false); assert.strictEqual(Object.keys(o).filter((k) => k.startsWith('off_')).length, 12); assert.deepStrictEqual([o.courses_ur, o.courses_en], ['اردو', 'English']); });
t('published as-is for the app; the other keys are untouched', () => { const o = C.build({ my_cfg: { off_audio: true } }, 'https://x.example'); assert.strictEqual(o.my_cfg.off_audio, true); for (const k of ['kd_items', 'sp_pages', 'calc_cfg', 'hajj_steps', 'sl_orders', 'fatawa', 'duas']) assert.ok(k in o, k); });
console.log(`\n${pass} passed`);
