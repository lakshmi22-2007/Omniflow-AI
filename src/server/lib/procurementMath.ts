export type PurchaseOrderStatus =
  | 'draft'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export interface PurchaseOrderLineInput {
  orderedQty: number;
  unitCost: number;
  gstRate: number;
}

export interface PurchaseOrderLineComputed {
  orderedQty: number;
  unitCost: number;
  gstRate: number;
  lineSubtotal: number;
  lineTax: number;
  lineTotal: number;
}

export interface PurchaseOrderTotals {
  subtotal: number;
  taxTotal: number;
  grandTotal: number;
  lines: PurchaseOrderLineComputed[];
}

export function addDaysToIsoDate(baseIsoDate: string, daysToAdd: number): string {
  const safeDays = Math.max(0, Math.round(daysToAdd));
  const [y, m, d] = baseIsoDate.split('-').map(Number);
  if (!y || !m || !d) {
    const fallback = new Date();
    fallback.setUTCDate(fallback.getUTCDate() + safeDays);
    return fallback.toISOString().slice(0, 10);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + safeDays);
  return dt.toISOString().slice(0, 10);
}

export function computeExpectedDeliveryDate(orderDateIso: string, leadTimeDays: number): string {
  return addDaysToIsoDate(orderDateIso, leadTimeDays);
}

export function computePaymentDueDate(baseDateIso: string, paymentTermsDays: number): string {
  return addDaysToIsoDate(baseDateIso, paymentTermsDays);
}

export function formatPaymentTerms(paymentTermsDays: number): string {
  const days = Math.max(0, Math.round(paymentTermsDays));
  if (days === 0) return 'Due on Receipt';
  return `Net ${days}`;
}

export function calculatePurchaseOrderTotals(items: PurchaseOrderLineInput[]): PurchaseOrderTotals {
  if (!items.length) {
    throw new Error('Purchase order must contain at least one line item.');
  }

  let subtotal = 0;
  let taxTotal = 0;
  const lines: PurchaseOrderLineComputed[] = items.map((item) => {
    if (!Number.isFinite(item.orderedQty) || item.orderedQty <= 0) {
      throw new Error('Ordered quantity must be greater than zero.');
    }
    if (!Number.isFinite(item.unitCost) || item.unitCost < 0) {
      throw new Error('Unit cost cannot be negative.');
    }
    const safeGst = Math.max(0, Math.min(28, Number(item.gstRate) || 0));
    const lineSubtotal = Number((item.orderedQty * item.unitCost).toFixed(2));
    const lineTax = Number(((lineSubtotal * safeGst) / 100).toFixed(2));
    const lineTotal = Number((lineSubtotal + lineTax).toFixed(2));
    subtotal += lineSubtotal;
    taxTotal += lineTax;
    return {
      orderedQty: Math.round(item.orderedQty),
      unitCost: Number(item.unitCost.toFixed(2)),
      gstRate: safeGst,
      lineSubtotal,
      lineTax,
      lineTotal,
    };
  });

  const roundedSubtotal = Number(subtotal.toFixed(2));
  const roundedTax = Number(taxTotal.toFixed(2));
  const grandTotal = Number((roundedSubtotal + roundedTax).toFixed(2));

  return {
    subtotal: roundedSubtotal,
    taxTotal: roundedTax,
    grandTotal,
    lines,
  };
}

export function canReceivePurchaseOrder(status: string): boolean {
  return status === 'ordered' || status === 'draft' || status === 'partially_received';
}
