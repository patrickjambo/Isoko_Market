import { inflateRawSync } from 'node:zlib';
import { generateExcelWorkbook } from '@/lib/export/excel';

export type ImportProductRow = {
  rowNumber: number;
  name: string;
  sellingPrice: number;
  quantity: number;
  costPrice: number | null;
  category: string;
  sku: string;
  barcode: string;
  visibility: 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE';
  lowStockThreshold: number | null;
  description: string;
};

export const STORE_TEMPLATE_COLUMNS = [
  { header: 'name', key: 'name', width: 28 },
  { header: 'selling_price', key: 'selling_price', width: 16 },
  { header: 'quantity', key: 'quantity', width: 12 },
  { header: 'cost_price', key: 'cost_price', width: 16 },
  { header: 'category', key: 'category', width: 20 },
  { header: 'sku', key: 'sku', width: 16 },
  { header: 'barcode', key: 'barcode', width: 18 },
  { header: 'visibility', key: 'visibility', width: 16 },
  { header: 'low_stock_threshold', key: 'low_stock_threshold', width: 20 },
  { header: 'description', key: 'description', width: 34 },
];

const TEMPLATE_SAMPLE_ROWS = [
  {
    name: 'Samsung Galaxy A14 128GB',
    selling_price: 185000,
    quantity: 10,
    cost_price: 155000,
    category: 'Electronics',
    sku: 'SAM-A14-128',
    barcode: '8806094931120',
    visibility: 'STORE_CATALOG',
    low_stock_threshold: 3,
    description: 'Brand new sealed phone with 1 year warranty',
  },
  {
    name: 'Men Cotton Polo Shirt (Blue)',
    selling_price: 15000,
    quantity: 25,
    cost_price: 9500,
    category: 'Fashion',
    sku: 'POLO-BLU-01',
    barcode: '',
    visibility: 'PRIVATE',
    low_stock_threshold: 5,
    description: '',
  },
];

/** Generate downloadable CSV import template with sample rows. */
export function buildCsvImportTemplate(): string {
  const headers = STORE_TEMPLATE_COLUMNS.map((c) => c.header);
  const escape = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.join(','),
    ...TEMPLATE_SAMPLE_ROWS.map((r) =>
      headers.map((h) => escape((r as Record<string, unknown>)[h])).join(',')
    ),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

/** Generate downloadable Excel (.xlsx) import template using Zenova's native OOXML builder. */
export function buildExcelImportTemplate(): Buffer {
  return generateExcelWorkbook({
    sheetName: 'Products',
    columns: STORE_TEMPLATE_COLUMNS,
    rows: TEMPLATE_SAMPLE_ROWS,
  });
}

/** Parse RFC-4180 CSV text cleanly into 2D string rows. */
export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/** Extract entries from a standard PKZIP / .xlsx buffer without external dependencies. */
function extractZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory (PK\x05\x06) scanning from the end
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid Excel (.xlsx) archive.');
  }

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < cdCount; i++) {
    if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(cdOffset + 10);
    const compressedSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const name = buf.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);

    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      entries.set(name, Buffer.from(rawSlice));
    } else if (compressionMethod === 8) {
      entries.set(name, inflateRawSync(rawSlice));
    }
  }

  return entries;
}

/** Parse the first worksheet of an `.xlsx` buffer into a 2D string array. */
export function parseXlsxMatrix(buf: Buffer): string[][] {
  const entries = extractZipEntries(buf);

  const sharedStringsXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const siMatches = sharedStringsXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const inner = m[1] ?? '';
      const parts: string[] = [];
      for (const tMatch of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
        parts.push(decodeXmlEntities(tMatch[1] ?? ''));
      }
      sharedStrings.push(parts.join(''));
    }
  }

  const sheetEntry =
    entries.get('xl/worksheets/sheet1.xml') ??
    [...entries.entries()].find(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))?.[1];

  if (!sheetEntry) {
    throw new Error('No worksheet found inside the uploaded Excel file.');
  }

  const sheetXml = sheetEntry.toString('utf8');
  const matrix: string[][] = [];

  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowBody = rowMatch[1] ?? '';
    const cells: string[] = [];

    for (const cellMatch of rowBody.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]!) : cells.length;
      const cellType = typeMatch?.[1] ?? 'n';

      let val = '';
      if (cellType === 'inlineStr') {
        const parts: string[] = [];
        for (const tMatch of body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
          parts.push(decodeXmlEntities(tMatch[1] ?? ''));
        }
        val = parts.join('');
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const raw = decodeXmlEntities(vMatch?.[1] ?? '');
        if (cellType === 's') {
          val = sharedStrings[Number(raw)] ?? '';
        } else if (cellType === 'b') {
          val = raw === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = raw;
        }
      }

      while (cells.length <= colIdx) cells.push('');
      cells[colIdx] = val.trim();
    }

    if (cells.some((c) => c !== '')) matrix.push(cells);
  }

  return matrix;
}

function normalizeHeader(h: string): string {
  return h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function pickCol(headers: string[], aliases: string[]): number {
  for (const a of aliases) {
    const idx = headers.indexOf(a);
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseNumberCell(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseVisibility(raw: string | undefined): 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE' {
  const v = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '_');
  if (v === 'PRIVATE' || v === 'INVENTORY' || v === 'INVENTORY_ONLY') return 'PRIVATE';
  if (v === 'MARKETPLACE' || v === 'PUBLIC_AD' || v === 'AD') return 'MARKETPLACE';
  return 'STORE_CATALOG';
}

export type ParsedSpreadsheetResult = {
  rows: ImportProductRow[];
  errors: Array<{ rowNumber: number; message: string }>;
};

/**
 * Parse and validate an imported CSV or XLSX matrix into structured product rows
 * ready for preview, duplicate checking, and batched database import.
 */
export function parseProductImportMatrix(matrix: string[][]): ParsedSpreadsheetResult {
  if (matrix.length < 2) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, message: 'The file needs a header row and at least one product row.' }],
    };
  }

  const headers = matrix[0]!.map(normalizeHeader);
  const nameIdx = pickCol(headers, ['name', 'product_name', 'product', 'title', 'item', 'item_name']);
  const priceIdx = pickCol(headers, ['selling_price', 'price', 'unit_price', 'sale_price']);
  const qtyIdx = pickCol(headers, ['quantity', 'qty', 'stock', 'available_quantity', 'physical_stock']);
  const costIdx = pickCol(headers, ['cost_price', 'purchase_cost', 'cost', 'buying_price']);
  const catIdx = pickCol(headers, ['category', 'category_name']);
  const skuIdx = pickCol(headers, ['sku', 'code', 'product_code']);
  const barcodeIdx = pickCol(headers, ['barcode', 'ean', 'upc']);
  const visIdx = pickCol(headers, ['visibility', 'display']);
  const threshIdx = pickCol(headers, ['low_stock_threshold', 'low_stock', 'reorder_level', 'min_stock']);
  const descIdx = pickCol(headers, ['description', 'details', 'notes']);

  if (nameIdx === -1 || priceIdx === -1 || qtyIdx === -1) {
    return {
      rows: [],
      errors: [
        {
          rowNumber: 1,
          message:
            'Missing required columns. Ensure your header row includes name, selling_price, and quantity (download the template to match column names).',
        },
      ],
    };
  }

  const rows: ImportProductRow[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i]!;
    const rowNumber = i + 1;
    const name = (r[nameIdx] ?? '').trim();
    const price = parseNumberCell(r[priceIdx]);
    const qty = parseNumberCell(r[qtyIdx]);
    const cost = costIdx !== -1 ? parseNumberCell(r[costIdx]) : null;
    const threshold = threshIdx !== -1 ? parseNumberCell(r[threshIdx]) : null;

    if (!name && price === null && qty === null) continue;

    if (name.length < 2) {
      errors.push({ rowNumber, message: 'Product name must be at least 2 characters.' });
      continue;
    }
    if (price === null || price <= 0) {
      errors.push({ rowNumber, message: `"${name}": selling price must be greater than 0.` });
      continue;
    }
    if (qty === null || qty < 0 || !Number.isInteger(qty)) {
      errors.push({ rowNumber, message: `"${name}": quantity must be a whole number 0 or greater.` });
      continue;
    }
    if (cost !== null && cost < 0) {
      errors.push({ rowNumber, message: `"${name}": purchase cost cannot be negative.` });
      continue;
    }

    rows.push({
      rowNumber,
      name: name.slice(0, 120),
      sellingPrice: Math.round(price),
      quantity: qty,
      costPrice: cost !== null ? Math.round(cost) : null,
      category: catIdx !== -1 ? (r[catIdx] ?? '').trim().slice(0, 80) : '',
      sku: skuIdx !== -1 ? (r[skuIdx] ?? '').trim().slice(0, 60) : '',
      barcode: barcodeIdx !== -1 ? (r[barcodeIdx] ?? '').trim().slice(0, 60) : '',
      visibility: visIdx !== -1 ? parseVisibility(r[visIdx]) : 'STORE_CATALOG',
      lowStockThreshold: threshold !== null && threshold >= 0 ? Math.round(threshold) : null,
      description: descIdx !== -1 ? (r[descIdx] ?? '').trim().slice(0, 2000) : '',
    });
  }

  return { rows, errors };
}
