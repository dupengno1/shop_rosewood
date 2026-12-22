import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useHistory, useLocation} from 'react-router-dom';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import DataTable from '@commercetools-uikit/data-table';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi, type Inventory} from './api';
import {errorMessage} from './domain';
import {warehouseName} from './fulfilment-warehouse';
import {CodeBadge, Notice, Section, StatusPill} from './shared';
import {readInventoryRows} from './inventory-data';
import {createOperation, readOperation, updateOperation, listOperations, type OperationDocument, type OperationCursor} from './operation-store';
import {executeInventoryStep, resumeInventoryStep, inspectInventoryReceipt, type PendingInventoryStep} from './inventory-workflow';
import {assertWmsWorkflowChannelPolicy, resolveInventoryRowWritePolicy, type InventoryOperatorPolicy} from './inventory-adjustment';
import {
  WMS_CONTAINER,
  WMS_STATUS,
  WMS_MODE_STATUSES,
  newTransfer,
  newCount,
  reviewCount,
  dispatchTransfer,
  receiveTransfer,
  applyCount,
  cancelWmsDocument,
  closeUnchangedCount,
  validWmsValue,
  type WmsMode,
  type WmsValue,
  type WmsEffect,
} from './wms-domain';
import {readWmsNavigation, writeWmsNavigation, wmsFilters, wmsDocumentKey, type WmsFilters} from './wms-navigation';

type Document = OperationDocument<WmsValue>;
type Preview =
  | {kind: 'inventory'; document: Document; effect: WmsEffect; stepId: string}
  | {kind: 'review'; document: Document; next: WmsValue}
  | {kind: 'cancel'; document: Document; next: WmsValue}
  | {kind: 'close'; document: Document; next: WmsValue};

const hasPending = (document: Document) => Boolean((document.value as WmsValue & {pending?: unknown}).pending);
const location = (entry: Inventory) => warehouseName(entry.supplyChannel);

export default function WmsWorkflows({
  canManage,
  mode,
  inventoryPolicy,
}: {
  canManage: boolean;
  mode: WmsMode;
  inventoryPolicy?: InventoryOperatorPolicy;
}) {
  const api = useCommerceApi(), locationState = useLocation(), history = useHistory();
  const navigation = useMemo(() => {
    try {
      return {value: readWmsNavigation(locationState.hash, mode), error: ''};
    } catch (e) {
      return {value: {document: '', filters: {type: mode} as WmsFilters}, error: errorMessage(e)};
    }
  }, [locationState.hash, mode]);

  const filterSku = navigation.value.filters.sku || '',
    filterStatus = navigation.value.filters.status || '',
    filterReference = navigation.value.filters.reference || '',
    documentKey = navigation.value.document;

  const [documents, setDocuments] = React.useState<Document[]>([]), [nextCursor, setNextCursor] = useState<OperationCursor>();
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [listError, setListError] = useState(''), [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Document>(), [keyInput, setKeyInput] = useState('');
  const [lookupKind, setLookupKind] = useState('sku'), [query, setQuery] = useState(''), [entries, setEntries] = useState<Inventory[]>([]);
  const [sourceId, setSourceId] = useState(''), [destinationId, setDestinationId] = useState('');
  const [quantity, setQuantity] = useState(''), [reason, setReason] = useState(''), [reference, setReference] = useState('');
  const [createPreview, setCreatePreview] = useState<{key: string; value: WmsValue}>(), [preview, setPreview] = useState<Preview>();
  const [receiveQuantity, setReceiveQuantity] = useState(''), [retryAllowed, setRetryAllowed] = useState(false);
  const [cancellationReason, setCancellationReason] = useState(''), [documentLoading, setDocumentLoading] = useState(false), [detailReload, setDetailReload] = useState(0);
  const [skuFilter, setSkuFilter] = useState(filterSku), [statusFilter, setStatusFilter] = useState(filterStatus), [referenceFilter, setReferenceFilter] = useState(filterReference);
  const saving = useRef(false), generation = useRef(0);
  const noun = mode === 'transfer' ? 'Transfer Document' : 'Stock Count Document';
  const source = entries.find(entry => entry.id === sourceId), destination = entries.find(entry => entry.id === destinationId);

  const loadList = useCallback(
    async (cursor?: OperationCursor) => {
      setLoading(true);
      setListError('');
      const run = generation.current;
      try {
        if (navigation.error) throw new Error(navigation.error);
        const result = await listOperations<WmsValue>(api, WMS_CONTAINER, cursor, wmsFilters(mode, filterSku, filterStatus, filterReference));
        if (run !== generation.current) return;
        const values = result.results.filter(document => validWmsValue(document.value, mode));
        setDocuments(previous => (cursor ? [...previous, ...values.filter(value => !previous.some(row => row.id === value.id))] : values));
        setNextCursor(result.nextCursor);
      } catch (e) {
        if (run === generation.current) setListError(errorMessage(e));
      } finally {
        if (run === generation.current) setLoading(false);
      }
    },
    [api, mode, filterSku, filterStatus, filterReference, navigation.error]
  );

  useEffect(() => {
    generation.current++;
    setDocuments([]);
    setSelected(undefined);
    setPreview(undefined);
    setCreatePreview(undefined);
    setEntries([]);
    setSourceId('');
    setDestinationId('');
    setQuantity('');
    setReason('');
    setReference('');
    setReceiveQuantity('');
    setRetryAllowed(false);
    setMessage('');
    void loadList();
    return () => {
      generation.current++;
    };
  }, [loadList]);

  useEffect(() => {
    setSkuFilter(filterSku);
    setStatusFilter(filterStatus);
    setReferenceFilter(filterReference);
  }, [filterSku, filterStatus, filterReference]);

  useEffect(() => {
    let active = true;
    setSelected(undefined);
    setPreview(undefined);
    setRetryAllowed(false);
    setReceiveQuantity('');
    setCancellationReason('');
    setKeyInput(documentKey);
    setDocumentLoading(Boolean(documentKey));
    if (documentKey && !navigation.error) {
      void (async () => {
        try {
          const document = await readOperation<WmsValue>(api, WMS_CONTAINER, documentKey);
          if (!document || !validWmsValue(document.value, mode)) throw new Error('No warehouse operation document of this type was found.');
          if (active) {
            setSelected(document);
            setError('');
          }
        } catch (e) {
          if (active) setError(errorMessage(e));
        } finally {
          if (active) setDocumentLoading(false);
        }
      })();
    } else setDocumentLoading(false);
    return () => {
      active = false;
    };
  }, [api, mode, documentKey, detailReload, navigation.error, filterSku, filterStatus, filterReference]);

  function navigate(filters: WmsFilters, key = '') {
    history.push({pathname: locationState.pathname, search: '', hash: writeWmsNavigation(locationState.hash, mode, filters, key)});
  }

  function applyFilters(clear = false) {
    if (busy) return;
    try {
      const next = wmsFilters(mode, clear ? '' : skuFilter, clear ? '' : statusFilter, clear ? '' : referenceFilter);
      setError('');
      setSelected(undefined);
      setPreview(undefined);
      setRetryAllowed(false);
      const hash = writeWmsNavigation(locationState.hash, mode, next);
      if (hash === locationState.hash) void loadList();
      else navigate(next);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function guarded(action: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setError(`${errorMessage(e)} Reload the document first; reconcile uncertain outcomes before creating a duplicate operation.`);
      setPreview(undefined);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function clearCreate() {
    setCreatePreview(undefined);
    setMessage('');
  }

  async function locate() {
    await guarded(async () => {
      if (!query.trim()) throw new Error('Enter an exact SKU or InventoryEntry ID.');
      setEntries([]);
      setSourceId('');
      setDestinationId('');
      clearCreate();
      const rows = await readInventoryRows(api, lookupKind === 'id' ? {kind: 'entry', id: query.trim()} : {kind: 'sku', sku: query.trim()});
      setEntries(rows);
      if (mode === 'count' && rows.length === 1) setSourceId(rows[0].id);
      if (!rows.length) setMessage('No InventoryEntry found; missing records are never assumed to be zero stock or auto-created.');
    });
  }

  function prepareCreate() {
    if (!canManage || busy) return;
    try {
      if (!source) throw new Error('Select a source inventory entry.');
      const sourcePolicy = resolveInventoryRowWritePolicy(source, inventoryPolicy);
      if (!sourcePolicy.canManualAdjust) throw new Error(`Source channel cannot be manually adjusted: ${sourcePolicy.blockReason || 'Read-only channel'}`);
      if (mode === 'transfer') {
        if (!destination) throw new Error('Select a destination inventory entry.');
        const destPolicy = resolveInventoryRowWritePolicy(destination, inventoryPolicy);
        if (!destPolicy.canManualAdjust) throw new Error(`Destination channel cannot receive manual transfers: ${destPolicy.blockReason || 'Read-only channel'}`);
      }
      const value =
        mode === 'transfer'
          ? destination
            ? newTransfer(source, destination, quantity, reason, reference)
            : (() => {
                throw new Error('Select a destination inventory entry.');
              })()
          : newCount(source, quantity, reason, reference);
      setCreatePreview({key: crypto.randomUUID(), value});
      setError('');
    } catch (e) {
      setError(errorMessage(e));
      setCreatePreview(undefined);
    }
  }

  async function saveCreate() {
    if (!canManage || !createPreview) return;
    await guarded(async () => {
      const document = await createOperation<WmsValue>(api, WMS_CONTAINER, createPreview.key, createPreview.value);
      setSelected(document);
      setKeyInput(document.key);
      setCreatePreview(undefined);
      setPreview(undefined);
      setRetryAllowed(false);
      await loadList();
      setMessage('Document saved to commercetools without mutating stock. Subsequent stock steps require explicit confirmation.');
      navigate(navigation.value.filters, document.key);
    });
  }

  function openDocument(key: string) {
    if (busy) return;
    try {
      const next = wmsDocumentKey(key);
      if (!next) throw new Error('Enter a document UUID.');
      setError('');
      setMessage('');
      setPreview(undefined);
      if (next === documentKey) setDetailReload(value => value + 1);
      else navigate(navigation.value.filters, next);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function prepareStep(kind: 'dispatch' | 'receive' | 'review' | 'apply' | 'close' | 'cancel') {
    if (!canManage || !selected) return;
    await guarded(async () => {
      const document = await readOperation<WmsValue>(api, WMS_CONTAINER, selected.key);
      if (!document || !validWmsValue(document.value, mode)) throw new Error('Document no longer exists or has an invalid format.');
      setSelected(document);
      setPreview(undefined);
      setRetryAllowed(false);
      if (hasPending(document)) throw new Error('This document has an unconfirmed step; reconcile and resume it first.');
      if (kind === 'review') {
        setPreview({kind: 'review', document, next: reviewCount(document.value)});
        return;
      }
      if (kind === 'cancel') {
        setPreview({kind: 'cancel', document, next: cancelWmsDocument(document.value, cancellationReason)});
        return;
      }
      const id = kind === 'receive' ? document.value.destination?.id : document.value.source.id;
      if (!id) throw new Error('Document is missing an inventory reference.');
      const inventory = await api<Inventory>(`inventory/${encodeURIComponent(id)}?expand=supplyChannel`);
      const stepPolicy = resolveInventoryRowWritePolicy(inventory, inventoryPolicy);
      if (!stepPolicy.canManualAdjust) throw new Error(stepPolicy.blockReason || 'Current role does not have write access to this channel.');
      const guard = await inspectInventoryReceipt(api, inventory);
      if (guard.blocked) throw new Error(guard.message || 'Inventory entry has an unconfirmed workflow step.');
      if (kind === 'close') {
        setPreview({kind: 'close', document, next: closeUnchangedCount(document.value, inventory)});
        return;
      }
      const effect =
        kind === 'dispatch'
          ? dispatchTransfer(document.value, inventory)
          : kind === 'receive'
            ? receiveTransfer(document.value, inventory, receiveQuantity)
            : applyCount(document.value, inventory);
      setPreview({kind: 'inventory', document, effect, stepId: crypto.randomUUID()});
    });
  }

  async function confirmStep() {
    if (!canManage || !preview) return;
    await guarded(async () => {
      if (preview.kind !== 'inventory') {
        let next = preview.next;
        if (preview.kind === 'close') {
          const inventory = await api<Inventory>(`inventory/${encodeURIComponent(preview.document.value.source.id)}?expand=supplyChannel`);
          const guard = await inspectInventoryReceipt(api, inventory);
          if (guard.blocked) throw new Error(guard.message || 'Inventory step awaits reconciliation.');
          next = closeUnchangedCount(preview.document.value, inventory);
        }
        if (preview.kind === 'cancel') next = cancelWmsDocument(preview.document.value, preview.next.closureReason || '');
        const document = await updateOperation(api, preview.document, next);
        setSelected(document);
        setMessage(
          preview.kind === 'review'
            ? 'Count value reviewed and saved without modifying stock. Review variance before posting or closing.'
            : preview.kind === 'cancel'
              ? 'Document cancelled with recorded reason and timestamp; stock was not modified.'
              : 'No-variance count closed with verified snapshot observation; stock was not modified.'
        );
      } else {
        const {effect} = preview;
        assertWmsWorkflowChannelPolicy(effect.inventory, inventoryPolicy, 'Target workflow channel');
        const result = await executeInventoryStep(api, preview.document, {
          stepId: preview.stepId,
          inventory: effect.inventory,
          action: effect.action,
          reason: preview.document.value.type === 'count' ? 'count' : 'reconcile',
          note: preview.document.value.reason,
          reference: preview.document.value.reference || preview.document.key,
          nextValue: effect.next,
        });
        setSelected(result.document);
        setRetryAllowed(result.state === 'retry-allowed');
        if (result.state === 'complete') {
          setMessage('Inventory step and document receipt saved and verified. Any unreceived balance remains in transit.');
        } else {
          setError(result.message || 'Step is not yet confirmed; reconcile the document first.');
        }
      }
      setPreview(undefined);
      await loadList();
    });
  }

  async function reconcile(retry = false) {
    if (!canManage || !selected) return;
    await guarded(async () => {
      const viewedPending = (selected.value as WmsValue & {pending?: PendingInventoryStep<WmsValue>}).pending;
      if (retry && !viewedPending) throw new Error('Displayed document has no pending step to resend; reload and verify.');
      const document = retry ? selected : await readOperation<WmsValue>(api, WMS_CONTAINER, selected.key);
      if (!document || !validWmsValue(document.value, mode)) throw new Error('Document does not exist or has an invalid format.');
      const result = await resumeInventoryStep(
        api,
        document,
        retry ? {retryIfUnchanged: true, expectedStepId: viewedPending!.stepId, expectedDocumentVersion: selected.version} : undefined
      );
      setSelected(result.document);
      setPreview(undefined);
      setRetryAllowed(result.state === 'retry-allowed');
      if (result.state === 'complete') setMessage('Pending step reconciled and confirmed without duplicate stock mutation.');
      else setError(result.message || 'Outcome still awaits manual verification; blind retry is blocked.');
      await loadList();
    });
  }

  const value = selected?.value;
  const pending = (value as (WmsValue & {pending?: PendingInventoryStep<WmsValue>}) | undefined)?.pending;
  const mayCancel = value && ((value.type === 'transfer' && value.status === 'planned') || (value.type === 'count' && ['counted', 'reviewed'].includes(value.status)));

  return (
    <Spacings.Stack scale="l">
      <Notice error={[error, listError].filter(Boolean).join(' ')} message={message} />

      <Section
        title={mode === 'transfer' ? 'Create Stock Transfer' : 'Create Sellable Inventory Count'}
        subtitle={
          mode === 'transfer'
            ? 'Save a transfer plan first, then confirm dispatch and receipt as separate atomic inventory steps.'
            : 'Record and review commercetools sellable stock counts, then post variances against the exact snapshot version.'
        }
      >
        <ContentNotification type="info">
          Documents and step receipts persist in commercetools. Navigating away never triggers background mutations; reopen a document at any
          time to reconcile and resume. Transfer plans do not reserve stock.
        </ContentNotification>
        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, alignItems: 'end'}}>
          <SelectField
            name="wms-lookup-kind"
            title="Inventory Lookup Mode"
            value={lookupKind}
            options={[
              {value: 'sku', label: 'Find warehouse entries by SKU'},
              {value: 'id', label: 'Find exact InventoryEntry ID'},
            ]}
            isDisabled={busy}
            onChange={event => {
              setLookupKind(String(event.target.value));
              setEntries([]);
              setSourceId('');
              setDestinationId('');
              clearCreate();
            }}
          />
          <TextField
            name="wms-query"
            title={lookupKind === 'id' ? 'InventoryEntry UUID' : 'Exact SKU'}
            value={query}
            isDisabled={busy}
            onChange={event => {
              setQuery(event.target.value);
              setEntries([]);
              setSourceId('');
              setDestinationId('');
              clearCreate();
            }}
          />
          <div>
            <SecondaryButton label="Load Inventory Entries" isDisabled={busy || !query.trim()} onClick={() => void locate()} />
          </div>
        </div>

        {entries.length > 0 && (
          <React.Fragment>
            <DataTable<Inventory>
              rows={entries}
              isCondensed
              columns={[
                {key: 'sku', label: 'SKU'},
                {key: 'channel', label: 'Warehouse / Supply Channel'},
                {key: 'stock', label: 'On-Hand / Available'},
                {key: 'version', label: 'Version'},
              ]}
              itemRenderer={(entry, column) =>
                column.key === 'sku' ? (
                  <CodeBadge>{entry.sku}</CodeBadge>
                ) : column.key === 'channel' ? (
                  location(entry)
                ) : column.key === 'stock' ? (
                  `${entry.quantityOnStock} / ${entry.availableQuantity}`
                ) : (
                  entry.version
                )
              }
            />
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12}}>
              <SelectField
                name="wms-source"
                title={mode === 'transfer' ? 'Source Warehouse Entry' : 'Target Count Entry'}
                value={sourceId}
                options={entries.map(entry => ({
                  value: entry.id,
                  label: `${location(entry)} · ${entry.sku} · ${entry.quantityOnStock}/${entry.availableQuantity}`,
                }))}
                isDisabled={busy}
                onChange={event => {
                  setSourceId(String(event.target.value));
                  clearCreate();
                }}
              />
              {mode === 'transfer' && (
                <SelectField
                  name="wms-destination"
                  title="Destination Warehouse Entry (Same SKU, Distinct Channel)"
                  value={destinationId}
                  options={entries
                    .filter(entry => entry.id !== sourceId)
                    .map(entry => ({value: entry.id, label: `${location(entry)} · ${entry.sku}`}))}
                  isDisabled={busy}
                  onChange={event => {
                    setDestinationId(String(event.target.value));
                    clearCreate();
                  }}
                />
              )}
              <TextField
                name="wms-quantity"
                title={mode === 'transfer' ? 'Planned Transfer Quantity' : 'Counted Sellable Stock Quantity'}
                value={quantity}
                isDisabled={busy}
                onChange={event => {
                  setQuantity(event.target.value);
                  clearCreate();
                }}
              />
              <TextField
                name="wms-reference"
                title="Reference Number (Optional)"
                value={reference}
                isDisabled={busy}
                onChange={event => {
                  setReference(event.target.value);
                  clearCreate();
                }}
              />
            </div>
            <TextField
              name="wms-reason"
              title={mode === 'transfer' ? 'Transfer Reason (Required)' : 'Count Basis & Reason (Required)'}
              value={reason}
              isDisabled={busy}
              onChange={event => {
                setReason(event.target.value);
                clearCreate();
              }}
            />
            <Spacings.Inline>
              <SecondaryButton label={`Review New ${noun}`} isDisabled={!canManage || busy} onClick={prepareCreate} />
            </Spacings.Inline>
          </React.Fragment>
        )}

        {createPreview && (
          <Spacings.Stack scale="s">
            <ContentNotification type="warning">
              {createPreview.value.sku} · {createPreview.value.source.channelLabel}
              {mode === 'transfer'
                ? ` → ${createPreview.value.destination?.channelLabel} · Planned ${createPreview.value.planned} units`
                : ` · Snapshot ${createPreview.value.source.quantity} → Counted ${createPreview.value.counted} · Version ${createPreview.value.source.version}`}
              . Saving this document does not immediately mutate inventory.
            </ContentNotification>
            <Text.Detail>
              Reason: {createPreview.value.reason} · Reference: {createPreview.value.reference || 'None'} · Document {createPreview.key}
            </Text.Detail>
            <Spacings.Inline>
              <PrimaryButton label="Confirm & Save Document" isDisabled={!canManage || busy} onClick={() => void saveCreate()} />
              <SecondaryButton label="Cancel Preview" isDisabled={busy} onClick={() => setCreatePreview(undefined)} />
            </Spacings.Inline>
          </Spacings.Stack>
        )}
      </Section>

      <Section
        title={`Saved ${noun}s`}
        subtitle={`Loaded ${documents.length} document(s) · Up to 20 per page`}
        actions={
          <Spacings.Inline>
            <SecondaryButton label="Refresh Documents" isDisabled={busy || loading} onClick={() => void loadList()} />
            {loading && <LoadingSpinner />}
          </Spacings.Inline>
        }
      >
        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'end'}}>
          <TextField
            name="wms-filter-sku"
            title="Filter by SKU (Exact)"
            value={skuFilter}
            isDisabled={busy}
            onChange={event => setSkuFilter(event.target.value)}
          />
          <SelectField
            name="wms-filter-status"
            title="Filter by Status"
            value={statusFilter}
            options={[
              {value: '', label: 'All statuses'},
              ...WMS_MODE_STATUSES[mode].map(status => ({value: status, label: WMS_STATUS[status]})),
            ]}
            isDisabled={busy}
            onChange={event => setStatusFilter(String(event.target.value))}
          />
          <TextField
            name="wms-filter-reference"
            title="Filter by Reference (Exact)"
            value={referenceFilter}
            isDisabled={busy}
            onChange={event => setReferenceFilter(event.target.value)}
          />
        </div>
        <Spacings.Inline>
          <PrimaryButton label="Apply Filters" isDisabled={busy || loading} onClick={() => applyFilters()} />
          <SecondaryButton label="Clear Filters" isDisabled={busy || loading} onClick={() => applyFilters(true)} />
        </Spacings.Inline>

        <div style={{display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'end'}}>
          <TextField
            name="wms-document-key"
            title="Open Document by UUID"
            value={keyInput}
            isDisabled={busy}
            onChange={event => setKeyInput(event.target.value)}
          />
          <SecondaryButton label="Open Document" isDisabled={busy || !keyInput.trim()} onClick={() => void openDocument(keyInput)} />
        </div>

        {documents.length > 0 ? (
          <DataTable<Document>
            rows={documents}
            isCondensed
            columns={[
              {key: 'key', label: 'Document UUID / Created'},
              {key: 'sku', label: 'SKU / Reference'},
              {key: 'status', label: 'Status'},
              {key: 'action', label: 'Action'},
            ]}
            itemRenderer={(document, column) =>
              column.key === 'key' ? (
                <span style={{overflowWrap: 'anywhere'}}>
                  <CodeBadge>{document.key}</CodeBadge>
                  <br />
                  <small style={{color: '#667085'}}>{document.createdAt}</small>
                </span>
              ) : column.key === 'sku' ? (
                <span>
                  <CodeBadge>{document.value.sku}</CodeBadge>
                  <br />
                  <small style={{color: '#667085'}}>{document.value.reference || 'No reference'}</small>
                </span>
              ) : column.key === 'status' ? (
                hasPending(document) ? (
                  <StatusPill label="Pending Reconciliation" tone="warning" />
                ) : (
                  <StatusPill
                    label={WMS_STATUS[document.value.status] || document.value.status}
                    tone={
                      document.value.status === 'received' || document.value.status === 'applied'
                        ? 'success'
                        : document.value.status === 'cancelled'
                          ? 'neutral'
                          : 'info'
                    }
                  />
                )
              ) : (
                <SecondaryButton label="Open / Resume" isDisabled={busy} onClick={() => openDocument(document.key)} />
              )
            }
          />
        ) : (
          !loading && !error && !listError && <Text.Detail>No matching documents found. Clear filters or open by exact UUID.</Text.Detail>
        )}
        {nextCursor && <SecondaryButton label="Load More Documents" isDisabled={busy || loading} onClick={() => void loadList(nextCursor)} />}
      </Section>

      {documentLoading && (
        <Spacings.Inline>
          <LoadingSpinner />
          <Text.Detail>Loading document without executing stock mutations…</Text.Detail>
        </Spacings.Inline>
      )}

      {selected && value && (
        <Section
          title={`Document · ${selected.key}`}
          badge={<StatusPill label={WMS_STATUS[value.status] || value.status} tone="brand" />}
          actions={
            <Spacings.Inline>
              <SecondaryButton label="Reload Document" isDisabled={busy} onClick={() => void openDocument(selected.key)} />
              <SecondaryButton label="Close Detail" isDisabled={busy} onClick={() => navigate(navigation.value.filters)} />
            </Spacings.Inline>
          }
        >
          <Text.Detail>
            SKU <CodeBadge>{value.sku}</CodeBadge> · Document Version {selected.version} · Source: {value.source.channelLabel} (
            {value.source.id}){value.destination ? ` → Destination: ${value.destination.channelLabel} (${value.destination.id})` : ''}
          </Text.Detail>
          <Text.Detail>
            Reason: {value.reason} · Reference: {value.reference || 'None'}
          </Text.Detail>
          {value.closedAt && (
            <Text.Detail>
              Closed At: {value.closedAt} · {value.closureReason}
            </Text.Detail>
          )}
          {value.type === 'transfer' ? (
            <Text.Body>
              Planned: <strong>{value.planned}</strong> · Dispatched: <strong>{value.dispatched}</strong> · Received:{' '}
              <strong>{value.received}</strong> · In-Transit Balance: <strong>{value.dispatched - value.received}</strong>
            </Text.Body>
          ) : (
            <Text.Body>
              Snapshot Qty: <strong>{value.source.quantity}</strong> (v{value.source.version}) · Counted Qty:{' '}
              <strong>{value.counted}</strong> · Variance: <strong>{(value.counted ?? 0) - value.source.quantity}</strong>
            </Text.Body>
          )}

          {hasPending(selected) ? (
            <Spacings.Stack scale="s">
              <ContentNotification type="warning">
                An unconfirmed inventory step exists on this document. Reconcile its receipt before starting another action; stock is never
                re-applied blindly.
              </ContentNotification>
              {pending && (
                <Text.Detail>
                  Prepared Step:{' '}
                  {pending.action?.action === 'removeQuantity'
                    ? 'Transfer Dispatch'
                    : pending.action?.action === 'addQuantity'
                      ? 'Transfer Receipt'
                      : 'Count Posting'}{' '}
                  · Qty {pending.action?.quantity} · Stock {pending.before} → {pending.after} · Expected Version {pending.expectedVersion} ·
                  Inventory {pending.inventoryId}
                </Text.Detail>
              )}
              <Spacings.Inline>
                <SecondaryButton label="Reconcile & Recover Step" isDisabled={!canManage || busy} onClick={() => void reconcile()} />
                {retryAllowed && (
                  <PrimaryButton
                    label="Confirm Resend of Original Step"
                    isDisabled={!canManage || busy}
                    onClick={() => void reconcile(true)}
                  />
                )}
              </Spacings.Inline>
            </Spacings.Stack>
          ) : (
            <Spacings.Stack scale="s">
              <Spacings.Inline>
                {value.type === 'transfer' && value.status === 'planned' && (
                  <SecondaryButton label="Review Source Dispatch" isDisabled={!canManage || busy} onClick={() => void prepareStep('dispatch')} />
                )}
                {value.type === 'count' && value.status === 'counted' && (
                  <SecondaryButton label="Review Count Verification" isDisabled={!canManage || busy} onClick={() => void prepareStep('review')} />
                )}
                {value.type === 'count' && value.status === 'reviewed' && value.counted !== value.source.quantity && (
                  <SecondaryButton label="Load Stock & Review Posting" isDisabled={!canManage || busy} onClick={() => void prepareStep('apply')} />
                )}
                {value.type === 'count' && value.status === 'reviewed' && value.counted === value.source.quantity && (
                  <SecondaryButton
                    label="Load Stock & Review No-Variance Closure"
                    isDisabled={!canManage || busy}
                    onClick={() => void prepareStep('close')}
                  />
                )}
              </Spacings.Inline>

              {value.type === 'transfer' && value.status === 'in_transit' && (
                <Spacings.Inline alignItems="flex-end">
                  <TextField
                    name="wms-receive-quantity"
                    title="Actual Quantity Received"
                    value={receiveQuantity}
                    isDisabled={busy}
                    onChange={event => {
                      setReceiveQuantity(event.target.value);
                      setPreview(undefined);
                    }}
                  />
                  <SecondaryButton label="Review Destination Receipt" isDisabled={!canManage || busy} onClick={() => void prepareStep('receive')} />
                </Spacings.Inline>
              )}

              {mayCancel && (
                <Spacings.Inline alignItems="flex-end">
                  <TextField
                    name="wms-cancel-reason"
                    title="Cancellation Reason (Required to Cancel)"
                    value={cancellationReason}
                    isDisabled={!canManage || busy}
                    onChange={event => {
                      setCancellationReason(event.target.value);
                      setPreview(undefined);
                    }}
                  />
                  <SecondaryButton
                    label="Review Document Cancellation"
                    isDisabled={!canManage || busy || !cancellationReason.trim()}
                    onClick={() => void prepareStep('cancel')}
                  />
                </Spacings.Inline>
              )}
            </Spacings.Stack>
          )}

          {preview && (
            <Spacings.Stack scale="s">
              <ContentNotification type="warning">
                {preview.kind === 'review'
                  ? `Verify counted value ${preview.next.counted}. Saves operator verification without mutating stock.`
                  : preview.kind === 'cancel'
                    ? `Cancel document ${preview.document.key} (v${preview.document.version}). Reason: ${preview.next.closureReason}. Preserves audit record without mutating stock.`
                    : preview.kind === 'close'
                      ? `Snapshot v${preview.document.value.source.version} quantity ${preview.document.value.source.quantity} matches count. Closes without mutating stock.`
                      : `${preview.effect.inventory.sku} · ${location(preview.effect.inventory)} · On-hand ${preview.effect.inventory.quantityOnStock} → ${preview.effect.after} · Version ${preview.effect.inventory.version}. Updates this single InventoryEntry and records the step receipt.`}
              </ContentNotification>
              <Spacings.Inline>
                <PrimaryButton
                  label={
                    busy
                      ? 'Saving…'
                      : preview.kind === 'review'
                        ? 'Confirm Count Review'
                        : preview.kind === 'cancel'
                          ? 'Confirm Cancellation (No Stock Change)'
                          : preview.kind === 'close'
                            ? 'Confirm No-Variance Closure'
                            : preview.effect.label
                  }
                  isDisabled={!canManage || busy}
                  onClick={() => void confirmStep()}
                />
                <SecondaryButton label="Cancel Step Preview" isDisabled={busy} onClick={() => setPreview(undefined)} />
              </Spacings.Inline>
            </Spacings.Stack>
          )}

          {value.history.length > 0 && (
            <details style={{padding: '8px 12px', border: '1px solid #eaecf0', borderRadius: 6, background: '#f9fafb'}}>
              <summary style={{fontSize: 12, fontWeight: 600, cursor: 'pointer'}}>Recorded Step History ({value.history.length})</summary>
              <Spacings.Stack scale="xs">
                {value.history.map((item, index) => (
                  <Text.Detail key={`${item.at}-${index}`}>
                    {item.at} · {item.action} {item.quantity !== undefined ? `· Qty ${item.quantity}` : ''} · {item.note}
                  </Text.Detail>
                ))}
              </Spacings.Stack>
            </details>
          )}
        </Section>
      )}
    </Spacings.Stack>
  );
}
