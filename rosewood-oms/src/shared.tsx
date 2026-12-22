import React, {type ReactNode} from 'react';
import Spacings from '@commercetools-uikit/spacings';
import Text from '@commercetools-uikit/text';
import SecondaryButton from '@commercetools-uikit/secondary-button';
import {ContentNotification} from '@commercetools-uikit/notifications';
import type {InventoryOperatorPolicy, OperatorRoleView} from './inventory-adjustment';

export function Notice({error,message}:{error?:string;message?:string}) {
  return <React.Fragment>{error && <ContentNotification type="error">{error}</ContentNotification>}{message && <ContentNotification type="success">{message}</ContentNotification>}</React.Fragment>;
}
export function Section({title,children}:{title:string;children:ReactNode}) {
  return <section style={{borderTop:'1px solid #d9dce3',paddingTop:16}}><Spacings.Stack scale="m"><Text.Subheadline as="h4">{title}</Text.Subheadline>{children}</Spacings.Stack></section>;
}
export function NativeLink({url,label}:{url:string;label:string}) {
  return <a href={url} target="_blank" rel="noopener noreferrer">{label} ↗</a>;
}
export function OperatorRoleSwitcher({policy,onSelectRole}:{policy?:InventoryOperatorPolicy;onSelectRole:(role:OperatorRoleView)=>void}) {
  if (!policy?.canSwitchRoleView) return null;
  const active = policy.activeRoleView || 'global';
  return <div style={{border:'1px solid #d9dce3',borderRadius:6,padding:'10px 14px',background:'#f8f9fb'}}>
    <Spacings.Stack scale="xs">
      <Text.Detail><strong>Role Governance View（单账号多角色演示切换）</strong> · 当前生效视角：<strong>{policy.roleLabel || 'Global Admin'}</strong></Text.Detail>
      <Spacings.Inline alignItems="center">
        <SecondaryButton label="Global Admin（全球管理员）" isDisabled={active==='global'} onClick={()=>onSelectRole('global')}/>
        <SecondaryButton label="HK Property Admin（香港酒店管理员 · rosewood-hk）" isDisabled={active==='hk-property'} onClick={()=>onSelectRole('hk-property')}/>
        <SecondaryButton label="Munich Property Admin（慕尼黑酒店管理员 · rosewood-munich）" isDisabled={active==='munich-property'} onClick={()=>onSelectRole('munich-property')}/>
      </Spacings.Inline>
    </Spacings.Stack>
  </div>;
}
