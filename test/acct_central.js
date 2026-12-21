const assert=require('assert');const C=require('../src/content');
let p=0;const t=(n,f)=>{f();console.log('  ok  '+n);p++};
t('old account (no flags) stays Donations-only',()=>{const r=C.clean('bank_accounts',[{label:{ur:'a',en:'b'},no:'1'}])[0];assert.strictEqual(r.use_don,true);assert.strictEqual(r.use_prem,false);assert.strictEqual(r.use_acad,false);assert.strictEqual(r.kind,'bank')});
t('wallet kind and flags are kept',()=>{const r=C.clean('bank_accounts',[{no:'2',kind:'wallet',use_don:false,use_prem:true,use_acad:true}])[0];assert.strictEqual(r.kind,'wallet');assert.strictEqual(r.use_don,false);assert.strictEqual(r.use_prem,true);assert.strictEqual(r.use_acad,true)});
t('unknown kind falls back to bank',()=>{assert.strictEqual(C.clean('bank_accounts',[{no:'3',kind:'zzz'}])[0].kind,'bank')});
console.log(p+' passed, 0 failed');
