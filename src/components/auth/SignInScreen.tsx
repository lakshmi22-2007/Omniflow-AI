import React, { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, Moon, ShieldCheck, Stethoscope, Store, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { PWAInstallButton } from '../layout/PWAInstallButton';

export const SignInScreen: React.FC = () => {
  const { signInWithGoogle, authError } = useAuth();
  const { theme, toggleTheme, locale, setLocale, t } = useTheme();
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto max-w-7xl px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            OmniFlow AI
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a href="#grocery" className="hover:text-teal-700 dark:hover:text-teal-400 transition-colors whitespace-nowrap shrink-0">
              Grocery Retail
            </a>
            <a href="#clinic" className="hover:text-teal-700 dark:hover:text-teal-400 transition-colors whitespace-nowrap shrink-0">
              Medical Clinics
            </a>
            <a href="#governance" className="hover:text-teal-700 dark:hover:text-teal-400 transition-colors whitespace-nowrap shrink-0">
              AI Governance
            </a>
            <a href="#security" className="hover:text-teal-700 dark:hover:text-teal-400 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            <span>{signingIn ? 'Signing in...' : t('signInGoogle')}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <main id="top" className="flex-1 mx-auto w-full max-w-7xl px-6 py-14 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          {/* Primary Focal Column */}
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-medium text-teal-700 dark:text-teal-400 tracking-wide">
              Phase 1 Multi-Tenant Core · PostgreSQL + RBAC + Human-in-the-Loop AI
            </p>

            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12] max-w-2xl">
              One unified SaaS operating system for supermarkets and medical clinics.
            </h1>

            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              {t('tagline')}. Isolated tenant schemas, GST-ready billing ledgers, clinical queue and
              doctor-approved EMR workflows, and explainable operational recommendations backed by
              PostgreSQL.
            </p>

            {/* Workspace preferences toolbar below fold of header */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 rounded-lg bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 px-5 py-3 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                <span>{signingIn ? 'Connecting to Google...' : t('signInGoogle')}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => setLocale('en')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    locale === 'en'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setLocale('ta')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    locale === 'ta'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  தமிழ்
                </button>
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>

              <PWAInstallButton />
            </div>

            {authError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-800 dark:text-red-200 max-w-xl">
                {authError}
              </div>
            )}

            <div className="pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-6 max-w-xl">
              <div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  22
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Normalized PostgreSQL tables
                </div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  10
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Server-enforced RBAC roles
                </div>
              </div>
              <div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                  100%
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Human-approved AI decisions
                </div>
              </div>
            </div>
          </div>

          {/* Domain Overview Panel */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
            <div id="grocery" className="p-6">
              <div className="flex items-center gap-3">
                <Store className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Grocery &amp; Supermarket Operations
                </h2>
              </div>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Barcode POS, batch &amp; expiry ledgers, GST tax breakdown, revenue vs. gross/net
                profit reporting, loyalty CRM, and Scan &amp; Go storefront readiness.
              </p>
            </div>

            <div id="clinic" className="p-6">
              <div className="flex items-center gap-3">
                <Stethoscope className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Clinic &amp; Medical Center Workflows
                </h2>
              </div>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Doctor schedules, walk-in &amp; booked queue tokens, consent-managed EMR, doctor-signed
                prescriptions, pharmacy dispensing, and laboratory reporting.
              </p>
            </div>

            <div id="governance" className="p-6">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Strict Tenant Isolation &amp; Clinical AI Safety
                </h2>
              </div>
              <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                  <span>Every query enforces verified Firebase UID + tenant membership</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                  <span>Immutable audit trail for role updates, plans, and AI sign-offs</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                  <span>AI never independently diagnoses or prescribes; clinician approval required</span>
                </li>
              </ul>
            </div>

            <div id="security" className="px-6 py-4 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5" />
                GST · DPDP Act · ABDM Adapter Ready
              </span>
              <span className="font-mono">EN / தமிழ்</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
