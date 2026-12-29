import type {EmbeddedPrice, Order} from './api';
import type {FulfilmentMethodKey} from './domain';
import { emptyOmsOperations, validateOmsOperations, type DeliveryOrderRecord, type OmsOperations} from './oms-domain';

export type StorePresetKey = 'rosewood-hk' | 'rosewood-munich' | 'rosewood-london' | 'rosewood-global' | 'rosewood-us';

export type StoreCatalogPreset = {
  key: StorePresetKey;
  label: string;
  currency: 'HKD' | 'EUR' | 'GBP' | 'USD';
  defaultCountry: 'HK' | 'DE' | 'GB' | 'US';
  distChannelKeys: string[];
  localChannelKey: string | null;
  fallbackSelectionKeys: string[];
};

export const CATALOG_PAGE_SIZE = 25;

export const COUNTRY_LABELS: Record<string, string> = {
  HK: 'Hong Kong (HK)',
  MO: 'Macau (MO)',
  TW: 'Taiwan (TW)',
  CN: 'Mainland China (CN)',
  SG: 'Singapore (SG)',
  JP: 'Japan (JP)',
  KR: 'South Korea (KR)',
  TH: 'Thailand (TH)',
  MY: 'Malaysia (MY)',
  AU: 'Australia (AU)',
  NZ: 'New Zealand (NZ)',
  US: 'United States (US)',
  CA: 'Canada (CA)',
  GB: 'United Kingdom (GB)',
  DE: 'Germany (DE)',
  FR: 'France (FR)',
  IT: 'Italy (IT)',
  ES: 'Spain (ES)',
  CH: 'Switzerland (CH)',
  AT: 'Austria (AT)',
  NL: 'Netherlands (NL)',
  AE: 'United Arab Emirates (AE)',
};

export const STORE_PRESETS: Record<StorePresetKey, StoreCatalogPreset> = {
  'rosewood-hk': {
    key: 'rosewood-hk',
    label: 'Rosewood Hong Kong (HKD)',
    currency: 'HKD',
    defaultCountry: 'HK',
    distChannelKeys: ['rw-dist-hk', 'rw-dist-global'],
    localChannelKey: 'rw-hotel-hk',
    fallbackSelectionKeys: ['rosewood-hk-local', 'rosewood-hk-curated', 'rosewood-hk-catalog'],
  },
  'rosewood-munich': {
    key: 'rosewood-munich',
    label: 'Rosewood Munich (EUR)',
    currency: 'EUR',
    defaultCountry: 'DE',
    distChannelKeys: ['rw-dist-munich', 'rw-dist-global'],
    localChannelKey: 'rw-hotel-munich',
    fallbackSelectionKeys: ['rosewood-munich-local', 'rosewood-munich-curated'],
  },
  'rosewood-london': {
    key: 'rosewood-london',
    label: 'Rosewood London (GBP)',
    currency: 'GBP',
    defaultCountry: 'GB',
    distChannelKeys: ['rw-dist-london', 'rw-dist-global'],
    localChannelKey: 'rw-hotel-london',
    fallbackSelectionKeys: ['rosewood-london-local', 'rosewood-london-curated'],
  },
  'rosewood-global': {
    key: 'rosewood-global',
    label: 'Rosewood Global B2C (USD)',
    currency: 'USD',
    defaultCountry: 'US',
    distChannelKeys: ['rw-dist-global'],
    localChannelKey: null,
    fallbackSelectionKeys: ['rosewood-global-catalog'],
  },
  'rosewood-us': {
    key: 'rosewood-us',
    label: 'Rosewood US · Full Legacy Catalog (USD)',
    currency: 'USD',
    defaultCountry: 'US',
    distChannelKeys: ['rw-dist-global'],
    localChannelKey: null,
    fallbackSelectionKeys: ['rosewood-global-catalog', 'rosewood-global-shared', 'rosewood-us-catalog'],
  },
};

export type VariantPriceDiagnostic =
  | {
      status: 'sellable';
      centAmount: number;
      channelId?: string;
      hasUnscopedBasePrice: boolean;
    }
  | {
      status: 'staged_only';
      stagedCentAmount: number;
    }
  | {
      status: 'other_currency_only';
      fallbackCurrency: string;
      fallbackCentAmount: number;
    }
  | {
      status: 'no_price';
    };

export type KnownCustomerProfile = {
  email: string;
  firstName: string;
  lastName: string;
  country: string;
  city: string;
  streetName: string;
  postalCode: string;
  label: string;
};

export type StoreCatalogSellableRow = {
  id: string;
  productId: string;
  productKey: string;
  productName: string;
  displayName: string;
  sku: string;
  variantLabel: string;
  imageUrl?: string;
  categoryIds: string[];
  categoryLabels: string[];
  productTypeKey: string;
  productTypeLabel: string;
  productOrigin: 'global' | 'property';
  isPerishable: boolean;
  isDigital: boolean;
  productQuota: number | null;
  eligibleMethods: FulfilmentMethodKey[];
  unitCentAmount: number;
  currencyCode: string;
  matchedChannelId?: string;
  priceStatus: VariantPriceDiagnostic['status'];
  priceDiagnosticLabel?: string;
  regionalStockByChannel: Record<string, number>;
  localAvailableStock: number;
  totalAvailableStock: number;
};

export type DraftCartItem = {
  row: StoreCatalogSellableRow;
  quantity: number;
  fulfilmentMethod: FulfilmentMethodKey;
};

export type OrderCustomerCandidate = {
  customerEmail?: string;
  shippingAddress?: {
    email?: string;
    firstName?: string;
    lastName?: string;
    country?: string;
    city?: string;
    streetName?: string;
    postalCode?: string;
  };
};

export function resolveBestVariantPrice(
  prices: EmbeddedPrice[] | undefined,
  currency: string,
  country: string,
  preferredChannelIds: string[]
): {centAmount: number; channelId?: string} | null {
  if (!Array.isArray(prices) || prices.length === 0) return null;
  const now = Date.now();
  const candidates = prices.filter(p => {
    if (p.value?.currencyCode !== currency || typeof p.value?.centAmount !== 'number') return false;
    if (p.customerGroup?.id) return false;
    if (p.validFrom && Date.parse(p.validFrom) > now) return false;
    if (p.validUntil && Date.parse(p.validUntil) < now) return false;
    if (p.country && p.country !== country) return false;
    if (p.channel?.id && !preferredChannelIds.includes(p.channel.id)) return false;
    return true;
  });
  if (!candidates.length) {
    const anyCurrencyMatch = prices.find(
      p => p.value?.currencyCode === currency && !p.customerGroup?.id && typeof p.value?.centAmount === 'number'
    );
    return anyCurrencyMatch ? {centAmount: anyCurrencyMatch.value!.centAmount!} : null;
  }
  candidates.sort((a, b) => {
    const score = (p: EmbeddedPrice) => {
      let s = 0;
      if (p.channel?.id) {
        const rank = preferredChannelIds.indexOf(p.channel.id);
        s += rank === 0 ? 20 : rank > 0 ? 10 : 0;
      }
      if (p.country === country) s += 5;
      return s;
    };
    return score(b) - score(a);
  });
  const winner = candidates[0];
  return {
    centAmount: winner.value!.centAmount!,
    ...(winner.channel?.id && {channelId: winner.channel.id}),
  };
}

export function diagnoseVariantStorePricing(params: {
  currentPrices: EmbeddedPrice[] | undefined;
  stagedPrices: EmbeddedPrice[] | undefined;
  currency: string;
  country: string;
  preferredChannelIds: string[];
}): VariantPriceDiagnostic {
  const {currentPrices, stagedPrices, currency, country, preferredChannelIds} = params;
  const publishedMatch = resolveBestVariantPrice(currentPrices, currency, country, preferredChannelIds);
  if (publishedMatch) {
    const hasUnscopedBasePrice = Boolean(
      (currentPrices || []).some(
        p =>
          p.value?.currencyCode === currency &&
          typeof p.value?.centAmount === 'number' &&
          !p.customerGroup?.id &&
          !p.country &&
          !p.channel?.id
      )
    );
    return {
      status: 'sellable',
      centAmount: publishedMatch.centAmount,
      ...(publishedMatch.channelId && {channelId: publishedMatch.channelId}),
      hasUnscopedBasePrice,
    };
  }

  const stagedMatch = resolveBestVariantPrice(stagedPrices, currency, country, preferredChannelIds);
  if (stagedMatch) {
    return {
      status: 'staged_only',
      stagedCentAmount: stagedMatch.centAmount,
    };
  }

  const otherCurrency = (currentPrices || []).find(
    p => !p.customerGroup?.id && typeof p.value?.currencyCode === 'string' && typeof p.value?.centAmount === 'number'
  );
  if (otherCurrency?.value?.currencyCode && typeof otherCurrency.value.centAmount === 'number') {
    return {
      status: 'other_currency_only',
      fallbackCurrency: otherCurrency.value.currencyCode,
      fallbackCentAmount: otherCurrency.value.centAmount,
    };
  }

  return {status: 'no_price'};
}

export function extractKnownCustomersFromOrders(orders: OrderCustomerCandidate[]): KnownCustomerProfile[] {
  const byEmail = new Map<string, KnownCustomerProfile>();
  for (const order of orders || []) {
    const addr = order.shippingAddress || {};
    const rawEmail = String(order.customerEmail || addr.email || '').trim();
    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) continue;
    const key = rawEmail.toLowerCase();
    if (byEmail.has(key)) continue;
    const firstName = String(addr.firstName || '').trim() || 'Guest';
    const lastName = String(addr.lastName || '').trim() || 'Customer';
    const country = String(addr.country || 'HK').trim().toUpperCase();
    const city = String(addr.city || '').trim();
    const streetName = String(addr.streetName || '').trim();
    const postalCode = String(addr.postalCode || '000000').trim() || '000000';
    byEmail.set(key, {
      email: rawEmail,
      firstName,
      lastName,
      country,
      city,
      streetName,
      postalCode,
      label: `${firstName} ${lastName} (${rawEmail}) · ${country}`,
    });
  }
  return [...byEmail.values()];
}

export function prioritizeRegionalChannels(country: string): string[] {
  const iso = country.toUpperCase();
  if (['HK', 'MO', 'TW', 'CN', 'SG', 'JP', 'KR', 'TH', 'MY', 'AU', 'NZ'].includes(iso)) {
    return ['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us'];
  }
  if (['DE', 'GB', 'FR', 'IT', 'ES', 'CH', 'NL', 'AT', 'AE'].includes(iso)) {
    return ['rw-warehouse-eu', 'rw-warehouse-us', 'rw-warehouse-asia'];
  }
  return ['rw-warehouse-us', 'rw-warehouse-eu', 'rw-warehouse-asia'];
}

export function resolvePhysicalSupplyChannelKeyForDraftItem(
  item: DraftCartItem,
  storeKey: StorePresetKey,
  shippingCountry: string
): string | null {
  if (item.fulfilmentMethod === 'DigitalDelivery' || item.row.isDigital) return null;
  const preset = STORE_PRESETS[storeKey];
  if (item.fulfilmentMethod === 'ClickAndCollect' || item.row.productOrigin === 'property' || item.row.isPerishable) {
    return preset.localChannelKey || 'rw-hotel-hk';
  }
  const regionalOrder = prioritizeRegionalChannels(shippingCountry);
  const stockByCh = item.row.regionalStockByChannel || {};
  return (
    regionalOrder.find(ch => (stockByCh[ch] || 0) >= item.quantity) ||
    regionalOrder.find(ch => (stockByCh[ch] || 0) > 0) ||
    regionalOrder[0]
  );
}

export function buildSplitDeliveryOrdersForCreatedOrder(params: {
  order: Order;
  storeKey: StorePresetKey;
  shippingCountry: string;
  draftItems: DraftCartItem[];
  actorDisplay: string;
  createdAt: string;
}): OmsOperations {
  const {order, storeKey, shippingCountry, draftItems, actorDisplay, createdAt} = params;
  const preset = STORE_PRESETS[storeKey];
  const regionalOrder = prioritizeRegionalChannels(shippingCountry);
  const draftBySku = new Map(draftItems.map(item => [item.row.sku, item]));

  type GroupBucket = {
    fulfilmentMethod: FulfilmentMethodKey;
    fulfilmentActor: 'wms' | 'property' | 'digital';
    fulfilmentStoreKey?: string;
    warehouseOrLocation: string;
    initialStatus: DeliveryOrderRecord['status'];
    items: Array<{lineItemId: string; sku: string; quantity: number}>;
  };
  const groups = new Map<string, GroupBucket>();

  for (const line of order.lineItems || []) {
    const sku = String(line.variant?.sku || '').trim();
    if (!sku || !line.id) continue;
    const draft = draftBySku.get(sku);
    const method: FulfilmentMethodKey = draft?.fulfilmentMethod || (draft?.row.isDigital ? 'DigitalDelivery' : 'HomeDelivery');

    let actor: 'wms' | 'property' | 'digital' = 'wms';
    let location = regionalOrder[0];
    let fulfilmentStoreKey: string | undefined;
    let initialStatus: DeliveryOrderRecord['status'] = 'Created';

    if (method === 'DigitalDelivery' || draft?.row.isDigital) {
      actor = 'digital';
      location = 'givex-braze';
      initialStatus = 'Email Requested';
    } else if (method === 'ClickAndCollect' || draft?.row.productOrigin === 'property' || draft?.row.isPerishable) {
      actor = 'property';
      fulfilmentStoreKey = storeKey === 'rosewood-us' || storeKey === 'rosewood-global' ? 'rosewood-hk' : storeKey;
      location = preset.localChannelKey || 'rw-hotel-hk';
    } else {
      actor = 'wms';
      const stockByCh = draft?.row.regionalStockByChannel || {};
      location =
        regionalOrder.find(ch => (stockByCh[ch] || 0) >= line.quantity) ||
        regionalOrder.find(ch => (stockByCh[ch] || 0) > 0) ||
        regionalOrder[0];
    }

    const groupKey = `${method}::${location}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        fulfilmentMethod: method,
        fulfilmentActor: actor,
        ...(fulfilmentStoreKey && {fulfilmentStoreKey}),
        warehouseOrLocation: location,
        initialStatus,
        items: [],
      });
    }
    groups.get(groupKey)!.items.push({
      lineItemId: line.id,
      sku,
      quantity: line.quantity,
    });
  }

  const base = emptyOmsOperations(order.id);
  const deliveryOrders: DeliveryOrderRecord[] = [...groups.values()].map((group, idx) => {
    const code = `DO-${101 + idx}`;
    const history =
      group.fulfilmentMethod === 'DigitalDelivery' && group.initialStatus === 'Email Requested'
        ? [
            {status: 'Created' as const, updatedAt: createdAt, updatedBy: actorDisplay, note: 'Assisted order created in OMS'},
            {status: 'Pending Issuance' as const, updatedAt: createdAt, updatedBy: 'commercetools'},
            {status: 'Issued' as const, updatedAt: createdAt, updatedBy: 'Givex'},
            {status: 'Email Requested' as const, updatedAt: createdAt, updatedBy: 'commercetools'},
          ]
        : [{status: 'Created' as const, updatedAt: createdAt, updatedBy: actorDisplay, note: 'Assisted order created in OMS'}];
    return {
      id: globalThis.crypto.randomUUID(),
      code,
      fulfilmentMethod: group.fulfilmentMethod,
      fulfilmentActor: group.fulfilmentActor,
      ...(group.fulfilmentStoreKey && {fulfilmentStoreKey: group.fulfilmentStoreKey}),
      warehouseOrLocation: group.warehouseOrLocation,
      status: group.initialStatus,
      items: group.items,
      updatedAt: createdAt,
      updatedBy: actorDisplay,
      orderVersionObserved: order.version || 1,
      statusHistory: history,
    };
  });

  return validateOmsOperations({...base, deliveryOrders}, order.id);
}
