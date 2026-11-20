export type ExperimentStatus = 'draft' | 'running' | 'paused' | 'completed';
export type ExperimentChannel = 'pos' | 'online' | 'whatsapp' | 'omni';
export type TargetSegment = 'all' | 'vip' | 'regular' | 'new' | 'at_risk';
export type PrimaryMetric =
  | 'conversion_rate'
  | 'revenue_per_exposure'
  | 'gross_profit_per_exposure'
  | 'aov';
export type DiscountType = 'percentage' | 'flat_inr' | 'bogo' | 'loyalty_multiplier' | 'none';

export interface RawVariantRecord {
  id: string;
  variantKey: string;
  name: string;
  isControl: boolean;
  promoCode: string | null;
  discountType: string;
  discountValue: number;
  minBasketInr: number;
  trafficSplitPct: number;
  impressions: number;
  redemptions: number;
  grossRevenue: number;
  discountCost: number;
  cogsTotal: number;
}

export interface ComputedVariantMetrics extends RawVariantRecord {
  conversionRatePct: number;
  aovInr: number;
  revenuePerExposureInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  grossProfitPerExposureInr: number;
  promoRoas: number | null;
  conversionLiftPct: number | null;
  revenuePerExposureLiftPct: number | null;
  grossProfitLiftPct: number | null;
  zScore: number | null;
  pValue: number | null;
  confidencePct: number | null;
  isStatisticallySignificant: boolean;
  sampleProgressPct: number;
}

export interface ExperimentEvaluation {
  controlVariantId: string | null;
  leadingVariantId: string | null;
  recommendedWinnerVariantId: string | null;
  overallStatus: 'collecting_data' | 'inconclusive' | 'treatment_winning' | 'control_winning';
  highestConfidencePct: number;
  bestConversionLiftPct: number;
  totalImpressions: number;
  totalRedemptions: number;
  totalRevenueInr: number;
  totalDiscountCostInr: number;
  totalGrossProfitInr: number;
  blendedConversionRatePct: number;
  sampleReadinessPct: number;
  verdictSummary: string;
  variants: ComputedVariantMetrics[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

/**
 * Standard normal cumulative distribution function Phi(z)
 * using Abramowitz & Stegun formula 7.1.26 (max error < 1.5e-7).
 */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/**
 * Two-proportion Z-test comparing a treatment variant's conversion rate against control.
 */
export function computeTwoProportionZTest(
  controlImpressions: number,
  controlRedemptions: number,
  treatmentImpressions: number,
  treatmentRedemptions: number
): {
  zScore: number;
  pValue: number;
  confidencePct: number;
  relativeLiftPct: number;
} {
  if (controlImpressions <= 0 || treatmentImpressions <= 0) {
    return { zScore: 0, pValue: 1, confidencePct: 0, relativeLiftPct: 0 };
  }

  const cRed = Math.max(0, Math.min(controlImpressions, controlRedemptions));
  const tRed = Math.max(0, Math.min(treatmentImpressions, treatmentRedemptions));

  const p1 = cRed / controlImpressions;
  const p2 = tRed / treatmentImpressions;
  const pooled = (cRed + tRed) / (controlImpressions + treatmentImpressions);

  const relativeLiftPct = p1 > 0 ? ((p2 - p1) / p1) * 100 : p2 > 0 ? 100 : 0;

  if (pooled <= 0 || pooled >= 1) {
    return {
      zScore: 0,
      pValue: 1,
      confidencePct: 0,
      relativeLiftPct: round2(relativeLiftPct),
    };
  }

  const se = Math.sqrt(pooled * (1 - pooled) * (1 / controlImpressions + 1 / treatmentImpressions));
  if (se <= 0) {
    return {
      zScore: 0,
      pValue: 1,
      confidencePct: 0,
      relativeLiftPct: round2(relativeLiftPct),
    };
  }

  const z = (p2 - p1) / se;
  const twoTailedP = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));
  const confidencePct = Math.max(0, Math.min(99.99, (1 - twoTailedP) * 100));

  return {
    zScore: round4(z),
    pValue: round4(twoTailedP),
    confidencePct: round2(confidencePct),
    relativeLiftPct: round2(relativeLiftPct),
  };
}

/**
 * Validate traffic splits across experiment variants (must sum strictly to 100).
 */
export function validateTrafficSplits(splits: number[]): { valid: boolean; total: number; error?: string } {
  if (splits.length < 2) {
    return { valid: false, total: 0, error: 'An A/B experiment requires at least 2 variants.' };
  }
  for (const s of splits) {
    if (!Number.isInteger(s) || s < 1 || s > 99) {
      return { valid: false, total: splits.reduce((a, b) => a + b, 0), error: 'Each variant split must be between 1% and 99%.' };
    }
  }
  const total = splits.reduce((sum, s) => sum + s, 0);
  if (total !== 100) {
    return {
      valid: false,
      total,
      error: `Traffic splits must sum to exactly 100% (currently ${total}%).`,
    };
  }
  return { valid: true, total };
}

export function formatOfferLabel(
  discountType: string,
  discountValue: number,
  minBasketInr: number
): string {
  const minSuffix = minBasketInr > 0 ? ` (Min ₹${Math.round(minBasketInr)})` : '';
  switch (discountType) {
    case 'percentage':
      return `${discountValue}% Off${minSuffix}`;
    case 'flat_inr':
      return `₹${Math.round(discountValue)} Flat Off${minSuffix}`;
    case 'bogo':
      return `Buy 1 Get 1${minSuffix}`;
    case 'loyalty_multiplier':
      return `${discountValue}x Loyalty Points${minSuffix}`;
    case 'none':
    default:
      return 'No Promo (Baseline Control)';
  }
}

/**
 * Evaluate all variants of an A/B or A/B/C experiment against its control arm.
 */
export function evaluateExperiment(
  rawVariants: RawVariantRecord[],
  options: {
    primaryMetric: PrimaryMetric;
    minSampleSize: number;
    confidenceLevel: number;
  }
): ExperimentEvaluation {
  const minSample = Math.max(10, options.minSampleSize || 200);
  const targetConfidence = Math.min(99.5, Math.max(80, options.confidenceLevel || 95));

  const sorted = [...rawVariants].sort((a, b) => {
    if (a.isControl !== b.isControl) return a.isControl ? -1 : 1;
    return a.variantKey.localeCompare(b.variantKey);
  });

  const control = sorted.find((v) => v.isControl) ?? sorted[0] ?? null;

  const baseMetrics = sorted.map((v) => {
    const impressions = Math.max(0, Math.round(v.impressions));
    const redemptions = Math.max(0, Math.min(impressions, Math.round(v.redemptions)));
    const grossRevenue = Math.max(0, v.grossRevenue);
    const discountCost = Math.max(0, v.discountCost);
    const cogsTotal = Math.max(0, v.cogsTotal);

    const conversionRatePct = impressions > 0 ? round2((redemptions / impressions) * 100) : 0;
    const aovInr = redemptions > 0 ? round2(grossRevenue / redemptions) : 0;
    const revenuePerExposureInr = impressions > 0 ? round2(grossRevenue / impressions) : 0;
    const grossProfitInr = round2(grossRevenue - cogsTotal);
    const grossMarginPct = grossRevenue > 0 ? round2((grossProfitInr / grossRevenue) * 100) : 0;
    const grossProfitPerExposureInr = impressions > 0 ? round2(grossProfitInr / impressions) : 0;
    const promoRoas = discountCost > 0 ? round2(grossRevenue / discountCost) : null;
    const sampleProgressPct = Math.min(100, Math.round((impressions / minSample) * 100));

    return {
      ...v,
      impressions,
      redemptions,
      grossRevenue: round2(grossRevenue),
      discountCost: round2(discountCost),
      cogsTotal: round2(cogsTotal),
      conversionRatePct,
      aovInr,
      revenuePerExposureInr,
      grossProfitInr,
      grossMarginPct,
      grossProfitPerExposureInr,
      promoRoas,
      sampleProgressPct,
    };
  });

  const controlMetrics = control ? baseMetrics.find((m) => m.id === control.id) ?? null : null;

  const variants: ComputedVariantMetrics[] = baseMetrics.map((m) => {
    if (!controlMetrics || m.id === controlMetrics.id) {
      return {
        ...m,
        conversionLiftPct: null,
        revenuePerExposureLiftPct: null,
        grossProfitLiftPct: null,
        zScore: null,
        pValue: null,
        confidencePct: null,
        isStatisticallySignificant: false,
      };
    }

    const zRes = computeTwoProportionZTest(
      controlMetrics.impressions,
      controlMetrics.redemptions,
      m.impressions,
      m.redemptions
    );

    const rpeLift =
      controlMetrics.revenuePerExposureInr > 0
        ? round2(
            ((m.revenuePerExposureInr - controlMetrics.revenuePerExposureInr) /
              controlMetrics.revenuePerExposureInr) *
              100
          )
        : m.revenuePerExposureInr > 0
          ? 100
          : 0;

    const gpeLift =
      controlMetrics.grossProfitPerExposureInr > 0
        ? round2(
            ((m.grossProfitPerExposureInr - controlMetrics.grossProfitPerExposureInr) /
              controlMetrics.grossProfitPerExposureInr) *
              100
          )
        : m.grossProfitPerExposureInr > 0
          ? 100
          : 0;

    const hasMinSample =
      controlMetrics.impressions >= minSample && m.impressions >= minSample;

    return {
      ...m,
      conversionLiftPct: zRes.relativeLiftPct,
      revenuePerExposureLiftPct: rpeLift,
      grossProfitLiftPct: gpeLift,
      zScore: zRes.zScore,
      pValue: zRes.pValue,
      confidencePct: zRes.confidencePct,
      isStatisticallySignificant: hasMinSample && zRes.confidencePct >= targetConfidence,
    };
  });

  const scoreForMetric = (v: ComputedVariantMetrics): number => {
    switch (options.primaryMetric) {
      case 'revenue_per_exposure':
        return v.revenuePerExposureInr;
      case 'gross_profit_per_exposure':
        return v.grossProfitPerExposureInr;
      case 'aov':
        return v.aovInr;
      case 'conversion_rate':
      default:
        return v.conversionRatePct;
    }
  };

  const leader =
    variants.length > 0
      ? variants.reduce((best, curr) => (scoreForMetric(curr) > scoreForMetric(best) ? curr : best), variants[0])
      : null;

  const treatments = variants.filter((v) => v.id !== controlMetrics?.id);
  const highestConfidencePct = treatments.reduce(
    (max, t) => Math.max(max, t.confidencePct ?? 0),
    0
  );
  const bestTreatment = treatments.reduce<ComputedVariantMetrics | null>(
    (best, t) => (!best || scoreForMetric(t) > scoreForMetric(best) ? t : best),
    null
  );
  const bestConversionLiftPct = bestTreatment?.conversionLiftPct ?? 0;

  const totalImpressions = variants.reduce((s, v) => s + v.impressions, 0);
  const totalRedemptions = variants.reduce((s, v) => s + v.redemptions, 0);
  const totalRevenueInr = round2(variants.reduce((s, v) => s + v.grossRevenue, 0));
  const totalDiscountCostInr = round2(variants.reduce((s, v) => s + v.discountCost, 0));
  const totalGrossProfitInr = round2(variants.reduce((s, v) => s + v.grossProfitInr, 0));
  const blendedConversionRatePct =
    totalImpressions > 0 ? round2((totalRedemptions / totalImpressions) * 100) : 0;

  const minVariantImpressions =
    variants.length > 0 ? Math.min(...variants.map((v) => v.impressions)) : 0;
  const sampleReadinessPct = Math.min(100, Math.round((minVariantImpressions / minSample) * 100));

  let overallStatus: ExperimentEvaluation['overallStatus'] = 'collecting_data';
  let recommendedWinnerVariantId: string | null = null;
  let verdictSummary = `Collecting sample data (${minVariantImpressions}/${minSample} min exposures per variant).`;

  const computedControl = controlMetrics
    ? variants.find((v) => v.id === controlMetrics.id) ?? null
    : null;

  if (minVariantImpressions >= minSample && computedControl) {
    const significantWinningTreatments = treatments
      .filter((t) => t.isStatisticallySignificant && scoreForMetric(t) > scoreForMetric(computedControl))
      .sort((a, b) => scoreForMetric(b) - scoreForMetric(a));

    const significantLosingTreatments = treatments.filter(
      (t) => t.isStatisticallySignificant && (t.conversionLiftPct ?? 0) < 0
    );

    if (significantWinningTreatments.length > 0) {
      const winner = significantWinningTreatments[0];
      overallStatus = 'treatment_winning';
      recommendedWinnerVariantId = winner.id;
      const liftSign = (winner.conversionLiftPct ?? 0) >= 0 ? '+' : '';
      verdictSummary = `Variant ${winner.variantKey} (${winner.name}) leads with ${liftSign}${winner.conversionLiftPct ?? 0}% conversion lift at ${winner.confidencePct}% confidence (p = ${winner.pValue}). Ready to promote.`;
    } else if (
      significantLosingTreatments.length === treatments.length &&
      treatments.length > 0
    ) {
      overallStatus = 'control_winning';
      recommendedWinnerVariantId = computedControl.id;
      verdictSummary = `Control (${computedControl.name}) significantly outperforms all tested promotional variants. Retain baseline pricing to protect margin.`;
    } else {
      overallStatus = 'inconclusive';
      verdictSummary = `Minimum sample met, but lift has not yet reached ${targetConfidence}% statistical confidence (peak ${highestConfidencePct}%). Continue test or conclude as inconclusive.`;
    }
  } else if (bestTreatment && (bestTreatment.confidencePct ?? 0) >= targetConfidence) {
    verdictSummary = `Early signal: Variant ${bestTreatment.variantKey} shows ${bestTreatment.conversionLiftPct ?? 0}% lift (${bestTreatment.confidencePct}% conf.), awaiting ${minSample - minVariantImpressions} more exposures per variant.`;
  }

  return {
    controlVariantId: controlMetrics?.id ?? null,
    leadingVariantId: leader?.id ?? null,
    recommendedWinnerVariantId,
    overallStatus,
    highestConfidencePct: round2(highestConfidencePct),
    bestConversionLiftPct: round2(bestConversionLiftPct),
    totalImpressions,
    totalRedemptions,
    totalRevenueInr,
    totalDiscountCostInr,
    totalGrossProfitInr,
    blendedConversionRatePct,
    sampleReadinessPct,
    verdictSummary,
    variants,
  };
}
