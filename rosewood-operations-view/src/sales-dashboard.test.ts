import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveStoreDataFence,
  computeOrderNetMerchandiseUsdCent,
  buildMerchantCenterSalesReport,
  buildSalesOrdersQuery,
  type CommerceDashboardOrder,
} from './sales-dashboard';

test('Section 5-003 & 5-004: split orders count once at purchasing site and exclude shipping, duties, and taxes', () => {
  const londonSplitOrder: CommerceDashboardOrder = {
    id: 'ord-lon-4split',
    orderNumber: 'RW-LON-1002',
    createdAt: '2026-12-20T11:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-london'},
    totalPrice: {centAmount: 45970, currencyCode: 'USD', fractionDigits: 2},
    shippingInfo: {
      price: {centAmount: 3700},
      deliveries: [{id: 'DO-105'}, {id: 'DO-106'}, {id: 'DO-107'}, {id: 'DO-108'}],
    },
    lineItems: [
      {id: '1', name: {en: 'Signature candle'}, quantity: 1, variant: {sku: 'RW-GLB-CANDLE-001'}, totalPrice: {centAmount: 8500}, supplyChannel: {obj: {key: 'rw-warehouse-asia'}}},
      {id: '2', name: {en: 'Bottled cocktail'}, quantity: 1, variant: {sku: 'PROP-LON-COCKTAIL-006'}, totalPrice: {centAmount: 8800}, supplyChannel: {obj: {key: 'rw-hotel-london'}}},
      {id: '3', name: {en: 'Cake'}, quantity: 1, variant: {sku: 'PROP-LON-CAKE-007'}, totalPrice: {centAmount: 7600}, supplyChannel: {obj: {key: 'rw-hotel-london'}}},
      {id: '4', name: {en: 'E-gift card'}, quantity: 1, variant: {sku: 'RW-GLB-EGIFT-004'}, totalPrice: {centAmount: 15000}},
    ],
    customLineItems: [
      {id: 'tax-duty', key: 'global-e-duty-tax', totalPrice: {centAmount: 2370}},
    ],
  };

  const globalOrder: CommerceDashboardOrder = {
    id: 'ord-glb-1',
    orderNumber: 'RW-GLB-1001',
    createdAt: '2026-12-19T09:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-global'},
    totalPrice: {centAmount: 10500, currencyCode: 'USD', fractionDigits: 2},
    shippingInfo: {price: {centAmount: 2000}, deliveries: [{id: 'DO-101'}]},
    lineItems: [
      {id: '1', name: {en: 'Signature candle'}, quantity: 1, variant: {sku: 'RW-GLB-CANDLE-001'}, totalPrice: {centAmount: 9500}},
    ],
    customLineItems: [
      {id: 'disc', key: 'rw-discount', totalPrice: {centAmount: -1000}},
    ],
  };

  const priorPeriodOrder: CommerceDashboardOrder = {
    id: 'ord-lon-prev',
    orderNumber: 'RW-LON-0900',
    createdAt: '2026-12-13T10:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-london'},
    totalPrice: {centAmount: 20000, currencyCode: 'USD', fractionDigits: 2},
    lineItems: [
      {id: '1', name: {en: 'Bottled cocktail'}, quantity: 2, variant: {sku: 'PROP-LON-COCKTAIL-006'}, totalPrice: {centAmount: 20000}},
    ],
  };

  const b2bOrderIgnored: CommerceDashboardOrder = {
    id: 'ord-b2b-1',
    createdAt: '2026-12-20T12:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-b2b'},
    totalPrice: {centAmount: 99900, currencyCode: 'USD'},
    lineItems: [{id: '1', name: {en: 'Bulk candles'}, quantity: 20, totalPrice: {centAmount: 99900}}],
  };

  assert.equal(computeOrderNetMerchandiseUsdCent(londonSplitOrder).netUsdCent, 39900);
  assert.equal(computeOrderNetMerchandiseUsdCent(globalOrder).netUsdCent, 8500);

  // 5-001: Global Admin sees combined totals (2 orders = $484.00), site ranking, and period delta vs prior 7d ($200.00 -> +142%)
  const globalReport = buildMerchantCenterSalesReport({
    orders: [londonSplitOrder, globalOrder, priorPeriodOrder, b2bOrderIgnored],
    fenceScope: resolveStoreDataFence(null),
    requestedSite: 'all',
    days: 7,
    qualification: 'paid_only',
    anchorDate: '2026-12-22',
  });
  assert.equal(globalReport.canFilterSites, true);
  assert.equal(globalReport.breakdownMode, 'by_site');
  assert.equal(globalReport.summary.orders, 2);
  assert.equal(globalReport.summary.salesUsd, 484);
  assert.equal(globalReport.summary.aovUsd, 242);
  assert.equal(globalReport.summary.previousSalesUsd, 200);
  assert.equal(globalReport.summary.salesDeltaPct, 142);

  // 5-002: Property Admin fenced via Merchant Center dataFences.store.orders to rosewood-london only
  const londonFence = resolveStoreDataFence({
    store: {
      orders: {
        canViewOrders: {values: ['rosewood-london']},
      },
    },
  });
  assert.deepEqual(londonFence, {fenced: true, allowedStoreKeys: ['rosewood-london']});

  const londonReport = buildMerchantCenterSalesReport({
    orders: [londonSplitOrder, globalOrder, priorPeriodOrder],
    fenceScope: londonFence,
    requestedSite: 'all', // attempted 'all' is overridden to 'rosewood-london'
    days: 7,
    qualification: 'paid_only',
    anchorDate: '2026-12-22',
  });
  assert.equal(londonReport.effectiveScope, 'rosewood-london');
  assert.equal(londonReport.canFilterSites, false);
  assert.equal(londonReport.breakdownMode, 'by_product');
  assert.equal(londonReport.summary.orders, 1);
  assert.equal(londonReport.summary.salesUsd, 399);
  assert.equal(londonReport.productRows.length, 4);
  assert.equal(londonReport.recentOrders[0].deliverySplits, 4);
});

test('Store-fenced order query targets in-store endpoint so Merchant Center Gateway enforces OAuth Store scopes', () => {
  const fencedQuery = buildSalesOrdersQuery({
    storeKey: 'rosewood-london',
    sinceIso: '2026-10-24T00:00:00.000Z',
    limit: 100,
  });
  assert.ok(fencedQuery.startsWith('in-store/key=rosewood-london/orders?'));
  const projectQuery = buildSalesOrdersQuery({
    storeKey: null,
    sinceIso: '2026-10-24T00:00:00.000Z',
    limit: 100,
  });
  assert.ok(projectQuery.startsWith('orders?'));
});
