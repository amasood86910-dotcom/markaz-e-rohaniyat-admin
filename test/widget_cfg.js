// Home-screen widgets admin switch: validator, default and no side effects on other sections.
const assert = require('node:assert');
const C = require('../src/content');
assert.ok(C.NAMES.includes('widget_cfg'), 'section registered');
assert.deepStrictEqual(C.DEFAULTS.widget_cfg, { on: true, off_msg_ur: '', off_msg_en: '' }, 'default is ON');
const ok = C.SECTIONS.widget_cfg({});
assert.strictEqual(ok.on, true);
assert.strictEqual(C.SECTIONS.widget_cfg({ on: false, off_msg_en: 'x' }).on, false);
assert.strictEqual(C.SECTIONS.widget_cfg({ on: false, off_msg_en: 'x' }).off_msg_en, 'x');
assert.throws(() => C.SECTIONS.widget_cfg({ off_msg_en: 'x'.repeat(301) }), /./, 'message length is limited');
assert.throws(() => C.SECTIONS.widget_cfg('nope'), /./, 'must be an object');
const o = C.SECTIONS.widget_cfg({ on: true, price: 5, premium: true });
assert.deepStrictEqual(Object.keys(o).sort(), ['off_msg_en', 'off_msg_ur', 'on'], 'no price / Premium fields are accepted');
console.log('widget_cfg: all checks passed');
