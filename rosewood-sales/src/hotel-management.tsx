import React,{useEffect,useState} from 'react';
import {useHotelManagementApi} from './hotel-management-api';
import {priceAmount} from './price-management';
import {errorMessage} from './domain';

type Context={userId:string;project:string;stores:string[];actions:string[];newLocalSkuPrefix?:string;distributionChannels?:string[];editableSupplyChannels?:string[]};
type Preview={kind:'price'|'adjust'|'publish'|'assortment'|'local-create';path:string;body:Record<string,unknown>;description:string};

export default function HotelManagement(){
  const api=useHotelManagementApi(),[context,setContext]=useState<Context>(),[store,setStore]=useState(''),[productId,setProductId]=useState(''),[inventoryId,setInventoryId]=useState('');
  const [product,setProduct]=useState<any>(),[inventory,setInventory]=useState<any>(),[selectedPrice,setSelectedPrice]=useState(''),[amount,setAmount]=useState(''),[quantity,setQuantity]=useState(''),[reason,setReason]=useState(''),[note,setNote]=useState(''),[reference,setReference]=useState('');
  const [localKey,setLocalKey]=useState(''),[localSku,setLocalSku]=useState(''),[localNameEn,setLocalNameEn]=useState(''),[localDescEn,setLocalDescEn]=useState(''),[localSlugEn,setLocalSlugEn]=useState(''),[localCurrency,setLocalCurrency]=useState('HKD'),[localCentAmount,setLocalCentAmount]=useState(''),[localImageUrl,setLocalImageUrl]=useState(''),[localInitialStock,setLocalInitialStock]=useState(''),[localProductType,setLocalProductType]=useState<'rw-general-merchandise'|'rw-perishable'|'rw-gift-card'>('rw-general-merchandise'),[localQuota,setLocalQuota]=useState('20'),[localGiftFormat,setLocalGiftFormat]=useState<'digital'|'physical'>('digital'),[localHomeDelivery,setLocalHomeDelivery]=useState(true),[localClickCollect,setLocalClickCollect]=useState(true),[localDigitalDelivery,setLocalDigitalDelivery]=useState(false),[localPublish,setLocalPublish]=useState(true);
  const [publication,setPublication]=useState<any>(),[preview,setPreview]=useState<Preview>(),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError] = useState(''),[message,setMessage]=useState('');
  const inFlight=React.useRef(false);
  const root=`/v1/stores/${store}`;
  const can=(action:string)=>Boolean(context?.actions.includes(action));
  async function run(work:()=>Promise<void>){if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');setMessage('');try{await work();}catch(e){setError(errorMessage(e));setPreview(undefined);setPublication(undefined);}finally{inFlight.current=false;setBusy(false);}}
  useEffect(()=>{void run(async()=>{const result=await api<Context>('/v1/context');setContext(result);setStore(result.stores[0]||'');if(result.newLocalSkuPrefix)setLocalSku(result.newLocalSkuPrefix);});},[api]);
  function clear(){setProduct(undefined);setInventory(undefined);setPublication(undefined);setPreview(undefined);setConfirmed(false);}
  function prepare(value:Preview){setPreview(value);setConfirmed(false);}
  function fillHkCocktailPreset(){
    const prefix=context?.newLocalSkuPrefix||'PROP-HK-';
    setLocalProductType('rw-general-merchandise');
    setLocalKey('rw-hk-bottled-cocktail');
    setLocalSku(`${prefix}COCKTAIL-006`);
    setLocalSlugEn('darkside-bottled-cocktail-hk');
    setLocalNameEn('Bottled cocktail');
    setLocalDescEn('DarkSide bar ready-to-serve artisanal bottled cocktail crafted exclusively at Rosewood Hong Kong.');
    setLocalCurrency('HKD');
    setLocalCentAmount('68000');
    setLocalImageUrl('https://static.techsembly.com/txRZpikuCwB2qrtb3WoCKQGb');
    setLocalInitialStock('18');
    setLocalHomeDelivery(true);
    setLocalClickCollect(true);
    setLocalDigitalDelivery(false);
    setLocalPublish(true);
    if(!reason.trim())setReason('Launch HK exclusive bottled cocktail with opening hotel stock');
  }
  function fillHkPerishablePreset(){
    const prefix=context?.newLocalSkuPrefix||'PROP-HK-';
    setLocalProductType('rw-perishable');
    setLocalKey('rw-hk-butterfly-tart');
    setLocalSku(`${prefix}TART-007`);
    setLocalSlugEn('butterfly-patisserie-tart-hk');
    setLocalNameEn('Butterfly Patisserie Seasonal Tart');
    setLocalDescEn('Freshly crafted daily patisserie tart governed by daily Product Quota instead of physical InventoryEntry.');
    setLocalCurrency('HKD');
    setLocalCentAmount('38000');
    setLocalQuota('24');
    setLocalInitialStock('');
    setLocalHomeDelivery(false);
    setLocalClickCollect(true);
    setLocalDigitalDelivery(false);
    setLocalPublish(true);
    if(!reason.trim())setReason('Launch HK perishable tart with daily Product Quota');
  }
  const rows=product?[product.masterVariant,...product.variants].flatMap((variant:any)=>(variant.prices||[]).map((price:any)=>({variant,price,key:`${variant.id}:${price.id}`}))):[];
  const selected=rows.find((row:any)=>row.key===selectedPrice);
  const productSkus=product?[product.masterVariant,...(product.variants||[])].map((v:any)=>v?.sku).filter(Boolean):[];
  const isGlobalProduct=Boolean(product&&(product.productOrigin==='global'||product.readOnly));
  async function save(){if(!preview||!confirmed)return;await run(async()=>{const result=await api<{version?:number;selectionVersion?:number;productId?:string;inventoryId?:string;requestId:string}>(preview.path,preview.body);if(result.productId)setProductId(result.productId);if(result.inventoryId)setInventoryId(result.inventoryId);clear();setMessage(`Confirmed (${result.productId?`product ${result.productId}, `:''}${result.inventoryId?`inventory ${result.inventoryId}, `:''}version ${result.version??result.selectionVersion??'ok'}). Audit request ${result.requestId}. Reload the resource before another change.`);});}
  return <React.Fragment><main style={{padding:24,maxWidth:1040,lineHeight:1.6}}>
    <h1>Rosewood Hong Kong · Property Catalog &amp; Local Inventory Governance</h1>
    <p>Development Project: {context?.project||'Connecting…'} · {context?.userId}</p>
    <p style={{fontSize:13,background:'#f6f3ee',padding:'10px 14px',borderRadius:6}}><strong>commercetools OOTB-First Mode:</strong> Steps 1–3 &amp; 5 run directly in native Merchant Center (Global Admin publishes global products &amp; promotions; HK Property Admin views global items read-only and assigns SKUs to <code>rosewood-hk-curated</code> via native Product Selections). Use Section 2 below for Step 4 (<code>{context?.newLocalSkuPrefix||'PROP-HK-'}*</code> exclusive product creation) and Section 3 for Step 7 (audited HK local stock adjustment, read-only for Global Admin).</p>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    {!context?<button disabled={busy} onClick={()=>void run(async()=>{const value=await api<Context>('/v1/context');setContext(value);setStore(value.stores[0]||'');if(value.newLocalSkuPrefix)setLocalSku(value.newLocalSkuPrefix);})}>Connect</button>:<>
      <label>Store <select value={store} disabled={busy||Boolean(preview)} onChange={event=>{setStore(event.target.value);clear();}}>{context.stores.map(value=><option key={value}>{value}</option>)}</select></label>
      <fieldset disabled={busy||Boolean(preview)}><legend>1. Product inspection, curated assortment &amp; local pricing</legend>
        <label>Product ID <input value={productId} onChange={event=>setProductId(event.target.value)}/></label>{' '}
        <button onClick={()=>void run(async()=>{clear();setProduct(await api(`${root}/products/${productId}`));})}>Load product</button>
        {product&&<><h2>{product.name?.en||Object.values(product.name||{})[0] as string}</h2>
          <p>Version {product.version} · Origin: <strong>{product.productOrigin||'legacy'}</strong>{product.readOnly?' · Global Product (Read-Only for Property Admin)':''}</p>
          {product.eligibleFulfilmentMethods&&<p>Eligible Fulfilment Methods: {product.eligibleFulfilmentMethods.join(', ')}</p>}
          {can('assortment-select')&&isGlobalProduct&&<p>
            <button disabled={busy||!reason.trim()} onClick={()=>prepare({kind:'assortment',path:`${root}/assortment/${product.id}`,body:{skus:productSkus,selected:true,reason},description:`Include global SKU(s) ${productSkus.join(', ')} in ${store} curated selection without copying product or altering global price/promotions.`})}>Include in hotel curated assortment</button>{' '}
            <button disabled={busy||!reason.trim()} onClick={()=>prepare({kind:'assortment',path:`${root}/assortment/${product.id}`,body:{skus:productSkus,selected:false,reason},description:`Remove global SKU(s) ${productSkus.join(', ')} from ${store} curated selection (Global B2C store remains unaffected).`})}>Remove from hotel curated assortment</button>
          </p>}
          {!product.readOnly&&<>
            <select value={selectedPrice} onChange={event=>{setSelectedPrice(event.target.value);setAmount('');}}><option value="">Select a price</option>{rows.map((row:any)=><option key={row.key} value={row.key}>{row.variant.sku} · {priceAmount(row.price)} {row.price.value.currencyCode} · {row.price.country||'All countries'} · {row.price.channel?.id} · {row.price.customerGroup?.id||'All customer groups'}</option>)}</select>
            <label>New amount <input value={amount} onChange={event=>setAmount(event.target.value)}/></label>
            {selected?.price.editIssue&&<p>{selected.price.editIssue}</p>}
            <button disabled={!can('price-edit')||!selected||!amount||Boolean(selected?.price.editIssue)} onClick={()=>prepare({kind:'price',path:`${root}/products/${product.id}/price`,body:{version:product.version,variantId:selected.variant.id,priceId:selected.price.id,amount,reason},description:`Stage ${selected.variant.sku}: ${priceAmount(selected.price)} → ${amount} ${selected.price.value.currencyCode}. Scope and validity are preserved. Publication requires a different person.`})}>Review staged price</button>
          </>}
        </>}
        {can('publish')&&<button onClick={()=>void run(async()=>{const review=await api<any>(`${root}/products/${productId}/publication-review`);setPublication(review);})}>Review full publication</button>}
      </fieldset>
      {can('local-product-manage')&&<fieldset disabled={busy||Boolean(preview)}><legend>2. Step 4 · Create HK property-exclusive local product ({context.newLocalSkuPrefix||'PROP-HK-'} prefix enforced)</legend>
        <p><button type="button" onClick={fillHkCocktailPreset}>Pre-fill HK DarkSide Bottled Cocktail Demo</button>{' '}
          <button type="button" onClick={fillHkPerishablePreset}>Pre-fill HK Butterfly Patisserie Tart (Perishable Quota)</button></p>
        <p><label>Product Type <select value={localProductType} onChange={e=>{
          const next=e.target.value as 'rw-general-merchandise'|'rw-perishable'|'rw-gift-card';
          setLocalProductType(next);
          if(next==='rw-perishable'){setLocalInitialStock('');setLocalDigitalDelivery(false);setLocalClickCollect(true);}
          else if(next==='rw-gift-card'&&localGiftFormat==='digital'){setLocalInitialStock('');setLocalHomeDelivery(false);setLocalClickCollect(false);setLocalDigitalDelivery(true);}
          else{setLocalDigitalDelivery(false);setLocalHomeDelivery(true);setLocalClickCollect(true);}
        }}>
          <option value="rw-general-merchandise">General Merchandise (Physical Hotel Stock)</option>
          <option value="rw-perishable">Perishables (Product Quota · No InventoryEntry)</option>
          <option value="rw-gift-card">Gift Card / Property Voucher</option>
        </select></label>{' '}
        {localProductType==='rw-gift-card'&&<label>Card Format <select value={localGiftFormat} onChange={e=>{
          const fmt=e.target.value as 'digital'|'physical';
          setLocalGiftFormat(fmt);
          if(fmt==='digital'){setLocalInitialStock('');setLocalHomeDelivery(false);setLocalClickCollect(false);setLocalDigitalDelivery(true);}
          else{setLocalDigitalDelivery(false);setLocalHomeDelivery(true);setLocalClickCollect(true);}
        }}><option value="digital">Digital (DigitalDelivery)</option><option value="physical">Physical Card</option></select></label>}</p>
        <p><label>Product Key <input value={localKey} placeholder="rw-hk-bottled-cocktail" onChange={e=>setLocalKey(e.target.value)}/></label>{' '}
          <label>Local SKU <input value={localSku} placeholder={`${context.newLocalSkuPrefix||'PROP-HK-'}COCKTAIL-006`} onChange={e=>setLocalSku(e.target.value)}/></label>{' '}
          <label>URL Slug <input value={localSlugEn} placeholder="darkside-bottled-cocktail-hk" onChange={e=>setLocalSlugEn(e.target.value)}/></label></p>
        <p><label>English Name <input value={localNameEn} onChange={e=>setLocalNameEn(e.target.value)}/></label>{' '}
          <label>Description <input value={localDescEn} onChange={e=>setLocalDescEn(e.target.value)}/></label></p>
        <p><label>Currency <input value={localCurrency} onChange={e=>setLocalCurrency(e.target.value.toUpperCase())}/></label>{' '}
          <label>Minor-unit amount (cents) <input inputMode="numeric" value={localCentAmount} onChange={e=>setLocalCentAmount(e.target.value)}/></label>{' '}
          {localProductType==='rw-perishable'
            ? <label>Daily Product Quota <input inputMode="numeric" value={localQuota} placeholder="24" onChange={e=>setLocalQuota(e.target.value)}/></label>
            : !(localProductType==='rw-gift-card'&&localGiftFormat==='digital')&&<label>Opening Hotel Stock (optional) <input inputMode="numeric" value={localInitialStock} placeholder="18" onChange={e=>setLocalInitialStock(e.target.value)}/></label>}</p>
        <p><label>Image URL (optional) <input value={localImageUrl} placeholder="https://..." onChange={e=>setLocalImageUrl(e.target.value)} style={{minWidth:320}}/></label></p>
        <p>Fulfilment methods:{' '}
          {!(localProductType==='rw-gift-card'&&localGiftFormat==='digital')&&<>
            <label><input type="checkbox" checked={localHomeDelivery} onChange={e=>setLocalHomeDelivery(e.target.checked)}/> Home Delivery</label>{' '}
            <label><input type="checkbox" checked={localClickCollect} onChange={e=>setLocalClickCollect(e.target.checked)}/> Click &amp; Collect</label>{' '}
          </>}
          {localProductType==='rw-gift-card'&&localGiftFormat==='digital'&&<label><input type="checkbox" checked={localDigitalDelivery} onChange={e=>setLocalDigitalDelivery(e.target.checked)}/> Digital Delivery</label>}{' '}
          <label><input type="checkbox" checked={localPublish} onChange={e=>setLocalPublish(e.target.checked)}/> Publish immediately</label></p>
        <button disabled={!localKey||!localSku||!localNameEn||!localSlugEn||!/^\d+$/.test(localCentAmount)||(localProductType==='rw-perishable'&&!/^\d+$/.test(localQuota.trim()))||Boolean(localProductType!=='rw-perishable'&&localInitialStock.trim()&&!/^\d+$/.test(localInitialStock.trim()))||(!localHomeDelivery&&!localClickCollect&&!localDigitalDelivery)||!reason.trim()||!context.distributionChannels?.length} onClick={()=>{
          const methods=localProductType==='rw-gift-card'&&localGiftFormat==='digital'
            ? (localDigitalDelivery?['DigitalDelivery']:[])
            : [...(localHomeDelivery?['HomeDelivery']:[]),...(localClickCollect?['ClickAndCollect']:[])];
          const allowStock=localProductType==='rw-general-merchandise'||(localProductType==='rw-gift-card'&&localGiftFormat==='physical');
          const hasOpeningStock=allowStock&&Boolean(localInitialStock.trim())&&Boolean(context.editableSupplyChannels?.length);
          prepare({kind:'local-create',path:`${root}/local-products`,body:{key:localKey.trim(),sku:localSku.trim(),productTypeKey:localProductType,name:{en:localNameEn.trim()},description:{en:localDescEn.trim()},slug:{en:localSlugEn.trim()},currency:localCurrency.trim(),centAmount:Number(localCentAmount),distributionChannelId:context.distributionChannels![0],eligibleFulfilmentMethods:methods,publish:localPublish,reason,...(localProductType==='rw-perishable'&&{productQuota:Number(localQuota.trim())}),...(localProductType==='rw-gift-card'&&{giftCardFormat:localGiftFormat}),...(localImageUrl.trim()&&{imageUrl:localImageUrl.trim()}),...(hasOpeningStock&&{initialStockQuantity:Number(localInitialStock.trim()),supplyChannelId:context.editableSupplyChannels![0]})},description:`Create property-exclusive ${localProductType} product ${localSku.trim()} (${localNameEn.trim()}) scoped strictly to ${store} local selection with fulfilment [${methods.join(', ')}]${localProductType==='rw-perishable'?` and daily Product Quota ${localQuota.trim()}`:hasOpeningStock?` and opening hotel stock ${localInitialStock.trim()}`:''}.`});
        }}>Review local product creation</button>
      </fieldset>}
      <fieldset disabled={busy||Boolean(preview)}><legend>3. Inventory inspection &amp; hotel stock adjustment</legend>
        <label>Inventory ID <input value={inventoryId} onChange={event=>setInventoryId(event.target.value)}/></label>{' '}
        <button onClick={()=>void run(async()=>{clear();setInventory(await api(`${root}/inventory/${inventoryId}`));})}>Load inventory</button>
        {inventory&&<><p>{inventory.sku} · Channel {inventory.supplyChannel?.id} · On stock {inventory.quantityOnStock} · Available {inventory.availableQuantity} · Version {inventory.version} · {inventory.sellable?'Sellable channel':'Visible channel'} · {inventory.editable?'Editable hotel stock':'Read-only stock'}</p>
          {inventory.editable&&<><label>New quantity <input inputMode="numeric" value={quantity} onChange={event=>setQuantity(event.target.value)}/></label>{' '}
            <button disabled={!can('inventory-adjust')||!inventory.editable||!/^\d+$/.test(quantity)} onClick={()=>prepare({kind:'adjust',path:`${root}/inventory/${inventory.id}/adjust`,body:{version:inventory.version,quantity:Number(quantity),reason,note,reference},description:`Correct ${inventory.sku} at ${inventory.supplyChannel?.id}: ${inventory.quantityOnStock} → ${quantity}. Availability is calculated by commercetools.`})}>Review inventory correction</button></>}
        </>}
      </fieldset>
      <fieldset disabled={busy||Boolean(preview)}><legend>Change details &amp; audit reason</legend>
        <label>Reason <input value={reason} onChange={event=>setReason(event.target.value)}/></label><p>For inventory use: count, reconcile, damage, return or other.</p>
        <label>Note <input value={note} onChange={event=>setNote(event.target.value)}/></label>{' '}<label>Reference <input value={reference} onChange={event=>setReference(event.target.value)}/></label>
      </fieldset>
      {publication&&<section><h2>Project-wide publication review</h2><p>All staged fields and variants below will be published. Potentially affected Stores: {publication.potentiallyAffectedStores.map((value:any)=>`${value.key} (v${value.version})`).join(', ')}. Other Project consumers can also receive this catalog.</p><details open><summary>Complete published / staged product</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(publication.product.masterData,null,2)}</pre></details>
        <button disabled={busy||Boolean(preview)} onClick={()=>prepare({kind:'publish',path:`${root}/products/${publication.product.id}/publish`,body:{version:publication.product.version,reviewDigest:publication.reviewDigest,reason},description:'Publish the exact complete staged snapshot reviewed above. The server requires a separate publisher identity and rechecks Store impact and content digests.'})}>Review publication confirmation</button></section>}
      {preview&&<section><h2>Confirm change</h2><p>{preview.description}</p><pre>{JSON.stringify(preview.body,null,2)}</pre><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/> I reviewed the exact version, change details and scope.</label><p><button disabled={busy||!confirmed} onClick={()=>void save()}>Confirm {preview.kind}</button>{' '}<button disabled={busy} onClick={()=>{setPreview(undefined);setConfirmed(false);}}>Cancel</button></p></section>}
    </>}
  </main></React.Fragment>;
}
