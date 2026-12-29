import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCommerceRequest} from './api-policy';
const key='62ea1e10-e313-4dfd-8b59-01daff5b7ff3';
test('only registered operation containers can be read or versioned-written',()=>{
  for(const container of ['rw-mc-wms-operations','rw-mc-oms-operations','rw-mc-pim-reports']){
    assert.doesNotThrow(()=>validateCommerceRequest(`custom-objects/${container}?limit=20`));
    assert.doesNotThrow(()=>validateCommerceRequest(`custom-objects/${container}/${key}`));
    assert.doesNotThrow(()=>validateCommerceRequest('custom-objects',{container,key,version:0,value:{status:'draft'}}));
  }
  for(const body of [{container:'other',key,version:0,value:{}},{container:'rw-mc-wms-operations',key,value:{}},{container:'rw-mc-wms-operations',key:'../other',version:0,value:{}}])assert.throws(()=>validateCommerceRequest('custom-objects',body));
  assert.throws(()=>validateCommerceRequest('custom-objects?limit=500'));
  assert.throws(()=>validateCommerceRequest(`custom-objects/other/${key}`));
});
test('API access rejects URL traversal and channel writes',()=>{
  for(const path of ['https://other.invalid/orders','/orders','orders/../custom-objects','orders/%2e%2e/custom-objects','orders\\x','orders#other'])assert.throws(()=>validateCommerceRequest(path));
  assert.doesNotThrow(()=>validateCommerceRequest('channels?where=roles%20contains%20all%20(%22InventorySupply%22)'));
  assert.throws(()=>validateCommerceRequest('channels',{key:'new'}));
});
test('catalog membership lookup is read-only and does not grant product selection mutations',()=>{
 assert.doesNotThrow(()=>validateCommerceRequest('product-selections/key=rosewood-us-catalog/products?limit=100'));
 assert.throws(()=>validateCommerceRequest('product-selections/key=rosewood-us-catalog',{version:1,actions:[]}));
 assert.throws(()=>validateCommerceRequest('product-selections/key=rosewood-global-shared',{version:1,actions:[{action:'addProduct',product:{typeId:'product',id:key}}]}));
 assert.doesNotThrow(()=>validateCommerceRequest('product-selections/key=rosewood-hk-curated',{version:1,actions:[{action:'addProduct',product:{typeId:'product',id:key}}]}));
 assert.doesNotThrow(()=>validateCommerceRequest('product-selections/key=rosewood-hk-local',{version:1,actions:[{action:'removeProduct',product:{typeId:'product',id:key}}]}));
 assert.doesNotThrow(()=>validateCommerceRequest('product-selections/key=rosewood-global-catalog',{version:1,actions:[{action:'addProduct',product:{typeId:'product',id:key}}]}));
 assert.doesNotThrow(()=>validateCommerceRequest('categories?limit=100'));
 assert.throws(()=>validateCommerceRequest('categories',{key:'illegal-write'}));
 assert.doesNotThrow(()=>validateCommerceRequest('tax-categories?limit=20'));
 assert.throws(()=>validateCommerceRequest('tax-categories',{key:'illegal-write'}));
 assert.doesNotThrow(()=>validateCommerceRequest('customer-groups?limit=100'));
 assert.throws(()=>validateCommerceRequest('customer-groups',{key:'new'}));
 assert.doesNotThrow(()=>validateCommerceRequest('custom-objects/rw-perishable-quota-ledger/PROP-HK-CAKE-007_2026-12-22'));
 assert.doesNotThrow(()=>validateCommerceRequest('custom-objects',{container:'rw-perishable-quota-ledger',key:'PROP-HK-CAKE-007_2026-12-22',version:0,value:{consumed:2}}));
 assert.doesNotThrow(()=>validateCommerceRequest('product-discounts?where=isActive%3Dtrue&limit=25'));
 assert.throws(()=>validateCommerceRequest('product-discounts',{name:{en:'Illegal write'}}));
});
test('only an exact source Cart UUID and reservation expansion are allowed read-only',()=>{
 const path=`carts/${key}?expand=lineItems[*].reservation.inventoryEntry.supplyChannel`;
 assert.doesNotThrow(()=>validateCommerceRequest(path));
 assert.doesNotThrow(()=>validateCommerceRequest(`carts/${key}?expand=${encodeURIComponent('lineItems[*].reservation.inventoryEntry.supplyChannel')}`));
 for(const candidate of [`carts/${key}`,`carts/${key}?expand=customer`,`carts/${key}?expand=lineItems[*].reservation.inventoryEntry.supplyChannel&limit=20`,`carts/${key}/`,`carts/key=other?expand=lineItems[*].reservation.inventoryEntry.supplyChannel`,'carts?limit=500',path+'&expand=customer'])assert.throws(()=>validateCommerceRequest(candidate));
 assert.throws(()=>validateCommerceRequest(path,{version:1,actions:[]}));
});
test('Store-fenced order queries and Store directory lookups are read-only',()=>{
 assert.doesNotThrow(()=>validateCommerceRequest('in-store/key=rosewood-hk/orders?limit=100&sort=createdAt%20desc'));
 assert.doesNotThrow(()=>validateCommerceRequest('stores?limit=100'));
 assert.throws(()=>validateCommerceRequest('in-store/key=rosewood-hk/orders',{version:1,actions:[]}));
 assert.throws(()=>validateCommerceRequest('in-store/key=../orders?limit=10'));
 assert.throws(()=>validateCommerceRequest('stores',{key:'new-store'}));
 assert.doesNotThrow(()=>validateCommerceRequest('carts',{
   currency:'HKD',country:'HK',taxMode:'Platform',inventoryMode:'None',
   store:{typeId:'store',key:'rosewood-hk'},customerEmail:'staff@rosewood.test',
   shippingAddress:{country:'HK',firstName:'Rosewood',lastName:'Guest'},
   lineItems:[{sku:'RW-GLB-CANDLE-001',quantity:1}],
 }));
 assert.throws(()=>validateCommerceRequest('carts',{currency:'HKD',country:'HK',lineItems:[],shippingAddress:{country:'HK'}}));
 assert.throws(()=>validateCommerceRequest('carts',{currency:'HKD',country:'HK',lineItems:[{sku:'RW-GLB-CANDLE-001',quantity:1}],shippingAddress:{country:'HK'},unexpectedField:true}));
});

test('Store-scoped ProductTailoring reads, copy-from-global initialization and versioned publish mutations are enforced',()=>{
 assert.doesNotThrow(()=>validateCommerceRequest(`product-tailoring?where=product(id%3D%22${key}%22)`));
 assert.doesNotThrow(()=>validateCommerceRequest(`in-store/key=rosewood-hk/product-tailoring?where=product(id%3D%22${key}%22)&limit=1`));
 assert.doesNotThrow(()=>validateCommerceRequest('in-store/key=rosewood-hk/product-tailoring',{
  product:{typeId:'product',id:key},
  name:{en:'Bois Cachemire Signature Candle','zh-TW':'Bois Cachemire HK'},
  description:{en:'Rosewood signature scent'},
  publish:true,
 }));
 assert.doesNotThrow(()=>validateCommerceRequest(`in-store/key=rosewood-hk/products/${key}/product-tailoring`,{
  version:1,
  actions:[
   {action:'setName',name:{en:'Bois Cachemire Signature Candle'},staged:true},
   {action:'publish'},
  ],
 }));
 assert.doesNotThrow(()=>validateCommerceRequest(`product-tailoring/${key}`,{
  version:2,
  actions:[{action:'publish'}],
 }));
 assert.throws(()=>validateCommerceRequest('in-store/key=other-tenant/product-tailoring',{product:{typeId:'product',id:key}}));
 assert.throws(()=>validateCommerceRequest('in-store/key=rosewood-hk/product-tailoring',{product:{typeId:'order',id:key}}));
 assert.throws(()=>validateCommerceRequest(`product-tailoring/${key}`,{version:1,actions:[{action:'deleteEverything'}]}));
});
