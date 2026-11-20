import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBatchStockDelta,
  calculateMarginPercent,
  computeConvertedBaseQty,
  evaluateStockAlert,
  extractLowStockSettings,
  isExpiringWithinDays,
  requiresAuditReason,
  resolveConversionMultiplier,
  summarizeAdjustments,
  type UnitConversionRule,
} from '../src/server/lib/inventoryMath.ts';

test('converts receiving cases/sacks to positive base-unit stock deltas', () => {
  const res = computeConvertedBaseQty(4, 12, 'purchase_in');
  assert.equal(res.convertedAbs, 48);
  assert.equal(res.signedDelta, 48);

  const damage = computeConvertedBaseQty(2, 5, 'damage_waste');
  assert.equal(damage.convertedAbs, 10);
  assert.equal(damage.signedDelta, -10);
});

test('prevents negative inventory batch balances on deductions', () => {
  assert.equal(applyBatchStockDelta(30, -12), 18);
  assert.equal(applyBatchStockDelta(10, -10), 0);
  assert.throws(() => applyBatchStockDelta(5, -6), /Insufficient stock/);
});

test('prefers product-specific unit conversion rule over tenant-global rule', () => {
  const rules: UnitConversionRule[] = [
    { fromUnit: 'case', toUnit: 'pack', multiplier: 10, productId: null },
    { fromUnit: 'case', toUnit: 'pack', multiplier: 12, productId: 'prod-oil' },
    { fromUnit: 'kg', toUnit: 'g', multiplier: 1000, productId: null },
  ];

  assert.equal(resolveConversionMultiplier('case', 'pack', rules, 'prod-oil'), 12);
  assert.equal(resolveConversionMultiplier('case', 'pack', rules, 'prod-other'), 10);
  assert.equal(resolveConversionMultiplier('kg', 'g', rules), 1000);
  assert.equal(resolveConversionMultiplier('g', 'kg', rules), 0.001);
  assert.equal(resolveConversionMultiplier('pack', 'pack', rules), 1);
  assert.equal(resolveConversionMultiplier('crate', 'pack', rules), null);
});

test('computes retail gross margin % and 14-day expiry window accurately', () => {
  assert.equal(calculateMarginPercent(310, 385), 19.5);
  assert.equal(calculateMarginPercent(100, 0), 0);

  const ref = new Date('2026-11-19T00:00:00Z');
  assert.equal(isExpiringWithinDays('2026-11-22', 14, ref), true);
  assert.equal(isExpiringWithinDays('2026-12-20', 14, ref), false);
  assert.equal(isExpiringWithinDays(null, 14, ref), false);
});

test('evaluates low stock severities, shortfalls, and global floor overrides accurately', () => {
  const defaults = extractLowStockSettings(undefined);
  assert.equal(defaults.defaultLowStockThreshold, 15);
  assert.equal(defaults.useGlobalThresholdFloor, false);

  const oos = evaluateStockAlert(0, 20, defaults);
  assert.equal(oos.isLowStock, true);
  assert.equal(oos.severity, 'out_of_stock');
  assert.equal(oos.shortfall, 20);
  assert.ok(oos.suggestedRestockQty >= 40);

  const critical = evaluateStockAlert(10, 40, defaults);
  assert.equal(critical.isLowStock, true);
  assert.equal(critical.severity, 'critical');
  assert.equal(critical.shortfall, 30);

  const low = evaluateStockAlert(25, 40, defaults);
  assert.equal(low.isLowStock, true);
  assert.equal(low.severity, 'low');
  assert.equal(low.shortfall, 15);

  const healthy = evaluateStockAlert(50, 40, defaults);
  assert.equal(healthy.isLowStock, false);
  assert.equal(healthy.severity, 'healthy');
  assert.equal(healthy.shortfall, 0);

  const floorSettings = extractLowStockSettings({
    lowStockThreshold: 30,
    useGlobalThresholdFloor: true,
  });
  const overridden = evaluateStockAlert(22, 10, floorSettings);
  assert.equal(overridden.effectiveThreshold, 30);
  assert.equal(overridden.isLowStock, true);
  assert.equal(overridden.severity, 'low');
});

test('handles shrinkage deductions, mandatory audit reason rules, and adjustment cost summaries', () => {
  const shrink = computeConvertedBaseQty(3, 1, 'shrinkage');
  assert.equal(shrink.convertedAbs, 3);
  assert.equal(shrink.signedDelta, -3);

  assert.equal(requiresAuditReason('shrinkage'), true);
  assert.equal(requiresAuditReason('damage_waste'), true);
  assert.equal(requiresAuditReason('adjustment_in'), true);
  assert.equal(requiresAuditReason('adjustment_out'), true);
  assert.equal(requiresAuditReason('purchase_in'), false);
  assert.equal(requiresAuditReason('opening'), false);

  const summary = summarizeAdjustments([
    { movementType: 'shrinkage', qtyDelta: -4, unitCost: '125.00' },
    { movementType: 'damage_waste', qtyDelta: -6, unitCost: '50.00' },
    { movementType: 'adjustment_in', qtyDelta: 5, unitCost: '80.00' },
    { movementType: 'adjustment_out', qtyDelta: -2, unitCost: '80.00' },
    { movementType: 'purchase_in', qtyDelta: 100, unitCost: '75.00' },
  ]);

  assert.equal(summary.totalAdjustments, 4);
  assert.equal(summary.shrinkageCount, 1);
  assert.equal(summary.shrinkageUnits, 4);
  assert.equal(summary.shrinkageCost, 500);
  assert.equal(summary.damageCount, 1);
  assert.equal(summary.damageUnits, 6);
  assert.equal(summary.damageCost, 300);
  assert.equal(summary.correctionCount, 2);
  assert.equal(summary.correctionNetUnits, 3);
  assert.equal(summary.correctionNetCost, 240);
  assert.equal(summary.totalLossCost, 800);
});
