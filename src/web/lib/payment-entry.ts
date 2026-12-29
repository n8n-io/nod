import type { ComponentType } from 'react';

export type PaymentEntryProps = { id: string; embedded?: boolean; onClose?(): void };

let view: ComponentType<PaymentEntryProps> | undefined;

export function setPaymentEntry(next: ComponentType<PaymentEntryProps>) {
  view = next;
}

export function paymentEntry() {
  if (!view) throw new Error('The payment page was not handed to the private entry.');
  return view;
}
