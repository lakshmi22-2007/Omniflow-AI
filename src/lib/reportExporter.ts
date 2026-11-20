import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { buildCsvContent, buildReportFilename } from './csvUtils';

export interface InventoryReportRow {
  productId: string;
  sku: string;
  barcode: string;
  name: string;
  brand: string;
  categoryName: string;
  hsnCode: string;
  baseUnit: string;
  gstRate: number;
  costPrice: number;
  sellingPrice: number;
  mrp: number;
  marginPct: number;
  qtyOnHand: number;
  batchCount: number;
  reorderThreshold: number;
  stockStatus: string;
  isLowStock: boolean;
  nearestExpiry: string | null;
  isExpiring30d: boolean;
  stockCostValue: number;
  stockRetailValue: number;
}

export interface InventoryReportPayload {
  generatedAt: string;
  organization: { name: string; gstin: string | null };
  filters: { branchId: string | null; branchLabel: string; stockStatus: string };
  branches: Array<{ id: string; name: string; code: string; city: string }>;
  summary: {
    totalSkus: number;
    totalUnitsOnHand: number;
    totalCostValuationInr: number;
    totalRetailValuationInr: number;
    lowStockSkus: number;
    outOfStockSkus: number;
    expiring30dSkus: number;
  };
  rows: InventoryReportRow[];
}

export interface SalesReportRow {
  id: string;
  orderNo: string;
  createdAt: string;
  branchName: string;
  branchCode: string;
  customerName: string;
  customerPhone: string;
  channel: string;
  status: string;
  paymentMethod: string;
  subtotal: number;
  taxTotal: number;
  discountTotal: number;
  grandTotal: number;
  cogsTotal: number;
  grossProfit: number;
  grossMarginPct: number;
}

export interface SalesReportPayload {
  generatedAt: string;
  organization: { name: string; gstin: string | null };
  filters: {
    branchId: string | null;
    branchLabel: string;
    startDate: string | null;
    endDate: string | null;
    channel: string;
    paymentMethod: string;
  };
  branches: Array<{ id: string; name: string; code: string; city: string }>;
  summary: {
    orderCount: number;
    totalRevenueGrand: number;
    totalTaxableSales: number;
    totalGstTax: number;
    totalDiscounts: number;
    totalCogs: number;
    totalGrossProfit: number;
    grossMarginPct: number;
    totalOperatingExpenses: number;
    netProfit: number;
    avgOrderValue: number;
  };
  rows: SalesReportRow[];
}

function formatPdfCurrency(amount: number): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return `INR ${formatted}`;
}

function formatStockStatusLabel(status: string): string {
  switch (status) {
    case 'out_of_stock':
      return 'Out of Stock';
    case 'critical':
      return 'Critical Low';
    case 'low':
      return 'Low Stock';
    default:
      return 'Healthy';
  }
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// PRODUCT INVENTORY EXPORTS (CSV & FORMATTED PDF)
// ============================================================================

export function exportInventoryReportCsv(report: InventoryReportPayload): string {
  const headers = [
    'SKU',
    'Barcode',
    'Product Name',
    'Brand',
    'Category',
    'HSN Code',
    'Unit',
    'GST %',
    'Cost Price (INR)',
    'Selling Price (INR)',
    'MRP (INR)',
    'Gross Margin %',
    'Qty On Hand',
    'Reorder Threshold',
    'Stock Status',
    'Nearest Expiry',
    'Stock Cost Value (INR)',
    'Stock Retail Value (INR)',
  ];

  const rows = report.rows.map((r) => [
    r.sku,
    r.barcode,
    r.name,
    r.brand,
    r.categoryName,
    r.hsnCode,
    r.baseUnit,
    r.gstRate,
    r.costPrice.toFixed(2),
    r.sellingPrice.toFixed(2),
    r.mrp.toFixed(2),
    r.marginPct.toFixed(1),
    r.qtyOnHand,
    r.reorderThreshold,
    formatStockStatusLabel(r.stockStatus),
    r.nearestExpiry ?? 'N/A',
    r.stockCostValue.toFixed(2),
    r.stockRetailValue.toFixed(2),
  ]);

  const csv = buildCsvContent(headers, rows, true);
  const filename = buildReportFilename('inventory-report', report.organization.name, 'csv');
  downloadBlobFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
  return filename;
}

export function exportInventoryReportPdf(report: InventoryReportPayload): string {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 36;

  // Header Banner
  doc.setFillColor(15, 118, 110); // Teal-700
  doc.rect(0, 0, pageWidth, 62, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Product Inventory & Stock Valuation Report', margin, 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const subtitleParts = [
    report.organization.name,
    report.organization.gstin ? `GSTIN: ${report.organization.gstin}` : null,
    `Branch: ${report.filters.branchLabel}`,
    `Generated: ${new Date(report.generatedAt).toLocaleString('en-IN')}`,
  ].filter(Boolean);
  doc.text(subtitleParts.join('  |  '), margin, 46);

  // Executive KPI Strip
  const kpiTop = 78;
  const kpiWidth = (pageWidth - margin * 2 - 24) / 4;
  const kpis = [
    { label: 'Total SKUs', value: String(report.summary.totalSkus) },
    { label: 'Units On Hand', value: report.summary.totalUnitsOnHand.toLocaleString('en-IN') },
    { label: 'Cost Valuation', value: formatPdfCurrency(report.summary.totalCostValuationInr) },
    {
      label: 'Low / Out of Stock',
      value: `${report.summary.lowStockSkus} Low (${report.summary.outOfStockSkus} OOS)`,
    },
  ];

  kpis.forEach((kpi, i) => {
    const x = margin + i * (kpiWidth + 8);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, kpiTop, kpiWidth, 44, 4, 4, 'FD');

    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(kpi.label, x + 10, kpiTop + 15);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(kpi.value, x + 10, kpiTop + 33);
  });

  // Inventory Table
  autoTable(doc, {
    startY: kpiTop + 58,
    margin: { left: margin, right: margin, bottom: 36 },
    head: [
      [
        'SKU',
        'Product Name',
        'Category',
        'HSN',
        'GST%',
        'Cost',
        'Sell',
        'MRP',
        'On Hand',
        'Min',
        'Expiry',
        'Cost Value',
        'Status',
      ],
    ],
    body: report.rows.map((r) => [
      r.sku,
      r.name,
      r.categoryName,
      r.hsnCode || '-',
      `${r.gstRate}%`,
      r.costPrice.toFixed(2),
      r.sellingPrice.toFixed(2),
      r.mrp.toFixed(2),
      `${r.qtyOnHand} ${r.baseUnit}`,
      String(r.reorderThreshold),
      r.nearestExpiry ?? '-',
      r.stockCostValue.toFixed(2),
      formatStockStatusLabel(r.stockStatus),
    ]),
    foot: [
      [
        'TOTAL',
        `${report.summary.totalSkus} SKUs`,
        '',
        '',
        '',
        '',
        '',
        '',
        report.summary.totalUnitsOnHand.toLocaleString('en-IN'),
        '',
        '',
        formatPdfCurrency(report.summary.totalCostValuationInr),
        '',
      ],
    ],
    styles: {
      fontSize: 7.5,
      cellPadding: 4,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      11: { halign: 'right' },
    },
    didDrawPage: (hookData) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `OmniFlow AI · ${report.organization.name} · Product Inventory Report`,
        margin,
        doc.internal.pageSize.getHeight() - 16
      );
      doc.text(
        `Page ${hookData.pageNumber} of ${pageCount}`,
        pageWidth - margin,
        doc.internal.pageSize.getHeight() - 16,
        { align: 'right' }
      );
    },
  });

  const filename = buildReportFilename('inventory-report', report.organization.name, 'pdf');
  const blob = doc.output('blob');
  downloadBlobFile(blob, filename);
  return filename;
}

// ============================================================================
// SALES & PROFITABILITY EXPORTS (CSV & FORMATTED PDF)
// ============================================================================

export function exportSalesReportCsv(report: SalesReportPayload): string {
  const headers = [
    'Order No',
    'Order Date',
    'Branch',
    'Channel',
    'Customer',
    'Customer Phone',
    'Payment Method',
    'Status',
    'Taxable Subtotal (INR)',
    'GST Tax (INR)',
    'Discount (INR)',
    'Grand Total / Revenue (INR)',
    'COGS (INR)',
    'Gross Profit (INR)',
    'Gross Margin %',
  ];

  const rows = report.rows.map((r) => [
    r.orderNo,
    new Date(r.createdAt).toLocaleString('en-IN'),
    `${r.branchName} (${r.branchCode})`,
    r.channel.toUpperCase(),
    r.customerName,
    r.customerPhone,
    r.paymentMethod.toUpperCase(),
    r.status,
    r.subtotal.toFixed(2),
    r.taxTotal.toFixed(2),
    r.discountTotal.toFixed(2),
    r.grandTotal.toFixed(2),
    r.cogsTotal.toFixed(2),
    r.grossProfit.toFixed(2),
    r.grossMarginPct.toFixed(1),
  ]);

  // Append structured P&L summary footer rows
  rows.push([]);
  rows.push(['SUMMARY METRIC', 'AMOUNT (INR)']);
  rows.push(['Total Revenue (Grand Total)', report.summary.totalRevenueGrand.toFixed(2)]);
  rows.push(['Taxable Sales (Ex-GST)', report.summary.totalTaxableSales.toFixed(2)]);
  rows.push(['Total GST Collected', report.summary.totalGstTax.toFixed(2)]);
  rows.push(['Total COGS', report.summary.totalCogs.toFixed(2)]);
  rows.push(['Gross Profit (Taxable Sales - COGS)', report.summary.totalGrossProfit.toFixed(2)]);
  rows.push(['Operating Expenses', report.summary.totalOperatingExpenses.toFixed(2)]);
  rows.push(['Net Profit (Gross Profit - Expenses)', report.summary.netProfit.toFixed(2)]);

  const csv = buildCsvContent(headers, rows, true);
  const filename = buildReportFilename('sales-report', report.organization.name, 'csv');
  downloadBlobFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
  return filename;
}

export function exportSalesReportPdf(report: SalesReportPayload): string {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 36;

  // Header Banner
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, pageWidth, 62, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Sales, GST & Profitability Statement', margin, 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const dateRange =
    report.filters.startDate || report.filters.endDate
      ? `${report.filters.startDate || 'Start'} to ${report.filters.endDate || 'Present'}`
      : 'All Dates';
  const subtitleParts = [
    report.organization.name,
    report.organization.gstin ? `GSTIN: ${report.organization.gstin}` : null,
    `Branch: ${report.filters.branchLabel}`,
    `Period: ${dateRange}`,
    `Generated: ${new Date(report.generatedAt).toLocaleString('en-IN')}`,
  ].filter(Boolean);
  doc.text(subtitleParts.join('  |  '), margin, 46);

  // Executive Financial KPI Strip (strictly distinguishing Revenue, Gross Profit, Expenses, Net Profit)
  const kpiTop = 78;
  const kpiWidth = (pageWidth - margin * 2 - 24) / 4;
  const kpis = [
    {
      label: `Total Revenue (${report.summary.orderCount} Orders)`,
      value: formatPdfCurrency(report.summary.totalRevenueGrand),
    },
    {
      label: `Gross Profit (${report.summary.grossMarginPct}% GM)`,
      value: formatPdfCurrency(report.summary.totalGrossProfit),
    },
    {
      label: 'Operating Expenses',
      value: formatPdfCurrency(report.summary.totalOperatingExpenses),
    },
    {
      label: 'Net Profit (After Expenses)',
      value: formatPdfCurrency(report.summary.netProfit),
    },
  ];

  kpis.forEach((kpi, i) => {
    const x = margin + i * (kpiWidth + 8);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, kpiTop, kpiWidth, 44, 4, 4, 'FD');

    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(kpi.label, x + 10, kpiTop + 15);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(kpi.value, x + 10, kpiTop + 33);
  });

  // Sales Table
  autoTable(doc, {
    startY: kpiTop + 58,
    margin: { left: margin, right: margin, bottom: 36 },
    head: [
      [
        'Order No',
        'Date',
        'Branch',
        'Channel',
        'Customer',
        'Pay',
        'Taxable',
        'GST',
        'Discount',
        'Revenue',
        'COGS',
        'Gross Profit',
      ],
    ],
    body: report.rows.map((r) => [
      r.orderNo,
      new Date(r.createdAt).toLocaleDateString('en-IN'),
      r.branchCode,
      r.channel.toUpperCase(),
      r.customerName,
      r.paymentMethod.toUpperCase(),
      r.subtotal.toFixed(2),
      r.taxTotal.toFixed(2),
      r.discountTotal.toFixed(2),
      r.grandTotal.toFixed(2),
      r.cogsTotal.toFixed(2),
      r.grossProfit.toFixed(2),
    ]),
    foot: [
      [
        'TOTAL',
        `${report.summary.orderCount} Bills`,
        '',
        '',
        '',
        '',
        report.summary.totalTaxableSales.toFixed(2),
        report.summary.totalGstTax.toFixed(2),
        report.summary.totalDiscounts.toFixed(2),
        report.summary.totalRevenueGrand.toFixed(2),
        report.summary.totalCogs.toFixed(2),
        report.summary.totalGrossProfit.toFixed(2),
      ],
    ],
    styles: {
      fontSize: 7.5,
      cellPadding: 4,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
      11: { halign: 'right' },
    },
    didDrawPage: (hookData) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `OmniFlow AI · ${report.organization.name} · Sales & Profitability Report (GST Tax Total: ${formatPdfCurrency(report.summary.totalGstTax)})`,
        margin,
        doc.internal.pageSize.getHeight() - 16
      );
      doc.text(
        `Page ${hookData.pageNumber} of ${pageCount}`,
        pageWidth - margin,
        doc.internal.pageSize.getHeight() - 16,
        { align: 'right' }
      );
    },
  });

  const filename = buildReportFilename('sales-report', report.organization.name, 'pdf');
  const blob = doc.output('blob');
  downloadBlobFile(blob, filename);
  return filename;
}
