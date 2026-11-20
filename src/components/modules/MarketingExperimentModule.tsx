import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CheckCircle2,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface ComputedVariant {
  id: string;
  variantKey: string;
  name: string;
  isControl: boolean;
  promoCode: string | null;
  discountType: string;
  discountValue: number;
  minBasketInr: number;
  trafficSplitPct: number;
  impressions: number;
  redemptions: number;
  grossRevenue: number;
  discountCost: number;
  cogsTotal: number;
  conversionRatePct: number;
  aovInr: number;
  revenuePerExposureInr: number;
  grossProfitInr: number;
  grossMarginPct: number;
  grossProfitPerExposureInr: number;
  promoRoas: number | null;
  conversionLiftPct: number | null;
  revenuePerExposureLiftPct: number | null;
  grossProfitLiftPct: number | null;
  zScore: number | null;
  pValue: number | null;
  confidencePct: number | null;
  isStatisticallySignificant: boolean;
  sampleProgressPct: number;
}

interface ExperimentEvaluation {
  controlVariantId: string | null;
  leadingVariantId: string | null;
  recommendedWinnerVariantId: string | null;
  overallStatus: 'collecting_data' | 'inconclusive' | 'treatment_winning' | 'control_winning';
  highestConfidencePct: number;
  bestConversionLiftPct: number;
  totalImpressions: number;
  totalRedemptions: number;
  totalRevenueInr: number;
  totalDiscountCostInr: number;
  totalGrossProfitInr: number;
  blendedConversionRatePct: number;
  sampleReadinessPct: number;
  verdictSummary: string;
  variants: ComputedVariant[];
}

interface ExperimentRecord {
  id: string;
  name: string;
  hypothesis: string;
  status: 'draft' | 'running' | 'paused' | 'completed';
  channel: 'pos' | 'online' | 'whatsapp' | 'omni';
  targetSegment: 'all' | 'vip' | 'regular' | 'new' | 'at_risk';
  primaryMetric: 'conversion_rate' | 'revenue_per_exposure' | 'gross_profit_per_exposure' | 'aov';
  minSampleSize: number;
  confidenceLevel: number;
  winnerVariantId: string | null;
  startDate: string;
  endDate: string | null;
  branchId: string | null;
  branchName: string;
  createdAt: string;
  updatedAt: string;
  evaluation: ExperimentEvaluation;
  dailyTrend: Array<Record<string, string | number>>;
}

interface ExperimentsResponse {
  summary: {
    totalExperiments: number;
    runningCount: number;
    completedCount: number;
    significantWinnerCount: number;
    totalExposed: number;
    totalRedemptions: number;
    avgConversionLiftPct: number;
    totalAttributedRevenue: number;
    totalGrossProfit: number;
    totalDiscountSpend: number;
    blendedMarginPct: number;
  };
  branches: Array<{ id: string; name: string; code: string }>;
  experiments: ExperimentRecord[];
}

interface DraftVariantForm {
  variantKey: 'A' | 'B' | 'C';
  name: string;
  isControl: boolean;
  promoCode: string;
  discountType: 'percentage' | 'flat_inr' | 'bogo' | 'loyalty_multiplier' | 'none';
  discountValue: string;
  minBasketInr: string;
  trafficSplitPct: string;
}

const CHANNEL_LABELS: Record<string, string> = {
  pos: 'In-Store POS',
  online: 'Online Store',
  whatsapp: 'WhatsApp Campaign',
  omni: 'Omni-Channel',
};

const SEGMENT_LABELS: Record<string, string> = {
  all: 'All Shoppers',
  vip: 'VIP Loyalty',
  regular: 'Regular Shoppers',
  new: 'New Customers',
  at_risk: 'At-Risk / Lapsed',
};

const METRIC_LABELS: Record<string, string> = {
  conversion_rate: 'Conversion Rate',
  revenue_per_exposure: 'Revenue / Exposure',
  gross_profit_per_exposure: 'Gross Profit / Exposure',
  aov: 'Average Order Value',
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  running: { label: 'Running', color: 'text-emerald-700 dark:text-emerald-400' },
  paused: { label: 'Paused', color: 'text-amber-700 dark:text-amber-400' },
  completed: { label: 'Completed', color: 'text-teal-700 dark:text-teal-400' },
  draft: { label: 'Draft', color: 'text-slate-600 dark:text-slate-400' },
};

const VARIANT_COLORS: Record<string, string> = {
  A: '#64748b',
  B: '#0f766e',
  C: '#d97706',
};

function formatOffer(discountType: string, discountValue: number, minBasketInr: number): string {
  const minText = minBasketInr > 0 ? ` · Min ${formatInr(minBasketInr)}` : '';
  switch (discountType) {
    case 'percentage':
      return `${discountValue}% Off${minText}`;
    case 'flat_inr':
      return `${formatInr(discountValue)} Flat Off${minText}`;
    case 'bogo':
      return `Buy 1 Get 1${minText}`;
    case 'loyalty_multiplier':
      return `${discountValue}x Points${minText}`;
    default:
      return 'Baseline Control';
  }
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultTwoWeekEndIso(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 14);
  return d.toISOString().slice(0, 10);
}

export const MarketingExperimentModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const { t, theme } = useTheme();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'paused' | 'completed' | 'draft'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [winnerModalOpen, setWinnerModalOpen] = useState(false);
  const [chosenWinnerId, setChosenWinnerId] = useState<string>('');

  // New Experiment Form State
  const [expName, setExpName] = useState('');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [expBranchId, setExpBranchId] = useState('');
  const [expChannel, setExpChannel] = useState<'pos' | 'online' | 'whatsapp' | 'omni'>('omni');
  const [expSegment, setExpSegment] = useState<'all' | 'vip' | 'regular' | 'new' | 'at_risk'>('all');
  const [expPrimaryMetric, setExpPrimaryMetric] = useState<
    'conversion_rate' | 'revenue_per_exposure' | 'gross_profit_per_exposure' | 'aov'
  >('conversion_rate');
  const [expMinSample, setExpMinSample] = useState('300');
  const [expConfidence, setExpConfidence] = useState('95');
  const [expStartDate, setExpStartDate] = useState(todayIso());
  const [expEndDate, setExpEndDate] = useState(defaultTwoWeekEndIso());
  const [expInitialStatus, setExpInitialStatus] = useState<'running' | 'draft'>('running');
  const [draftVariants, setDraftVariants] = useState<DraftVariantForm[]>([
    {
      variantKey: 'A',
      name: 'Control: Standard 5% Off',
      isControl: true,
      promoCode: 'CTRL5',
      discountType: 'percentage',
      discountValue: '5',
      minBasketInr: '500',
      trafficSplitPct: '50',
    },
    {
      variantKey: 'B',
      name: 'Treatment: ₹100 Off Orders ≥ ₹1,000',
      isControl: false,
      promoCode: 'SAVE100',
      discountType: 'flat_inr',
      discountValue: '100',
      minBasketInr: '1000',
      trafficSplitPct: '50',
    },
  ]);

  // Log Campaign Metrics Modal State
  const [logVariantId, setLogVariantId] = useState('');
  const [logDate, setLogDate] = useState(todayIso());
  const [logImpressions, setLogImpressions] = useState('120');
  const [logRedemptions, setLogRedemptions] = useState('24');
  const [logRevenue, setLogRevenue] = useState('28800');
  const [logDiscountCost, setLogDiscountCost] = useState('2400');
  const [logCogs, setLogCogs] = useState('20400');
  const [logNotes, setLogNotes] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['grocery-experiments', activeTenantId, statusFilter, searchQuery],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      return apiRequest<ExperimentsResponse>(`/api/grocery/experiments?${params.toString()}`, {
        tenantId: activeTenantId,
      });
    },
    enabled: Boolean(activeTenantId),
  });

  const experiments = data?.experiments ?? [];
  const summary = data?.summary;
  const branches = data?.branches ?? [];

  const activeExperiment = useMemo(() => {
    if (experiments.length === 0) return null;
    if (selectedId) {
      const found = experiments.find((e) => e.id === selectedId);
      if (found) return found;
    }
    return experiments[0];
  }, [experiments, selectedId]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['grocery-experiments', activeTenantId] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/grocery/experiments', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          name: expName,
          hypothesis: expHypothesis,
          branchId: expBranchId || null,
          status: expInitialStatus,
          channel: expChannel,
          targetSegment: expSegment,
          primaryMetric: expPrimaryMetric,
          minSampleSize: Number(expMinSample),
          confidenceLevel: Number(expConfidence),
          startDate: expStartDate,
          endDate: expEndDate || null,
          variants: draftVariants.map((v) => ({
            variantKey: v.variantKey,
            name: v.name,
            isControl: v.isControl,
            promoCode: v.promoCode.trim() || null,
            discountType: v.discountType,
            discountValue: Number(v.discountValue || 0),
            minBasketInr: Number(v.minBasketInr || 0),
            trafficSplitPct: Number(v.trafficSplitPct || 0),
          })),
        },
      }),
    onSuccess: (res: unknown) => {
      const createdId = (res as { experiment?: { id?: string } })?.experiment?.id;
      toast.success('Marketing A/B experiment created.');
      setCreateOpen(false);
      setExpName('');
      setExpHypothesis('');
      if (createdId) setSelectedId(createdId);
      invalidate();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to create experiment.');
    },
  });

  const statusMutation = useMutation({
    mutationFn: (payload: { id: string; status: string; winnerVariantId?: string | null }) =>
      apiRequest(`/api/grocery/experiments/${payload.id}/status`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: {
          status: payload.status,
          winnerVariantId: payload.winnerVariantId,
        },
      }),
    onSuccess: (_res, vars) => {
      const msg =
        vars.status === 'completed' && vars.winnerVariantId
          ? 'Winning promotion declared and experiment completed.'
          : `Experiment status updated to ${vars.status}.`;
      toast.success(msg);
      setWinnerModalOpen(false);
      invalidate();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to update experiment status.');
    },
  });

  const recordMetricsMutation = useMutation({
    mutationFn: () => {
      if (!activeExperiment) throw new Error('No active experiment selected.');
      return apiRequest(`/api/grocery/experiments/${activeExperiment.id}/record-metrics`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          variantId: logVariantId,
          eventDate: logDate,
          impressionsDelta: Number(logImpressions || 0),
          redemptionsDelta: Number(logRedemptions || 0),
          revenueDelta: Number(logRevenue || 0),
          discountCostDelta: Number(logDiscountCost || 0),
          cogsDelta: Number(logCogs || 0),
          notes: logNotes.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success('Campaign performance batch recorded and Z-test recalculated.');
      setLogModalOpen(false);
      setLogNotes('');
      invalidate();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to record campaign metrics.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/grocery/experiments/${id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Experiment deleted.');
      setSelectedId(null);
      invalidate();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to delete experiment.');
    },
  });

  const totalTrafficSplit = draftVariants.reduce(
    (sum, v) => sum + (Number.parseInt(v.trafficSplitPct, 10) || 0),
    0
  );

  const handleAddVariantC = () => {
    if (draftVariants.length >= 3) return;
    setDraftVariants([
      { ...draftVariants[0], trafficSplitPct: '34' },
      { ...draftVariants[1], trafficSplitPct: '33' },
      {
        variantKey: 'C',
        name: 'Treatment C: 2x Loyalty Points',
        isControl: false,
        promoCode: 'PTS2X',
        discountType: 'loyalty_multiplier',
        discountValue: '2',
        minBasketInr: '600',
        trafficSplitPct: '33',
      },
    ]);
  };

  const handleRemoveVariantC = () => {
    if (draftVariants.length <= 2) return;
    setDraftVariants([
      { ...draftVariants[0], trafficSplitPct: '50' },
      { ...draftVariants[1], trafficSplitPct: '50' },
    ]);
  };

  const openLogMetricsModal = (variantId?: string) => {
    if (!activeExperiment) return;
    const defaultVar = variantId || activeExperiment.evaluation.variants[0]?.id || '';
    setLogVariantId(defaultVar);
    setLogDate(todayIso());
    setLogModalOpen(true);
  };

  const openWinnerModal = () => {
    if (!activeExperiment) return;
    const recommended =
      activeExperiment.evaluation.recommendedWinnerVariantId ||
      activeExperiment.evaluation.leadingVariantId ||
      activeExperiment.evaluation.variants[0]?.id ||
      '';
    setChosenWinnerId(recommended);
    setWinnerModalOpen(true);
  };

  const handleEstimateCostFromRevenue = () => {
    const rev = Number(logRevenue || 0);
    const red = Number(logRedemptions || 0);
    const selectedVar = activeExperiment?.evaluation.variants.find((v) => v.id === logVariantId);
    if (!selectedVar || rev <= 0) return;

    let estDiscount = 0;
    if (selectedVar.discountType === 'percentage') {
      estDiscount = Math.round((rev * selectedVar.discountValue) / Math.max(1, 100 - selectedVar.discountValue));
    } else if (selectedVar.discountType === 'flat_inr') {
      estDiscount = Math.round(red * selectedVar.discountValue);
    } else if (selectedVar.discountType === 'loyalty_multiplier') {
      estDiscount = Math.round(rev * 0.03);
    } else if (selectedVar.discountType === 'bogo') {
      estDiscount = Math.round(rev * 0.18);
    }
    const estCogs = Math.round(rev * 0.72);
    setLogDiscountCost(String(estDiscount));
    setLogCogs(String(estCogs));
  };

  // Chart datasets for active experiment
  const variantBarData = useMemo(() => {
    if (!activeExperiment) return [];
    return activeExperiment.evaluation.variants.map((v) => ({
      name: `Variant ${v.variantKey}${v.isControl ? ' (Ctrl)' : ''}`,
      conversionRatePct: v.conversionRatePct,
      revenuePerExposureInr: v.revenuePerExposureInr,
      grossMarginPct: v.grossMarginPct,
    }));
  }, [activeExperiment]);

  const axisTickColor = theme === 'dark' ? '#94a3b8' : '#64748b';
  const gridStrokeColor = theme === 'dark' ? '#1e293b' : '#e2e8f0';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navMarketingExperiments')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Design controlled A/B and A/B/C promotion tests, monitor conversion uplift, protect gross margin, and promote statistically significant winners.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New A/B Experiment</span>
          </button>
        </div>
      </div>

      {/* Executive Portfolio KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active A/B Tests
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {summary?.runningCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary?.significantWinnerCount ?? 0} significant winners · {summary?.totalExperiments ?? 0} total
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Exposed Shoppers
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {(summary?.totalExposed ?? 0).toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {(summary?.totalRedemptions ?? 0).toLocaleString('en-IN')} promo redemptions
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg Best Lift vs Control
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              (summary?.avgConversionLiftPct ?? 0) >= 0
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {(summary?.avgConversionLiftPct ?? 0) >= 0 ? '+' : ''}
            {(summary?.avgConversionLiftPct ?? 0).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Two-proportion Z-test uplift
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Attributed Promo Revenue
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatInr(summary?.totalAttributedRevenue ?? 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {summary?.blendedMarginPct ?? 0}% gross margin · {formatInr(summary?.totalDiscountSpend ?? 0)} discount cost
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          {(['all', 'running', 'paused', 'completed', 'draft'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search experiment, hypothesis, promo code..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Main Content: Loading / Error / Empty / Split Workbench */}
      {isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
          <div className="lg:col-span-8 h-[460px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-6 text-xs text-red-700 dark:text-red-400">
          Unable to load marketing experiments. Please check your connection and retry.
        </div>
      ) : experiments.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <FlaskConical className="h-7 w-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            No marketing experiments match this filter
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Launch an A/B promotion test comparing percentage discounts, basket-threshold coupons, or loyalty multipliers to measure true revenue and gross-margin lift.
          </p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create First A/B Experiment</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Rail: Experiment Portfolio List */}
          <div className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-white">
              <span>Experiments ({experiments.length})</span>
              <span className="font-normal text-slate-500 dark:text-slate-400">Select to inspect</span>
            </div>
            {experiments.map((exp) => {
              const isSelected = activeExperiment?.id === exp.id;
              const stMeta = STATUS_META[exp.status] ?? STATUS_META.draft;
              const lift = exp.evaluation.bestConversionLiftPct;
              const winner = exp.winnerVariantId
                ? exp.evaluation.variants.find((v) => v.id === exp.winnerVariantId)
                : null;

              return (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => setSelectedId(exp.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-50/70 dark:bg-teal-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className={`font-semibold ${stMeta.color}`}>{stMeta.label}</span>
                    <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {CHANNEL_LABELS[exp.channel] ?? exp.channel} · {exp.evaluation.variants.length} arms
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                    {exp.name}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span>
                      {exp.evaluation.totalImpressions.toLocaleString('en-IN')} exp ·{' '}
                      {exp.evaluation.blendedConversionRatePct}% conv
                    </span>
                    <span
                      className={
                        lift > 0
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : lift < 0
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {lift > 0 ? '+' : ''}
                      {lift.toFixed(1)}% lift
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {winner
                        ? `Winner: Variant ${winner.variantKey}`
                        : exp.evaluation.overallStatus === 'treatment_winning'
                          ? `Ready (${exp.evaluation.highestConfidencePct}% conf.)`
                          : `Sample ${exp.evaluation.sampleReadinessPct}%`}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatInr(exp.evaluation.totalRevenueInr)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Workspace: Selected Experiment Inspector */}
          {activeExperiment && (
            <div className="xl:col-span-8 space-y-6">
              {/* Inspector Header & Lifecycle Controls */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span
                        className={`font-semibold ${
                          (STATUS_META[activeExperiment.status] ?? STATUS_META.draft).color
                        }`}
                      >
                        {(STATUS_META[activeExperiment.status] ?? STATUS_META.draft).label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{CHANNEL_LABELS[activeExperiment.channel] ?? activeExperiment.channel}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {SEGMENT_LABELS[activeExperiment.targetSegment] ?? activeExperiment.targetSegment}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{activeExperiment.branchName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {activeExperiment.startDate}
                        {activeExperiment.endDate ? ` to ${activeExperiment.endDate}` : ''}
                      </span>
                    </div>
                    <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                      {activeExperiment.name}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      <span className="font-medium text-slate-800 dark:text-slate-200">Hypothesis: </span>
                      {activeExperiment.hypothesis}
                    </p>
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openLogMetricsModal()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <TrendingUp className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                      <span>Log Metrics</span>
                    </button>

                    {(activeExperiment.status === 'draft' || activeExperiment.status === 'paused') && (
                      <button
                        type="button"
                        disabled={statusMutation.isPending}
                        onClick={() =>
                          statusMutation.mutate({ id: activeExperiment.id, status: 'running' })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>{activeExperiment.status === 'paused' ? 'Resume' : 'Start Test'}</span>
                      </button>
                    )}

                    {activeExperiment.status === 'running' && (
                      <>
                        <button
                          type="button"
                          disabled={statusMutation.isPending}
                          onClick={() =>
                            statusMutation.mutate({ id: activeExperiment.id, status: 'paused' })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Pause className="h-3.5 w-3.5" />
                          <span>Pause</span>
                        </button>
                        <button
                          type="button"
                          onClick={openWinnerModal}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Trophy className="h-3.5 w-3.5" />
                          <span>Declare Winner</span>
                        </button>
                      </>
                    )}

                    {activeExperiment.status !== 'running' && (
                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(activeExperiment.id)}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        title="Delete experiment"
                        aria-label="Delete experiment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Statistical Verdict & Sample Readiness Strip */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  <div className="md:col-span-8 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      {activeExperiment.winnerVariantId ||
                      activeExperiment.evaluation.overallStatus === 'treatment_winning' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <BarChart3 className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
                      )}
                      <span>
                        {activeExperiment.winnerVariantId
                          ? `Promoted Winner: ${
                              activeExperiment.evaluation.variants.find(
                                (v) => v.id === activeExperiment.winnerVariantId
                              )?.name ?? 'Selected Variant'
                            }`
                          : 'Statistical Evaluation'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeExperiment.evaluation.verdictSummary}
                    </p>
                  </div>

                  <div className="md:col-span-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Sample Readiness</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {activeExperiment.evaluation.sampleReadinessPct}% (min {activeExperiment.minSampleSize}/arm)
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-teal-600 dark:bg-teal-500 rounded-full transition-all"
                        style={{ width: `${activeExperiment.evaluation.sampleReadinessPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Primary: {METRIC_LABELS[activeExperiment.primaryMetric] ?? activeExperiment.primaryMetric} ·{' '}
                      {activeExperiment.confidenceLevel}% target conf.
                    </div>
                  </div>
                </div>
              </div>

              {/* Variant Performance Matrix Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Variant Performance & Statistical Significance
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Revenue {formatInr(activeExperiment.evaluation.totalRevenueInr)} · Gross Profit{' '}
                    {formatInr(activeExperiment.evaluation.totalGrossProfitInr)}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4">Variant & Offer</th>
                        <th className="py-2.5 px-3 text-right">Split</th>
                        <th className="py-2.5 px-3 text-right">Exposed</th>
                        <th className="py-2.5 px-3 text-right">Redeemed</th>
                        <th className="py-2.5 px-3 text-right">Conv. Rate</th>
                        <th className="py-2.5 px-3 text-right">Lift vs Ctrl</th>
                        <th className="py-2.5 px-3 text-right">Confidence</th>
                        <th className="py-2.5 px-3 text-right">Revenue / AOV</th>
                        <th className="py-2.5 px-4 text-right">Gross Margin / ROAS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {activeExperiment.evaluation.variants.map((v) => {
                        const isWinner = activeExperiment.winnerVariantId === v.id;
                        const isRecommended =
                          !activeExperiment.winnerVariantId &&
                          activeExperiment.evaluation.recommendedWinnerVariantId === v.id;

                        return (
                          <tr
                            key={v.id}
                            className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                              isWinner ? 'bg-teal-50/40 dark:bg-teal-950/30' : ''
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span>
                                  {v.variantKey}. {v.name}
                                </span>
                                {isWinner && (
                                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    · Winner
                                  </span>
                                )}
                                {isRecommended && (
                                  <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                                    · Recommended
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {formatOffer(v.discountType, v.discountValue, v.minBasketInr)}
                                {v.promoCode ? ` · Code ${v.promoCode}` : ''}
                                {v.isControl ? ' · Control Arm' : ''}
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {v.trafficSplitPct}%
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {v.impressions.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-white font-medium">
                              {v.redemptions.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {v.conversionRatePct.toFixed(2)}%
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">
                              {v.isControl ? (
                                <span className="text-slate-400">Baseline</span>
                              ) : (
                                <span
                                  className={
                                    (v.conversionLiftPct ?? 0) > 0
                                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                      : (v.conversionLiftPct ?? 0) < 0
                                        ? 'text-red-600 dark:text-red-400 font-semibold'
                                        : 'text-slate-500'
                                  }
                                >
                                  {(v.conversionLiftPct ?? 0) > 0 ? '+' : ''}
                                  {(v.conversionLiftPct ?? 0).toFixed(1)}%
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">
                              {v.isControl ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <div>
                                  <div
                                    className={
                                      v.isStatisticallySignificant
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : 'text-slate-700 dark:text-slate-300'
                                    }
                                  >
                                    {(v.confidencePct ?? 0).toFixed(1)}%
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    p={v.pValue !== null ? v.pValue.toFixed(3) : '—'}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatInr(v.grossRevenue)}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                AOV {formatInr(v.aovInr)}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {v.grossMarginPct.toFixed(1)}%
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {v.promoRoas !== null ? `${v.promoRoas}x ROAS` : 'Zero promo cost'}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Comparison Charts Row */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Bar Chart: Conversion Rate & Gross Margin by Variant */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-4">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Conversion Rate vs Gross Margin (%)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Side-by-side comparison of promotional uptake and retained retail margin.
                    </p>
                  </div>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={variantBarData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStrokeColor} vertical={false} />
                        <XAxis
                          dataKey="name"
                          tick={{ fontSize: 11, fill: axisTickColor }}
                          axisLine={{ stroke: gridStrokeColor }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 11, fill: axisTickColor }}
                          axisLine={false}
                          tickLine={false}
                          unit="%"
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                            borderColor: theme === 'dark' ? '#334155' : '#e2e8f0',
                            borderRadius: 8,
                            fontSize: 12,
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar
                          dataKey="conversionRatePct"
                          name="Conversion %"
                          fill="#0f766e"
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="grossMarginPct"
                          name="Gross Margin %"
                          fill="#64748b"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Line Chart: Daily Conversion Rate Trend */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="mb-4">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Daily Conversion Rate Trend (%)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Tracks variant stability over time from recorded campaign logs.
                    </p>
                  </div>
                  {activeExperiment.dailyTrend.length === 0 ? (
                    <div className="h-60 flex flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                      <span>No daily trend logs recorded yet for this experiment.</span>
                      <button
                        type="button"
                        onClick={() => openLogMetricsModal()}
                        className="text-teal-700 dark:text-teal-400 font-medium hover:underline cursor-pointer"
                      >
                        Record first performance batch
                      </button>
                    </div>
                  ) : (
                    <div className="h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart
                          data={activeExperiment.dailyTrend}
                          margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke={gridStrokeColor} vertical={false} />
                          <XAxis
                            dataKey="date"
                            tick={{ fontSize: 11, fill: axisTickColor }}
                            axisLine={{ stroke: gridStrokeColor }}
                            tickLine={false}
                            tickFormatter={(val: string) => val.slice(5)}
                          />
                          <YAxis
                            tick={{ fontSize: 11, fill: axisTickColor }}
                            axisLine={false}
                            tickLine={false}
                            unit="%"
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                              borderColor: theme === 'dark' ? '#334155' : '#e2e8f0',
                              borderRadius: 8,
                              fontSize: 12,
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          {activeExperiment.evaluation.variants.map((v) => (
                            <Line
                              key={v.id}
                              type="monotone"
                              dataKey={`conv_${v.variantKey}`}
                              name={`Variant ${v.variantKey}`}
                              stroke={VARIANT_COLORS[v.variantKey] ?? '#0f766e'}
                              strokeWidth={2}
                              dot={{ r: 3 }}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create New A/B Experiment Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="sticky top-0 z-10 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Create Promotion A/B Experiment
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Configure hypothesis, audience, statistical threshold, and 2–3 offer arms totaling 100% traffic split.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (totalTrafficSplit !== 100) {
                  toast.error(`Traffic splits must total 100% (currently ${totalTrafficSplit}%).`);
                  return;
                }
                createMutation.mutate();
              }}
              className="p-6 space-y-6"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Experiment Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={expName}
                    onChange={(e) => setExpName(e.target.value)}
                    placeholder="e.g., Festive Dry Fruits: 10% Discount vs Free ₹150 Cashback"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hypothesis
                  </label>
                  <textarea
                    required
                    minLength={8}
                    rows={2}
                    value={expHypothesis}
                    onChange={(e) => setExpHypothesis(e.target.value)}
                    placeholder="State the measurable lift expected and why this offer protects margin..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Channel
                  </label>
                  <select
                    value={expChannel}
                    onChange={(e) => setExpChannel(e.target.value as typeof expChannel)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="omni">Omni-Channel</option>
                    <option value="pos">In-Store POS</option>
                    <option value="whatsapp">WhatsApp Campaign</option>
                    <option value="online">Online Store</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target Customer Segment
                  </label>
                  <select
                    value={expSegment}
                    onChange={(e) => setExpSegment(e.target.value as typeof expSegment)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All Shoppers</option>
                    <option value="vip">VIP Loyalty</option>
                    <option value="regular">Regular Shoppers</option>
                    <option value="new">New Customers</option>
                    <option value="at_risk">At-Risk / Lapsed</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Branch Scope
                  </label>
                  <select
                    value={expBranchId}
                    onChange={(e) => setExpBranchId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Primary Success Metric
                  </label>
                  <select
                    value={expPrimaryMetric}
                    onChange={(e) => setExpPrimaryMetric(e.target.value as typeof expPrimaryMetric)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="conversion_rate">Conversion Rate (%)</option>
                    <option value="revenue_per_exposure">Revenue per Exposure (₹)</option>
                    <option value="gross_profit_per_exposure">Gross Profit per Exposure (₹)</option>
                    <option value="aov">Average Order Value (₹)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Min Sample Size (per Variant)
                  </label>
                  <input
                    type="number"
                    min={20}
                    max={100000}
                    value={expMinSample}
                    onChange={(e) => setExpMinSample(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target Confidence Level
                  </label>
                  <select
                    value={expConfidence}
                    onChange={(e) => setExpConfidence(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value="90">90% (Exploratory)</option>
                    <option value="95">95% (Standard)</option>
                    <option value="99">99% (High Rigor)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={expStartDate}
                    onChange={(e) => setExpStartDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Planned End Date
                  </label>
                  <input
                    type="date"
                    value={expEndDate}
                    onChange={(e) => setExpEndDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Variants Builder */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Test Variants & Traffic Split
                    </h3>
                    <p
                      className={`text-[11px] font-mono tabular-nums ${
                        totalTrafficSplit === 100
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      Total allocation: {totalTrafficSplit}% (must equal 100%)
                    </p>
                  </div>

                  {draftVariants.length < 3 ? (
                    <button
                      type="button"
                      onClick={handleAddVariantC}
                      className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      + Add Variant C (A/B/C)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRemoveVariantC}
                      className="text-xs font-medium text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      Remove Variant C
                    </button>
                  )}
                </div>

                <div className="space-y-4 divide-y divide-slate-200 dark:divide-slate-800">
                  {draftVariants.map((variant, idx) => (
                    <div key={variant.variantKey} className="pt-4 first:pt-0 space-y-3">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
                        <span>
                          Variant {variant.variantKey} {variant.isControl ? '— Control Arm' : '— Treatment Arm'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {variant.trafficSplitPct}% traffic
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Variant Label
                          </label>
                          <input
                            type="text"
                            required
                            value={variant.name}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = { ...next[idx], name: e.target.value };
                              setDraftVariants(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Promo Code
                          </label>
                          <input
                            type="text"
                            value={variant.promoCode}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = { ...next[idx], promoCode: e.target.value.toUpperCase() };
                              setDraftVariants(next);
                            }}
                            placeholder="Optional"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Split %
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={99}
                            required
                            value={variant.trafficSplitPct}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = { ...next[idx], trafficSplitPct: e.target.value };
                              setDraftVariants(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Offer Type
                          </label>
                          <select
                            value={variant.discountType}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = {
                                ...next[idx],
                                discountType: e.target.value as DraftVariantForm['discountType'],
                              };
                              setDraftVariants(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="percentage">Percentage Off (%)</option>
                            <option value="flat_inr">Flat Rupee Off (₹)</option>
                            <option value="loyalty_multiplier">Loyalty Points Multiplier (x)</option>
                            <option value="bogo">Buy 1 Get 1</option>
                            <option value="none">No Discount (Baseline)</option>
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Discount / Multiplier Value
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            value={variant.discountValue}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = { ...next[idx], discountValue: e.target.value };
                              setDraftVariants(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Min Basket (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={variant.minBasketInr}
                            onChange={(e) => {
                              const next = [...draftVariants];
                              next[idx] = { ...next[idx], minBasketInr: e.target.value };
                              setDraftVariants(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="initialStatus"
                      checked={expInitialStatus === 'running'}
                      onChange={() => setExpInitialStatus('running')}
                    />
                    <span>Launch Immediately</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="initialStatus"
                      checked={expInitialStatus === 'draft'}
                      onChange={() => setExpInitialStatus('draft')}
                    />
                    <span>Save as Draft</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={createMutation.isPending || totalTrafficSplit !== 100}
                    className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    {createMutation.isPending ? 'Saving...' : 'Create Experiment'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Campaign Metrics Modal */}
      {logModalOpen && activeExperiment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Record Campaign Metrics
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-sm">
                  {activeExperiment.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLogModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                recordMetricsMutation.mutate();
              }}
              className="p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Variant Arm
                  </label>
                  <select
                    required
                    value={logVariantId}
                    onChange={(e) => setLogVariantId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {activeExperiment.evaluation.variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        Variant {v.variantKey}: {v.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Event Date
                  </label>
                  <input
                    type="date"
                    required
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Shopper Exposures (+)
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={logImpressions}
                    onChange={(e) => setLogImpressions(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Promo Redemptions (+)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={logRedemptions}
                    onChange={(e) => setLogRedemptions(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Realized Revenue (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={logRevenue}
                    onChange={(e) => setLogRevenue(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Discount Cost (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={logDiscountCost}
                    onChange={(e) => setLogDiscountCost(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    COGS (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={logCogs}
                    onChange={(e) => setLogCogs(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    onClick={handleEstimateCostFromRevenue}
                    className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                  >
                    Auto-estimate Discount & COGS from offer terms
                  </button>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Batch Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={logNotes}
                    onChange={(e) => setLogNotes(e.target.value)}
                    placeholder="e.g., Saturday evening counter & WhatsApp broadcast batch"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLogModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordMetricsMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {recordMetricsMutation.isPending ? 'Recording...' : 'Save Metrics Batch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Declare Winner & Complete Modal */}
      {winnerModalOpen && activeExperiment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Declare Winning Variant
              </h2>
              <button
                type="button"
                onClick={() => setWinnerModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Select the promotional variant to conclude this test and record the decision in the tenant audit trail.
              </p>

              <div className="space-y-2">
                {activeExperiment.evaluation.variants.map((v) => (
                  <label
                    key={v.id}
                    className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer ${
                      chosenWinnerId === v.id
                        ? 'border-teal-600 bg-teal-50/50 dark:bg-teal-950/40'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <input
                      type="radio"
                      name="winnerVariant"
                      checked={chosenWinnerId === v.id}
                      onChange={() => setChosenWinnerId(v.id)}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        Variant {v.variantKey}: {v.name}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                        {v.conversionRatePct}% conv · {formatInr(v.grossRevenue)} rev ·{' '}
                        {v.grossMarginPct}% margin
                        {v.confidencePct !== null ? ` · ${v.confidencePct}% conf.` : ''}
                      </div>
                    </div>
                  </label>
                ))}
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setWinnerModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!chosenWinnerId || statusMutation.isPending}
                  onClick={() =>
                    statusMutation.mutate({
                      id: activeExperiment.id,
                      status: 'completed',
                      winnerVariantId: chosenWinnerId,
                    })
                  }
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {statusMutation.isPending ? 'Finalizing...' : 'Promote Winner & Complete'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
