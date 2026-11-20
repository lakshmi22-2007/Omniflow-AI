import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { groceryCustomers, organizations, salesOrders } from '../../db/schema.ts';
import {
  calculateRedemptionValueInr,
  computeEffectiveYieldPercent,
  extractLoyaltySettings,
  resolveLoyaltyTier,
  type LoyaltyTierId,
} from '../lib/loyaltyMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const loyaltyRouter = Router();

const updateSettingsSchema = z
  .object({
    isEnabled: z.boolean(),
    pointsPerSpendUnit: z.coerce.number().min(0.1).max(100),
    spendUnitInr: z.coerce.number().min(1).max(10000),
    minOrderAmountInr: z.coerce.number().min(0).max(50000),
    pointValueInr: z.coerce.number().min(0.05).max(100),
    minRedeemPoints: z.coerce.number().int().min(1).max(100000),
    silverThresholdPoints: z.coerce.number().int().min(10).max(500000),
    goldThresholdPoints: z.coerce.number().int().min(50).max(1000000),
    platinumThresholdPoints: z.coerce.number().int().min(100).max(2000000),
    silverMultiplier: z.coerce.number().min(1).max(5),
    goldMultiplier: z.coerce.number().min(1).max(5),
    platinumMultiplier: z.coerce.number().min(1).max(10),
  })
  .superRefine((d, ctx) => {
    if (d.goldThresholdPoints <= d.silverThresholdPoints) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['goldThresholdPoints'],
        message: 'Gold threshold must be greater than Silver threshold.',
      });
    }
    if (d.platinumThresholdPoints <= d.goldThresholdPoints) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['platinumThresholdPoints'],
        message: 'Platinum threshold must be greater than Gold threshold.',
      });
    }
    if (d.goldMultiplier < d.silverMultiplier || d.platinumMultiplier < d.goldMultiplier) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['platinumMultiplier'],
        message: 'Tier multipliers must be non-decreasing from Silver to Gold to Platinum.',
      });
    }
  });

const enrollCustomerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(20),
  email: z.string().trim().email().optional().or(z.literal('')),
  segment: z.enum(['new', 'regular', 'vip', 'at_risk']).default('new'),
  openingPoints: z.coerce.number().int().min(0).max(100000).default(0),
});

const adjustPointsSchema = z.object({
  pointsDelta: z.coerce
    .number()
    .int()
    .refine((n) => n !== 0, { message: 'Points adjustment must be non-zero.' }),
  reason: z.string().trim().min(4, 'Audit reason must be at least 4 characters.').max(240),
});

// GET /api/grocery/loyalty/overview — Loyalty settings, KPI summary, tier breakdown, and top leaders
loyaltyRouter.get('/overview', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const tierFilter = typeof req.query.tier === 'string' ? req.query.tier.trim().toLowerCase() : '';

  try {
    const [orgRows, customerRows, orderRows] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db
        .select()
        .from(groceryCustomers)
        .where(eq(groceryCustomers.tenantId, tenantId))
        .orderBy(desc(groceryCustomers.loyaltyPoints)),
      db
        .select({
          customerId: salesOrders.customerId,
          grandTotal: salesOrders.grandTotal,
          createdAt: salesOrders.createdAt,
        })
        .from(salesOrders)
        .where(eq(salesOrders.tenantId, tenantId)),
    ]);

    const settings = extractLoyaltySettings(orgRows[0]?.settingsJson);

    const spendByCustomer = new Map<
      string,
      { orderCount: number; lifetimeSpend: number; lastOrderAt: string | null }
    >();

    for (const o of orderRows) {
      if (!o.customerId) continue;
      const existing = spendByCustomer.get(o.customerId) ?? {
        orderCount: 0,
        lifetimeSpend: 0,
        lastOrderAt: null,
      };
      const amt = Number(o.grandTotal ?? 0);
      const iso = new Date(o.createdAt).toISOString();
      spendByCustomer.set(o.customerId, {
        orderCount: existing.orderCount + 1,
        lifetimeSpend: Number((existing.lifetimeSpend + (Number.isFinite(amt) ? amt : 0)).toFixed(2)),
        lastOrderAt: !existing.lastOrderAt || iso > existing.lastOrderAt ? iso : existing.lastOrderAt,
      });
    }

    const enrichedAll = customerRows
      .map((c) => {
        const tier = resolveLoyaltyTier(c.loyaltyPoints, settings);
        const spend = spendByCustomer.get(c.id) ?? {
          orderCount: 0,
          lifetimeSpend: 0,
          lastOrderAt: null,
        };
        return {
          id: c.id,
          fullName: c.fullName,
          phone: c.phone,
          email: c.email,
          loyaltyPoints: c.loyaltyPoints,
          segment: c.segment,
          createdAt: c.createdAt,
          tier: tier.id,
          tierLabel: tier.label,
          tierMultiplier: tier.multiplier,
          nextTierLabel: tier.nextTierLabel,
          pointsToNextTier: tier.pointsToNextTier,
          redeemableValueInr: calculateRedemptionValueInr(c.loyaltyPoints, settings),
          canRedeem: c.loyaltyPoints >= settings.minRedeemPoints,
          orderCount: spend.orderCount,
          lifetimeSpendInr: spend.lifetimeSpend,
          lastOrderAt: spend.lastOrderAt,
        };
      })
      .sort((a, b) => {
        if (b.loyaltyPoints !== a.loyaltyPoints) return b.loyaltyPoints - a.loyaltyPoints;
        return b.lifetimeSpendInr - a.lifetimeSpendInr;
      })
      .map((item, idx) => ({ ...item, rank: idx + 1 }));

    const tierCounts: Record<LoyaltyTierId, { count: number; totalPoints: number }> = {
      platinum: { count: 0, totalPoints: 0 },
      gold: { count: 0, totalPoints: 0 },
      silver: { count: 0, totalPoints: 0 },
      bronze: { count: 0, totalPoints: 0 },
    };

    let activePointsLiability = 0;
    let totalMemberSpendInr = 0;

    for (const member of enrichedAll) {
      activePointsLiability += member.loyaltyPoints;
      totalMemberSpendInr += member.lifetimeSpendInr;
      tierCounts[member.tier].count += 1;
      tierCounts[member.tier].totalPoints += member.loyaltyPoints;
    }

    const filteredLeaders = enrichedAll.filter((m) => {
      if (tierFilter && m.tier !== tierFilter) return false;
      if (search) {
        const hay = `${m.fullName} ${m.phone} ${m.email ?? ''} ${m.segment} ${m.tierLabel}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const totalMembers = enrichedAll.length;

    return res.json({
      settings,
      summary: {
        totalMembers,
        activePointsLiability,
        liabilityValueInr: calculateRedemptionValueInr(activePointsLiability, settings),
        vipTierCount: tierCounts.gold.count + tierCounts.platinum.count,
        totalMemberSpendInr: Number(totalMemberSpendInr.toFixed(2)),
        avgPointsPerMember: totalMembers > 0 ? Math.round(activePointsLiability / totalMembers) : 0,
        effectiveBaseYieldPct: computeEffectiveYieldPercent(settings, 1),
        effectivePlatinumYieldPct: computeEffectiveYieldPercent(settings, settings.platinumMultiplier),
      },
      tierDistribution: [
        {
          tier: 'platinum',
          label: 'Platinum',
          threshold: settings.platinumThresholdPoints,
          multiplier: settings.platinumMultiplier,
          ...tierCounts.platinum,
        },
        {
          tier: 'gold',
          label: 'Gold',
          threshold: settings.goldThresholdPoints,
          multiplier: settings.goldMultiplier,
          ...tierCounts.gold,
        },
        {
          tier: 'silver',
          label: 'Silver',
          threshold: settings.silverThresholdPoints,
          multiplier: settings.silverMultiplier,
          ...tierCounts.silver,
        },
        {
          tier: 'bronze',
          label: 'Bronze',
          threshold: 0,
          multiplier: 1,
          ...tierCounts.bronze,
        },
      ],
      leaders: filteredLeaders,
    });
  } catch (error) {
    console.error('Failed to load loyalty overview:', error);
    return res.status(500).json({ error: 'Unable to load loyalty program overview.' });
  }
});

// PUT /api/grocery/loyalty/settings — Update tenant reward point accrual rates & tier rules
loyaltyRouter.put('/settings', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid loyalty program configuration.',
      details: parsed.error.flatten(),
    });
  }

  const tenantId = req.tenantContext!.tenantId;

  try {
    const [orgRow] = await db
      .select({ settingsJson: organizations.settingsJson })
      .from(organizations)
      .where(eq(organizations.id, tenantId))
      .limit(1);

    const existingSettings = (orgRow?.settingsJson ?? {}) as Record<string, unknown>;
    const updatedJson: Record<string, unknown> = {
      ...existingSettings,
      loyaltyProgram: parsed.data,
    };

    await db
      .update(organizations)
      .set({ settingsJson: updatedJson })
      .where(eq(organizations.id, tenantId));

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'loyalty.settings_updated',
      resourceType: 'organization',
      resourceId: tenantId,
      metadata: {
        isEnabled: parsed.data.isEnabled,
        accrualRate: `${parsed.data.pointsPerSpendUnit} pts / INR ${parsed.data.spendUnitInr}`,
        pointValueInr: parsed.data.pointValueInr,
        effectiveBaseYieldPct: computeEffectiveYieldPercent(parsed.data, 1),
      },
    });

    return res.json({ settings: parsed.data });
  } catch (error) {
    console.error('Failed to update loyalty settings:', error);
    return res.status(500).json({ error: 'Unable to save loyalty program settings.' });
  }
});

// POST /api/grocery/loyalty/customers — Enroll a new customer into the loyalty program
loyaltyRouter.post('/customers', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = enrollCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid customer enrollment details.',
      details: parsed.error.flatten(),
    });
  }

  const tenantId = req.tenantContext!.tenantId;
  const d = parsed.data;

  try {
    const [created] = await db
      .insert(groceryCustomers)
      .values({
        tenantId,
        fullName: d.fullName,
        phone: d.phone,
        email: d.email || null,
        segment: d.segment,
        loyaltyPoints: d.openingPoints,
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'loyalty.member_enrolled',
      resourceType: 'grocery_customer',
      resourceId: created.id,
      metadata: {
        fullName: created.fullName,
        phone: created.phone,
        openingPoints: created.loyaltyPoints,
      },
    });

    return res.status(201).json({ customer: created });
  } catch (error) {
    console.error('Enroll loyalty customer failed:', error);
    return res.status(409).json({
      error: 'Unable to enroll member. Ensure this phone number is not already registered.',
    });
  }
});

// POST /api/grocery/loyalty/customers/:id/adjust-points — Award bonus points or redeem/deduct balance
loyaltyRouter.post(
  '/customers/:id/adjust-points',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const parsed = adjustPointsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a non-zero points delta and an audit reason (min 4 chars).',
        details: parsed.error.flatten(),
      });
    }

    const tenantId = req.tenantContext!.tenantId;
    const customerId = String(req.params.id);
    const { pointsDelta, reason } = parsed.data;

    try {
      const [cust] = await db
        .select()
        .from(groceryCustomers)
        .where(and(eq(groceryCustomers.id, customerId), eq(groceryCustomers.tenantId, tenantId)))
        .limit(1);

      if (!cust) {
        return res.status(404).json({ error: 'Loyalty member not found.' });
      }

      const nextPoints = cust.loyaltyPoints + pointsDelta;
      if (nextPoints < 0) {
        return res.status(409).json({
          error: `Insufficient points balance. ${cust.fullName} currently has ${cust.loyaltyPoints} pts.`,
        });
      }

      const [updated] = await db
        .update(groceryCustomers)
        .set({ loyaltyPoints: nextPoints })
        .where(eq(groceryCustomers.id, cust.id))
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: pointsDelta > 0 ? 'loyalty.points_awarded' : 'loyalty.points_redeemed',
        resourceType: 'grocery_customer',
        resourceId: cust.id,
        metadata: {
          customerName: cust.fullName,
          pointsDelta,
          previousBalance: cust.loyaltyPoints,
          newBalance: nextPoints,
          reason,
        },
      });

      return res.json({ customer: updated });
    } catch (error) {
      console.error('Adjust loyalty points failed:', error);
      return res.status(500).json({ error: 'Unable to update member points balance.' });
    }
  }
);
