import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  branches,
  groceryCustomers,
  inventoryBatches,
  inventoryMovements,
  notifications,
  organizations,
  productCategories,
  products,
  productVariants,
  salesOrders,
} from '../../db/schema.ts';
import {
  evaluateStockAlert,
  extractLowStockSettings,
} from '../lib/inventoryMath.ts';
import {
  calculatePointsEarned,
  extractLoyaltySettings,
} from '../lib/loyaltyMath.ts';
import {
  allocateFefoBatches,
  calculatePosLine,
  calculatePosTotals,
  normalizeScannedBarcode,
} from '../lib/posMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const posRouter = Router();

const checkoutSchema = z.object({
  branchId: z.string().uuid(),
  customerId: z.string().uuid().optional().nullable(),
  paymentMethod: z.enum(['upi', 'cash', 'card', 'mixed']).default('upi'),
  billDiscount: z.coerce.number().min(0).default(0),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        variantId: z.string().uuid().optional().nullable(),
        qty: z.coerce.number().int().positive(),
        unitPrice: z.coerce.number().min(0).optional(),
        discountPercent: z.coerce.number().min(0).max(100).default(0),
      })
    )
    .min(1),
});

// GET /api/grocery/pos/bootstrap — Load POS branches, catalog items with barcodes, customers, and recent receipts
posRouter.get('/bootstrap', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;

  try {
    const [
      orgRows,
      branchRows,
      categoryRows,
      productRows,
      variantRows,
      batchRows,
      customerRows,
      recentOrders,
    ] = await Promise.all([
      db
        .select({
          name: organizations.name,
          gstin: organizations.gstin,
          settingsJson: organizations.settingsJson,
        })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db
        .select()
        .from(branches)
        .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true)))
        .orderBy(branches.name),
      db
        .select({ id: productCategories.id, name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.tenantId, tenantId)),
      db
        .select()
        .from(products)
        .where(and(eq(products.tenantId, tenantId), eq(products.isActive, true)))
        .orderBy(products.name),
      db
        .select()
        .from(productVariants)
        .where(and(eq(productVariants.tenantId, tenantId), eq(productVariants.isActive, true))),
      db
        .select()
        .from(inventoryBatches)
        .where(eq(inventoryBatches.tenantId, tenantId)),
      db
        .select()
        .from(groceryCustomers)
        .where(eq(groceryCustomers.tenantId, tenantId))
        .orderBy(desc(groceryCustomers.loyaltyPoints))
        .limit(100),
      db
        .select({
          id: salesOrders.id,
          orderNo: salesOrders.orderNo,
          branchId: salesOrders.branchId,
          customerId: salesOrders.customerId,
          channel: salesOrders.channel,
          status: salesOrders.status,
          subtotal: salesOrders.subtotal,
          taxTotal: salesOrders.taxTotal,
          discountTotal: salesOrders.discountTotal,
          grandTotal: salesOrders.grandTotal,
          cogsTotal: salesOrders.cogsTotal,
          paymentMethod: salesOrders.paymentMethod,
          createdAt: salesOrders.createdAt,
        })
        .from(salesOrders)
        .where(eq(salesOrders.tenantId, tenantId))
        .orderBy(desc(salesOrders.createdAt))
        .limit(25),
    ]);

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const catMap = new Map(categoryRows.map((c) => [c.id, c.name]));

    const variantsByProduct = new Map<string, typeof variantRows>();
    for (const v of variantRows) {
      const list = variantsByProduct.get(v.productId) ?? [];
      list.push(v);
      variantsByProduct.set(v.productId, list);
    }

    const batchesByProduct = new Map<string, typeof batchRows>();
    for (const b of batchRows) {
      const list = batchesByProduct.get(b.productId) ?? [];
      list.push(b);
      batchesByProduct.set(b.productId, list);
    }

    const catalog = productRows.map((p) => {
      const pBatches = batchesByProduct.get(p.id) ?? [];
      const availableStock = pBatches.reduce((sum, b) => sum + b.qtyOnHand, 0);
      const stockByBranch: Record<string, number> = {};
      let nearestExpiry: string | null = null;

      for (const b of pBatches) {
        if (b.qtyOnHand > 0) {
          stockByBranch[b.branchId] = (stockByBranch[b.branchId] ?? 0) + b.qtyOnHand;
          if (b.expiryDate && (!nearestExpiry || b.expiryDate < nearestExpiry)) {
            nearestExpiry = b.expiryDate;
          }
        }
      }

      const evalRes = evaluateStockAlert(availableStock, p.reorderLevel, alertSettings);

      return {
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        brand: p.brand,
        hsnCode: p.hsnCode,
        categoryName: p.categoryId ? (catMap.get(p.categoryId) ?? 'Uncategorized') : 'Uncategorized',
        baseUnit: p.baseUnit,
        gstRate: Number(p.gstRate),
        costPrice: Number(p.costPrice),
        sellingPrice: Number(p.sellingPrice),
        mrp: Number(p.mrp),
        availableStock,
        stockByBranch,
        nearestExpiry,
        isLowStock: evalRes.isLowStock,
        stockSeverity: evalRes.severity,
        variants: (variantsByProduct.get(p.id) ?? []).map((v) => ({
          id: v.id,
          variantName: v.variantName,
          sku: v.sku,
          barcode: v.barcode,
          unitName: v.unitName,
          conversionFactorToBase: Number(v.conversionFactorToBase),
          costPrice: Number(v.costPrice),
          sellingPrice: Number(v.sellingPrice),
          mrp: Number(v.mrp),
        })),
      };
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    const todayOrders = recentOrders.filter(
      (o) => new Date(o.createdAt).toISOString().slice(0, 10) === todayIso
    );
    const todayRevenue = todayOrders.reduce((s, o) => s + Number(o.grandTotal || 0), 0);
    const todaySubtotal = todayOrders.reduce((s, o) => s + Number(o.subtotal || 0), 0);
    const todayCogs = todayOrders.reduce((s, o) => s + Number(o.cogsTotal || 0), 0);

    const loyaltySettings = extractLoyaltySettings(orgRows[0]?.settingsJson);

    return res.json({
      organization: {
        name: orgRows[0]?.name ?? req.tenantContext!.organizationName,
        gstin: orgRows[0]?.gstin ?? null,
      },
      loyaltySettings,
      branches: branchRows,
      customers: customerRows,
      catalog,
      recentOrders,
      stats: {
        ordersToday: todayOrders.length,
        revenueToday: Number(todayRevenue.toFixed(2)),
        grossProfitToday: Number((todaySubtotal - todayCogs).toFixed(2)),
        totalPosOrders: recentOrders.length,
      },
    });
  } catch (error) {
    console.error('POS bootstrap failed:', error);
    return res.status(500).json({ error: 'Unable to initialize POS terminal data.' });
  }
});

// GET /api/grocery/pos/lookup?code=<barcode_or_sku>&branchId=<optional>
// Automatically resolves scanned barcode or SKU against tenant products & product variants
posRouter.get('/lookup', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const rawCode = typeof req.query.code === 'string' ? req.query.code : '';
  const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const code = normalizeScannedBarcode(rawCode);

  if (!code) {
    return res.status(400).json({ error: 'Scanned barcode or SKU code is required.' });
  }

  try {
    const [orgRows, variantRows, productRows] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.tenantId, tenantId),
            eq(productVariants.isActive, true),
            sql`(${productVariants.barcode} = ${code} OR LOWER(${productVariants.sku}) = LOWER(${code}))`
          )
        )
        .limit(1),
      db
        .select()
        .from(products)
        .where(
          and(
            eq(products.tenantId, tenantId),
            eq(products.isActive, true),
            sql`(${products.barcode} = ${code} OR LOWER(${products.sku}) = LOWER(${code}))`
          )
        )
        .limit(1),
    ]);

    let matchedProduct = productRows[0] ?? null;
    const matchedVariant = variantRows[0] ?? null;

    if (!matchedProduct && matchedVariant) {
      const [parentProd] = await db
        .select()
        .from(products)
        .where(and(eq(products.id, matchedVariant.productId), eq(products.tenantId, tenantId)))
        .limit(1);
      matchedProduct = parentProd ?? null;
    }

    if (!matchedProduct) {
      return res.status(404).json({
        error: `No catalog product or variant matched barcode "${code}".`,
        scannedCode: code,
      });
    }

    const [catRows, batchRows, allVariants] = await Promise.all([
      matchedProduct.categoryId
        ? db
            .select({ name: productCategories.name })
            .from(productCategories)
            .where(eq(productCategories.id, matchedProduct.categoryId))
            .limit(1)
        : Promise.resolve([]),
      db
        .select()
        .from(inventoryBatches)
        .where(
          and(
            eq(inventoryBatches.tenantId, tenantId),
            eq(inventoryBatches.productId, matchedProduct.id)
          )
        ),
      db
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.tenantId, tenantId),
            eq(productVariants.productId, matchedProduct.id),
            eq(productVariants.isActive, true)
          )
        ),
    ]);

    const availableStock = batchRows.reduce((s, b) => s + b.qtyOnHand, 0);
    const branchStock = branchId
      ? batchRows.filter((b) => b.branchId === branchId).reduce((s, b) => s + b.qtyOnHand, 0)
      : availableStock;
    const stockedWithExpiry = batchRows
      .filter((b) => b.qtyOnHand > 0 && b.expiryDate)
      .sort((a, b) => (a.expiryDate ?? '').localeCompare(b.expiryDate ?? ''));
    const nearestExpiry = stockedWithExpiry[0]?.expiryDate ?? null;

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const evalRes = evaluateStockAlert(availableStock, matchedProduct.reorderLevel, alertSettings);

    return res.json({
      matchType: matchedVariant ? 'variant' : 'product',
      scannedCode: code,
      item: {
        productId: matchedProduct.id,
        variantId: matchedVariant?.id ?? null,
        name: matchedProduct.name,
        variantName: matchedVariant?.variantName ?? null,
        brand: matchedProduct.brand,
        sku: matchedVariant?.sku ?? matchedProduct.sku,
        barcode: matchedVariant?.barcode ?? matchedProduct.barcode ?? code,
        categoryName: catRows[0]?.name ?? 'Uncategorized',
        hsnCode: matchedProduct.hsnCode,
        unitName: matchedVariant?.unitName ?? matchedProduct.baseUnit,
        baseUnit: matchedProduct.baseUnit,
        conversionFactorToBase: matchedVariant
          ? Number(matchedVariant.conversionFactorToBase)
          : 1,
        gstRate: Number(matchedProduct.gstRate),
        costPrice: matchedVariant
          ? Number(matchedVariant.costPrice)
          : Number(matchedProduct.costPrice),
        sellingPrice: matchedVariant
          ? Number(matchedVariant.sellingPrice)
          : Number(matchedProduct.sellingPrice),
        mrp: matchedVariant ? Number(matchedVariant.mrp) : Number(matchedProduct.mrp),
        availableStock,
        branchStock,
        nearestExpiry,
        isLowStock: evalRes.isLowStock,
        stockSeverity: evalRes.severity,
        variants: allVariants.map((v) => ({
          id: v.id,
          variantName: v.variantName,
          sku: v.sku,
          barcode: v.barcode,
          unitName: v.unitName,
          conversionFactorToBase: Number(v.conversionFactorToBase),
          costPrice: Number(v.costPrice),
          sellingPrice: Number(v.sellingPrice),
          mrp: Number(v.mrp),
        })),
      },
    });
  } catch (error) {
    console.error('POS barcode lookup failed:', error);
    return res.status(500).json({ error: 'Unable to look up scanned barcode.' });
  }
});

// POST /api/grocery/pos/checkout — Atomic GST POS billing with FEFO batch stock deduction
posRouter.post('/checkout', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid POS checkout payload.',
      details: parsed.error.flatten(),
    });
  }

  const tenantId = req.tenantContext!.tenantId;
  const d = parsed.data;

  try {
    const result = await db.transaction(async (tx) => {
      const [branchRow] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.id, d.branchId), eq(branches.tenantId, tenantId)))
        .limit(1);

      if (!branchRow) {
        throw new Error('NOT_FOUND:Selected POS branch was not found.');
      }

      const [orgRow] = await tx
        .select({
          name: organizations.name,
          gstin: organizations.gstin,
          settingsJson: organizations.settingsJson,
        })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1);

      const alertSettings = extractLowStockSettings(orgRow?.settingsJson);
      const orderNo = `POS-${branchRow.code}-${Date.now().toString().slice(-6)}`;

      const lineComputations = [];
      const receiptLines = [];
      const lowStockAlerts: Array<{
        productId: string;
        productName: string;
        sku: string;
        remainingStock: number;
        threshold: number;
        severity: string;
      }> = [];

      for (const reqItem of d.items) {
        const [prod] = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, reqItem.productId), eq(products.tenantId, tenantId)))
          .limit(1);

        if (!prod) {
          throw new Error('NOT_FOUND:One or more scanned products do not exist in this tenant.');
        }

        let variant = null;
        if (reqItem.variantId) {
          const [vRow] = await tx
            .select()
            .from(productVariants)
            .where(
              and(
                eq(productVariants.id, reqItem.variantId),
                eq(productVariants.tenantId, tenantId),
                eq(productVariants.productId, prod.id)
              )
            )
            .limit(1);
          if (!vRow) {
            throw new Error(`NOT_FOUND:Variant not found for ${prod.name}.`);
          }
          variant = vRow;
        }

        const unitPrice =
          reqItem.unitPrice !== undefined
            ? reqItem.unitPrice
            : variant
              ? Number(variant.sellingPrice)
              : Number(prod.sellingPrice);
        const unitCost = variant ? Number(variant.costPrice) : Number(prod.costPrice);
        const conversionFactor = variant ? Number(variant.conversionFactorToBase) : 1;
        const unitName = variant ? variant.unitName : prod.baseUnit;

        const computed = calculatePosLine({
          qty: reqItem.qty,
          unitPrice,
          unitCost,
          gstRate: Number(prod.gstRate),
          conversionFactor,
          discountPercent: reqItem.discountPercent,
        });

        const batches = await tx
          .select()
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.tenantId, tenantId),
              eq(inventoryBatches.productId, prod.id)
            )
          );

        const allocations = allocateFefoBatches(
          batches.map((b) => ({
            id: b.id,
            branchId: b.branchId,
            batchNo: b.batchNo,
            expiryDate: b.expiryDate,
            qtyOnHand: b.qtyOnHand,
            costPrice: b.costPrice,
          })),
          computed.baseUnitsRequired,
          d.branchId
        );

        for (const alloc of allocations) {
          await tx
            .update(inventoryBatches)
            .set({ qtyOnHand: alloc.remainingQty, updatedAt: new Date() })
            .where(eq(inventoryBatches.id, alloc.batchId));

          await tx.insert(inventoryMovements).values({
            tenantId,
            branchId: alloc.branchId,
            productId: prod.id,
            batchId: alloc.batchId,
            movementType: 'sale_out',
            qtyDelta: -alloc.deductQty,
            unitUsed: unitName,
            convertedBaseQty: (-alloc.deductQty).toFixed(4),
            unitCost: alloc.unitCost.toFixed(2),
            reason: `POS sale ${orderNo}`,
            referenceNo: orderNo,
            createdByUserId: req.dbUser!.id,
          });
        }

        // Re-check remaining tenant stock for low-stock notification
        const postBatches = await tx
          .select({ qtyOnHand: inventoryBatches.qtyOnHand })
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.tenantId, tenantId),
              eq(inventoryBatches.productId, prod.id)
            )
          );
        const postTotal = postBatches.reduce((sum, b) => sum + b.qtyOnHand, 0);
        const stockEval = evaluateStockAlert(postTotal, prod.reorderLevel, alertSettings);

        if (stockEval.isLowStock) {
          lowStockAlerts.push({
            productId: prod.id,
            productName: prod.name,
            sku: prod.sku,
            remainingStock: postTotal,
            threshold: stockEval.effectiveThreshold,
            severity: stockEval.severity,
          });

          await tx.insert(notifications).values({
            tenantId,
            userId: req.dbUser!.id,
            channel: 'in_app',
            title:
              stockEval.severity === 'out_of_stock'
                ? `Out of Stock Alert: ${prod.name}`
                : `Low Stock Alert: ${prod.name}`,
            body: `POS order ${orderNo} reduced ${prod.sku} to ${postTotal} ${prod.baseUnit} (threshold: ${stockEval.effectiveThreshold} ${prod.baseUnit}).`,
            severity:
              stockEval.severity === 'out_of_stock' || stockEval.severity === 'critical'
                ? 'critical'
                : 'warning',
          });
        }

        lineComputations.push(computed);
        receiptLines.push({
          productId: prod.id,
          name: variant ? `${prod.name} (${variant.variantName})` : prod.name,
          sku: variant?.sku ?? prod.sku,
          hsnCode: prod.hsnCode,
          unitName,
          qty: reqItem.qty,
          unitPrice,
          gstRate: computed.gstRate,
          taxableAmount: computed.taxableAmount,
          cgstAmount: computed.cgstAmount,
          sgstAmount: computed.sgstAmount,
          taxAmount: computed.taxAmount,
          lineTotal: computed.lineTotal,
        });
      }

      const loyaltySettings = extractLoyaltySettings(orgRow?.settingsJson);
      const totals = calculatePosTotals(lineComputations, d.billDiscount);

      let customerName: string | null = null;
      let earnedPoints = calculatePointsEarned(totals.grandTotal, 0, loyaltySettings);

      if (d.customerId) {
        const [cust] = await tx
          .select()
          .from(groceryCustomers)
          .where(and(eq(groceryCustomers.id, d.customerId), eq(groceryCustomers.tenantId, tenantId)))
          .limit(1);

        if (cust) {
          customerName = cust.fullName;
          earnedPoints = calculatePointsEarned(
            totals.grandTotal,
            cust.loyaltyPoints,
            loyaltySettings
          );
          if (earnedPoints > 0) {
            await tx
              .update(groceryCustomers)
              .set({ loyaltyPoints: cust.loyaltyPoints + earnedPoints })
              .where(eq(groceryCustomers.id, cust.id));
          }
        }
      }

      totals.loyaltyPointsEarned = earnedPoints;

      const [createdOrder] = await tx
        .insert(salesOrders)
        .values({
          tenantId,
          branchId: d.branchId,
          customerId: d.customerId ?? null,
          orderNo,
          channel: 'pos',
          status: 'completed',
          subtotal: totals.subtotal.toFixed(2),
          taxTotal: totals.taxTotal.toFixed(2),
          discountTotal: totals.discountTotal.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          cogsTotal: totals.cogsTotal.toFixed(2),
          paymentMethod: d.paymentMethod,
          createdByUserId: req.dbUser!.id,
        })
        .returning();

      return {
        order: createdOrder,
        receipt: {
          orderNo,
          organizationName: orgRow?.name ?? req.tenantContext!.organizationName,
          gstin: orgRow?.gstin ?? null,
          branchName: branchRow.name,
          branchCode: branchRow.code,
          customerName: customerName ?? 'Walk-in Customer',
          paymentMethod: d.paymentMethod,
          createdAt: createdOrder.createdAt,
          lines: receiptLines,
          totals,
        },
        lowStockAlerts,
      };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'pos.order_completed',
      resourceType: 'sales_order',
      resourceId: result.order.id,
      metadata: {
        orderNo: result.order.orderNo,
        itemCount: d.items.length,
        grandTotal: result.receipt.totals.grandTotal,
        grossProfit: result.receipt.totals.grossProfit,
        paymentMethod: d.paymentMethod,
      },
    });

    return res.status(201).json(result);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'POS checkout failed.';
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ error: msg.slice(10) });
    if (msg.startsWith('INSUFFICIENT_STOCK:')) return res.status(409).json({ error: msg.slice(19) });
    console.error('POS checkout failed:', error);
    return res.status(500).json({ error: 'Unable to complete POS sale.' });
  }
});
