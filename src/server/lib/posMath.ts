export interface PosLineInput {
  qty: number;
  unitPrice: number;
  unitCost: number;
  gstRate: number;
  conversionFactor?: number;
  discountPercent?: number;
}

export interface PosLineComputation {
  qty: number;
  baseUnitsRequired: number;
  grossAmount: number;
  lineDiscount: number;
  taxableAmount: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  taxAmount: number;
  lineTotal: number;
  lineCogs: number;
}

export interface PosBillTotals {
  subtotal: number;
  taxTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  discountTotal: number;
  grandTotal: number;
  cogsTotal: number;
  grossProfit: number;
  marginPercent: number;
  loyaltyPointsEarned: number;
}

export interface BatchCandidate {
  id: string;
  branchId: string;
  batchNo: string;
  expiryDate: string | null;
  qtyOnHand: number;
  costPrice: string | number;
}

export interface BatchAllocation {
  batchId: string;
  branchId: string;
  batchNo: string;
  deductQty: number;
  remainingQty: number;
  unitCost: number;
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

export function calculatePosLine(input: PosLineInput): PosLineComputation {
  if (!Number.isFinite(input.qty) || input.qty <= 0) {
    throw new Error('Line quantity must be greater than zero.');
  }
  if (!Number.isFinite(input.unitPrice) || input.unitPrice < 0) {
    throw new Error('Unit price must be zero or positive.');
  }
  if (!Number.isFinite(input.gstRate) || input.gstRate < 0 || input.gstRate > 28) {
    throw new Error('GST rate must be between 0% and 28%.');
  }

  const conversion = input.conversionFactor && input.conversionFactor > 0 ? input.conversionFactor : 1;
  const baseUnitsRequired = Math.max(1, Math.round(input.qty * conversion));
  const discountPct = Math.min(100, Math.max(0, input.discountPercent ?? 0));

  const grossAmount = round2(input.qty * input.unitPrice);
  const lineDiscount = round2((grossAmount * discountPct) / 100);
  const taxableAmount = round2(Math.max(0, grossAmount - lineDiscount));
  const taxAmount = round2((taxableAmount * input.gstRate) / 100);
  const cgstAmount = round2(taxAmount / 2);
  const sgstAmount = round2(taxAmount - cgstAmount);
  const lineTotal = round2(taxableAmount + taxAmount);
  const safeCost = Number.isFinite(input.unitCost) && input.unitCost >= 0 ? input.unitCost : 0;
  const lineCogs = round2(input.qty * safeCost);

  return {
    qty: input.qty,
    baseUnitsRequired,
    grossAmount,
    lineDiscount,
    taxableAmount,
    gstRate: input.gstRate,
    cgstAmount,
    sgstAmount,
    taxAmount,
    lineTotal,
    lineCogs,
  };
}

export function calculatePosTotals(
  lines: PosLineComputation[],
  extraBillDiscount = 0
): PosBillTotals {
  const subtotal = round2(lines.reduce((sum, l) => sum + l.taxableAmount, 0));
  const taxTotal = round2(lines.reduce((sum, l) => sum + l.taxAmount, 0));
  const cgstTotal = round2(lines.reduce((sum, l) => sum + l.cgstAmount, 0));
  const sgstTotal = round2(lines.reduce((sum, l) => sum + l.sgstAmount, 0));
  const lineDiscounts = round2(lines.reduce((sum, l) => sum + l.lineDiscount, 0));
  const cogsTotal = round2(lines.reduce((sum, l) => sum + l.lineCogs, 0));

  const rawTotal = round2(subtotal + taxTotal);
  const safeExtraDiscount = Math.min(
    rawTotal,
    Math.max(0, Number.isFinite(extraBillDiscount) ? round2(extraBillDiscount) : 0)
  );
  const discountTotal = round2(lineDiscounts + safeExtraDiscount);
  const grandTotal = round2(Math.max(0, rawTotal - safeExtraDiscount));

  // Net taxable revenue after extra bill discount minus COGS
  const netRevenueExTax = round2(Math.max(0, subtotal - safeExtraDiscount));
  const grossProfit = round2(netRevenueExTax - cogsTotal);
  const marginPercent =
    netRevenueExTax > 0 ? Number(((grossProfit / netRevenueExTax) * 100).toFixed(1)) : 0;
  const loyaltyPointsEarned = Math.floor(grandTotal / 100);

  return {
    subtotal,
    taxTotal,
    cgstTotal,
    sgstTotal,
    discountTotal,
    grandTotal,
    cogsTotal,
    grossProfit,
    marginPercent,
    loyaltyPointsEarned,
  };
}

/**
 * FEFO (First-Expired, First-Out) inventory batch allocator.
 * Prioritizes preferredBranchId first, then earliest expiry date (null expiries last).
 */
export function allocateFefoBatches(
  batches: BatchCandidate[],
  requiredBaseUnits: number,
  preferredBranchId?: string
): BatchAllocation[] {
  if (!Number.isInteger(requiredBaseUnits) || requiredBaseUnits <= 0) {
    throw new Error('Required base units must be a positive integer.');
  }

  const eligible = batches
    .filter((b) => b.qtyOnHand > 0)
    .sort((a, b) => {
      if (preferredBranchId) {
        const aPref = a.branchId === preferredBranchId ? 0 : 1;
        const bPref = b.branchId === preferredBranchId ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      if (a.expiryDate && b.expiryDate) {
        return a.expiryDate.localeCompare(b.expiryDate);
      }
      if (a.expiryDate && !b.expiryDate) return -1;
      if (!a.expiryDate && b.expiryDate) return 1;
      return a.batchNo.localeCompare(b.batchNo);
    });

  let remaining = requiredBaseUnits;
  const allocations: BatchAllocation[] = [];

  for (const batch of eligible) {
    if (remaining <= 0) break;
    const deductQty = Math.min(batch.qtyOnHand, remaining);
    allocations.push({
      batchId: batch.id,
      branchId: batch.branchId,
      batchNo: batch.batchNo,
      deductQty,
      remainingQty: batch.qtyOnHand - deductQty,
      unitCost: Number(batch.costPrice ?? 0),
    });
    remaining -= deductQty;
  }

  if (remaining > 0) {
    const totalAvailable = eligible.reduce((s, b) => s + b.qtyOnHand, 0);
    throw new Error(
      `INSUFFICIENT_STOCK:Available stock is ${totalAvailable}, but ${requiredBaseUnits} units were requested.`
    );
  }

  return allocations;
}

export function normalizeScannedBarcode(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}
