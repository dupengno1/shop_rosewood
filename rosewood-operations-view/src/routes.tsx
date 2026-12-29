import React, {useState} from 'react';
import {useCustomViewContext} from '@commercetools-frontend/application-shell-connectors';
import {computeCustomViewPermissionsKeys} from '@commercetools-frontend/application-config/ssr';
import {useIsAuthorized} from '@commercetools-frontend/permissions';
import {ContentNotification} from '@commercetools-uikit/notifications';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import {parseHostUrl} from './domain';
import ProductPanel from './product-panel';
import OrderPanel from './order-panel';
import InventoryPanel from './inventory-panel';
import {
  readStoredOperatorRoleView,
  resolveInventoryOperatorPolicy,
  writeStoredOperatorRoleView,
  type OperatorRoleView,
} from './inventory-adjustment';
import {CodeBadge, OperatorRoleSwitcher, Section, StatusPill, WorkspaceBanner} from './shared';

const permissions = computeCustomViewPermissionsKeys(['price-editing', 'publishing']);

function supportDiagnosticPath(hostUrl: string): string | null {
  try {
    const url = new URL(hostUrl);
    return url.searchParams.get('opsDebug') === '1' ? url.pathname : null;
  } catch {
    return null;
  }
}

export default function Routes() {
  const {hostUrl, projectKey, customViewConfig, isProjectAdmin, dataFences} = useCustomViewContext(context => ({
    hostUrl: context.hostUrl,
    projectKey: context.project?.key,
    customViewConfig: context.customViewConfig,
    isProjectAdmin: Boolean(context.project?.isUserAdminOfCurrentProject),
    dataFences: (context as unknown as {dataFences?: Record<string, unknown> | null}).dataFences,
  }));
  const [roleOverride, setRoleOverride] = useState<OperatorRoleView | null>(() => readStoredOperatorRoleView());
  const selectRole = (next: OperatorRoleView) => {
    setRoleOverride(next);
    writeStoredOperatorRoleView(next);
  };
  const canManage = useIsAuthorized({demandedPermissions: [permissions.Manage]});
  const canEditPrices = useIsAuthorized({demandedPermissions: [permissions.ManagePriceEditing]});
  const canPublish = useIsAuthorized({demandedPermissions: [permissions.ManagePublishing]});
  const inventoryPolicy = resolveInventoryOperatorPolicy({isProjectAdmin, dataFences, roleOverride});
  const context = parseHostUrl(hostUrl || '', projectKey || '');
  const diagnosticPath = supportDiagnosticPath(hostUrl || '');
  return (
    <React.Fragment>
      <Spacings.Stack scale="l">
        <WorkspaceBanner
          title="Rosewood Operations · Merchant Center Governance"
          subtitle="Live commercetools catalog, assortment, fulfilment, and hybrid warehouse controls"
          badge={projectKey ? <StatusPill label={projectKey} tone="neutral" /> : undefined}
        />
        {(context.kind === 'product' || context.kind === 'order') && (
          <OperatorRoleSwitcher policy={inventoryPolicy} onSelectRole={selectRole} />
        )}
        {diagnosticPath && (
          <Section title="Support Diagnostics" subtitle="Registered configuration supplied by the Merchant Center Custom View context">
            <Text.Detail>
              Custom View ID: <CodeBadge>{customViewConfig.id}</CodeBadge>
            </Text.Detail>
            <Text.Detail>Native page path: {diagnosticPath}</Text.Detail>
            <Text.Detail>Current locator: not supplied by the official SDK context.</Text.Detail>
            <Text.Detail>Registered entry points ({customViewConfig.locators.length}):</Text.Detail>
            <ul>
              {customViewConfig.locators.map(locator => (
                <li key={locator}>
                  <CodeBadge>{locator}</CodeBadge>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {!canManage && (
          <ContentNotification type="info">
            Read-only access. Saving requires View and edit permission for this Custom View.
          </ContentNotification>
        )}
        {context.kind === 'product' && context.inventoryId ? (
          <Section title="WMS · Inventory Record" subtitle="Single supply-channel inventory entry governance">
            <InventoryPanel key={context.inventoryId} entryId={context.inventoryId} canManage={canManage} {...inventoryPolicy} />
          </Section>
        ) : context.kind === 'product' && context.id ? (
          <ProductPanel
            key={`${context.id}:${context.variantId || ''}:${context.storeKey || ''}`}
            id={context.id}
            variantId={context.variantId}
            hostStoreKey={context.storeKey}
            nativeUrl={context.nativeUrl || hostUrl}
            canManage={canManage}
            canEditPrices={canEditPrices}
            canPublish={canPublish}
            inventoryPolicy={inventoryPolicy}
          />
        ) : context.kind === 'order' && context.id ? (
          <OrderPanel
            key={context.id}
            id={context.id}
            nativeUrl={context.nativeUrl || hostUrl}
            canManage={canManage}
            roleOverride={inventoryPolicy.activeRoleView}
          />
        ) : (
          <ContentNotification type="info">
            Open this panel from a product, variant inventory or order details page.
          </ContentNotification>
        )}
      </Spacings.Stack>
    </React.Fragment>
  );
}
