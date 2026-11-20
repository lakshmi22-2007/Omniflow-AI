import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Mail, Shield, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

interface MemberRow {
  id: string;
  role: string;
  status: string;
  branchId: string | null;
  createdAt: string;
  userId: string;
  email: string;
  fullName: string;
}

interface InvitationRow {
  id: string;
  email: string;
  role: string;
  inviteCode: string;
  status: string;
  expiresAt: string;
  createdAt: string;
}

const inviteSchema = z.object({
  email: z.string().email('Enter a valid work email address'),
  role: z.string().min(2),
});

export const TeamAccessModule: React.FC = () => {
  const { activeTenantId, roleDefinitions } = useAuth();
  const { t, locale } = useTheme();
  const queryClient = useQueryClient();
  const [domainFilter, setDomainFilter] = useState<'all' | 'platform' | 'grocery' | 'clinic'>('all');

  const { data, isLoading } = useQuery({
    queryKey: ['members', activeTenantId],
    queryFn: () =>
      apiRequest<{ members: MemberRow[]; invitations: InvitationRow[] }>('/api/members', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const inviteForm = useForm<z.infer<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { role: 'branch_manager' },
  });

  const handleInvite = async (values: z.infer<typeof inviteSchema>) => {
    try {
      await apiRequest('/api/invitations', {
        method: 'POST',
        tenantId: activeTenantId,
        body: values,
      });
      toast.success(`Invitation issued for ${values.email}`);
      inviteForm.reset({ email: '', role: 'branch_manager' });
      await queryClient.invalidateQueries({ queryKey: ['members', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to send invitation.');
    }
  };

  const handleRoleChange = async (memberId: string, role: string) => {
    try {
      await apiRequest(`/api/members/${memberId}/role`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { role },
      });
      toast.success(`Updated role to ${role}`);
      await queryClient.invalidateQueries({ queryKey: ['members', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Role update failed.');
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    try {
      await apiRequest(`/api/invitations/${inviteId}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      });
      toast.success('Invitation revoked.');
      await queryClient.invalidateQueries({ queryKey: ['members', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to revoke invitation.');
    }
  };

  const rolesList = Object.values(roleDefinitions).filter(
    (r) => domainFilter === 'all' || r.domain === domainFilter
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t('navTeam')}
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Server-enforced RBAC across 10 multi-industry roles with tenant-scoped staff invitations.
        </p>
      </div>

      {/* Invite Staff Form */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-center gap-2 mb-4">
          <UserPlus className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            {t('inviteStaff')}
          </h2>
        </div>

        <form onSubmit={inviteForm.handleSubmit(handleInvite)} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Staff Email
            </label>
            <input
              {...inviteForm.register('email')}
              type="email"
              placeholder="doctor.anitha@clinic.example"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            {inviteForm.formState.errors.email && (
              <p className="mt-1 text-xs text-red-600">{inviteForm.formState.errors.email.message}</p>
            )}
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Assigned Role
            </label>
            <select
              {...inviteForm.register('role')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {Object.values(roleDefinitions).map((role) => (
                <option key={role.id} value={role.id}>
                  {locale === 'ta' ? role.labelTa : role.label} ({role.domain})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={inviteForm.formState.isSubmitting}
              className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {inviteForm.formState.isSubmitting ? 'Issuing Invite...' : 'Send Invitation'}
            </button>
          </div>
        </form>
      </section>

      {/* Active Members & Invitations */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Active Members ({data?.members.length ?? 0})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">User</th>
                  <th className="py-3 px-4">Role Assignment</th>
                  <th className="py-3 px-6 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {isLoading ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-xs text-slate-500">
                      Loading members...
                    </td>
                  </tr>
                ) : (
                  (data?.members ?? []).map((member) => (
                    <tr key={member.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-6">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {member.fullName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{member.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={member.role}
                          onChange={(e) => handleRoleChange(member.id, e.target.value)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200"
                        >
                          {Object.values(roleDefinitions).map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-6 text-right text-xs font-medium text-emerald-700 dark:text-emerald-400 capitalize">
                        {member.status}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <Mail className="h-4 w-4 text-slate-500" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Staff Invitations ({data?.invitations.length ?? 0})
            </h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {(data?.invitations ?? []).length === 0 ? (
              <p className="px-6 py-8 text-xs text-slate-500 dark:text-slate-400">
                No staff invitations issued for this organization yet.
              </p>
            ) : (
              (data?.invitations ?? []).map((inv) => (
                <div key={inv.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {inv.email}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {inv.role} · {inv.inviteCode} ·{' '}
                      <span
                        className={
                          inv.status === 'pending'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-400'
                        }
                      >
                        {inv.status}
                      </span>
                    </div>
                  </div>
                  {inv.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeInvite(inv.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                      title="Revoke invitation"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Role Permission Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Platform RBAC Permission Matrix
            </h2>
          </div>

          <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            {(['all', 'platform', 'grocery', 'clinic'] as const).map((domain) => (
              <button
                key={domain}
                type="button"
                onClick={() => setDomainFilter(domain)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                  domainFilter === domain
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {domain}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Role</th>
                <th className="py-3 px-4">Domain</th>
                <th className="py-3 px-4">Scope Summary</th>
                <th className="py-3 px-6">Permission Grants</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {rolesList.map((role) => (
                <tr key={role.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3.5 px-6 whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {locale === 'ta' ? role.labelTa : role.label}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{role.id}</div>
                  </td>
                  <td className="py-3.5 px-4 capitalize text-slate-600 dark:text-slate-300">
                    {role.domain}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 max-w-xs">
                    {role.description}
                  </td>
                  <td className="py-3.5 px-6 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {role.permissions.join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
