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
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    hsnPrefix: text('hsn_prefix'),
    defaultGstRate: numeric('default_gst_rate', { precision: 5, scale: 2 }).notNull().default('5.00'),
    isActive: boolean('is_active').notNull().default(true),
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
    brand: text('brand'),
    description: text('description'),
    hsnCode: text('hsn_code'),
    baseUnit: text('base_unit').notNull().default('pcs'), // 'kg' | 'g' | 'ltr' | 'ml' | 'pcs' | 'pack'
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull().default('5.00'),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull(),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 }).notNull(),
    mrp: numeric('mrp', { precision: 12, scale: 2 }).notNull(),
    reorderLevel: integer('reorder_level').notNull().default(15),
    trackExpiry: boolean('track_expiry').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_products_tenant').on(table.tenantId),
    uniqueIndex('uq_products_tenant_sku').on(table.tenantId, table.sku),
    index('idx_products_barcode').on(table.tenantId, table.barcode),
  ]
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variantName: text('variant_name').notNull(), // e.g., '500g Pouch', '5kg Sack', 'Case of 12'
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    unitName: text('unit_name').notNull().default('pack'),
    conversionFactorToBase: numeric('conversion_factor_to_base', { precision: 12, scale: 4 })
      .notNull()
      .default('1.0000'),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull(),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 }).notNull(),
    mrp: numeric('mrp', { precision: 12, scale: 2 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_product_variants_tenant_product').on(table.tenantId, table.productId),
    uniqueIndex('uq_product_variants_tenant_sku').on(table.tenantId, table.sku),
  ]
);

export const unitConversions = pgTable(
  'unit_conversions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
    fromUnit: text('from_unit').notNull(),
    toUnit: text('to_unit').notNull(),
    multiplier: numeric('multiplier', { precision: 14, scale: 4 }).notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_unit_conversions_tenant').on(table.tenantId),
    index('idx_unit_conversions_product').on(table.productId),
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
    variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    batchNo: text('batch_no').notNull(),
    manufactureDate: date('manufacture_date'),
    expiryDate: date('expiry_date'),
    qtyOnHand: integer('qty_on_hand').notNull().default(0),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull(),
    mrp: numeric('mrp', { precision: 12, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_batches_tenant_branch').on(table.tenantId, table.branchId),
    index('idx_batches_expiry').on(table.tenantId, table.expiryDate),
  ]
);

export const inventoryMovements = pgTable(
  'inventory_movements',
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
    batchId: uuid('batch_id').references(() => inventoryBatches.id, { onDelete: 'set null' }),
    movementType: text('movement_type').notNull(),
    // 'opening' | 'purchase_in' | 'sale_out' | 'adjustment_in' | 'adjustment_out' | 'damage_waste'
    qtyDelta: integer('qty_delta').notNull(),
    unitUsed: text('unit_used').notNull().default('pcs'),
    convertedBaseQty: numeric('converted_base_qty', { precision: 12, scale: 4 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    reason: text('reason'),
    referenceNo: text('reference_no'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_inv_movements_tenant_created').on(table.tenantId, table.createdAt),
    index('idx_inv_movements_product').on(table.tenantId, table.productId),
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
    city: text('city'),
    address: text('address'),
    leadTimeDays: integer('lead_time_days').notNull().default(3),
    paymentTermsDays: integer('payment_terms_days').notNull().default(15),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_suppliers_tenant').on(table.tenantId)]
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    poNumber: text('po_number').notNull(),
    status: text('status').notNull().default('draft'),
    // 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled'
    orderDate: date('order_date').notNull(),
    expectedDeliveryDate: date('expected_delivery_date'),
    paymentDueDate: date('payment_due_date'),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxTotal: numeric('tax_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    grandTotal: numeric('grand_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_purchase_orders_tenant_supplier').on(table.tenantId, table.supplierId),
    index('idx_purchase_orders_tenant_status').on(table.tenantId, table.status),
    uniqueIndex('uq_purchase_orders_tenant_po_no').on(table.tenantId, table.poNumber),
  ]
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    orderedQty: integer('ordered_qty').notNull(),
    receivedQty: integer('received_qty').notNull().default(0),
    unitName: text('unit_name').notNull().default('pcs'),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull(),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
    batchNo: text('batch_no'),
    expiryDate: date('expiry_date'),
  },
  (table) => [index('idx_po_items_po').on(table.purchaseOrderId)]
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

export const marketingExperiments = pgTable(
  'marketing_experiments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    hypothesis: text('hypothesis').notNull(),
    status: text('status').notNull().default('draft'), // 'draft' | 'running' | 'paused' | 'completed'
    channel: text('channel').notNull().default('pos'), // 'pos' | 'online' | 'whatsapp' | 'omni'
    targetSegment: text('target_segment').notNull().default('all'), // 'all' | 'vip' | 'regular' | 'new' | 'at_risk'
    primaryMetric: text('primary_metric').notNull().default('conversion_rate'), // 'conversion_rate' | 'revenue_per_exposure' | 'gross_profit_per_exposure' | 'aov'
    minSampleSize: integer('min_sample_size').notNull().default(200),
    confidenceLevel: numeric('confidence_level', { precision: 5, scale: 2 }).notNull().default('95.00'),
    winnerVariantId: uuid('winner_variant_id'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_mkt_experiments_tenant_status').on(table.tenantId, table.status),
    index('idx_mkt_experiments_tenant_created').on(table.tenantId, table.createdAt),
  ]
);

export const marketingExperimentVariants = pgTable(
  'marketing_experiment_variants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => marketingExperiments.id, { onDelete: 'cascade' }),
    variantKey: text('variant_key').notNull(), // 'A' | 'B' | 'C'
    name: text('name').notNull(),
    isControl: boolean('is_control').notNull().default(false),
    promoCode: text('promo_code'),
    discountType: text('discount_type').notNull().default('percentage'), // 'percentage' | 'flat_inr' | 'bogo' | 'loyalty_multiplier' | 'none'
    discountValue: numeric('discount_value', { precision: 10, scale: 2 }).notNull().default('0.00'),
    minBasketInr: numeric('min_basket_inr', { precision: 10, scale: 2 }).notNull().default('0.00'),
    trafficSplitPct: integer('traffic_split_pct').notNull().default(50),
    impressions: integer('impressions').notNull().default(0),
    redemptions: integer('redemptions').notNull().default(0),
    grossRevenue: numeric('gross_revenue', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountCost: numeric('discount_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cogsTotal: numeric('cogs_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_mkt_variants_experiment').on(table.experimentId),
    index('idx_mkt_variants_tenant_code').on(table.tenantId, table.promoCode),
  ]
);

export const marketingExperimentLogs = pgTable(
  'marketing_experiment_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => marketingExperiments.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => marketingExperimentVariants.id, { onDelete: 'cascade' }),
    eventDate: date('event_date').notNull(),
    impressionsDelta: integer('impressions_delta').notNull().default(0),
    redemptionsDelta: integer('redemptions_delta').notNull().default(0),
    revenueDelta: numeric('revenue_delta', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountCostDelta: numeric('discount_cost_delta', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cogsDelta: numeric('cogs_delta', { precision: 12, scale: 2 }).notNull().default('0.00'),
    source: text('source').notNull().default('campaign_tracker'), // 'campaign_tracker' | 'pos_checkout' | 'seed'
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_mkt_logs_experiment_date').on(table.experimentId, table.eventDate)]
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
    durationMin: integer('duration_min').notNull().default(15),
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

export const doctorAvailabilityBlocks = pgTable(
  'doctor_availability_blocks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    doctorId: uuid('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    blockType: text('block_type').notNull().default('available'), // 'available' | 'break' | 'leave' | 'procedure'
    title: text('title').notNull(),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    slotDurationMin: integer('slot_duration_min').notNull().default(15),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_doc_avail_blocks_tenant_doctor').on(table.tenantId, table.doctorId, table.startTime),
    index('idx_doc_avail_blocks_tenant_time').on(table.tenantId, table.startTime, table.endTime),
  ]
);

export const clinicCheckinKiosks = pgTable(
  'clinic_checkin_kiosks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    kioskCode: text('kiosk_code').notNull(),
    entranceLabel: text('entrance_label').notNull().default('Main Reception Entrance'),
    isActive: boolean('is_active').notNull().default(true),
    requirePhoneLast4: boolean('require_phone_last4').notNull().default(true),
    autoAddToQueue: boolean('auto_add_to_queue').notNull().default(true),
    welcomeMessage: text('welcome_message')
      .notNull()
      .default('Scan to verify your appointment and alert the reception desk.'),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_clinic_checkin_kiosks_code').on(table.kioskCode),
    index('idx_clinic_checkin_kiosks_tenant').on(table.tenantId, table.branchId),
  ]
);

export const patientSelfCheckins = pgTable(
  'patient_self_checkins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'cascade' }),
    kioskId: uuid('kiosk_id')
      .notNull()
      .references(() => clinicCheckinKiosks.id, { onDelete: 'cascade' }),
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => appointments.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    verificationMethod: text('verification_method').notNull().default('phone_lookup'),
    arrivalNote: text('arrival_note'),
    receptionStatus: text('reception_status').notNull().default('pending_ack'), // 'pending_ack' | 'acknowledged' | 'called_in'
    acknowledgedByUserId: uuid('acknowledged_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    checkedInAt: timestamp('checked_in_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_self_checkins_tenant_time').on(table.tenantId, table.checkedInAt),
    index('idx_self_checkins_appointment').on(table.appointmentId),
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

export const diagnosticTests = pgTable(
  'diagnostic_tests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    testCode: text('test_code').notNull(),
    testName: text('test_name').notNull(),
    category: text('category').notNull().default('biochemistry'), // 'hematology' | 'biochemistry' | 'endocrinology' | 'microbiology' | 'immunology' | 'radiology'
    sampleType: text('sample_type').notNull().default('serum'), // 'whole_blood' | 'serum' | 'plasma' | 'urine' | 'swab' | 'imaging'
    turnaroundHours: integer('turnaround_hours').notNull().default(6),
    priceInr: numeric('price_inr', { precision: 10, scale: 2 }).notNull().default('450.00'),
    fastingRequired: boolean('fasting_required').notNull().default(false),
    parametersJson: jsonb('parameters_json')
      .$type<
        Array<{
          key: string;
          label: string;
          unit: string;
          minNormal: number | null;
          maxNormal: number | null;
          referenceRangeText: string;
        }>
      >()
      .default([]),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_diagnostic_tests_tenant').on(table.tenantId),
    uniqueIndex('uq_diagnostic_tests_tenant_code').on(table.tenantId, table.testCode),
  ]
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
    diagnosticTestId: uuid('diagnostic_test_id').references(() => diagnosticTests.id, {
      onDelete: 'set null',
    }),
    orderNo: text('order_no'),
    testCode: text('test_code').notNull(),
    testName: text('test_name').notNull(),
    priority: text('priority').notNull().default('routine'), // 'routine' | 'urgent' | 'stat'
    sampleType: text('sample_type').notNull().default('serum'),
    clinicalNotes: text('clinical_notes'),
    sampleCollectedAt: timestamp('sample_collected_at', { withTimezone: true }),
    status: text('status').notNull().default('ordered'), // 'ordered' | 'sample_collected' | 'processing' | 'reported'
    resultSummary: text('result_summary'),
    doctorSignOffStatus: text('doctor_sign_off_status').notNull().default('pending'), // 'pending' | 'approved' | 'revision_requested'
    doctorSignOffNotes: text('doctor_sign_off_notes'),
    signedOffByDoctorId: uuid('signed_off_by_doctor_id').references(() => doctors.id, {
      onDelete: 'set null',
    }),
    signedOffAt: timestamp('signed_off_at', { withTimezone: true }),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_lab_orders_tenant_status').on(table.tenantId, table.status),
    index('idx_lab_orders_tenant_signoff').on(table.tenantId, table.doctorSignOffStatus),
  ]
);

export const labResultUploads = pgTable(
  'lab_result_uploads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    labOrderId: uuid('lab_order_id')
      .notNull()
      .references(() => labTestOrders.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull().default(1),
    valuesJson: jsonb('values_json')
      .$type<
        Array<{
          key: string;
          label: string;
          value: string;
          numericValue: number | null;
          unit: string;
          referenceRangeText: string;
          flag: 'normal' | 'low' | 'high' | 'critical';
        }>
      >()
      .default([]),
    abnormalCount: integer('abnormal_count').notNull().default(0),
    criticalCount: integer('critical_count').notNull().default(0),
    technicianSummary: text('technician_summary'),
    fileName: text('file_name'),
    fileMimeType: text('file_mime_type'),
    fileSizeBytes: integer('file_size_bytes'),
    fileContentBase64: text('file_content_base64'),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    uploadedByName: text('uploaded_by_name'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_lab_result_uploads_order').on(table.labOrderId, table.versionNo)]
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
