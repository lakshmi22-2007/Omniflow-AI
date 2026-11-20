import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ClipboardCheck,
  FileText,
  PackageMinus,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

type AdjustmentCategory = 'shrinkage' | 'damage_waste' | 'adjustment_out' | 'adjustment_in';

interface BranchItem {
  id: string;
  name: string;
  code: string;
  city: string;
}

interface ProductBatchItem {
  id: string;
  branchId: string;
  productId: string;
  batchNo: string;
  expiryDate: string | null;
  qtyOnHand: number;
  costPrice: string;
  mrp: string;
}

interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
  costPrice: string;
  sellingPrice: string;
  mrp: string;
  reorderLevel: number;
  totalStock: number;
  effectiveThreshold: number;
  isLowStock: boolean;
  batches: ProductBatchItem[];
}

interface UnitConversionRow {
  id: string;
  productId: string | null;
  fromUnit: string;
  toUnit: string;
  multiplier: string;
}

interface MovementRow {
  id: string;
  branchId: string;
  productId: string;
  batchId: string | null;
  movementType: string;
  qtyDelta: number;
  unitUsed: string;
  convertedBaseQty: string;
  unitCost: string | null;
  costImpact: number;
  reason: string | null;
  referenceNo: string | null;
  createdAt: string;
  productName: string;
  productSku: string;
  baseUnit: string;
  branchName: string;
  branchCode: string;
  batchNo: string | null;
  expiryDate: string | null;
  actorName: string | null;
  actorEmail: string | null;
}

interface AdjustmentSummary {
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

interface AdjustResponse {
  batch: { id: string; batchNo: string; qtyOnHand: number };
  productName: string;
  productSku: string;
  baseUnit: string;
  postTotalStock: number;
  costImpact: number;
  auditReason: string;
  lowStockAlert: {
    triggered: boolean;
    severity: string;
    effectiveThreshold: number;
  };
}

interface StockAdjustmentModuleProps {
  onOpenAuditChat?: () => void;
}

const ADJUSTMENT_TYPES: Array<{
  id: AdjustmentCategory;
  label: string;
  shortDesc: string;
  isDeduction: boolean;
}> = [
  {
    id: 'shrinkage',
    label: 'Shrinkage',
    shortDesc: 'Unexplained loss or pilferage',
    isDeduction: true,
  },
  {
    id: 'damage_waste',
    label: 'Damage / Waste',
    shortDesc: 'Breakage, spoilage, or expired',
    isDeduction: true,
  },
  {
    id: 'adjustment_out',
    label: 'Correction (-)',
    shortDesc: 'Physical cycle count deficit',
    isDeduction: true,
  },
  {
    id: 'adjustment_in',
    label: 'Correction (+)',
    shortDesc: 'Physical cycle count surplus',
    isDeduction: false,
  },
];

const REASON_TEMPLATES: Record<AdjustmentCategory, string[]> = {
  shrinkage: [
    'Unexplained shelf count variance identified during shift cycle audit',
    'Suspected retail pilferage on high-velocity aisle — CCTV review logged',
    'Missing stock units during branch transfer reconciliation',
  ],
  damage_waste: [
    'Damaged packaging / leakage during shelf replenishment — unsellable',
    'Expired batch write-off removed from floor per FEFO policy',
    'Cold-chain spoilage / perishable deterioration verified by manager',
  ],
  adjustment_out: [
    'Physical cycle count deficit reconciled against POS ledger',
    'Prior receiving entry overstated — corrected after physical recount',
  ],
  adjustment_in: [
    'Physical cycle count surplus found in backroom storage bin',
    'Unrecorded vendor free-goods / bonus units reconciled into stock',
  ],
};

function formatMovementLabel(type: string): { label: string; colorClass: string } {
  switch (type) {
    case 'shrinkage':
      return { label: 'Shrinkage', colorClass: 'text-rose-700 dark:text-rose-400' };
    case 'damage_waste':
      return { label: 'Damage / Waste', colorClass: 'text-amber-700 dark:text-amber-400' };
    case 'adjustment_out':
      return { label: 'Correction (-)', colorClass: 'text-orange-700 dark:text-orange-400' };
    case 'adjustment_in':
      return { label: 'Correction (+)', colorClass: 'text-teal-700 dark:text-teal-400' };
    case 'purchase_in':
      return { label: 'PO / Restock', colorClass: 'text-emerald-700 dark:text-emerald-400' };
    case 'opening':
      return { label: 'Opening Stock', colorClass: 'text-slate-600 dark:text-slate-300' };
    default:
      return { label: type.replace('_', ' '), colorClass: 'text-slate-600 dark:text-slate-300' };
  }
}

export const StockAdjustmentModule: React.FC<StockAdjustmentModuleProps> = ({
  onOpenAuditChat,
}) => {
  const { activeTenantId } = useAuth();
  const queryClient = useQueryClient();

  // Form state
  const [movementType, setMovementType] = useState<AdjustmentCategory>('shrinkage');
  const [productId, setProductId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitUsed, setUnitUsed] = useState('');
  const [reason, setReason] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [newBatchNo, setNewBatchNo] = useState('');
  const [newExpiryDate, setNewExpiryDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Ledger filter state
  const [typeFilter, setTypeFilter] = useState<string>('adjustments_only');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const { data: branchesData } = useQuery({
    queryKey: ['branches', activeTenantId],
    queryFn: () =>
      apiRequest<{ branches: BranchItem[] }>('/api/branches', { tenantId: activeTenantId }),
    enabled: Boolean(activeTenantId),
  });

  const { data: productsData, isLoading: loadingProducts } = useQuery({
    queryKey: ['grocery-products', activeTenantId],
    queryFn: () =>
      apiRequest<{ products: CatalogProduct[] }>('/api/grocery/products', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const { data: conversionsData } = useQuery({
    queryKey: ['grocery-unit-conversions', activeTenantId],
    queryFn: () =>
      apiRequest<{ conversions: UnitConversionRow[] }>('/api/grocery/unit-conversions', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const movementsUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (typeFilter && typeFilter !== 'all') params.set('type', typeFilter);
    if (branchFilter) params.set('branchId', branchFilter);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    const qs = params.toString();
    return `/api/grocery/inventory/movements${qs ? `?${qs}` : ''}`;
  }, [typeFilter, branchFilter, searchQuery]);

  const { data: movementsData, isLoading: loadingMovements } = useQuery({
    queryKey: ['grocery-inventory-movements', activeTenantId, typeFilter, branchFilter, searchQuery],
    queryFn: () =>
      apiRequest<{ movements: MovementRow[]; summary: AdjustmentSummary }>(movementsUrl, {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const branches = branchesData?.branches ?? [];
  const products = productsData?.products ?? [];
  const conversions = conversionsData?.conversions ?? [];
  const movements = movementsData?.movements ?? [];
  const summary: AdjustmentSummary = movementsData?.summary ?? {
    totalAdjustments: 0,
    shrinkageCount: 0,
    shrinkageUnits: 0,
    shrinkageCost: 0,
    damageCount: 0,
    damageUnits: 0,
    damageCost: 0,
    correctionCount: 0,
    correctionNetUnits: 0,
    correctionNetCost: 0,
    totalLossCost: 0,
  };

  // Auto-select first branch & first product when data loads
  useEffect(() => {
    if (!branchId && branches.length > 0) {
      setBranchId(branches[0].id);
    }
  }, [branches, branchId]);

  useEffect(() => {
    if (!productId && products.length > 0) {
      setProductId(products[0].id);
    }
  }, [products, productId]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [products, productId]
  );

  // Sync unitUsed to product's base unit when product changes
  useEffect(() => {
    if (selectedProduct) {
      setUnitUsed(selectedProduct.baseUnit);
    }
  }, [selectedProduct?.id, selectedProduct?.baseUnit]);

  const availableBatches = useMemo(() => {
    if (!selectedProduct) return [];
    const branchMatches = selectedProduct.batches.filter(
      (b) => !branchId || b.branchId === branchId
    );
    return branchMatches.length > 0 ? branchMatches : selectedProduct.batches;
  }, [selectedProduct, branchId]);

  // Keep batchId valid when product/branch/type changes
  const isDeduction = movementType !== 'adjustment_in';
  useEffect(() => {
    if (availableBatches.length === 0) {
      setBatchId('');
      return;
    }
    const stillValid = availableBatches.some((b) => b.id === batchId);
    if (!stillValid) {
      const nonEmpty = availableBatches.find((b) => b.qtyOnHand > 0);
      setBatchId(nonEmpty?.id ?? availableBatches[0].id);
    }
  }, [availableBatches, batchId]);

  // Unit conversion options for selected product
  const unitOptions = useMemo(() => {
    if (!selectedProduct) return [];
    const base = selectedProduct.baseUnit.toLowerCase();
    const map = new Map<string, number>();
    map.set(base, 1);

    for (const c of conversions) {
      if (c.productId && c.productId !== selectedProduct.id) continue;
      if (c.toUnit.toLowerCase() === base) {
        const mult = Number(c.multiplier);
        if (Number.isFinite(mult) && mult > 0) {
          // Product-specific rule overrides global
          if (c.productId === selectedProduct.id || !map.has(c.fromUnit.toLowerCase())) {
            map.set(c.fromUnit.toLowerCase(), mult);
          }
        }
      }
    }

    return Array.from(map.entries()).map(([unit, multiplier]) => ({ unit, multiplier }));
  }, [selectedProduct, conversions]);

  const activeMultiplier = useMemo(() => {
    const found = unitOptions.find((u) => u.unit === unitUsed.toLowerCase());
    return found?.multiplier ?? 1;
  }, [unitOptions, unitUsed]);

  const selectedBatch = useMemo(
    () => availableBatches.find((b) => b.id === batchId) ?? null,
    [availableBatches, batchId]
  );

  const numericQty = Number(quantity);
  const convertedBaseUnits =
    Number.isFinite(numericQty) && numericQty > 0 ? Math.round(numericQty * activeMultiplier) : 0;
  const signedPreviewDelta = isDeduction ? -convertedBaseUnits : convertedBaseUnits;
  const unitCostNum = selectedBatch
    ? Number(selectedBatch.costPrice)
    : selectedProduct
      ? Number(selectedProduct.costPrice)
      : 0;
  const estimatedCostImpact = signedPreviewDelta * (Number.isFinite(unitCostNum) ? unitCostNum : 0);

  const adjustMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest<AdjustResponse>('/api/grocery/inventory/adjust', {
        method: 'POST',
        tenantId: activeTenantId,
        body: payload,
      }),
    onSuccess: (res) => {
      setFormError(null);
      setQuantity('1');
      setReason('');
      setReferenceNo('');
      setNewBatchNo('');
      setNewExpiryDate('');

      queryClient.invalidateQueries({ queryKey: ['grocery-inventory-movements', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-low-stock-alerts', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });

      const deltaLabel = `${signedPreviewDelta > 0 ? '+' : ''}${signedPreviewDelta} ${res.baseUnit}`;
      toast.success(
        `Adjustment logged for ${res.productName} (${deltaLabel} · ${formatInr(Math.abs(res.costImpact))})`
      );

      if (res.lowStockAlert?.triggered) {
        toast.warning(
          `Low-stock alert triggered: ${res.productName} is now at ${res.postTotalStock} ${res.baseUnit} (threshold ${res.lowStockAlert.effectiveThreshold}).`
        );
      }
    },
    onError: (err: unknown) => {
      const message = err instanceof Error ? err.message : 'Unable to record stock adjustment.';
      setFormError(message);
      toast.error(message);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!branchId || !productId) {
      setFormError('Select both a product and a branch before submitting.');
      return;
    }
    if (!Number.isFinite(numericQty) || numericQty <= 0 || convertedBaseUnits < 1) {
      setFormError('Enter a valid positive adjustment quantity.');
      return;
    }
    if (isDeduction && !batchId) {
      setFormError('Select an existing inventory batch to deduct shrinkage, damage, or deficit stock.');
      return;
    }
    if (isDeduction && selectedBatch && convertedBaseUnits > selectedBatch.qtyOnHand) {
      setFormError(
        `Deduction (${convertedBaseUnits} ${selectedProduct?.baseUnit}) exceeds batch ${selectedBatch.batchNo} available stock (${selectedBatch.qtyOnHand} ${selectedProduct?.baseUnit}).`
      );
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      setFormError('Audit reason is mandatory (minimum 5 characters) for compliance tracking.');
      return;
    }

    adjustMutation.mutate({
      branchId: selectedBatch?.branchId ?? branchId,
      productId,
      batchId: batchId || null,
      movementType,
      quantity: numericQty,
      unitUsed: unitUsed || selectedProduct?.baseUnit || 'pcs',
      conversionMultiplier: activeMultiplier,
      batchNo: !batchId ? newBatchNo.trim() : undefined,
      expiryDate: !batchId && newExpiryDate ? newExpiryDate : undefined,
      unitCost: unitCostNum,
      reason: trimmedReason,
      referenceNo: referenceNo.trim() || undefined,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Stock Adjustments &amp; Shrinkage Control
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Record shrinkage, breakage/expiry damages, and cycle-count corrections with mandatory audit reasons and real-time cost attribution.
          </p>
        </div>

        {onOpenAuditChat && (
          <button
            type="button"
            onClick={onOpenAuditChat}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            <span>Ask Shrinkage Auditor AI</span>
          </button>
        )}
      </div>

      {/* 4-Card Executive KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Audited Adjustments</span>
            <ClipboardCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.totalAdjustments}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Total loss value: {formatInr(summary.totalLossCost)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Shrinkage Loss</span>
            <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-rose-700 dark:text-rose-400">
            {formatInr(summary.shrinkageCost)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.shrinkageUnits} units · {summary.shrinkageCount} incident{summary.shrinkageCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Damage &amp; Expiry Waste</span>
            <PackageMinus className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {formatInr(summary.damageCost)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.damageUnits} units · {summary.damageCount} write-off{summary.damageCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Net Stock Corrections</span>
            <Sliders className="h-4 w-4 text-slate-600 dark:text-slate-300" />
          </div>
          <div
            className={`mt-3 font-mono text-2xl font-bold tabular-nums ${
              summary.correctionNetUnits < 0
                ? 'text-orange-700 dark:text-orange-400'
                : 'text-teal-700 dark:text-teal-400'
            }`}
          >
            {summary.correctionNetUnits > 0 ? '+' : ''}
            {summary.correctionNetUnits} units
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary.correctionNetCost >= 0 ? '+' : ''}
            {formatInr(summary.correctionNetCost)} · {summary.correctionCount} count{summary.correctionCount === 1 ? '' : 's'}
          </div>
        </div>
      </section>

      {/* Main Split Grid: Form (5 cols) + Audit Ledger (7 cols) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Manager Adjustment Form */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Record Stock Adjustment
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Updates batch balance atomically and writes an immutable audit entry.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {/* Adjustment Category Selector */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Adjustment Category
              </label>
              <div className="grid grid-cols-2 gap-2">
                {ADJUSTMENT_TYPES.map((item) => {
                  const active = movementType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setMovementType(item.id);
                        setFormError(null);
                      }}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        active
                          ? item.id === 'shrinkage'
                            ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
                            : item.id === 'damage_waste'
                              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                              : 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                        <span>{item.label}</span>
                        {item.isDeduction ? (
                          <ArrowDownRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-75 truncate">{item.shortDesc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Product & Branch */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Product *
                </label>
                <select
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  disabled={loadingProducts || products.length === 0}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {products.length === 0 ? (
                    <option value="">No catalog products found</option>
                  ) : (
                    products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku}) · {p.totalStock} {p.baseUnit}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Branch *
                </label>
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Batch Selector */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Inventory Batch {isDeduction ? '*' : '(Existing or New)'}
              </label>
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {!isDeduction && <option value="">+ Create new correction batch</option>}
                {availableBatches.length === 0 ? (
                  <option value="">No existing batches for this product</option>
                ) : (
                  availableBatches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchNo} · On hand: {b.qtyOnHand} {selectedProduct?.baseUnit ?? ''}
                      {b.expiryDate ? ` · Exp: ${b.expiryDate}` : ''}
                    </option>
                  ))
                )}
              </select>
              {isDeduction && availableBatches.length === 0 && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                  This SKU has no stocked batch to deduct from. Receive or open stock in Product Catalog first.
                </p>
              )}
            </div>

            {/* Optional New Batch details if Correction (+) without existing batch */}
            {!isDeduction && !batchId && (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    New Batch No.
                  </label>
                  <input
                    type="text"
                    value={newBatchNo}
                    onChange={(e) => setNewBatchNo(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={newExpiryDate}
                    onChange={(e) => setNewExpiryDate(e.target.value)}
                    className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            )}

            {/* Quantity & Unit Conversion */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Quantity *
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Unit
                </label>
                <select
                  value={unitUsed}
                  onChange={(e) => setUnitUsed(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {unitOptions.map((u) => (
                    <option key={u.unit} value={u.unit}>
                      {u.unit} {u.multiplier !== 1 ? `(×${u.multiplier} ${selectedProduct?.baseUnit})` : '(base)'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Impact Preview */}
            {selectedProduct && convertedBaseUnits > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-slate-600 dark:text-slate-300">
                  Stock impact:{' '}
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      signedPreviewDelta < 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-teal-700 dark:text-teal-400'
                    }`}
                  >
                    {signedPreviewDelta > 0 ? '+' : ''}
                    {signedPreviewDelta} {selectedProduct.baseUnit}
                  </span>
                  {selectedBatch && (
                    <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {' '}
                      · Batch post-qty: {selectedBatch.qtyOnHand + signedPreviewDelta}
                    </span>
                  )}
                </div>
                <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  Cost impact: {estimatedCostImpact >= 0 ? '+' : ''}
                  {formatInr(estimatedCostImpact)}
                </div>
              </div>
            )}

            {/* Mandatory Audit Reason Field */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Audit Reason *
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {reason.trim().length}/240
                </span>
              </div>
              <textarea
                rows={3}
                maxLength={240}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Explain root cause, verification method, or incident findings (minimum 5 characters)..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                required
              />

              {/* Quick Reason Templates */}
              <div className="mt-2 space-y-1">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Quick audit reason templates:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {REASON_TEMPLATES[movementType].map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => {
                        setReason(tpl);
                        setFormError(null);
                      }}
                      className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-300 transition-colors text-left cursor-pointer"
                    >
                      {tpl.length > 52 ? `${tpl.slice(0, 52)}...` : tpl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Incident / Cycle Count Reference */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Audit / Incident Reference # (optional)
              </label>
              <input
                type="text"
                maxLength={60}
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="e.g. CC-2026-114 or INC-SHK-08"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {formError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={adjustMutation.isPending || products.length === 0}
              className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white py-2.5 px-4 text-xs font-semibold transition-colors cursor-pointer"
            >
              {adjustMutation.isPending
                ? 'Recording Audited Adjustment...'
                : `Submit ${ADJUSTMENT_TYPES.find((t) => t.id === movementType)?.label ?? 'Adjustment'}`}
            </button>
          </form>
        </div>

        {/* Audit Adjustment Ledger */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Adjustment Audit Ledger
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {movements.length} record{movements.length === 1 ? '' : 's'}
              </span>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5 relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU, reason, ref, manager..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="sm:col-span-4">
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="adjustments_only">All Adjustments (Shrinkage / Damage / Corrections)</option>
                  <option value="shrinkage">Shrinkage Only</option>
                  <option value="damage_waste">Damage &amp; Waste Only</option>
                  <option value="corrections">Stock Corrections (+/-)</option>
                  <option value="all">Full Movement Ledger (incl. PO / Opening)</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            {loadingMovements ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading adjustment audit ledger...
              </div>
            ) : movements.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  No matching stock adjustments recorded yet
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Submit a shrinkage, damage write-off, or cycle-count correction on the left to populate the immutable audit log.
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-2.5 px-4">Product &amp; Batch</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3 text-right">Qty &amp; Cost</th>
                    <th className="py-2.5 px-4">Audit Reason &amp; Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {movements.map((row) => {
                    const meta = formatMovementLabel(row.movementType);
                    const dateStr = new Date(row.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 align-top"
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {row.productName}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {row.productSku}
                            {row.batchNo ? ` · ${row.batchNo}` : ''} · {row.branchCode}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums">
                            {dateStr}
                          </div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className={`font-semibold text-xs ${meta.colorClass}`}>
                            {meta.label}
                          </div>
                          {row.referenceNo && (
                            <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              Ref: {row.referenceNo}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                          <div
                            className={`font-semibold ${
                              row.qtyDelta < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-teal-700 dark:text-teal-400'
                            }`}
                          >
                            {row.qtyDelta > 0 ? '+' : ''}
                            {row.qtyDelta} {row.baseUnit}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {row.costImpact >= 0 ? '+' : ''}
                            {formatInr(row.costImpact)}
                          </div>
                        </td>

                        <td className="py-3 px-4 max-w-[300px]">
                          <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
                            {row.reason || '—'}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            By: {row.actorName || row.actorEmail || 'System'}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
