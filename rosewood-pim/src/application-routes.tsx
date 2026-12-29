import React, {useEffect, useState} from 'react';
import {useHistory, useLocation} from 'react-router-dom';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import {entryPointUriPathToPermissionKeys} from '@commercetools-frontend/application-config/ssr';
import {useIsAuthorized} from '@commercetools-frontend/permissions';
import {InfoMainPage} from '@commercetools-frontend/application-components';
import {ContentNotification} from '@commercetools-uikit/notifications';
import DataTable from '@commercetools-uikit/data-table';
import LoadingSpinner from '@commercetools-uikit/loading-spinner';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import TextField from '@commercetools-uikit/text-field';
import SelectField from '@commercetools-uikit/select-field';
import PrimaryButton from '@commercetools-uikit/primary-button';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {useCommerceApi, localized, type Product, type Inventory} from './api';
import {errorMessage} from './domain';
import ProductPanel from './product-panel';
import OrderPanel from './order-panel';
import InventoryPanel from './inventory-panel';
import {
  readStoredOperatorRoleView,
  resolveInventoryOperatorPolicy,
  writeStoredOperatorRoleView,
  type InventoryOperatorPolicy,
  type OperatorRoleView,
} from './inventory-adjustment';
import QualityWorkbench from './quality-workbench';
import WmsWorkflows from './wms-workflows';
import WmsInventoryMatrix from './wms-inventory-matrix';
import OmsOrderCreator from './oms-order-creator';
import ProductOperationsWorkbench from './product-operations';
import SalesDashboardPanel from './sales-dashboard-panel';
import type {QualityScan} from './quality-scan';
import {CodeBadge, NativeLink, Notice, OperatorRoleSwitcher, Section, StatusPill, SubNavTabs} from './shared';
import {
  applicationModule,
  normalizeSearch,
  pageFromQuery,
  buildListQuery,
  skuProductQuery,
  orderListRow,
  productListRow,
  inventoryListRow,
  nativeEntityUrl,
  verifiedInventoryLinks,
  isResourceId,
  readHashState,
  listHashState,
  hashLocation,
  PAGE_SIZE,
  MAX_PAGE,
  WORK_QUEUES,
  workQueue,
  wmsViewHashState,
  omsViewHashState,
  type ApplicationModule,
  type OrderListRow,
  type ProductListRow,
  type VerifiedInventoryLink,
} from './list-queries';

const titles = {
  oms: 'OMS · Order Fulfilment Management',
  wms: 'WMS · Warehouse & Inventory Management',
  pim: 'PIM · Product Information Management',
  sales: 'Sales Dashboard',
};
const searches = {
  oms: 'Order number or ID (exact match)',
  wms: 'SKU (exact match)',
  pim: 'Product key, ID or SKU (exact match)',
  sales: 'Order number or ID (exact match)',
};
type ListRow = OrderListRow | ProductListRow | Inventory;

function orderAmount(price?: OrderListRow['totalPrice']): string {
  if (!price || !Number.isFinite(price.centAmount)) return '—';
  const digits = price.fractionDigits ?? 2;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: price.currencyCode,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(price.centAmount / 10 ** digits);
  } catch {
    return '—';
  }
}

function ResourceList({
  module,
  onSelect,
  onCreateOrder,
}: {
  module: ApplicationModule;
  onSelect: (value: string) => void;
  onCreateOrder?: () => void;
}) {
  const api = useCommerceApi();
  const location = useLocation();
  const history = useHistory();
  const query = readHashState(location);
  const search = query.get('q') || '';
  const page = pageFromQuery(query.get('page'));
  const filter = workQueue(module, query.get('filter'));
  const [draft, setDraft] = React.useState(search);
  const [rows, setRows] = useState<ListRow[]>([]);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setDraft(search);
    setFormError('');
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRows([]);
    setHasNext(false);
    (async () => {
      try {
        const result = await api<{results: Array<Product & {key?: string}> | Inventory[] | OrderListRow[]}>(
          buildListQuery(module, search, page, filter)
        );
        if (!Array.isArray(result.results)) throw new Error('The platform returned an invalid list. Refresh to retry.');
        const selected = result.results.slice(0, PAGE_SIZE);
        const mapped: ListRow[] =
          module === 'oms'
            ? (selected as OrderListRow[]).map(orderListRow)
            : module === 'pim'
              ? (selected as Array<Product & {key?: string}>).map(productListRow)
              : (selected as Inventory[]).map(inventoryListRow);
        if (active) {
          setRows(mapped);
          setHasNext(result.results.length > PAGE_SIZE);
        }
      } catch (cause) {
        if (active) setError(errorMessage(cause));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [api, module, search, page, filter, reload]);

  function updateSearch() {
    try {
      const next = new URLSearchParams();
      const term = normalizeSearch(draft);
      if (filter !== 'all') next.set('filter', filter);
      if (term) next.set('q', term);
      setFormError('');
      history.push(hashLocation(location.pathname, next));
      if (term === search && page === 0) setReload(value => value + 1);
    } catch (cause) {
      setFormError(errorMessage(cause));
    }
  }
  function changePage(nextPage: number) {
    const next = listHashState(location, module);
    if (nextPage) next.set('page', String(nextPage));
    else next.delete('page');
    history.push(hashLocation(location.pathname, next));
  }

  const columns =
    module === 'oms'
      ? [
          {key: 'order', label: 'Order No'},
          {key: 'store', label: 'Source Store'},
          {key: 'customerType', label: 'Customer Type'},
          {key: 'warehouse', label: 'Warehouse'},
          {key: 'delivery', label: 'Delivery Method'},
          {key: 'payment', label: 'Payment Status'},
          {key: 'state', label: 'Order / Shipment Status'},
          {key: 'amount', label: 'Order Total'},
          {key: 'open', label: 'Action'},
        ]
      : module === 'pim'
        ? [
            {key: 'product', label: 'Product'},
            {key: 'sku', label: 'SKU / Variants'},
            {key: 'published', label: 'Published Status'},
            {key: 'quality', label: 'Quality Checks'},
            {key: 'open', label: 'Action'},
          ]
        : [
            {key: 'sku', label: 'SKU'},
            {key: 'channel', label: 'Supply Channel'},
            {key: 'stock', label: 'On-stock'},
            {key: 'available', label: 'Available'},
            {key: 'open', label: 'Action'},
          ];

  const sectionTitle =
    module === 'oms' ? 'Order Fulfilment Queue' : module === 'pim' ? 'Catalog Products' : 'Supply-Channel Inventory Entries';

  return (
    <Section
      title={sectionTitle}
      subtitle={`Native commercetools records, newest first · up to ${PAGE_SIZE} records per page`}
      actions={
        <Spacings.Inline>
          {module === 'oms' && onCreateOrder && (
            <PrimaryButton label="Create Order (Search & Filter)" onClick={onCreateOrder} />
          )}
          <SecondaryButton label="Refresh List" isDisabled={loading} onClick={() => setReload(value => value + 1)} />
        </Spacings.Inline>
      }
    >
      <form
        onSubmit={event => {
          event.preventDefault();
          updateSearch();
        }}
      >
        <Spacings.Stack scale="m">
          <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12}}>
            <SelectField
              name="work-queue"
              title="Work Queue"
              value={filter}
              options={WORK_QUEUES[module]}
              onChange={event => {
                const next = listHashState(location, module);
                next.delete('page');
                const value = workQueue(module, String(event.target.value));
                if (value === 'all') next.delete('filter');
                else next.set('filter', value);
                history.push(hashLocation(location.pathname, next));
              }}
            />
            <TextField name="resource-search" title={searches[module]} value={draft} onChange={event => setDraft(event.target.value)} />
          </div>
          <Spacings.Inline>
            <PrimaryButton type="submit" label="Search" isDisabled={loading} />
            <SecondaryButton
              label="Clear Search"
              isDisabled={loading || (!search && !draft)}
              onClick={() => {
                const next = listHashState(location, module);
                next.delete('q');
                next.delete('page');
                setDraft('');
                setFormError('');
                history.push(hashLocation(location.pathname, next));
                if (!search && page === 0) setReload(value => value + 1);
              }}
            />
          </Spacings.Inline>
        </Spacings.Stack>
      </form>
      <Notice error={formError || error} />
      <Text.Detail>
        Native records, newest first; up to {PAGE_SIZE} records per page.{' '}
        {module === 'pim'
          ? 'Quality checks apply to this page. Open a product to review all changes.'
          : module === 'oms'
            ? 'Customer type, source store and fulfilment details come from the native order. Use Create Order (Search & Filter) above to search by Product Name, filter by Category / Product Type, and auto-split Delivery Orders.'
            : 'Each row is one SKU / Supply Channel inventory entry.'}
      </Text.Detail>
      {loading ? (
        <LoadingSpinner />
      ) : error ? (
        <ContentNotification type="warning">
          The list could not be read. Refresh to retry; current results are unknown.
        </ContentNotification>
      ) : rows.length ? (
        <DataTable<ListRow>
          isCondensed
          rows={rows}
          columns={columns}
          itemRenderer={(row, column) => {
            if (module === 'oms') {
              const order = row as OrderListRow;
              if (column.key === 'order') {
                return (
                  <span>
                    <strong>{order.orderNumber || 'No order number'}</strong>
                    <br />
                    <small style={{color: '#667085'}}>{order.id}</small>
                  </span>
                );
              }
              if (column.key === 'created') return order.createdAt?.slice(0, 10) || '—';
              if (column.key === 'store') return order.sourceStore || 'Not assigned';
              if (column.key === 'customerType') return order.customerType || 'Guest';
              if (column.key === 'warehouse') return order.warehouses || 'Not recorded';
              if (column.key === 'delivery') return order.deliveryMethods || 'Not recorded';
              if (column.key === 'payment') {
                return <StatusPill label={order.paymentState || 'Not recorded'} tone={order.paymentState === 'Paid' ? 'success' : 'neutral'} />;
              }
              if (column.key === 'state') return `${order.orderState || '—'} / ${order.shipmentState || '—'}`;
              if (column.key === 'amount') return <strong>{orderAmount(order.totalPrice)}</strong>;
              return <SecondaryButton label="View Fulfilment" onClick={() => onSelect(order.id)} />;
            }
            if (module === 'pim') {
              const product = row as ProductListRow;
              if (column.key === 'product') {
                return (
                  <span>
                    <strong>{product.name}</strong>
                    <br />
                    <CodeBadge>{product.key || product.id}</CodeBadge>
                  </span>
                );
              }
              if (column.key === 'sku') {
                return (
                  <span>
                    {product.skus.slice(0, 3).join(' · ') || 'No SKU'}
                    {product.skus.length > 3 ? ' …' : ''}
                    <br />
                    <small style={{color: '#667085'}}>{product.variantCount} variants</small>
                  </span>
                );
              }
              if (column.key === 'published') {
                return (
                  <span style={{display: 'inline-flex', gap: 6, flexWrap: 'wrap'}}>
                    <StatusPill label={product.published ? 'Published' : 'Unpublished'} tone={product.published ? 'success' : 'warning'} />
                    {product.hasStagedChanges && <StatusPill label="Staged changes" tone="info" />}
                  </span>
                );
              }
              if (column.key === 'quality') {
                return product.errorCount || product.warningCount ? (
                  <StatusPill
                    label={`${product.errorCount} blocking issues · ${product.warningCount} warnings`}
                    tone={product.errorCount ? 'critical' : 'warning'}
                  />
                ) : (
                  <StatusPill label="Checks passed" tone="success" />
                );
              }
              return <SecondaryButton label="Quality & Publishing" onClick={() => onSelect(product.id)} />;
            }
            const entry = row as Inventory;
            if (column.key === 'sku') return <CodeBadge>{entry.sku}</CodeBadge>;
            if (column.key === 'channel') {
              return (
                entry.supplyChannel?.obj?.key ||
                (entry.supplyChannel?.obj?.name ? localized(entry.supplyChannel.obj.name) : entry.supplyChannel?.id) ||
                'No Supply Channel'
              );
            }
            if (column.key === 'stock') return entry.quantityOnStock;
            if (column.key === 'available') return entry.availableQuantity;
            return <SecondaryButton label="Manage SKU" onClick={() => onSelect(entry.sku)} />;
          }}
        />
      ) : (
        <ContentNotification type="info">
          {page > 0
            ? 'No records on this page. Return to the previous page or search again.'
            : search
              ? 'No exact match. Check the identifier and selected work queue.'
              : filter !== 'all'
                ? 'No matching records in this queue.'
                : 'There are no records of this type in the project.'}
        </ContentNotification>
      )}
      <Spacings.Inline alignItems="center">
        <SecondaryButton label="Previous" isDisabled={loading || page === 0} onClick={() => changePage(page - 1)} />
        <Text.Body>
          Page {page + 1}
          {!loading && !error ? ` · ${rows.length} records` : ''}
        </Text.Body>
        <SecondaryButton
          label="Next"
          isDisabled={loading || Boolean(error) || !hasNext || page >= MAX_PAGE}
          onClick={() => changePage(page + 1)}
        />
      </Spacings.Inline>
      {page >= MAX_PAGE && (
        <ContentNotification type="info">
          The platform page limit has been reached. Use an exact identifier to narrow the search.
        </ContentNotification>
      )}
    </Section>
  );
}

function VerifiedProductInventoryLinks({sku, project}: {sku: string; project: string}) {
  const api = useCommerceApi();
  const [links, setLinks] = React.useState<VerifiedInventoryLink[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setLinks([]);
    (async () => {
      try {
        const result = await api<{results: Product[]}>(skuProductQuery(sku));
        if (!Array.isArray(result.results)) throw new Error('The product lookup returned an invalid response.');
        const found = verifiedInventoryLinks(result.results, sku, project, window.location.origin);
        if (active) setLinks(found);
      } catch (cause) {
        if (active) setError(errorMessage(cause));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [api, sku, project, retry]);
  return (
    <React.Fragment>
      {loading ? (
        <Text.Detail>Checking the native product and variant for this SKU…</Text.Detail>
      ) : error ? (
        <Spacings.Stack scale="s">
          <Notice error={`Product lookup failed: ${error}`} />
          <SecondaryButton label="Retry product lookup" onClick={() => setRetry(value => value + 1)} />
        </Spacings.Stack>
      ) : links.length ? (
        <Spacings.Inline>
          {links.map(link => (
            <NativeLink key={link.id} url={link.url} label={link.label} />
          ))}
        </Spacings.Inline>
      ) : (
        <Text.Detail>No native product variant was found for this SKU. Inventory can exist independently of a product.</Text.Detail>
      )}
    </React.Fragment>
  );
}

function ApplicationWorkspace({
  module,
  project,
  canManage,
  canEditPrices,
  canPublish,
  inventoryPolicy,
}: {
  module: ApplicationModule;
  project: string;
  canManage: boolean;
  canEditPrices: boolean;
  canPublish: boolean;
  inventoryPolicy: InventoryOperatorPolicy;
}) {
  const location = useLocation();
  const history = useHistory();
  const [qualitySnapshot, setQualitySnapshot] = useState<QualityScan>({checked: 0, rows: [], complete: false, limited: false});
  const query = readHashState(location);
  const selected = query.get(module === 'wms' ? 'sku' : 'record') || '';
  const wmsView =
    query.get('view') === 'products'
      ? 'products'
      : query.get('view') === 'transfer'
        ? 'transfer'
        : query.get('view') === 'count'
          ? 'count'
          : 'inventory';

  const wmsTabs =
    module === 'wms' ? (
      <SubNavTabs
        label="WMS Workspace Views"
        value={wmsView}
        options={[
          {value: 'products', label: 'Product Operations'},
          {value: 'inventory', label: 'Inventory'},
          {value: 'transfer', label: 'Stock Transfers'},
          {value: 'count', label: 'Stock Counts'},
        ]}
        onChange={view => {
          const next = wmsViewHashState(location, view);
          history.push(hashLocation(location.pathname, next));
        }}
      />
    ) : null;

  const pimView = query.get('view') === 'quality' ? 'quality' : 'list';
  const omsView = query.get('view') === 'create' ? 'create' : 'queue';
  const omsTabs =
    module === 'oms' ? (
      <SubNavTabs
        label="OMS Workspace Views"
        value={omsView}
        options={[
          {value: 'queue', label: 'Order Fulfilment Queue'},
          {value: 'create', label: 'Create Order (Store Catalog)'},
        ]}
        onChange={view => {
          const next = omsViewHashState(location, view);
          history.push(hashLocation(location.pathname, next));
        }}
      />
    ) : null;
  const pimTabs =
    module === 'pim' ? (
      <SubNavTabs
        label="PIM Workspace Views"
        value={pimView}
        options={[
          {value: 'list', label: 'Product List'},
          {value: 'quality', label: 'Catalog Quality'},
        ]}
        onChange={view => {
          const next = listHashState(location, module);
          if (view === 'quality') {
            next.set('view', 'quality');
            next.delete('page');
          } else {
            next.delete('view');
          }
          history.push(hashLocation(location.pathname, next));
        }}
      />
    ) : null;

  function back() {
    history.push(hashLocation(location.pathname, listHashState(location, module)));
  }
  function select(value: string) {
    const next = listHashState(location, module);
    next.set(module === 'wms' ? 'sku' : 'record', value);
    history.push(hashLocation(location.pathname, next));
  }

  if (module === 'sales') {
    return (
      <SalesDashboardPanel
        allowedStores={
          inventoryPolicy.activeRoleView === 'hk-property'
            ? ['rosewood-hk']
            : inventoryPolicy.activeRoleView === 'munich-property'
              ? ['rosewood-munich']
              : undefined
        }
      />
    );
  }
  if (module === 'wms' && wmsView === 'products') {
    return (
      <Spacings.Stack scale="l">
        {wmsTabs}
        <ProductOperationsWorkbench project={project} canManage={canManage} inventoryPolicy={inventoryPolicy} />
      </Spacings.Stack>
    );
  }
  if (module === 'wms' && (wmsView === 'transfer' || wmsView === 'count')) {
    return (
      <Spacings.Stack scale="l">
        {wmsTabs}
        <WmsWorkflows key={wmsView} canManage={canManage} mode={wmsView} inventoryPolicy={inventoryPolicy} />
      </Spacings.Stack>
    );
  }
  if (!selected) {
    return (
      <Spacings.Stack scale="l">
        {wmsTabs}
        {omsTabs}
        {pimTabs}
        {module === 'pim' && pimView === 'quality' ? (
          <QualityWorkbench canManage={canManage} onSelect={select} snapshot={qualitySnapshot} onSnapshot={setQualitySnapshot} />
        ) : module === 'wms' && wmsView === 'inventory' ? (
          <WmsInventoryMatrix onSelect={select} />
        ) : module === 'oms' && omsView === 'create' ? (
          <OmsOrderCreator
            canManage={canManage}
            inventoryPolicy={inventoryPolicy}
            onOrderCreated={orderId => {
              const next = new URLSearchParams();
              next.set('record', orderId);
              history.push(hashLocation(location.pathname, next));
            }}
          />
        ) : (
          <ResourceList
            module={module}
            onSelect={select}
            {...(module === 'oms'
              ? {
                  onCreateOrder: () => {
                    const next = omsViewHashState(location, 'create');
                    history.push(hashLocation(location.pathname, next));
                  },
                }
              : {})}
          />
        )}
      </Spacings.Stack>
    );
  }

  let valid = true;
  try {
    valid = module === 'wms' ? normalizeSearch(selected) === selected : isResourceId(selected);
  } catch {
    valid = false;
  }

  return (
    <React.Fragment>
      <Spacings.Stack scale="l">
        {wmsTabs}
        <Spacings.Inline>
          <SecondaryButton label="Back to List" onClick={back} />
        </Spacings.Inline>
        {!valid ? (
          <ContentNotification type="error">
            The resource identifier is invalid. Return to the list and select it again.
          </ContentNotification>
        ) : module === 'oms' ? (
          <OrderPanel
            key={selected}
            id={selected}
            canManage={canManage}
            roleOverride={inventoryPolicy.activeRoleView}
            nativeUrl={nativeEntityUrl(project, 'orders', selected, window.location.origin)}
          />
        ) : module === 'pim' ? (
          <ProductPanel
            key={selected}
            id={selected}
            canManage={canManage}
            canEditPrices={canEditPrices}
            canPublish={canPublish}
            inventoryPolicy={inventoryPolicy}
            nativeUrl={nativeEntityUrl(project, 'products', selected, window.location.origin)}
            mode="pim"
          />
        ) : (
          <Section title={`SKU · ${selected}`} subtitle="Supply-channel stock balances and product linkage">
            <VerifiedProductInventoryLinks sku={selected} project={project} />
            <InventoryPanel key={selected} sku={selected} canManage={canManage} {...inventoryPolicy} />
          </Section>
        )}
      </Spacings.Stack>
    </React.Fragment>
  );
}

export default function ApplicationRoutes() {
  const {project, entryPoint, isProjectAdmin, dataFences} = useApplicationContext(context => ({
    project: context.project?.key,
    entryPoint: context.environment.entryPointUriPath || '',
    isProjectAdmin: Boolean(context.project?.isUserAdminOfCurrentProject),
    dataFences: (context as unknown as {dataFences?: Record<string, unknown> | null}).dataFences,
  }));
  const [roleOverride, setRoleOverride] = useState<OperatorRoleView | null>(() => readStoredOperatorRoleView());
  const selectRole = (next: OperatorRoleView) => {
    setRoleOverride(next);
    writeStoredOperatorRoleView(next);
  };
  const inventoryPolicy = resolveInventoryOperatorPolicy({isProjectAdmin, dataFences, roleOverride});
  const permissions = entryPointUriPathToPermissionKeys(entryPoint || 'unknown-application', ['price-editing', 'publishing']);
  const canView = useIsAuthorized({demandedPermissions: [permissions.View]});
  const canManage = useIsAuthorized({demandedPermissions: [permissions.Manage]});
  const canEditPrices = useIsAuthorized({demandedPermissions: [permissions.ManagePriceEditing]});
  const canPublish = useIsAuthorized({demandedPermissions: [permissions.ManagePublishing]});
  const module = applicationModule(entryPoint);
  return (
    <React.Fragment>
      <InfoMainPage
        title={module ? titles[module] : 'Operations'}
        subtitle={project ? `Project: ${project} · Live commercetools data, using your Merchant Center permissions.` : undefined}
      >
        <Spacings.Stack scale="l">
          {!module || !project ? (
            <ContentNotification type="error">
              The application or project context is unavailable. Reopen OMS, WMS or Sales Dashboard from the Merchant Center menu.
            </ContentNotification>
          ) : !canView ? (
            <ContentNotification type="error">
              Your team does not have View permission for this application. Contact your Merchant Center administrator.
            </ContentNotification>
          ) : (
            <React.Fragment>
              {(module === 'wms' || module === 'pim' || module === 'oms' || module === 'sales') && (
                <OperatorRoleSwitcher policy={inventoryPolicy} onSelectRole={selectRole} />
              )}
              {!canManage && module !== 'sales' && (
                <ContentNotification type="info">
                  Read-only access. Saving requires View and edit permission for this application.
                </ContentNotification>
              )}
              <ApplicationWorkspace
                key={`${project}/${entryPoint}`}
                module={module}
                project={project}
                canManage={canManage}
                canEditPrices={canEditPrices}
                canPublish={canPublish}
                inventoryPolicy={inventoryPolicy}
              />
            </React.Fragment>
          )}
        </Spacings.Stack>
      </InfoMainPage>
    </React.Fragment>
  );
}
