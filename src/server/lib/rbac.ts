export const PLATFORM_ROLES = [
  'platform_super_admin',
  'business_owner',
  'branch_manager',
  'staff',
  'grocery_customer',
  'doctor',
  'receptionist',
  'pharmacist',
  'lab_staff',
  'clinic_patient',
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface RoleDefinition {
  id: PlatformRole;
  label: string;
  labelTa: string;
  domain: 'platform' | 'grocery' | 'clinic';
  description: string;
  permissions: string[];
}

export const ROLE_DEFINITIONS: Record<PlatformRole, RoleDefinition> = {
  platform_super_admin: {
    id: 'platform_super_admin',
    label: 'Platform Super Admin',
    labelTa: 'தள முதன்மை நிர்வாகி',
    domain: 'platform',
    description: 'Full multi-tenant platform control, billing oversight, and compliance governance.',
    permissions: [
      'tenant:create',
      'tenant:manage',
      'branch:manage',
      'team:manage',
      'billing:manage',
      'audit:read',
      'ai:approve',
      'grocery:all',
      'clinic:admin',
    ],
  },
  business_owner: {
    id: 'business_owner',
    label: 'Business Owner',
    labelTa: 'நிறுவன உரிமையாளர்',
    domain: 'platform',
    description: 'Organization-wide configuration, multi-branch financials, staff RBAC, and subscriptions.',
    permissions: [
      'tenant:manage',
      'branch:manage',
      'team:manage',
      'billing:manage',
      'audit:read',
      'ai:approve',
      'grocery:all',
      'clinic:admin',
    ],
  },
  branch_manager: {
    id: 'branch_manager',
    label: 'Branch Manager',
    labelTa: 'கிளை மேலாளர்',
    domain: 'platform',
    description: 'Branch operations, inventory/schedule supervision, expenses, and staff coordination.',
    permissions: [
      'branch:read',
      'team:invite',
      'audit:read',
      'ai:approve',
      'grocery:pos',
      'grocery:inventory',
      'clinic:queue',
    ],
  },
  staff: {
    id: 'staff',
    label: 'Store & Operations Staff',
    labelTa: 'பணியாளர்',
    domain: 'grocery',
    description: 'POS checkout, barcode scanning, stock receiving, and order fulfillment.',
    permissions: ['branch:read', 'grocery:pos', 'grocery:inventory'],
  },
  grocery_customer: {
    id: 'grocery_customer',
    label: 'Grocery Customer',
    labelTa: 'மளிகை வாடிக்கையாளர்',
    domain: 'grocery',
    description: 'Online storefront browsing, cart, checkout, loyalty rewards, and order tracking.',
    permissions: ['storefront:browse', 'orders:self', 'loyalty:self'],
  },
  doctor: {
    id: 'doctor',
    label: 'Doctor / Clinician',
    labelTa: 'மருத்துவர்',
    domain: 'clinic',
    description: 'Consultations, EMR authoring, clinical note approval, prescriptions, and lab orders.',
    permissions: ['clinic:queue', 'emr:read', 'emr:approve', 'rx:sign', 'lab:order', 'ai:approve'],
  },
  receptionist: {
    id: 'receptionist',
    label: 'Clinic Receptionist',
    labelTa: 'வரவேற்பாளர்',
    domain: 'clinic',
    description: 'Patient registration, appointment booking, walk-in tokens, and front-desk billing.',
    permissions: ['clinic:queue', 'patients:register', 'appointments:manage', 'billing:collect'],
  },
  pharmacist: {
    id: 'pharmacist',
    label: 'Pharmacist',
    labelTa: 'மருந்தாளர்',
    domain: 'clinic',
    description: 'Pharmacy stock batches, doctor-signed prescription dispensing, and expiry checks.',
    permissions: ['pharmacy:inventory', 'rx:dispense'],
  },
  lab_staff: {
    id: 'lab_staff',
    label: 'Laboratory Staff',
    labelTa: 'ஆய்வகப் பணியாளர்',
    domain: 'clinic',
    description: 'Sample collection, test processing, and diagnostic report verification.',
    permissions: ['lab:process', 'lab:report'],
  },
  clinic_patient: {
    id: 'clinic_patient',
    label: 'Clinic Patient',
    labelTa: 'நோயாளி',
    domain: 'clinic',
    description: 'Doctor search, appointments, live queue tracking, consent control, and lab downloads.',
    permissions: ['appointments:self', 'records:self', 'consent:self'],
  },
};

export interface PlanTierConfig {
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

export const PLAN_TIERS: Record<'starter' | 'growth' | 'enterprise', PlanTierConfig> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    audience: 'For single-branch stores & clinics',
    monthlyPriceInr: 1999,
    annualPriceInr: 19990,
    maxBranches: 1,
    maxUsers: 8,
    aiMonthlyQuota: 500,
    features: [
      '1 branch location with GST billing',
      'Up to 8 role-based staff accounts',
      '500 AI assistant & forecast runs / month',
      'Standard audit retention (90 days)',
    ],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    audience: 'For multi-branch regional operators',
    monthlyPriceInr: 4999,
    annualPriceInr: 49990,
    maxBranches: 5,
    maxUsers: 35,
    aiMonthlyQuota: 2500,
    features: [
      'Up to 5 branches with consolidated P&L',
      'Up to 35 staff + unlimited customer/patient portals',
      '2,500 AI Business Twin & Clinical Draft runs / month',
      '365-day immutable audit trail & CSV backups',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    audience: 'For supermarket chains & hospital groups',
    monthlyPriceInr: 14999,
    annualPriceInr: 149990,
    maxBranches: 50,
    maxUsers: 250,
    aiMonthlyQuota: 15000,
    features: [
      'Up to 50 branches across Grocery + Clinic hybrid tenants',
      '250 staff seats with custom RBAC permission scopes',
      '15,000 AI runs + dedicated approval governance workflows',
      '7-year compliance audit retention & ABDM adapter readiness',
    ],
  },
};

export function hasPermission(role: string, permission: string): boolean {
  const def = ROLE_DEFINITIONS[role as PlatformRole];
  if (!def) return false;
  return def.permissions.includes(permission) || role === 'platform_super_admin';
}
