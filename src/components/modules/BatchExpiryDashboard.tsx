import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  IndianRupee,
  Loader2,
  PackageX,
  Search,
  ShieldAlert,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface BranchItem {
  id: string;
  name: string;
  code: string;
}

interface ExpirySummary {
  expiredCount: number;
  critical7dCount: number;
  warning14dCount: number;
  watch30dCount: number;
  expiring30dCount: number;
  totalUnitsAtRisk: number;
  costValueAtRiskInr: number;
  retailValueAtRiskInr: number;
}

interface ExpiringBatchRow {
  batchId: string;
  batchNo: string;
  manufactureDate: string | null;
  expiryDate: string;
  qtyOnHand: number;
  branchId: string;
  branchName: string;
  branchCode: string;
  productId: string;
  productName: string;
  sku: string;
  barcode: string | null;
  baseUnit: string;
  categoryName: string;
  gstRate: number;
  costPrice: number;
  sellingPrice: number;
  mrp: number;
  currentMarginPct: number;
  costValueAtRisk: number;
  retailValueAtRisk: number;
  daysUntilExpiry: number | null;
  bucket: 'expired' | 'critical_7d' | 'warning_14d' | 'watch_30d' | 'safe';
  isExpired: boolean;
  isWithin30Days: boolean;
}

interface ExpiryDashboardResponse {
  windowDays: number | 'all';
  branches: BranchItem[];
  summary: ExpirySummary;
  batches: ExpiringBatchRow[];
}

interface ClearanceSuggestionResponse {
  recommendationId: string;
  batch: {
    batchId: string;
    batchNo: string;
    productId: string;
    productName: string;
    sku: string;
    branchName: string;
    expiryDate: string;
    daysUntilExpiry: number;
    qtyOnHand: number;
    baseUnit: string;
    costPrice: number;
    currentSellingPrice: number;
    mrp: number;
  };
  suggestion: {
    recommendedDiscountPercent: number;
    suggestedClearancePrice: number;
    urgencyLevel: 'immediate' | 'high' | 'moderate';
    rationale: string;
    merchandisingActions: string[];
    expectedSellThroughDays: number;
    safetyNote: string;
  };
}

interface BatchExpiryDashboardProps {
  onNavigateWriteOff?: () => void;
}

function expiryUrgencyStyle(row: ExpiringBatchRow): { label: string; textClass: string } {
  if (row.isExpired) {
    const daysAgo = Math.abs(row.daysUntilExpiry ?? 0);
    return {
      label: daysAgo === 0 ? 'Expired today' : `Expired ${daysAgo}d ago`,
      textClass: 'text-rose-700 dark:text-rose-400 font-semibold',
    };
  }
  if (row.bucket === 'critical_7d') {
    return {
      label: row.daysUntilExpiry === 0 ? 'Expires today' : `${row.daysUntilExpiry}d left`,
      textClass: 'text-rose-700 dark:text-rose-400 font-semibold',
    };
  }
  if (row.bucket === 'warning_14d') {
    return {
      label: `${row.daysUntilExpiry}d left`,
      textClass: 'text-amber-700 dark:text-amber-400 font-semibold',
    };
  }
  if (row.bucket === 'watch_30d') {
    return {
      label: `${row.daysUntilExpiry}d left`,
      textClass: 'text-teal-700 dark:text-teal-400 font-medium',
    };
  }
  return {
    label: row.daysUntilExpiry !== null ? `${row.daysUntilExpiry}d left` : 'No expiry',
    textClass: 'text-slate-600 dark:text-slate-300',
  };
}

export const BatchExpiryDashboard: React.FC<BatchExpiryDashboardProps> = ({
  onNavigateWriteOff,
}) => {
  const { activeTenantId } = useAuth();
  const { locale } = useTheme();
  const queryClient = useQueryClient();

  const [windowDays, setWindowDays] = useState<string>('30');
  const [bucketFilter, setBucketFilter] = useState<string>('');
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Active AI Clearance Suggestion modal state
  const [loadingBatchId, setLoadingBatchId] = useState<string | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState<ClearanceSuggestionResponse | null>(null);
  const [approvedDiscountPct, setApprovedDiscountPct] = useState<number>(20);
  const [approvalReason, setApprovalReason] = useState<string>('');

  const dashboardUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set('windowDays', windowDays);
    if (bucketFilter) params.set('bucket', bucketFilter);
    if (branchFilter) params.set('branchId', branchFilter);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    return `/api/grocery/expiry/dashboard?${params.toString()}`;
  }, [windowDays, bucketFilter, branchFilter, searchQuery]);

  const { data, isLoading } = useQuery({
    queryKey: ['grocery-expiry-dashboard', activeTenantId, windowDays, bucketFilter, branchFilter, searchQuery],
    queryFn: () =>
      apiRequest<ExpiryDashboardResponse>(dashboardUrl, {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const branches = data?.branches ?? [];
  const batches = data?.batches ?? [];
  const summary: ExpirySummary = data?.summary ?? {
    expiredCount: 0,
    critical7dCount: 0,
    warning14dCount: 0,
    watch30dCount: 0,
    expiring30dCount: 0,
    totalUnitsAtRisk: 0,
    costValueAtRiskInr: 0,
    retailValueAtRiskInr: 0,
  };

  // Request AI Clearance Suggestion from server-side Gemini
  const suggestionMutation = useMutation({
    mutationFn: (batchId: string) =>
      apiRequest<ClearanceSuggestionResponse>(
        `/api/grocery/expiry/batches/${batchId}/clearance-suggestion`,
        {
          method: 'POST',
          tenantId: activeTenantId,
          body: { locale },
        }
      ),
    onMutate: (batchId) => {
      setLoadingBatchId(batchId);
    },
    onSuccess: (res) => {
      setLoadingBatchId(null);
      setActiveSuggestion(res);
      setApprovedDiscountPct(res.suggestion.recommendedDiscountPercent);
      setApprovalReason(
        `AI Expiry Guard clearance (${res.suggestion.recommendedDiscountPercent}% off) for batch ${res.batch.batchNo} expiring ${res.batch.expiryDate}`
      );
      queryClient.invalidateQueries({ queryKey: ['ai-recommendations', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });
    },
    onError: (err: unknown) => {
      setLoadingBatchId(null);
      toast.error(err instanceof Error ? err.message : 'Unable to generate AI clearance suggestion.');
    },
  });

  // Live financial preview when manager adjusts discount slider inside modal
  const livePricingPreview = useMemo(() => {
    if (!activeSuggestion) return null;
    const { currentSellingPrice, costPrice, qtyOnHand } = activeSuggestion.batch;
    const safeDiscount = Math.min(85, Math.max(5, approvedDiscountPct));
    const newPrice = Number((currentSellingPrice * (1 - safeDiscount / 100)).toFixed(2));
    const unitMargin = Number((newPrice - costPrice).toFixed(2));
    const recoverableRevenue = Number((newPrice * qtyOnHand).toFixed(2));
    const costAtRisk = Number((costPrice * qtyOnHand).toFixed(2));
    const costRecoveryPct =
      costAtRisk > 0 ? Number(((recoverableRevenue / costAtRisk) * 100).toFixed(1)) : 100;

    return {
      safeDiscount,
      newPrice,
      unitMargin,
      isBelowCost: newPrice < costPrice,
      recoverableRevenue,
      costAtRisk,
      costRecoveryPct,
    };
  }, [activeSuggestion, approvedDiscountPct]);

  // Apply manager-approved clearance discount price live to Product Catalog & POS
  const applyClearanceMutation = useMutation({
    mutationFn: () => {
      if (!activeSuggestion || !livePricingPreview) {
        throw new Error('No active clearance suggestion selected.');
      }
      return apiRequest<{
        product: { name: string; sku: string };
        previousSellingPrice: number;
        newSellingPrice: number;
        discountPercent: number;
      }>(`/api/grocery/expiry/batches/${activeSuggestion.batch.batchId}/apply-clearance`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          discountPercent: livePricingPreview.safeDiscount,
          newSellingPrice: livePricingPreview.newPrice,
          recommendationId: activeSuggestion.recommendationId,
          reason: approvalReason.trim(),
        },
      });
    },
    onSuccess: (res) => {
      setActiveSuggestion(null);
      queryClient.invalidateQueries({ queryKey: ['grocery-expiry-dashboard', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-pos-bootstrap', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['ai-recommendations', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });

      toast.success(
        `Clearance price applied for ${res.product.name}: ${formatInr(res.previousSellingPrice)} → ${formatInr(res.newSellingPrice)} (${res.discountPercent}% off, live in POS).`
      );
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : 'Unable to apply clearance pricing.');
    },
  });

  const urgencyFilters = [
    { id: '', label: 'All Expiring (≤30d)', count: summary.expiring30dCount + summary.expiredCount },
    { id: 'expired', label: 'Expired', count: summary.expiredCount },
    { id: 'critical_7d', label: '0–7 Days', count: summary.critical7dCount },
    { id: 'warning_14d', label: '8–14 Days', count: summary.warning14dCount },
    { id: 'watch_30d', label: '15–30 Days', count: summary.watch30dCount },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Batch &amp; Expiry Dashboard
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Monitor inventory batches expiring within the next 30 days and use Gemini AI Clearance Suggestions to approve discount pricing before write-off loss.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Horizon
          </label>
          <select
            value={windowDays}
            onChange={(e) => {
              setWindowDays(e.target.value);
              setBucketFilter('');
            }}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="30">Next 30 Days (Default)</option>
            <option value="7">Next 7 Days (Critical)</option>
            <option value="14">Next 14 Days</option>
            <option value="60">Next 60 Days</option>
            <option value="all">All Tracked Batches</option>
          </select>
        </div>
      </div>

      {/* 4-Card Executive KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Expiring in 30 Days</span>
            <CalendarClock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.expiring30dCount}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {summary.critical7dCount} critical (≤7d) · {summary.warning14dCount} warn (8–14d)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Expired Stock</span>
            <PackageX className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div
            className={`mt-3 font-mono text-2xl font-bold tabular-nums ${
              summary.expiredCount > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {summary.expiredCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.expiredCount > 0
              ? 'Must be written off — blocked from clearance'
              : 'Zero expired stocked batches'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Units at Risk (≤30d)</span>
            <Clock className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.totalUnitsAtRisk.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Base units across expiring &amp; expired batches
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Inventory Value at Risk</span>
            <IndianRupee className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatInr(summary.costValueAtRiskInr)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Retail value: {formatInr(summary.retailValueAtRiskInr)}
          </div>
        </div>
      </section>

      {/* Main Expiring Batches Table Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {/* Filter Controls */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {urgencyFilters.map((f) => {
              const active = bucketFilter === f.id;
              return (
                <button
                  key={f.id || 'all'}
                  type="button"
                  onClick={() => setBucketFilter(f.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{f.label}</span>
                  <span className="ml-1.5 font-mono tabular-nums opacity-75">({f.count})</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-7 relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by product name, SKU, batch number, or category..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="sm:col-span-5">
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Loading batch expiry schedule...
            </div>
          ) : batches.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <CheckCircle2 className="h-7 w-7 text-teal-600 dark:text-teal-400 mx-auto" />
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                No stocked batches expiring within this window
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Switch the horizon filter above to inspect 60-day or all tracked batches across your catalog.
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-5">Product &amp; Category</th>
                  <th className="py-3 px-3">Batch &amp; Branch</th>
                  <th className="py-3 px-3">Expiry Countdown</th>
                  <th className="py-3 px-3 text-right">Stock &amp; Cost at Risk</th>
                  <th className="py-3 px-3 text-right">Current Price</th>
                  <th className="py-3 px-5 text-right">Clearance Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {batches.map((row) => {
                  const urgency = expiryUrgencyStyle(row);
                  const isGenerating = loadingBatchId === row.batchId;

                  return (
                    <tr
                      key={row.batchId}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 align-middle"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {row.productName}
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {row.sku} · {row.categoryName} · {row.gstRate}% GST
                        </div>
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap font-mono">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.batchNo}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {row.branchName} ({row.branchCode})
                        </div>
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                        <div className={urgency.textClass}>{urgency.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Exp: {row.expiryDate}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {row.qtyOnHand} {row.baseUnit}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Cost: {formatInr(row.costValueAtRisk)}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {formatInr(row.sellingPrice)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Cost {formatInr(row.costPrice)} · {row.currentMarginPct}% GM
                        </div>
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {row.isExpired ? (
                          <button
                            type="button"
                            onClick={() => onNavigateWriteOff?.()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/50 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950 transition-colors cursor-pointer"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            <span>Log Write-Off</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={suggestionMutation.isPending}
                            onClick={() => suggestionMutation.mutate(row.batchId)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                          >
                            {isGenerating ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>Analyzing...</span>
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                <span>Clearance Suggestion</span>
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* AI Clearance Pricing Suggestion & Approval Modal */}
      {activeSuggestion && livePricingPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                    AI Clearance Suggestion · {activeSuggestion.batch.productName}
                  </h2>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    Batch {activeSuggestion.batch.batchNo} · Exp {activeSuggestion.batch.expiryDate} ({activeSuggestion.batch.daysUntilExpiry}d left) · {activeSuggestion.batch.qtyOnHand} {activeSuggestion.batch.baseUnit}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveSuggestion(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close suggestion modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[76vh] overflow-y-auto">
              {/* Gemini Rationale & Urgency */}
              <div className="rounded-lg border border-teal-200 dark:border-teal-900/70 bg-teal-50/50 dark:bg-teal-950/30 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="font-semibold text-teal-800 dark:text-teal-300 uppercase">
                    Urgency: {activeSuggestion.suggestion.urgencyLevel} · Est. sell-through: {activeSuggestion.suggestion.expectedSellThroughDays}d
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    AI Suggested: {activeSuggestion.suggestion.recommendedDiscountPercent}% off
                  </span>
                </div>
                <p className="text-slate-800 dark:text-slate-100 leading-relaxed">
                  {activeSuggestion.suggestion.rationale}
                </p>
              </div>

              {/* Merchandising Actions */}
              {activeSuggestion.suggestion.merchandisingActions.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    Recommended Store Actions
                  </div>
                  <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                    {activeSuggestion.suggestion.merchandisingActions.map((act, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <Tag className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                        <span>{act}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Interactive Manager Discount Adjustment Controls */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-semibold text-slate-900 dark:text-white">
                    Manager Clearance Discount (%)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="5"
                      max="85"
                      step="1"
                      value={approvedDiscountPct}
                      onChange={(e) =>
                        setApprovedDiscountPct(Math.min(85, Math.max(5, Number(e.target.value) || 5)))
                      }
                      className="w-16 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-right font-mono font-semibold tabular-nums"
                    />
                    <span className="font-mono text-slate-500">% off</span>
                  </div>
                </div>

                <input
                  type="range"
                  min="5"
                  max="75"
                  step="1"
                  value={Math.min(75, approvedDiscountPct)}
                  onChange={(e) => setApprovedDiscountPct(Number(e.target.value))}
                  className="w-full accent-teal-700 cursor-pointer"
                />

                {/* Price Before -> After + Recovery Comparison */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 font-mono tabular-nums">
                  <div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                      Price Update
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                      <span className="line-through text-slate-400 font-normal">
                        {formatInr(activeSuggestion.batch.currentSellingPrice)}
                      </span>
                      <ArrowRight className="h-3 w-3 text-teal-600" />
                      <span className="text-teal-700 dark:text-teal-400">
                        {formatInr(livePricingPreview.newPrice)}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                      Unit Margin vs Cost
                    </div>
                    <div
                      className={`mt-0.5 font-bold ${
                        livePricingPreview.isBelowCost
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {livePricingPreview.unitMargin >= 0 ? '+' : ''}
                      {formatInr(livePricingPreview.unitMargin)} / {activeSuggestion.batch.baseUnit}
                    </div>
                  </div>

                  <div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                      Cash Recovery vs Loss
                    </div>
                    <div className="mt-0.5 font-bold text-slate-900 dark:text-white">
                      {formatInr(livePricingPreview.recoverableRevenue)} ({livePricingPreview.costRecoveryPct}%)
                    </div>
                  </div>
                </div>

                {livePricingPreview.isBelowCost && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Priced below unit cost ({formatInr(activeSuggestion.batch.costPrice)}) to recover {livePricingPreview.costRecoveryPct}% of working capital before expiry write-off.
                    </span>
                  </div>
                )}
              </div>

              {/* Approval Audit Note */}
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Manager Approval Note (recorded in Audit Trail)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={approvalReason}
                  onChange={(e) => setApprovalReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeSuggestion.suggestion.safetyNote}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveSuggestion(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applyClearanceMutation.isPending}
                onClick={() => applyClearanceMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {applyClearanceMutation.isPending
                    ? 'Applying Clearance Price...'
                    : `Approve & Set Price to ${formatInr(livePricingPreview.newPrice)}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
