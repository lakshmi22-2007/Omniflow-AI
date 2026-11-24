import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Clock,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

type FlowRange = 'today' | '7d' | '14d';

interface HourlyFlowBucket {
  hour: number;
  label: string;
  displayLabel: string;
  windowLabel: string;
  totalPatients: number;
  walkInCount: number;
  bookedCount: number;
  completedCount: number;
  activeCount: number;
  cancelledCount: number;
  avgWaitMin: number;
  maxWaitMin: number;
  isPeakHour: boolean;
}

interface DailyFlowPoint {
  dateKey: string;
  label: string;
  dayOfWeek: string;
  totalPatients: number;
  walkInCount: number;
  bookedCount: number;
  completedCount: number;
  avgWaitMin: number;
  peakHourLabel: string;
  peakHourCount: number;
}

interface DoctorFlowBreakdown {
  doctorId: string;
  doctorName: string;
  specialization: string;
  visitsCount: number;
  completedCount: number;
  avgWaitMin: number;
  avgConsultMin: number;
  walkInCount: number;
  bookedCount: number;
}

interface FlowAnalyticsResponse {
  serverTime: string;
  tenantIndustry: string;
  doctors: Array<{ id: string; fullName: string; specialization: string }>;
  analytics: {
    range: FlowRange;
    tzOffsetMin: number;
    summary: {
      totalVisits: number;
      completedVisits: number;
      cancelledVisits: number;
      completionRatePct: number;
      walkInCount: number;
      bookedCount: number;
      walkInSharePct: number;
      bookedSharePct: number;
      overallAvgWaitMin: number;
      longestWaitMin: number;
      peakHour: number | null;
      peakHourLabel: string;
      peakHourWindowLabel: string;
      peakHourVolume: number;
      peakHourAvgWaitMin: number;
      highestWaitHourLabel: string;
      highestWaitHourAvgMin: number;
      busiestDoctorName: string | null;
      busiestDoctorVisits: number;
    };
    hourlyFlow: HourlyFlowBucket[];
    dailyTrends: DailyFlowPoint[];
    topPeakHours: HourlyFlowBucket[];
    doctorBreakdown: DoctorFlowBreakdown[];
  };
}

interface ClinicFlowAnalyticsDashboardProps {
  onIssueToken?: () => void;
}

function formatWait(min: number): string {
  if (min <= 0) return '0 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export const ClinicFlowAnalyticsDashboard: React.FC<ClinicFlowAnalyticsDashboardProps> = ({
  onIssueToken,
}) => {
  const { activeTenantId } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [range, setRange] = useState<FlowRange>('7d');
  const [doctorId, setDoctorId] = useState<string>('');

  const tzOffsetMin = useMemo(() => new Date().getTimezoneOffset(), []);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['clinic-queue-analytics', activeTenantId, range, doctorId, tzOffsetMin],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('range', range);
      params.set('tzOffsetMin', String(tzOffsetMin));
      if (doctorId) params.set('doctorId', doctorId);
      return apiRequest<FlowAnalyticsResponse>(
        `/api/clinic/queue/analytics?${params.toString()}`,
        { tenantId: activeTenantId }
      );
    },
    enabled: Boolean(activeTenantId),
    refetchInterval: 60_000,
  });

  const analytics = data?.analytics;
  const summary = analytics?.summary;
  const hourlyFlow = analytics?.hourlyFlow ?? [];
  const dailyTrends = analytics?.dailyTrends ?? [];
  const topPeakHours = analytics?.topPeakHours ?? [];
  const doctorBreakdown = analytics?.doctorBreakdown ?? [];
  const doctors = data?.doctors ?? [];

  // Chart palette synchronized cleanly with light/dark surfaces
  const colors = useMemo(
    () => ({
      grid: isDark ? '#1E293B' : '#E2E8F0',
      axisText: isDark ? '#94A3B8' : '#64748B',
      walkIn: isDark ? '#14B8A6' : '#0F766E',
      walkInPeak: isDark ? '#2DD4BF' : '#0D9488',
      booked: isDark ? '#60A5FA' : '#2563EB',
      bookedPeak: isDark ? '#93C5FD' : '#1D4ED8',
      waitLine: isDark ? '#FBBF24' : '#D97706',
      areaStroke: isDark ? '#2DD4BF' : '#0F766E',
      areaFill: isDark ? '#0F766E' : '#CCFBF1',
      completedBar: isDark ? '#34D399' : '#059669',
      refLine: isDark ? '#475569' : '#94A3B8',
    }),
    [isDark]
  );

  const rangeLabel =
    range === 'today' ? 'Today' : range === '14d' ? 'Last 14 Days' : 'Last 7 Days';

  return (
    <div className="space-y-6">
      {/* Toolbar: Date Window & Doctor Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: 'Last 7 Days' },
                { id: '14d', label: 'Last 14 Days' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  range === opt.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={doctorId}
            onChange={(e) => setDoctorId(e.target.value)}
            aria-label="Filter flow trends by doctor"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="">All OPD Doctors</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.fullName} ({d.specialization})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums">
            {summary?.totalVisits ?? 0} visits · {rangeLabel}
          </span>
          <button
            type="button"
            disabled={isFetching}
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Error State */}
      {error ? (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs text-red-700 dark:text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Unable to load daily patient flow trends. Check your connection and retry.</span>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : isLoading ? (
        /* Loading Skeleton */
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
          <div className="h-[360px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 h-[300px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
            <div className="lg:col-span-5 h-[300px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          </div>
        </div>
      ) : (summary?.totalVisits ?? 0) === 0 ? (
        /* Empty State */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <Clock className="h-7 w-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            No patient visits recorded for {rangeLabel.toLowerCase()}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Hourly peak traffic and average wait-time curves populate automatically as walk-in and booked tokens are issued.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {range === 'today' && (
              <button
                type="button"
                onClick={() => setRange('7d')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                View Last 7 Days
              </button>
            )}
            {onIssueToken && (
              <button
                type="button"
                onClick={onIssueToken}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Issue Token</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 4-Card Analytical KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Peak OPD Hour
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {summary?.peakHourWindowLabel ?? '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary?.peakHourVolume ?? 0} visits · {formatWait(summary?.peakHourAvgWaitMin ?? 0)} avg wait
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Average Waiting Time
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {formatWait(summary?.overallAvgWaitMin ?? 0)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Peak wait {formatWait(summary?.highestWaitHourAvgMin ?? 0)} at {summary?.highestWaitHourLabel ?? '—'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Patient Flow Volume
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {(summary?.totalVisits ?? 0).toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary?.completedVisits ?? 0} completed ({summary?.completionRatePct ?? 0}%)
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Walk-In vs Booked Mix
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {summary?.walkInSharePct ?? 0}% / {summary?.bookedSharePct ?? 0}%
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary?.walkInCount ?? 0} walk-in · {summary?.bookedCount ?? 0} booked
              </div>
            </div>
          </section>

          {/* Primary Focal Anchor: Hourly Patient Flow & Average Wait Time (Recharts ComposedChart) */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Hourly Patient Flow &amp; Average Waiting Time
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Stacked walk-in and booked arrivals per hour against average patient wait duration ({rangeLabel}).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-teal-700 dark:bg-teal-400" aria-hidden="true" />
                  <span>Walk-In</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
                  <span>Booked</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
                  <span>Avg Wait (min)</span>
                </span>
              </div>
            </div>

            <div className="p-5">
              <div className="h-[320px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={hourlyFlow}
                    margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={colors.grid}
                    />
                    <XAxis
                      dataKey="displayLabel"
                      tick={{ fontSize: 11, fill: colors.axisText }}
                      axisLine={{ stroke: colors.grid }}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="patients"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: colors.axisText }}
                      axisLine={false}
                      tickLine={false}
                      width={36}
                    />
                    <YAxis
                      yAxisId="wait"
                      orientation="right"
                      unit="m"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: colors.axisText }}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.04)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const bucket = payload[0]?.payload as HourlyFlowBucket | undefined;
                        if (!bucket) return null;
                        return (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 shadow-md text-xs space-y-1.5 min-w-[200px]">
                            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-1.5">
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                {bucket.windowLabel}
                              </span>
                              {bucket.isPeakHour && (
                                <span className="font-semibold text-teal-700 dark:text-teal-400">
                                  Peak Hour
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums text-[11px]">
                              <span className="text-slate-500 dark:text-slate-400">Total Flow</span>
                              <span className="text-right font-semibold text-slate-900 dark:text-white">
                                {bucket.totalPatients} patients
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">Walk-In / Booked</span>
                              <span className="text-right text-slate-700 dark:text-slate-200">
                                {bucket.walkInCount} / {bucket.bookedCount}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">Avg Wait Time</span>
                              <span className="text-right font-semibold text-amber-700 dark:text-amber-400">
                                {bucket.totalPatients > 0 ? formatWait(bucket.avgWaitMin) : '—'}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">Longest Wait</span>
                              <span className="text-right text-slate-700 dark:text-slate-200">
                                {bucket.totalPatients > 0 ? formatWait(bucket.maxWaitMin) : '—'}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    {(summary?.overallAvgWaitMin ?? 0) > 0 && (
                      <ReferenceLine
                        yAxisId="wait"
                        y={summary!.overallAvgWaitMin}
                        stroke={colors.refLine}
                        strokeDasharray="4 4"
                        label={{
                          value: `Avg ${summary!.overallAvgWaitMin}m`,
                          position: 'insideTopRight',
                          fill: colors.axisText,
                          fontSize: 10,
                        }}
                      />
                    )}
                    <Bar
                      yAxisId="patients"
                      dataKey="walkInCount"
                      name="Walk-In"
                      stackId="flow"
                      maxBarSize={34}
                      radius={[0, 0, 0, 0]}
                    >
                      {hourlyFlow.map((entry) => (
                        <Cell
                          key={`walkin-${entry.hour}`}
                          fill={entry.isPeakHour ? colors.walkInPeak : colors.walkIn}
                          fillOpacity={entry.isPeakHour ? 1 : 0.85}
                        />
                      ))}
                    </Bar>
                    <Bar
                      yAxisId="patients"
                      dataKey="bookedCount"
                      name="Booked"
                      stackId="flow"
                      maxBarSize={34}
                      radius={[4, 4, 0, 0]}
                    >
                      {hourlyFlow.map((entry) => (
                        <Cell
                          key={`booked-${entry.hour}`}
                          fill={entry.isPeakHour ? colors.bookedPeak : colors.booked}
                          fillOpacity={entry.isPeakHour ? 1 : 0.82}
                        />
                      ))}
                    </Bar>
                    <Line
                      yAxisId="wait"
                      type="monotone"
                      dataKey="avgWaitMin"
                      name="Avg Wait (min)"
                      stroke={colors.waitLine}
                      strokeWidth={2.25}
                      dot={{ r: 3.5, fill: colors.waitLine, strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Secondary 2-Column Split: Multi-Day Trend + Peak Hours & Doctor Wait Breakdown */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left 7 cols: Daily Volume & Avg Wait Trend (or Today Hourly Completed vs Active) */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    {range === 'today'
                      ? 'Today Hourly Completion vs Active Queue Load'
                      : `Daily Patient Volume & Average Wait Trend (${rangeLabel})`}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {range === 'today'
                      ? 'Completed consultations alongside live waiting patients by arrival hour.'
                      : 'Day-over-day clinic footfall paired with daily mean lobby waiting time.'}
                  </p>
                </div>
              </div>

              <div className="p-5 flex-1 min-h-[260px]">
                <ResponsiveContainer width="100%" height={250}>
                  {range === 'today' ? (
                    <ComposedChart
                      data={hourlyFlow}
                      margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={colors.grid} />
                      <XAxis
                        dataKey="displayLabel"
                        tick={{ fontSize: 11, fill: colors.axisText }}
                        axisLine={{ stroke: colors.grid }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: colors.axisText }}
                        axisLine={false}
                        tickLine={false}
                        width={32}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0]?.payload as HourlyFlowBucket | undefined;
                          if (!row) return null;
                          return (
                            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 shadow-md text-xs font-mono tabular-nums space-y-1">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {row.windowLabel}
                              </div>
                              <div className="text-emerald-700 dark:text-emerald-400">
                                Completed: {row.completedCount}
                              </div>
                              <div className="text-amber-700 dark:text-amber-400">
                                Active Queue: {row.activeCount}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Bar
                        dataKey="completedCount"
                        name="Completed"
                        fill={colors.completedBar}
                        maxBarSize={24}
                        radius={[3, 3, 0, 0]}
                      />
                      <Bar
                        dataKey="activeCount"
                        name="Active"
                        fill={colors.waitLine}
                        maxBarSize={24}
                        radius={[3, 3, 0, 0]}
                      />
                    </ComposedChart>
                  ) : (
                    <ComposedChart
                      data={dailyTrends}
                      margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={colors.grid} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: colors.axisText }}
                        axisLine={{ stroke: colors.grid }}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="visits"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: colors.axisText }}
                        axisLine={false}
                        tickLine={false}
                        width={32}
                      />
                      <YAxis
                        yAxisId="wait"
                        orientation="right"
                        unit="m"
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: colors.axisText }}
                        axisLine={false}
                        tickLine={false}
                        width={38}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0]?.payload as DailyFlowPoint | undefined;
                          if (!row) return null;
                          return (
                            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 shadow-md text-xs space-y-1 min-w-[190px]">
                              <div className="font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-1">
                                {row.dayOfWeek}, {row.label}
                              </div>
                              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono tabular-nums text-[11px]">
                                <span className="text-slate-500 dark:text-slate-400">Patients</span>
                                <span className="text-right font-semibold text-slate-900 dark:text-white">
                                  {row.totalPatients}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">Avg Wait</span>
                                <span className="text-right font-semibold text-amber-700 dark:text-amber-400">
                                  {row.totalPatients > 0 ? formatWait(row.avgWaitMin) : '—'}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">Peak Slot</span>
                                <span className="text-right text-teal-700 dark:text-teal-400">
                                  {row.peakHourLabel} ({row.peakHourCount})
                                </span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Area
                        yAxisId="visits"
                        type="monotone"
                        dataKey="totalPatients"
                        name="Daily Visits"
                        stroke={colors.areaStroke}
                        fill={colors.areaFill}
                        fillOpacity={isDark ? 0.28 : 0.55}
                        strokeWidth={2}
                      />
                      <Line
                        yAxisId="wait"
                        type="monotone"
                        dataKey="avgWaitMin"
                        name="Avg Wait (min)"
                        stroke={colors.waitLine}
                        strokeWidth={2}
                        dot={{ r: 3, fill: colors.waitLine, strokeWidth: 0 }}
                      />
                    </ComposedChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>

            {/* Right 5 cols: Peak Hour Windows & Per-Doctor Load Table */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Peak Hours &amp; Doctor Wait-Time Breakdown
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Busiest OPD arrival slots and doctor throughput load.
                </p>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 flex-1 flex flex-col justify-between">
                {/* Top Peak Hours Table */}
                <div className="p-4">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Top Peak Arrival Windows
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          <th className="py-1.5 pr-2">Window</th>
                          <th className="py-1.5 px-2 text-right">Patients</th>
                          <th className="py-1.5 px-2 text-right">Avg Wait</th>
                          <th className="py-1.5 pl-2 text-right">Max</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                        {topPeakHours.map((slot, idx) => (
                          <tr key={slot.hour}>
                            <td className="py-2 pr-2 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                              {slot.windowLabel}
                              {idx === 0 && (
                                <span className="ml-1.5 font-sans text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                                  Peak
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 text-right font-semibold text-slate-900 dark:text-white">
                              {slot.totalPatients}
                            </td>
                            <td className="py-2 px-2 text-right text-amber-700 dark:text-amber-400 font-semibold">
                              {slot.avgWaitMin}m
                            </td>
                            <td className="py-2 pl-2 text-right text-slate-500 dark:text-slate-400">
                              {slot.maxWaitMin}m
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Doctor Wait-Time Breakdown */}
                <div className="p-4">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Doctor Throughput &amp; Avg Wait
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                          <th className="py-1.5 pr-2">Doctor</th>
                          <th className="py-1.5 px-2 text-right">Visits</th>
                          <th className="py-1.5 px-2 text-right">Avg Wait</th>
                          <th className="py-1.5 pl-2 text-right">Consult</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {doctorBreakdown.map((doc) => (
                          <tr key={doc.doctorId}>
                            <td className="py-2 pr-2">
                              <div className="font-medium text-slate-900 dark:text-white truncate max-w-[160px]">
                                {doc.doctorName}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                                {doc.specialization}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {doc.visitsCount}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                              {doc.visitsCount > 0 ? `${doc.avgWaitMin}m` : '—'}
                            </td>
                            <td className="py-2 pl-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              ~{doc.avgConsultMin}m
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
