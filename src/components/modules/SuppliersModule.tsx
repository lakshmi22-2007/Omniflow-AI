import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Mail,
  MapPin,
  PackageCheck,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface LinkedPoSummary {
  id: string;
  poNumber: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  status: string;
  orderDate: string;
  expectedDeliveryDate: string | null;
  paymentDueDate: string | null;
  grandTotal: string;
}

interface SupplierRecord {
  id: string;
  name: string;
  gstin: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  address: string | null;
  leadTimeDays: number;
  paymentTermsDays: number;
  paymentTermsLabel: string;
  notes: string | null;
  isActive: boolean;
  poCount: number;
  openPoCount: number;
  openPoValue: number;
  totalSpend: number;
  lastOrderDate: string | null;
  linkedPurchaseOrders: LinkedPoSummary[];
}

interface BranchOption {
  id: string;
  name: string;
  code: string;
}

interface SuppliersResponse {
  suppliers: SupplierRecord[];
  branches: BranchOption[];
  metrics: {
    totalSuppliers: number;
    activeSuppliers: number;
    avgLeadTimeDays: number;
    avgPaymentTermsDays: number;
    totalPurchaseOrders: number;
    openPoCount: number;
    openPoValue: number;
  };
}

interface PurchaseOrderItemRecord {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  orderedQty: number;
  receivedQty: number;
  unitName: string;
  unitCost: string;
  gstRate: string;
  lineTotal: string;
  batchNo: string | null;
  expiryDate: string | null;
}

interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  supplierContactName: string | null;
  supplierPhone: string | null;
  supplierLeadTimeDays: number;
  supplierPaymentTermsDays: number;
  supplierPaymentTermsLabel: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  status: 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';
  orderDate: string;
  expectedDeliveryDate: string | null;
  paymentDueDate: string | null;
  receivedAt: string | null;
  subtotal: string;
  taxTotal: string;
  grandTotal: string;
  notes: string | null;
  items: PurchaseOrderItemRecord[];
}

interface CatalogProductOption {
  id: string;
  name: string;
  sku: string;
  baseUnit: string;
  costPrice: string;
  gstRate: string;
  totalStock: number;
  isLowStock: boolean;
}

interface DraftPoLine {
  productId: string;
  orderedQty: string;
  unitCost: string;
  gstRate: string;
  batchNo: string;
  expiryDate: string;
}

const supplierFormSchema = z.object({
  name: z.string().min(2, 'Vendor name is required'),
  gstin: z.string().optional(),
  contactName: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Enter a valid email').optional().or(z.literal('')),
  city: z.string().optional(),
  address: z.string().optional(),
  leadTimeDays: z.string().min(1, 'Lead time required'),
  paymentTermsDays: z.string().min(1, 'Payment terms required'),
  notes: z.string().optional(),
  isActive: z.boolean(),
});

const PAYMENT_TERM_PRESETS = [
  { label: 'Due on Receipt (0d)', value: '0' },
  { label: 'Net 7 Days', value: '7' },
  { label: 'Net 15 Days', value: '15' },
  { label: 'Net 30 Days', value: '30' },
  { label: 'Net 45 Days', value: '45' },
  { label: 'Net 60 Days', value: '60' },
];

type SupplierSubTab = 'vendors' | 'purchase-orders';

function addDaysIso(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  if (!y || !m || !d) return baseDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.max(0, Math.round(days)));
  return dt.toISOString().slice(0, 10);
}

function formatPoStatusLabel(status: string): string {
  switch (status) {
    case 'received':
      return 'Received';
    case 'ordered':
      return 'Ordered';
    case 'partially_received':
      return 'Partially Received';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Draft';
  }
}

function getPoStatusTone(status: string): string {
  switch (status) {
    case 'received':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'ordered':
      return 'text-sky-700 dark:text-sky-400';
    case 'partially_received':
      return 'text-amber-700 dark:text-amber-400';
    case 'cancelled':
      return 'text-slate-400 dark:text-slate-500 line-through';
    default:
      return 'text-slate-600 dark:text-slate-300';
  }
}

export const SuppliersModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [subTab, setSubTab] = useState<SupplierSubTab>('vendors');
  const [search, setSearch] = useState('');
  const [vendorStatusFilter, setVendorStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [expandedSupplierId, setExpandedSupplierId] = useState<string | null>(null);

  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierRecord | null>(null);

  // Linked Purchase Orders tab state
  const [poSupplierFilter, setPoSupplierFilter] = useState('all');
  const [poStatusFilter, setPoStatusFilter] = useState('all');
  const [expandedPoId, setExpandedPoId] = useState<string | null>(null);
  const [showPoForm, setShowPoForm] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poBranchId, setPoBranchId] = useState('');
  const [poOrderDate, setPoOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [poStatusInput, setPoStatusInput] = useState<'ordered' | 'draft'>('ordered');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<DraftPoLine[]>([]);
  const [poSubmitting, setPoSubmitting] = useState(false);
  const [actioningPoId, setActioningPoId] = useState<string | null>(null);

  const { data: suppliersData, isLoading: loadingSuppliers } = useQuery({
    queryKey: ['grocery-suppliers', activeTenantId],
    queryFn: () =>
      apiRequest<SuppliersResponse>('/api/grocery/suppliers', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const { data: poData, isLoading: loadingPos } = useQuery({
    queryKey: ['grocery-purchase-orders', activeTenantId],
    queryFn: () =>
      apiRequest<{ purchaseOrders: PurchaseOrderRecord[] }>('/api/grocery/purchase-orders', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const { data: productsData } = useQuery({
    queryKey: ['grocery-products', activeTenantId, ''],
    queryFn: () =>
      apiRequest<{ products: CatalogProductOption[] }>('/api/grocery/products', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const supplierForm = useForm<z.infer<typeof supplierFormSchema>>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      name: '',
      gstin: '',
      contactName: '',
      phone: '',
      email: '',
      city: '',
      address: '',
      leadTimeDays: '3',
      paymentTermsDays: '15',
      notes: '',
      isActive: true,
    },
  });

  const suppliersList = suppliersData?.suppliers ?? [];
  const branchesList = suppliersData?.branches ?? [];
  const purchaseOrdersList = poData?.purchaseOrders ?? [];
  const catalogProducts = productsData?.products ?? [];
  const metrics = suppliersData?.metrics ?? {
    totalSuppliers: 0,
    activeSuppliers: 0,
    avgLeadTimeDays: 0,
    avgPaymentTermsDays: 0,
    totalPurchaseOrders: 0,
    openPoCount: 0,
    openPoValue: 0,
  };

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliersList.filter((s) => {
      if (vendorStatusFilter === 'active' && !s.isActive) return false;
      if (vendorStatusFilter === 'inactive' && s.isActive) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactName ?? '').toLowerCase().includes(q) ||
        (s.gstin ?? '').toLowerCase().includes(q) ||
        (s.city ?? '').toLowerCase().includes(q) ||
        (s.email ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q)
      );
    });
  }, [suppliersList, search, vendorStatusFilter]);

  const filteredPurchaseOrders = useMemo(() => {
    return purchaseOrdersList.filter((po) => {
      if (poSupplierFilter !== 'all' && po.supplierId !== poSupplierFilter) return false;
      if (poStatusFilter !== 'all' && po.status !== poStatusFilter) return false;
      return true;
    });
  }, [purchaseOrdersList, poSupplierFilter, poStatusFilter]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['grocery-suppliers', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-purchase-orders', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-products', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-low-stock-alerts', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['grocery-movements', activeTenantId] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] }),
    ]);
  };

  const openNewSupplier = () => {
    setEditingSupplier(null);
    supplierForm.reset({
      name: '',
      gstin: '',
      contactName: '',
      phone: '',
      email: '',
      city: '',
      address: '',
      leadTimeDays: '3',
      paymentTermsDays: '15',
      notes: '',
      isActive: true,
    });
    setSubTab('vendors');
    setShowSupplierForm(true);
  };

  const openEditSupplier = (s: SupplierRecord) => {
    setEditingSupplier(s);
    supplierForm.reset({
      name: s.name,
      gstin: s.gstin ?? '',
      contactName: s.contactName ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      city: s.city ?? '',
      address: s.address ?? '',
      leadTimeDays: String(s.leadTimeDays),
      paymentTermsDays: String(s.paymentTermsDays),
      notes: s.notes ?? '',
      isActive: s.isActive,
    });
    setSubTab('vendors');
    setShowSupplierForm(true);
  };

  const handleSaveSupplier = async (values: z.infer<typeof supplierFormSchema>) => {
    const payload = {
      name: values.name,
      gstin: values.gstin || '',
      contactName: values.contactName || '',
      phone: values.phone || '',
      email: values.email || '',
      city: values.city || '',
      address: values.address || '',
      leadTimeDays: Math.max(0, Math.round(Number(values.leadTimeDays) || 0)),
      paymentTermsDays: Math.max(0, Math.round(Number(values.paymentTermsDays) || 0)),
      notes: values.notes || '',
      isActive: values.isActive,
    };

    try {
      if (editingSupplier) {
        await apiRequest(`/api/grocery/suppliers/${editingSupplier.id}`, {
          method: 'PATCH',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Updated vendor "${values.name}".`);
      } else {
        await apiRequest('/api/grocery/suppliers', {
          method: 'POST',
          tenantId: activeTenantId,
          body: payload,
        });
        toast.success(`Added vendor "${values.name}".`);
      }
      setShowSupplierForm(false);
      setEditingSupplier(null);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save supplier.');
    }
  };

  const handleToggleSupplierActive = async (s: SupplierRecord) => {
    try {
      await apiRequest(`/api/grocery/suppliers/${s.id}`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { isActive: !s.isActive },
      });
      toast.success(`${s.name} marked ${s.isActive ? 'inactive' : 'active'}.`);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update vendor status.');
    }
  };

  const handleDeleteSupplier = async (s: SupplierRecord) => {
    try {
      await apiRequest(`/api/grocery/suppliers/${s.id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      });
      toast.success(`Removed vendor "${s.name}".`);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to delete vendor.');
    }
  };

  const openNewPurchaseOrder = (preselectedSupplierId?: string) => {
    const defaultSup =
      suppliersList.find((s) => s.id === preselectedSupplierId) ??
      suppliersList.find((s) => s.isActive) ??
      suppliersList[0];
    const defaultProd = catalogProducts.find((p) => p.isLowStock) ?? catalogProducts[0];

    setPoSupplierId(defaultSup?.id ?? '');
    setPoBranchId(branchesList[0]?.id ?? '');
    setPoOrderDate(new Date().toISOString().slice(0, 10));
    setPoStatusInput('ordered');
    setPoNotes('');
    setPoLines(
      defaultProd
        ? [
            {
              productId: defaultProd.id,
              orderedQty: '25',
              unitCost: String(Number(defaultProd.costPrice)),
              gstRate: String(Number(defaultProd.gstRate)),
              batchNo: '',
              expiryDate: '',
            },
          ]
        : []
    );
    setSubTab('purchase-orders');
    setShowPoForm(true);
  };

  const selectedPoSupplier = suppliersList.find((s) => s.id === poSupplierId) ?? null;
  const previewExpectedDelivery = selectedPoSupplier
    ? addDaysIso(poOrderDate, selectedPoSupplier.leadTimeDays)
    : poOrderDate;
  const previewPaymentDue = selectedPoSupplier
    ? addDaysIso(poOrderDate, selectedPoSupplier.paymentTermsDays)
    : poOrderDate;

  const poPreviewTotals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const line of poLines) {
      const q = Math.max(0, Number(line.orderedQty) || 0);
      const c = Math.max(0, Number(line.unitCost) || 0);
      const g = Math.max(0, Number(line.gstRate) || 0);
      const lineSub = q * c;
      subtotal += lineSub;
      tax += (lineSub * g) / 100;
    }
    return {
      subtotal: Number(subtotal.toFixed(2)),
      tax: Number(tax.toFixed(2)),
      grandTotal: Number((subtotal + tax).toFixed(2)),
    };
  }, [poLines]);

  const handleAddPoLine = () => {
    const nextProd =
      catalogProducts.find((p) => !poLines.some((l) => l.productId === p.id)) ?? catalogProducts[0];
    if (!nextProd) return;
    setPoLines((prev) => [
      ...prev,
      {
        productId: nextProd.id,
        orderedQty: '20',
        unitCost: String(Number(nextProd.costPrice)),
        gstRate: String(Number(nextProd.gstRate)),
        batchNo: '',
        expiryDate: '',
      },
    ]);
  };

  const handleUpdatePoLine = (index: number, patch: Partial<DraftPoLine>) => {
    setPoLines((prev) =>
      prev.map((line, i) => {
        if (i !== index) return line;
        if (patch.productId && patch.productId !== line.productId) {
          const prod = catalogProducts.find((p) => p.id === patch.productId);
          return {
            ...line,
            ...patch,
            unitCost: prod ? String(Number(prod.costPrice)) : line.unitCost,
            gstRate: prod ? String(Number(prod.gstRate)) : line.gstRate,
          };
        }
        return { ...line, ...patch };
      })
    );
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || !poBranchId) {
      toast.error('Select a supplier and receiving branch.');
      return;
    }
    if (poLines.length === 0) {
      toast.error('Add at least one product line item.');
      return;
    }
    setPoSubmitting(true);
    try {
      const res = await apiRequest<{ po: { poNumber: string } }>('/api/grocery/purchase-orders', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          supplierId: poSupplierId,
          branchId: poBranchId,
          status: poStatusInput,
          orderDate: poOrderDate,
          expectedDeliveryDate: previewExpectedDelivery,
          notes: poNotes,
          items: poLines.map((l) => ({
            productId: l.productId,
            orderedQty: Math.max(1, Math.round(Number(l.orderedQty) || 1)),
            unitCost: Math.max(0, Number(l.unitCost) || 0),
            gstRate: Math.max(0, Number(l.gstRate) || 0),
            batchNo: l.batchNo,
            expiryDate: l.expiryDate,
          })),
        },
      });
      toast.success(`Created Purchase Order ${res.po.poNumber}.`);
      setShowPoForm(false);
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to create purchase order.');
    } finally {
      setPoSubmitting(false);
    }
  };

  const handlePoAction = async (poId: string, poNumber: string, action: 'mark_ordered' | 'receive' | 'cancel') => {
    setActioningPoId(poId);
    try {
      const res = await apiRequest<{ receivedBatches: number }>(
        `/api/grocery/purchase-orders/${poId}/status`,
        {
          method: 'PATCH',
          tenantId: activeTenantId,
          body: { action },
        }
      );
      if (action === 'receive') {
        toast.success(
          `Received ${poNumber} into branch stock (${res.receivedBatches} inventory batch${res.receivedBatches === 1 ? '' : 'es'} posted).`
        );
      } else if (action === 'mark_ordered') {
        toast.success(`Marked ${poNumber} as Ordered with vendor.`);
      } else {
        toast.success(`Cancelled ${poNumber}.`);
      }
      await invalidateAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update purchase order.');
    } finally {
      setActioningPoId(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navSuppliers')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage vendor contact records, delivery lead times, payment terms, and linked purchase order receiving.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => openNewPurchaseOrder()}
            disabled={suppliersList.length === 0 || catalogProducts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>New Purchase Order</span>
          </button>
          <button
            type="button"
            onClick={openNewSupplier}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Supplier</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Suppliers</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {metrics.activeSuppliers}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.totalSuppliers} total vendor{metrics.totalSuppliers === 1 ? '' : 's'} registered
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg Delivery Lead Time
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {metrics.avgLeadTimeDays} <span className="text-sm font-normal text-slate-500">days</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Auto-applied to expected PO dates
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg Payment Terms
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
            Net {metrics.avgPaymentTermsDays}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Credit window across active vendors
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Open Purchase Orders
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {metrics.openPoCount}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatInr(metrics.openPoValue)} pending · {metrics.totalPurchaseOrders} total POs
          </div>
        </div>
      </section>

      {/* Segmented Workspace Switcher */}
      <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
        {(
          [
            { id: 'vendors', label: `Vendor Directory (${suppliersList.length})` },
            { id: 'purchase-orders', label: `Linked Purchase Orders (${purchaseOrdersList.length})` },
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
      {/* TAB 1: VENDOR DIRECTORY & INLINE LINKED PURCHASE ORDERS               */}
      {/* ===================================================================== */}
      {subTab === 'vendors' && (
        <div className="space-y-6">
          {/* Add / Edit Supplier Form */}
          {showSupplierForm && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  {editingSupplier ? `Edit Supplier — ${editingSupplier.name}` : 'Register New Supplier'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowSupplierForm(false);
                    setEditingSupplier(null);
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  aria-label="Close supplier form"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form
                onSubmit={supplierForm.handleSubmit(handleSaveSupplier)}
                className="grid grid-cols-1 md:grid-cols-4 gap-4"
              >
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Vendor / Company Name
                  </label>
                  <input
                    {...supplierForm.register('name')}
                    placeholder="e.g. Cauvery Agro Distributors Pvt Ltd"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                  {supplierForm.formState.errors.name && (
                    <p className="mt-1 text-xs text-red-600">{supplierForm.formState.errors.name.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    GSTIN
                  </label>
                  <input
                    {...supplierForm.register('gstin')}
                    placeholder="33AABCC9042K1Z1"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    City
                  </label>
                  <input
                    {...supplierForm.register('city')}
                    placeholder="Chennai / Coimbatore"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Primary Contact Person
                  </label>
                  <input
                    {...supplierForm.register('contactName')}
                    placeholder="e.g. S. Karthikeyan"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number
                  </label>
                  <input
                    {...supplierForm.register('phone')}
                    placeholder="+91 98400 71234"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email Address
                  </label>
                  <input
                    {...supplierForm.register('email')}
                    type="email"
                    placeholder="dispatch@vendor.example"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                  {supplierForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-red-600">{supplierForm.formState.errors.email.message}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Lead Time (Days)
                    </label>
                    <input
                      {...supplierForm.register('leadTimeDays')}
                      type="number"
                      min="0"
                      max="180"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Payment Terms
                    </label>
                    <select
                      {...supplierForm.register('paymentTermsDays')}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs font-mono"
                    >
                      {PAYMENT_TERM_PRESETS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Warehouse / Billing Address
                  </label>
                  <input
                    {...supplierForm.register('address')}
                    placeholder="Street, industrial estate, pincode"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Dispatch / Delivery Notes
                  </label>
                  <input
                    {...supplierForm.register('notes')}
                    placeholder="Dock window, minimum order quantity, cold-chain terms..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>

                <div className="md:col-span-4 flex items-center justify-between pt-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      {...supplierForm.register('isActive')}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span>Active vendor (available for new Purchase Orders)</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSupplierForm(false);
                        setEditingSupplier(null);
                      }}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={supplierForm.formState.isSubmitting}
                      className="rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      {supplierForm.formState.isSubmitting
                        ? 'Saving...'
                        : editingSupplier
                          ? 'Save Changes'
                          : 'Create Supplier'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Supplier Directory Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search vendor, contact, GSTIN, city..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'active', label: 'Active' },
                    { id: 'inactive', label: 'Inactive' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setVendorStatusFilter(f.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      vendorStatusFilter === f.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 pl-5 pr-2 w-8" />
                    <th className="py-3 px-3">Supplier &amp; GSTIN</th>
                    <th className="py-3 px-3">Primary Contact</th>
                    <th className="py-3 px-3 text-right">Lead Time</th>
                    <th className="py-3 px-3 text-right">Payment Terms</th>
                    <th className="py-3 px-3 text-right">Linked POs &amp; Spend</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {loadingSuppliers ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        Loading supplier directory...
                      </td>
                    </tr>
                  ) : filteredSuppliers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        No suppliers found. Click &ldquo;Add Supplier&rdquo; to register your first vendor.
                      </td>
                    </tr>
                  ) : (
                    filteredSuppliers.map((s) => {
                      const isExpanded = expandedSupplierId === s.id;
                      return (
                        <React.Fragment key={s.id}>
                          <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                            <td className="py-3.5 pl-5 pr-2">
                              <button
                                type="button"
                                onClick={() => setExpandedSupplierId(isExpanded ? null : s.id)}
                                className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                                aria-label="Toggle supplier details and linked purchase orders"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-3.5 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {s.name}
                                {!s.isActive && (
                                  <span className="ml-2 text-xs font-normal text-slate-400">
                                    · Inactive
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400">
                                {s.gstin ? `GSTIN ${s.gstin}` : 'No GSTIN'}
                                {s.city ? ` · ${s.city}` : ''}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                              <div className="font-medium text-slate-800 dark:text-slate-200">
                                {s.contactName || '—'}
                              </div>
                              <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {s.phone || '—'}
                                {s.email ? ` · ${s.email}` : ''}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {s.leadTimeDays} {s.leadTimeDays === 1 ? 'day' : 'days'}
                              </div>
                              <div className="text-[11px] text-slate-500">Delivery SLA</div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold text-teal-700 dark:text-teal-400">
                                {s.paymentTermsLabel}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {s.paymentTermsDays === 0 ? 'COD / Immediate' : `${s.paymentTermsDays}d credit`}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatInr(s.totalSpend)}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {s.poCount} PO{s.poCount === 1 ? '' : 's'}
                                {s.openPoCount > 0 ? ` · ${s.openPoCount} open` : ''}
                              </div>
                            </td>
                            <td className="py-3.5 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openNewPurchaseOrder(s.id)}
                                  disabled={!s.isActive || catalogProducts.length === 0}
                                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-40"
                                >
                                  + New PO
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditSupplier(s)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Edit supplier"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleSupplierActive(s)}
                                  className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  {s.isActive ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSupplier(s)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  title="Delete supplier"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expanded Vendor Profile + Linked Purchase Orders */}
                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                              <td colSpan={7} className="px-8 py-5">
                                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                                  <div className="lg:col-span-4 space-y-2.5 text-xs">
                                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                                      Vendor Profile &amp; Terms
                                    </div>
                                    {s.address && (
                                      <div className="flex items-start gap-2 text-slate-600 dark:text-slate-300">
                                        <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                                        <span>{s.address}</span>
                                      </div>
                                    )}
                                    {s.phone && (
                                      <div className="flex items-center gap-2 font-mono text-slate-600 dark:text-slate-300">
                                        <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                        <span>{s.phone}</span>
                                      </div>
                                    )}
                                    {s.email && (
                                      <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                                        <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                        <span>{s.email}</span>
                                      </div>
                                    )}
                                    <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                                      <Truck className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                      <span>
                                        Lead Time: <strong className="font-mono">{s.leadTimeDays}d</strong> · Terms:{' '}
                                        <strong className="font-mono">{s.paymentTermsLabel}</strong>
                                      </span>
                                    </div>
                                    {s.notes && (
                                      <p className="pt-1 text-slate-500 dark:text-slate-400 leading-relaxed">
                                        {s.notes}
                                      </p>
                                    )}
                                  </div>

                                  <div className="lg:col-span-8">
                                    <div className="flex items-center justify-between mb-2">
                                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                        Linked Purchase Orders ({s.poCount})
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPoSupplierFilter(s.id);
                                          setSubTab('purchase-orders');
                                        }}
                                        className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                                      >
                                        View all in PO Ledger
                                      </button>
                                    </div>

                                    {s.linkedPurchaseOrders.length === 0 ? (
                                      <p className="text-xs text-slate-500 py-3">
                                        No purchase orders linked to this vendor yet. Click &ldquo;+ New PO&rdquo; to create one.
                                      </p>
                                    ) : (
                                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                                        {s.linkedPurchaseOrders.map((po) => (
                                          <div
                                            key={po.id}
                                            className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                                          >
                                            <div>
                                              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                                {po.poNumber}
                                              </span>
                                              <span className="text-slate-400 mx-1.5">·</span>
                                              <span className="text-slate-600 dark:text-slate-300">
                                                {po.branchCode}
                                              </span>
                                              <span className="text-slate-400 mx-1.5">·</span>
                                              <span className="font-mono text-slate-500">
                                                ETA {po.expectedDeliveryDate || '—'}
                                              </span>
                                              <span className="text-slate-400 mx-1.5">·</span>
                                              <span className={`font-medium ${getPoStatusTone(po.status)}`}>
                                                {formatPoStatusLabel(po.status)}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-3">
                                              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                                {formatInr(Number(po.grandTotal))}
                                              </span>
                                              {(po.status === 'ordered' || po.status === 'draft') && (
                                                <button
                                                  type="button"
                                                  disabled={actioningPoId === po.id}
                                                  onClick={() => handlePoAction(po.id, po.poNumber, 'receive')}
                                                  className="rounded-md bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-50"
                                                >
                                                  Receive Stock
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        ))}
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
      {/* TAB 2: LINKED PURCHASE ORDERS & RECEIVING                             */}
      {/* ===================================================================== */}
      {subTab === 'purchase-orders' && (
        <div className="space-y-6">
          {/* Create Purchase Order Panel */}
          {showPoForm && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Create Supplier Purchase Order
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Expected delivery date and payment due date automatically inherit the selected vendor&apos;s lead time and payment terms.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPoForm(false)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleCreatePo} className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Supplier
                    </label>
                    <select
                      value={poSupplierId}
                      onChange={(e) => setPoSupplierId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      <option value="">Select vendor...</option>
                      {suppliersList
                        .filter((s) => s.isActive)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.leadTimeDays}d lead · {s.paymentTermsLabel})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Receiving Branch
                    </label>
                    <select
                      value={poBranchId}
                      onChange={(e) => setPoBranchId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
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
                      Order Date
                    </label>
                    <input
                      type="date"
                      value={poOrderDate}
                      onChange={(e) => setPoOrderDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>

                {/* Live Derived Vendor Schedule Preview */}
                {selectedPoSupplier && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-300">
                      <span>
                        Contact: <strong className="text-slate-900 dark:text-white">{selectedPoSupplier.contactName || '—'}</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Expected Delivery:{' '}
                        <strong className="font-mono text-slate-900 dark:text-white">
                          {previewExpectedDelivery}
                        </strong>{' '}
                        ({selectedPoSupplier.leadTimeDays}d lead)
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Payment Due:{' '}
                        <strong className="font-mono text-teal-700 dark:text-teal-400">
                          {previewPaymentDue}
                        </strong>{' '}
                        ({selectedPoSupplier.paymentTermsLabel})
                      </span>
                    </div>
                    <div className="inline-flex items-center gap-2">
                      <label className="text-slate-500">Initial Status:</label>
                      <select
                        value={poStatusInput}
                        onChange={(e) => setPoStatusInput(e.target.value as 'ordered' | 'draft')}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      >
                        <option value="ordered">Ordered (Sent to Vendor)</option>
                        <option value="draft">Draft</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* PO Line Items */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Order Line Items ({poLines.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleAddPoLine}
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Product Line</span>
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {poLines.map((line, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end border-b border-slate-100 dark:border-slate-800 pb-3"
                      >
                        <div className="md:col-span-4">
                          <label className="block text-[11px] text-slate-500 mb-1">Catalog SKU</label>
                          <select
                            value={line.productId}
                            onChange={(e) => handleUpdatePoLine(idx, { productId: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                          >
                            {catalogProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.sku}){p.isLowStock ? ' — LOW STOCK' : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] text-slate-500 mb-1">Qty</label>
                          <input
                            type="number"
                            min="1"
                            value={line.orderedQty}
                            onChange={(e) => handleUpdatePoLine(idx, { orderedQty: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] text-slate-500 mb-1">Unit Cost (INR)</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={line.unitCost}
                            onChange={(e) => handleUpdatePoLine(idx, { unitCost: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div className="md:col-span-1">
                          <label className="block text-[11px] text-slate-500 mb-1">GST %</label>
                          <input
                            type="number"
                            min="0"
                            max="28"
                            value={line.gstRate}
                            onChange={(e) => handleUpdatePoLine(idx, { gstRate: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] text-slate-500 mb-1">Expiry (Optional)</label>
                          <input
                            type="date"
                            value={line.expiryDate}
                            onChange={(e) => handleUpdatePoLine(idx, { expiryDate: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div className="md:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={poLines.length <= 1}
                            className="p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-2">
                  <div className="md:col-span-6">
                    <input
                      value={poNotes}
                      onChange={(e) => setPoNotes(e.target.value)}
                      placeholder="Optional PO notes (e.g. Gate delivery instructions, invoice reference)"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="md:col-span-6 flex flex-wrap items-center justify-end gap-4">
                    <div className="text-right text-xs font-mono tabular-nums">
                      <span className="text-slate-500">
                        Subtotal {formatInr(poPreviewTotals.subtotal)} + GST {formatInr(poPreviewTotals.tax)} ={' '}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {formatInr(poPreviewTotals.grandTotal)}
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={poSubmitting}
                      className="rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      {poSubmitting ? 'Creating PO...' : 'Create Purchase Order'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Purchase Orders Filter Bar & Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={poSupplierFilter}
                  onChange={(e) => setPoSupplierFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
                >
                  <option value="all">All Suppliers</option>
                  {suppliersList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'draft', label: 'Draft' },
                    { id: 'ordered', label: 'Ordered' },
                    { id: 'received', label: 'Received' },
                    { id: 'cancelled', label: 'Cancelled' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setPoStatusFilter(s.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      poStatusFilter === s.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 pl-5 pr-2 w-8" />
                    <th className="py-3 px-3">PO Number · Branch</th>
                    <th className="py-3 px-3">Supplier · Terms</th>
                    <th className="py-3 px-3">Delivery &amp; Due Dates</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Total (incl. GST)</th>
                    <th className="py-3 px-5 text-right">Workflow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {loadingPos ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        Loading purchase orders...
                      </td>
                    </tr>
                  ) : filteredPurchaseOrders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                        No purchase orders match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredPurchaseOrders.map((po) => {
                      const isExpanded = expandedPoId === po.id;
                      const isBusy = actioningPoId === po.id;
                      return (
                        <React.Fragment key={po.id}>
                          <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                            <td className="py-3.5 pl-5 pr-2">
                              <button
                                type="button"
                                onClick={() => setExpandedPoId(isExpanded ? null : po.id)}
                                className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                                aria-label="Toggle purchase order line items"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-3.5 px-3">
                              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                                {po.poNumber}
                              </div>
                              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                {po.branchCode} · {po.items.length} line{po.items.length === 1 ? '' : 's'}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-xs">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {po.supplierName}
                              </div>
                              <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                                {po.supplierLeadTimeDays}d lead · {po.supplierPaymentTermsLabel}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 font-mono text-xs tabular-nums">
                              <div className="text-slate-900 dark:text-slate-100">
                                ETA {po.expectedDeliveryDate || '—'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Ordered {po.orderDate} · Due {po.paymentDueDate || '—'}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-xs">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${getPoStatusTone(po.status)}`}
                              >
                                {po.status === 'received' ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                ) : (
                                  <Clock className="h-3.5 w-3.5" />
                                )}
                                <span>{formatPoStatusLabel(po.status)}</span>
                              </span>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatInr(Number(po.grandTotal))}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                GST {formatInr(Number(po.taxTotal))}
                              </div>
                            </td>
                            <td className="py-3.5 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {po.status === 'draft' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handlePoAction(po.id, po.poNumber, 'mark_ordered')}
                                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                                  >
                                    Mark Ordered
                                  </button>
                                )}
                                {(po.status === 'ordered' || po.status === 'draft') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handlePoAction(po.id, po.poNumber, 'receive')}
                                    className="inline-flex items-center gap-1 rounded-md bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
                                  >
                                    <PackageCheck className="h-3.5 w-3.5" />
                                    <span>{isBusy ? 'Posting...' : 'Receive into Stock'}</span>
                                  </button>
                                )}
                                {(po.status === 'draft' || po.status === 'ordered') && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handlePoAction(po.id, po.poNumber, 'cancel')}
                                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-500 hover:text-red-600 cursor-pointer disabled:opacity-50"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                              <td colSpan={7} className="px-8 py-4">
                                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                                  Line Items for {po.poNumber}
                                  {po.notes ? (
                                    <span className="font-normal text-slate-500 ml-2">· {po.notes}</span>
                                  ) : null}
                                </div>
                                <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                                  {po.items.map((item) => (
                                    <div
                                      key={item.id}
                                      className="py-2 flex flex-wrap items-center justify-between gap-4 text-xs"
                                    >
                                      <div>
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {item.productName}
                                        </span>
                                        <span className="text-slate-400 mx-1.5">·</span>
                                        <span className="font-mono text-slate-500">{item.productSku}</span>
                                        {item.batchNo && (
                                          <>
                                            <span className="text-slate-400 mx-1.5">·</span>
                                            <span className="font-mono text-slate-500">
                                              Batch {item.batchNo}
                                            </span>
                                          </>
                                        )}
                                      </div>
                                      <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300 flex items-center gap-4">
                                        <span>
                                          Ordered {item.orderedQty} / Recv {item.receivedQty} {item.unitName}
                                        </span>
                                        <span>@ {formatInr(Number(item.unitCost))}</span>
                                        <span>GST {Number(item.gstRate).toFixed(0)}%</span>
                                        <span className="font-semibold text-slate-900 dark:text-white">
                                          {formatInr(Number(item.lineTotal))}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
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
    </div>
  );
};
