import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePointsEarned,
  calculateRedemptionValueInr,
  computeEffectiveYieldPercent,
  DEFAULT_LOYALTY_SETTINGS,
  extractLoyaltySettings,
  resolveLoyaltyTier,
} from '../src/server/lib/loyaltyMath.ts';

test('extracts loyalty settings with safe defaults and monotonic tier thresholds', () => {
  const defaults = extractLoyaltySettings(undefined);
  assert.equal(defaults.isEnabled, true);
  assert.equal(defaults.pointsPerSpendUnit, 1);
  assert.equal(defaults.spendUnitInr, 100);
  assert.equal(defaults.pointValueInr, 0.5);

  const custom = extractLoyaltySettings({
    loyaltyProgram: {
      isEnabled: true,
      pointsPerSpendUnit: 2,
      spendUnitInr: 100,
      minOrderAmountInr: 250,
      pointValueInr: 1,
      silverThresholdPoints: 300,
      goldThresholdPoints: 800,
      platinumThresholdPoints: 2000,
      silverMultiplier: 1.25,
      goldMultiplier: 1.5,
      platinumMultiplier: 2,
    },
  });
  assert.equal(custom.pointsPerSpendUnit, 2);
  assert.equal(custom.minOrderAmountInr, 250);
  assert.equal(custom.platinumThresholdPoints, 2000);
});

test('resolves Bronze, Silver, Gold, and Platinum tiers with remaining points to next tier', () => {
  const bronze = resolveLoyaltyTier(120, DEFAULT_LOYALTY_SETTINGS);
  assert.equal(bronze.id, 'bronze');
  assert.equal(bronze.multiplier, 1);
  assert.equal(bronze.nextTierLabel, 'Silver');
  assert.equal(bronze.pointsToNextTier, 130);

  const silver = resolveLoyaltyTier(300, DEFAULT_LOYALTY_SETTINGS);
  assert.equal(silver.id, 'silver');
  assert.equal(silver.multiplier, 1.25);
  assert.equal(silver.pointsToNextTier, 450);

  const gold = resolveLoyaltyTier(900, DEFAULT_LOYALTY_SETTINGS);
  assert.equal(gold.id, 'gold');
  assert.equal(gold.multiplier, 1.5);
  assert.equal(gold.pointsToNextTier, 600);

  const plat = resolveLoyaltyTier(2000, DEFAULT_LOYALTY_SETTINGS);
  assert.equal(plat.id, 'platinum');
  assert.equal(plat.multiplier, 2);
  assert.equal(plat.nextTierLabel, null);
  assert.equal(plat.pointsToNextTier, null);
});

test('calculates reward points earned using accrual rate, min order gate, and tier multiplier', () => {
  // Below min order (INR 100)
  assert.equal(calculatePointsEarned(80, 0, DEFAULT_LOYALTY_SETTINGS), 0);

  // Bronze customer spending INR 1,250 at 1 pt / INR 100 * 1.0x = 12 pts
  assert.equal(calculatePointsEarned(1250, 50, DEFAULT_LOYALTY_SETTINGS), 12);

  // Platinum customer spending INR 1,250 at 1 pt / INR 100 * 2.0x = 25 pts
  assert.equal(calculatePointsEarned(1250, 1800, DEFAULT_LOYALTY_SETTINGS), 25);

  // Disabled program earns 0
  assert.equal(
    calculatePointsEarned(2000, 1800, { ...DEFAULT_LOYALTY_SETTINGS, isEnabled: false }),
    0
  );
});

test('computes redemption INR value and effective cashback reward yield % accurately', () => {
  assert.equal(calculateRedemptionValueInr(500, DEFAULT_LOYALTY_SETTINGS), 250);
  // 1 pt per INR 100 * INR 0.50/pt = 0.5% base yield; 1.0% for Platinum (2x)
  assert.equal(computeEffectiveYieldPercent(DEFAULT_LOYALTY_SETTINGS, 1), 0.5);
  assert.equal(computeEffectiveYieldPercent(DEFAULT_LOYALTY_SETTINGS, 2), 1);
});
