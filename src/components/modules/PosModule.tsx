import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Minus,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';
import {
  exportSalesReportCsv,
  exportSalesReportPdf,
  type SalesReportPayload,
} from '../../lib/reportExporter';
import { CameraBarcodeScanner } from '../pos/CameraBarcodeScanner';

interface BranchItem {
  id: string;
  name: string;
  code: string;
  city: string;
}

interface CustomerItem {
  id: string;
  fullName: string;
  phone: string;
  loyaltyPoints: number;
  segment: string;
}

interface VariantOption {
  id: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  unitName: string;
  conversionFactorToBase: number;
  costPrice: number;
  sellingPrice: number;
  mrp: number;
}

interface PosCatalogItem {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  brand: string | null;
  hsnCode: string | null;
  categoryName: string;
  baseUnit: string;
  gstRate: number;
  costPrice: number;
  sellingPrice: number;
  mrp: number;
  availableStock: number;
  stockByBranch: Record<string, number>;
  nearestExpiry: string | null;
  isLowStock: boolean;
  stockSeverity: string;
  variants: VariantOption[];
}

interface LookedUpProduct {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  brand: string | null;
  sku: string;
  barcode: string;
  categoryName: string;
  hsnCode: string | null;
  unitName: string;
  baseUnit: string;
  conversionFactorToBase: number;
  gstRate: number;
  costPrice: number;
  sellingPrice: number;
  mrp: number;
  availableStock: number;
  branchStock: number;
  nearestExpiry: string | null;
  isLowStock: boolean;
  stockSeverity: string;
  variants: VariantOption[];
}

interface LookupResponse {
  matchType: 'product' | 'variant';
  scannedCode: string;
  item: LookedUpProduct;
}

interface CartLine {
  lineKey: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  sku: string;
  barcode: string | null;
  hsnCode: string | null;
  unitName: string;
  baseUnit: string;
  conversionFactorToBase: number;
  qty: number;
  unitPrice: number;
  unitCost: number;
  mrp: number;
  gstRate: number;
  availableStock: number;
}

interface RecentOrderRow {
  id: string;
  orderNo: string;
  branchId: string;
  channel: string;
  status: string;
  subtotal: string;
  taxTotal: string;
  discountTotal: string;
  grandTotal: string;
  cogsTotal: string;
  paymentMethod: string;
  createdAt: string;
}

interface PosLoyaltySettings {
  isEnabled: boolean;
  pointsPerSpendUnit: number;
  spendUnitInr: number;
  minOrderAmountInr: number;
  silverThresholdPoints: number;
  goldThresholdPoints: number;
  platinumThresholdPoints: number;
  silverMultiplier: number;
  goldMultiplier: number;
  platinumMultiplier: number;
}

interface PosBootstrapResponse {
  organization: { name: string; gstin: string | null };
  loyaltySettings?: PosLoyaltySettings;
  branches: BranchItem[];
  customers: CustomerItem[];
  catalog: PosCatalogItem[];
  recentOrders: RecentOrderRow[];
  stats: {
    ordersToday: number;
    revenueToday: number;
    grossProfitToday: number;
    totalPosOrders: number;
  };
}

interface ReceiptData {
  orderNo: string;
  organizationName: string;
  gstin: string | null;
  branchName: string;
  branchCode: string;
  customerName: string;
  paymentMethod: string;
  createdAt: string;
  lines: Array<{
    productId: string;
    name: string;
    sku: string;
    hsnCode: string | null;
    unitName: string;
    qty: number;
    unitPrice: number;
    gstRate: number;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    taxAmount: number;
    lineTotal: number;
  }>;
  totals: {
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
  };
}

interface CheckoutResponse {
  order: { id: string; orderNo: string };
  receipt: ReceiptData;
  lowStockAlerts: Array<{
    productName: string;
    sku: string;
    remainingStock: number;
    threshold: number;
  }>;
}

type PaymentMethod = 'upi' | 'cash' | 'card' | 'mixed';

export const PosModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const queryClient = useQueryClient();

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  const [branchId, setBranchId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [exportingSalesFormat, setExportingSalesFormat] = useState<'csv' | 'pdf' | null>(null);

  const handleExportSales = async (format: 'csv' | 'pdf') => {
    if (!activeTenantId || exportingSalesFormat) return;
    setExportingSalesFormat(format);
    try {
      const params = new URLSearchParams();
      if (branchId) params.set('branchId', branchId);
      params.set('logExport', format);
      const report = await apiRequest<SalesReportPayload>(
        `/api/grocery/reports/sales?${params.toString()}`,
        { tenantId: activeTenantId }
      );
      const filename =
        format === 'csv'
          ? exportSalesReportCsv(report)
          : exportSalesReportPdf(report);
      toast.success(`Downloaded ${filename}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to export sales report.');
    } finally {
      setExportingSalesFormat(null);
    }
  };
  const [cameraOpen, setCameraOpen] = useState(false);
  const [autoAddOnScan, setAutoAddOnScan] = useState(true);
  const [manualBarcode, setManualBarcode] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Auto-populated product preview from last barcode scan
  const [scannedItem, setScannedItem] = useState<LookedUpProduct | null>(null);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);
  const [lastScanFormat, setLastScanFormat] = useState<string | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<'idle' | 'loading' | 'matched' | 'not_found'>('idle');
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Cart & billing state
  const [cart, setCart] = useState<CartLine[]>([]);
  const [billDiscount, setBillDiscount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [cashTendered, setCashTendered] = useState('');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);

  const { data: posData, isLoading } = useQuery({
    queryKey: ['grocery-pos-bootstrap', activeTenantId],
    queryFn: () =>
      apiRequest<PosBootstrapResponse>('/api/grocery/pos/bootstrap', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const branches = posData?.branches ?? [];
  const customers = posData?.customers ?? [];
  const catalog = posData?.catalog ?? [];
  const recentOrders = posData?.recentOrders ?? [];
  const stats = posData?.stats ?? {
    ordersToday: 0,
    revenueToday: 0,
    grossProfitToday: 0,
    totalPosOrders: 0,
  };

  useEffect(() => {
    if (!branchId && branches.length > 0) {
      setBranchId(branches[0].id);
    }
  }, [branches, branchId]);

  const addLookedUpItemToCart = useCallback((item: LookedUpProduct, qtyToAdd = 1) => {
    const lineKey = `${item.productId}::${item.variantId ?? 'base'}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.lineKey === lineKey);
      const nextQty = (existing?.qty ?? 0) + qtyToAdd;
      const neededBaseUnits = Math.round(nextQty * item.conversionFactorToBase);

      if (item.availableStock > 0 && neededBaseUnits > item.availableStock) {
        toast.warning(
          `Only ${item.availableStock} ${item.baseUnit} available for ${item.name}.`
        );
        return prev;
      }
      if (item.availableStock <= 0) {
        toast.error(`${item.name} is currently out of stock.`);
        return prev;
      }

      if (existing) {
        return prev.map((l) => (l.lineKey === lineKey ? { ...l, qty: nextQty } : l));
      }

      return [
        {
          lineKey,
          productId: item.productId,
          variantId: item.variantId,
          name: item.name,
          variantName: item.variantName,
          sku: item.sku,
          barcode: item.barcode,
          hsnCode: item.hsnCode,
          unitName: item.unitName,
          baseUnit: item.baseUnit,
          conversionFactorToBase: item.conversionFactorToBase,
          qty: qtyToAdd,
          unitPrice: item.sellingPrice,
          unitCost: item.costPrice,
          mrp: item.mrp,
          gstRate: item.gstRate,
          availableStock: item.availableStock,
        },
        ...prev,
      ];
    });
  }, []);

  // Resolve scanned barcode via live backend lookup endpoint
  const resolveBarcode = useCallback(
    async (rawCode: string, sourceFormat = 'MANUAL') => {
      const cleaned = rawCode.trim();
      if (!cleaned || !activeTenantId) return;

      setLastScannedCode(cleaned);
      setLastScanFormat(sourceFormat);
      setLastScanStatus('loading');
      setLookupError(null);

      try {
        const params = new URLSearchParams({ code: cleaned });
        if (branchId) params.set('branchId', branchId);

        const res = await apiRequest<LookupResponse>(
          `/api/grocery/pos/lookup?${params.toString()}`,
          { tenantId: activeTenantId }
        );

        setScannedItem(res.item);
        setLastScanStatus('matched');
        setLookupError(null);

        if (autoAddOnScan) {
          addLookedUpItemToCart(res.item, 1);
          toast.success(
            `Scanned ${res.item.name}${res.item.variantName ? ` (${res.item.variantName})` : ''} · ${formatInr(res.item.sellingPrice)}`
          );
        } else {
          toast.info(`Populated ${res.item.name} — ready to review & add.`);
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : `No product matched barcode "${cleaned}".`;
        setLastScanStatus('not_found');
        setLookupError(msg);
        toast.error(msg);
      }
    },
    [activeTenantId, branchId, autoAddOnScan, addLookedUpItemToCart]
  );

  const handleManualBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualBarcode.trim()) return;
    resolveBarcode(manualBarcode, 'BARCODE_INPUT');
    setManualBarcode('');
    barcodeInputRef.current?.focus();
  };

  const handleSelectVariantOnPreview = (variant: VariantOption | null) => {
    if (!scannedItem) return;
    const baseProd = catalog.find((p) => p.id === scannedItem.productId);
    if (!variant && baseProd) {
      setScannedItem({
        ...scannedItem,
        variantId: null,
        variantName: null,
        sku: baseProd.sku,
        barcode: baseProd.barcode ?? scannedItem.barcode,
        unitName: baseProd.baseUnit,
        conversionFactorToBase: 1,
        costPrice: baseProd.costPrice,
        sellingPrice: baseProd.sellingPrice,
        mrp: baseProd.mrp,
      });
    } else if (variant) {
      setScannedItem({
        ...scannedItem,
        variantId: variant.id,
        variantName: variant.variantName,
        sku: variant.sku,
        barcode: variant.barcode ?? scannedItem.barcode,
        unitName: variant.unitName,
        conversionFactorToBase: variant.conversionFactorToBase,
        costPrice: variant.costPrice,
        sellingPrice: variant.sellingPrice,
        mrp: variant.mrp,
      });
    }
  };

  const handleQuickAddCatalog = (prod: PosCatalogItem) => {
    const item: LookedUpProduct = {
      productId: prod.id,
      variantId: null,
      name: prod.name,
      variantName: null,
      brand: prod.brand,
      sku: prod.sku,
      barcode: prod.barcode ?? prod.sku,
      categoryName: prod.categoryName,
      hsnCode: prod.hsnCode,
      unitName: prod.baseUnit,
      baseUnit: prod.baseUnit,
      conversionFactorToBase: 1,
      gstRate: prod.gstRate,
      costPrice: prod.costPrice,
      sellingPrice: prod.sellingPrice,
      mrp: prod.mrp,
      availableStock: prod.availableStock,
      branchStock: branchId ? (prod.stockByBranch[branchId] ?? 0) : prod.availableStock,
      nearestExpiry: prod.nearestExpiry,
      isLowStock: prod.isLowStock,
      stockSeverity: prod.stockSeverity,
      variants: prod.variants,
    };
    setScannedItem(item);
    setLastScannedCode(prod.barcode ?? prod.sku);
    setLastScanFormat('CATALOG');
    setLastScanStatus('matched');
    setLookupError(null);
    addLookedUpItemToCart(item, 1);
  };

  const updateLineQty = (lineKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.lineKey !== lineKey) return l;
          const nextQty = l.qty + delta;
          if (nextQty <= 0) return null;
          const neededBase = Math.round(nextQty * l.conversionFactorToBase);
          if (neededBase > l.availableStock) {
            toast.warning(`Max available stock reached for ${l.name} (${l.availableStock} ${l.baseUnit}).`);
            return l;
          }
          return { ...l, qty: nextQty };
        })
        .filter((x): x is CartLine => x !== null)
    );
  };

  const removeLine = (lineKey: string) => {
    setCart((prev) => prev.filter((l) => l.lineKey !== lineKey));
  };

  // Live GST & gross-profit cart totals
  const billSummary = useMemo(() => {
    let subtotal = 0;
    let taxTotal = 0;
    let cogsTotal = 0;

    for (const l of cart) {
      const lineTaxable = l.qty * l.unitPrice;
      const lineTax = (lineTaxable * l.gstRate) / 100;
      subtotal += lineTaxable;
      taxTotal += lineTax;
      cogsTotal += l.qty * l.unitCost;
    }

    const cgst = Number((taxTotal / 2).toFixed(2));
    const sgst = Number((taxTotal - cgst).toFixed(2));
    const rawTotal = subtotal + taxTotal;
    const discInput = Number(billDiscount);
    const safeDiscount = Math.min(
      rawTotal,
      Math.max(0, Number.isFinite(discInput) ? discInput : 0)
    );
    const grandTotal = Number(Math.max(0, rawTotal - safeDiscount).toFixed(2));
    const grossProfit = Number((Math.max(0, subtotal - safeDiscount) - cogsTotal).toFixed(2));

    const ls = posData?.loyaltySettings;
    let loyaltyPoints = Math.floor(grandTotal / 100);
    if (ls) {
      if (!ls.isEnabled || grandTotal < ls.minOrderAmountInr || ls.spendUnitInr <= 0) {
        loyaltyPoints = 0;
      } else {
        const activeCustomer = customers.find((c) => c.id === customerId);
        const pts = activeCustomer?.loyaltyPoints ?? 0;
        const mult =
          pts >= ls.platinumThresholdPoints
            ? ls.platinumMultiplier
            : pts >= ls.goldThresholdPoints
              ? ls.goldMultiplier
              : pts >= ls.silverThresholdPoints
                ? ls.silverMultiplier
                : 1;
        loyaltyPoints = Math.floor((grandTotal / ls.spendUnitInr) * ls.pointsPerSpendUnit * mult);
      }
    }

    return {
      subtotal: Number(subtotal.toFixed(2)),
      taxTotal: Number(taxTotal.toFixed(2)),
      cgst,
      sgst,
      discount: Number(safeDiscount.toFixed(2)),
      grandTotal,
      cogsTotal: Number(cogsTotal.toFixed(2)),
      grossProfit,
      loyaltyPoints,
    };
  }, [cart, billDiscount, posData?.loyaltySettings, customers, customerId]);

  const cashChangeDue = useMemo(() => {
    if (paymentMethod !== 'cash') return 0;
    const tendered = Number(cashTendered);
    if (!Number.isFinite(tendered) || tendered <= 0) return 0;
    return Number((tendered - billSummary.grandTotal).toFixed(2));
  }, [paymentMethod, cashTendered, billSummary.grandTotal]);

  const checkoutMutation = useMutation({
    mutationFn: () =>
      apiRequest<CheckoutResponse>('/api/grocery/pos/checkout', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          branchId,
          customerId: customerId || null,
          paymentMethod,
          billDiscount: billSummary.discount,
          items: cart.map((l) => ({
            productId: l.productId,
            variantId: l.variantId,
            qty: l.qty,
            unitPrice: l.unitPrice,
            discountPercent: 0,
          })),
        },
      }),
    onSuccess: (res) => {
      setCart([]);
      setBillDiscount('0');
      setCashTendered('');
      setActiveReceipt(res.receipt);

      queryClient.invalidateQueries({ queryKey: ['grocery-pos-bootstrap', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-loyalty-overview', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-low-stock-alerts', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-inventory-movements', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });

      toast.success(
        `Sale ${res.order.orderNo} completed · ${formatInr(res.receipt.totals.grandTotal)}`
      );

      if (res.lowStockAlerts.length > 0) {
        const names = res.lowStockAlerts.map((a) => `${a.productName} (${a.remainingStock})`).join(', ');
        toast.warning(`Low stock triggered after sale: ${names}`);
      }
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : 'Unable to complete POS sale.');
    },
  });

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter((p) => {
      const variantText = p.variants.map((v) => `${v.variantName} ${v.sku} ${v.barcode ?? ''}`).join(' ');
      return `${p.name} ${p.sku} ${p.barcode ?? ''} ${p.brand ?? ''} ${p.categoryName} ${variantText}`
        .toLowerCase()
        .includes(q);
    });
  }, [catalog, catalogSearch]);

  return (
    <div className="space-y-6">
      {/* Header & Today's POS Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            POS Terminal &amp; Camera Barcode Billing
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Scan product or variant barcodes using the device camera or USB scanner to auto-populate GST pricing, FEFO stock, and checkout receipts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
            <span className="text-slate-500 dark:text-slate-400 mr-2 font-sans">Today</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {stats.ordersToday} bill{stats.ordersToday === 1 ? '' : 's'}
            </span>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
            <span className="text-slate-500 dark:text-slate-400 mr-2 font-sans">Revenue</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {formatInr(stats.revenueToday)}
            </span>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
            <span className="text-slate-500 dark:text-slate-400 mr-2 font-sans">Gross Profit</span>
            <span className="font-semibold text-teal-700 dark:text-teal-400">
              {formatInr(stats.grossProfitToday)}
            </span>
          </div>
        </div>
      </div>

      {/* Main Two-Column POS Layout: Left Scanner & Shelf (7 cols) | Right GST Billing Cart (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN */}
        <div className="xl:col-span-7 space-y-5">
          {/* Barcode Input & Camera Trigger Bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Active POS Branch
                </label>
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code} · {b.city})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Customer / Loyalty CRM
                </label>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone}) · {c.loyaltyPoints} pts
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCameraOpen((prev) => !prev)}
                className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cameraOpen
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'bg-teal-700 hover:bg-teal-800 text-white'
                }`}
              >
                <Camera className="h-4 w-4 shrink-0" />
                <span>{cameraOpen ? 'Close Camera Scanner' : 'Scan Barcode (Camera)'}</span>
              </button>

              <form onSubmit={handleManualBarcodeSubmit} className="flex-1 flex items-center gap-2">
                <div className="relative flex-1">
                  <ScanBarcode className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    value={manualBarcode}
                    onChange={(e) => setManualBarcode(e.target.value)}
                    placeholder="Scan USB barcode or type EAN / SKU & press Enter..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!manualBarcode.trim()}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                >
                  Lookup
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoAddOnScan}
                  onChange={(e) => setAutoAddOnScan(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Automatically add matched barcode items directly to the bill</span>
              </label>

              {lastScannedCode && (
                <span className="font-mono">
                  Last scan: {lastScannedCode} ({lastScanFormat})
                </span>
              )}
            </div>
          </div>

          {/* Live Device Camera Scanner Panel */}
          <CameraBarcodeScanner
            active={cameraOpen}
            onScan={(code, formatName) => resolveBarcode(code, formatName)}
            onClose={() => setCameraOpen(false)}
            lastScannedCode={lastScannedCode}
            lastMatchLabel={scannedItem?.name ?? null}
            lastScanStatus={lastScanStatus}
          />

          {/* Lookup Error Notice */}
          {lookupError && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <div className="font-semibold">Barcode not found in catalog</div>
                  <div className="mt-0.5 opacity-90">{lookupError}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLookupError(null)}
                className="text-amber-700 dark:text-amber-300 hover:opacity-75 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Auto-Populated Scanned Product Details Card */}
          {scannedItem && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] font-medium text-teal-700 dark:text-teal-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Auto-populated from barcode {scannedItem.barcode}</span>
                  </div>
                  <h2 className="mt-1 font-display text-base font-bold text-slate-900 dark:text-white">
                    {scannedItem.name}
                    {scannedItem.variantName ? ` — ${scannedItem.variantName}` : ''}
                  </h2>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {scannedItem.sku} · {scannedItem.categoryName}
                    {scannedItem.brand ? ` · ${scannedItem.brand}` : ''}
                    {scannedItem.hsnCode ? ` · HSN ${scannedItem.hsnCode}` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => addLookedUpItemToCart(scannedItem, 1)}
                  disabled={scannedItem.availableStock <= 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add +1 to Bill</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Selling Price</div>
                  <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatInr(scannedItem.sellingPrice)} / {scannedItem.unitName}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">MRP &amp; GST</div>
                  <div className="mt-0.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    MRP {formatInr(scannedItem.mrp)} · {scannedItem.gstRate}% GST
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Available Stock</div>
                  <div
                    className={`mt-0.5 font-mono font-semibold tabular-nums ${
                      scannedItem.isLowStock
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {scannedItem.availableStock} {scannedItem.baseUnit}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">FEFO Nearest Expiry</div>
                  <div className="mt-0.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {scannedItem.nearestExpiry ?? 'Non-perishable'}
                  </div>
                </div>
              </div>

              {scannedItem.variants.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Pack size:</span>
                  <button
                    type="button"
                    onClick={() => handleSelectVariantOnPreview(null)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      !scannedItem.variantId
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Base ({scannedItem.baseUnit})
                  </button>
                  {scannedItem.variants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handleSelectVariantOnPreview(v)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                        scannedItem.variantId === v.id
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {v.variantName} · {formatInr(v.sellingPrice)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Catalog Shelf (for rapid cashier selection or testing catalog barcodes) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Catalog Quick Shelf ({filteredCatalog.length} SKUs)
              </div>
              <div className="relative sm:w-64">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Filter by product, SKU, barcode..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>

            {isLoading ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading POS product catalog...
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching products in catalog.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
                {filteredCatalog.map((prod) => (
                  <div
                    key={prod.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {prod.name}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {prod.barcode ? `EAN ${prod.barcode}` : prod.sku} · {prod.gstRate}% GST ·{' '}
                        <span
                          className={
                            prod.availableStock <= 0
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : prod.isLowStock
                                ? 'text-amber-700 dark:text-amber-400'
                                : ''
                          }
                        >
                          Stock: {prod.availableStock} {prod.baseUnit}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {formatInr(prod.sellingPrice)}
                        </div>
                        <div className="text-[10px] text-slate-400">MRP {formatInr(prod.mrp)}</div>
                      </div>

                      {prod.barcode && (
                        <button
                          type="button"
                          onClick={() => resolveBarcode(prod.barcode!, 'TEST_SCAN')}
                          className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300 cursor-pointer"
                          title={`Simulate scanning barcode ${prod.barcode}`}
                        >
                          Scan
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleQuickAddCatalog(prod)}
                        disabled={prod.availableStock <= 0}
                        className="rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-35 px-2.5 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN — LIVE GST BILLING CART & CHECKOUT */}
        <div className="xl:col-span-5 space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Active POS Bill
                </h2>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {cart.reduce((s, l) => s + l.qty, 0)} item{cart.reduce((s, l) => s + l.qty, 0) === 1 ? '' : 's'}
                </span>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Cart Items List */}
            {cart.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <ScanBarcode className="h-7 w-7 text-slate-300 dark:text-slate-700 mx-auto" />
                <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Bill is empty — scan a barcode to start
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Open the camera scanner or use the barcode input to automatically populate item prices, HSN/GST slabs, and stock.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[320px] overflow-y-auto">
                {cart.map((line) => {
                  const taxable = line.qty * line.unitPrice;
                  const lineTotal = taxable + (taxable * line.gstRate) / 100;
                  return (
                    <div key={line.lineKey} className="px-5 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {line.name}
                          {line.variantName ? ` (${line.variantName})` : ''}
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {formatInr(line.unitPrice)}/{line.unitName} · {line.gstRate}% GST
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.lineKey, -1)}
                            className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="px-2.5 text-xs font-mono font-semibold tabular-nums">
                            {line.qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.lineKey, 1)}
                            className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                            aria-label="Increase quantity"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="w-20 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(lineTotal)}
                        </div>

                        <button
                          type="button"
                          onClick={() => removeLine(line.lineKey)}
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                          aria-label="Remove item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* GST Summary & Payment Checkout */}
            <div className="border-t border-slate-200 dark:border-slate-800 p-5 space-y-4 bg-slate-50/60 dark:bg-slate-950/40">
              {/* Flat Discount */}
              <div className="flex items-center justify-between gap-3 text-xs">
                <label className="text-slate-600 dark:text-slate-300">Bill Discount (INR)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={billDiscount}
                  onChange={(e) => setBillDiscount(e.target.value)}
                  className="w-28 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Tax & Margin Breakdown */}
              <div className="space-y-1.5 text-xs font-mono tabular-nums pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span className="font-sans">Taxable Subtotal</span>
                  <span>{formatInr(billSummary.subtotal)}</span>
                </div>
                <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                  <span className="font-sans">CGST + SGST</span>
                  <span>
                    {formatInr(billSummary.cgst)} + {formatInr(billSummary.sgst)}
                  </span>
                </div>
                {billSummary.discount > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400 text-[11px]">
                    <span className="font-sans">Discount</span>
                    <span>-{formatInr(billSummary.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold text-slate-900 dark:text-white">
                  <span className="font-display">Grand Total</span>
                  <span>{formatInr(billSummary.grandTotal)}</span>
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-sans">
                    Est. Gross Profit {customerId && billSummary.loyaltyPoints > 0 ? `· +${billSummary.loyaltyPoints} loyalty pts` : ''}
                  </span>
                  <span className="text-teal-700 dark:text-teal-400">
                    {formatInr(billSummary.grossProfit)}
                  </span>
                </div>
              </div>

              {/* Payment Method */}
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Payment Method
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['upi', 'cash', 'card', 'mixed'] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`rounded-lg border py-2 text-xs font-semibold uppercase transition-colors cursor-pointer ${
                        paymentMethod === m
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                {paymentMethod === 'cash' && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                        Cash Tendered (INR)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={cashTendered}
                        onChange={(e) => setCashTendered(e.target.value)}
                        placeholder={String(Math.ceil(billSummary.grandTotal))}
                        className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                        Change Due
                      </label>
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {cashChangeDue > 0 ? formatInr(cashChangeDue) : '₹0'}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || !branchId || checkoutMutation.isPending}
                onClick={() => checkoutMutation.mutate()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white py-2.5 px-4 text-xs font-semibold transition-colors cursor-pointer"
              >
                <CreditCard className="h-4 w-4" />
                <span>
                  {checkoutMutation.isPending
                    ? 'Processing GST Bill & Deducting FEFO Stock...'
                    : `Complete Sale · ${formatInr(billSummary.grandTotal)}`}
                </span>
              </button>
            </div>
          </div>

          {/* Recent POS Sales Ledger */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Receipt className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>Recent Completed Bills</span>
                <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-slate-400">
                  ({recentOrders.length})
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={exportingSalesFormat !== null}
                  onClick={() => handleExportSales('csv')}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3 w-3 text-teal-700 dark:text-teal-400" />
                  <span>{exportingSalesFormat === 'csv' ? '...' : 'CSV'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingSalesFormat !== null}
                  onClick={() => handleExportSales('pdf')}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileText className="h-3 w-3 text-teal-700 dark:text-teal-400" />
                  <span>{exportingSalesFormat === 'pdf' ? '...' : 'PDF'}</span>
                </button>
              </div>
            </div>

            {recentOrders.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Completed POS bills will appear here.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[240px] overflow-y-auto text-xs">
                {recentOrders.slice(0, 10).map((ord) => {
                  const gp = Number(ord.subtotal) - Number(ord.cogsTotal);
                  return (
                    <div
                      key={ord.id}
                      className="px-5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {ord.orderNo}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {ord.paymentMethod.toUpperCase()} ·{' '}
                          {new Date(ord.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {formatInr(Number(ord.grandTotal))}
                        </div>
                        <div className="text-[10px] text-teal-700 dark:text-teal-400">
                          GP {formatInr(gp)} · GST {formatInr(Number(ord.taxTotal))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Digital GST Tax Invoice Receipt Modal */}
      {activeReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  GST Tax Invoice · {activeReceipt.orderNo}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveReceipt(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close receipt"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="font-display font-bold text-sm text-slate-900 dark:text-white">
                    {activeReceipt.organizationName}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {activeReceipt.branchName} ({activeReceipt.branchCode})
                  </div>
                  {activeReceipt.gstin && (
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      GSTIN: {activeReceipt.gstin}
                    </div>
                  )}
                </div>
                <div className="text-right font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  <div>{activeReceipt.customerName}</div>
                  <div>{activeReceipt.paymentMethod.toUpperCase()}</div>
                  <div>{new Date(activeReceipt.createdAt).toLocaleString('en-IN')}</div>
                </div>
              </div>

              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                    <th className="py-1.5">Item</th>
                    <th className="py-1.5 text-right">Qty</th>
                    <th className="py-1.5 text-right">GST</th>
                    <th className="py-1.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {activeReceipt.lines.map((l, idx) => (
                    <tr key={`${l.productId}-${idx}`}>
                      <td className="py-2 font-sans text-slate-900 dark:text-slate-100">
                        <div>{l.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {l.sku}
                          {l.hsnCode ? ` · HSN ${l.hsnCode}` : ''}
                        </div>
                      </td>
                      <td className="py-2 text-right">
                        {l.qty} {l.unitName}
                      </td>
                      <td className="py-2 text-right">{l.gstRate}%</td>
                      <td className="py-2 text-right font-semibold">
                        {formatInr(l.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-1 font-mono tabular-nums">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span className="font-sans">Taxable Value</span>
                  <span>{formatInr(activeReceipt.totals.subtotal)}</span>
                </div>
                <div className="flex justify-between text-slate-500 text-[11px]">
                  <span className="font-sans">CGST + SGST</span>
                  <span>
                    {formatInr(activeReceipt.totals.cgstTotal)} +{' '}
                    {formatInr(activeReceipt.totals.sgstTotal)}
                  </span>
                </div>
                {activeReceipt.totals.discountTotal > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400 text-[11px]">
                    <span className="font-sans">Discount</span>
                    <span>-{formatInr(activeReceipt.totals.discountTotal)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                  <span className="font-display">Total Paid</span>
                  <span>{formatInr(activeReceipt.totals.grandTotal)}</span>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveReceipt(null)}
                className="rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                New Sale
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
