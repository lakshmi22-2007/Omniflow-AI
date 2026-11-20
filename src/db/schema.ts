import { relations } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ============================================================================
// 1. SHARED SAAS PLATFORM CORE (MULTI-TENANT ISOLATED)
// ============================================================================

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    industry: text('industry').notNull(), // 'grocery' | 'clinic' | 'hybrid'
    gstin: text('gstin'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    locale: text('locale').notNull().default('en'), // 'en' | 'ta'
    planTier: text('plan_tier').notNull().default('growth'), // 'starter' | 'growth' | 'enterprise'
    status: text('status').notNull().default('active'), // 'active' | 'trial' | 'suspended'
    settingsJson: jsonb('settings_json').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_organizations_industry').on(table.industry),
    index('idx_organizations_status').on(table.status),
  ]
);

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull().default('Tamil Nadu'),
    phone: text('phone'),
    address: text('address'),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    isPrimary: boolean('is_primary').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_branches_tenant').on(table.tenantId),
    uniqueIndex('uq_branches_tenant_code').on(table.tenantId, table.code),
  ]
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull().default('OmniFlow User'),
    avatarUrl: text('avatar_url'),
    phone: text('phone'),
    preferredLocale: text('preferred_locale').notNull().default('en'),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_users_email').on(table.email)]
);

export const tenantMemberships = pgTable(
  'tenant_memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    // Supported roles:
    // 'platform_super_admin' | 'business_owner' | 'branch_manager' | 'staff' |
    // 'grocery_customer' | 'doctor' | 'receptionist' | 'pharmacist' | 'lab_staff' | 'clinic_patient'
    permissionsJson: jsonb('permissions_json').$type<string[]>().default([]),
    status: text('status').notNull().default('active'), // 'active' | 'disabled'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_memberships_tenant').on(table.tenantId),
    index('idx_memberships_user').on(table.userId),
    uniqueIndex('uq_memberships_tenant_user').on(table.tenantId, table.userId),
  ]
);

export const staffInvitations = pgTable(
  'staff_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inviteCode: text('invite_code').notNull().unique(),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'revoked'
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_invitations_tenant').on(table.tenantId),
    index('idx_invitations_email').on(table.email),
  ]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .unique()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planTier: text('plan_tier').notNull().default('growth'), // 'starter' | 'growth' | 'enterprise'
    billingCycle: text('billing_cycle').notNull().default('monthly'), // 'monthly' | 'annual'
    status: text('status').notNull().default('active'), // 'trial' | 'active' | 'past_due' | 'cancelled'
    monthlyPriceInr: integer('monthly_price_inr').notNull().default(4999),
    maxBranches: integer('max_branches').notNull().default(5),
    maxUsers: integer('max_users').notNull().default(25),
    aiMonthlyQuota: integer('ai_monthly_quota').notNull().default(2500),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).defaultNow().notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_subscriptions_plan').on(table.planTier)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_tenant_created').on(table.tenantId, table.createdAt),
    index('idx_audit_logs_action').on(table.action),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull().default('in_app'), // 'in_app' | 'email' | 'sms'
    title: text('title').notNull(),
    body: text('body').notNull(),
    severity: text('severity').notNull().default('info'), // 'info' | 'warning' | 'critical'
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_notifications_tenant_user').on(table.tenantId, table.userId)]
);

export const aiRecommendations = pgTable(
  'ai_recommendations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    domain: text('domain').notNull(), // 'grocery' | 'clinic' | 'platform'
    category: text('category').notNull(), // 'profit_booster' | 'expiry_guard' | 'procurement' | 'queue_optimization' | 'clinical_draft'
    title: text('title').notNull(),
    rationale: text('rationale').notNull(),
    impactEstimate: text('impact_estimate'),
    requiresHumanApproval: boolean('requires_human_approval').notNull().default(true),
    approvalStatus: text('approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_ai_recs_tenant_domain').on(table.tenantId, table.domain),
    index('idx_ai_recs_status').on(table.approvalStatus),
  ]
);

// ============================================================================
// 2. GROCERY DOMAIN CORE TABLES (PHASE 3 & 4 READY)
// ============================================================================

export const productCategories = pgTable(
  'product_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    defaultGstRate: numeric('default_gst_rate', { precision: 5, scale: 2 }).notNull().default('5.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_product_categories_tenant').on(table.tenantId),
    uniqueIndex('uq_product_categories_tenant_slug').on(table.tenantId, table.slug),
  ]
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => productCategories.id, { onDelete: 'set null' }),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    name: text('name').notNull(),
    hsnCode: text('hsn_code'),
    baseUnit: text('base_unit').notNull().default('pcs'), // 'kg' | 'g' | 'ltr' | 'pcs' | 'pack'
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull().default('5.00'),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull(),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 }).notNull(),
    mrp: numeric('mrp', { precision: 12, scale: 2 }).notNull(),
    reorderLevel: integer('reorder_level').notNull().default(15),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_products_tenant').on(table.tenantId),
    uniqueIndex('uq_products_tenant_sku').on(table.tenantId, table.sku),
    index('idx_products_barcode').on(table.tenantId, table.barcode),
  ]
);

export const inventoryBatches = pgTable(
  'inventory_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    batchNo: text('batch_no').notNull(),
    expiryDate: date('expiry_date'),
    qtyOnHand: integer('qty_on_hand').notNull().default(0),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull(),
    mrp: numeric('mrp', { precision: 12, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_batches_tenant_branch').on(table.tenantId, table.branchId),
    index('idx_batches_expiry').on(table.tenantId, table.expiryDate),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    gstin: text('gstin'),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(15),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_suppliers_tenant').on(table.tenantId)]
);

export const groceryCustomers = pgTable(
  'grocery_customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    loyaltyPoints: integer('loyalty_points').notNull().default(0),
    segment: text('segment').notNull().default('regular'), // 'vip' | 'regular' | 'new' | 'at_risk'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_grocery_customers_tenant').on(table.tenantId),
    uniqueIndex('uq_grocery_customers_tenant_phone').on(table.tenantId, table.phone),
  ]
);

export const salesOrders = pgTable(
  'sales_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => groceryCustomers.id, { onDelete: 'set null' }),
    orderNo: text('order_no').notNull(),
    channel: text('channel').notNull().default('pos'), // 'pos' | 'online' | 'scan_and_go'
    status: text('status').notNull().default('completed'), // 'pending' | 'completed' | 'refunded'
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
    taxTotal: numeric('tax_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountTotal: numeric('discount_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    grandTotal: numeric('grand_total', { precision: 12, scale: 2 }).notNull(),
    cogsTotal: numeric('cogs_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    paymentMethod: text('payment_method').notNull().default('upi'), // 'cash' | 'upi' | 'card' | 'mixed'
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_sales_orders_tenant_created').on(table.tenantId, table.createdAt),
    uniqueIndex('uq_sales_orders_tenant_order_no').on(table.tenantId, table.orderNo),
  ]
);

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    category: text('category').notNull(), // 'rent' | 'utilities' | 'payroll' | 'logistics' | 'supplies'
    description: text('description').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    expenseDate: date('expense_date').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_expenses_tenant_date').on(table.tenantId, table.expenseDate)]
);

// ============================================================================
// 3. CLINIC DOMAIN CORE TABLES (PHASE 5 & 6 READY, SYNTHETIC-SAFE & CONSENT-AWARE)
// ============================================================================

export const doctors = pgTable(
  'doctors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    fullName: text('full_name').notNull(),
    specialization: text('specialization').notNull(),
    registrationNo: text('registration_no').notNull(),
    consultationFee: numeric('consultation_fee', { precision: 10, scale: 2 }).notNull().default('500.00'),
    avgConsultMin: integer('avg_consult_min').notNull().default(15),
    isAvailable: boolean('is_available').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_doctors_tenant_branch').on(table.tenantId, table.branchId)]
);

export const patients = pgTable(
  'patients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    uhid: text('uhid').notNull(),
    fullName: text('full_name').notNull(),
    dob: date('dob'),
    gender: text('gender').notNull().default('other'),
    phone: text('phone').notNull(),
    bloodGroup: text('blood_group'),
    allergies: text('allergies'),
    consentJson: jsonb('consent_json')
      .$type<{ shareWithPharmacy: boolean; shareWithLab: boolean; aiDocumentationOptIn: boolean }>()
      .default({ shareWithPharmacy: true, shareWithLab: true, aiDocumentationOptIn: false }),
    isSynthetic: boolean('is_synthetic').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_patients_tenant').on(table.tenantId),
    uniqueIndex('uq_patients_tenant_uhid').on(table.tenantId, table.uhid),
  ]
);

export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    tokenNo: integer('token_no').notNull(),
    appointmentType: text('appointment_type').notNull().default('booked'), // 'booked' | 'walk_in'
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('scheduled'), // 'scheduled' | 'checked_in' | 'in_consultation' | 'completed' | 'cancelled'
    estimatedWaitMin: integer('estimated_wait_min').notNull().default(10),
    chiefComplaint: text('chief_complaint'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_appointments_tenant_scheduled').on(table.tenantId, table.scheduledAt),
    index('idx_appointments_doctor_status').on(table.doctorId, table.status),
  ]
);

export const consultations = pgTable(
  'consultations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    appointmentId: uuid('appointment_id').references(() => appointments.id, { onDelete: 'set null' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    vitalsJson: jsonb('vitals_json').$type<Record<string, string | number>>().default({}),
    subjectiveNote: text('subjective_note'),
    objectiveNote: text('objective_note'),
    assessmentNote: text('assessment_note'),
    planNote: text('plan_note'),
    aiDraftNote: text('ai_draft_note'),
    doctorApprovedAt: timestamp('doctor_approved_at', { withTimezone: true }),
    doctorApprovedByUserId: uuid('doctor_approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_consultations_tenant_patient').on(table.tenantId, table.patientId)]
);

export const prescriptions = pgTable(
  'prescriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    consultationId: uuid('consultation_id')
      .notNull()
      .references(() => consultations.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    itemsJson: jsonb('items_json')
      .$type<Array<{ medicine: string; dosage: string; frequency: string; durationDays: number }>>()
      .default([]),
    instructions: text('instructions'),
    doctorSignedAt: timestamp('doctor_signed_at', { withTimezone: true }),
    dispenseStatus: text('dispense_status').notNull().default('pending'), // 'pending' | 'dispensed' | 'partial'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_prescriptions_tenant_patient').on(table.tenantId, table.patientId)]
);

export const labTestOrders = pgTable(
  'lab_test_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    consultationId: uuid('consultation_id').references(() => consultations.id, { onDelete: 'set null' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    testCode: text('test_code').notNull(),
    testName: text('test_name').notNull(),
    status: text('status').notNull().default('ordered'), // 'ordered' | 'sample_collected' | 'processing' | 'reported'
    resultSummary: text('result_summary'),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_lab_orders_tenant_status').on(table.tenantId, table.status)]
);

// ============================================================================
// DRIZZLE RELATIONS
// ============================================================================

export const organizationsRelations = relations(organizations, ({ many, one }) => ({
  branches: many(branches),
  memberships: many(tenantMemberships),
  subscription: one(subscriptions, {
    fields: [organizations.id],
    references: [subscriptions.tenantId],
  }),
  auditLogs: many(auditLogs),
  aiRecommendations: many(aiRecommendations),
}));

export const branchesRelations = relations(branches, ({ one }) => ({
  organization: one(organizations, {
    fields: [branches.tenantId],
    references: [organizations.id],
  }),
}));

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(tenantMemberships),
}));

export const tenantMembershipsRelations = relations(tenantMemberships, ({ one }) => ({
  organization: one(organizations, {
    fields: [tenantMemberships.tenantId],
    references: [organizations.id],
  }),
  branch: one(branches, {
    fields: [tenantMemberships.branchId],
    references: [branches.id],
  }),
  user: one(users, {
    fields: [tenantMemberships.userId],
    references: [users.id],
  }),
}));
