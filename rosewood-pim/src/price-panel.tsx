import React,{useEffect,useRef,useState} from 'react';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi,type Product} from './api';
import {errorMessage} from './domain';
import {CodeBadge,Notice,Section,NativeLink,StatusPill} from './shared';
import {B2B_PROPERTY_PRICE_TABLES,planB2bPriceUpsert,planPriceChange,productPriceRows} from './price-management';

type CustomerGroupRow={id:string;key?:string;name?:string};
type ChannelRow={id:string;key?:string;roles?:string[]};

export default function PricePanel({product,canManage,canManageB2b=false,nativeUrl,disabled=false,onChanged,onBusyChange}:{product:Product;canManage:boolean;canManageB2b?:boolean;nativeUrl:string;disabled?:boolean;onChanged:(product:Product)=>void;onBusyChange:(busy:boolean)=>void}){
 const api=useCommerceApi(),[currency,setCurrency]=useState('all'),[selected,setSelected]=useState(''),[amount,setAmount]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[preview,setPreview]=useState<ReturnType<typeof planPriceChange>>(),[busy,setBusy]=useState(false),[needsReload,setNeedsReload]=useState(false),saving=useRef(false);
 const [b2bOpen,setB2bOpen]=useState(false),[b2bChannelId,setB2bChannelId]=useState(''),[b2bGroups,setB2bGroups]=useState<Array<{value:string;label:string;country:string}>>([]);
 const [b2bVariantId,setB2bVariantId]=useState(''),[b2bPriceId,setB2bPriceId]=useState(''),[b2bGroupId,setB2bGroupId]=useState(''),[b2bCurrency,setB2bCurrency]=useState('USD'),[b2bCountry,setB2bCountry]=useState('HK'),[b2bAmount,setB2bAmount]=useState(''),[b2bValidFrom,setB2bValidFrom]=useState('2026-01-01'),[b2bValidUntil,setB2bValidUntil]=useState('2026-12-31'),[b2bPreview,setB2bPreview]=useState<ReturnType<typeof planB2bPriceUpsert>>();
 useEffect(()=>{setSelected('');setAmount('');setPreview(undefined);setB2bPreview(undefined);setNeedsReload(false);},[product.id,product.version]);
 const rows=productPriceRows(product),chosen=rows.find(row=>row.id===selected),standalone=product.priceMode==='Standalone';
 const stagedVariants=[product.masterData.staged.masterVariant,...product.masterData.staged.variants];
 async function openB2bEditor(){
  setB2bOpen(true);setError('');setMessage('');
  if(!b2bVariantId&&stagedVariants[0])setB2bVariantId(String(stagedVariants[0].id));
  setBusy(true);onBusyChange(true);
  try{
   const discoveredGroups=new Map<string,{value:string;label:string;country:string}>();
   for(const v of stagedVariants)for(const p of v.prices||[]){
    if(p.channel?.obj?.key==='rw-dist-b2b'&&p.channel.id)setB2bChannelId(p.channel.id);
    if(p.customerGroup?.id){
     const preset=B2B_PROPERTY_PRICE_TABLES.find(t=>t.customerGroupKey===p.customerGroup?.obj?.key);
     discoveredGroups.set(p.customerGroup.id,{value:p.customerGroup.id,label:preset?.label||p.customerGroup.obj?.name?.toString()||p.customerGroup.obj?.key||p.customerGroup.id,country:preset?.defaultCountry||p.country||'HK'});
    }
   }
   try{
    const chPage=await api<{results:ChannelRow[]}>('channels?limit=100');
    const b2bCh=(chPage.results||[]).find(c=>c.key==='rw-dist-b2b');
    if(b2bCh?.id)setB2bChannelId(b2bCh.id);
   }catch{/* Retain channel ID discovered on existing product prices if channel list is restricted */}
   try{
    const cgPage=await api<{results:CustomerGroupRow[]}>('customer-groups?limit=100');
    for(const cg of cgPage.results||[]){
     const preset=B2B_PROPERTY_PRICE_TABLES.find(t=>t.customerGroupKey===cg.key);
     if(preset||cg.key?.startsWith('b2b-property-')){
      discoveredGroups.set(cg.id,{value:cg.id,label:preset?.label||`${cg.name||cg.key} (${cg.key})`,country:preset?.defaultCountry||'HK'});
     }
    }
   }catch{/* Customer group read scope is optional; fallback to observed B2B groups on product prices */}
   const list=[...discoveredGroups.values()];
   setB2bGroups(list);
   if(list.length&&!b2bGroupId){setB2bGroupId(list[0].value);setB2bCountry(list[0].country);}
  }finally{setBusy(false);onBusyChange(false);}
 }
 function reviewB2b(){
  setError('');setMessage('');
  try{
   if(!canManageB2b||disabled||needsReload)return;
   const groupLabel=b2bGroups.find(g=>g.value===b2bGroupId)?.label||b2bGroupId;
   setB2bPreview(planB2bPriceUpsert(product,{
    variantId:Number(b2bVariantId||stagedVariants[0]?.id||1),
    ...(b2bPriceId?{priceId:b2bPriceId}:{}),
    channelId:b2bChannelId,
    customerGroupId:b2bGroupId,
    customerGroupLabel:groupLabel,
    currencyCode:b2bCurrency,
    country:b2bCountry,
    amount:b2bAmount,
    validFrom:b2bValidFrom,
    validUntil:b2bValidUntil,
   }));
  }catch(e){setError(errorMessage(e));}
 }
 async function saveB2b(){
  if(!canManageB2b||disabled||saving.current||needsReload||!b2bPreview)return;
  saving.current=true;setBusy(true);onBusyChange(true);setError('');setMessage('');
  try{
   const fresh=await api<Product>(`products/${product.id}`);
   if(fresh.version!==b2bPreview.version||fresh.id!==b2bPreview.productId)throw Error('This product changed after your review. Refresh and review again.');
   const verified=planB2bPriceUpsert(fresh,{
    variantId:b2bPreview.variantId,
    ...(b2bPreview.priceId?{priceId:b2bPreview.priceId}:{}),
    channelId:b2bChannelId,
    customerGroupId:b2bPreview.customerGroupId,
    customerGroupLabel:b2bPreview.customerGroupLabel,
    currencyCode:b2bPreview.currencyCode,
    country:b2bCountry,
    amount:b2bAmount,
    validFrom:b2bPreview.validFrom,
    validUntil:b2bPreview.validUntil,
   });
   if(JSON.stringify(verified.payload)!==JSON.stringify(b2bPreview.payload))throw Error('B2B price data changed after your review. Refresh and review again.');
   const result=await api<Product>(`products/${product.id}`,verified.payload);
   if(result.id!==product.id||result.version<=b2bPreview.version)throw Error('The B2B price response could not be verified. Refresh to check the result.');
   onChanged(result);setB2bPreview(undefined);setB2bPriceId('');setMessage(`B2B property replenishment price (${b2bPreview.newAmount} ${b2bPreview.currencyCode}, ${b2bPreview.validFrom.slice(0,10)} → ${b2bPreview.validUntil.slice(0,10)}) saved to staged product data.`);
  }catch(e){setError(errorMessage(e));setNeedsReload(true);setB2bPreview(undefined);}
  finally{saving.current=false;setBusy(false);onBusyChange(false);}
 }
 async function reload(){setBusy(true);onBusyChange(true);setError('');try{const fresh=await api<Product>(`products/${product.id}`);onChanged(fresh);setNeedsReload(false);setPreview(undefined);setMessage('Price data refreshed. Review the current staged amount before another change.');}catch(e){setError(errorMessage(e));}finally{setBusy(false);onBusyChange(false);}}
 function review(){setError('');setMessage('');try{if(!canManage||disabled||needsReload||!chosen?.price.id)return;setPreview(planPriceChange(product,chosen.variantId,chosen.price.id,amount));}catch(e){setError(errorMessage(e));}}
 async function save(){
  if(!canManage||disabled||saving.current||needsReload||!preview)return;
  saving.current=true;setBusy(true);onBusyChange(true);setError('');setMessage('');
  try{
   const fresh=await api<Product>(`products/${product.id}`);
   if(fresh.version!==preview.version||fresh.id!==preview.productId)throw Error('This product changed after your review. Refresh and review again.');
   const verified=planPriceChange(fresh,preview.row.variantId,preview.row.price.id!,amount);
   if(JSON.stringify(verified.payload)!==JSON.stringify(preview.payload))throw Error('This price changed after your review. Refresh and review again.');
   const result=await api<Product>(`products/${product.id}`,verified.payload);
   if(result.id!==product.id||result.version<=preview.version)throw Error('The save response could not be verified. Refresh to check the result.');
   const saved=productPriceRows(result).find(row=>row.variantId===preview.row.variantId&&row.price.id===preview.row.price.id);
   if(saved?.amount!==preview.newAmount||saved.currency!==preview.row.currency)throw Error('The saved amount could not be verified. Refresh to check the result.');
   onChanged(result);setPreview(undefined);setSelected('');setMessage('Price saved to staged product data. Review all product changes before publishing.');
  }catch(e){setError(errorMessage(e));setNeedsReload(true);setPreview(undefined);}
  finally{saving.current=false;setBusy(false);onBusyChange(false);}
 }
 return <Section title="Price Management" subtitle="Embedded B2C retail prices and dated B2B property replenishment price schedules" badge={<StatusPill label={canManage?'Editable':'Read-Only'} tone={canManage?'success':'neutral'}/>} actions={<NativeLink label={standalone?'Open native Standalone Prices':'Open native product pricing'} url={nativeUrl}/>}>
  <Text.Body>Prices belong to the shared Project product. Review currency, country, distribution channel, customer group and validity before changing an amount.</Text.Body>
  <Notice error={error} message={message}/>
  {standalone?<ContentNotification type="info">This product uses Standalone Prices. Review and manage its SKU prices in the native price area; embedded prices below are not the selling price source.</ContentNotification>:<Text.Detail>Editing here saves staged prices only. Adding or removing scopes, tiered, discounted, custom and high-precision prices uses native pricing.</Text.Detail>}
  {!canManage&&<Text.Detail>Read-only access. The separate Price Editing permission is required to save a price.</Text.Detail>}
  <Spacings.Inline><SelectField title="Currency" name="price-currency" value={currency} options={[{value:'all',label:'All currencies'},...[...new Set(rows.map(row=>row.currency))].map(value=>({value,label:value}))]} onChange={event=>setCurrency(String(event.target.value))}/><SecondaryButton label="Refresh prices / Verify result" isDisabled={busy||disabled} onClick={()=>void reload()}/></Spacings.Inline>
  {rows.length?<div style={{overflowX:'auto'}}><DataTable isCondensed rows={rows.filter(row=>currency==='all'||row.currency===currency)} columns={[{key:'sku',label:'SKU'},{key:'tier',label:'Segment'},{key:'amount',label:'Staged amount'},{key:'currency',label:'Currency'},{key:'country',label:'Country'},{key:'channel',label:'Distribution channel'},{key:'group',label:'Customer group'},{key:'validity',label:'Validity'},{key:'edit',label:'Action'}]} itemRenderer={(row,column)=>column.key==='edit'?<SecondaryButton label="Edit amount" isDisabled={standalone||!canManage||busy||disabled||needsReload||Boolean(row.issue)} onClick={()=>{setSelected(row.id);setAmount(row.amount);setPreview(undefined);setError('');setMessage('');}}/>:column.key==='sku'?<CodeBadge>{row.sku}</CodeBadge>:column.key==='tier'?<StatusPill label={row.price.customerGroup?.id?'B2B Property':'B2C Retail'} tone={row.price.customerGroup?.id?'brand':'info'}/>:String(row[column.key as 'amount'|'currency'|'country'|'channel'|'group'|'validity'])}/></div>:<Text.Detail>No embedded prices are present in the staged product.</Text.Detail>}
  {chosen&&!standalone&&<Spacings.Stack scale="m"><Text.Body>{chosen.sku} · {chosen.currency} · {chosen.country} · {chosen.channel} · {chosen.group} · {chosen.validity}</Text.Body><TextField name="price-amount" title={`New amount (${chosen.currency})`} value={amount} isDisabled={busy||disabled||Boolean(preview)} onChange={event=>{setAmount(event.target.value);setPreview(undefined);}}/>
   {preview?<React.Fragment><ContentNotification type="warning">Save {preview.row.amount} → {preview.newAmount} {preview.row.currency} to staged product version {preview.version}. The scope and validity above are preserved. Publication is a separate step and includes all staged product changes.</ContentNotification><Spacings.Inline><PrimaryButton label="Confirm staged price" isDisabled={!canManage||busy||disabled||needsReload} onClick={()=>void save()}/><SecondaryButton label="Cancel price review" isDisabled={busy} onClick={()=>setPreview(undefined)}/></Spacings.Inline></React.Fragment>:<PrimaryButton label="Review price change" isDisabled={!canManage||busy||disabled||needsReload} onClick={review}/>}
  </Spacings.Stack>}
  {needsReload&&<ContentNotification type="warning">The write was not confirmed or the version changed. Refresh to verify the current price before another attempt; no automatic retry is performed.</ContentNotification>}
  {canManageB2b&&!standalone&&<div style={{padding:'14px 16px',background:'#f9fafb',border:'1px solid #eaecf0',borderRadius:8}}><Spacings.Stack scale="m">
   <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8}}>
    <Text.Subheadline as="h5">B2B Property Replenishment Price Schedule</Text.Subheadline>
    <StatusPill label="Global Admin Exclusive" tone="brand"/>
   </div>
   <Text.Detail>Maintain dated B2B replenishment prices per hotel property (Customer Group + rw-dist-b2b) with non-overlapping effective start and end dates.</Text.Detail>
   {!b2bOpen?<SecondaryButton label="Manage B2B Property Prices (Valid From / Until)" isDisabled={busy||disabled||needsReload} onClick={()=>void openB2bEditor()}/>:<Spacings.Stack scale="s">
    <Spacings.Inline>
     <SelectField title="Variant SKU" name="b2b-variant" value={b2bVariantId||String(stagedVariants[0]?.id||'')} options={stagedVariants.map(v=>({value:String(v.id),label:v.sku||`Variant ${v.id}`}))} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bVariantId(String(e.target.value));setB2bPreview(undefined);}}/>
     <SelectField title="Operation / Existing B2B Row" name="b2b-existing" value={b2bPriceId} options={[{value:'',label:'Add new dated B2B price window'},...rows.filter(r=>r.price.customerGroup?.id&&(!b2bChannelId||r.price.channel?.id===b2bChannelId)).map(r=>({value:r.price.id||'',label:`Edit ${r.sku} · ${r.group} · ${r.amount} ${r.currency} (${r.validity})`}))]} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{
      const pid=String(e.target.value);setB2bPriceId(pid);setB2bPreview(undefined);
      const found=rows.find(r=>r.price.id===pid);
      if(found){
       setB2bVariantId(String(found.variantId));
       if(found.price.channel?.id)setB2bChannelId(found.price.channel.id);
       if(found.price.customerGroup?.id)setB2bGroupId(found.price.customerGroup.id);
       setB2bCurrency(found.currency);
       setB2bCountry(found.price.country||'');
       setB2bAmount(found.amount);
       if(found.price.validFrom)setB2bValidFrom(found.price.validFrom.slice(0,10));
       if(found.price.validUntil)setB2bValidUntil(found.price.validUntil.slice(0,10));
      }
     }}/>
    </Spacings.Inline>
    {b2bGroups.length>0?<SelectField title="Hotel Property (B2B Customer Group)" name="b2b-group" value={b2bGroupId} options={b2bGroups.map(g=>({value:g.value,label:g.label}))} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{
     const gid=String(e.target.value);setB2bGroupId(gid);setB2bPreview(undefined);
     const g=b2bGroups.find(item=>item.value===gid);if(g)setB2bCountry(g.country);
    }}/>:<TextField title="Hotel B2B Customer Group UUID" name="b2b-group-manual" value={b2bGroupId} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bGroupId(e.target.value);setB2bPreview(undefined);}}/>}
    {!b2bChannelId&&<TextField title="B2B Distribution Channel UUID (rw-dist-b2b)" name="b2b-channel-manual" value={b2bChannelId} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bChannelId(e.target.value);setB2bPreview(undefined);}}/>}
    <Spacings.Inline>
     <TextField title="Currency" name="b2b-currency" value={b2bCurrency} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bCurrency(e.target.value.toUpperCase());setB2bPreview(undefined);}}/>
     <TextField title="Country (ISO-2)" name="b2b-country" value={b2bCountry} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bCountry(e.target.value.toUpperCase());setB2bPreview(undefined);}}/>
     <TextField title="B2B Replenishment Amount" name="b2b-amount" value={b2bAmount} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bAmount(e.target.value);setB2bPreview(undefined);}}/>
    </Spacings.Inline>
    <Spacings.Inline>
     <TextField title="Valid From (YYYY-MM-DD or ISO)" name="b2b-valid-from" value={b2bValidFrom} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bValidFrom(e.target.value);setB2bPreview(undefined);}}/>
     <TextField title="Valid Until (YYYY-MM-DD or ISO)" name="b2b-valid-until" value={b2bValidUntil} isDisabled={busy||disabled||Boolean(b2bPreview)} onChange={e=>{setB2bValidUntil(e.target.value);setB2bPreview(undefined);}}/>
    </Spacings.Inline>
    {b2bPreview?<React.Fragment>
     <ContentNotification type="warning">{b2bPreview.operation==='update'?'Update':'Add'} B2B price for {b2bPreview.sku} · {b2bPreview.customerGroupLabel}: {b2bPreview.newAmount} {b2bPreview.currencyCode} ({b2bPreview.country}), effective {b2bPreview.validFrom} → {b2bPreview.validUntil} on staged version {b2bPreview.version}.</ContentNotification>
     <Spacings.Inline><PrimaryButton label="Confirm staged B2B price" isDisabled={busy||disabled||needsReload} onClick={()=>void saveB2b()}/><SecondaryButton label="Cancel B2B review" isDisabled={busy} onClick={()=>setB2bPreview(undefined)}/></Spacings.Inline>
    </React.Fragment>:<Spacings.Inline><PrimaryButton label="Review B2B dated price" isDisabled={busy||disabled||needsReload} onClick={reviewB2b}/><SecondaryButton label="Close B2B editor" isDisabled={busy} onClick={()=>{setB2bOpen(false);setB2bPreview(undefined);}}/></Spacings.Inline>}
   </Spacings.Stack>}
  </Spacings.Stack></div>}
 </Section>;
}
