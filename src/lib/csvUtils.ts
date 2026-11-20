export type CsvPrimitive = string | number | boolean | null | undefined;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula injection
 * on non-numeric strings starting with =, +, -, or @.
 */
export function escapeCsvCell(value: CsvPrimitive): string {
  if (value === null || value === undefined) return '';
  let str = String(value);

  // Neutralize formula injection only for non-numeric strings
  if (
    typeof value === 'string' &&
    /^[=+\-@\t\r]/.test(str) &&
    !/^-?\d+(\.\d+)?$/.test(str.trim())
  ) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a UTF-8 BOM-prefixed RFC 4180 CSV string with CRLF line endings
 * so Microsoft Excel and Google Sheets render currency symbols and Unicode accurately.
 */
export function buildCsvContent(
  headers: string[],
  rows: CsvPrimitive[][],
  includeBom = true
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  const body = [headerLine, ...dataLines].join('\r\n');
  return includeBom ? `\uFEFF${body}` : body;
}

export function buildReportFilename(
  prefix: string,
  orgName: string,
  extension: 'csv' | 'pdf',
  date: Date = new Date()
): string {
  const safeOrg = orgName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'omniflow';
  const datePart = date.toISOString().slice(0, 10);
  return `${prefix}-${safeOrg}-${datePart}.${extension}`;
}
