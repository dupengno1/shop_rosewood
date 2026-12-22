import React, {useEffect, useState} from 'react';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import SelectField from '@commercetools-uikit/select-field';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import DataTable from '@commercetools-uikit/data-table';
import {ContentNotification} from '@commercetools-uikit/notifications';
import {useCommerceApi} from './api';
import {errorMessage} from './domain';
import {NativeLink, Notice, Section} from './shared';
import {nativeEntityUrl} from './list-queries';
import {
  buildMerchantCenterSalesReport,
  buildSalesOrdersQuery,
  resolveStoreDataFence,
  type AttributedOrderRow,
  type CommerceDashboardOrder,
  type CommerceStoreRecord,
  type OrderQualificationMode,
  type SalesPeriodDays,
  type StoreDataFenceInput,
} from './sales-dashboard';

const fmtWholeUsd = (amount: number) =>
  new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0}).format(amount);

const fmtCentsUsd = (amount: number) =>
  new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2}).format(amount);

function formatDayShort(isoDate: string): string {
  if (!isoDate) return '—';
  try {
    return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  } catch {
    return isoDate;
  }
}

function DeltaPill({pct, inverseOnDark = false}: {pct: number | null; inverseOnDark?: boolean}) {
  if (pct === null || !Number.isFinite(pct)) {
    return (
      <span
        style={{
          fontSize: 12,
          padding: '4px 8px',
          borderRadius: 5,
          fontWeight: 600,
          background: inverseOnDark ? 'rgba(255,255,255,0.16)' : '#eeeae5',
          color: inverseOnDark ? '#f5ece0' : '#635b56',
        }}
      >
        No prior baseline
      </span>
    );
  }
  const down = pct < 0;
  const flat = pct === 0;
  const arrow = pct > 0 ? '↑ ' : pct < 0 ? '↓ ' : '';
  return (
    <span
      style={{
        fontSize: 12,
        padding: '4px 8px',
        borderRadius: 5,
        fontWeight: 700,
        background: flat ? '#eeeae5' : down ? '#fae6e4' : '#e5f1e9',
        color: flat ? '#635b56' : down ? '#942e36' : '#22644e',
      }}
    >
      {`${arrow}${Math.abs(pct).toFixed(1)}%`}
    </span>
  );
}

const MAX_ORDER_PAGES = 5;
const PAGE_BATCH_SIZE = 100;

export default function SalesDashboardPanel({allowedStores}: {allowedStores?: string[]}) {
  const api = useCommerceApi();
  const appCtx = useApplicationContext(context => ({
    projectKey: context.project?.key || '',
    userEmail: context.user?.email || '',
    userName: [context.user?.firstName, context.user?.lastName].filter(Boolean).join(' '),
    isProjectAdmin: Boolean(context.project?.isUserAdminOfCurrentProject),
    dataFences: (context as unknown as {dataFences?: StoreDataFenceInput}).dataFences,
  }));

  const fenceScope = Array.isArray(allowedStores) && allowedStores.length > 0
    ? {fenced: true, allowedStoreKeys: allowedStores}
    : resolveStoreDataFence(appCtx.dataFences);

  const [siteFilter, setSiteFilter] = useState<string>(
    fenceScope.fenced && fenceScope.allowedStoreKeys?.length === 1 ? fenceScope.allowedStoreKeys[0] : 'all'
  );
  const [days, setDays] = useState<SalesPeriodDays>(30);
  const [qualification, setQualification] = useState<OrderQualificationMode>('active');
  const [orders, setOrders] = useState<CommerceDashboardOrder[]>([]);
  const [stores, setStores] = useState<CommerceStoreRecord[]>([]);
  const [truncated, setTruncated] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [cursorIndex, setCursorIndex] = useState<number>(29);

  const fenceKey = fenceScope.fenced ? (fenceScope.allowedStoreKeys || []).join(',') : '*';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setTruncated(false);

    (async () => {
      try {
        const sinceMs = Date.now() - (days * 2 + 2) * 86_400_000;
        const sinceIso = new Date(sinceMs).toISOString();

        if (fenceScope.fenced && (!fenceScope.allowedStoreKeys || fenceScope.allowedStoreKeys.length === 0)) {
          if (active) {
            setOrders([]);
            setStores([]);
          }
          return;
        }

        const targetStores: Array<string | null> = fenceScope.fenced && fenceScope.allowedStoreKeys
          ? fenceScope.allowedStoreKeys
          : [null];

        const storePromise = !fenceScope.fenced
          ? api<{results?: CommerceStoreRecord[]}>('stores?limit=100').catch(() => ({results: []}))
          : Promise.resolve({results: [] as CommerceStoreRecord[]});

        const collected: CommerceDashboardOrder[] = [];
        let reachedCap = false;

        for (const storeKey of targetStores) {
          for (let page = 0; page < MAX_ORDER_PAGES; page++) {
            const path = buildSalesOrdersQuery({
              storeKey,
              sinceIso,
              limit: PAGE_BATCH_SIZE,
              offset: page * PAGE_BATCH_SIZE,
            });
            const res = await api<{results?: CommerceDashboardOrder[]}>(path);
            const batch = Array.isArray(res?.results) ? res.results : [];
            collected.push(...batch);
            if (batch.length < PAGE_BATCH_SIZE) break;
            if (page === MAX_ORDER_PAGES - 1) reachedCap = true;
          }
        }

        const storeBody = await storePromise;
        if (active) {
          setOrders(collected);
          setStores(Array.isArray(storeBody?.results) ? storeBody.results : []);
          setTruncated(reachedCap);
          setCursorIndex(days - 1);
        }
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [api, days, fenceKey, reloadTick]);

  useEffect(() => {
    setCursorIndex(days - 1);
  }, [days]);

  const report = buildMerchantCenterSalesReport({
    orders,
    stores,
    fenceScope,
    requestedSite: siteFilter,
    days,
    qualification,
  });

  const currentSeries = report.trend.current;
  const previousSeries = report.trend.previous;
  const chartWidth = 620;
  const chartHeight = 230;
  const padTop = 20;
  const padLeft = 52;
  const padRight = chartWidth - 14;
  const padBottom = chartHeight - 28;
  const maxDailyUsd = Math.max(
    100,
    ...currentSeries.map(d => d.salesUsd),
    ...previousSeries.map(d => d.salesUsd)
  );
  const yStep = maxDailyUsd <= 400 ? 100 : Math.ceil(maxDailyUsd / 400) * 100;
  const posX = (i: number) => padLeft + (i * (padRight - padLeft)) / Math.max(1, report.periodDays - 1);
  const posY = (usd: number) => padBottom - (usd * (padBottom - padTop)) / (4 * yStep);
  const polylinePoints = (series: typeof currentSeries) =>
    series.map((pt, idx) => `${posX(idx).toFixed(1)},${posY(pt.salesUsd).toFixed(1)}`).join(' ');

  const safeCursor = Math.max(0, Math.min(currentSeries.length - 1, cursorIndex));
  const activeCurrentDay = currentSeries[safeCursor];
  const activePreviousDay = previousSeries[safeCursor];

  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : 'https://mc.australia-southeast1.gcp.commercetools.com';

  return (
    <React.Fragment>
      <Spacings.Stack scale="l">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 16,
            background: '#38212a',
            color: '#fff',
            padding: '16px 22px',
            borderRadius: 10,
            borderBottom: '3px solid #c79f6d',
          }}
        >
          <div>
            <div style={{letterSpacing: 2.5, fontFamily: 'Georgia, serif', fontSize: 19, fontWeight: 600}}>
              ROSEWOOD · B2C SALES DASHBOARD
            </div>
            <div style={{fontSize: 12, color: '#e6cda5', marginTop: 4}}>
              Live commercetools Orders via Merchant Center API Gateway ·{' '}
              {fenceScope.fenced
                ? `Store-Fenced Access (${(fenceScope.allowedStoreKeys || []).join(', ') || 'No Store Assigned'})`
                : 'Global B2C Multi-Store Access'}
              {appCtx.userEmail ? ` · Signed in: ${appCtx.userName || appCtx.userEmail}` : ''}
            </div>
          </div>

          <div style={{display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap'}}>
            <div
              role="group"
              aria-label="Reporting period"
              style={{display: 'inline-flex', background: '#4d313c', padding: 3, borderRadius: 7, gap: 3}}
            >
              {([7, 30, 90] as const).map(period => {
                const selected = days === period;
                return (
                  <button
                    key={period}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setDays(period)}
                    style={{
                      border: 0,
                      borderRadius: 5,
                      padding: '7px 13px',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      background: selected ? '#c79f6d' : 'transparent',
                      color: selected ? '#231419' : '#f5ece0',
                    }}
                  >
                    {`${period} days`}
                  </button>
                );
              })}
            </div>
            <SecondaryButton label="Refresh Live Data" isDisabled={loading} onClick={() => setReloadTick(v => v + 1)} />
          </div>
        </div>

        <Spacings.Inline alignItems="flex-end" justifyContent="space-between">
          <div>
            <Text.Detail>
              <strong>{`${formatDayShort(report.rangeLabel.currentStart)} — ${formatDayShort(report.rangeLabel.currentEnd)}`}</strong>
              {` · Compared with preceding ${report.periodDays} days (${formatDayShort(report.rangeLabel.previousStart)} — ${formatDayShort(report.rangeLabel.previousEnd)}). `}
              Sales reflect net merchandise item amounts in USD after discounts, excluding shipping, duties and taxes. Each customer order is attributed once to its purchasing site.
            </Text.Detail>
          </div>
          <Spacings.Inline>
            {report.canFilterSites && (
              <SelectField
                title="B2C Site Filter"
                name="mc-sales-site-filter"
                value={report.effectiveScope}
                options={report.availableSiteOptions}
                onChange={event => setSiteFilter(String(event.target.value))}
              />
            )}
            <SelectField
              title="Order Payment Filter"
              name="mc-sales-payment-filter"
              value={qualification}
              options={[
                {value: 'active', label: 'All Active Orders (Paid + Unmarked Checkout)'},
                {value: 'paid_only', label: 'Strict Paid Only (paymentState = Paid)'},
              ]}
              onChange={event => setQualification(event.target.value as OrderQualificationMode)}
            />
          </Spacings.Inline>
        </Spacings.Inline>

        <Notice error={error} />

        {truncated && (
          <ContentNotification type="warning">
            {`Showing the ${MAX_ORDER_PAGES * PAGE_BATCH_SIZE} most recent orders in this date window. Narrow the period or site filter for exact high-volume totals.`}
          </ContentNotification>
        )}

        {!loading && qualification === 'active' && report.summary.unmarkedPaymentCount > 0 && (
          <ContentNotification type="info">
            {`Live commercetools telemetry: ${report.summary.orders} active B2C order(s) in period (${report.summary.paidTaggedCount} with paymentState="Paid", ${report.summary.unmarkedPaymentCount} checkout order(s) without an explicit paymentState).${
              report.summary.currenciesSeen.some(c => c !== 'USD')
                ? ` Non-USD orders (${report.summary.currenciesSeen.filter(c => c !== 'USD').join(', ')}) converted to USD using reference FX.`
                : ''
            }`}
          </ContentNotification>
        )}

        {loading ? (
          <LoadingSpinner />
        ) : (
          <React.Fragment>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 16,
              }}
            >
              <div
                style={{
                  background: '#602c3d',
                  color: '#fff',
                  borderRadius: 12,
                  padding: '20px 22px',
                  border: '1px solid #602c3d',
                }}
              >
                <div style={{fontSize: 13, color: '#ead8c5'}}>Net Merchandise Sales (USD)</div>
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10}}>
                  <span style={{font: '32px/1.15 Georgia, serif'}}>{fmtWholeUsd(report.summary.salesUsd)}</span>
                  <DeltaPill pct={report.summary.salesDeltaPct} inverseOnDark />
                </div>
                <div style={{fontSize: 12, color: '#dfd0c2', marginTop: 8}}>
                  {`Preceding ${report.periodDays}d: ${fmtWholeUsd(report.summary.previousSalesUsd)}`}
                </div>
              </div>

              <div
                style={{
                  background: '#fffefa',
                  borderRadius: 12,
                  padding: '20px 22px',
                  border: '1px solid #e7e0d7',
                }}
              >
                <div style={{fontSize: 13, color: '#635b56'}}>
                  {qualification === 'paid_only' ? 'Paid Customer Orders' : 'Qualified Customer Orders'}
                </div>
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10}}>
                  <span style={{font: '32px/1.15 Georgia, serif', color: '#241b19'}}>{report.summary.orders}</span>
                  <DeltaPill pct={report.summary.ordersDeltaPct} />
                </div>
                <div style={{fontSize: 12, color: '#756b65', marginTop: 8}}>
                  {`Preceding ${report.periodDays}d: ${report.summary.previousOrders} order(s) · Counted 1× at purchasing site`}
                </div>
              </div>

              <div
                style={{
                  background: '#fffefa',
                  borderRadius: 12,
                  padding: '20px 22px',
                  border: '1px solid #e7e0d7',
                }}
              >
                <div style={{fontSize: 13, color: '#635b56'}}>Average Order Value (AOV)</div>
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10}}>
                  <span style={{font: '32px/1.15 Georgia, serif', color: '#241b19'}}>{fmtCentsUsd(report.summary.aovUsd)}</span>
                  <DeltaPill pct={report.summary.aovDeltaPct} />
                </div>
                <div style={{fontSize: 12, color: '#756b65', marginTop: 8}}>
                  {`Preceding ${report.periodDays}d: ${fmtCentsUsd(report.summary.previousAovUsd)}`}
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
                gap: 16,
              }}
            >
              <div
                style={{
                  background: '#fffefa',
                  border: '1px solid #e7e0d7',
                  borderRadius: 12,
                  padding: '20px 22px',
                }}
              >
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 10}}>
                  <h3 style={{margin: 0, font: '20px/1.2 Georgia, serif', color: '#241b19'}}>Daily Sales Trend</h3>
                  <span style={{fontSize: 12, color: '#6d625c'}}>Solid: Selected · Dashed: Preceding period</span>
                </div>

                <svg
                  viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                  tabIndex={0}
                  role="group"
                  aria-label="Daily net merchandise sales chart. Use Left and Right arrow keys to inspect daily values."
                  style={{width: '100%', height: 'auto', cursor: 'crosshair', outline: 'none'}}
                  onKeyDown={e => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      setCursorIndex(c => Math.max(0, c - 1));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      setCursorIndex(c => Math.min(currentSeries.length - 1, c + 1));
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      setCursorIndex(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      setCursorIndex(currentSeries.length - 1);
                    }
                  }}
                  onPointerMove={e => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (!rect.width) return;
                    const svgX = ((e.clientX - rect.left) / rect.width) * chartWidth;
                    const ratio = (svgX - padLeft) / Math.max(1, padRight - padLeft);
                    const idx = Math.round(ratio * Math.max(0, currentSeries.length - 1));
                    setCursorIndex(Math.max(0, Math.min(currentSeries.length - 1, idx)));
                  }}
                >
                  {[0, 1, 2, 3, 4].map(level => {
                    const val = level * yStep;
                    const y = posY(val);
                    return (
                      <g key={level}>
                        <line x1={padLeft} x2={padRight} y1={y} y2={y} stroke="#ebe4db" strokeWidth="1" />
                        <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#756b65">
                          {val >= 1000 ? `$${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : `$${val}`}
                        </text>
                      </g>
                    );
                  })}
                  {previousSeries.length > 0 && (
                    <polyline
                      fill="none"
                      stroke="#a79b90"
                      strokeWidth="1.8"
                      strokeDasharray="5 4"
                      points={polylinePoints(previousSeries)}
                    />
                  )}
                  {currentSeries.length > 0 && (
                    <polyline
                      fill="none"
                      stroke="#602c3d"
                      strokeWidth="2.5"
                      points={polylinePoints(currentSeries)}
                    />
                  )}
                  {activeCurrentDay && (
                    <g>
                      <line
                        x1={posX(safeCursor)}
                        x2={posX(safeCursor)}
                        y1={padTop}
                        y2={padBottom}
                        stroke="#c79f6d"
                        strokeDasharray="3 3"
                      />
                      <circle
                        cx={posX(safeCursor)}
                        cy={posY(activeCurrentDay.salesUsd)}
                        r="4.5"
                        fill="#602c3d"
                        stroke="#fff"
                        strokeWidth="1.5"
                      />
                    </g>
                  )}
                </svg>

                {activeCurrentDay && (
                  <div style={{fontSize: 13, color: '#4c433e', marginTop: 8}}>
                    <strong>{formatDayShort(activeCurrentDay.date)}:</strong>{' '}
                    {`${fmtWholeUsd(activeCurrentDay.salesUsd)} (${activeCurrentDay.orders} order${activeCurrentDay.orders === 1 ? '' : 's'})`}
                    {activePreviousDay
                      ? ` · Preceding ${formatDayShort(activePreviousDay.date)}: ${fmtWholeUsd(activePreviousDay.salesUsd)} (${activePreviousDay.orders} order${activePreviousDay.orders === 1 ? '' : 's'})`
                      : ''}
                  </div>
                )}
              </div>

              <div
                style={{
                  background: '#fffefa',
                  border: '1px solid #e7e0d7',
                  borderRadius: 12,
                  padding: '20px 22px',
                }}
              >
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6}}>
                  <h3 style={{margin: 0, font: '20px/1.2 Georgia, serif', color: '#241b19'}}>
                    {report.breakdownMode === 'by_site' ? 'Sales by B2C Site' : 'Sales by Product'}
                  </h3>
                  {report.breakdownMode === 'by_product' && report.canFilterSites && (
                    <SecondaryButton label="← All B2C sites" onClick={() => setSiteFilter('all')} />
                  )}
                </div>
                <div style={{fontSize: 12, color: '#756b65', marginBottom: 10}}>
                  {report.breakdownMode === 'by_site'
                    ? 'Select a B2C site to drill down into its product sales mix.'
                    : `Net merchandise product mix for ${
                        report.availableSiteOptions.find(o => o.value === report.effectiveScope)?.label || report.effectiveScope
                      }.`}
                </div>

                {report.breakdownMode === 'by_site' ? (
                  report.siteRows.length > 0 ? (
                    <div>
                      {report.siteRows.map(row => (
                        <button
                          key={row.storeKey}
                          type="button"
                          onClick={() => setSiteFilter(row.storeKey)}
                          style={{
                            display: 'block',
                            width: '100%',
                            textAlign: 'left',
                            background: 'none',
                            border: 0,
                            borderTop: '1px solid #ebe4db',
                            padding: '13px 0',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 14}}>
                            <strong style={{color: '#241b19'}}>{`${row.label} ›`}</strong>
                            <strong style={{color: '#241b19'}}>{fmtWholeUsd(row.salesUsd)}</strong>
                          </div>
                          <div style={{height: 6, background: '#eee9e1', borderRadius: 6, margin: '8px 0 6px', overflow: 'hidden'}}>
                            <div
                              style={{
                                height: '100%',
                                width: `${Math.min(100, Math.max(row.salesUsd > 0 ? 3 : 0, row.sharePct))}%`,
                                background: '#602c3d',
                                borderRadius: 6,
                              }}
                            />
                          </div>
                          <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#6f655f'}}>
                            <span>{`${row.orders} order(s) · ${fmtCentsUsd(row.aovUsd)} avg · ${row.sharePct}% share`}</span>
                            <DeltaPill pct={row.deltaPct} />
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Text.Detail>No B2C site sales in the selected period.</Text.Detail>
                  )
                ) : report.productRows.length > 0 ? (
                  <div>
                    {report.productRows.slice(0, 8).map(prod => (
                      <div
                        key={prod.id}
                        style={{
                          borderTop: '1px solid #ebe4db',
                          padding: '12px 0',
                        }}
                      >
                        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 14}}>
                          <strong style={{color: '#241b19'}}>{prod.name}</strong>
                          <strong style={{color: '#241b19'}}>{fmtWholeUsd(prod.salesUsd)}</strong>
                        </div>
                        <div style={{height: 6, background: '#eee9e1', borderRadius: 6, margin: '7px 0 5px', overflow: 'hidden'}}>
                          <div
                            style={{
                              height: '100%',
                              width: `${Math.min(100, Math.max(prod.salesUsd > 0 ? 3 : 0, prod.sharePct))}%`,
                              background: '#602c3d',
                              borderRadius: 6,
                            }}
                          />
                        </div>
                        <div style={{fontSize: 12, color: '#6f655f'}}>
                          {`SKU: ${prod.sku} · ${prod.units} unit(s) · ${prod.sharePct}% of site sales`}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Text.Detail>No product sales recorded in commercetools for this site and period.</Text.Detail>
                )}
              </div>
            </div>

            <Section title={`Attributed commercetools Orders (${report.recentOrders.length} latest in period)`}>
              {report.recentOrders.length > 0 ? (
                <DataTable<AttributedOrderRow>
                  isCondensed
                  rows={report.recentOrders}
                  columns={[
                    {key: 'orderNumber', label: 'Order No'},
                    {key: 'createdAt', label: 'Placed Date'},
                    {key: 'site', label: 'Attributed Purchasing Site'},
                    {key: 'splits', label: 'Fulfilment Splits'},
                    {key: 'payment', label: 'Payment State'},
                    {key: 'netSales', label: 'Net Merchandise (USD)'},
                    {key: 'native', label: 'Native Order'},
                  ]}
                  itemRenderer={(row, col) => {
                    if (col.key === 'orderNumber') return row.orderNumber;
                    if (col.key === 'createdAt') return row.createdAt ? row.createdAt.slice(0, 10) : '—';
                    if (col.key === 'site') return row.siteLabel;
                    if (col.key === 'splits') return `${row.deliverySplits} delivery order(s) → 1 site sale`;
                    if (col.key === 'payment') return row.paymentState;
                    if (col.key === 'netSales') return fmtCentsUsd(row.netSalesUsd);
                    return appCtx.projectKey ? (
                      <NativeLink
                        url={nativeEntityUrl(appCtx.projectKey, 'orders', row.id, origin)}
                        label="Open Order"
                      />
                    ) : (
                      row.id
                    );
                  }}
                />
              ) : (
                <ContentNotification type="info">
                  {qualification === 'paid_only'
                    ? 'No orders with paymentState="Paid" were found in this window. Switch "Order Payment Filter" to "All Active Orders" to inspect unmarked checkout orders in this development project.'
                    : 'No qualifying B2C orders were found in commercetools for the selected period and site scope.'}
                </ContentNotification>
              )}
            </Section>
          </React.Fragment>
        )}
      </Spacings.Stack>
    </React.Fragment>
  );
}
