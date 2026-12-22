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
  productQuality,
  resolveProductEditPermissions,
  type FulfilmentMethodKey,
} from './domain';
import {CodeBadge, KeyValueGrid, NativeLink, Notice, Section, StatusPill, SubNavTabs} from './shared';
import InventoryPanel from './inventory-panel';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {ProductOperationsDetail} from './product-operations';
import {configuredPrimaryWarehouse} from './fulfilment-warehouse';
import PricePanel from './price-panel';

type ProductSectionTab = 'all' | 'assortment' | 'pricing' | 'publishing' | 'inventory';
type PromotionRow = {id: string; key?: string; name: string; summary: string; scopeLabel: string; predicate?: string};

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
  nativeUrl,
  canManage,
  canEditPrices = false,
  canPublish = false,
  mode = 'all',
  inventoryPolicy,
}: {
  id: string;
  variantId?: number;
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
    if (!effectiveCanPublish || saving.current || !product || !quality?.readyToPublish || !preview || !confirmed || needsReload) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api<Product>(`products/${id}`, {version: product.version, actions: [{action: 'publish'}]});
      setProduct(result);
      setPreview(false);
      setConfirmed(false);
      setMessage('The reviewed version has been published. Refresh the native page to see it.');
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
  const primaryWarehouseLabel = configuredPrimaryWarehouse(staged.masterVariant.attributes).label;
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
          {value: 'assortment', label: 'Assortment & Content'},
          {value: 'pricing', label: 'Pricing & Promotions'},
          {value: 'publishing', label: 'Quality & Publishing', count: quality.diffs.length},
          ...(mode === 'all' ? [{value: 'inventory' as const, label: 'Warehouse Stock'}] : []),
        ]}
      />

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
            <StatusPill label={`${quality.diffs.length}`} tone={quality.diffs.length ? 'warning' : 'neutral'} />
          </div>

          {quality.diffs.length ? (
            <Spacings.Stack scale="xs">
              {quality.diffs.map(diff => (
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

          {!effectiveCanPublish && (
            <Text.Detail>
              {capabilities?.isPropertyAdminView
                ? 'Read-only: Property Administrators cannot publish or override products outside their property.'
                : governance?.productOrigin === 'property'
                  ? 'Read-only: Property-exclusive products are published exclusively by the owning Property Administrator.'
                  : 'Publication requires the separate Publishing permission.'}
            </Text.Detail>
          )}

          {!preview ? (
            <Spacings.Inline>
              <PrimaryButton
                label="Review Publication"
                isDisabled={
                  !effectiveCanPublish ||
                  busy ||
                  loading ||
                  needsReload ||
                  !quality.readyToPublish ||
                  (!product.masterData.hasStagedChanges && product.masterData.published)
                }
                onClick={() => {
                  setPreview(true);
                  setConfirmed(false);
                }}
              />
            </Spacings.Inline>
          ) : (
            <Spacings.Stack scale="m">
              <ContentNotification type="warning">
                Publish version {product.version} with all staged changes, including the {quality.diffs.length} differences above. This
                immediately updates storefront product content.
              </ContentNotification>
              <label style={{display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13}}>
                <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I have reviewed all
                changes and warnings and confirm publication.
              </label>
              <Spacings.Inline>
                <PrimaryButton
                  label={busy ? 'Publishing…' : 'Confirm Publication'}
                  isDisabled={!effectiveCanPublish || busy || !confirmed}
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
