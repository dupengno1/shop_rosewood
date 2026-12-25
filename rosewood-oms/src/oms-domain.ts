import {fulfillmentLines,type OrderResource,type OrderLine} from './domain';

export const OMS_CONTAINER='rw-mc-oms-operations';
type ReturnItem={id?:string;key?:string;lineItemId?:string;customLineItemId?:string;quantity:number;shipmentState?:string;paymentState?:string};
export type OmsOrder=OrderResource&{
  id:string;
  country?:string;
  shippingAddress?:{country?:string;state?:string;city?:string;firstName?:string;lastName?:string};
  store?:{key?:string;id?:string;obj?:{key?:string}};
  shipmentState?:string;
  inventoryMode?:string;
  totalPrice?:{centAmount:number;currencyCode:string;fractionDigits?:number};
  returnInfo?:Array<{items:ReturnItem[]}>;
};
export type OmsInventory={id:string;version:number;sku:string;quantityOnStock:number;availableQuantity:number;supplyChannel?:{id:string;obj?:{key?:string;roles?:string[];name?:Record<string,string>}}};
export type Approval={status:'pending'|'approved'|'rejected';reviewedAt?:string;reason?:string};
type RequestBase={id:string;createdAt:string;orderVersionObserved:number;approval?:Approval};
type Cancellation={cancelledAt?:string;cancellationReason?:string};
export type Allocation=RequestBase&{status:'planned'|'cancelled';lineItemId:string;sku:string;inventoryEntryId:string;supplyChannelId?:string;quantity:number;inventoryVersionObserved:number;inventoryMode:string;reason:string};
export type ReturnRequest=RequestBase&Cancellation&{status:'requested'|'receiving'|'received'|'cancelled';kind:'return'|'exchange';lineItemId:string;lineKind:'lineItem'|'customLineItem';quantity:number;reason:string;replacementSku?:string;itemKey:string;attemptedOrderVersion?:number;returnItemId?:string};
export type RefundRequest=RequestBase&Cancellation&{status:'requested'|'executing'|'completed'|'rejected'|'cancelled';amount:number;currencyCode:string;reason:string};
export type DigitalFulfilmentRecord=RequestBase&{status:'Pending'|'Completed';mode:'manual'|'simulation';recordedBy:{userId:string};note:string;items:Array<{lineItemId:string;quantity:number}>};
export type ConsignmentRecord={id:string;groupId:string;status:'Pending'|'Picking'|'Packed'|'Shipped'|'Delivered'|'Failed Delivery';updatedAt:string;reason:string;orderVersionObserved:number};
export const consignmentTransitions:Record<ConsignmentRecord['status'],ConsignmentRecord['status'][]>= {Pending:['Picking'],Picking:['Packed'],Packed:['Shipped'],Shipped:['Delivered','Failed Delivery'],'Failed Delivery':['Shipped'],Delivered:[]};
export type DeliveryOrderMethod='HomeDelivery'|'DigitalDelivery'|'ClickAndCollect';
export type HomeDeliveryStatus='Created'|'Acknowledged'|'Preparing Shipment'|'Ready for Dispatch'|'Shipped'|'In Transit'|'Out for Delivery'|'Goods Receipted';
export type DigitalDeliveryStatus='Created'|'Pending Issuance'|'Issued'|'Email Requested'|'Email Sent'|'Email Delivered';
export type ClickAndCollectStatus='Created'|'Acknowledged'|'Preparing Order'|'Ready for Collection'|'Goods Collected';
export type DeliveryOrderStatus=HomeDeliveryStatus|DigitalDeliveryStatus|ClickAndCollectStatus;
export type CustomerOrderDerivedStatus='Order Confirmed'|'Processing'|'Partially Fulfilled'|'Order Completed';
export type DeliveryOrderStatusStep={
  status:DeliveryOrderStatus;
  updatedAt:string;
  updatedBy:string;
  trackingNumber?:string;
  note?:string;
};
export type DeliveryOrderRecord={
  id:string;
  code:string;
  fulfilmentMethod:DeliveryOrderMethod;
  fulfilmentActor:'wms'|'property'|'digital';
  fulfilmentStoreKey?:string;
  warehouseOrLocation:string;
  reassignedFromWarehouse?:string;
  status:DeliveryOrderStatus;
  trackingNumber?:string;
  resendCount?:number;
  items:Array<{lineItemId:string;sku:string;quantity:number}>;
  updatedAt:string;
  updatedBy:string;
  orderVersionObserved:number;
  statusHistory?:DeliveryOrderStatusStep[];
};
export const APPENDIX_A_SEQUENCES:Record<DeliveryOrderMethod,readonly DeliveryOrderStatus[]>={
  HomeDelivery:['Created','Acknowledged','Preparing Shipment','Ready for Dispatch','Shipped','In Transit','Out for Delivery','Goods Receipted'],
  DigitalDelivery:['Created','Pending Issuance','Issued','Email Requested','Email Sent','Email Delivered'],
  ClickAndCollect:['Created','Acknowledged','Preparing Order','Ready for Collection','Goods Collected'],
};
export const APPENDIX_A_TERMINAL:Record<DeliveryOrderMethod,DeliveryOrderStatus>={
  HomeDelivery:'Goods Receipted',
  DigitalDelivery:'Email Delivered',
  ClickAndCollect:'Goods Collected',
};
export type OmsOperations={schemaVersion:1;orderId:string;allocations:Allocation[];returns:ReturnRequest[];refunds:RefundRequest[];consignments?:ConsignmentRecord[];digitalFulfilment?:DigitalFulfilmentRecord[];deliveryOrders?:DeliveryOrderRecord[]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function check(value:unknown,message:string):asserts value{if(!value)throw new Error(message);}
function text(value:unknown,label:string,max=500):string{check(typeof value==='string',`${label} has an invalid format.`);check(!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value),`${label} must not contain control characters or line breaks.`);const result=value.trim();check(result.length>0&&result.length<=max,`${label} must contain 1–${max}  characters.`);return result;}
function quantity(value:string|number,label='Quantity'):number{check(typeof value==='number'||/^\d+$/.test(value.trim()),`${label} must be a positive integer.`);const result=Number(value);check(Number.isSafeInteger(result)&&result>0,`${label} must be a positive safe integer.`);return result;}
function sum(values:number[]):number{const result=values.reduce((a,b)=>a+b,0);check(Number.isSafeInteger(result)&&result>=0,'The cumulative quantity or amount is invalid. Review historical records first.');return result;}
function base(order:OmsOrder,id:string,at:string):RequestBase{check(uuid.test(order.id)&&uuid.test(id),'Invalid order or request identifier.');check(Number.isSafeInteger(order.version)&&Number(order.version)>0,'Order version is missing. Refresh the order.');check(Number.isFinite(Date.parse(at)),'Invalid request time.');return {id,createdAt:at,orderVersionObserved:order.version!};}
function cancellation(request:RequestBase,reason:string,at:string):Required<Cancellation>{
  check(Number.isFinite(Date.parse(at))&&Date.parse(at)>=Date.parse(request.createdAt),'Cancellation time is invalid or precedes the request.');
  return {cancelledAt:at,cancellationReason:text(reason,'Cancellation reason')};
}
function validateCancellation(request:RequestBase&Cancellation&{status:string},allowLegacyRefund=false):void{
  // Refund cancellations predate the audit fields. Keep those existing records readable;
  // all new transitions below still require both a reason and a valid timestamp.
  if(allowLegacyRefund&&request.status==='cancelled'&&request.cancelledAt===undefined&&request.cancellationReason===undefined)return;
  if(request.status==='cancelled')cancellation(request,request.cancellationReason!,request.cancelledAt!);
  else check(request.cancelledAt===undefined&&request.cancellationReason===undefined,'A non-cancelled request cannot contain cancellation details. Review its history.');
}
export function emptyOmsOperations(orderId:string):OmsOperations{check(uuid.test(orderId),'Invalid order identifier.');return {schemaVersion:1,orderId,allocations:[],returns:[],refunds:[]};}
export function validateOmsOperations(value:unknown,orderId:string):OmsOperations{
  check(value&&typeof value==='object','Invalid operations record format.');const data=value as OmsOperations;
  check(data.schemaVersion===1&&data.orderId===orderId,'Operations schema or order does not match.');
  check(Array.isArray(data.allocations)&&Array.isArray(data.returns)&&Array.isArray(data.refunds),'Invalid operations collections.');
  const ids=new Set<string>();
  for(const request of [...data.allocations,...data.returns,...data.refunds]){check(request&&uuid.test(request.id)&&!ids.has(request.id),'Invalid or duplicate operation identifier.');ids.add(request.id);check(Number.isSafeInteger(request.orderVersionObserved)&&request.orderVersionObserved>0&&Number.isFinite(Date.parse(request.createdAt)),'Invalid operation version or time.');}
  for(const allocation of data.allocations){check(['planned','cancelled'].includes(allocation.status)&&uuid.test(allocation.lineItemId)&&uuid.test(allocation.inventoryEntryId),'Invalid allocation record.');quantity(allocation.quantity);}
  for(const request of data.returns){check(['requested','receiving','received','cancelled'].includes(request.status)&&['return','exchange'].includes(request.kind)&&uuid.test(request.lineItemId)&&['lineItem','customLineItem'].includes(request.lineKind)&&request.itemKey===`rw-return-${request.id}`,'Invalid return or exchange record.');quantity(request.quantity);validateCancellation(request);if(request.status==='cancelled')check(request.returnItemId===undefined&&request.attemptedOrderVersion===undefined,'A request with a receipt or receipt intent cannot be marked cancelled.');}
  for(const request of data.refunds){check(['requested','executing','completed','rejected','cancelled'].includes(request.status)&&/^[A-Z]{3}$/.test(request.currencyCode),'Invalid refund request record.');quantity(request.amount,'Refund amount');validateCancellation(request,true);}
  for(const request of [...data.returns,...data.refunds])if(request.approval){check(['pending','approved','rejected'].includes(request.approval.status),'Invalid approval status.');if(request.approval.status!=='pending')check(Number.isFinite(Date.parse(request.approval.reviewedAt||''))&&typeof request.approval.reason==='string'&&request.approval.reason.trim(),'Approval requires a review time and reason.');}
  if(data.consignments!==undefined){check(Array.isArray(data.consignments)&&data.consignments.length<=100,'Invalid consignments.');const groups=new Set<string>();for(const row of data.consignments){check(uuid.test(row.id)&&!ids.has(row.id)&&!groups.has(row.groupId)&&typeof row.groupId==='string'&&row.groupId.length<=100&&['Pending','Picking','Packed','Shipped','Delivered','Failed Delivery'].includes(row.status)&&Number.isFinite(Date.parse(row.updatedAt))&&Number.isSafeInteger(row.orderVersionObserved)&&row.orderVersionObserved>0,'Invalid consignment record.');text(row.reason,'Status reason');groups.add(row.groupId);ids.add(row.id);}}
  if(data.digitalFulfilment!==undefined){
    check(Array.isArray(data.digitalFulfilment)&&data.digitalFulfilment.length<=100,'Invalid digital fulfilment history.');
    let previousTime=0;
    for(const entry of data.digitalFulfilment){
      check(entry&&uuid.test(entry.id)&&!ids.has(entry.id)&&['Pending','Completed'].includes(entry.status)&&['manual','simulation'].includes(entry.mode),'Invalid digital fulfilment record.');
      check(Number.isSafeInteger(entry.orderVersionObserved)&&entry.orderVersionObserved>0&&Number.isFinite(Date.parse(entry.createdAt))&&Date.parse(entry.createdAt)>=previousTime,'Invalid digital fulfilment version or audit time.');
      text(entry.recordedBy?.userId,'Merchant Center operator ID',160);text(entry.note,'Digital fulfilment note');
      check(Array.isArray(entry.items)&&entry.items.length>0&&entry.items.length<=200,'Digital fulfilment needs an item snapshot.');
      const lines=new Set<string>();for(const item of entry.items){check(item&&uuid.test(item.lineItemId)&&!lines.has(item.lineItemId),'Invalid or duplicate digital item snapshot.');quantity(item.quantity);lines.add(item.lineItemId);}
      ids.add(entry.id);previousTime=Date.parse(entry.createdAt);
    }
  }
  if(data.deliveryOrders!==undefined){
    check(Array.isArray(data.deliveryOrders)&&data.deliveryOrders.length<=100,'Invalid delivery orders collection.');
    const codes=new Set<string>();
    for(const row of data.deliveryOrders){
      check(row&&uuid.test(row.id)&&!ids.has(row.id)&&typeof row.code==='string'&&/^DO-[A-Z0-9-]+$/.test(row.code)&&!codes.has(row.code),'Invalid or duplicate delivery order identifier.');
      check(['HomeDelivery','DigitalDelivery','ClickAndCollect'].includes(row.fulfilmentMethod)&&['wms','property','digital'].includes(row.fulfilmentActor),'Invalid delivery order method or actor.');
      check(APPENDIX_A_SEQUENCES[row.fulfilmentMethod].includes(row.status),'Invalid Appendix A delivery order status.');
      check(Number.isFinite(Date.parse(row.updatedAt))&&Number.isSafeInteger(row.orderVersionObserved)&&row.orderVersionObserved>0,'Invalid delivery order timestamp or version.');
      text(row.warehouseOrLocation,'Fulfilment location',120);text(row.updatedBy,'Updated by',160);
      if(row.reassignedFromWarehouse!==undefined)text(row.reassignedFromWarehouse,'Original warehouse',120);
      if(row.statusHistory!==undefined){
        check(Array.isArray(row.statusHistory)&&row.statusHistory.length>0&&row.statusHistory.length<=200,'Invalid delivery order status history.');
        let prevStepMs=0;
        for(const step of row.statusHistory){
          check(step&&APPENDIX_A_SEQUENCES[row.fulfilmentMethod].includes(step.status),'Invalid status in delivery order history.');
          const stepMs=Date.parse(step.updatedAt);
          check(Number.isFinite(stepMs)&&stepMs>=prevStepMs,'Invalid or out-of-order timestamp in delivery order status history.');
          text(step.updatedBy,'History step updated by',160);
          if(step.trackingNumber!==undefined)text(step.trackingNumber,'History tracking number',100);
          if(step.note!==undefined)text(step.note,'History step note',240);
          prevStepMs=stepMs;
        }
      }
      ids.add(row.id);codes.add(row.code);
    }
  }
  return data;
}
function ensureNew(data:OmsOperations,order:OmsOrder,id:string){validateOmsOperations(data,order.id);check(![...data.allocations,...data.returns,...data.refunds,...(data.consignments||[]),...(data.digitalFulfilment||[])].some(item=>item.id===id),'This request already exists. Refresh to verify; do not save a duplicate.');check(data.allocations.length+data.returns.length+data.refunds.length<200,'This order has reached the operations record limit. Contact your administrator to archive it.');}
function physical(order:OmsOrder,lineId:string){const lines=fulfillmentLines(order);check(!lines.some(line=>line.overDelivered),'Historical deliveries exceed the ordered quantity. Review them first.');const line=lines.find(item=>item.id===lineId);check(line&&line.classification.type==='physical','This action requires a confirmed physical item.');return line;}
export function originalLine(order:OmsOrder,lineId:string):OrderLine{const line=[...(order.lineItems||[]),...(order.customLineItems||[])].find(item=>item.id===lineId);check(line,'The order item does not exist.');return line;}
export function lineInventoryContext(order:OmsOrder,lineId:string){const line=originalLine(order,lineId);const channel=line.supplyChannel as {id?:string}|undefined;return {supplyChannelId:channel?.id,inventoryMode:typeof line.inventoryMode==='string'?line.inventoryMode:order.inventoryMode||'Unknown'};}
export function createAllocation(order:OmsOrder,data:OmsOperations,inventory:OmsInventory,input:{id:string;lineItemId:string;quantity:string|number;reason:string},at=new Date().toISOString()):OmsOperations{
  ensureNew(data,order,input.id);check(order.orderState!=='Cancelled','Cancelled orders cannot create new allocation plans.');
  const line=physical(order,input.lineItemId),amount=quantity(input.quantity),context=lineInventoryContext(order,line.id);
  check(line.kind==='lineItem'&&line.sku&&inventory.sku===line.sku,'A plan must use the inventory entry for the same SKU.');
  check(uuid.test(inventory.id)&&Number.isSafeInteger(inventory.version)&&inventory.version>0,'Invalid inventory identifier or version.');
  if(inventory.supplyChannel)check(uuid.test(inventory.supplyChannel.id)&&inventory.supplyChannel.obj?.roles?.includes('InventorySupply'),'The selected channel is not an InventorySupply channel.');
  if(context.inventoryMode!=='None')check(context.supplyChannelId===inventory.supplyChannel?.id,'The item stock is tracked, reserved or unknown; reassignment across the original warehouse is not allowed here.');
  else check(Number.isSafeInteger(inventory.availableQuantity)&&amount<=inventory.availableQuantity,'Insufficient available inventory was observed. Nothing was saved or reserved.');
  const planned=sum(data.allocations.filter(item=>item.lineItemId===line.id&&item.status==='planned').map(item=>item.quantity));
  check(planned+amount<=line.remainingQuantity,'The combined allocation plans exceed the remaining unshipped quantity.');
  const allocation:Allocation={...base(order,input.id,at),status:'planned',lineItemId:line.id,sku:line.sku,inventoryEntryId:inventory.id,
    ...(inventory.supplyChannel&&{supplyChannelId:inventory.supplyChannel.id}),quantity:amount,inventoryVersionObserved:inventory.version,inventoryMode:context.inventoryMode,reason:text(input.reason,'Allocation Reason')};
  return {...data,allocations:[...data.allocations,allocation]};
}
export function cancelAllocation(data:OmsOperations,id:string):OmsOperations{const found=data.allocations.find(item=>item.id===id);check(found&&found.status==='planned','This plan has changed. Refresh it.');return {...data,allocations:data.allocations.map(item=>item.id===id?{...item,status:'cancelled'}:item)};}
function nativeReturns(order:OmsOrder):ReturnItem[]{const items=(order.returnInfo||[]).flatMap(info=>info.items||[]);for(const item of items){quantity(item.quantity);check(Boolean(item.lineItemId)!==Boolean(item.customLineItemId),'Invalid historical return item identifier.');}return items;}
export function returnCapacity(order:OmsOrder,data:OmsOperations,lineId:string,excludeRequestId?:string):number{
  validateOmsOperations(data,order.id);
  const line=physical(order,lineId),items=nativeReturns(order),keys=new Set(items.map(item=>item.key).filter(Boolean));
  check(!data.returns.some(item=>item.status==='cancelled'&&keys.has(item.itemKey)),'A cancelled request has a native return record. Review it before releasing return capacity.');
  const returned=sum(items.filter(item=>(item.lineItemId||item.customLineItemId)===lineId).map(item=>item.quantity));
  const pending=sum(data.returns.filter(item=>item.lineItemId===lineId&&item.id!==excludeRequestId&&item.status!=='cancelled'&&!keys.has(item.itemKey)).map(item=>item.quantity));
  check(returned+pending<=line.deliveredQuantity,'Existing returns and pending requests exceed recorded deliveries. Review them first.');
  return line.deliveredQuantity-returned-pending;
}
export function createReturnRequest(order:OmsOrder,data:OmsOperations,input:{id:string;kind:'return'|'exchange';lineItemId:string;quantity:string|number;reason:string;replacementSku?:string},at=new Date().toISOString()):OmsOperations{
  ensureNew(data,order,input.id);check(['return','exchange'].includes(input.kind),'Invalid return or exchange type.');const line=physical(order,input.lineItemId),amount=quantity(input.quantity);
  check(amount<=returnCapacity(order,data,line.id),'The requested quantity exceeds the remaining return capacity.');
  const request:ReturnRequest={...base(order,input.id,at),status:'requested',approval:{status:'pending'},kind:input.kind,lineItemId:line.id,lineKind:line.kind,quantity:amount,reason:text(input.reason,'Return / Exchange Reason'),itemKey:`rw-return-${input.id}`,
    ...(input.kind==='exchange'&&{replacementSku:text(input.replacementSku,'Replacement SKU',256)})};
  return {...data,returns:[...data.returns,request]};
}
export function findRecordedReturn(order:OmsOrder,request:ReturnRequest):ReturnItem|undefined{
  const found=nativeReturns(order).filter(item=>item.key===request.itemKey);check(found.length<=1,'Duplicate native return key. Manual review is required.');
  if(found.length){const item=found[0];check((request.lineKind==='lineItem'?item.lineItemId:item.customLineItemId)===request.lineItemId&&item.quantity===request.quantity,'The native return key exists but its item or quantity differs from this request.');check(['Returned','BackInStock','Unusable'].includes(item.shipmentState||''),'The native return state does not confirm physical receipt.');check(Boolean(item.id),'The native return record has no identifier.');return item;}
  return undefined;
}
export function cancelReturnRequest(order:OmsOrder,data:OmsOperations,requestId:string,reason:string,at=new Date().toISOString()):OmsOperations{
  validateOmsOperations(data,order.id);const request=data.returns.find(item=>item.id===requestId);
  check(request&&request.status==='requested','Only pending return or exchange requests can be cancelled. Receipt in progress, received and cancelled requests cannot be withdrawn.');
  check(request.returnItemId===undefined&&request.attemptedOrderVersion===undefined,'This request has a receipt or receipt intent. Verify its outcome before any further action.');
  check(!nativeReturns(order).some(item=>item.key===request.itemKey),'The native order already has the return key for this request. It cannot be cancelled or its native state changed here.');
  const audit=cancellation(request,reason,at);base(order,request.id,at);
  return {...data,returns:data.returns.map(item=>item.id===requestId?{...item,status:'cancelled',...audit}:item)};
}
export function prepareReturnReceipt(order:OmsOrder,data:OmsOperations,requestId:string):{intent:OmsOperations;action:{action:'addReturnInfo';items:Array<{key:string;quantity:number;lineItemId?:string;customLineItemId?:string;comment:string;shipmentState:'Returned'}>}}{
  validateOmsOperations(data,order.id);const request=data.returns.find(item=>item.id===requestId);check(request&&request.status==='requested','This return request is not awaiting receipt. Verify existing results first.');
  check(request.approval?.status!=='rejected','A rejected return request cannot be received.');
  check(!findRecordedReturn(order,request),'A native return already exists for this request. Verify it; do not create a duplicate.');
  check(physical(order,request.lineItemId).kind===request.lineKind,'The order item type has changed. Review the request.');check(request.quantity<=returnCapacity(order,data,request.lineItemId,request.id),'The receipt quantity exceeds current return capacity.');
  base(order,request.id,request.createdAt);
  const intent={...data,returns:data.returns.map(item=>item.id===request.id?{...item,status:'receiving' as const,attemptedOrderVersion:order.version!}:item)};
  return {intent,action:{action:'addReturnInfo',items:[{key:request.itemKey,quantity:request.quantity,
    ...(request.lineKind==='lineItem'?{lineItemId:request.lineItemId}:{customLineItemId:request.lineItemId}),comment:request.reason,shipmentState:'Returned'}]}};
}
export function reconcileReturnReceipt(order:OmsOrder,data:OmsOperations,requestId:string):OmsOperations{
  validateOmsOperations(data,order.id);const request=data.returns.find(item=>item.id===requestId);check(request,'The return request does not exist.');const record=findRecordedReturn(order,request);
  check(request.status!=='cancelled','A cancelled request cannot be marked received. Review the native records manually.');
  check(record,'Native receipt has not been confirmed. Keep the pending intent; no automatic retry. Check the native order or contact your administrator.');
  return {...data,returns:data.returns.map(item=>item.id===requestId?{...item,status:'received',returnItemId:record.id}:item)};
}
export function releaseRejectedReceipt(data:OmsOperations,requestId:string,status:number):OmsOperations{
  check(Number.isInteger(status)&&status>=400&&status<500&&status!==408&&status!==429,'An uncertain result cannot reopen receipt submission.');
  const request=data.returns.find(item=>item.id===requestId);check(request?.status==='receiving','No receipt intent is awaiting reconciliation.');
  return {...data,returns:data.returns.map(item=>{if(item.id!==requestId)return item;const {attemptedOrderVersion,...reopened}=item;return {...reopened,status:'requested'};})};
}
export function refundBudget(order:OmsOrder,data:OmsOperations):{currencyCode:string;total:number;requested:number;remaining:number;fractionDigits:number}{
  const price=order.totalPrice;check(price&&Number.isSafeInteger(price.centAmount)&&price.centAmount>=0&&/^[A-Z]{3}$/.test(price.currencyCode),'The order total or currency is unavailable; the request limit cannot be calculated.');
  check(data.refunds.every(item=>item.currencyCode===price.currencyCode),'Historical refund currency differs from the order currency. Review it.');
  const requested=sum(data.refunds.filter(item=>!['cancelled','rejected'].includes(item.status)).map(item=>item.amount));check(requested<=price.centAmount,'Cumulative refund requests exceed the order total. Review them.');
  const fractionDigits=price.fractionDigits??2;check(Number.isSafeInteger(fractionDigits)&&fractionDigits>=0&&fractionDigits<=6,'Invalid currency precision.');
  return {currencyCode:price.currencyCode,total:price.centAmount,requested,remaining:price.centAmount-requested,fractionDigits};
}
export function createRefundRequest(order:OmsOrder,data:OmsOperations,input:{id:string;amount:string|number;currencyCode:string;reason:string},at=new Date().toISOString()):OmsOperations{
  ensureNew(data,order,input.id);const budget=refundBudget(order,data),amount=quantity(input.amount,'Minor-unit amount');check(input.currencyCode===budget.currencyCode,'Request currency must match the native order currency.');check(amount<=budget.remaining,'The amount exceeds the request limit after pending and completed requests.');
  check(!nativeReturns(order).some(item=>item.paymentState==='Refunded'),'The native order has refunded return items. Payment reconciliation is required to determine the remaining request allowance.');
  const request:RefundRequest={...base(order,input.id,at),status:'requested',approval:{status:'pending'},amount,currencyCode:budget.currencyCode,reason:text(input.reason,'Refund Reason')};return {...data,refunds:[...data.refunds,request]};
}
export function cancelRefundRequest(order:OmsOrder,data:OmsOperations,requestId:string,reason:string,at=new Date().toISOString()):OmsOperations{
  validateOmsOperations(data,order.id);const request=data.refunds.find(item=>item.id===requestId);
  check(request&&request.status==='requested','Only pending refund requests can be cancelled. Executing, completed or closed records cannot be withdrawn.');
  const audit=cancellation(request,reason,at);base(order,request.id,at);
  return {...data,refunds:data.refunds.map(item=>item.id===requestId?{...item,status:'cancelled',...audit}:item)};
}

export function reviewOmsRequest(order:OmsOrder,data:OmsOperations,collection:'returns'|'refunds',id:string,status:'approved'|'rejected',reason:string,at=new Date().toISOString()):OmsOperations{
 validateOmsOperations(data,order.id);const request=data[collection].find(item=>item.id===id);
 check(request&&request.status==='requested','Only pending requests can be reviewed.');
 check(!request.approval||request.approval.status==='pending','This request has already been reviewed.');
 check(status==='approved'||status==='rejected','Invalid approval decision.');
 check(Number.isFinite(Date.parse(at))&&Date.parse(at)>=Date.parse(request.createdAt),'Invalid review time.');
 const approval:Approval={status,reviewedAt:at,reason:text(reason,'Approval reason')};
 if(collection==='refunds')return {...data,refunds:data.refunds.map(item=>item.id===id?{...item,approval,...(status==='rejected'?{status:'rejected' as const}:{})}:item)};
 return {...data,returns:data.returns.map(item=>item.id===id?{...item,approval}:item)};
}
export function updateConsignment(order:OmsOrder,data:OmsOperations,input:{id:string;groupId:string;status:ConsignmentRecord['status'];reason:string},allowedGroups:string[],at=new Date().toISOString()):OmsOperations{
 validateOmsOperations(data,order.id);check(order.orderState!=='Cancelled','Cancelled orders cannot update fulfilment progress.');check(allowedGroups.includes(input.groupId),'Consignment is not present on the current order.');
 const previous=(data.consignments||[]).find(row=>row.groupId===input.groupId),status=previous?.status||'Pending';
 if(!previous)check(![...data.allocations,...data.returns,...data.refunds,...(data.consignments||[]),...(data.digitalFulfilment||[])].some(row=>row.id===input.id),'The operation identifier already exists.');
 check(Boolean(previous)||(data.consignments||[]).length<100,'The consignment record limit has been reached.');
 check(consignmentTransitions[status].includes(input.status),'Invalid consignment transition. Follow Pending, Picking, Packed, Shipped, then Delivered or Failed Delivery.');
 base(order,input.id,at);check(!previous||previous.id===input.id,'Consignment identity changed.');check(!previous||Date.parse(at)>=Date.parse(previous.updatedAt),'Status time precedes the previous update.');
 const row:ConsignmentRecord={id:input.id,groupId:input.groupId,status:input.status,reason:text(input.reason,'Status reason'),updatedAt:at,orderVersionObserved:order.version!};
 return {...data,consignments:[...(data.consignments||[]).filter(item=>item.groupId!==input.groupId),row]};
}

function digitalItemSnapshot(order:OmsOrder):DigitalFulfilmentRecord['items']{
  return fulfillmentLines(order).filter(line=>line.kind==='lineItem'&&line.classification.type==='digital').map(line=>({lineItemId:line.id,quantity:line.quantity})).sort((a,b)=>a.lineItemId.localeCompare(b.lineItemId));
}
export function currentDigitalFulfilment(order:OmsOrder,data:OmsOperations):DigitalFulfilmentRecord|undefined{
  const latest=data.digitalFulfilment?.at(-1);
  return latest&&JSON.stringify(latest.items)===JSON.stringify(digitalItemSnapshot(order))?latest:undefined;
}
export function recordDigitalFulfilment(order:OmsOrder,data:OmsOperations,input:{id:string;status:DigitalFulfilmentRecord['status'];mode:DigitalFulfilmentRecord['mode'];operatorId:string;note:string},at=new Date().toISOString()):OmsOperations{
  ensureNew(data,order,input.id);check(order.orderState!=='Cancelled','Cancelled orders cannot record new digital fulfilment progress.');
  const items=digitalItemSnapshot(order);check(items.length>0&&items.length<=200,'This order has no supported confirmed digital items.');
  check(['Pending','Completed'].includes(input.status)&&['manual','simulation'].includes(input.mode),'Choose a digital status and recording basis.');
  check((data.digitalFulfilment||[]).length<100,'The digital fulfilment history limit has been reached.');
  const previous=currentDigitalFulfilment(order,data),last=data.digitalFulfilment?.at(-1);
  check(!previous||previous.status!==input.status,'This digital status is already recorded. Refresh to verify; do not save a duplicate.');
  check(!previous||input.status==='Pending'||previous.mode===input.mode,'Reopen as Pending before changing the recording basis.');
  const audit=base(order,input.id,at);check(!last||Date.parse(at)>=Date.parse(last.createdAt),'Audit time precedes the previous digital record.');
  const entry:DigitalFulfilmentRecord={...audit,status:input.status,mode:input.mode,recordedBy:{userId:text(input.operatorId,'Merchant Center operator ID',160)},note:text(input.note,'Digital fulfilment note'),items};
  return {...data,digitalFulfilment:[...(data.digitalFulfilment||[]),entry]};
}

export function deriveCustomerOrderStatus(deliveryOrders:DeliveryOrderRecord[]=[]):CustomerOrderDerivedStatus{
  if(!deliveryOrders.length)return 'Order Confirmed';
  const completed=deliveryOrders.filter(row=>row.status===APPENDIX_A_TERMINAL[row.fulfilmentMethod]).length;
  if(completed===0)return 'Processing';
  if(completed===deliveryOrders.length)return 'Order Completed';
  return 'Partially Fulfilled';
}

export function effectiveDeliveryOrderHistory(
  row:Pick<DeliveryOrderRecord,'status'|'updatedAt'|'updatedBy'|'trackingNumber'|'statusHistory'>
):DeliveryOrderStatusStep[]{
  if(Array.isArray(row.statusHistory)&&row.statusHistory.length>0){
    return row.statusHistory;
  }
  return [
    {
      status:row.status,
      updatedAt:row.updatedAt,
      updatedBy:row.updatedBy,
      ...(row.trackingNumber&&{trackingNumber:row.trackingNumber}),
    },
  ];
}

export function createDeliveryOrderRecord(order:OmsOrder,data:OmsOperations,input:{id:string;code:string;fulfilmentMethod:DeliveryOrderMethod;fulfilmentActor:'wms'|'property'|'digital';fulfilmentStoreKey?:string;warehouseOrLocation:string;items:Array<{lineItemId:string;sku:string;quantity:number}>},at=new Date().toISOString()):OmsOperations{
  ensureNew(data,order,input.id);check(order.orderState!=='Cancelled','Cancelled orders cannot create delivery orders.');
  check(/^DO-[A-Z0-9-]+$/.test(input.code)&&!(data.deliveryOrders||[]).some(d=>d.code===input.code),'Invalid or duplicate DO code.');
  check(Array.isArray(input.items)&&input.items.length>0,'Delivery order requires at least one item.');
  if(input.fulfilmentActor==='property')check(Boolean(input.fulfilmentStoreKey),'Property delivery order requires fulfilmentStoreKey.');
  const row:DeliveryOrderRecord={
    id:input.id,code:input.code,fulfilmentMethod:input.fulfilmentMethod,fulfilmentActor:input.fulfilmentActor,
    ...(input.fulfilmentStoreKey&&{fulfilmentStoreKey:text(input.fulfilmentStoreKey,'Property store key',120)}),
    warehouseOrLocation:text(input.warehouseOrLocation,'Fulfilment location',120),
    status:'Created',
    items:input.items.map(i=>({lineItemId:i.lineItemId,sku:text(i.sku,'SKU',120),quantity:quantity(i.quantity)})),
    updatedAt:at,updatedBy:'commercetools',orderVersionObserved:order.version!,
    statusHistory:[{status:'Created',updatedAt:at,updatedBy:'commercetools'}],
  };
  return validateOmsOperations({...data,deliveryOrders:[...(data.deliveryOrders||[]),row]},order.id);
}

export type OmsDeliveryOperatorActor={
  role:'property_admin'|'global_admin';
  storeKey?:string;
  allowedStoreKeys?:readonly string[];
  operatorId:string;
  operatorLabel?:string;
};

export type OmsOrderManageFenceInput={
  store?:{
    orders?:{
      canManageOrders?:{values?:string[]}|null;
    }|null;
  }|null;
}|null|undefined;

export function resolveOmsDeliveryOperatorActor(context:{
  operatorId?:string|null;
  operatorLabel?:string|null;
  isProjectAdmin?:boolean;
  dataFences?:OmsOrderManageFenceInput;
  roleOverride?:'global'|'hk-property'|'munich-property'|null;
}):OmsDeliveryOperatorActor|null{
  const cleanOperator=typeof context.operatorId==='string'?context.operatorId.trim():'';
  if(!cleanOperator)return null;
  const cleanLabel=typeof context.operatorLabel==='string'&&context.operatorLabel.trim()?context.operatorLabel.trim().slice(0,110):undefined;
  const extraLabel=cleanLabel?{operatorLabel:cleanLabel}:{};
  const fenceValues=context.dataFences?.store?.orders?.canManageOrders?.values;
  if(Array.isArray(fenceValues)){
    const stores=[...new Set(fenceValues.map(v=>String(v||'').trim()).filter(v=>v&&!v.toLowerCase().includes('b2b')))].sort();
    if(!stores.length)return null;
    const hasGlobalStore=stores.includes('rosewood-global')||stores.includes('rosewood-us');
    if(!context.isProjectAdmin&&!hasGlobalStore){
      return {
        role:'property_admin',
        allowedStoreKeys:stores,
        ...(stores.length===1&&{storeKey:stores[0]}),
        operatorId:cleanOperator,
        ...extraLabel,
      };
    }
    if(context.isProjectAdmin&&context.roleOverride==='hk-property'){
      return {role:'property_admin',allowedStoreKeys:['rosewood-hk'],storeKey:'rosewood-hk',operatorId:cleanOperator,...extraLabel};
    }
    if(context.isProjectAdmin&&context.roleOverride==='munich-property'){
      return {role:'property_admin',allowedStoreKeys:['rosewood-munich'],storeKey:'rosewood-munich',operatorId:cleanOperator,...extraLabel};
    }
    return {role:'global_admin',operatorId:cleanOperator,...extraLabel};
  }
  if(context.isProjectAdmin){
    if(context.roleOverride==='hk-property'){
      return {role:'property_admin',allowedStoreKeys:['rosewood-hk'],storeKey:'rosewood-hk',operatorId:cleanOperator,...extraLabel};
    }
    if(context.roleOverride==='munich-property'){
      return {role:'property_admin',allowedStoreKeys:['rosewood-munich'],storeKey:'rosewood-munich',operatorId:cleanOperator,...extraLabel};
    }
    return {role:'global_admin',operatorId:cleanOperator,...extraLabel};
  }
  // Fail-closed: non-project-admin without an explicit Store manage-orders data fence cannot assume another hotel's storeKey.
  return null;
}

export function canActorManagePropertyDeliveryOrder(
  actor:OmsDeliveryOperatorActor|null|undefined,
  row:Pick<DeliveryOrderRecord,'fulfilmentActor'|'fulfilmentStoreKey'>
):boolean{
  if(!actor||row.fulfilmentActor!=='property')return false;
  if(actor.role==='global_admin')return true;
  const allowed=actor.allowedStoreKeys??(actor.storeKey?[actor.storeKey]:[]);
  return typeof row.fulfilmentStoreKey==='string'&&row.fulfilmentStoreKey.length>0&&allowed.includes(row.fulfilmentStoreKey);
}

export function bulkUpdatePropertyDeliveryOrders(
  order:OmsOrder,
  data:OmsOperations,
  actor:OmsDeliveryOperatorActor,
  updates:Array<{code:string;status:DeliveryOrderStatus;trackingNumber?:string;note?:string}>,
  at=new Date().toISOString()
):OmsOperations{
  validateOmsOperations(data,order.id);
  check(order.orderState!=='Cancelled','Cancelled orders cannot update delivery orders.');
  check(actor&&['property_admin','global_admin'].includes(actor.role),'Authenticated delivery order operator role is required.');
  check(Array.isArray(updates)&&updates.length>0,'Select at least one delivery order to update.');
  const allowedStores=actor.role==='property_admin'
    ? [...new Set([...(actor.allowedStoreKeys||[]),...(actor.storeKey?[actor.storeKey]:[])].map(s=>s.trim()).filter(Boolean))]
    : [];
  if(actor.role==='property_admin'){
    check(allowedStores.length>0,'Property staff session has no authorized hotel Store assignment.');
  }
  const existing=new Map((data.deliveryOrders||[]).map(row=>[row.code,row]));
  const staged=new Map<string,DeliveryOrderRecord>();
  for(const patch of updates){
    const current=existing.get(patch.code);
    check(current,`Delivery order ${patch.code} does not exist on this order.`);
    check(current.fulfilmentActor==='property',`Delivery order ${patch.code} is fulfilled by ${current.fulfilmentActor.toUpperCase()} and cannot be updated manually by property staff.`);
    if(actor.role==='property_admin'){
      check(Boolean(current.fulfilmentStoreKey)&&allowedStores.includes(current.fulfilmentStoreKey!),`Property staff at ${allowedStores.join(', ')} can only update delivery orders fulfilled by their own hotel.`);
    }
    const sequence=APPENDIX_A_SEQUENCES[current.fulfilmentMethod];
    const fromIndex=sequence.indexOf(current.status),toIndex=sequence.indexOf(patch.status);
    check(toIndex!==-1&&toIndex>fromIndex,`Invalid Appendix A ${current.fulfilmentMethod} transition on ${patch.code}: ${current.status} -> ${patch.status}.`);
    const nextTracking=patch.trackingNumber?text(patch.trackingNumber,'Tracking number',100):current.trackingNumber;
    const cleanNote=typeof patch.note==='string'&&patch.note.trim()?text(patch.note,'Status note',240):undefined;
    if(current.fulfilmentMethod==='HomeDelivery'&&toIndex>=sequence.indexOf('Shipped')){
      check(Boolean(nextTracking),`Property Home Delivery ${patch.code} requires a carrier tracking number before marking ${patch.status}.`);
    }
    check(Date.parse(at)>=Date.parse(current.updatedAt),'Update timestamp precedes previous delivery order update.');
    const actorIdentity=text(actor.operatorLabel||actor.operatorId,'Operator ID',120);
    const updatedBy=`Property Admin (${actorIdentity})`;
    const priorHistory=effectiveDeliveryOrderHistory(current);
    const nextHistory:DeliveryOrderStatusStep[]=[
      ...priorHistory,
      {
        status:patch.status,
        updatedAt:at,
        updatedBy,
        ...(nextTracking&&{trackingNumber:nextTracking}),
        ...(cleanNote&&{note:cleanNote}),
      },
    ];
    staged.set(current.code,{
      ...current,
      status:patch.status,
      ...(nextTracking&&{trackingNumber:nextTracking}),
      updatedAt:at,
      updatedBy,
      orderVersionObserved:order.version!,
      statusHistory:nextHistory,
    });
  }
  const nextRows=(data.deliveryOrders||[]).map(row=>staged.get(row.code)||row);
  return validateOmsOperations({...data,deliveryOrders:nextRows},order.id);
}

export function advanceExternalDeliveryOrder(
  order:OmsOrder,
  data:OmsOperations,
  input:{code:string;sourceSystem:'WMS'|'Givex'|'Braze'|'commercetools';status:DeliveryOrderStatus;trackingNumber?:string;resend?:boolean;note?:string},
  at=new Date().toISOString()
):OmsOperations{
  validateOmsOperations(data,order.id);
  const current=(data.deliveryOrders||[]).find(row=>row.code===input.code);
  check(current,`Delivery order ${input.code} not found.`);
  const sequence=APPENDIX_A_SEQUENCES[current.fulfilmentMethod];
  const fromIndex=sequence.indexOf(current.status),toIndex=sequence.indexOf(input.status);
  if(input.resend){
    check(current.fulfilmentMethod==='DigitalDelivery'&&input.sourceSystem==='Braze','Only Braze digital delivery orders support email resend.');
  }else{
    check(toIndex!==-1&&toIndex>=fromIndex,`Invalid external status transition on ${input.code}.`);
  }
  const nextTracking=input.trackingNumber?text(input.trackingNumber,'Tracking number',100):current.trackingNumber;
  const nextResendCount=input.resend?(current.resendCount||0)+1:current.resendCount;
  const cleanNote=typeof input.note==='string'&&input.note.trim()?text(input.note,'Status note',240):undefined;
  const resolvedNote=input.resend
    ? `Digital delivery email resent (#${nextResendCount})${cleanNote?` · ${cleanNote}`:''}`
    : cleanNote;
  const priorHistory=effectiveDeliveryOrderHistory(current);
  const nextHistory:DeliveryOrderStatusStep[]=[
    ...priorHistory,
    {
      status:input.status,
      updatedAt:at,
      updatedBy:input.sourceSystem,
      ...(nextTracking&&{trackingNumber:nextTracking}),
      ...(resolvedNote&&{note:resolvedNote}),
    },
  ];
  const updated:DeliveryOrderRecord={
    ...current,status:input.status,...(nextTracking&&{trackingNumber:nextTracking}),
    ...(nextResendCount!==undefined&&{resendCount:nextResendCount}),
    updatedAt:at,updatedBy:input.sourceSystem,orderVersionObserved:order.version!,
    statusHistory:nextHistory,
  };
  return validateOmsOperations({...data,deliveryOrders:(data.deliveryOrders||[]).map(row=>row.code===input.code?updated:row)},order.id);
}

export const REGIONAL_WMS_LOCATIONS=['rw-warehouse-asia','rw-warehouse-eu','rw-warehouse-us'] as const;

function extractAttrStringKey(attrs:Array<{name:string;value?:unknown}>|undefined,name:string):string{
  const raw=attrs?.find(a=>a.name===name)?.value;
  if(typeof raw==='string')return raw.trim();
  if(raw&&typeof raw==='object'&&typeof (raw as {key?:unknown}).key==='string')return String((raw as {key:string}).key).trim();
  return '';
}

function extractAttrMethodKeys(attrs:Array<{name:string;value?:unknown}>|undefined):DeliveryOrderMethod[]{
  const raw=attrs?.find(a=>a.name==='eligibleFulfilmentMethods')?.value;
  if(!Array.isArray(raw))return [];
  const valid:DeliveryOrderMethod[]=[];
  for(const item of raw){
    const key=typeof item==='string'?item:item&&typeof item==='object'&&typeof (item as {key?:unknown}).key==='string'?(item as {key:string}).key:'';
    if((key==='HomeDelivery'||key==='ClickAndCollect'||key==='DigitalDelivery')&&!valid.includes(key))valid.push(key);
  }
  return valid;
}

function inferRegionalWarehouseForCountry(country?:string):string{
  const iso=String(country||'').trim().toUpperCase();
  if(['HK','MO','TW','CN','SG','JP','KR','TH','MY','AU','NZ'].includes(iso))return 'rw-warehouse-asia';
  if(['DE','GB','FR','IT','ES','CH','AT','NL','AE'].includes(iso))return 'rw-warehouse-eu';
  return 'rw-warehouse-us';
}

export function initializeDeliveryOrdersFromNativeOrder(
  order:OmsOrder,
  data:OmsOperations,
  actor:OmsDeliveryOperatorActor,
  at=new Date().toISOString(),
  idFactory:()=>string=()=>globalThis.crypto.randomUUID()
):OmsOperations{
  validateOmsOperations(data,order.id);
  check(order.orderState!=='Cancelled','Cancelled orders cannot initialize delivery orders.');
  check(!data.deliveryOrders||data.deliveryOrders.length===0,'Split Delivery Orders are already initialized on this order.');
  check(actor&&['property_admin','global_admin'].includes(actor.role),'Authenticated delivery order operator role is required.');
  const validLines=(order.lineItems||[]).filter((li):li is OrderLine&{id:string}=>Boolean(li&&typeof li.id==='string'&&uuid.test(li.id)));
  check(validLines.length>0,'This order has no standard line items to split into Delivery Orders.');

  const actorIdentity=text(actor.operatorLabel||actor.operatorId,'Operator ID',120);
  const roleTitle=actor.role==='property_admin'?'Property Admin':'Global Admin';
  const actorDisplay=`${roleTitle} (${actorIdentity})`;
  const orderStoreKey=order.store?.key||order.store?.obj?.key||'';
  const shippingCountry=order.shippingAddress?.country||order.country||'';
  const defaultRegionalWh=inferRegionalWarehouseForCountry(shippingCountry||(orderStoreKey==='rosewood-hk'?'HK':orderStoreKey==='rosewood-munich'?'DE':'US'));

  type SplitGroup={
    fulfilmentMethod:DeliveryOrderMethod;
    fulfilmentActor:'wms'|'property'|'digital';
    fulfilmentStoreKey?:string;
    warehouseOrLocation:string;
    initialStatus:DeliveryOrderStatus;
    items:Array<{lineItemId:string;sku:string;quantity:number}>;
  };
  const groups=new Map<string,SplitGroup>();

  for(const line of validLines){
    const rawSku=String(line.variant?.sku||'').trim();
    const sku=rawSku||`ITEM-${line.id.slice(0,8).toUpperCase()}`;
    const attrs=line.variant?.attributes as Array<{name:string;value?:unknown}>|undefined;
    const giftFormat=extractAttrStringKey(attrs,'giftCardFormat').toLowerCase();
    const origin=extractAttrStringKey(attrs,'productOrigin').toLowerCase();
    const methods=extractAttrMethodKeys(attrs);
    const sc=line.supplyChannel as {key?:string;obj?:{key?:string}}|undefined;
    const lineSupplyKey=String(sc?.obj?.key||sc?.key||'').trim();

    const isDigital=
      giftFormat==='digital'||
      (methods.length===1&&methods[0]==='DigitalDelivery')||
      (!giftFormat&&/EGIFT|SPA-002|VOUCHER/i.test(sku));
    const isPropertySku=/^PROP-(HK|MUC|LDN)-/i.test(sku);
    const isClickCollectOnly=methods.length===1&&methods[0]==='ClickAndCollect';
    const isPropertyChannel=lineSupplyKey.startsWith('rw-hotel-')||lineSupplyKey.startsWith('hotel-');

    let method:DeliveryOrderMethod='HomeDelivery';
    let fulfilmentActor:'wms'|'property'|'digital'='wms';
    let fulfilmentStoreKey:string|undefined;
    let warehouseOrLocation=defaultRegionalWh;
    let initialStatus:DeliveryOrderStatus='Created';

    if(isDigital){
      method='DigitalDelivery';
      fulfilmentActor='digital';
      warehouseOrLocation='givex-braze';
      initialStatus='Email Requested';
    }else if(isPropertySku||origin==='property'||isClickCollectOnly||isPropertyChannel){
      fulfilmentActor='property';
      const isMunich=/^PROP-MUC-/i.test(sku)||lineSupplyKey.includes('munich')||orderStoreKey==='rosewood-munich';
      fulfilmentStoreKey=isMunich?'rosewood-munich':'rosewood-hk';
      warehouseOrLocation=isPropertyChannel?lineSupplyKey:(isMunich?'rw-hotel-munich':'rw-hotel-hk');
      method=isClickCollectOnly?'ClickAndCollect':'HomeDelivery';
      initialStatus='Created';
    }else{
      fulfilmentActor='wms';
      method='HomeDelivery';
      warehouseOrLocation=(REGIONAL_WMS_LOCATIONS as readonly string[]).includes(lineSupplyKey)?lineSupplyKey:defaultRegionalWh;
      initialStatus='Created';
    }

    const groupKey=`${method}::${warehouseOrLocation}`;
    if(!groups.has(groupKey)){
      groups.set(groupKey,{
        fulfilmentMethod:method,
        fulfilmentActor,
        ...(fulfilmentStoreKey&&{fulfilmentStoreKey}),
        warehouseOrLocation,
        initialStatus,
        items:[],
      });
    }
    groups.get(groupKey)!.items.push({
      lineItemId:line.id,
      sku,
      quantity:quantity(line.quantity),
    });
  }

  const deliveryOrders:DeliveryOrderRecord[]=[...groups.values()].map((g,idx)=>{
    const code=`DO-${101+idx}`;
    const initNote='Initialized from native Merchant Center order';
    const history:DeliveryOrderStatusStep[]=
      g.fulfilmentMethod==='DigitalDelivery'&&g.initialStatus==='Email Requested'
        ? [
            {status:'Created',updatedAt:at,updatedBy:actorDisplay,note:initNote},
            {status:'Pending Issuance',updatedAt:at,updatedBy:'commercetools'},
            {status:'Issued',updatedAt:at,updatedBy:'Givex'},
            {status:'Email Requested',updatedAt:at,updatedBy:'commercetools'},
          ]
        : [{status:'Created',updatedAt:at,updatedBy:actorDisplay,note:initNote}];
    const newId=idFactory();
    check(uuid.test(newId),'Generated Delivery Order identifier is invalid.');
    return {
      id:newId,
      code,
      fulfilmentMethod:g.fulfilmentMethod,
      fulfilmentActor:g.fulfilmentActor,
      ...(g.fulfilmentStoreKey&&{fulfilmentStoreKey:g.fulfilmentStoreKey}),
      warehouseOrLocation:g.warehouseOrLocation,
      status:g.initialStatus,
      items:g.items,
      updatedAt:at,
      updatedBy:actorDisplay,
      orderVersionObserved:order.version!,
      statusHistory:history,
    };
  });

  return validateOmsOperations({...data,deliveryOrders},order.id);
}

export function reallocateRegionalWmsDeliveryOrder(
  order:OmsOrder,
  data:OmsOperations,
  actor:OmsDeliveryOperatorActor,
  input:{code:string;newWarehouse:string},
  at=new Date().toISOString()
):OmsOperations{
  validateOmsOperations(data,order.id);
  check(order.orderState!=='Cancelled','Cancelled orders cannot reallocate delivery orders.');
  check(actor&&actor.role==='global_admin','Only Global Admin can reallocate regional WMS delivery orders.');
  const current=(data.deliveryOrders||[]).find(row=>row.code===input.code);
  check(current,`Delivery order ${input.code} not found.`);
  check(current.fulfilmentActor==='wms',`Delivery order ${input.code} is not fulfilled by a Regional WMS warehouse.`);
  check(current.status==='Created'||current.status==='Acknowledged',`Delivery order ${input.code} can only be reallocated before warehouse preparation begins.`);
  check((REGIONAL_WMS_LOCATIONS as readonly string[]).includes(input.newWarehouse),`Unsupported regional WMS warehouse: ${input.newWarehouse}.`);
  check(input.newWarehouse!==current.warehouseOrLocation,`Delivery order ${input.code} is already assigned to ${input.newWarehouse}.`);
  check(Date.parse(at)>=Date.parse(current.updatedAt),'Reallocation timestamp precedes previous delivery order update.');
  const actorIdentity=text(actor.operatorLabel||actor.operatorId,'Operator ID',120);
  const updatedBy=`Global Admin (${actorIdentity})`;
  const priorHistory=effectiveDeliveryOrderHistory(current);
  const nextHistory:DeliveryOrderStatusStep[]=[
    ...priorHistory,
    {
      status:current.status,
      updatedAt:at,
      updatedBy,
      note:`Warehouse reallocated from ${current.warehouseOrLocation} to ${input.newWarehouse}`,
    },
  ];
  const updated:DeliveryOrderRecord={
    ...current,
    warehouseOrLocation:input.newWarehouse,
    reassignedFromWarehouse:current.reassignedFromWarehouse||current.warehouseOrLocation,
    updatedAt:at,
    updatedBy,
    orderVersionObserved:order.version!,
    statusHistory:nextHistory,
  };
  return validateOmsOperations({...data,deliveryOrders:(data.deliveryOrders||[]).map(row=>row.code===input.code?updated:row)},order.id);
}

export type NativeOrderSyncAction=
  | {action:'changeOrderState';orderState:'Open'|'Confirmed'|'Complete'|'Cancelled'}
  | {action:'changeShipmentState';shipmentState:'Pending'|'Partial'|'Shipped'};

export function deriveNativeOrderSyncActions(
  order:{orderState?:string;shipmentState?:string},
  deliveryOrders?:DeliveryOrderRecord[]
):NativeOrderSyncAction[]{
  if(!deliveryOrders?.length||order.orderState==='Cancelled')return [];
  const derived=deriveCustomerOrderStatus(deliveryOrders);
  const actions:NativeOrderSyncAction[]=[];
  if(derived==='Order Completed'){
    if(order.shipmentState!=='Shipped')actions.push({action:'changeShipmentState',shipmentState:'Shipped'});
    if(order.orderState!=='Complete')actions.push({action:'changeOrderState',orderState:'Complete'});
    return actions;
  }
  if(derived==='Partially Fulfilled'){
    if(order.shipmentState!=='Partial'&&order.shipmentState!=='Shipped'){
      actions.push({action:'changeShipmentState',shipmentState:'Partial'});
    }
    if(order.orderState==='Open'||!order.orderState){
      actions.push({action:'changeOrderState',orderState:'Confirmed'});
    }
    return actions;
  }
  const anyStarted=deliveryOrders.some(d=>d.status!=='Created'&&d.status!=='Email Requested');
  if(anyStarted){
    if(!order.shipmentState){
      actions.push({action:'changeShipmentState',shipmentState:'Pending'});
    }
    if(order.orderState==='Open'||!order.orderState){
      actions.push({action:'changeOrderState',orderState:'Confirmed'});
    }
  }
  return actions;
}
