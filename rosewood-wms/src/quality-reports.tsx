import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import {ContentNotification} from '@commercetools-uikit/notifications';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {useCommerceApi} from './api';
import {errorMessage} from './domain';
import {listOperations, type OperationCursor} from './operation-store';
import type {QualityScan} from './quality-scan';
import {isResourceId} from './list-queries';
import {
  QUALITY_REPORT_CONTAINER,
  pendingQualityReport,
  readQualityReport,
  recoverQualityReport,
  saveQualityReport,
  type QualityReport,
  type QualityReportDocument,
} from './quality-report-attempt';
import {CodeBadge, Section, StatusPill} from './shared';

export default function QualityReports({
  snapshot,
  canSave,
  reportKey,
  onLoad,
  onSelect,
}: {
  snapshot: QualityScan;
  canSave: boolean;
  reportKey: string;
  onLoad: (scan: QualityScan, key: string) => void;
  onSelect: (key: string) => void;
}) {
  const api = useCommerceApi();
  const project = useApplicationContext(context => context.project?.key || '');
  const [reports, setReports] = React.useState<QualityReportDocument[]>([]);
  const [cursor, setCursor] = useState<OperationCursor>();
  const [activity, setActivity] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pendingKey, setPendingKey] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [lookup, setLookup] = useState(reportKey);
  const saving = useRef(false);
  const mounted = useRef(true);
  const reportRequest = useRef(0);
  const busy = activity > 0;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      reportRequest.current++;
    };
  }, []);

  const syncPending = useCallback(() => {
    try {
      const key = pendingQualityReport(window.localStorage, project);
      setPendingKey(key);
      setStorageReady(true);
      setStorageError('');
      return key;
    } catch {
      setStorageReady(false);
      setStorageError(
        'Unable to read or write the local report recovery marker. Saving new reports is paused; existing reports can still be loaded by UUID.'
      );
      return undefined;
    }
  }, [project]);

  const remember = (saved: QualityReportDocument) =>
    setReports(previous => [saved, ...previous.filter(report => report.key !== saved.key)]);

  const reconcile = useCallback(async () => {
    setActivity(value => value + 1);
    setError('');
    try {
      const key = pendingQualityReport(window.localStorage, project);
      if (!key) return;
      const saved = await recoverQualityReport(api, window.localStorage, project);
      if (mounted.current) {
        if (saved) {
          remember(saved);
          setMessage(`Verified saved quality report: ${saved.key}`);
        } else {
          setError(
            `Report ${key} has not been found yet; its save outcome remains unconfirmed. Keep this UUID to re-verify later without creating duplicates.`
          );
        }
      }
    } catch (cause) {
      if (mounted.current) setError(errorMessage(cause));
    } finally {
      if (mounted.current) {
        syncPending();
        setActivity(value => value - 1);
      }
    }
  }, [api, project, syncPending]);

  const list = useCallback(
    async (next?: OperationCursor) => {
      setActivity(value => value + 1);
      setError('');
      try {
        const page = await listOperations<QualityReport>(api, QUALITY_REPORT_CONTAINER, next);
        if (mounted.current) {
          setReports(previous =>
            next ? [...previous, ...page.results.filter(report => !previous.some(row => row.key === report.key))] : page.results
          );
          setCursor(page.nextCursor);
        }
      } catch (cause) {
        if (mounted.current) setError(errorMessage(cause));
      } finally {
        if (mounted.current) setActivity(value => value - 1);
      }
    },
    [api]
  );

  useEffect(() => {
    void list();
    const key = syncPending();
    if (key) void reconcile();
    const changed = () => {
      syncPending();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [list, syncPending, reconcile]);

  const load = useCallback(
    async (key: string) => {
      const request = ++reportRequest.current;
      setActivity(value => value + 1);
      setError('');
      setMessage('');
      try {
        const saved = await readQualityReport(api, key);
        if (mounted.current && request === reportRequest.current) {
          if (!saved) throw new Error('Quality report not found. Verify the UUID and active project; no substitute report was created.');
          remember(saved);
          onLoad(saved.value.snapshot, key);
          setMessage(
            `Loaded historical snapshot recorded at ${saved.value.recordedAt}. Products may have changed since; re-read before publishing.`
          );
        }
      } catch (cause) {
        if (mounted.current && request === reportRequest.current) setError(errorMessage(cause));
      } finally {
        if (mounted.current) setActivity(value => value - 1);
      }
    },
    [api, onLoad]
  );

  useEffect(() => {
    setLookup(reportKey);
    if (reportKey) void load(reportKey);
    else {
      reportRequest.current++;
      setMessage('');
    }
    return () => {
      reportRequest.current++;
    };
  }, [reportKey, load]);

  function select(key: string) {
    const normalized = key.trim();
    if (!isResourceId(normalized)) {
      setError('Report ID must be a valid UUID.');
      return;
    }
    if (normalized === reportKey) void load(normalized);
    else onSelect(normalized);
  }

  async function save() {
    if (!canSave || busy || pendingKey || !storageReady || saving.current) return;
    saving.current = true;
    setActivity(value => value + 1);
    setError('');
    setMessage('');
    try {
      const saved = await saveQualityReport(api, window.localStorage, project, snapshot);
      if (mounted.current) {
        remember(saved);
        setMessage(`Quality scan report saved: ${saved.key}`);
        onSelect(saved.key);
      }
    } catch (cause) {
      if (mounted.current) {
        setError(`${errorMessage(cause)} If a pending verification UUID is shown, reconcile the original report first.`);
      }
    } finally {
      saving.current = false;
      if (mounted.current) {
        syncPending();
        setActivity(value => value - 1);
      }
    }
  }

  return (
    <Section
      title="Saved Quality Reports"
      subtitle="Audit snapshots persisted in the current commercetools project"
      actions={
        <React.Fragment>
          <SecondaryButton
            label="Save Scan Report"
            isDisabled={!canSave || busy || !snapshot.checked || Boolean(pendingKey) || !storageReady}
            onClick={() => void save()}
          />
          <SecondaryButton label="Refresh Reports" isDisabled={busy} onClick={() => void list()} />
        </React.Fragment>
      }
    >
      <Text.Detail>
        Reports record point-in-time scan findings and product versions; they do not represent approval or guarantee stock, price, or
        channel sellability.
      </Text.Detail>
      {busy && (
        <div role="status">
          <Text.Detail>Loading or saving quality report…</Text.Detail>
        </div>
      )}
      <div style={{display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap'}}>
        <div style={{flex: '1 1 280px'}}>
          <TextField name="quality-report-key" title="Report ID (UUID)" value={lookup} onChange={event => setLookup(event.target.value)} />
        </div>
        <SecondaryButton label="Load Report by ID" isDisabled={busy || !lookup.trim()} onClick={() => select(lookup)} />
      </div>
      {pendingKey && (
        <Spacings.Stack scale="s">
          <ContentNotification type="warning">
            Pending verification report ID: {pendingKey}. Saving new reports is paused until this UUID is reconciled.
          </ContentNotification>
          <Spacings.Inline>
            <SecondaryButton label="Reconcile Pending Report" isDisabled={busy} onClick={() => void reconcile()} />
          </Spacings.Inline>
        </Spacings.Stack>
      )}
      {storageError && <ContentNotification type="warning">{storageError}</ContentNotification>}
      {error && <ContentNotification type="error">{error}</ContentNotification>}
      {message && <ContentNotification type="info">{message}</ContentNotification>}
      {reportKey && (
        <Text.Detail>
          Active Report: <CodeBadge>{reportKey}</CodeBadge> · URL preserves report ID and issue filter across refreshes.
        </Text.Detail>
      )}
      {reports.map(report => (
        <div
          key={report.key}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 6,
            background: '#f9fafb',
            border: '1px solid #eaecf0',
          }}
        >
          <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: '#344054'}}>
            <span>{typeof report.value.recordedAt === 'string' ? report.value.recordedAt : report.createdAt}</span>
            <StatusPill
              label={`${Number.isSafeInteger(report.value.snapshot?.checked) ? report.value.snapshot.checked : '?'} products`}
              tone="neutral"
            />
            <StatusPill
              label={report.value.snapshot?.complete === true ? 'Complete Scan' : 'Partial Scope'}
              tone={report.value.snapshot?.complete === true ? 'success' : 'warning'}
            />
            <CodeBadge>{report.key}</CodeBadge>
          </div>
          <SecondaryButton label="Load Report" isDisabled={busy} onClick={() => select(report.key)} />
        </div>
      ))}
      {!reports.length && !busy && <Text.Detail>No saved quality reports yet.</Text.Detail>}
      {cursor && <SecondaryButton label="Load More Reports" isDisabled={busy} onClick={() => void list(cursor)} />}
    </Section>
  );
}
