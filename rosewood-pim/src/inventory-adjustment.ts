import {inventoryChange, type InventoryResource} from './domain';

// Filled only with the Custom Type registered in the current demo project.
export const INVENTORY_ADJUSTMENT_TYPE_ID = '6ae08596-ad7d-4c3f-8c5b-09d81a627abd';
export const INVENTORY_ADJUSTMENT_REASONS = [
  {value: 'count', label: 'Physical count correction'},
  {value: 'reconcile', label: 'Stock reconciliation'},
  {value: 'damage', label: 'Damage / write-off'},
  {value: 'return', label: 'Customer return'},
  {value: 'other', label: 'Other'},
] as const;

const REGIONAL_WMS_CHANNEL_KEYS = new Set(['rw-warehouse-asia', 'rw-warehouse-eu', 'rw-warehouse-us']);
const isHotelLocalChannelKey = (channelKey: string | undefined) =>
  Boolean(channelKey && (channelKey.startsWith('rw-hotel-') || channelKey === 'rw-warehouse-hk'));

const HOTEL_STORE_LOCAL_CHANNELS: Record<string, string[]> = {
  'rosewood-hk': ['rw-hotel-hk', 'rw-warehouse-hk'],
  'rosewood-london': ['rw-hotel-london'],
  'rosewood-munich': ['rw-hotel-munich'],
};

const SIMULATED_WMS_DELTAS: Record<string, number> = {
  'rw-warehouse-asia': 4,
  'rw-warehouse-eu': 2,
  'rw-warehouse-us': 4,
};

export const AUTHORITATIVE_SIMULATED_WMS_FEED: Record<string, Record<string, number>> = {
  'RW-GLB-CANDLE-001': {'rw-warehouse-asia': 12, 'rw-warehouse-eu': 16, 'rw-warehouse-us': 24},
  'RW-GLB-BEACHBAT-002': {'rw-warehouse-asia': 12, 'rw-warehouse-eu': 8, 'rw-warehouse-us': 14},
  'RW-GLB-TANK-003': {'rw-warehouse-asia': 0, 'rw-warehouse-eu': 11, 'rw-warehouse-us': 15},
  'RW-GLB-PGIFT-005': {'rw-warehouse-asia': 25, 'rw-warehouse-eu': 25, 'rw-warehouse-us': 40},
};

export const DEMO_BASELINE_REGIONAL_FEED: Record<string, Record<string, number>> = {
  'RW-GLB-CANDLE-001': {'rw-warehouse-asia': 8, 'rw-warehouse-eu': 14, 'rw-warehouse-us': 20},
};

export type StockAdjustmentMode = 'set' | 'add' | 'deduct';

export function resolveAdjustedStockQuantity(before: number, mode: StockAdjustmentMode, rawInput: string | number): number {
  const str = String(rawInput ?? '').trim();
  if (!/^\d+$/.test(str)) throw new Error('Enter a non-negative whole number quantity.');
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Quantity must be a non-negative safe integer.');
  if (mode === 'set') return parsed;
  if (parsed === 0) throw new Error(mode === 'add' ? 'Enter an inbound addition quantity greater than 0.' : 'Enter an outbound deduction quantity greater than 0.');
  const target = mode === 'add' ? before + parsed : before - parsed;
  if (!Number.isSafeInteger(target) || target < 0) {
    throw new Error(`Deduction quantity (${parsed}) cannot exceed current on-hand stock (${before}).`);
  }
  return target;
}

export function computeSimulatedWmsTarget(channelKey: string | undefined, currentOnStock: number, sku?: string): number {
  if (sku && channelKey && AUTHORITATIVE_SIMULATED_WMS_FEED[sku] && Object.prototype.hasOwnProperty.call(AUTHORITATIVE_SIMULATED_WMS_FEED[sku], channelKey)) {
    return AUTHORITATIVE_SIMULATED_WMS_FEED[sku][channelKey];
  }
  const delta = channelKey ? (SIMULATED_WMS_DELTAS[channelKey] ?? 2) : 2;
  return currentOnStock + delta;
}

export type OperatorRoleView = 'global' | 'hk-property' | 'munich-property';

export const OPERATOR_ROLE_VIEW_STORAGE_KEY = 'rw.mc.operatorRoleView.v1';

export function readStoredOperatorRoleView(): OperatorRoleView | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(OPERATOR_ROLE_VIEW_STORAGE_KEY);
    return raw === 'hk-property' || raw === 'munich-property' || raw === 'global' ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredOperatorRoleView(role: OperatorRoleView | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (role) window.sessionStorage.setItem(OPERATOR_ROLE_VIEW_STORAGE_KEY, role);
    else window.sessionStorage.removeItem(OPERATOR_ROLE_VIEW_STORAGE_KEY);
  } catch {
    // Ignore restricted iframe storage environments; React state still applies in-session.
  }
}

export type InventoryOperatorPolicy = {
  isGlobalAdmin?: boolean;
  editableChannelKeys?: string[];
  lockRegionalToWms?: boolean;
  roleLabel?: string;
  activeRoleView?: OperatorRoleView;
  canSwitchRoleView?: boolean;
};

export function resolveInventoryOperatorPolicy(context: {
  isProjectAdmin?: boolean;
  dataFences?: Record<string, unknown> | null;
  roleOverride?: OperatorRoleView | null;
} = {}): InventoryOperatorPolicy {
  if (context.isProjectAdmin) {
    if (context.roleOverride === 'hk-property') {
      return {
        isGlobalAdmin: false,
        editableChannelKeys: [...HOTEL_STORE_LOCAL_CHANNELS['rosewood-hk']],
        lockRegionalToWms: true,
        roleLabel: 'HK Property Admin (rosewood-hk)',
        activeRoleView: 'hk-property',
        canSwitchRoleView: true,
      };
    }
    if (context.roleOverride === 'munich-property') {
      return {
        isGlobalAdmin: false,
        editableChannelKeys: [...HOTEL_STORE_LOCAL_CHANNELS['rosewood-munich']],
        lockRegionalToWms: true,
        roleLabel: 'Munich Property Admin (rosewood-munich)',
        activeRoleView: 'munich-property',
        canSwitchRoleView: true,
      };
    }
    return {
      isGlobalAdmin: true,
      lockRegionalToWms: true,
      roleLabel: 'Global Admin',
      activeRoleView: 'global',
      canSwitchRoleView: true,
    };
  }
  const storeFences = (context.dataFences as {store?: Record<string, Record<string, {values?: unknown[]} | null> | null>} | null | undefined)?.store;
  const fencedStores = new Set<string>();
  if (storeFences && typeof storeFences === 'object') {
    for (const group of Object.values(storeFences)) {
      if (!group || typeof group !== 'object') continue;
      for (const perm of Object.values(group)) {
        if (!Array.isArray(perm?.values)) continue;
        for (const raw of perm.values) {
          if (typeof raw === 'string' && raw.trim()) fencedStores.add(raw.trim());
        }
      }
    }
  }
  const hasGlobalFence = fencedStores.has('rosewood-us') || fencedStores.has('rosewood-global');
  const hotelStoreKeys = [...fencedStores].filter(key => Object.prototype.hasOwnProperty.call(HOTEL_STORE_LOCAL_CHANNELS, key));
  if (hotelStoreKeys.length > 0 && !hasGlobalFence) {
    const editableChannelKeys = [...new Set(hotelStoreKeys.flatMap(key => HOTEL_STORE_LOCAL_CHANNELS[key]))];
    const roleLabel = hotelStoreKeys.length === 1 && hotelStoreKeys[0] === 'rosewood-hk'
      ? 'HK Property Admin (rosewood-hk)'
      : hotelStoreKeys.length === 1 && hotelStoreKeys[0] === 'rosewood-munich'
        ? 'Munich Property Admin (rosewood-munich)'
        : `Property Admin (${hotelStoreKeys.join(', ')})`;
    const activeRoleView: OperatorRoleView = hotelStoreKeys.length === 1 && hotelStoreKeys[0] === 'rosewood-munich' ? 'munich-property' : 'hk-property';
    return {isGlobalAdmin: false, editableChannelKeys, lockRegionalToWms: true, roleLabel, activeRoleView, canSwitchRoleView: false};
  }
  if (hasGlobalFence) {
    return {isGlobalAdmin: true, lockRegionalToWms: true, roleLabel: 'Global Admin', activeRoleView: 'global', canSwitchRoleView: false};
  }
  return {};
}

export function resolveInventoryRowWritePolicy(
  row: {sku?: string; supplyChannel?: {id?: string; obj?: {key?: string}}},
  options: {isGlobalAdmin?: boolean; editableChannelKeys?: string[]; lockRegionalToWms?: boolean} = {},
): {canManualAdjust: boolean; blockReason?: string} {
  const channelKey = row.supplyChannel?.obj?.key;
  const sku = String(row.sku || '');
  if (options.editableChannelKeys && (!channelKey || !options.editableChannelKeys.includes(channelKey))) {
    return {canManualAdjust: false, blockReason: 'Read-only (Outside assigned property channels)'};
  }
  if (options.isGlobalAdmin && isHotelLocalChannelKey(channelKey)) {
    return {canManualAdjust: false, blockReason: 'Read-only (Hotel local stock — Global Admin view only)'};
  }
  if ((options.lockRegionalToWms || sku.startsWith('RW-GLB-')) && channelKey && REGIONAL_WMS_CHANNEL_KEYS.has(channelKey)) {
    return {canManualAdjust: false, blockReason: 'Managed via WMS Regional Sync'};
  }
  if ((sku.startsWith('PROP-') || sku.startsWith('rw-hk-')) && channelKey && REGIONAL_WMS_CHANNEL_KEYS.has(channelKey)) {
    return {canManualAdjust: false, blockReason: 'Property-exclusive SKU cannot write to regional warehouses'};
  }
  if (sku.startsWith('RW-GLB-') && isHotelLocalChannelKey(channelKey)) {
    return {canManualAdjust: false, blockReason: 'Global SKU cannot write to hotel local storerooms'};
  }
  return {canManualAdjust: true};
}

export function assertWmsWorkflowChannelPolicy(
  row: {sku?: string; supplyChannel?: {id?: string; obj?: {key?: string}}},
  policy?: {isGlobalAdmin?: boolean; editableChannelKeys?: string[]; lockRegionalToWms?: boolean; roleLabel?: string},
  contextLabel = 'Target channel',
): void {
  if (!policy) return;
  const check = resolveInventoryRowWritePolicy(row, policy);
  if (!check.canManualAdjust) {
    const channelKey = row.supplyChannel?.obj?.key || row.supplyChannel?.id || 'unscoped';
    throw new Error(`${contextLabel} (${channelKey}) cannot be counted or transferred by ${policy.roleLabel || 'current role'}: ${check.blockReason || 'Read-only access'}`);
  }
}
export type InventoryAdjustmentReason = typeof INVENTORY_ADJUSTMENT_REASONS[number]['value'];
export type InventoryAdjustmentInput = {reason: string; note?: string; reference?: string};
export type InventoryAdjustmentEntry = InventoryResource & {
  custom?: {type?: {id?: string}; fields?: Record<string, unknown>};
};
type FieldValue = string | number;
type AdjustmentAction =
  | {action: 'changeQuantity'; quantity: number}
  | {action: 'setCustomType'; type: {typeId: 'type'; id: string}; fields: Record<string, FieldValue>}
  | {action: 'setCustomField'; name: string; value?: FieldValue};
export type InventoryAdjustmentPreview = {
  before: number; after: number; delta: number; version: number;
  reason: InventoryAdjustmentReason; note: string; reference: string;
};

export function inventoryAdjustmentBlock(entry: InventoryAdjustmentEntry): string | undefined {
  if (!INVENTORY_ADJUSTMENT_TYPE_ID) return 'Inventory adjustment Custom Type is not configured; changes cannot be saved.';
  if (entry.custom && entry.custom.type?.id !== INVENTORY_ADJUSTMENT_TYPE_ID) {
    return 'This inventory entry uses another Custom Type. To preserve existing business fields, manual adjustment is disabled in this panel.';
  }
  return undefined;
}

function text(value: unknown, label: string, maximum: number): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new Error(`${label} format is invalid.`);
  if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new Error(`${label} must not contain control characters or line breaks.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maximum) throw new Error(`${label} must not exceed ${maximum} characters.`);
  return trimmed;
}

export function previewInventoryAdjustment(
  entry: InventoryAdjustmentEntry, quantity: string | number, input: InventoryAdjustmentInput,
): InventoryAdjustmentPreview {
  const block = inventoryAdjustmentBlock(entry);
  if (block) throw new Error(block);
  const reason = text(input.reason, 'Adjustment reason', 20);
  if (!INVENTORY_ADJUSTMENT_REASONS.some(option => option.value === reason)) throw new Error('Select an adjustment reason.');
  const note = text(input.note, 'Adjustment note', 500);
  const reference = text(input.reference, 'Reference number', 120);
  if (reason === 'other' && !note) throw new Error('An adjustment note is required when reason is "Other".');
  const change = inventoryChange(entry, quantity);
  if (change.delta === 0) throw new Error('Stock quantity is unchanged; no duplicate adjustment was submitted.');
  return {before: change.before, after: change.after, delta: change.delta, version: change.version,
    reason: reason as InventoryAdjustmentReason, note, reference};
}

export function buildInventoryAdjustment(
  entry: InventoryAdjustmentEntry, preview: InventoryAdjustmentPreview, at = new Date(),
): {version: number; actions: AdjustmentAction[]} {
  const checked = previewInventoryAdjustment(entry, preview.after, preview);
  if (checked.version !== preview.version || checked.before !== preview.before || checked.delta !== preview.delta) {
    throw new Error('Inventory entry changed after preview. Review the adjustment again.');
  }
  if (!Number.isFinite(at.getTime())) throw new Error('Adjustment timestamp is invalid. Review the adjustment again.');
  const fields: Record<string, FieldValue> = {
    rwAdjustmentReason: checked.reason,
    rwAdjustmentAt: at.toISOString(),
    rwAdjustmentBefore: checked.before,
    rwAdjustmentAfter: checked.after,
  };
  if (checked.note) fields.rwAdjustmentNote = checked.note;
  if (checked.reference) fields.rwAdjustmentReference = checked.reference;
  const actions: AdjustmentAction[] = [{action: 'changeQuantity', quantity: checked.after}];
  if (!entry.custom) {
    actions.push({action: 'setCustomType', type: {typeId: 'type', id: INVENTORY_ADJUSTMENT_TYPE_ID}, fields});
  } else {
    for (const [name, value] of Object.entries(fields)) actions.push({action: 'setCustomField', name, value});
    for (const name of ['rwAdjustmentNote', 'rwAdjustmentReference']) {
      if (!(name in fields) && Object.prototype.hasOwnProperty.call(entry.custom.fields || {}, name)) {
        actions.push({action: 'setCustomField', name});
      }
    }
  }
  return {version: checked.version, actions};
}

export function inventoryAdjustmentReasonLabel(reason: string): string {
  return INVENTORY_ADJUSTMENT_REASONS.find(option => option.value === reason)?.label || reason;
}

export function latestInventoryAdjustment(entry: InventoryAdjustmentEntry): {
  reason: string; note: string; reference: string; at: string; before?: number; after?: number;
} | undefined {
  if (entry.custom?.type?.id !== INVENTORY_ADJUSTMENT_TYPE_ID) return undefined;
  const fields = entry.custom.fields || {};
  if (typeof fields.rwAdjustmentReason !== 'string' || typeof fields.rwAdjustmentAt !== 'string') return undefined;
  return {
    reason: inventoryAdjustmentReasonLabel(fields.rwAdjustmentReason),
    note: typeof fields.rwAdjustmentNote === 'string' ? fields.rwAdjustmentNote : '',
    reference: typeof fields.rwAdjustmentReference === 'string' ? fields.rwAdjustmentReference : '',
    at: fields.rwAdjustmentAt,
    before: typeof fields.rwAdjustmentBefore === 'number' ? fields.rwAdjustmentBefore : undefined,
    after: typeof fields.rwAdjustmentAfter === 'number' ? fields.rwAdjustmentAfter : undefined,
  };
}
