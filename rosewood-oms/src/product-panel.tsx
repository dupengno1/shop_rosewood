import React, {useCallback, useEffect, useRef, useState} from 'react';
import DataTable from '@commercetools-uikit/data-table';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import {ContentNotification} from '@commercetools-uikit/notifications';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import SelectField from '@commercetools-uikit/select-field';
import {useCommerceApi, localized, type Product} from './api';
import {
  ELIGIBLE_FULFILMENT_METHODS,
  errorMessage,
  extractProductGovernanceMeta,
  formatFulfilmentMethodLabel,
  formatProductTypeLabel,
  mergeGlobalAndStoreTailoringDraft,
  productQuality,
  resolveProductEditPermissions,
  type FulfilmentMethodKey,
  type ProductTailoringResource,
} from './domain';
import {CodeBadge, KeyValueGrid, NativeLink, Notice, Section, StatusPill, SubNavTabs} from './shared';
import InventoryPanel from './inventory-panel';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {BulkProductUploadSection, ProductOperationsDetail} from './product-operations';
import {productOperationalData} from './operations-data';
import PricePanel from './price-panel';

type ProductSectionTab = 'all' | 'assortment' | 'pricing' | 'publishing' | 'inventory' | 'bulk';
type PromotionRow = {id: string; key?: string; name: string; summary: string; scopeLabel: string; predicate?: string};

const STORE_TAILORING_OPTIONS = [
  {value: 'rosewood-hk', label: 'Rosewood Hong Kong (rosewood-hk)'},
  {value: 'rosewood-munich', label: 'Rosewood Munich (rosewood-munich)'},
  {value: 'rosewood-london', label: 'Rosewood London (rosewood-london)'},
  {value: 'rosewood-global', label: 'Global B2C (rosewood-global)'},
];

function humanizePromotionScope(predicate?: string): string {
  const raw = String(predicate || '').trim();
  if (!raw) return 'All Eligible Channels';
  const parts: string[] = [];
  if (/customerGroup\.id\s+is\s+not\s+defined/i.test(raw)) parts.push('B2C Retail (Excludes B2B Groups)');
  else if (/customerGroup/i.test(raw)) parts.push('Customer Group Scoped');
  const skuMatch = raw.match(/sku\s*=\s*"([^"]+)"/i);
  if (skuMatch?.[1]) parts.push(`SKU ${skuMatch[1]}`);
  return parts.length ? parts.join(' · ') : raw;
}

export default function ProductPanel({
  id,
  variantId,
  hostStoreKey,
  nativeUrl,
  canManage,
  canEditPrices = false,
  canPublish = false,
  mode = 'all',
  inventoryPolicy,
}: {
  id: string;
  variantId?: number;
  hostStoreKey?: string;
  nativeUrl: string;
  canManage: boolean;
  canEditPrices?: boolean;
  canPublish?: boolean;
  mode?: 'all' | 'pim';
  inventoryPolicy?: InventoryOperatorPolicy;
}) {
  const api = useCommerceApi();
  const [product, setProduct] = React.useState<Product>();
  const [resolvedTypeLabel, setResolvedTypeLabel] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ProductSectionTab>('all');
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false), [confirmed, setConfirmed] = useState(false), [needsReload, setNeedsReload] = useState(false);
  const [selected, setSelected] = useState(variantId ? String(variantId) : '');
  const [localEditOpen, setLocalEditOpen] = useState(false), [draftNameEn, setDraftNameEn] = useState(''), [draftDescEn, setDraftDescEn] = useState(''), [draftMethods, setDraftMethods] = useState<FulfilmentMethodKey[]>([]);
  const [promotions, setPromotions] = useState<PromotionRow[] | null>(null), [promoLoading, setPromoLoading] = useState(false);
  const [targetStoreKey, setTargetStoreKey] = useState<string>(hostStoreKey || 'rosewood-hk');
  const [storeTailoring, setStoreTailoring] = useState<ProductTailoringResource | null>(null);
  const [tailoringLoadedForStore, setTailoringLoadedForStore] = useState<string | null>(null);
  const [tailoringLoading, setTailoringLoading] = useState(false);
  const [tailoringEditOpen, setTailoringEditOpen] = useState(false);
  const [tailorNameEn, setTailorNameEn] = useState('');
  const [tailorNameZhCn, setTailorNameZhCn] = useState('');
  const [tailorNameZhTw, setTailorNameZhTw] = useState('');
  const [tailorDescEn, setTailorDescEn] = useState('');
  const [tailorDescZhTw, setTailorDescZhTw] = useState('');
  const saving = useRef(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    setPreview(false);
    setConfirmed(false);
    try {
      setProduct(await api<Product>(`products/${id}`));
      setNeedsReload(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api, id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    let active = true;
    const typeId = product?.productType?.id;
    const inlineKey = product?.productType?.obj?.key;
    if (!typeId || inlineKey) {
      setResolvedTypeLabel(null);
      return () => {
        active = false;
      };
    }
    api<{key?: string; name?: string}>(`product-types/${encodeURIComponent(typeId)}`)
      .then(pt => {
        if (active && (pt?.key || pt?.name)) setResolvedTypeLabel(pt.key || pt.name || null);
      })
      .catch(() => {
        if (active) setResolvedTypeLabel(null);
      });
    return () => {
      active = false;
    };
  }, [api, product?.productType?.id, product?.productType?.obj?.key]);

  const quality = product ? productQuality(product) : null;
  const governance = product ? extractProductGovernanceMeta(product) : null;
  const capabilities = product ? resolveProductEditPermissions(product, inventoryPolicy, {canManage, canEditPrices, canPublish}) : null;
  const effectiveCanEditPrices = Boolean(capabilities?.canEditPrices);
  const effectiveCanEditB2bPrices = Boolean(capabilities?.canEditB2bPrices);
  const effectiveCanPublish = Boolean(capabilities?.canPublish);
  const effectiveCanEditMaster = Boolean(capabilities?.canEditMasterAndFulfilment);
  const effectiveStoreKey = capabilities?.operatorStoreKey || targetStoreKey;
  const effectiveCanEditStoreTailoring = Boolean(capabilities?.canEditStoreTailoring);
  const mergedTailoring = product
    ? mergeGlobalAndStoreTailoringDraft(product, tailoringLoadedForStore === effectiveStoreKey ? storeTailoring : null)
    : null;

  const loadStoreTailoring = useCallback(
    async (storeKeyToLoad: string) => {
      if (!storeKeyToLoad || tailoringLoading) return;
      setTailoringLoading(true);
      setError('');
      try {
        const q = new URLSearchParams({where: `product(id=${JSON.stringify(id)})`, limit: '1'});
        const page = await api<{results?: ProductTailoringResource[]}>(
          `in-store/key=${encodeURIComponent(storeKeyToLoad)}/product-tailoring?${q}`
        );
        const found = page.results?.[0] || null;
        setStoreTailoring(found);
        setTailoringLoadedForStore(storeKeyToLoad);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setTailoringLoading(false);
      }
    },
    [api, id, tailoringLoading]
  );

  useEffect(() => {
    if (capabilities?.operatorStoreKey && targetStoreKey !== capabilities.operatorStoreKey) {
      setTargetStoreKey(capabilities.operatorStoreKey);
    }
  }, [capabilities?.operatorStoreKey, targetStoreKey]);

  useEffect(() => {
    if (hostStoreKey && product && tailoringLoadedForStore !== hostStoreKey && !tailoringLoading) {
      void loadStoreTailoring(hostStoreKey);
    }
  }, [hostStoreKey, loadStoreTailoring, product, tailoringLoadedForStore, tailoringLoading]);

  async function saveStoreTailoringFromDraft(
    customOverrides?: {name?: Record<string, string>; description?: Record<string, string>},
    publishNow = true
  ) {
    if (!product || !effectiveCanEditStoreTailoring || saving.current || busy) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const q = new URLSearchParams({where: `product(id=${JSON.stringify(product.id)})`, limit: '1'});
      const existingPage = await api<{results?: ProductTailoringResource[]}>(
        `in-store/key=${encodeURIComponent(effectiveStoreKey)}/product-tailoring?${q}`
      );
      const existing = existingPage.results?.[0] || null;
      const baseMerged = mergeGlobalAndStoreTailoringDraft(product, existing);
      const nextName = {...baseMerged.name, ...(customOverrides?.name || {})};
      const nextDesc = {...baseMerged.description, ...(customOverrides?.description || {})};

      let updated: ProductTailoringResource;
      if (!existing) {
        updated = await api<ProductTailoringResource>(`in-store/key=${encodeURIComponent(effectiveStoreKey)}/product-tailoring`, {
          product: {typeId: 'product', id: product.id},
          name: nextName,
          ...(Object.keys(nextDesc).length > 0 ? {description: nextDesc} : {}),
          publish: publishNow,
        });
      } else {
        const actions: Array<Record<string, unknown>> = [{action: 'setName', name: nextName, staged: true}];
        if (Object.keys(nextDesc).length > 0) {
          actions.push({action: 'setDescription', description: nextDesc, staged: true});
        }
        if (publishNow) actions.push({action: 'publish'});
        updated = await api<ProductTailoringResource>(
          `in-store/key=${encodeURIComponent(effectiveStoreKey)}/products/${encodeURIComponent(product.id)}/product-tailoring`,
          {version: existing.version, actions}
        );
      }
      setStoreTailoring(updated);
      setTailoringLoadedForStore(effectiveStoreKey);
      setTailoringEditOpen(false);
      setMessage(
        publishNow
          ? `Store product information for ${effectiveStoreKey} initialized from Global defaults, saved, and published. Refresh the native Merchant Center page to view pre-filled Store fields.`
          : `Staged Store product information saved for ${effectiveStoreKey}.`
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function inspectActivePromotions() {
    if (!product || promoLoading) return;
    setPromoLoading(true);
    setError('');
    try {
      const skus = new Set(
        [product.masterData.staged.masterVariant, ...product.masterData.staged.variants]
          .map(v => v.sku)
          .filter((s): s is string => Boolean(s))
      );
      const page = await api<{
        results?: Array<{
          id: string;
          key?: string;
          name?: Record<string, string>;
          predicate?: string;
          isActive?: boolean;
          value?: {type?: string; permyriad?: number; money?: Array<{currencyCode: string; centAmount: number}>};
        }>;
      }>('product-discounts?where=isActive%3Dtrue&limit=25');
      const matched: PromotionRow[] = (page.results || [])
        .filter(d => {
          const pred = String(d.predicate || '');
          if (!pred) return false;
          return [...skus].some(s => pred.includes(s)) || (!pred.includes('sku') && pred.includes('true'));
        })
        .map(d => {
          const moneySummary =
            Array.isArray(d.value?.money) && d.value!.money.length
              ? d.value!.money.map(m => `-${m.currencyCode} ${(m.centAmount / 100).toFixed(2)}`).join(' · ')
              : typeof d.value?.permyriad === 'number'
                ? `-${(d.value.permyriad / 100).toFixed(1)}%`
                : d.value?.type || 'Active discount';
          return {
            id: d.id,
            key: d.key,
            name: localized(d.name) || d.key || d.id,
            summary: moneySummary,
            scopeLabel: humanizePromotionScope(d.predicate),
            predicate: d.predicate,
          };
        });
      setPromotions(matched);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPromoLoading(false);
    }
  }

  async function togglePropertyCuratedAssortment(include: boolean) {
    if (!product || !capabilities?.canToggleCuratedAssortment || !capabilities.curatedSelectionKey || saving.current || busy) return;
    const skus = [product.masterData.staged.masterVariant, ...product.masterData.staged.variants]
      .map(v => v.sku)
      .filter((s): s is string => Boolean(s));
    if (!skus.length) return setError('Global product has no valid SKUs to assign.');
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const sel = await api<{id: string; version: number; key?: string}>(
        `product-selections/key=${encodeURIComponent(capabilities.curatedSelectionKey)}`
      );
      const action = include
        ? {action: 'addProduct', product: {typeId: 'product', id: product.id}, variantSelection: {type: 'includeOnly', skus}}
        : {action: 'removeProduct', product: {typeId: 'product', id: product.id}};
      await api(`product-selections/key=${encodeURIComponent(capabilities.curatedSelectionKey)}`, {
        version: sel.version,
        actions: [action],
      });
      setMessage(
        include
          ? `Added global SKU (${skus.join(', ')}) to ${capabilities.curatedSelectionKey} (zero product duplication; global pricing and promotions preserved).`
          : `Removed global SKU (${skus.join(', ')}) from ${capabilities.curatedSelectionKey} (Global B2C and other hotel storefronts remain unaffected).`
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function saveMasterAndFulfilment() {
    if (!product || !effectiveCanEditMaster || saving.current || busy) return;
    if (!draftNameEn.trim()) return setError('Product English name is required.');
    if (!draftMethods.length) return setError('Select at least one eligible fulfilment method for this SKU.');
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const fresh = await api<Product>(`products/${id}`);
      if (fresh.version !== product.version) throw new Error('Product version changed. Refresh and review again.');
      const allVars = [fresh.masterData.staged.masterVariant, ...fresh.masterData.staged.variants];
      const targetVar = allVars.find(v => String(v.id) === selected) || allVars[0];
      const actions: Array<Record<string, unknown>> = [
        {action: 'changeName', name: {...(fresh.masterData.staged.name || {}), en: draftNameEn.trim()}, staged: true},
        {action: 'setDescription', description: {...(fresh.masterData.staged.description || {}), en: draftDescEn.trim()}, staged: true},
        {action: 'setAttribute', variantId: targetVar.id, name: 'eligibleFulfilmentMethods', value: [...new Set(draftMethods)], staged: true},
      ];
      const updated = await api<Product>(`products/${id}`, {version: fresh.version, actions});
      setProduct(updated);
      setLocalEditOpen(false);
      setPreview(false);
      setConfirmed(false);
      setMessage('Staged product details and SKU eligible fulfilment methods saved. Review changes below before publishing.');
    } catch (e) {
      setError(errorMessage(e));
      setNeedsReload(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function publish() {
    const canPublishProductNow = Boolean(effectiveCanPublish && product && quality?.readyToPublish && (product.masterData.hasStagedChanges || !product.masterData.published));
    const canPublishTailoringNow = Boolean(
      effectiveCanEditStoreTailoring &&
        tailoringLoadedForStore === effectiveStoreKey &&
        storeTailoring &&
        mergedTailoring?.tailoringNeedsPublish
    );
    if ((!canPublishProductNow && !canPublishTailoringNow) || saving.current || !product || !preview || !confirmed || needsReload) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const publishedTargets: string[] = [];
      if (canPublishProductNow) {
        const result = await api<Product>(`products/${id}`, {version: product.version, actions: [{action: 'publish'}]});
        setProduct(result);
        publishedTargets.push('Global Product (including prices)');
      }
      if (canPublishTailoringNow && storeTailoring) {
        const updatedTailoring = await api<ProductTailoringResource>(
          `in-store/key=${encodeURIComponent(effectiveStoreKey)}/products/${encodeURIComponent(product.id)}/product-tailoring`,
          {version: storeTailoring.version, actions: [{action: 'publish'}]}
        );
        setStoreTailoring(updatedTailoring);
        publishedTargets.push(`Store Tailoring (${effectiveStoreKey})`);
      }
      setPreview(false);
      setConfirmed(false);
      setMessage(`Published ${publishedTargets.join(' and ')}. Refresh the native page and storefront to view live changes.`);
    } catch (e) {
      setError(errorMessage(e));
      setNeedsReload(true);
      setPreview(false);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (loading && !product) return <LoadingSpinner />;
  if (!product || !quality) {
    return (
      <React.Fragment>
        <Notice error={error} />
        <SecondaryButton label="Reload Product" onClick={() => void reload()} />
      </React.Fragment>
    );
  }

  const staged = product.masterData.staged;
  const variants = [staged.masterVariant, ...staged.variants];
  const current = variants.find(v => String(v.id) === selected) || variants[0];
  const currentMeta = governance?.variants.find(v => v.id === current?.id || v.sku === current?.sku);
  const primaryImageUrl = current?.images?.[0]?.url || staged.masterVariant?.images?.[0]?.url || '';
  const productTypeDisplay = formatProductTypeLabel(resolvedTypeLabel || product.productType?.obj?.key || product.productType?.id, governance);
  const primaryWarehouseLabel = productOperationalData(product, [], false).primaryWarehouse;
  const nativeProductUrl = new URL(nativeUrl);
  nativeProductUrl.pathname = nativeProductUrl.pathname.split('/').slice(0, 4).join('/');
  nativeProductUrl.search = '';

  const quotaContext =
    governance?.isPerishable && currentMeta?.productQuota !== null && currentMeta?.productQuota !== undefined && current
      ? {
          productId: product.id,
          productVersion: product.version,
          variantId: current.id,
          productQuota: currentMeta.productQuota,
          ownerStoreKey: governance.ownerStoreKey,
          canEditQuota: Boolean(capabilities?.canEditPerishableQuota),
          onProductUpdated: (updated: Product) => {
            setProduct(updated);
            setPreview(false);
            setConfirmed(false);
          },
        }
      : undefined;

  const showAssortment = activeTab === 'all' || activeTab === 'assortment';
  const showPricing = activeTab === 'all' || activeTab === 'pricing';
  const showPublishing = activeTab === 'all' || activeTab === 'publishing';
  const showInventory = mode === 'all' && (activeTab === 'all' || activeTab === 'inventory');
  const showBulk = activeTab === 'bulk';
  const combinedDiffs = [
    ...quality.diffs,
    ...(tailoringLoadedForStore === effectiveStoreKey && mergedTailoring ? mergedTailoring.diffs : []),
  ];
  const hasPendingTailoringPublish = Boolean(
    effectiveCanEditStoreTailoring && tailoringLoadedForStore === effectiveStoreKey && mergedTailoring?.tailoringNeedsPublish
  );
  const hasPendingProductPublish = Boolean(
    effectiveCanPublish && quality.readyToPublish && (product.masterData.hasStagedChanges || !product.masterData.published)
  );

  return (
    <Spacings.Stack scale="l">
      <Notice error={error} message={message} />
      {capabilities?.governanceBanner && <ContentNotification type="info">{capabilities.governanceBanner}</ContentNotification>}

      {/* Product Hero Summary Card */}
      <section
        style={{
          background: '#ffffff',
          border: '1px solid #e4e7ec',
          borderRadius: 10,
          padding: '18px 20px',
          boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
        }}
      >
        <Spacings.Stack scale="m">
          <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14}}>
            <div style={{display: 'flex', gap: 14, alignItems: 'center', minWidth: 220, flex: 1}}>
              {primaryImageUrl ? (
                <img
                  src={primaryImageUrl}
                  alt={localized(staged.name) || 'Product thumbnail'}
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 8,
                    objectFit: 'cover',
                    border: '1px solid #eaecf0',
                    background: '#f9fafb',
                    flexShrink: 0,
                  }}
                />
              ) : (
                <div
                  aria-label="No product image"
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 8,
                    border: '1px dashed #d0d5dd',
                    background: '#f9fafb',
                    color: '#667085',
                    fontSize: 11,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    flexShrink: 0,
                  }}
                >
                  No Image
                </div>
              )}

              <div style={{minWidth: 0}}>
                <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
                  <Text.Subheadline as="h4">{localized(staged.name)}</Text.Subheadline>
                  <StatusPill
                    label={product.masterData.published ? 'Published' : 'Unpublished'}
                    tone={product.masterData.published ? 'success' : 'warning'}
                    withDot
                  />
                  {product.masterData.hasStagedChanges && <StatusPill label="Staged Changes" tone="warning" />}
                  <StatusPill
                    label={
                      governance?.productOrigin === 'property'
                        ? `Property Exclusive · ${governance.ownerStoreKey || 'Hotel'}`
                        : 'Global Catalog'
                    }
                    tone={governance?.productOrigin === 'property' ? 'brand' : 'info'}
                  />
                  <StatusPill
                    label={effectiveCanEditMaster ? 'Editable (Owner)' : 'Read-Only (Locked)'}
                    tone={effectiveCanEditMaster ? 'success' : 'neutral'}
                  />
                </div>
                <div style={{fontSize: 13, color: '#475467', marginTop: 4, lineHeight: 1.45}}>
                  {localized(staged.description) || 'No product description configured.'}
                </div>
                <div style={{fontSize: 12, color: '#667085', marginTop: 4}}>
                  Version {product.version} · {variants.length} {variants.length === 1 ? 'variant' : 'variants'}
                  {product.key ? ` · Key: ${product.key}` : ''}
                </div>
              </div>
            </div>

            <div style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap'}}>
              <SecondaryButton label="Refresh Data" isDisabled={busy || loading} onClick={() => void reload()} />
              <NativeLink url={nativeProductUrl.href} label="Open Native Product" />
            </div>
          </div>

          <KeyValueGrid
            items={[
              {label: 'Product Type', value: productTypeDisplay},
              {label: 'Selected SKU', value: <CodeBadge>{current?.sku || 'No SKU'}</CodeBadge>},
              {
                label: 'Eligible Fulfilment',
                value: currentMeta?.eligibleFulfilmentMethods?.length ? (
                  <span style={{display: 'inline-flex', gap: 6, flexWrap: 'wrap'}}>
                    {currentMeta.eligibleFulfilmentMethods.map(m => (
                      <StatusPill key={m} label={formatFulfilmentMethodLabel(m)} tone="neutral" />
                    ))}
                  </span>
                ) : (
                  'Default Routing'
                ),
              },
              {label: 'Primary Warehouse', value: primaryWarehouseLabel},
            ]}
          />
        </Spacings.Stack>
      </section>

      <SubNavTabs
        label="Product Governance Sections"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          {value: 'all', label: 'All Sections'},
          {value: 'assortment', label: 'Assortment & Store Copy'},
          {value: 'pricing', label: 'Pricing & Promotions'},
          {value: 'publishing', label: 'Quality & Publishing', count: combinedDiffs.length},
          ...(mode === 'all' ? [{value: 'inventory' as const, label: 'Warehouse Stock'}] : []),
          {value: 'bulk', label: 'Bulk Upload / Update (.xlsx)'},
        ]}
      />

      {showBulk && (
        <Section
          title="Bulk Product Upload & Store Tailoring Upsert"
          subtitle="Create new products or batch-update existing SKUs, multi-currency prices, and Store-localized product copy via Excel (.xlsx) or CSV"
        >
          <BulkProductUploadSection
            canManage={canManage}
            inventoryPolicy={inventoryPolicy}
            defaultStoreKey={hostStoreKey || capabilities?.operatorStoreKey || null}
            initiallyOpen
            disabled={busy || loading}
            onCompleted={() => {
              void reload();
              if (tailoringLoadedForStore) void loadStoreTailoring(tailoringLoadedForStore);
            }}
          />
        </Section>
      )}

      {showAssortment && capabilities?.canToggleCuratedAssortment && capabilities.curatedSelectionKey && (
        <Section
          title="Property Curated Assortment"
          subtitle="Opt global SKUs into or out of your property storefront without duplicating product records or overriding global prices"
          badge={<CodeBadge>{capabilities.curatedSelectionKey}</CodeBadge>}
        >
          <Text.Body>
            Property Administrators can independently curate which global products appear on their hotel storefront. The shared global SKU,
            master content, and active promotions remain centrally governed.
          </Text.Body>
          <Spacings.Inline>
            <PrimaryButton
              label={`Include in Curated Selection (${capabilities.curatedSelectionKey})`}
              isDisabled={busy || loading}
              onClick={() => void togglePropertyCuratedAssortment(true)}
            />
            <SecondaryButton
              label="Remove from Curated Selection"
              isDisabled={busy || loading}
              onClick={() => void togglePropertyCuratedAssortment(false)}
            />
          </Spacings.Inline>
        </Section>
      )}

      {showAssortment && effectiveCanEditMaster && (
        <Section
          title="Product Content & SKU Fulfilment"
          subtitle="Manage staged product title, description, and SKU-level fulfilment eligibility"
          badge={<StatusPill label="Owner Editable" tone="success" />}
        >
          {!localEditOpen ? (
            <Spacings.Inline>
              <SecondaryButton
                label="Edit Staged Details & SKU Fulfilment Methods"
                isDisabled={busy || loading || needsReload}
                onClick={() => {
                  setDraftNameEn(staged.name?.en || localized(staged.name));
                  setDraftDescEn(staged.description?.en || localized(staged.description));
                  setDraftMethods(currentMeta?.eligibleFulfilmentMethods?.length ? [...currentMeta.eligibleFulfilmentMethods] : ['HomeDelivery']);
                  setLocalEditOpen(true);
                }}
              />
            </Spacings.Inline>
          ) : (
            <div style={{padding: '14px 16px', background: '#f9fafb', border: '1px solid #eaecf0', borderRadius: 8}}>
              <Spacings.Stack scale="m">
                <TextField
                  name="staged-name-en"
                  title="Product Name (English)"
                  value={draftNameEn}
                  isDisabled={busy}
                  onChange={e => setDraftNameEn(e.target.value)}
                />
                <div>
                  <label
                    htmlFor="staged-desc-en"
                    style={{display: 'block', fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 4}}
                  >
                    Product Description (English)
                  </label>
                  <textarea
                    id="staged-desc-en"
                    name="staged-desc-en"
                    aria-label="English Description"
                    value={draftDescEn}
                    disabled={busy}
                    rows={3}
                    onChange={e => setDraftDescEn(e.target.value)}
                    style={{
                      padding: '8px 10px',
                      width: '100%',
                      borderRadius: 6,
                      border: '1px solid #d0d5dd',
                      fontFamily: 'inherit',
                      fontSize: 13,
                    }}
                  />
                </div>
                <div>
                  <div style={{fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 6}}>
                    Eligible Fulfilment Methods for <CodeBadge>{current?.sku}</CodeBadge>
                  </div>
                  <div style={{display: 'flex', flexWrap: 'wrap', gap: 10}}>
                    {ELIGIBLE_FULFILMENT_METHODS.map(m => {
                      const checked = draftMethods.includes(m);
                      return (
                        <label
                          key={m}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '6px 12px',
                            borderRadius: 6,
                            border: checked ? '1px solid #602c3d' : '1px solid #d0d5dd',
                            background: checked ? '#fcf9fa' : '#ffffff',
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={e =>
                              setDraftMethods(prev => (e.target.checked ? [...new Set([...prev, m])] : prev.filter(x => x !== m)))
                            }
                          />
                          {formatFulfilmentMethodLabel(m)}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <Spacings.Inline>
                  <PrimaryButton
                    label="Save Staged Content & Fulfilment"
                    isDisabled={busy || !draftNameEn.trim() || !draftMethods.length}
                    onClick={() => void saveMasterAndFulfilment()}
                  />
                  <SecondaryButton label="Cancel" isDisabled={busy} onClick={() => setLocalEditOpen(false)} />
                </Spacings.Inline>
              </Spacings.Stack>
            </div>
          )}
        </Section>
      )}

      {showAssortment && governance?.productOrigin !== 'property' && (
        <Section
          title="Store-Specific Product Information (Default Copy from Global)"
          subtitle="Pre-fill blank native Store fields from Global Product defaults, edit localized Store copy (EN / ZH-CN / ZH-TW), and publish Store Tailoring"
          badge={<CodeBadge>{effectiveStoreKey}</CodeBadge>}
          actions={
            <SecondaryButton
              label={tailoringLoading ? 'Loading Store Copy…' : `Inspect Store Copy (${effectiveStoreKey})`}
              isDisabled={busy || loading || tailoringLoading}
              onClick={() => void loadStoreTailoring(effectiveStoreKey)}
            />
          }
        >
          <Spacings.Stack scale="m">
            {!capabilities?.operatorStoreKey && (
              <div style={{maxWidth: 340}}>
                <SelectField
                  title="Target Store Context"
                  name="tailoring-store-key"
                  value={effectiveStoreKey}
                  options={STORE_TAILORING_OPTIONS}
                  isDisabled={busy || tailoringLoading}
                  onChange={e => {
                    const nextStore = String(e.target.value);
                    setTargetStoreKey(nextStore);
                    setTailoringEditOpen(false);
                  }}
                />
              </div>
            )}

            {tailoringLoadedForStore !== effectiveStoreKey ? (
              <Text.Detail>
                Select &ldquo;Inspect Store Copy ({effectiveStoreKey})&rdquo; (or open this panel from a native{' '}
                <CodeBadge>?storeKey={effectiveStoreKey}</CodeBadge> URL) to inspect Store Product Tailoring, pre-fill blank Store fields
                from the Global Product, and publish Store-specific product names or descriptions.
              </Text.Detail>
            ) : (
              <Spacings.Stack scale="m">
                <div style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap'}}>
                  <StatusPill
                    label={
                      !mergedTailoring?.tailoringExists
                        ? 'Native Store Fields Blank (Using Global Fallback)'
                        : mergedTailoring.tailoringPublished && !mergedTailoring.tailoringHasStagedChanges
                          ? 'Store Tailoring Published'
                          : 'Modified · Unpublished Store Tailoring'
                    }
                    tone={
                      !mergedTailoring?.tailoringExists
                        ? 'info'
                        : mergedTailoring.tailoringPublished && !mergedTailoring.tailoringHasStagedChanges
                          ? 'success'
                          : 'warning'
                    }
                  />
                  {mergedTailoring?.hasUnfilledNativeStoreFields && (
                    <StatusPill label="Default Global Copy Ready to Pre-fill" tone="brand" />
                  )}
                </div>

                {mergedTailoring?.tailoringNeedsPublish && (
                  <ContentNotification type="warning">
                    Store <CodeBadge>{effectiveStoreKey}</CodeBadge> has unpublished Product Tailoring changes (status:{' '}
                    <strong>Modified</strong>). The storefront queries published data only. Publish Store Tailoring below (and ensure any
                    staged Product prices are also published) for changes to appear on the storefront.
                  </ContentNotification>
                )}

                {mergedTailoring?.hasUnfilledNativeStoreFields && (
                  <ContentNotification type="info">
                    Native Merchant Center displays blank input boxes when Store Tailoring locales have not been initialized yet. Use{' '}
                    <strong>Copy Global Info to Store &amp; Publish</strong> below to pre-fill all blank Store locales from the Global
                    Product while preserving any existing Store-localized overrides.
                  </ContentNotification>
                )}

                <KeyValueGrid
                  items={[
                    {
                      label: `EN Name (${mergedTailoring?.nameSources.en === 'store-tailored' ? 'Store Tailored' : 'Global Default'})`,
                      value: mergedTailoring?.name.en || '—',
                    },
                    {
                      label: `ZH-TW Name (${mergedTailoring?.nameSources['zh-TW'] === 'store-tailored' ? 'Store Tailored' : 'Global Default'})`,
                      value: mergedTailoring?.name['zh-TW'] || '—',
                    },
                    {
                      label: `ZH-CN Name (${mergedTailoring?.nameSources['zh-CN'] === 'store-tailored' ? 'Store Tailored' : 'Global Default'})`,
                      value: mergedTailoring?.name['zh-CN'] || '—',
                    },
                  ]}
                />

                {effectiveCanEditStoreTailoring && !tailoringEditOpen && (
                  <Spacings.Inline>
                    <PrimaryButton
                      label={`Copy Global Info to Store & Publish (${effectiveStoreKey})`}
                      isDisabled={busy || tailoringLoading}
                      onClick={() => void saveStoreTailoringFromDraft(undefined, true)}
                    />
                    <SecondaryButton
                      label="Edit Store-Localized Name & Description"
                      isDisabled={busy || tailoringLoading}
                      onClick={() => {
                        setTailorNameEn(mergedTailoring?.name.en || '');
                        setTailorNameZhCn(mergedTailoring?.name['zh-CN'] || '');
                        setTailorNameZhTw(mergedTailoring?.name['zh-TW'] || '');
                        setTailorDescEn(mergedTailoring?.description.en || '');
                        setTailorDescZhTw(mergedTailoring?.description['zh-TW'] || '');
                        setTailoringEditOpen(true);
                      }}
                    />
                  </Spacings.Inline>
                )}

                {effectiveCanEditStoreTailoring && tailoringEditOpen && (
                  <div style={{padding: '14px 16px', background: '#f9fafb', border: '1px solid #eaecf0', borderRadius: 8}}>
                    <Spacings.Stack scale="m">
                      <TextField
                        name="tailor-name-en"
                        title="Store Product Name (EN · pre-filled from Global if blank)"
                        value={tailorNameEn}
                        isDisabled={busy}
                        onChange={e => setTailorNameEn(e.target.value)}
                      />
                      <TextField
                        name="tailor-name-zh-tw"
                        title="Store Product Name (ZH-TW · Traditional Chinese / HK)"
                        value={tailorNameZhTw}
                        isDisabled={busy}
                        onChange={e => setTailorNameZhTw(e.target.value)}
                      />
                      <TextField
                        name="tailor-name-zh-cn"
                        title="Store Product Name (ZH-CN · Simplified Chinese)"
                        value={tailorNameZhCn}
                        isDisabled={busy}
                        onChange={e => setTailorNameZhCn(e.target.value)}
                      />
                      <div>
                        <label
                          htmlFor="tailor-desc-en"
                          style={{display: 'block', fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 4}}
                        >
                          Store Product Description (EN)
                        </label>
                        <textarea
                          id="tailor-desc-en"
                          rows={3}
                          value={tailorDescEn}
                          disabled={busy}
                          onChange={e => setTailorDescEn(e.target.value)}
                          style={{padding: '8px 10px', width: '100%', borderRadius: 6, border: '1px solid #d0d5dd', fontFamily: 'inherit', fontSize: 13}}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="tailor-desc-zh-tw"
                          style={{display: 'block', fontSize: 12, fontWeight: 600, color: '#344054', marginBottom: 4}}
                        >
                          Store Product Description (ZH-TW · Traditional Chinese / HK)
                        </label>
                        <textarea
                          id="tailor-desc-zh-tw"
                          rows={4}
                          value={tailorDescZhTw}
                          disabled={busy}
                          onChange={e => setTailorDescZhTw(e.target.value)}
                          style={{padding: '8px 10px', width: '100%', borderRadius: 6, border: '1px solid #d0d5dd', fontFamily: 'inherit', fontSize: 13}}
                        />
                      </div>
                      <Spacings.Inline>
                        <PrimaryButton
                          label="Save & Publish Store Product Info"
                          isDisabled={busy || !tailorNameEn.trim()}
                          onClick={() =>
                            void saveStoreTailoringFromDraft(
                              {
                                name: {
                                  en: tailorNameEn.trim(),
                                  ...(tailorNameZhCn.trim() ? {'zh-CN': tailorNameZhCn.trim()} : {}),
                                  ...(tailorNameZhTw.trim() ? {'zh-TW': tailorNameZhTw.trim()} : {}),
                                },
                                description: {
                                  ...(tailorDescEn.trim() ? {en: tailorDescEn.trim()} : {}),
                                  ...(tailorDescZhTw.trim() ? {'zh-TW': tailorDescZhTw.trim()} : {}),
                                },
                              },
                              true
                            )
                          }
                        />
                        <SecondaryButton label="Cancel" isDisabled={busy} onClick={() => setTailoringEditOpen(false)} />
                      </Spacings.Inline>
                    </Spacings.Stack>
                  </div>
                )}
              </Spacings.Stack>
            )}
          </Spacings.Stack>
        </Section>
      )}

      {showAssortment && <ProductOperationsDetail product={product} embedded />}

      {showPricing && (
        <Section
          title="Active Product Promotions"
          subtitle="Live commercetools Product Discounts matching this product's variants"
          badge={
            <StatusPill
              label={capabilities?.isPropertyAdminView ? 'Read-Only · Global Term' : 'Native Product Discounts'}
              tone={capabilities?.isPropertyAdminView ? 'neutral' : 'info'}
            />
          }
          actions={
            <SecondaryButton
              label={promoLoading ? 'Loading Promotions…' : 'Inspect Active Promotions'}
              isDisabled={busy || loading || promoLoading}
              onClick={() => void inspectActivePromotions()}
            />
          }
        >
          {promotions === null ? (
            <Text.Detail>
              Select &ldquo;Inspect Active Promotions&rdquo; to query live commercetools Product Discounts applicable to{' '}
              <CodeBadge>{current?.sku || 'this product'}</CodeBadge>.
            </Text.Detail>
          ) : promotions.length > 0 ? (
            <DataTable<PromotionRow>
              isCondensed
              rows={promotions}
              columns={[
                {key: 'name', label: 'Promotion'},
                {key: 'summary', label: 'Discount Value'},
                {key: 'scopeLabel', label: 'Eligibility Scope'},
                {key: 'governance', label: 'Governance'},
              ]}
              itemRenderer={(row, col) => {
                if (col.key === 'name') {
                  return (
                    <span>
                      <strong>{row.name}</strong>
                      {row.key && (
                        <React.Fragment>
                          {' '}
                          <CodeBadge>{row.key}</CodeBadge>
                        </React.Fragment>
                      )}
                    </span>
                  );
                }
                if (col.key === 'summary') return <StatusPill label={row.summary} tone="success" />;
                if (col.key === 'scopeLabel') return row.scopeLabel;
                return (
                  <StatusPill
                    label={capabilities?.isPropertyAdminView ? 'Read-Only (Global Promotion)' : 'Active · Global Managed'}
                    tone={capabilities?.isPropertyAdminView ? 'neutral' : 'brand'}
                  />
                );
              }}
            />
          ) : (
            <Text.Detail>No active commercetools Product Discounts currently target this SKU.</Text.Detail>
          )}
        </Section>
      )}

      {showPricing && (
        <PricePanel
          product={product}
          canManage={effectiveCanEditPrices}
          canManageB2b={effectiveCanEditB2bPrices}
          disabled={busy || loading || needsReload}
          onBusyChange={setBusy}
          onChanged={result => {
            setProduct(result);
            setPreview(false);
            setConfirmed(false);
          }}
          nativeUrl={
            product.priceMode === 'Standalone'
              ? new URL(`/${nativeProductUrl.pathname.split('/')[1]}/standalone-prices`, nativeProductUrl.origin).href
              : nativeProductUrl.href
          }
        />
      )}

      {showPublishing && (
        <Section
          title="Product Quality & Publishing"
          subtitle="Pre-publication readiness checks and staged vs. published diff inspection"
          badge={
            <StatusPill
              label={quality.readyToPublish ? 'Ready to Publish' : 'Blocking Issues'}
              tone={quality.readyToPublish ? 'success' : 'critical'}
            />
          }
        >
          <Text.Body>Review staged names, descriptions, images, SKUs and prices for this product before publishing.</Text.Body>
          {quality.issues.length ? (
            quality.issues.map((issue, i) => (
              <ContentNotification key={issue.code + i} type={issue.severity}>
                {issue.message}
              </ContentNotification>
            ))
          ) : (
            <ContentNotification type="success">All current checks passed.</ContentNotification>
          )}

          <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
            <Text.Subheadline as="h5">Published vs. Staged Differences</Text.Subheadline>
            <StatusPill label={`${combinedDiffs.length}`} tone={combinedDiffs.length ? 'warning' : 'neutral'} />
          </div>

          {combinedDiffs.length ? (
            <Spacings.Stack scale="xs">
              {combinedDiffs.map(diff => (
                <details
                  key={diff.field}
                  style={{padding: '8px 12px', border: '1px solid #eaecf0', borderRadius: 6, background: '#f9fafb'}}
                >
                  <summary style={{fontWeight: 600, fontSize: 13, cursor: 'pointer'}}>{diff.field}</summary>
                  <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8}}>
                    <div>
                      <Text.Detail tone="secondary">Published</Text.Detail>
                      <pre style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, margin: '4px 0 0'}}>{diff.current}</pre>
                    </div>
                    <div>
                      <Text.Detail tone="secondary">Staged</Text.Detail>
                      <pre style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, margin: '4px 0 0'}}>{diff.staged}</pre>
                    </div>
                  </div>
                </details>
              ))}
            </Spacings.Stack>
          ) : (
            <Text.Detail>No unpublished staged content differences detected.</Text.Detail>
          )}

          {!effectiveCanPublish && !hasPendingTailoringPublish && (
            <Text.Detail>
              {capabilities?.isPropertyAdminView
                ? 'Read-only: Property Administrators cannot publish or override global master products outside Store Tailoring.'
                : governance?.productOrigin === 'property'
                  ? 'Read-only: Property-exclusive products are published exclusively by the owning Property Administrator.'
                  : 'Publication requires the separate Publishing permission.'}
            </Text.Detail>
          )}

          {!preview ? (
            <Spacings.Inline>
              <PrimaryButton
                label="Review Publication"
                isDisabled={busy || loading || needsReload || (!hasPendingProductPublish && !hasPendingTailoringPublish)}
                onClick={() => {
                  setPreview(true);
                  setConfirmed(false);
                }}
              />
            </Spacings.Inline>
          ) : (
            <Spacings.Stack scale="m">
              <ContentNotification type="warning">
                Publish version {product.version} staged changes ({combinedDiffs.length} difference(s) across Product and loaded Store
                Tailoring). This immediately updates live storefront product content and pricing.
              </ContentNotification>
              <label style={{display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13}}>
                <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I have reviewed all
                changes and warnings and confirm publication.
              </label>
              <Spacings.Inline>
                <PrimaryButton
                  label={busy ? 'Publishing…' : 'Confirm Publication'}
                  isDisabled={(!hasPendingProductPublish && !hasPendingTailoringPublish) || busy || !confirmed}
                  onClick={() => void publish()}
                />
                <SecondaryButton label="Cancel" isDisabled={busy} onClick={() => setPreview(false)} />
              </Spacings.Inline>
            </Spacings.Stack>
          )}
        </Section>
      )}

      {showInventory && (
        <Section
          title="WMS · SKU Warehouse Inventory"
          subtitle="Regional WMS warehouse visibility, 1-click WMS feed sync, and property local stock governance"
        >
          <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, alignItems: 'end'}}>
            <SelectField
              title="Selected Variant"
              name="variant"
              value={String(current?.id || '')}
              options={variants.map(v => ({value: String(v.id), label: v.sku || `Variant ${v.id} · No SKU`}))}
              onChange={event => setSelected(typeof event.target.value === 'string' ? event.target.value : '')}
            />
            <div style={{fontSize: 12, color: '#667085', paddingBottom: 6}}>
              Primary Fulfilment Routing: <strong style={{color: '#101828'}}>{primaryWarehouseLabel}</strong>
            </div>
          </div>
          {current?.sku ? (
            <InventoryPanel
              key={`${current.sku}:${quotaContext?.productQuota ?? 'stock'}`}
              sku={current.sku}
              canManage={canManage}
              perishableQuotaMeta={quotaContext}
              {...inventoryPolicy}
            />
          ) : (
            <ContentNotification type="warning">This variant has no SKU; inventory cannot be queried.</ContentNotification>
          )}
        </Section>
      )}
    </Spacings.Stack>
  );
}
