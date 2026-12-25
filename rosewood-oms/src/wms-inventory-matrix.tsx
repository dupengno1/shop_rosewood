import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {useHistory, useLocation} from 'react-router-dom';
import DataTable from '@commercetools-uikit/data-table';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import SelectField from '@commercetools-uikit/select-field';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {localized, useCommerceApi, type Inventory, type Product} from './api';
import {errorMessage, extractProductGovernanceMeta, formatProductTypeLabel} from './domain';
import {TARGET_OPERATING_CHANNELS, warehouseName} from './fulfilment-warehouse';
import {PAGE_SIZE, WORK_QUEUES, hashLocation, listHashState, readHashState, workQueue} from './list-queries';
import {CodeBadge, Notice, Section, StatusPill, SubNavTabs} from './shared';

type ProductTypeRecord = {id: string; key?: string; name?: string};

type SkuCatalogInfo = {
  sku: string;
  productId: string;
  productKey: string;
  productName: string;
  variantLabel: string;
  displayName: string;
  productTypeKey: string;
  productTypeLabel: string;
  isPerishable: boolean;
  isDigital: boolean;
  productQuota: number | null;
};

type ChannelColumn = {
  channelKey: string;
  label: string;
  orderRank: number;
  isTargetChannel: boolean;
};

export type WmsMatrixRow = {
  id: string;
  sku: string;
  productName: string;
  variantLabel: string;
  displayName: string;
  productKey: string;
  productTypeKey: string;
  productTypeLabel: string;
  isPerishable: boolean;
  isDigital: boolean;
  hasTrackedStockOrQuota: boolean;
  productQuota: number | null;
  byChannel: Record<string, {onStock: number; available: number}>;
  totalOnStock: number;
  totalAvailable: number;
  hasNegative: boolean;
  entryCount: number;
};

type FlatEntryRow = {
  id: string;
  sku: string;
  productName: string;
  variantLabel: string;
  displayName: string;
  productKey: string;
  productTypeKey: string;
  productTypeLabel: string;
  channelLabel: string;
  channelKey: string;
  isTargetChannel: boolean;
  onStock: number;
  available: number;
};

type InventoryDisplayMode = 'matrix' | 'entries';

const CHANNEL_DISPLAY_ORDER: Record<string, number> = {
  'rw-warehouse-us': 1,
  'rw-warehouse-eu': 2,
  'rw-warehouse-asia': 3,
  'rw-hotel-hk': 4,
  'rw-hotel-munich': 5,
  'rw-hotel-london': 6,
  'rw-warehouse-hk': 20,
  'rw-hotel-us': 21,
  'rw-hotel-eu': 22,
  'rw-hotel-gb': 23,
};

function resolveChannelIdentity(entry: Inventory): {key: string; label: string; rank: number; isTargetChannel: boolean} {
  const rawKey = entry.supplyChannel?.obj?.key || entry.supplyChannel?.id || 'unscoped';
  const label = entry.supplyChannel ? warehouseName(entry.supplyChannel) : 'Unscoped Inventory (Legacy)';
  const rank = CHANNEL_DISPLAY_ORDER[rawKey] ?? 99;
  const isTargetChannel = TARGET_OPERATING_CHANNELS.has(rawKey);
  return {key: rawKey, label, rank, isTargetChannel};
}

export function buildWmsInventoryDataset(
  products: Product[],
  inventoryEntries: Inventory[],
  productTypes: ProductTypeRecord[]
): {
  skuMap: Map<string, SkuCatalogInfo>;
  channels: ChannelColumn[];
  matrixRows: WmsMatrixRow[];
  flatRows: FlatEntryRow[];
  typeOptions: Array<{value: string; label: string}>;
} {
  const typeById = new Map<string, {key: string; label: string}>();
  for (const pt of productTypes) {
    const key = (pt.key || pt.name || pt.id).trim();
    typeById.set(pt.id, {key, label: formatProductTypeLabel(pt.key || pt.name)});
  }

  const skuMap = new Map<string, SkuCatalogInfo>();
  for (const product of products) {
    const data = product.masterData?.current || product.masterData?.staged;
    const staged = product.masterData?.staged || data;
    if (!data && !staged) continue;
    const gov = extractProductGovernanceMeta(product);
    const resolvedType = (product.productType?.id && typeById.get(product.productType.id)) || {
      key: product.productType?.obj?.key || (gov.isPerishable ? 'rw-perishable' : gov.isGiftCard ? 'rw-gift-card' : 'rw-general-merchandise'),
      label: formatProductTypeLabel(product.productType?.obj?.key || product.productType?.obj?.name, gov),
    };
    const productName = localized(staged?.name) !== '—' ? localized(staged?.name) : localized(data?.name);
    const cleanName = productName && productName !== '—' ? productName : product.key || product.id;
    const distinctVariantSkus = new Set(
      [
        ...(staged ? [staged.masterVariant, ...(staged.variants || [])] : []),
        ...(data ? [data.masterVariant, ...(data.variants || [])] : []),
      ]
        .map(v => String(v?.sku || '').trim())
        .filter(Boolean)
    );
    const hasMultipleVariants = distinctVariantSkus.size > 1;
    const allVariants = [
      ...(staged ? [staged.masterVariant, ...(staged.variants || [])] : []),
      ...(data ? [data.masterVariant, ...(data.variants || [])] : []),
    ];
    for (const variant of allVariants) {
      const sku = String(variant?.sku || '').trim();
      if (!sku || skuMap.has(sku)) continue;
      const vGov = gov.variants.find(v => v.sku === sku || v.id === variant.id);
      const rawVarLabel = (variant?.attributes || []).find(a => a.name === 'variantLabel')?.value;
      const variantLabel = typeof rawVarLabel === 'string' && rawVarLabel.trim() ? rawVarLabel.trim() : '';
      const displayName =
        hasMultipleVariants && variantLabel && variantLabel.toLowerCase() !== cleanName.toLowerCase()
          ? `${cleanName} · ${variantLabel}`
          : cleanName;
      const isDigital =
        vGov?.giftCardFormat === 'digital' ||
        (vGov?.eligibleFulfilmentMethods.length === 1 && vGov.eligibleFulfilmentMethods[0] === 'DigitalDelivery');
      skuMap.set(sku, {
        sku,
        productId: product.id,
        productKey: product.key || product.id,
        productName: cleanName,
        variantLabel,
        displayName,
        productTypeKey: resolvedType.key,
        productTypeLabel: resolvedType.label,
        isPerishable: gov.isPerishable,
        isDigital,
        productQuota: vGov?.productQuota ?? null,
      });
    }
  }

  const channelMap = new Map<string, ChannelColumn>();
  const entriesBySku = new Map<string, Inventory[]>();
  const flatRows: FlatEntryRow[] = [];

  for (const entry of inventoryEntries) {
    const sku = String(entry.sku || '').trim();
    if (!sku) continue;
    const ch = resolveChannelIdentity(entry);
    if (!channelMap.has(ch.key)) {
      channelMap.set(ch.key, {channelKey: ch.key, label: ch.label, orderRank: ch.rank, isTargetChannel: ch.isTargetChannel});
    }
    const bucket = entriesBySku.get(sku) || [];
    bucket.push(entry);
    entriesBySku.set(sku, bucket);

    const meta = skuMap.get(sku);
    flatRows.push({
      id: entry.id,
      sku,
      productName: meta?.productName || 'Unlinked Inventory SKU',
      variantLabel: meta?.variantLabel || '',
      displayName: meta?.displayName || 'Unlinked Inventory SKU',
      productKey: meta?.productKey || '—',
      productTypeKey: meta?.productTypeKey || 'unlinked',
      productTypeLabel: meta?.productTypeLabel || 'Unlinked SKU',
      channelLabel: ch.label,
      channelKey: ch.key,
      isTargetChannel: ch.isTargetChannel,
      onStock: entry.quantityOnStock,
      available: entry.availableQuantity,
    });
  }

  const channels = [...channelMap.values()].sort((a, b) => a.orderRank - b.orderRank || a.label.localeCompare(b.label));

  const allCandidateSkus = new Set<string>([...entriesBySku.keys(), ...skuMap.keys()]);
  const matrixRows: WmsMatrixRow[] = [];
  for (const sku of allCandidateSkus) {
    const skuEntries = entriesBySku.get(sku) || [];
    const meta = skuMap.get(sku);
    if (skuEntries.length === 0 && meta?.isDigital) continue;
    const hasTrackedStockOrQuota = skuEntries.length > 0 || Boolean(meta?.isPerishable);

    const byChannel: Record<string, {onStock: number; available: number}> = {};
    let totalOnStock = 0;
    let totalAvailable = 0;
    let hasNegative = false;
    for (const entry of skuEntries) {
      const ch = resolveChannelIdentity(entry);
      const prev = byChannel[ch.key] || {onStock: 0, available: 0};
      byChannel[ch.key] = {
        onStock: prev.onStock + entry.quantityOnStock,
        available: prev.available + entry.availableQuantity,
      };
      totalOnStock += entry.quantityOnStock;
      totalAvailable += entry.availableQuantity;
      if (entry.quantityOnStock < 0) hasNegative = true;
    }

    matrixRows.push({
      id: sku,
      sku,
      productName: meta?.productName || 'Unlinked Inventory SKU',
      variantLabel: meta?.variantLabel || '',
      displayName: meta?.displayName || 'Unlinked Inventory SKU',
      productKey: meta?.productKey || '—',
      productTypeKey: meta?.productTypeKey || 'unlinked',
      productTypeLabel: meta?.productTypeLabel || 'Unlinked SKU',
      isPerishable: Boolean(meta?.isPerishable),
      isDigital: Boolean(meta?.isDigital),
      hasTrackedStockOrQuota,
      productQuota: meta?.productQuota ?? null,
      byChannel,
      totalOnStock,
      totalAvailable,
      hasNegative,
      entryCount: skuEntries.length,
    });
  }

  // Sort tracked physical stock items with multi-location visibility first, then alphabetically by Display Name
  matrixRows.sort(
    (a, b) =>
      Number(b.hasTrackedStockOrQuota) - Number(a.hasTrackedStockOrQuota) ||
      b.entryCount - a.entryCount ||
      a.displayName.localeCompare(b.displayName) ||
      a.sku.localeCompare(b.sku)
  );

  const distinctTypes = new Map<string, string>();
  for (const pt of productTypes) {
    const key = (pt.key || pt.name || pt.id).trim();
    distinctTypes.set(key, formatProductTypeLabel(pt.key || pt.name));
  }
  for (const row of matrixRows) {
    if (!distinctTypes.has(row.productTypeKey)) {
      distinctTypes.set(row.productTypeKey, row.productTypeLabel);
    }
  }
  const typeOptions = [
    {value: 'all', label: 'All Product Types'},
    ...[...distinctTypes.entries()].map(([value, label]) => ({value, label})),
  ];

  return {skuMap, channels, matrixRows, flatRows, typeOptions};
}

export default function WmsInventoryMatrix({onSelect}: {onSelect: (sku: string) => void}) {
  const api = useCommerceApi();
  const location = useLocation();
  const history = useHistory();
  const hashQuery = readHashState(location);
  const initialSearch = hashQuery.get('q') || '';
  const initialQueue = workQueue('wms', hashQuery.get('filter'));

  const [displayMode, setDisplayMode] = useState<InventoryDisplayMode>('matrix');
  const [showLegacyChannels, setShowLegacyChannels] = useState(false);
  const [includeUntrackedCatalog, setIncludeUntrackedCatalog] = useState(false);
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [productTypeFilter, setProductTypeFilter] = useState('all');
  const [queueFilter, setQueueFilter] = useState(initialQueue);
  const [page, setPage] = useState(0);

  const [products, setProducts] = useState<Product[]>([]);
  const [inventory, setInventory] = useState<Inventory[]>([]);
  const [productTypes, setProductTypes] = useState<ProductTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const typesPromise = api<{results: ProductTypeRecord[]}>('product-types?limit=100').catch(() => ({results: []}));

      const loadProducts = async () => {
        const all: Product[] = [];
        let last = '';
        const seen = new Set<string>();
        for (;;) {
          const params = new URLSearchParams({
            limit: '500',
            sort: 'id asc',
            withTotal: 'false',
            ...(last ? {where: `id > ${JSON.stringify(last)}`} : {}),
          });
          const res = await api<{results: Product[]}>(`products?${params}`);
          if (!Array.isArray(res.results) || res.results.some(r => seen.has(r.id))) break;
          res.results.forEach(r => seen.add(r.id));
          all.push(...res.results);
          if (res.results.length < 500 || all.length >= 3000) break;
          last = all.at(-1)!.id;
        }
        return all;
      };

      const loadInventory = async () => {
        const all: Inventory[] = [];
        let last = '';
        const seen = new Set<string>();
        for (;;) {
          const params = new URLSearchParams({
            limit: '500',
            sort: 'id asc',
            withTotal: 'false',
            expand: 'supplyChannel',
            ...(last ? {where: `id > ${JSON.stringify(last)}`} : {}),
          });
          const res = await api<{results: Inventory[]}>(`inventory?${params}`);
          if (!Array.isArray(res.results) || res.results.some(r => seen.has(r.id))) break;
          res.results.forEach(r => seen.add(r.id));
          all.push(...res.results);
          if (res.results.length < 500 || all.length >= 10000) break;
          last = all.at(-1)!.id;
        }
        return all;
      };

      const [typesRes, loadedProducts, loadedInventory] = await Promise.all([typesPromise, loadProducts(), loadInventory()]);
      setProductTypes(typesRes.results || []);
      setProducts(loadedProducts);
      setInventory(loadedInventory);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, reloadToken]);

  useEffect(() => {
    setPage(0);
  }, [searchTerm, productTypeFilter, queueFilter, displayMode, showLegacyChannels, includeUntrackedCatalog]);

  const dataset = useMemo(() => buildWmsInventoryDataset(products, inventory, productTypes), [products, inventory, productTypes]);
  const needle = searchTerm.trim().toLowerCase();
  const targetChannels = useMemo(() => dataset.channels.filter(ch => ch.isTargetChannel), [dataset.channels]);
  const legacyChannelCount = dataset.channels.length - targetChannels.length;
  const visibleChannels = showLegacyChannels || targetChannels.length === 0 ? dataset.channels : targetChannels;
  const visibleChannelKeySet = useMemo(() => new Set(visibleChannels.map(ch => ch.channelKey)), [visibleChannels]);

  const filteredMatrixRows = useMemo(
    () =>
      dataset.matrixRows.filter(row => {
        if (!row.hasTrackedStockOrQuota && !needle && !includeUntrackedCatalog) return false;
        if (row.entryCount > 0 && !showLegacyChannels && visibleChannelKeySet.size > 0) {
          const hasVisibleEntry = Object.keys(row.byChannel).some(chKey => visibleChannelKeySet.has(chKey));
          if (!hasVisibleEntry && !needle) return false;
        }
        if (productTypeFilter !== 'all' && row.productTypeKey !== productTypeFilter) return false;
        if (needle) {
          const haystack = `${row.displayName} ${row.productName} ${row.variantLabel} ${row.productTypeLabel} ${row.sku} ${row.productKey}`.toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        if (queueFilter === 'low') return !row.isPerishable && row.totalAvailable <= 5;
        if (queueFilter === 'empty') return !row.isPerishable && row.totalAvailable <= 0;
        if (queueFilter === 'negative') return row.hasNegative;
        return true;
      }),
    [dataset.matrixRows, needle, productTypeFilter, queueFilter, includeUntrackedCatalog, showLegacyChannels, visibleChannelKeySet]
  );

  const filteredFlatRows = useMemo(
    () =>
      dataset.flatRows.filter(row => {
        if (!showLegacyChannels && targetChannels.length > 0 && !row.isTargetChannel && !needle) return false;
        if (productTypeFilter !== 'all' && row.productTypeKey !== productTypeFilter) return false;
        if (needle) {
          const haystack = `${row.displayName} ${row.productName} ${row.variantLabel} ${row.productTypeLabel} ${row.sku} ${row.productKey} ${row.channelLabel} ${row.channelKey}`.toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        if (queueFilter === 'low') return row.available <= 5;
        if (queueFilter === 'empty') return row.available <= 0;
        if (queueFilter === 'negative') return row.onStock < 0;
        return true;
      }),
    [dataset.flatRows, needle, productTypeFilter, queueFilter, showLegacyChannels, targetChannels.length]
  );

  function syncUrlHash(nextSearch: string, nextQueue: string) {
    const next = listHashState(location, 'wms');
    next.delete('page');
    if (nextSearch.trim()) next.set('q', nextSearch.trim());
    else next.delete('q');
    if (nextQueue !== 'all') next.set('filter', nextQueue);
    else next.delete('filter');
    history.push(hashLocation(location.pathname, next));
  }

  const activeTotalCount = displayMode === 'matrix' ? filteredMatrixRows.length : filteredFlatRows.length;
  const pagedMatrix = filteredMatrixRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pagedFlat = filteredFlatRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <Section
      title="Product & Location Inventory Workbench"
      subtitle="Search by Product Name, Product Type or SKU · View all warehouse and hotel storeroom locations side-by-side"
      actions={<SecondaryButton label="Refresh Inventory" isDisabled={loading} onClick={() => setReloadToken(n => n + 1)} />}
    >
      <Spacings.Stack scale="m">
        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10}}>
          <SubNavTabs<InventoryDisplayMode>
            label="Inventory Display Mode"
            value={displayMode}
            options={[
              {value: 'matrix', label: 'By Product · All Locations (Table)', count: filteredMatrixRows.length},
              {value: 'entries', label: 'By Supply-Channel Row', count: filteredFlatRows.length},
            ]}
            onChange={setDisplayMode}
          />
          <Spacings.Inline>
            {legacyChannelCount > 0 && (
              <SecondaryButton
                label={showLegacyChannels ? 'Hide Legacy / Auxiliary Channels' : `Show Legacy Channels (${legacyChannelCount})`}
                onClick={() => setShowLegacyChannels(v => !v)}
              />
            )}
            <SecondaryButton
              label={includeUntrackedCatalog ? 'Hide Untracked Catalog SKUs' : 'Include Catalog SKUs without Stock'}
              onClick={() => setIncludeUntrackedCatalog(v => !v)}
            />
          </Spacings.Inline>
        </div>

        <form
          onSubmit={event => {
            event.preventDefault();
            syncUrlHash(searchTerm, queueFilter);
          }}
        >
          <Spacings.Stack scale="s">
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12}}>
              <TextField
                name="inventory-product-search"
                title="Search by Product Name, SKU or Key"
                placeholder="e.g. Candle, Gift card, Cocktail, RW-GLB..."
                value={searchTerm}
                onChange={event => setSearchTerm(event.target.value)}
              />
              <SelectField
                name="inventory-product-type"
                title="Product Type"
                value={productTypeFilter}
                options={dataset.typeOptions}
                onChange={event => setProductTypeFilter(String(event.target.value || 'all'))}
              />
              <SelectField
                name="work-queue"
                title="Work Queue"
                value={queueFilter}
                options={WORK_QUEUES.wms}
                onChange={event => {
                  const val = workQueue('wms', String(event.target.value));
                  setQueueFilter(val);
                  syncUrlHash(searchTerm, val);
                }}
              />
            </div>
            <Spacings.Inline>
              <PrimaryButton type="submit" label="Apply Search" isDisabled={loading} />
              <SecondaryButton
                label="Clear Filters"
                isDisabled={loading || (!searchTerm && productTypeFilter === 'all' && queueFilter === 'all')}
                onClick={() => {
                  setSearchTerm('');
                  setProductTypeFilter('all');
                  setQueueFilter('all');
                  syncUrlHash('', 'all');
                }}
              />
            </Spacings.Inline>
          </Spacings.Stack>
        </form>

        <Notice error={error} />

        {loading ? (
          <LoadingSpinner />
        ) : error ? (
          <ContentNotification type="warning">
            Inventory or catalog records could not be loaded completely. Click Refresh Inventory to retry.
          </ContentNotification>
        ) : activeTotalCount === 0 ? (
          <ContentNotification type="info">
            No matching products or inventory entries found for the selected Product Name, Product Type and Work Queue filters.
          </ContentNotification>
        ) : displayMode === 'matrix' ? (
          <React.Fragment>
            <Text.Detail>
              Showing {pagedMatrix.length} of {filteredMatrixRows.length} products/SKUs across {visibleChannels.length} governed warehouse
              and property locations. Each cell displays <strong>Available</strong> stock (and on-hand total when reservations exist).
            </Text.Detail>
            <div style={{width: '100%', overflowX: 'auto'}}>
              <DataTable<WmsMatrixRow>
                isCondensed
                wrapHeaderLabels={false}
                rows={pagedMatrix}
                columns={[
                  {key: 'product', label: 'Product Name & Variant'},
                  {key: 'productType', label: 'Product Type'},
                  {key: 'sku', label: 'SKU'},
                  ...visibleChannels.map(ch => ({key: `ch:${ch.channelKey}`, label: ch.label})),
                  {key: 'total', label: 'Total Available'},
                  {key: 'action', label: 'Action'},
                ]}
                itemRenderer={(row, column) => {
                  if (column.key === 'product') {
                    return (
                      <div>
                        <strong style={{color: '#101828'}}>{row.displayName}</strong>
                        <div style={{fontSize: 11, color: '#667085'}}>
                          {[
                            row.productKey && row.productKey !== '—' ? row.productKey : '',
                            row.variantLabel && row.displayName === row.productName ? row.variantLabel : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    );
                  }
                  if (column.key === 'productType') {
                    return <StatusPill label={row.productTypeLabel} tone={row.isPerishable ? 'info' : 'neutral'} />;
                  }
                  if (column.key === 'sku') return <CodeBadge>{row.sku}</CodeBadge>;
                  if (column.key.startsWith('ch:')) {
                    const chKey = column.key.slice(3);
                    const cell = row.byChannel[chKey];
                    if (!cell) return <span style={{color: '#98a2b3'}}>—</span>;
                    const reserved = cell.onStock - cell.available;
                    return (
                      <span>
                        <strong style={{color: cell.available <= 0 ? '#b42318' : cell.available <= 5 ? '#b54708' : '#101828'}}>
                          {cell.available}
                        </strong>
                        {reserved > 0 && (
                          <span style={{fontSize: 11, color: '#667085'}}>{` / ${cell.onStock} on-hand`}</span>
                        )}
                      </span>
                    );
                  }
                  if (column.key === 'total') {
                    if (row.isPerishable && row.entryCount === 0) {
                      return <StatusPill label={`Daily Quota: ${row.productQuota ?? 0}`} tone="info" />;
                    }
                    if (row.entryCount === 0) {
                      return <StatusPill label="0 avail · No stock entry" tone="neutral" />;
                    }
                    const visAvail = visibleChannels.reduce((s, ch) => s + (row.byChannel[ch.channelKey]?.available || 0), 0);
                    const visOnHand = visibleChannels.reduce((s, ch) => s + (row.byChannel[ch.channelKey]?.onStock || 0), 0);
                    const tone = visAvail <= 0 ? 'critical' : visAvail <= 5 ? 'warning' : 'success';
                    return <StatusPill label={`${visAvail} avail (${visOnHand} on-hand)`} tone={tone} />;
                  }
                  return <SecondaryButton label="Manage SKU" onClick={() => onSelect(row.sku)} />;
                }}
              />
            </div>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <Text.Detail>
              Showing {pagedFlat.length} of {filteredFlatRows.length} supply-channel inventory entries, enriched with Product Name and
              Product Type.
            </Text.Detail>
            <DataTable<FlatEntryRow>
              isCondensed
              rows={pagedFlat}
              columns={[
                {key: 'product', label: 'Product Name & Variant'},
                {key: 'productType', label: 'Product Type'},
                {key: 'sku', label: 'SKU'},
                {key: 'channel', label: 'Location / Supply Channel'},
                {key: 'onStock', label: 'On-stock'},
                {key: 'available', label: 'Available'},
                {key: 'action', label: 'Action'},
              ]}
              itemRenderer={(row, column) => {
                if (column.key === 'product') return <strong>{row.displayName}</strong>;
                if (column.key === 'productType') return <StatusPill label={row.productTypeLabel} tone="neutral" />;
                if (column.key === 'sku') return <CodeBadge>{row.sku}</CodeBadge>;
                if (column.key === 'channel') {
                  return (
                    <span>
                      <strong>{row.channelLabel}</strong> <CodeBadge>{row.channelKey}</CodeBadge>
                    </span>
                  );
                }
                if (column.key === 'onStock') return row.onStock;
                if (column.key === 'available') return <strong>{row.available}</strong>;
                return <SecondaryButton label="Manage SKU" onClick={() => onSelect(row.sku)} />;
              }}
            />
          </React.Fragment>
        )}

        <Spacings.Inline alignItems="center">
          <SecondaryButton label="Previous" isDisabled={loading || page === 0} onClick={() => setPage(p => Math.max(0, p - 1))} />
          <Text.Body>
            Page {page + 1} · {activeTotalCount} matching records
          </Text.Body>
          <SecondaryButton
            label="Next"
            isDisabled={loading || (page + 1) * PAGE_SIZE >= activeTotalCount}
            onClick={() => setPage(p => p + 1)}
          />
        </Spacings.Inline>
      </Spacings.Stack>
    </Section>
  );
}
