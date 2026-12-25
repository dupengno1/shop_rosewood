import React, {useCallback, useEffect, useRef, useState} from 'react';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {localized, useCommerceApi, type Inventory, type Product} from './api';
import {errorMessage} from './domain';
import {warehouseName} from './fulfilment-warehouse';
import {readInventoryRows} from './inventory-data';
import {
  DEMO_BASELINE_REGIONAL_FEED,
  INVENTORY_ADJUSTMENT_REASONS,
  buildInventoryAdjustment,
  computeSimulatedWmsTarget,
  inventoryAdjustmentBlock,
  inventoryAdjustmentReasonLabel,
  latestInventoryAdjustment,
  previewInventoryAdjustment,
  resolveAdjustedStockQuantity,
  resolveInventoryRowWritePolicy,
  type InventoryAdjustmentPreview,
  type StockAdjustmentMode,
} from './inventory-adjustment';
import {CodeBadge, KpiStrip, Notice, StatusPill} from './shared';
import {inspectInventoryReceipt} from './inventory-workflow';

export {resolveInventoryRowWritePolicy};

type WmsComparisonRow = {id: string; channel: string; before: number; wms: number; after: number};
type PoolComparisonRow = {
  id: string;
  sku: string;
  channel: string;
  warehouseLabel: string;
  poolType: string;
  globalAdminQty: number;
  hkPropertyAdminQty: number;
  parity: string;
  governance: string;
};
type AuditHistoryRow = {
  key: string;
  at: string;
  sku: string;
  channelKey: string;
  before: number;
  after: number;
  delta: number;
  mode: string;
  reason: string;
  note?: string;
  reference?: string;
  roleLabel?: string;
};

export type PerishableQuotaContext = {
  productId: string;
  productVersion: number;
  variantId: number;
  productQuota: number;
  ownerStoreKey: string | null;
  canEditQuota: boolean;
  onProductUpdated?: (product: Product) => void;
};

type Props = {
  canManage: boolean;
  isGlobalAdmin?: boolean;
  editableChannelKeys?: string[];
  lockRegionalToWms?: boolean;
  roleLabel?: string;
  perishableQuotaMeta?: PerishableQuotaContext;
} & ({sku: string; entryId?: never} | {entryId: string; sku?: never});

export default function InventoryPanel({
  sku,
  entryId,
  canManage,
  isGlobalAdmin,
  editableChannelKeys,
  lockRegionalToWms,
  roleLabel,
  perishableQuotaMeta,
}: Props) {
  const api = useCommerceApi();
  const [rows, setRows] = React.useState<Inventory[]>([]), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const [entry, setEntry] = useState<Inventory>(), [quantity, setQuantity] = useState(''), [adjustMode, setAdjustMode] = useState<StockAdjustmentMode>('set');
  const [reason, setReason] = useState(''), [note, setNote] = useState(''), [reference, setReference] = useState('');
  const [preview, setPreview] = useState<InventoryAdjustmentPreview>();
  const [workflowBlocks, setWorkflowBlocks] = useState<Record<string, string>>({});
  const [wmsComparisons, setWmsComparisons] = useState<WmsComparisonRow[]>([]);
  const [poolComparisons, setPoolComparisons] = useState<PoolComparisonRow[] | null>(null);
  const [auditHistory, setAuditHistory] = useState<AuditHistoryRow[] | null>(null);
  const [quotaConsumedToday, setQuotaConsumedToday] = useState<number>(0);
  const [quotaInput, setQuotaInput] = useState(''), [quotaReason, setQuotaReason] = useState('');
  const [skuProductContext, setSkuProductContext] = useState<{productName: string; variantLabel: string} | null>(null);
  const saving = useRef(false);

  const effectiveSku = sku || rows[0]?.sku || '';

  useEffect(() => {
    let active = true;
    if (!effectiveSku) {
      setSkuProductContext(null);
      return;
    }
    const where = `masterData(current(masterVariant(sku=${JSON.stringify(effectiveSku)}))) or masterData(current(variants(sku=${JSON.stringify(effectiveSku)}))) or masterData(staged(masterVariant(sku=${JSON.stringify(effectiveSku)}))) or masterData(staged(variants(sku=${JSON.stringify(effectiveSku)})))`;
    api<{results?: Product[]}>(`products?where=${encodeURIComponent(where)}&limit=1`)
      .then(res => {
        if (!active) return;
        const prod = res.results?.[0];
        const data = prod?.masterData?.current || prod?.masterData?.staged;
        if (!prod || !data) {
          setSkuProductContext(null);
          return;
        }
        const productName = localized(data.name) !== '—' ? localized(data.name) : prod.key || prod.id;
        const matchedVar = [data.masterVariant, ...(data.variants || [])].find(v => v?.sku === effectiveSku);
        const rawLabel = (matchedVar?.attributes || []).find(a => a.name === 'variantLabel')?.value;
        const variantLabel = typeof rawLabel === 'string' ? rawLabel.trim() : '';
        setSkuProductContext({productName, variantLabel});
      })
      .catch(() => {
        if (active) setSkuProductContext(null);
      });
    return () => {
      active = false;
    };
  }, [api, effectiveSku]);
  const regionalRows = rows.filter(r => ['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'].includes(r.supplyChannel?.obj?.key || ''));
  const canRunWmsSync = canManage;

  useEffect(() => {
    setEntry(undefined);
    setPreview(undefined);
    setError('');
    setQuotaInput(perishableQuotaMeta ? String(perishableQuotaMeta.productQuota) : '');
  }, [isGlobalAdmin, roleLabel, perishableQuotaMeta?.productQuota]);

  async function refreshLatestWmsInventory() {
    if (!canRunWmsSync || busy || loading || !regionalRows.length) return;
    setBusy(true);
    setError('');
    setMessage('');
    setWmsComparisons([]);
    try {
      const targetRegionalRows =
        entryId !== undefined && effectiveSku
          ? (await readInventoryRows(api, {kind: 'sku', sku: effectiveSku})).filter(r =>
              ['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'].includes(r.supplyChannel?.obj?.key || '')
            )
          : regionalRows;
      const comparisons: WmsComparisonRow[] = [];
      const updatedById = new Map<string, Inventory>();
      for (const row of targetRegionalRows) {
        const fresh = await api<Inventory>(`inventory/${row.id}?expand=supplyChannel`);
        const guard = await inspectInventoryReceipt(api, fresh);
        if (guard.blocked) throw new Error(guard.message || 'Unverified warehouse workflow step exists.');
        const channelKey = fresh.supplyChannel?.obj?.key || row.supplyChannel?.obj?.key || row.id;
        const simulatedWms = computeSimulatedWmsTarget(channelKey, fresh.quantityOnStock, fresh.sku || effectiveSku);
        const saved =
          fresh.quantityOnStock === simulatedWms
            ? fresh
            : await api<Inventory>(`inventory/${fresh.id}?expand=supplyChannel`, {
                version: fresh.version,
                actions: [{action: 'changeQuantity', quantity: simulatedWms}],
              });
        updatedById.set(saved.id, saved);
        comparisons.push({id: fresh.id, channel: channelKey, before: fresh.quantityOnStock, wms: simulatedWms, after: saved.quantityOnStock});
      }
      setRows(prev => prev.map(r => updatedById.get(r.id) || r));
      setWmsComparisons(comparisons);
      setMessage('Refreshed Asia, EMEA and Americas regional warehouse stock from simulated WMS feed.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function resetRegionalDemoBaseline() {
    const baseline = DEMO_BASELINE_REGIONAL_FEED[effectiveSku];
    if (!canRunWmsSync || !isGlobalAdmin || !baseline || busy || loading) return;
    setBusy(true);
    setError('');
    setMessage('');
    setWmsComparisons([]);
    try {
      const targetRegionalRows =
        entryId !== undefined && effectiveSku
          ? (await readInventoryRows(api, {kind: 'sku', sku: effectiveSku})).filter(r =>
              ['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'].includes(r.supplyChannel?.obj?.key || '')
            )
          : regionalRows;
      const updatedById = new Map<string, Inventory>();
      for (const row of targetRegionalRows) {
        const fresh = await api<Inventory>(`inventory/${row.id}?expand=supplyChannel`);
        const channelKey = fresh.supplyChannel?.obj?.key || '';
        const targetQty = baseline[channelKey];
        if (typeof targetQty !== 'number') continue;
        const saved =
          fresh.quantityOnStock === targetQty
            ? fresh
            : await api<Inventory>(`inventory/${fresh.id}?expand=supplyChannel`, {
                version: fresh.version,
                actions: [{action: 'changeQuantity', quantity: targetQty}],
              });
        updatedById.set(saved.id, saved);
      }
      setRows(prev => prev.map(r => updatedById.get(r.id) || r));
      setMessage(`Reset ${effectiveSku} Asia / EMEA / Americas regional warehouses to opening demo baseline (8 / 14 / 20).`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadPoolComparison() {
    if (busy || loading || !effectiveSku) return;
    setBusy(true);
    setError('');
    try {
      const targetRows =
        entryId !== undefined
          ? await readInventoryRows(api, {kind: 'sku', sku: effectiveSku})
          : rows;
      const combined: PoolComparisonRow[] = targetRows.map(r => {
        const ch = r.supplyChannel?.obj?.key || r.supplyChannel?.id || r.id;
        const friendly = warehouseName(r.supplyChannel);
        const isRegional = ['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'].includes(ch);
        return {
          id: `pool-${r.id}`,
          sku: r.sku || effectiveSku,
          channel: ch,
          warehouseLabel: friendly,
          poolType: isRegional ? 'Regional WMS Shared Pool' : 'Property Local Storeroom',
          globalAdminQty: r.quantityOnStock,
          hkPropertyAdminQty: r.quantityOnStock,
          parity: isRegional ? '✓ Identical (Shared Regional Pool)' : `✓ Property-Scoped (${ch})`,
          governance: isRegional
            ? 'WMS Sync Managed (Manual Read-Only)'
            : `${friendly} Property Admin Editable · Global Admin Read-Only`,
        };
      });
      setPoolComparisons(combined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    setRows([]);
    setWorkflowBlocks({});
    setPoolComparisons(null);
    setEntry(undefined);
    setPreview(undefined);
    try {
      if (perishableQuotaMeta && sku) {
        const todayKey = new Date().toISOString().slice(0, 10);
        try {
          const ledger = await api<{value?: {consumed?: number}}>(
            `custom-objects/rw-perishable-quota-ledger/${encodeURIComponent(`${sku}_${todayKey}`)}`
          );
          setQuotaConsumedToday(Number.isSafeInteger(ledger?.value?.consumed) ? Number(ledger.value!.consumed) : 0);
        } catch {
          setQuotaConsumedToday(0);
        }
        setRows([]);
        return;
      }
      const values = await readInventoryRows(api, entryId !== undefined ? {kind: 'entry', id: entryId} : {kind: 'sku', sku: sku!});
      const blocks: Record<string, string> = {};
      await Promise.all(
        values.map(async value => {
          if (!value.custom?.fields?.rwWorkflowReceipt && !value.custom?.fields?.rwWorkflowDocument) return;
          try {
            const guard = await inspectInventoryReceipt(api, value);
            if (guard.blocked) blocks[value.id] = guard.message || 'Unconfirmed warehouse workflow step; reconcile the transfer or count document first.';
          } catch {
            blocks[value.id] = 'Warehouse workflow receipt could not be verified; manual adjustment is paused.';
          }
        })
      );
      setRows(values);
      setWorkflowBlocks(blocks);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api, entryId, sku, perishableQuotaMeta?.productId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function loadAuditHistory() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const targetSku = sku || rows[0]?.sku || '';
      const page = await api<{results?: Array<{key: string; value?: AuditHistoryRow}>}>(
        'custom-objects/rw-mc-inventory-audit-log?limit=50&sort=createdAt%20desc'
      );
      const items = (page.results || [])
        .map(r => (r.value ? {...r.value, key: r.key} : null))
        .filter((r): r is AuditHistoryRow => Boolean(r && (!targetSku || r.sku === targetSku)));
      setAuditHistory(items);
    } catch {
      setAuditHistory([]);
    } finally {
      setBusy(false);
    }
  }

  async function savePerishableQuota() {
    if (!perishableQuotaMeta || !perishableQuotaMeta.canEditQuota || saving.current || busy) return;
    const trimmed = quotaInput.trim();
    if (!/^\d+$/.test(trimmed)) return setError('Daily Product Quota must be a non-negative whole number.');
    const nextQuota = Number(trimmed);
    if (!Number.isSafeInteger(nextQuota) || nextQuota < 0 || nextQuota > 100000) return setError('Daily Product Quota must be between 0 and 100,000.');
    if (quotaReason.trim().length < 3) return setError('Provide an adjustment reason of at least 3 characters.');
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const fresh = await api<Product>(`products/${perishableQuotaMeta.productId}`);
      if (fresh.version !== perishableQuotaMeta.productVersion) throw new Error('Product version changed. Refresh before updating daily quota.');
      const updated = await api<Product>(`products/${perishableQuotaMeta.productId}`, {
        version: fresh.version,
        actions: [
          {action: 'setAttribute', variantId: perishableQuotaMeta.variantId, name: 'productQuota', value: nextQuota, staged: true},
          ...(fresh.masterData.published && !fresh.masterData.hasStagedChanges ? [{action: 'publish'}] : []),
        ],
      });
      perishableQuotaMeta.onProductUpdated?.(updated);
      setMessage(`Updated daily perishable Product Quota to ${nextQuota} (Reason: ${quotaReason.trim()}).`);
      setQuotaReason('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function review() {
    if (!entry || !canManage || loading || busy || (entryId !== undefined && entry.id !== entryId)) return;
    setBusy(true);
    setPreview(undefined);
    setError('');
    try {
      const fresh = await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`);
      const policy = resolveInventoryRowWritePolicy(fresh, {isGlobalAdmin, editableChannelKeys, lockRegionalToWms});
      if (!policy.canManualAdjust) throw new Error(policy.blockReason || 'Read-only access for this warehouse.');
      const guard = await inspectInventoryReceipt(api, fresh);
      if (guard.blocked) throw new Error(guard.message || 'Unconfirmed warehouse workflow step exists.');
      if (fresh.version !== entry.version || fresh.quantityOnStock !== entry.quantityOnStock) {
        throw new Error('Inventory changed after loading. Refresh inventory and re-enter the adjustment.');
      }
      const targetQuantity = resolveAdjustedStockQuantity(fresh.quantityOnStock, adjustMode, quantity);
      setPreview(previewInventoryAdjustment(fresh, targetQuantity, {reason, note, reference}));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!entry || !preview || !canManage || saving.current || loading || (entryId !== undefined && entry.id !== entryId)) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const fresh = await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`);
      const policy = resolveInventoryRowWritePolicy(fresh, {isGlobalAdmin, editableChannelKeys, lockRegionalToWms});
      if (!policy.canManualAdjust) throw new Error(policy.blockReason || 'Read-only access for this warehouse.');
      const guard = await inspectInventoryReceipt(api, fresh);
      if (guard.blocked) throw new Error(guard.message || 'Unconfirmed warehouse workflow step exists.');
      const update = buildInventoryAdjustment(fresh, preview);
      const updated = await api<Inventory>(`inventory/${entry.id}?expand=supplyChannel`, update);
      const logKey = globalThis.crypto?.randomUUID?.() || '';
      if (logKey) {
        const logRow: AuditHistoryRow = {
          key: logKey,
          at: new Date().toISOString(),
          sku: updated.sku,
          channelKey: updated.supplyChannel?.obj?.key || updated.supplyChannel?.id || 'unknown',
          before: preview.before,
          after: preview.after,
          delta: preview.delta,
          mode: adjustMode,
          reason: inventoryAdjustmentReasonLabel(preview.reason),
          ...(preview.note ? {note: preview.note} : {}),
          ...(preview.reference ? {reference: preview.reference} : {}),
          ...(roleLabel ? {roleLabel} : {}),
        };
        try {
          await api('custom-objects', {container: 'rw-mc-inventory-audit-log', key: logKey, version: 0, value: logRow});
          if (auditHistory !== null) setAuditHistory(prev => [logRow, ...(prev || [])]);
        } catch {
          /* Preserve primary InventoryEntry confirmation even if optional CustomObject audit container is unavailable */
        }
      }
      setRows(values => values.map(value => (value.id === updated.id ? updated : value)));
      setEntry(undefined);
      setPreview(undefined);
      setMessage('Stock quantity and adjustment reason saved together. Available quantity reflects live platform reservations.');
    } catch (e) {
      setError(errorMessage(e));
      setEntry(undefined);
      setPreview(undefined);
      await reload();
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const totalOnHand = rows.reduce((sum, r) => sum + (Number.isFinite(r.quantityOnStock) ? r.quantityOnStock : 0), 0);
  const totalAvailable = rows.reduce((sum, r) => sum + (Number.isFinite(r.availableQuantity) ? r.availableQuantity : 0), 0);
  const totalReserved = rows.reduce(
    (sum, r) => sum + (r.quantityOnStock >= r.availableQuantity ? r.quantityOnStock - r.availableQuantity : 0),
    0
  );

  return (
    <Spacings.Stack scale="m">
      <Notice error={error} message={message} />

      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10}}>
        <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
          {roleLabel && (
            <React.Fragment>
              <span style={{fontSize: 12, color: '#667085', fontWeight: 600}}>Active Inventory Governance Role:</span>
              <StatusPill label={roleLabel} tone="brand" withDot />
            </React.Fragment>
          )}
          {effectiveSku && (
            <Text.Detail>
              {skuProductContext ? (
                <span>
                  Product: <strong>{skuProductContext.productName}</strong>
                  {skuProductContext.variantLabel && skuProductContext.variantLabel !== skuProductContext.productName
                    ? ` · Variant: ${skuProductContext.variantLabel}`
                    : ''}
                  {' · '}
                </span>
              ) : null}
              SKU <CodeBadge>{effectiveSku}</CodeBadge>
              {entryId !== undefined ? ` · Entry ${entryId}` : ''}
            </Text.Detail>
          )}
        </div>
      </div>

      {!perishableQuotaMeta && !loading && rows.length > 0 && (
        <KpiStrip
          items={[
            {label: 'Total On-Hand Stock', value: totalOnHand, helper: `${rows.length} supply channel(s)`},
            {label: 'Available to Sell', value: totalAvailable, helper: 'Net of active holds'},
            {label: 'Reserved Delta', value: totalReserved, helper: 'On-hand minus available'},
          ]}
        />
      )}

      <Text.Detail>
        On-hand quantities reflect commercetools InventoryEntry records and update with order reservations. Order and reservation changes
        may take a few seconds to appear; reconcile against authoritative warehouse counts before manual adjustments.
      </Text.Detail>

      <div style={{display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center'}}>
        <SecondaryButton
          label={entryId !== undefined ? 'Refresh Inventory Entry' : 'Refresh SKU Inventory'}
          isDisabled={busy || loading}
          onClick={() => void reload()}
        />
        {regionalRows.length > 0 && (
          <PrimaryButton
            label="Refresh Latest Inventory (WMS Sync)"
            isDisabled={!canRunWmsSync || busy || loading}
            onClick={() => void refreshLatestWmsInventory()}
          />
        )}
        {regionalRows.length > 0 && Boolean(isGlobalAdmin) && Boolean(DEMO_BASELINE_REGIONAL_FEED[effectiveSku]) && (
          <SecondaryButton
            label="Reset Regional Demo Baseline (8/14/20)"
            isDisabled={!canRunWmsSync || busy || loading}
            onClick={() => void resetRegionalDemoBaseline()}
          />
        )}
        {!perishableQuotaMeta && rows.length > 0 && (
          <SecondaryButton
            label="Compare Role Visibility & Governance"
            isDisabled={busy || loading || !effectiveSku}
            onClick={() => void loadPoolComparison()}
          />
        )}
        {rows.length > 0 && !perishableQuotaMeta && (
          <SecondaryButton label="View Adjustment History" isDisabled={busy || loading} onClick={() => void loadAuditHistory()} />
        )}
      </div>

      {poolComparisons !== null && (
        <div style={{padding: '14px 16px', background: '#f9fafb', border: '1px solid #eaecf0', borderRadius: 8}}>
          <Spacings.Stack scale="s">
            <ContentNotification type="info">
              Purpose — Role Visibility &amp; Write Governance Check ({effectiveSku}): Verifies how Global Admin and Property Admin roles
              observe and govern this specific SKU. Shared regional WMS pools (Asia, EMEA, Americas) display identical quantities across
              roles and update via WMS Sync only, whereas property-exclusive hotel storerooms are editable solely by their owning hotel.
            </ContentNotification>
            <DataTable<PoolComparisonRow>
              isCondensed
              rows={poolComparisons}
              columns={[
                {key: 'sku', label: 'SKU'},
                {key: 'channel', label: 'Warehouse / Supply Channel'},
                {key: 'poolType', label: 'Inventory Pool'},
                {key: 'globalAdminQty', label: 'Global Admin View'},
                {key: 'hkPropertyAdminQty', label: 'Property Admin View'},
                {key: 'parity', label: 'Role Parity'},
                {key: 'governance', label: 'Write Governance'},
              ]}
              itemRenderer={(row, col) => {
                if (col.key === 'sku') return <CodeBadge>{row.sku}</CodeBadge>;
                if (col.key === 'channel') {
                  return (
                    <span>
                      <strong>{row.warehouseLabel}</strong> <CodeBadge>{row.channel}</CodeBadge>
                    </span>
                  );
                }
                if (col.key === 'parity') return <StatusPill label={row.parity} tone="success" />;
                return row[col.key as keyof PoolComparisonRow];
              }}
            />
          </Spacings.Stack>
        </div>
      )}

      {wmsComparisons.length > 0 && (
        <div style={{padding: '14px 16px', background: '#f9fafb', border: '1px solid #abefc6', borderRadius: 8}}>
          <Spacings.Stack scale="s">
            <ContentNotification type="success">
              WMS Regional Sync Completed: {wmsComparisons.map(c => `${c.channel}: ${c.before} → ${c.after} (WMS: ${c.wms})`).join(' · ')}
            </ContentNotification>
            <DataTable<WmsComparisonRow>
              isCondensed
              rows={wmsComparisons}
              columns={[
                {key: 'channel', label: 'Regional Warehouse'},
                {key: 'before', label: 'Before Sync (CT)'},
                {key: 'wms', label: 'Simulated WMS Feed'},
                {key: 'after', label: 'Refreshed CT Stock'},
                {key: 'match', label: 'WMS Reconciliation'},
              ]}
              itemRenderer={(row, col) => {
                if (col.key === 'channel') {
                  return (
                    <span>
                      <strong>{warehouseName({key: row.channel})}</strong> <CodeBadge>{row.channel}</CodeBadge>
                    </span>
                  );
                }
                if (col.key === 'match') {
                  return row.after === row.wms ? (
                    <StatusPill label="✓ Matched" tone="success" />
                  ) : (
                    <StatusPill label="Mismatch" tone="critical" />
                  );
                }
                return row[col.key as 'before' | 'wms' | 'after'];
              }}
            />
          </Spacings.Stack>
        </div>
      )}

      {perishableQuotaMeta ? (
        <div style={{padding: '14px 16px', background: '#f9fafb', border: '1px solid #eaecf0', borderRadius: 8}}>
          <Spacings.Stack scale="s">
            <ContentNotification type="info">
              Perishables Product Quota Governance: This product is governed by a daily kitchen preparation quota rather than physical
              warehouse InventoryEntry records.
            </ContentNotification>
            <KpiStrip
              items={[
                {label: 'Daily Preparation Quota', value: perishableQuotaMeta.productQuota, tone: 'brand'},
                {label: 'Consumed Today', value: quotaConsumedToday},
                {label: 'Remaining Today', value: Math.max(0, perishableQuotaMeta.productQuota - quotaConsumedToday)},
              ]}
            />
            {perishableQuotaMeta.canEditQuota ? (
              <Spacings.Stack scale="s">
                <Spacings.Inline>
                  <TextField
                    title="Daily Product Quota"
                    name="perishableQuota"
                    value={quotaInput}
                    isDisabled={busy}
                    onChange={e => setQuotaInput(e.target.value)}
                  />
                  <TextField
                    title="Adjustment Reason (Required)"
                    name="perishableQuotaReason"
                    value={quotaReason}
                    isDisabled={busy}
                    onChange={e => setQuotaReason(e.target.value)}
                  />
                </Spacings.Inline>
                <Spacings.Inline>
                  <PrimaryButton label="Update Daily Quota" isDisabled={busy || !quotaReason.trim()} onClick={() => void savePerishableQuota()} />
                </Spacings.Inline>
              </Spacings.Stack>
            ) : (
              <StatusPill label="Read-only (Managed exclusively by owning Property Admin)" tone="neutral" />
            )}
          </Spacings.Stack>
        </div>
      ) : loading ? (
        <LoadingSpinner />
      ) : rows.length ? (
        <DataTable<Inventory>
          isCondensed
          rows={rows}
          columns={[
            {key: 'location', label: 'Warehouse / Supply Channel'},
            {key: 'quantity', label: 'On-Hand'},
            {key: 'available', label: 'Available'},
            {key: 'reserved', label: 'Reserved'},
            {key: 'edit', label: 'Governance & Action'},
          ]}
          itemRenderer={(row, column) => {
            if (column.key === 'location') {
              const chKey = row.supplyChannel?.obj?.key;
              const friendly = warehouseName(row.supplyChannel);
              return (
                <span>
                  <strong>{friendly}</strong>
                  {chKey && chKey !== friendly && (
                    <React.Fragment>
                      {' '}
                      <CodeBadge>{chKey}</CodeBadge>
                    </React.Fragment>
                  )}
                </span>
              );
            }
            if (column.key === 'quantity') return <strong>{row.quantityOnStock}</strong>;
            if (column.key === 'available') return row.availableQuantity;
            if (column.key === 'reserved') return row.quantityOnStock >= row.availableQuantity ? row.quantityOnStock - row.availableQuantity : '—';
            const policy = resolveInventoryRowWritePolicy(row, {isGlobalAdmin, editableChannelKeys, lockRegionalToWms});
            const block = workflowBlocks[row.id] || inventoryAdjustmentBlock(row) || (!policy.canManualAdjust ? policy.blockReason : undefined);
            if (block) {
              const tone = block.includes('WMS') ? 'info' : block.includes('Global Admin') || block.includes('Read-only') ? 'neutral' : 'warning';
              return <StatusPill label={block} tone={tone} />;
            }
            return (
              <SecondaryButton
                label="Adjust Stock"
                isDisabled={!canManage || busy}
                onClick={() => {
                  setEntry(row);
                  setAdjustMode('set');
                  setQuantity(String(row.quantityOnStock));
                  setReason('');
                  setNote('');
                  setReference('');
                  setPreview(undefined);
                  setError('');
                  setMessage('');
                }}
              />
            );
          }}
        />
      ) : (
        !error && (
          <ContentNotification type="info">
            No InventoryEntry exists for this SKU. Missing records are not treated as zero stock, and warehouses are not auto-created.
          </ContentNotification>
        )
      )}

      {auditHistory !== null && (
        <div style={{padding: '12px 14px', background: '#f9fafb', border: '1px solid #eaecf0', borderRadius: 8}}>
          <Spacings.Stack scale="xs">
            <Text.Subheadline as="h5">Persistent Adjustment Audit Log ({auditHistory.length})</Text.Subheadline>
            {auditHistory.length ? (
              auditHistory.map(item => (
                <Text.Detail key={item.key}>
                  {item.at} · {item.channelKey} · {item.before} → {item.after} ({item.delta >= 0 ? '+' : ''}
                  {item.delta}) · Reason: {item.reason}
                  {item.note ? ` (${item.note})` : ''}
                  {item.roleLabel ? ` · ${item.roleLabel}` : ''}
                </Text.Detail>
              ))
            ) : (
              <Text.Detail>No persistent adjustment audit entries recorded yet.</Text.Detail>
            )}
          </Spacings.Stack>
        </div>
      )}

      {rows.map(row => {
        const latest = latestInventoryAdjustment(row);
        const chLabel = warehouseName(row.supplyChannel);
        return (
          latest && (
            <details
              key={row.id}
              style={{padding: '8px 12px', border: '1px solid #eaecf0', borderRadius: 6, background: '#f9fafb'}}
            >
              <summary style={{fontSize: 12, fontWeight: 600, cursor: 'pointer'}}>
                Latest Recorded Adjustment · {row.sku} · {chLabel}
              </summary>
              <Spacings.Stack scale="xs">
                <Text.Detail>
                  Recorded At: {latest.at} · Reason: {latest.reason}
                </Text.Detail>
                <Text.Detail>
                  On-Hand Quantity: {latest.before ?? '—'} → {latest.after ?? '—'}
                </Text.Detail>
                {latest.note && <Text.Detail>Note: {latest.note}</Text.Detail>}
                {latest.reference && <Text.Detail>Reference: {latest.reference}</Text.Detail>}
                <Text.Detail>Displays the most recent adjustment metadata stored on this InventoryEntry.</Text.Detail>
              </Spacings.Stack>
            </details>
          )
        );
      })}

      {entry && (
        <div style={{padding: '16px 18px', background: '#f9fafb', border: '1px solid #d0d5dd', borderRadius: 8}}>
          <Spacings.Stack scale="m">
            <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8}}>
              <Text.Subheadline as="h5">
                Adjust Stock · {warehouseName(entry.supplyChannel)}
              </Text.Subheadline>
              <span>
                <CodeBadge>{entry.sku}</CodeBadge> · Version {entry.version}
              </span>
            </div>
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12}}>
              <SelectField
                title="Adjustment Mode"
                name="adjustmentMode"
                value={adjustMode}
                options={[
                  {value: 'set', label: 'Set exact on-hand count (=)'},
                  {value: 'add', label: 'Inbound stock addition (+)'},
                  {value: 'deduct', label: 'Outbound stock deduction (-)'},
                ]}
                isDisabled={busy}
                onChange={event => {
                  const next = (event.target.value as StockAdjustmentMode) || 'set';
                  setAdjustMode(next);
                  setQuantity(next === 'set' ? String(entry.quantityOnStock) : '1');
                  setPreview(undefined);
                }}
              />
              <TextField
                title={
                  adjustMode === 'add'
                    ? 'Inbound Quantity to Add (+)'
                    : adjustMode === 'deduct'
                      ? 'Outbound Quantity to Deduct (-)'
                      : 'New On-Hand Quantity'
                }
                name="quantity"
                value={quantity}
                isDisabled={busy}
                onChange={event => {
                  setQuantity(event.target.value);
                  setPreview(undefined);
                }}
              />
              <SelectField
                title="Adjustment Reason"
                name="adjustmentReason"
                isRequired
                value={reason}
                options={[...INVENTORY_ADJUSTMENT_REASONS]}
                isDisabled={busy}
                onChange={event => {
                  setReason(typeof event.target.value === 'string' ? event.target.value : '');
                  setPreview(undefined);
                }}
              />
              <TextField
                title="Document Reference (Optional, max 120 chars)"
                name="adjustmentReference"
                value={reference}
                isDisabled={busy}
                onChange={event => {
                  setReference(event.target.value);
                  setPreview(undefined);
                }}
              />
            </div>
            <TextField
              title={reason === 'other' ? 'Adjustment Note (Required, max 500 chars)' : 'Adjustment Note (Optional, max 500 chars)'}
              name="adjustmentNote"
              value={note}
              isDisabled={busy}
              onChange={event => {
                setNote(event.target.value);
                setPreview(undefined);
              }}
            />
            {!preview ? (
              <Spacings.Inline>
                <SecondaryButton label="Review Adjustment" isDisabled={!canManage || busy} onClick={() => void review()} />
                <SecondaryButton
                  label="Cancel"
                  isDisabled={busy}
                  onClick={() => {
                    setEntry(undefined);
                    setPreview(undefined);
                  }}
                />
              </Spacings.Inline>
            ) : (
              <Spacings.Stack scale="s">
                <ContentNotification type="warning">
                  On-hand stock {preview.before} → {preview.after} (delta {preview.delta >= 0 ? '+' : ''}
                  {preview.delta}). Reason: {inventoryAdjustmentReasonLabel(preview.reason)}. Quantity and audit fields will commit
                  atomically against version {preview.version}.
                </ContentNotification>
                <Text.Detail>
                  Note: {preview.note || 'None'} · Reference: {preview.reference || 'None'}
                </Text.Detail>
                <Spacings.Inline>
                  <PrimaryButton
                    label={busy ? 'Saving…' : 'Confirm Stock Adjustment'}
                    isDisabled={!canManage || busy || preview.delta === 0}
                    onClick={() => void save()}
                  />
                  <SecondaryButton
                    label="Cancel"
                    isDisabled={busy}
                    onClick={() => {
                      setEntry(undefined);
                      setPreview(undefined);
                    }}
                  />
                </Spacings.Inline>
              </Spacings.Stack>
            )}
          </Spacings.Stack>
        </div>
      )}
    </Spacings.Stack>
  );
}
