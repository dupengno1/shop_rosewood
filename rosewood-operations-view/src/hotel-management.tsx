import React,{useEffect,useState} from 'react';
import {useHotelManagementApi} from './hotel-management-api';
import {priceAmount} from './price-management';
import {errorMessage} from './domain';

type Context={userId:string;project:string;stores:string[];actions:string[]};
type Preview={kind:'price'|'adjust'|'publish';path:string;body:Record<string,unknown>;description:string};

export default function HotelManagement(){
  const api=useHotelManagementApi(),[context,setContext]=useState<Context>(),[store,setStore]=useState(''),[productId,setProductId]=useState(''),[inventoryId,setInventoryId]=useState('');
  const [product,setProduct]=useState<any>(),[inventory,setInventory]=useState<any>(),[selectedPrice,setSelectedPrice]=useState(''),[amount,setAmount]=useState(''),[quantity,setQuantity]=useState(''),[reason,setReason]=useState(''),[note,setNote]=useState(''),[reference,setReference]=useState('');
  const [publication,setPublication]=useState<any>(),[preview,setPreview]=useState<Preview>(),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const inFlight=React.useRef(false);
  const root=`/v1/stores/${store}`;
  const can=(action:string)=>context?.actions.includes(action);
  async function run(work:()=>Promise<void>){if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');setMessage('');try{await work();}catch(e){setError(errorMessage(e));setPreview(undefined);setPublication(undefined);}finally{inFlight.current=false;setBusy(false);}}
  useEffect(()=>{void run(async()=>{const result=await api<Context>('/v1/context');setContext(result);setStore(result.stores[0]||'');});},[api]);
  function clear(){setProduct(undefined);setInventory(undefined);setPublication(undefined);setPreview(undefined);setConfirmed(false);}
  function prepare(value:Preview){setPreview(value);setConfirmed(false);}
  const rows=product?[product.masterVariant,...product.variants].flatMap((variant:any)=>(variant.prices||[]).map((price:any)=>({variant,price,key:`${variant.id}:${price.id}`}))):[];
  const selected=rows.find((row:any)=>row.key===selectedPrice);
  async function save(){if(!preview||!confirmed)return;await run(async()=>{const result=await api<{version:number;requestId:string}>(preview.path,preview.body);clear();setMessage(`Confirmed version ${result.version}. Audit request ${result.requestId}. Reload the resource before another change.`);});}
  return <React.Fragment><main style={{padding:24,maxWidth:1000,lineHeight:1.6}}>
    <h1>Hotel product, price and inventory management</h1>
    <p>Development Project: {context?.project||'Connecting…'} · {context?.userId}</p>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    {!context?<button disabled={busy} onClick={()=>void run(async()=>{const value=await api<Context>('/v1/context');setContext(value);setStore(value.stores[0]||'');})}>Connect</button>:<>
      <label>Store <select value={store} disabled={busy||Boolean(preview)} onChange={event=>{setStore(event.target.value);clear();}}>{context.stores.map(value=><option key={value}>{value}</option>)}</select></label>
      <fieldset disabled={busy||Boolean(preview)}><legend>Product</legend>
        <label>Product ID <input value={productId} onChange={event=>setProductId(event.target.value)}/></label>{' '}
        <button onClick={()=>void run(async()=>{clear();setProduct(await api(`${root}/products/${productId}`));})}>Load product</button>
        {product&&<><h2>{product.name?.en||Object.values(product.name||{})[0] as string}</h2><p>Version {product.version}. Prices show only your exact market, group and channel grants.</p>
          <select value={selectedPrice} onChange={event=>{setSelectedPrice(event.target.value);setAmount('');}}><option value="">Select a price</option>{rows.map((row:any)=><option key={row.key} value={row.key}>{row.variant.sku} · {priceAmount(row.price)} {row.price.value.currencyCode} · {row.price.country||'All countries'} · {row.price.channel?.id} · {row.price.customerGroup?.id||'All customer groups'}</option>)}</select>
          <label>New amount <input value={amount} onChange={event=>setAmount(event.target.value)}/></label>
          {selected?.price.editIssue&&<p>{selected.price.editIssue}</p>}
          <button disabled={!can('price-edit')||!selected||!amount||Boolean(selected?.price.editIssue)} onClick={()=>prepare({kind:'price',path:`${root}/products/${product.id}/price`,body:{version:product.version,variantId:selected.variant.id,priceId:selected.price.id,amount,reason},description:`Stage ${selected.variant.sku}: ${priceAmount(selected.price)} → ${amount} ${selected.price.value.currencyCode}. Scope and validity are preserved. Publication requires a different person.`})}>Review staged price</button>
        </>}
        {can('publish')&&<button onClick={()=>void run(async()=>{const review=await api<any>(`${root}/products/${productId}/publication-review`);setPublication(review);})}>Review full publication</button>}
      </fieldset>
      <fieldset disabled={busy||Boolean(preview)}><legend>Inventory</legend>
        <label>Inventory ID <input value={inventoryId} onChange={event=>setInventoryId(event.target.value)}/></label>{' '}
        <button onClick={()=>void run(async()=>{clear();setInventory(await api(`${root}/inventory/${inventoryId}`));})}>Load inventory</button>
        {inventory&&<><p>{inventory.sku} · Channel {inventory.supplyChannel?.id} · On stock {inventory.quantityOnStock} · Available {inventory.availableQuantity} · Version {inventory.version} · {inventory.sellable?'Sellable channel':'Visible channel'}</p>
          <label>New quantity <input inputMode="numeric" value={quantity} onChange={event=>setQuantity(event.target.value)}/></label>
          <button disabled={!can('inventory-adjust')||!inventory.editable||!/^\d+$/.test(quantity)} onClick={()=>prepare({kind:'adjust',path:`${root}/inventory/${inventory.id}/adjust`,body:{version:inventory.version,quantity:Number(quantity),reason,note,reference},description:`Correct ${inventory.sku} at ${inventory.supplyChannel?.id}: ${inventory.quantityOnStock} → ${quantity}. Availability is calculated by commercetools.`})}>Review inventory correction</button>
        </>}
      </fieldset>
      <fieldset disabled={busy||Boolean(preview)}><legend>Change details</legend>
        <label>Reason <input value={reason} onChange={event=>setReason(event.target.value)}/></label><p>For inventory use: count, reconcile, damage, return or other.</p>
        <label>Note <input value={note} onChange={event=>setNote(event.target.value)}/></label>{' '}<label>Reference <input value={reference} onChange={event=>setReference(event.target.value)}/></label>
      </fieldset>
      {publication&&<section><h2>Project-wide publication review</h2><p>All staged fields and variants below will be published. Potentially affected Stores: {publication.potentiallyAffectedStores.map((value:any)=>`${value.key} (v${value.version})`).join(', ')}. Other Project consumers can also receive this catalog.</p><details open><summary>Complete published / staged product</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(publication.product.masterData,null,2)}</pre></details>
        <button disabled={busy||Boolean(preview)} onClick={()=>prepare({kind:'publish',path:`${root}/products/${publication.product.id}/publish`,body:{version:publication.product.version,reviewDigest:publication.reviewDigest,reason},description:'Publish the exact complete staged snapshot reviewed above. The server requires a separate publisher identity and rechecks Store impact and content digests.'})}>Review publication confirmation</button></section>}
      {preview&&<section><h2>Confirm change</h2><p>{preview.description}</p><pre>{JSON.stringify(preview.body,null,2)}</pre><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/> I reviewed the exact version, change details and scope.</label><p><button disabled={busy||!confirmed} onClick={()=>void save()}>Confirm {preview.kind}</button>{' '}<button disabled={busy} onClick={()=>{setPreview(undefined);setConfirmed(false);}}>Cancel</button></p></section>}
    </>}
  </main></React.Fragment>;
}
