import {inventoryChange, type InventoryResource} from './domain';

// Filled only with the Custom Type registered in the current demo project.
export const INVENTORY_ADJUSTMENT_TYPE_ID = '6ae08596-ad7d-4c3f-8c5b-09d81a627abd';
export const INVENTORY_ADJUSTMENT_REASONS = [
  {value: 'count', label: '盘点修正'},
  {value: 'reconcile', label: '库存对账'},
  {value: 'damage', label: '损耗 / 报损'},
  {value: 'return', label: '退货入库'},
  {value: 'other', label: '其他'},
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
  if (!/^\d+$/.test(str)) throw new Error('请输入非负整数数量。');
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('数量必须是安全非负整数。');
  if (mode === 'set') return parsed;
  if (parsed === 0) throw new Error(mode === 'add' ? '请输入大于 0 的入库增加数量。' : '请输入大于 0 的出库扣减数量。');
  const target = mode === 'add' ? before + parsed : before - parsed;
  if (!Number.isSafeInteger(target) || target < 0) {
    throw new Error(`扣减数量（${parsed}）不能超过当前在库量（${before}）。`);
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
    return {canManualAdjust: false, blockReason: '只读（非本角色可写库位）'};
  }
  if (options.isGlobalAdmin && isHotelLocalChannelKey(channelKey)) {
    return {canManualAdjust: false, blockReason: '只读（酒店自有库存，Global Admin 仅可查看）'};
  }
  if ((options.lockRegionalToWms || sku.startsWith('RW-GLB-')) && channelKey && REGIONAL_WMS_CHANNEL_KEYS.has(channelKey)) {
    return {canManualAdjust: false, blockReason: '区域仓由 WMS 同步维护'};
  }
  if ((sku.startsWith('PROP-') || sku.startsWith('rw-hk-')) && channelKey && REGIONAL_WMS_CHANNEL_KEYS.has(channelKey)) {
    return {canManualAdjust: false, blockReason: '酒店本地商品禁止写入区域仓'};
  }
  if (sku.startsWith('RW-GLB-') && isHotelLocalChannelKey(channelKey)) {
    return {canManualAdjust: false, blockReason: '全球商品禁止写入酒店自有仓'};
  }
  return {canManualAdjust: true};
}

export function assertWmsWorkflowChannelPolicy(
  row: {sku?: string; supplyChannel?: {id?: string; obj?: {key?: string}}},
  policy?: {isGlobalAdmin?: boolean; editableChannelKeys?: string[]; lockRegionalToWms?: boolean; roleLabel?: string},
  contextLabel = '当前库位',
): void {
  if (!policy) return;
  const check = resolveInventoryRowWritePolicy(row, policy);
  if (!check.canManualAdjust) {
    const channelKey = row.supplyChannel?.obj?.key || row.supplyChannel?.id || 'unscoped';
    throw new Error(`${contextLabel}（${channelKey}）不可由 ${policy.roleLabel || '当前角色'} 执行盘点或调拨：${check.blockReason || '只读权限'}`);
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
  if (!INVENTORY_ADJUSTMENT_TYPE_ID) return '库存调整原因尚未配置，暂不能保存更正。';
  if (entry.custom && entry.custom.type?.id !== INVENTORY_ADJUSTMENT_TYPE_ID) {
    return '此库存记录已使用其他 Custom Type。为保留现有业务字段，本面板不允许调整；请由管理员确认兼容方案。';
  }
  return undefined;
}

function text(value: unknown, label: string, maximum: number): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new Error(`${label}格式不正确。`);
  if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    throw new Error(`${label}不能包含控制字符或换行。`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maximum) throw new Error(`${label}最多 ${maximum} 个字符。`);
  return trimmed;
}

export function previewInventoryAdjustment(
  entry: InventoryAdjustmentEntry, quantity: string | number, input: InventoryAdjustmentInput,
): InventoryAdjustmentPreview {
  const block = inventoryAdjustmentBlock(entry);
  if (block) throw new Error(block);
  const reason = text(input.reason, '调整原因', 20);
  if (!INVENTORY_ADJUSTMENT_REASONS.some(option => option.value === reason)) throw new Error('请选择调整原因。');
  const note = text(input.note, '调整说明', 500);
  const reference = text(input.reference, '单据编号', 120);
  if (reason === 'other' && !note) throw new Error('选择“其他”原因时必须填写调整说明。');
  const change = inventoryChange(entry, quantity);
  if (change.delta === 0) throw new Error('库存数量没有变化，无需重复提交调整。');
  return {before: change.before, after: change.after, delta: change.delta, version: change.version,
    reason: reason as InventoryAdjustmentReason, note, reference};
}

export function buildInventoryAdjustment(
  entry: InventoryAdjustmentEntry, preview: InventoryAdjustmentPreview, at = new Date(),
): {version: number; actions: AdjustmentAction[]} {
  const checked = previewInventoryAdjustment(entry, preview.after, preview);
  if (checked.version !== preview.version || checked.before !== preview.before || checked.delta !== preview.delta) {
    throw new Error('库存记录已变化，请重新预览本次调整。');
  }
  if (!Number.isFinite(at.getTime())) throw new Error('调整时间无效，请重新预览。');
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
