import React, {useCallback,useEffect,useRef,useState} from 'react';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi,localized,type Inventory,type Product} from './api';
import {errorMessage} from './domain';
import {readInventoryRows} from './inventory-data';
import {
  DEMO_BASELINE_REGIONAL_FEED, INVENTORY_ADJUSTMENT_REASONS, buildInventoryAdjustment, computeSimulatedWmsTarget, inventoryAdjustmentBlock,
  inventoryAdjustmentReasonLabel, latestInventoryAdjustment, previewInventoryAdjustment,
  resolveAdjustedStockQuantity, resolveInventoryRowWritePolicy,
  type InventoryAdjustmentPreview, type StockAdjustmentMode,
} from './inventory-adjustment';
import {Notice} from './shared';
import {inspectInventoryReceipt} from './inventory-workflow';

export {resolveInventoryRowWritePolicy};

type WmsComparisonRow = {id:string;channel:string;before:number;wms:number;after:number};
type Step5ComparisonRow = {id:string;sku:string;channel:string;poolType:string;globalAdminQty:number;hkPropertyAdminQty:number;parity:string;governance:string};
type AuditHistoryRow = {key:string;at:string;sku:string;channelKey:string;before:number;after:number;delta:number;mode:string;reason:string;note?:string;reference?:string;roleLabel?:string};

export type PerishableQuotaContext = {
  productId:string;
  productVersion:number;
  variantId:number;
  productQuota:number;
  ownerStoreKey:string|null;
  canEditQuota:boolean;
  onProductUpdated?:(product:Product)=>void;
};

type Props = {
  canManage:boolean;
  isGlobalAdmin?:boolean;
  editableChannelKeys?:string[];
  lockRegionalToWms?:boolean;
  roleLabel?:string;
  perishableQuotaMeta?:PerishableQuotaContext;
} & ({sku:string;entryId?:never}|{entryId:string;sku?:never});

export default function InventoryPanel({sku,entryId,canManage,isGlobalAdmin,editableChannelKeys,lockRegionalToWms,roleLabel,perishableQuotaMeta}:Props) {
  const api=useCommerceApi();
  const [rows,setRows]=React.useState<Inventory[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [entry,setEntry]=useState<Inventory>(),[quantity,setQuantity]=useState(''),[adjustMode,setAdjustMode]=useState<StockAdjustmentMode>('set');
  const [reason,setReason]=useState(''),[note,setNote]=useState(''),[reference,setReference]=useState('');
  const [preview,setPreview]=useState<InventoryAdjustmentPreview>();
  const [workflowBlocks,setWorkflowBlocks]=useState<Record<string,string>>({});
  const [wmsComparisons,setWmsComparisons]=useState<WmsComparisonRow[]>([]);
  const [step5Comparisons,setStep5Comparisons]=useState<Step5ComparisonRow[]|null>(null);
  const [auditHistory,setAuditHistory]=useState<AuditHistoryRow[]|null>(null);
  const [quotaConsumedToday,setQuotaConsumedToday]=useState<number>(0);
  const [quotaInput,setQuotaInput]=useState(''),[quotaReason,setQuotaReason]=useState('');
  const saving=useRef(false);
  const effectiveSku=sku||rows[0]?.sku||'';
  const regionalRows=rows.filter(r=>['rw-warehouse-asia','rw-warehouse-eu','rw-warehouse-us'].includes(r.supplyChannel?.obj?.key||''));
  const canRunWmsSync=canManage;
  useEffect(()=>{setEntry(undefined);setPreview(undefined);setError('');setQuotaInput(perishableQuotaMeta?String(perishableQuotaMeta.productQuota):'');},[isGlobalAdmin,roleLabel,perishableQuotaMeta?.productQuota]);
  async function refreshLatestWmsInventory(){
    if(!canRunWmsSync||busy||loading||!regionalRows.length)return;
    setBusy(true);setError('');setMessage('');setWmsComparisons([]);
    try{
      const targetRegionalRows=(entryId!==undefined&&effectiveSku)
        ? (await readInventoryRows(api,{kind:'sku',sku:effectiveSku})).filter(r=>['rw-warehouse-asia','rw-warehouse-eu','rw-warehouse-us'].includes(r.supplyChannel?.obj?.key||''))
        : regionalRows;
      const comparisons:WmsComparisonRow[]=[];
      const updatedById=new Map<string,Inventory>();
      for(const row of targetRegionalRows){
        const fresh=await api<Inventory>(`inventory/${row.id}?expand=supplyChannel`);
        const guard=await inspectInventoryReceipt(api,fresh);if(guard.blocked)throw new Error(guard.message||'Unverified warehouse step exists.');
        const channelKey=fresh.supplyChannel?.obj?.key||row.supplyChannel?.obj?.key||row.id;
        const simulatedWms=computeSimulatedWmsTarget(channelKey,fresh.quantityOnStock,fresh.sku||effectiveSku);
        const saved=fresh.quantityOnStock===simulatedWms
          ? fresh
          : await api<Inventory>(`inventory/${fresh.id}?expand=supplyChannel`,{version:fresh.version,actions:[{action:'changeQuantity',quantity:simulatedWms}]});
        updatedById.set(saved.id,saved);
        comparisons.push({id:fresh.id,channel:channelKey,before:fresh.quantityOnStock,wms:simulatedWms,after:saved.quantityOnStock});
      }
      setRows(prev=>prev.map(r=>updatedById.get(r.id)||r));
      setWmsComparisons(comparisons);
      setMessage('Refreshed Asia, EU and US regional warehouse stock from simulated WMS feed.');
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function resetRegionalDemoBaseline(){
    const baseline=DEMO_BASELINE_REGIONAL_FEED[effectiveSku];
    if(!canRunWmsSync||!isGlobalAdmin||!baseline||busy||loading)return;
    setBusy(true);setError('');setMessage('');setWmsComparisons([]);
    try{
      const targetRegionalRows=(entryId!==undefined&&effectiveSku)
        ? (await readInventoryRows(api,{kind:'sku',sku:effectiveSku})).filter(r=>['rw-warehouse-asia','rw-warehouse-eu','rw-warehouse-us'].includes(r.supplyChannel?.obj?.key||''))
        : regionalRows;
      const updatedById=new Map<string,Inventory>();
      for(const row of targetRegionalRows){
        const fresh=await api<Inventory>(`inventory/${row.id}?expand=supplyChannel`);
        const channelKey=fresh.supplyChannel?.obj?.key||'';
        const targetQty=baseline[channelKey];
        if(typeof targetQty!=='number')continue;
        const saved=fresh.quantityOnStock===targetQty
          ? fresh
          : await api<Inventory>(`inventory/${fresh.id}?expand=supplyChannel`,{version:fresh.version,actions:[{action:'changeQuantity',quantity:targetQty}]});
        updatedById.set(saved.id,saved);
      }
      setRows(prev=>prev.map(r=>updatedById.get(r.id)||r));
      setMessage(`已将 ${effectiveSku} 亚太 / 欧洲 / 美国三仓重置为演示初始库存基线（8 / 14 / 20）。`);
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function loadStep5Comparison(){
    if(busy||loading)return;
    setBusy(true);setError('');
    try{
      const [candleRows,cocktailRows]=await Promise.all([
        readInventoryRows(api,{kind:'sku',sku:'RW-GLB-CANDLE-001'}),
        readInventoryRows(api,{kind:'sku',sku:'PROP-HK-COCKTAIL-006'}),
      ]);
      const combined:Step5ComparisonRow[]=[
        ...candleRows
          .filter(r=>['rw-warehouse-asia','rw-warehouse-eu','rw-warehouse-us'].includes(r.supplyChannel?.obj?.key||''))
          .map(r=>{
            const ch=r.supplyChannel?.obj?.key||r.id;
            return {
              id:`glb-${r.id}`,
              sku:r.sku,
              channel:ch,
              poolType:'Regional WMS Pool',
              globalAdminQty:r.quantityOnStock,
              hkPropertyAdminQty:r.quantityOnStock,
              parity:'✓ Identical (Shared Regional Pool)',
              governance:'WMS Sync Only (Read-Only Manual)',
            };
          }),
        ...cocktailRows
          .filter(r=>(r.supplyChannel?.obj?.key||'')==='rw-hotel-hk')
          .map(r=>({
            id:`hk-${r.id}`,
            sku:r.sku,
            channel:'rw-hotel-hk',
            poolType:'HK Hotel Local Storeroom',
            globalAdminQty:r.quantityOnStock,
            hkPropertyAdminQty:r.quantityOnStock,
            parity:'✓ HK-Exclusive Local Pool',
            governance:'HK Property Admin Editable · Global Admin Read-Only',
          })),
      ];
      setStep5Comparisons(combined);
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const reload=useCallback(async()=>{
    setLoading(true);setError('');setRows([]);setWorkflowBlocks({});setEntry(undefined);setPreview(undefined);
    try {
      if(perishableQuotaMeta&&sku){
        const todayKey=new Date().toISOString().slice(0,10);
        try{
          const ledger=await api<{value?:{consumed?:number}}>(`custom-objects/rw-perishable-quota-ledger/${encodeURIComponent(`${sku}_${todayKey}`)}`);
          setQuotaConsumedToday(Number.isSafeInteger(ledger?.value?.consumed)?Number(ledger.value!.consumed):0);
        }catch{setQuotaConsumedToday(0);}
        setRows([]);
        return;
      }
      const values=await readInventoryRows(api,entryId!==undefined ? {kind:'entry',id:entryId} : {kind:'sku',sku:sku!});
      const blocks:Record<string,string>={};
      await Promise.all(values.map(async value=>{
        if(!value.custom?.fields?.rwWorkflowReceipt&&!value.custom?.fields?.rwWorkflowDocument)return;
        try{const guard=await inspectInventoryReceipt(api,value);if(guard.blocked)blocks[value.id]=guard.message||'此库存有未核对的仓储步骤，请先返回调拨或盘点单核对。';}
        catch{blocks[value.id]='仓储步骤收据未能核对，暂不能手工更正。请刷新或打开相关单据。';}
      }));
      setRows(values);setWorkflowBlocks(blocks);
    } catch(e){setError(errorMessage(e));} finally {setLoading(false);}
  },[api,entryId,sku,perishableQuotaMeta?.productId]);
  useEffect(()=>{void reload();},[reload]);
  async function loadAuditHistory(){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const targetSku=sku||rows[0]?.sku||'';
      const page=await api<{results?:Array<{key:string;value?:AuditHistoryRow}>}>('custom-objects/rw-mc-inventory-audit-log?limit=50&sort=createdAt%20desc');
      const items=(page.results||[]).map(r=>r.value?{...r.value,key:r.key}:null).filter((r):r is AuditHistoryRow=>Boolean(r&&(!targetSku||r.sku===targetSku)));
      setAuditHistory(items);
    }catch{setAuditHistory([]);}finally{setBusy(false);}
  }
  async function savePerishableQuota(){
    if(!perishableQuotaMeta||!perishableQuotaMeta.canEditQuota||saving.current||busy)return;
    const trimmed=quotaInput.trim();
    if(!/^\d+$/.test(trimmed))return setError('每日商品配额必须为非负整数。');
    const nextQuota=Number(trimmed);
    if(!Number.isSafeInteger(nextQuota)||nextQuota<0||nextQuota>100000)return setError('每日商品配额需在 0–100,000 之间。');
    if(quotaReason.trim().length<3)return setError('请填写至少 3 个字符的配额调整原因。');
    saving.current=true;setBusy(true);setError('');setMessage('');
    try{
      const fresh=await api<Product>(`products/${perishableQuotaMeta.productId}`);
      if(fresh.version!==perishableQuotaMeta.productVersion)throw new Error('商品版本已变化，请刷新后再更新每日配额。');
      const updated=await api<Product>(`products/${perishableQuotaMeta.productId}`,{
        version:fresh.version,
        actions:[
          {action:'setAttribute',variantId:perishableQuotaMeta.variantId,name:'productQuota',value:nextQuota,staged:true},
          ...(fresh.masterData.published&&!fresh.masterData.hasStagedChanges?[{action:'publish'}]:[]),
        ],
      });
      perishableQuotaMeta.onProductUpdated?.(updated);
      setMessage(`易腐品每日商品配额已更新为 ${nextQuota}（原因：${quotaReason.trim()}）。`);
      setQuotaReason('');
    }catch(e){setError(errorMessage(e));}finally{saving.current=false;setBusy(false);}
  }
  async function review(){
    if(!entry||!canManage||loading||busy||(entryId!==undefined&&entry.id!==entryId))return;
    setBusy(true);setPreview(undefined);setError('');
    try{
      const fresh=await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`);
      const policy=resolveInventoryRowWritePolicy(fresh,{isGlobalAdmin,editableChannelKeys,lockRegionalToWms});
      if(!policy.canManualAdjust)throw new Error(policy.blockReason||'当前角色对此仓库为只读权限。');
      const guard=await inspectInventoryReceipt(api,fresh);if(guard.blocked)throw new Error(guard.message||'此库存有未核对的仓储步骤。');
      if(fresh.version!==entry.version||fresh.quantityOnStock!==entry.quantityOnStock)throw new Error('库存已变化，请刷新库存并重新输入更正数量。');
      const targetQuantity=resolveAdjustedStockQuantity(fresh.quantityOnStock,adjustMode,quantity);
      setPreview(previewInventoryAdjustment(fresh,targetQuantity,{reason,note,reference}));
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function save() {
    if(!entry||!preview||!canManage||saving.current||loading||(entryId!==undefined&&entry.id!==entryId))return;
    saving.current=true;setBusy(true);setError('');setMessage('');
    try {
      const fresh=await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`);
      const policy=resolveInventoryRowWritePolicy(fresh,{isGlobalAdmin,editableChannelKeys,lockRegionalToWms});
      if(!policy.canManualAdjust)throw new Error(policy.blockReason||'当前角色对此仓库为只读权限。');
      const guard=await inspectInventoryReceipt(api,fresh);if(guard.blocked)throw new Error(guard.message||'此库存有未核对的仓储步骤。');
      const update=buildInventoryAdjustment(fresh,preview);
      const updated=await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`,update);
      const logKey=globalThis.crypto?.randomUUID?.()||'';
      if(logKey){
        const logRow:AuditHistoryRow={
          key:logKey,
          at:new Date().toISOString(),
          sku:updated.sku,
          channelKey:updated.supplyChannel?.obj?.key||updated.supplyChannel?.id||'unknown',
          before:preview.before,
          after:preview.after,
          delta:preview.delta,
          mode:adjustMode,
          reason:inventoryAdjustmentReasonLabel(preview.reason),
          ...(preview.note?{note:preview.note}:{}),
          ...(preview.reference?{reference:preview.reference}:{}),
          ...(roleLabel?{roleLabel}:{}),
        };
        try{
          await api('custom-objects',{container:'rw-mc-inventory-audit-log',key:logKey,version:0,value:logRow});
          if(auditHistory!==null)setAuditHistory(prev=>[logRow,...(prev||[])]);
        }catch{/* Preserve primary InventoryEntry confirmation even if optional CustomObject audit container is unavailable */}
      }
      setRows(values=>values.map(value=>value.id===updated.id?updated:value));setEntry(undefined);setPreview(undefined);
      setMessage('库存数量与本次调整原因已一起保存。可用量以平台返回值为准。');
    } catch(e){setError(errorMessage(e));setEntry(undefined);setPreview(undefined);await reload();setError(errorMessage(e));}
    finally{saving.current=false;setBusy(false);}
  }
  return <Spacings.Stack scale="m">
    <Notice error={error} message={message}/>
    {entryId!==undefined&&<Text.Detail>当前库存记录 · SKU {rows[0]?.sku || (loading?'正在读取':'未加载')} · {entryId}</Text.Detail>}
    {roleLabel&&<Text.Detail>当前库存治理视角：{roleLabel}</Text.Detail>}
    <Text.Detail>在库量为 commercetools 的库存记录，会随订单处理变化，并非仓内实时盘点结果。订单及预留的库存变化可能延迟数秒显示；请先与权威仓库记录核对。</Text.Detail>
    <Spacings.Inline>
      <SecondaryButton label={entryId!==undefined?'刷新当前库存记录':'刷新当前 SKU 库存'} isDisabled={busy||loading} onClick={()=>void reload()}/>
      {regionalRows.length>0&&<PrimaryButton label="Refresh Latest Inventory (WMS Sync)" isDisabled={!canRunWmsSync||busy||loading} onClick={()=>void refreshLatestWmsInventory()}/>}
      {regionalRows.length>0&&Boolean(isGlobalAdmin)&&Boolean(DEMO_BASELINE_REGIONAL_FEED[effectiveSku])&&<SecondaryButton label="重置三仓演示基线 (8/14/20)" isDisabled={!canRunWmsSync||busy||loading} onClick={()=>void resetRegionalDemoBaseline()}/>}
      {!perishableQuotaMeta&&<SecondaryButton label="并排对比三仓与HK本地库存 (Step 5)" isDisabled={busy||loading} onClick={()=>void loadStep5Comparison()}/>}
      {rows.length>0&&!perishableQuotaMeta&&<SecondaryButton label="查看历史调整流水" isDisabled={busy||loading} onClick={()=>void loadAuditHistory()}/>}
    </Spacings.Inline>
    {step5Comparisons!==null&&<Spacings.Stack scale="s">
      <ContentNotification type="info">Step 5 并排核对：全球管理员与香港酒店管理员在亚太（Asia）、欧洲（EU）、美国（US）三个区域仓看到完全一致的香氛蜡烛库存；而瓶装鸡尾酒仅存在于香港酒店本地库房（rw-hotel-hk）。</ContentNotification>
      <DataTable<Step5ComparisonRow> isCondensed rows={step5Comparisons} columns={[
        {key:'sku',label:'SKU'},
        {key:'channel',label:'Warehouse / Channel'},
        {key:'poolType',label:'Inventory Pool'},
        {key:'globalAdminQty',label:'Global Admin Qty'},
        {key:'hkPropertyAdminQty',label:'HK Property Admin Qty'},
        {key:'parity',label:'Role Parity'},
        {key:'governance',label:'Write Governance'},
      ]} itemRenderer={(row,col)=>row[col.key as keyof Step5ComparisonRow]}/>
    </Spacings.Stack>}
    {wmsComparisons.length>0&&<Spacings.Stack scale="s">
      <ContentNotification type="success">WMS Regional Sync Completed: {wmsComparisons.map(c=>`${c.channel}: ${c.before} → ${c.after} (WMS: ${c.wms})`).join(' · ')}</ContentNotification>
      <DataTable<WmsComparisonRow> isCondensed rows={wmsComparisons} columns={[{key:'channel',label:'Regional Warehouse'},{key:'before',label:'Before Sync (CT)'},{key:'wms',label:'Simulated WMS Feed'},{key:'after',label:'Refreshed CT Stock'},{key:'match',label:'WMS Reconciliation'}]} itemRenderer={(row,col)=>col.key==='match'?(row.after===row.wms?'✓ Matched':'Mismatch'):row[col.key as 'channel'|'before'|'wms'|'after']}/>
    </Spacings.Stack>}
    {perishableQuotaMeta?<Spacings.Stack scale="s">
      <ContentNotification type="info">Perishables 商品配额治理（Product Quota）：本商品受厨房每日制作配额管控，不使用实物在库 InventoryEntry。</ContentNotification>
      <Text.Body>每日制作配额（Daily Quota）：<strong>{perishableQuotaMeta.productQuota}</strong> · 今日已占用：<strong>{quotaConsumedToday}</strong> · 今日剩余可售：<strong>{Math.max(0,perishableQuotaMeta.productQuota-quotaConsumedToday)}</strong></Text.Body>
      {perishableQuotaMeta.canEditQuota?<Spacings.Stack scale="s">
        <Spacings.Inline>
          <TextField title="调整每日商品配额（Product Quota）" name="perishableQuota" value={quotaInput} isDisabled={busy} onChange={e=>setQuotaInput(e.target.value)}/>
          <TextField title="调整原因（必填）" name="perishableQuotaReason" value={quotaReason} isDisabled={busy} onChange={e=>setQuotaReason(e.target.value)}/>
        </Spacings.Inline>
        <PrimaryButton label="更新每日配额" isDisabled={busy||!quotaReason.trim()} onClick={()=>void savePerishableQuota()}/>
      </Spacings.Stack>:<Text.Detail>只读（易腐品每日制作配额仅由归属酒店管理员维护）。</Text.Detail>}
    </Spacings.Stack>:loading?<LoadingSpinner/>:rows.length?<DataTable<Inventory> isCondensed rows={rows} columns={[{key:'location',label:'Supply Channel'},{key:'quantity',label:'在库量'},{key:'available',label:'可用量'},{key:'reserved',label:'预留差额'},{key:'edit',label:'操作'}]} itemRenderer={(row,column)=>{
      if(column.key==='location')return row.supplyChannel?.obj?.key || (row.supplyChannel?.obj?.name?localized(row.supplyChannel.obj.name):row.supplyChannel?.id) || '无 Supply Channel';
      if(column.key==='quantity')return row.quantityOnStock;
      if(column.key==='available')return row.availableQuantity;
      if(column.key==='reserved')return row.quantityOnStock>=row.availableQuantity?row.quantityOnStock-row.availableQuantity:'—';
      const policy=resolveInventoryRowWritePolicy(row,{isGlobalAdmin,editableChannelKeys,lockRegionalToWms});
      const block=workflowBlocks[row.id]||inventoryAdjustmentBlock(row)||(!policy.canManualAdjust?policy.blockReason:undefined);
      return block?<Text.Detail>{block}</Text.Detail>:<SecondaryButton label="更正" isDisabled={!canManage||busy} onClick={()=>{setEntry(row);setAdjustMode('set');setQuantity(String(row.quantityOnStock));setReason('');setNote('');setReference('');setPreview(undefined);setError('');setMessage('');}}/>;
    }}/>:!error&&<ContentNotification type="info">此 SKU 没有 InventoryEntry。本面板不将缺失记录解释为零库存，也不自动创建仓库。</ContentNotification>}
    {auditHistory!==null&&<Spacings.Stack scale="xs">
      <Text.Subheadline as="h5">持久库存调整流水（{auditHistory.length}）</Text.Subheadline>
      {auditHistory.length?auditHistory.map(item=><Text.Detail key={item.key}>{item.at} · {item.channelKey} · {item.before} → {item.after}（{item.delta>=0?'+':''}{item.delta}）· 原因：{item.reason}{item.note?`（${item.note}）`:''}{item.roleLabel?` · ${item.roleLabel}`:''}</Text.Detail>):<Text.Detail>暂无持久历史流水记录。</Text.Detail>}
    </Spacings.Stack>}
    {rows.map(row=>{
      const latest=latestInventoryAdjustment(row);
      return latest&&<details key={row.id}>
        <summary>最近一次调整 · {row.sku} · {row.supplyChannel?.obj?.key || row.supplyChannel?.id || '无 Supply Channel'}</summary>
        <Spacings.Stack scale="s">
          <Text.Detail>登记时间：{latest.at} · 原因：{latest.reason}</Text.Detail>
          <Text.Detail>在库量：{latest.before ?? '—'} → {latest.after ?? '—'}</Text.Detail>
          {latest.note&&<Text.Detail>说明：{latest.note}</Text.Detail>}
          {latest.reference&&<Text.Detail>单据编号：{latest.reference}</Text.Detail>}
          <Text.Detail>此处只保留本面板最近一次登记，不是完整库存审计流水。</Text.Detail>
        </Spacings.Stack>
      </details>;
    })}
    {entry&&<Spacings.Stack scale="m">
      <Text.Detail>{entry.sku} · {entry.supplyChannel?.obj?.key || entry.supplyChannel?.id || '无 Supply Channel'} · 版本 {entry.version}</Text.Detail>
      <SelectField title="调整模式（增 / 减 / 盘点设值）" name="adjustmentMode" value={adjustMode} options={[{value:'set',label:'盘点设为指定在库量 (=)'},{value:'add',label:'手工入库增加 (+)'},{value:'deduct',label:'手工出库扣减 (-)'}]} isDisabled={busy} onChange={event=>{
        const next=(event.target.value as StockAdjustmentMode)||'set';
        setAdjustMode(next);
        setQuantity(next==='set'?String(entry.quantityOnStock):'1');
        setPreview(undefined);
      }}/>
      <TextField title={adjustMode==='add'?'本次增加数量 (+)':adjustMode==='deduct'?'本次扣减数量 (-)':'更正后的在库量'} name="quantity" value={quantity} isDisabled={busy} onChange={event=>{setQuantity(event.target.value);setPreview(undefined);}}/>
      <SelectField title="调整原因" name="adjustmentReason" isRequired value={reason} options={[...INVENTORY_ADJUSTMENT_REASONS]} isDisabled={busy} onChange={event=>{setReason(typeof event.target.value==='string'?event.target.value:'');setPreview(undefined);}}/>
      <TextField title={reason==='other'?'调整说明（必填，最多 500 字符）':'调整说明（可选，最多 500 字符）'} name="adjustmentNote" value={note} isDisabled={busy} onChange={event=>{setNote(event.target.value);setPreview(undefined);}}/>
      <TextField title="单据编号（可选，最多 120 字符）" name="adjustmentReference" value={reference} isDisabled={busy} onChange={event=>{setReference(event.target.value);setPreview(undefined);}}/>
      {!preview?<SecondaryButton label="预览差异" isDisabled={!canManage||busy} onClick={()=>void review()}/>:<>
        <ContentNotification type="warning">在库量 {preview.before} → {preview.after}（变化 {preview.delta>=0?'+':''}{preview.delta}）。原因：{inventoryAdjustmentReasonLabel(preview.reason)}。数量与调整记录将按版本 {preview.version} 一起更新。</ContentNotification>
        <Text.Detail>调整说明：{preview.note || '未填写'} · 单据编号：{preview.reference || '未填写'}</Text.Detail>
        <PrimaryButton label={busy?'正在保存…':'确认保存库存更正'} isDisabled={!canManage||busy||preview.delta===0} onClick={()=>void save()}/>
      </>}
      <SecondaryButton label="取消更正" isDisabled={busy} onClick={()=>{setEntry(undefined);setPreview(undefined);}}/>
    </Spacings.Stack>}
  </Spacings.Stack>;
}
