import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATALOG_PAGE_SIZE,
  STORE_PRESETS,
  buildSplitDeliveryOrdersForCreatedOrder,
  diagnoseVariantStorePricing,
  extractKnownCustomersFromOrders,
} from './oms-order-creator-domain';

const id = (n: number) => `12345678-1234-4234-8234-${String(n).padStart(12, '0')}`;

test('diagnoseVariantStorePricing distinguishes sellable, staged_only, other_currency_only, and no_price variants', () => {
  // 1. Staged HKD unpublished while current only has USD (rw-046524 before publish)
  const stagedOnly = diagnoseVariantStorePricing({
    currentPrices: [{value: {currencyCode: 'USD', centAmount: 12000}}],
    stagedPrices: [
      {value: {currencyCode: 'USD', centAmount: 12000}},
      {value: {currencyCode: 'HKD', centAmount: 93600}, country: 'HK', channel: {id: 'ch-dist-hk'}},
    ],
    currency: 'HKD',
    country: 'HK',
    preferredChannelIds: ['ch-dist-hk', 'ch-dist-global'],
  });
  assert.deepEqual(stagedOnly, {
    status: 'staged_only',
    stagedCentAmount: 93600,
  });

  // 2. Published sellable with both unscoped base HKD and Store channel HKD
  const sellable = diagnoseVariantStorePricing({
    currentPrices: [
      {value: {currencyCode: 'USD', centAmount: 12000}},
      {value: {currencyCode: 'HKD', centAmount: 93600}},
      {value: {currencyCode: 'HKD', centAmount: 93600}, country: 'HK', channel: {id: 'ch-dist-hk'}},
    ],
    stagedPrices: [],
    currency: 'HKD',
    country: 'HK',
    preferredChannelIds: ['ch-dist-hk', 'ch-dist-global'],
  });
  assert.deepEqual(sellable, {
    status: 'sellable',
    centAmount: 93600,
    channelId: 'ch-dist-hk',
    hasUnscopedBasePrice: true,
  });

  // 3. Only USD published and no staged HKD
  const usdOnly = diagnoseVariantStorePricing({
    currentPrices: [{value: {currencyCode: 'USD', centAmount: 16500}}],
    stagedPrices: [{value: {currencyCode: 'USD', centAmount: 16500}}],
    currency: 'HKD',
    country: 'HK',
    preferredChannelIds: ['ch-dist-hk'],
  });
  assert.deepEqual(usdOnly, {
    status: 'other_currency_only',
    fallbackCurrency: 'USD',
    fallbackCentAmount: 16500,
  });

  // 4. Open-amount gift card without fixed price
  const noPrice = diagnoseVariantStorePricing({
    currentPrices: [],
    stagedPrices: [],
    currency: 'HKD',
    country: 'HK',
    preferredChannelIds: ['ch-dist-hk'],
  });
  assert.deepEqual(noPrice, {status: 'no_price'});
});

test('extractKnownCustomersFromOrders deduplicates emails case-insensitively and preserves latest shipping address', () => {
  const profiles = extractKnownCustomersFromOrders([
    {
      customerEmail: 'Kelvin.B.Chik@accenture.cn',
      shippingAddress: {
        firstName: 'Kelvin',
        lastName: 'Test',
        country: 'hk',
        city: 'Hong Kong',
        streetName: '18 Salisbury Road',
        postalCode: '000000',
      },
    },
    {
      customerEmail: 'kelvin.b.chik@accenture.cn',
      shippingAddress: {
        firstName: 'Older',
        lastName: 'Duplicate',
        country: 'HK',
        city: 'Old City',
      },
    },
    {
      customerEmail: 'invalid-email',
    },
  ]);

  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].email, 'Kelvin.B.Chik@accenture.cn');
  assert.equal(profiles[0].firstName, 'Kelvin');
  assert.equal(profiles[0].lastName, 'Test');
  assert.equal(profiles[0].country, 'HK');
  assert.equal(profiles[0].city, 'Hong Kong');
  assert.match(profiles[0].label, /Kelvin Test \(Kelvin\.B\.Chik@accenture\.cn\) · HK/);
});

test('STORE_PRESETS includes rosewood-london GBP store and splits property vs regional WMS delivery orders', () => {
  assert.equal(CATALOG_PAGE_SIZE, 25);
  assert.equal(STORE_PRESETS['rosewood-london'].currency, 'GBP');
  assert.equal(STORE_PRESETS['rosewood-london'].localChannelKey, 'rw-hotel-london');

  const ops = buildSplitDeliveryOrdersForCreatedOrder({
    order: {
      id: id(1),
      version: 1,
      lineItems: [
        {id: id(2), quantity: 1, name: {en: 'London Cake'}, variant: {sku: 'PROP-LON-CAKE-001'}},
        {id: id(3), quantity: 1, name: {en: 'Signature Candle'}, variant: {sku: 'RW-GLB-CANDLE-001'}},
      ],
      customLineItems: [],
    },
    storeKey: 'rosewood-london',
    shippingCountry: 'GB',
    draftItems: [
      {
        quantity: 1,
        fulfilmentMethod: 'ClickAndCollect',
        row: {
          id: 'p1:PROP-LON-CAKE-001',
          productId: 'p1',
          productKey: 'rw-lon-cake',
          productName: 'London Cake',
          displayName: 'London Cake',
          sku: 'PROP-LON-CAKE-001',
          variantLabel: 'PROP-LON-CAKE-001',
          categoryIds: [],
          categoryLabels: [],
          productTypeKey: 'rw-perishable',
          productTypeLabel: 'Perishables',
          productOrigin: 'property',
          isPerishable: true,
          isDigital: false,
          productQuota: 10,
          eligibleMethods: ['ClickAndCollect'],
          unitCentAmount: 5500,
          currencyCode: 'GBP',
          priceStatus: 'sellable',
          regionalStockByChannel: {},
          localAvailableStock: 10,
          totalAvailableStock: 10,
        },
      },
      {
        quantity: 1,
        fulfilmentMethod: 'HomeDelivery',
        row: {
          id: 'p2:RW-GLB-CANDLE-001',
          productId: 'p2',
          productKey: 'rw-target-signature-candle',
          productName: 'Signature Candle',
          displayName: 'Signature Candle',
          sku: 'RW-GLB-CANDLE-001',
          variantLabel: '350 g',
          categoryIds: [],
          categoryLabels: [],
          productTypeKey: 'rw-general-merchandise',
          productTypeLabel: 'General Merchandise',
          productOrigin: 'global',
          isPerishable: false,
          isDigital: false,
          productQuota: null,
          eligibleMethods: ['HomeDelivery'],
          unitCentAmount: 7800,
          currencyCode: 'GBP',
          priceStatus: 'sellable',
          regionalStockByChannel: {'rw-warehouse-eu': 14},
          localAvailableStock: 0,
          totalAvailableStock: 14,
        },
      },
    ],
    actorDisplay: 'Global Admin (QA)',
    createdAt: '2026-12-29T09:00:00.000Z',
  });

  assert.equal(ops.deliveryOrders?.length, 2);
  assert.deepEqual(
    ops.deliveryOrders?.map(d => [d.code, d.fulfilmentActor, d.warehouseOrLocation]),
    [
      ['DO-101', 'property', 'rw-hotel-london'],
      ['DO-102', 'wms', 'rw-warehouse-eu'],
    ]
  );
});
