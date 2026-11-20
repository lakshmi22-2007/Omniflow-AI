# OmniFlow AI — Phase 1 Architecture & Operations Guide

## 1. System Overview
OmniFlow AI is a multi-tenant, multi-industry SaaS control plane serving:
- **Grocery Stores & Supermarkets**: POS, batch/expiry inventory, GST billing, supplier procurement, customer loyalty, online storefront, and P&L analytics.
- **Clinics & Medical Centers**: Doctor scheduling, live queue tokens, synthetic-safe EMR, doctor-approved prescriptions, pharmacy dispensing, laboratory orders/reports, and patient portal.

## 2. Architecture Stack
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, TanStack Query, React Hook Form + Zod, Recharts, Vite PWA (`vite-plugin-pwa`), English & Tamil i18n, Light/Dark modes.
- **Backend**: Express.js (`server.ts`), Drizzle ORM (`drizzle-orm/node-postgres`), Firebase Admin Auth token verification, Server-side Gemini AI (`@google/genai`).
- **Database**: Managed Cloud SQL (PostgreSQL 16) with UUID primary keys, composite tenant indexes, and strict `tenant_id` scoping.

## 3. Tenant Isolation & Security Model
1. **Authentication**: Firebase Auth (Google Sign-In) mints short-lived ID tokens verified on every `/api/*` request via `firebase-admin`.
2. **Tenant Isolation**: Every domain request supplies `X-Tenant-Id`. Server middleware verifies an active `tenant_memberships` record linking the authenticated user to that tenant before executing any database query.
3. **RBAC**: Ten roles (`platform_super_admin`, `business_owner`, `branch_manager`, `staff`, `grocery_customer`, `doctor`, `receptionist`, `pharmacist`, `lab_staff`, `clinic_patient`) map to server-enforced permission sets.
4. **Clinical AI Safety**: AI endpoints never independently diagnose or prescribe; all recommendations and clinical documentation drafts enter `approval_status = 'pending'` and require explicit human/doctor approval logged to `audit_logs`.

## 4. API Endpoints (Phase 1)
- `GET /api/health` — Service health & runtime metadata
- `GET /api/auth/me` — Sync authenticated Firebase user + memberships + organizations
- `POST /api/onboarding/demo` — Provision multi-industry starter workspace (Grocery + Clinic synthetic data)
- `GET /api/organizations` & `POST /api/organizations` — List/register multi-tenant organizations
- `GET /api/branches` & `POST /api/branches` — Multi-branch management (tenant-scoped)
- `GET /api/members` & `PATCH /api/members/:id/role` — RBAC role management
- `GET /api/invitations` & `POST /api/invitations` & `DELETE /api/invitations/:id` — Staff invitation lifecycle
- `GET /api/subscription` & `PATCH /api/subscription` — Subscription plan management
- `GET /api/audit-logs` — Immutable tenant audit trail
- `GET /api/dashboard/overview` — Cross-industry KPIs, revenue vs. gross/net profit, clinic queue snapshot
- `GET /api/ai/recommendations` & `POST /api/ai/generate` & `PATCH /api/ai/recommendations/:id/decision` — Server-side Gemini AI with human-in-the-loop approval

## 5. Verification & Deployment
- Local development: `npm run dev` (serves Express API + Vite SPA on port 3000)
- Production build: `npm run build`
- Type check: `npm run lint`
- Container stack: `docker compose up --build`
