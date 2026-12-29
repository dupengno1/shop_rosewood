import React, {useEffect, useState} from 'react';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi, type Product, type Inventory} from './api';
import {inventorySummary, productOperationalData, warehouseName, supplyChannelGroups} from './operations-data';
import {
  ELIGIBLE_FULFILMENT_METHODS,
  PROPERTY_SKU_PREFIXES,
  errorMessage,
  extractProductGovernanceMeta,
  formatFulfilmentMethodLabel,
  mergeGlobalAndStoreTailoringDraft,
  resolveOperatorStoreKey,
  type FulfilmentMethodKey,
  type ProductTailoringResource,
} from './domain';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {CodeBadge, KeyValueGrid, NativeLink, Notice, Section, StatusPill} from './shared';
import {readInventoryRows} from './inventory-data';
import {readCatalogMemberships, readProductMemberships, type Membership} from './catalog-memberships';
import {
  buildRosewoodProductExcelTemplate,
  parseProductUploadBytes,
  validateBulkProductRows,
  type ExistingProductLookupEntry,
  type ValidatedBulkProductRow,
} from './product-bulk-upload';

export function ProductOperationsDetail({product, embedded = false}: {product: Product; embedded?: boolean}) {
  const api = useCommerceApi();
  const [rows, setRows] = useState<Inventory[]>([]);
  const [catalogs, setCatalogs] = useState<string[]>();
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setRows([]);
    setError('');
    setCatalogs(undefined);
    setCatalogError('');
    const skus = [
      ...new Set(
        [product.masterData.staged.masterVariant, ...product.masterData.staged.variants]
          .map(v => v.sku)
          .filter((s): s is string => Boolean(s))
      ),
    ];
    if (!embedded) {
      (async () => {
        const inventory: Inventory[] = [];
        try {
          for (let i = 0; i < skus.length; i += 5) {
            const batch = await Promise.all(skus.slice(i, i + 5).map(sku => readInventoryRows(api, {kind: 'sku', sku})));
            inventory.push(...batch.flat());
          }
          if (active) setRows(inventory);
        } catch (e) {
          if (active) setError(errorMessage(e));
        } finally {
          if (active) setLoading(false);
        }
      })();
    } else {
      setLoading(false);
    }
    readProductMemberships(api, product.id)
      .then(value => {
        if (active) setCatalogs(value.map(row => row.detail));
      })
      .catch(e => {
        if (active) setCatalogError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [api, embedded, product.id, product.version, attempt]);

  const data = productOperationalData(product, rows, !loading && !error);
  const channels = supplyChannelGroups(rows);
  const variants = data.variants.map(variant => {
    const gov = data.variantGovernance.find(gv => gv.id === variant.id || gv.sku === variant.sku);
    return {
      id: String(variant.id),
      sku: variant.sku || 'No SKU',
      methods: gov?.eligibleFulfilmentMethods?.length
        ? gov.eligibleFulfilmentMethods.map(formatFulfilmentMethodLabel).join(', ')
        : 'Default',
      format: gov?.giftCardFormat
        ? `Gift Card (${gov.giftCardFormat})`
        : data.perishable
          ? `Perishable (Quota: ${gov?.productQuota ?? 0})`
          : 'Merchandise',
      rows: rows.filter(row => row.sku === variant.sku),
    };
  });

  return (
    <Spacings.Stack scale="l">
      <Section
        title="Fulfilment Information"
        subtitle="Warehouse allocation strategy, fallback routing, and SKU fulfilment governance"
      >
        <Spacings.Stack scale="xs">
          <Text.Detail tone="secondary">Primary Fulfilment Warehouse</Text.Detail>
          <Text.Subheadline as="h4">{data.primaryWarehouse}</Text.Subheadline>
        </Spacings.Stack>
        <KeyValueGrid
          items={[
            {label: 'Fulfilment Strategy', value: data.strategy},
            {label: 'Fallback Warehouse', value: data.fallbackWarehouse},
            {
              label: 'Catalog Origin',
              value: data.productOrigin
                ? `${data.productOrigin === 'property' ? 'Property Exclusive' : 'Global Shared'}${data.ownerStoreKey ? ` (${data.ownerStoreKey})` : ''}`
                : 'Global Shared',
            },
          ]}
        />
        {data.variantGovernance.some(v => v.eligibleFulfilmentMethods.length > 0 || v.giftCardFormat || v.productQuota !== null) && (
          <div style={{display: 'flex', flexDirection: 'column', gap: 6}}>
            {data.variantGovernance.map(v => (
              <div
                key={`${v.id}-${v.sku}`}
                style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: '#475467'}}
              >
                <CodeBadge>{v.sku}</CodeBadge>
                {v.eligibleFulfilmentMethods.length > 0 ? (
                  v.eligibleFulfilmentMethods.map(method => (
                    <StatusPill key={method} label={formatFulfilmentMethodLabel(method)} tone="neutral" />
                  ))
                ) : (
                  <StatusPill label="Default Fulfilment" tone="neutral" />
                )}
                {v.giftCardFormat && <StatusPill label={`Format: ${v.giftCardFormat}`} tone="brand" />}
                {v.productQuota !== null && <StatusPill label={`Daily Quota: ${v.productQuota}`} tone="info" />}
              </div>
            ))}
          </div>
        )}
        {data.primaryWarehouseMismatch && (
          <ContentNotification type="warning">
            The native Primary Fulfilment Warehouse attribute shows {data.nativePrimaryWarehouse}, but storefront allocation uses{' '}
            {data.primaryWarehouse}. Align the native attribute before relying on it.
          </ContentNotification>
        )}
        <Text.Detail>
          Orders reserve and ship physical items from this warehouse. Digital products are delivered by email and hold no physical stock.
        </Text.Detail>
      </Section>

      <Section
        title="Store Information"
        subtitle="Active Product Selection memberships across shared global, curated property, and B2B assortments"
      >
        <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
          <Text.Body>Catalog Assignment: {catalogs ? catalogs.join(' / ') || 'Not assigned' : 'Not available'}</Text.Body>
        </div>
        {catalogs && catalogs.length > 0 && (
          <div style={{display: 'flex', gap: 6, flexWrap: 'wrap'}}>
            {catalogs.map(entry => (
              <StatusPill key={entry} label={entry} tone="info" />
            ))}
          </div>
        )}
        <Text.Detail>
          One Project product can belong to shared, hotel and B2B selections. Selection membership alone does not confirm Store
          availability; active Store assignments and exclusions also apply.
        </Text.Detail>
        {catalogError && (
          <ContentNotification type="warning">
            Catalog assignments are unavailable. Product Selection read access is required. {catalogError}
          </ContentNotification>
        )}
      </Section>

      {!embedded && (
        <Section
          title="Inventory Summary"
          subtitle="Observed supply-channel stock, available balance, and reservation delta"
          actions={
            <SecondaryButton label="Refresh operational information" isDisabled={loading} onClick={() => setAttempt(n => n + 1)} />
          }
        >
          <Notice error={error} />
          {loading ? (
            <LoadingSpinner />
          ) : data.perishable ? (
            <React.Fragment>
              <Text.Body>
                Perishable Product Quota — controlled by daily preparation quota rather than physical warehouse stock on hand. Total Daily
                Quota: <strong>{data.totalQuota ?? 0}</strong>.
              </Text.Body>
              <DataTable
                isCondensed
                rows={variants}
                columns={[
                  {key: 'sku', label: 'SKU'},
                  {key: 'format', label: 'Quota Policy'},
                  {key: 'methods', label: 'Eligible Fulfilment Methods'},
                ]}
                itemRenderer={(row, col) => (col.key === 'sku' ? <CodeBadge>{row.sku}</CodeBadge> : row[col.key as 'format' | 'methods'])}
              />
            </React.Fragment>
          ) : data.digital ? (
            <React.Fragment>
              <Text.Body>
                Digital Delivery — physical inventory does not apply. Availability depends on the product&apos;s published status and
                selling configuration.
              </Text.Body>
              <DataTable
                isCondensed
                rows={variants}
                columns={[
                  {key: 'sku', label: 'SKU'},
                  {key: 'fulfilment', label: 'Fulfilment Warehouse'},
                ]}
                itemRenderer={(row, col) => (col.key === 'sku' ? <CodeBadge>{row.sku}</CodeBadge> : data.primaryWarehouse)}
              />
            </React.Fragment>
          ) : (
            <React.Fragment>
              <DataTable
                isCondensed
                rows={channels.map(channel => ({id: channel.id, channel: channel.label, ...inventorySummary(channel.rows, !error)}))}
                columns={[
                  {key: 'channel', label: 'Supply channel'},
                  {key: 'available', label: 'Available'},
                  {key: 'reserved', label: 'Reserved Inventory'},
                ]}
                itemRenderer={(row, col) => row[col.key as keyof typeof row] ?? 'Unknown'}
              />
              <Text.Body>
                Total Available Inventory: {data.summary.available ?? 'Unknown'} · Inventory Status: {data.summary.status}
              </Text.Body>
              <Text.Detail>
                Reserved Inventory is the observed quantityOnStock minus availableQuantity for each SKU and supply channel. Order and
                reservation updates may take up to 10 seconds to appear. This aggregate is not the quantity reserved by a particular order.
                Missing or inconsistent inventory records remain Unknown.
              </Text.Detail>
              <div style={{overflowX: 'auto'}}>
                <DataTable
                  isCondensed
                  rows={variants}
                  columns={[
                    {key: 'sku', label: 'SKU'},
                    {key: 'fulfilment', label: 'Fulfilment Warehouse'},
                    ...channels.map(channel => ({key: 'channel:' + channel.id, label: channel.label})),
                    {key: 'total', label: 'Total Available'},
                    {key: 'reserved', label: 'Reserved Inventory'},
                    {key: 'status', label: 'Inventory Status'},
                  ]}
                  itemRenderer={(row, col) => {
                    const summary = inventorySummary(row.rows, !error);
                    if (col.key === 'sku') return <CodeBadge>{row.sku}</CodeBadge>;
                    if (col.key === 'fulfilment') return data.primaryWarehouse;
                    if (col.key === 'total') return summary.available ?? 'Unknown';
                    if (col.key === 'reserved') return summary.reserved ?? 'Unknown';
                    if (col.key === 'status') {
                      const tone =
                        summary.status === 'In Stock'
                          ? 'success'
                          : summary.status === 'Low Stock'
                            ? 'warning'
                            : summary.status === 'Out of Stock'
                              ? 'critical'
                              : 'neutral';
                      return <StatusPill label={summary.status} tone={tone} />;
                    }
                    return (
                      inventorySummary(
                        row.rows.filter(entry => 'channel:' + (entry.supplyChannel?.id || 'unscoped') === col.key),
                        !error
                      ).available ?? '—'
                    );
                  }}
                />
              </div>
            </React.Fragment>
          )}
        </Section>
      )}
    </Spacings.Stack>
  );
}

type WorkbenchRow = ReturnType<typeof productOperationalData> & {catalogs: Membership[] | null; warehouseRows: Inventory[]};

function buildExistingProductMaps(catalogProducts: Product[]) {
  const existingProductKeys = new Set<string>();
  const existingSkus = new Set<string>();
  const existingByProductKey = new Map<string, ExistingProductLookupEntry>();
  const existingBySku = new Map<string, ExistingProductLookupEntry>();

  for (const p of catalogProducts) {
    const gov = extractProductGovernanceMeta(p);
    const typeKey = p.productType?.obj?.key || null;
    if (p.key) {
      existingProductKeys.add(p.key);
      existingByProductKey.set(p.key, {
        id: p.id,
        key: p.key,
        variantId: p.masterData?.staged?.masterVariant?.id || 1,
        productTypeKey: typeKey,
        productOrigin: gov.productOrigin,
        ownerStoreKey: gov.ownerStoreKey,
      });
    }
    const staged = p.masterData?.staged;
    const current = p.masterData?.current;
    const variants = [
      ...(staged ? [staged.masterVariant, ...(staged.variants || [])] : []),
      ...(current ? [current.masterVariant, ...(current.variants || [])] : []),
    ];
    for (const v of variants) {
      if (v?.sku) {
        existingSkus.add(v.sku);
        if (!existingBySku.has(v.sku)) {
          existingBySku.set(v.sku, {
            id: p.id,
            key: p.key,
            variantId: v.id,
            productTypeKey: typeKey,
            productOrigin: gov.productOrigin,
            ownerStoreKey: gov.ownerStoreKey,
          });
        }
      }
    }
  }

  return {existingProductKeys, existingSkus, existingByProductKey, existingBySku};
}

export function BulkProductUploadSection({
  canManage = false,
  inventoryPolicy,
  defaultStoreKey = null,
  preloadedProducts,
  initiallyOpen = false,
  disabled = false,
  onCompleted,
}: {
  canManage?: boolean;
  inventoryPolicy?: InventoryOperatorPolicy;
  defaultStoreKey?: string | null;
  preloadedProducts?: Product[];
  initiallyOpen?: boolean;
  disabled?: boolean;
  onCompleted?: () => void;
}) {
  const api = useCommerceApi();
  const operatorStoreKey = resolveOperatorStoreKey(inventoryPolicy);
  const effectiveDefaultStoreKey = operatorStoreKey || defaultStoreKey || null;
  const localPrefix = operatorStoreKey ? PROPERTY_SKU_PREFIXES[operatorStoreKey]?.[0] || 'PROP-' : 'PROP-';
  const canBulkUpload = Boolean(canManage && (operatorStoreKey || inventoryPolicy?.isGlobalAdmin));

  const [bulkOpen, setBulkOpen] = useState(initiallyOpen);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkPreviewRows, setBulkPreviewRows] = useState<ValidatedBulkProductRow[]>([]);
  const [bulkResultMsg, setBulkResultMsg] = useState('');

  if (!canBulkUpload) return null;

  function downloadExcelTemplate() {
    try {
      const rawBytes = buildRosewoodProductExcelTemplate(operatorStoreKey);
      const safeBytes = new Uint8Array(rawBytes.length);
      safeBytes.set(rawBytes);
      const blob = new Blob([safeBytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `rosewood-${operatorStoreKey || 'global'}-product-bulk-template.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e) {
      setBulkError(errorMessage(e));
    }
  }

  async function loadCatalogForValidation(): Promise<Product[]> {
    if (Array.isArray(preloadedProducts) && preloadedProducts.length > 0) return preloadedProducts;
    const all: Product[] = [];
    let last = '';
    for (;;) {
      const params = new URLSearchParams({
        limit: '500',
        sort: 'id asc',
        withTotal: 'false',
        expand: 'productType',
        ...(last ? {where: `id > ${JSON.stringify(last)}`} : {}),
      });
      const page = await api<{results: Product[]}>(`products?${params}`);
      all.push(...(page.results || []));
      if (!page.results || page.results.length < 500 || all.length >= 3000) break;
      last = all.at(-1)!.id;
    }
    return all;
  }

  async function handleBulkFileSelected(file: File | null | undefined) {
    if (!file || bulkBusy) return;
    setBulkBusy(true);
    setBulkError('');
    setBulkResultMsg('');
    setBulkFileName(file.name);
    setBulkPreviewRows([]);
    try {
      const buffer = await file.arrayBuffer();
      const rawRows = await parseProductUploadBytes(new Uint8Array(buffer), file.name);
      const [catalogProducts, catPage] = await Promise.all([
        loadCatalogForValidation(),
        api<{results: Array<{id: string; key?: string}>}>('categories?limit=200').catch(() => ({results: []})),
      ]);
      const validCategoryKeys = new Set((catPage.results || []).map(c => c.key).filter((k): k is string => Boolean(k)));
      const maps = buildExistingProductMaps(catalogProducts);
      const validated = validateBulkProductRows(rawRows, {
        operatorStoreKey,
        isGlobalAdmin: Boolean(inventoryPolicy?.isGlobalAdmin),
        ...maps,
        validCategoryKeys,
        mode: 'upsert',
        defaultStoreKey: effectiveDefaultStoreKey,
      });
      setBulkPreviewRows(validated);
    } catch (e) {
      setBulkError(errorMessage(e));
    } finally {
      setBulkBusy(false);
    }
  }

  async function upsertStoreTailoringWithGlobalFallback(
    freshProduct: Product,
    storeKey: string,
    overrideName: Record<string, string>,
    overrideDescription?: Record<string, string>,
  ) {
    const query = new URLSearchParams({where: `product(id=${JSON.stringify(freshProduct.id)})`, limit: '1'});
    const existingPage = await api<{results?: ProductTailoringResource[]}>(
      `in-store/key=${encodeURIComponent(storeKey)}/product-tailoring?${query}`
    );
    const existing = existingPage.results?.[0] || null;
    const merged = mergeGlobalAndStoreTailoringDraft(freshProduct, existing);
    const nextName = {...merged.name, ...overrideName};
    const nextDesc = {...merged.description, ...(overrideDescription || {})};

    if (!existing) {
      await api(`in-store/key=${encodeURIComponent(storeKey)}/product-tailoring`, {
        product: {typeId: 'product', id: freshProduct.id},
        name: nextName,
        ...(Object.keys(nextDesc).length > 0 ? {description: nextDesc} : {}),
        publish: true,
      });
      return;
    }
    const actions: Array<Record<string, unknown>> = [{action: 'setName', name: nextName, staged: true}];
    if (Object.keys(nextDesc).length > 0) {
      actions.push({action: 'setDescription', description: nextDesc, staged: true});
    }
    actions.push({action: 'publish'});
    await api(`in-store/key=${encodeURIComponent(storeKey)}/products/${encodeURIComponent(freshProduct.id)}/product-tailoring`, {
      version: existing.version,
      actions,
    });
  }

  async function executeBulkProductImport() {
    const validRows = bulkPreviewRows.filter(r => r.valid);
    if (!canBulkUpload || bulkBusy || validRows.length === 0 || validRows.length !== bulkPreviewRows.length) return;
    setBulkBusy(true);
    setBulkError('');
    setBulkResultMsg('');
    try {
      const [chPage, taxPage, catPage] = await Promise.all([
        api<{results: Array<{id: string; key?: string}>}>('channels?limit=100'),
        api<{results: Array<{id: string; key?: string}>}>('tax-categories?limit=20').catch(() => ({results: []})),
        api<{results: Array<{id: string; key?: string}>}>('categories?limit=200').catch(() => ({results: []})),
      ]);
      const channelByKey = new Map((chPage.results || []).filter(c => c.key).map(c => [c.key!, c.id]));
      const taxByKey = new Map((taxPage.results || []).filter(t => t.key).map(t => [t.key!, t.id]));
      const fallbackTaxId = taxPage.results?.[0]?.id;
      const categoryByKey = new Map((catPage.results || []).filter(c => c.key).map(c => [c.key!, c.id]));

      let createdCount = 0;
      let updatedCount = 0;
      for (const item of validRows) {
        if (item.operation === 'update' && item.existingProductId) {
          let fresh = await api<Product>(`products/${encodeURIComponent(item.existingProductId)}`);
          const stagedVars = [fresh.masterData.staged.masterVariant, ...(fresh.masterData.staged.variants || [])];
          const targetVar = stagedVars.find(v => v.sku === item.sku) || stagedVars.find(v => v.id === item.existingVariantId) || stagedVars[0];
          const canUpdateMasterProduct =
            (Boolean(inventoryPolicy?.isGlobalAdmin) && item.productOrigin !== 'property') ||
            (Boolean(operatorStoreKey) && item.productOrigin === 'property' && item.ownerStoreKey === operatorStoreKey);

          if (canUpdateMasterProduct) {
            const productActions: Array<Record<string, unknown>> = [];
            if (!item.tailorStoreKey) {
              if (Object.keys(item.name).length > 0) {
                productActions.push({
                  action: 'changeName',
                  name: {...(fresh.masterData.staged.name || {}), ...item.name},
                  staged: true,
                });
              }
              if (item.description && Object.keys(item.description).length > 0) {
                productActions.push({
                  action: 'setDescription',
                  description: {...(fresh.masterData.staged.description || {}), ...item.description},
                  staged: true,
                });
              }
            }

            if (item.hasPriceUpdate && targetVar) {
              const targetCountry = item.currency === 'HKD' ? 'HK' : item.currency === 'EUR' ? 'DE' : undefined;
              const globalDistId = channelByKey.get('rw-dist-global');
              const storeCode = (item.tailorStoreKey || item.ownerStoreKey || '').replace(/^rosewood-/, '');
              const storeDistId = storeCode ? channelByKey.get(`rw-dist-${storeCode}`) : undefined;

              const desiredPrices: Array<{country?: string; channelId?: string}> = [
                {...(targetCountry ? {country: targetCountry} : {})},
                ...(item.productOrigin !== 'property' && globalDistId ? [{channelId: globalDistId}] : []),
                ...(storeDistId ? [{...(targetCountry ? {country: targetCountry} : {}), channelId: storeDistId}] : []),
              ];
              const existingPrices = targetVar.prices || [];
              for (const spec of desiredPrices) {
                const draftPrice: Record<string, unknown> = {
                  value: {type: 'centPrecision', currencyCode: item.currency, centAmount: item.centAmount},
                  ...(spec.country ? {country: spec.country} : {}),
                  ...(spec.channelId ? {channel: {typeId: 'channel', id: spec.channelId}} : {}),
                };
                const matchedPrice = existingPrices.find(
                  p =>
                    !p.customerGroup?.id &&
                    p.value?.currencyCode === item.currency &&
                    (p.country || undefined) === spec.country &&
                    (p.channel?.id || undefined) === spec.channelId
                );
                if (matchedPrice?.id) {
                  productActions.push({action: 'changePrice', priceId: matchedPrice.id, price: draftPrice, staged: true});
                } else {
                  productActions.push({action: 'addPrice', variantId: targetVar.id, price: draftPrice, staged: true});
                }
              }
            }

            if (productActions.length > 0 || fresh.masterData.hasStagedChanges || !fresh.masterData.published) {
              productActions.push({action: 'publish'});
              fresh = await api<Product>(`products/${encodeURIComponent(fresh.id)}`, {
                version: fresh.version,
                actions: productActions,
              });
            }
          }

          if (item.tailorStoreKey) {
            await upsertStoreTailoringWithGlobalFallback(fresh, item.tailorStoreKey, item.name, item.description);
          }
          updatedCount += 1;
          continue;
        }

        const distKey = item.ownerStoreKey ? `rw-dist-${item.ownerStoreKey.replace(/^rosewood-/, '')}` : 'rw-dist-global';
        const supplyKey = item.ownerStoreKey ? `rw-hotel-${item.ownerStoreKey.replace(/^rosewood-/, '')}` : 'rw-warehouse-asia';
        const distChId = channelByKey.get(distKey);
        const supChId = channelByKey.get(supplyKey);
        const taxId = taxByKey.get(item.taxCategoryKey) || fallbackTaxId;
        const catId = item.categoryKey ? categoryByKey.get(item.categoryKey) : undefined;
        const isPerishable = item.productType === 'rw-perishable';
        const isDigitalGift = item.productType === 'rw-gift-card' && item.giftCardFormat === 'digital';

        const attributes: Array<Record<string, unknown>> = [
          {name: 'productOrigin', value: item.productOrigin},
          ...(item.ownerStoreKey ? [{name: 'ownerStoreKey', value: item.ownerStoreKey}] : []),
          {name: 'eligibleFulfilmentMethods', value: item.fulfilmentMethods},
          ...(isPerishable ? [{name: 'productQuota', value: item.stockOrQuota}] : []),
          ...(item.productType === 'rw-gift-card' && item.giftCardFormat ? [{name: 'giftCardFormat', value: item.giftCardFormat}] : []),
          ...(item.imageUrl ? [{name: 'imageUrl', value: item.imageUrl}] : []),
        ];

        const created = await api<Product>('products', {
          key: item.productKey,
          productType: {typeId: 'product-type', key: item.productType},
          ...(taxId ? {taxCategory: {typeId: 'tax-category', id: taxId}} : {}),
          ...(catId ? {categories: [{typeId: 'category', id: catId}]} : {}),
          name: item.name,
          slug: {en: item.slugEn},
          ...(item.description ? {description: item.description} : {}),
          publish: true,
          masterVariant: {
            sku: item.sku,
            key: item.sku.toLowerCase(),
            ...(item.imageUrl ? {images: [{url: item.imageUrl, dimensions: {w: 1200, h: 1200}}]} : {}),
            prices: [
              {value: {type: 'centPrecision', currencyCode: item.currency, centAmount: item.centAmount}},
              ...(distChId
                ? [
                    {
                      value: {type: 'centPrecision', currencyCode: item.currency, centAmount: item.centAmount},
                      channel: {typeId: 'channel', id: distChId},
                    },
                  ]
                : []),
            ],
            attributes,
          },
        });

        const sel = await api<{id: string; version: number}>(`product-selections/key=${encodeURIComponent(item.targetSelectionKey)}`);
        await api(`product-selections/key=${encodeURIComponent(item.targetSelectionKey)}`, {
          version: sel.version,
          actions: [
            {
              action: 'addProduct',
              product: {typeId: 'product', id: created.id},
              variantSelection: {type: 'includeOnly', skus: [item.sku]},
            },
          ],
        });

        if (!isPerishable && !isDigitalGift && supChId && item.stockOrQuota >= 0) {
          await api('inventory', {
            sku: item.sku,
            quantityOnStock: item.stockOrQuota,
            supplyChannel: {typeId: 'channel', id: supChId},
          });
        }

        if (item.tailorStoreKey && item.productOrigin !== 'property') {
          await upsertStoreTailoringWithGlobalFallback(created, item.tailorStoreKey, item.name, item.description);
        }
        createdCount += 1;
      }

      setBulkResultMsg(
        `Bulk upload & publish completed: ${createdCount} created, ${updatedCount} existing product(s) updated & published.`
      );
      setBulkPreviewRows([]);
      setBulkFileName('');
      if (!initiallyOpen) setBulkOpen(false);
      onCompleted?.();
    } catch (e) {
      setBulkError(errorMessage(e));
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <Spacings.Stack scale="s">
      <Notice error={bulkError} />
      {bulkResultMsg && <ContentNotification type="success">{bulkResultMsg}</ContentNotification>}
      <Spacings.Inline alignItems="center">
        {!bulkOpen ? (
          <PrimaryButton
            label="Bulk Upload / Update Products via Excel (.xlsx / .csv)"
            isDisabled={disabled || bulkBusy}
            onClick={() => {
              setBulkError('');
              setBulkOpen(true);
            }}
          />
        ) : (
          !initiallyOpen && (
            <SecondaryButton
              label="Close Bulk Upload"
              isDisabled={bulkBusy}
              onClick={() => {
                setBulkOpen(false);
                setBulkPreviewRows([]);
                setBulkFileName('');
              }}
            />
          )
        )}
        <SecondaryButton label="Download Rosewood Excel Template (.xlsx)" isDisabled={bulkBusy} onClick={downloadExcelTemplate} />
      </Spacings.Inline>
      {bulkOpen && (
        <div style={{padding: 16, borderRadius: 8, background: '#f9fafb', border: '1px solid #d0d5dd'}}>
          <Spacings.Stack scale="m">
            <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8}}>
              <Text.Subheadline as="h5">Bulk Product Upload &amp; Store Tailoring Upsert · Excel (.xlsx) &amp; CSV</Text.Subheadline>
              <StatusPill
                label={operatorStoreKey ? `Property Scope: ${operatorStoreKey} (${localPrefix}* & Store Copy)` : 'Global + Store Upsert Scope'}
                tone="brand"
              />
            </div>
            <Text.Detail>
              Upload an Excel (.xlsx) or UTF-8 (.csv) spreadsheet to bulk-create new products OR update existing SKUs (localized Store
              names/descriptions via optional storeKey column, multi-currency pricing, and automatic Product + Store Tailoring publication
              with Global default fallback copy).
            </Text.Detail>
            <div style={{display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap'}}>
              <input
                type="file"
                aria-label="Upload product Excel or CSV file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                disabled={bulkBusy}
                onChange={e => void handleBulkFileSelected(e.target.files?.[0])}
              />
              {bulkFileName && <CodeBadge>{bulkFileName}</CodeBadge>}
            </div>
            {bulkPreviewRows.length > 0 && (
              <Spacings.Stack scale="s">
                <ContentNotification type={bulkPreviewRows.every(r => r.valid) ? 'info' : 'warning'}>
                  Dry-Run Validation Summary: {bulkPreviewRows.filter(r => r.valid).length} valid (
                  {bulkPreviewRows.filter(r => r.valid && r.operation === 'create').length} create,{' '}
                  {bulkPreviewRows.filter(r => r.valid && r.operation === 'update').length} update) /{' '}
                  {bulkPreviewRows.filter(r => !r.valid).length} blocked out of {bulkPreviewRows.length} spreadsheet row(s).
                  {!bulkPreviewRows.every(r => r.valid) && ' Fix all blocked rows in Excel and re-upload before importing.'}
                </ContentNotification>
                <DataTable<ValidatedBulkProductRow>
                  isCondensed
                  rows={bulkPreviewRows}
                  columns={[
                    {key: 'rowNumber', label: 'Row'},
                    {key: 'mode', label: 'Action'},
                    {key: 'sku', label: 'SKU'},
                    {key: 'name', label: 'Product Name'},
                    {key: 'store', label: 'Target Store / Selection'},
                    {key: 'price', label: 'Price'},
                    {key: 'validation', label: 'Validation Status'},
                  ]}
                  itemRenderer={(row, col) => {
                    if (col.key === 'rowNumber') return row.rowNumber;
                    if (col.key === 'mode') {
                      return (
                        <StatusPill
                          label={row.operation === 'update' ? 'Update & Publish' : 'Create & Publish'}
                          tone={row.operation === 'update' ? 'info' : 'brand'}
                        />
                      );
                    }
                    if (col.key === 'sku') return <CodeBadge>{row.sku || '—'}</CodeBadge>;
                    if (col.key === 'name') {
                      const displayTitle = row.name.en || row.name['zh-TW'] || row.name['zh-CN'] || '(Keep Global Default)';
                      return <strong>{displayTitle}</strong>;
                    }
                    if (col.key === 'store') return <CodeBadge>{row.tailorStoreKey || row.targetSelectionKey}</CodeBadge>;
                    if (col.key === 'price') {
                      return row.hasPriceUpdate ? `${row.currency} ${(row.centAmount / 100).toFixed(2)}` : 'Keep current';
                    }
                    return row.valid ? (
                      <StatusPill
                        label={row.tailorStoreKey ? `✓ Ready (${row.tailorStoreKey} Tailoring)` : `✓ Ready (${row.targetSelectionKey})`}
                        tone="success"
                      />
                    ) : (
                      <span style={{color: '#b42318', fontSize: 12}}>{row.errors.join(' ')}</span>
                    );
                  }}
                />
                <Spacings.Inline>
                  <PrimaryButton
                    label={bulkBusy ? 'Applying Bulk Changes…' : `Apply & Publish ${bulkPreviewRows.length} Row(s)`}
                    isDisabled={bulkBusy || !bulkPreviewRows.every(r => r.valid)}
                    onClick={() => void executeBulkProductImport()}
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

export default function ProductOperationsWorkbench({
  project,
  canManage = false,
  inventoryPolicy,
}: {
  project: string;
  canManage?: boolean;
  inventoryPolicy?: InventoryOperatorPolicy;
}) {
  const api = useCommerceApi();
  const [rows, setRows] = useState<WorkbenchRow[]>([]);
  const [selected, setSelected] = useState<Product>();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState(0);
  const [catalogOptions, setCatalogOptions] = useState<Array<{value: string; label: string}>>([]);

  const [search, setSearch] = useState('');
  const [catalog, setCatalog] = useState('all');
  const [warehouse, setWarehouse] = useState('all');
  const [status, setStatus] = useState('all');
  const [published, setPublished] = useState('all');
  const [page, setPage] = useState(0);

  const operatorStoreKey = resolveOperatorStoreKey(inventoryPolicy);
  const localPrefix = operatorStoreKey ? PROPERTY_SKU_PREFIXES[operatorStoreKey]?.[0] || 'PROP-' : 'PROP-';
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createMsg, setCreateMsg] = useState('');
  const [newType, setNewType] = useState<'rw-general-merchandise' | 'rw-perishable' | 'rw-gift-card'>('rw-general-merchandise');
  const [newKey, setNewKey] = useState('');
  const [newSku, setNewSku] = useState(localPrefix);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [newCurrency, setNewCurrency] = useState('HKD');
  const [newAmount, setNewAmount] = useState('680.00');
  const [newStockOrQuota, setNewStockOrQuota] = useState('12');
  const [newGiftFormat, setNewGiftFormat] = useState<'digital' | 'physical'>('digital');
  const [newMethods, setNewMethods] = useState<FulfilmentMethodKey[]>(['HomeDelivery', 'ClickAndCollect']);

  async function createLocalPropertyProduct() {
    if (!operatorStoreKey || !canManage || createBusy) return;
    if (!/^[a-z0-9][a-z0-9_-]{2,127}$/.test(newKey.trim())) {
      return setError('Provide a lowercase product key (e.g. rw-hk-signature-tea).');
    }
    if (!newSku.trim().startsWith(localPrefix)) return setError(`Property-exclusive SKU must start with ${localPrefix}`);
    if (!newName.trim() || !/^[a-z0-9][a-z0-9-]{1,127}$/.test(newSlug.trim())) {
      return setError('Provide English product name and lowercase URL slug.');
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(newAmount.trim())) return setError('Provide a valid non-negative price amount.');
    if (!newMethods.length) return setError('Select at least one eligible fulfilment method.');
    setCreateBusy(true);
    setError('');
    setCreateMsg('');
    try {
      const [w, f = ''] = newAmount.trim().split('.');
      const centAmount = Number(w) * 100 + Number(f.padEnd(2, '0'));
      const [chPage, taxPage] = await Promise.all([
        api<{results: Array<{id: string; key?: string}>}>('channels?limit=100'),
        api<{results: Array<{id: string; key?: string}>}>('tax-categories?limit=20').catch(() => ({results: []})),
      ]);
      const distKey = `rw-dist-${operatorStoreKey.replace(/^rosewood-/, '')}`;
      const supplyKey = `rw-hotel-${operatorStoreKey.replace(/^rosewood-/, '')}`;
      const distCh = (chPage.results || []).find(c => c.key === distKey);
      const supCh = (chPage.results || []).find(c => c.key === supplyKey);
      const desiredTaxKey = newType === 'rw-gift-card' ? 'rw-zero-tax' : 'rw-standard-tax';
      const taxCat = (taxPage.results || []).find(t => t.key === desiredTaxKey) || taxPage.results?.[0];
      const isPerishable = newType === 'rw-perishable';
      const isDigitalGift = newType === 'rw-gift-card' && newGiftFormat === 'digital';
      const qtyNum = Number(newStockOrQuota.trim() || '0');
      const attributes: Array<Record<string, unknown>> = [
        {name: 'productOrigin', value: 'property'},
        {name: 'ownerStoreKey', value: operatorStoreKey},
        {name: 'eligibleFulfilmentMethods', value: [...new Set(newMethods)]},
        ...(isPerishable ? [{name: 'productQuota', value: qtyNum}] : []),
        ...(newType === 'rw-gift-card' ? [{name: 'giftCardFormat', value: newGiftFormat}] : []),
      ];
      const created = await api<Product>('products', {
        key: newKey.trim(),
        productType: {typeId: 'product-type', key: newType},
        ...(taxCat?.id ? {taxCategory: {typeId: 'tax-category', id: taxCat.id}} : {}),
        name: {en: newName.trim()},
        slug: {en: newSlug.trim()},
        publish: true,
        masterVariant: {
          sku: newSku.trim(),
          key: newSku.trim().toLowerCase(),
          prices: [
            {value: {type: 'centPrecision', currencyCode: newCurrency.trim().toUpperCase(), centAmount}},
            ...(distCh?.id
              ? [
                  {
                    value: {type: 'centPrecision', currencyCode: newCurrency.trim().toUpperCase(), centAmount},
                    channel: {typeId: 'channel', id: distCh.id},
                  },
                ]
              : []),
          ],
          attributes,
        },
      });
      const localSelKey = `${operatorStoreKey}-local`;
      const sel = await api<{id: string; version: number}>(`product-selections/key=${encodeURIComponent(localSelKey)}`);
      await api(`product-selections/key=${encodeURIComponent(localSelKey)}`, {
        version: sel.version,
        actions: [
          {
            action: 'addProduct',
            product: {typeId: 'product', id: created.id},
            variantSelection: {type: 'includeOnly', skus: [newSku.trim()]},
          },
        ],
      });
      if (!isPerishable && !isDigitalGift && supCh?.id && Number.isSafeInteger(qtyNum) && qtyNum >= 0) {
        await api('inventory', {
          sku: newSku.trim(),
          quantityOnStock: qtyNum,
          supplyChannel: {typeId: 'channel', id: supCh.id},
        });
      }
      setCreateMsg(`Created and published property-exclusive product ${newSku.trim()} (assigned to ${localSelKey}).`);
      setCreateOpen(false);
      setAttempt(n => n + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setCreateBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setWarning('');
    setRows([]);
    setProducts([]);
    setProgress(0);
    setCatalogOptions([]);
    (async () => {
      try {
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
          const result = await api<{results: Product[]}>(`products?${params}`);
          if (!active) return;
          if (!Array.isArray(result.results) || result.results.some(row => seen.has(row.id))) {
            throw Error('Product scan did not advance. Refresh before using these results.');
          }
          result.results.forEach(row => seen.add(row.id));
          all.push(...result.results);
          setProgress(all.length);
          if (result.results.length < 500) break;
          if (all.length >= 3000) {
            throw Error('The catalog reaches the 3,000-product workbench limit. Use native Products to narrow the selection.');
          }
          last = all.at(-1)!.id;
        }
        const inventory: Inventory[] = [];
        last = '';
        const inventorySeen = new Set<string>();
        let inventoryComplete = true;
        try {
          for (;;) {
            const q = new URLSearchParams({
              limit: '500',
              sort: 'id asc',
              withTotal: 'false',
              expand: 'supplyChannel',
              ...(last ? {where: `id > ${JSON.stringify(last)}`} : {}),
            });
            const result = await api<{results: Inventory[]}>(`inventory?${q}`);
            if (!active) return;
            if (!Array.isArray(result.results) || result.results.some(row => inventorySeen.has(row.id))) {
              throw Error('Inventory scan did not advance.');
            }
            result.results.forEach(row => inventorySeen.add(row.id));
            inventory.push(...result.results);
            if (result.results.length < 500) break;
            if (inventory.length >= 10000) throw Error('Inventory scan limit reached.');
            last = inventory.at(-1)!.id;
          }
        } catch {
          inventoryComplete = false;
          if (active) setWarning('Inventory could not be read completely. Availability is shown as Unknown.');
        }
        let memberships = new Map<string, Membership[]>();
        let catalogsComplete = true;
        try {
          const catalogData = await readCatalogMemberships(api);
          memberships = catalogData.memberships;
          if (active) setCatalogOptions(catalogData.selections);
        } catch {
          catalogsComplete = false;
          if (active) {
            setWarning(previous =>
              [
                previous,
                'Product Selection assignments could not be read completely. Check read access or use native Product Selections; membership is shown as unavailable.',
              ]
                .filter(Boolean)
                .join(' ')
            );
          }
        }
        if (!active) return;
        setProducts(all);
        setRows(
          all.map(product => {
            const skus = new Set(
              [product.masterData.staged.masterVariant, ...product.masterData.staged.variants].map(v => v.sku)
            );
            const warehouseRows = inventory.filter(row => skus.has(row.sku));
            return {
              ...productOperationalData(product, warehouseRows, inventoryComplete),
              catalogs: catalogsComplete ? memberships.get(product.id) || [] : null,
              warehouseRows,
            };
          })
        );
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [api, attempt]);

  useEffect(() => setPage(0), [search, catalog, warehouse, status, published]);
  const rowStatus = (row: WorkbenchRow) => (row.perishable ? 'Quota Managed' : row.digital ? 'Digital' : row.summary.status);
  const matches = rows.filter(
    row =>
      (!search || `${row.name} ${row.key} ${row.variants.map(v => v.sku).join(' ')}`.toLowerCase().includes(search.toLowerCase())) &&
      (catalog === 'all' || row.catalogs?.some(value => value.id === catalog)) &&
      (warehouse === 'all' ||
        row.primaryWarehouse === warehouse ||
        row.warehouseRows.some(entry => warehouseName(entry.supplyChannel) === warehouse)) &&
      (status === 'all' || rowStatus(row) === status) &&
      (published === 'all' || row.published === (published === 'published'))
  );

  if (selected) {
    return (
      <Spacings.Stack scale="l">
        <Spacings.Inline alignItems="center">
          <SecondaryButton label="Back to product operations" onClick={() => setSelected(undefined)} />
          <NativeLink label="Open native product" url={`${window.location.origin}/${project}/products/${selected.id}`} />
        </Spacings.Inline>
        <Text.Subheadline as="h4">{productOperationalData(selected, []).name}</Text.Subheadline>
        <ProductOperationsDetail product={selected} />
      </Spacings.Stack>
    );
  }

  return (
    <Section
      title="Product Operations"
      subtitle="Review shared, hotel, and B2B product selections alongside supply-channel stock availability"
      actions={<SecondaryButton label="Refresh products and stock" isDisabled={loading} onClick={() => setAttempt(n => n + 1)} />}
    >
      <Text.Detail>
        Review shared, hotel and B2B product selections and available inventory by supply channel. Selection assignment does not by itself
        establish Store availability.
      </Text.Detail>
      <BulkProductUploadSection
        canManage={canManage}
        inventoryPolicy={inventoryPolicy}
        preloadedProducts={products}
        disabled={loading}
        onCompleted={() => setAttempt(n => n + 1)}
      />
      {operatorStoreKey && canManage && (
        <Spacings.Stack scale="s">
          {createMsg && <ContentNotification type="success">{createMsg}</ContentNotification>}
          {!createOpen ? (
            <Spacings.Inline>
              <SecondaryButton
                label={`Create ${operatorStoreKey} Exclusive Local Product (${localPrefix}*)`}
                isDisabled={loading || createBusy}
                onClick={() => {
                  setNewSku(localPrefix);
                  setCreateOpen(true);
                }}
              />
            </Spacings.Inline>
          ) : (
            <div style={{padding: 16, borderRadius: 8, background: '#f9fafb', border: '1px solid #e4e7ec'}}>
              <Spacings.Stack scale="m">
                <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
                  <Text.Subheadline as="h5">Create Property-Exclusive Local Product</Text.Subheadline>
                  <StatusPill label={operatorStoreKey} tone="brand" />
                </div>
                <Spacings.Inline>
                  <SelectField
                    title="Product Type"
                    name="new-local-type"
                    value={newType}
                    options={[
                      {value: 'rw-general-merchandise', label: 'General Merchandise (Hotel Stock)'},
                      {value: 'rw-perishable', label: 'Perishables (Daily Product Quota)'},
                      {value: 'rw-gift-card', label: 'Gift Card / Experience Voucher'},
                    ]}
                    isDisabled={createBusy}
                    onChange={e => {
                      const val = e.target.value as 'rw-general-merchandise' | 'rw-perishable' | 'rw-gift-card';
                      setNewType(val);
                      if (val === 'rw-perishable') setNewMethods(['ClickAndCollect']);
                      else if (val === 'rw-gift-card') setNewMethods(newGiftFormat === 'digital' ? ['DigitalDelivery'] : ['HomeDelivery']);
                      else setNewMethods(['HomeDelivery', 'ClickAndCollect']);
                    }}
                  />
                  {newType === 'rw-gift-card' && (
                    <SelectField
                      title="Gift Card Variant Format"
                      name="new-gift-format"
                      value={newGiftFormat}
                      options={[
                        {value: 'digital', label: 'Digital E-Gift / Voucher'},
                        {value: 'physical', label: 'Physical Presentation Card'},
                      ]}
                      isDisabled={createBusy}
                      onChange={e => {
                        const f = e.target.value as 'digital' | 'physical';
                        setNewGiftFormat(f);
                        setNewMethods(f === 'digital' ? ['DigitalDelivery'] : ['HomeDelivery']);
                      }}
                    />
                  )}
                </Spacings.Inline>
                <Spacings.Inline>
                  <TextField title="Product Key" name="new-local-key" value={newKey} isDisabled={createBusy} onChange={e => setNewKey(e.target.value)} />
                  <TextField
                    title={`Local SKU (${localPrefix}* required)`}
                    name="new-local-sku"
                    value={newSku}
                    isDisabled={createBusy}
                    onChange={e => setNewSku(e.target.value)}
                  />
                  <TextField title="URL Slug" name="new-local-slug" value={newSlug} isDisabled={createBusy} onChange={e => setNewSlug(e.target.value)} />
                </Spacings.Inline>
                <Spacings.Inline>
                  <TextField title="English Name" name="new-local-name" value={newName} isDisabled={createBusy} onChange={e => setNewName(e.target.value)} />
                  <TextField
                    title="Currency"
                    name="new-local-currency"
                    value={newCurrency}
                    isDisabled={createBusy}
                    onChange={e => setNewCurrency(e.target.value.toUpperCase())}
                  />
                  <TextField
                    title="Selling Price"
                    name="new-local-amount"
                    value={newAmount}
                    isDisabled={createBusy}
                    onChange={e => setNewAmount(e.target.value)}
                  />
                  {(newType !== 'rw-gift-card' || newGiftFormat === 'physical') && (
                    <TextField
                      title={newType === 'rw-perishable' ? 'Daily Product Quota' : 'Opening Hotel Stock'}
                      name="new-local-stock-quota"
                      value={newStockOrQuota}
                      isDisabled={createBusy}
                      onChange={e => setNewStockOrQuota(e.target.value)}
                    />
                  )}
                </Spacings.Inline>
                <div style={{display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap'}}>
                  <Text.Detail>Eligible Fulfilment Methods:</Text.Detail>
                  {ELIGIBLE_FULFILMENT_METHODS.map(m => {
                    const checked = newMethods.includes(m);
                    return (
                      <label
                        key={m}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: checked ? '1px solid #602c3d' : '1px solid #d0d5dd',
                          background: checked ? '#fcf9fa' : '#ffffff',
                          fontSize: 12,
                          fontWeight: 500,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={createBusy}
                          onChange={e =>
                            setNewMethods(prev => (e.target.checked ? [...new Set([...prev, m])] : prev.filter(x => x !== m)))
                          }
                        />
                        {formatFulfilmentMethodLabel(m)}
                      </label>
                    );
                  })}
                </div>
                <Spacings.Inline>
                  <PrimaryButton
                    label={createBusy ? 'Creating…' : 'Create & Publish Exclusive Product'}
                    isDisabled={createBusy}
                    onClick={() => void createLocalPropertyProduct()}
                  />
                  <SecondaryButton label="Cancel" isDisabled={createBusy} onClick={() => setCreateOpen(false)} />
                </Spacings.Inline>
              </Spacings.Stack>
            </div>
          )}
        </Spacings.Stack>
      )}
      <TextField name="product-query" title="Product name, key or SKU" value={search} onChange={e => setSearch(e.target.value)} />
      <Spacings.Inline>
        <SelectField
          name="catalog"
          title="Catalog"
          value={catalog}
          options={[{value: 'all', label: 'All product selections'}, ...catalogOptions]}
          onChange={e => setCatalog(String(e.target.value))}
        />
        <SelectField
          name="warehouse"
          title="Warehouse"
          value={warehouse}
          options={[
            'all',
            ...new Set(rows.flatMap(row => [row.primaryWarehouse, ...row.warehouseRows.map(entry => warehouseName(entry.supplyChannel))])),
          ].map(value => ({value, label: value === 'all' ? 'All warehouses' : value}))}
          onChange={e => setWarehouse(String(e.target.value))}
        />
        <SelectField
          name="status"
          title="Inventory Status"
          value={status}
          options={['all', 'In Stock', 'Low Stock', 'Out of Stock', 'Quota Managed', 'Unknown', 'Digital'].map(value => ({
            value,
            label: value === 'all' ? 'All statuses' : value,
          }))}
          onChange={e => setStatus(String(e.target.value))}
        />
        <SelectField
          name="published"
          title="Published Status"
          value={published}
          options={[
            {value: 'all', label: 'All products'},
            {value: 'published', label: 'Published'},
            {value: 'draft', label: 'Unpublished'},
          ]}
          onChange={e => setPublished(String(e.target.value))}
        />
      </Spacings.Inline>
      <Notice error={error} />
      {warning && <ContentNotification type="warning">{warning}</ContentNotification>}
      {loading ? (
        <React.Fragment>
          <LoadingSpinner />
          <Text.Detail>Reading live products: {progress}</Text.Detail>
        </React.Fragment>
      ) : (
        <React.Fragment>
          <Text.Body>{matches.length} matching products</Text.Body>
          <div role="region" aria-label="Product operations table" tabIndex={0} style={{width: '100%', minWidth: 0, maxWidth: '100%', overflowX: 'auto'}}>
            <DataTable<WorkbenchRow>
              isCondensed
              maxWidth="100%"
              wrapHeaderLabels={false}
              rows={matches.slice(page * 20, (page + 1) * 20)}
              columns={[
                {key: 'name', label: 'Product Name', width: 'minmax(220px, 2fr)'},
                {key: 'image', label: 'Product Image', width: '110px'},
                {key: 'key', label: 'Product Key', width: '170px'},
                {key: 'catalogs', label: 'Catalog Assignment', width: '200px'},
                {key: 'primaryWarehouse', label: 'Primary Fulfilment Warehouse', width: '210px'},
                {key: 'available', label: 'Available Inventory', width: '165px'},
                {key: 'status', label: 'Inventory Status', width: '164px'},
                {key: 'published', label: 'Published Status', width: '150px'},
                {key: 'open', label: 'Action', width: '175px'},
              ]}
              itemRenderer={(row, col) => {
                if (col.key === 'image') {
                  return row.image ? (
                    <img
                      src={row.image}
                      alt={row.name}
                      style={{
                        width: 48,
                        height: 48,
                        minWidth: 48,
                        flexShrink: 0,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid #e4e7ec',
                        background: '#f9fafb',
                      }}
                    />
                  ) : (
                    <span style={{fontSize: 11, color: '#667085'}}>No image</span>
                  );
                }
                if (col.key === 'key') return <CodeBadge>{row.key || row.id}</CodeBadge>;
                if (col.key === 'catalogs') {
                  return row.catalogs?.map(value => value.detail).join(' / ') || (row.catalogs ? 'Not assigned' : 'Not available');
                }
                if (col.key === 'available') {
                  return row.perishable ? `Quota: ${row.totalQuota ?? 0}` : row.digital ? 'Not applicable' : row.summary.available ?? 'Unknown';
                }
                if (col.key === 'status') {
                  const label = row.perishable
                    ? 'Quota Managed'
                    : row.digital
                      ? row.published
                        ? 'Active digital product'
                        : 'Unpublished digital product'
                      : row.summary.status;
                  const tone =
                    label === 'In Stock' || label === 'Active digital product'
                      ? 'success'
                      : label === 'Low Stock'
                        ? 'warning'
                        : label === 'Out of Stock'
                          ? 'critical'
                          : label === 'Quota Managed'
                            ? 'info'
                            : 'neutral';
                  return <StatusPill label={label} tone={tone} />;
                }
                if (col.key === 'published') {
                  return <StatusPill label={row.published ? 'Published' : 'Unpublished'} tone={row.published ? 'success' : 'warning'} />;
                }
                if (col.key === 'open') {
                  return <SecondaryButton label="View operations" onClick={() => setSelected(products.find(p => p.id === row.id))} />;
                }
                return String(row[col.key as 'name' | 'primaryWarehouse']);
              }}
            />
          </div>
          <Spacings.Inline alignItems="center">
            <SecondaryButton label="Previous" isDisabled={page === 0} onClick={() => setPage(p => p - 1)} />
            <Text.Body>Page {page + 1}</Text.Body>
            <SecondaryButton label="Next" isDisabled={(page + 1) * 20 >= matches.length} onClick={() => setPage(p => p + 1)} />
          </Spacings.Inline>
        </React.Fragment>
      )}
    </Section>
  );
}
