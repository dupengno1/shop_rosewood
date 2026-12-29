const containers=new Set(['rw-mc-wms-operations','rw-mc-oms-operations','rw-mc-pim-reports','rw-mc-inventory-audit-log']);
const quotaContainer='rw-perishable-quota-ledger';
const quotaKeyPattern=/^[A-Za-z0-9_-]{3,160}$/;
const hotelSelectionWritePath=/^product-selections\/key=(rosewood-(hk|munich|london)-(curated|local)|rosewood-global-catalog)$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validAssistedOrderCartDraft(payload:unknown):boolean {
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
  const body=payload as Record<string,unknown>;
  if(typeof body.currency!=='string'||!/^[A-Z]{3}$/.test(body.currency))return false;
  if(typeof body.country!=='string'||!/^[A-Z]{2}$/.test(body.country))return false;
  if(!Array.isArray(body.lineItems)||body.lineItems.length<1||body.lineItems.length>50)return false;
  if(!body.shippingAddress||typeof body.shippingAddress!=='object'||Array.isArray(body.shippingAddress))return false;
  const allowedKeys=new Set(['currency','country','customerEmail','store','taxMode','inventoryMode','shippingAddress','billingAddress','lineItems','deleteDaysAfterLastModification','locale']);
  if(Object.keys(body).some(k=>!allowedKeys.has(k)))return false;
  return body.lineItems.every(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))return false;
    const line=item as Record<string,unknown>;
    const lineKeys=Object.keys(line);
    if(lineKeys.some(k=>!['sku','quantity','distributionChannel','supplyChannel'].includes(k)))return false;
    return typeof line.sku==='string'&&line.sku.trim().length>0&&Number.isSafeInteger(line.quantity)&&Number(line.quantity)>0;
  });
}

function validHotelSelectionMutation(payload:unknown):boolean {
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
  const body=payload as Record<string,unknown>;
  if(!Number.isSafeInteger(body.version)||Number(body.version)<1||!Array.isArray(body.actions)||!body.actions.length||body.actions.length>10)return false;
  return body.actions.every(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))return false;
    const action=item as Record<string,unknown>;
    return (action.action==='addProduct'||action.action==='removeProduct')&&Boolean(action.product&&typeof action.product==='object');
  });
}

function validProductTailoringPayload(payload:unknown,isCreate:boolean):boolean {
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return false;
  const body=payload as Record<string,unknown>;
  if(isCreate){
    const allowed=new Set(['key','product','name','description','slug','publish']);
    if(Object.keys(body).some(k=>!allowed.has(k)))return false;
    const prod=body.product as {typeId?:unknown;id?:unknown;key?:unknown}|undefined;
    if(!prod||typeof prod!=='object'||prod.typeId!=='product')return false;
    return (typeof prod.id==='string'&&uuid.test(prod.id))||(typeof prod.key==='string'&&/^[A-Za-z0-9_-]{2,256}$/.test(prod.key));
  }
  if(!Number.isSafeInteger(body.version)||Number(body.version)<1||!Array.isArray(body.actions)||!body.actions.length||body.actions.length>20)return false;
  const allowedActions=new Set(['setName','setDescription','setSlug','publish','unpublish']);
  return body.actions.every(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))return false;
    const action=(item as Record<string,unknown>).action;
    return typeof action==='string'&&allowedActions.has(action);
  });
}

// Only application-owned document containers may use the generic JSON store.
// The Merchant Center gateway remains responsible for server-side authorization.
export function validateCommerceRequest(path:string,payload?:unknown):void {
  if(typeof path!=='string'||/[\\#\u0000-\u001f]/.test(path)||path.startsWith('/')||path.includes('://'))throw new Error('Unsupported commerce request.');
  const pathname=path.split('?')[0];
  let decoded:string;
  try{decoded=decodeURIComponent(pathname);}catch{throw new Error('Invalid commerce path.');}
  if(decoded.split('/').some(part=>part==='.'||part==='..')||decoded.includes('\\'))throw new Error('Invalid commerce path.');
  if(/^(products|orders|inventory)(\/|$)/.test(pathname))return;
  if(/^product-tailoring$/.test(pathname)&&payload===undefined)return;
  if(/^product-tailoring\/[0-9a-f-]{36}$/i.test(pathname)&&(payload===undefined||validProductTailoringPayload(payload,false)))return;
  if(/^in-store\/key=rosewood-[a-z0-9_-]{1,64}\/product-tailoring$/.test(pathname)&&(payload===undefined||validProductTailoringPayload(payload,true)))return;
  if(/^in-store\/key=rosewood-[a-z0-9_-]{1,64}\/products\/([0-9a-f-]{36}|key=[A-Za-z0-9_-]{2,256})\/product-tailoring$/i.test(pathname)&&(payload===undefined||validProductTailoringPayload(payload,false)))return;
  if(/^in-store\/key=[A-Za-z0-9_-]{1,256}\/orders(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^stores(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^channels(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^customer-groups(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^product-types(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^categories(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^tax-categories(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^product-discounts(\/|$)/.test(pathname)&&payload===undefined)return;
  if(/^product-selections(\/|$)/.test(pathname)&&payload===undefined)return;
  if(hotelSelectionWritePath.test(pathname)&&validHotelSelectionMutation(payload))return;
  if(pathname==='carts'&&validAssistedOrderCartDraft(payload))return;
  if(payload===undefined&&pathname.startsWith('carts/')){
    const parts=pathname.split('/'),query=new URLSearchParams(path.slice(pathname.length+1));
    // Only the source Cart of an opened order is read by the caller. No Cart
    // listing, arbitrary expansion, mutation or customer lookup is exposed.
    if(parts.length===2&&uuid.test(parts[1])&&[...query].length===1&&query.get('expand')==='lineItems[*].reservation.inventoryEntry.supplyChannel')return;
  }
  if(pathname==='custom-objects'&&payload&&typeof payload==='object'){
    const body=payload as Record<string,unknown>;
    if(typeof body.container==='string'&&containers.has(body.container)&&typeof body.key==='string'&&uuid.test(body.key)&&Number.isSafeInteger(body.version)&&Number(body.version)>=0&&body.value!==undefined)return;
    if(body.container===quotaContainer&&typeof body.key==='string'&&quotaKeyPattern.test(body.key)&&(body.version===undefined||Number.isSafeInteger(body.version)&&Number(body.version)>=0)&&body.value!==undefined)return;
  }
  const parts=pathname.split('/');
  if(payload===undefined&&parts[0]==='custom-objects'&&containers.has(parts[1])&&(parts.length===2||parts.length===3&&uuid.test(parts[2])))return;
  if(payload===undefined&&parts[0]==='custom-objects'&&parts[1]===quotaContainer&&(parts.length===2||parts.length===3&&quotaKeyPattern.test(parts[2])))return;
  throw new Error('Unsupported commerce resource or operation.');
}
