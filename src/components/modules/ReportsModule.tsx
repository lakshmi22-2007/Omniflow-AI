import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Package,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';
import {
  exportInventoryReportCsv,
  exportInventoryReportPdf,
  exportSalesReportCsv,
  exportSalesReportPdf,
  type InventoryReportPayload,
  type SalesReportPayload,
} from '../../lib/reportExporter';

type ReportTab = 'inventory' | 'sales';

export const ReportsModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const queryClient = useQueryClient();

  const [reportTab, setReportTab] = useState<ReportTab>('inventory');
  const [branchId, setBranchId] = useState('');

  // Inventory filters
  const [stockStatus, setStockStatus] = useState<'all' | 'low_stock' | 'out_of_stock' | 'expiring_30d'>('all');

  // Sales filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [channel, setChannel] = useState<'all' | 'pos' | 'online' | 'scan_and_go'>('all');
  const [paymentMethod, setPaymentMethod] = useState<'all' | 'upi' | 'cash' | 'card' | 'mixed'>('all');

  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const inventoryUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (branchId) params.set('branchId', branchId);
    if (stockStatus !== 'all') params.set('stockStatus', stockStatus);
    const qs = params.toString();
    return `/api/grocery/reports/inventory${qs ? `?${qs}` : ''}`;
  }, [branchId, stockStatus]);

  const salesUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (branchId) params.set('branchId', branchId);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    if (channel !== 'all') params.set('channel', channel);
    if (paymentMethod !== 'all') params.set('paymentMethod', paymentMethod);
    const qs = params.toString();
    return `/api/grocery/reports/sales${qs ? `?${qs}` : ''}`;
  }, [branchId, startDate, endDate, channel, paymentMethod]);

  const { data: invReport, isLoading: loadingInv } = useQuery({
    queryKey: ['report-inventory', activeTenantId, branchId, stockStatus],
    queryFn: () =>
      apiRequest<InventoryReportPayload>(inventoryUrl, {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId && reportTab === 'inventory'),
  });

  const { data: salesReport, isLoading: loadingSales } = useQuery({
    queryKey: ['report-sales', activeTenantId, branchId, startDate, endDate, channel, paymentMethod],
    queryFn: () =>
      apiRequest<SalesReportPayload>(salesUrl, {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId && reportTab === 'sales'),
  });

  const branches = invReport?.branches ?? salesReport?.branches ?? [];

  const handleExport = async (kind: 'inventory' | 'sales', format: 'csv' | 'pdf') => {
    const key = `${kind}-${format}`;
    setExportingKey(key);
    try {
      const baseUrl = kind === 'inventory' ? inventoryUrl : salesUrl;
      const sep = baseUrl.includes('?') ? '&' : '?';
      const loggedUrl = `${baseUrl}${sep}logExport=${format}`;

      if (kind === 'inventory') {
        const fresh = await apiRequest<InventoryReportPayload>(loggedUrl, {
          tenantId: activeTenantId,
        });
        const filename =
          format === 'csv'
            ? exportInventoryReportCsv(fresh)
            : exportInventoryReportPdf(fresh);
        toast.success(`Downloaded ${filename} (${fresh.rows.length} SKUs)`);
      } else {
        const fresh = await apiRequest<SalesReportPayload>(loggedUrl, {
          tenantId: activeTenantId,
        });
        const filename =
          format === 'csv' ? exportSalesReportCsv(fresh) : exportSalesReportPdf(fresh);
        toast.success(`Downloaded ${filename} (${fresh.rows.length} sales orders)`);
      }

      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to export report.');
    } finally {
      setExportingKey(null);
    }
  };

  const activeLoading = reportTab === 'inventory' ? loadingInv : loadingSales;

  return (
    <div className="space-y-6">
      {/* Header & Direct Download Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Reports &amp; CSV / PDF Exports
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Generate and download formatted Product Inventory and Sales &amp; Profitability reports in CSV or print-ready landscape PDF with full audit trail tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={exportingKey !== null || activeLoading}
            onClick={() => handleExport(reportTab, 'csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
          >
            {exportingKey === `${reportTab}-csv` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            )}
            <span>Download CSV</span>
          </button>

          <button
            type="button"
            disabled={exportingKey !== null || activeLoading}
            onClick={() => handleExport(reportTab, 'pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
          >
            {exportingKey === `${reportTab}-pdf` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            <span>Download Formatted PDF</span>
          </button>
        </div>
      </div>

      {/* Report Dataset Switcher & Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReportTab('inventory')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                reportTab === 'inventory'
                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              <span>Product Inventory Report</span>
            </button>

            <button
              type="button"
              onClick={() => setReportTab('sales')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                reportTab === 'sales'
                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span>Sales &amp; Profitability Report</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Filter className="h-3.5 w-3.5" />
            <span>Filters apply to both preview and exported files</span>
          </div>
        </div>

        {/* Dynamic Filter Controls */}
        {reportTab === 'inventory' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Branch Scope
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Stock Status Filter
              </label>
              <select
                value={stockStatus}
                onChange={(e) =>
                  setStockStatus(e.target.value as 'all' | 'low_stock' | 'out_of_stock' | 'expiring_30d')
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Catalog Products</option>
                <option value="low_stock">Low Stock &amp; Critical Alerts</option>
                <option value="out_of_stock">Out of Stock Only</option>
                <option value="expiring_30d">Expiring Within 30 Days</option>
              </select>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Branch Scope
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                From Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                To Date
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Sales Channel
              </label>
              <select
                value={channel}
                onChange={(e) =>
                  setChannel(e.target.value as 'all' | 'pos' | 'online' | 'scan_and_go')
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Channels</option>
                <option value="pos">POS Terminal</option>
                <option value="online">Online Storefront</option>
                <option value="scan_and_go">Scan &amp; Go</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Payment Method
              </label>
              <select
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as 'all' | 'upi' | 'cash' | 'card' | 'mixed')
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">All Payments</option>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="mixed">Mixed</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* INVENTORY REPORT PREVIEW */}
      {reportTab === 'inventory' && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Exportable SKUs</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {invReport?.summary.totalSkus ?? 0}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {(invReport?.summary.totalUnitsOnHand ?? 0).toLocaleString('en-IN')} units on hand
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Cost Valuation</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(invReport?.summary.totalCostValuationInr ?? 0)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Inventory asset value at unit cost
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Retail Valuation</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
                {formatInr(invReport?.summary.totalRetailValuationInr ?? 0)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                At active selling price
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Attention Items</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {invReport?.summary.lowStockSkus ?? 0} low
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {invReport?.summary.outOfStockSkus ?? 0} OOS · {invReport?.summary.expiring30dSkus ?? 0} exp ≤30d
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <BarChart3 className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>Product Inventory Report Preview</span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {invReport?.rows.length ?? 0} rows ready for CSV / PDF
              </span>
            </div>

            <div className="overflow-x-auto">
              {loadingInv ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Preparing inventory dataset...
                </div>
              ) : (invReport?.rows.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No inventory rows match the selected filters.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-2.5 px-4">SKU &amp; Product</th>
                      <th className="py-2.5 px-3">Category / HSN</th>
                      <th className="py-2.5 px-3 text-right">Cost / Sell</th>
                      <th className="py-2.5 px-3 text-right">On Hand</th>
                      <th className="py-2.5 px-3 text-right">Cost Value</th>
                      <th className="py-2.5 px-4 text-right">Status &amp; Expiry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {invReport!.rows.map((r) => (
                      <tr key={r.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{r.name}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {r.sku}
                            {r.barcode ? ` · ${r.barcode}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          <div>{r.categoryName}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {r.hsnCode ? `HSN ${r.hsnCode}` : 'No HSN'} · {r.gstRate}% GST
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-900 dark:text-white">{formatInr(r.sellingPrice)}</div>
                          <div className="text-[11px] text-slate-500">
                            Cost {formatInr(r.costPrice)} ({r.marginPct}%)
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {r.qtyOnHand} {r.baseUnit}
                          </div>
                          <div className="text-[11px] text-slate-500">Min {r.reorderThreshold}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                          {formatInr(r.stockCostValue)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                          <div
                            className={
                              r.stockStatus === 'out_of_stock'
                                ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                : r.isLowStock
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {r.stockStatus.replace('_', ' ')}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {r.nearestExpiry ? `Exp ${r.nearestExpiry}` : 'No expiry'}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      )}

      {/* SALES & PROFITABILITY REPORT PREVIEW */}
      {reportTab === 'sales' && (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Revenue ({salesReport?.summary.orderCount ?? 0} Orders)
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInr(salesReport?.summary.totalRevenueGrand ?? 0)}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Taxable: {formatInr(salesReport?.summary.totalTaxableSales ?? 0)} · GST: {formatInr(salesReport?.summary.totalGstTax ?? 0)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Gross Profit</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
                {formatInr(salesReport?.summary.totalGrossProfit ?? 0)}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {salesReport?.summary.grossMarginPct ?? 0}% margin · COGS {formatInr(salesReport?.summary.totalCogs ?? 0)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Operating Expenses</div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {formatInr(salesReport?.summary.totalOperatingExpenses ?? 0)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Matching period &amp; branch ledger
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Profit</div>
              <div
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  (salesReport?.summary.netProfit ?? 0) < 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatInr(salesReport?.summary.netProfit ?? 0)}
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Avg bill: {formatInr(salesReport?.summary.avgOrderValue ?? 0)}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Download className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>Sales &amp; GST Order Ledger Preview</span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {salesReport?.rows.length ?? 0} orders ready for CSV / PDF
              </span>
            </div>

            <div className="overflow-x-auto">
              {loadingSales ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Preparing sales &amp; profit dataset...
                </div>
              ) : (salesReport?.rows.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No sales orders match the selected date range or filters.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-2.5 px-4">Order &amp; Date</th>
                      <th className="py-2.5 px-3">Customer &amp; Branch</th>
                      <th className="py-2.5 px-3">Channel / Pay</th>
                      <th className="py-2.5 px-3 text-right">Taxable &amp; GST</th>
                      <th className="py-2.5 px-3 text-right">Revenue</th>
                      <th className="py-2.5 px-4 text-right">Gross Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {salesReport!.rows.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-mono">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{o.orderNo}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(o.createdAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{o.customerName}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {o.branchName} ({o.branchCode})
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] uppercase text-slate-600 dark:text-slate-300">
                          {o.channel} · {o.paymentMethod}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-800 dark:text-slate-200">{formatInr(o.subtotal)}</div>
                          <div className="text-[11px] text-slate-500">GST {formatInr(o.taxTotal)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                          {formatInr(o.grandTotal)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-teal-700 dark:text-teal-400">
                            {formatInr(o.grossProfit)}
                          </div>
                          <div className="text-[11px] text-slate-500">{o.grossMarginPct}% GM</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
};
