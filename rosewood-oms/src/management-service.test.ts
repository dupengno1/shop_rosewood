import test from 'node:test';
import assert from 'node:assert/strict';
import {fsyncSync,mkdtempSync,readFileSync,rmSync,writeFileSync,writeSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createManagementService,DEVELOPMENT_PROJECT,validateGrants,type Grant,type Session} from '../server/management';
import {DevelopmentAudit,digest,type AuditIo} from '../server/audit';

const permissions=['canViewRosewoodHotelManagement','canManageRosewoodHotelManagementPriceEditing','canManageRosewoodHotelManagementInventory','canManageRosewoodHotelManagementPublishing'];
const editor:Session={userId:'editor',projectKey:DEVELOPMENT_PROJECT,userPermissions:permissions};
const publisher:Session={...editor,userId:'publisher'};
function setup(t:any,io?:AuditIo){
  const directory=mkdtempSync(join(tmpdir(),'rw-management-')),path=join(directory,'audit.ndjson'),audit=new DevelopmentAudit(path,io);
  t.after(()=>{audit.close();rmSync(directory,{recursive:true,force:true});});
  const data={name:{en:'Hotel product'},description:{en:'Product'},masterVariant:{id:1,sku:'sku-1',images:[{url:'https://example.test/product.jpg'}],prices:[{id:'price-1',value:{type:'centPrecision',fractionDigits:2,currencyCode:'USD',centAmount:100},channel:{id:'dist-1'}},{id:'price-other',value:{type:'centPrecision',fractionDigits:2,currencyCode:'HKD',centAmount:100},channel:{id:'dist-other'}}]},variants:[]};
  const product:any={id:'product-1',version:1,priceMode:'Embedded',masterData:{staged:structuredClone(data),current:structuredClone(data),hasStagedChanges:false,published:true}};
  const store:any={key:'hotel-one',version:1,supplyChannels:[{id:'supply-1'}],distributionChannels:[{id:'dist-1'}],productSelections:[{active:true,productSelection:{id:'selection-1'}}]};
  const inventory:any={id:'inventory-1',version:1,sku:'sku-1',supplyChannel:{id:'supply-1'},quantityOnStock:5,availableQuantity:5};
  const state={product,store,inventory,member:true,selectedSku:'sku-1',writeFail:false,writes:0,pendingIntent:false,otherStores:[] as any[]};
  const grants:Grant[]=[{userId:'editor',stores:['hotel-one'],distributionChannels:['dist-1'],visibleSupplyChannels:['supply-1'],editableSupplyChannels:['supply-1'],sellableSupplyChannels:['supply-1'],priceScopes:[{channel:'dist-1',currency:'USD',country:null,customerGroup:null,validFrom:null,validUntil:null}],actions:['read','price-edit','inventory-adjust']},{userId:'publisher',stores:['hotel-one'],distributionChannels:['dist-1'],visibleSupplyChannels:[],editableSupplyChannels:[],sellableSupplyChannels:[],priceScopes:[],actions:['read','publish'],centralPublisher:true},{userId:'viewer',stores:['hotel-one'],distributionChannels:['dist-1'],visibleSupplyChannels:['supply-1'],editableSupplyChannels:[],sellableSupplyChannels:[],priceScopes:[{channel:'dist-1',currency:'USD',country:null,customerGroup:null,validFrom:null,validUntil:null}],actions:['read']}];
  const api:any=async(path:string,payload:any)=>{
    if(payload){
      state.writes++;assert.equal(audit.rows.at(-1)?.state,'prepared');assert.ok(readFileSync(auditPath(),'utf8').endsWith('\n'));
      if(state.writeFail)throw Error('lost response');
      if(path==='products/product-1'){
        assert.equal(payload.version,state.product.version);state.product.version++;
        for(const action of payload.actions){
          if(action.action==='changePrice'){const price=state.product.masterData.staged.masterVariant.prices.find((row:any)=>row.id===action.priceId);Object.assign(price,action.price);state.product.masterData.hasStagedChanges=true;}
          else if(action.action==='publish'){state.product.masterData.current=structuredClone(state.product.masterData.staged);state.product.masterData.hasStagedChanges=false;}
          else assert.fail('Unexpected write action');
        }return structuredClone(state.product);
      }
      if(path==='inventory/inventory-1'){state.inventory.version++;state.inventory.quantityOnStock=payload.actions[0].quantity;return structuredClone(state.inventory);}
      assert.fail('Unexpected write path');
    }
    if(path.startsWith('stores?'))return {results:[structuredClone(state.store),...structuredClone(state.otherStores)],total:state.otherStores.length+1};
    if(path.startsWith('custom-objects/'))return {results:state.pendingIntent?[{value:{pending:{inventoryId:state.inventory.id}}}]:[]};
    if(path.startsWith('stores/key='))return structuredClone(state.store);
    if(path.startsWith('in-store/')){if(!state.member)throw Error('Not found');const projected=structuredClone(state.product.masterData.staged);projected.masterVariant.sku=state.selectedSku;return {id:state.product.id,version:state.product.version,...projected};}
    if(path==='products/product-1')return structuredClone(state.product);
    if(path.startsWith('products?'))return {results:[{id:state.product.id}]};
    if(path==='inventory/inventory-1')return structuredClone(state.inventory);
    assert.fail('Unexpected read path '+path);
  };
  const auditPath=()=>path;
  return {service:createManagementService({api,audit,grants}),state,audit,path,directory,grants};
}
const priceBody={version:1,variantId:1,priceId:'price-1',amount:'2.00',reason:'Hotel seasonal price'};
const pricePath='/v1/stores/hotel-one/products/product-1/price';
test('unassigned identities and cross-Project/Store access fail before data reads',async t=>{
  const {service,state}=setup(t);
  for(const session of [{...editor,userId:'unknown'},{...editor,projectKey:'production'}])await assert.rejects(service(session,'GET','/v1/stores/hotel-one/products/product-1'),/denied/);
  await assert.rejects(service(editor,'GET','/v1/stores/hotel-two/products/product-1'),/denied/);assert.equal(state.writes,0);
});
test('server grants require signed MC action permissions; viewer cannot alter prices',async t=>{
  const {service,state}=setup(t);
  await assert.rejects(service({...editor,userPermissions:[]},'POST',pricePath,priceBody),/denied/);
  await assert.rejects(service({...editor,userId:'viewer'},'POST',pricePath,priceBody),/denied/);assert.equal(state.writes,0);
});
test('context actions intersect server grants and signed session permissions',async t=>{
  const {service}=setup(t),result=await service({...editor,userPermissions:['canViewRosewoodHotelManagement']},'GET','/v1/context');assert.deepEqual(result.actions,['read']);
});
test('hotel product reads redact other distribution-channel prices',async t=>{
  const {service}=setup(t);const product=await service(editor,'GET','/v1/stores/hotel-one/products/product-1');
  assert.deepEqual(product.masterVariant.prices.map((p:any)=>p.id),['price-1']);
});
test('same-channel other customer group, market and currency prices remain private',async t=>{
  const {service,state}=setup(t),price=state.product.masterData.staged.masterVariant.prices[0];
  for(const extra of [{id:'b2b',customerGroup:{id:'other-group'}},{id:'market',country:'HK'},{id:'currency',value:{...price.value,currencyCode:'HKD'}}])state.product.masterData.staged.masterVariant.prices.push({...structuredClone(price),...extra});
  const product=await service(editor,'GET','/v1/stores/hotel-one/products/product-1');assert.deepEqual(product.masterVariant.prices.map((p:any)=>p.id),['price-1']);
  for(const priceId of ['b2b','market','currency'])await assert.rejects(service(editor,'POST',pricePath,{...priceBody,priceId}),/denied/);
  assert.equal(state.writes,0);
});
test('hotel product DTO does not disclose arbitrary attributes or warehouse availability',async t=>{
  const {service,state}=setup(t);Object.assign(state.product.masterData.staged.masterVariant,{attributes:[{name:'hotel-secret',value:'private'}],availability:{channels:{'other-warehouse':{availableQuantity:10}}}});
  const product=await service(editor,'GET','/v1/stores/hotel-one/products/product-1');assert.equal(product.masterVariant.attributes,undefined);assert.equal(product.masterVariant.availability,undefined);
});
test('fresh Store activation and native variant projection gate hotel access',async t=>{
  const {service,state}=setup(t);state.store.productSelections[0].active=false;
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/denied/);
  state.store.productSelections[0].active=true;state.selectedSku='other-sku';
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/denied/);assert.equal(state.writes,0);
});
test('cross-channel price edits and changed native distribution assignment are rejected',async t=>{
  const {service,state}=setup(t);
  await assert.rejects(service(editor,'POST',pricePath,{...priceBody,priceId:'price-other'}),/denied/);
  state.store.distributionChannels=[];await assert.rejects(service(editor,'POST',pricePath,priceBody),/denied/);assert.equal(state.writes,0);
});
test('server constructs staged action and durably logs actor, reason, before and after',async t=>{
  const {service,state,audit}=setup(t);const result=await service(editor,'POST',pricePath,priceBody);
  assert.equal(result.version,2);assert.equal(state.product.masterData.current.masterVariant.prices[0].value.centAmount,100);
  assert.deepEqual(audit.rows.map(r=>r.state),['prepared','confirmed']);assert.equal(audit.rows[0].actor,'editor');assert.equal(audit.rows[0].reason,priceBody.reason);assert.ok(audit.rows[1].stagedDigest);
});
test('unreviewed staged content cannot hitchhike on a managed price adjustment',async t=>{
  const {service,state}=setup(t);state.product.masterData.hasStagedChanges=true;state.product.masterData.staged.name.en='Other unpublished edit';
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/Unreviewed staged/);assert.equal(state.writes,0);
});
test('publisher reviews complete staged data and a second identity publishes',async t=>{
  const {service,state}=setup(t);await service(editor,'POST',pricePath,priceBody);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/products/product-1/publish',{version:2,reason:'Approve release'}),/denied/);
  const review=await service(publisher,'GET','/v1/stores/hotel-one/products/product-1/publication-review');
  assert.equal(review.product.masterData.staged.masterVariant.prices.length,2);
  await service(publisher,'POST','/v1/stores/hotel-one/products/product-1/publish',{version:2,reviewDigest:review.reviewDigest,reason:'Reviewed complete product release'});
  assert.equal(state.product.masterData.hasStagedChanges,false);assert.equal(state.writes,2);
});
test('publisher rejects changed full staged digest and stale versions',async t=>{
  const {service,state}=setup(t);await service(editor,'POST',pricePath,priceBody);
  const review=await service(publisher,'GET','/v1/stores/hotel-one/products/product-1/publication-review');
  state.product.masterData.staged.name.en='Unapproved';
  await assert.rejects(service(publisher,'POST','/v1/stores/hotel-one/products/product-1/publish',{version:2,reviewDigest:review.reviewDigest,reason:'Reviewed release'}),/denied/);
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/version changed/);assert.equal(state.writes,1);
});
test('publication review binds potentially affected Store versions',async t=>{
  const {service,state}=setup(t);await service(editor,'POST',pricePath,priceBody);
  const review=await service(publisher,'GET','/v1/stores/hotel-one/products/product-1/publication-review');assert.equal(review.projectWide,true);assert.deepEqual(review.potentiallyAffectedStores,[{key:'hotel-one',version:1}]);
  state.store.version++;
  await assert.rejects(service(publisher,'POST','/v1/stores/hotel-one/products/product-1/publish',{version:2,reviewDigest:review.reviewDigest,reason:'Reviewed release'}),/denied/);assert.equal(state.writes,1);
});
test('uncertain response records intent and blocks replay without another commerce write',async t=>{
  const {service,state,audit}=setup(t);state.writeFail=true;
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/manual reconciliation/);
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/previous write is unresolved/);
  assert.equal(state.writes,1);assert.deepEqual(audit.rows.filter(r=>r.state!=='rejected').map(r=>r.state),['prepared','uncertain']);
});
test('inventory reads and adjustments require assigned Supply Channel and selected SKU',async t=>{
  const {service,state}=setup(t);state.inventory.supplyChannel.id='supply-other';
  await assert.rejects(service(editor,'GET','/v1/stores/hotel-one/inventory/inventory-1'),/denied/);
  state.inventory.supplyChannel.id='supply-1';state.selectedSku='other';
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/denied/);assert.equal(state.writes,0);
});
test('pending or malformed workflow receipt prevents direct inventory correction',async t=>{
  const {service,state}=setup(t);state.inventory.custom={type:{id:'unknown'},fields:{rwWorkflowReceipt:'pending'}};
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/库存/);assert.equal(state.writes,0);
});
test('pending inventory intent blocks before a workflow marker exists',async t=>{
  const {service,state}=setup(t);state.pendingIntent=true;
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/unresolved workflow intent/);assert.equal(state.writes,0);
});
test('visible inventory does not imply editable or sellable stock; custom data is private',async t=>{
  const {service,state}=setup(t);state.inventory.custom={type:{id:'private'},fields:{privateNote:'other hotel'}};
  const view=await service({...editor,userId:'viewer'},'GET','/v1/stores/hotel-one/inventory/inventory-1');
  // The viewer fixture uses an explicit channel grant; action grants remain read-only.
  assert.equal(view.custom,undefined);assert.equal(view.quantityOnStock,5);assert.equal(view.editable,false);assert.equal(view.sellable,false);
  await assert.rejects(service({...editor,userId:'viewer'},'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/denied/);assert.equal(state.writes,0);
});
test('explicitly visible shared warehouse can be read without making it sellable or editable',async t=>{
  const {service,state,grants}=setup(t);grants[0].visibleSupplyChannels.push('shared-supply');grants[0].editableSupplyChannels.push('shared-supply');grants[0].sellableSupplyChannels.push('shared-supply');state.inventory.supplyChannel.id='shared-supply';
  const entry=await service(editor,'GET','/v1/stores/hotel-one/inventory/inventory-1');assert.equal(entry.sellable,false);assert.equal(entry.editable,false);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/denied/);
  state.selectedSku='other-hotel-sku';await assert.rejects(service(editor,'GET','/v1/stores/hotel-one/inventory/inventory-1'),/denied/);assert.equal(state.writes,0);
});
test('native country changes invalidate stale allowed market tuples',async t=>{
  const {service,state,grants}=setup(t);state.product.masterData.staged.masterVariant.prices[0].country='HK';grants[0].priceScopes[0].country='HK';state.store.countries=[{code:'US'}];
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/denied/);assert.equal(state.writes,0);
});
test('a hotel cannot mutate shared price or inventory channels through an accidental grant',async t=>{
  const {service,state,grants}=setup(t);state.otherStores.push({...structuredClone(state.store),key:'hotel-two'});
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/denied/);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:6,reason:'count'}),/denied/);assert.equal(state.writes,0);
  grants[0].centralPriceEditor=true;await service(editor,'POST',pricePath,priceBody);assert.equal(state.writes,1);
});
test('verified authorization denials are audited without untrusted request content',async t=>{
  const {service,audit}=setup(t);await assert.rejects(service({...editor,userId:'viewer'},'POST',pricePath,{...priceBody,reason:'do not log this rejected input'}));
  const row=audit.rows.at(-1)!;assert.equal(row.actor,'viewer');assert.equal(row.state,'rejected');assert.equal(row.resource,'products/product-1');assert.equal(row.reason,'authorization denied');assert.ok(!JSON.stringify(row).includes('do not log'));
});
test('audit completes short writes before any commerce mutation',async t=>{
  let calls=0;const {service,state,audit}=setup(t,{write:(fd,bytes,offset,length)=>{calls++;return writeSync(fd,bytes,offset,Math.min(length,11));},sync:fsyncSync});
  await service(editor,'POST',pricePath,priceBody);assert.equal(state.writes,1);assert.ok(calls>2);assert.equal(audit.rows.filter(row=>row.state==='confirmed').length,1);
});
test('audit fsync failure poisons the sink and prevents commerce mutation',async t=>{
  const {service,state}=setup(t,{write:writeSync,sync:()=>{throw Error('simulated device failure');}});
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/Audit persistence/);
  await assert.rejects(service(editor,'POST',pricePath,priceBody),/Audit persistence/);assert.equal(state.writes,0);
});
test('native version and quantity limit protect inventory adjustment',async t=>{
  const {service,state}=setup(t);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:2,quantity:6,reason:'count'}),/version changed/);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/inventory/inventory-1/adjust',{version:1,quantity:1_000_001,reason:'count'}),/limit/);assert.equal(state.writes,0);
});
test('arbitrary native API actions cannot be sent through managed endpoints',async t=>{
  const {service,state}=setup(t);
  await assert.rejects(service(editor,'POST',pricePath,{...priceBody,actions:[{action:'publish'}]}),/Unsupported/);
  await assert.rejects(service(editor,'POST','/v1/stores/hotel-one/products/product-1/delete',{}),/denied/);assert.equal(state.writes,0);
});
test('grant configuration disallows editor/publisher union and duplicate identities',()=>{
  const grant:Grant={userId:'one',stores:['hotel'],visibleSupplyChannels:[],editableSupplyChannels:[],sellableSupplyChannels:[],distributionChannels:[],priceScopes:[],actions:['read','price-edit','publish'],centralPublisher:true};
  assert.throws(()=>validateGrants([grant]),/separate identities/);
  grant.actions=['read'];assert.throws(()=>validateGrants([grant,grant]),/Invalid/);
});
test('audit chain detects tampering and only one development process may hold the ledger',t=>{
  const directory=mkdtempSync(join(tmpdir(),'rw-audit-')),path=join(directory,'audit.ndjson');t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const audit=new DevelopmentAudit(path);audit.append({requestId:'one',actor:'actor',project:DEVELOPMENT_PROJECT,store:'hotel',resource:'inventory/one',action:'inventory-adjust',state:'prepared',reason:'count'});
  assert.throws(()=>new DevelopmentAudit(path),/EEXIST/);audit.close();
  writeFileSync(path,readFileSync(path,'utf8').replace('"actor":"actor"','"actor":"other"'));
  assert.throws(()=>new DevelopmentAudit(path),/verification failed/);
});
test('audit digest binds full staged data rather than only changed price',()=>{
  assert.notEqual(digest({prices:[1],name:'A'}),digest({prices:[1],name:'B'}));
});
test('local HTTP entry rejects unsigned and spoofed Gateway requests without credentials',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'rw-http-auth-')),grants=join(directory,'grants.json'),audit=join(directory,'audit.ndjson'),port=41000+Math.floor(Math.random()*10000);writeFileSync(grants,'[]');
  const child=spawn(process.execPath,['--import','tsx','server/start.ts'],{cwd:process.cwd(),env:{PATH:process.env.PATH,ROSEWOOD_MANAGEMENT_ENV:'development',CTP_PROJECT_KEY:DEVELOPMENT_PROJECT,CTP_REGION:'australia-southeast1.gcp',MANAGEMENT_API_AUDIENCE:'https://management-development.invalid',MANAGEMENT_GRANTS_FILE:grants,MANAGEMENT_AUDIT_FILE:audit,MANAGEMENT_API_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  t.after(async()=>{if(child.exitCode===null){const exit=once(child,'exit');child.kill('SIGTERM');await exit;}rmSync(directory,{recursive:true,force:true});});
  await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Local management API did not start.')),8000);child.once('error',reject);child.once('exit',()=>{clearTimeout(timer);reject(Error('Local management API exited.'));});child.stdout.once('data',()=>{clearTimeout(timer);resolve();});});
  for(const headers of [{},{'x-mc-api-forward-to-version':'v1','x-mc-api-cloud-identifier':'gcp-eu',authorization:'Bearer forged'},{'x-mc-api-forward-to-version':'v2','x-mc-api-cloud-identifier':'gcp-au',authorization:'Bearer forged'}] as Record<string,string>[]){
    const response=await fetch(`http://127.0.0.1:${port}/v1/context`,{headers});assert.equal(response.status,401);assert.deepEqual(await response.json(),{message:'Unauthorized'});
  }
  const rows=readFileSync(audit,'utf8').trim().split('\n').map(line=>JSON.parse(line));assert.equal(rows.length,3);assert.ok(rows.every(row=>row.actor==='unauthenticated'&&row.state==='rejected'));assert.ok(!readFileSync(audit,'utf8').includes('forged'));
});

test('Demo 1.2 Steps 3, 6 & 7: Property curated global assortment opt-in, 1-click WMS 3-warehouse refresh, and Global Admin read-only local stock',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'rw-demo12-')),path=join(directory,'audit.ndjson'),audit=new DevelopmentAudit(path);
  t.after(()=>{audit.close();rmSync(directory,{recursive:true,force:true});});
  const selection:any={id:'sel-lon-curated',version:3,actionsApplied:[] as any[]};
  const warehouses:Record<string,any>={
    'inv-asia':{id:'inv-asia',version:1,sku:'RW-GLB-CANDLE-001',supplyChannel:{id:'ch-asia'},quantityOnStock:8,availableQuantity:8},
    'inv-eu':{id:'inv-eu',version:1,sku:'RW-GLB-CANDLE-001',supplyChannel:{id:'ch-eu'},quantityOnStock:14,availableQuantity:14},
    'inv-us':{id:'inv-us',version:1,sku:'RW-GLB-CANDLE-001',supplyChannel:{id:'ch-us'},quantityOnStock:20,availableQuantity:20},
    'inv-lon':{id:'inv-lon',version:2,sku:'PROP-LON-COCKTAIL-006',supplyChannel:{id:'ch-hotel-lon'},quantityOnStock:18,availableQuantity:18},
  };
  const londonStore={key:'rosewood-london',version:1,supplyChannels:[{id:'ch-asia'},{id:'ch-eu'},{id:'ch-us'},{id:'ch-hotel-lon'}],distributionChannels:[{id:'dist-lon'}],productSelections:[{active:true,productSelection:{id:'sel-lon-curated'}}]};
  const api:any=async(reqPath:string,payload?:any)=>{
    if(payload){
      if(reqPath==='product-selections/sel-lon-curated'){selection.version++;selection.actionsApplied.push(...payload.actions);return structuredClone(selection);}
      if(reqPath.startsWith('inventory/')){const id=reqPath.split('/')[1];warehouses[id].version++;warehouses[id].quantityOnStock=payload.actions[0].quantity;return structuredClone(warehouses[id]);}
    }
    if(reqPath==='stores/key=rosewood-london')return structuredClone(londonStore);
    if(reqPath==='product-selections/sel-lon-curated')return structuredClone(selection);
    if(reqPath.startsWith('inventory/'))return structuredClone(warehouses[reqPath.split('/')[1]]);
    if(reqPath.startsWith('products?'))return {results:[{id:'prod-cocktail'}]};
    if(reqPath.startsWith('in-store/'))return {id:'prod-cocktail',version:1,masterVariant:{id:1,sku:'PROP-LON-COCKTAIL-006'},variants:[]};
    if(reqPath.startsWith('stores?'))return {results:[structuredClone(londonStore)],total:1};
    throw Error('Unexpected path '+reqPath);
  };
  const grants:Grant[]=[
    {userId:'london-admin',stores:['rosewood-london'],visibleSupplyChannels:['ch-asia','ch-eu','ch-us','ch-hotel-lon'],editableSupplyChannels:['ch-hotel-lon'],sellableSupplyChannels:['ch-hotel-lon'],distributionChannels:['dist-lon'],priceScopes:[],actions:['read','inventory-adjust','assortment-select','wms-refresh'],curatedGlobalSelectionId:'sel-lon-curated'},
    {userId:'global-admin',stores:['rosewood-london'],visibleSupplyChannels:['ch-asia','ch-eu','ch-us','ch-hotel-lon'],editableSupplyChannels:['ch-hotel-lon'],sellableSupplyChannels:[],distributionChannels:['dist-lon'],priceScopes:[],actions:['read','inventory-adjust','wms-refresh'],centralInventoryManager:true,globalAdminReadOnlyLocalChannels:['ch-hotel-lon']},
  ];
  const service=createManagementService({api,audit,grants});
  const lonSession:Session={...editor,userId:'london-admin'};
  const glbSession:Session={...editor,userId:'global-admin'};

  // Step 3: London Admin opts in global Signature Candle without copying product
  const selRes=await service(lonSession,'POST','/v1/stores/rosewood-london/assortment/prod-candle',{skus:['RW-GLB-CANDLE-001'],selected:true,reason:'List candle on London storefront'});
  assert.equal(selRes.selectionVersion,4);
  assert.equal(selection.actionsApplied[0].action,'addProduct');

  // Step 6: One-click Refresh Latest Inventory updates Asia, EU and US together
  const wmsRes=await service(glbSession,'POST','/v1/wms/refresh-inventory',{
    reason:'One-click simulated WMS refresh',
    entries:[
      {inventoryId:'inv-asia',wmsQuantity:12},
      {inventoryId:'inv-eu',wmsQuantity:16},
      {inventoryId:'inv-us',wmsQuantity:24},
    ],
  });
  assert.equal(wmsRes.comparisons.length,3);
  assert.deepEqual([warehouses['inv-asia'].quantityOnStock,warehouses['inv-eu'].quantityOnStock,warehouses['inv-us'].quantityOnStock],[12,16,24]);

  // Step 7: Global Admin sees London local cocktail stock as editable=false and write is denied (403)
  const glbLocalRead=await service(glbSession,'GET','/v1/stores/rosewood-london/inventory/inv-lon');
  assert.equal(glbLocalRead.quantityOnStock,18);
  assert.equal(glbLocalRead.editable,false);
  await assert.rejects(service(glbSession,'POST','/v1/stores/rosewood-london/inventory/inv-lon/adjust',{version:2,quantity:25,reason:'count',note:'',reference:''}),/denied/);
});
