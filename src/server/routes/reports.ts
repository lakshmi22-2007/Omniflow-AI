import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  branches,
  expenses,
  groceryCustomers,
  inventoryBatches,
  organizations,
  productCategories,
  products,
  salesOrders,
} from '../../db/schema.ts';
import { classifyBatchExpiry } from '../lib/expiryMath.ts';
import {
  evaluateStockAlert,
  extractLowStockSettings,
} from '../lib/inventoryMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const reportsRouter = Router();

function round2(n: number): number {
  return Number(n.toFixed(2));
}

// GET /api/grocery/reports/inventory — Structured product inventory report for UI preview, CSV & PDF export
reportsRouter.get('/inventory', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus.trim() : 'all';
  const logExport = typeof req.query.logExport === 'string' ? req.query.logExport.trim() : '';

  try {
    const [orgRows, branchRows, categoryRows, productRows, batchRows] = await Promise.all([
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
        .select({ id: branches.id, name: branches.name, code: branches.code, city: branches.city })
        .from(branches)
        .where(eq(branches.tenantId, tenantId))
        .orderBy(branches.name),
      db
        .select({ id: productCategories.id, name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.tenantId, tenantId)),
      db
        .select()
        .from(products)
        .where(eq(products.tenantId, tenantId))
        .orderBy(products.name),
      db
        .select()
        .from(inventoryBatches)
        .where(eq(inventoryBatches.tenantId, tenantId)),
    ]);

    const alertSettings = extractLowStockSettings(orgRows[0]?.settingsJson);
    const catMap = new Map(categoryRows.map((c) => [c.id, c.name]));
    const activeBranch = branchId ? branchRows.find((b) => b.id === branchId) ?? null : null;

    const batchesByProduct = new Map<string, typeof batchRows>();
    for (const b of batchRows) {
      if (branchId && b.branchId !== branchId) continue;
      const list = batchesByProduct.get(b.productId) ?? [];
      list.push(b);
      batchesByProduct.set(b.productId, list);
    }

    const now = new Date();
    const rows = productRows
      .map((p) => {
        const pBatches = batchesByProduct.get(p.id) ?? [];
        const qtyOnHand = pBatches.reduce((sum, b) => sum + b.qtyOnHand, 0);
        const stockedBatches = pBatches.filter((b) => b.qtyOnHand > 0);
        const nearestExpiry =
          stockedBatches
            .filter((b) => b.expiryDate)
            .map((b) => b.expiryDate!)
            .sort()[0] ?? null;

        const expiryCls = classifyBatchExpiry(nearestExpiry, now);
        const stockEval = evaluateStockAlert(qtyOnHand, p.reorderLevel, alertSettings);

        const costPrice = Number(p.costPrice);
        const sellingPrice = Number(p.sellingPrice);
        const mrp = Number(p.mrp);
        const stockCostValue = round2(qtyOnHand * costPrice);
        const stockRetailValue = round2(qtyOnHand * sellingPrice);
        const marginPct =
          sellingPrice > 0 ? Number((((sellingPrice - costPrice) / sellingPrice) * 100).toFixed(1)) : 0;

        return {
          productId: p.id,
          sku: p.sku,
          barcode: p.barcode ?? '',
          name: p.name,
          brand: p.brand ?? '',
          categoryName: p.categoryId ? (catMap.get(p.categoryId) ?? 'Uncategorized') : 'Uncategorized',
          hsnCode: p.hsnCode ?? '',
          baseUnit: p.baseUnit,
          gstRate: Number(p.gstRate),
          costPrice,
          sellingPrice,
          mrp,
          marginPct,
          qtyOnHand,
          batchCount: stockedBatches.length,
          reorderThreshold: stockEval.effectiveThreshold,
          stockStatus: stockEval.severity,
          isLowStock: stockEval.isLowStock,
          nearestExpiry,
          isExpiring30d: expiryCls.isWithin30Days || expiryCls.isExpired,
          stockCostValue,
          stockRetailValue,
        };
      })
      .filter((row) => {
        if (stockStatus === 'low_stock') return row.isLowStock;
        if (stockStatus === 'out_of_stock') return row.stockStatus === 'out_of_stock';
        if (stockStatus === 'expiring_30d') return row.isExpiring30d;
        return true;
      });

    const summary = {
      totalSkus: rows.length,
      totalUnitsOnHand: rows.reduce((s, r) => s + r.qtyOnHand, 0),
      totalCostValuationInr: round2(rows.reduce((s, r) => s + r.stockCostValue, 0)),
      totalRetailValuationInr: round2(rows.reduce((s, r) => s + r.stockRetailValue, 0)),
      lowStockSkus: rows.filter((r) => r.isLowStock).length,
      outOfStockSkus: rows.filter((r) => r.stockStatus === 'out_of_stock').length,
      expiring30dSkus: rows.filter((r) => r.isExpiring30d).length,
    };

    if (logExport === 'csv' || logExport === 'pdf') {
      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: `report.inventory_exported_${logExport}`,
        resourceType: 'report',
        metadata: {
          format: logExport,
          rowCount: rows.length,
          branch: activeBranch?.name ?? 'All Branches',
          stockStatus,
        },
      });
    }

    return res.json({
      generatedAt: now.toISOString(),
      organization: {
        name: orgRows[0]?.name ?? req.tenantContext!.organizationName,
        gstin: orgRows[0]?.gstin ?? null,
      },
      filters: {
        branchId: branchId || null,
        branchLabel: activeBranch ? `${activeBranch.name} (${activeBranch.code})` : 'All Branches',
        stockStatus,
      },
      branches: branchRows,
      summary,
      rows,
    });
  } catch (error) {
    console.error('Inventory report query failed:', error);
    return res.status(500).json({ error: 'Unable to generate product inventory report.' });
  }
});

// GET /api/grocery/reports/sales — Structured sales & profitability report (Revenue, Gross Profit, Expenses, Net Profit)
reportsRouter.get('/sales', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const channel = typeof req.query.channel === 'string' ? req.query.channel.trim() : 'all';
  const paymentMethod = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod.trim() : 'all';
  const logExport = typeof req.query.logExport === 'string' ? req.query.logExport.trim() : '';

  try {
    const [orgRows, branchRows, orderRows, expenseRows] = await Promise.all([
      db
        .select({ name: organizations.name, gstin: organizations.gstin })
        .from(organizations)
        .where(eq(organizations.id, tenantId))
        .limit(1),
      db
        .select({ id: branches.id, name: branches.name, code: branches.code, city: branches.city })
        .from(branches)
        .where(eq(branches.tenantId, tenantId))
        .orderBy(branches.name),
      db
        .select({
          id: salesOrders.id,
          orderNo: salesOrders.orderNo,
          branchId: salesOrders.branchId,
          branchName: branches.name,
          branchCode: branches.code,
          customerName: groceryCustomers.fullName,
          customerPhone: groceryCustomers.phone,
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
        .innerJoin(branches, eq(salesOrders.branchId, branches.id))
        .leftJoin(groceryCustomers, eq(salesOrders.customerId, groceryCustomers.id))
        .where(eq(salesOrders.tenantId, tenantId))
        .orderBy(desc(salesOrders.createdAt))
        .limit(500),
      db
        .select({
          amount: expenses.amount,
          branchId: expenses.branchId,
          expenseDate: expenses.expenseDate,
        })
        .from(expenses)
        .where(eq(expenses.tenantId, tenantId)),
    ]);

    const activeBranch = branchId ? branchRows.find((b) => b.id === branchId) ?? null : null;

    const filteredOrders = orderRows
      .filter((o) => {
        if (branchId && o.branchId !== branchId) return false;
        if (channel !== 'all' && o.channel !== channel) return false;
        if (paymentMethod !== 'all' && o.paymentMethod !== paymentMethod) return false;
        const orderDay = new Date(o.createdAt).toISOString().slice(0, 10);
        if (startDate && orderDay < startDate) return false;
        if (endDate && orderDay > endDate) return false;
        return true;
      })
      .map((o) => {
        const subtotal = Number(o.subtotal);
        const taxTotal = Number(o.taxTotal);
        const discountTotal = Number(o.discountTotal);
        const grandTotal = Number(o.grandTotal);
        const cogsTotal = Number(o.cogsTotal);
        const grossProfit = round2(subtotal - cogsTotal);
        const grossMarginPct =
          subtotal > 0 ? Number(((grossProfit / subtotal) * 100).toFixed(1)) : 0;

        return {
          id: o.id,
          orderNo: o.orderNo,
          createdAt: new Date(o.createdAt).toISOString(),
          branchName: o.branchName,
          branchCode: o.branchCode,
          customerName: o.customerName ?? 'Walk-in Customer',
          customerPhone: o.customerPhone ?? '',
          channel: o.channel,
          status: o.status,
          paymentMethod: o.paymentMethod,
          subtotal,
          taxTotal,
          discountTotal,
          grandTotal,
          cogsTotal,
          grossProfit,
          grossMarginPct,
        };
      });

    const filteredExpenses = expenseRows.filter((e) => {
      if (branchId && e.branchId && e.branchId !== branchId) return false;
      if (startDate && e.expenseDate < startDate) return false;
      if (endDate && e.expenseDate > endDate) return false;
      return true;
    });

    const totalRevenueGrand = round2(filteredOrders.reduce((s, o) => s + o.grandTotal, 0));
    const totalTaxableSales = round2(filteredOrders.reduce((s, o) => s + o.subtotal, 0));
    const totalGstTax = round2(filteredOrders.reduce((s, o) => s + o.taxTotal, 0));
    const totalDiscounts = round2(filteredOrders.reduce((s, o) => s + o.discountTotal, 0));
    const totalCogs = round2(filteredOrders.reduce((s, o) => s + o.cogsTotal, 0));
    const totalGrossProfit = round2(totalTaxableSales - totalCogs);
    const totalOperatingExpenses = round2(
      filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0)
    );
    const netProfit = round2(totalGrossProfit - totalOperatingExpenses);
    const grossMarginPct =
      totalTaxableSales > 0 ? Number(((totalGrossProfit / totalTaxableSales) * 100).toFixed(1)) : 0;

    const summary = {
      orderCount: filteredOrders.length,
      totalRevenueGrand,
      totalTaxableSales,
      totalGstTax,
      totalDiscounts,
      totalCogs,
      totalGrossProfit,
      grossMarginPct,
      totalOperatingExpenses,
      netProfit,
      avgOrderValue: filteredOrders.length > 0 ? round2(totalRevenueGrand / filteredOrders.length) : 0,
    };

    if (logExport === 'csv' || logExport === 'pdf') {
      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser!.id,
        actorEmail: req.dbUser!.email,
        action: `report.sales_exported_${logExport}`,
        resourceType: 'report',
        metadata: {
          format: logExport,
          orderCount: filteredOrders.length,
          branch: activeBranch?.name ?? 'All Branches',
          startDate: startDate || 'all',
          endDate: endDate || 'all',
        },
      });
    }

    return res.json({
      generatedAt: new Date().toISOString(),
      organization: {
        name: orgRows[0]?.name ?? req.tenantContext!.organizationName,
        gstin: orgRows[0]?.gstin ?? null,
      },
      filters: {
        branchId: branchId || null,
        branchLabel: activeBranch ? `${activeBranch.name} (${activeBranch.code})` : 'All Branches',
        startDate: startDate || null,
        endDate: endDate || null,
        channel,
        paymentMethod,
      },
      branches: branchRows,
      summary,
      rows: filteredOrders,
    });
  } catch (error) {
    console.error('Sales report query failed:', error);
    return res.status(500).json({ error: 'Unable to generate sales report.' });
  }
});
