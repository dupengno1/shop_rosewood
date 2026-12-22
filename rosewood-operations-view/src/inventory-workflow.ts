import {buildInventoryAdjustment, previewInventoryAdjustment, INVENTORY_ADJUSTMENT_TYPE_ID, type InventoryAdjustmentEntry} from './inventory-adjustment';
import {readOperation, updateOperation, validateOperationKey, operationStatus, type OperationApi, type OperationDocument} from './operation-store';

export type WorkflowInventory = InventoryAdjustmentEntry & {id: string; sku?: string; availableQuantity?: number};
export type InventoryQuantityAction = {action: 'changeQuantity' | 'addQuantity' | 'removeQuantity'; quantity: number};
export type ConfirmedInventoryStep = {
  stepId: string; inventoryId: string; expectedVersion: number; before: number; after: number; delta: number;
  action: InventoryQuantityAction; status: 'confirmed'; resultVersion: number; observedQuantity: number; confirmedAt: string;
};
export type PendingInventoryStep<T extends object> = {
  stepId: string; inventoryId: string; expectedVersion: number; before: number; after: number; delta: number;
  action: InventoryQuantityAction; reason: string; note: string; reference: string; preparedAt: string;
  nextValue: T; status: 'pending' | 'needs-review'; message?: string;
};
export type InventoryWorkflowValue<T extends object = Record<string, unknown>> = T & {
  pending?: PendingInventoryStep<T>; inventorySteps?: ConfirmedInventoryStep[];
};
export type InventoryStepInput<T extends object> = {
  stepId: string; inventory: WorkflowInventory; action: InventoryQuantityAction;
  reason: string; note?: string; reference?: string; nextValue: T;
};
export type InventoryWorkflowResult<T extends object> = {
  document: OperationDocument<InventoryWorkflowValue<T>>;
  state: 'complete' | 'retry-allowed' | 'needs-review'; message?: string;
};
const docReference = (document: Pick<OperationDocument, 'container' | 'key'>) => `${document.container}/${document.key}`;
function asWorkflow<T extends object>(document: OperationDocument<T>): OperationDocument<InventoryWorkflowValue<T>> {
  return document as OperationDocument<InventoryWorkflowValue<T>>;
}
function businessValue<T extends object>(value: T): T {
  const result = JSON.parse(JSON.stringify(value));
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid inventory workflow document content.');
  delete result.pending; delete result.inventorySteps; return result;
}
function checkDocument(document: Pick<OperationDocument, 'container' | 'key'>): void {
  if (!['rw-mc-wms-operations', 'rw-mc-oms-operations'].includes(document.container)) throw new Error('This document container cannot execute inventory steps.');
  validateOperationKey(document.key);
}
type Receipt = {stepId: string; document: string};
function receipt(entry: WorkflowInventory): Receipt | undefined {
  const fields = entry.custom?.fields || {};
  if (fields.rwWorkflowReceipt === undefined && fields.rwWorkflowDocument === undefined) return undefined;
  if (entry.custom?.type?.id !== INVENTORY_ADJUSTMENT_TYPE_ID || typeof fields.rwWorkflowReceipt !== 'string' || typeof fields.rwWorkflowDocument !== 'string') throw new Error('Unrecognized inventory workflow receipt format; manual review required.');
  validateOperationKey(fields.rwWorkflowReceipt);
  return {stepId: fields.rwWorkflowReceipt, document: fields.rwWorkflowDocument};
}
function receiptReference(value: string): {container: string; key: string} {
  const parts = value.split('/');
  if (parts.length !== 2 || !['rw-mc-wms-operations', 'rw-mc-oms-operations'].includes(parts[0])) throw new Error('Invalid inventory workflow receipt reference.');
  validateOperationKey(parts[1]); return {container: parts[0], key: parts[1]};
}
function confirmedSteps<T extends object>(document: OperationDocument<InventoryWorkflowValue<T>>): ConfirmedInventoryStep[] {
  const rows = document.value.inventorySteps;
  if (rows !== undefined && !Array.isArray(rows)) throw new Error('Invalid inventory step history format.');
  return rows || [];
}
function hasConfirmedReceipt<T extends object>(document: OperationDocument<InventoryWorkflowValue<T>>, entry: WorkflowInventory, previous: Receipt): boolean {
  if (previous.document !== docReference(document)) return false;
  const proof = confirmedSteps(document).find(step => step.stepId === previous.stepId && step.inventoryId === entry.id && step.status === 'confirmed');
  return Boolean(proof && Number.isSafeInteger(proof.resultVersion) && proof.resultVersion > proof.expectedVersion && entry.version! >= proof.resultVersion);
}
export async function inspectInventoryReceipt(api: OperationApi, entry: WorkflowInventory): Promise<{blocked: boolean; message?: string}> {
  try {
    const previous = receipt(entry);
    if (!previous) return {blocked: false};
    const ref = receiptReference(previous.document);
    const document = await readOperation<InventoryWorkflowValue>(api, ref.container, ref.key);
    if (!document) return {blocked: true, message: 'Referenced inventory workflow document does not exist; manual review required.'};
    if (document.value.pending?.inventoryId === entry.id) return {blocked: true, message: 'This inventory entry has an unconfirmed workflow step. Resume the original document first.'};
    if (!hasConfirmedReceipt(document, entry, previous)) return {blocked: true, message: 'Original document has no verified confirmation record; receipt overwrite is blocked.'};
    return {blocked: false};
  } catch { return {blocked: true, message: 'Unable to verify inventory workflow receipt. Reload the original document before adjusting stock.'}; }
}
function checkInventory(entry: WorkflowInventory, id: string): void {
  validateOperationKey(id);
  if (!entry || entry.id !== id || !Number.isSafeInteger(entry.version) || entry.version! < 1 || !Number.isSafeInteger(entry.quantityOnStock)) throw new Error('Inventory response does not match target record or lacks a valid version.');
}
function calculate(entry: WorkflowInventory, action: InventoryQuantityAction): number {
  if (!['changeQuantity', 'addQuantity', 'removeQuantity'].includes(action.action) || !Number.isSafeInteger(action.quantity) || action.quantity < 0 || (action.action !== 'changeQuantity' && action.quantity === 0)) throw new Error('Invalid inventory step quantity.');
  const after = action.action === 'changeQuantity' ? action.quantity : entry.quantityOnStock + (action.action === 'addQuantity' ? action.quantity : -action.quantity);
  if (!Number.isSafeInteger(after) || after < 0 || after === entry.quantityOnStock) throw new Error('Inventory step must produce a valid non-zero, non-negative stock change.');
  return after;
}
function availableForRemoval(entry: WorkflowInventory, action: InventoryQuantityAction): boolean {
  return action.action !== 'removeQuantity' || (Number.isSafeInteger(entry.availableQuantity) && entry.availableQuantity! >= action.quantity && entry.quantityOnStock >= action.quantity);
}
function checkPending<T extends object>(pending: PendingInventoryStep<T>): void {
  validateOperationKey(pending.stepId); validateOperationKey(pending.inventoryId);
  if (!Number.isSafeInteger(pending.expectedVersion) || pending.expectedVersion < 1 || !Number.isSafeInteger(pending.before) ||
    !Number.isSafeInteger(pending.after) || pending.after < 0 || pending.delta !== pending.after - pending.before || !Number.isSafeInteger(pending.delta) || !Number.isFinite(Date.parse(pending.preparedAt))) throw new Error('Invalid pending inventory step intent; manual review required.');
  if (calculate({id: pending.inventoryId, version: pending.expectedVersion, quantityOnStock: pending.before}, pending.action) !== pending.after) throw new Error('Inventory step does not match original intent.');
}
function inventoryPayload<T extends object>(document: OperationDocument<InventoryWorkflowValue<T>>, inventory: WorkflowInventory) {
  const pending = document.value.pending!; checkPending(pending);
  const preview = previewInventoryAdjustment(inventory, pending.after, pending);
  const update = buildInventoryAdjustment(inventory, preview, new Date(pending.preparedAt));
  // Explicit recovery reuses the persisted timestamp, quantity action and receipt.
  const actions: unknown[] = [{...pending.action}];
  for (const action of update.actions.slice(1)) actions.push(action.action === 'setCustomType' ? {...action, fields: {...action.fields,
    rwWorkflowReceipt: pending.stepId, rwWorkflowDocument: docReference(document)}} : action);
  if (inventory.custom) actions.push(
    {action: 'setCustomField', name: 'rwWorkflowReceipt', value: pending.stepId},
    {action: 'setCustomField', name: 'rwWorkflowDocument', value: docReference(document)},
  );
  return {version: pending.expectedVersion, actions};
}
async function finish<T extends object>(api: OperationApi, document: OperationDocument<InventoryWorkflowValue<T>>, inventory: WorkflowInventory): Promise<InventoryWorkflowResult<T>> {
  const pending = document.value.pending!;
  const proof = receipt(inventory);
  if (proof?.stepId !== pending.stepId || proof.document !== docReference(document) || inventory.version! <= pending.expectedVersion) throw new Error('Missing atomic inventory receipt for this step; confirmation blocked.');
  const result: ConfirmedInventoryStep = {stepId: pending.stepId, inventoryId: pending.inventoryId, expectedVersion: pending.expectedVersion,
    before: pending.before, after: pending.after, delta: pending.delta, action: pending.action, status: 'confirmed',
    resultVersion: inventory.version!, observedQuantity: inventory.quantityOnStock, confirmedAt: new Date().toISOString()};
  const value: InventoryWorkflowValue<T> = {...businessValue(pending.nextValue), inventorySteps: [...confirmedSteps(document), result]};
  try { return {document: await updateOperation(api, document, value), state: 'complete'}; }
  catch {
    // Resolve a lost CustomObject response by reading, never by replaying the write.
    try {
      const fresh = await readOperation<InventoryWorkflowValue<T>>(api, document.container, document.key);
      if (fresh && !fresh.value.pending && confirmedSteps(fresh).some(step => step.stepId === pending.stepId && step.inventoryId === pending.inventoryId && step.status === 'confirmed')) return {document: fresh, state: 'complete'};
    } catch { /* retain the durable pending intent */ }
    return {document, state: 'needs-review', message: 'Inventory receipt confirmed, but document update was unconfirmed. Reopen and reconcile; do not re-apply stock.'};
  }
}
async function reviewRequired<T extends object>(api: OperationApi, document: OperationDocument<InventoryWorkflowValue<T>>, message: string): Promise<InventoryWorkflowResult<T>> {
  const pending = document.value.pending!;
  if (pending.status === 'needs-review' && pending.message === message) return {document, state: 'needs-review', message};
  try { document = await updateOperation(api, document, {...document.value, pending: {...pending, status: 'needs-review', message}}); }
  catch { /* competing changes must be reloaded, never overwritten */ }
  return {document, state: 'needs-review', message};
}
async function reconcile<T extends object>(api: OperationApi, document: OperationDocument<InventoryWorkflowValue<T>>, inventory?: WorkflowInventory): Promise<InventoryWorkflowResult<T>> {
  const pending = document.value.pending;
  if (!pending) return {document, state: 'complete'};
  checkPending(pending);
  try {
    inventory ??= await api<WorkflowInventory>(`inventory/${pending.inventoryId}`); checkInventory(inventory, pending.inventoryId);
    const proof = receipt(inventory);
    if (proof?.stepId === pending.stepId && proof.document === docReference(document)) return await finish(api, document, inventory);
    if (inventory.version === pending.expectedVersion && inventory.quantityOnStock === pending.before) {
      const previous = await inspectInventoryReceipt(api, inventory);
      // A previous confirmed receipt on this document is allowed while its next intent is pending.
      if (previous.blocked && (!proof || !hasConfirmedReceipt(document, inventory, proof))) return reviewRequired(api, document, previous.message!);
      if (pending.status === 'needs-review') return {document, state: 'needs-review', message: pending.message || 'This step requires manual review and cannot be directly retried.'};
      return {document, state: 'retry-allowed', message: 'No receipt found for this step and inventory version/quantity still match original intent; operator may explicitly resend the original step.'};
    }
    return reviewRequired(api, document, 'Inventory version or quantity changed without a step receipt. Retrying against a newer version is blocked; manual review required.');
  } catch { return {document, state: 'needs-review', message: 'Unable to read and verify inventory outcome. Original pending step retained; reload before deciding (no automatic retry).'}; }
}
async function applyPending<T extends object>(api: OperationApi, document: OperationDocument<InventoryWorkflowValue<T>>, inventory: WorkflowInventory): Promise<InventoryWorkflowResult<T>> {
  const pending = document.value.pending!;
  if (inventory.version !== pending.expectedVersion || inventory.quantityOnStock !== pending.before) return reconcile(api, document, inventory);
  if (!availableForRemoval(inventory, pending.action)) return reviewRequired(api, document, 'Available stock is insufficient or unknown for source deduction. Original pending step retained for manual review.');
  try {
    const updated = await api<WorkflowInventory>(`inventory/${pending.inventoryId}`, inventoryPayload(document, inventory));
    checkInventory(updated, pending.inventoryId); return await reconcile(api, document, updated);
  } catch (error) {
    const status = operationStatus(error);
    if (status && status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429) return reviewRequired(api, document, 'Inventory write was rejected. Original intent retained; verify permissions, fields, and preconditions.');
    return reconcile(api, document);
  }
}
export async function executeInventoryStep<T extends object>(api: OperationApi, original: OperationDocument<T>, input: InventoryStepInput<T>): Promise<InventoryWorkflowResult<T>> {
  checkDocument(original); validateOperationKey(input.stepId); checkInventory(input.inventory, input.inventory.id);
  let document = asWorkflow(original);
  const previous = confirmedSteps(document).find(step => step.stepId === input.stepId);
  if (previous) {
    if (previous.inventoryId !== input.inventory.id || previous.action.action !== input.action.action || previous.action.quantity !== input.action.quantity) throw new Error('Step ID is already used by another inventory action.');
    return {document, state: 'complete'};
  }
  if (document.value.pending) {
    if (document.value.pending.stepId !== input.stepId) throw new Error('This document still has an unconfirmed inventory step; resume it first.');
    return resumeInventoryStep(api, document);
  }
  const inventory = await api<WorkflowInventory>(`inventory/${input.inventory.id}`); checkInventory(inventory, input.inventory.id);
  if (inventory.version !== input.inventory.version || inventory.quantityOnStock !== input.inventory.quantityOnStock) throw new Error('Inventory changed since preview. Reload and review again; no automatic version rebase.');
  const guard = await inspectInventoryReceipt(api, inventory); if (guard.blocked) throw new Error(guard.message);
  const after = calculate(inventory, input.action);
  if (!availableForRemoval(inventory, input.action)) throw new Error('Available stock is insufficient or unknown; recheck source warehouse.');
  const preview = previewInventoryAdjustment(inventory, after, input);
  const pending: PendingInventoryStep<T> = {stepId: input.stepId, inventoryId: inventory.id, expectedVersion: preview.version,
    before: preview.before, after, delta: preview.delta, action: {...input.action}, reason: preview.reason, note: preview.note,
    reference: preview.reference, nextValue: businessValue(input.nextValue), preparedAt: new Date().toISOString(), status: 'pending'};
  document = await updateOperation(api, document, {...document.value, pending});
  return applyPending(api, document, inventory);
}
export async function resumeInventoryStep<T extends object>(api: OperationApi, original: OperationDocument<T>, options: {retryIfUnchanged?: boolean; expectedStepId?: string; expectedDocumentVersion?: number} = {}): Promise<InventoryWorkflowResult<T>> {
  checkDocument(original);
  if (options.retryIfUnchanged) {
    validateOperationKey(options.expectedStepId!);
    if (!Number.isSafeInteger(options.expectedDocumentVersion) || options.expectedDocumentVersion! < 1) throw new Error('Retry must bind to the exact displayed and confirmed document version; review again.');
  }
  const document = await readOperation<InventoryWorkflowValue<T>>(api, original.container, original.key);
  if (!document) throw new Error('Original operation document does not exist; step cannot be resumed.');
  if (options.retryIfUnchanged && (document.version !== options.expectedDocumentVersion || document.value.pending?.stepId !== options.expectedStepId)) {
    throw new Error('Operation document or pending step changed; reload and review again.');
  }
  const result = await reconcile(api, document);
  if (result.state !== 'retry-allowed' || !options.retryIfUnchanged) return result;
  const pending = result.document.value.pending!;
  const inventory = await api<WorkflowInventory>(`inventory/${pending.inventoryId}`); checkInventory(inventory, pending.inventoryId);
  return applyPending(api, result.document, inventory);
}
