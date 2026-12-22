import React, {useRef, useState, useEffect, useCallback} from 'react';
import {useHistory, useLocation} from 'react-router-dom';
import {ContentNotification} from '@commercetools-uikit/notifications';
import DataTable from '@commercetools-uikit/data-table';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import SelectField from '@commercetools-uikit/select-field';
import {useCommerceApi} from './api';
import {errorMessage} from './domain';
import {scanProductQuality, MAX_QUALITY_SCAN, type QualityScan} from './quality-scan';
import {qualityViewState, listHashState, hashLocation, type ProductListRow} from './list-queries';
import QualityReports from './quality-reports';
import {CodeBadge, KpiStrip, Section, StatusPill} from './shared';

export default function QualityWorkbench({
  onSelect,
  snapshot,
  onSnapshot,
  canManage = false,
}: {
  onSelect: (id: string) => void;
  snapshot: QualityScan;
  onSnapshot: (result: QualityScan) => void;
  canManage?: boolean;
}) {
  const api = useCommerceApi();
  const generation = useRef(0);
  const location = useLocation();
  const history = useHistory();
  const {report: reportKey, filter, page: requestedPage} = qualityViewState(location);
  const activeReport = useRef(reportKey);
  activeReport.current = reportKey;

  const [storedResult, setResult] = React.useState<QualityScan>(snapshot);
  const [loadedReport, setLoadedReport] = useState<string | null>(reportKey ? null : '');
  const result: QualityScan = loadedReport === reportKey ? storedResult : {checked: 0, rows: [], complete: false, limited: false};
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [stopped, setStopped] = useState(false);

  useEffect(
    () => () => {
      generation.current++;
    },
    []
  );

  function changeContext(changes: Record<string, string | undefined>) {
    const next = listHashState(location, 'pim');
    next.set('view', 'quality');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    history.push(hashLocation(location.pathname, next));
  }

  const loaded = useCallback(
    (scan: QualityScan, key: string) => {
      if (activeReport.current !== key) return;
      generation.current++;
      setRunning(false);
      setStopped(false);
      setError('');
      setLoadedReport(key);
      setResult(scan);
      onSnapshot(scan);
    },
    [onSnapshot]
  );

  function selectReport(key: string) {
    activeReport.current = key;
    generation.current++;
    setRunning(false);
    setStopped(false);
    setError('');
    setLoadedReport(null);
    const empty = {checked: 0, rows: [], complete: false, limited: false};
    setResult(empty);
    onSnapshot(empty);
    changeContext({report: key, qualityPage: undefined});
  }

  async function start() {
    activeReport.current = '';
    setLoadedReport('');
    changeContext({report: undefined, qualityPage: undefined});
    const run = ++generation.current;
    setRunning(true);
    setError('');
    setStopped(false);
    const empty = {checked: 0, rows: [], complete: false, limited: false};
    setResult(empty);
    onSnapshot(empty);
    try {
      await scanProductQuality(
        api,
        value => {
          if (generation.current === run) {
            setResult(value);
            onSnapshot(value);
          }
        },
        () => generation.current !== run
      );
    } catch (e) {
      if (generation.current === run) setError(errorMessage(e));
    } finally {
      if (generation.current === run) setRunning(false);
    }
  }

  const issueCount = result.rows.filter(row => row.errorCount || row.warningCount).length;
  const filtered = result.rows.filter(
    row =>
      filter === 'all' ||
      (filter === 'errors' && row.errorCount > 0) ||
      (filter === 'warnings' && row.warningCount > 0) ||
      (filter === 'issues' && (row.errorCount > 0 || row.warningCount > 0))
  );
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(filtered.length / 20) - 1));
  const visible = filtered.slice(page * 20, (page + 1) * 20);

  return (
    <Spacings.Stack scale="l">
      <Section
        title="Catalog Quality Workbench"
        subtitle="Read-only pre-publication validation across staged product titles, SKUs, descriptions, images, and prices"
        actions={
          <React.Fragment>
            <PrimaryButton label={running ? 'Scanning Catalog…' : 'Start Catalog Scan'} isDisabled={running} onClick={() => void start()} />
            {running && (
              <SecondaryButton
                label="Stop Scan"
                onClick={() => {
                  generation.current++;
                  setRunning(false);
                  setStopped(true);
                }}
              />
            )}
          </React.Fragment>
        }
      >
        <KpiStrip
          items={[
            {label: 'Products Scanned', value: result.checked, helper: result.complete ? 'Full catalog traversed' : 'Incremental cursor'},
            {label: 'Products with Issues', value: issueCount, helper: 'Blocking errors or warnings', tone: issueCount > 0 ? 'brand' : 'default'},
            {label: 'Workbench Scan Limit', value: MAX_QUALITY_SCAN.toLocaleString('en-US'), helper: 'Products per interactive run'},
          ]}
        />
        {error && (
          <ContentNotification type="error">
            {error} Partial scan results have been retained; restart the scan to inspect the full catalog.
          </ContentNotification>
        )}
        {running && <ContentNotification type="info">Scanning products in ID order. Completed pages appear below.</ContentNotification>}
        {stopped && (
          <ContentNotification type="warning">
            Scan stopped by operator. Results below cover the {result.checked} products read so far.
          </ContentNotification>
        )}
        {!running && !stopped && !error && result.checked > 0 && !result.complete && !result.limited && (
          <ContentNotification type="warning">
            Showing partial results from a previous scan. Start a new scan to inspect the complete catalog.
          </ContentNotification>
        )}
        {result.complete && (
          <ContentNotification type="success">
            Catalog scan completed. Results reflect the catalog at scan time; product versions are re-verified before publishing.
          </ContentNotification>
        )}
        {result.limited && (
          <ContentNotification type="warning">
            Reached the {MAX_QUALITY_SCAN}-product interactive scan limit. Larger catalogs require a scheduled batch audit.
          </ContentNotification>
        )}

        <SelectField
          name="quality-filter"
          title="Issue Scope"
          value={filter}
          options={[
            {value: 'issues', label: 'Products with Issues'},
            {value: 'errors', label: 'Publication Blockers'},
            {value: 'warnings', label: 'Review Warnings'},
            {value: 'all', label: 'All Scanned Products'},
          ]}
          onChange={event =>
            changeContext({
              qualityFilter: String(event.target.value) === 'issues' ? undefined : String(event.target.value),
              qualityPage: undefined,
            })
          }
        />

        {visible.length ? (
          <DataTable<ProductListRow>
            isCondensed
            rows={visible}
            columns={[
              {key: 'name', label: 'Product'},
              {key: 'sku', label: 'SKUs'},
              {key: 'issues', label: 'Validation Result'},
              {key: 'action', label: 'Action'},
            ]}
            itemRenderer={(row, column) => {
              if (column.key === 'name') return <strong>{row.name}</strong>;
              if (column.key === 'sku') return <CodeBadge>{row.skus.slice(0, 3).join(' · ') || 'No SKU'}</CodeBadge>;
              if (column.key === 'issues') {
                return row.errorCount || row.warningCount ? (
                  <StatusPill
                    label={`${row.errorCount} blockers · ${row.warningCount} warnings`}
                    tone={row.errorCount ? 'critical' : 'warning'}
                  />
                ) : (
                  <StatusPill label="Passed" tone="success" />
                );
              }
              return <SecondaryButton label="Review & Publish" onClick={() => onSelect(row.id)} />;
            }}
          />
        ) : (
          <Text.Body>
            {result.checked ? 'No scanned products match the selected issue filter.' : 'Start a catalog scan to list product quality findings.'}
          </Text.Body>
        )}

        {filtered.length > 0 && (
          <Spacings.Inline alignItems="center">
            <SecondaryButton
              label="Previous Page"
              isDisabled={page === 0}
              onClick={() => changeContext({qualityPage: page > 1 ? String(page - 1) : undefined})}
            />
            <Text.Body>
              Page {page + 1} · {filtered.length} products
            </Text.Body>
            <SecondaryButton
              label="Next Page"
              isDisabled={(page + 1) * 20 >= filtered.length}
              onClick={() => changeContext({qualityPage: String(page + 1)})}
            />
          </Spacings.Inline>
        )}

        {reportKey && <Text.Detail>Viewing a saved historical report. Run a fresh catalog scan before saving a new report.</Text.Detail>}
      </Section>

      <QualityReports
        snapshot={result}
        canSave={canManage && !running && !reportKey}
        reportKey={reportKey}
        onLoad={loaded}
        onSelect={selectReport}
      />
    </Spacings.Stack>
  );
}
