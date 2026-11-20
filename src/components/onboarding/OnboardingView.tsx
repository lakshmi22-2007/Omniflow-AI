import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, LogOut, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

const orgSchema = z.object({
  name: z.string().min(2, 'Organization name must be at least 2 characters'),
  industry: z.enum(['grocery', 'clinic', 'hybrid']),
  gstin: z.string().max(20).optional(),
  phone: z.string().max(25).optional(),
  address: z.string().max(250).optional(),
  branchName: z.string().min(2, 'Primary branch name is required'),
  branchCode: z.string().min(2, 'Branch code is required (e.g. CHN-01)'),
  city: z.string().min(2, 'City is required'),
  state: z.string().min(2, 'State is required'),
  planTier: z.enum(['starter', 'growth', 'enterprise']),
});

type OrgFormValues = z.infer<typeof orgSchema>;

export const OnboardingView: React.FC = () => {
  const { sessionUser, signOut, refreshSession } = useAuth();
  const { t } = useTheme();
  const [seeding, setSeeding] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<OrgFormValues>({
    resolver: zodResolver(orgSchema),
    defaultValues: {
      industry: 'grocery',
      state: 'Tamil Nadu',
      planTier: 'growth',
      branchCode: 'HQ-01',
    },
  });

  const handleInitDemo = async () => {
    setSeeding(true);
    try {
      await apiRequest('/api/onboarding/demo', { method: 'POST' });
      toast.success('Provisioned Kaveri Fresh Mart (Grocery) & Meenakshi Care Medical Center (Clinic).');
      await refreshSession();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to provision demo tenants.');
    } finally {
      setSeeding(false);
    }
  };

  const onSubmit = async (values: OrgFormValues) => {
    try {
      await apiRequest('/api/organizations', {
        method: 'POST',
        body: values,
      });
      toast.success(`Organization "${values.name}" registered successfully.`);
      await refreshSession();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to register organization.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto max-w-5xl px-6 h-16 flex items-center justify-between gap-4">
          <span className="font-display text-lg font-bold tracking-tight">OmniFlow AI</span>
          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <span className="hidden sm:inline truncate max-w-[220px]">{sessionUser?.email}</span>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{t('signOut')}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-12 space-y-10">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('onboardingTitle')}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('onboardingSubtitle')}
          </p>
        </div>

        {/* Fast-start multi-industry demo card */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
              <Sparkles className="h-4 w-4" />
              <span>Recommended for evaluating both industries immediately</span>
            </div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Provision Multi-Industry Starter Tenants
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Creates <strong>Kaveri Fresh Mart</strong> (2 grocery branches, products, expiry batches,
              GST sales orders, expenses) and <strong>Meenakshi Care Medical Center</strong> (synthetic
              patients, doctors, live queue tokens, lab orders) directly inside your Cloud SQL database.
            </p>
          </div>

          <button
            type="button"
            onClick={handleInitDemo}
            disabled={seeding}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <Building2 className="h-4 w-4" />
            <span>{seeding ? 'Provisioning...' : t('initDemoBtn')}</span>
          </button>
        </section>

        {/* Custom organization registration form */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Or Register a Custom Organization
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Configure your organization tenant, primary branch code, GSTIN, and initial plan tier.
          </p>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Organization Name
              </label>
              <input
                {...register('name')}
                placeholder="e.g. Madurai Green Grocers Pvt Ltd"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Industry Vertical
              </label>
              <select
                {...register('industry')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="grocery">Grocery Store / Supermarket</option>
                <option value="clinic">Medical Clinic / Diagnostic Center</option>
                <option value="hybrid">Hybrid (Supermarket + Pharmacy Clinic)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Primary Branch Name
              </label>
              <input
                {...register('branchName')}
                placeholder="e.g. Adyar Main Flagship"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.branchName && <p className="mt-1 text-xs text-red-600">{errors.branchName.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Branch Code
              </label>
              <input
                {...register('branchCode')}
                placeholder="CHN-01"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.branchCode && <p className="mt-1 text-xs text-red-600">{errors.branchCode.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                City
              </label>
              <input
                {...register('city')}
                placeholder="Chennai"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {errors.city && <p className="mt-1 text-xs text-red-600">{errors.city.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                GSTIN (Optional)
              </label>
              <input
                {...register('gstin')}
                placeholder="33AAACK4821D1Z5"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Subscription Plan
              </label>
              <select
                {...register('planTier')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="starter">Starter — INR 1,999/mo (1 branch)</option>
                <option value="growth">Growth — INR 4,999/mo (5 branches)</option>
                <option value="enterprise">Enterprise — INR 14,999/mo (50 branches)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                State
              </label>
              <input
                {...register('state')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="md:col-span-2 pt-2 flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting}
                className="rounded-lg bg-slate-900 dark:bg-slate-100 px-5 py-2.5 text-sm font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'Creating Organization...' : t('createOrgBtn')}
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
};
