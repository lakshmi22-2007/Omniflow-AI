import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateFefoBatches,
  calculatePosLine,
  calculatePosTotals,
  normalizeScannedBarcode,
  type BatchCandidate,
} from '../src/server/lib/posMath.ts';

test('calculates POS line GST (CGST/SGST split), discounts, and COGS accurately', () => {
  const line = calculatePosLine({
    qty: 2,
    unitPrice: 200,
    unitCost: 150,
    gstRate: 12,
    conversionFactor: 1,
    discountPercent: 10,
  });

  // Gross = 400, 10% discount = 40, Taxable = 360, GST 12% = 43.20 (CGST 21.60 + SGST 21.60)
  assert.equal(line.grossAmount, 400);
  assert.equal(line.lineDiscount, 40);
  assert.equal(line.taxableAmount, 360);
  assert.equal(line.taxAmount, 43.2);
  assert.equal(line.cgstAmount, 21.6);
  assert.equal(line.sgstAmount, 21.6);
  assert.equal(line.lineTotal, 403.2);
  assert.equal(line.lineCogs, 300);
  assert.equal(line.baseUnitsRequired, 2);
});

test('aggregates POS bill totals distinguishing subtotal, tax, grand total, COGS, and gross profit', () => {
  const l1 = calculatePosLine({ qty: 2, unitPrice: 385, unitCost: 310, gstRate: 5 });
  const l2 = calculatePosLine({ qty: 1, unitPrice: 180, unitCost: 135, gstRate: 18 });

  const totals = calculatePosTotals([l1, l2], 20);
  assert.equal(totals.subtotal, 950);
  assert.equal(totals.taxTotal, 70.9);
  assert.equal(totals.discountTotal, 20);
  assert.equal(totals.grandTotal, 1000.9);
  assert.equal(totals.cogsTotal, 755);
  // Net ex-tax revenue = 950 - 20 = 930; Gross profit = 930 - 755 = 175
  assert.equal(totals.grossProfit, 175);
  assert.equal(totals.loyaltyPointsEarned, 10);
});

test('allocates inventory batches strictly by preferred branch first and earliest expiry (FEFO)', () => {
  const batches: BatchCandidate[] = [
    { id: 'b-later', branchId: 'br-1', batchNo: 'B2', expiryDate: '2027-02-01', qtyOnHand: 10, costPrice: 100 },
    { id: 'b-soon', branchId: 'br-1', batchNo: 'B1', expiryDate: '2026-12-01', qtyOnHand: 4, costPrice: 95 },
    { id: 'b-other', branchId: 'br-2', batchNo: 'B0', expiryDate: '2026-11-25', qtyOnHand: 20, costPrice: 90 },
  ];

  const allocs = allocateFefoBatches(batches, 7, 'br-1');
  assert.equal(allocs.length, 2);
  assert.equal(allocs[0].batchId, 'b-soon');
  assert.equal(allocs[0].deductQty, 4);
  assert.equal(allocs[0].remainingQty, 0);
  assert.equal(allocs[1].batchId, 'b-later');
  assert.equal(allocs[1].deductQty, 3);
  assert.equal(allocs[1].remainingQty, 7);

  assert.throws(() => allocateFefoBatches(batches, 50, 'br-1'), /INSUFFICIENT_STOCK/);
});

test('normalizes scanned barcode whitespace cleanly', () => {
  assert.equal(normalizeScannedBarcode('  8901 0588 51234 \n'), '8901058851234');
});
