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
  const hkSplitOrder: CommerceDashboardOrder = {
    id: 'ord-hk-4split',
    orderNumber: 'RW-HK-1002',
    createdAt: '2026-12-20T11:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-hk'},
    totalPrice: {centAmount: 45970, currencyCode: 'USD', fractionDigits: 2},
    shippingInfo: {
      price: {centAmount: 3700},
      deliveries: [{id: 'DO-105'}, {id: 'DO-106'}, {id: 'DO-107'}, {id: 'DO-108'}],
    },
    lineItems: [
      {id: '1', name: {en: 'Signature candle'}, quantity: 1, variant: {sku: 'RW-GLB-CANDLE-001'}, totalPrice: {centAmount: 8500}, supplyChannel: {obj: {key: 'rw-warehouse-asia'}}},
      {id: '2', name: {en: 'Bottled cocktail'}, quantity: 1, variant: {sku: 'PROP-HK-COCKTAIL-006'}, totalPrice: {centAmount: 8800}, supplyChannel: {obj: {key: 'rw-hotel-hk'}}},
      {id: '3', name: {en: 'Cake'}, quantity: 1, variant: {sku: 'PROP-HK-CAKE-007'}, totalPrice: {centAmount: 7600}, supplyChannel: {obj: {key: 'rw-hotel-hk'}}},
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
    id: 'ord-hk-prev',
    orderNumber: 'RW-HK-0900',
    createdAt: '2026-12-13T10:00:00.000Z',
    orderState: 'Open',
    paymentState: 'Paid',
    store: {key: 'rosewood-hk'},
    totalPrice: {centAmount: 20000, currencyCode: 'USD', fractionDigits: 2},
    lineItems: [
      {id: '1', name: {en: 'Bottled cocktail'}, quantity: 2, variant: {sku: 'PROP-HK-COCKTAIL-006'}, totalPrice: {centAmount: 20000}},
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

  assert.equal(computeOrderNetMerchandiseUsdCent(hkSplitOrder).netUsdCent, 39900);
  assert.equal(computeOrderNetMerchandiseUsdCent(globalOrder).netUsdCent, 8500);

  // 5-001: Global Admin sees combined totals (2 orders = $484.00), site ranking, and period delta vs prior 7d ($200.00 -> +142%)
  const globalReport = buildMerchantCenterSalesReport({
    orders: [hkSplitOrder, globalOrder, priorPeriodOrder, b2bOrderIgnored],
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

  // 5-002: Property Admin fenced via Merchant Center dataFences.store.orders to rosewood-hk only
  const hkFence = resolveStoreDataFence({
    store: {
      orders: {
        canViewOrders: {values: ['rosewood-hk']},
      },
    },
  });
  assert.deepEqual(hkFence, {fenced: true, allowedStoreKeys: ['rosewood-hk']});

  const hkReport = buildMerchantCenterSalesReport({
    orders: [hkSplitOrder, globalOrder, priorPeriodOrder],
    fenceScope: hkFence,
    requestedSite: 'all', // attempted 'all' is overridden to 'rosewood-hk'
    days: 7,
    qualification: 'paid_only',
    anchorDate: '2026-12-22',
  });
  assert.equal(hkReport.effectiveScope, 'rosewood-hk');
  assert.equal(hkReport.canFilterSites, false);
  assert.equal(hkReport.breakdownMode, 'by_product');
  assert.equal(hkReport.summary.orders, 1);
  assert.equal(hkReport.summary.salesUsd, 399);
  assert.equal(hkReport.productRows.length, 4);
  assert.equal(hkReport.recentOrders[0].deliverySplits, 4);
});

test('Store-fenced order query targets in-store endpoint so Merchant Center Gateway enforces OAuth Store scopes', () => {
  const fencedQuery = buildSalesOrdersQuery({
    storeKey: 'rosewood-hk',
    sinceIso: '2026-10-24T00:00:00.000Z',
    limit: 100,
  });
  assert.ok(fencedQuery.startsWith('in-store/key=rosewood-hk/orders?'));
  const projectQuery = buildSalesOrdersQuery({
    storeKey: null,
    sinceIso: '2026-10-24T00:00:00.000Z',
    limit: 100,
  });
  assert.ok(projectQuery.startsWith('orders?'));
});

test('countOrderDeliverySplits counts 4 DOs on HK mixed order and 3 DOs on Global split order even without native shippingInfo.deliveries', async () => {
  const {countOrderDeliverySplits} = await import('./sales-dashboard');
  const hkCloudOrder: CommerceDashboardOrder = {
    id: 'ac85c172-b9e3-4387-9ce0-43ced4fd2dd5',
    orderNumber: 'RW-HK-CLOUD-E2E-20261222',
    store: {key: 'rosewood-hk'},
    lineItems: [
      {
        id: 'l1',
        variant: {sku: 'RW-GLB-CANDLE-001', attributes: [{name: 'eligibleFulfilmentMethods', value: ['HomeDelivery']}]},
        supplyChannel: {obj: {key: 'rw-warehouse-asia'}},
      },
      {
        id: 'l2',
        variant: {sku: 'PROP-HK-COCKTAIL-006', attributes: [{name: 'eligibleFulfilmentMethods', value: ['HomeDelivery', 'ClickAndCollect']}]},
        supplyChannel: {obj: {key: 'rw-hotel-hk'}},
      },
      {
        id: 'l3',
        variant: {sku: 'PROP-HK-CAKE-007', attributes: [{name: 'productQuota', value: 8}, {name: 'eligibleFulfilmentMethods', value: ['ClickAndCollect']}]},
      },
      {
        id: 'l4',
        variant: {sku: 'RW-GLB-EGIFT-004', attributes: [{name: 'giftCardFormat', value: {key: 'digital'}}, {name: 'eligibleFulfilmentMethods', value: ['DigitalDelivery']}]},
      },
    ],
  };
  assert.equal(countOrderDeliverySplits(hkCloudOrder), 4);

  const globalCloudOrder: CommerceDashboardOrder = {
    id: 'glb-3split',
    orderNumber: 'RW-GLOBAL-CLOUD-E2E-20261222',
    store: {key: 'rosewood-global'},
    lineItems: [
      {id: 'g1', variant: {sku: 'RW-GLB-CANDLE-001'}, supplyChannel: {obj: {key: 'rw-warehouse-asia'}}},
      {id: 'g2', variant: {sku: 'RW-GLB-BEACHBAT-002'}, supplyChannel: {obj: {key: 'rw-warehouse-asia'}}},
      {id: 'g3', variant: {sku: 'RW-GLB-TANK-003'}, supplyChannel: {obj: {key: 'rw-warehouse-eu'}}},
      {id: 'g4', variant: {sku: 'RW-GLB-EGIFT-004', attributes: [{name: 'giftCardFormat', value: 'digital'}]}},
    ],
  };
  assert.equal(countOrderDeliverySplits(globalCloudOrder), 3);
});
