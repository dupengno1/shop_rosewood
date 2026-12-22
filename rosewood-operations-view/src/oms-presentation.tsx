import React from 'react';
import Text from '@commercetools-uikit/text';
import type {Order} from './api';
import {sourceStore, orderPaymentMethods, orderDeliveryMethods, isSimulatedPaymentSelection} from './operations-data';
import {KeyValueGrid, Section} from './shared';
import {formatOmsMoney} from './oms-money';

export function OrderInformation({order}: {order: Order}) {
  const address = order.shippingAddress || order.billingAddress;
  const items = [
    {label: 'Order Number', value: order.orderNumber || order.id},
    {label: 'Source Store', value: sourceStore(order)},
    {label: 'Customer Name', value: [address?.firstName, address?.lastName].filter(Boolean).join(' ') || 'Not recorded'},
    {label: 'Customer Email', value: order.customerEmail || 'Not recorded'},
    {label: 'Customer Type', value: order.customerId ? 'Registered' : 'Guest'},
    {label: 'Payment Method', value: orderPaymentMethods(order).join(' / ') || 'Not recorded'},
    {label: 'Payment Status', value: order.paymentState || 'Not recorded'},
    {
      label: 'Order Total',
      value: order.totalPrice
        ? formatOmsMoney(order.totalPrice.centAmount, order.totalPrice.currencyCode, order.totalPrice.fractionDigits ?? 2)
        : 'Not recorded',
    },
    {label: 'Delivery Method', value: orderDeliveryMethods(order).join(' / ') || 'Not recorded'},
  ];

  return (
    <React.Fragment>
      <Section title="Order Information" subtitle="Recorded customer, store attribution, payment, and delivery metadata">
        <KeyValueGrid items={items} />
        {isSimulatedPaymentSelection(order) && (
          <Text.Detail>
            Checkout simulation approved the selected test method. This is not evidence of a payment capture; Payment Status above is the
            native order state.
          </Text.Detail>
        )}
        <Text.Detail>These details reflect the information recorded on this order.</Text.Detail>
      </Section>
    </React.Fragment>
  );
}
