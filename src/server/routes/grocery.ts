import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  branches,
  inventoryBatches,
  inventoryMovements,
  notifications,
  organizations,
  productCategories,
  products,
  productVariants,
  unitConversions,
  users,
} from '../../db/schema.ts';
import { type AuthRequest, recordAuditLog, requireAuth, requireTenant } from '../middleware/auth.ts';
import {
  computeConvertedBaseQty,
  evaluateStockAlert,
  extractLowStockSettings,
  isDeductionMovement,
  requiresAuditReason,
  summarizeAdjustments,
} from '../lib/inventoryMath.ts';

export const groceryRouter = Router();

const categorySchema = z.object({
  name: z.string().min(2).max(100),
  parentId: z.string().uuid().optional().nullable(),
  description: z.string().max(240).optional().or(z.literal('')),
  hsnPrefix: z.string().max(12).optional().or(z.literal('')),
  defaultGstRate: z.coerce.number().min(0).max(28),
  isActive: z.boolean().optional(),
});

const productSchema = z.object({
  categoryId: z.string().uuid().optional().nullable(),
  sku: z.string().min(2).max(40),
  barcode: z.string().max(40).optional().or(z.literal('')),
  name: z.string().min(2).max(140),
  brand: z.string().max(80).optional().or(z.literal('')),
  description: z.string().max(300).optional().or(z.literal('')),
  hsnCode: z.string().max(16).optional().or(z.literal('')),
  baseUnit: z.enum(['kg', 'g', 'ltr', 'ml', 'pcs', 'pack', 'dozen', 'box', 'case']),
  gstRate: z.coerce.number().min(0).max(28),
  costPrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  mrp: z.coerce.number().min(0),
  reorderLevel: z.coerce.number().int().min(0).default(15),
  trackExpiry: z.boolean().default(true),
  isActive: z.boolean().default(true),
  // Optional opening stock batch on product creation
  openingBranchId: z.string().uuid().optional().nullable(),
  openingQty: z.coerce.number().int().min(0).optional(),
  openingBatchNo: z.string().max(40).optional().or(z.literal('')),
  openingExpiryDate: z.string().optional().or(z.literal('')),
});

const productUpdateSchema = productSchema.partial();

const variantSchema = z.object({
  variantName: z.string().min(2).max(100),
  sku: z.string().min(2).max(40),
  barcode: z.string().max(40).optional().or(z.literal('')),
  unitName: z.string().min(1).max(30),
  conversionFactorToBase: z.coerce.number().positive(),
  costPrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  mrp: z.coerce.number().min(0),
});

const conversionSchema = z.object({
  productId: z.string().uuid().optional().nullable(),
  fromUnit: z.string().min(1).max(30),
  toUnit: z.string().min(1).max(30),
  multiplier: z.coerce.number().positive(),
  notes: z.string().max(180).optional().or(z.literal('')),
});

const stockAdjustmentSchema = z
  .object({
    branchId: z.string().uuid(),
    productId: z.string().uuid(),
    batchId: z.string().uuid().optional().nullable(),
    movementType: z.enum([
      'opening',
      'purchase_in',
      'adjustment_in',
      'adjustment_out',
      'damage_waste',
      'shrinkage',
    ]),
    quantity: z.coerce.number().positive(),
    unitUsed: z.string().min(1).max(30),
    conversionMultiplier: z.coerce.number().positive().default(1),
    batchNo: z.string().max(40).optional().or(z.literal('')),
    manufactureDate: z.string().optional().or(z.literal('')),
    expiryDate: z.string().optional().or(z.literal('')),
    unitCost: z.coerce.number().min(0).optional(),
    mrp: z.coerce.number().min(0).optional(),
    reason: z.string().max(240).optional().or(z.literal('')),
    referenceNo: z.string().max(60).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (requiresAuditReason(data.movementType)) {
      const trimmed = (data.reason ?? '').trim();
      if (trimmed.length < 5) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reason'],
          message: 'An audit reason (at least 5 characters) is mandatory for shrinkage, damage, and stock corrections.',
        });
      }
    }
  });

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

// ============================================================================
// CATEGORIES CRUD
// ============================================================================

groceryRouter.get('/categories', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const [categories, productCounts] = await Promise.all([
      db
        .select()
        .from(productCategories)
        .where(eq(productCategories.tenantId, tenantId))
        .orderBy(productCategories.name),
      db
        .select({
          categoryId: products.categoryId,
          count: sql<number>`count(*)::int`,
        })
        .from(products)
        .where(eq(products.tenantId, tenantId))
        .groupBy(products.categoryId),
    ]);

    const countMap = new Map<string, number>();
    for (const row of productCounts) {
      if (row.categoryId) countMap.set(row.categoryId, row.count);
    }

    const enriched = categories.map((cat) => ({
      ...cat,
      productCount: countMap.get(cat.id) ?? 0,
    }));

    return res.json({ categories: enriched });
  } catch (error) {
    console.error('Failed to fetch categories:', error);
    return res.status(500).json({ error: 'Unable to load product categories.' });
  }
});

groceryRouter.post('/categories', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid category fields.', details: parsed.error.flatten() });
  }
  const tenantId = req.tenantContext!.tenantId;
  const slug = `${toSlug(parsed.data.name) || 'category'}-${Date.now().toString(36).slice(-4)}`;

  try {
    const [created] = await db
      .insert(productCategories)
      .values({
        tenantId,
        parentId: parsed.data.parentId ?? null,
        name: parsed.data.name.trim(),
        slug,
        description: parsed.data.description || null,
        hsnPrefix: parsed.data.hsnPrefix || null,
        defaultGstRate: parsed.data.defaultGstRate.toFixed(2),
        isActive: parsed.data.isActive ?? true,
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'category.created',
      resourceType: 'product_category',
      resourceId: created.id,
      metadata: { name: created.name, defaultGstRate: created.defaultGstRate },
    });

    return res.status(201).json({ category: created });
  } catch (error) {
    console.error('Create category failed:', error);
    return res.status(500).json({ error: 'Unable to create category.' });
  }
});

groceryRouter.patch('/categories/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid category update payload.' });
  }
  const tenantId = req.tenantContext!.tenantId;
  const categoryId = String(req.params.id);

  try {
    const patch: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
    if (parsed.data.parentId !== undefined) patch.parentId = parsed.data.parentId;
    if (parsed.data.description !== undefined) patch.description = parsed.data.description || null;
    if (parsed.data.hsnPrefix !== undefined) patch.hsnPrefix = parsed.data.hsnPrefix || null;
    if (parsed.data.defaultGstRate !== undefined) {
      patch.defaultGstRate = parsed.data.defaultGstRate.toFixed(2);
    }
    if (parsed.data.isActive !== undefined) patch.isActive = parsed.data.isActive;

    const updated = await db
      .update(productCategories)
      .set(patch)
      .where(and(eq(productCategories.id, categoryId), eq(productCategories.tenantId, tenantId)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Category not found in this organization.' });
    }

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'category.updated',
      resourceType: 'product_category',
      resourceId: categoryId,
      metadata: patch,
    });

    return res.json({ category: updated[0] });
  } catch (error) {
    console.error('Update category failed:', error);
    return res.status(500).json({ error: 'Unable to update category.' });
  }
});

groceryRouter.delete('/categories/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const categoryId = String(req.params.id);

  try {
    const deleted = await db
      .delete(productCategories)
      .where(and(eq(productCategories.id, categoryId), eq(productCategories.tenantId, tenantId)))
      .returning();

    if (!deleted.length) {
      return res.status(404).json({ error: 'Category not found.' });
    }

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'category.deleted',
      resourceType: 'product_category',
      resourceId: categoryId,
      metadata: { name: deleted[0].name },
    });

    return res.json({ deleted: deleted[0] });
  } catch (error) {
    console.error('Delete category failed:', error);
    return res.status(500).json({ error: 'Unable to delete category.' });
  }
});

// ============================================================================
// PRODUCTS & VARIANTS CRUD
// ============================================================================

groceryRouter.get('/products', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const branchFilter = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : null;

  try {
    const [orgRow, productRows, categoryRows, variantRows, batchRows, branchRows] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db
        .select()
        .from(products)
        .where(eq(products.tenantId, tenantId))
        .orderBy(desc(products.createdAt)),
      db.select().from(productCategories).where(eq(productCategories.tenantId, tenantId)),
      db
        .select()
        .from(productVariants)
        .where(eq(productVariants.tenantId, tenantId))
        .orderBy(productVariants.variantName),
      db
        .select()
        .from(inventoryBatches)
        .where(
          branchFilter
            ? and(eq(inventoryBatches.tenantId, tenantId), eq(inventoryBatches.branchId, branchFilter))
            : eq(inventoryBatches.tenantId, tenantId)
        )
        .orderBy(inventoryBatches.expiryDate),
      db.select().from(branches).where(eq(branches.tenantId, tenantId)),
    ]);

    const alertSettings = extractLowStockSettings(orgRow[0]?.settingsJson);
    const catMap = new Map(categoryRows.map((c) => [c.id, c.name]));
    const branchMap = new Map(branchRows.map((b) => [b.id, { name: b.name, code: b.code }]));
    const nowMs = Date.now();
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

    let totalUnits = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let criticalLowCount = 0;
    let expiringSoonCount = 0;
    let totalCostValuation = 0;

    const enriched = productRows.map((p) => {
      const pVariants = variantRows.filter((v) => v.productId === p.id);
      const pBatches = batchRows
        .filter((b) => b.productId === p.id)
        .map((b) => ({
          ...b,
          branchName: branchMap.get(b.branchId)?.name ?? 'Branch',
          branchCode: branchMap.get(b.branchId)?.code ?? '',
        }));

      const totalStock = pBatches.reduce((sum, b) => sum + b.qtyOnHand, 0);
      const stockCostValue = pBatches.reduce(
        (sum, b) => sum + b.qtyOnHand * Number(b.costPrice || p.costPrice),
        0
      );
      const expiringBatches = pBatches.filter((b) => {
        if (!b.expiryDate || b.qtyOnHand <= 0) return false;
        const diff = new Date(b.expiryDate).getTime() - nowMs;
        return diff <= fourteenDaysMs;
      });

      const alert = evaluateStockAlert(totalStock, p.reorderLevel, alertSettings);

      totalUnits += totalStock;
      totalCostValuation += stockCostValue;
      if (alert.isLowStock) lowStockCount += 1;
      if (alert.severity === 'out_of_stock') outOfStockCount += 1;
      if (alert.severity === 'critical') criticalLowCount += 1;
      if (expiringBatches.length > 0) expiringSoonCount += expiringBatches.length;

      const sell = Number(p.sellingPrice);
      const cost = Number(p.costPrice);
      const marginPct = sell > 0 ? Number((((sell - cost) / sell) * 100).toFixed(1)) : 0;

      return {
        ...p,
        categoryName: p.categoryId ? (catMap.get(p.categoryId) ?? 'Uncategorized') : 'Uncategorized',
        totalStock,
        stockCostValue: Number(stockCostValue.toFixed(2)),
        marginPct,
        isLowStock: alert.isLowStock,
        alertSeverity: alert.severity,
        effectiveThreshold: alert.effectiveThreshold,
        shortfall: alert.shortfall,
        suggestedRestockQty: alert.suggestedRestockQty,
        expiringSoonCount: expiringBatches.length,
        variants: pVariants,
        batches: pBatches,
      };
    });

    return res.json({
      products: enriched,
      branches: branchRows,
      alertSettings,
      metrics: {
        skuCount: enriched.length,
        totalUnits,
        lowStockCount,
        outOfStockCount,
        criticalLowCount,
        expiringSoonCount,
        totalCostValuation: Number(totalCostValuation.toFixed(2)),
        defaultLowStockThreshold: alertSettings.defaultLowStockThreshold,
        useGlobalThresholdFloor: alertSettings.useGlobalThresholdFloor,
      },
    });
  } catch (error) {
    console.error('Failed to load product catalog:', error);
    return res.status(500).json({ error: 'Unable to load product catalog.' });
  }
});

groceryRouter.post('/products', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid product details.', details: parsed.error.flatten() });
  }

  const tenantId = req.tenantContext!.tenantId;
  const data = parsed.data;

  try {
    const result = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(products)
        .values({
          tenantId,
          categoryId: data.categoryId ?? null,
          sku: data.sku.trim().toUpperCase(),
          barcode: data.barcode ? data.barcode.trim() : null,
          name: data.name.trim(),
          brand: data.brand ? data.brand.trim() : null,
          description: data.description ? data.description.trim() : null,
          hsnCode: data.hsnCode ? data.hsnCode.trim() : null,
          baseUnit: data.baseUnit,
          gstRate: data.gstRate.toFixed(2),
          costPrice: data.costPrice.toFixed(2),
          sellingPrice: data.sellingPrice.toFixed(2),
          mrp: data.mrp.toFixed(2),
          reorderLevel: data.reorderLevel,
          trackExpiry: data.trackExpiry,
          isActive: data.isActive,
        })
        .returning();

      let openingBatch = null;
      if (data.openingBranchId && data.openingQty && data.openingQty > 0) {
        const batchNo =
          data.openingBatchNo?.trim() || `OPEN-${created.sku.slice(0, 6)}-${Date.now().toString().slice(-4)}`;
        const [batch] = await tx
          .insert(inventoryBatches)
          .values({
            tenantId,
            branchId: data.openingBranchId,
            productId: created.id,
            batchNo,
            expiryDate: data.openingExpiryDate || null,
            qtyOnHand: data.openingQty,
            costPrice: data.costPrice.toFixed(2),
            mrp: data.mrp.toFixed(2),
          })
          .returning();
        openingBatch = batch;

        await tx.insert(inventoryMovements).values({
          tenantId,
          branchId: data.openingBranchId,
          productId: created.id,
          batchId: batch.id,
          movementType: 'opening',
          qtyDelta: data.openingQty,
          unitUsed: data.baseUnit,
          convertedBaseQty: data.openingQty.toFixed(4),
          unitCost: data.costPrice.toFixed(2),
          reason: 'Opening stock recorded during catalog creation',
          referenceNo: batchNo,
          createdByUserId: req.dbUser!.id,
        });
      }

      return { product: created, openingBatch };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'product.created',
      resourceType: 'product',
      resourceId: result.product.id,
      metadata: { sku: result.product.sku, name: result.product.name, openingQty: data.openingQty ?? 0 },
    });

    return res.status(201).json(result);
  } catch (error) {
    console.error('Create product failed:', error);
    return res.status(500).json({ error: 'Unable to create product. Ensure SKU is unique.' });
  }
});

groceryRouter.patch('/products/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = productUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid product update fields.' });
  }
  const tenantId = req.tenantContext!.tenantId;
  const productId = String(req.params.id);
  const d = parsed.data;

  try {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (d.categoryId !== undefined) patch.categoryId = d.categoryId;
    if (d.sku !== undefined) patch.sku = d.sku.trim().toUpperCase();
    if (d.barcode !== undefined) patch.barcode = d.barcode || null;
    if (d.name !== undefined) patch.name = d.name.trim();
    if (d.brand !== undefined) patch.brand = d.brand || null;
    if (d.description !== undefined) patch.description = d.description || null;
    if (d.hsnCode !== undefined) patch.hsnCode = d.hsnCode || null;
    if (d.baseUnit !== undefined) patch.baseUnit = d.baseUnit;
    if (d.gstRate !== undefined) patch.gstRate = d.gstRate.toFixed(2);
    if (d.costPrice !== undefined) patch.costPrice = d.costPrice.toFixed(2);
    if (d.sellingPrice !== undefined) patch.sellingPrice = d.sellingPrice.toFixed(2);
    if (d.mrp !== undefined) patch.mrp = d.mrp.toFixed(2);
    if (d.reorderLevel !== undefined) patch.reorderLevel = d.reorderLevel;
    if (d.trackExpiry !== undefined) patch.trackExpiry = d.trackExpiry;
    if (d.isActive !== undefined) patch.isActive = d.isActive;

    const updated = await db
      .update(products)
      .set(patch)
      .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'product.updated',
      resourceType: 'product',
      resourceId: productId,
      metadata: { sku: updated[0].sku, name: updated[0].name },
    });

    return res.json({ product: updated[0] });
  } catch (error) {
    console.error('Update product failed:', error);
    return res.status(500).json({ error: 'Unable to update product.' });
  }
});

// Fast inline per-product low-stock threshold update
const thresholdUpdateSchema = z.object({
  reorderLevel: z.coerce.number().int().min(0).max(100000),
});

groceryRouter.patch(
  '/products/:id/threshold',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const parsed = thresholdUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Threshold must be a non-negative integer.' });
    }
    const tenantId = req.tenantContext!.tenantId;
    const productId = String(req.params.id);

    try {
      const updated = await db
        .update(products)
        .set({ reorderLevel: parsed.data.reorderLevel, updatedAt: new Date() })
        .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)))
        .returning();

      if (!updated.length) {
        return res.status(404).json({ error: 'Product not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: 'product.threshold_updated',
        resourceType: 'product',
        resourceId: productId,
        metadata: { sku: updated[0].sku, reorderLevel: parsed.data.reorderLevel },
      });

      return res.json({ product: updated[0] });
    } catch (error) {
      console.error('Update threshold failed:', error);
      return res.status(500).json({ error: 'Unable to update low-stock threshold.' });
    }
  }
);

// ============================================================================
// LOW STOCK ALERTS & THRESHOLD POLICY SETTINGS
// ============================================================================

const alertSettingsSchema = z.object({
  defaultLowStockThreshold: z.coerce.number().int().min(0).max(100000),
  useGlobalThresholdFloor: z.boolean(),
  applyToAllProducts: z.boolean().optional(),
});

groceryRouter.get('/alerts/low-stock', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const [orgRows, productRows, batchRows, recentNotifs] = await Promise.all([
      db
        .select({ settingsJson: organizations.settingsJson })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db.select().from(products).where(eq(products.tenantId, tenantId)),
      db.select().from(inventoryBatches).where(eq(inventoryBatches.tenantId, tenantId)),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.tenantId, tenantId))
        .orderBy(desc(notifications.createdAt))
        .limit(15),
    ]);

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const stockByProduct = new Map<string, number>();
    for (const b of batchRows) {
      stockByProduct.set(b.productId, (stockByProduct.get(b.productId) ?? 0) + b.qtyOnHand);
    }

    const severityRank = { out_of_stock: 0, critical: 1, low: 2, healthy: 3 } as const;

    const alerts = productRows
      .map((p) => {
        const totalStock = stockByProduct.get(p.id) ?? 0;
        const evaluation = evaluateStockAlert(totalStock, p.reorderLevel, alertSettings);
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          baseUnit: p.baseUnit,
          totalStock,
          reorderLevel: p.reorderLevel,
          ...evaluation,
        };
      })
      .filter((item) => item.isLowStock)
      .sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.totalStock - b.totalStock);

    return res.json({
      alertSettings,
      count: alerts.length,
      outOfStockCount: alerts.filter((a) => a.severity === 'out_of_stock').length,
      criticalCount: alerts.filter((a) => a.severity === 'critical').length,
      alerts,
      recentNotifications: recentNotifs,
    });
  } catch (error) {
    console.error('Failed to evaluate low-stock alerts:', error);
    return res.status(500).json({ error: 'Unable to load low-stock alerts.' });
  }
});

groceryRouter.patch('/alerts/settings', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = alertSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid low-stock threshold settings.' });
  }

  const tenantId = req.tenantContext!.tenantId;
  const { defaultLowStockThreshold, useGlobalThresholdFloor, applyToAllProducts } = parsed.data;

  try {
    const [org] = await db
      .select({ id: organizations.id, settingsJson: organizations.settingsJson })
      .from(organizations)
      .where(eq(organizations.id, tenantId))
      .limit(1);

    if (!org) {
      return res.status(404).json({ error: 'Organization not found.' });
    }

    const mergedSettings: Record<string, unknown> = {
      ...(org.settingsJson ?? {}),
      lowStockThreshold: defaultLowStockThreshold,
      useGlobalThresholdFloor,
    };

    await db.transaction(async (tx) => {
      await tx
        .update(organizations)
        .set({ settingsJson: mergedSettings, updatedAt: new Date() })
        .where(eq(organizations.id, tenantId));

      if (applyToAllProducts) {
        await tx
          .update(products)
          .set({ reorderLevel: defaultLowStockThreshold, updatedAt: new Date() })
          .where(eq(products.tenantId, tenantId));
      }
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'inventory.alert_settings_updated',
      resourceType: 'organization',
      resourceId: tenantId,
      metadata: {
        defaultLowStockThreshold,
        useGlobalThresholdFloor,
        applyToAllProducts: Boolean(applyToAllProducts),
      },
    });

    return res.json({
      alertSettings: {
        defaultLowStockThreshold,
        useGlobalThresholdFloor,
      },
      appliedToAllProducts: Boolean(applyToAllProducts),
    });
  } catch (error) {
    console.error('Failed to update alert settings:', error);
    return res.status(500).json({ error: 'Unable to save low-stock alert settings.' });
  }
});

// Product Variants
groceryRouter.post('/products/:id/variants', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = variantSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid variant payload.', details: parsed.error.flatten() });
  }
  const tenantId = req.tenantContext!.tenantId;
  const productId = String(req.params.id);

  try {
    const [parent] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)))
      .limit(1);

    if (!parent) {
      return res.status(404).json({ error: 'Parent product not found.' });
    }

    const [created] = await db
      .insert(productVariants)
      .values({
        tenantId,
        productId,
        variantName: parsed.data.variantName.trim(),
        sku: parsed.data.sku.trim().toUpperCase(),
        barcode: parsed.data.barcode || null,
        unitName: parsed.data.unitName.trim(),
        conversionFactorToBase: parsed.data.conversionFactorToBase.toFixed(4),
        costPrice: parsed.data.costPrice.toFixed(2),
        sellingPrice: parsed.data.sellingPrice.toFixed(2),
        mrp: parsed.data.mrp.toFixed(2),
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'product_variant.created',
      resourceType: 'product_variant',
      resourceId: created.id,
      metadata: { sku: created.sku, factor: created.conversionFactorToBase },
    });

    return res.status(201).json({ variant: created });
  } catch (error) {
    console.error('Create variant failed:', error);
    return res.status(500).json({ error: 'Unable to create product variant. Ensure variant SKU is unique.' });
  }
});

groceryRouter.delete('/variants/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const variantId = String(req.params.id);
  try {
    const deleted = await db
      .delete(productVariants)
      .where(and(eq(productVariants.id, variantId), eq(productVariants.tenantId, tenantId)))
      .returning();
    if (!deleted.length) {
      return res.status(404).json({ error: 'Variant not found.' });
    }
    return res.json({ deleted: deleted[0] });
  } catch (error) {
    console.error('Delete variant failed:', error);
    return res.status(500).json({ error: 'Unable to delete variant.' });
  }
});

// ============================================================================
// UNIT CONVERSIONS
// ============================================================================

groceryRouter.get('/unit-conversions', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  try {
    const [rows, productRows] = await Promise.all([
      db
        .select()
        .from(unitConversions)
        .where(eq(unitConversions.tenantId, tenantId))
        .orderBy(desc(unitConversions.createdAt)),
      db.select({ id: products.id, name: products.name, sku: products.sku }).from(products).where(eq(products.tenantId, tenantId)),
    ]);

    const pMap = new Map(productRows.map((p) => [p.id, `${p.name} (${p.sku})`]));
    const enriched = rows.map((r) => ({
      ...r,
      productLabel: r.productId ? (pMap.get(r.productId) ?? 'Product') : 'All Products (Global)',
    }));
    return res.json({ conversions: enriched });
  } catch (error) {
    console.error('Load unit conversions failed:', error);
    return res.status(500).json({ error: 'Unable to load unit conversion rules.' });
  }
});

groceryRouter.post('/unit-conversions', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = conversionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid unit conversion rule.', details: parsed.error.flatten() });
  }
  const tenantId = req.tenantContext!.tenantId;

  try {
    const [created] = await db
      .insert(unitConversions)
      .values({
        tenantId,
        productId: parsed.data.productId ?? null,
        fromUnit: parsed.data.fromUnit.trim().toLowerCase(),
        toUnit: parsed.data.toUnit.trim().toLowerCase(),
        multiplier: parsed.data.multiplier.toFixed(4),
        notes: parsed.data.notes || null,
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'unit_conversion.created',
      resourceType: 'unit_conversion',
      resourceId: created.id,
      metadata: { from: created.fromUnit, to: created.toUnit, multiplier: created.multiplier },
    });

    return res.status(201).json({ conversion: created });
  } catch (error) {
    console.error('Create conversion failed:', error);
    return res.status(500).json({ error: 'Unable to save unit conversion rule.' });
  }
});

groceryRouter.post('/unit-conversions/presets', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const defaults = [
    { fromUnit: 'kg', toUnit: 'g', multiplier: '1000.0000', notes: 'Standard metric weight' },
    { fromUnit: 'ltr', toUnit: 'ml', multiplier: '1000.0000', notes: 'Standard metric liquid volume' },
    { fromUnit: 'dozen', toUnit: 'pcs', multiplier: '12.0000', notes: 'Retail count pack' },
    { fromUnit: 'case', toUnit: 'pack', multiplier: '12.0000', notes: 'Standard wholesale carton (12 packs)' },
    { fromUnit: 'sack', toUnit: 'kg', multiplier: '25.0000', notes: 'Bulk rice/grain wholesale sack' },
  ];

  try {
    const existing = await db
      .select()
      .from(unitConversions)
      .where(eq(unitConversions.tenantId, tenantId));

    const existingKeys = new Set(existing.map((e) => `${e.fromUnit}->${e.toUnit}`));
    const toInsert = defaults
      .filter((d) => !existingKeys.has(`${d.fromUnit}->${d.toUnit}`))
      .map((d) => ({ tenantId, productId: null, ...d }));

    if (toInsert.length > 0) {
      await db.insert(unitConversions).values(toInsert);
    }

    return res.status(201).json({ insertedCount: toInsert.length });
  } catch (error) {
    console.error('Seed conversion presets failed:', error);
    return res.status(500).json({ error: 'Unable to load standard conversion presets.' });
  }
});

groceryRouter.delete('/unit-conversions/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const id = String(req.params.id);
  try {
    const deleted = await db
      .delete(unitConversions)
      .where(and(eq(unitConversions.id, id), eq(unitConversions.tenantId, tenantId)))
      .returning();
    if (!deleted.length) {
      return res.status(404).json({ error: 'Unit conversion rule not found.' });
    }
    return res.json({ deleted: deleted[0] });
  } catch (error) {
    console.error('Delete conversion failed:', error);
    return res.status(500).json({ error: 'Unable to delete conversion rule.' });
  }
});

// ============================================================================
// INVENTORY MOVEMENTS & ATOMIC STOCK ADJUSTMENTS
// ============================================================================

groceryRouter.get('/inventory/movements', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const typeFilter = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const branchFilter = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    const allRows = await db
      .select({
        id: inventoryMovements.id,
        branchId: inventoryMovements.branchId,
        productId: inventoryMovements.productId,
        batchId: inventoryMovements.batchId,
        movementType: inventoryMovements.movementType,
        qtyDelta: inventoryMovements.qtyDelta,
        unitUsed: inventoryMovements.unitUsed,
        convertedBaseQty: inventoryMovements.convertedBaseQty,
        unitCost: inventoryMovements.unitCost,
        reason: inventoryMovements.reason,
        referenceNo: inventoryMovements.referenceNo,
        createdAt: inventoryMovements.createdAt,
        productName: products.name,
        productSku: products.sku,
        baseUnit: products.baseUnit,
        branchName: branches.name,
        branchCode: branches.code,
        batchNo: inventoryBatches.batchNo,
        expiryDate: inventoryBatches.expiryDate,
        actorName: users.fullName,
        actorEmail: users.email,
      })
      .from(inventoryMovements)
      .innerJoin(products, eq(inventoryMovements.productId, products.id))
      .innerJoin(branches, eq(inventoryMovements.branchId, branches.id))
      .leftJoin(inventoryBatches, eq(inventoryMovements.batchId, inventoryBatches.id))
      .leftJoin(users, eq(inventoryMovements.createdByUserId, users.id))
      .where(eq(inventoryMovements.tenantId, tenantId))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(250);

    const summary = summarizeAdjustments(allRows);

    const filtered = allRows.filter((row) => {
      if (branchFilter && row.branchId !== branchFilter) {
        return false;
      }
      if (typeFilter === 'adjustments_only') {
        if (
          row.movementType !== 'shrinkage' &&
          row.movementType !== 'damage_waste' &&
          row.movementType !== 'adjustment_in' &&
          row.movementType !== 'adjustment_out'
        ) {
          return false;
        }
      } else if (typeFilter === 'corrections') {
        if (row.movementType !== 'adjustment_in' && row.movementType !== 'adjustment_out') {
          return false;
        }
      } else if (typeFilter && row.movementType !== typeFilter) {
        return false;
      }

      if (search) {
        const haystack = [
          row.productName,
          row.productSku,
          row.batchNo ?? '',
          row.reason ?? '',
          row.referenceNo ?? '',
          row.branchName,
          row.actorName ?? '',
          row.actorEmail ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) {
          return false;
        }
      }
      return true;
    });

    const enriched = filtered.map((row) => {
      const unitCostNum = Number(row.unitCost ?? 0);
      return {
        ...row,
        costImpact: Number((row.qtyDelta * (Number.isFinite(unitCostNum) ? unitCostNum : 0)).toFixed(2)),
      };
    });

    return res.json({ movements: enriched, summary });
  } catch (error) {
    console.error('Failed to load inventory movements:', error);
    return res.status(500).json({ error: 'Unable to load inventory movement ledger.' });
  }
});

groceryRouter.post('/inventory/adjust', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = stockAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid stock adjustment request.', details: parsed.error.flatten() });
  }

  const tenantId = req.tenantContext!.tenantId;
  const d = parsed.data;
  const isDeduction = isDeductionMovement(d.movementType);
  const convertedQtyFloat = d.quantity * d.conversionMultiplier;
  const { convertedAbs: absBaseUnits, signedDelta } = computeConvertedBaseQty(
    d.quantity,
    d.conversionMultiplier,
    d.movementType
  );

  try {
    const result = await db.transaction(async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, d.productId), eq(products.tenantId, tenantId)))
        .limit(1);

      if (!prod) {
        throw new Error('NOT_FOUND:Product not found for this tenant.');
      }

      let targetBatchId = d.batchId ?? null;
      let batchRecord = null;

      if (targetBatchId) {
        const [existingBatch] = await tx
          .select()
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.id, targetBatchId),
              eq(inventoryBatches.tenantId, tenantId),
              eq(inventoryBatches.productId, d.productId)
            )
          )
          .limit(1);

        if (!existingBatch) {
          throw new Error('NOT_FOUND:Selected batch does not exist.');
        }

        const nextQty = existingBatch.qtyOnHand + signedDelta;
        if (nextQty < 0) {
          throw new Error(
            `INSUFFICIENT_STOCK:Batch ${existingBatch.batchNo} only has ${existingBatch.qtyOnHand} ${prod.baseUnit} available.`
          );
        }

        const [updatedBatch] = await tx
          .update(inventoryBatches)
          .set({ qtyOnHand: nextQty, updatedAt: new Date() })
          .where(eq(inventoryBatches.id, existingBatch.id))
          .returning();

        batchRecord = updatedBatch;
      } else {
        if (isDeduction) {
          throw new Error('VALIDATION:Select an existing batch when deducting or logging waste.');
        }

        const batchNo =
          d.batchNo?.trim() || `BCH-${prod.sku.slice(0, 6)}-${Date.now().toString().slice(-4)}`;
        const [createdBatch] = await tx
          .insert(inventoryBatches)
          .values({
            tenantId,
            branchId: d.branchId,
            productId: prod.id,
            batchNo,
            manufactureDate: d.manufactureDate || null,
            expiryDate: d.expiryDate || null,
            qtyOnHand: absBaseUnits,
            costPrice: (d.unitCost ?? Number(prod.costPrice)).toFixed(2),
            mrp: (d.mrp ?? Number(prod.mrp)).toFixed(2),
          })
          .returning();

        targetBatchId = createdBatch.id;
        batchRecord = createdBatch;
      }

      const resolvedUnitCost = d.unitCost ?? Number(prod.costPrice);
      const resolvedReason =
        d.reason?.trim() || `${d.movementType.replace('_', ' ')} (${d.quantity} ${d.unitUsed})`;
      const costImpact = Number((signedDelta * resolvedUnitCost).toFixed(2));

      const [movement] = await tx
        .insert(inventoryMovements)
        .values({
          tenantId,
          branchId: d.branchId,
          productId: prod.id,
          batchId: targetBatchId,
          movementType: d.movementType,
          qtyDelta: signedDelta,
          unitUsed: d.unitUsed.trim(),
          convertedBaseQty: (isDeduction ? -convertedQtyFloat : convertedQtyFloat).toFixed(4),
          unitCost: resolvedUnitCost.toFixed(2),
          reason: resolvedReason,
          referenceNo: d.referenceNo?.trim() || batchRecord.batchNo,
          createdByUserId: req.dbUser!.id,
        })
        .returning();

      // Re-evaluate post-adjustment stock level across all tenant batches for low-stock alerting
      const [orgRow, allProdBatches] = await Promise.all([
        tx
          .select({ settingsJson: organizations.settingsJson })
          .from(organizations)
          .where(eq(organizations.id, tenantId))
          .limit(1),
        tx
          .select({ qtyOnHand: inventoryBatches.qtyOnHand })
          .from(inventoryBatches)
          .where(and(eq(inventoryBatches.tenantId, tenantId), eq(inventoryBatches.productId, prod.id))),
      ]);

      const postTotalStock = allProdBatches.reduce((sum, b) => sum + b.qtyOnHand, 0);
      const alertSettings = extractLowStockSettings(orgRow[0]?.settingsJson);
      const stockEval = evaluateStockAlert(postTotalStock, prod.reorderLevel, alertSettings);

      if (isDeduction && stockEval.isLowStock) {
        await tx.insert(notifications).values({
          tenantId,
          userId: req.dbUser!.id,
          channel: 'in_app',
          title:
            stockEval.severity === 'out_of_stock'
              ? `Out of Stock Alert: ${prod.name}`
              : `Low Stock Alert: ${prod.name}`,
          body: `${prod.sku} now has ${postTotalStock} ${prod.baseUnit} on hand (threshold: ${stockEval.effectiveThreshold} ${prod.baseUnit}). Suggested restock: ${stockEval.suggestedRestockQty} ${prod.baseUnit}.`,
          severity: stockEval.severity === 'out_of_stock' || stockEval.severity === 'critical' ? 'critical' : 'warning',
        });
      }

      return {
        batch: batchRecord,
        movement,
        productSku: prod.sku,
        productName: prod.name,
        baseUnit: prod.baseUnit,
        postTotalStock,
        costImpact,
        auditReason: resolvedReason,
        lowStockAlert: {
          triggered: stockEval.isLowStock,
          severity: stockEval.severity,
          effectiveThreshold: stockEval.effectiveThreshold,
          shortfall: stockEval.shortfall,
          suggestedRestockQty: stockEval.suggestedRestockQty,
        },
      };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: `inventory.${d.movementType}`,
      resourceType: 'inventory_batch',
      resourceId: result.batch.id,
      metadata: {
        sku: result.productSku,
        batchNo: result.batch.batchNo,
        movementType: d.movementType,
        qtyDelta: signedDelta,
        unitUsed: d.unitUsed,
        costImpact: result.costImpact,
        reason: result.auditReason,
        referenceNo: d.referenceNo?.trim() || result.batch.batchNo,
        lowStockTriggered: result.lowStockAlert.triggered,
      },
    });

    return res.status(201).json(result);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Stock adjustment failed.';
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ error: msg.slice(10) });
    if (msg.startsWith('INSUFFICIENT_STOCK:')) return res.status(409).json({ error: msg.slice(19) });
    if (msg.startsWith('VALIDATION:')) return res.status(400).json({ error: msg.slice(11) });
    console.error('Inventory adjustment failed:', error);
    return res.status(500).json({ error: 'Unable to record inventory adjustment.' });
  }
});
