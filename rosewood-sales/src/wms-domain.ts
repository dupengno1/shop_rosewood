import type {Inventory} from './api';
import {inventoryAdjustmentBlock} from './inventory-adjustment';

export const WMS_CONTAINER='rw-mc-wms-operations';
export type WmsMode='transfer'|'count';
export type StockSnapshot={id:string;sku:string;version:number;quantity:number;available:number;channelId?:string;channelLabel:string};
export type WmsHistory={at:string;action:string;quantity?:number;note:string};
export type WmsValue={
  schemaVersion:1;type:WmsMode;status:string;sku:string;reason:string;reference:string;createdAt:string;
  source:StockSnapshot;destination?:StockSnapshot;planned:number;dispatched:number;received:number;
  counted?:number;history:WmsHistory[];closedAt?:string;closureReason?:string;
};
export type WmsDocument={id:string;version:number;container:string;key:string;value:WmsValue};
export type QuantityAction={action:'addQuantity'|'removeQuantity'|'changeQuantity';quantity:number};
export type WmsEffect={inventory:Inventory;action:QuantityAction;after:number;next:WmsValue;label:string};

export function wmsText(value:string,label:string,maximum=500,required=false):string{
  if(typeof value!=='string'||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value))throw new Error(`${label} must not contain control characters or line breaks.`);
  const result=value.trim();
  if(required&&!result)throw new Error(`${label} is required.`);
  if(result.length>maximum)throw new Error(`${label} must not exceed ${maximum} characters.`);
  return result;
}
export function stockNumber(value:string|number,positive=false):number{
  if(typeof value==='string'&&!/^\d+$/.test(value.trim()))throw new Error('Quantity must be a non-negative whole number.');
  const number=typeof value==='string'?Number(value.trim()):value;
  if(!Number.isSafeInteger(number)||number<0||(positive&&number===0))throw new Error(positive?'Quantity must be a positive safe integer.':'Quantity must be a non-negative safe integer.');
  return number;
}
export function stockSnapshot(entry:Inventory):StockSnapshot{
  if(!/^[0-9a-f-]{36}$/i.test(entry.id)||!entry.sku?.trim()||!Number.isSafeInteger(entry.version)||entry.version<1)throw new Error('Inventory record identity or version is invalid; reload first.');
  if(!Number.isSafeInteger(entry.quantityOnStock)||!Number.isSafeInteger(entry.availableQuantity))throw new Error('Inventory quantities are invalid for warehouse operations.');
  return {id:entry.id,sku:entry.sku,version:entry.version,quantity:entry.quantityOnStock,available:entry.availableQuantity,
    ...(entry.supplyChannel?.id?{channelId:entry.supplyChannel.id}:{}),channelLabel:entry.supplyChannel?.obj?.key||entry.supplyChannel?.id||'No Supply Channel'};
}
function assertEditable(entry:Inventory){
  stockSnapshot(entry);
  const block=inventoryAdjustmentBlock(entry);if(block)throw new Error(block);
  if(entry.quantityOnStock<0)throw new Error('Source or destination stock is negative; reconcile anomalies before proceeding.');
}
function sameTarget(entry:Inventory,snapshot:StockSnapshot){
  assertEditable(entry);
  if(entry.id!==snapshot.id||entry.sku!==snapshot.sku||(entry.supplyChannel?.id||'')!==(snapshot.channelId||''))throw new Error('Inventory SKU or Supply Channel changed; reconcile the document first.');
}
function stamp(value:WmsValue,action:string,note:string,quantity?:number):WmsHistory[]{
  return [...value.history,{at:new Date().toISOString(),action,note,...(quantity!==undefined?{quantity}:{})}];
}
export function newTransfer(source:Inventory,destination:Inventory,quantity:string,reason:string,reference:string):WmsValue{
  assertEditable(source);assertEditable(destination);
  if(source.id===destination.id)throw new Error('Source and destination inventory entries must be different.');
  if(source.sku!==destination.sku)throw new Error('Transfers require matching SKUs.');
  if(!source.supplyChannel?.id||!destination.supplyChannel?.id||source.supplyChannel.id===destination.supplyChannel.id)throw new Error('Transfer endpoints must belong to distinct explicit Supply Channels.');
  const planned=stockNumber(quantity,true);
  if(planned>source.quantityOnStock||planned>source.availableQuantity)throw new Error('Insufficient available stock in source warehouse for this transfer.');
  return {schemaVersion:1,type:'transfer',status:'planned',sku:source.sku,reason:wmsText(reason,'Transfer reason',500,true),reference:wmsText(reference,'Reference number',120),createdAt:new Date().toISOString(),
    source:stockSnapshot(source),destination:stockSnapshot(destination),planned,dispatched:0,received:0,history:[]};
}
export function newCount(entry:Inventory,counted:string,reason:string,reference:string):WmsValue{
  assertEditable(entry);
  return {schemaVersion:1,type:'count',status:'counted',sku:entry.sku,reason:wmsText(reason,'Count reason',500,true),reference:wmsText(reference,'Reference number',120),createdAt:new Date().toISOString(),
    source:stockSnapshot(entry),planned:0,dispatched:0,received:0,counted:stockNumber(counted),history:[]};
}
export function reviewCount(value:WmsValue):WmsValue{
  if(value.type!=='count'||value.status!=='counted')throw new Error('Only a newly recorded count document can be reviewed.');
  stockNumber(value.counted!);
  return {...value,status:'reviewed',history:stamp(value,'review','Reviewed commercetools sellable inventory count; does not represent physical bin total.')};
}
export function dispatchTransfer(value:WmsValue,entry:Inventory):WmsEffect{
  if(value.type!=='transfer'||value.status!=='planned'||value.dispatched!==0)throw new Error('This transfer document cannot be dispatched again.');
  sameTarget(entry,value.source);
  const quantity=stockNumber(value.planned,true);
  if(quantity>entry.quantityOnStock||quantity>entry.availableQuantity)throw new Error('Insufficient available stock in source warehouse; revise plan or recheck stock.');
  const next={...value,status:'in_transit',dispatched:quantity,history:stamp(value,'dispatch','Dispatched from source warehouse; awaiting destination receipt.',quantity)};
  return {inventory:entry,action:{action:'removeQuantity',quantity},after:stockNumber(entry.quantityOnStock-quantity),next,label:'Confirm Dispatch & Deduct Source'};
}
export function receiveTransfer(value:WmsValue,entry:Inventory,input:string):WmsEffect{
  if(value.type!=='transfer'||value.status!=='in_transit'||!value.destination)throw new Error('Only an in-transit transfer can receive stock.');
  sameTarget(entry,value.destination);
  const quantity=stockNumber(input,true),remaining=stockNumber(value.dispatched)-stockNumber(value.received);
  if(quantity>remaining)throw new Error('Received quantity cannot exceed remaining in-transit balance.');
  const received=stockNumber(value.received+quantity),after=stockNumber(entry.quantityOnStock+quantity);
  const next={...value,received,status:received===value.dispatched?'received':'in_transit',history:stamp(value,'receive','Incremented destination stock by actual receipt; remaining units stay in transit.',quantity)};
  return {inventory:entry,action:{action:'addQuantity',quantity},after,next,label:'Confirm Receipt & Increment Destination'};
}
export function applyCount(value:WmsValue,entry:Inventory):WmsEffect{
  if(value.type!=='count'||value.status!=='reviewed')throw new Error('Count document must be reviewed before posting variance.');
  sameTarget(entry,value.source);
  if(entry.version!==value.source.version||entry.quantityOnStock!==value.source.quantity)throw new Error('Inventory changed after count snapshot; overwrite blocked. Reload stock and record a new count.');
  const after=stockNumber(value.counted!);
  if(after===entry.quantityOnStock)throw new Error('Counted quantity has no variance; stock adjustment is unnecessary.');
  return {inventory:entry,action:{action:'changeQuantity',quantity:after},after,next:{...value,status:'applied',history:stamp(value,'apply','Applied commercetools sellable inventory count variance against snapshot version.',after-entry.quantityOnStock)},label:'Confirm Count Variance & Post'};
}
function assertNoInventoryEffects(value:WmsValue){
  const workflow=value as WmsValue&{pending?:unknown;inventorySteps?:unknown};
  if(workflow.pending!==undefined)throw new Error('Document has an unconfirmed inventory step and cannot be cancelled or closed; resume the step first.');
  if(workflow.inventorySteps!==undefined&&(!Array.isArray(workflow.inventorySteps)||workflow.inventorySteps.length>0))throw new Error('Document already executed inventory steps or has invalid history; cancellation or no-variance closure is blocked.');
  if(stockNumber(value.dispatched)!==0||stockNumber(value.received)!==0)throw new Error('Dispatched or received transfers cannot be cancelled or closed as unchanged.');
}
export function cancelWmsDocument(value:WmsValue,reason:string):WmsValue{
  assertNoInventoryEffects(value);
  if(!((value.type==='transfer'&&value.status==='planned')||(value.type==='count'&&['counted','reviewed'].includes(value.status))))throw new Error('Only undispatched transfers or unposted counts can be cancelled.');
  const closureReason=wmsText(reason,'Cancellation reason',500,true);
  return {...value,status:'cancelled',closedAt:new Date().toISOString(),closureReason,history:stamp(value,'cancel',`Cancelled document without stock mutation. Reason: ${closureReason}`)};
}
export function closeUnchangedCount(value:WmsValue,entry:Inventory):WmsValue{
  assertNoInventoryEffects(value);
  if(value.type!=='count'||value.status!=='reviewed')throw new Error('Count value must be reviewed before closing without variance.');
  sameTarget(entry,value.source);
  if(entry.version!==value.source.version||entry.quantityOnStock!==value.source.quantity)throw new Error('Inventory changed after count snapshot; cannot close against stale snapshot. Cancel and recount.');
  if(stockNumber(value.counted!)!==entry.quantityOnStock)throw new Error('Count has a non-zero variance and cannot be closed as unchanged.');
  const closureReason='Live inventory matches snapshot version, quantity, and counted value; closed without stock mutation.';
  return {...value,status:'closed_no_change',closedAt:new Date().toISOString(),closureReason,history:stamp(value,'close_no_change',closureReason,0)};
}
export function validWmsValue(value:unknown,mode:WmsMode):value is WmsValue{
  if(!value||typeof value!=='object')return false;
  const v=value as WmsValue;
  return v.schemaVersion===1&&v.type===mode&&typeof v.status==='string'&&typeof v.sku==='string'&&!!v.source&&typeof v.source.id==='string'&&Array.isArray(v.history);
}
export const WMS_STATUS:Record<string,string>={
  planned:'Planned',
  in_transit:'In Transit',
  received:'Received',
  counted:'Pending Review',
  reviewed:'Reviewed — Ready to Post',
  applied:'Posted',
  closed_no_change:'Closed (No Variance)',
  cancelled:'Cancelled',
};
export const WMS_MODE_STATUSES:Record<WmsMode,readonly string[]>={
  transfer:['planned','in_transit','received','cancelled'],
  count:['counted','reviewed','applied','closed_no_change','cancelled'],
};
