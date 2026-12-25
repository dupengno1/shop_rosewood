import {useCallback} from 'react';
import {useAsyncDispatch, actions} from '@commercetools-frontend/sdk';
import {MC_API_PROXY_TARGETS} from '@commercetools-frontend/constants';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import {validateCommerceRequest} from './api-policy';

export function useCommerceApi() {
  const dispatch = useAsyncDispatch();
  const projectKey = useApplicationContext(context => context.project?.key);
  return useCallback(async <T,>(path: string, payload?: unknown): Promise<T> => {
    if (!projectKey) throw new Error('Merchant Center project context is unavailable. Reopen this page.');
    validateCommerceRequest(path,payload);
    const request = {mcApiProxyTarget: MC_API_PROXY_TARGETS.COMMERCETOOLS_PLATFORM,
      uri: `/${encodeURIComponent(projectKey)}/${path}`};
    return await dispatch(payload === undefined ? actions.get(request) : actions.post({...request, payload})) as T;
  }, [dispatch, projectKey]);
}

export type Localized = Record<string, string>;
export type PriceReference={id:string;typeId?:string;obj?:{key?:string;name?:Localized|string}};
export type EmbeddedPrice={id?:string;key?:string;value?:{type?:string;centAmount?:number;currencyCode?:string;fractionDigits?:number};country?:string;channel?:PriceReference;customerGroup?:PriceReference;validFrom?:string;validUntil?:string;[key:string]:unknown};
export type Variant = {id:number;sku?:string;images?:{url:string}[];prices?:EmbeddedPrice[];attributes?:{name:string;value:unknown}[]};
export type ProductData = {name?:Localized;description?:Localized;slug?:Localized;masterVariant:Variant;variants:Variant[];[key:string]:unknown};
export type Product = {id:string;key?:string;version:number;priceMode?:string;productType?:{id:string;obj?:{key?:string;name?:string}};masterData:{current:ProductData;staged:ProductData;hasStagedChanges:boolean;published:boolean}};
export type Parcel = {id:string;trackingData?:{trackingId?:string;carrier?:string};items?:{id:string;quantity:number}[]};
export type Delivery = {id:string;key?:string;createdAt?:string;items:{id:string;quantity:number}[];parcels:Parcel[]};
export type Order = {id:string;version:number;createdAt?:string;orderNumber?:string;orderState?:string;shippingMode?:string;inventoryMode?:string;
  country?:string;
  cart?:{typeId?:string;id:string};
  customerId?:string;customerEmail?:string;paymentState?:string;shipmentState?:string;
  shippingAddress?:{firstName?:string;lastName?:string;country?:string;state?:string;city?:string};billingAddress?:{firstName?:string;lastName?:string;country?:string;state?:string;city?:string};
  store?:{key?:string;id?:string;obj?:{key?:string}};custom?:{fields:Record<string,unknown>};
  paymentInfo?:{payments:Array<{id:string;obj?:{paymentMethodInfo?:{method?:string;name?:Localized}}}>};
  totalPrice?:{centAmount:number;currencyCode:string;fractionDigits?:number};
  returnInfo?:{items:{id?:string;key?:string;lineItemId?:string;customLineItemId?:string;quantity:number;shipmentState?:string;paymentState?:string}[]}[];
  lineItems:{id:string;key?:string;name:Localized;quantity:number;inventoryMode?:string;supplyChannel?:{id:string;obj?:{key?:string;name?:Localized}};distributionChannel?:{id:string};variant?:{sku?:string;attributes?:{name:string;value:unknown}[]};custom?:{type:{id:string};fields:Record<string,unknown>}}[];
  customLineItems:{id:string;key?:string;name:Localized;quantity:number;custom?:{type:{id:string};fields:Record<string,unknown>}}[];
  shippingInfo?:{deliveries:Delivery[];shippingMethodName?:string};shipping?:{shippingKey:string;shippingInfo?:{deliveries:Delivery[];shippingMethodName?:string}}[]};
export type Inventory = {id:string;version:number;sku:string;quantityOnStock:number;availableQuantity:number;
  custom?:{type:{id:string};fields:Record<string,unknown>};
  supplyChannel?:{id:string;obj?:{key?:string;name?:Localized}}};
export const localized = (value?:Localized) => value?.en || value?.['en-US'] || Object.values(value || {}).find(text=>text?.trim()) || '—';
