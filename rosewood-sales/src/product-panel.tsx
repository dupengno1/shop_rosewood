import React, {useCallback,useEffect,useRef,useState} from 'react';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import {ContentNotification} from '@commercetools-uikit/notifications';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import SelectField from '@commercetools-uikit/select-field';
import {useCommerceApi,localized,type Product} from './api';
import {ELIGIBLE_FULFILMENT_METHODS,errorMessage,extractProductGovernanceMeta,productQuality,resolveProductEditPermissions,type FulfilmentMethodKey} from './domain';
import {Notice,Section,NativeLink} from './shared';
import InventoryPanel from './inventory-panel';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {ProductOperationsDetail} from './product-operations';
import {configuredPrimaryWarehouse} from './fulfilment-warehouse';
import PricePanel from './price-panel';

export default function ProductPanel({id,variantId,nativeUrl,canManage,canEditPrices=false,canPublish=false,mode='all',inventoryPolicy}:{id:string;variantId?:number;nativeUrl:string;canManage:boolean;canEditPrices?:boolean;canPublish?:boolean;mode?:'all'|'pim';inventoryPolicy?:InventoryOperatorPolicy}) {
  const api=useCommerceApi();
  const [product,setProduct]=React.useState<Product>();
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [preview,setPreview]=useState(false),[confirmed,setConfirmed]=useState(false),[needsReload,setNeedsReload]=useState(false);
  const [selected,setSelected]=useState(variantId ? String(variantId) : '');
  const [localEditOpen,setLocalEditOpen]=useState(false),[draftNameEn,setDraftNameEn]=useState(''),[draftDescEn,setDraftDescEn]=useState(''),[draftMethods,setDraftMethods]=useState<FulfilmentMethodKey[]>([]);
  const [promotions,setPromotions]=useState<Array<{id:string;key?:string;name:string;summary:string;predicate?:string}>|null>(null),[promoLoading,setPromoLoading]=useState(false);
  const saving=useRef(false);
  const reload=useCallback(async()=>{
    setLoading(true);setError('');setPreview(false);setConfirmed(false);
    try {setProduct(await api<Product>(`products/${id}`));setNeedsReload(false);} catch(e){setError(errorMessage(e));}
    finally {setLoading(false);}
  },[api,id]);
  useEffect(()=>{void reload();},[reload]);
  const quality=product ? productQuality(product) : null;
  const governance=product ? extractProductGovernanceMeta(product) : null;
  const capabilities=product ? resolveProductEditPermissions(product, inventoryPolicy, {canManage, canEditPrices, canPublish}) : null;
  const effectiveCanEditPrices = Boolean(capabilities?.canEditPrices);
  const effectiveCanEditB2bPrices = Boolean(capabilities?.canEditB2bPrices);
  const effectiveCanPublish = Boolean(capabilities?.canPublish);
  const effectiveCanEditMaster = Boolean(capabilities?.canEditMasterAndFulfilment);

  async function inspectActivePromotions(){
    if(!product||promoLoading)return;
    setPromoLoading(true);setError('');
    try{
      const skus=new Set([product.masterData.staged.masterVariant,...product.masterData.staged.variants].map(v=>v.sku).filter((s):s is string=>Boolean(s)));
      const page=await api<{results?:Array<{id:string;key?:string;name?:Record<string,string>;predicate?:string;isActive?:boolean;value?:{type?:string;permyriad?:number;money?:Array<{currencyCode:string;centAmount:number}>}}>}>('product-discounts?where=isActive%3Dtrue&limit=25');
      const matched=(page.results||[]).filter(d=>{
        const pred=String(d.predicate||'');
        if(!pred)return false;
        return [...skus].some(s=>pred.includes(s))||(!pred.includes('sku')&&pred.includes('true'));
      }).map(d=>{
        const moneySummary=Array.isArray(d.value?.money)&&d.value!.money.length
          ? d.value!.money.map(m=>`-${m.currencyCode} ${(m.centAmount/100).toFixed(2)}`).join(' / ')
          : typeof d.value?.permyriad==='number'
            ? `-${(d.value.permyriad/100).toFixed(1)}%`
            : d.value?.type||'Active discount';
        return {id:d.id,key:d.key,name:localized(d.name)||d.key||d.id,summary:moneySummary,predicate:d.predicate};
      });
      setPromotions(matched);
    }catch(e){setError(errorMessage(e));}
    finally{setPromoLoading(false);}
  }

  async function togglePropertyCuratedAssortment(include:boolean){
    if(!product||!capabilities?.canToggleCuratedAssortment||!capabilities.curatedSelectionKey||saving.current||busy)return;
    const skus=[product.masterData.staged.masterVariant,...product.masterData.staged.variants].map(v=>v.sku).filter((s):s is string=>Boolean(s));
    if(!skus.length)return setError('Global product has no valid SKUs to assign.');
    saving.current=true;setBusy(true);setError('');setMessage('');
    try{
      const sel=await api<{id:string;version:number;key?:string}>(`product-selections/key=${encodeURIComponent(capabilities.curatedSelectionKey)}`);
      const action=include
        ? {action:'addProduct',product:{typeId:'product',id:product.id},variantSelection:{type:'includeOnly',skus}}
        : {action:'removeProduct',product:{typeId:'product',id:product.id}};
      await api(`product-selections/key=${encodeURIComponent(capabilities.curatedSelectionKey)}`,{version:sel.version,actions:[action]});
      setMessage(include
        ? `已将全球商品 SKU (${skus.join(', ')}) 加入本酒店精选目录 ${capabilities.curatedSelectionKey}（零商品复制，保留全球统一价格与促销）。`
        : `已将全球商品 SKU (${skus.join(', ')}) 从本酒店精选目录 ${capabilities.curatedSelectionKey} 移除（不影响全球站及其他酒店站点）。`);
    }catch(e){setError(errorMessage(e));}
    finally{saving.current=false;setBusy(false);}
  }

  async function saveMasterAndFulfilment(){
    if(!product||!effectiveCanEditMaster||saving.current||busy)return;
    if(!draftNameEn.trim())return setError('Product English name is required.');
    if(!draftMethods.length)return setError('Select at least one eligible fulfilment method for this SKU.');
    saving.current=true;setBusy(true);setError('');setMessage('');
    try{
      const fresh=await api<Product>(`products/${id}`);
      if(fresh.version!==product.version)throw new Error('Product version changed. Refresh and review again.');
      const allVars=[fresh.masterData.staged.masterVariant,...fresh.masterData.staged.variants];
      const targetVar=allVars.find(v=>String(v.id)===selected)||allVars[0];
      const actions:Array<Record<string,unknown>>=[
        {action:'changeName',name:{...(fresh.masterData.staged.name||{}),en:draftNameEn.trim()},staged:true},
        {action:'setDescription',description:{...(fresh.masterData.staged.description||{}),en:draftDescEn.trim()},staged:true},
        {action:'setAttribute',variantId:targetVar.id,name:'eligibleFulfilmentMethods',value:[...new Set(draftMethods)],staged:true},
      ];
      const updated=await api<Product>(`products/${id}`,{version:fresh.version,actions});
      setProduct(updated);setLocalEditOpen(false);setPreview(false);setConfirmed(false);
      setMessage('Staged product details and SKU eligible fulfilment methods saved. Review changes below before publishing.');
    }catch(e){setError(errorMessage(e));setNeedsReload(true);}
    finally{saving.current=false;setBusy(false);}
  }
  async function publish() {
    if(!effectiveCanPublish || saving.current || !product || !quality?.readyToPublish || !preview || !confirmed || needsReload)return;
    saving.current=true;setBusy(true);setError('');setMessage('');
    try {
      const result=await api<Product>(`products/${id}`,{version:product.version,actions:[{action:'publish'}]});
      setProduct(result);setPreview(false);setConfirmed(false);setMessage('The reviewed version has been published. Refresh the native page to see it.');
    } catch(e){setError(errorMessage(e));setNeedsReload(true);setPreview(false);}
    finally {saving.current=false;setBusy(false);}
  }
  if(loading&&!product)return <LoadingSpinner/>;
  if(!product || !quality)return <><Notice error={error}/><SecondaryButton label="Reload Product" onClick={()=>void reload()}/></>;
  const staged=product.masterData.staged;
  const variants=[staged.masterVariant,...staged.variants];
  const current=variants.find(v=>String(v.id)===selected) || variants[0];
  const currentMeta=governance?.variants.find(v=>v.id===current?.id||v.sku===current?.sku);
  const nativeProductUrl=new URL(nativeUrl);nativeProductUrl.pathname=nativeProductUrl.pathname.split('/').slice(0,4).join('/');nativeProductUrl.search='';
  const quotaContext=(governance?.isPerishable&&currentMeta?.productQuota!==null&&currentMeta?.productQuota!==undefined&&current)
    ? {
        productId:product.id,
        productVersion:product.version,
        variantId:current.id,
        productQuota:currentMeta.productQuota,
        ownerStoreKey:governance.ownerStoreKey,
        canEditQuota:Boolean(capabilities?.canEditPerishableQuota),
        onProductUpdated:(updated:Product)=>{setProduct(updated);setPreview(false);setConfirmed(false);},
      }
    : undefined;
  return <Spacings.Stack scale="l">
    <Notice error={error} message={message}/>
    {capabilities?.governanceBanner && <ContentNotification type="info">{capabilities.governanceBanner}</ContentNotification>}
    <Text.Subheadline as="h4">{localized(staged.name)}</Text.Subheadline>
    <Text.Detail>Version {product.version} · {product.masterData.published?'Published':'Unpublished'} · {product.masterData.hasStagedChanges?'Staged Changes':'No Staged Changes'}{governance?.productOrigin?` · Origin: ${governance.productOrigin}${governance.ownerStoreKey?` (${governance.ownerStoreKey})`:''}`:''}</Text.Detail>
    <Spacings.Inline><SecondaryButton label="Refresh Data" isDisabled={busy||loading} onClick={()=>void reload()}/><NativeLink url={nativeProductUrl.href} label="Open Native Product"/></Spacings.Inline>
    <Section title="Product Master, Fulfilment &amp; Promotion Governance（商品详情、履约与促销治理 · Step 1 / Step 2）">
      <Text.Body>
        Product Type: <code>{product.productType?.obj?.key || product.productType?.id || 'Standard'}</code> · Current SKU: <code>{current?.sku || 'No SKU'}</code> · Governance Status: <strong>{effectiveCanEditMaster ? 'Editable (Owner)' : 'Read-Only (Locked)'}</strong>
      </Text.Body>
      <Text.Detail>Description: {localized(staged.description) || 'No description'} · Primary Image: {current?.images?.[0]?.url || 'No image'} · Eligible Fulfilment Methods: {currentMeta?.eligibleFulfilmentMethods?.length ? currentMeta.eligibleFulfilmentMethods.join(', ') : 'Default'}</Text.Detail>
      <Spacings.Inline alignItems="center">
        <SecondaryButton label={promoLoading ? 'Loading Promotions…' : '查看关联商品促销活动 (Active Promotions)'} isDisabled={busy||loading||promoLoading} onClick={()=>void inspectActivePromotions()}/>
        <Text.Detail>Promotions Governance: {capabilities?.isPropertyAdminView ? 'Read-Only（酒店管理员无法篡改或覆盖全球促销活动）' : effectiveCanEditPrices ? 'Global Admin Managed (Native Product Discounts)' : 'Read-Only'}</Text.Detail>
      </Spacings.Inline>
      {promotions!==null&&(promotions.length?<Spacings.Stack scale="xs">
        {promotions.map(p=><ContentNotification key={p.id} type="info">{p.name}{p.key?` (${p.key})`:''} · Discount: {p.summary}{p.predicate?` · Predicate: ${p.predicate}`:''} · {capabilities?.isPropertyAdminView?'只读（全球统一促销，分站不可修改）':'Active'}</ContentNotification>)}
      </Spacings.Stack>:<Text.Detail>当前 SKU 暂无匹配的生效 ProductDiscount 促销规则。</Text.Detail>)}
    </Section>
    {capabilities?.canToggleCuratedAssortment&&capabilities.curatedSelectionKey&&<Section title="Property Curated Assortment（本站全球商品选品 · Req 004）">
      <Text.Body>酒店管理员可独立勾选或移除要在自家酒店站点展示销售的全球商品（目标选集：<code>{capabilities.curatedSelectionKey}</code>），全程不复制商品记录，也不覆盖全球价格或促销。</Text.Body>
      <Spacings.Inline>
        <PrimaryButton label={`加入本站精选目录 (${capabilities.curatedSelectionKey})`} isDisabled={busy||loading} onClick={()=>void togglePropertyCuratedAssortment(true)}/>
        <SecondaryButton label={`从本站精选目录移除`} isDisabled={busy||loading} onClick={()=>void togglePropertyCuratedAssortment(false)}/>
      </Spacings.Inline>
    </Section>}
    {effectiveCanEditMaster&&<Section title="Product Content &amp; SKU Fulfilment Governance（Req 003 / 005 / 008）">
      {!localEditOpen?<SecondaryButton label="Edit Staged Details &amp; SKU Fulfilment Methods" isDisabled={busy||loading||needsReload} onClick={()=>{
        setDraftNameEn(staged.name?.en||localized(staged.name));
        setDraftDescEn(staged.description?.en||localized(staged.description));
        setDraftMethods(currentMeta?.eligibleFulfilmentMethods?.length?[...currentMeta.eligibleFulfilmentMethods]:['HomeDelivery']);
        setLocalEditOpen(true);
      }}/>:<Spacings.Stack scale="s">
        <input name="staged-name-en" aria-label="English Name" value={draftNameEn} disabled={busy} onChange={e=>setDraftNameEn(e.target.value)} style={{padding:8,width:'100%'}}/>
        <textarea name="staged-desc-en" aria-label="English Description" value={draftDescEn} disabled={busy} rows={3} onChange={e=>setDraftDescEn(e.target.value)} style={{padding:8,width:'100%'}}/>
        <Spacings.Inline alignItems="center">
          <Text.Detail>SKU <code>{current?.sku}</code> Eligible Fulfilment Methods:</Text.Detail>
          {ELIGIBLE_FULFILMENT_METHODS.map(m=><label key={m}><input type="checkbox" checked={draftMethods.includes(m)} disabled={busy} onChange={e=>setDraftMethods(prev=>e.target.checked?[...new Set([...prev,m])]:prev.filter(x=>x!==m))}/> {m}</label>)}
        </Spacings.Inline>
        <Spacings.Inline>
          <PrimaryButton label="Save Staged Content &amp; Fulfilment" isDisabled={busy||!draftNameEn.trim()||!draftMethods.length} onClick={()=>void saveMasterAndFulfilment()}/>
          <SecondaryButton label="Cancel" isDisabled={busy} onClick={()=>setLocalEditOpen(false)}/>
        </Spacings.Inline>
      </Spacings.Stack>}
    </Section>}
    <ProductOperationsDetail product={product}/>
    <PricePanel product={product} canManage={effectiveCanEditPrices} canManageB2b={effectiveCanEditB2bPrices} disabled={busy||loading||needsReload} onBusyChange={setBusy} onChanged={result=>{setProduct(result);setPreview(false);setConfirmed(false);}} nativeUrl={product.priceMode==='Standalone'?new URL(`/${nativeProductUrl.pathname.split('/')[1]}/standalone-prices`,nativeProductUrl.origin).href:nativeProductUrl.href}/>
    <Section title="Product Quality & Publishing">
      <Text.Body>Review staged names, descriptions, images, SKUs and prices for this product before publishing.</Text.Body>
      {quality.issues.length ? quality.issues.map((issue,i)=><ContentNotification key={issue.code+i} type={issue.severity}>{issue.message}</ContentNotification>) : <ContentNotification type="success">All current checks passed.</ContentNotification>}
      <Text.Subheadline as="h4">Published / Staged Differences（{quality.diffs.length}）</Text.Subheadline>
      {quality.diffs.length ? quality.diffs.map(diff=><details key={diff.field}><summary>{diff.field}</summary><Text.Detail>Published</Text.Detail><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{diff.current}</pre><Text.Detail>Staged</Text.Detail><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{diff.staged}</pre></details>) : <Text.Body>No content differences detected.</Text.Body>}
      {!effectiveCanPublish&&<Text.Detail>{capabilities?.isPropertyAdminView ? '分站管理员不可发布或覆盖非本酒店专属商品内容。' : governance?.productOrigin==='property' ? '酒店专属商品仅由归属酒店管理员发布维护。' : 'Publication requires the separate Publishing permission.'}</Text.Detail>}
      {!preview ? <PrimaryButton label="Review Publication" isDisabled={!effectiveCanPublish||busy||loading||needsReload||!quality.readyToPublish||(!product.masterData.hasStagedChanges&&product.masterData.published)} onClick={()=>{setPreview(true);setConfirmed(false);}}/> : <Spacings.Stack scale="m">
        <ContentNotification type="warning">Publish version {product.version} with all staged changes, including the {quality.diffs.length} differences above. This affects storefront product content.</ContentNotification>
        <label><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/> I have reviewed all changes and warnings and confirm publication.</label>
        <Spacings.Inline><PrimaryButton label={busy?'Publishing…':'Confirm Publication'} isDisabled={!effectiveCanPublish||busy||!confirmed} onClick={()=>void publish()}/><SecondaryButton label="Cancel" isDisabled={busy} onClick={()=>setPreview(false)}/></Spacings.Inline>
      </Spacings.Stack>}
    </Section>
    {mode==='all'&&<Section title="WMS · SKU Warehouse Inventory">
      <Text.Body>View Supply Channel inventory and correct on-stock quantities. Receiving, bins, batches and picking remain warehouse operations.</Text.Body>
      <SelectField title="Current Variant" name="variant" value={String(current?.id || '')} options={variants.map(v=>({value:String(v.id),label:v.sku || `Variant ${v.id} · No SKU`}))} onChange={event=>setSelected(typeof event.target.value==='string'?event.target.value:'')}/>
      <Text.Body>Fulfilment Warehouse: {configuredPrimaryWarehouse(staged.masterVariant.attributes).label}</Text.Body>
      {current?.sku ? <InventoryPanel key={`${current.sku}:${quotaContext?.productQuota??'stock'}`} sku={current.sku} canManage={canManage} perishableQuotaMeta={quotaContext} {...inventoryPolicy}/> : <ContentNotification type="warning">This variant has no SKU; inventory cannot be queried.</ContentNotification>}
    </Section>}
  </Spacings.Stack>;
}
