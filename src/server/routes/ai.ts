import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  aiRecommendations,
  appointments,
  branches,
  expenses,
  inventoryBatches,
  inventoryMovements,
  organizations,
  products,
  purchaseOrders,
  salesOrders,
  suppliers,
} from '../../db/schema.ts';
import {
  generateOperationalRecommendation,
  runOperationalChatTurn,
} from '../lib/gemini.ts';
import {
  evaluateStockAlert,
  extractLowStockSettings,
  summarizeAdjustments,
} from '../lib/inventoryMath.ts';
import { type AuthRequest, recordAuditLog, requireAuth, requireTenant } from '../middleware/auth.ts';

export const aiRouter = Router();

const generateSchema = z.object({
  focusPrompt: z.string().min(6).max(500),
  locale: z.enum(['en', 'ta']).default('en'),
  branchId: z.string().uuid().optional().nullable(),
});

const decisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});

const chatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().min(1).max(4000),
      })
    )
    .max(30)
    .default([]),
  rolePersona: z
    .enum(['inventory_auditor', 'procurement_advisor', 'profit_analyst', 'clinic_admin'])
    .default('inventory_auditor'),
  model: z.enum(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']).default('gemini-4-hydrogen'),
  locale: z.enum(['en', 'ta']).default('en'),
});

// GET /api/ai/recommendations — List tenant-scoped AI recommendations
aiRouter.get('/recommendations', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const rows = await db
      .select()
      .from(aiRecommendations)
      .where(eq(aiRecommendations.tenantId, tenantId))
      .orderBy(desc(aiRecommendations.createdAt))
      .limit(30);
    return res.json({ recommendations: rows });
  } catch (error) {
    console.error('Fetch AI recommendations failed:', error);
    return res.status(500).json({ error: 'Unable to load AI recommendations.' });
  }
});

// POST /api/ai/generate — Server-side Gemini recommendation with human approval required
aiRouter.post('/generate', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = generateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide a clear prompt (6-500 characters).' });
  }

  const { tenantId, organizationName, industry } = req.tenantContext!;

  try {
    const [branchRows, orderRows, batchRows, expenseRows, queueRows] = await Promise.all([
      db.select().from(branches).where(eq(branches.tenantId, tenantId)),
      db.select().from(salesOrders).where(eq(salesOrders.tenantId, tenantId)).limit(20),
      db.select().from(inventoryBatches).where(eq(inventoryBatches.tenantId, tenantId)).limit(20),
      db.select().from(expenses).where(eq(expenses.tenantId, tenantId)).limit(20),
      db.select().from(appointments).where(eq(appointments.tenantId, tenantId)).limit(20),
    ]);

    const totalRevenue = orderRows.reduce((acc, o) => acc + Number(o.grandTotal || 0), 0);
    const totalCogs = orderRows.reduce((acc, o) => acc + Number(o.cogsTotal || 0), 0);
    const totalExpenses = expenseRows.reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const contextSummary = [
      `Branches: ${branchRows.map((b) => `${b.name} (${b.code}, ${b.city})`).join('; ') || '1 primary branch'}`,
      `Recorded Sales Orders: ${orderRows.length} totaling INR ${totalRevenue.toFixed(0)} (COGS INR ${totalCogs.toFixed(0)}, Expenses INR ${totalExpenses.toFixed(0)})`,
      `Active Stock Batches: ${batchRows.length}`,
      `Clinic Queue Appointments: ${queueRows.length}`,
    ].join(' | ');

    const generated = await generateOperationalRecommendation({
      industry,
      organizationName,
      focusPrompt: parsed.data.focusPrompt,
      contextSummary,
      locale: parsed.data.locale,
    });

    const [saved] = await db
      .insert(aiRecommendations)
      .values({
        tenantId,
        branchId: parsed.data.branchId ?? branchRows[0]?.id ?? null,
        domain: industry === 'clinic' ? 'clinic' : industry === 'grocery' ? 'grocery' : 'platform',
        category: generated.category || 'admin_ops',
        title: generated.title,
        rationale: generated.rationale,
        impactEstimate: generated.impactEstimate,
        requiresHumanApproval: true,
        approvalStatus: 'pending',
        payloadJson: {
          suggestedActions: generated.suggestedActions ?? [],
          safetyDisclaimer: generated.safetyDisclaimer ?? 'Requires human review before execution.',
          prompt: parsed.data.focusPrompt,
        },
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'ai.recommendation_generated',
      resourceType: 'ai_recommendation',
      resourceId: saved.id,
      metadata: { category: saved.category, domain: saved.domain },
    });

    return res.status(201).json({ recommendation: saved });
  } catch (error: unknown) {
    console.error('Gemini AI generation failed:', error);
    const msg = error instanceof Error ? error.message : 'AI generation failed.';
    return res.status(502).json({
      error: `AI service error: ${msg}. Verify GEMINI_API_KEY in Settings > Secrets.`,
    });
  }
});

// PATCH /api/ai/recommendations/:id/decision — Mandatory Human/Doctor Approval Gate
aiRouter.patch(
  '/recommendations/:id/decision',
  requireAuth,
  requireTenant('ai:approve'),
  async (req: AuthRequest, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
    }

    const tenantId = req.tenantContext!.tenantId;
    const recId = String(req.params.id);

    try {
      const updated = await db
        .update(aiRecommendations)
        .set({
          approvalStatus: parsed.data.decision,
          approvedByUserId: req.dbUser!.id,
          approvedAt: new Date(),
        })
        .where(and(eq(aiRecommendations.id, recId), eq(aiRecommendations.tenantId, tenantId)))
        .returning();

      if (!updated.length) {
        return res.status(404).json({ error: 'Recommendation not found for this tenant.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: `ai.recommendation_${parsed.data.decision}`,
        resourceType: 'ai_recommendation',
        resourceId: recId,
        metadata: { title: updated[0].title, domain: updated[0].domain },
      });

      return res.json({ recommendation: updated[0] });
    } catch (error) {
      console.error('AI decision update failed:', error);
      return res.status(500).json({ error: 'Unable to record approval decision.' });
    }
  }
);

// POST /api/ai/chat — Multi-turn Gemini Operational Assistant with role personas & live tenant context
aiRouter.post('/chat', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid chat message payload.',
      details: parsed.error.flatten(),
    });
  }

  const { tenantId, organizationName, industry } = req.tenantContext!;
  const { message, history, rolePersona, model, locale } = parsed.data;

  try {
    const [
      orgRows,
      branchRows,
      productRows,
      batchRows,
      movementRows,
      supplierRows,
      poRows,
      orderRows,
      expenseRows,
      apptRows,
    ] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db.select().from(branches).where(eq(branches.tenantId, tenantId)),
      db.select().from(products).where(eq(products.tenantId, tenantId)).limit(100),
      db.select().from(inventoryBatches).where(eq(inventoryBatches.tenantId, tenantId)).limit(200),
      db
        .select({
          movementType: inventoryMovements.movementType,
          qtyDelta: inventoryMovements.qtyDelta,
          unitCost: inventoryMovements.unitCost,
          reason: inventoryMovements.reason,
        })
        .from(inventoryMovements)
        .where(eq(inventoryMovements.tenantId, tenantId))
        .orderBy(desc(inventoryMovements.createdAt))
        .limit(100),
      db.select().from(suppliers).where(eq(suppliers.tenantId, tenantId)).limit(50),
      db.select().from(purchaseOrders).where(eq(purchaseOrders.tenantId, tenantId)).limit(30),
      db.select().from(salesOrders).where(eq(salesOrders.tenantId, tenantId)).limit(50),
      db.select().from(expenses).where(eq(expenses.tenantId, tenantId)).limit(50),
      db.select().from(appointments).where(eq(appointments.tenantId, tenantId)).limit(30),
    ]);

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const stockByProd = new Map<string, number>();
    for (const b of batchRows) {
      stockByProd.set(b.productId, (stockByProd.get(b.productId) ?? 0) + b.qtyOnHand);
    }

    const lowStockItems: string[] = [];
    for (const p of productRows) {
      const qty = stockByProd.get(p.id) ?? 0;
      const evalRes = evaluateStockAlert(qty, p.reorderLevel, alertSettings);
      if (evalRes.isLowStock) {
        lowStockItems.push(
          `${p.name} (${p.sku}: ${qty}/${evalRes.effectiveThreshold} ${p.baseUnit}, ${evalRes.severity})`
        );
      }
    }

    const adjSummary = summarizeAdjustments(movementRows);
    const recentReasons = movementRows
      .filter((m) => m.reason)
      .slice(0, 5)
      .map((m) => `${m.movementType} (${m.qtyDelta}): ${m.reason}`)
      .join('; ');

    const openPOs = poRows.filter((po) => po.status !== 'received' && po.status !== 'cancelled');
    const totalRevenue = orderRows.reduce((acc, o) => acc + Number(o.grandTotal || 0), 0);
    const totalCogs = orderRows.reduce((acc, o) => acc + Number(o.cogsTotal || 0), 0);
    const totalExpenses = expenseRows.reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const grossProfit = totalRevenue - totalCogs;
    const netProfit = grossProfit - totalExpenses;

    const tenantContextSummary = [
      `Branches (${branchRows.length}): ${branchRows.map((b) => `${b.name} [${b.code}, ${b.city}]`).join(', ') || 'None'}`,
      `Catalog SKUs: ${productRows.length} | Low-Stock Alerts (${lowStockItems.length}): ${lowStockItems.slice(0, 8).join('; ') || 'None'}`,
      `Stock Adjustments (${adjSummary.totalAdjustments} total): Shrinkage=${adjSummary.shrinkageUnits} units (INR ${adjSummary.shrinkageCost.toFixed(0)}), Damage/Waste=${adjSummary.damageUnits} units (INR ${adjSummary.damageCost.toFixed(0)}), Net Corrections=${adjSummary.correctionNetUnits} units (INR ${adjSummary.correctionNetCost.toFixed(0)})`,
      recentReasons ? `Recent Adjustment Audit Reasons: ${recentReasons}` : null,
      `Suppliers: ${supplierRows.length} active | Open Purchase Orders: ${openPOs.length}`,
      `Financial Snapshot: Revenue INR ${totalRevenue.toFixed(0)}, Gross Profit INR ${grossProfit.toFixed(0)}, Expenses INR ${totalExpenses.toFixed(0)}, Net Profit INR ${netProfit.toFixed(0)}`,
      industry !== 'grocery' ? `Clinic Appointments Logged: ${apptRows.length}` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    const reply = await runOperationalChatTurn({
      model,
      rolePersona,
      industry,
      organizationName,
      tenantContextSummary,
      history,
      message,
      locale,
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'ai.chat_turn',
      resourceType: 'ai_assistant',
      metadata: {
        rolePersona,
        model,
        historyLength: history.length,
      },
    });

    return res.json({
      reply,
      model,
      rolePersona,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    console.error('Gemini chat turn failed:', error);
    const msg = error instanceof Error ? error.message : 'Unable to generate AI response.';
    return res.status(502).json({
      error: `AI chat error: ${msg}`,
    });
  }
});
