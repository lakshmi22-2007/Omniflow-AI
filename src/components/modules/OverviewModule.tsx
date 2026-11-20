import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, AlertTriangle, ArrowUpRight, CheckCircle2, Clock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface OverviewResponse {
  summary: {
    branchCount: number;
    activeMembers: number;
    pendingInvites: number;
    pendingAiApprovals: number;
    financials: {
      revenue: number;
      taxCollected: number;
      cogs: number;
      grossProfit: number;
      expenses: number;
      netProfit: number;
    };
    grocery: {
      productCount: number;
      batchCount: number;
      lowStockCount?: number;
      expiringSoonCount: number;
      orderCount: number;
      customerCount: number;
    };
    clinic: {
      doctorCount: number;
      patientCount: number;
      activeQueueCount: number;
      pendingLabsCount: number;
    };
  };
  subscription: {
    planTier: string;
    billingCycle: string;
    maxBranches: number;
    maxUsers: number;
  } | null;
  branches: Array<{ id: string; name: string; code: string; city: string; isPrimary: boolean }>;
  recentOrders: Array<{
    id: string;
    orderNo: string;
    channel: string;
    grandTotal: string;
    taxTotal: string;
    paymentMethod: string;
    createdAt: string;
  }>;
  activeQueue: Array<{
    id: string;
    tokenNo: number;
    appointmentType: string;
    status: string;
    estimatedWaitMin: number;
    chiefComplaint: string | null;
    patientName: string;
    patientUhid: string;
    doctorName: string;
    specialization: string;
  }>;
  recommendations: Array<{
    id: string;
    title: string;
    category: string;
    impactEstimate: string | null;
    approvalStatus: string;
    createdAt: string;
  }>;
  recentAudits: Array<{
    id: string;
    actorEmail: string;
    action: string;
    resourceType: string;
    createdAt: string;
  }>;
  chartSeries: Array<{ period: string; revenue: number; grossProfit: number; netProfit: number }>;
}

interface OverviewModuleProps {
  onNavigate: (tab: string) => void;
}

export const OverviewModule: React.FC<OverviewModuleProps> = ({ onNavigate }) => {
  const { activeTenantId, activeMembership, previewRole } = useAuth();
  const { t } = useTheme();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-overview', activeTenantId],
    queryFn: () =>
      apiRequest<OverviewResponse>('/api/dashboard/overview', { tenantId: activeTenantId }),
    enabled: Boolean(activeTenantId),
  });

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
          ))}
        </div>
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 p-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error instanceof Error ? error.message : 'Unable to load executive overview.'}</span>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const { summary, chartSeries, activeQueue, recentOrders, recommendations, recentAudits } = data;
  const effectiveRole = previewRole ?? activeMembership?.role ?? 'business_owner';
  const isClinic = activeMembership?.industry === 'clinic';

  return (
    <div className="space-y-8">
      {/* Contextual summary strip */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeMembership?.industry === 'clinic'
              ? 'Medical Center Operations'
              : activeMembership?.industry === 'hybrid'
                ? 'Hybrid Retail & Clinical Operations'
                : 'Grocery & Supermarket Operations'}{' '}
            · Role view: <span className="font-mono">{effectiveRole}</span>
            {activeMembership?.gstin ? ` · GSTIN ${activeMembership.gstin}` : ''}
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {activeMembership?.organizationName}
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          {!isClinic && (
            <button
              type="button"
              onClick={() => onNavigate('catalog')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{t('navProductCatalog')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('ai-governance')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{t('generateAi')}</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Primary KPI Grid — Clear Revenue vs Gross Profit vs Expenses vs Net Profit distinction */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('revenue')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatInr(summary.financials.revenue)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            GST collected: {formatInr(summary.financials.taxCollected)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('grossProfit')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatInr(summary.financials.grossProfit)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            COGS deducted: {formatInr(summary.financials.cogs)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('netProfit')}</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatInr(summary.financials.netProfit)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {t('expenses')}: {formatInr(summary.financials.expenses)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('pendingApprovals')}
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {summary.pendingAiApprovals}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {summary.branchCount} {t('branches').toLowerCase()} · {summary.activeMembers} active members
          </div>
        </div>
      </section>

      {/* Financial Trajectory + Operational Queue / POS Ledger */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Revenue, Gross Profit &amp; Net Profit Trajectory
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tenant-isolated financial ledger distinguishing revenue from net margin (INR)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
              <span>Revenue</span>
              <span>·</span>
              <span className="text-teal-700 dark:text-teal-400 font-medium">Gross Profit</span>
              <span>·</span>
              <span className="text-slate-900 dark:text-slate-200 font-medium">Net Profit</span>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="period" tick={{ fontSize: 12 }} stroke="#64748b" />
                <YAxis tick={{ fontSize: 12 }} stroke="#64748b" />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid rgba(148,163,184,0.3)',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="Revenue (INR)"
                  stroke="#64748b"
                  fill="#64748b"
                  fillOpacity={0.12}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="grossProfit"
                  name="Gross Profit (INR)"
                  stroke="#0f766e"
                  fill="#0f766e"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="netProfit"
                  name="Net Profit (INR)"
                  stroke="#0284c7"
                  fill="#0284c7"
                  fillOpacity={0.1}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Industry-Specific Live Operational Snapshot */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {isClinic ? 'Live OPD Queue Snapshot' : 'Recent Grocery POS & Online Orders'}
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {isClinic
                ? `${summary.clinic.activeQueueCount} active · ${summary.clinic.pendingLabsCount} labs`
                : `${summary.grocery.productCount} SKUs · ${summary.grocery.lowStockCount ?? 0} low stock · ${summary.grocery.expiringSoonCount} expiry risk`}
            </span>
          </div>

          {!isClinic && (summary.grocery.lowStockCount ?? 0) > 0 && (
            <div className="mb-4 rounded-lg border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  <span className="font-mono font-semibold tabular-nums">
                    {summary.grocery.lowStockCount}
                  </span>{' '}
                  item{summary.grocery.lowStockCount === 1 ? '' : 's'} below stock threshold
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('catalog')}
                className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Review &amp; Restock
              </button>
            </div>
          )}

          {isClinic ? (
            activeQueue.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8">
                No appointments queued for this clinic branch yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeQueue.map((item) => (
                  <div key={item.id} className="py-3 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono mr-2 text-teal-700 dark:text-teal-400">
                          #{item.tokenNo}
                        </span>
                        {item.patientName}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {item.doctorName} · {item.specialization} · {item.appointmentType.replace('_', ' ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-200 capitalize">
                        {item.status.replace('_', ' ')}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        ~{item.estimatedWaitMin}m wait
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : recentOrders.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-8">
              No sales orders recorded for this grocery tenant yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentOrders.map((order) => (
                <div key={order.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {order.orderNo}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {order.channel.replace('_', ' ')} · {order.paymentMethod.toUpperCase()} · GST{' '}
                      {formatInr(Number(order.taxTotal))}
                    </div>
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatInr(Number(order.grandTotal))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* AI Recommendations & Recent Audit Feed */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              AI Recommendations Queue
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('ai-governance')}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
            >
              Open Governance Console
            </button>
          </div>
          {recommendations.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6">
              No recommendations yet. Generate an explainable recommendation in AI Governance.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {recommendations.slice(0, 4).map((rec) => (
                <div key={rec.id} className="py-3 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {rec.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {rec.category.replace('_', ' ')}
                      {rec.impactEstimate ? ` · ${rec.impactEstimate}` : ''}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 text-xs font-medium shrink-0">
                    {rec.approvalStatus === 'approved' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approved
                      </span>
                    ) : rec.approvalStatus === 'rejected' ? (
                      <span className="text-red-600 dark:text-red-400">Rejected</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <Clock className="h-3.5 w-3.5" /> Pending
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Recent Tenant Audit Activity
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('audit')}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
            >
              View Full Trail
            </button>
          </div>
          {recentAudits.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-6">
              No audit events recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentAudits.slice(0, 5).map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {log.action}
                    </span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-600 dark:text-slate-400 truncate">{log.actorEmail}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {new Date(log.createdAt).toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
