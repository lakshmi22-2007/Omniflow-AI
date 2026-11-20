import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBatchExpiry,
  computeClearancePrice,
  summarizeExpiringBatches,
} from '../src/server/lib/expiryMath.ts';

test('classifies batch expiry dates into expired, 7d critical, 14d warning, 30d watch, and safe buckets', () => {
  const ref = new Date('2026-11-19T12:00:00Z');

  const expired = classifyBatchExpiry('2026-11-17', ref);
  assert.equal(expired.bucket, 'expired');
  assert.equal(expired.daysUntilExpiry, -2);
  assert.equal(expired.isExpired, true);
  assert.equal(expired.isWithin30Days, false);

  const critical = classifyBatchExpiry('2026-11-24', ref);
  assert.equal(critical.bucket, 'critical_7d');
  assert.equal(critical.daysUntilExpiry, 5);
  assert.equal(critical.isWithin30Days, true);

  const warning = classifyBatchExpiry('2026-11-30', ref);
  assert.equal(warning.bucket, 'warning_14d');
  assert.equal(warning.daysUntilExpiry, 11);
  assert.equal(warning.isWithin30Days, true);

  const watch = classifyBatchExpiry('2026-12-14', ref);
  assert.equal(watch.bucket, 'watch_30d');
  assert.equal(watch.daysUntilExpiry, 25);
  assert.equal(watch.isWithin30Days, true);

  const safe = classifyBatchExpiry('2027-01-15', ref);
  assert.equal(safe.bucket, 'safe');
  assert.equal(safe.isWithin30Days, false);

  const none = classifyBatchExpiry(null, ref);
  assert.equal(none.bucket, 'safe');
  assert.equal(none.daysUntilExpiry, null);
});

test('computes clearance discount pricing, post-discount margin, and cost recovery ratio accurately', () => {
  const impact = computeClearancePrice({
    currentSellingPrice: 200,
    costPrice: 150,
    discountPercent: 25,
    qtyOnHand: 20,
  });

  // 200 * 0.75 = 150 (break-even recovery: 100% of cost recovered)
  assert.equal(impact.discountedPrice, 150);
  assert.equal(impact.unitMarginAfterDiscount, 0);
  assert.equal(impact.isBelowCost, false);
  assert.equal(impact.recoverableRevenue, 3000);
  assert.equal(impact.costAtRisk, 3000);
  assert.equal(impact.costRecoveryPercent, 100);

  const deepMarkdown = computeClearancePrice({
    currentSellingPrice: 200,
    costPrice: 150,
    discountPercent: 40,
    qtyOnHand: 10,
  });
  assert.equal(deepMarkdown.discountedPrice, 120);
  assert.equal(deepMarkdown.isBelowCost, true);
  assert.equal(deepMarkdown.costRecoveryPercent, 80);
});

test('summarizes 30-day expiring batches and total cost/retail value at risk accurately', () => {
  const ref = new Date('2026-11-19T00:00:00Z');
  const summary = summarizeExpiringBatches(
    [
      { expiryDate: '2026-11-18', qtyOnHand: 5, costPrice: 100, sellingPrice: 140 }, // expired
      { expiryDate: '2026-11-23', qtyOnHand: 10, costPrice: 80, sellingPrice: 110 }, // critical 7d
      { expiryDate: '2026-12-01', qtyOnHand: 15, costPrice: 50, sellingPrice: 70 }, // warning 14d
      { expiryDate: '2026-12-15', qtyOnHand: 20, costPrice: 40, sellingPrice: 60 }, // watch 30d
      { expiryDate: '2027-03-01', qtyOnHand: 100, costPrice: 200, sellingPrice: 250 }, // safe -> excluded
      { expiryDate: '2026-11-22', qtyOnHand: 0, costPrice: 100, sellingPrice: 140 }, // zero qty -> excluded
    ],
    ref
  );

  assert.equal(summary.expiredCount, 1);
  assert.equal(summary.critical7dCount, 1);
  assert.equal(summary.warning14dCount, 1);
  assert.equal(summary.watch30dCount, 1);
  assert.equal(summary.expiring30dCount, 3);
  assert.equal(summary.totalUnitsAtRisk, 50);
  assert.equal(summary.costValueAtRiskInr, 500 + 800 + 750 + 800);
  assert.equal(summary.retailValueAtRiskInr, 700 + 1100 + 1050 + 1200);
});
