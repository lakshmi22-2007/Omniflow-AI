import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

interface RecommendationRow {
  id: string;
  domain: string;
  category: string;
  title: string;
  rationale: string;
  impactEstimate: string | null;
  requiresHumanApproval: boolean;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvedAt: string | null;
  payloadJson: {
    suggestedActions?: string[];
    safetyDisclaimer?: string;
    prompt?: string;
  };
  createdAt: string;
}

export const AiGovernanceModule: React.FC = () => {
  const { activeTenantId, activeMembership } = useAuth();
  const { t, locale } = useTheme();
  const queryClient = useQueryClient();

  const isClinic = activeMembership?.industry === 'clinic';
  const [prompt, setPrompt] = useState(
    isClinic
      ? 'Analyze today’s morning OPD queue and propose administrative schedule adjustments to reduce patient wait times.'
      : 'Identify our highest-leverage profit booster and expiry waste prevention action for the next 72 hours.'
  );
  const [generating, setGenerating] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['ai-recommendations', activeTenantId],
    queryFn: () =>
      apiRequest<{ recommendations: RecommendationRow[] }>('/api/ai/recommendations', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
  });

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (prompt.trim().length < 6) {
      toast.error('Please enter a specific operational request.');
      return;
    }
    setGenerating(true);
    try {
      await apiRequest('/api/ai/generate', {
        method: 'POST',
        tenantId: activeTenantId,
        body: { focusPrompt: prompt.trim(), locale },
      });
      toast.success('Explainable AI recommendation generated and queued for human approval.');
      await queryClient.invalidateQueries({ queryKey: ['ai-recommendations', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to generate AI recommendation.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setDecidingId(id);
    try {
      await apiRequest(`/api/ai/recommendations/${id}/decision`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { decision },
      });
      toast.success(`Recommendation marked as ${decision} and logged to audit trail.`);
      await queryClient.invalidateQueries({ queryKey: ['ai-recommendations', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard-overview', activeTenantId] });
      await queryClient.invalidateQueries({ queryKey: ['audit-logs', activeTenantId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save approval decision.');
    } finally {
      setDecidingId(null);
    }
  };

  const quickPrompts = isClinic
    ? [
        'Draft a patient follow-up reminder workflow for lab orders awaiting report release.',
        'Recommend OPD queue rebalancing steps without clinical triage.',
        'Estimate pharmacy fast-moving stock replenishment priorities for next week.',
      ]
    : [
        'Propose a cash-aware supplier purchase order strategy for staples and dairy.',
        'Suggest an evening markdown plan for batches expiring within 7 days.',
        'Design a loyalty marketing experiment for VIP shoppers to lift basket margin.',
      ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t('navAiGovernance')}
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Server-side explainable intelligence with mandatory human approval and audit trail persistence.
        </p>
      </div>

      {/* Clinical & Operational Safety Boundary */}
      <div className="rounded-xl border border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-5 py-4 flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <p className="text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
          {t('clinicalGuardrail')}
        </p>
      </div>

      {/* Prompt Generator */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <form onSubmit={handleGenerate} className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <label className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Request Operational Analysis ({activeMembership?.organizationName})
            </label>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Output language: {locale === 'ta' ? 'Tamil' : 'English'}
            </span>
          </div>

          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder="Describe the operational goal (procurement, expiry reduction, queue optimization, admin draft)..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-3 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {quickPrompts.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => setPrompt(qp)}
                  className="text-xs text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 underline underline-offset-4 cursor-pointer"
                >
                  {qp.slice(0, 48)}...
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={generating}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{generating ? 'Analyzing tenant data...' : t('generateAi')}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Approval Queue */}
      <section className="space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Recommendation Ledger ({data?.recommendations.length ?? 0})
        </h2>

        {isLoading ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
            Loading recommendations...
          </div>
        ) : (data?.recommendations ?? []).length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
            No recommendations generated yet for this organization.
          </div>
        ) : (
          <div className="space-y-4">
            {(data?.recommendations ?? []).map((rec) => (
              <article
                key={rec.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {rec.domain} · {rec.category} ·{' '}
                      {new Date(rec.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <h3 className="mt-1 font-display text-base font-semibold text-slate-900 dark:text-white">
                      {rec.title}
                    </h3>
                  </div>

                  <div className="shrink-0 text-xs font-medium">
                    {rec.approvalStatus === 'approved' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-4 w-4" /> Approved
                      </span>
                    ) : rec.approvalStatus === 'rejected' ? (
                      <span className="inline-flex items-center gap-1.5 text-red-600 dark:text-red-400">
                        <XCircle className="h-4 w-4" /> Rejected
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                        <Clock className="h-4 w-4" /> Awaiting Human Approval
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {rec.rationale}
                </p>

                {rec.impactEstimate && (
                  <div className="text-xs font-mono text-teal-700 dark:text-teal-400">
                    Estimated impact: {rec.impactEstimate}
                  </div>
                )}

                {rec.payloadJson?.suggestedActions && rec.payloadJson.suggestedActions.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                      Proposed Action Steps
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {rec.payloadJson.suggestedActions.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {rec.payloadJson?.safetyDisclaimer ||
                      'Consequential workflow changes require authorized human review.'}
                  </p>

                  {rec.approvalStatus === 'pending' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={decidingId === rec.id}
                        onClick={() => handleDecision(rec.id, 'rejected')}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {t('reject')}
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === rec.id}
                        onClick={() => handleDecision(rec.id, 'approved')}
                        className="rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        {t('approve')}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
