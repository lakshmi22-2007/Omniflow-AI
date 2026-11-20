import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvContent,
  buildReportFilename,
  escapeCsvCell,
} from '../src/lib/csvUtils.ts';

test('escapes commas, quotes, newlines, and neutralizes spreadsheet formula injection in CSV cells', () => {
  assert.equal(escapeCsvCell('Ponni Rice, 5kg'), '"Ponni Rice, 5kg"');
  assert.equal(escapeCsvCell('Aachi "Special" Masala'), '"Aachi ""Special"" Masala"');
  assert.equal(escapeCsvCell('Line 1\nLine 2'), '"Line 1\nLine 2"');
  assert.equal(escapeCsvCell(null), '');
  assert.equal(escapeCsvCell(undefined), '');
  assert.equal(escapeCsvCell(-120.5), '-120.5');
  assert.equal(escapeCsvCell('-45.00'), '-45.00');
  // Non-numeric formula injection protection
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(escapeCsvCell('@CMD()'), "'@CMD()");
});

test('builds UTF-8 BOM prefixed RFC 4180 CSV content with CRLF line endings', () => {
  const csv = buildCsvContent(
    ['SKU', 'Product', 'Price'],
    [
      ['GRC-01', 'Idhayam Oil, 1L', 245.5],
      ['GRC-02', 'Basmati Rice', 380],
    ]
  );

  assert.equal(csv.startsWith('\uFEFF'), true);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'SKU,Product,Price');
  assert.equal(lines[1], 'GRC-01,"Idhayam Oil, 1L",245.5');
  assert.equal(lines[2], 'GRC-02,Basmati Rice,380');
});

test('generates clean tenant-scoped dated filenames for CSV and PDF exports', () => {
  const ref = new Date('2026-11-19T12:00:00Z');
  assert.equal(
    buildReportFilename('inventory-report', 'Kaveri Fresh Mart (TN)', 'pdf', ref),
    'inventory-report-kaveri-fresh-mart-tn-2026-11-19.pdf'
  );
  assert.equal(
    buildReportFilename('sales-report', 'Meenakshi Care', 'csv', ref),
    'sales-report-meenakshi-care-2026-11-19.csv'
  );
});
