import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INVENTORY_ADJUSTMENT_TYPE_ID, assertWmsWorkflowChannelPolicy, buildInventoryAdjustment, computeSimulatedWmsTarget, inventoryAdjustmentBlock,
  latestInventoryAdjustment, previewInventoryAdjustment, resolveAdjustedStockQuantity, resolveInventoryOperatorPolicy, resolveInventoryRowWritePolicy,
  type InventoryAdjustmentEntry,
} from './inventory-adjustment';

const at = new Date('2026-11-05T05:00:00.000Z');
const otherType = 'aaaa1111-bbbb-cccc-dddd-eeee22223333';
const entry = (custom?: InventoryAdjustmentEntry['custom']): InventoryAdjustmentEntry => ({
  version: 7, quantityOnStock: 10, ...(custom ? {custom} : {}),
});

test('inventory adjustment requires a supported reason and a note for other', () => {
  const row = entry();
  for (const reason of ['', ' ', 'unknown']) {
    assert.throws(() => previewInventoryAdjustment(row, '11', {reason}), /Select an adjustment reason/);
  }
  assert.throws(() => previewInventoryAdjustment(row, '11', {reason: 'other', note: ' '}), /An adjustment note is required/);
  const preview = previewInventoryAdjustment(row, '11', {reason: ' count ', note: ' Physical count check ', reference: ' COUNT-001 '});
  assert.equal(preview.reason, 'count');
  assert.equal(preview.note, 'Physical count check');
  assert.equal(preview.reference, 'COUNT-001');
  assert.equal(preview.before, 10);
  assert.equal(preview.after, 11);
  assert.equal(preview.delta, 1);
  assert.equal(preview.version, 7);
});

test('inventory adjustment rejects excessive lengths and control characters without silently trimming them away', () => {
  const row = entry();
  assert.throws(() => previewInventoryAdjustment(row, 11, {reason: 'count', note: 'x'.repeat(501)}), /500/);
  assert.throws(() => previewInventoryAdjustment(row, 11, {reason: 'count', reference: 'x'.repeat(121)}), /120/);
  for (const control of ['\n', '\t', '\u0000', '\u007f', '\u0085', '\u202e', '\u2066']) {
    assert.throws(() => previewInventoryAdjustment(row, 11, {reason: 'count', note: `${control}text`}), /control characters/);
    assert.throws(() => previewInventoryAdjustment(row, 11, {reason: 'count', reference: `REF${control}`}), /control characters/);
  }
  assert.doesNotThrow(() => previewInventoryAdjustment(row, 11, {reason: 'other', note: '中'.repeat(500), reference: 'R'.repeat(120)}));
});

test('a first adjustment writes quantity and its registered Custom Type in one versioned request', () => {
  assert.match(INVENTORY_ADJUSTMENT_TYPE_ID, /^[0-9a-f-]{36}$/i);
  const row = entry();
  const original = structuredClone(row);
  const preview = previewInventoryAdjustment(row, 11, {reason: 'count', note: 'Count verified', reference: 'COUNT-001'});
  assert.deepEqual(buildInventoryAdjustment(row, preview, at), {
    version: 7,
    actions: [
      {action: 'changeQuantity', quantity: 11},
      {action: 'setCustomType', type: {typeId: 'type', id: INVENTORY_ADJUSTMENT_TYPE_ID}, fields: {
        rwAdjustmentReason: 'count', rwAdjustmentAt: at.toISOString(), rwAdjustmentBefore: 10, rwAdjustmentAfter: 11,
        rwAdjustmentNote: 'Count verified', rwAdjustmentReference: 'COUNT-001',
      }},
    ],
  });
  assert.deepEqual(row, original);
});

test('same-type adjustments update only owned fields and clear omitted prior note/reference without replacing other data', () => {
  const row = entry({type: {id: INVENTORY_ADJUSTMENT_TYPE_ID}, fields: {
    businessTag: 'keep-me', rwAdjustmentReason: 'count', rwAdjustmentNote: 'Previous count', rwAdjustmentReference: 'OLD-001',
  }});
  const original = structuredClone(row);
  const preview = previewInventoryAdjustment(row, 9, {reason: 'damage'});
  const update = buildInventoryAdjustment(row, preview, at);
  assert.equal(update.version, 7);
  assert.deepEqual(update.actions[0], {action: 'changeQuantity', quantity: 9});
  assert.ok(update.actions.slice(1).every(action => action.action === 'setCustomField'));
  const customActions = update.actions.filter(action => action.action === 'setCustomField');
  assert.ok(!customActions.some(action => action.name === 'businessTag'));
  assert.deepEqual(customActions.filter(action => action.name === 'rwAdjustmentNote' || action.name === 'rwAdjustmentReference'), [
    {action: 'setCustomField', name: 'rwAdjustmentNote'},
    {action: 'setCustomField', name: 'rwAdjustmentReference'},
  ]);
  assert.deepEqual(row, original);
  const emptyFields = entry({type: {id: INVENTORY_ADJUSTMENT_TYPE_ID}, fields: {businessTag: 'keep-me'}});
  const updateWithoutRemovals = buildInventoryAdjustment(emptyFields, previewInventoryAdjustment(emptyFields, 9, {reason: 'damage'}), at);
  assert.ok(!updateWithoutRemovals.actions.some(action => action.action === 'setCustomField' && action.value === undefined));
});

test('another Custom Type is blocked both at preview and at confirmation and is never replaced', () => {
  const row = entry({type: {id: otherType}, fields: {businessTag: 'preserve'}});
  const original = structuredClone(row);
  assert.match(inventoryAdjustmentBlock(row)!, /another Custom Type/);
  assert.throws(() => previewInventoryAdjustment(row, 11, {reason: 'count'}), /another Custom Type/);
  const validPreview = previewInventoryAdjustment(entry(), 11, {reason: 'count'});
  assert.throws(() => buildInventoryAdjustment(row, validPreview, at), /another Custom Type/);
  assert.throws(() => previewInventoryAdjustment(entry({type: {}, fields: {}}), 11, {reason: 'count'}), /another Custom Type/);
  assert.deepEqual(row, original);
});

test('unchanged quantities, stale previews and invalid timestamps cannot create adjustment records', () => {
  const row = entry();
  assert.throws(() => previewInventoryAdjustment(row, '10', {reason: 'count'}), /unchanged/);
  const preview = previewInventoryAdjustment(row, 11, {reason: 'reconcile'});
  assert.throws(() => buildInventoryAdjustment({...row, version: 8}, preview, at), /Review the adjustment again/);
  assert.throws(() => buildInventoryAdjustment({...row, quantityOnStock: 9}, preview, at), /Review the adjustment again/);
  // After an uncertain request has already applied, re-reading 11 cannot repeat the same adjustment.
  assert.throws(() => previewInventoryAdjustment({...row, version: 8, quantityOnStock: 11}, 11, {reason: 'reconcile'}), /unchanged/);
  assert.throws(() => buildInventoryAdjustment(row, preview, new Date('invalid')), /timestamp is invalid/);
});

test('latest adjustment reads only this Custom Type and does not fabricate a ledger from unrelated fields', () => {
  const row = entry({type: {id: INVENTORY_ADJUSTMENT_TYPE_ID}, fields: {
    rwAdjustmentReason: 'return', rwAdjustmentAt: at.toISOString(), rwAdjustmentBefore: 9, rwAdjustmentAfter: 10,
    rwAdjustmentReference: 'RMA-1', unrelated: {private: 'not-displayed'},
  }});
  assert.deepEqual(latestInventoryAdjustment(row), {reason: 'Customer return', at: at.toISOString(), before: 9, after: 10, note: '', reference: 'RMA-1'});
  assert.equal(latestInventoryAdjustment(entry({type: {id: otherType}, fields: row.custom!.fields})), undefined);
  assert.equal(latestInventoryAdjustment(entry()), undefined);
});

test('operator policy derives HK Property Admin vs Global Admin per-channel write locks and simulated WMS deltas from MC context', () => {
  const hkPolicy = resolveInventoryOperatorPolicy({
    isProjectAdmin: false,
    dataFences: {
      store: {
        productSelections: {
          canManageProductSelections: {values: ['rosewood-hk']},
        },
      },
    },
  });
  assert.equal(hkPolicy.isGlobalAdmin, false);
  assert.deepEqual(hkPolicy.editableChannelKeys, ['rw-hotel-hk', 'rw-warehouse-hk']);
  assert.equal(hkPolicy.lockRegionalToWms, true);
  assert.equal(hkPolicy.roleLabel, 'HK Property Admin (rosewood-hk)');

  // HK Admin can adjust rw-hotel-hk, but cannot manually adjust Asia WMS or Munich hotel stock
  assert.equal(resolveInventoryRowWritePolicy({sku: 'PROP-HK-COCKTAIL-006', supplyChannel: {obj: {key: 'rw-hotel-hk'}}}, hkPolicy).canManualAdjust, true);
  assert.equal(resolveInventoryRowWritePolicy({sku: 'RW-GLB-CANDLE-001', supplyChannel: {obj: {key: 'rw-warehouse-asia'}}}, hkPolicy).canManualAdjust, false);
  assert.equal(resolveInventoryRowWritePolicy({sku: 'PROP-MUC-MERCH-001', supplyChannel: {obj: {key: 'rw-hotel-munich'}}}, hkPolicy).canManualAdjust, false);

  const globalPolicy = resolveInventoryOperatorPolicy({isProjectAdmin: true, dataFences: null});
  assert.equal(globalPolicy.isGlobalAdmin, true);
  assert.equal(globalPolicy.lockRegionalToWms, true);
  assert.equal(globalPolicy.roleLabel, 'Global Admin');

  // Step 7: Global Admin sees HK local cocktail stock as strictly read-only
  const globalOnHk = resolveInventoryRowWritePolicy({sku: 'PROP-HK-COCKTAIL-006', supplyChannel: {obj: {key: 'rw-hotel-hk'}}}, globalPolicy);
  assert.equal(globalOnHk.canManualAdjust, false);
  assert.match(globalOnHk.blockReason!, /Global Admin view only/);

  // Step 6: Deterministic simulated WMS targets match target topology deltas (8->12, 14->16, 20->24)
  assert.equal(computeSimulatedWmsTarget('rw-warehouse-asia', 8), 12);
  assert.equal(computeSimulatedWmsTarget('rw-warehouse-eu', 14), 16);
  assert.equal(computeSimulatedWmsTarget('rw-warehouse-us', 20), 24);

  // Dual-role view switcher: Project Admin can toggle between Global Admin and HK Property Admin
  assert.equal(globalPolicy.canSwitchRoleView, true);
  assert.equal(globalPolicy.activeRoleView, 'global');
  const switchedHk = resolveInventoryOperatorPolicy({isProjectAdmin: true, roleOverride: 'hk-property'});
  assert.equal(switchedHk.canSwitchRoleView, true);
  assert.equal(switchedHk.activeRoleView, 'hk-property');
  assert.equal(switchedHk.isGlobalAdmin, false);
  assert.equal(switchedHk.roleLabel, 'HK Property Admin (rosewood-hk)');
  assert.deepEqual(switchedHk.editableChannelKeys, ['rw-hotel-hk', 'rw-warehouse-hk']);

  // Non-admin hotel operator CANNOT escalate via roleOverride
  const nonAdminAttempt = resolveInventoryOperatorPolicy({
    isProjectAdmin: false,
    roleOverride: 'global',
    dataFences: {store: {orders: {canManageOrders: {values: ['rosewood-hk']}}}},
  });
  assert.equal(nonAdminAttempt.canSwitchRoleView, false);
  assert.equal(nonAdminAttempt.isGlobalAdmin, false);
  assert.equal(nonAdminAttempt.roleLabel, 'HK Property Admin (rosewood-hk)');

  // 010: Idempotent authoritative WMS feed & add/deduct stock adjustment modes
  assert.equal(computeSimulatedWmsTarget('rw-warehouse-asia', 8, 'RW-GLB-CANDLE-001'), 12);
  assert.equal(computeSimulatedWmsTarget('rw-warehouse-asia', 12, 'RW-GLB-CANDLE-001'), 12);
  assert.equal(resolveAdjustedStockQuantity(18, 'add', '5'), 23);
  assert.equal(resolveAdjustedStockQuantity(18, 'deduct', '4'), 14);
  assert.equal(resolveAdjustedStockQuantity(18, 'set', '10'), 10);
  assert.throws(() => resolveAdjustedStockQuantity(5, 'deduct', '6'), /cannot exceed current on-hand stock/);

  // Munich Property Admin role override & WMS workflow channel bypass prevention (Step 7)
  const switchedMunich = resolveInventoryOperatorPolicy({isProjectAdmin: true, roleOverride: 'munich-property'});
  assert.equal(switchedMunich.activeRoleView, 'munich-property');
  assert.deepEqual(switchedMunich.editableChannelKeys, ['rw-hotel-munich']);
  assert.doesNotThrow(() => assertWmsWorkflowChannelPolicy({sku: 'PROP-MUC-MERCH-001', supplyChannel: {obj: {key: 'rw-hotel-munich'}}}, switchedMunich));
  assert.throws(() => assertWmsWorkflowChannelPolicy({sku: 'PROP-HK-COCKTAIL-006', supplyChannel: {obj: {key: 'rw-hotel-hk'}}}, globalPolicy), /cannot be counted or transferred by Global Admin/);
  assert.throws(() => assertWmsWorkflowChannelPolicy({sku: 'RW-GLB-CANDLE-001', supplyChannel: {obj: {key: 'rw-warehouse-asia'}}}, hkPolicy), /cannot be counted or transferred by HK Property Admin/);
});
