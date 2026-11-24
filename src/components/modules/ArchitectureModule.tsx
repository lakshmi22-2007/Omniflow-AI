import React, { useState } from 'react';
import { CheckCircle2, Database, Layers, Lock, Server } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

const SCHEMA_DOMAINS = [
  {
    name: 'Shared Multi-Tenant SaaS Core',
    tables: [
      'organizations (UUID PK, industry, GSTIN, plan_tier)',
      'branches (tenant_id FK, code, city, timezone)',
      'users (firebase_uid UNIQUE, locale, is_super_admin)',
      'tenant_memberships (tenant_id, branch_id, user_id, role)',
      'staff_invitations (tenant_id, invite_code, expires_at)',
      'subscriptions (tenant_id UNIQUE, limits, billing_cycle)',
      'audit_logs (immutable tenant activity ledger)',
      'notifications (in_app, email, sms channels)',
      'ai_recommendations (explainable rationale + approval gate)',
    ],
  },
  {
    name: 'Grocery & Supermarket Domain',
    tables: [
      'product_categories (parent_id hierarchy, HSN prefix, GST slabs)',
      'products (SKU, barcode, brand, HSN, cost/sell/MRP, track_expiry)',
      'product_variants (pack/case/sack variants + conversion_factor_to_base)',
      'unit_conversions (global & SKU-specific from_unit -> to_unit multipliers)',
      'inventory_batches (branch stock, batch_no, mfg/expiry_date, qty_on_hand)',
      'inventory_movements (immutable stock-in/out/damage adjustment ledger)',
      'suppliers (contact info, GSTIN, lead_time_days, payment_terms_days)',
      'purchase_orders (supplier_id FK, expected_delivery_date, payment_due_date, GST totals)',
      'purchase_order_items (ordered_qty vs received_qty, unit_cost, batch & expiry)',
      'grocery_customers (loyalty_points, segment)',
      'sales_orders (POS / Online / Scan&Go, GST + COGS split)',
      'expenses (category, branch_id, date ledger)',
    ],
  },
  {
    name: 'Clinic & Medical Center Domain',
    tables: [
      'doctors (TNMC registration_no, fee, avg_consult_min)',
      'patients (UHID, consent_json, is_synthetic flag)',
      'appointments (token_no, booked/walk_in, duration_min, wait estimation)',
      'doctor_availability_blocks (OPD shifts, breaks, leave & procedure blocks)',
      'clinic_checkin_kiosks (rotatable entrance QR code, welcome prompt, phone verification)',
      'patient_self_checkins (QR arrival logs, reception acknowledgement & queue sync)',
      'consultations (SOAP notes, vitals, doctor_approved_at)',
      'prescriptions (items_json, doctor_signed_at, dispense_status)',
      'lab_test_orders (test_code, status, verified_by_user_id)',
    ],
  },
];

const API_ENDPOINTS = [
  { method: 'GET', path: '/api/health', desc: 'Service readiness probe' },
  { method: 'GET', path: '/api/auth/me', desc: 'Verify Firebase token, upsert PostgreSQL user, return tenant memberships' },
  { method: 'POST', path: '/api/onboarding/demo', desc: 'Provision Kaveri Fresh Mart + Meenakshi Care synthetic tenants' },
  { method: 'POST', path: '/api/organizations', desc: 'Register new tenant, primary branch, owner role, and subscription' },
  { method: 'GET/POST', path: '/api/branches', desc: 'Tenant-isolated multi-branch directory with plan quota guard' },
  { method: 'GET/PATCH', path: '/api/members/:id/role', desc: 'RBAC role management across 10 platform roles' },
  { method: 'POST/DELETE', path: '/api/invitations', desc: 'Issue or revoke tenant-scoped staff invitation codes' },
  { method: 'GET/POST/PATCH', path: '/api/grocery/categories', desc: 'Hierarchical grocery categories with HSN prefixes and GST slabs' },
  { method: 'GET/POST/PATCH', path: '/api/grocery/products', desc: 'Product catalog with variants, batch stock aggregation & expiry alerts' },
  { method: 'GET/POST', path: '/api/grocery/unit-conversions', desc: 'Tenant-wide and SKU-specific unit conversion rules & presets' },
  { method: 'GET/POST', path: '/api/grocery/pos/lookup & /checkout', desc: 'Camera/scanner barcode lookup across products & variants + atomic FEFO GST POS checkout' },
  { method: 'GET/POST', path: '/api/grocery/expiry/dashboard & /clearance-suggestion', desc: '30-day batch expiry dashboard + Gemini AI clearance discount suggestion & manager price approval' },
  { method: 'GET/POST', path: '/api/grocery/inventory/adjust & /movements', desc: 'Atomic shrinkage, damage, and stock corrections with mandatory audit reasons & cost summary' },
  { method: 'GET/POST/PATCH', path: '/api/grocery/suppliers', desc: 'Vendor directory with contact details, lead times, payment terms & PO metrics' },
  { method: 'GET/POST/PATCH', path: '/api/grocery/purchase-orders', desc: 'Supplier-linked purchase orders with atomic receiving into inventory batches' },
  { method: 'GET/PUT/POST', path: '/api/grocery/loyalty/overview & /settings', desc: 'Reward point accrual rates, tier multipliers, top loyalty leaders & audited point adjustments' },
  { method: 'GET/POST/PATCH', path: '/api/grocery/experiments', desc: 'Marketing Experiment Engine for A/B & A/B/C promo testing, Z-test significance, daily trends & winner promotion' },
  { method: 'GET/POST/PATCH/DELETE', path: '/api/clinic/appointments & /blocks', desc: 'Calendar appointment slot booking, double-booking conflict guard, rescheduling & doctor availability blocks' },
  { method: 'GET/POST/PATCH', path: '/api/clinic/queue, /stream & /analytics', desc: 'Real-time Clinic Queue & Token Management with SSE broadcasts, next-in-line dispatch & daily patient flow/peak-hour analytics' },
  { method: 'GET/POST/PATCH', path: '/api/clinic/self-checkin & /public/*', desc: 'Entrance QR code kiosk management, privacy-masked patient verification, instant queue check-in & live SSE reception alerts' },
  { method: 'GET/POST/PATCH', path: '/api/clinic/lab-orders & /sign-off', desc: 'Diagnostic test catalog, lab result/file uploads, reference-range flagging & physician approval sign-off' },
  { method: 'GET', path: '/api/grocery/reports/inventory & /sales', desc: 'Formatted Product Inventory and Sales/Profitability report data for CSV & PDF export' },
  { method: 'GET/PATCH', path: '/api/subscription', desc: 'Inspect and switch Starter / Growth / Enterprise plan tiers' },
  { method: 'GET', path: '/api/audit-logs', desc: 'Immutable tenant audit trail query' },
  { method: 'POST/PATCH', path: '/api/ai/generate & /decision', desc: 'Server-side Gemini analysis with mandatory human approval gate' },
  { method: 'POST', path: '/api/ai/chat', desc: 'Multi-turn Gemini operational assistant with role personas & live tenant context' },
];

const ROADMAP = [
  { phase: 'Phase 1', title: 'Architecture, PostgreSQL Schema, Firebase Auth & SaaS Control Plane', status: 'Completed' },
  { phase: 'Phase 2', title: 'Grocery Product Catalog, Categories, Variants, Unit Conversion & Stock Ledger', status: 'Live' },
  { phase: 'Phase 3', title: 'Complete Grocery POS, Barcode Scanner, PO Receiving & GST Billing', status: 'Next Up' },
  { phase: 'Phase 4', title: 'Grocery Customer Storefront, Cart, Scan & Go, Loyalty & Delivery', status: 'Schema Ready' },
  { phase: 'Phase 5', title: 'Clinic Doctor Schedules, Walk-in Queue Tokens, Vitals & EMR', status: 'Schema Ready' },
  { phase: 'Phase 6', title: 'Doctor-Signed Prescriptions, Pharmacy Dispensing, Lab & Patient Portal', status: 'Schema Ready' },
  { phase: 'Phase 7', title: 'AI Business Twin, Forecasting, Expiry Guard & Clinical Doc Drafts', status: 'Core Live' },
  { phase: 'Phase 8–10', title: 'Notifications, Automated Security Tests, Monitoring & Production Ops', status: 'Docker & PWA Ready' },
];

export const ArchitectureModule: React.FC = () => {
  const { t } = useTheme();
  const [healthOutput, setHealthOutput] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const runHealthCheck = async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/health');
      const json = await res.json();
      setHealthOutput(JSON.stringify(json, null, 2));
    } catch (err) {
      setHealthOutput(err instanceof Error ? err.message : 'Health check failed');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navArchitecture')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            29-table normalized PostgreSQL schema, tenant-isolated REST API contract, Indian compliance controls, and implementation milestones.
          </p>
        </div>
        <button
          type="button"
          onClick={runHealthCheck}
          disabled={checking}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Server className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
          <span>{checking ? 'Checking...' : 'Run Live /api/health Probe'}</span>
        </button>
      </div>

      {healthOutput && (
        <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-900 text-slate-100 p-4 text-xs font-mono overflow-x-auto">
          {healthOutput}
        </pre>
      )}

      {/* Database ER Structure */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {SCHEMA_DOMAINS.map((group) => (
          <div
            key={group.name}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6"
          >
            <div className="flex items-center gap-2 mb-4">
              <Database className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {group.name}
              </h2>
            </div>
            <ul className="space-y-2 text-xs font-mono text-slate-600 dark:text-slate-300">
              {group.tables.map((tbl) => (
                <li key={tbl} className="leading-relaxed">
                  {tbl}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {/* REST API Reference */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Layers className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Phase 1 REST API Contract
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-6">Method</th>
                <th className="py-3 px-4">Endpoint</th>
                <th className="py-3 px-6">Behavior</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {API_ENDPOINTS.map((ep) => (
                <tr key={ep.path} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-6 font-mono font-semibold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                    {ep.method}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {ep.path}
                  </td>
                  <td className="py-3 px-6 text-slate-600 dark:text-slate-300">{ep.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Implementation Milestones & Security */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-4">
            Incremental Implementation Milestones
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {ROADMAP.map((item) => (
              <div key={item.phase} className="py-3 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white mr-2">
                    {item.phase}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">{item.title}</span>
                </div>
                <span className="font-mono text-teal-700 dark:text-teal-400 shrink-0">
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex items-center gap-2 mb-4">
            <Lock className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Security &amp; Indian Regulatory Readiness
            </h2>
          </div>
          <ul className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            {[
              'Every API route validates Firebase ID token and verifies active tenant_memberships in PostgreSQL.',
              'GSTIN, HSN codes, and tax-vs-COGS separation built directly into the grocery schema.',
              'Patient consent flags (shareWithPharmacy, shareWithLab, aiDocumentationOptIn) stored per patient.',
              'Synthetic test patient records flagged explicitly via is_synthetic = true.',
              'Clinical consultations and prescriptions carry mandatory doctor_approved_at and doctor_signed_at columns.',
              'Sliding-window API rate limiting and Zod payload validation active across all endpoints.',
            ].map((point) => (
              <li key={point} className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
};
