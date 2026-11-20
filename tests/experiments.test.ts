import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTwoProportionZTest,
  evaluateExperiment,
  normalCdf,
  validateTrafficSplits,
} from '../src/server/lib/experimentMath.ts';

test('normalCdf matches standard normal quantiles accurately', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normalCdf(1.959964) - 0.975) < 1e-4);
  assert.ok(Math.abs(normalCdf(-1.959964) - 0.025) < 1e-4);
});

test('computeTwoProportionZTest detects statistically significant conversion uplift', () => {
  // Control: 100/1000 = 10%, Treatment: 155/1000 = 15.5% (+55% relative lift)
  const result = computeTwoProportionZTest(1000, 100, 1000, 155);
  assert.equal(result.relativeLiftPct, 55);
  assert.ok(result.zScore > 3.5, `Expected z > 3.5, got ${result.zScore}`);
  assert.ok(result.pValue < 0.001, `Expected p < 0.001, got ${result.pValue}`);
  assert.ok(result.confidencePct >= 99.9, `Expected confidence >= 99.9%, got ${result.confidencePct}`);
});

test('validateTrafficSplits enforces 100% total and at least two arms', () => {
  assert.equal(validateTrafficSplits([50, 50]).valid, true);
  assert.equal(validateTrafficSplits([34, 33, 33]).valid, true);
  assert.equal(validateTrafficSplits([60, 50]).valid, false);
  assert.equal(validateTrafficSplits([100]).valid, false);
});

test('evaluateExperiment recommends treatment winner only when sample size and confidence are met', () => {
  const variants = [
    {
      id: 'var-a',
      variantKey: 'A',
      name: 'Control: 5% Off',
      isControl: true,
      promoCode: 'CTRL5',
      discountType: 'percentage',
      discountValue: 5,
      minBasketInr: 500,
      trafficSplitPct: 50,
      impressions: 600,
      redemptions: 72, // 12%
      grossRevenue: 57600,
      discountCost: 3030,
      cogsTotal: 42000,
    },
    {
      id: 'var-b',
      variantKey: 'B',
      name: 'Treatment: Flat ₹75 Off',
      isControl: false,
      promoCode: 'FLAT75',
      discountType: 'flat_inr',
      discountValue: 75,
      minBasketInr: 800,
      trafficSplitPct: 50,
      impressions: 600,
      redemptions: 114, // 19% (+58.33% lift)
      grossRevenue: 108300,
      discountCost: 8550,
      cogsTotal: 75800,
    },
  ];

  const evalReady = evaluateExperiment(variants, {
    primaryMetric: 'conversion_rate',
    minSampleSize: 400,
    confidenceLevel: 95,
  });

  assert.equal(evalReady.overallStatus, 'treatment_winning');
  assert.equal(evalReady.recommendedWinnerVariantId, 'var-b');
  assert.equal(evalReady.sampleReadinessPct, 100);
  const treatment = evalReady.variants.find((v) => v.id === 'var-b')!;
  assert.equal(treatment.isStatisticallySignificant, true);
  assert.equal(treatment.grossProfitInr, 32500);
  assert.equal(treatment.aovInr, 950);

  // If minSampleSize is higher than current impressions, must remain collecting_data
  const evalEarly = evaluateExperiment(variants, {
    primaryMetric: 'conversion_rate',
    minSampleSize: 1000,
    confidenceLevel: 95,
  });
  assert.equal(evalEarly.overallStatus, 'collecting_data');
  assert.equal(evalEarly.recommendedWinnerVariantId, null);
});
