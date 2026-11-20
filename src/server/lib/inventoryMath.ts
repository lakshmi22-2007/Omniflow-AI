export type StockMovementType =
  | 'opening'
  | 'purchase_in'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'damage_waste'
  | 'shrinkage';

export interface UnitConversionRule {
  fromUnit: string;
  toUnit: string;
  multiplier: number;
  productId?: string | null;
}

export function isDeductionMovement(movementType: StockMovementType): boolean {
  return (
    movementType === 'adjustment_out' ||
    movementType === 'damage_waste' ||
    movementType === 'shrinkage'
  );
}

export function requiresAuditReason(movementType: StockMovementType): boolean {
  return (
    movementType === 'shrinkage' ||
    movementType === 'damage_waste' ||
    movementType === 'adjustment_in' ||
    movementType === 'adjustment_out'
  );
}

export interface AdjustmentSummaryInput {
  movementType: string;
  qtyDelta: number;
  unitCost: number | string | null;
}

export interface AdjustmentSummary {
  totalAdjustments: number;
  shrinkageCount: number;
  shrinkageUnits: number;
  shrinkageCost: number;
  damageCount: number;
  damageUnits: number;
  damageCost: number;
  correctionCount: number;
  correctionNetUnits: number;
  correctionNetCost: number;
  totalLossCost: number;
}

export function summarizeAdjustments(rows: AdjustmentSummaryInput[]): AdjustmentSummary {
  let totalAdjustments = 0;
  let shrinkageCount = 0;
  let shrinkageUnits = 0;
  let shrinkageCost = 0;
  let damageCount = 0;
  let damageUnits = 0;
  let damageCost = 0;
  let correctionCount = 0;
  let correctionNetUnits = 0;
  let correctionNetCost = 0;

  for (const row of rows) {
    const cost = Number(row.unitCost ?? 0);
    const safeCost = Number.isFinite(cost) && cost >= 0 ? cost : 0;
    const absQty = Math.abs(row.qtyDelta);

    if (row.movementType === 'shrinkage') {
      totalAdjustments += 1;
      shrinkageCount += 1;
      shrinkageUnits += absQty;
      shrinkageCost += absQty * safeCost;
    } else if (row.movementType === 'damage_waste') {
      totalAdjustments += 1;
      damageCount += 1;
      damageUnits += absQty;
      damageCost += absQty * safeCost;
    } else if (row.movementType === 'adjustment_in' || row.movementType === 'adjustment_out') {
      totalAdjustments += 1;
      correctionCount += 1;
      correctionNetUnits += row.qtyDelta;
      correctionNetCost += row.qtyDelta * safeCost;
    }
  }

  return {
    totalAdjustments,
    shrinkageCount,
    shrinkageUnits,
    shrinkageCost: Number(shrinkageCost.toFixed(2)),
    damageCount,
    damageUnits,
    damageCost: Number(damageCost.toFixed(2)),
    correctionCount,
    correctionNetUnits,
    correctionNetCost: Number(correctionNetCost.toFixed(2)),
    totalLossCost: Number((shrinkageCost + damageCost).toFixed(2)),
  };
}

export function computeConvertedBaseQty(
  quantity: number,
  conversionMultiplier: number,
  movementType: StockMovementType
): { convertedAbs: number; signedDelta: number } {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be a positive number.');
  }
  if (!Number.isFinite(conversionMultiplier) || conversionMultiplier <= 0) {
    throw new Error('Conversion multiplier must be positive.');
  }
  const convertedAbs = Math.round(quantity * conversionMultiplier);
  if (convertedAbs < 1) {
    throw new Error('Converted base unit quantity must be at least 1.');
  }
  const signedDelta = isDeductionMovement(movementType) ? -convertedAbs : convertedAbs;
  return { convertedAbs, signedDelta };
}

export function applyBatchStockDelta(currentQty: number, signedDelta: number): number {
  const nextQty = currentQty + signedDelta;
  if (nextQty < 0) {
    throw new Error(
      `Insufficient stock in batch. Available: ${currentQty}, requested deduction: ${Math.abs(signedDelta)}.`
    );
  }
  return nextQty;
}

export function resolveConversionMultiplier(
  fromUnit: string,
  toUnit: string,
  rules: UnitConversionRule[],
  productId?: string | null
): number | null {
  const normalizedFrom = fromUnit.trim().toLowerCase();
  const normalizedTo = toUnit.trim().toLowerCase();

  if (normalizedFrom === normalizedTo) {
    return 1;
  }

  // Prefer product-specific rule over tenant-global rule
  const productRule =
    productId != null
      ? rules.find(
          (r) =>
            r.productId === productId &&
            r.fromUnit.toLowerCase() === normalizedFrom &&
            r.toUnit.toLowerCase() === normalizedTo
        )
      : undefined;

  if (productRule) {
    return productRule.multiplier;
  }

  const globalRule = rules.find(
    (r) =>
      !r.productId &&
      r.fromUnit.toLowerCase() === normalizedFrom &&
      r.toUnit.toLowerCase() === normalizedTo
  );

  if (globalRule) {
    return globalRule.multiplier;
  }

  // Inverse fallback if a direct rule exists in opposite direction
  const inverseRule = rules.find(
    (r) =>
      (!r.productId || r.productId === productId) &&
      r.fromUnit.toLowerCase() === normalizedTo &&
      r.toUnit.toLowerCase() === normalizedFrom
  );

  if (inverseRule && inverseRule.multiplier > 0) {
    return Number((1 / inverseRule.multiplier).toFixed(6));
  }

  return null;
}

export function calculateMarginPercent(costPrice: number, sellingPrice: number): number {
  if (sellingPrice <= 0) return 0;
  return Number((((sellingPrice - costPrice) / sellingPrice) * 100).toFixed(1));
}

export function isExpiringWithinDays(
  expiryDateIso: string | null | undefined,
  daysWindow: number,
  referenceDate: Date = new Date()
): boolean {
  if (!expiryDateIso) return false;
  const expiry = new Date(expiryDateIso);
  if (Number.isNaN(expiry.getTime())) return false;
  const horizon = new Date(referenceDate);
  horizon.setDate(horizon.getDate() + daysWindow);
  return expiry <= horizon;
}

export type StockAlertSeverity = 'out_of_stock' | 'critical' | 'low' | 'healthy';

export interface LowStockSettings {
  defaultLowStockThreshold: number;
  useGlobalThresholdFloor: boolean;
}

export interface LowStockEvaluation {
  isLowStock: boolean;
  severity: StockAlertSeverity;
  effectiveThreshold: number;
  shortfall: number;
  suggestedRestockQty: number;
}

export function extractLowStockSettings(
  settingsJson: Record<string, unknown> | null | undefined
): LowStockSettings {
  const rawThreshold = Number(settingsJson?.lowStockThreshold);
  const defaultLowStockThreshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 0 ? Math.round(rawThreshold) : 15;
  const useGlobalThresholdFloor = Boolean(settingsJson?.useGlobalThresholdFloor);
  return { defaultLowStockThreshold, useGlobalThresholdFloor };
}

export function evaluateStockAlert(
  totalStock: number,
  productReorderLevel: number,
  settings: LowStockSettings = { defaultLowStockThreshold: 15, useGlobalThresholdFloor: false }
): LowStockEvaluation {
  const safeStock = Math.max(0, Math.round(totalStock));
  const safeProductLevel = Math.max(0, Math.round(productReorderLevel));
  const effectiveThreshold = settings.useGlobalThresholdFloor
    ? Math.max(safeProductLevel, settings.defaultLowStockThreshold)
    : safeProductLevel > 0
      ? safeProductLevel
      : settings.defaultLowStockThreshold;

  if (safeStock <= 0) {
    return {
      isLowStock: true,
      severity: 'out_of_stock',
      effectiveThreshold,
      shortfall: Math.max(1, effectiveThreshold),
      suggestedRestockQty: Math.max(effectiveThreshold * 2, 10),
    };
  }

  if (effectiveThreshold > 0 && safeStock <= effectiveThreshold) {
    const isCritical = safeStock <= Math.max(1, Math.floor(effectiveThreshold * 0.5));
    const shortfall = Math.max(0, effectiveThreshold - safeStock);
    const suggestedRestockQty = Math.max(effectiveThreshold * 2 - safeStock, effectiveThreshold);
    return {
      isLowStock: true,
      severity: isCritical ? 'critical' : 'low',
      effectiveThreshold,
      shortfall,
      suggestedRestockQty,
    };
  }

  return {
    isLowStock: false,
    severity: 'healthy',
    effectiveThreshold,
    shortfall: 0,
    suggestedRestockQty: 0,
  };
}

