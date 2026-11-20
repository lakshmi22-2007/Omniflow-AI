import { Router } from 'express';
import { and, asc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  aiRecommendations,
  branches,
  inventoryBatches,
  productCategories,
  products,
} from '../../db/schema.ts';
import {
  classifyBatchExpiry,
  computeClearancePrice,
  summarizeExpiringBatches,
} from '../lib/expiryMath.ts';
import { generateClearancePricingSuggestion } from '../lib/gemini.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const expiryRouter = Router();

const suggestSchema = z.object({
  locale: z.enum(['en', 'ta']).default('en'),
});

const applyClearanceSchema = z.object({
  discountPercent: z.coerce.number().min(1).max(90),
  newSellingPrice: z.coerce.number().positive(),
  recommendationId: z.string().uuid().optional().nullable(),
  reason: z.string().trim().max(240).optional().or(z.literal('')),
});

// GET /api/grocery/expiry/dashboard — List batches expiring within window (default 30 days) + KPI summary
expiryRouter.get('/dashboard', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const rawWindow = typeof req.query.windowDays === 'string' ? req.query.windowDays.trim() : '30';
  const windowDays = rawWindow === 'all' ? null : Math.max(1, Math.min(365, Number(rawWindow) || 30));
  const branchFilter = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const bucketFilter = typeof req.query.bucket === 'string' ? req.query.bucket.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    const [branchRows, batchRows] = await Promise.all([
      db
        .select({ id: branches.id, name: branches.name, code: branches.code })
        .from(branches)
        .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true)))
        .orderBy(branches.name),
      db
        .select({
          batchId: inventoryBatches.id,
          batchNo: inventoryBatches.batchNo,
          manufactureDate: inventoryBatches.manufactureDate,
          expiryDate: inventoryBatches.expiryDate,
          qtyOnHand: inventoryBatches.qtyOnHand,
          batchCostPrice: inventoryBatches.costPrice,
          batchMrp: inventoryBatches.mrp,
          branchId: branches.id,
          branchName: branches.name,
          branchCode: branches.code,
          productId: products.id,
          productName: products.name,
          sku: products.sku,
          barcode: products.barcode,
          baseUnit: products.baseUnit,
          gstRate: products.gstRate,
          currentSellingPrice: products.sellingPrice,
          productCostPrice: products.costPrice,
          productMrp: products.mrp,
          categoryName: productCategories.name,
        })
        .from(inventoryBatches)
        .innerJoin(products, eq(inventoryBatches.productId, products.id))
        .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(
          and(
            eq(inventoryBatches.tenantId, tenantId),
            gt(inventoryBatches.qtyOnHand, 0)
          )
        )
        .orderBy(asc(inventoryBatches.expiryDate)),
    ]);

    const now = new Date();
    const summary = summarizeExpiringBatches(
      batchRows.map((r) => ({
        expiryDate: r.expiryDate,
        qtyOnHand: r.qtyOnHand,
        costPrice: r.batchCostPrice ?? r.productCostPrice,
        sellingPrice: r.currentSellingPrice,
      })),
      now
    );

    const enriched = batchRows
      .filter((r) => r.expiryDate !== null)
      .map((r) => {
        const cls = classifyBatchExpiry(r.expiryDate, now);
        const unitCost = Number(r.batchCostPrice ?? r.productCostPrice);
        const unitSell = Number(r.currentSellingPrice);
        const unitMrp = Number(r.batchMrp ?? r.productMrp);
        const currentMarginPct =
          unitSell > 0 ? Number((((unitSell - unitCost) / unitSell) * 100).toFixed(1)) : 0;

        return {
          batchId: r.batchId,
          batchNo: r.batchNo,
          manufactureDate: r.manufactureDate,
          expiryDate: r.expiryDate!,
          qtyOnHand: r.qtyOnHand,
          branchId: r.branchId,
          branchName: r.branchName,
          branchCode: r.branchCode,
          productId: r.productId,
          productName: r.productName,
          sku: r.sku,
          barcode: r.barcode,
          baseUnit: r.baseUnit,
          categoryName: r.categoryName ?? 'Uncategorized',
          gstRate: Number(r.gstRate),
          costPrice: unitCost,
          sellingPrice: unitSell,
          mrp: unitMrp,
          currentMarginPct,
          costValueAtRisk: Number((r.qtyOnHand * unitCost).toFixed(2)),
          retailValueAtRisk: Number((r.qtyOnHand * unitSell).toFixed(2)),
          daysUntilExpiry: cls.daysUntilExpiry,
          bucket: cls.bucket,
          isExpired: cls.isExpired,
          isWithin30Days: cls.isWithin30Days,
        };
      })
      .filter((row) => {
        if (branchFilter && row.branchId !== branchFilter) return false;
        if (bucketFilter && row.bucket !== bucketFilter) return false;
        if (windowDays !== null && !bucketFilter) {
          // Include already-expired + expiring within windowDays
          if (row.daysUntilExpiry === null || row.daysUntilExpiry > windowDays) {
            return false;
          }
        }
        if (search) {
          const hay = `${row.productName} ${row.sku} ${row.batchNo} ${row.categoryName} ${row.branchName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.daysUntilExpiry ?? 9999) - (b.daysUntilExpiry ?? 9999));

    return res.json({
      windowDays: windowDays ?? 'all',
      branches: branchRows,
      summary,
      batches: enriched,
    });
  } catch (error) {
    console.error('Failed to load batch expiry dashboard:', error);
    return res.status(500).json({ error: 'Unable to load batch & expiry dashboard.' });
  }
});

// POST /api/grocery/expiry/batches/:id/clearance-suggestion — Gemini AI clearance pricing suggestion
expiryRouter.post(
  '/batches/:id/clearance-suggestion',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const parsed = suggestSchema.safeParse(req.body ?? {});
    const locale = parsed.success ? parsed.data.locale : 'en';
    const tenantId = req.tenantContext!.tenantId;
    const batchId = String(req.params.id);

    try {
      const [row] = await db
        .select({
          batchId: inventoryBatches.id,
          batchNo: inventoryBatches.batchNo,
          expiryDate: inventoryBatches.expiryDate,
          qtyOnHand: inventoryBatches.qtyOnHand,
          batchCostPrice: inventoryBatches.costPrice,
          batchMrp: inventoryBatches.mrp,
          branchId: branches.id,
          branchName: branches.name,
          productId: products.id,
          productName: products.name,
          sku: products.sku,
          baseUnit: products.baseUnit,
          gstRate: products.gstRate,
          sellingPrice: products.sellingPrice,
          productCostPrice: products.costPrice,
          productMrp: products.mrp,
          categoryName: productCategories.name,
        })
        .from(inventoryBatches)
        .innerJoin(products, eq(inventoryBatches.productId, products.id))
        .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(and(eq(inventoryBatches.id, batchId), eq(inventoryBatches.tenantId, tenantId)))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'Inventory batch not found for this tenant.' });
      }
      if (!row.expiryDate) {
        return res.status(400).json({ error: 'This batch does not have an expiry date configured.' });
      }
      if (row.qtyOnHand <= 0) {
        return res.status(400).json({ error: 'This batch has zero units remaining on hand.' });
      }

      const cls = classifyBatchExpiry(row.expiryDate);
      if (cls.isExpired || (cls.daysUntilExpiry !== null && cls.daysUntilExpiry < 0)) {
        return res.status(400).json({
          error:
            'Food safety policy prohibits clearance pricing on already-expired batches. Record an expiry write-off in Stock Adjustments instead.',
        });
      }

      const unitCost = Number(row.batchCostPrice ?? row.productCostPrice);
      const currentSellingPrice = Number(row.sellingPrice);
      const mrp = Number(row.batchMrp ?? row.productMrp);
      const daysUntilExpiry = cls.daysUntilExpiry ?? 30;

      const suggestion = await generateClearancePricingSuggestion({
        organizationName: req.tenantContext!.organizationName,
        productName: row.productName,
        sku: row.sku,
        categoryName: row.categoryName ?? 'Grocery',
        branchName: row.branchName,
        batchNo: row.batchNo,
        expiryDate: row.expiryDate,
        daysUntilExpiry,
        qtyOnHand: row.qtyOnHand,
        baseUnit: row.baseUnit,
        costPrice: unitCost,
        currentSellingPrice,
        mrp,
        gstRate: Number(row.gstRate),
        locale,
      });

      const financialImpact = computeClearancePrice({
        currentSellingPrice,
        costPrice: unitCost,
        discountPercent: suggestion.recommendedDiscountPercent,
        qtyOnHand: row.qtyOnHand,
      });

      const [savedRec] = await db
        .insert(aiRecommendations)
        .values({
          tenantId,
          branchId: row.branchId,
          domain: 'grocery',
          category: 'expiry_guard',
          title: `Clearance ${suggestion.recommendedDiscountPercent}% off: ${row.productName} (${row.batchNo})`,
          rationale: suggestion.rationale,
          impactEstimate: `Recover INR ${financialImpact.recoverableRevenue.toFixed(0)} vs INR ${financialImpact.costAtRisk.toFixed(0)} cost at risk (${daysUntilExpiry}d to expiry)`,
          requiresHumanApproval: true,
          approvalStatus: 'pending',
          payloadJson: {
            batchId: row.batchId,
            productId: row.productId,
            batchNo: row.batchNo,
            recommendedDiscountPercent: suggestion.recommendedDiscountPercent,
            suggestedClearancePrice: financialImpact.discountedPrice,
            merchandisingActions: suggestion.merchandisingActions,
            safetyDisclaimer: suggestion.safetyNote,
          },
        })
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'expiry.clearance_suggested',
        resourceType: 'inventory_batch',
        resourceId: row.batchId,
        metadata: {
          sku: row.sku,
          batchNo: row.batchNo,
          daysUntilExpiry,
          recommendedDiscountPercent: suggestion.recommendedDiscountPercent,
          suggestedClearancePrice: financialImpact.discountedPrice,
          recommendationId: savedRec.id,
        },
      });

      return res.json({
        recommendationId: savedRec.id,
        batch: {
          batchId: row.batchId,
          batchNo: row.batchNo,
          productId: row.productId,
          productName: row.productName,
          sku: row.sku,
          branchName: row.branchName,
          expiryDate: row.expiryDate,
          daysUntilExpiry,
          qtyOnHand: row.qtyOnHand,
          baseUnit: row.baseUnit,
          costPrice: unitCost,
          currentSellingPrice,
          mrp,
        },
        suggestion: {
          ...suggestion,
          suggestedClearancePrice: financialImpact.discountedPrice,
        },
        financialImpact,
      });
    } catch (error: unknown) {
      console.error('Clearance suggestion generation failed:', error);
      const msg = error instanceof Error ? error.message : 'Unable to generate clearance suggestion.';
      return res.status(502).json({ error: `AI clearance service error: ${msg}` });
    }
  }
);

// POST /api/grocery/expiry/batches/:id/apply-clearance — Manager-approved discount pricing update
expiryRouter.post(
  '/batches/:id/apply-clearance',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const parsed = applyClearanceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid clearance discount percentage and positive clearance selling price.',
        details: parsed.error.flatten(),
      });
    }

    const tenantId = req.tenantContext!.tenantId;
    const batchId = String(req.params.id);
    const { discountPercent, newSellingPrice, recommendationId, reason } = parsed.data;

    try {
      const result = await db.transaction(async (tx) => {
        const [batchRow] = await tx
          .select({
            batchId: inventoryBatches.id,
            batchNo: inventoryBatches.batchNo,
            expiryDate: inventoryBatches.expiryDate,
            qtyOnHand: inventoryBatches.qtyOnHand,
            productId: products.id,
            productName: products.name,
            sku: products.sku,
            previousSellingPrice: products.sellingPrice,
            costPrice: products.costPrice,
          })
          .from(inventoryBatches)
          .innerJoin(products, eq(inventoryBatches.productId, products.id))
          .where(and(eq(inventoryBatches.id, batchId), eq(inventoryBatches.tenantId, tenantId)))
          .limit(1);

        if (!batchRow) {
          throw new Error('NOT_FOUND:Inventory batch not found.');
        }

        const cls = classifyBatchExpiry(batchRow.expiryDate);
        if (cls.isExpired) {
          throw new Error(
            'VALIDATION:Cannot apply clearance pricing to an already-expired batch. Log a write-off instead.'
          );
        }

        const prevPrice = Number(batchRow.previousSellingPrice);
        const [updatedProd] = await tx
          .update(products)
          .set({
            sellingPrice: newSellingPrice.toFixed(2),
            updatedAt: new Date(),
          })
          .where(and(eq(products.id, batchRow.productId), eq(products.tenantId, tenantId)))
          .returning();

        if (recommendationId) {
          await tx
            .update(aiRecommendations)
            .set({
              approvalStatus: 'approved',
              approvedByUserId: req.dbUser!.id,
              approvedAt: new Date(),
            })
            .where(
              and(
                eq(aiRecommendations.id, recommendationId),
                eq(aiRecommendations.tenantId, tenantId)
              )
            );
        }

        return {
          product: updatedProd,
          batchNo: batchRow.batchNo,
          previousSellingPrice: prevPrice,
          newSellingPrice,
          discountPercent,
        };
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'expiry.clearance_price_applied',
        resourceType: 'product',
        resourceId: result.product.id,
        metadata: {
          sku: result.product.sku,
          batchNo: result.batchNo,
          previousSellingPrice: result.previousSellingPrice,
          newSellingPrice: result.newSellingPrice,
          discountPercent: result.discountPercent,
          recommendationId: recommendationId ?? null,
          reason: reason || `Approved ${result.discountPercent}% clearance pricing for near-expiry batch ${result.batchNo}`,
        },
      });

      return res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to apply clearance pricing.';
      if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ error: msg.slice(10) });
      if (msg.startsWith('VALIDATION:')) return res.status(400).json({ error: msg.slice(11) });
      console.error('Apply clearance pricing failed:', error);
      return res.status(500).json({ error: 'Unable to apply clearance discount price.' });
    }
  }
);
