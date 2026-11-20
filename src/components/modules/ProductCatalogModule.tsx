import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  PackagePlus,
  Pencil,
  Plus,
  Scale,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';
import {
  exportInventoryReportCsv,
  exportInventoryReportPdf,
  type InventoryReportPayload,
} from '../../lib/reportExporter';
import type { CategoryRecord } from './CategoriesModule';

interface ProductVariantRow {
  id: string;
  productId: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  unitName: string;
  conversionFactorToBase: string;
  costPrice: string;
  sellingPrice: string;
  mrp: string;
}

interface BatchRow {
  id: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  productId: string;
  batchNo: string;
  expiryDate: string | null;
  qtyOnHand: number;
  costPrice: string;
  mrp: string;
}

type AlertSeverity = 'out_of_stock' | 'critical' | 'low' | 'healthy';

interface ProductRow {
  id: string;
  categoryId: string | null;
  categoryName: string;
  sku: string;
  barcode: string | null;
  name: string;
  brand: string | null;
  description: string | null;
  hsnCode: string | null;
  baseUnit: string;
  gstRate: string;
  costPrice: string;
  sellingPrice: string;
  mrp: string;
  reorderLevel: number;
  trackExpiry: boolean;
  isActive: boolean;
  totalStock: number;
  stockCostValue: number;
  marginPct: number;
  isLowStock: boolean;
  alertSeverity: AlertSeverity;
  effectiveThreshold: number;
  shortfall: number;
  suggestedRestockQty: number;
  expiringSoonCount: number;
  variants: ProductVariantRow[];
  batches: BatchRow[];
}

interface BranchSummary {
  id: string;
  name: string;
  code: string;
}

interface AlertSettings {
  defaultLowStockThreshold: number;
  useGlobalThresholdFloor: boolean;
}

interface ProductsResponse {
  products: ProductRow[];
  branches: BranchSummary[];
  alertSettings?: AlertSettings;
  metrics: {
    skuCount: number;
    totalUnits: number;
    lowStockCount: number;
    outOfStockCount?: number;
    criticalLowCount?: number;
    expiringSoonCount: number;
    totalCostValuation: number;
    defaultLowStockThreshold?: number;
    useGlobalThresholdFloor?: boolean;
  };
}

interface UnitConversionRow {
  id: string;
  productId: string | null;
  productLabel: string;
  fromUnit: string;
  toUnit: string;
  multiplier: string;
  notes: string | null;
}

interface MovementRow {
  id: string;
  movementType: string;
  qtyDelta: number;
  unitUsed: string;
  convertedBaseQty: string;
  unitCost: string;
  reason: string | null;
  referenceNo: string | null;
  createdAt: string;
  productName: string;
  productSku: string;
  baseUnit: string;
  branchName: string;
  branchCode: string;
  batchNo: string | null;
}

const BASE_UNITS = ['kg', 'g', 'ltr', 'ml', 'pcs', 'pack', 'dozen', 'box', 'case'] as const;

const productFormSchema = z.object({
  name: z.string().min(2, 'Product name is required'),
  sku: z.string().min(2, 'SKU is required'),
  barcode: z.string().optional(),
  brand: z.string().optional(),
  categoryId: z.string().optional(),
  hsnCode: z.string().optional(),
  baseUnit: z.enum(BASE_UNITS),
  gstRate: z.string().min(1),
  costPrice: z.string().min(1, 'Cost price required'),
  sellingPrice: z.string().min(1, 'Selling price required'),
  mrp: z.string().min(1, 'MRP required'),
  reorderLevel: z.string().min(1),
  trackExpiry: z.boolean(),
  openingBranchId: z.string().optional(),
  openingQty: z.string().optional(),
  openingBatchNo: z.string().optional(),
  openingExpiryDate: z.string().optional(),
});

const variantFormSchema = z.object({
  variantName: z.string().min(2, 'Variant name required'),
  sku: z.string().min(2, 'Variant SKU required'),
  barcode: z.string().optional(),
  unitName: z.string().min(1, 'Unit required'),
  conversionFactorToBase: z.string().min(1, 'Factor required'),
  costPrice: z.string().min(1),
  sellingPrice: z.string().min(1),
  mrp: z.string().min(1),
});

const conversionFormSchema = z.object({
  productId: z.string().optional(),
  fromUnit: z.string().min(1, 'Source unit required'),
  toUnit: z.string().min(1, 'Target unit required'),
  multiplier: z.string().min(1, 'Multiplier required'),
  notes: z.string().optional(),
});

type CatalogSubTab = 'catalog' | 'stock' | 'conversions';

export const ProductCatalogModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [subTab, setSubTab] = useState<CatalogSubTab>('catalog');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'expiring'>('all');

  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRow | null>(null);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [variantTargetProduct, setVariantTargetProduct] = useState<ProductRow | null>(null);

  // Low-stock threshold policy & inline SKU threshold editing
  const [showThresholdSettings, setShowThresholdSettings] = useState(false);
  const [policyThreshold, setPolicyThreshold] = useState('15');
  const [policyFloor, setPolicyFloor] = useState(false);
  const [policyApplyAll, setPolicyApplyAll] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [editingThresholdId, setEditingThresholdId] = useState<string | null>(null);
  const [inlineThresholdVal, setInlineThresholdVal] = useState('');
  const [savingInlineThreshold, setSavingInlineThreshold] = useState(false);

  // Stock adjustment form state
  const [adjProductId, setAdjProductId] = useState('');
  const [adjBranchId, setAdjBranchId] = useState('');
  const [adjBatchId, setAdjBatchId] = useState('');
  const [adjType, setAdjType] = useState<'purchase_in' | 'adjustment_in' | 'adjustment_out' | 'damage_waste' | 'opening'>('purchase_in');
  const [adjQty, setAdjQty] = useState('10');
  const [adjUnitRule, setAdjUnitRule] = useState('base'); // 'base' | conversion id | variant id
  const [adjBatchNo, setAdjBatchNo] = useState('');
  const [adjExpiryDate, setAdjExpiryDate] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjSubmitting, setAdjSubmitting] = useState(false);

  // Interactive unit converter calculator state
  const [calcValue, setCalcValue] = useState('2');
  const [calcRuleId, setCalcRuleId] = useState('');
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'pdf' | null>(null);

  const { data: catalogData, isLoading } = useQuery({
    queryKey: ['grocery-products', activeTenantId, branchFilter],
    queryFn: () =>
      apiRequest<ProductsResponse>(
        `/api/grocery/products${branchFilter ? `?branchId=${branchFilter}` : ''}`,
        { tenantId: activeTenantId }
      ),
    enabled: Boolean(activeTenantId),
  });

  const { data: categoriesData } = useQuery({
    queryKey: ['grocery-categories', activeTenantId],
    queryFn: () =>
      apiRequest<{ categories: CategoryRecord[] }>('/api/grocery/categories', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const { data: conversionsData } = useQuery({
    queryKey: ['grocery-conversions', activeTenantId],
    queryFn: () =>
      apiRequest<{ conversions: UnitConversionRow[] }>('/api/grocery/unit-conversions', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const { data: movementsData } = useQuery({
    queryKey: ['grocery-movements', activeTenantId],
    queryFn: () =>
      apiRequest<{ movements: MovementRow[] }>('/api/grocery/inventory/movements', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const productForm = useForm<z.infer<typeof productFormSchema>>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      name: '',
      sku: '',
      barcode: '',
      brand: '',
      categoryId: '',
      hsnCode: '',
      baseUnit: 'pack',
      gstRate: '5',
      costPrice: '',
      sellingPrice: '',
      mrp: '',
      reorderLevel: '15',
      trackExpiry: true,
      openingBranchId: '',
      openingQty: '',
      openingBatchNo: '',
      openingExpiryDate: '',
    },
  });

  const variantForm = useForm<z.infer<typeof variantFormSchema>>({
    resolver: zodResolver(variantFormSchema),
    defaultValues: {
      variantName: '',
      sku: '',
      barcode: '',
      unitName: 'pack',
      conversionFactorToBase: '1',
      costPrice: '',
      sellingPrice: '',
      mrp: '',
    },
  });

  const conversionForm = useForm<z.infer<typeof conversionFormSchema>>({
    resolver: zodResolver(conversionFormSchema),
    defaultValues: {
      productId: '',
      fromUnit: '',
      toUnit: '',
      multiplier: '',
      notes: '',
    },
  });

  const productsList = catalogData?.products ?? [];
  const branchesList = catalogData?.branches ?? [];
  const categoriesList = categoriesData?.categories ?? [];
  const conversionsList = conversionsData?.conversions ?? [];
  const movementsList = movementsData?.movements ?? [];
  const metrics = catalogData?.metrics ?? {
    skuCount: 0,
    totalUnits: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    criticalLowCount: 0,
    expiringSoonCount: 0,
    totalCostValuation: 0,
    defaultLowStockThreshold: 15,
    useGlobalThresholdFloor: false,
  };
  const activeAlertSettings: AlertSettings = catalogData?.alertSettings ?? {
    defaultLowStockThreshold: metrics.defaultLowStockThreshold ?? 15,
    useGlobalThresholdFloor: Boolean(metrics.useGlobalThresholdFloor),
  };
  const flaggedProducts = useMemo(
    () => productsList.filter((p) => p.isLowStock),
    [productsList]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productsList.filter((p) => {
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (stockFilter === 'low' && !p.isLowStock) return false;
      if (stockFilter === 'expiring' && p.expiringSoonCount === 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.brand ?? '').toLowerCase().includes(q) ||
        (p.hsnCode ?? '').toLowerCase().includes(q)
      );
    });
  }, [productsList, search, categoryFilter, stockFilter]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-low-stock-alerts', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-categories', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-conversions', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-movements', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] }),
    ]);
  };

  const openThresholdSettingsPanel = () => {
    setPolicyThreshold(String(activeAlertSettings.defaultLowStockThreshold));
    setPolicyFloor(activeAlertSettings.useGlobalThresholdFloor);
    setPolicyApplyAll(false);
    setShowThresholdSettings((prev) => !prev);
  };

  const handleSaveAlertPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedThreshold = Math.max(0, Math.round(Number(policyThreshold) || 0));
    setSavingPolicy(true);
    try {
      await apiRequest('/api/grocery/alerts/settings', {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: {
          defaultLowStockThreshold: parsedThreshold,
          useGlobalThresholdFloor: policyFloor,
          applyToAllProducts: policyApplyAll,
        },
      });
      toast.success(
        policyApplyAll
          ? `Low stock policy saved (${parsedThreshold} units) and applied to all SKUs.`
          : `Low stock alert policy updated (default threshold: ${parsedThreshold} units).`
      );
      setShowThresholdSettings(false);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save alert policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveInlineThreshold = async (product: ProductRow) => {
    const nextVal = Math.max(0, Math.round(Number(inlineThresholdVal)));
    if (!Number.isFinite(nextVal)) {
      toast.error('Enter a valid non-negative integer threshold.');
      return;
    }
    setSavingInlineThreshold(true);
    try {
      await apiRequest(`/api/grocery/products/${product.id}/threshold`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { reorderLevel: nextVal },
      });
      toast.success(`Updated low-stock threshold for ${product.sku} to ${nextVal} ${product.baseUnit}.`);
      setEditingThresholdId(null);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update threshold.');
    } finally {
      setSavingInlineThreshold(false);
    }
  };

  const handleQuickRestock = (p: ProductRow) => {
    setAdjProductId(p.id);
    if (p.batches[0]?.branchId) {
      setAdjBranchId(p.batches[0].branchId);
    } else if (branchesList[0]?.id) {
      setAdjBranchId(branchesList[0].id);
    }
    setAdjBatchId('');
    setAdjType('purchase_in');
    setAdjUnitRule('base');
    setAdjQty(String(Math.max(1, p.suggestedRestockQty || p.effectiveThreshold || 10)));
    setAdjReason(`Low stock replenishment (below threshold of ${p.effectiveThreshold} ${p.baseUnit})`);
    setSubTab('stock');
  };

  const openNewProduct = () => {
    setEditingProduct(null);
    productForm.reset({
      name: '',
      sku: '',
      barcode: '',
      brand: '',
      categoryId: categoriesList[0]?.id ?? '',
      hsnCode: '',
      baseUnit: 'pack',
      gstRate: '5',
      costPrice: '',
      sellingPrice: '',
      mrp: '',
      reorderLevel: '15',
      trackExpiry: true,
      openingBranchId: branchesList[0]?.id ?? '',
      openingQty: '',
      openingBatchNo: '',
      openingExpiryDate: '',
    });
    setShowProductForm(true);
  };

  const openEditProduct = (p: ProductRow) => {
    setEditingProduct(p);
    productForm.reset({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode ?? '',
      brand: p.brand ?? '',
      categoryId: p.categoryId ?? '',
      hsnCode: p.hsnCode ?? '',
      baseUnit: (BASE_UNITS.includes(p.baseUnit as (typeof BASE_UNITS)[number])
        ? p.baseUnit
        : 'pcs') as (typeof BASE_UNITS)[number],
      gstRate: String(Number(p.gstRate)),
      costPrice: String(Number(p.costPrice)),
      sellingPrice: String(Number(p.sellingPrice)),
      mrp: String(Number(p.mrp)),
      reorderLevel: String(p.reorderLevel),
      trackExpiry: p.trackExpiry,
      openingBranchId: '',
      openingQty: '',
      openingBatchNo: '',
      openingExpiryDate: '',
    });
    setShowProductForm(true);
  };

  const handleSaveProduct = async (values: z.infer<typeof productFormSchema>) => {
    const payload = {
      name: values.name,
      sku: values.sku,
      barcode: values.barcode || '',
      brand: values.brand || '',
      categoryId: values.categoryId || null,
      hsnCode: values.hsnCode || '',
      baseUnit: values.baseUnit,
      gstRate: Number(values.gstRate),
      costPrice: Number(values.costPrice),
      sellingPrice: Number(values.sellingPrice),
      mrp: Number(values.mrp),
      reorderLevel: Number(values.reorderLevel),
      trackExpiry: values.trackExpiry,
      openingBranchId: !editingProduct && values.openingBranchId ? values.openingBranchId : null,
      openingQty: !editingProduct && values.openingQty ? Number(values.openingQty) : 0,
      openingBatchNo: !editingProduct ? values.openingBatchNo || '' : '',
      openingExpiryDate: !editingProduct ? values.openingExpiryDate || '' : '',
    };

    try {
      if (editingProduct) {
        await apiRequest(`/api/grocery/products/${editingProduct.id}`, {
          method: 'PATCH',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Updated "${values.name}".`);
      } else {
        await apiRequest('/api/grocery/products', {
          method: 'POST',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Added "${values.name}" to catalog.`);
      }
      setShowProductForm(false);
      setEditingProduct(null);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save product.');
    }
  };

  const handleAddVariant = async (values: z.infer<typeof variantFormSchema>) => {
    if (!variantTargetProduct) return;
    try {
      await apiRequest(`/api/grocery/products/${variantTargetProduct.id}/variants`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          variantName: values.variantName,
          sku: values.sku,
          barcode: values.barcode || '',
          unitName: values.unitName,
          conversionFactorToBase: Number(values.conversionFactorToBase),
          costPrice: Number(values.costPrice),
          sellingPrice: Number(values.sellingPrice),
          mrp: Number(values.mrp),
        },
      });
      toast.success(`Added variant "${values.variantName}".`);
      variantForm.reset();
      setVariantTargetProduct(null);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to add variant.');
    }
  };

  const handleDeleteVariant = async (variantId: string) => {
    try {
      await apiRequest(`/api/grocery/variants/${variantId}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      });
      toast.success('Variant removed.');
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete variant.');
    }
  };

  // Resolve unit options for selected adjustment product
  const selectedAdjProduct = productsList.find((p) => p.id === adjProductId) ?? productsList[0] ?? null;
  const effectiveAdjBranchId = adjBranchId || branchesList[0]?.id || '';

  const adjUnitOptions = useMemo(() => {
    if (!selectedAdjProduct) return [];
    const opts: Array<{ id: string; label: string; unitName: string; multiplier: number }> = [
      {
        id: 'base',
        label: `Base Unit (${selectedAdjProduct.baseUnit} × 1)`,
        unitName: selectedAdjProduct.baseUnit,
        multiplier: 1,
      },
    ];
    for (const v of selectedAdjProduct.variants) {
      opts.push({
        id: `var:${v.id}`,
        label: `${v.variantName} (${v.unitName} × ${Number(v.conversionFactorToBase)} ${selectedAdjProduct.baseUnit})`,
        unitName: v.unitName,
        multiplier: Number(v.conversionFactorToBase),
      });
    }
    for (const c of conversionsList) {
      const matchesProduct = !c.productId || c.productId === selectedAdjProduct.id;
      if (matchesProduct && c.toUnit.toLowerCase() === selectedAdjProduct.baseUnit.toLowerCase()) {
        opts.push({
          id: `conv:${c.id}`,
          label: `${c.fromUnit} → ${Number(c.multiplier)} ${c.toUnit}`,
          unitName: c.fromUnit,
          multiplier: Number(c.multiplier),
        });
      }
    }
    return opts;
  }, [selectedAdjProduct, conversionsList]);

  const activeUnitChoice = adjUnitOptions.find((o) => o.id === adjUnitRule) ?? adjUnitOptions[0];
  const convertedPreviewQty = Math.max(
    0,
    Math.round((Number(adjQty) || 0) * (activeUnitChoice?.multiplier ?? 1))
  );

  const handleStockAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdjProduct || !effectiveAdjBranchId) {
      toast.error('Select a product and branch first.');
      return;
    }
    setAdjSubmitting(true);
    try {
      const response = await apiRequest<{
        postTotalStock?: number;
        lowStockAlert?: {
          triggered: boolean;
          severity: AlertSeverity;
          effectiveThreshold: number;
          suggestedRestockQty: number;
        };
      }>('/api/grocery/inventory/adjust', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          branchId: effectiveAdjBranchId,
          productId: selectedAdjProduct.id,
          batchId: adjBatchId || null,
          movementType: adjType,
          quantity: Number(adjQty),
          unitUsed: activeUnitChoice?.unitName ?? selectedAdjProduct.baseUnit,
          conversionMultiplier: activeUnitChoice?.multiplier ?? 1,
          batchNo: adjBatchNo || '',
          expiryDate: adjExpiryDate || '',
          reason: adjReason || '',
        },
      });
      toast.success(
        `Recorded ${adjType.replace('_', ' ')} (${convertedPreviewQty} ${selectedAdjProduct.baseUnit}) for ${selectedAdjProduct.name}.`
      );
      if (
        (adjType === 'adjustment_out' || adjType === 'damage_waste') &&
        response.lowStockAlert?.triggered
      ) {
        toast.warning(
          `${response.lowStockAlert.severity === 'out_of_stock' ? 'Out of Stock' : 'Low Stock'} Alert: ${selectedAdjProduct.name} is now at ${response.postTotalStock ?? 0} ${selectedAdjProduct.baseUnit} (threshold: ${response.lowStockAlert.effectiveThreshold} ${selectedAdjProduct.baseUnit}).`
        );
      }
      setAdjBatchNo('');
      setAdjExpiryDate('');
      setAdjReason('');
      setAdjBatchId('');
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Stock adjustment failed.');
    } finally {
      setAdjSubmitting(false);
    }
  };

  const handleCreateConversion = async (values: z.infer<typeof conversionFormSchema>) => {
    try {
      await apiRequest('/api/grocery/unit-conversions', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          productId: values.productId || null,
          fromUnit: values.fromUnit,
          toUnit: values.toUnit,
          multiplier: Number(values.multiplier),
          notes: values.notes || '',
        },
      });
      toast.success(`Saved conversion: 1 ${values.fromUnit} = ${values.multiplier} ${values.toUnit}.`);
      conversionForm.reset({ productId: '', fromUnit: '', toUnit: '', multiplier: '', notes: '' });
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save conversion.');
    }
  };

  const handleSeedPresets = async () => {
    try {
      const res = await apiRequest<{ insertedCount: number }>('/api/grocery/unit-conversions/presets', {
        method: 'POST',
        tenantId: activeTenantId,
      });
      toast.success(
        res.insertedCount > 0
          ? `Loaded ${res.insertedCount} standard metric & wholesale conversion rules.`
          : 'All standard conversion presets are already loaded.'
      );
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load presets.');
    }
  };

  const handleDeleteConversion = async (id: string) => {
    try {
      await apiRequest(`/api/grocery/unit-conversions/${id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      });
      toast.success('Conversion rule deleted.');
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete rule.');
    }
  };

  const handleQuickExport = async (format: 'csv' | 'pdf') => {
    if (!activeTenantId || exportingFormat) return;
    setExportingFormat(format);
    try {
      const params = new URLSearchParams();
      if (branchFilter) params.set('branchId', branchFilter);
      params.set('logExport', format);
      const report = await apiRequest<InventoryReportPayload>(
        `/api/grocery/reports/inventory?${params.toString()}`,
        { tenantId: activeTenantId }
      );
      const filename =
        format === 'csv'
          ? exportInventoryReportCsv(report)
          : exportInventoryReportPdf(report);
      toast.success(`Downloaded ${filename}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to export inventory report.');
    } finally {
      setExportingFormat(null);
    }
  };

  const activeCalcRule = conversionsList.find((c) => c.id === calcRuleId) ?? conversionsList[0] ?? null;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navProductCatalog')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage grocery SKUs, pack variants, unit conversions, batch expiry dates, and atomic stock adjustments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => handleQuickExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>{exportingFormat === 'csv' ? 'Exporting...' : 'CSV'}</span>
          </button>
          <button
            type="button"
            disabled={exportingFormat !== null}
            onClick={() => handleQuickExport('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>{exportingFormat === 'pdf' ? 'Generating...' : 'PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stock')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Boxes className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>Adjust Stock</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('catalog');
              openNewProduct();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {/* Inventory KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Catalog SKUs</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {metrics.skuCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {conversionsList.length} unit rules
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Units On Hand</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {metrics.totalUnits.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {branchesList.length} branches
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Stock Valuation (Cost)</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
            {formatInr(metrics.totalCostValuation)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Batch cost-basis ledger</div>
        </div>

        <button
          type="button"
          onClick={() => {
            setSubTab('catalog');
            setStockFilter((prev) => (prev === 'low' ? 'all' : 'low'));
          }}
          className={`text-left rounded-xl border bg-white dark:bg-slate-900 p-5 transition-colors cursor-pointer ${
            stockFilter === 'low' && subTab === 'catalog'
              ? 'border-amber-500 ring-1 ring-amber-500/40'
              : metrics.lowStockCount > 0
                ? 'border-amber-300/80 dark:border-amber-800/70 hover:border-amber-400'
                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
          title="Click to filter catalog to low-stock items"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('lowStockAlerts')}
            </span>
            {metrics.lowStockCount > 0 && (
              <AlertTriangle
                className={`h-4 w-4 shrink-0 ${
                  (metrics.outOfStockCount ?? 0) > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              />
            )}
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              (metrics.outOfStockCount ?? 0) > 0
                ? 'text-red-600 dark:text-red-400'
                : metrics.lowStockCount > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {metrics.lowStockCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {(metrics.outOfStockCount ?? 0) > 0
              ? `${metrics.outOfStockCount} out of stock · click to filter`
              : metrics.lowStockCount > 0
                ? 'Below threshold · click to filter'
                : 'All SKUs above threshold'}
          </div>
        </button>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Expiring ≤ 14 Days</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
            {metrics.expiringSoonCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Batches needing markdown</div>
        </div>
      </section>

      {/* Segmented Workspace Switcher */}
      <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
        {(
          [
            { id: 'catalog', label: 'Products & Variants' },
            { id: 'stock', label: 'Stock Adjustments & Ledger' },
            { id: 'conversions', label: 'Unit Conversions' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PRODUCTS, VARIANTS & BATCHES                                   */}
      {/* ===================================================================== */}
      {subTab === 'catalog' && (
        <div className="space-y-6">
          {/* Active Low Stock Alert Banner */}
          {metrics.lowStockCount > 0 && (
            <section className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/35 px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <AlertTriangle
                  className={`h-5 w-5 shrink-0 mt-0.5 ${
                    (metrics.outOfStockCount ?? 0) > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                    Low Stock Alert —{' '}
                    <span className="font-mono tabular-nums">{metrics.lowStockCount}</span>{' '}
                    catalog item{metrics.lowStockCount === 1 ? '' : 's'} below defined threshold
                    {(metrics.outOfStockCount ?? 0) > 0 && (
                      <span className="text-red-700 dark:text-red-300">
                        {' '}
                        · {metrics.outOfStockCount} out of stock
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-200/80 truncate">
                    Flagged:{' '}
                    {flaggedProducts
                      .slice(0, 3)
                      .map((item) => `${item.name} (${item.totalStock}/${item.effectiveThreshold} ${item.baseUnit})`)
                      .join(' · ')}
                    {flaggedProducts.length > 3 ? ` · +${flaggedProducts.length - 3} more` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setStockFilter((prev) => (prev === 'low' ? 'all' : 'low'))}
                  className="rounded-lg border border-amber-400/80 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/70 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {stockFilter === 'low' ? 'Show All Products' : 'View Flagged Only'}
                </button>
                <button
                  type="button"
                  onClick={openThresholdSettingsPanel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{t('configureThresholds')}</span>
                </button>
              </div>
            </section>
          )}

          {/* Threshold Policy Configuration Panel */}
          {showThresholdSettings && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Low Stock Alert Threshold Policy
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Define the tenant default threshold for flagging low-stock products. You can also adjust individual SKU thresholds directly in the table below.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowThresholdSettings(false)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  aria-label="Close threshold settings"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveAlertPolicy} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Default Threshold (Base Units)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    value={policyThreshold}
                    onChange={(e) => setPolicyThreshold(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="md:col-span-6 space-y-2 pb-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policyFloor}
                      onChange={(e) => setPolicyFloor(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>Enforce as minimum threshold floor across all catalog items</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={policyApplyAll}
                      onChange={(e) => setPolicyApplyAll(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>Bulk-update every existing SKU&apos;s reorder level to this threshold</span>
                  </label>
                </div>
                <div className="md:col-span-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowThresholdSettings(false)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingPolicy}
                    className="rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {savingPolicy ? 'Saving...' : 'Save Policy'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Add / Edit Product Panel */}
          {showProductForm && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {editingProduct ? `Edit Product — ${editingProduct.sku}` : 'Add Grocery Product to Catalog'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowProductForm(false);
                    setEditingProduct(null);
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={productForm.handleSubmit(handleSaveProduct)} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Product Name
                  </label>
                  <input
                    {...productForm.register('name')}
                    placeholder="e.g. Idhayam Cold-Pressed Sesame Oil 1L"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                  {productForm.formState.errors.name && (
                    <p className="mt-1 text-xs text-red-600">{productForm.formState.errors.name.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    SKU Code
                  </label>
                  <input
                    {...productForm.register('sku')}
                    placeholder="KFM-OIL-1L"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    EAN / Barcode
                  </label>
                  <input
                    {...productForm.register('barcode')}
                    placeholder="8901234500999"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    {...productForm.register('categoryId')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="">Uncategorized</option>
                    {categoriesList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({Number(c.defaultGstRate)}% GST)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Brand
                  </label>
                  <input
                    {...productForm.register('brand')}
                    placeholder="e.g. Kaveri Select"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    HSN Code
                  </label>
                  <input
                    {...productForm.register('hsnCode')}
                    placeholder="100630"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Base Inventory Unit
                  </label>
                  <select
                    {...productForm.register('baseUnit')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  >
                    {BASE_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Cost Price (INR)
                  </label>
                  <input
                    {...productForm.register('costPrice')}
                    type="number"
                    step="0.01"
                    placeholder="280"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Selling Price (INR)
                  </label>
                  <input
                    {...productForm.register('sellingPrice')}
                    type="number"
                    step="0.01"
                    placeholder="350"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    MRP (INR)
                  </label>
                  <input
                    {...productForm.register('mrp')}
                    type="number"
                    step="0.01"
                    placeholder="380"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      GST %
                    </label>
                    <select
                      {...productForm.register('gstRate')}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono"
                    >
                      {['0', '5', '12', '18', '28'].map((g) => (
                        <option key={g} value={g}>
                          {g}%
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Reorder At
                    </label>
                    <input
                      {...productForm.register('reorderLevel')}
                      type="number"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                {/* Opening Stock Batch (Creation only) */}
                {!editingProduct && (
                  <>
                    <div className="md:col-span-4 pt-3 border-t border-slate-200 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Opening Stock Batch (Optional)
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Branch
                      </label>
                      <select
                        {...productForm.register('openingBranchId')}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      >
                        {branchesList.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Opening Qty (Base Units)
                      </label>
                      <input
                        {...productForm.register('openingQty')}
                        type="number"
                        placeholder="50"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Batch No
                      </label>
                      <input
                        {...productForm.register('openingBatchNo')}
                        placeholder="BCH-26-NOV"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Expiry Date
                      </label>
                      <input
                        {...productForm.register('openingExpiryDate')}
                        type="date"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </>
                )}

                <div className="md:col-span-4 flex items-center justify-between pt-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      {...productForm.register('trackExpiry')}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>Track batch &amp; expiry dates (FEFO picking)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowProductForm(false);
                        setEditingProduct(null);
                      }}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={productForm.formState.isSubmitting}
                      className="rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      {productForm.formState.isSubmitting
                        ? 'Saving...'
                        : editingProduct
                          ? 'Save Product'
                          : 'Create Product'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Add Variant Modal / Drawer */}
          {variantTargetProduct && (
            <section className="rounded-xl border border-teal-500/60 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Add Pack Variant for {variantTargetProduct.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Base unit is <span className="font-mono">{variantTargetProduct.baseUnit}</span>. Set the conversion multiplier relative to 1 {variantTargetProduct.baseUnit}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setVariantTargetProduct(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={variantForm.handleSubmit(handleAddVariant)} className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Variant Label
                  </label>
                  <input
                    {...variantForm.register('variantName')}
                    placeholder="e.g. Wholesale Case (12x)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Variant SKU
                  </label>
                  <input
                    {...variantForm.register('sku')}
                    placeholder={`${variantTargetProduct.sku}-CS12`}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Pack Unit Name
                  </label>
                  <input
                    {...variantForm.register('unitName')}
                    placeholder="case / pouch / sack"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Factor to Base ({variantTargetProduct.baseUnit})
                  </label>
                  <input
                    {...variantForm.register('conversionFactorToBase')}
                    type="number"
                    step="0.0001"
                    placeholder="12"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Barcode (Optional)
                  </label>
                  <input
                    {...variantForm.register('barcode')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Cost (INR)
                  </label>
                  <input
                    {...variantForm.register('costPrice')}
                    type="number"
                    step="0.01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Selling (INR)
                  </label>
                  <input
                    {...variantForm.register('sellingPrice')}
                    type="number"
                    step="0.01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    MRP (INR)
                  </label>
                  <input
                    {...variantForm.register('mrp')}
                    type="number"
                    step="0.01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="md:col-span-4 flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setVariantTargetProduct(null)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={variantForm.formState.isSubmitting}
                    className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                  >
                    Save Variant
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Filter Bar & Product Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
                <div className="relative w-full sm:w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search SKU, barcode, name, HSN..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Categories</option>
                  {categoriesList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                >
                  <option value="">All Branches</option>
                  {branchesList.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={openThresholdSettingsPanel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                  <span>Threshold: {activeAlertSettings.defaultLowStockThreshold}</span>
                </button>

                <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      {
                        id: 'low',
                        label: metrics.lowStockCount > 0 ? `Low Stock (${metrics.lowStockCount})` : 'Low Stock',
                      },
                      { id: 'expiring', label: 'Expiring Soon' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStockFilter(f.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        stockFilter === f.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 pl-5 pr-2 w-8" />
                    <th className="py-3 px-3">Product &amp; SKU</th>
                    <th className="py-3 px-3">Category · HSN</th>
                    <th className="py-3 px-3 text-right">Cost / Sell / MRP</th>
                    <th className="py-3 px-3 text-right">Margin · GST</th>
                    <th className="py-3 px-3 text-right">On Hand</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        Loading product catalog...
                      </td>
                    </tr>
                  ) : filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        No products match the active filters.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => {
                      const isExpanded = expandedProductId === p.id;
                      return (
                        <React.Fragment key={p.id}>
                          <tr
                            className={`transition-colors ${
                              p.alertSeverity === 'out_of_stock'
                                ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
                                : p.isLowStock
                                  ? 'bg-amber-50/35 dark:bg-amber-950/15 hover:bg-amber-50/65 dark:hover:bg-amber-950/25'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-3.5 pl-5 pr-2">
                              <button
                                type="button"
                                onClick={() => setExpandedProductId(isExpanded ? null : p.id)}
                                className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                                aria-label="Toggle variants and batches"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-3.5 px-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-slate-900 dark:text-slate-100">
                                  {p.name}
                                </span>
                                {p.isLowStock && (
                                  <span
                                    role="status"
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                                      p.alertSeverity === 'out_of_stock'
                                        ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800/80 dark:bg-red-950/70 dark:text-red-300'
                                        : p.alertSeverity === 'critical'
                                          ? 'border-red-300/90 bg-red-50/90 text-red-700 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300'
                                          : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/70 dark:text-amber-300'
                                    }`}
                                    title={`On hand: ${p.totalStock} ${p.baseUnit} · Threshold: ${p.effectiveThreshold} ${p.baseUnit}`}
                                  >
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    <span>
                                      {p.alertSeverity === 'out_of_stock'
                                        ? t('outOfStock')
                                        : p.alertSeverity === 'critical'
                                          ? t('criticalLow')
                                          : t('lowStock')}
                                    </span>
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400">
                                {p.sku}
                                {p.barcode ? ` · ${p.barcode}` : ''} · {p.baseUnit}
                                {p.variants.length > 0 ? ` · ${p.variants.length} variants` : ''}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                              <div>{p.categoryName}</div>
                              <div className="font-mono text-[11px] text-slate-400">
                                HSN {p.hsnCode || '—'}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatInr(Number(p.sellingPrice))}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Cost {formatInr(Number(p.costPrice))} · MRP {formatInr(Number(p.mrp))}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="text-emerald-700 dark:text-emerald-400 font-medium">
                                {p.marginPct}%
                              </div>
                              <div className="text-[11px] text-slate-500">
                                GST {Number(p.gstRate).toFixed(0)}%
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div
                                className={`font-semibold ${
                                  p.alertSeverity === 'out_of_stock' || p.alertSeverity === 'critical'
                                    ? 'text-red-600 dark:text-red-400'
                                    : p.isLowStock
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {p.totalStock} {p.baseUnit}
                              </div>
                              {editingThresholdId === p.id ? (
                                <div className="mt-1 inline-flex items-center justify-end gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    max="100000"
                                    value={inlineThresholdVal}
                                    onChange={(e) => setInlineThresholdVal(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleSaveInlineThreshold(p);
                                      if (e.key === 'Escape') setEditingThresholdId(null);
                                    }}
                                    className="w-14 rounded border border-teal-500 bg-white dark:bg-slate-950 px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-right"
                                    aria-label={`Low stock threshold for ${p.name}`}
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    disabled={savingInlineThreshold}
                                    onClick={() => handleSaveInlineThreshold(p)}
                                    className="p-0.5 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950 rounded cursor-pointer"
                                    title="Save threshold"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingThresholdId(null)}
                                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded cursor-pointer"
                                    title="Cancel"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingThresholdId(p.id);
                                    setInlineThresholdVal(String(p.reorderLevel));
                                  }}
                                  className="mt-0.5 text-[11px] text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 underline decoration-dotted underline-offset-2 cursor-pointer"
                                  title="Click to edit low-stock threshold"
                                >
                                  Threshold ≤ {p.effectiveThreshold}
                                </button>
                              )}
                            </td>
                            <td className="py-3.5 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {p.isLowStock && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickRestock(p)}
                                    className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60 whitespace-nowrap cursor-pointer"
                                  >
                                    {t('restockNow')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setVariantTargetProduct(p);
                                    variantForm.reset({
                                      variantName: '',
                                      sku: `${p.sku}-V1`,
                                      barcode: '',
                                      unitName: 'case',
                                      conversionFactorToBase: '12',
                                      costPrice: String(Number(p.costPrice) * 12),
                                      sellingPrice: String(Number(p.sellingPrice) * 12),
                                      mrp: String(Number(p.mrp) * 12),
                                    });
                                  }}
                                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  + Variant
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditProduct(p)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Edit product"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                              <td colSpan={7} className="px-8 py-5">
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                                  {/* Variants List */}
                                  <div>
                                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                                      Pack Variants &amp; Base Conversion ({p.variants.length})
                                    </div>
                                    {p.variants.length === 0 ? (
                                      <p className="text-xs text-slate-500">
                                        No pack variants configured. Click &ldquo;+ Variant&rdquo; to add pouches, sacks, or wholesale cases.
                                      </p>
                                    ) : (
                                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                                        {p.variants.map((v) => (
                                          <div
                                            key={v.id}
                                            className="py-2 flex items-center justify-between gap-3 text-xs"
                                          >
                                            <div>
                                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                                {v.variantName}
                                              </span>
                                              <span className="text-slate-400 mx-1.5">·</span>
                                              <span className="font-mono text-slate-500">
                                                1 {v.unitName} = {Number(v.conversionFactorToBase)} {p.baseUnit}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-3">
                                              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                                {formatInr(Number(v.sellingPrice))}
                                              </span>
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteVariant(v.id)}
                                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                                                title="Delete variant"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" />
                                              </button>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  {/* Batches & Expiry List */}
                                  <div>
                                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                                      Stock Batches &amp; Expiry Dates ({p.batches.length})
                                    </div>
                                    {p.batches.length === 0 ? (
                                      <p className="text-xs text-slate-500">
                                        No stock batches recorded yet. Use Stock Adjustments to receive inventory.
                                      </p>
                                    ) : (
                                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                                        {p.batches.map((b) => {
                                          const daysToExpiry = b.expiryDate
                                            ? Math.ceil(
                                                (new Date(b.expiryDate).getTime() - Date.now()) /
                                                  (1000 * 60 * 60 * 24)
                                              )
                                            : null;
                                          const isSoon = daysToExpiry !== null && daysToExpiry <= 14;
                                          return (
                                            <div
                                              key={b.id}
                                              className="py-2 flex items-center justify-between gap-3 text-xs"
                                            >
                                              <div>
                                                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                                  {b.batchNo}
                                                </span>
                                                <span className="text-slate-400 mx-1.5">·</span>
                                                <span className="text-slate-600 dark:text-slate-300">
                                                  {b.branchCode}
                                                </span>
                                                {b.expiryDate && (
                                                  <>
                                                    <span className="text-slate-400 mx-1.5">·</span>
                                                    <span
                                                      className={`font-mono ${
                                                        isSoon
                                                          ? 'text-red-600 dark:text-red-400 font-semibold'
                                                          : 'text-slate-500'
                                                      }`}
                                                    >
                                                      Exp {b.expiryDate}
                                                      {isSoon ? ` (${daysToExpiry}d)` : ''}
                                                    </span>
                                                  </>
                                                )}
                                              </div>
                                              <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                                {b.qtyOnHand} {p.baseUnit}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: STOCK ADJUSTMENTS & MOVEMENT LEDGER                            */}
      {/* ===================================================================== */}
      {subTab === 'stock' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Stock Adjustment Form */}
          <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Record Stock Adjustment / Receiving
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Automatically converts cases, sacks, or pack variants into base inventory units inside an atomic database transaction.
            </p>

            <form onSubmit={handleStockAdjustSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Product
                </label>
                <select
                  value={selectedAdjProduct?.id ?? ''}
                  onChange={(e) => {
                    setAdjProductId(e.target.value);
                    setAdjBatchId('');
                    setAdjUnitRule('base');
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {productsList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku}) — {p.totalStock} {p.baseUnit}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Branch
                  </label>
                  <select
                    value={effectiveAdjBranchId}
                    onChange={(e) => setAdjBranchId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    {branchesList.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Movement Type
                  </label>
                  <select
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="purchase_in">Purchase Receiving (+)</option>
                    <option value="adjustment_in">Audit Surplus (+)</option>
                    <option value="opening">Opening Stock (+)</option>
                    <option value="adjustment_out">Manual Deduction (-)</option>
                    <option value="damage_waste">Damage / Expiry Waste (-)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quantity Entered
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={adjQty}
                    onChange={(e) => setAdjQty(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unit / Conversion Rule
                  </label>
                  <select
                    value={adjUnitRule}
                    onChange={(e) => setAdjUnitRule(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  >
                    {adjUnitOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedAdjProduct && (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">Converted Base Ledger Impact</span>
                  <span className="font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                    {adjType === 'adjustment_out' || adjType === 'damage_waste' ? '-' : '+'}
                    {convertedPreviewQty} {selectedAdjProduct.baseUnit}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Batch
                </label>
                <select
                  value={adjBatchId}
                  onChange={(e) => setAdjBatchId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                >
                  <option value="">Create New Batch (Stock-In only)</option>
                  {(selectedAdjProduct?.batches ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchNo} ({b.branchCode}) · On hand: {b.qtyOnHand}
                      {b.expiryDate ? ` · Exp ${b.expiryDate}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {!adjBatchId && adjType !== 'adjustment_out' && adjType !== 'damage_waste' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      New Batch No
                    </label>
                    <input
                      value={adjBatchNo}
                      onChange={(e) => setAdjBatchNo(e.target.value)}
                      placeholder="BCH-26-12A"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Expiry Date
                    </label>
                    <input
                      type="date"
                      value={adjExpiryDate}
                      onChange={(e) => setAdjExpiryDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reason / Reference Note
                </label>
                <input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Morning vendor GRN #402 or damaged seal write-off"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={adjSubmitting || !selectedAdjProduct}
                className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 py-2.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {adjSubmitting ? 'Posting Transaction...' : 'Commit Stock Adjustment'}
              </button>
            </form>
          </section>

          {/* Movement Ledger Table */}
          <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Immutable Stock Movement Ledger ({movementsList.length})
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-3">Product · Batch</th>
                    <th className="py-3 px-3">Type · Branch</th>
                    <th className="py-3 px-5 text-right">Delta (Base)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {movementsList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-slate-500">
                        No stock movements logged yet. Record your first adjustment on the left.
                      </td>
                    </tr>
                  ) : (
                    movementsList.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {new Date(m.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {m.productName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {m.batchNo || '—'} · Unit: {m.unitUsed}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="capitalize text-slate-700 dark:text-slate-300">
                            {m.movementType.replace('_', ' ')}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                            {m.branchCode} {m.reason ? `· ${m.reason}` : ''}
                          </div>
                        </td>
                        <td
                          className={`py-3 px-5 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                            m.qtyDelta >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta} {m.baseUnit}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: UNIT CONVERSIONS & LIVE CONVERTER                              */}
      {/* ===================================================================== */}
      {subTab === 'conversions' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Add Conversion Rule */}
            <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
                <div className="flex items-center gap-2">
                  <Scale className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Define Unit Conversion Rule
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleSeedPresets}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  Load Standard Presets
                </button>
              </div>

              <form onSubmit={conversionForm.handleSubmit(handleCreateConversion)} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    From Unit (Purchase/Bulk)
                  </label>
                  <input
                    {...conversionForm.register('fromUnit')}
                    placeholder="e.g. sack / case / kg"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Multiplier (1 From = N To)
                  </label>
                  <input
                    {...conversionForm.register('multiplier')}
                    type="number"
                    step="0.0001"
                    placeholder="25"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    To Unit (Retail/Base)
                  </label>
                  <input
                    {...conversionForm.register('toUnit')}
                    placeholder="e.g. kg / pack / g"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Scope (Global or Specific Product)
                  </label>
                  <select
                    {...conversionForm.register('productId')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="">All Products (Tenant-Wide Rule)</option>
                    {productsList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Notes
                  </label>
                  <input
                    {...conversionForm.register('notes')}
                    placeholder="Wholesale carton"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-3 flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={conversionForm.formState.isSubmitting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Save Conversion Rule</span>
                  </button>
                </div>
              </form>
            </section>

            {/* Quick Unit Conversion Calculator */}
            <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <ArrowLeftRight className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Live Receiving Converter
                  </h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verify wholesale-to-shelf pack math before receiving purchase orders.
                </p>

                {conversionsList.length === 0 ? (
                  <div className="mt-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-500 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Add a conversion rule or load standard presets to test unit math.</span>
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Conversion Rule
                      </label>
                      <select
                        value={activeCalcRule?.id ?? ''}
                        onChange={(e) => setCalcRuleId(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      >
                        {conversionsList.map((c) => (
                          <option key={c.id} value={c.id}>
                            1 {c.fromUnit} = {Number(c.multiplier)} {c.toUnit} ({c.productLabel})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Incoming Quantity ({activeCalcRule?.fromUnit})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={calcValue}
                        onChange={(e) => setCalcValue(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                      />
                    </div>

                    {activeCalcRule && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4">
                        <div className="text-xs text-slate-500">Converted Shelf Quantity</div>
                        <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
                          {((Number(calcValue) || 0) * Number(activeCalcRule.multiplier)).toLocaleString(
                            'en-IN',
                            { maximumFractionDigits: 4 }
                          )}{' '}
                          <span className="text-sm font-normal text-slate-600 dark:text-slate-300">
                            {activeCalcRule.toUnit}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Rules Directory Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Configured Conversion Rules ({conversionsList.length})
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6">Formula</th>
                    <th className="py-3 px-4">Applies To</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {conversionsList.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-500">
                        No conversion rules defined yet.
                      </td>
                    </tr>
                  ) : (
                    conversionsList.map((rule) => (
                      <tr key={rule.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-6 font-mono font-semibold text-slate-900 dark:text-white">
                          1 {rule.fromUnit} = {Number(rule.multiplier)} {rule.toUnit}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                          {rule.productLabel}
                        </td>
                        <td className="py-3.5 px-4 text-slate-500 dark:text-slate-400">
                          {rule.notes || '—'}
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteConversion(rule.id)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                            title="Delete rule"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
