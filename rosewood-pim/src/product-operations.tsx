import React,{useEffect,useState} from 'react';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi,type Product,type Inventory} from './api';
import {inventorySummary,productOperationalData,warehouseName,supplyChannelGroups} from './operations-data';
import {ELIGIBLE_FULFILMENT_METHODS,PROPERTY_SKU_PREFIXES,errorMessage,resolveOperatorStoreKey,type FulfilmentMethodKey} from './domain';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {Section,Notice,NativeLink} from './shared';
import {readInventoryRows} from './inventory-data';
import {readCatalogMemberships,readProductMemberships,type Membership} from './catalog-memberships';

export function ProductOperationsDetail({product}:{product:Product}){
 const api=useCommerceApi(),[rows,setRows]=useState<Inventory[]>([]),[catalogs,setCatalogs]=useState<string[]>(),[error,setError]=useState(''),[catalogError,setCatalogError]=useState(''),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let active=true;setLoading(true);setRows([]);setError('');setCatalogs(undefined);setCatalogError('');
  const skus=[...new Set([product.masterData.staged.masterVariant,...product.masterData.staged.variants].map(v=>v.sku).filter((s):s is string=>Boolean(s)))];
  (async()=>{const inventory:Inventory[]=[];try{for(let i=0;i<skus.length;i+=5){const batch=await Promise.all(skus.slice(i,i+5).map(sku=>readInventoryRows(api,{kind:'sku',sku})));inventory.push(...batch.flat());}if(active)setRows(inventory);}catch(e){if(active)setError(errorMessage(e));}finally{if(active)setLoading(false);}})();
  readProductMemberships(api,product.id).then(value=>{if(active)setCatalogs(value.map(row=>row.detail));}).catch(e=>{if(active)setCatalogError(errorMessage(e));});
  return()=>{active=false;};
 },[api,product.id,product.version,attempt]);
 const data=productOperationalData(product,rows,!loading&&!error),channels=supplyChannelGroups(rows);
 const variants=data.variants.map(variant=>{
  const gov=data.variantGovernance.find(gv=>gv.id===variant.id||gv.sku===variant.sku);
  return {
   id:String(variant.id),
   sku:variant.sku||'No SKU',
   methods:gov?.eligibleFulfilmentMethods?.length?gov.eligibleFulfilmentMethods.join(', '):'Default',
   format:gov?.giftCardFormat?`Gift Card (${gov.giftCardFormat})`:data.perishable?`Perishable (Quota: ${gov?.productQuota??0})`:'Merchandise',
   rows:rows.filter(row=>row.sku===variant.sku),
  };
 });
 return <Spacings.Stack scale="l">
  <Section title="Fulfilment Information">
   <Spacings.Stack scale="xs"><Text.Detail tone="secondary">Primary Fulfilment Warehouse</Text.Detail><Text.Subheadline as="h4">{data.primaryWarehouse}</Text.Subheadline></Spacings.Stack>
   <Text.Body>Fulfilment Strategy: {data.strategy} · Fallback Warehouse: {data.fallbackWarehouse}{data.productOrigin?` · Origin: ${data.productOrigin}${data.ownerStoreKey?` (${data.ownerStoreKey})`:''}`:''}</Text.Body>
   {data.variantGovernance.some(v=>v.eligibleFulfilmentMethods.length>0||v.giftCardFormat||v.productQuota!==null)&&<Text.Detail>SKU Governance: {data.variantGovernance.map(v=>`${v.sku}: [${v.eligibleFulfilmentMethods.join(', ')||'unconfigured'}]${v.giftCardFormat?` (${v.giftCardFormat})`:''}${v.productQuota!==null?` (Daily Quota: ${v.productQuota})`:''}`).join(' · ')}</Text.Detail>}
   {data.primaryWarehouseMismatch&&<ContentNotification type="warning">The native Primary Fulfilment Warehouse attribute shows {data.nativePrimaryWarehouse}, but storefront allocation uses {data.primaryWarehouse}. Align the native attribute before relying on it.</ContentNotification>}
   <Text.Detail>Orders reserve and ship physical items from this warehouse. Digital products are delivered by email and hold no physical stock.</Text.Detail>
  </Section>
  <Section title="Store Information">
   <Text.Body>Catalog Assignment: {catalogs?catalogs.join(' / ')||'Not assigned':'Not available'}</Text.Body>
   <Text.Detail>One Project product can belong to shared, hotel and B2B selections. Selection membership alone does not confirm Store availability; active Store assignments and exclusions also apply.</Text.Detail>
   {catalogError&&<ContentNotification type="warning">Catalog assignments are unavailable. Product Selection read access is required. {catalogError}</ContentNotification>}
  </Section>
  <Section title="Inventory Summary">
   <SecondaryButton label="Refresh operational information" isDisabled={loading} onClick={()=>setAttempt(n=>n+1)}/><Notice error={error}/>
   {loading?<LoadingSpinner/>:data.perishable?<React.Fragment>
    <Text.Body>Perishable Product Quota — controlled by daily preparation quota rather than physical warehouse stock on hand. Total Daily Quota: <strong>{data.totalQuota??0}</strong>.</Text.Body>
    <DataTable isCondensed rows={variants} columns={[{key:'sku',label:'SKU'},{key:'format',label:'Quota Policy'},{key:'methods',label:'Eligible Fulfilment Methods'}]} itemRenderer={(row,col)=>row[col.key as 'sku'|'format'|'methods']}/>
   </React.Fragment>:data.digital?<React.Fragment><Text.Body>Digital Delivery — physical inventory does not apply. Availability depends on the product's published status and selling configuration.</Text.Body>
   <DataTable isCondensed rows={variants} columns={[{key:'sku',label:'SKU'},{key:'fulfilment',label:'Fulfilment Warehouse'}]} itemRenderer={(row,col)=>col.key==='sku'?row.sku:data.primaryWarehouse}/></React.Fragment>:<React.Fragment>
   <DataTable isCondensed rows={channels.map(channel=>({id:channel.id,channel:channel.label,...inventorySummary(channel.rows,!error)}))} columns={[{key:'channel',label:'Supply channel'},{key:'available',label:'Available'},{key:'reserved',label:'Reserved Inventory'}]} itemRenderer={(row,col)=>row[col.key as keyof typeof row]??'Unknown'}/>
   <Text.Body>Total Available Inventory: {data.summary.available??'Unknown'} · Inventory Status: {data.summary.status}</Text.Body>
   <Text.Detail>Reserved Inventory is the observed quantityOnStock minus availableQuantity for each SKU and supply channel. Order and reservation updates may take up to 10 seconds to appear. This aggregate is not the quantity reserved by a particular order. Missing or inconsistent inventory records remain Unknown.</Text.Detail>
   <div style={{overflowX:'auto'}}><DataTable isCondensed rows={variants} columns={[{key:'sku',label:'SKU'},{key:'fulfilment',label:'Fulfilment Warehouse'},...channels.map(channel=>({key:'channel:'+channel.id,label:channel.label})),{key:'total',label:'Total Available'},{key:'reserved',label:'Reserved Inventory'},{key:'status',label:'Inventory Status'}]} itemRenderer={(row,col)=>{
    const summary=inventorySummary(row.rows,!error);
    if(col.key==='sku')return row.sku;if(col.key==='fulfilment')return data.primaryWarehouse;if(col.key==='total')return summary.available??'Unknown';if(col.key==='reserved')return summary.reserved??'Unknown';if(col.key==='status')return summary.status;
    return inventorySummary(row.rows.filter(entry=>'channel:'+(entry.supplyChannel?.id||'unscoped')===col.key),!error).available??'—';
   }}/></div></React.Fragment>}
  </Section>
 </Spacings.Stack>;
}
type WorkbenchRow=ReturnType<typeof productOperationalData>&{catalogs:Membership[]|null;warehouseRows:Inventory[]};
export default function ProductOperationsWorkbench({project,canManage=false,inventoryPolicy}:{project:string;canManage?:boolean;inventoryPolicy?:InventoryOperatorPolicy}){
 const api=useCommerceApi(),[rows,setRows]=useState<WorkbenchRow[]>([]),[selected,setSelected]=useState<Product>(),[products,setProducts]=useState<Product[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[warning,setWarning]=useState(''),[attempt,setAttempt]=useState(0),[progress,setProgress]=useState(0),[catalogOptions,setCatalogOptions]=useState<Array<{value:string;label:string}>>([]);
 const [search,setSearch]=useState(''),[catalog,setCatalog]=useState('all'),[warehouse,setWarehouse]=useState('all'),[status,setStatus]=useState('all'),[published,setPublished]=useState('all'),[page,setPage]=useState(0);
 const operatorStoreKey=resolveOperatorStoreKey(inventoryPolicy);
 const localPrefix=operatorStoreKey?(PROPERTY_SKU_PREFIXES[operatorStoreKey]?.[0]||'PROP-'):'PROP-';
 const [createOpen,setCreateOpen]=useState(false),[createBusy,setCreateBusy]=useState(false),[createMsg,setCreateMsg]=useState('');
 const [newType,setNewType]=useState<'rw-general-merchandise'|'rw-perishable'|'rw-gift-card'>('rw-general-merchandise');
 const [newKey,setNewKey]=useState(''),[newSku,setNewSku]=useState(localPrefix),[newName,setNewName]=useState(''),[newSlug,setNewSlug]=useState(''),[newCurrency,setNewCurrency]=useState('HKD'),[newAmount,setNewAmount]=useState('680.00'),[newStockOrQuota,setNewStockOrQuota]=useState('12'),[newGiftFormat,setNewGiftFormat]=useState<'digital'|'physical'>('digital'),[newMethods,setNewMethods]=useState<FulfilmentMethodKey[]>(['HomeDelivery','ClickAndCollect']);

 async function createLocalPropertyProduct(){
  if(!operatorStoreKey||!canManage||createBusy)return;
  if(!/^[a-z0-9][a-z0-9_-]{2,127}$/.test(newKey.trim()))return setError('Provide a lowercase product key (e.g. rw-hk-signature-tea).');
  if(!newSku.trim().startsWith(localPrefix))return setError(`Property-exclusive SKU must start with ${localPrefix}`);
  if(!newName.trim()||!/^[a-z0-9][a-z0-9-]{1,127}$/.test(newSlug.trim()))return setError('Provide English product name and lowercase URL slug.');
  if(!/^\d+(?:\.\d{1,2})?$/.test(newAmount.trim()))return setError('Provide a valid non-negative price amount.');
  if(!newMethods.length)return setError('Select at least one eligible fulfilment method.');
  setCreateBusy(true);setError('');setCreateMsg('');
  try{
   const [w,f='']=newAmount.trim().split('.');
   const centAmount=Number(w)*100+Number(f.padEnd(2,'0'));
   const chPage=await api<{results:Array<{id:string;key?:string}>}>('channels?limit=100');
   const distKey=`rw-dist-${operatorStoreKey.replace(/^rosewood-/,'')}`;
   const supplyKey=`rw-hotel-${operatorStoreKey.replace(/^rosewood-/,'')}`;
   const distCh=(chPage.results||[]).find(c=>c.key===distKey);
   const supCh=(chPage.results||[]).find(c=>c.key===supplyKey);
   const isPerishable=newType==='rw-perishable';
   const isDigitalGift=newType==='rw-gift-card'&&newGiftFormat==='digital';
   const qtyNum=Number(newStockOrQuota.trim()||'0');
   const attributes:Array<Record<string,unknown>>=[
    {name:'productOrigin',value:'property'},
    {name:'ownerStoreKey',value:operatorStoreKey},
    {name:'eligibleFulfilmentMethods',value:[...new Set(newMethods)]},
    ...(isPerishable?[{name:'productQuota',value:qtyNum}]:[]),
    ...(newType==='rw-gift-card'?[{name:'giftCardFormat',value:newGiftFormat}]:[]),
   ];
   const created=await api<Product>('products',{
    key:newKey.trim(),
    productType:{typeId:'product-type',key:newType},
    name:{en:newName.trim()},
    slug:{en:newSlug.trim()},
    publish:true,
    masterVariant:{
     sku:newSku.trim(),
     prices:[{value:{type:'centPrecision',currencyCode:newCurrency.trim().toUpperCase(),centAmount},...(distCh?.id?{channel:{typeId:'channel',id:distCh.id}}:{})}],
     attributes,
    },
   });
   const localSelKey=`${operatorStoreKey}-local`;
   const sel=await api<{id:string;version:number}>(`product-selections/key=${encodeURIComponent(localSelKey)}`);
   await api(`product-selections/key=${encodeURIComponent(localSelKey)}`,{
    version:sel.version,
    actions:[{action:'addProduct',product:{typeId:'product',id:created.id},variantSelection:{type:'includeOnly',skus:[newSku.trim()]}}],
   });
   if(!isPerishable&&!isDigitalGift&&supCh?.id&&Number.isSafeInteger(qtyNum)&&qtyNum>=0){
    await api('inventory',{sku:newSku.trim(),quantityOnStock:qtyNum,supplyChannel:{typeId:'channel',id:supCh.id}});
   }
   setCreateMsg(`已创建并发布本酒店专属商品 ${newSku.trim()}（仅绑定 ${localSelKey}）。`);
   setCreateOpen(false);setAttempt(n=>n+1);
  }catch(e){setError(errorMessage(e));}finally{setCreateBusy(false);}
 }
 useEffect(()=>{let active=true;setLoading(true);setError('');setWarning('');setRows([]);setProducts([]);setProgress(0);setCatalogOptions([]);
  (async()=>{try{
   const all:Product[]=[];let last='';const seen=new Set<string>();
   for(;;){const params=new URLSearchParams({limit:'500',sort:'id asc',withTotal:'false',...(last?{where:`id > ${JSON.stringify(last)}`}:{})});const result=await api<{results:Product[]}>(`products?${params}`);if(!active)return;
    if(!Array.isArray(result.results)||result.results.some(row=>seen.has(row.id)))throw Error('Product scan did not advance. Refresh before using these results.');
    result.results.forEach(row=>seen.add(row.id));all.push(...result.results);setProgress(all.length);
    if(result.results.length<500)break;if(all.length>=3000)throw Error('The catalog reaches the 3,000-product workbench limit. Use native Products to narrow the selection.');last=all.at(-1)!.id;
   }
   const inventory:Inventory[]=[];last='';const inventorySeen=new Set<string>();
   let inventoryComplete=true;try{for(;;){const q=new URLSearchParams({limit:'500',sort:'id asc',withTotal:'false',expand:'supplyChannel',...(last?{where:`id > ${JSON.stringify(last)}`}:{})});const result=await api<{results:Inventory[]}>(`inventory?${q}`);if(!active)return;if(!Array.isArray(result.results)||result.results.some(row=>inventorySeen.has(row.id)))throw Error('Inventory scan did not advance.');result.results.forEach(row=>inventorySeen.add(row.id));inventory.push(...result.results);if(result.results.length<500)break;if(inventory.length>=10000)throw Error('Inventory scan limit reached.');last=inventory.at(-1)!.id;}}catch{inventoryComplete=false;if(active)setWarning('Inventory could not be read completely. Availability is shown as Unknown.');}
   let memberships=new Map<string,Membership[]>(),catalogsComplete=true;
   try{const catalogData=await readCatalogMemberships(api);memberships=catalogData.memberships;if(active)setCatalogOptions(catalogData.selections);}
   catch{catalogsComplete=false;if(active)setWarning(previous=>[previous,'Product Selection assignments could not be read completely. Check read access or use native Product Selections; membership is shown as unavailable.'].filter(Boolean).join(' '));}
   if(!active)return;setProducts(all);setRows(all.map(product=>{const skus=new Set([product.masterData.staged.masterVariant,...product.masterData.staged.variants].map(v=>v.sku));const warehouseRows=inventory.filter(row=>skus.has(row.sku));return {...productOperationalData(product,warehouseRows,inventoryComplete),catalogs:catalogsComplete?memberships.get(product.id)||[]:null,warehouseRows};}));
  }catch(e){if(active)setError(errorMessage(e));}finally{if(active)setLoading(false);}})();return()=>{active=false;};
 },[api,attempt]);
 useEffect(()=>setPage(0),[search,catalog,warehouse,status,published]);
 const rowStatus=(row:WorkbenchRow)=>row.perishable?'Quota Managed':row.digital?'Digital':row.summary.status;
 const matches=rows.filter(row=>(!search||`${row.name} ${row.key} ${row.variants.map(v=>v.sku).join(' ')}`.toLowerCase().includes(search.toLowerCase()))&&(catalog==='all'||row.catalogs?.some(value=>value.id===catalog))&&(warehouse==='all'||row.primaryWarehouse===warehouse||row.warehouseRows.some(entry=>warehouseName(entry.supplyChannel)===warehouse))&&(status==='all'||rowStatus(row)===status)&&(published==='all'||row.published===(published==='published')));
 if(selected)return <Spacings.Stack scale="l"><SecondaryButton label="Back to product operations" onClick={()=>setSelected(undefined)}/><Text.Subheadline as="h4">{productOperationalData(selected,[]).name}</Text.Subheadline><NativeLink label="Open native product" url={`${window.location.origin}/${project}/products/${selected.id}`}/><ProductOperationsDetail product={selected}/></Spacings.Stack>;
 return <Section title="Product Operations">
  <Text.Detail>Review shared, hotel and B2B product selections and available inventory by supply channel. Selection assignment does not by itself establish Store availability.</Text.Detail>
  {operatorStoreKey&&canManage&&<Spacings.Stack scale="s">
   {createMsg&&<ContentNotification type="success">{createMsg}</ContentNotification>}
   {!createOpen?<SecondaryButton label={`Create ${operatorStoreKey} Exclusive Local Product (${localPrefix}*)`} isDisabled={loading||createBusy} onClick={()=>{setNewSku(localPrefix);setCreateOpen(true);}}/>:<Spacings.Stack scale="s">
    <Text.Subheadline as="h5">Create Property-Exclusive Local Product ({operatorStoreKey} · Req 005 / 007 / 008)</Text.Subheadline>
    <Spacings.Inline>
     <SelectField title="Product Type" name="new-local-type" value={newType} options={[{value:'rw-general-merchandise',label:'General Merchandise (Hotel Stock)'},{value:'rw-perishable',label:'Perishables (Daily Product Quota)'},{value:'rw-gift-card',label:'Gift Card / Experience Voucher'}]} isDisabled={createBusy} onChange={e=>{
      const val=e.target.value as 'rw-general-merchandise'|'rw-perishable'|'rw-gift-card';
      setNewType(val);
      if(val==='rw-perishable')setNewMethods(['ClickAndCollect']);
      else if(val==='rw-gift-card')setNewMethods(newGiftFormat==='digital'?['DigitalDelivery']:['HomeDelivery']);
      else setNewMethods(['HomeDelivery','ClickAndCollect']);
     }}/>
     {newType==='rw-gift-card'&&<SelectField title="Gift Card Variant Format" name="new-gift-format" value={newGiftFormat} options={[{value:'digital',label:'Digital E-Gift / Voucher'},{value:'physical',label:'Physical Presentation Card'}]} isDisabled={createBusy} onChange={e=>{const f=e.target.value as 'digital'|'physical';setNewGiftFormat(f);setNewMethods(f==='digital'?['DigitalDelivery']:['HomeDelivery']);}}/>}
    </Spacings.Inline>
    <Spacings.Inline>
     <TextField title="Product Key" name="new-local-key" value={newKey} isDisabled={createBusy} onChange={e=>setNewKey(e.target.value)}/>
     <TextField title={`Local SKU (${localPrefix}* required)`} name="new-local-sku" value={newSku} isDisabled={createBusy} onChange={e=>setNewSku(e.target.value)}/>
     <TextField title="URL Slug" name="new-local-slug" value={newSlug} isDisabled={createBusy} onChange={e=>setNewSlug(e.target.value)}/>
    </Spacings.Inline>
    <Spacings.Inline>
     <TextField title="English Name" name="new-local-name" value={newName} isDisabled={createBusy} onChange={e=>setNewName(e.target.value)}/>
     <TextField title="Currency" name="new-local-currency" value={newCurrency} isDisabled={createBusy} onChange={e=>setNewCurrency(e.target.value.toUpperCase())}/>
     <TextField title="Selling Price" name="new-local-amount" value={newAmount} isDisabled={createBusy} onChange={e=>setNewAmount(e.target.value)}/>
     {(newType!=='rw-gift-card'||newGiftFormat==='physical')&&<TextField title={newType==='rw-perishable'?'Daily Product Quota':'Opening Hotel Stock'} name="new-local-stock-quota" value={newStockOrQuota} isDisabled={createBusy} onChange={e=>setNewStockOrQuota(e.target.value)}/>}
    </Spacings.Inline>
    <Spacings.Inline alignItems="center">
     <Text.Detail>Eligible Fulfilment Methods:</Text.Detail>
     {ELIGIBLE_FULFILMENT_METHODS.map(m=><label key={m}><input type="checkbox" checked={newMethods.includes(m)} disabled={createBusy} onChange={e=>setNewMethods(prev=>e.target.checked?[...new Set([...prev,m])]:prev.filter(x=>x!==m))}/> {m}</label>)}
    </Spacings.Inline>
    <Spacings.Inline>
     <PrimaryButton label={createBusy?'Creating…':'Create & Publish Exclusive Product'} isDisabled={createBusy} onClick={()=>void createLocalPropertyProduct()}/>
     <SecondaryButton label="Cancel" isDisabled={createBusy} onClick={()=>setCreateOpen(false)}/>
    </Spacings.Inline>
   </Spacings.Stack>}
  </Spacings.Stack>}
  <TextField name="product-query" title="Product name, key or SKU" value={search} onChange={e=>setSearch(e.target.value)}/>
  <Spacings.Inline><SelectField name="catalog" title="Catalog" value={catalog} options={[{value:'all',label:'All product selections'},...catalogOptions]} onChange={e=>setCatalog(String(e.target.value))}/>
   <SelectField name="warehouse" title="Warehouse" value={warehouse} options={['all',...new Set(rows.flatMap(row=>[row.primaryWarehouse,...row.warehouseRows.map(entry=>warehouseName(entry.supplyChannel))]))].map(value=>({value,label:value==='all'?'All warehouses':value}))} onChange={e=>setWarehouse(String(e.target.value))}/>
   <SelectField name="status" title="Inventory Status" value={status} options={['all','In Stock','Low Stock','Out of Stock','Quota Managed','Unknown','Digital'].map(value=>({value,label:value==='all'?'All statuses':value}))} onChange={e=>setStatus(String(e.target.value))}/>
   <SelectField name="published" title="Published Status" value={published} options={[{value:'all',label:'All products'},{value:'published',label:'Published'},{value:'draft',label:'Unpublished'}]} onChange={e=>setPublished(String(e.target.value))}/>
  </Spacings.Inline><SecondaryButton label="Refresh products and stock" isDisabled={loading} onClick={()=>setAttempt(n=>n+1)}/><Notice error={error}/>{warning&&<ContentNotification type="warning">{warning}</ContentNotification>}
  {loading?<React.Fragment><LoadingSpinner/><Text.Detail>Reading live products: {progress}</Text.Detail></React.Fragment>:<React.Fragment><Text.Body>{matches.length} matching products</Text.Body>
  <div role="region" aria-label="Product operations table" tabIndex={0} style={{width:'100%',minWidth:0,maxWidth:'100%',overflowX:'auto'}}>
   <DataTable<WorkbenchRow> isCondensed maxWidth="100%" wrapHeaderLabels={false} rows={matches.slice(page*20,(page+1)*20)} columns={[
    {key:'name',label:'Product Name',width:'minmax(220px, 2fr)'},
    {key:'image',label:'Product Image',width:'144px'},
    {key:'key',label:'Product Key',width:'160px'},
    {key:'catalogs',label:'Catalog Assignment',width:'180px'},
    {key:'primaryWarehouse',label:'Primary Fulfilment Warehouse',width:'210px'},
    {key:'available',label:'Available Inventory',width:'180px'},
    {key:'status',label:'Inventory Status',width:'164px'},
    {key:'published',label:'Published Status',width:'160px'},
    {key:'open',label:'Action',width:'190px'},
   ]} itemRenderer={(row,col)=>{
    if(col.key==='image')return row.image?<img src={row.image} alt={row.name} style={{width:64,height:64,minWidth:64,flexShrink:0,objectFit:'contain'}}/>:'No image';if(col.key==='catalogs')return row.catalogs?.map(value=>value.detail).join(' / ')|| (row.catalogs?'Not assigned':'Not available');if(col.key==='available')return row.perishable?`Quota: ${row.totalQuota??0}`:row.digital?'Not applicable':row.summary.available??'Unknown';if(col.key==='status')return row.perishable?'Quota Managed':row.digital?(row.published?'Active digital product':'Unpublished digital product'):row.summary.status;if(col.key==='published')return row.published?'Published':'Unpublished';if(col.key==='open')return <SecondaryButton label="View operations" onClick={()=>setSelected(products.find(p=>p.id===row.id))}/>;return String(row[col.key as 'name'|'key'|'primaryWarehouse']);
   }}/>
  </div><Spacings.Inline><SecondaryButton label="Previous" isDisabled={page===0} onClick={()=>setPage(p=>p-1)}/><Text.Body>Page {page+1}</Text.Body><SecondaryButton label="Next" isDisabled={(page+1)*20>=matches.length} onClick={()=>setPage(p=>p+1)}/></Spacings.Inline></React.Fragment>}
 </Section>;
}
