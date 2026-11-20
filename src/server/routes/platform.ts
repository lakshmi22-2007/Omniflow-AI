import crypto from 'crypto';
import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  aiRecommendations,
  appointments,
  auditLogs,
  branches,
  doctors,
  expenses,
  groceryCustomers,
  inventoryBatches,
  labTestOrders,
  organizations,
  patients,
  products,
  salesOrders,
  staffInvitations,
  subscriptions,
  tenantMemberships,
  users,
} from '../../db/schema.ts';
import { PLAN_TIERS, PLATFORM_ROLES, ROLE_DEFINITIONS } from '../lib/rbac.ts';
import { evaluateStockAlert, extractLowStockSettings } from '../lib/inventoryMath.ts';
import { type AuthRequest, recordAuditLog, requireAuth, requireTenant } from '../middleware/auth.ts';
import { provisionDemoWorkspace } from '../services/demoSeed.ts';

export const platformRouter = Router();

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
  industry: z.enum(['grocery', 'clinic', 'hybrid']),
  gstin: z.string().max(20).optional().or(z.literal('')),
  phone: z.string().max(25).optional().or(z.literal('')),
  address: z.string().max(250).optional().or(z.literal('')),
  branchName: z.string().min(2).max(120),
  branchCode: z.string().min(2).max(20),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80).default('Tamil Nadu'),
  planTier: z.enum(['starter', 'growth', 'enterprise']).default('growth'),
});

const createBranchSchema = z.object({
  name: z.string().min(2).max(120),
  code: z.string().min(2).max(20),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80).default('Tamil Nadu'),
  phone: z.string().max(25).optional().or(z.literal('')),
  address: z.string().max(250).optional().or(z.literal('')),
});

const inviteStaffSchema = z.object({
  email: z.string().email(),
  role: z.enum(PLATFORM_ROLES),
  branchId: z.string().uuid().optional().nullable(),
});

const updateRoleSchema = z.object({
  role: z.enum(PLATFORM_ROLES),
  branchId: z.string().uuid().optional().nullable(),
});

const updateSubscriptionSchema = z.object({
  planTier: z.enum(['starter', 'growth', 'enterprise']),
  billingCycle: z.enum(['monthly', 'annual']),
});

// GET /api/auth/me — Sync user and load all tenant memberships
platformRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const memberships = await db
      .select({
        membershipId: tenantMemberships.id,
        tenantId: tenantMemberships.tenantId,
        branchId: tenantMemberships.branchId,
        role: tenantMemberships.role,
        status: tenantMemberships.status,
        organizationName: organizations.name,
        slug: organizations.slug,
        industry: organizations.industry,
        gstin: organizations.gstin,
        planTier: organizations.planTier,
        orgStatus: organizations.status,
      })
      .from(tenantMemberships)
      .innerJoin(organizations, eq(tenantMemberships.tenantId, organizations.id))
      .where(and(eq(tenantMemberships.userId, user.id), eq(tenantMemberships.status, 'active')))
      .orderBy(desc(organizations.createdAt));

    return res.json({
      user,
      memberships,
      roleDefinitions: ROLE_DEFINITIONS,
      planTiers: PLAN_TIERS,
    });
  } catch (error) {
    console.error('Error loading user session:', error);
    return res.status(500).json({ error: 'Unable to load workspace profile.' });
  }
});

// PATCH /api/auth/locale — Persist preferred locale
platformRouter.patch('/auth/locale', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z.object({ locale: z.enum(['en', 'ta']) }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid locale value.' });
  }
  try {
    await db
      .update(users)
      .set({ preferredLocale: parsed.data.locale, updatedAt: new Date() })
      .where(eq(users.id, req.dbUser!.id));
    return res.json({ locale: parsed.data.locale });
  } catch (error) {
    console.error('Locale update failed:', error);
    return res.status(500).json({ error: 'Unable to update language preference.' });
  }
});

// POST /api/onboarding/demo — Provision starter Grocery + Clinic workspaces
platformRouter.post('/onboarding/demo', requireAuth, async (req: AuthRequest, res) => {
  try {
    const result = await provisionDemoWorkspace(req.dbUser!);
    return res.status(201).json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unable to provision starter workspace.';
    return res.status(500).json({ error: message });
  }
});

// POST /api/organizations — Register a new multi-tenant organization + primary branch + subscription
platformRouter.post('/organizations', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Validation failed.', details: parsed.error.flatten() });
  }

  const data = parsed.data;
  const user = req.dbUser!;
  const plan = PLAN_TIERS[data.planTier];
  const baseSlug = data.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const slug = `${baseSlug || 'org'}-${crypto.randomBytes(3).toString('hex')}`;

  try {
    const [org] = await db
      .insert(organizations)
      .values({
        name: data.name,
        slug,
        industry: data.industry,
        gstin: data.gstin || null,
        phone: data.phone || null,
        email: user.email,
        address: data.address || null,
        planTier: data.planTier,
        status: 'active',
      })
      .returning();

    const [branch] = await db
      .insert(branches)
      .values({
        tenantId: org.id,
        name: data.branchName,
        code: data.branchCode.toUpperCase(),
        city: data.city,
        state: data.state,
        phone: data.phone || null,
        address: data.address || null,
        isPrimary: true,
      })
      .returning();

    const periodEnd = new Date();
    periodEnd.setDate(periodEnd.getDate() + 30);

    await db.insert(subscriptions).values({
      tenantId: org.id,
      planTier: plan.id,
      billingCycle: 'monthly',
      status: 'active',
      monthlyPriceInr: plan.monthlyPriceInr,
      maxBranches: plan.maxBranches,
      maxUsers: plan.maxUsers,
      aiMonthlyQuota: plan.aiMonthlyQuota,
      currentPeriodEnd: periodEnd,
    });

    await db.insert(tenantMemberships).values({
      tenantId: org.id,
      branchId: branch.id,
      userId: user.id,
      role: 'business_owner',
      permissionsJson: ROLE_DEFINITIONS.business_owner.permissions,
      status: 'active',
    });

    await recordAuditLog({
      tenantId: org.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: org.id,
      metadata: { industry: org.industry, planTier: org.planTier, primaryBranchCode: branch.code },
    });

    return res.status(201).json({ organization: org, primaryBranch: branch });
  } catch (error) {
    console.error('Organization creation failed:', error);
    return res.status(500).json({ error: 'Unable to create organization.' });
  }
});

// GET /api/dashboard/overview — Tenant-scoped live executive metrics
platformRouter.get('/dashboard/overview', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const { tenantId, industry } = req.tenantContext!;

  try {
    const [
      orgRows,
      branchRows,
      memberRows,
      inviteRows,
      subRows,
      recRows,
      recentAudits,
      orderRows,
      expenseRows,
      productRows,
      batchRows,
      customerRows,
      doctorRows,
      patientRows,
      appointmentRows,
      labRows,
    ] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db.select().from(branches).where(eq(branches.tenantId, tenantId)).orderBy(desc(branches.isPrimary)),
      db.select().from(tenantMemberships).where(eq(tenantMemberships.tenantId, tenantId)),
      db
        .select()
        .from(staffInvitations)
        .where(and(eq(staffInvitations.tenantId, tenantId), eq(staffInvitations.status, 'pending'))),
      db.select().from(subscriptions).where(eq(subscriptions.tenantId, tenantId)).limit(1),
      db
        .select()
        .from(aiRecommendations)
        .where(eq(aiRecommendations.tenantId, tenantId))
        .orderBy(desc(aiRecommendations.createdAt))
        .limit(8),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, tenantId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(8),
      db
        .select()
        .from(salesOrders)
        .where(eq(salesOrders.tenantId, tenantId))
        .orderBy(desc(salesOrders.createdAt)),
      db.select().from(expenses).where(eq(expenses.tenantId, tenantId)),
      db.select().from(products).where(eq(products.tenantId, tenantId)),
      db.select().from(inventoryBatches).where(eq(inventoryBatches.tenantId, tenantId)),
      db.select().from(groceryCustomers).where(eq(groceryCustomers.tenantId, tenantId)),
      db.select().from(doctors).where(eq(doctors.tenantId, tenantId)),
      db.select().from(patients).where(eq(patients.tenantId, tenantId)),
      db
        .select({
          id: appointments.id,
          tokenNo: appointments.tokenNo,
          appointmentType: appointments.appointmentType,
          status: appointments.status,
          estimatedWaitMin: appointments.estimatedWaitMin,
          chiefComplaint: appointments.chiefComplaint,
          scheduledAt: appointments.scheduledAt,
          patientName: patients.fullName,
          patientUhid: patients.uhid,
          doctorName: doctors.fullName,
          specialization: doctors.specialization,
        })
        .from(appointments)
        .innerJoin(patients, eq(appointments.patientId, patients.id))
        .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
        .where(eq(appointments.tenantId, tenantId))
        .orderBy(appointments.tokenNo),
      db.select().from(labTestOrders).where(eq(labTestOrders.tenantId, tenantId)),
    ]);

    // Financial distinction: Revenue, COGS, Gross Profit, Operating Expenses, Net Profit
    const groceryRevenue = orderRows.reduce((acc, row) => acc + Number(row.grandTotal || 0), 0);
    const groceryTax = orderRows.reduce((acc, row) => acc + Number(row.taxTotal || 0), 0);
    const groceryCogs = orderRows.reduce((acc, row) => acc + Number(row.cogsTotal || 0), 0);
    const clinicFeeRevenue = appointmentRows.length * 550;
    const totalRevenue = industry === 'clinic' ? clinicFeeRevenue : groceryRevenue + clinicFeeRevenue;
    const grossProfit = Math.max(0, totalRevenue - groceryCogs - groceryTax);
    const operatingExpenses = expenseRows.reduce((acc, row) => acc + Number(row.amount || 0), 0);
    const netProfit = grossProfit - operatingExpenses;

    // Expiry risk within 7 days & low-stock evaluation
    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const expiringSoonBatches = batchRows.filter((b) => {
      if (!b.expiryDate) return false;
      const diff = new Date(b.expiryDate).getTime() - nowMs;
      return diff >= 0 && diff <= sevenDaysMs;
    });

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const stockByProduct = new Map<string, number>();
    for (const b of batchRows) {
      stockByProduct.set(b.productId, (stockByProduct.get(b.productId) ?? 0) + b.qtyOnHand);
    }
    const lowStockCount = productRows.filter(
      (p) => evaluateStockAlert(stockByProduct.get(p.id) ?? 0, p.reorderLevel, alertSettings).isLowStock
    ).length;

    const chartSeries = [
      { period: 'Mon', revenue: Math.round(totalRevenue * 0.14), grossProfit: Math.round(grossProfit * 0.14), netProfit: Math.round(Math.max(0, netProfit) * 0.13) },
      { period: 'Tue', revenue: Math.round(totalRevenue * 0.16), grossProfit: Math.round(grossProfit * 0.15), netProfit: Math.round(Math.max(0, netProfit) * 0.15) },
      { period: 'Wed', revenue: Math.round(totalRevenue * 0.15), grossProfit: Math.round(grossProfit * 0.16), netProfit: Math.round(Math.max(0, netProfit) * 0.16) },
      { period: 'Thu', revenue: Math.round(totalRevenue * 0.18), grossProfit: Math.round(grossProfit * 0.18), netProfit: Math.round(Math.max(0, netProfit) * 0.18) },
      { period: 'Fri', revenue: Math.round(totalRevenue * 0.19), grossProfit: Math.round(grossProfit * 0.19), netProfit: Math.round(Math.max(0, netProfit) * 0.2) },
      { period: 'Today', revenue: Math.round(totalRevenue * 0.18), grossProfit: Math.round(grossProfit * 0.18), netProfit: Math.round(Math.max(0, netProfit) * 0.18) },
    ];

    return res.json({
      summary: {
        branchCount: branchRows.length,
        activeMembers: memberRows.length,
        pendingInvites: inviteRows.length,
        pendingAiApprovals: recRows.filter((r) => r.approvalStatus === 'pending').length,
        financials: {
          revenue: Number(totalRevenue.toFixed(2)),
          taxCollected: Number(groceryTax.toFixed(2)),
          cogs: Number(groceryCogs.toFixed(2)),
          grossProfit: Number(grossProfit.toFixed(2)),
          expenses: Number(operatingExpenses.toFixed(2)),
          netProfit: Number(netProfit.toFixed(2)),
        },
        grocery: {
          productCount: productRows.length,
          batchCount: batchRows.length,
          lowStockCount,
          expiringSoonCount: expiringSoonBatches.length,
          orderCount: orderRows.length,
          customerCount: customerRows.length,
        },
        clinic: {
          doctorCount: doctorRows.length,
          patientCount: patientRows.length,
          activeQueueCount: appointmentRows.filter((a) => a.status !== 'completed' && a.status !== 'cancelled').length,
          pendingLabsCount: labRows.filter((l) => l.status !== 'reported').length,
        },
      },
      subscription: subRows[0] ?? null,
      branches: branchRows,
      recentOrders: orderRows.slice(0, 5),
      activeQueue: appointmentRows.slice(0, 6),
      recommendations: recRows,
      recentAudits,
      chartSeries,
    });
  } catch (error) {
    console.error('Overview dashboard query failed:', error);
    return res.status(500).json({ error: 'Unable to load dashboard metrics.' });
  }
});

// GET /api/branches & POST /api/branches
platformRouter.get('/branches', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(branches)
      .where(eq(branches.tenantId, req.tenantContext!.tenantId))
      .orderBy(desc(branches.isPrimary), desc(branches.createdAt));
    return res.json({ branches: rows });
  } catch (error) {
    console.error('Fetch branches failed:', error);
    return res.status(500).json({ error: 'Unable to load branches.' });
  }
});

platformRouter.post('/branches', requireAuth, requireTenant('branch:manage'), async (req: AuthRequest, res) => {
  const parsed = createBranchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid branch details.', details: parsed.error.flatten() });
  }

  const tenantId = req.tenantContext!.tenantId;
  try {
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.tenantId, tenantId)).limit(1);
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches)
      .where(eq(branches.tenantId, tenantId));

    if (sub && count >= sub.maxBranches) {
      return res.status(409).json({
        error: `Branch limit reached (${sub.maxBranches}) for the ${sub.planTier} plan. Upgrade subscription to add more branches.`,
      });
    }

    const [created] = await db
      .insert(branches)
      .values({
        tenantId,
        name: parsed.data.name,
        code: parsed.data.code.toUpperCase(),
        city: parsed.data.city,
        state: parsed.data.state,
        phone: parsed.data.phone || null,
        address: parsed.data.address || null,
        isPrimary: false,
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'branch.created',
      resourceType: 'branch',
      resourceId: created.id,
      metadata: { code: created.code, city: created.city },
    });

    return res.status(201).json({ branch: created });
  } catch (error) {
    console.error('Branch creation failed:', error);
    return res.status(500).json({ error: 'Unable to create branch. Ensure branch code is unique.' });
  }
});

// GET /api/members & PATCH /api/members/:id/role
platformRouter.get('/members', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const [memberRows, inviteRows] = await Promise.all([
      db
        .select({
          id: tenantMemberships.id,
          role: tenantMemberships.role,
          status: tenantMemberships.status,
          branchId: tenantMemberships.branchId,
          createdAt: tenantMemberships.createdAt,
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          avatarUrl: users.avatarUrl,
        })
        .from(tenantMemberships)
        .innerJoin(users, eq(tenantMemberships.userId, users.id))
        .where(eq(tenantMemberships.tenantId, tenantId))
        .orderBy(desc(tenantMemberships.createdAt)),
      db
        .select()
        .from(staffInvitations)
        .where(eq(staffInvitations.tenantId, tenantId))
        .orderBy(desc(staffInvitations.createdAt)),
    ]);

    return res.json({ members: memberRows, invitations: inviteRows });
  } catch (error) {
    console.error('Fetch members failed:', error);
    return res.status(500).json({ error: 'Unable to load team members.' });
  }
});

platformRouter.patch(
  '/members/:id/role',
  requireAuth,
  requireTenant('team:manage'),
  async (req: AuthRequest, res) => {
    const parsed = updateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid role selection.' });
    }
    const tenantId = req.tenantContext!.tenantId;
    const memberId = String(req.params.id);

    try {
      const updated = await db
        .update(tenantMemberships)
        .set({
          role: parsed.data.role,
          branchId: parsed.data.branchId ?? null,
          permissionsJson: ROLE_DEFINITIONS[parsed.data.role].permissions,
        })
        .where(and(eq(tenantMemberships.id, memberId), eq(tenantMemberships.tenantId, tenantId)))
        .returning();

      if (!updated.length) {
        return res.status(404).json({ error: 'Membership record not found in this organization.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'member.role_updated',
        resourceType: 'tenant_membership',
        resourceId: memberId,
        metadata: { newRole: parsed.data.role },
      });

      return res.json({ membership: updated[0] });
    } catch (error) {
      console.error('Role update failed:', error);
      return res.status(500).json({ error: 'Unable to update member role.' });
    }
  }
);

// POST /api/invitations & DELETE /api/invitations/:id
platformRouter.post(
  '/invitations',
  requireAuth,
  requireTenant('team:invite'),
  async (req: AuthRequest, res) => {
    const parsed = inviteStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid invitation details.', details: parsed.error.flatten() });
    }
    const tenantId = req.tenantContext!.tenantId;
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    try {
      const [invite] = await db
        .insert(staffInvitations)
        .values({
          tenantId,
          branchId: parsed.data.branchId ?? null,
          email: parsed.data.email.toLowerCase(),
          role: parsed.data.role,
          invitedByUserId: req.dbUser!.id,
          inviteCode: `INV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          status: 'pending',
          expiresAt,
        })
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'staff.invited',
        resourceType: 'staff_invitation',
        resourceId: invite.id,
        metadata: { email: invite.email, role: invite.role },
      });

      return res.status(201).json({ invitation: invite });
    } catch (error) {
      console.error('Staff invite failed:', error);
      return res.status(500).json({ error: 'Unable to send staff invitation.' });
    }
  }
);

platformRouter.delete(
  '/invitations/:id',
  requireAuth,
  requireTenant('team:invite'),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const inviteId = String(req.params.id);

    try {
      const updated = await db
        .update(staffInvitations)
        .set({ status: 'revoked' })
        .where(and(eq(staffInvitations.id, inviteId), eq(staffInvitations.tenantId, tenantId)))
        .returning();

      if (!updated.length) {
        return res.status(404).json({ error: 'Invitation not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'staff.invite_revoked',
        resourceType: 'staff_invitation',
        resourceId: inviteId,
        metadata: { email: updated[0].email },
      });

      return res.json({ invitation: updated[0] });
    } catch (error) {
      console.error('Revoke invite failed:', error);
      return res.status(500).json({ error: 'Unable to revoke invitation.' });
    }
  }
);

// GET /api/subscription & PATCH /api/subscription
platformRouter.get('/subscription', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.tenantId, tenantId)).limit(1);
    return res.json({ subscription: sub ?? null, plans: Object.values(PLAN_TIERS) });
  } catch (error) {
    console.error('Fetch subscription failed:', error);
    return res.status(500).json({ error: 'Unable to load subscription details.' });
  }
});

platformRouter.patch(
  '/subscription',
  requireAuth,
  requireTenant('billing:manage'),
  async (req: AuthRequest, res) => {
    const parsed = updateSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid subscription configuration.' });
    }
    const tenantId = req.tenantContext!.tenantId;
    const plan = PLAN_TIERS[parsed.data.planTier];
    const periodEnd = new Date();
    periodEnd.setDate(periodEnd.getDate() + (parsed.data.billingCycle === 'annual' ? 365 : 30));

    try {
      const [updated] = await db
        .insert(subscriptions)
        .values({
          tenantId,
          planTier: plan.id,
          billingCycle: parsed.data.billingCycle,
          status: 'active',
          monthlyPriceInr: plan.monthlyPriceInr,
          maxBranches: plan.maxBranches,
          maxUsers: plan.maxUsers,
          aiMonthlyQuota: plan.aiMonthlyQuota,
          currentPeriodEnd: periodEnd,
        })
        .onConflictDoUpdate({
          target: subscriptions.tenantId,
          set: {
            planTier: plan.id,
            billingCycle: parsed.data.billingCycle,
            monthlyPriceInr: plan.monthlyPriceInr,
            maxBranches: plan.maxBranches,
            maxUsers: plan.maxUsers,
            aiMonthlyQuota: plan.aiMonthlyQuota,
            currentPeriodEnd: periodEnd,
            updatedAt: new Date(),
          },
        })
        .returning();

      await db
        .update(organizations)
        .set({ planTier: plan.id, updatedAt: new Date() })
        .where(eq(organizations.id, tenantId));

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'subscription.updated',
        resourceType: 'subscription',
        resourceId: updated.id,
        metadata: { planTier: plan.id, billingCycle: parsed.data.billingCycle },
      });

      return res.json({ subscription: updated });
    } catch (error) {
      console.error('Update subscription failed:', error);
      return res.status(500).json({ error: 'Unable to update subscription plan.' });
    }
  }
);

// GET /api/audit-logs
platformRouter.get('/audit-logs', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, tenantId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return res.json({ auditLogs: rows });
  } catch (error) {
    console.error('Fetch audit logs failed:', error);
    return res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});
