import type { Invoice } from '@hospitalos/contracts';

/** Discounts, refunds and voids are added in W5 (Finance). Renders nothing until then. */
export function InvoiceAdjustments(_props: { invoice: Invoice; onChanged: () => void }) {
  return null;
}
