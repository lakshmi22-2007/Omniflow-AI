export type ExpiryRiskBucket =
  | 'expired'
  | 'critical_7d'
  | 'warning_14d'
  | 'watch_30d'
  | 'safe';

export interface ExpiryClassification {
  daysUntilExpiry: number | null;
  bucket: ExpiryRiskBucket;
  isWithin30Days: boolean;
  isExpired: boolean;
}

export interface ClearanceFinancialImpact {
  currentSellingPrice: number;
  discountedPrice: number;
  discountPercent: number;
  costPrice: number;
  unitMarginAfterDiscount: number;
  marginPercentAfterDiscount: number;
  isBelowCost: boolean;
  qtyOnHand: number;
  retailValueBefore: number;
  recoverableRevenue: number;
  costAtRisk: number;
  costRecoveryPercent: number;
}

export interface ExpiringBatchSummaryInput {
  expiryDate: string | null;
  qtyOnHand: number;
  costPrice: number | string;
  sellingPrice: number | string;
}

export interface ExpiringBatchSummary {
  expiredCount: number;
  critical7dCount: number;
  warning14dCount: number;
  watch30dCount: number;
  expiring30dCount: number;
  totalUnitsAtRisk: number;
  costValueAtRiskInr: number;
  retailValueAtRiskInr: number;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function toUtcDayNumber(dateStr: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function classifyBatchExpiry(
  expiryDateIso: string | null | undefined,
  referenceDate: Date = new Date()
): ExpiryClassification {
  if (!expiryDateIso) {
    return {
      daysUntilExpiry: null,
      bucket: 'safe',
      isWithin30Days: false,
      isExpired: false,
    };
  }

  const expiryDay = toUtcDayNumber(expiryDateIso);
  if (expiryDay === null) {
    return {
      daysUntilExpiry: null,
      bucket: 'safe',
      isWithin30Days: false,
      isExpired: false,
    };
  }

  const refDay = Math.floor(
    Date.UTC(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth(),
      referenceDate.getUTCDate()
    ) / 86_400_000
  );

  const daysUntilExpiry = expiryDay - refDay;

  if (daysUntilExpiry < 0) {
    return {
      daysUntilExpiry,
      bucket: 'expired',
      isWithin30Days: false,
      isExpired: true,
    };
  }
  if (daysUntilExpiry <= 7) {
    return {
      daysUntilExpiry,
      bucket: 'critical_7d',
      isWithin30Days: true,
      isExpired: false,
    };
  }
  if (daysUntilExpiry <= 14) {
    return {
      daysUntilExpiry,
      bucket: 'warning_14d',
      isWithin30Days: true,
      isExpired: false,
    };
  }
  if (daysUntilExpiry <= 30) {
    return {
      daysUntilExpiry,
      bucket: 'watch_30d',
      isWithin30Days: true,
      isExpired: false,
    };
  }

  return {
    daysUntilExpiry,
    bucket: 'safe',
    isWithin30Days: false,
    isExpired: false,
  };
}

export function computeClearancePrice(params: {
  currentSellingPrice: number;
  costPrice: number;
  discountPercent: number;
  qtyOnHand: number;
}): ClearanceFinancialImpact {
  const safePrice = Math.max(0, Number(params.currentSellingPrice) || 0);
  const safeCost = Math.max(0, Number(params.costPrice) || 0);
  const safeDiscount = Math.min(90, Math.max(1, Number(params.discountPercent) || 0));
  const safeQty = Math.max(0, Math.round(Number(params.qtyOnHand) || 0));

  const discountedPrice = round2(safePrice * (1 - safeDiscount / 100));
  const unitMarginAfterDiscount = round2(discountedPrice - safeCost);
  const marginPercentAfterDiscount =
    discountedPrice > 0 ? Number(((unitMarginAfterDiscount / discountedPrice) * 100).toFixed(1)) : 0;

  const retailValueBefore = round2(safePrice * safeQty);
  const recoverableRevenue = round2(discountedPrice * safeQty);
  const costAtRisk = round2(safeCost * safeQty);
  const costRecoveryPercent =
    costAtRisk > 0 ? Number(((recoverableRevenue / costAtRisk) * 100).toFixed(1)) : 100;

  return {
    currentSellingPrice: round2(safePrice),
    discountedPrice,
    discountPercent: round2(safeDiscount),
    costPrice: round2(safeCost),
    unitMarginAfterDiscount,
    marginPercentAfterDiscount,
    isBelowCost: discountedPrice < safeCost,
    qtyOnHand: safeQty,
    retailValueBefore,
    recoverableRevenue,
    costAtRisk,
    costRecoveryPercent,
  };
}

export function summarizeExpiringBatches(
  batches: ExpiringBatchSummaryInput[],
  referenceDate: Date = new Date()
): ExpiringBatchSummary {
  let expiredCount = 0;
  let critical7dCount = 0;
  let warning14dCount = 0;
  let watch30dCount = 0;
  let totalUnitsAtRisk = 0;
  let costValueAtRiskInr = 0;
  let retailValueAtRiskInr = 0;

  for (const b of batches) {
    if (b.qtyOnHand <= 0) continue;
    const cls = classifyBatchExpiry(b.expiryDate, referenceDate);
    if (!cls.isWithin30Days && !cls.isExpired) continue;

    const unitCost = Number(b.costPrice) || 0;
    const unitSell = Number(b.sellingPrice) || 0;

    if (cls.bucket === 'expired') expiredCount += 1;
    else if (cls.bucket === 'critical_7d') critical7dCount += 1;
    else if (cls.bucket === 'warning_14d') warning14dCount += 1;
    else if (cls.bucket === 'watch_30d') watch30dCount += 1;

    totalUnitsAtRisk += b.qtyOnHand;
    costValueAtRiskInr += b.qtyOnHand * unitCost;
    retailValueAtRiskInr += b.qtyOnHand * unitSell;
  }

  return {
    expiredCount,
    critical7dCount,
    warning14dCount,
    watch30dCount,
    expiring30dCount: critical7dCount + warning14dCount + watch30dCount,
    totalUnitsAtRisk,
    costValueAtRiskInr: round2(costValueAtRiskInr),
    retailValueAtRiskInr: round2(retailValueAtRiskInr),
  };
}
