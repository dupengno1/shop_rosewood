import test from 'node:test';
import assert from 'node:assert/strict';
import type {Product,EmbeddedPrice} from './api';
import {planB2bPriceUpsert,planPriceChange,priceAmount,priceEditIssue,productPriceRows} from './price-management';
const price:EmbeddedPrice={id:'price-hk',key:'retail-hk',value:{type:'centPrecision',currencyCode:'HKD',centAmount:1001,fractionDigits:2},country:'HK',channel:{id:'hk-channel',obj:{key:'rw-dist-hk'}},customerGroup:{id:'b2b-group'},validFrom:'2026-01-01T00:00:00Z',validUntil:'2027-01-01T00:00:00Z'};
const data={name:{en:'Shared product'},masterVariant:{id:1,sku:'SHARED',prices:[price]},variants:[]};
const product:Product={id:'product',version:9,priceMode:'Embedded',masterData:{current:data,staged:data,published:true,hasStagedChanges:true}};
test('staged price change preserves every supported scope and uses exact decimal-to-minor conversion',()=>{
 const plan=planPriceChange(product,1,'price-hk','19.99');
 assert.equal(plan.version,9);assert.equal(plan.newAmount,'19.99');assert.deepEqual(plan.payload,{version:9,actions:[{action:'changePrice',priceId:'price-hk',staged:true,price:{key:'retail-hk',value:{type:'centPrecision',currencyCode:'HKD',centAmount:1999},country:'HK',channel:{typeId:'channel',id:'hk-channel'},customerGroup:{typeId:'customer-group',id:'b2b-group'},validFrom:price.validFrom,validUntil:price.validUntil}}]});
 assert.equal(price.value!.centAmount,1001);assert.equal(plan.payload.actions.length,1);assert.equal(productPriceRows(product)[0].channel,'rw-dist-hk');
});
test('prices reject invalid precision, unsafe amounts, no-op updates, wrong source and unsupported dimensions',()=>{
 for(const value of ['1.999','-1','1e3',' 1','01','900719925474099.12','10.01'])assert.throws(()=>planPriceChange(product,1,'price-hk',value));
 assert.throws(()=>planPriceChange({...product,priceMode:'Standalone'},1,'price-hk','1'),/Standalone/);
 assert.throws(()=>planPriceChange(product,2,'price-hk','1'),/changed/);
 for(const complex of [{custom:{fields:{x:true}}},{tiers:[]},{recurrencePolicy:{id:'recurrence'}},{discounted:{value:{centAmount:10}}},{newFutureScope:'preserve-me'}])assert.ok(priceEditIssue({...price,...complex}));
 assert.ok(priceEditIssue({...price,value:{...price.value,type:'highPrecision'}}));
});
test('zero- and three-decimal currency prices are handled without two-decimal assumptions',()=>{
 const withMoney=(currencyCode:string,fractionDigits:number,centAmount:number):Product=>({...product,masterData:{...product.masterData,staged:{...data,masterVariant:{...data.masterVariant,prices:[{...price,value:{type:'centPrecision',currencyCode,fractionDigits,centAmount}}]}}}});
 assert.equal(planPriceChange(withMoney('JPY',0,5),1,'price-hk','19').payload.actions[0].price.value.centAmount,19);
 assert.throws(()=>planPriceChange(withMoney('JPY',0,5),1,'price-hk','19.1'));
 assert.equal(planPriceChange(withMoney('KWD',3,1234),1,'price-hk','0.001').payload.actions[0].price.value.centAmount,1);
 assert.equal(priceAmount({value:{type:'centPrecision',currencyCode:'KWD',fractionDigits:3,centAmount:1}}),'0.001');
});
test('006: planB2bPriceUpsert creates and updates dated property B2B prices and blocks overlapping effective date windows',()=>{
 const addPlan=planB2bPriceUpsert(product,{
  variantId:1,
  channelId:'hk-channel',
  customerGroupId:'b2b-group',
  customerGroupLabel:'Rosewood Hong Kong',
  currencyCode:'HKD',
  country:'HK',
  amount:'520.00',
  validFrom:'2027-01-02',
  validUntil:'2027-12-31',
 });
 assert.equal(addPlan.operation,'add');
 assert.equal(addPlan.payload.actions[0].action,'addPrice');
 assert.equal(addPlan.payload.actions[0].price.value.centAmount,52000);
 assert.equal(addPlan.validFrom,'2027-01-02T00:00:00.000Z');
 assert.equal(addPlan.validUntil,'2027-12-31T23:59:59.000Z');

 // Overlapping window on same SKU + channel + property customerGroup is rejected
 assert.throws(()=>planB2bPriceUpsert(product,{
  variantId:1,
  channelId:'hk-channel',
  customerGroupId:'b2b-group',
  currencyCode:'HKD',
  country:'HK',
  amount:'510.00',
  validFrom:'2026-06-01',
  validUntil:'2027-06-01',
 }),/overlap/i);

 // Updating the existing price row itself with adjusted dates succeeds without self-overlap
 const updatePlan=planB2bPriceUpsert(product,{
  variantId:1,
  priceId:'price-hk',
  channelId:'hk-channel',
  customerGroupId:'b2b-group',
  currencyCode:'HKD',
  country:'HK',
  amount:'499.00',
  validFrom:'2026-02-01',
  validUntil:'2026-11-30',
 });
 assert.equal(updatePlan.operation,'update');
 assert.equal(updatePlan.payload.actions[0].action,'changePrice');
});
