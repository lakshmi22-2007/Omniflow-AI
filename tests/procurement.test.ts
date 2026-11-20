import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePurchaseOrderTotals,
  canReceivePurchaseOrder,
  computeExpectedDeliveryDate,
  computePaymentDueDate,
  formatPaymentTerms,
} from '../src/server/lib/procurementMath.ts';

test('computes expected delivery date from supplier lead time and payment due date from terms', () => {
  assert.equal(computeExpectedDeliveryDate('2026-11-19', 3), '2026-11-22');
  assert.equal(computeExpectedDeliveryDate('2026-11-29', 4), '2026-12-03');
  assert.equal(computePaymentDueDate('2026-11-19', 15), '2026-12-04');
  assert.equal(computePaymentDueDate('2026-11-19', 0), '2026-11-19');
  assert.equal(formatPaymentTerms(0), 'Due on Receipt');
  assert.equal(formatPaymentTerms(15), 'Net 15');
  assert.equal(formatPaymentTerms(30), 'Net 30');
});

test('calculates purchase order subtotal, GST tax, and grand total accurately', () => {
  const result = calculatePurchaseOrderTotals([
    { orderedQty: 20, unitCost: 310, gstRate: 5 },
    { orderedQty: 30, unitCost: 48, gstRate: 0 },
  ]);

  assert.equal(result.subtotal, 7640);
  assert.equal(result.taxTotal, 310);
  assert.equal(result.grandTotal, 7950);
  assert.equal(result.lines[0].lineTotal, 6510);
  assert.equal(result.lines[1].lineTotal, 1440);
});

test('validates PO receive eligibility and guards empty/invalid lines', () => {
  assert.equal(canReceivePurchaseOrder('draft'), true);
  assert.equal(canReceivePurchaseOrder('ordered'), true);
  assert.equal(canReceivePurchaseOrder('received'), false);
  assert.equal(canReceivePurchaseOrder('cancelled'), false);

  assert.throws(() => calculatePurchaseOrderTotals([]), /at least one line item/);
  assert.throws(
    () => calculatePurchaseOrderTotals([{ orderedQty: 0, unitCost: 100, gstRate: 5 }]),
    /greater than zero/
  );
});
