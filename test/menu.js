'use strict';
// Dynamic menu (menu_cfg): validator, hierarchy rules, defaults, published as-is (hidden built-ins must reach the app)
const assert = require('node:assert'); const C = require('../src/content');
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('FAIL  ' + n + ' :: ' + e.message); process.exitCode = 1; } };
const bad = (v, re) => assert.throws(() => C.clean('menu_cfg', v), (e) => e instanceof C.VErr && re.test(e.message));
const L = (o) => ({ id: 'lk1', kind: 'link', ur: 'ویب', en: 'Web', url: 'https://example.org/a', ...o });
t('menu_cfg exists, is empty by default (= no change) and is not under Islamic verification', () => { assert.ok(C.NAMES.includes('menu_cfg')); assert.deepStrictEqual(C.DEFAULTS.menu_cfg, []); assert.ok(!C.VSECS.includes('menu_cfg')); });
t('a link, a sub-menu, a group and a built-in tile change are accepted with defaults filled in', () => {
  const o = C.clean('menu_cfg', [{ id: 'g1', kind: 'group', ur: 'گروپ', en: 'Group', order: 2 }, { id: 's1', kind: 'sub', parent: 'g1', en: 'More' }, L({ parent: 's1', id: 'lk1' }), { id: 'hide_qibla', kind: 'tile', ref: 'qibla', on: false }]);
  assert.strictEqual(o.length, 4); assert.strictEqual(o[2].access, 'public'); assert.strictEqual(o[2].on, true); assert.strictEqual(o[2].web, true); assert.strictEqual(o[3].on, false); assert.strictEqual(o[3].ref, 'qibla'); });
t('ids: lowercase letters/digits/_, no duplicates', () => { bad([L({ id: 'Bad Id' })], /id uses lowercase/); bad([L(), L()], /duplicate id/); bad([{ kind: 'link' }], /id/); });
t('kind and access are checked', () => { bad([L({ kind: 'page' })], /kind must be/); bad([L({ access: 'vip' })], /access must be/); });
t('links must be http(s); a name is needed for your own items; a tile change needs its target', () => { bad([L({ url: '' })], /link/); bad([L({ url: 'javascript:alert(1)' })], /./); bad([L({ url: 'http://example.org' })], /https/); bad([L({ ur: '', en: '' })], /name/); bad([{ id: 'x1', kind: 'tile' }], /target/); assert.doesNotThrow(() => C.clean('menu_cfg', [{ id: 'g_p', kind: 'group', ref: '📿', on: false }])); });
t('hierarchy: parent must exist and be a group or sub-menu; groups are top level', () => { bad([L({ parent: 'nope' })], /does not exist/); bad([L({ id: 'a1' }), L({ id: 'b1', parent: 'a1' })], /must be a group or a sub-menu/); bad([{ id: 'g1', kind: 'group', en: 'G', parent: 's1' }, { id: 's1', kind: 'sub', en: 'S' }], /top level/); });
t('a link can sit directly in a built-in group (by its emoji)', () => { const o = C.clean('menu_cfg', [L({ parent: '📿' })]); assert.strictEqual(o[0].parent, '📿'); bad([{ id: 'g2', kind: 'group', en: 'G', parent: '📿' }], /top level/); });
t('no circular hierarchy (an item inside itself or inside its own child)', () => { bad([{ id: 's1', kind: 'sub', en: 'S', parent: 's1' }], /circular/); bad([{ id: 's1', kind: 'sub', en: 'S', parent: 's2' }, { id: 's2', kind: 'sub', en: 'T', parent: 's1' }], /circular/); });
t('depth is limited to 5 levels', () => { const mk = (n) => { const a = [{ id: 'g0', kind: 'group', en: 'G' }]; for (let i = 1; i <= n; i++) a.push({ id: 's' + i, kind: 'sub', en: 'S' + i, parent: i === 1 ? 'g0' : 's' + (i - 1) }); return a; }; assert.doesNotThrow(() => C.clean('menu_cfg', mk(4))); bad(mk(5), /too deep/); });
t('published as-is: hidden items still reach the app (they hide built-in tiles); other keys untouched', () => { const o = C.build({ menu_cfg: [{ id: 'hq', kind: 'tile', ref: 'qibla', on: false }] }, 'https://x.example'); assert.strictEqual(o.menu_cfg.length, 1); assert.strictEqual(o.menu_cfg[0].on, false); for (const k of ['my_cfg', 'kd_items', 'sp_pages', 'duas', 'fatawa']) assert.ok(k in o, k); });
console.log(`\n${pass} passed`);
