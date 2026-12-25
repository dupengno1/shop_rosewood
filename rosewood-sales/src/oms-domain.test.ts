import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyOmsOperations,validateOmsOperations,createAllocation,cancelAllocation,createReturnRequest,returnCapacity,
  prepareReturnReceipt,reconcileReturnReceipt,releaseRejectedReceipt,createRefundRequest,refundBudget,cancelReturnRequest,cancelRefundRequest,type OmsOrder,type OmsInventory} from './oms-domain';
import {parseOmsMajorAmount} from './oms-money';
const id=(n:number)=>`12345678-1234-1234-1234-${String(n).padStart(12,'0')}`;
const time='2026-11-05T11:00:00.000Z';
test('legacy cancelled refunds remain readable without weakening audit fields for new cancellation',()=>{
  const o=order(),data=createRefundRequest(o,emptyOmsOperations(o.id),{id:id(10),amount:1,currencyCode:'USD',reason:'Legacy request'},time);
  const legacy={...data,refunds:data.refunds.map(item=>({...item,status:'cancelled' as const}))};
  assert.equal(validateOmsOperations(legacy,o.id),legacy);
  assert.equal(refundBudget(o,legacy).remaining,o.totalPrice!.centAmount);
  assert.throws(()=>validateOmsOperations({...legacy,refunds:legacy.refunds.map(item=>({...item,cancelledAt:time}))},o.id));
  assert.throws(()=>cancelRefundRequest(o,data,id(10),'',time));
  const cancelled=cancelRefundRequest(o,data,id(10),'Customer withdrew',time);
  assert.equal(cancelled.refunds[0].cancellationReason,'Customer withdrew');
  assert.equal(cancelled.refunds[0].cancelledAt,time);
});
function order():OmsOrder{return {id:id(1),version:4,orderState:'Open',inventoryMode:'ReserveOnOrder',totalPrice:{centAmount:1000,currencyCode:'USD',fractionDigits:2},
  lineItems:[{id:id(2),name:{en:'Physical'},quantity:3,variant:{sku:'SKU-A'},supplyChannel:{id:id(3)},custom:{fields:{rwFulfillmentType:'physical'}}}],
  customLineItems:[{id:id(4),name:{en:'Tax'},key:'rw-tax',quantity:1,custom:{fields:{rwFulfillmentType:'physical'}}}],
  shippingInfo:{deliveries:[{id:id(5),items:[{id:id(2),quantity:2}],parcels:[]}]},returnInfo:[]};}
function inventory():OmsInventory{return {id:id(6),version:2,sku:'SKU-A',quantityOnStock:0,availableQuantity:0,supplyChannel:{id:id(3),obj:{roles:['InventorySupply'],key:'same-warehouse'}}};}
test('allocation stays in original tracked warehouse without rejecting already-consumed availability',()=>{
  const o=order(),data=emptyOmsOperations(o.id),input={id:id(10),lineItemId:id(2),quantity:'1',reason:'Use original fulfillment node'};
  const saved=createAllocation(o,data,inventory(),input,time);
  assert.equal(saved.allocations[0].status,'planned');assert.equal(saved.allocations[0].inventoryMode,'ReserveOnOrder');
  assert.equal(saved.allocations[0].inventoryEntryId,id(6));assert.equal(inventory().quantityOnStock,0);
  assert.throws(()=>createAllocation(o,data,{...inventory(),supplyChannel:{id:id(7),obj:{roles:['InventorySupply']}}},input,time),/across the original warehouse/);
  assert.throws(()=>createAllocation(o,data,{...inventory(),sku:'OTHER'},input,time),/same SKU/);
  assert.throws(()=>createAllocation(o,saved,inventory(),{...input,id:id(11)},time),/combined allocation plans exceed/);
  const cancelled=cancelAllocation(saved,id(10));assert.equal(createAllocation(o,cancelled,inventory(),{...input,id:id(11)},time).allocations.length,2);
});
test('allocation validates stock evidence for None mode, roles, classification, quantities and IDs',()=>{
  const o={...order(),inventoryMode:'None'},data=emptyOmsOperations(o.id),input={id:id(10),lineItemId:id(2),quantity:'1',reason:'Plan only'};
  assert.throws(()=>createAllocation(o,data,inventory(),input,time),/Insufficient available inventory/);
  assert.equal(createAllocation(o,data,{...inventory(),availableQuantity:1},input,time).allocations.length,1);
  assert.throws(()=>createAllocation(o,data,{...inventory(),availableQuantity:1,supplyChannel:{id:id(3),obj:{roles:['ProductDistribution']}}},input,time),/InventorySupply/);
  assert.throws(()=>createAllocation(o,data,inventory(),{...input,lineItemId:id(4)},time),/physical/);
  assert.throws(()=>createAllocation(o,data,inventory(),{...input,quantity:'1.5'},time),/integer/);
  assert.throws(()=>createAllocation(o,data,inventory(),{...input,id:'invalid'},time));
});
test('return and exchange requests consume only eligible delivered quantity and persist replacement intent',()=>{
  const o=order(),input={id:id(10),kind:'exchange' as const,lineItemId:id(2),quantity:'1',reason:'Size does not fit',replacementSku:' NEW-SKU '};
  const saved=createReturnRequest(o,emptyOmsOperations(o.id),input,time);
  assert.equal(saved.returns[0].replacementSku,'NEW-SKU');assert.equal(saved.returns[0].status,'requested');assert.equal(returnCapacity(o,saved,id(2)),1);
  assert.throws(()=>createReturnRequest(o,saved,{...input,id:id(11),quantity:2},time),/exceeds|exceed/);
  assert.throws(()=>createReturnRequest(o,saved,{...input,id:id(11),lineItemId:id(4)},time),/physical/);
  assert.throws(()=>createReturnRequest(o,emptyOmsOperations(o.id),{...input,replacementSku:''},time),/Replacement SKU/);
  const withNative={...o,returnInfo:[{items:[{id:id(20),lineItemId:id(2),quantity:1,shipmentState:'Returned'}]}]};
  assert.equal(returnCapacity(withNative,saved,id(2)),0);
});
test('return receipt persists an intent before the single native action and resolves response loss by stable key',()=>{
  const o=order(),saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind:'return',lineItemId:id(2),quantity:1,reason:'Received unwanted item'},time);
  const {intent,action}=prepareReturnReceipt(o,saved,id(10));
  assert.equal(intent.returns[0].status,'receiving');assert.equal(intent.returns[0].attemptedOrderVersion,4);
  assert.deepEqual(action,{action:'addReturnInfo',items:[{key:`rw-return-${id(10)}`,lineItemId:id(2),quantity:1,comment:'Received unwanted item',shipmentState:'Returned'}]});
  assert.throws(()=>prepareReturnReceipt(o,intent,id(10)),/Verify/);
  assert.throws(()=>reconcileReturnReceipt(o,intent,id(10)),/no automatic retry/);
  const received={...o,version:5,returnInfo:[{items:[{id:id(21),...action.items[0]}]}]};
  const confirmed=reconcileReturnReceipt(received,intent,id(10));assert.equal(confirmed.returns[0].status,'received');assert.equal(confirmed.returns[0].returnItemId,id(21));
  assert.equal(returnCapacity(received,confirmed,id(2)),1);
  assert.throws(()=>prepareReturnReceipt(received,saved,id(10)),/already exists/);
  assert.equal(reconcileReturnReceipt(received,confirmed,id(10)).returns[0].returnItemId,id(21));
});
test('return receipt refuses altered native keys, invalid history and later over-return',()=>{
  const o=order(),saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind:'return',lineItemId:id(2),quantity:2,reason:'Wrong item'},time);
  const wrong={...o,returnInfo:[{items:[{id:id(20),key:saved.returns[0].itemKey,lineItemId:id(2),quantity:1,shipmentState:'Returned'}]}]};
  assert.throws(()=>reconcileReturnReceipt(wrong,saved,id(10)),/quantity/);
  const advised={...o,returnInfo:[{items:[{id:id(20),key:saved.returns[0].itemKey,lineItemId:id(2),quantity:2,shipmentState:'Advised'}]}]};
  assert.throws(()=>reconcileReturnReceipt(advised,saved,id(10)),/receipt/);
  const changed={...o,returnInfo:[{items:[{id:id(20),lineItemId:id(2),quantity:1,shipmentState:'Returned'}]}]};
  assert.throws(()=>prepareReturnReceipt(changed,saved,id(10)),/exceeds|exceed/);
});
test('only a definitive rejected Order write can reopen a durable receipt intent',()=>{
  const o=order(),saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind:'return',lineItemId:id(2),quantity:1,reason:'Received item'},time);
  const {intent}=prepareReturnReceipt(o,saved,id(10));
  assert.equal(releaseRejectedReceipt(intent,id(10),409).returns[0].status,'requested');
  for(const status of [408,429,500,502,0])assert.throws(()=>releaseRejectedReceipt(intent,id(10),status),/uncertain/);
  assert.throws(()=>releaseRejectedReceipt(saved,id(10),409),/intent/);
});
test('refund requests use integer minor units and count pending/completed requests against order total',()=>{
  const o=order(),input={id:id(10),amount:'600',currencyCode:'USD',reason:'Customer requested refund'};
  const saved=createRefundRequest(o,emptyOmsOperations(o.id),input,time);
  assert.equal(saved.refunds[0].status,'requested');assert.equal(refundBudget(o,saved).remaining,400);
  assert.throws(()=>createRefundRequest(o,saved,{...input,id:id(11),amount:401},time),/limit/);
  const completed={...saved,refunds:saved.refunds.map(item=>({...item,status:'completed' as const}))};assert.equal(refundBudget(o,completed).remaining,400);
  assert.throws(()=>createRefundRequest(o,saved,{...input,id:id(11),currencyCode:'EUR',amount:1},time),/currency/);
  for(const amount of ['1.5','1e2','-1','0',String(Number.MAX_SAFE_INTEGER+1)])assert.throws(()=>createRefundRequest(o,emptyOmsOperations(o.id),{...input,amount},time),/integer|limit/);
  const externalRefund={...o,returnInfo:[{items:[{lineItemId:id(2),quantity:1,paymentState:'Refunded'}]}]};
  assert.throws(()=>createRefundRequest(externalRefund,emptyOmsOperations(o.id),input,time),/Payment reconciliation/);
});
test('aggregate validation rejects another order, unknown statuses and duplicate operations',()=>{
  const o=order(),data=createRefundRequest(o,emptyOmsOperations(o.id),{id:id(10),amount:1,currencyCode:'USD',reason:'Request only'},time);
  assert.equal(validateOmsOperations(data,o.id),data);
  assert.throws(()=>validateOmsOperations(data,id(99)),/does not match/);
  assert.throws(()=>validateOmsOperations({...data,refunds:[...data.refunds,...data.refunds]},o.id),/duplicate/);
  assert.throws(()=>validateOmsOperations({...data,refunds:[{...data.refunds[0],status:'refunded-success'}]},o.id),/Invalid/);
  assert.throws(()=>createRefundRequest(o,data,{id:id(11),amount:1,currencyCode:'USD',reason:'bad\nreason'},time),/control characters/);
});

test('cancelling requested returns or exchanges preserves audit and releases only their pending capacity',()=>{
  const o=order(),at='2026-11-05T11:05:00.000Z';
  for(const kind of ['return','exchange'] as const){
    const saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind,lineItemId:id(2),quantity:2,reason:'Original reason',replacementSku:'SKU-B'},time);
    assert.equal(returnCapacity(o,saved,id(2)),0);
    const before=structuredClone(saved),nativeBefore=structuredClone(o);
    const cancelled=cancelReturnRequest(o,saved,id(10),' Customer withdrew request ',at);
    assert.equal(cancelled.returns.length,1);assert.equal(cancelled.returns[0].status,'cancelled');
    assert.equal(cancelled.returns[0].reason,'Original reason');assert.equal(cancelled.returns[0].cancellationReason,'Customer withdrew request');assert.equal(cancelled.returns[0].cancelledAt,at);
    assert.equal(cancelled.returns[0].createdAt,time);assert.equal(cancelled.returns[0].itemKey,saved.returns[0].itemKey);
    assert.equal(returnCapacity(o,cancelled,id(2)),2);assert.deepEqual(saved,before);assert.deepEqual(o,nativeBefore);
    assert.deepEqual(validateOmsOperations(JSON.parse(JSON.stringify(cancelled)),o.id),cancelled);
    const replacement=createReturnRequest(o,cancelled,{id:id(11),kind:'return',lineItemId:id(2),quantity:2,reason:'New corrected request'},at);
    assert.equal(returnCapacity(o,replacement,id(2)),0);
    assert.throws(()=>cancelReturnRequest(o,cancelled,id(10),'Again',at),/Only pending/);
    assert.throws(()=>prepareReturnReceipt(o,cancelled,id(10)),/awaiting receipt/);
  }
});

test('return cancellation cannot retract native returns, receipt intents or completed receipts',()=>{
  const o=order(),saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind:'return',lineItemId:id(2),quantity:1,reason:'Original'},time);
  const {intent,action}=prepareReturnReceipt(o,saved,id(10));
  assert.throws(()=>cancelReturnRequest(o,intent,id(10),'Withdraw'),/Only pending/);
  for(const shipmentState of ['Advised','Returned','BackInStock','Unusable']){
    const native={...o,returnInfo:[{items:[{id:id(30),...action.items[0],shipmentState}]}]};
    assert.throws(()=>cancelReturnRequest(native,saved,id(10),'Withdraw'),/native order/);
  }
  const received={...o,returnInfo:[{items:[{id:id(30),...action.items[0]}]}]};
  const complete=reconcileReturnReceipt(received,intent,id(10));
  assert.throws(()=>cancelReturnRequest(received,complete,id(10),'Withdraw'),/Only pending/);
  const cancelled=cancelReturnRequest(o,saved,id(10),'Withdraw');
  assert.throws(()=>returnCapacity(received,cancelled,id(2)),/cancelled request has a native/);
  assert.throws(()=>reconcileReturnReceipt(received,cancelled,id(10)),/cancelled/);
  for(const extra of [{returnItemId:id(30)},{attemptedOrderVersion:4}]){
    const forged={...cancelled,returns:[{...cancelled.returns[0],...extra}]};
    assert.throws(()=>validateOmsOperations(forged,o.id),/receipt/);
    assert.throws(()=>returnCapacity(o,forged,id(2)),/receipt/);
  }
  const reopened=releaseRejectedReceipt(intent,id(10),409);
  assert.equal(reopened.returns[0].attemptedOrderVersion,undefined);
  assert.equal(cancelReturnRequest(o,reopened,id(10),'Definitively rejected before receipt').returns[0].status,'cancelled');
});

test('request cancellation requires a valid reason and time and cannot reopen cancelled audit records',()=>{
  const o=order(),saved=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(10),kind:'return',lineItemId:id(2),quantity:1,reason:'Original'},time);
  for(const reason of ['','  ','bad\nreason','x'.repeat(501)])assert.throws(()=>cancelReturnRequest(o,saved,id(10),reason),/Cancellation reason/);
  for(const at of ['bad','2026-11-05T10:59:59.999Z'])assert.throws(()=>cancelReturnRequest(o,saved,id(10),'Withdraw',at),/Cancellation time/);
  const cancelled=cancelReturnRequest(o,saved,id(10),'Withdraw');
  for(const patch of [{cancellationReason:undefined},{cancelledAt:undefined},{status:'requested'}])assert.throws(()=>validateOmsOperations({...cancelled,returns:[{...cancelled.returns[0],...patch}]},o.id));
  assert.throws(()=>cancelReturnRequest({...o,id:id(99)},saved,id(10),'Withdraw'),/does not match/);
});

test('requested refunds can be cancelled without payment actions and restore exact application budget',()=>{
  const o=order(),saved=createRefundRequest(o,emptyOmsOperations(o.id),{id:id(10),amount:parseOmsMajorAmount('0.01',2),currencyCode:'USD',reason:'Original refund request'},time),at='2026-11-05T11:05:00.000Z';
  assert.equal(saved.refunds[0].amount,1);assert.equal(refundBudget(o,saved).remaining,999);
  const before=structuredClone(saved),nativeBefore=structuredClone(o),cancelled=cancelRefundRequest(o,saved,id(10),'Customer withdrew',at);
  assert.equal(cancelled.refunds.length,1);assert.equal(cancelled.refunds[0].status,'cancelled');assert.equal(cancelled.refunds[0].amount,1);
  assert.equal(cancelled.refunds[0].reason,'Original refund request');assert.equal(cancelled.refunds[0].cancellationReason,'Customer withdrew');assert.equal(cancelled.refunds[0].cancelledAt,at);
  assert.equal(refundBudget(o,cancelled).remaining,1000);assert.deepEqual(saved,before);assert.deepEqual(o,nativeBefore);
  assert.deepEqual(validateOmsOperations(JSON.parse(JSON.stringify(cancelled)),o.id),cancelled);
  assert.equal(createRefundRequest(o,cancelled,{id:id(11),amount:1000,currencyCode:'USD',reason:'Corrected request'},at).refunds.length,2);
  for(const status of ['executing','completed','rejected'] as const){const changed={...saved,refunds:[{...saved.refunds[0],status}]};assert.throws(()=>cancelRefundRequest(o,changed,id(10),'Withdraw',at),/Only pending/);}
  assert.throws(()=>cancelRefundRequest(o,cancelled,id(10),'Again',at),/Only pending/);
  assert.throws(()=>cancelRefundRequest(o,saved,id(10),'',at),/Cancellation reason/);
  assert.throws(()=>validateOmsOperations({...cancelled,refunds:[{...cancelled.refunds[0],cancellationReason:undefined}]},o.id),/Cancellation reason/);
});

test('approval records never execute money and prevent receipt of a rejected request',async()=>{
 const {reviewOmsRequest}=await import('./oms-domain');const o=order(),original=structuredClone(o);
 let data=createRefundRequest(o,emptyOmsOperations(o.id),{id:id(40),amount:100,currencyCode:'USD',reason:'Requested refund'},time);
 assert.equal(data.refunds[0].approval?.status,'pending');
 const approved=reviewOmsRequest(o,data,'refunds',id(40),'approved','Reviewed original payment',time);
 assert.equal(approved.refunds[0].status,'requested');assert.equal(approved.refunds[0].approval?.status,'approved');
 assert.equal(refundBudget(o,approved).remaining,900);
 assert.throws(()=>reviewOmsRequest(o,approved,'refunds',id(40),'rejected','Second decision',time),/already been reviewed/);
 const rejected=reviewOmsRequest(o,data,'refunds',id(40),'rejected','Request not eligible',time);
 assert.equal(rejected.refunds[0].status,'rejected');assert.equal(refundBudget(o,rejected).remaining,1000);
 data=createReturnRequest(o,emptyOmsOperations(o.id),{id:id(41),kind:'return',lineItemId:id(2),quantity:1,reason:'Incorrect size'},time);
 const blocked=reviewOmsRequest(o,data,'returns',id(41),'rejected','Not eligible',time);
 assert.throws(()=>prepareReturnReceipt(o,blocked,id(41)),/rejected/);
 assert.throws(()=>reviewOmsRequest(o,data,'returns',id(41),'approved','',time),/Approval reason/);
 assert.throws(()=>reviewOmsRequest(o,data,'returns',id(41),'approved','Reviewed','2026-01-01'),/review time/);
 assert.deepEqual(o,original);
});
test('consignment transitions are monotonic, versioned and do not modify native orders or allocations',async()=>{
 const {updateConsignment}=await import('./oms-domain');const o=order(),original=structuredClone(o),data=emptyOmsOperations(o.id);
 const input={id:id(50),groupId:id(3),status:'Picking' as const,reason:'Warehouse accepted task'};
 assert.throws(()=>updateConsignment(o,data,{...input,status:'Delivered'},[id(3)],time),/Invalid consignment transition/);
 assert.throws(()=>updateConsignment(o,data,input,['other'],time),/not present/);
 let next=updateConsignment(o,data,input,[id(3)],time);
 assert.equal(next.consignments?.[0].orderVersionObserved,4);
 for(const status of ['Packed','Shipped','Failed Delivery','Shipped','Delivered'] as const)next=updateConsignment(o,next,{...input,status},[id(3)],time);
 assert.throws(()=>updateConsignment(o,next,{...input,status:'Shipped'},[id(3)],time),/Invalid consignment transition/);
 assert.throws(()=>updateConsignment({...o,orderState:'Cancelled'},data,input,[id(3)],time),/Cancelled/);
 const duplicate=createRefundRequest(o,data,{id:id(50),amount:1,currencyCode:'USD',reason:'Refund'},time);
 assert.throws(()=>updateConsignment(o,duplicate,input,[id(3)],time),/identifier already exists/);
 assert.throws(()=>createRefundRequest(o,next,{id:id(50),amount:1,currencyCode:'USD',reason:'Refund'},time),/already exists/);
 assert.equal(next.allocations.length,0);assert.deepEqual(o,original);assert.equal(validateOmsOperations(next,o.id),next);
});

test('digital progress records a classified item snapshot and append-only operator audit without changing the native order',async()=>{
 const {recordDigitalFulfilment,currentDigitalFulfilment}=await import('./oms-domain');
 const o={...order(),lineItems:[...order().lineItems!,{id:id(40),name:{en:'Digital QA'},quantity:2,variant:{sku:'QA-DIGITAL'},custom:{fields:{rwFulfillmentType:'digital'}}}]},original=structuredClone(o);
 const input={id:id(41),status:'Pending' as const,mode:'simulation' as const,operatorId:'mc-user-qa',note:'QA only; no message is sent'};
 const pending=recordDigitalFulfilment(o,emptyOmsOperations(o.id),input,time);
 const done=recordDigitalFulfilment(o,pending,{...input,id:id(42),status:'Completed'},'2026-11-05T11:01:00.000Z');
 assert.equal(currentDigitalFulfilment(o,done)?.status,'Completed');assert.equal(done.digitalFulfilment?.length,2);
 assert.deepEqual(done.digitalFulfilment?.[1].items,[{lineItemId:id(40),quantity:2}]);assert.equal(done.digitalFulfilment?.[1].recordedBy.userId,'mc-user-qa');
 assert.equal(done.digitalFulfilment?.[1].orderVersionObserved,4);assert.equal(done.digitalFulfilment?.[1].mode,'simulation');assert.deepEqual(o,original);
 assert.equal(validateOmsOperations(done,o.id),done);
 assert.throws(()=>recordDigitalFulfilment(o,done,{...input,id:id(43),status:'Completed'},time),/already recorded/);
 const reopened=recordDigitalFulfilment(o,done,{...input,id:id(43),mode:'manual',note:'Operator correction; pending manual confirmation'},'2026-11-05T11:02:00.000Z');
 assert.equal(reopened.digitalFulfilment?.length,3);assert.deepEqual(reopened.digitalFulfilment?.slice(0,2),done.digitalFulfilment);
 const changed={...o,lineItems:o.lineItems.map(line=>line.id===id(40)?{...line,quantity:3}:line)};
 assert.equal(currentDigitalFulfilment(changed,done),undefined,'An old completed snapshot cannot cover subsequently changed digital quantity.');
});
test('digital records reject physical-only/cancelled orders, anonymous actors, malformed history and duplicate identities',async()=>{
 const {recordDigitalFulfilment}=await import('./oms-domain');const physicalOrder=order(),data=emptyOmsOperations(physicalOrder.id);
 const o={...physicalOrder,lineItems:[{id:id(40),quantity:1,variant:{sku:'QA-DIGITAL'},custom:{fields:{rwFulfillmentType:'digital'}}}]};
 const input={id:id(41),status:'Pending' as const,mode:'simulation' as const,operatorId:'mc-user-qa',note:'QA note'};
 assert.throws(()=>recordDigitalFulfilment(physicalOrder,data,input,time),/confirmed digital/);
 assert.throws(()=>recordDigitalFulfilment({...o,orderState:'Cancelled'},data,input,time),/Cancelled/);
 assert.throws(()=>recordDigitalFulfilment(o,data,{...input,operatorId:''},time),/operator ID/);
 assert.throws(()=>recordDigitalFulfilment(o,data,{...input,note:'\ninvalid'},time),/control characters/);
 const pending=recordDigitalFulfilment(o,data,input,time);
 assert.throws(()=>recordDigitalFulfilment(o,pending,{...input,status:'Completed'},time),/already exists/);
 assert.throws(()=>recordDigitalFulfilment(o,pending,{...input,id:id(42),status:'Completed',mode:'manual'},time),/recording basis/);
 assert.throws(()=>recordDigitalFulfilment(o,pending,{...input,id:id(42),status:'Completed'},'2026-11-05T10:59:00.000Z'),/precedes/);
 assert.throws(()=>validateOmsOperations({...pending,digitalFulfilment:[...pending.digitalFulfilment!,...pending.digitalFulfilment!]},o.id),/Invalid digital/);
 assert.throws(()=>validateOmsOperations({...pending,digitalFulfilment:[{...pending.digitalFulfilment![0],recordedBy:{userId:''}}]},o.id),/operator ID/);
});

test('Appendix A delivery orders enforce Home/Digital/Click&Collect sequences, hotel-only bulk RBAC, and derived Customer Order status',async()=>{
 const {createDeliveryOrderRecord,bulkUpdatePropertyDeliveryOrders,advanceExternalDeliveryOrder,deriveCustomerOrderStatus}=await import('./oms-domain');
 const o=order();
 let ops=emptyOmsOperations(o.id);
 assert.equal(deriveCustomerOrderStatus(ops.deliveryOrders),'Order Confirmed');

 // Create HK 4-DO split order: DO-105 (Asia WMS), DO-106 (HK Home), DO-107 (HK Click&Collect), DO-108 (Digital)
 ops=createDeliveryOrderRecord(o,ops,{id:id(61),code:'DO-105',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'wms',warehouseOrLocation:'rw-warehouse-asia',items:[{lineItemId:id(2),sku:'RW-GLB-CANDLE-001',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(62),code:'DO-106',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'property',fulfilmentStoreKey:'rosewood-hk',warehouseOrLocation:'rw-hotel-hk',items:[{lineItemId:id(2),sku:'PROP-HK-COCKTAIL-006',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(63),code:'DO-107',fulfilmentMethod:'ClickAndCollect',fulfilmentActor:'property',fulfilmentStoreKey:'rosewood-hk',warehouseOrLocation:'rw-hotel-hk',items:[{lineItemId:id(2),sku:'PROP-HK-CAKE-007',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(64),code:'DO-108',fulfilmentMethod:'DigitalDelivery',fulfilmentActor:'digital',warehouseOrLocation:'givex-braze',items:[{lineItemId:id(2),sku:'RW-GLB-EGIFT-004',quantity:1}]},time);
 assert.equal(deriveCustomerOrderStatus(ops.deliveryOrders),'Processing');

 // HK Property Admin bulk-acknowledges DO-106 and DO-107 together
 ops=bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},[
  {code:'DO-106',status:'Acknowledged'},
  {code:'DO-107',status:'Acknowledged'},
 ],time);
 assert.equal(ops.deliveryOrders?.find(d=>d.code==='DO-106')?.status,'Acknowledged');
 assert.equal(ops.deliveryOrders?.find(d=>d.code==='DO-107')?.status,'Acknowledged');

 // HK staff blocked from updating regional WMS DO-105; Munich staff blocked from updating HK's DO-106
 assert.throws(()=>bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},[{code:'DO-105',status:'Acknowledged'}],time),/fulfilled by WMS/);
 assert.throws(()=>bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-munich',operatorId:'muc-staff'},[{code:'DO-106',status:'Preparing Shipment'}],time),/only update delivery orders fulfilled by their own hotel/);

 // Property Home Delivery requires carrier tracking number before Shipped
 assert.throws(()=>bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},[{code:'DO-106',status:'Shipped'}],time),/tracking number/);

 // Complete DO-105 (WMS), DO-106 (HK Home), DO-108 (Digital + Resend), while DO-107 (Cake) awaits collection -> Partially Fulfilled
 ops=advanceExternalDeliveryOrder(o,ops,{code:'DO-105',sourceSystem:'WMS',status:'Goods Receipted',trackingNumber:'WMS-ASIA-105'},time);
 ops=bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},[
  {code:'DO-106',status:'Goods Receipted',trackingNumber:'HK-CARRIER-106'},
  {code:'DO-107',status:'Ready for Collection'},
 ],time);
 ops=advanceExternalDeliveryOrder(o,ops,{code:'DO-108',sourceSystem:'Braze',status:'Email Delivered'},time);
 ops=advanceExternalDeliveryOrder(o,ops,{code:'DO-108',sourceSystem:'Braze',status:'Email Delivered',resend:true},time);
 assert.equal(ops.deliveryOrders?.find(d=>d.code==='DO-108')?.resendCount,1);
 assert.equal(deriveCustomerOrderStatus(ops.deliveryOrders),'Partially Fulfilled');

 // Confirming cake collection transitions Customer Order to Order Completed
 ops=bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},[{code:'DO-107',status:'Goods Collected'}],time);
 assert.equal(deriveCustomerOrderStatus(ops.deliveryOrders),'Order Completed');
});

test('Req 011 MC session RBAC: resolveOmsDeliveryOperatorActor binds Store dataFences and fails closed without inferring first.fulfilmentStoreKey',async()=>{
 const {resolveOmsDeliveryOperatorActor,canActorManagePropertyDeliveryOrder,createDeliveryOrderRecord,bulkUpdatePropertyDeliveryOrders}=await import('./oms-domain');
 const o=order();

 // 1. Unauthenticated or unfenced non-admin fails closed (null)
 assert.equal(resolveOmsDeliveryOperatorActor({operatorId:'',isProjectAdmin:true}),null);
 assert.equal(resolveOmsDeliveryOperatorActor({operatorId:'staff-no-fence',isProjectAdmin:false,dataFences:null}),null);
 assert.equal(resolveOmsDeliveryOperatorActor({operatorId:'staff-empty-fence',isProjectAdmin:false,dataFences:{store:{orders:{canManageOrders:{values:['rosewood-b2b']}}}}}),null);

 // 2. Store-fenced HK staff resolves strictly to rosewood-hk property_admin
 const hkActor=resolveOmsDeliveryOperatorActor({
  operatorId:'emp-hk-mc',
  isProjectAdmin:false,
  dataFences:{store:{orders:{canManageOrders:{values:['rosewood-hk']}}}},
 });
 assert.deepEqual(hkActor,{role:'property_admin',allowedStoreKeys:['rosewood-hk'],storeKey:'rosewood-hk',operatorId:'emp-hk-mc'});

 // 3. Project Admin resolves to global_admin
 const globalActor=resolveOmsDeliveryOperatorActor({operatorId:'emp-global-mc',isProjectAdmin:true,dataFences:null});
 assert.deepEqual(globalActor,{role:'global_admin',operatorId:'emp-global-mc'});

 // 4. HK actor can manage HK property DOs, NEVER Munich property DOs or Regional WMS DOs
 let ops=emptyOmsOperations(o.id);
 ops=createDeliveryOrderRecord(o,ops,{id:id(71),code:'DO-201',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'wms',warehouseOrLocation:'rw-warehouse-asia',items:[{lineItemId:id(2),sku:'RW-GLB-CANDLE-001',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(72),code:'DO-202',fulfilmentMethod:'ClickAndCollect',fulfilmentActor:'property',fulfilmentStoreKey:'rosewood-hk',warehouseOrLocation:'rw-hotel-hk',items:[{lineItemId:id(2),sku:'PROP-HK-CAKE-007',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(73),code:'DO-203',fulfilmentMethod:'ClickAndCollect',fulfilmentActor:'property',fulfilmentStoreKey:'rosewood-munich',warehouseOrLocation:'rw-hotel-munich',items:[{lineItemId:id(2),sku:'PROP-MUC-MERCH-001',quantity:1}]},time);

 assert.equal(canActorManagePropertyDeliveryOrder(hkActor,ops.deliveryOrders![0]),false);
 assert.equal(canActorManagePropertyDeliveryOrder(hkActor,ops.deliveryOrders![1]),true);
 assert.equal(canActorManagePropertyDeliveryOrder(hkActor,ops.deliveryOrders![2]),false);
 assert.equal(canActorManagePropertyDeliveryOrder(null,ops.deliveryOrders![1]),false);

 assert.throws(()=>bulkUpdatePropertyDeliveryOrders(o,ops,hkActor!,[{code:'DO-203',status:'Acknowledged'}],time),/only update delivery orders fulfilled by their own hotel/);
 assert.throws(()=>bulkUpdatePropertyDeliveryOrders(o,ops,{role:'property_admin',operatorId:'no-store'},[{code:'DO-202',status:'Acknowledged'}],time),/no authorized hotel Store/);
});

test('Project Admin roleOverride previews HK property scope without allowing non-admin escalation, and deriveNativeOrderSyncActions maps DO progress to native Order states',async()=>{
 const {resolveOmsDeliveryOperatorActor,deriveNativeOrderSyncActions,createDeliveryOrderRecord,advanceExternalDeliveryOrder,bulkUpdatePropertyDeliveryOrders}=await import('./oms-domain');
 const o=order();

 // Project Admin can narrow to hk-property preview, while non-admin with Munich fence ignores hk-property override
 const previewHk=resolveOmsDeliveryOperatorActor({operatorId:'admin-1',isProjectAdmin:true,roleOverride:'hk-property'});
 assert.deepEqual(previewHk,{role:'property_admin',allowedStoreKeys:['rosewood-hk'],storeKey:'rosewood-hk',operatorId:'admin-1'});
 const nonAdminMunich=resolveOmsDeliveryOperatorActor({
  operatorId:'muc-staff',
  isProjectAdmin:false,
  roleOverride:'hk-property',
  dataFences:{store:{orders:{canManageOrders:{values:['rosewood-munich']}}}},
 });
 assert.deepEqual(nonAdminMunich,{role:'property_admin',allowedStoreKeys:['rosewood-munich'],storeKey:'rosewood-munich',operatorId:'muc-staff'});

 let ops=emptyOmsOperations(o.id);
 ops=createDeliveryOrderRecord(o,ops,{id:id(81),code:'DO-301',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'wms',warehouseOrLocation:'rw-warehouse-asia',items:[{lineItemId:id(2),sku:'RW-GLB-CANDLE-001',quantity:1}]},time);
 ops=createDeliveryOrderRecord(o,ops,{id:id(82),code:'DO-302',fulfilmentMethod:'ClickAndCollect',fulfilmentActor:'property',fulfilmentStoreKey:'rosewood-hk',warehouseOrLocation:'rw-hotel-hk',items:[{lineItemId:id(2),sku:'PROP-HK-CAKE-007',quantity:1}]},time);
 assert.deepEqual(deriveNativeOrderSyncActions({orderState:'Open',shipmentState:undefined},ops.deliveryOrders),[]);

 // First acknowledgement -> Confirmed + Pending
 ops=bulkUpdatePropertyDeliveryOrders(o,ops,previewHk!,[{code:'DO-302',status:'Acknowledged'}],time);
 assert.deepEqual(deriveNativeOrderSyncActions({orderState:'Open',shipmentState:undefined},ops.deliveryOrders),[
  {action:'changeShipmentState',shipmentState:'Pending'},
  {action:'changeOrderState',orderState:'Confirmed'},
 ]);

 // One DO terminal -> Partial + Confirmed
 ops=advanceExternalDeliveryOrder(o,ops,{code:'DO-301',sourceSystem:'WMS',status:'Goods Receipted',trackingNumber:'WMS-301'},time);
 assert.deepEqual(deriveNativeOrderSyncActions({orderState:'Open',shipmentState:'Pending'},ops.deliveryOrders),[
  {action:'changeShipmentState',shipmentState:'Partial'},
  {action:'changeOrderState',orderState:'Confirmed'},
 ]);

 // All DOs terminal -> Shipped + Complete
 ops=bulkUpdatePropertyDeliveryOrders(o,ops,previewHk!,[{code:'DO-302',status:'Goods Collected'}],time);
 assert.deepEqual(deriveNativeOrderSyncActions({orderState:'Confirmed',shipmentState:'Partial'},ops.deliveryOrders),[
  {action:'changeShipmentState',shipmentState:'Shipped'},
  {action:'changeOrderState',orderState:'Complete'},
 ]);
});

test('Req 005 & 011: reallocateRegionalWmsDeliveryOrder allows Global Admin pre-dispatch warehouse reassignment while preserving locked Order totalPrice and blocking Property Admins',async()=>{
 const {createDeliveryOrderRecord,reallocateRegionalWmsDeliveryOrder,advanceExternalDeliveryOrder}=await import('./oms-domain');
 const o={...order(),totalPrice:{centAmount:51000,currencyCode:'USD'}};
 let ops=emptyOmsOperations(o.id);
 ops=createDeliveryOrderRecord(o,ops,{id:id(91),code:'DO-401',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'wms',warehouseOrLocation:'rw-warehouse-asia',items:[{lineItemId:id(2),sku:'RW-GLB-CANDLE-001',quantity:1}]},time);

 // Property Admin cannot reallocate regional WMS warehouse
 assert.throws(()=>reallocateRegionalWmsDeliveryOrder(o,ops,{role:'property_admin',storeKey:'rosewood-hk',operatorId:'hk-staff'},{code:'DO-401',newWarehouse:'rw-warehouse-eu'},time),/Only Global Admin/);

 // Global Admin reallocates DO-401 from Asia WMS to Europe WMS; order.totalPrice remains untouched
 ops=reallocateRegionalWmsDeliveryOrder(o,ops,{role:'global_admin',operatorId:'global-ops'},{code:'DO-401',newWarehouse:'rw-warehouse-eu'},time);
 assert.equal(ops.deliveryOrders![0].warehouseOrLocation,'rw-warehouse-eu');
 assert.equal(ops.deliveryOrders![0].reassignedFromWarehouse,'rw-warehouse-asia');
 assert.equal(o.totalPrice.centAmount,51000);

 // Once preparation begins, warehouse reallocation is locked
 ops=advanceExternalDeliveryOrder(o,ops,{code:'DO-401',sourceSystem:'WMS',status:'Preparing Shipment'},time);
 assert.throws(()=>reallocateRegionalWmsDeliveryOrder(o,ops,{role:'global_admin',operatorId:'global-ops'},{code:'DO-401',newWarehouse:'rw-warehouse-us'},time),/before warehouse preparation begins/);
 assert.equal(ops.deliveryOrders![0].statusHistory?.length,3);
 assert.deepEqual(ops.deliveryOrders![0].statusHistory?.map(s=>[s.status,s.updatedBy]),[
  ['Created','commercetools'],
  ['Created','Global Admin (global-ops)'],
  ['Preparing Shipment','WMS'],
 ]);
});

test('v24: initializeDeliveryOrdersFromNativeOrder splits native MC orders into governed DOs and records status notes in Step Audit Trail',async()=>{
 const {initializeDeliveryOrdersFromNativeOrder,bulkUpdatePropertyDeliveryOrders,advanceExternalDeliveryOrder}=await import('./oms-domain');
 const nativeOrder={
  ...order(),
  store:{key:'rosewood-hk'},
  shippingAddress:{country:'HK'},
  lineItems:[
   {id:id(2),name:{en:'Signature candle'},quantity:1,variant:{sku:'RW-GLB-CANDLE-001',attributes:[{name:'productOrigin',value:'global'}]}},
   {id:id(3),name:{en:'Bottled cocktail'},quantity:2,variant:{sku:'PROP-HK-COCKTAIL-006',attributes:[{name:'productOrigin',value:'property'}]}},
   {id:id(4),name:{en:'Rosewood Gift Card'},quantity:1,variant:{sku:'RW-GLB-EGIFT-004',attributes:[{name:'giftCardFormat',value:{key:'digital'}}]}},
  ],
 };
 let seq=95;
 let ops=initializeDeliveryOrdersFromNativeOrder(
  nativeOrder,
  emptyOmsOperations(nativeOrder.id),
  {role:'property_admin',storeKey:'rosewood-hk',allowedStoreKeys:['rosewood-hk'],operatorId:'op-1',operatorLabel:'Kelvin QA · qa@rosewood.test'},
  time,
  ()=>id(seq++)
 );
 assert.equal(ops.deliveryOrders?.length,3);
 assert.deepEqual(ops.deliveryOrders?.map(d=>[d.code,d.fulfilmentActor,d.warehouseOrLocation,d.status]),[
  ['DO-101','wms','rw-warehouse-asia','Created'],
  ['DO-102','property','rw-hotel-hk','Created'],
  ['DO-103','digital','givex-braze','Email Requested'],
 ]);
 assert.equal(ops.deliveryOrders![1].statusHistory?.[0].note,'Initialized from native Merchant Center order');

 // Property DO status update records custom handover note
 ops=bulkUpdatePropertyDeliveryOrders(
  nativeOrder,
  ops,
  {role:'property_admin',storeKey:'rosewood-hk',allowedStoreKeys:['rosewood-hk'],operatorId:'op-1',operatorLabel:'Kelvin QA · qa@rosewood.test'},
  [{code:'DO-102',status:'Acknowledged',note:'Handed to Rosewood HK Concierge Desk'}],
  '2026-12-25T06:00:00.000Z'
 );
 const propSteps=ops.deliveryOrders![1].statusHistory!;
 assert.equal(propSteps.at(-1)?.status,'Acknowledged');
 assert.equal(propSteps.at(-1)?.note,'Handed to Rosewood HK Concierge Desk');
 assert.equal(propSteps.at(-1)?.updatedBy,'Property Admin (Kelvin QA · qa@rosewood.test)');

 // WMS callback advance also records optional operator remark
 ops=advanceExternalDeliveryOrder(
  nativeOrder,
  ops,
  {code:'DO-101',sourceSystem:'WMS',status:'Preparing Shipment',note:'Priority airfreight pallet'},
  '2026-12-25T06:05:00.000Z'
 );
 assert.equal(ops.deliveryOrders![0].statusHistory?.at(-1)?.note,'Priority airfreight pallet');
});
