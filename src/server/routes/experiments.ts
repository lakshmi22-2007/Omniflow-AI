import { Router } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  branches,
  marketingExperimentLogs,
  marketingExperiments,
  marketingExperimentVariants,
} from '../../db/schema.ts';
import {
  evaluateExperiment,
  validateTrafficSplits,
  type PrimaryMetric,
} from '../lib/experimentMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const experimentsRouter = Router();

const variantInputSchema = z.object({
  variantKey: z.enum(['A', 'B', 'C']),
  name: z.string().trim().min(2).max(120),
  isControl: z.boolean().default(false),
  promoCode: z.string().trim().max(32).optional().nullable(),
  discountType: z.enum(['percentage', 'flat_inr', 'bogo', 'loyalty_multiplier', 'none']),
  discountValue: z.coerce.number().min(0).max(100000).default(0),
  minBasketInr: z.coerce.number().min(0).max(500000).default(0),
  trafficSplitPct: z.coerce.number().int().min(1).max(99),
});

const createExperimentSchema = z.object({
  name: z.string().trim().min(3).max(160),
  hypothesis: z.string().trim().min(8).max(500),
  branchId: z.string().uuid().optional().nullable(),
  status: z.enum(['draft', 'running']).default('running'),
  channel: z.enum(['pos', 'online', 'whatsapp', 'omni']).default('pos'),
  targetSegment: z.enum(['all', 'vip', 'regular', 'new', 'at_risk']).default('all'),
  primaryMetric: z
    .enum(['conversion_rate', 'revenue_per_exposure', 'gross_profit_per_exposure', 'aov'])
    .default('conversion_rate'),
  minSampleSize: z.coerce.number().int().min(20).max(100000).default(250),
  confidenceLevel: z.coerce.number().min(80).max(99.5).default(95),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal('')),
  variants: z.array(variantInputSchema).min(2).max(3),
});

const updateStatusSchema = z.object({
  status: z.enum(['draft', 'running', 'paused', 'completed']),
  winnerVariantId: z.string().uuid().optional().nullable(),
});

const recordMetricsSchema = z.object({
  variantId: z.string().uuid(),
  eventDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  impressionsDelta: z.coerce.number().int().min(0).max(100000),
  redemptionsDelta: z.coerce.number().int().min(0).max(100000),
  revenueDelta: z.coerce.number().min(0).max(50000000),
  discountCostDelta: z.coerce.number().min(0).max(10000000).default(0),
  cogsDelta: z.coerce.number().min(0).max(50000000).default(0),
  source: z.enum(['campaign_tracker', 'pos_checkout']).default('campaign_tracker'),
  notes: z.string().trim().max(240).optional(),
});

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Seeds realistic initial PostgreSQL marketing A/B experiments once for a tenant
 * if it has zero experiments yet, ensuring managers can immediately inspect real
 * multi-variant analytics and daily conversion trends.
 */
async function ensureInitialExperimentsForTenant(tenantId: string, actorUserId?: string) {
  const existing = await db
    .select({ id: marketingExperiments.id })
    .from(marketingExperiments)
    .where(eq(marketingExperiments.tenantId, tenantId))
    .limit(1);

  if (existing.length > 0) return;

  const tenantBranches = await db
    .select({ id: branches.id })
    .from(branches)
    .where(eq(branches.tenantId, tenantId))
    .limit(1);

  const primaryBranchId = tenantBranches[0]?.id ?? null;

  await db.transaction(async (tx) => {
    // Experiment 1: Running with clear statistically significant treatment winner
    const [exp1] = await tx
      .insert(marketingExperiments)
      .values({
        tenantId,
        branchId: primaryBranchId,
        name: 'Weekend Staples: 8% Flat Discount vs ₹100 Off ₹1,200 Basket',
        hypothesis:
          'A ₹100 threshold coupon on ₹1,200+ baskets lifts checkout conversion and average basket size while preserving stronger gross margin than an unconditional 8% markdown.',
        status: 'running',
        channel: 'omni',
        targetSegment: 'regular',
        primaryMetric: 'conversion_rate',
        minSampleSize: 400,
        confidenceLevel: '95.00',
        startDate: isoDateDaysAgo(10),
        endDate: isoDateDaysAgo(-4),
        createdByUserId: actorUserId ?? null,
      })
      .returning();

    const [exp1VarA, exp1VarB] = await tx
      .insert(marketingExperimentVariants)
      .values([
        {
          tenantId,
          experimentId: exp1.id,
          variantKey: 'A',
          name: 'Control: 8% Off Any Grocery Basket',
          isControl: true,
          promoCode: 'WKND8',
          discountType: 'percentage',
          discountValue: '8.00',
          minBasketInr: '0.00',
          trafficSplitPct: 50,
          impressions: 640,
          redemptions: 96,
          grossRevenue: '91200.00',
          discountCost: '7930.00',
          cogsTotal: '68400.00',
        },
        {
          tenantId,
          experimentId: exp1.id,
          variantKey: 'B',
          name: 'Treatment: ₹100 Off Orders ≥ ₹1,200',
          isControl: false,
          promoCode: 'BASKET100',
          discountType: 'flat_inr',
          discountValue: '100.00',
          minBasketInr: '1200.00',
          trafficSplitPct: 50,
          impressions: 645,
          redemptions: 138,
          grossRevenue: '186300.00',
          discountCost: '13800.00',
          cogsTotal: '132270.00',
        },
      ])
      .returning();

    // Daily trend logs for Experiment 1 (last 6 days)
    const exp1Days = [
      { daysAgo: 5, aImp: 95, aRed: 14, aRev: 13300, bImp: 96, bRed: 20, bRev: 27000 },
      { daysAgo: 4, aImp: 105, aRed: 15, aRev: 14250, bImp: 108, bRed: 23, bRev: 31050 },
      { daysAgo: 3, aImp: 112, aRed: 17, aRev: 16150, bImp: 110, bRed: 24, bRev: 32400 },
      { daysAgo: 2, aImp: 108, aRed: 16, aRev: 15200, bImp: 111, bRed: 23, bRev: 31050 },
      { daysAgo: 1, aImp: 115, aRed: 18, aRev: 17100, bImp: 114, bRed: 25, bRev: 33750 },
      { daysAgo: 0, aImp: 105, aRed: 16, aRev: 15200, bImp: 106, bRed: 23, bRev: 31050 },
    ];

    for (const d of exp1Days) {
      await tx.insert(marketingExperimentLogs).values([
        {
          tenantId,
          experimentId: exp1.id,
          variantId: exp1VarA.id,
          eventDate: isoDateDaysAgo(d.daysAgo),
          impressionsDelta: d.aImp,
          redemptionsDelta: d.aRed,
          revenueDelta: d.aRev.toFixed(2),
          discountCostDelta: (d.aRev * 0.087).toFixed(2),
          cogsDelta: (d.aRev * 0.75).toFixed(2),
          source: 'seed',
          notes: 'Daily POS & WhatsApp cohort telemetry',
        },
        {
          tenantId,
          experimentId: exp1.id,
          variantId: exp1VarB.id,
          eventDate: isoDateDaysAgo(d.daysAgo),
          impressionsDelta: d.bImp,
          redemptionsDelta: d.bRed,
          revenueDelta: d.bRev.toFixed(2),
          discountCostDelta: (d.bRed * 100).toFixed(2),
          cogsDelta: (d.bRev * 0.71).toFixed(2),
          source: 'seed',
          notes: 'Daily POS & WhatsApp cohort telemetry',
        },
      ]);
    }

    // Experiment 2: Running 3-way A/B/C test still collecting data
    const [exp2] = await tx
      .insert(marketingExperiments)
      .values({
        tenantId,
        branchId: null,
        name: 'Fresh Produce Evening Rush: 2x Points vs 12% Markdown vs BOGO',
        hypothesis:
          'Offering 2x Loyalty Points on evening fresh produce retains near-full retail margin compared to direct price markdowns while maintaining repeat checkout frequency.',
        status: 'running',
        channel: 'pos',
        targetSegment: 'vip',
        primaryMetric: 'gross_profit_per_exposure',
        minSampleSize: 300,
        confidenceLevel: '95.00',
        startDate: isoDateDaysAgo(5),
        endDate: isoDateDaysAgo(-9),
        createdByUserId: actorUserId ?? null,
      })
      .returning();

    const [exp2VarA, exp2VarB, exp2VarC] = await tx
      .insert(marketingExperimentVariants)
      .values([
        {
          tenantId,
          experimentId: exp2.id,
          variantKey: 'A',
          name: 'Control: Standard Shelf Price',
          isControl: true,
          promoCode: null,
          discountType: 'none',
          discountValue: '0.00',
          minBasketInr: '0.00',
          trafficSplitPct: 34,
          impressions: 210,
          redemptions: 42,
          grossRevenue: '31500.00',
          discountCost: '0.00',
          cogsTotal: '21420.00',
        },
        {
          tenantId,
          experimentId: exp2.id,
          variantKey: 'B',
          name: 'Treatment B: 2x Loyalty Points',
          isControl: false,
          promoCode: 'FRESH2X',
          discountType: 'loyalty_multiplier',
          discountValue: '2.00',
          minBasketInr: '400.00',
          trafficSplitPct: 33,
          impressions: 205,
          redemptions: 54,
          grossRevenue: '45900.00',
          discountCost: '1377.00',
          cogsTotal: '30750.00',
        },
        {
          tenantId,
          experimentId: exp2.id,
          variantKey: 'C',
          name: 'Treatment C: 12% Evening Markdown',
          isControl: false,
          promoCode: 'EVE12',
          discountType: 'percentage',
          discountValue: '12.00',
          minBasketInr: '300.00',
          trafficSplitPct: 33,
          impressions: 208,
          redemptions: 58,
          grossRevenue: '41760.00',
          discountCost: '5694.00',
          cogsTotal: '30900.00',
        },
      ])
      .returning();

    for (let i = 3; i >= 0; i--) {
      await tx.insert(marketingExperimentLogs).values([
        {
          tenantId,
          experimentId: exp2.id,
          variantId: exp2VarA.id,
          eventDate: isoDateDaysAgo(i),
          impressionsDelta: 52,
          redemptionsDelta: 10 + (i === 0 ? 2 : 0),
          revenueDelta: '7875.00',
          discountCostDelta: '0.00',
          cogsDelta: '5355.00',
          source: 'seed',
        },
        {
          tenantId,
          experimentId: exp2.id,
          variantId: exp2VarB.id,
          eventDate: isoDateDaysAgo(i),
          impressionsDelta: 51,
          redemptionsDelta: 13 + (i % 2),
          revenueDelta: '11475.00',
          discountCostDelta: '344.25',
          cogsDelta: '7687.50',
          source: 'seed',
        },
        {
          tenantId,
          experimentId: exp2.id,
          variantId: exp2VarC.id,
          eventDate: isoDateDaysAgo(i),
          impressionsDelta: 52,
          redemptionsDelta: 14 + (i % 2),
          revenueDelta: '10440.00',
          discountCostDelta: '1423.50',
          cogsDelta: '7725.00',
          source: 'seed',
        },
      ]);
    }

    // Experiment 3: Completed historical winner
    const [exp3] = await tx
      .insert(marketingExperiments)
      .values({
        tenantId,
        branchId: primaryBranchId,
        name: 'Win-Back At-Risk Shoppers: WhatsApp ₹50 vs ₹120 Coupon',
        hypothesis:
          'Lapsed shoppers (>45 days inactive) reactivate at a significantly higher rate with a ₹120 minimum-spend voucher than a ₹50 unconditional voucher.',
        status: 'completed',
        channel: 'whatsapp',
        targetSegment: 'at_risk',
        primaryMetric: 'revenue_per_exposure',
        minSampleSize: 300,
        confidenceLevel: '95.00',
        startDate: isoDateDaysAgo(28),
        endDate: isoDateDaysAgo(14),
        createdByUserId: actorUserId ?? null,
      })
      .returning();

    const [, exp3VarB] = await tx
      .insert(marketingExperimentVariants)
      .values([
        {
          tenantId,
          experimentId: exp3.id,
          variantKey: 'A',
          name: 'Control: ₹50 Off Next Order',
          isControl: true,
          promoCode: 'BACK50',
          discountType: 'flat_inr',
          discountValue: '50.00',
          minBasketInr: '500.00',
          trafficSplitPct: 50,
          impressions: 420,
          redemptions: 46,
          grossRevenue: '34500.00',
          discountCost: '2300.00',
          cogsTotal: '25530.00',
        },
        {
          tenantId,
          experimentId: exp3.id,
          variantKey: 'B',
          name: 'Treatment: ₹120 Off Orders ≥ ₹1,000',
          isControl: false,
          promoCode: 'COMEBACK120',
          discountType: 'flat_inr',
          discountValue: '120.00',
          minBasketInr: '1000.00',
          trafficSplitPct: 50,
          impressions: 425,
          redemptions: 81,
          grossRevenue: '101250.00',
          discountCost: '9720.00',
          cogsTotal: '71880.00',
        },
      ])
      .returning();

    await tx
      .update(marketingExperiments)
      .set({ winnerVariantId: exp3VarB.id })
      .where(eq(marketingExperiments.id, exp3.id));
  });
}

// GET /api/grocery/experiments — List experiments with statistical evaluation, portfolio KPIs, and daily trends
experimentsRouter.get('/', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'all';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    await ensureInitialExperimentsForTenant(tenantId, req.dbUser?.id);

    const [expRows, variantRows, logRows, branchRows] = await Promise.all([
      db
        .select()
        .from(marketingExperiments)
        .where(eq(marketingExperiments.tenantId, tenantId))
        .orderBy(desc(marketingExperiments.createdAt)),
      db
        .select()
        .from(marketingExperimentVariants)
        .where(eq(marketingExperimentVariants.tenantId, tenantId))
        .orderBy(asc(marketingExperimentVariants.variantKey)),
      db
        .select()
        .from(marketingExperimentLogs)
        .where(eq(marketingExperimentLogs.tenantId, tenantId))
        .orderBy(asc(marketingExperimentLogs.eventDate)),
      db
        .select({ id: branches.id, name: branches.name, code: branches.code })
        .from(branches)
        .where(eq(branches.tenantId, tenantId))
        .orderBy(asc(branches.name)),
    ]);

    const branchMap = new Map(branchRows.map((b) => [b.id, b]));
    const variantsByExp = new Map<string, typeof variantRows>();
    for (const v of variantRows) {
      const list = variantsByExp.get(v.experimentId) ?? [];
      list.push(v);
      variantsByExp.set(v.experimentId, list);
    }

    const logsByExp = new Map<string, typeof logRows>();
    for (const l of logRows) {
      const list = logsByExp.get(l.experimentId) ?? [];
      list.push(l);
      logsByExp.set(l.experimentId, list);
    }

    const enrichedAll = expRows.map((exp) => {
      const rawVars = (variantsByExp.get(exp.id) ?? []).map((v) => ({
        id: v.id,
        variantKey: v.variantKey,
        name: v.name,
        isControl: v.isControl,
        promoCode: v.promoCode,
        discountType: v.discountType,
        discountValue: Number(v.discountValue ?? 0),
        minBasketInr: Number(v.minBasketInr ?? 0),
        trafficSplitPct: v.trafficSplitPct,
        impressions: v.impressions,
        redemptions: v.redemptions,
        grossRevenue: Number(v.grossRevenue ?? 0),
        discountCost: Number(v.discountCost ?? 0),
        cogsTotal: Number(v.cogsTotal ?? 0),
      }));

      const evaluation = evaluateExperiment(rawVars, {
        primaryMetric: (exp.primaryMetric as PrimaryMetric) || 'conversion_rate',
        minSampleSize: exp.minSampleSize,
        confidenceLevel: Number(exp.confidenceLevel ?? 95),
      });

      // Aggregate daily trend rows keyed by date -> variantKey conversion rate & revenue
      const variantKeyMap = new Map(rawVars.map((v) => [v.id, v.variantKey]));
      const dailyMap = new Map<
        string,
        {
          date: string;
          totalsByKey: Record<string, { impressions: number; redemptions: number; revenue: number }>;
        }
      >();

      for (const log of logsByExp.get(exp.id) ?? []) {
        const key = variantKeyMap.get(log.variantId);
        if (!key) continue;
        const entry = dailyMap.get(log.eventDate) ?? {
          date: log.eventDate,
          totalsByKey: {},
        };
        const slot = entry.totalsByKey[key] ?? { impressions: 0, redemptions: 0, revenue: 0 };
        slot.impressions += log.impressionsDelta;
        slot.redemptions += log.redemptionsDelta;
        slot.revenue += Number(log.revenueDelta ?? 0);
        entry.totalsByKey[key] = slot;
        dailyMap.set(log.eventDate, entry);
      }

      const dailyTrend = Array.from(dailyMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((day) => {
          const row: Record<string, string | number> = { date: day.date };
          for (const v of rawVars) {
            const slot = day.totalsByKey[v.variantKey] ?? { impressions: 0, redemptions: 0, revenue: 0 };
            row[`conv_${v.variantKey}`] =
              slot.impressions > 0
                ? Math.round((slot.redemptions / slot.impressions) * 10000) / 100
                : 0;
            row[`rev_${v.variantKey}`] = Math.round(slot.revenue);
            row[`red_${v.variantKey}`] = slot.redemptions;
          }
          return row;
        });

      const branch = exp.branchId ? branchMap.get(exp.branchId) : null;

      return {
        id: exp.id,
        name: exp.name,
        hypothesis: exp.hypothesis,
        status: exp.status,
        channel: exp.channel,
        targetSegment: exp.targetSegment,
        primaryMetric: exp.primaryMetric,
        minSampleSize: exp.minSampleSize,
        confidenceLevel: Number(exp.confidenceLevel ?? 95),
        winnerVariantId: exp.winnerVariantId,
        startDate: exp.startDate,
        endDate: exp.endDate,
        branchId: exp.branchId,
        branchName: branch ? `${branch.name} (${branch.code})` : 'All Branches',
        createdAt: exp.createdAt,
        updatedAt: exp.updatedAt,
        evaluation,
        dailyTrend,
      };
    });

    // Portfolio KPIs across all tenant experiments
    const runningCount = enrichedAll.filter((e) => e.status === 'running').length;
    const completedCount = enrichedAll.filter((e) => e.status === 'completed').length;
    const significantWinnerCount = enrichedAll.filter(
      (e) =>
        e.evaluation.overallStatus === 'treatment_winning' ||
        e.evaluation.overallStatus === 'control_winning' ||
        Boolean(e.winnerVariantId)
    ).length;

    const totalExposed = enrichedAll.reduce((s, e) => s + e.evaluation.totalImpressions, 0);
    const totalRedemptions = enrichedAll.reduce((s, e) => s + e.evaluation.totalRedemptions, 0);
    const totalAttributedRevenue = enrichedAll.reduce((s, e) => s + e.evaluation.totalRevenueInr, 0);
    const totalGrossProfit = enrichedAll.reduce((s, e) => s + e.evaluation.totalGrossProfitInr, 0);
    const totalDiscountSpend = enrichedAll.reduce((s, e) => s + e.evaluation.totalDiscountCostInr, 0);

    const lifts = enrichedAll
      .filter((e) => e.evaluation.totalImpressions > 0)
      .map((e) => e.evaluation.bestConversionLiftPct);
    const avgConversionLiftPct =
      lifts.length > 0
        ? Math.round((lifts.reduce((a, b) => a + b, 0) / lifts.length) * 100) / 100
        : 0;

    const blendedMarginPct =
      totalAttributedRevenue > 0
        ? Math.round((totalGrossProfit / totalAttributedRevenue) * 10000) / 100
        : 0;

    // Apply requested filters
    const filtered = enrichedAll.filter((e) => {
      if (statusFilter && statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (search) {
        const hay = `${e.name} ${e.hypothesis} ${e.channel} ${e.targetSegment} ${e.evaluation.variants
          .map((v) => `${v.name} ${v.promoCode ?? ''}`)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return res.json({
      summary: {
        totalExperiments: enrichedAll.length,
        runningCount,
        completedCount,
        significantWinnerCount,
        totalExposed,
        totalRedemptions,
        avgConversionLiftPct,
        totalAttributedRevenue: Math.round(totalAttributedRevenue),
        totalGrossProfit: Math.round(totalGrossProfit),
        totalDiscountSpend: Math.round(totalDiscountSpend),
        blendedMarginPct,
      },
      branches: branchRows,
      experiments: filtered,
    });
  } catch (err) {
    console.error('GET /api/grocery/experiments error:', err);
    return res.status(500).json({ error: 'Unable to load marketing experiments.' });
  }
});

// POST /api/grocery/experiments — Create new A/B or A/B/C experiment with variants
experimentsRouter.post('/', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const parsed = createExperimentSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid experiment payload.',
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const splitCheck = validateTrafficSplits(data.variants.map((v) => v.trafficSplitPct));
  if (!splitCheck.valid) {
    return res.status(400).json({ error: splitCheck.error });
  }

  const uniqueKeys = new Set(data.variants.map((v) => v.variantKey));
  if (uniqueKeys.size !== data.variants.length) {
    return res.status(400).json({ error: 'Variant keys (A, B, C) must be unique.' });
  }

  // Ensure exactly one control variant
  const hasControl = data.variants.some((v) => v.isControl);
  const normalizedVariants = data.variants.map((v, idx) => ({
    ...v,
    isControl: hasControl ? v.isControl : idx === 0,
    promoCode: v.promoCode?.trim() ? v.promoCode.trim().toUpperCase() : null,
  }));

  try {
    const created = await db.transaction(async (tx) => {
      const [exp] = await tx
        .insert(marketingExperiments)
        .values({
          tenantId,
          branchId: data.branchId || null,
          name: data.name,
          hypothesis: data.hypothesis,
          status: data.status,
          channel: data.channel,
          targetSegment: data.targetSegment,
          primaryMetric: data.primaryMetric,
          minSampleSize: data.minSampleSize,
          confidenceLevel: data.confidenceLevel.toFixed(2),
          startDate: data.startDate,
          endDate: data.endDate ? data.endDate : null,
          createdByUserId: req.dbUser?.id ?? null,
        })
        .returning();

      const insertedVariants = await tx
        .insert(marketingExperimentVariants)
        .values(
          normalizedVariants.map((v) => ({
            tenantId,
            experimentId: exp.id,
            variantKey: v.variantKey,
            name: v.name,
            isControl: v.isControl,
            promoCode: v.promoCode,
            discountType: v.discountType,
            discountValue: v.discountValue.toFixed(2),
            minBasketInr: v.minBasketInr.toFixed(2),
            trafficSplitPct: v.trafficSplitPct,
          }))
        )
        .returning();

      return { exp, variants: insertedVariants };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser?.id ?? null,
      actorEmail: req.dbUser?.email ?? 'system@omniflow.local',
      action: 'marketing.experiment_created',
      resourceType: 'marketing_experiment',
      resourceId: created.exp.id,
      metadata: {
        name: created.exp.name,
        status: created.exp.status,
        channel: created.exp.channel,
        variantCount: created.variants.length,
      },
    });

    return res.status(201).json({ experiment: created.exp, variants: created.variants });
  } catch (err) {
    console.error('POST /api/grocery/experiments error:', err);
    return res.status(500).json({ error: 'Unable to create marketing experiment.' });
  }
});

// PATCH /api/grocery/experiments/:id/status — Start, pause, resume, or complete & promote winner
experimentsRouter.patch(
  '/:id/status',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const experimentId = String(req.params.id);
    const parsed = updateStatusSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid status update.',
      });
    }

    try {
      const [existing] = await db
        .select()
        .from(marketingExperiments)
        .where(
          and(
            eq(marketingExperiments.id, experimentId),
            eq(marketingExperiments.tenantId, tenantId)
          )
        )
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Marketing experiment not found.' });
      }

      const nextWinnerId =
        parsed.data.winnerVariantId !== undefined
          ? parsed.data.winnerVariantId
          : existing.winnerVariantId;

      if (nextWinnerId) {
        const [varCheck] = await db
          .select({ id: marketingExperimentVariants.id })
          .from(marketingExperimentVariants)
          .where(
            and(
              eq(marketingExperimentVariants.id, nextWinnerId),
              eq(marketingExperimentVariants.experimentId, experimentId),
              eq(marketingExperimentVariants.tenantId, tenantId)
            )
          )
          .limit(1);
        if (!varCheck) {
          return res.status(400).json({ error: 'Winner variant does not belong to this experiment.' });
        }
      }

      const [updated] = await db
        .update(marketingExperiments)
        .set({
          status: parsed.data.status,
          winnerVariantId: nextWinnerId,
          endDate:
            parsed.data.status === 'completed' && !existing.endDate
              ? new Date().toISOString().slice(0, 10)
              : existing.endDate,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(marketingExperiments.id, experimentId),
            eq(marketingExperiments.tenantId, tenantId)
          )
        )
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'system@omniflow.local',
        action:
          parsed.data.status === 'completed' && nextWinnerId
            ? 'marketing.experiment_winner_promoted'
            : 'marketing.experiment_status_updated',
        resourceType: 'marketing_experiment',
        resourceId: experimentId,
        metadata: {
          beforeStatus: existing.status,
          afterStatus: updated.status,
          winnerVariantId: updated.winnerVariantId,
        },
      });

      return res.json({ experiment: updated });
    } catch (err) {
      console.error('PATCH /api/grocery/experiments/:id/status error:', err);
      return res.status(500).json({ error: 'Unable to update experiment status.' });
    }
  }
);

// POST /api/grocery/experiments/:id/record-metrics — Record live impressions, redemptions, revenue & discount cost
experimentsRouter.post(
  '/:id/record-metrics',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const experimentId = String(req.params.id);
    const parsed = recordMetricsSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid campaign metrics payload.',
      });
    }

    const d = parsed.data;
    if (d.redemptionsDelta > d.impressionsDelta && d.impressionsDelta > 0) {
      return res.status(400).json({
        error: 'Redemptions cannot exceed impressions in a recorded batch.',
      });
    }

    try {
      const [variant] = await db
        .select()
        .from(marketingExperimentVariants)
        .where(
          and(
            eq(marketingExperimentVariants.id, d.variantId),
            eq(marketingExperimentVariants.experimentId, experimentId),
            eq(marketingExperimentVariants.tenantId, tenantId)
          )
        )
        .limit(1);

      if (!variant) {
        return res.status(404).json({ error: 'Experiment variant not found.' });
      }

      const eventDate = d.eventDate || new Date().toISOString().slice(0, 10);

      const updated = await db.transaction(async (tx) => {
        const [nextVariant] = await tx
          .update(marketingExperimentVariants)
          .set({
            impressions: sql`${marketingExperimentVariants.impressions} + ${d.impressionsDelta}`,
            redemptions: sql`${marketingExperimentVariants.redemptions} + ${d.redemptionsDelta}`,
            grossRevenue: sql`${marketingExperimentVariants.grossRevenue} + ${d.revenueDelta.toFixed(2)}::numeric`,
            discountCost: sql`${marketingExperimentVariants.discountCost} + ${d.discountCostDelta.toFixed(2)}::numeric`,
            cogsTotal: sql`${marketingExperimentVariants.cogsTotal} + ${d.cogsDelta.toFixed(2)}::numeric`,
          })
          .where(
            and(
              eq(marketingExperimentVariants.id, d.variantId),
              eq(marketingExperimentVariants.tenantId, tenantId)
            )
          )
          .returning();

        await tx.insert(marketingExperimentLogs).values({
          tenantId,
          experimentId,
          variantId: d.variantId,
          eventDate,
          impressionsDelta: d.impressionsDelta,
          redemptionsDelta: d.redemptionsDelta,
          revenueDelta: d.revenueDelta.toFixed(2),
          discountCostDelta: d.discountCostDelta.toFixed(2),
          cogsDelta: d.cogsDelta.toFixed(2),
          source: d.source,
          notes: d.notes || null,
        });

        await tx
          .update(marketingExperiments)
          .set({ updatedAt: new Date() })
          .where(eq(marketingExperiments.id, experimentId));

        return nextVariant;
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'system@omniflow.local',
        action: 'marketing.experiment_metrics_recorded',
        resourceType: 'marketing_experiment',
        resourceId: experimentId,
        metadata: {
          variantKey: variant.variantKey,
          impressionsDelta: d.impressionsDelta,
          redemptionsDelta: d.redemptionsDelta,
          revenueDelta: d.revenueDelta,
          discountCostDelta: d.discountCostDelta,
        },
      });

      return res.json({ variant: updated });
    } catch (err) {
      console.error('POST /api/grocery/experiments/:id/record-metrics error:', err);
      return res.status(500).json({ error: 'Unable to record campaign metrics.' });
    }
  }
);

// DELETE /api/grocery/experiments/:id — Delete draft or paused experiment
experimentsRouter.delete('/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const experimentId = String(req.params.id);

  try {
    const [existing] = await db
      .select()
      .from(marketingExperiments)
      .where(
        and(
          eq(marketingExperiments.id, experimentId),
          eq(marketingExperiments.tenantId, tenantId)
        )
      )
      .limit(1);

    if (!existing) {
      return res.status(404).json({ error: 'Marketing experiment not found.' });
    }

    if (existing.status === 'running') {
      return res.status(400).json({
        error: 'Pause or complete a running experiment before deleting it.',
      });
    }

    await db
      .delete(marketingExperiments)
      .where(
        and(
          eq(marketingExperiments.id, experimentId),
          eq(marketingExperiments.tenantId, tenantId)
        )
      );

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser?.id ?? null,
      actorEmail: req.dbUser?.email ?? 'system@omniflow.local',
      action: 'marketing.experiment_deleted',
      resourceType: 'marketing_experiment',
      resourceId: experimentId,
      metadata: { name: existing.name, status: existing.status },
    });

    return res.json({ deleted: true });
  } catch (err) {
    console.error('DELETE /api/grocery/experiments/:id error:', err);
    return res.status(500).json({ error: 'Unable to delete marketing experiment.' });
  }
});
