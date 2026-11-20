import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { formatInr } from '../../lib/i18n';

interface PlanTier {
  id: 'starter' | 'growth' | 'enterprise';
  name: string;
  audience: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  maxBranches: number;
  maxUsers: number;
  aiMonthlyQuota: number;
  features: string[];
}

interface SubscriptionResponse {
  subscription: {
    id: string;
    planTier: 'starter' | 'growth' | 'enterprise';
    billingCycle: 'monthly' | 'annual';
    status: string;
    monthlyPriceInr: number;
    maxBranches: number;
    maxUsers: number;
    aiMonthlyQuota: number;
    currentPeriodEnd: string;
  } | null;
  plans: PlanTier[];
}

export const SubscriptionsModule: React.FC = () => {
  const { activeTenantId, refreshSession } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [updatingTier, setUpdatingTier] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['subscription', activeTenantId],
    queryFn: () =>
      apiRequest<SubscriptionResponse>('/api/subscription', { tenantId: activeTenantId }),
    enabled: Boolean(activeTenantId),
  });

  const handleSelectPlan = async (planTier: 'starter' | 'growth' | 'enterprise') => {
    setUpdatingTier(planTier);
    try {
      await apiRequest('/api/subscription', {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { planTier, billingCycle },
      });
      toast.success(`Subscription updated to ${planTier} (${billingCycle}).`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['subscription', activeTenantId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] }),
        refreshSession(),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to switch plan.');
    } finally {
      setUpdatingTier(null);
    }
  };

  const activeSub = data?.subscription;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navSubscriptions')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Manage tenant branch limits, staff seats, AI execution quotas, and GST invoicing cadence.
          </p>
        </div>

        <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1 self-start">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              billingCycle === 'monthly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('annual')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              billingCycle === 'annual'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Annual (2 months free)
          </button>
        </div>
      </div>

      {/* Active Subscription Banner */}
      {activeSub && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <CreditCard className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <span>Active Tenant Subscription · Status: {activeSub.status}</span>
            </div>
            <div className="font-display text-xl font-bold capitalize text-slate-900 dark:text-white">
              {activeSub.planTier} Plan ({activeSub.billingCycle})
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Renews {new Date(activeSub.currentPeriodEnd).toLocaleDateString('en-IN')} ·{' '}
              {activeSub.maxBranches} branches · {activeSub.maxUsers} seats ·{' '}
              {activeSub.aiMonthlyQuota.toLocaleString()} AI runs/mo
            </div>
          </div>
          <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {formatInr(activeSub.monthlyPriceInr)}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400"> / mo</span>
          </div>
        </section>
      )}

      {/* Tier Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {isLoading ? (
          <div className="lg:col-span-3 py-12 text-center text-xs text-slate-500">
            Loading subscription plans...
          </div>
        ) : (
          (data?.plans ?? []).map((plan) => {
            const isCurrent =
              activeSub?.planTier === plan.id && activeSub?.billingCycle === billingCycle;
            const displayPrice =
              billingCycle === 'annual' ? Math.round(plan.annualPriceInr / 12) : plan.monthlyPriceInr;

            return (
              <div
                key={plan.id}
                className={`rounded-xl border bg-white dark:bg-slate-900 p-6 flex flex-col justify-between ${
                  plan.id === 'growth'
                    ? 'border-teal-600 dark:border-teal-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                    {plan.audience}
                  </div>
                  <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                    {plan.name}
                  </h2>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="font-mono text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatInr(displayPrice)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">/ month</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {billingCycle === 'annual'
                      ? `Billed ${formatInr(plan.annualPriceInr)} annually + 18% GST`
                      : 'Billed monthly + 18% GST'}
                  </div>

                  <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                        {plan.maxBranches}
                      </div>
                      <div className="text-[11px] text-slate-500">Branches</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                        {plan.maxUsers}
                      </div>
                      <div className="text-[11px] text-slate-500">Staff</div>
                    </div>
                    <div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                        {plan.aiMonthlyQuota.toLocaleString()}
                      </div>
                      <div className="text-[11px] text-slate-500">AI Runs</div>
                    </div>
                  </div>

                  <ul className="mt-5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={isCurrent || updatingTier === plan.id}
                  onClick={() => handleSelectPlan(plan.id)}
                  className={`mt-6 w-full rounded-lg py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    isCurrent
                      ? 'border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950 text-teal-800 dark:text-teal-300 cursor-default'
                      : 'bg-slate-900 dark:bg-teal-600 text-white hover:opacity-90'
                  }`}
                >
                  {isCurrent
                    ? 'Current Plan'
                    : updatingTier === plan.id
                      ? 'Updating Plan...'
                      : `Switch to ${plan.name}`}
                </button>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};
