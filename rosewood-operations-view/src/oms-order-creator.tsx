import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import DataTable from '@commercetools-uikit/data-table';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import SelectField from '@commercetools-uikit/select-field';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {localized, useCommerceApi, type Inventory, type Localized, type Order, type Product} from './api';
import {
  errorMessage,
  extractProductGovernanceMeta,
  formatFulfilmentMethodLabel,
  formatProductTypeLabel,
  type FulfilmentMethodKey,
} from './domain';
import type {InventoryOperatorPolicy} from './inventory-adjustment';
import {OMS_CONTAINER} from './oms-domain';
import {formatOmsMoney} from './oms-money';
import {
  CATALOG_PAGE_SIZE,
  COUNTRY_LABELS,
  STORE_PRESETS,
  buildSplitDeliveryOrdersForCreatedOrder,
  diagnoseVariantStorePricing,
  extractKnownCustomersFromOrders,
  resolveBestVariantPrice,
  resolvePhysicalSupplyChannelKeyForDraftItem,
  type DraftCartItem,
  type KnownCustomerProfile,
  type OrderCustomerCandidate,
  type StoreCatalogPreset,
  type StoreCatalogSellableRow,
  type StorePresetKey,
  type VariantPriceDiagnostic,
} from './oms-order-creator-domain';
import {createOperation} from './operation-store';
import {CodeBadge, Notice, Section, StatusPill} from './shared';

export {
  CATALOG_PAGE_SIZE,
  STORE_PRESETS,
  buildSplitDeliveryOrdersForCreatedOrder,
  diagnoseVariantStorePricing,
  extractKnownCustomersFromOrders,
  resolveBestVariantPrice,
  type KnownCustomerProfile,
  type StoreCatalogPreset,
  type StoreCatalogSellableRow,
  type StorePresetKey,
  type VariantPriceDiagnostic,
};

type CategoryRecord = {id: string; key?: string; name?: Localized};
type ProductTypeRecord = {id: string; key?: string; name?: string};
type StoreRecord = {
  id: string;
  key?: string;
  countries?: Array<{code?: string}>;
  productSelections?: Array<{
    active?: boolean;
    productSelection?: {id: string; obj?: {id: string; key?: string; mode?: string}};
  }>;
};
type SelectionProductEntry = {
  product?: {id: string};
  variantSelection?: {type?: string; skus?: string[]};
  variantExclusion?: {skus?: string[]};
};

export default function OmsOrderCreator({
  canManage,
  inventoryPolicy,
  onOrderCreated,
}: {
  canManage: boolean;
  inventoryPolicy: InventoryOperatorPolicy;
  onOrderCreated: (orderId: string) => void;
}) {
  const api = useCommerceApi();
  const {operatorId, operatorEmail, operatorName} = useApplicationContext(context => ({
    operatorId: context.user?.id || 'mc-operator',
    operatorEmail: (context.user as {email?: string} | null)?.email,
    operatorName: [(context.user as {firstName?: string} | null)?.firstName, (context.user as {lastName?: string} | null)?.lastName]
      .filter(Boolean)
      .join(' '),
  }));

  const lockedStoreKey: StorePresetKey | null =
    inventoryPolicy.activeRoleView === 'hk-property'
      ? 'rosewood-hk'
      : inventoryPolicy.activeRoleView === 'munich-property'
        ? 'rosewood-munich'
        : null;

  const [storeKey, setStoreKey] = useState<StorePresetKey>(lockedStoreKey || 'rosewood-hk');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [productTypeFilter, setProductTypeFilter] = useState('all');
  const [showUnpricedItems, setShowUnpricedItems] = useState(false);
  const [catalogPage, setCatalogPage] = useState(0);

  const [catalogRows, setCatalogRows] = useState<StoreCatalogSellableRow[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [knownCustomers, setKnownCustomers] = useState<KnownCustomerProfile[]>([]);
  const [selectedCustomerEmail, setSelectedCustomerEmail] = useState('');
  const [channelIdMap, setChannelIdMap] = useState<Record<string, string>>({});
  const [allowedStoreCountries, setAllowedStoreCountries] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [selectedMethods, setSelectedMethods] = useState<Record<string, FulfilmentMethodKey>>({});
  const [cart, setCart] = useState<DraftCartItem[]>([]);

  const [customerEmail, setCustomerEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [shippingCountry, setShippingCountry] = useState<string>(STORE_PRESETS[lockedStoreKey || 'rosewood-hk'].defaultCountry);
  const [city, setCity] = useState('Hong Kong');
  const [streetName, setStreetName] = useState('18 Salisbury Road, Tsim Sha Tsui');
  const [postalCode, setPostalCode] = useState('000000');

  useEffect(() => {
    if (lockedStoreKey && storeKey !== lockedStoreKey) {
      setStoreKey(lockedStoreKey);
      setCart([]);
    }
  }, [lockedStoreKey, storeKey]);

  useEffect(() => {
    const preset = STORE_PRESETS[storeKey];
    setShippingCountry(preset.defaultCountry);
    setSelectedCustomerEmail('');
    if (storeKey === 'rosewood-hk') {
      setCity('Hong Kong');
      setStreetName('18 Salisbury Road, Tsim Sha Tsui');
      setPostalCode('000000');
    } else if (storeKey === 'rosewood-munich') {
      setCity('Munich');
      setStreetName('Kardinal-Faulhaber-Strasse 1');
      setPostalCode('80333');
    } else if (storeKey === 'rosewood-london') {
      setCity('London');
      setStreetName('252 High Holborn');
      setPostalCode('WC1V 7EN');
    } else {
      setCity('New York');
      setStreetName('35 East 76th Street');
      setPostalCode('10021');
    }
  }, [storeKey]);

  useEffect(() => {
    setCatalogPage(0);
  }, [storeKey, searchQuery, categoryFilter, productTypeFilter, showUnpricedItems]);

  const loadStoreCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const preset = STORE_PRESETS[storeKey];
      const ordersEndpoint = lockedStoreKey
        ? `in-store/key=${encodeURIComponent(lockedStoreKey)}/orders?limit=80&sort=createdAt%20desc`
        : 'orders?limit=80&sort=createdAt%20desc';
      const [storesRes, channelsRes, catsRes, typesRes, recentOrdersRes] = await Promise.all([
        api<{results: StoreRecord[]}>('stores?limit=50&expand=productSelections[*].productSelection').catch(() => ({results: []})),
        api<{results: Array<{id: string; key?: string}>}>('channels?limit=100').catch(() => ({results: []})),
        api<{results: CategoryRecord[]}>('categories?limit=200').catch(() => ({results: []})),
        api<{results: ProductTypeRecord[]}>('product-types?limit=100').catch(() => ({results: []})),
        api<{results: OrderCustomerCandidate[]}>(ordersEndpoint).catch(() => ({results: []})),
      ]);

      setKnownCustomers(extractKnownCustomersFromOrders(recentOrdersRes.results || []));

      const channelIdByKey = new Map((channelsRes.results || []).filter(c => c.key).map(c => [c.key!, c.id]));
      setChannelIdMap(Object.fromEntries(channelIdByKey.entries()));
      const preferredDistChannelIds = preset.distChannelKeys.map(k => channelIdByKey.get(k)).filter((id): id is string => Boolean(id));
      const categoryMap = new Map((catsRes.results || []).map(c => [c.id, localized(c.name) !== '—' ? localized(c.name) : c.key || c.id]));
      const typeMap = new Map((typesRes.results || []).map(pt => [pt.id, {key: pt.key || pt.id, label: formatProductTypeLabel(pt.key || pt.name)}]));
      setCategories(catsRes.results || []);

      // Resolve Store assortment product IDs & SKU restrictions from live Store ProductSelections
      const liveStore = (storesRes.results || []).find(s => s.key === storeKey);
      const storeCountryCodes = (liveStore?.countries || [])
        .map(c => String(c.code || '').trim().toUpperCase())
        .filter(code => Boolean(code && COUNTRY_LABELS[code]));
      setAllowedStoreCountries(storeCountryCodes);
      if (storeCountryCodes.length > 0) {
        setShippingCountry(prev => (storeCountryCodes.includes(prev) ? prev : storeCountryCodes[0]));
      }
      const activeSelectionKeys =
        liveStore?.productSelections
          ?.filter(ps => ps.active !== false && ps.productSelection?.obj?.key)
          .map(ps => ps.productSelection!.obj!.key!) || [];
      const selectionKeysToQuery = activeSelectionKeys.length > 0 ? activeSelectionKeys : preset.fallbackSelectionKeys;

      const allowedSkusByProductId = new Map<string, Set<string> | 'ALL'>();
      await Promise.all(
        selectionKeysToQuery.map(async selKey => {
          try {
            let offset = 0;
            for (;;) {
              const page = await api<{results: SelectionProductEntry[]}>(
                `product-selections/key=${encodeURIComponent(selKey)}/products?limit=100&offset=${offset}`
              );
              const batch = page.results || [];
              for (const entry of batch) {
                const pid = entry.product?.id;
                if (!pid) continue;
                if (entry.variantSelection?.type === 'includeOnly' && Array.isArray(entry.variantSelection.skus)) {
                  const current = allowedSkusByProductId.get(pid);
                  if (current !== 'ALL') {
                    const nextSet = current || new Set<string>();
                    entry.variantSelection.skus.forEach(s => nextSet.add(s));
                    allowedSkusByProductId.set(pid, nextSet);
                  }
                } else {
                  allowedSkusByProductId.set(pid, 'ALL');
                }
              }
              if (batch.length < 100 || offset >= 1000) break;
              offset += batch.length;
            }
          } catch {
            /* Ignore missing optional legacy selection keys */
          }
        })
      );

      // Load published products and live inventory
      const loadProducts = async () => {
        const all: Product[] = [];
        let last = '';
        for (;;) {
          const params = new URLSearchParams({
            limit: '500',
            sort: 'id asc',
            withTotal: 'false',
            where: last ? `masterData(published=true) and id > ${JSON.stringify(last)}` : 'masterData(published=true)',
          });
          const res = await api<{results: Product[]}>(`products?${params}`);
          if (!Array.isArray(res.results) || !res.results.length) break;
          all.push(...res.results);
          if (res.results.length < 500 || all.length >= 3000) break;
          last = all.at(-1)!.id;
        }
        return all;
      };

      const loadInventory = async () => {
        const all: Inventory[] = [];
        let last = '';
        for (;;) {
          const params = new URLSearchParams({
            limit: '500',
            sort: 'id asc',
            withTotal: 'false',
            expand: 'supplyChannel',
            ...(last ? {where: `id > ${JSON.stringify(last)}`} : {}),
          });
          const res = await api<{results: Inventory[]}>(`inventory?${params}`);
          if (!Array.isArray(res.results) || !res.results.length) break;
          all.push(...res.results);
          if (res.results.length < 500 || all.length >= 10000) break;
          last = all.at(-1)!.id;
        }
        return all;
      };

      const [publishedProducts, inventoryEntries] = await Promise.all([loadProducts(), loadInventory()]);
      const invBySku = new Map<string, Inventory[]>();
      for (const inv of inventoryEntries) {
        if (!inv.sku) continue;
        const list = invBySku.get(inv.sku) || [];
        list.push(inv);
        invBySku.set(inv.sku, list);
      }

      const enforceSelectionFilter = allowedSkusByProductId.size > 0;
      const rows: StoreCatalogSellableRow[] = [];

      for (const prod of publishedProducts) {
        if (enforceSelectionFilter && !allowedSkusByProductId.has(prod.id)) continue;
        const skuRestriction = allowedSkusByProductId.get(prod.id);
        const current = prod.masterData.current;
        const staged = prod.masterData.staged;
        if (!current) continue;
        const gov = extractProductGovernanceMeta(prod);
        const ptInfo = (prod.productType?.id && typeMap.get(prod.productType.id)) || {
          key: prod.productType?.obj?.key || (gov.isPerishable ? 'rw-perishable' : gov.isGiftCard ? 'rw-gift-card' : 'rw-general-merchandise'),
          label: formatProductTypeLabel(prod.productType?.obj?.key || prod.productType?.obj?.name, gov),
        };
        const rawCats = ((current as {categories?: Array<{id: string}>}).categories || []).map(c => c.id);
        const catLabels = rawCats.map(cid => categoryMap.get(cid) || cid);
        const prodName = localized(current.name) !== '—' ? localized(current.name) : prod.key || prod.id;

        const allCurrentVariants = [current.masterVariant, ...(current.variants || [])];
        const allStagedVariants = staged ? [staged.masterVariant, ...(staged.variants || [])] : [];
        const hasMultipleVariants = allCurrentVariants.filter(v => Boolean(v?.sku)).length > 1;

        for (const variant of allCurrentVariants) {
          const sku = String(variant?.sku || '').trim();
          if (!sku) continue;
          if (skuRestriction && skuRestriction !== 'ALL' && !skuRestriction.has(sku)) continue;

          const stagedVariant = allStagedVariants.find(sv => sv && (sv.id === variant.id || sv.sku === sku));
          const diag = diagnoseVariantStorePricing({
            currentPrices: variant.prices,
            stagedPrices: stagedVariant?.prices,
            currency: preset.currency,
            country: preset.defaultCountry,
            preferredChannelIds: preferredDistChannelIds,
          });

          // When fallback mode runs without explicit Store ProductSelection membership, keep unrelated currency items out
          if (!enforceSelectionFilter && diag.status !== 'sellable') continue;

          let unitCentAmount = 0;
          let matchedChannelId: string | undefined;
          let priceDiagnosticLabel: string | undefined;
          if (diag.status === 'sellable') {
            unitCentAmount = diag.centAmount;
            matchedChannelId = diag.channelId;
          } else if (diag.status === 'staged_only') {
            priceDiagnosticLabel = `Staged ${preset.currency} unpublished (${formatOmsMoney(diag.stagedCentAmount, preset.currency, 2)})`;
          } else if (diag.status === 'other_currency_only') {
            priceDiagnosticLabel = `No ${preset.currency} price (${formatOmsMoney(diag.fallbackCentAmount, diag.fallbackCurrency, 2)} only)`;
          } else {
            priceDiagnosticLabel = `No fixed ${preset.currency} price`;
          }

          const vGov = gov.variants.find(v => v.sku === sku || v.id === variant.id);
          const isDigital =
            vGov?.giftCardFormat === 'digital' ||
            (vGov?.eligibleFulfilmentMethods.length === 1 && vGov.eligibleFulfilmentMethods[0] === 'DigitalDelivery');
          const defaultMethods: FulfilmentMethodKey[] = isDigital
            ? ['DigitalDelivery']
            : gov.isPerishable
              ? ['ClickAndCollect']
              : ['HomeDelivery'];
          const eligibleMethods = vGov?.eligibleFulfilmentMethods.length ? vGov.eligibleFulfilmentMethods : defaultMethods;

          const skuInv = invBySku.get(sku) || [];
          const regionalStockByChannel: Record<string, number> = {};
          let localAvailable = 0;
          for (const entry of skuInv) {
            const chKey = entry.supplyChannel?.obj?.key || '';
            if (['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'].includes(chKey)) {
              regionalStockByChannel[chKey] = (regionalStockByChannel[chKey] || 0) + entry.availableQuantity;
            } else if (preset.localChannelKey && chKey === preset.localChannelKey) {
              localAvailable += entry.availableQuantity;
            }
          }
          const regionalSum = Object.values(regionalStockByChannel).reduce((a, b) => a + b, 0);
          const productOrigin = gov.productOrigin === 'property' ? 'property' : 'global';
          const totalAvailableStock = isDigital
            ? 999
            : gov.isPerishable
              ? vGov?.productQuota ?? 0
              : productOrigin === 'property'
                ? localAvailable
                : regionalSum > 0 || skuInv.length > 0
                  ? regionalSum
                  : 99;

          const labelAttr = (variant.attributes || []).find(a => a.name === 'variantLabel')?.value;
          const variantLabel = typeof labelAttr === 'string' && labelAttr.trim() ? labelAttr.trim() : '';
          const displayName =
            hasMultipleVariants && variantLabel && variantLabel.toLowerCase() !== prodName.toLowerCase()
              ? `${prodName} · ${variantLabel}`
              : prodName;

          rows.push({
            id: `${prod.id}:${sku}`,
            productId: prod.id,
            productKey: prod.key || prod.id,
            productName: prodName,
            displayName,
            sku,
            variantLabel: variantLabel || sku,
            imageUrl: variant.images?.[0]?.url || current.masterVariant.images?.[0]?.url,
            categoryIds: rawCats,
            categoryLabels: catLabels,
            productTypeKey: ptInfo.key,
            productTypeLabel: ptInfo.label,
            productOrigin,
            isPerishable: gov.isPerishable,
            isDigital,
            productQuota: vGov?.productQuota ?? null,
            eligibleMethods,
            unitCentAmount,
            currencyCode: preset.currency,
            ...(matchedChannelId && {matchedChannelId}),
            priceStatus: diag.status,
            ...(priceDiagnosticLabel && {priceDiagnosticLabel}),
            regionalStockByChannel,
            localAvailableStock: localAvailable,
            totalAvailableStock,
          });
        }
      }

      // Put sellable flagship Rosewood target operating-model products at the top of the location list for immediate access
      rows.sort((a, b) => {
        const aSellable = a.priceStatus === 'sellable' ? 0 : 1;
        const bSellable = b.priceStatus === 'sellable' ? 0 : 1;
        if (aSellable !== bSellable) return aSellable - bSellable;
        const aTarget = /^(RW-GLB-|PROP-)/.test(a.sku) ? 0 : 1;
        const bTarget = /^(RW-GLB-|PROP-)/.test(b.sku) ? 0 : 1;
        return aTarget - bTarget || a.productName.localeCompare(b.productName) || a.sku.localeCompare(b.sku);
      });
      setCatalogRows(rows);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api, lockedStoreKey, storeKey]);

  useEffect(() => {
    void loadStoreCatalog();
  }, [loadStoreCatalog]);

  const unpricedTotalCount = useMemo(
    () => catalogRows.filter(r => r.priceStatus !== 'sellable').length,
    [catalogRows]
  );

  const categoryOptions = useMemo(() => {
    const presentIds = new Set(catalogRows.flatMap(r => r.categoryIds));
    const opts = categories
      .filter(c => presentIds.has(c.id))
      .map(c => ({value: c.id, label: localized(c.name) !== '—' ? localized(c.name) : c.key || c.id}))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [{value: 'all', label: 'All Categories'}, ...opts];
  }, [catalogRows, categories]);

  const productTypeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of catalogRows) map.set(r.productTypeKey, r.productTypeLabel);
    return [{value: 'all', label: 'All Product Types'}, ...[...map.entries()].map(([value, label]) => ({value, label}))];
  }, [catalogRows]);

  const needle = searchQuery.trim().toLowerCase();
  const matchingAllPriceStates = useMemo(
    () =>
      catalogRows.filter(row => {
        if (categoryFilter !== 'all' && !row.categoryIds.includes(categoryFilter)) return false;
        if (productTypeFilter !== 'all' && row.productTypeKey !== productTypeFilter) return false;
        if (needle) {
          const hay = `${row.displayName} ${row.productName} ${row.variantLabel} ${row.sku} ${row.productKey} ${row.categoryLabels.join(' ')}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      }),
    [catalogRows, categoryFilter, needle, productTypeFilter]
  );

  const hiddenUnpricedMatchCount = useMemo(
    () => (showUnpricedItems ? 0 : matchingAllPriceStates.filter(r => r.priceStatus !== 'sellable').length),
    [matchingAllPriceStates, showUnpricedItems]
  );

  const filteredRows = useMemo(
    () => (showUnpricedItems ? matchingAllPriceStates : matchingAllPriceStates.filter(r => r.priceStatus === 'sellable')),
    [matchingAllPriceStates, showUnpricedItems]
  );

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / CATALOG_PAGE_SIZE));
  const safePage = Math.min(catalogPage, totalPages - 1);
  const pagedRows = useMemo(
    () => filteredRows.slice(safePage * CATALOG_PAGE_SIZE, (safePage + 1) * CATALOG_PAGE_SIZE),
    [filteredRows, safePage]
  );

  function applyKnownCustomer(emailValue: string) {
    setSelectedCustomerEmail(emailValue);
    if (!emailValue) return;
    const chosen = knownCustomers.find(c => c.email === emailValue);
    if (!chosen) return;
    setCustomerEmail(chosen.email);
    setFirstName(chosen.firstName);
    setLastName(chosen.lastName);
    if (allowedStoreCountries.length === 0 || allowedStoreCountries.includes(chosen.country)) {
      if (COUNTRY_LABELS[chosen.country]) setShippingCountry(chosen.country);
    }
    if (chosen.city) setCity(chosen.city);
    if (chosen.streetName) setStreetName(chosen.streetName);
    if (chosen.postalCode) setPostalCode(chosen.postalCode);
  }

  function addItemToDraftCart(row: StoreCatalogSellableRow) {
    if (row.priceStatus !== 'sellable') {
      setError(`Cannot add ${row.sku}: ${row.priceDiagnosticLabel || 'No published price in Store currency.'}`);
      return;
    }
    const rawQty = quantities[row.sku] || '1';
    const qty = Number(rawQty);
    if (!Number.isSafeInteger(qty) || qty <= 0) {
      setError(`Enter a valid positive integer quantity for ${row.productName} (${row.sku}).`);
      return;
    }
    const chosenMethod = selectedMethods[row.sku] || row.eligibleMethods[0];
    setError('');
    setCart(prev => {
      const existing = prev.find(item => item.row.sku === row.sku);
      const nextQty = (existing?.quantity || 0) + qty;
      if (!row.isDigital && nextQty > row.totalAvailableStock) {
        setError(`Requested quantity (${nextQty}) exceeds available stock/quota (${row.totalAvailableStock}) for ${row.sku}.`);
        return prev;
      }
      if (existing) {
        return prev.map(item => (item.row.sku === row.sku ? {...item, quantity: nextQty, fulfilmentMethod: chosenMethod} : item));
      }
      return [...prev, {row, quantity: qty, fulfilmentMethod: chosenMethod}];
    });
  }

  async function submitAssistedOrder() {
    if (!canManage || submitting || !cart.length) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setError('Enter a valid customer email address before creating the order.');
      return;
    }
    if (!firstName.trim() || !lastName.trim() || !streetName.trim() || !city.trim()) {
      setError('Complete customer first name, last name, street address, and city.');
      return;
    }

    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const preset = STORE_PRESETS[storeKey];
      const address = {
        country: shippingCountry,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        streetName: streetName.trim(),
        city: city.trim(),
        postalCode: postalCode.trim() || '000000',
        email: customerEmail.trim(),
      };
      const createdCart = await api<{id: string; version: number}>('carts', {
        currency: preset.currency,
        country: shippingCountry,
        customerEmail: customerEmail.trim(),
        store: {typeId: 'store', key: storeKey},
        taxMode: 'Platform',
        inventoryMode: 'None',
        shippingAddress: address,
        billingAddress: address,
        deleteDaysAfterLastModification: 7,
        lineItems: cart.map(item => {
          const supplyChannelKey = resolvePhysicalSupplyChannelKeyForDraftItem(item, storeKey, shippingCountry);
          const supplyChannelId = supplyChannelKey ? channelIdMap[supplyChannelKey] : undefined;
          return {
            sku: item.row.sku,
            quantity: item.quantity,
            ...(item.row.matchedChannelId ? {distributionChannel: {typeId: 'channel', id: item.row.matchedChannelId}} : {}),
            ...(supplyChannelId ? {supplyChannel: {typeId: 'channel', id: supplyChannelId}} : {}),
          };
        }),
      });

      const storeTag = storeKey.replace(/^rosewood-/, '').toUpperCase();
      const orderNumber = `RW-${storeTag}-${Date.now().toString().slice(-6)}`;
      const createdOrder = await api<Order>('orders', {
        cart: {typeId: 'cart', id: createdCart.id},
        version: createdCart.version,
        orderNumber,
      });

      const identity = [operatorName, operatorEmail].filter(Boolean).join(' · ') || operatorId;
      const rolePrefix = lockedStoreKey ? 'Property Admin' : 'Global Admin';
      const actorDisplay = `${rolePrefix} (${identity})`;
      const nowIso = createdOrder.createdAt || new Date().toISOString();

      const omsDoc = buildSplitDeliveryOrdersForCreatedOrder({
        order: createdOrder,
        storeKey,
        shippingCountry,
        draftItems: cart,
        actorDisplay,
        createdAt: nowIso,
      });
      await createOperation(api, OMS_CONTAINER, createdOrder.id, omsDoc);

      setMessage(`Created Order ${createdOrder.orderNumber || createdOrder.id} with ${omsDoc.deliveryOrders?.length || 0} Delivery Order(s).`);
      setCart([]);
      onOrderCreated(createdOrder.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const preset = STORE_PRESETS[storeKey];
  const cartTotalCent = cart.reduce((sum, item) => sum + item.row.unitCentAmount * item.quantity, 0);

  return (
    <Spacings.Stack scale="l">
      <Section
        title="Assisted Order Creation · Store Assortment Catalog"
        subtitle="Browse full location-eligible product list, search by Product Name or SKU, filter by Category / Product Type, and auto-generate split Delivery Orders"
        actions={<SecondaryButton label="Reload Store Catalog" isDisabled={loading || submitting} onClick={() => void loadStoreCatalog()} />}
      >
        <Notice error={error} message={message} />

        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12}}>
          <SelectField
            name="assisted-order-store"
            title="Store / Property Location"
            value={storeKey}
            isDisabled={Boolean(lockedStoreKey) || loading || submitting}
            options={[
              {value: 'rosewood-hk', label: STORE_PRESETS['rosewood-hk'].label},
              {value: 'rosewood-munich', label: STORE_PRESETS['rosewood-munich'].label},
              {value: 'rosewood-london', label: STORE_PRESETS['rosewood-london'].label},
              {value: 'rosewood-global', label: STORE_PRESETS['rosewood-global'].label},
              {value: 'rosewood-us', label: STORE_PRESETS['rosewood-us'].label},
            ]}
            onChange={e => {
              const next = e.target.value as StorePresetKey;
              setStoreKey(next);
              setCart([]);
            }}
          />
          <TextField
            name="assisted-product-search"
            title="Search by Product Name, SKU or Key"
            placeholder="Type product name (e.g. Bois Cachemire, Candle, Cake, Gift)..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
          <SelectField
            name="assisted-category-filter"
            title="Filter by Category"
            value={categoryFilter}
            options={categoryOptions}
            onChange={e => setCategoryFilter(String(e.target.value || 'all'))}
          />
          <SelectField
            name="assisted-type-filter"
            title="Filter by Product Type"
            value={productTypeFilter}
            options={productTypeOptions}
            onChange={e => setProductTypeFilter(String(e.target.value || 'all'))}
          />
        </div>

        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10}}>
          <label style={{display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#344054', cursor: 'pointer'}}>
            <input
              type="checkbox"
              checked={showUnpricedItems}
              onChange={e => setShowUnpricedItems(e.target.checked)}
            />
            <span>
              Include Unpriced / Staged-Only Assortment Items ({unpricedTotalCount})
            </span>
          </label>
          {(searchQuery || categoryFilter !== 'all' || productTypeFilter !== 'all') && (
            <SecondaryButton
              label="Reset Search & Filters"
              isDisabled={loading}
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
                setProductTypeFilter('all');
              }}
            />
          )}
        </div>

        {loading ? (
          <LoadingSpinner />
        ) : filteredRows.length === 0 ? (
          <Spacings.Stack scale="s">
            <ContentNotification type="info">
              {hiddenUnpricedMatchCount > 0
                ? `No sellable ${preset.currency}-priced products matched, but ${hiddenUnpricedMatchCount} Store-assortment item(s) matched with unpublished Staged prices or missing ${preset.currency} prices.`
                : `No eligible products in ${preset.label} matched the current Product Name / Category filter.`}
            </ContentNotification>
            {hiddenUnpricedMatchCount > 0 && (
              <Spacings.Inline>
                <SecondaryButton
                  label={`Show ${hiddenUnpricedMatchCount} Unpriced / Staged-Only Item(s)`}
                  onClick={() => setShowUnpricedItems(true)}
                />
              </Spacings.Inline>
            )}
          </Spacings.Stack>
        ) : (
          <React.Fragment>
            <Text.Detail>
              Showing {safePage * CATALOG_PAGE_SIZE + 1}–{Math.min((safePage + 1) * CATALOG_PAGE_SIZE, filteredRows.length)} of{' '}
              {filteredRows.length} matching items for <strong>{preset.label}</strong> (Page {safePage + 1} of {totalPages}).
            </Text.Detail>
            <DataTable<StoreCatalogSellableRow>
              isCondensed
              rows={pagedRows}
              columns={[
                {key: 'product', label: 'Product Name & Variant'},
                {key: 'category', label: 'Category'},
                {key: 'price', label: `Unit Price (${preset.currency})`},
                {key: 'availability', label: 'Location Availability'},
                {key: 'method', label: 'Fulfilment Method'},
                {key: 'qty', label: 'Qty & Add'},
              ]}
              itemRenderer={(row, col) => {
                if (col.key === 'product') {
                  return (
                    <div style={{display: 'flex', alignItems: 'center', gap: 10}}>
                      {row.imageUrl && (
                        <img
                          src={row.imageUrl}
                          alt={row.productName}
                          style={{width: 40, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid #e4e7ec'}}
                        />
                      )}
                      <div>
                        <strong style={{color: '#101828'}}>{row.displayName}</strong>
                        <div style={{fontSize: 11, color: '#667085'}}>
                          <CodeBadge>{row.sku}</CodeBadge> · {row.productTypeLabel}
                          {row.variantLabel && row.variantLabel !== row.sku && row.displayName === row.productName
                            ? ` · ${row.variantLabel}`
                            : ''}
                        </div>
                      </div>
                    </div>
                  );
                }
                if (col.key === 'category') {
                  return row.categoryLabels.length ? row.categoryLabels.join(' · ') : 'Uncategorized';
                }
                if (col.key === 'price') {
                  if (row.priceStatus !== 'sellable') {
                    return (
                      <StatusPill
                        label={row.priceDiagnosticLabel || `Missing ${preset.currency} price`}
                        tone={row.priceStatus === 'staged_only' ? 'warning' : 'critical'}
                      />
                    );
                  }
                  return <strong>{formatOmsMoney(row.unitCentAmount, row.currencyCode, 2)}</strong>;
                }
                if (col.key === 'availability') {
                  if (row.isDigital) return <StatusPill label="Digital (Givex / Braze)" tone="brand" />;
                  if (row.isPerishable) {
                    return (
                      <StatusPill
                        label={`Daily Quota: ${row.totalAvailableStock}`}
                        tone={row.totalAvailableStock > 0 ? 'info' : 'critical'}
                      />
                    );
                  }
                  return (
                    <StatusPill
                      label={`${row.totalAvailableStock} available`}
                      tone={row.totalAvailableStock > 0 ? 'success' : 'critical'}
                    />
                  );
                }
                if (col.key === 'method') {
                  const currentMethod = selectedMethods[row.sku] || row.eligibleMethods[0];
                  if (row.eligibleMethods.length === 1) {
                    return <StatusPill label={formatFulfilmentMethodLabel(currentMethod)} tone="neutral" />;
                  }
                  return (
                    <select
                      aria-label={`Fulfilment method for ${row.sku}`}
                      value={currentMethod}
                      onChange={e => setSelectedMethods(prev => ({...prev, [row.sku]: e.target.value as FulfilmentMethodKey}))}
                      style={{padding: '4px 8px', borderRadius: 6, border: '1px solid #d0d5dd', fontSize: 12}}
                    >
                      {row.eligibleMethods.map(m => (
                        <option key={m} value={m}>
                          {formatFulfilmentMethodLabel(m)}
                        </option>
                      ))}
                    </select>
                  );
                }
                const outOfStock = !row.isDigital && row.totalAvailableStock <= 0;
                const unpriced = row.priceStatus !== 'sellable';
                return (
                  <span style={{display: 'inline-flex', alignItems: 'center', gap: 6}}>
                    <input
                      type="number"
                      min={1}
                      aria-label={`Quantity for ${row.sku}`}
                      value={quantities[row.sku] ?? '1'}
                      disabled={unpriced || outOfStock || !canManage || submitting}
                      onChange={e => setQuantities(prev => ({...prev, [row.sku]: e.target.value}))}
                      style={{width: 56, padding: '4px 6px', borderRadius: 6, border: '1px solid #d0d5dd', fontSize: 12}}
                    />
                    <SecondaryButton
                      label={unpriced ? 'Unpriced' : 'Add'}
                      isDisabled={unpriced || outOfStock || !canManage || submitting}
                      onClick={() => addItemToDraftCart(row)}
                    />
                  </span>
                );
              }}
            />
            {totalPages > 1 && (
              <Spacings.Inline alignItems="center">
                <SecondaryButton
                  label="Previous Page"
                  isDisabled={safePage === 0}
                  onClick={() => setCatalogPage(p => Math.max(0, p - 1))}
                />
                <Text.Body>
                  Page {safePage + 1} of {totalPages}
                </Text.Body>
                <SecondaryButton
                  label="Next Page"
                  isDisabled={safePage >= totalPages - 1}
                  onClick={() => setCatalogPage(p => Math.min(totalPages - 1, p + 1))}
                />
              </Spacings.Inline>
            )}
          </React.Fragment>
        )}
      </Section>

      <Section
        title={`Order Draft & Customer Details (${cart.length} item${cart.length === 1 ? '' : 's'})`}
        subtitle={`Store: ${preset.label} · Estimated Subtotal: ${formatOmsMoney(cartTotalCent, preset.currency, 2)}`}
      >
        {cart.length === 0 ? (
          <Text.Detail>Select one or more products from the Store catalog table above to populate the shopping cart.</Text.Detail>
        ) : (
          <DataTable<DraftCartItem & {id: string}>
            isCondensed
            rows={cart.map(item => ({...item, id: item.row.sku}))}
            columns={[
              {key: 'name', label: 'Product'},
              {key: 'sku', label: 'SKU'},
              {key: 'method', label: 'Fulfilment Method'},
              {key: 'qty', label: 'Qty'},
              {key: 'subtotal', label: 'Line Total'},
              {key: 'remove', label: 'Action'},
            ]}
            itemRenderer={(item, col) => {
              if (col.key === 'name') return <strong>{item.row.displayName}</strong>;
              if (col.key === 'sku') return <CodeBadge>{item.row.sku}</CodeBadge>;
              if (col.key === 'method') return formatFulfilmentMethodLabel(item.fulfilmentMethod);
              if (col.key === 'qty') return item.quantity;
              if (col.key === 'subtotal') {
                return <strong>{formatOmsMoney(item.row.unitCentAmount * item.quantity, item.row.currencyCode, 2)}</strong>;
              }
              return (
                <SecondaryButton
                  label="Remove"
                  isDisabled={submitting}
                  onClick={() => setCart(prev => prev.filter(x => x.row.sku !== item.row.sku))}
                />
              );
            }}
          />
        )}

        {knownCustomers.length > 0 && (
          <div style={{maxWidth: 480}}>
            <SelectField
              name="assisted-known-customer"
              title="Quick-Fill Known Customer (From Recent Orders)"
              value={selectedCustomerEmail}
              isDisabled={!canManage || submitting}
              options={[
                {value: '', label: 'Manual Entry / New Customer'},
                ...knownCustomers.map(c => ({value: c.email, label: c.label})),
              ]}
              onChange={e => applyKnownCustomer(String(e.target.value || ''))}
            />
          </div>
        )}

        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12}}>
          <TextField
            name="assisted-customer-email"
            title="Customer Email"
            value={customerEmail}
            isDisabled={!canManage || submitting}
            onChange={e => setCustomerEmail(e.target.value)}
          />
          <TextField
            name="assisted-first-name"
            title="First Name"
            value={firstName}
            isDisabled={!canManage || submitting}
            onChange={e => setFirstName(e.target.value)}
          />
          <TextField
            name="assisted-last-name"
            title="Last Name"
            value={lastName}
            isDisabled={!canManage || submitting}
            onChange={e => setLastName(e.target.value)}
          />
          <SelectField
            name="assisted-shipping-country"
            title="Destination Country (Store-Allowed)"
            value={shippingCountry}
            isDisabled={!canManage || submitting || allowedStoreCountries.length === 1}
            options={(allowedStoreCountries.length > 0 ? allowedStoreCountries : Object.keys(COUNTRY_LABELS)).map(code => ({
              value: code,
              label: COUNTRY_LABELS[code] || code,
            }))}
            onChange={e => setShippingCountry(String(e.target.value || preset.defaultCountry))}
          />
          <TextField
            name="assisted-city"
            title="City"
            value={city}
            isDisabled={!canManage || submitting}
            onChange={e => setCity(e.target.value)}
          />
          <TextField
            name="assisted-street"
            title="Street Address"
            value={streetName}
            isDisabled={!canManage || submitting}
            onChange={e => setStreetName(e.target.value)}
          />
          <TextField
            name="assisted-postal-code"
            title="Postal Code"
            value={postalCode}
            isDisabled={!canManage || submitting}
            onChange={e => setPostalCode(e.target.value)}
          />
        </div>

        <Spacings.Inline>
          <PrimaryButton
            label={submitting ? 'Creating Order…' : 'Create Order & Split Delivery Orders'}
            isDisabled={!canManage || submitting || cart.length === 0}
            onClick={() => void submitAssistedOrder()}
          />
        </Spacings.Inline>
      </Section>
    </Spacings.Stack>
  );
}
