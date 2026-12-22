import type {EmbeddedPrice,PriceReference,Product} from './api';

export function priceReferenceLabel(ref:PriceReference|undefined,fallback:string){
 const name=ref?.obj?.name;
 return (typeof name==='string'?name:name?.en||Object.values(name||{}).find(Boolean))||ref?.obj?.key||ref?.id||fallback;
}
export function priceAmount(price:EmbeddedPrice):string{
 const {centAmount,currencyCode,fractionDigits}=price.value||{};
 if(price.value?.type==='highPrecision'||!Number.isSafeInteger(centAmount)||!currencyCode||!Number.isInteger(fractionDigits))return 'Not available';
 const value=BigInt(centAmount!),digits=fractionDigits!;
 if(digits<0||digits>6)return 'Not available';
 const absolute=(value<0n?-value:value).toString().padStart(digits+1,'0');
 return (value<0n?'-':'')+(digits?absolute.slice(0,-digits)+'.'+absolute.slice(-digits):absolute);
}
export function priceEditIssue(price:EmbeddedPrice):string|undefined{
 if(!price.id||price.value?.type!=='centPrecision'||priceAmount(price)==='Not available'||Number(price.value.centAmount)<0)return 'Use native pricing for incomplete or high-precision prices.';
 if(Object.keys(price).some(key=>!['id','key','value','country','channel','customerGroup','validFrom','validUntil'].includes(key)))return 'Use native pricing for discounts, tiers, custom fields or additional price dimensions.';
 if(price.country!==undefined&&!/^[A-Z]{2}$/.test(price.country)||!price.value?.currencyCode||!/^[A-Z]{3}$/.test(price.value.currencyCode))return 'This price scope is incomplete.';
 for(const ref of [price.channel,price.customerGroup])if(ref&&!ref.id)return 'This price reference is incomplete.';
 return undefined;
}
export function productPriceRows(product:Product){
 return [product.masterData.staged.masterVariant,...product.masterData.staged.variants].flatMap(variant=>
  (variant.prices||[]).map((price,index)=>({id:`${variant.id}:${price.id||index}`,variantId:variant.id,sku:variant.sku||`Variant ${variant.id}`,price,
   amount:priceAmount(price),currency:price.value?.currencyCode||'Unknown',country:price.country||'All countries',
   channel:priceReferenceLabel(price.channel,'All channels'),group:priceReferenceLabel(price.customerGroup,'All customer groups'),
   validity:[price.validFrom||'No start',price.validUntil||'No end'].join(' → '),issue:priceEditIssue(price)})));
}
export function planPriceChange(product:Product,variantId:number,priceId:string,amount:string){
 if(product.priceMode&&product.priceMode!=='Embedded')throw Error('Use native Standalone Prices for this product.');
 if(!Number.isSafeInteger(product.version)||product.version<1)throw Error('Refresh this product before changing its price.');
 const candidates=productPriceRows(product).filter(row=>row.variantId===variantId&&row.price.id===priceId);
 if(candidates.length!==1)throw Error('This price has changed. Refresh and review again.');
 const row=candidates[0],issue=priceEditIssue(row.price);
 if(issue)throw Error(issue);
 const digits=row.price.value!.fractionDigits!;
 const pattern=digits?new RegExp(`^(0|[1-9][0-9]*)(?:\\.[0-9]{1,${digits}})?$`):/^(0|[1-9][0-9]*)$/;
 if(typeof amount!=='string'||amount.length>30||!pattern.test(amount))throw Error(`Enter a non-negative amount with at most ${digits} decimal places.`);
 const [whole,fraction='']=amount.split('.'),minor=BigInt(whole)*10n**BigInt(digits)+BigInt(fraction.padEnd(digits,'0')||'0');
 if(minor>BigInt(Number.MAX_SAFE_INTEGER))throw Error('This price is too large.');
 if(Number(minor)===row.price.value!.centAmount)throw Error('Enter a different price.');
 const {key,country,channel,customerGroup,validFrom,validUntil}=row.price;
 const price={value:{type:'centPrecision',currencyCode:row.currency,centAmount:Number(minor)},
  ...(key!==undefined&&{key}),...(country!==undefined&&{country}),
  ...(channel&&{channel:{typeId:'channel',id:channel.id}}),...(customerGroup&&{customerGroup:{typeId:'customer-group',id:customerGroup.id}}),
  ...(validFrom!==undefined&&{validFrom}),...(validUntil!==undefined&&{validUntil})};
 return {productId:product.id,version:product.version,row,newAmount:priceAmount({...row.price,value:{...row.price.value,centAmount:Number(minor)}}),
  payload:{version:product.version,actions:[{action:'changePrice',priceId,price,staged:true}]}};
}

export const B2B_PROPERTY_PRICE_TABLES = [
 {storeKey:'rosewood-hk',customerGroupKey:'b2b-property-hk',label:'Rosewood Hong Kong (b2b-property-hk)',defaultCountry:'HK'},
 {storeKey:'rosewood-munich',customerGroupKey:'b2b-property-munich',label:'Rosewood Munich (b2b-property-munich)',defaultCountry:'DE'},
] as const;

const CURRENCY_DIGITS:Record<string,number>={JPY:0,KRW:0,VND:0,BHD:3,JOD:3,KWD:3,OMR:3,TND:3};

export type B2bPriceUpsertInput={
 variantId:number;
 priceId?:string;
 channelId:string;
 customerGroupId:string;
 customerGroupLabel?:string;
 currencyCode:string;
 country?:string;
 amount:string;
 validFrom:string;
 validUntil:string;
};

function normalizeIsoInstant(raw:string,label:string):{iso:string;ms:number}{
 const trimmed=typeof raw==='string'?raw.trim():'';
 if(!trimmed)throw Error(`${label} is required for B2B property replenishment prices.`);
 const candidate=/^\d{4}-\d{2}-\d{2}$/.test(trimmed)
  ? (label.includes('Until')?`${trimmed}T23:59:59.000Z`:`${trimmed}T00:00:00.000Z`)
  : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)?`${trimmed}:00.000Z`:trimmed;
 const ms=Date.parse(candidate);
 if(Number.isNaN(ms))throw Error(`Enter a valid ISO date or timestamp for ${label}.`);
 return {iso:new Date(ms).toISOString(),ms};
}

export function planB2bPriceUpsert(product:Product,input:B2bPriceUpsertInput){
 if(product.priceMode&&product.priceMode!=='Embedded')throw Error('Use native Standalone Prices for this product.');
 if(!Number.isSafeInteger(product.version)||product.version<1)throw Error('Refresh this product before changing B2B prices.');
 const variants=[product.masterData.staged.masterVariant,...product.masterData.staged.variants];
 const variant=variants.find(v=>v.id===input.variantId);
 if(!variant)throw Error('Selected SKU variant was not found in staged product data.');
 if(!input.channelId?.trim())throw Error('B2B distribution channel (rw-dist-b2b) is required.');
 if(!input.customerGroupId?.trim())throw Error('Select a target hotel B2B Customer Group.');
 const currencyCode=String(input.currencyCode||'').trim().toUpperCase();
 if(!/^[A-Z]{3}$/.test(currencyCode))throw Error('Enter a valid 3-letter ISO currency code.');
 const country=input.country?.trim()?input.country.trim().toUpperCase():undefined;
 if(country!==undefined&&!/^[A-Z]{2}$/.test(country))throw Error('Enter a valid 2-letter ISO country code or leave blank.');
 const existingPrice=input.priceId?(variant.prices||[]).find(p=>p.id===input.priceId):undefined;
 if(input.priceId&&!existingPrice)throw Error('The selected B2B price row changed. Refresh and review again.');
 if(existingPrice){
  const issue=priceEditIssue(existingPrice);
  if(issue)throw Error(issue);
 }
 const digits=existingPrice?.value?.fractionDigits??CURRENCY_DIGITS[currencyCode]??2;
 const pattern=digits?new RegExp(`^(0|[1-9][0-9]*)(?:\\.[0-9]{1,${digits}})?$`):/^(0|[1-9][0-9]*)$/;
 if(typeof input.amount!=='string'||input.amount.length>30||!pattern.test(input.amount.trim())){
  throw Error(`Enter a non-negative amount with at most ${digits} decimal places.`);
 }
 const [whole,fraction='']=input.amount.trim().split('.');
 const minor=BigInt(whole)*10n**BigInt(digits)+BigInt(fraction.padEnd(digits,'0')||'0');
 if(minor>BigInt(Number.MAX_SAFE_INTEGER))throw Error('This price is too large.');
 const start=normalizeIsoInstant(input.validFrom,'Valid From');
 const end=normalizeIsoInstant(input.validUntil,'Valid Until');
 if(start.ms>=end.ms)throw Error('Valid From must precede Valid Until.');

 for(const other of variant.prices||[]){
  if(existingPrice&&other.id===existingPrice.id)continue;
  if(other.channel?.id!==input.channelId||other.customerGroup?.id!==input.customerGroupId)continue;
  if(other.value?.currencyCode!==currencyCode||(other.country||undefined)!==country)continue;
  const otherStart=other.validFrom?Date.parse(other.validFrom):-Infinity;
  const otherEnd=other.validUntil?Date.parse(other.validUntil):Infinity;
  if(!(end.ms<otherStart||start.ms>otherEnd)){
   throw Error(`Effective dates overlap an existing B2B price window (${other.validFrom||'open'} → ${other.validUntil||'open'}) for this property.`);
  }
 }

 if(existingPrice&&existingPrice.value?.centAmount===Number(minor)&&
    existingPrice.value?.currencyCode===currencyCode&&(existingPrice.country||undefined)===country&&
    existingPrice.channel?.id===input.channelId&&existingPrice.customerGroup?.id===input.customerGroupId&&
    existingPrice.validFrom===start.iso&&existingPrice.validUntil===end.iso){
  throw Error('Enter a different B2B amount or effective date window.');
 }

 const pricePayload={
  ...(existingPrice?.key!==undefined&&{key:existingPrice.key}),
  value:{type:'centPrecision',currencyCode,centAmount:Number(minor)},
  ...(country!==undefined&&{country}),
  channel:{typeId:'channel',id:input.channelId},
  customerGroup:{typeId:'customer-group',id:input.customerGroupId},
  validFrom:start.iso,
  validUntil:end.iso,
 };
 const formatted=priceAmount({value:{type:'centPrecision',currencyCode,fractionDigits:digits,centAmount:Number(minor)}});
 const action=existingPrice
  ? {action:'changePrice' as const,priceId:existingPrice.id!,price:pricePayload,staged:true}
  : {action:'addPrice' as const,variantId:variant.id,price:pricePayload,staged:true};
 return {
  productId:product.id,
  version:product.version,
  variantId:variant.id,
  sku:variant.sku||`Variant ${variant.id}`,
  operation:existingPrice?'update':'add',
  priceId:existingPrice?.id,
  currencyCode,
  country:country||'All countries',
  customerGroupId:input.customerGroupId,
  customerGroupLabel:input.customerGroupLabel||input.customerGroupId,
  validFrom:start.iso,
  validUntil:end.iso,
  newAmount:formatted,
  centAmount:Number(minor),
  payload:{version:product.version,actions:[action]},
 };
}
