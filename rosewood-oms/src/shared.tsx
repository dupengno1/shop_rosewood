import React, {type CSSProperties, type ReactNode} from 'react';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import {ContentNotification} from '@commercetools-uikit/notifications';
import type {InventoryOperatorPolicy, OperatorRoleView} from './inventory-adjustment';

export type PillTone = 'success' | 'warning' | 'critical' | 'info' | 'neutral' | 'brand';

const PILL_STYLES: Record<PillTone, {background: string; color: string; border: string; dot: string}> = {
  success: {background: '#ecfdf3', color: '#027a48', border: '#abefc6', dot: '#12b76a'},
  warning: {background: '#fffaeb', color: '#b54708', border: '#fedf89', dot: '#f79009'},
  critical: {background: '#fef3f2', color: '#b42318', border: '#fecdca', dot: '#f04438'},
  info: {background: '#eff8ff', color: '#175cd3', border: '#b2ddff', dot: '#2e90fa'},
  neutral: {background: '#f2f4f7', color: '#344054', border: '#e4e7ec', dot: '#667085'},
  brand: {background: '#f8f1f3', color: '#602c3d', border: '#e5cdd4', dot: '#602c3d'},
};

export function StatusPill({
  label,
  tone = 'neutral',
  withDot = false,
}: {
  label: string;
  tone?: PillTone;
  withDot?: boolean;
}) {
  const palette = PILL_STYLES[tone] || PILL_STYLES.neutral;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 9px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        lineHeight: '18px',
        background: palette.background,
        color: palette.color,
        border: `1px solid ${palette.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {withDot && (
        <span
          aria-hidden="true"
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: palette.dot,
            flexShrink: 0,
          }}
        />
      )}
      {label}
    </span>
  );
}

export function CodeBadge({children}: {children: ReactNode}) {
  return (
    <code
      style={{
        display: 'inline-block',
        padding: '2px 7px',
        borderRadius: 5,
        fontSize: 12,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        background: '#f2f4f7',
        border: '1px solid #e4e7ec',
        color: '#1d2939',
        fontWeight: 500,
      }}
    >
      {children}
    </code>
  );
}

export function KeyValueGrid({
  items,
  minColumnWidth = 175,
}: {
  items: Array<{label: string; value: ReactNode}>;
  minColumnWidth?: number;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fit, minmax(${minColumnWidth}px, 1fr))`,
        gap: '12px 16px',
        padding: '12px 14px',
        background: '#f9fafb',
        border: '1px solid #eaecf0',
        borderRadius: 8,
      }}
    >
      {items.map(item => (
        <div key={item.label} style={{minWidth: 0}}>
          <div
            style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: 0.45,
              color: '#667085',
              marginBottom: 4,
            }}
          >
            {item.label}
          </div>
          <div style={{fontSize: 13, color: '#101828', fontWeight: 500, overflowWrap: 'anywhere'}}>
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}

export function KpiStrip({
  items,
}: {
  items: Array<{label: string; value: ReactNode; helper?: string; tone?: 'default' | 'brand'}>;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
        gap: 12,
      }}
    >
      {items.map(item => {
        const isBrand = item.tone === 'brand';
        return (
          <div
            key={item.label}
            style={{
              padding: '12px 14px',
              borderRadius: 8,
              background: isBrand ? '#38212a' : '#f9fafb',
              border: isBrand ? '1px solid #38212a' : '1px solid #eaecf0',
              color: isBrand ? '#ffffff' : '#101828',
            }}
          >
            <div style={{fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4, color: isBrand ? '#e6cda5' : '#667085'}}>
              {item.label}
            </div>
            <div style={{fontSize: 20, fontWeight: 700, marginTop: 4, lineHeight: 1.25}}>
              {item.value}
            </div>
            {item.helper && (
              <div style={{fontSize: 11, color: isBrand ? '#dfd0c2' : '#667085', marginTop: 3}}>
                {item.helper}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SubNavTabs<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{value: T; label: string; count?: number}>;
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 6,
        padding: 4,
        background: '#f2f4f7',
        border: '1px solid #e4e7ec',
        borderRadius: 8,
      }}
    >
      {options.map(option => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 6,
              border: selected ? '1px solid #d0d5dd' : '1px solid transparent',
              background: selected ? '#ffffff' : 'transparent',
              color: selected ? '#101828' : '#475467',
              fontSize: 13,
              fontWeight: selected ? 600 : 500,
              cursor: selected ? 'default' : 'pointer',
              boxShadow: selected ? '0 1px 2px rgba(16, 24, 40, 0.06)' : 'none',
            }}
          >
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '0 6px',
                  borderRadius: 999,
                  background: selected ? '#f8f1f3' : '#e4e7ec',
                  color: selected ? '#602c3d' : '#475467',
                }}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function WorkspaceBanner({
  title,
  subtitle,
  badge,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        padding: '14px 18px',
        borderRadius: 10,
        background: '#38212a',
        color: '#ffffff',
        borderBottom: '3px solid #c79f6d',
      }}
    >
      <div>
        <div style={{fontSize: 16, fontWeight: 600, letterSpacing: 0.4}}>{title}</div>
        {subtitle && <div style={{fontSize: 12, color: '#e6cda5', marginTop: 3}}>{subtitle}</div>}
      </div>
      {badge && <div>{badge}</div>}
    </div>
  );
}

export function Notice({error, message}: {error?: string; message?: string}) {
  return (
    <React.Fragment>
      {error && <ContentNotification type="error">{error}</ContentNotification>}
      {message && <ContentNotification type="success">{message}</ContentNotification>}
    </React.Fragment>
  );
}

export function Section({
  title,
  subtitle,
  badge,
  actions,
  style,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <section
      style={{
        background: '#ffffff',
        border: '1px solid #e4e7ec',
        borderRadius: 10,
        padding: '18px 20px',
        boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
        ...style,
      }}
    >
      <Spacings.Stack scale="m">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 10,
            borderBottom: '1px solid #f2f4f7',
            paddingBottom: 10,
          }}
        >
          <div style={{minWidth: 0}}>
            <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
              <Text.Subheadline as="h4">{title}</Text.Subheadline>
              {badge}
            </div>
            {subtitle && <div style={{fontSize: 12, color: '#667085', marginTop: 3}}>{subtitle}</div>}
          </div>
          {actions && <div style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap'}}>{actions}</div>}
        </div>
        {children}
      </Spacings.Stack>
    </section>
  );
}

export function NativeLink({url, label}: {url: string; label: string}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 13,
        fontWeight: 600,
        color: '#602c3d',
        textDecoration: 'none',
        padding: '5px 10px',
        borderRadius: 6,
        border: '1px solid #e5cdd4',
        background: '#fcf9fa',
      }}
    >
      {label} ↗
    </a>
  );
}

const ROLE_OPTIONS: ReadonlyArray<{value: OperatorRoleView; label: string; scopeTag: string}> = [
  {value: 'global', label: 'Global Admin', scopeTag: 'Global Catalog & B2B'},
  {value: 'hk-property', label: 'HK Property Admin', scopeTag: 'rosewood-hk'},
  {value: 'munich-property', label: 'Munich Property Admin', scopeTag: 'rosewood-munich'},
];

export function OperatorRoleSwitcher({
  policy,
  onSelectRole,
}: {
  policy?: InventoryOperatorPolicy;
  onSelectRole: (role: OperatorRoleView) => void;
}) {
  if (!policy?.canSwitchRoleView) return null;
  const active = policy.activeRoleView || 'global';
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        border: '1px solid #e4e7ec',
        borderLeft: '4px solid #602c3d',
        borderRadius: 10,
        padding: '12px 16px',
        background: '#ffffff',
        boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
      }}
    >
      <div style={{minWidth: 200}}>
        <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
          <span style={{fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.45, color: '#344054'}}>
            Role Governance View
          </span>
          <StatusPill label={policy.roleLabel || 'Global Admin'} tone="brand" withDot />
        </div>
        <div style={{fontSize: 12, color: '#667085', marginTop: 3}}>
          Preview Store-scoped catalogue, assortment, and warehouse write boundaries from a single Project Admin session.
        </div>
      </div>

      <div
        role="group"
        aria-label="Operator Role View"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          padding: 4,
          background: '#f2f4f7',
          borderRadius: 8,
          border: '1px solid #e4e7ec',
        }}
      >
        {ROLE_OPTIONS.map(option => {
          const isSelected = active === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectRole(option.value)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 11px',
                borderRadius: 6,
                border: isSelected ? '1px solid #38212a' : '1px solid transparent',
                background: isSelected ? '#38212a' : 'transparent',
                color: isSelected ? '#ffffff' : '#344054',
                fontSize: 12,
                fontWeight: isSelected ? 600 : 500,
                cursor: isSelected ? 'default' : 'pointer',
                transition: 'background 120ms ease',
              }}
            >
              {isSelected && (
                <span
                  aria-hidden="true"
                  style={{width: 6, height: 6, borderRadius: '50%', background: '#c79f6d', flexShrink: 0}}
                />
              )}
              <span>{option.label}</span>
              <span
                style={{
                  fontSize: 11,
                  padding: '0 5px',
                  borderRadius: 4,
                  background: isSelected ? 'rgba(255,255,255,0.16)' : '#e4e7ec',
                  color: isSelected ? '#f5ece0' : '#475467',
                }}
              >
                {option.scopeTag}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
