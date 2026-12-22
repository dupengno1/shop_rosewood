export type SalesPeriodDays = 7 | 30 | 90;
export type OrderQualificationMode = 'active' | 'paid_only';

export type CommerceDashboardOrder = {
  id: string;
  orderNumber?: string;
  createdAt?: string;
  orderState?: string;
  paymentState?: string;
  store?: {key?: string; obj?: {key?: string; name?: Record<string, string>}};
  totalPrice?: {centAmount: number; currencyCode: string; fractionDigits?: number};
  taxedPrice?: {totalNet?: {centAmount: number}};
  shippingInfo?: {price?: {centAmount: number}; shippingMethodName?: string; deliveries?: Array<{id: string}>};
  shipping?: Array<{shippingKey?: string; shippingInfo?: {deliveries?: Array<{id: string}>}}>;
  lineItems?: Array<{
    id?: string;
    name?: Record<string, string>;
    quantity?: number;
    variant?: {sku?: string; attributes?: Array<{name?: string; value?: unknown}>};
    custom?: {fields?: Record<string, unknown>};
    totalPrice?: {centAmount: number; currencyCode?: string};
    supplyChannel?: {id?: string; obj?: {key?: string}};
  }>;
  customLineItems?: Array<{
    id?: string;
    key?: string;
    slug?: string;
    name?: Record<string, string>;
    totalPrice?: {centAmount: number; currencyCode?: string};
  }>;
};

export type CommerceStoreRecord = {
  key: string;
  name?: Record<string, string>;
};

export type StoreDataFenceInput = {
  store?: {
    orders?: {
      canViewOrders?: {values?: string[]} | null;
      canManageOrders?: {values?: string[]} | null;
    } | null;
  } | null;
} | null | undefined;

export type ResolvedStoreScope = {
  fenced: boolean;
  allowedStoreKeys: string[] | null;
};

export const B2B_STORE_KEYS = new Set(['rosewood-b2b']);
export const UNASSIGNED_STORE_KEY = '__unassigned__';

const KNOWN_SITE_LABELS: Record<string, string> = {
  'rosewood-global': 'Global B2C',
  'rosewood-hk': 'Rosewood Hong Kong',
  'rosewood-munich': 'Rosewood Munich',
  'rosewood-us': 'Rosewood US',
  [UNASSIGNED_STORE_KEY]: 'Direct Project Orders (No Store)',
};

const SITE_ORDER_PRIORITY: Record<string, number> = {
  'rosewood-global': 1,
  'rosewood-hk': 2,
  'rosewood-munich': 3,
  'rosewood-us': 4,
  [UNASSIGNED_STORE_KEY]: 99,
};

export const REFERENCE_FX_TO_USD: Record<string, number> = {
  USD: 1,
  GBP: 1.27,
  EUR: 1.08,
  HKD: 0.128,
};

function pickLocalizedText(map?: Record<string, string>): string {
  if (!map) return '';
  return map.en || map['en-US'] || map['en-GB'] || Object.values(map).find(v => typeof v === 'string' && v.trim()) || '';
}

export function isB2BStoreKey(storeKey?: string | null): boolean {
  if (!storeKey) return false;
  return B2B_STORE_KEYS.has(storeKey) || storeKey.toLowerCase().includes('b2b');
}

export function resolveStoreDataFence(dataFences: StoreDataFenceInput): ResolvedStoreScope {
  const orderFences = dataFences?.store?.orders;
  if (!orderFences) return {fenced: false, allowedStoreKeys: null};
  const values = new Set<string>();
  for (const entry of [orderFences.canViewOrders, orderFences.canManageOrders]) {
    if (Array.isArray(entry?.values)) {
      for (const raw of entry!.values) {
        const clean = String(raw || '').trim();
        if (clean && !isB2BStoreKey(clean)) values.add(clean);
      }
    }
  }
  if (values.size === 0) {
    const explicitlyScoped = Array.isArray(orderFences.canViewOrders?.values) || Array.isArray(orderFences.canManageOrders?.values);
    return explicitlyScoped ? {fenced: true, allowedStoreKeys: []} : {fenced: false, allowedStoreKeys: null};
  }
  return {fenced: true, allowedStoreKeys: [...values].sort()};
}

export function resolveSiteLabel(storeKey: string, storeDirectory?: Map<string, string>): string {
  if (KNOWN_SITE_LABELS[storeKey]) return KNOWN_SITE_LABELS[storeKey];
  const fromDir = storeDirectory?.get(storeKey);
  if (fromDir) return fromDir;
  return storeKey;
}

export function orderStoreKey(order: CommerceDashboardOrder): string {
  const raw = order.store?.key || order.store?.obj?.key || '';
  return raw.trim() || UNASSIGNED_STORE_KEY;
}

const REGIONAL_SUPPLY_KEYS = new Set(['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us']);

function extractVariantMethods(attributes?: Array<{name?: string; value?: unknown}>): string[] {
  const attr = (attributes || []).find(a => a?.name === 'eligibleFulfilmentMethods');
  if (!Array.isArray(attr?.value)) return [];
  return attr.value
    .map(item => (typeof item === 'string' ? item : (item as {key?: string})?.key || ''))
    .filter(Boolean);
}

function classifyDashboardLineSplitKey(
  li: NonNullable<CommerceDashboardOrder['lineItems']>[number],
  order: CommerceDashboardOrder
): string {
  const attrs = li.variant?.attributes || [];
  const rawFormat = attrs.find(a => a?.name === 'giftCardFormat')?.value;
  const formatKey = typeof rawFormat === 'string' ? rawFormat : (rawFormat as {key?: string})?.key;
  const methods = extractVariantMethods(attrs);
  const customType = li.custom?.fields?.rwFulfillmentType;
  const sku = String(li.variant?.sku || '').trim();

  if (
    customType === 'digital' ||
    formatKey === 'digital' ||
    (methods.length === 1 && methods[0] === 'DigitalDelivery') ||
    /EGIFT|SPA/i.test(sku)
  ) {
    return 'DigitalDelivery::givex-braze';
  }

  const rawChan = li.supplyChannel?.obj?.key || li.supplyChannel?.id || '';
  const sk = orderStoreKey(order);
  const channel = rawChan
    || (sku.startsWith('PROP-HK-') || sk === 'rosewood-hk'
      ? 'rw-hotel-hk'
      : sku.startsWith('PROP-MUC-') || sk === 'rosewood-munich'
        ? 'rw-hotel-munich'
        : 'rw-warehouse-us');

  const isRegional = REGIONAL_SUPPLY_KEYS.has(channel);
  const hasQuota = attrs.some(a => a?.name === 'productQuota' && typeof a.value === 'number');
  const isCollection =
    !isRegional &&
    (hasQuota ||
      (methods.length === 1 && methods[0] === 'ClickAndCollect') ||
      /collect/i.test(String(order.shippingInfo?.shippingMethodName || '')));

  return `${isCollection ? 'ClickAndCollect' : 'HomeDelivery'}::${channel}`;
}

export function countOrderDeliverySplits(order: CommerceDashboardOrder): number {
  const singleDeliveries = order.shippingInfo?.deliveries?.length || 0;
  const multiDeliveries = (order.shipping || []).reduce((sum, s) => sum + (s.shippingInfo?.deliveries?.length || 0), 0);
  if (singleDeliveries + multiDeliveries > 0) return singleDeliveries + multiDeliveries;
  const groups = new Set<string>();
  for (const li of order.lineItems || []) {
    groups.add(classifyDashboardLineSplitKey(li, order));
  }
  return Math.max(1, groups.size);
}

export function computeOrderNetMerchandiseUsdCent(order: CommerceDashboardOrder): {
  netUsdCent: number;
  currency: string;
  itemsBreakdown: Array<{name: string; sku: string; quantity: number; netUsdCent: number}>;
} {
  const currency = (order.totalPrice?.currencyCode || 'USD').toUpperCase();
  const fx = REFERENCE_FX_TO_USD[currency] ?? 1;
  const fractionDigits = order.totalPrice?.fractionDigits ?? 2;
  const scaleToCents = 100 / 10 ** fractionDigits;

  const lineItems = order.lineItems || [];
  const rawLineAmounts = lineItems.map(li => Math.max(0, Math.round((li.totalPrice?.centAmount || 0) * scaleToCents)));
  const grossLinesCent = rawLineAmounts.reduce((s, v) => s + v, 0);

  // Negative custom line items represent order-level discounts (e.g. key="rw-discount").
  // Positive custom line items (gift wrap, duties, surcharges) are excluded per Section 5.
  const negativeCustomDiscountCent = (order.customLineItems || []).reduce((sum, cli) => {
    const val = Math.round((cli.totalPrice?.centAmount || 0) * scaleToCents);
    return val < 0 ? sum + Math.abs(val) : sum;
  }, 0);

  let netNativeCent: number;
  if (grossLinesCent > 0) {
    netNativeCent = Math.max(0, grossLinesCent - negativeCustomDiscountCent);
  } else {
    const totalNet = Math.round((order.taxedPrice?.totalNet?.centAmount ?? order.totalPrice?.centAmount ?? 0) * scaleToCents);
    const shipping = Math.round((order.shippingInfo?.price?.centAmount ?? 0) * scaleToCents);
    netNativeCent = Math.max(0, totalNet - shipping);
  }

  const netUsdCent = Math.max(0, Math.round(netNativeCent * fx));

  // Distribute order-level negative custom discounts proportionally across product rows.
  const itemsBreakdown: Array<{name: string; sku: string; quantity: number; netUsdCent: number}> = [];
  if (lineItems.length > 0) {
    let remainingUsd = netUsdCent;
    lineItems.forEach((li, index) => {
      const share = index === lineItems.length - 1
        ? Math.max(0, remainingUsd)
        : grossLinesCent > 0
          ? Math.min(remainingUsd, Math.round((netUsdCent * rawLineAmounts[index]) / grossLinesCent))
          : 0;
      remainingUsd -= share;
      const label = pickLocalizedText(li.name) || li.variant?.sku || 'Merchandise item';
      itemsBreakdown.push({
        name: label,
        sku: li.variant?.sku || '—',
        quantity: li.quantity || 1,
        netUsdCent: share,
      });
    });
  }

  return {netUsdCent, currency, itemsBreakdown};
}

export function orderQualifiesForDashboard(
  order: CommerceDashboardOrder,
  qualification: OrderQualificationMode
): boolean {
  if (order.orderState === 'Cancelled') return false;
  const sk = orderStoreKey(order);
  if (isB2BStoreKey(sk)) return false;
  if (qualification === 'paid_only') {
    return order.paymentState === 'Paid';
  }
  return order.paymentState !== 'Failed';
}

function utcDayString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function deltaPercent(currentVal: number, previousVal: number): number | null {
  if (previousVal <= 0) return null;
  return Math.round(((currentVal / previousVal) - 1) * 1000) / 10;
}

export type DailyTrendPoint = {
  date: string;
  orders: number;
  salesCent: number;
  salesUsd: number;
};

export type SiteSalesRow = {
  storeKey: string;
  label: string;
  orders: number;
  previousOrders: number;
  salesCent: number;
  salesUsd: number;
  previousSalesUsd: number;
  aovUsd: number;
  sharePct: number;
  deltaPct: number | null;
};

export type ProductSalesRow = {
  id: string;
  name: string;
  sku: string;
  units: number;
  salesCent: number;
  salesUsd: number;
  sharePct: number;
};

export type AttributedOrderRow = {
  id: string;
  orderNumber: string;
  createdAt: string;
  storeKey: string;
  siteLabel: string;
  paymentState: string;
  deliverySplits: number;
  currency: string;
  netSalesUsd: number;
};

export type MerchantCenterSalesReport = {
  effectiveScope: string;
  canFilterSites: boolean;
  availableSiteOptions: Array<{value: string; label: string}>;
  periodDays: SalesPeriodDays;
  qualification: OrderQualificationMode;
  rangeLabel: {currentStart: string; currentEnd: string; previousStart: string; previousEnd: string};
  summary: {
    salesUsd: number;
    previousSalesUsd: number;
    salesDeltaPct: number | null;
    orders: number;
    previousOrders: number;
    ordersDeltaPct: number | null;
    aovUsd: number;
    previousAovUsd: number;
    aovDeltaPct: number | null;
    paidTaggedCount: number;
    unmarkedPaymentCount: number;
    currenciesSeen: string[];
  };
  trend: {
    current: DailyTrendPoint[];
    previous: DailyTrendPoint[];
  };
  breakdownMode: 'by_site' | 'by_product';
  siteRows: SiteSalesRow[];
  productRows: ProductSalesRow[];
  recentOrders: AttributedOrderRow[];
};

export function buildSalesOrdersQuery({
  storeKey,
  sinceIso,
  limit = 100,
  offset = 0,
}: {
  storeKey?: string | null;
  sinceIso: string;
  limit?: number;
  offset?: number;
}): string {
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit)));
  const safeOffset = Math.max(0, Math.trunc(offset));
  const prefix = storeKey ? `in-store/key=${encodeURIComponent(storeKey)}/orders` : 'orders';
  const where = `createdAt >= ${JSON.stringify(sinceIso)} and orderState != "Cancelled"`;
  const params = new URLSearchParams({
    where,
    limit: String(safeLimit),
    offset: String(safeOffset),
    withTotal: 'false',
  });
  params.append('sort', 'createdAt desc');
  params.append('sort', 'id desc');
  params.append('expand', 'lineItems[*].supplyChannel');
  return `${prefix}?${params.toString()}`;
}

export function buildMerchantCenterSalesReport({
  orders,
  stores = [],
  fenceScope,
  requestedSite = 'all',
  days = 30,
  qualification = 'active',
  anchorDate = new Date().toISOString().slice(0, 10),
}: {
  orders: CommerceDashboardOrder[];
  stores?: CommerceStoreRecord[];
  fenceScope: ResolvedStoreScope;
  requestedSite?: string;
  days?: SalesPeriodDays;
  qualification?: OrderQualificationMode;
  anchorDate?: string;
}): MerchantCenterSalesReport {
  const periodDays: SalesPeriodDays = days === 7 || days === 90 ? days : 30;
  const storeDirectory = new Map<string, string>();
  for (const st of stores) {
    if (st?.key && !isB2BStoreKey(st.key)) {
      storeDirectory.set(st.key, KNOWN_SITE_LABELS[st.key] || pickLocalizedText(st.name) || st.key);
    }
  }

  // Deduplicate orders by ID so multi-page or multi-store fetches never double-count an order (5-003).
  const uniqueOrders = new Map<string, CommerceDashboardOrder>();
  for (const ord of orders) {
    if (ord?.id && !uniqueOrders.has(ord.id)) uniqueOrders.set(ord.id, ord);
  }

  // Enforce Store fence (5-001 & 5-002).
  const allowedSet = fenceScope.fenced ? new Set(fenceScope.allowedStoreKeys || []) : null;
  const discoveredStoreKeys = new Set<string>();
  for (const key of ['rosewood-global', 'rosewood-hk', 'rosewood-munich']) {
    if (!allowedSet || allowedSet.has(key)) discoveredStoreKeys.add(key);
  }
  for (const key of storeDirectory.keys()) {
    if (!allowedSet || allowedSet.has(key)) discoveredStoreKeys.add(key);
  }
  for (const ord of uniqueOrders.values()) {
    const sk = orderStoreKey(ord);
    if (!isB2BStoreKey(sk) && (!allowedSet || allowedSet.has(sk))) discoveredStoreKeys.add(sk);
  }

  const orderedSites = [...discoveredStoreKeys].sort((a, b) => {
    const pa = SITE_ORDER_PRIORITY[a] ?? 50;
    const pb = SITE_ORDER_PRIORITY[b] ?? 50;
    return pa !== pb ? pa - pb : a.localeCompare(b);
  });

  const singleFencedStore = allowedSet && allowedSet.size === 1 ? [...allowedSet][0] : null;
  const canFilterSites = !singleFencedStore && (!allowedSet || allowedSet.size > 1);

  let effectiveScope: string;
  if (singleFencedStore) {
    effectiveScope = singleFencedStore;
  } else if (requestedSite === 'all' && !allowedSet) {
    effectiveScope = 'all';
  } else if (requestedSite !== 'all' && (!allowedSet || allowedSet.has(requestedSite))) {
    effectiveScope = requestedSite;
  } else if (allowedSet && allowedSet.size > 1) {
    effectiveScope = 'all';
  } else {
    effectiveScope = singleFencedStore || 'all';
  }

  const availableSiteOptions: Array<{value: string; label: string}> = [];
  if (canFilterSites) {
    availableSiteOptions.push({value: 'all', label: allowedSet ? 'All Permitted B2C Stores' : 'All B2C sites'});
    for (const sk of orderedSites) {
      availableSiteOptions.push({value: sk, label: resolveSiteLabel(sk, storeDirectory)});
    }
  } else if (singleFencedStore) {
    availableSiteOptions.push({value: singleFencedStore, label: resolveSiteLabel(singleFencedStore, storeDirectory)});
  }

  const dayMs = 86_400_000;
  const anchorMs = Date.parse(`${anchorDate}T00:00:00.000Z`);
  const previousStartKey = utcDayString(anchorMs - (periodDays * 2 - 1) * dayMs);
  const previousEndKey = utcDayString(anchorMs - periodDays * dayMs);
  const currentStartKey = utcDayString(anchorMs - (periodDays - 1) * dayMs);
  const currentEndKey = utcDayString(anchorMs);

  const dayBuckets = new Map<string, {date: string; orders: number; salesCent: number}>();
  for (let i = 0; i < periodDays * 2; i++) {
    const key = utcDayString(anchorMs - (periodDays * 2 - 1 - i) * dayMs);
    dayBuckets.set(key, {date: key, orders: 0, salesCent: 0});
  }

  const siteAgg = new Map<string, {orders: number; prevOrders: number; salesCent: number; prevSalesCent: number}>();
  for (const sk of orderedSites) {
    siteAgg.set(sk, {orders: 0, prevOrders: 0, salesCent: 0, prevSalesCent: 0});
  }

  const productAgg = new Map<string, {name: string; sku: string; units: number; salesCent: number}>();
  const currenciesSeen = new Set<string>();
  const attributedRows: AttributedOrderRow[] = [];
  let paidTaggedCount = 0;
  let unmarkedPaymentCount = 0;

  for (const ord of uniqueOrders.values()) {
    if (!orderQualifiesForDashboard(ord, qualification)) continue;
    const sk = orderStoreKey(ord);
    if (allowedSet && !allowedSet.has(sk)) continue;

    const dayKey = String(ord.createdAt || '').slice(0, 10);
    if (!dayKey || dayKey < previousStartKey || dayKey > currentEndKey) continue;

    const isCurrent = dayKey >= currentStartKey && dayKey <= currentEndKey;
    const {netUsdCent, currency, itemsBreakdown} = computeOrderNetMerchandiseUsdCent(ord);

    // Site comparison always aggregates across all permitted sites in the period.
    const sRow = siteAgg.get(sk) || {orders: 0, prevOrders: 0, salesCent: 0, prevSalesCent: 0};
    if (isCurrent) {
      sRow.orders += 1;
      sRow.salesCent += netUsdCent;
    } else {
      sRow.prevOrders += 1;
      sRow.prevSalesCent += netUsdCent;
    }
    siteAgg.set(sk, sRow);

    if (effectiveScope !== 'all' && sk !== effectiveScope) continue;

    const bucket = dayBuckets.get(dayKey);
    if (bucket) {
      bucket.orders += 1;
      bucket.salesCent += netUsdCent;
    }

    if (isCurrent) {
      currenciesSeen.add(currency);
      if (ord.paymentState === 'Paid') paidTaggedCount += 1;
      else unmarkedPaymentCount += 1;

      for (const item of itemsBreakdown) {
        const pKey = `${item.name}::${item.sku}`;
        const existing = productAgg.get(pKey) || {name: item.name, sku: item.sku, units: 0, salesCent: 0};
        existing.units += item.quantity;
        existing.salesCent += item.netUsdCent;
        productAgg.set(pKey, existing);
      }

      attributedRows.push({
        id: ord.id,
        orderNumber: ord.orderNumber || ord.id.slice(0, 8),
        createdAt: ord.createdAt || '',
        storeKey: sk,
        siteLabel: resolveSiteLabel(sk, storeDirectory),
        paymentState: ord.paymentState || 'Not set',
        deliverySplits: countOrderDeliverySplits(ord),
        currency,
        netSalesUsd: Math.round(netUsdCent) / 100,
      });
    }
  }

  const allDays = [...dayBuckets.values()].map(d => ({
    date: d.date,
    orders: d.orders,
    salesCent: d.salesCent,
    salesUsd: Math.round(d.salesCent) / 100,
  }));
  const previousSeries = allDays.slice(0, periodDays);
  const currentSeries = allDays.slice(periodDays);

  const curSalesCent = currentSeries.reduce((s, r) => s + r.salesCent, 0);
  const prevSalesCent = previousSeries.reduce((s, r) => s + r.salesCent, 0);
  const curOrders = currentSeries.reduce((s, r) => s + r.orders, 0);
  const prevOrders = previousSeries.reduce((s, r) => s + r.orders, 0);

  const salesUsd = Math.round(curSalesCent) / 100;
  const previousSalesUsd = Math.round(prevSalesCent) / 100;
  const aovCent = curOrders > 0 ? Math.round(curSalesCent / curOrders) : 0;
  const prevAovCent = prevOrders > 0 ? Math.round(prevSalesCent / prevOrders) : 0;
  const aovUsd = aovCent / 100;
  const previousAovUsd = prevAovCent / 100;

  const totalAllSitesCurrentCent = [...siteAgg.values()].reduce((s, r) => s + r.salesCent, 0);
  const siteRows: SiteSalesRow[] = [...siteAgg.entries()]
    .filter(([sk, r]) => r.orders > 0 || r.prevOrders > 0 || ['rosewood-global', 'rosewood-hk', 'rosewood-munich'].includes(sk))
    .map(([sk, r]) => ({
      storeKey: sk,
      label: resolveSiteLabel(sk, storeDirectory),
      orders: r.orders,
      previousOrders: r.prevOrders,
      salesCent: r.salesCent,
      salesUsd: Math.round(r.salesCent) / 100,
      previousSalesUsd: Math.round(r.prevSalesCent) / 100,
      aovUsd: r.orders > 0 ? Math.round(r.salesCent / r.orders) / 100 : 0,
      sharePct: totalAllSitesCurrentCent > 0 ? Math.round((r.salesCent / totalAllSitesCurrentCent) * 1000) / 10 : 0,
      deltaPct: deltaPercent(r.salesCent, r.prevSalesCent),
    }))
    .sort((a, b) => b.salesCent - a.salesCent || b.orders - a.orders);

  const productRows: ProductSalesRow[] = [...productAgg.entries()]
    .map(([id, p]) => ({
      id,
      name: p.name,
      sku: p.sku,
      units: p.units,
      salesCent: p.salesCent,
      salesUsd: Math.round(p.salesCent) / 100,
      sharePct: curSalesCent > 0 ? Math.round((p.salesCent / curSalesCent) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.salesCent - a.salesCent || b.units - a.units);

  attributedRows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    effectiveScope,
    canFilterSites,
    availableSiteOptions,
    periodDays,
    qualification,
    rangeLabel: {
      currentStart: currentStartKey,
      currentEnd: currentEndKey,
      previousStart: previousStartKey,
      previousEnd: previousEndKey,
    },
    summary: {
      salesUsd,
      previousSalesUsd,
      salesDeltaPct: deltaPercent(curSalesCent, prevSalesCent),
      orders: curOrders,
      previousOrders: prevOrders,
      ordersDeltaPct: deltaPercent(curOrders, prevOrders),
      aovUsd,
      previousAovUsd,
      aovDeltaPct: deltaPercent(aovCent, prevAovCent),
      paidTaggedCount,
      unmarkedPaymentCount,
      currenciesSeen: [...currenciesSeen].sort(),
    },
    trend: {
      current: currentSeries,
      previous: previousSeries,
    },
    breakdownMode: effectiveScope === 'all' && canFilterSites ? 'by_site' : 'by_product',
    siteRows,
    productRows,
    recentOrders: attributedRows.slice(0, 20),
  };
}
