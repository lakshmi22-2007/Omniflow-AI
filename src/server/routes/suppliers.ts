import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  branches,
  inventoryBatches,
  inventoryMovements,
  products,
  purchaseOrderItems,
  purchaseOrders,
  suppliers,
} from '../../db/schema.ts';
import {
  calculatePurchaseOrderTotals,
  canReceivePurchaseOrder,
  computeExpectedDeliveryDate,
  computePaymentDueDate,
  formatPaymentTerms,
} from '../lib/procurementMath.ts';
import { type AuthRequest, recordAuditLog, requireAuth, requireTenant } from '../middleware/auth.ts';

export const suppliersRouter = Router();

const supplierCreateSchema = z.object({
  name: z.string().min(2).max(140),
  gstin: z.string().max(24).optional().or(z.literal('')),
  contactName: z.string().max(100).optional().or(z.literal('')),
  phone: z.string().max(30).optional().or(z.literal('')),
  email: z.string().email().optional().or(z.literal('')),
  city: z.string().max(80).optional().or(z.literal('')),
  address: z.string().max(260).optional().or(z.literal('')),
  leadTimeDays: z.coerce.number().int().min(0).max(180).default(3),
  paymentTermsDays: z.coerce.number().int().min(0).max(180).default(15),
  notes: z.string().max(300).optional().or(z.literal('')),
  isActive: z.boolean().optional(),
});

const supplierUpdateSchema = supplierCreateSchema.partial();

const poCreateSchema = z.object({
  supplierId: z.string().uuid(),
  branchId: z.string().uuid(),
  poNumber: z.string().max(40).optional().or(z.literal('')),
  status: z.enum(['draft', 'ordered']).default('ordered'),
  orderDate: z.string().optional().or(z.literal('')),
  expectedDeliveryDate: z.string().optional().or(z.literal('')),
  notes: z.string().max(300).optional().or(z.literal('')),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        orderedQty: z.coerce.number().int().positive(),
        unitCost: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(28).optional(),
        batchNo: z.string().max(40).optional().or(z.literal('')),
        expiryDate: z.string().optional().or(z.literal('')),
      })
    )
    .min(1),
});

const poActionSchema = z.object({
  action: z.enum(['mark_ordered', 'receive', 'cancel']),
});

// ============================================================================
// SUPPLIERS CRUD WITH LINKED PURCHASE ORDER SUMMARY
// ============================================================================

suppliersRouter.get('/suppliers', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;

  try {
    const [supplierRows, poRows, branchRows] = await Promise.all([
      db
        .select()
        .from(suppliers)
        .where(eq(suppliers.tenantId, tenantId))
        .orderBy(desc(suppliers.isActive), suppliers.name),
      db
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.tenantId, tenantId))
        .orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt)),
      db.select().from(branches).where(eq(branches.tenantId, tenantId)),
    ]);

    const branchMap = new Map(branchRows.map((b) => [b.id, { name: b.name, code: b.code }]));
    const posBySupplier = new Map<string, typeof poRows>();
    for (const po of poRows) {
      const list = posBySupplier.get(po.supplierId) ?? [];
      list.push(po);
      posBySupplier.set(po.supplierId, list);
    }

    const enriched = supplierRows.map((s) => {
      const linkedPos = posBySupplier.get(s.id) ?? [];
      const openPos = linkedPos.filter(
        (po) => po.status === 'draft' || po.status === 'ordered' || po.status === 'partially_received'
      );
      const totalSpend = linkedPos
        .filter((po) => po.status !== 'cancelled')
        .reduce((sum, po) => sum + Number(po.grandTotal || 0), 0);

      return {
        ...s,
        paymentTermsLabel: formatPaymentTerms(s.paymentTermsDays),
        poCount: linkedPos.length,
        openPoCount: openPos.length,
        openPoValue: Number(
          openPos.reduce((sum, po) => sum + Number(po.grandTotal || 0), 0).toFixed(2)
        ),
        totalSpend: Number(totalSpend.toFixed(2)),
        lastOrderDate: linkedPos[0]?.orderDate ?? null,
        linkedPurchaseOrders: linkedPos.slice(0, 8).map((po) => ({
          id: po.id,
          poNumber: po.poNumber,
          branchId: po.branchId,
          branchCode: branchMap.get(po.branchId)?.code ?? '',
          branchName: branchMap.get(po.branchId)?.name ?? 'Branch',
          status: po.status,
          orderDate: po.orderDate,
          expectedDeliveryDate: po.expectedDeliveryDate,
          paymentDueDate: po.paymentDueDate,
          grandTotal: po.grandTotal,
        })),
      };
    });

    const activeSuppliers = enriched.filter((s) => s.isActive);
    const avgLeadTimeDays =
      activeSuppliers.length > 0
        ? Number(
            (
              activeSuppliers.reduce((sum, s) => sum + s.leadTimeDays, 0) / activeSuppliers.length
            ).toFixed(1)
          )
        : 0;
    const avgPaymentTermsDays =
      activeSuppliers.length > 0
        ? Math.round(
            activeSuppliers.reduce((sum, s) => sum + s.paymentTermsDays, 0) / activeSuppliers.length
          )
        : 0;
    const allOpenPos = poRows.filter(
      (po) => po.status === 'draft' || po.status === 'ordered' || po.status === 'partially_received'
    );

    return res.json({
      suppliers: enriched,
      branches: branchRows,
      metrics: {
        totalSuppliers: enriched.length,
        activeSuppliers: activeSuppliers.length,
        avgLeadTimeDays,
        avgPaymentTermsDays,
        totalPurchaseOrders: poRows.length,
        openPoCount: allOpenPos.length,
        openPoValue: Number(
          allOpenPos.reduce((sum, po) => sum + Number(po.grandTotal || 0), 0).toFixed(2)
        ),
      },
    });
  } catch (error) {
    console.error('Failed to load suppliers:', error);
    return res.status(500).json({ error: 'Unable to load supplier directory.' });
  }
});

suppliersRouter.post('/suppliers', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = supplierCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid supplier details.', details: parsed.error.flatten() });
  }

  const tenantId = req.tenantContext!.tenantId;
  const d = parsed.data;

  try {
    const [created] = await db
      .insert(suppliers)
      .values({
        tenantId,
        name: d.name.trim(),
        gstin: d.gstin ? d.gstin.trim().toUpperCase() : null,
        contactName: d.contactName ? d.contactName.trim() : null,
        phone: d.phone ? d.phone.trim() : null,
        email: d.email ? d.email.trim().toLowerCase() : null,
        city: d.city ? d.city.trim() : null,
        address: d.address ? d.address.trim() : null,
        leadTimeDays: d.leadTimeDays,
        paymentTermsDays: d.paymentTermsDays,
        notes: d.notes ? d.notes.trim() : null,
        isActive: d.isActive ?? true,
      })
      .returning();

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'supplier.created',
      resourceType: 'supplier',
      resourceId: created.id,
      metadata: {
        name: created.name,
        leadTimeDays: created.leadTimeDays,
        paymentTermsDays: created.paymentTermsDays,
      },
    });

    return res.status(201).json({ supplier: created });
  } catch (error) {
    console.error('Create supplier failed:', error);
    return res.status(500).json({ error: 'Unable to create supplier.' });
  }
});

suppliersRouter.patch('/suppliers/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = supplierUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid supplier update fields.' });
  }

  const tenantId = req.tenantContext!.tenantId;
  const supplierId = String(req.params.id);
  const d = parsed.data;

  try {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (d.name !== undefined) patch.name = d.name.trim();
    if (d.gstin !== undefined) patch.gstin = d.gstin ? d.gstin.trim().toUpperCase() : null;
    if (d.contactName !== undefined) patch.contactName = d.contactName ? d.contactName.trim() : null;
    if (d.phone !== undefined) patch.phone = d.phone ? d.phone.trim() : null;
    if (d.email !== undefined) patch.email = d.email ? d.email.trim().toLowerCase() : null;
    if (d.city !== undefined) patch.city = d.city ? d.city.trim() : null;
    if (d.address !== undefined) patch.address = d.address ? d.address.trim() : null;
    if (d.leadTimeDays !== undefined) patch.leadTimeDays = d.leadTimeDays;
    if (d.paymentTermsDays !== undefined) patch.paymentTermsDays = d.paymentTermsDays;
    if (d.notes !== undefined) patch.notes = d.notes ? d.notes.trim() : null;
    if (d.isActive !== undefined) patch.isActive = d.isActive;

    const updated = await db
      .update(suppliers)
      .set(patch)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.tenantId, tenantId)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Supplier not found.' });
    }

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'supplier.updated',
      resourceType: 'supplier',
      resourceId: supplierId,
      metadata: {
        name: updated[0].name,
        leadTimeDays: updated[0].leadTimeDays,
        paymentTermsDays: updated[0].paymentTermsDays,
      },
    });

    return res.json({ supplier: updated[0] });
  } catch (error) {
    console.error('Update supplier failed:', error);
    return res.status(500).json({ error: 'Unable to update supplier.' });
  }
});

suppliersRouter.delete('/suppliers/:id', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const supplierId = String(req.params.id);

  try {
    const linked = await db
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.supplierId, supplierId)))
      .limit(1);

    if (linked.length > 0) {
      return res.status(409).json({
        error:
          'Cannot delete a supplier with linked Purchase Orders. Deactivate the vendor instead to preserve procurement audit history.',
      });
    }

    const deleted = await db
      .delete(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.tenantId, tenantId)))
      .returning();

    if (!deleted.length) {
      return res.status(404).json({ error: 'Supplier not found.' });
    }

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'supplier.deleted',
      resourceType: 'supplier',
      resourceId: supplierId,
      metadata: { name: deleted[0].name },
    });

    return res.json({ deleted: deleted[0] });
  } catch (error) {
    console.error('Delete supplier failed:', error);
    return res.status(500).json({ error: 'Unable to delete supplier.' });
  }
});

// ============================================================================
// LINKED PURCHASE ORDERS & RECEIVING INTO INVENTORY
// ============================================================================

suppliersRouter.get('/purchase-orders', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const supplierFilter = typeof req.query.supplierId === 'string' && req.query.supplierId ? req.query.supplierId : null;
  const statusFilter = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;

  try {
    const conditions = [eq(purchaseOrders.tenantId, tenantId)];
    if (supplierFilter) conditions.push(eq(purchaseOrders.supplierId, supplierFilter));
    if (statusFilter && statusFilter !== 'all') conditions.push(eq(purchaseOrders.status, statusFilter));

    const [poRows, supplierRows, branchRows, productRows] = await Promise.all([
      db
        .select()
        .from(purchaseOrders)
        .where(and(...conditions))
        .orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt)),
      db.select().from(suppliers).where(eq(suppliers.tenantId, tenantId)),
      db.select().from(branches).where(eq(branches.tenantId, tenantId)),
      db
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          baseUnit: products.baseUnit,
          costPrice: products.costPrice,
          gstRate: products.gstRate,
        })
        .from(products)
        .where(eq(products.tenantId, tenantId)),
    ]);

    const poIds = poRows.map((p) => p.id);
    const itemRows =
      poIds.length > 0
        ? await db
            .select()
            .from(purchaseOrderItems)
            .where(inArray(purchaseOrderItems.purchaseOrderId, poIds))
        : [];

    const supplierMap = new Map(supplierRows.map((s) => [s.id, s]));
    const branchMap = new Map(branchRows.map((b) => [b.id, b]));
    const productMap = new Map(productRows.map((p) => [p.id, p]));

    const itemsByPo = new Map<string, Array<Record<string, unknown>>>();
    for (const item of itemRows) {
      const prod = productMap.get(item.productId);
      const list = itemsByPo.get(item.purchaseOrderId) ?? [];
      list.push({
        ...item,
        productName: prod?.name ?? 'Product',
        productSku: prod?.sku ?? '',
      });
      itemsByPo.set(item.purchaseOrderId, list);
    }

    const enriched = poRows.map((po) => {
      const sup = supplierMap.get(po.supplierId);
      const br = branchMap.get(po.branchId);
      return {
        ...po,
        supplierName: sup?.name ?? 'Supplier',
        supplierContactName: sup?.contactName ?? null,
        supplierPhone: sup?.phone ?? null,
        supplierLeadTimeDays: sup?.leadTimeDays ?? 3,
        supplierPaymentTermsDays: sup?.paymentTermsDays ?? 15,
        supplierPaymentTermsLabel: formatPaymentTerms(sup?.paymentTermsDays ?? 15),
        branchName: br?.name ?? 'Branch',
        branchCode: br?.code ?? '',
        items: itemsByPo.get(po.id) ?? [],
      };
    });

    return res.json({ purchaseOrders: enriched });
  } catch (error) {
    console.error('Failed to load purchase orders:', error);
    return res.status(500).json({ error: 'Unable to load purchase orders.' });
  }
});

suppliersRouter.post('/purchase-orders', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const parsed = poCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid purchase order payload.', details: parsed.error.flatten() });
  }

  const tenantId = req.tenantContext!.tenantId;
  const d = parsed.data;

  try {
    const [supplierRow] = await db
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, d.supplierId), eq(suppliers.tenantId, tenantId)))
      .limit(1);

    if (!supplierRow) {
      return res.status(404).json({ error: 'Selected supplier does not exist for this tenant.' });
    }

    const [branchRow] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, d.branchId), eq(branches.tenantId, tenantId)))
      .limit(1);

    if (!branchRow) {
      return res.status(404).json({ error: 'Selected branch does not exist for this tenant.' });
    }

    const productIds = Array.from(new Set(d.items.map((i) => i.productId)));
    const catalogProducts = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantId), inArray(products.id, productIds)));

    const productMap = new Map(catalogProducts.map((p) => [p.id, p]));
    if (productMap.size !== productIds.length) {
      return res.status(400).json({ error: 'One or more selected products do not belong to this tenant.' });
    }

    const orderDate = d.orderDate?.trim() || new Date().toISOString().slice(0, 10);
    const expectedDeliveryDate =
      d.expectedDeliveryDate?.trim() || computeExpectedDeliveryDate(orderDate, supplierRow.leadTimeDays);
    const paymentDueDate = computePaymentDueDate(orderDate, supplierRow.paymentTermsDays);

    const computed = calculatePurchaseOrderTotals(
      d.items.map((item) => {
        const prod = productMap.get(item.productId)!;
        return {
          orderedQty: item.orderedQty,
          unitCost: item.unitCost,
          gstRate: item.gstRate ?? Number(prod.gstRate),
        };
      })
    );

    const poNumber =
      d.poNumber?.trim().toUpperCase() ||
      `PO-${orderDate.replace(/-/g, '').slice(2)}-${Date.now().toString().slice(-4)}`;

    const created = await db.transaction(async (tx) => {
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId,
          branchId: d.branchId,
          supplierId: d.supplierId,
          poNumber,
          status: d.status,
          orderDate,
          expectedDeliveryDate,
          paymentDueDate,
          subtotal: computed.subtotal.toFixed(2),
          taxTotal: computed.taxTotal.toFixed(2),
          grandTotal: computed.grandTotal.toFixed(2),
          notes: d.notes ? d.notes.trim() : null,
          createdByUserId: req.dbUser!.id,
        })
        .returning();

      const insertedItems = await tx
        .insert(purchaseOrderItems)
        .values(
          d.items.map((item, idx) => {
            const prod = productMap.get(item.productId)!;
            const line = computed.lines[idx];
            return {
              tenantId,
              purchaseOrderId: po.id,
              productId: item.productId,
              orderedQty: line.orderedQty,
              receivedQty: 0,
              unitName: prod.baseUnit,
              unitCost: line.unitCost.toFixed(2),
              gstRate: line.gstRate.toFixed(2),
              lineTotal: line.lineTotal.toFixed(2),
              batchNo: item.batchNo ? item.batchNo.trim().toUpperCase() : null,
              expiryDate: item.expiryDate || null,
            };
          })
        )
        .returning();

      return { po, items: insertedItems };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser!.id,
      actorEmail: req.dbUser!.email,
      action: 'purchase_order.created',
      resourceType: 'purchase_order',
      resourceId: created.po.id,
      metadata: {
        poNumber: created.po.poNumber,
        supplierName: supplierRow.name,
        grandTotal: created.po.grandTotal,
        itemCount: created.items.length,
      },
    });

    return res.status(201).json(created);
  } catch (error) {
    console.error('Create purchase order failed:', error);
    return res.status(500).json({ error: 'Unable to create purchase order. Ensure PO number is unique.' });
  }
});

suppliersRouter.patch(
  '/purchase-orders/:id/status',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const parsed = poActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid purchase order action.' });
    }

    const tenantId = req.tenantContext!.tenantId;
    const poId = String(req.params.id);
    const { action } = parsed.data;

    try {
      const result = await db.transaction(async (tx) => {
        const [po] = await tx
          .select()
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.tenantId, tenantId)))
          .limit(1);

        if (!po) {
          throw new Error('NOT_FOUND:Purchase order not found.');
        }

        if (action === 'mark_ordered') {
          if (po.status !== 'draft') {
            throw new Error('CONFLICT:Only draft purchase orders can be marked as ordered.');
          }
          const [updated] = await tx
            .update(purchaseOrders)
            .set({ status: 'ordered', updatedAt: new Date() })
            .where(eq(purchaseOrders.id, po.id))
            .returning();
          return { po: updated, receivedBatches: 0 };
        }

        if (action === 'cancel') {
          if (po.status === 'received') {
            throw new Error('CONFLICT:Cannot cancel a purchase order that has already been received into stock.');
          }
          const [updated] = await tx
            .update(purchaseOrders)
            .set({ status: 'cancelled', updatedAt: new Date() })
            .where(eq(purchaseOrders.id, po.id))
            .returning();
          return { po: updated, receivedBatches: 0 };
        }

        // action === 'receive': Atomically receive all PO items into inventory_batches & inventory_movements
        if (!canReceivePurchaseOrder(po.status)) {
          throw new Error(`CONFLICT:Purchase order in "${po.status}" status cannot be received.`);
        }

        const items = await tx
          .select()
          .from(purchaseOrderItems)
          .where(eq(purchaseOrderItems.purchaseOrderId, po.id));

        if (!items.length) {
          throw new Error('CONFLICT:Purchase order has no items to receive.');
        }

        const prodIds = items.map((i) => i.productId);
        const prods = await tx
          .select()
          .from(products)
          .where(and(eq(products.tenantId, tenantId), inArray(products.id, prodIds)));
        const prodMap = new Map(prods.map((p) => [p.id, p]));

        let receivedBatches = 0;
        for (const item of items) {
          const remaining = Math.max(0, item.orderedQty - item.receivedQty);
          if (remaining <= 0) continue;

          const prod = prodMap.get(item.productId);
          const batchNo =
            item.batchNo?.trim() ||
            `GRN-${po.poNumber.replace(/[^A-Z0-9]/gi, '').slice(-6)}-${(prod?.sku ?? 'SKU').slice(0, 4)}`;

          const [createdBatch] = await tx
            .insert(inventoryBatches)
            .values({
              tenantId,
              branchId: po.branchId,
              productId: item.productId,
              batchNo,
              expiryDate: item.expiryDate || null,
              qtyOnHand: remaining,
              costPrice: item.unitCost,
              mrp: prod?.mrp ?? item.unitCost,
            })
            .returning();

          await tx.insert(inventoryMovements).values({
            tenantId,
            branchId: po.branchId,
            productId: item.productId,
            batchId: createdBatch.id,
            movementType: 'purchase_in',
            qtyDelta: remaining,
            unitUsed: item.unitName,
            convertedBaseQty: remaining.toFixed(4),
            unitCost: item.unitCost,
            reason: `Received from Purchase Order ${po.poNumber}`,
            referenceNo: po.poNumber,
            createdByUserId: req.dbUser!.id,
          });

          await tx
            .update(purchaseOrderItems)
            .set({ receivedQty: item.orderedQty, batchNo })
            .where(eq(purchaseOrderItems.id, item.id));

          receivedBatches += 1;
        }

        const [updatedPo] = await tx
          .update(purchaseOrders)
          .set({
            status: 'received',
            receivedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(purchaseOrders.id, po.id))
          .returning();

        return { po: updatedPo, receivedBatches };
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: `purchase_order.${action}`,
        resourceType: 'purchase_order',
        resourceId: poId,
        metadata: {
          poNumber: result.po.poNumber,
          status: result.po.status,
          receivedBatches: result.receivedBatches,
        },
      });

      return res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unable to update purchase order.';
      if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ error: msg.slice(10) });
      if (msg.startsWith('CONFLICT:')) return res.status(409).json({ error: msg.slice(9) });
      console.error('Update purchase order status failed:', error);
      return res.status(500).json({ error: 'Unable to update purchase order status.' });
    }
  }
);
