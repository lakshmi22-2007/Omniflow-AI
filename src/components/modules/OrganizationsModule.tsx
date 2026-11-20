import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

interface BranchRow {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  phone: string | null;
  address: string | null;
  isPrimary: boolean;
  isActive: boolean;
  createdAt: string;
}

const branchSchema = z.object({
  name: z.string().min(2, 'Branch name is required'),
  code: z.string().min(2, 'Unique code required (e.g. MDU-03)'),
  city: z.string().min(2, 'City is required'),
  state: z.string().min(2, 'State is required'),
  phone: z.string().optional(),
  address: z.string().optional(),
});

const newOrgSchema = z.object({
  name: z.string().min(2, 'Organization name required'),
  industry: z.enum(['grocery', 'clinic', 'hybrid']),
  gstin: z.string().optional(),
  branchName: z.string().min(2, 'Primary branch name required'),
  branchCode: z.string().min(2, 'Branch code required'),
  city: z.string().min(2, 'City required'),
  state: z.string().min(2, 'State is required'),
  planTier: z.enum(['starter', 'growth', 'enterprise']),
});

export const OrganizationsModule: React.FC = () => {
  const { memberships, activeTenantId, setActiveTenantId, refreshSession } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [showBranchForm, setShowBranchForm] = useState(false);
  const [showOrgForm, setShowOrgForm] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['branches', activeTenantId],
    queryFn: () =>
      apiRequest<{ branches: BranchRow[] }>('/api/branches', { tenantId: activeTenantId }),
    enabled: Boolean(activeTenantId),
  });

  const branchForm = useForm<z.infer<typeof branchSchema>>({
    resolver: zodResolver(branchSchema),
    defaultValues: { state: 'Tamil Nadu' },
  });

  const orgForm = useForm<z.infer<typeof newOrgSchema>>({
    resolver: zodResolver(newOrgSchema),
    defaultValues: { industry: 'grocery', state: 'Tamil Nadu', planTier: 'growth', branchCode: 'HQ-01' },
  });

  const onCreateBranch = async (values: z.infer<typeof branchSchema>) => {
    try {
      await apiRequest('/api/branches', {
        method: 'POST',
        tenantId: activeTenantId,
        body: values,
      });
      toast.success(`Branch ${values.code.toUpperCase()} added.`);
      branchForm.reset({ state: 'Tamil Nadu' });
      setShowBranchForm(false);
      await queryClient.invalidateQueries({ queryKey: ['branches', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to add branch.');
    }
  };

  const onCreateOrg = async (values: z.infer<typeof newOrgSchema>) => {
    try {
      const res = await apiRequest<{ organization: { id: string; name: string } }>('/api/organizations', {
        method: 'POST',
        body: values,
      });
      toast.success(`Registered tenant "${res.organization.name}".`);
      orgForm.reset({ industry: 'grocery', state: 'Tamil Nadu', planTier: 'growth', branchCode: 'HQ-01' });
      setShowOrgForm(false);
      await refreshSession();
      setActiveTenantId(res.organization.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to create organization.');
    }
  };

  const filteredBranches = (data?.branches ?? []).filter(
    (b) =>
      b.name.toLowerCase().includes(search.toLowerCase()) ||
      b.code.toLowerCase().includes(search.toLowerCase()) ||
      b.city.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navOrganizations')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Switch between isolated tenant boundaries or provision new branches and organizations.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setShowOrgForm((v) => !v);
              setShowBranchForm(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>New Organization</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowBranchForm((v) => !v);
              setShowOrgForm(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('addBranch')}</span>
          </button>
        </div>
      </div>

      {/* Register new organization panel */}
      {showOrgForm && (
        <form
          onSubmit={orgForm.handleSubmit(onCreateOrg)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div className="md:col-span-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Register New Multi-Tenant Organization
            </h2>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Organization Name
            </label>
            <input
              {...orgForm.register('name')}
              placeholder="e.g. Madurai Wellness Clinic"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Industry
            </label>
            <select
              {...orgForm.register('industry')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="grocery">Grocery / Supermarket</option>
              <option value="clinic">Medical Clinic</option>
              <option value="hybrid">Hybrid</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              GSTIN (Optional)
            </label>
            <input
              {...orgForm.register('gstin')}
              placeholder="33AAACM1234A1Z5"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Primary Branch Name
            </label>
            <input
              {...orgForm.register('branchName')}
              placeholder="KK Nagar Main Center"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Branch Code
            </label>
            <input
              {...orgForm.register('branchCode')}
              placeholder="MDU-01"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              City
            </label>
            <input
              {...orgForm.register('city')}
              placeholder="Madurai"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-3 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowOrgForm(false)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={orgForm.formState.isSubmitting}
              className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
            >
              {orgForm.formState.isSubmitting ? 'Registering...' : 'Register Organization'}
            </button>
          </div>
        </form>
      )}

      {/* Add Branch panel */}
      {showBranchForm && (
        <form
          onSubmit={branchForm.handleSubmit(onCreateBranch)}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div className="md:col-span-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Add Branch to Active Organization
            </h2>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Branch Name
            </label>
            <input
              {...branchForm.register('name')}
              placeholder="e.g. Velachery Express Mart"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Branch Code
            </label>
            <input
              {...branchForm.register('code')}
              placeholder="CHN-03"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              City
            </label>
            <input
              {...branchForm.register('city')}
              placeholder="Chennai"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              State
            </label>
            <input
              {...branchForm.register('state')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Phone
            </label>
            <input
              {...branchForm.register('phone')}
              placeholder="+91 44 2243 8800"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Street Address
            </label>
            <input
              {...branchForm.register('address')}
              placeholder="100 Feet Bypass Road"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-3 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowBranchForm(false)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={branchForm.formState.isSubmitting}
              className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
            >
              {branchForm.formState.isSubmitting ? 'Saving...' : 'Create Branch'}
            </button>
          </div>
        </form>
      )}

      {/* Your Tenant Organizations */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Accessible Tenant Workspaces ({memberships.length})
          </h2>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {memberships.map((m) => {
            const isActive = m.tenantId === activeTenantId;
            return (
              <div
                key={m.tenantId}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {m.organizationName}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="capitalize">{m.industry}</span> · Plan:{' '}
                    <span className="capitalize">{m.planTier}</span> · Role:{' '}
                    <span className="font-mono">{m.role}</span>
                    {m.gstin ? ` · GSTIN ${m.gstin}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTenantId(m.tenantId)}
                  disabled={isActive}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-teal-50 dark:bg-teal-950 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 cursor-default'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isActive ? 'Active Workspace' : 'Switch Tenant'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Branch Directory Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Branches in Active Organization
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Code</th>
                <th className="py-3 px-4">Branch Name</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                    Loading branches...
                  </td>
                </tr>
              ) : filteredBranches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                    No branches match your search criteria.
                  </td>
                </tr>
              ) : (
                filteredBranches.map((branch) => (
                  <tr
                    key={branch.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-6 font-mono text-xs font-semibold text-teal-700 dark:text-teal-400">
                      {branch.code}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{branch.name}</div>
                      {branch.isPrimary && (
                        <div className="text-xs text-slate-500 dark:text-slate-400">Primary headquarters</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {branch.city}, {branch.state}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {branch.phone || '—'}
                    </td>
                    <td className="py-3 px-6 text-right text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {branch.isActive ? 'Active' : 'Inactive'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
