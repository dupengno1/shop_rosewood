import test from 'node:test';
import assert from 'node:assert/strict';
import {managementRequest} from './hotel-transport';
test('hotel transport requests signed MC permissions and exact full-path audience',()=>{
  assert.deepEqual(managementRequest('https://management.example.test','/v1/stores/hotel/products/product/price'),{uri:'https://management.example.test/v1/stores/hotel/products/product/price',audiencePolicy:'forward-url-full-path',includeUserPermissions:true});
  assert.equal(managementRequest('https://management.example.test','/v1/stores/rosewood-hk/assortment/prod-1').uri,'https://management.example.test/v1/stores/rosewood-hk/assortment/prod-1');
  assert.equal(managementRequest('https://management.example.test','/v1/stores/rosewood-hk/local-products').uri,'https://management.example.test/v1/stores/rosewood-hk/local-products');
  assert.equal(managementRequest('https://management.example.test','/v1/stores/rosewood-hk/local-products/prod-2').uri,'https://management.example.test/v1/stores/rosewood-hk/local-products/prod-2');
});
test('hotel transport has no raw Commerce proxy, arbitrary origin or query escape',()=>{
  for(const origin of [undefined,'http://localhost:3105','https://management.test/path','https://user:secret@management.test'])assert.throws(()=>managementRequest(origin,'/v1/context'));
  for(const path of ['/products','//elsewhere.test/v1/context','/v1/stores/hotel/products/id/../../inventory','/v1/context?userId=other','/v1/stores/hotel/products/id/delete','/v1/context#fragment'])assert.throws(()=>managementRequest('https://management.test',path));
});
