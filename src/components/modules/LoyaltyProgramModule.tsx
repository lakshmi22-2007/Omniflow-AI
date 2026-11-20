import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Coins,
  Crown,
  Percent,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface LoyaltySettings {
  isEnabled: boolean;
  pointsPerSpendUnit: number;
  spendUnitInr: number;
  minOrderAmountInr: number;
  pointValueInr: number;
  minRedeemPoints: number;
  silverThresholdPoints: number;
  goldThresholdPoints: number;
  platinumThresholdPoints: number;
  silverMultiplier: number;
  goldMultiplier: number;
  platinumMultiplier: number;
}

interface LoyaltySummary {
  totalMembers: number;
  activePointsLiability: number;
  liabilityValueInr: number;
  vipTierCount: number;
  totalMemberSpendInr: number;
  avgPointsPerMember: number;
  effectiveBaseYieldPct: number;
  effectivePlatinumYieldPct: number;
}

interface TierDistributionRow {
  tier: 'platinum' | 'gold' | 'silver' | 'bronze';
  label: string;
  threshold: number;
  multiplier: number;
  count: number;
  totalPoints: number;
}

interface LoyaltyLeaderRow {
  id: string;
  rank: number;
  fullName: string;
  phone: string;
  email: string | null;
  loyaltyPoints: number;
  segment: string;
  tier: 'platinum' | 'gold' | 'silver' | 'bronze';
  tierLabel: string;
  tierMultiplier: number;
  nextTierLabel: string | null;
  pointsToNextTier: number | null;
  redeemableValueInr: number;
  canRedeem: boolean;
  orderCount: number;
  lifetimeSpendInr: number;
  lastOrderAt: string | null;
}

interface LoyaltyOverviewResponse {
  settings: LoyaltySettings;
  summary: LoyaltySummary;
  tierDistribution: TierDistributionRow[];
  leaders: LoyaltyLeaderRow[];
}

const DEFAULT_FORM_SETTINGS: LoyaltySettings = {
  isEnabled: true,
  pointsPerSpendUnit: 1,
  spendUnitInr: 100,
  minOrderAmountInr: 100,
  pointValueInr: 0.5,
  minRedeemPoints: 100,
  silverThresholdPoints: 250,
  goldThresholdPoints: 750,
  platinumThresholdPoints: 1500,
  silverMultiplier: 1.25,
  goldMultiplier: 1.5,
  platinumMultiplier: 2.0,
};

function tierTextClass(tier: LoyaltyLeaderRow['tier']): string {
  switch (tier) {
    case 'platinum':
      return 'text-teal-700 dark:text-teal-300';
    case 'gold':
      return 'text-amber-700 dark:text-amber-400';
    case 'silver':
      return 'text-slate-600 dark:text-slate-300';
    default:
      return 'text-orange-700 dark:text-orange-400';
  }
}

export const LoyaltyProgramModule: React.FC = () => {
  const { activeTenantId } = useAuth();
  const queryClient = useQueryClient();

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState('');

  // Editable accrual settings form state
  const [formSettings, setFormSettings] = useState<LoyaltySettings>(DEFAULT_FORM_SETTINGS);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [sampleBillInr, setSampleBillInr] = useState('1500');

  // Enroll member modal
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollName, setEnrollName] = useState('');
  const [enrollPhone, setEnrollPhone] = useState('');
  const [enrollEmail, setEnrollEmail] = useState('');
  const [enrollSegment, setEnrollSegment] = useState<'new' | 'regular' | 'vip'>('regular');
  const [enrollOpeningPoints, setEnrollOpeningPoints] = useState('0');

  // Adjust points modal
  const [adjustTarget, setAdjustTarget] = useState<LoyaltyLeaderRow | null>(null);
  const [adjustMode, setAdjustMode] = useState<'award' | 'redeem'>('award');
  const [adjustAmount, setAdjustAmount] = useState('50');
  const [adjustReason, setAdjustReason] = useState('');

  const overviewUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    if (tierFilter) params.set('tier', tierFilter);
    const qs = params.toString();
    return `/api/grocery/loyalty/overview${qs ? `?${qs}` : ''}`;
  }, [searchQuery, tierFilter]);

  const { data, isLoading } = useQuery({
    queryKey: ['grocery-loyalty-overview', activeTenantId, searchQuery, tierFilter],
    queryFn: () =>
      apiRequest<LoyaltyOverviewResponse>(overviewUrl, {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  useEffect(() => {
    if (data?.settings && !settingsDirty) {
      setFormSettings(data.settings);
    }
  }, [data?.settings, settingsDirty]);

  const updateField = <K extends keyof LoyaltySettings>(key: K, value: LoyaltySettings[K]) => {
    setFormSettings((prev) => ({ ...prev, [key]: value }));
    setSettingsDirty(true);
    setSettingsError(null);
  };

  // Live accrual simulator values
  const simulator = useMemo(() => {
    const bill = Number(sampleBillInr);
    const safeBill = Number.isFinite(bill) && bill > 0 ? bill : 0;
    const eligible = formSettings.isEnabled && safeBill >= formSettings.minOrderAmountInr && formSettings.spendUnitInr > 0;

    const calcPts = (mult: number) =>
      eligible ? Math.floor((safeBill / formSettings.spendUnitInr) * formSettings.pointsPerSpendUnit * mult) : 0;

    const bronzePts = calcPts(1);
    const silverPts = calcPts(formSettings.silverMultiplier);
    const goldPts = calcPts(formSettings.goldMultiplier);
    const platinumPts = calcPts(formSettings.platinumMultiplier);

    const baseYieldPct =
      formSettings.isEnabled && formSettings.spendUnitInr > 0
        ? Number(
            (((formSettings.pointsPerSpendUnit * formSettings.pointValueInr) / formSettings.spendUnitInr) * 100).toFixed(2)
          )
        : 0;
    const platYieldPct = Number((baseYieldPct * formSettings.platinumMultiplier).toFixed(2));

    return {
      safeBill,
      eligible,
      bronzePts,
      silverPts,
      goldPts,
      platinumPts,
      bronzeValue: Number((bronzePts * formSettings.pointValueInr).toFixed(2)),
      platinumValue: Number((platinumPts * formSettings.pointValueInr).toFixed(2)),
      baseYieldPct,
      platYieldPct,
    };
  }, [formSettings, sampleBillInr]);

  const saveSettingsMutation = useMutation({
    mutationFn: (payload: LoyaltySettings) =>
      apiRequest<{ settings: LoyaltySettings }>('/api/grocery/loyalty/settings', {
        method: 'PUT',
        tenantId: activeTenantId,
        body: payload,
      }),
    onSuccess: (res) => {
      setFormSettings(res.settings);
      setSettingsDirty(false);
      setSettingsError(null);
      queryClient.invalidateQueries({ queryKey: ['grocery-loyalty-overview', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-pos-bootstrap', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });
      toast.success(
        `Loyalty accrual policy saved (${res.settings.pointsPerSpendUnit} pt per ${formatInr(res.settings.spendUnitInr)}).`
      );
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Unable to save loyalty settings.';
      setSettingsError(msg);
      toast.error(msg);
    },
  });

  const enrollMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/grocery/loyalty/customers', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          fullName: enrollName.trim(),
          phone: enrollPhone.trim(),
          email: enrollEmail.trim(),
          segment: enrollSegment,
          openingPoints: Number(enrollOpeningPoints) || 0,
        },
      }),
    onSuccess: () => {
      setEnrollOpen(false);
      setEnrollName('');
      setEnrollPhone('');
      setEnrollEmail('');
      setEnrollOpeningPoints('0');
      queryClient.invalidateQueries({ queryKey: ['grocery-loyalty-overview', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-pos-bootstrap', activeTenantId] });
      toast.success('Loyalty member enrolled successfully.');
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : 'Unable to enroll member.');
    },
  });

  const adjustPointsMutation = useMutation({
    mutationFn: () => {
      if (!adjustTarget) throw new Error('No customer selected.');
      const absPts = Math.abs(Math.round(Number(adjustAmount)));
      if (!Number.isFinite(absPts) || absPts <= 0) {
        throw new Error('Enter a valid positive point quantity.');
      }
      const delta = adjustMode === 'award' ? absPts : -absPts;
      return apiRequest(`/api/grocery/loyalty/customers/${adjustTarget.id}/adjust-points`, {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          pointsDelta: delta,
          reason: adjustReason.trim(),
        },
      });
    },
    onSuccess: () => {
      const label = adjustTarget?.fullName ?? 'member';
      setAdjustTarget(null);
      setAdjustAmount('50');
      setAdjustReason('');
      queryClient.invalidateQueries({ queryKey: ['grocery-loyalty-overview', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['grocery-pos-bootstrap', activeTenantId] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });
      toast.success(`Updated loyalty points balance for ${label}.`);
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : 'Unable to adjust loyalty points.');
    },
  });

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);

    if (formSettings.goldThresholdPoints <= formSettings.silverThresholdPoints) {
      setSettingsError('Gold tier threshold must be higher than Silver threshold.');
      return;
    }
    if (formSettings.platinumThresholdPoints <= formSettings.goldThresholdPoints) {
      setSettingsError('Platinum tier threshold must be higher than Gold threshold.');
      return;
    }
    if (
      formSettings.goldMultiplier < formSettings.silverMultiplier ||
      formSettings.platinumMultiplier < formSettings.goldMultiplier
    ) {
      setSettingsError('Tier multipliers must increase or stay equal from Silver to Gold to Platinum.');
      return;
    }

    saveSettingsMutation.mutate(formSettings);
  };

  const summary = data?.summary ?? {
    totalMembers: 0,
    activePointsLiability: 0,
    liabilityValueInr: 0,
    vipTierCount: 0,
    totalMemberSpendInr: 0,
    avgPointsPerMember: 0,
    effectiveBaseYieldPct: 0,
    effectivePlatinumYieldPct: 0,
  };
  const tierDistribution = data?.tierDistribution ?? [];
  const leaders = data?.leaders ?? [];
  const topThree = leaders.slice(0, 3);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Loyalty Program &amp; Reward Rates
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure reward point accrual rates, redemption value, and tier multipliers applied live at POS checkout, and track top customer loyalty leaders.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setEnrollOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>Enroll Loyalty Member</span>
        </button>
      </div>

      {/* 4-Card Executive KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Enrolled Members</span>
            <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.totalMembers}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {summary.vipTierCount} Gold/Platinum · avg {summary.avgPointsPerMember} pts
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Active Points Liability</span>
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {summary.activePointsLiability.toLocaleString('en-IN')} pts
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Redemption value: {formatInr(summary.liabilityValueInr)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Member Lifetime Spend</span>
            <TrendingUp className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatInr(summary.totalMemberSpendInr)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Tracked across linked POS &amp; retail orders
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Effective Reward Yield</span>
            <Percent className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          </div>
          <div className="mt-3 font-mono text-2xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
            {summary.effectiveBaseYieldPct}%
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Up to {summary.effectivePlatinumYieldPct}% for Platinum tier
          </div>
        </div>
      </section>

      {/* Main Split Grid: Accrual Rate Controls (5 cols) | Top Customer Leaders (7 cols) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN — ACCRUAL RATE & TIER CONFIGURATION */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Accrual Rate &amp; Tier Rules
              </h2>
            </div>
            {settingsDirty && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Unsaved changes
              </span>
            )}
          </div>

          <form onSubmit={handleSaveSettings} className="mt-5 space-y-5">
            {/* Enable toggle */}
            <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3.5 py-2.5 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Active POS Point Accrual
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Automatically credit reward points on completed POS sales
                </div>
              </div>
              <input
                type="checkbox"
                checked={formSettings.isEnabled}
                onChange={(e) => updateField('isEnabled', e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
            </label>

            {/* Base Accrual Formula */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Base Earning Formula
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Points Earned
                  </label>
                  <input
                    type="number"
                    min="0.1"
                    max="100"
                    step="0.1"
                    value={formSettings.pointsPerSpendUnit}
                    onChange={(e) =>
                      updateField('pointsPerSpendUnit', Math.max(0.1, Number(e.target.value) || 0))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Per Spend Unit (INR)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                    value={formSettings.spendUnitInr}
                    onChange={(e) =>
                      updateField('spendUnitInr', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Min Order (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={formSettings.minOrderAmountInr}
                    onChange={(e) =>
                      updateField('minOrderAmountInr', Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    ₹ / Point
                  </label>
                  <input
                    type="number"
                    min="0.05"
                    max="100"
                    step="0.05"
                    value={formSettings.pointValueInr}
                    onChange={(e) =>
                      updateField('pointValueInr', Math.max(0.05, Number(e.target.value) || 0.05))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Min Redeem
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="10"
                    value={formSettings.minRedeemPoints}
                    onChange={(e) =>
                      updateField('minRedeemPoints', Math.max(1, Math.round(Number(e.target.value) || 1)))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Tier Thresholds & Bonus Multipliers */}
            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Tier Thresholds &amp; Earn Multipliers
              </div>
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-12 gap-2 items-center text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="col-span-4">Tier</span>
                  <span className="col-span-4">Min Points</span>
                  <span className="col-span-4">Multiplier</span>
                </div>

                <div className="grid grid-cols-12 gap-2 items-center">
                  <span className="col-span-4 font-medium text-slate-600 dark:text-slate-300">Silver</span>
                  <input
                    type="number"
                    min="10"
                    value={formSettings.silverThresholdPoints}
                    onChange={(e) =>
                      updateField('silverThresholdPoints', Math.max(10, Math.round(Number(e.target.value) || 10)))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    max="5"
                    step="0.05"
                    value={formSettings.silverMultiplier}
                    onChange={(e) =>
                      updateField('silverMultiplier', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-12 gap-2 items-center">
                  <span className="col-span-4 font-medium text-amber-700 dark:text-amber-400">Gold</span>
                  <input
                    type="number"
                    min="50"
                    value={formSettings.goldThresholdPoints}
                    onChange={(e) =>
                      updateField('goldThresholdPoints', Math.max(50, Math.round(Number(e.target.value) || 50)))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    max="5"
                    step="0.05"
                    value={formSettings.goldMultiplier}
                    onChange={(e) =>
                      updateField('goldMultiplier', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>

                <div className="grid grid-cols-12 gap-2 items-center">
                  <span className="col-span-4 font-medium text-teal-700 dark:text-teal-300">Platinum</span>
                  <input
                    type="number"
                    min="100"
                    value={formSettings.platinumThresholdPoints}
                    onChange={(e) =>
                      updateField('platinumThresholdPoints', Math.max(100, Math.round(Number(e.target.value) || 100)))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min="1"
                    max="10"
                    step="0.05"
                    value={formSettings.platinumMultiplier}
                    onChange={(e) =>
                      updateField('platinumMultiplier', Math.max(1, Number(e.target.value) || 1))
                    }
                    className="col-span-4 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Live Accrual Simulator */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  Live Accrual Preview
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Sample bill ₹</span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={sampleBillInr}
                    onChange={(e) => setSampleBillInr(e.target.value)}
                    className="w-20 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-right font-mono tabular-nums text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
                <div className="text-slate-600 dark:text-slate-300">
                  Bronze (1x): <span className="font-semibold text-slate-900 dark:text-white">{simulator.bronzePts} pts</span> ({formatInr(simulator.bronzeValue)})
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Silver ({formSettings.silverMultiplier}x): <span className="font-semibold text-slate-900 dark:text-white">{simulator.silverPts} pts</span>
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Gold ({formSettings.goldMultiplier}x): <span className="font-semibold text-amber-700 dark:text-amber-400">{simulator.goldPts} pts</span>
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Platinum ({formSettings.platinumMultiplier}x): <span className="font-semibold text-teal-700 dark:text-teal-300">{simulator.platinumPts} pts</span> ({formatInr(simulator.platinumValue)})
                </div>
              </div>

              <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Reward cost impact: {simulator.baseYieldPct}% base · {simulator.platYieldPct}% max Platinum
              </div>
            </div>

            {settingsError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{settingsError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={saveSettingsMutation.isPending}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white py-2.5 px-4 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {saveSettingsMutation.isPending ? 'Saving Accrual Policy...' : 'Save Accrual Policy'}
              </span>
            </button>
          </form>
        </div>

        {/* RIGHT COLUMN — TIER DISTRIBUTION & TOP LOYALTY LEADERS */}
        <div className="xl:col-span-7 space-y-5">
          {/* Tier Distribution Filter Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {tierDistribution.map((tRow) => {
              const active = tierFilter === tRow.tier;
              return (
                <button
                  key={tRow.tier}
                  type="button"
                  onClick={() => setTierFilter(active ? '' : tRow.tier)}
                  className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className={tierTextClass(tRow.tier)}>{tRow.label}</span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {tRow.multiplier}x
                    </span>
                  </div>
                  <div className="mt-2 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {tRow.count}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {tRow.totalPoints.toLocaleString('en-IN')} pts · ≥{tRow.threshold}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Top 3 Customer Loyalty Leaders Spotlight */}
          {topThree.length > 0 && !searchQuery.trim() && !tierFilter && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {topThree.map((leader) => (
                <div
                  key={leader.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                        <Crown
                          className={`h-3.5 w-3.5 shrink-0 ${
                            leader.rank === 1
                              ? 'text-amber-500'
                              : leader.rank === 2
                                ? 'text-slate-400'
                                : 'text-orange-500'
                          }`}
                        />
                        <span>#{leader.rank} Leader</span>
                        <span>·</span>
                        <span className={tierTextClass(leader.tier)}>{leader.tierLabel}</span>
                      </div>
                      <div className="mt-1 font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                        {leader.fullName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {leader.phone}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex items-end justify-between gap-2 font-mono tabular-nums">
                    <div>
                      <div className="text-base font-bold text-teal-700 dark:text-teal-400">
                        {leader.loyaltyPoints.toLocaleString('en-IN')} pts
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Worth {formatInr(leader.redeemableValueInr)}
                      </div>
                    </div>
                    <div className="text-right text-[11px] text-slate-500 dark:text-slate-400">
                      <div>{formatInr(leader.lifetimeSpendInr)}</div>
                      <div>{leader.orderCount} order{leader.orderCount === 1 ? '' : 's'}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Full Customer Loyalty Leaders Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Top Customer Loyalty Leaders
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({leaders.length})
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-56">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search member or phone..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                {tierFilter && (
                  <button
                    type="button"
                    onClick={() => setTierFilter('')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Clear tier
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              {isLoading ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Loading loyalty leaderboard...
                </div>
              ) : leaders.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    No loyalty members match the current filter
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enroll a customer above or link customers during POS checkout to build your loyalty leaderboard.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                      <th className="py-2.5 px-4">Rank &amp; Customer</th>
                      <th className="py-2.5 px-3">Tier</th>
                      <th className="py-2.5 px-3 text-right">Orders &amp; Spend</th>
                      <th className="py-2.5 px-3 text-right">Points Balance</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {leaders.map((m) => (
                      <tr
                        key={m.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 align-middle"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-xs font-bold tabular-nums text-slate-400 w-6 shrink-0">
                              #{m.rank}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {m.fullName}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                {m.phone}
                                {m.email ? ` · ${m.email}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className={`font-semibold text-xs ${tierTextClass(m.tier)}`}>
                            {m.tierLabel} · {m.tierMultiplier}x
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {m.pointsToNextTier !== null
                              ? `${m.pointsToNextTier} pts to ${m.nextTierLabel}`
                              : 'Top tier unlocked'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatInr(m.lifetimeSpendInr)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {m.orderCount} order{m.orderCount === 1 ? '' : 's'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-bold text-teal-700 dark:text-teal-400">
                            {m.loyaltyPoints.toLocaleString('en-IN')} pts
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatInr(m.redeemableValueInr)}
                            {m.canRedeem ? ' · Redeemable' : ''}
                          </div>
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTarget(m);
                              setAdjustMode('award');
                              setAdjustAmount('50');
                              setAdjustReason('');
                            }}
                            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            Award / Redeem
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Enroll Member Modal */}
      {enrollOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Enroll Loyalty Member
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEnrollOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                enrollMutation.mutate();
              }}
              className="p-5 space-y-3.5 text-xs"
            >
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={enrollName}
                  onChange={(e) => setEnrollName(e.target.value)}
                  placeholder="e.g. Meenakshi Sundaram"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Mobile Phone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={enrollPhone}
                    onChange={(e) => setEnrollPhone(e.target.value)}
                    placeholder="+91 98400 12345"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Opening Bonus Points
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={enrollOpeningPoints}
                    onChange={(e) => setEnrollOpeningPoints(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Email (optional)
                  </label>
                  <input
                    type="email"
                    value={enrollEmail}
                    onChange={(e) => setEnrollEmail(e.target.value)}
                    placeholder="customer@example.com"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Segment
                  </label>
                  <select
                    value={enrollSegment}
                    onChange={(e) => setEnrollSegment(e.target.value as 'new' | 'regular' | 'vip')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="new">New Member</option>
                    <option value="regular">Regular Shopper</option>
                    <option value="vip">VIP Member</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEnrollOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={enrollMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{enrollMutation.isPending ? 'Enrolling...' : 'Enroll Member'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Award / Redeem Points Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Adjust Points · {adjustTarget.fullName}
                </h3>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Current balance: {adjustTarget.loyaltyPoints} pts ({formatInr(adjustTarget.redeemableValueInr)})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                adjustPointsMutation.mutate();
              }}
              className="p-5 space-y-4 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustMode('award')}
                  className={`rounded-lg border py-2 font-semibold cursor-pointer ${
                    adjustMode === 'award'
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Award Bonus (+)
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustMode('redeem')}
                  className={`rounded-lg border py-2 font-semibold cursor-pointer ${
                    adjustMode === 'redeem'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Redeem / Deduct (-)
                </button>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Points Quantity *
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Audit Reason *
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={240}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="e.g. Festive bonus campaign or In-store voucher redemption"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <div className="pt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustTarget(null)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjustPointsMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {adjustPointsMutation.isPending ? 'Updating...' : 'Confirm Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
