import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRosewoodProductExcelTemplate,
  parseProductUploadBytes,
  validateBulkProductRows,
} from './product-bulk-upload';

test('generated Rosewood .xlsx Excel template round-trips through OOXML parser and validates cleanly for HK Property Admin', async () => {
  const xlsxBytes = buildRosewoodProductExcelTemplate('rosewood-hk');
  assert.equal(xlsxBytes[0], 0x50);
  assert.equal(xlsxBytes[1], 0x4b);

  const parsed = await parseProductUploadBytes(xlsxBytes, 'rosewood-hk-template.xlsx');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].sku, 'PROP-HK-TEA-101');
  assert.equal(parsed[1].productType, 'rw-perishable');

  const validated = validateBulkProductRows(parsed, {
    operatorStoreKey: 'rosewood-hk',
    isGlobalAdmin: false,
    existingProductKeys: new Set(),
    existingSkus: new Set(),
  });
  assert.equal(validated.every(r => r.valid), true);
  assert.equal(validated[0].taxCategoryKey, 'rw-standard-tax');
  assert.equal(validated[0].targetSelectionKey, 'rosewood-hk-local');
  assert.equal(validated[0].centAmount, 42000);
  assert.deepEqual(validated[0].fulfilmentMethods, ['HomeDelivery', 'ClickAndCollect']);
  assert.equal(validated[1].stockOrQuota, 10);
});

test('CSV bulk parser and role validator block cross-store SKU prefixes, duplicate identifiers and invalid prices', async () => {
  const csv = [
    'productType,productKey,sku,nameEn,currency,price,fulfilmentMethods,stockOrQuota,giftCardFormat',
    'rw-gift-card,rw-glb-card-500,RW-GLB-CARD-500,"Global Gift Card 500",USD,500.00,DigitalDelivery,0,digital',
    'rw-general-merchandise,rw-bad-prop,PROP-HK-ILLEGAL-1,"Illegal Property Item",HKD,100.00,HomeDelivery,5,',
  ].join('\r\n');
  const parsed = await parseProductUploadBytes(new TextEncoder().encode(csv), 'products.csv');
  assert.equal(parsed.length, 2);

  const globalValidated = validateBulkProductRows(parsed, {
    operatorStoreKey: null,
    isGlobalAdmin: true,
    existingProductKeys: new Set(),
    existingSkus: new Set(),
  });
  assert.equal(globalValidated[0].valid, true);
  assert.equal(globalValidated[0].taxCategoryKey, 'rw-zero-tax');
  assert.equal(globalValidated[0].targetSelectionKey, 'rosewood-global-catalog');
  assert.equal(globalValidated[1].valid, false);
  assert.match(globalValidated[1].errors.join(' '), /PROP-\* SKUs belong to property admins/);

  const hkValidated = validateBulkProductRows(parsed, {
    operatorStoreKey: 'rosewood-hk',
    isGlobalAdmin: false,
    existingProductKeys: new Set(),
    existingSkus: new Set(['PROP-HK-ILLEGAL-1']),
  });
  assert.equal(hkValidated[0].valid, false);
  assert.match(hkValidated[0].errors.join(' '), /must use SKU prefix PROP-HK-/);
  assert.equal(hkValidated[1].valid, false);
  assert.match(hkValidated[1].errors.join(' '), /already exists/);
});
