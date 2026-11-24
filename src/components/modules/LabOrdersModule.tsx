import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileCheck2,
  FileUp,
  FlaskRound,
  Microscope,
  Plus,
  RotateCcw,
  Search,
  TestTubes,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { auth } from '../../lib/firebase';
import { formatInr } from '../../lib/i18n';

interface ParameterDef {
  key: string;
  label: string;
  unit: string;
  minNormal: number | null;
  maxNormal: number | null;
  referenceRangeText: string;
}

interface DiagnosticTestItem {
  id: string;
  testCode: string;
  testName: string;
  category: string;
  sampleType: string;
  turnaroundHours: number;
  priceInr: number;
  fastingRequired: boolean;
  parameters: ParameterDef[];
  isActive: boolean;
}

interface EvaluatedAnalyte {
  key: string;
  label: string;
  value: string;
  numericValue: number | null;
  unit: string;
  referenceRangeText: string;
  flag: 'normal' | 'low' | 'high' | 'critical';
}

interface LabUploadSummary {
  id: string;
  versionNo: number;
  values: EvaluatedAnalyte[];
  abnormalCount: number;
  criticalCount: number;
  technicianSummary: string | null;
  fileName: string | null;
  fileMimeType: string | null;
  fileSizeBytes: number | null;
  hasAttachment: boolean;
  uploadedByName: string | null;
  uploadedAt: string;
}

interface LabOrderItem {
  id: string;
  orderNo: string;
  patientId: string;
  patientName: string;
  patientUhid: string;
  patientPhone: string;
  patientGender: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  branchName: string;
  diagnosticTestId: string | null;
  testCode: string;
  testName: string;
  priority: 'routine' | 'urgent' | 'stat';
  sampleType: string;
  clinicalNotes: string | null;
  sampleCollectedAt: string | null;
  status: 'ordered' | 'sample_collected' | 'processing' | 'reported';
  resultSummary: string | null;
  doctorSignOffStatus: 'pending' | 'approved' | 'revision_requested';
  doctorSignOffNotes: string | null;
  signedOffByDoctorId: string | null;
  signedOffByDoctorName: string | null;
  signedOffAt: string | null;
  createdAt: string;
  testParameters: ParameterDef[];
  turnaroundHours: number;
  priceInr: number;
  uploadVersionCount: number;
  latestUpload: LabUploadSummary | null;
}

interface LabOrdersResponse {
  tenantIndustry: string;
  kpis: {
    totalOrders: number;
    inProgressCount: number;
    pendingSignOffCount: number;
    approvedCount: number;
    abnormalOrdersCount: number;
    criticalOrdersCount: number;
    catalogCount: number;
  };
  diagnosticTests: DiagnosticTestItem[];
  doctors: Array<{ id: string; fullName: string; specialization: string; registrationNo: string }>;
  patients: Array<{ id: string; uhid: string; fullName: string; phone: string; gender: string }>;
  orders: LabOrderItem[];
}

const ORDER_STATUS_META: Record<string, { label: string; color: string }> = {
  ordered: { label: 'Ordered', color: 'text-slate-600 dark:text-slate-300' },
  sample_collected: { label: 'Sample Collected', color: 'text-sky-700 dark:text-sky-400' },
  processing: { label: 'Processing in Lab', color: 'text-amber-700 dark:text-amber-400' },
  reported: { label: 'Results Uploaded', color: 'text-teal-700 dark:text-teal-400' },
};

const SIGNOFF_META: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending Doctor Sign-Off', color: 'text-amber-700 dark:text-amber-400 font-semibold' },
  approved: { label: 'Doctor Signed & Approved', color: 'text-emerald-700 dark:text-emerald-400 font-semibold' },
  revision_requested: { label: 'Revision Requested', color: 'text-red-600 dark:text-red-400 font-semibold' },
};

const FLAG_META: Record<string, { label: string; color: string }> = {
  normal: { label: 'Normal', color: 'text-emerald-700 dark:text-emerald-400' },
  low: { label: 'Low', color: 'text-amber-700 dark:text-amber-400 font-semibold' },
  high: { label: 'High', color: 'text-amber-700 dark:text-amber-400 font-semibold' },
  critical: { label: 'Critical', color: 'text-red-600 dark:text-red-400 font-bold' },
};

const SAMPLE_LABELS: Record<string, string> = {
  whole_blood: 'Whole Blood (EDTA)',
  serum: 'Serum',
  plasma: 'Plasma',
  urine: 'Urine',
  swab: 'Swab',
  imaging: 'Imaging',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatFileSize(bytes: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const LabOrdersModule: React.FC = () => {
  const { activeTenantId, memberships, setActiveTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [activeSubTab, setActiveSubTab] = useState<'orders' | 'signoff' | 'catalog'>('orders');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ordered' | 'sample_collected' | 'processing' | 'reported'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);

  // Modals
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [uploadOrder, setUploadOrder] = useState<LabOrderItem | null>(null);
  const [newTestOpen, setNewTestOpen] = useState(false);

  // New Lab Order Form State
  const [orderPatientId, setOrderPatientId] = useState('');
  const [orderDoctorId, setOrderDoctorId] = useState('');
  const [orderTestId, setOrderTestId] = useState('');
  const [orderPriority, setOrderPriority] = useState<'routine' | 'urgent' | 'stat'>('routine');
  const [orderClinicalNotes, setOrderClinicalNotes] = useState('');

  // Upload Results Form State
  const [uploadMeasurements, setUploadMeasurements] = useState<
    Array<{
      key: string;
      label: string;
      value: string;
      unit: string;
      minNormal: number | null;
      maxNormal: number | null;
      referenceRangeText: string;
    }>
  >([]);
  const [uploadSummary, setUploadSummary] = useState('');
  const [uploadFileMeta, setUploadFileMeta] = useState<{
    fileName: string;
    fileMimeType: string;
    fileSizeBytes: number;
    fileContentBase64: string;
  } | null>(null);

  // Doctor Sign-Off Form State
  const [signOffDoctorId, setSignOffDoctorId] = useState('');
  const [signOffNotes, setSignOffNotes] = useState('');

  // New Diagnostic Test Catalog Form State
  const [testCode, setTestCode] = useState('');
  const [testName, setTestName] = useState('');
  const [testCategory, setTestCategory] = useState<
    'hematology' | 'biochemistry' | 'endocrinology' | 'microbiology' | 'immunology' | 'radiology'
  >('biochemistry');
  const [testSampleType, setTestSampleType] = useState<
    'whole_blood' | 'serum' | 'plasma' | 'urine' | 'swab' | 'imaging'
  >('serum');
  const [testTat, setTestTat] = useState('6');
  const [testPrice, setTestPrice] = useState('450');
  const [testFasting, setTestFasting] = useState(false);
  const [testParams, setTestParams] = useState<
    Array<{ label: string; unit: string; minNormal: string; maxNormal: string; referenceRangeText: string }>
  >([{ label: 'Primary Analyte', unit: 'mg/dL', minNormal: '70', maxNormal: '110', referenceRangeText: '70 - 110 mg/dL' }]);

  const clinicMembership = useMemo(
    () => memberships.find((m) => m.industry === 'clinic'),
    [memberships]
  );

  const { data, isLoading, error } = useQuery({
    queryKey: ['clinic-lab-orders', activeTenantId, statusFilter, searchQuery],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      return apiRequest<LabOrdersResponse>(`/api/clinic/lab-orders?${params.toString()}`, {
        tenantId: activeTenantId,
      });
    },
    enabled: Boolean(activeTenantId),
  });

  const orders = data?.orders ?? [];
  const diagnosticTests = data?.diagnosticTests ?? [];
  const doctors = data?.doctors ?? [];
  const patients = data?.patients ?? [];
  const kpis = data?.kpis;

  // Reported orders for Doctor Sign-Off workspace (pending first, then revision, then approved)
  const signOffOrders = useMemo(() => {
    const reported = orders.filter((o) => o.latestUpload !== null);
    const rank = { pending: 1, revision_requested: 2, approved: 3 };
    return [...reported].sort((a, b) => {
      const ra = rank[a.doctorSignOffStatus] ?? 4;
      const rb = rank[b.doctorSignOffStatus] ?? 4;
      if (ra !== rb) return ra - rb;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [orders]);

  const activeReviewOrder = useMemo(() => {
    if (signOffOrders.length === 0) return null;
    if (selectedReviewId) {
      const found = signOffOrders.find((o) => o.id === selectedReviewId);
      if (found) return found;
    }
    return signOffOrders[0];
  }, [signOffOrders, selectedReviewId]);

  const invalidateLab = () => {
    queryClient.invalidateQueries({ queryKey: ['clinic-lab-orders', activeTenantId] });
  };

  const createOrderMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ order: { orderNo: string } }>('/api/clinic/lab-orders', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          patientId: orderPatientId,
          doctorId: orderDoctorId,
          diagnosticTestId: orderTestId,
          priority: orderPriority,
          clinicalNotes: orderClinicalNotes.trim() || undefined,
        },
      }),
    onSuccess: (res) => {
      toast.success(`Created lab order ${res.order.orderNo}.`);
      setNewOrderOpen(false);
      setOrderClinicalNotes('');
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to create lab order.');
    },
  });

  const statusMutation = useMutation({
    mutationFn: (payload: { id: string; status: 'sample_collected' | 'processing'; orderNo: string }) =>
      apiRequest(`/api/clinic/lab-orders/${payload.id}/status`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { status: payload.status },
      }),
    onSuccess: (_res, vars) => {
      toast.success(`Order ${vars.orderNo} updated to ${ORDER_STATUS_META[vars.status]?.label}.`);
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to update lab status.');
    },
  });

  const uploadResultsMutation = useMutation({
    mutationFn: () => {
      if (!uploadOrder) throw new Error('No lab order selected.');
      return apiRequest(`/api/clinic/lab-orders/${uploadOrder.id}/results`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          values: uploadMeasurements,
          technicianSummary: uploadSummary,
          fileName: uploadFileMeta?.fileName ?? null,
          fileMimeType: uploadFileMeta?.fileMimeType ?? null,
          fileSizeBytes: uploadFileMeta?.fileSizeBytes ?? null,
          fileContentBase64: uploadFileMeta?.fileContentBase64 ?? null,
        },
      });
    },
    onSuccess: () => {
      toast.success('Lab results uploaded and queued for doctor approval & sign-off.');
      const reviewedId = uploadOrder?.id ?? null;
      setUploadOrder(null);
      setUploadFileMeta(null);
      setUploadSummary('');
      if (reviewedId) setSelectedReviewId(reviewedId);
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to upload lab results.');
    },
  });

  const signOffMutation = useMutation({
    mutationFn: (payload: { orderId: string; decision: 'approve' | 'request_revision' }) =>
      apiRequest(`/api/clinic/lab-orders/${payload.orderId}/sign-off`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          decision: payload.decision,
          doctorId: signOffDoctorId || activeReviewOrder?.doctorId || doctors[0]?.id,
          signOffNotes,
        },
      }),
    onSuccess: (_res, vars) => {
      toast.success(
        vars.decision === 'approve'
          ? 'Diagnostic report approved and signed off by physician.'
          : 'Revision requested — order returned to laboratory processing.'
      );
      setSignOffNotes('');
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to record doctor sign-off.');
    },
  });

  const createTestMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/lab-orders/tests', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          testCode,
          testName,
          category: testCategory,
          sampleType: testSampleType,
          turnaroundHours: Number(testTat || 6),
          priceInr: Number(testPrice || 0),
          fastingRequired: testFasting,
          parameters: testParams.map((p, idx) => ({
            key: p.label.toLowerCase().replace(/[^a-z0-9]+/g, '_') || `param_${idx + 1}`,
            label: p.label,
            unit: p.unit,
            minNormal: p.minNormal.trim() !== '' ? Number(p.minNormal) : null,
            maxNormal: p.maxNormal.trim() !== '' ? Number(p.maxNormal) : null,
            referenceRangeText: p.referenceRangeText,
          })),
        },
      }),
    onSuccess: () => {
      toast.success(`Added diagnostic test '${testName}' to catalog.`);
      setNewTestOpen(false);
      setTestCode('');
      setTestName('');
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to add diagnostic test.');
    },
  });

  const bootstrapMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/queue/bootstrap-demo', {
        method: 'POST',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Initialized clinic doctors, patients, and lab panels.');
      invalidateLab();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to initialize clinic records.');
    },
  });

  const openNewOrderModal = () => {
    setOrderPatientId(patients[0]?.id ?? '');
    setOrderDoctorId(doctors[0]?.id ?? '');
    setOrderTestId(diagnosticTests[0]?.id ?? '');
    setOrderPriority('routine');
    setNewOrderOpen(true);
  };

  const openUploadModal = (order: LabOrderItem) => {
    setUploadOrder(order);
    const params: ParameterDef[] =
      order.testParameters.length > 0
        ? order.testParameters
        : [
            {
              key: 'result_value',
              label: order.testName,
              unit: '',
              minNormal: null,
              maxNormal: null,
              referenceRangeText: 'See reference sheet',
            },
          ];

    const priorValues = new Map(
      (order.latestUpload?.values ?? []).map((v) => [v.key, v.value])
    );

    setUploadMeasurements(
      params.map((p) => ({
        key: p.key,
        label: p.label,
        value: priorValues.get(p.key) ?? '',
        unit: p.unit,
        minNormal: p.minNormal,
        maxNormal: p.maxNormal,
        referenceRangeText: p.referenceRangeText,
      }))
    );
    setUploadSummary(order.latestUpload?.technicianSummary ?? '');
    setUploadFileMeta(null);
  };

  const handleFileSelect = (file: File | null) => {
    if (!file) {
      setUploadFileMeta(null);
      return;
    }
    if (file.size > 1_500_000) {
      toast.error('Lab report attachment must be 1.5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      setUploadFileMeta({
        fileName: file.name,
        fileMimeType: file.type || 'application/octet-stream',
        fileSizeBytes: file.size,
        fileContentBase64: base64,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadAttachment = async (uploadId: string, fileName: string) => {
    if (!activeTenantId) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      const response = await fetch(`/api/clinic/lab-orders/uploads/${uploadId}/file`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Tenant-Id': activeTenantId,
        },
      });
      if (!response.ok) {
        throw new Error('Unable to download attached lab report.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navLabOrders')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage diagnostic test catalogs, lab orders, structured & file result uploads, and licensed physician report approval and sign-off.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeSubTab === 'catalog' ? (
            <button
              type="button"
              onClick={() => setNewTestOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Diagnostic Test</span>
            </button>
          ) : (
            doctors.length > 0 &&
            patients.length > 0 && (
              <button
                type="button"
                onClick={openNewOrderModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Lab Order</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Cross-industry empty clinic guard */}
      {!isLoading && doctors.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <div className="flex items-start gap-3">
            <Microscope className="h-6 w-6 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Clinic Doctors & Patients Required for Lab Orders
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                This organization ({data?.tenantIndustry ?? 'non-clinic'}) has {diagnosticTests.length}{' '}
                diagnostic test templates ready, but no registered clinic doctors or patients yet. Switch to your Clinic workspace or initialize sample OPD doctors & patients here.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {clinicMembership && clinicMembership.tenantId !== activeTenantId && (
              <button
                type="button"
                onClick={() => setActiveTenantId(clinicMembership.tenantId)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Building2 className="h-3.5 w-3.5" />
                <span>Switch to {clinicMembership.organizationName}</span>
              </button>
            )}
            <button
              type="button"
              disabled={bootstrapMutation.isPending}
              onClick={() => bootstrapMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <TestTubes className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              <span>
                {bootstrapMutation.isPending
                  ? 'Initializing...'
                  : 'Initialize Clinic Doctors & Sample Lab Orders'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 4-Card KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Active Lab Processing
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {kpis?.inProgressCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {kpis?.totalOrders ?? 0} total orders · {kpis?.catalogCount ?? 0} test panels
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Pending Doctor Sign-Off
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {kpis?.pendingSignOffCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Uploaded reports awaiting physician attestation
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Abnormal / Critical Flags
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
                {kpis?.abnormalOrdersCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {kpis?.criticalOrdersCount ?? 0} with critical out-of-range analytes
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Doctor Signed & Approved
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {kpis?.approvedCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Verified and cleared for patient release
              </div>
            </div>
          </section>

          {/* Sub-Tab Switcher */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
              <button
                type="button"
                onClick={() => setActiveSubTab('orders')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSubTab === 'orders'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <TestTubes className="h-3.5 w-3.5" />
                <span>Lab Orders & Result Upload</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('signoff')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSubTab === 'signoff'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>
                  Doctor Sign-Off Queue
                  {(kpis?.pendingSignOffCount ?? 0) > 0 ? ` (${kpis?.pendingSignOffCount})` : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('catalog')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSubTab === 'catalog'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <FlaskRound className="h-3.5 w-3.5" />
                <span>Diagnostic Test Catalog ({diagnosticTests.length})</span>
              </button>
            </div>

            {activeSubTab === 'orders' && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
                >
                  <option value="all">All Statuses</option>
                  <option value="ordered">Ordered</option>
                  <option value="sample_collected">Sample Collected</option>
                  <option value="processing">Processing</option>
                  <option value="reported">Results Uploaded</option>
                </select>
                <div className="relative w-full sm:w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search order #, patient, test..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            )}
          </div>

          {/* TAB 1: LAB ORDERS & RESULT UPLOAD */}
          {activeSubTab === 'orders' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Diagnostic Lab Orders ({orders.length})
                </h2>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Track specimen lifecycle and upload structured results or report attachments
                </span>
              </div>

              {isLoading ? (
                <div className="p-6 space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
                  ))}
                </div>
              ) : error ? (
                <div className="p-6 text-xs text-red-700 dark:text-red-400">
                  Unable to load lab orders. Please try again.
                </div>
              ) : orders.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <TestTubes className="h-6 w-6 text-slate-400 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    No lab orders match this filter
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Create a new lab order to begin specimen tracking and result reporting.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4">Order & Priority</th>
                        <th className="py-2.5 px-3">Patient & Ordering Doctor</th>
                        <th className="py-2.5 px-3">Diagnostic Panel</th>
                        <th className="py-2.5 px-3">Lab Workflow</th>
                        <th className="py-2.5 px-3">Doctor Sign-Off</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {orders.map((order) => {
                        const st = ORDER_STATUS_META[order.status] ?? ORDER_STATUS_META.ordered;
                        const signMeta =
                          order.status === 'reported'
                            ? SIGNOFF_META[order.doctorSignOffStatus] ?? SIGNOFF_META.pending
                            : null;

                        return (
                          <tr key={order.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {order.orderNo}
                              </div>
                              <div
                                className={`text-[10px] font-sans capitalize ${
                                  order.priority === 'stat'
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : order.priority === 'urgent'
                                      ? 'text-amber-700 dark:text-amber-400 font-medium'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {order.priority} · {formatDateTime(order.createdAt)}
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {order.patientName}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono">{order.patientUhid}</span> · {order.doctorName}
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {order.testName}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono">{order.testCode}</span> ·{' '}
                                {SAMPLE_LABELS[order.sampleType] ?? order.sampleType} · TAT {order.turnaroundHours}h
                              </div>
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className={`font-semibold ${st.color}`}>{st.label}</div>
                              {order.latestUpload ? (
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  v{order.latestUpload.versionNo} ·{' '}
                                  {order.latestUpload.abnormalCount > 0 ? (
                                    <span className="text-red-600 dark:text-red-400 font-semibold">
                                      {order.latestUpload.abnormalCount} abnormal
                                    </span>
                                  ) : (
                                    'All normal'
                                  )}
                                </div>
                              ) : (
                                <div className="mt-0.5 text-[11px] text-slate-400">
                                  {order.sampleCollectedAt
                                    ? `Collected ${formatDateTime(order.sampleCollectedAt)}`
                                    : 'Awaiting specimen'}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              {signMeta ? (
                                <>
                                  <div className={signMeta.color}>{signMeta.label}</div>
                                  {order.signedOffByDoctorName && order.signedOffAt && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                      {order.signedOffByDoctorName} · {formatDateTime(order.signedOffAt)}
                                    </div>
                                  )}
                                </>
                              ) : order.doctorSignOffStatus === 'revision_requested' ? (
                                <div className="text-red-600 dark:text-red-400 font-semibold">
                                  Revision Requested
                                </div>
                              ) : (
                                <span className="text-slate-400">Awaiting results</span>
                              )}
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {order.status === 'ordered' && (
                                  <button
                                    type="button"
                                    disabled={statusMutation.isPending}
                                    onClick={() =>
                                      statusMutation.mutate({
                                        id: order.id,
                                        status: 'sample_collected',
                                        orderNo: order.orderNo,
                                      })
                                    }
                                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    Collect Sample
                                  </button>
                                )}

                                {order.status === 'sample_collected' && (
                                  <button
                                    type="button"
                                    disabled={statusMutation.isPending}
                                    onClick={() =>
                                      statusMutation.mutate({
                                        id: order.id,
                                        status: 'processing',
                                        orderNo: order.orderNo,
                                      })
                                    }
                                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    Start Analysis
                                  </button>
                                )}

                                {order.doctorSignOffStatus !== 'approved' && (
                                  <button
                                    type="button"
                                    onClick={() => openUploadModal(order)}
                                    className="inline-flex items-center gap-1 rounded-md bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                  >
                                    <Upload className="h-3 w-3" />
                                    <span>{order.latestUpload ? 'Re-upload' : 'Upload Results'}</span>
                                  </button>
                                )}

                                {order.latestUpload && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedReviewId(order.id);
                                      setActiveSubTab('signoff');
                                    }}
                                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    {order.doctorSignOffStatus === 'approved' ? 'View Signed' : 'Review & Sign'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DOCTOR APPROVAL & SIGN-OFF WORKBENCH */}
          {activeSubTab === 'signoff' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left Rail: Reported Orders Queue */}
              <div className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                <div className="px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
                  <span>Physician Review Queue ({signOffOrders.length})</span>
                  <span className="font-normal text-slate-500 dark:text-slate-400">Select report</span>
                </div>

                {signOffOrders.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    No lab results uploaded yet. Upload results from the Lab Orders tab to queue them for physician sign-off.
                  </div>
                ) : (
                  signOffOrders.map((ord) => {
                    const isSelected = activeReviewOrder?.id === ord.id;
                    const sMeta = SIGNOFF_META[ord.doctorSignOffStatus] ?? SIGNOFF_META.pending;
                    return (
                      <button
                        key={ord.id}
                        type="button"
                        onClick={() => {
                          setSelectedReviewId(ord.id);
                          setSignOffDoctorId(ord.doctorId);
                        }}
                        className={`w-full text-left p-4 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-teal-50/70 dark:bg-teal-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className={sMeta.color}>{sMeta.label}</span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {ord.orderNo}
                          </span>
                        </div>
                        <div className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                          {ord.patientName}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                          {ord.testName} ({ord.testCode})
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span>{ord.doctorName}</span>
                          {(ord.latestUpload?.abnormalCount ?? 0) > 0 ? (
                            <span className="text-red-600 dark:text-red-400 font-semibold">
                              {ord.latestUpload?.abnormalCount} flagged
                            </span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400">Normal range</span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Right Workspace: Detailed Patient Report & Physician Sign-Off Panel */}
              <div className="xl:col-span-8">
                {activeReviewOrder && activeReviewOrder.latestUpload ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                    {/* Report Header */}
                    <div className="p-6 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white">
                              {activeReviewOrder.orderNo}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                (SIGNOFF_META[activeReviewOrder.doctorSignOffStatus] ?? SIGNOFF_META.pending)
                                  .color
                              }
                            >
                              {
                                (SIGNOFF_META[activeReviewOrder.doctorSignOffStatus] ?? SIGNOFF_META.pending)
                                  .label
                              }
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Upload v{activeReviewOrder.latestUpload.versionNo}</span>
                          </div>
                          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                            {activeReviewOrder.testName} ({activeReviewOrder.testCode})
                          </h2>
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            Patient: <strong>{activeReviewOrder.patientName}</strong> ({activeReviewOrder.patientUhid}) ·
                            Ordered by <strong>{activeReviewOrder.doctorName}</strong>
                          </div>
                        </div>

                        {activeReviewOrder.latestUpload.hasAttachment &&
                          activeReviewOrder.latestUpload.fileName && (
                            <button
                              type="button"
                              onClick={() =>
                                handleDownloadAttachment(
                                  activeReviewOrder.latestUpload!.id,
                                  activeReviewOrder.latestUpload!.fileName!
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                              <span>
                                Download Report ({formatFileSize(activeReviewOrder.latestUpload.fileSizeBytes)})
                              </span>
                            </button>
                          )}
                      </div>

                      {activeReviewOrder.clinicalNotes && (
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            Clinical Order Notes:{' '}
                          </span>
                          {activeReviewOrder.clinicalNotes}
                        </div>
                      )}
                    </div>

                    {/* Structured Analyte Values Table */}
                    <div className="p-6 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Measured Diagnostic Parameters
                        </h3>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Uploaded by {activeReviewOrder.latestUpload.uploadedByName ?? 'Lab Staff'} ·{' '}
                          {formatDateTime(activeReviewOrder.latestUpload.uploadedAt)}
                        </span>
                      </div>

                      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              <th className="py-2 px-3">Parameter</th>
                              <th className="py-2 px-3 text-right">Measured Value</th>
                              <th className="py-2 px-3">Reference Range</th>
                              <th className="py-2 px-3 text-right">Flag</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {activeReviewOrder.latestUpload.values.map((val) => {
                              const fMeta = FLAG_META[val.flag] ?? FLAG_META.normal;
                              return (
                                <tr key={val.key}>
                                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                                    {val.label}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                    {val.value} {val.unit}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                                    {val.referenceRangeText || '—'}
                                  </td>
                                  <td className={`py-2.5 px-3 text-right ${fMeta.color}`}>
                                    {val.flag !== 'normal' && (
                                      <AlertTriangle className="h-3 w-3 inline mr-1 -mt-0.5" />
                                    )}
                                    <span>{fMeta.label}</span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {activeReviewOrder.latestUpload.technicianSummary && (
                        <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            Lab Technician Notes:{' '}
                          </span>
                          {activeReviewOrder.latestUpload.technicianSummary}
                        </div>
                      )}
                    </div>

                    {/* Physician Sign-Off Attestation Section */}
                    <div className="p-6 space-y-4">
                      {activeReviewOrder.doctorSignOffStatus === 'approved' ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              Report Approved & Electronically Signed by{' '}
                              {activeReviewOrder.signedOffByDoctorName ?? activeReviewOrder.doctorName}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            <strong>Sign-Off Attestation: </strong>
                            {activeReviewOrder.doctorSignOffNotes}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Signed at {formatDateTime(activeReviewOrder.signedOffAt)} · Logged in immutable audit trail
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                              Physician Review & Explicit Sign-Off
                            </h3>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Required before releasing results to patient
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                Signing Physician
                              </label>
                              <select
                                value={signOffDoctorId || activeReviewOrder.doctorId}
                                onChange={(e) => setSignOffDoctorId(e.target.value)}
                                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                              >
                                {doctors.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.fullName} ({d.registrationNo})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Doctor Sign-Off Notes & Release Attestation
                            </label>
                            <textarea
                              rows={3}
                              value={signOffNotes}
                              onChange={(e) => setSignOffNotes(e.target.value)}
                              placeholder="Enter clinical interpretation notes, follow-up advice, or reason for requesting lab re-test..."
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={signOffMutation.isPending || signOffNotes.trim().length < 4}
                              onClick={() =>
                                signOffMutation.mutate({
                                  orderId: activeReviewOrder.id,
                                  decision: 'request_revision',
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                              <span>Request Lab Revision</span>
                            </button>

                            <button
                              type="button"
                              disabled={signOffMutation.isPending || signOffNotes.trim().length < 4}
                              onClick={() =>
                                signOffMutation.mutate({
                                  orderId: activeReviewOrder.id,
                                  decision: 'approve',
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-45 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Approve & Sign Off Report</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    Select a reported lab order from the left queue to inspect diagnostic parameters and sign off.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: DIAGNOSTIC TEST CATALOG */}
          {activeSubTab === 'catalog' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Diagnostic Test Catalog ({diagnosticTests.length} Panels)
                </h2>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Normalized test schemas with analyte reference ranges
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Code & Panel Name</th>
                      <th className="py-2.5 px-3">Category & Sample</th>
                      <th className="py-2.5 px-3">Measured Parameters & Reference Ranges</th>
                      <th className="py-2.5 px-3 text-right">TAT</th>
                      <th className="py-2.5 px-4 text-right">Fee (INR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {diagnosticTests.map((test) => (
                      <tr key={test.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {test.testName}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {test.testCode}
                            {test.fastingRequired ? ' · Fasting Required' : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="capitalize font-medium text-slate-800 dark:text-slate-200">
                            {test.category}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {SAMPLE_LABELS[test.sampleType] ?? test.sampleType}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                            {test.parameters.map((p) => (
                              <div key={p.key} className="font-mono">
                                <span className="font-sans font-medium text-slate-800 dark:text-slate-200">
                                  {p.label}:
                                </span>{' '}
                                {p.referenceRangeText}
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {test.turnaroundHours}h
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatInr(test.priceInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Clinical Governance: Automated reference-range flagging assists laboratory workflow visibility only and never constitutes a medical diagnosis. Every diagnostic report requires explicit review and sign-off by a licensed physician before release.
          </p>
        </>
      )}

      {/* MODAL 1: NEW LAB ORDER */}
      {newOrderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Create Diagnostic Lab Order
              </h2>
              <button
                type="button"
                onClick={() => setNewOrderOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createOrderMutation.mutate();
              }}
              className="p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Patient
                </label>
                <select
                  required
                  value={orderPatientId}
                  onChange={(e) => setOrderPatientId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} · {p.uhid}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Ordering Physician
                </label>
                <select
                  required
                  value={orderDoctorId}
                  onChange={(e) => setOrderDoctorId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} — {d.specialization}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Diagnostic Test Panel
                  </label>
                  <select
                    required
                    value={orderTestId}
                    onChange={(e) => setOrderTestId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {diagnosticTests.map((tItem) => (
                      <option key={tItem.id} value={tItem.id}>
                        {tItem.testName} ({tItem.testCode}) — {formatInr(tItem.priceInr)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Priority
                  </label>
                  <select
                    value={orderPriority}
                    onChange={(e) => setOrderPriority(e.target.value as typeof orderPriority)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="routine">Routine</option>
                    <option value="urgent">Urgent</option>
                    <option value="stat">STAT</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Clinical Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={orderClinicalNotes}
                  onChange={(e) => setOrderClinicalNotes(e.target.value)}
                  placeholder="e.g., 12-hour fasting specimen requested; correlate with prior HbA1c"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewOrderOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createOrderMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {createOrderMutation.isPending ? 'Creating...' : 'Create Lab Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: UPLOAD LAB RESULTS & REPORT FILE */}
      {uploadOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="sticky top-0 z-10 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Upload Lab Results — {uploadOrder.orderNo}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {uploadOrder.testName} · Patient: {uploadOrder.patientName} ({uploadOrder.patientUhid})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadOrder(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                uploadResultsMutation.mutate();
              }}
              className="p-6 space-y-5"
            >
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Structured Analyte Measurements
                </h3>
                <div className="space-y-2.5">
                  {uploadMeasurements.map((m, idx) => (
                    <div
                      key={m.key}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 dark:border-slate-800 p-3"
                    >
                      <div className="sm:col-span-5">
                        <div className="text-xs font-medium text-slate-900 dark:text-white">
                          {m.label}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Ref: {m.referenceRangeText || 'Standard'}
                        </div>
                      </div>
                      <div className="sm:col-span-5">
                        <input
                          type="text"
                          required
                          value={m.value}
                          onChange={(e) => {
                            const next = [...uploadMeasurements];
                            next[idx] = { ...next[idx], value: e.target.value };
                            setUploadMeasurements(next);
                          }}
                          placeholder="Measured value"
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="sm:col-span-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                        {m.unit || '—'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Lab Report Attachment Dropzone */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Attach Diagnostic Report File (PDF, PNG, JPG, CSV, or TXT — max 1.5 MB)
                </label>
                <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileUp className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                    <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {uploadFileMeta
                        ? `${uploadFileMeta.fileName} (${formatFileSize(uploadFileMeta.fileSizeBytes)})`
                        : 'Optional: attach analyzer printout or PDF lab sheet'}
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer">
                    <span>{uploadFileMeta ? 'Replace File' : 'Choose File'}</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt"
                      className="sr-only"
                      onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Lab Technician Summary Notes
                </label>
                <textarea
                  required
                  minLength={4}
                  rows={2}
                  value={uploadSummary}
                  onChange={(e) => setUploadSummary(e.target.value)}
                  placeholder="Enter analyzer QC status, specimen observations, and key value summary..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUploadOrder(null)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadResultsMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {uploadResultsMutation.isPending
                    ? 'Uploading Results...'
                    : 'Upload & Submit for Doctor Sign-Off'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: ADD DIAGNOSTIC TEST TO CATALOG */}
      {newTestOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="sticky top-0 z-10 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Add Diagnostic Test Schema
              </h2>
              <button
                type="button"
                onClick={() => setNewTestOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createTestMutation.mutate();
              }}
              className="p-6 space-y-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Test Code
                  </label>
                  <input
                    type="text"
                    required
                    value={testCode}
                    onChange={(e) => setTestCode(e.target.value.toUpperCase())}
                    placeholder="e.g., KFT-01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Diagnostic Panel Name
                  </label>
                  <input
                    type="text"
                    required
                    value={testName}
                    onChange={(e) => setTestName(e.target.value)}
                    placeholder="e.g., Kidney Function Test (KFT)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={testCategory}
                    onChange={(e) => setTestCategory(e.target.value as typeof testCategory)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="biochemistry">Biochemistry</option>
                    <option value="hematology">Hematology</option>
                    <option value="endocrinology">Endocrinology</option>
                    <option value="microbiology">Microbiology</option>
                    <option value="immunology">Immunology</option>
                    <option value="radiology">Radiology</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Specimen Type
                  </label>
                  <select
                    value={testSampleType}
                    onChange={(e) => setTestSampleType(e.target.value as typeof testSampleType)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="serum">Serum</option>
                    <option value="whole_blood">Whole Blood (EDTA)</option>
                    <option value="plasma">Plasma</option>
                    <option value="urine">Urine</option>
                    <option value="swab">Swab</option>
                    <option value="imaging">Imaging</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Turnaround Time (Hours)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={testTat}
                    onChange={(e) => setTestTat(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Diagnostic Fee (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={testPrice}
                    onChange={(e) => setTestPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={testFasting}
                  onChange={(e) => setTestFasting(e.target.checked)}
                />
                <span>Requires patient fasting prior to specimen collection</span>
              </label>

              {/* Parameters Builder */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Analyte Parameters & Reference Bounds
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setTestParams([
                        ...testParams,
                        { label: '', unit: 'mg/dL', minNormal: '', maxNormal: '', referenceRangeText: '' },
                      ])
                    }
                    className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                  >
                    + Add Parameter
                  </button>
                </div>

                <div className="space-y-2.5">
                  {testParams.map((param, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        required
                        placeholder="Parameter name"
                        value={param.label}
                        onChange={(e) => {
                          const next = [...testParams];
                          next[idx] = { ...next[idx], label: e.target.value };
                          setTestParams(next);
                        }}
                        className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        placeholder="Unit"
                        value={param.unit}
                        onChange={(e) => {
                          const next = [...testParams];
                          next[idx] = { ...next[idx], unit: e.target.value };
                          setTestParams(next);
                        }}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Min"
                        value={param.minNormal}
                        onChange={(e) => {
                          const next = [...testParams];
                          next[idx] = { ...next[idx], minNormal: e.target.value };
                          setTestParams(next);
                        }}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Max"
                        value={param.maxNormal}
                        onChange={(e) => {
                          const next = [...testParams];
                          next[idx] = { ...next[idx], maxNormal: e.target.value };
                          setTestParams(next);
                        }}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Ref range text"
                        value={param.referenceRangeText}
                        onChange={(e) => {
                          const next = [...testParams];
                          next[idx] = { ...next[idx], referenceRangeText: e.target.value };
                          setTestParams(next);
                        }}
                        className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewTestOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createTestMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {createTestMutation.isPending ? 'Saving...' : 'Save Diagnostic Test'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
