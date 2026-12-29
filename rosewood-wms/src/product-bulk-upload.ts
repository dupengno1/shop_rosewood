import {
  ELIGIBLE_FULFILMENT_METHODS,
  PROPERTY_SKU_PREFIXES,
  type FulfilmentMethodKey,
} from './domain';

export type SupportedBulkProductType = 'rw-general-merchandise' | 'rw-perishable' | 'rw-gift-card' | 'rw-shop';

export type BulkProductRawRow = {
  rowNumber: number;
  productType: string;
  productKey: string;
  sku: string;
  storeKey: string;
  nameEn: string;
  nameZhCn: string;
  nameZhTw: string;
  slugEn: string;
  descriptionEn: string;
  descriptionZhCn: string;
  descriptionZhTw: string;
  categoryKey: string;
  currency: string;
  price: string;
  fulfilmentMethods: string;
  stockOrQuota: string;
  giftCardFormat: string;
  imageUrl: string;
};

export type ExistingProductLookupEntry = {
  id: string;
  key?: string;
  variantId?: number;
  productTypeKey?: string | null;
  productOrigin?: 'global' | 'property' | null;
  ownerStoreKey?: string | null;
};

export type ValidatedBulkProductRow = {
  id: string;
  rowNumber: number;
  valid: boolean;
  errors: string[];
  operation: 'create' | 'update';
  existingProductId?: string;
  existingVariantId?: number;
  tailorStoreKey: string | null;
  hasPriceUpdate: boolean;
  productType: SupportedBulkProductType;
  productKey: string;
  sku: string;
  name: Record<string, string>;
  slugEn: string;
  description?: Record<string, string>;
  categoryKey?: string;
  currency: string;
  centAmount: number;
  fulfilmentMethods: FulfilmentMethodKey[];
  stockOrQuota: number;
  hasStockOrQuotaInput: boolean;
  giftCardFormat: 'digital' | 'physical' | null;
  imageUrl?: string;
  productOrigin: 'global' | 'property';
  ownerStoreKey: string | null;
  targetSelectionKey: string;
  taxCategoryKey: 'rw-standard-tax' | 'rw-zero-tax';
};

export const BULK_UPLOAD_COLUMNS = [
  'productType',
  'productKey',
  'sku',
  'nameEn',
  'nameZhCn',
  'nameZhTw',
  'slugEn',
  'descriptionEn',
  'categoryKey',
  'currency',
  'price',
  'fulfilmentMethods',
  'stockOrQuota',
  'giftCardFormat',
  'imageUrl',
  'storeKey',
  'descriptionZhCn',
  'descriptionZhTw',
] as const;

const HEADER_ALIASES: Record<string, (typeof BULK_UPLOAD_COLUMNS)[number]> = {
  producttype: 'productType',
  type: 'productType',
  productkey: 'productKey',
  key: 'productKey',
  sku: 'sku',
  storekey: 'storeKey',
  store: 'storeKey',
  targetstore: 'storeKey',
  nameen: 'nameEn',
  englishname: 'nameEn',
  productname: 'nameEn',
  name: 'nameEn',
  namezhcn: 'nameZhCn',
  namezhtw: 'nameZhTw',
  slugen: 'slugEn',
  slug: 'slugEn',
  urlslug: 'slugEn',
  descriptionen: 'descriptionEn',
  description: 'descriptionEn',
  descriptionzhcn: 'descriptionZhCn',
  descriptionzhtw: 'descriptionZhTw',
  categorykey: 'categoryKey',
  category: 'categoryKey',
  currency: 'currency',
  currencycode: 'currency',
  price: 'price',
  sellingprice: 'price',
  amount: 'price',
  fulfilmentmethods: 'fulfilmentMethods',
  fulfillmentmethods: 'fulfilmentMethods',
  fulfilment: 'fulfilmentMethods',
  stockorquota: 'stockOrQuota',
  openingstock: 'stockOrQuota',
  stock: 'stockOrQuota',
  quota: 'stockOrQuota',
  giftcardformat: 'giftCardFormat',
  format: 'giftCardFormat',
  imageurl: 'imageUrl',
  image: 'imageUrl',
};

function normalizeHeader(raw: string): (typeof BULK_UPLOAD_COLUMNS)[number] | null {
  const compact = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return HEADER_ALIASES[compact] || null;
}

// --- CRC32 & Minimal OOXML (.xlsx) Builder / Reader (Zero External CVE Dependencies) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function columnIndexToLetters(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function columnLettersToIndex(cellRef: string): number {
  const match = /^([A-Za-z]+)/.exec(cellRef.trim());
  if (!match) return -1;
  const letters = match[1].toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function packZipStored(entries: Array<{name: string; data: Uint8Array}>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = new Uint8Array(30 + nameBytes.length + size);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (no compression)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(entry.data, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof globalThis.DecompressionStream === 'undefined') {
    throw new Error('This browser environment does not support DecompressionStream; upload a .csv file instead.');
  }
  const ds = new globalThis.DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const safeBuffer = new Uint8Array(compressed.length);
  safeBuffer.set(compressed);
  void writer.write(safeBuffer);
  void writer.close();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
      if (total > 15 * 1024 * 1024) throw new Error('Spreadsheet uncompressed payload exceeds the 15 MB safety limit.');
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

async function unpackZipEntries(zipBytes: Uint8Array): Promise<Map<string, string>> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let eocdOffset = -1;
  const minSearch = Math.max(0, zipBytes.length - 65558);
  for (let i = zipBytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid .xlsx workbook archive (missing ZIP directory).');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const files = new Map<string, string>();
  let ptr = centralOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > zipBytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error('Corrupted .xlsx ZIP central directory.');
    }
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const fileName = decoder.decode(zipBytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!fileName.endsWith('.xml') && !fileName.endsWith('.rels')) continue;
    if (localOffset + 30 > zipBytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid local header in .xlsx entry ${fileName}.`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = zipBytes.subarray(dataStart, dataStart + compSize);

    let uncompressed: Uint8Array;
    if (method === 0) uncompressed = rawSlice;
    else if (method === 8) uncompressed = await inflateRawBytes(rawSlice);
    else throw new Error(`Unsupported .xlsx compression method (${method}) in ${fileName}.`);

    files.set(fileName.replace(/^\//, ''), decoder.decode(uncompressed));
  }
  return files;
}

function parseSharedStringsXml(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      parts.push(unescapeXml(tMatch[1]));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowInner = rowMatch[1];
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let autoCol = 0;
    while ((cellMatch = cellRegex.exec(rowInner)) !== null) {
      const attrs = cellMatch[1] || '';
      const cellBody = cellMatch[2] || '';
      const refMatch = /\br="([A-Za-z]+\d+)"/.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : autoCol;
      const effectiveCol = colIdx >= 0 ? colIdx : autoCol;
      autoCol = effectiveCol + 1;

      let textValue = '';
      const cellType = typeMatch ? typeMatch[1] : '';
      if (cellType === 'inlineStr') {
        const tParts: string[] = [];
        const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRegex.exec(cellBody)) !== null) tParts.push(unescapeXml(tm[1]));
        textValue = tParts.join('');
      } else {
        const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(cellBody);
        const rawVal = vMatch ? unescapeXml(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number(rawVal);
          textValue = Number.isInteger(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
        } else {
          textValue = rawVal;
        }
      }
      while (cells.length <= effectiveCol) cells.push('');
      cells[effectiveCol] = textValue.trim();
    }
    if (cells.some(c => c.length > 0)) rows.push(cells);
  }
  return rows;
}

export function parseCsvMatrix(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  return rows;
}

export async function parseProductUploadBytes(bytes: Uint8Array, fileName: string): Promise<BulkProductRawRow[]> {
  if (!bytes || bytes.length === 0) throw new Error('The uploaded file is empty.');
  const isZipXlsx = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  let matrix: string[][];
  if (isZipXlsx || /\.xlsx$/i.test(fileName)) {
    if (!isZipXlsx) throw new Error('The file has an .xlsx extension but is not a valid OOXML Excel workbook.');
    const entries = await unpackZipEntries(bytes);
    const sharedXml = entries.get('xl/sharedStrings.xml') || '';
    const shared = sharedXml ? parseSharedStringsXml(sharedXml) : [];
    const sheetXml =
      entries.get('xl/worksheets/sheet1.xml') ||
      [...entries.entries()].find(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))?.[1];
    if (!sheetXml) throw new Error('No worksheet found inside the uploaded .xlsx workbook.');
    matrix = parseWorksheetXml(sheetXml, shared);
  } else {
    const text = new TextDecoder('utf-8').decode(bytes);
    matrix = parseCsvMatrix(text);
  }

  if (matrix.length < 2) {
    throw new Error('The spreadsheet must contain a header row and at least one product data row.');
  }

  const headerRow = matrix[0];
  const colMapping = new Map<number, (typeof BULK_UPLOAD_COLUMNS)[number]>();
  headerRow.forEach((header, idx) => {
    const mapped = normalizeHeader(header);
    if (mapped) colMapping.set(idx, mapped);
  });

  const mappedValues = [...colMapping.values()];
  if (!mappedValues.includes('sku') && !mappedValues.includes('productKey')) {
    throw new Error('Missing required identifier column "sku" or "productKey" in spreadsheet header.');
  }

  const parsed: BulkProductRawRow[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (!cells.some(c => c.trim().length > 0)) continue;
    const record: BulkProductRawRow = {
      rowNumber: r + 1,
      productType: '',
      productKey: '',
      sku: '',
      storeKey: '',
      nameEn: '',
      nameZhCn: '',
      nameZhTw: '',
      slugEn: '',
      descriptionEn: '',
      descriptionZhCn: '',
      descriptionZhTw: '',
      categoryKey: '',
      currency: '',
      price: '',
      fulfilmentMethods: '',
      stockOrQuota: '',
      giftCardFormat: '',
      imageUrl: '',
    };
    colMapping.forEach((fieldKey, colIdx) => {
      record[fieldKey] = (cells[colIdx] || '').trim();
    });
    parsed.push(record);
  }

  if (parsed.length === 0) throw new Error('No non-empty product rows found in spreadsheet.');
  if (parsed.length > 200) throw new Error('Bulk upload is capped at 200 rows per batch for version safety.');
  return parsed;
}

export function buildRosewoodProductExcelTemplate(operatorStoreKey: string | null): Uint8Array {
  const isProperty = Boolean(operatorStoreKey);
  const storeCode = operatorStoreKey ? operatorStoreKey.replace(/^rosewood-/, '') : 'hk';
  const prefix = operatorStoreKey ? PROPERTY_SKU_PREFIXES[operatorStoreKey]?.[0] || 'PROP-' : 'RW-GLB-';
  const defaultCurrency = storeCode === 'munich' ? 'EUR' : isProperty ? 'HKD' : 'USD';

  const sampleRows: string[][] = isProperty
    ? [
        [
          'rw-general-merchandise',
          `rw-${storeCode}-artisan-tea-tin`,
          `${prefix}TEA-101`,
          'Artisan Oolong Tea Gift Tin',
          '',
          '',
          `rw-${storeCode}-artisan-tea-tin`,
          'Exclusive hotel boutique loose-leaf tea tin.',
          'rw-property-exclusives',
          defaultCurrency,
          '420.00',
          'HomeDelivery;ClickAndCollect',
          '20',
          '',
          '',
          `rosewood-${storeCode}`,
          '',
          '',
        ],
        [
          'rw-perishable',
          `rw-${storeCode}-mille-feuille`,
          `${prefix}CAKE-102`,
          'Vanilla Bean Mille-Feuille',
          '',
          '',
          `rw-${storeCode}-mille-feuille`,
          'Freshly prepared daily patisserie specialty.',
          'rw-patisserie',
          defaultCurrency,
          '480.00',
          'ClickAndCollect',
          '10',
          '',
          '',
          `rosewood-${storeCode}`,
          '',
          '',
        ],
      ]
    : [
        [
          'rw-general-merchandise',
          'rw-glb-cashmere-travel-wrap',
          'RW-GLB-WRAP-101',
          'Cashmere Travel Wrap',
          '',
          '',
          'rw-glb-cashmere-travel-wrap',
          'Rosewood global residences pure cashmere travel wrap.',
          'rw-resort-leisure',
          'USD',
          '290.00',
          'HomeDelivery',
          '15',
          '',
          '',
          '',
          '',
          '',
        ],
        [
          'rw-gift-card',
          'rw-glb-signature-e-voucher-200',
          'RW-GLB-EVOUCH-102',
          'Rosewood Digital Retreat Voucher',
          '',
          '',
          'rw-glb-signature-e-voucher-200',
          'Digital Rosewood voucher fulfilled via Givex and Braze.',
          'rw-gifts-experiences',
          'USD',
          '200.00',
          'DigitalDelivery',
          '0',
          'digital',
          '',
          '',
          '',
          '',
        ],
      ];

  const allRows = [[...BULK_UPLOAD_COLUMNS], ...sampleRows];
  const sheetRowsXml = allRows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  const encoder = new TextEncoder();
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Products" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`;

  return packZipStored([
    {name: '[Content_Types].xml', data: encoder.encode(contentTypes)},
    {name: '_rels/.rels', data: encoder.encode(rootRels)},
    {name: 'xl/workbook.xml', data: encoder.encode(workbook)},
    {name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRels)},
    {name: 'xl/worksheets/sheet1.xml', data: encoder.encode(worksheet)},
  ]);
}

export function validateBulkProductRows(
  rawRows: BulkProductRawRow[],
  options: {
    operatorStoreKey: string | null;
    isGlobalAdmin: boolean;
    existingProductKeys: Set<string>;
    existingSkus: Set<string>;
    validCategoryKeys?: Set<string>;
    mode?: 'create-only' | 'upsert';
    defaultStoreKey?: string | null;
    existingByProductKey?: Map<string, ExistingProductLookupEntry>;
    existingBySku?: Map<string, ExistingProductLookupEntry>;
  }
): ValidatedBulkProductRow[] {
  const seenKeys = new Set<string>();
  const seenSkus = new Set<string>();
  const allowedPrefixes = options.operatorStoreKey ? PROPERTY_SKU_PREFIXES[options.operatorStoreKey] || ['PROP-'] : [];
  const allowUpsert = options.mode === 'upsert';

  return rawRows.map(raw => {
    const errors: string[] = [];
    const rawKeyInput = raw.productKey.trim();
    const rawSkuInput = raw.sku.trim();

    const matchedBySku = rawSkuInput ? options.existingBySku?.get(rawSkuInput) : undefined;
    const matchedByKey = rawKeyInput ? options.existingByProductKey?.get(rawKeyInput) : undefined;
    const existsInProject =
      Boolean(matchedBySku || matchedByKey) ||
      (Boolean(rawKeyInput) && options.existingProductKeys.has(rawKeyInput)) ||
      (Boolean(rawSkuInput) && options.existingSkus.has(rawSkuInput));
    const isUpdate = allowUpsert && existsInProject;
    const matchedExisting = matchedBySku || matchedByKey;

    if (isUpdate && matchedBySku && matchedByKey && matchedBySku.id !== matchedByKey.id) {
      errors.push(`productKey "${rawKeyInput}" and SKU "${rawSkuInput}" belong to different existing products.`);
    }

    const ptRaw = raw.productType.trim() || (isUpdate ? matchedExisting?.productTypeKey || 'rw-general-merchandise' : '');
    const supportedTypes: readonly SupportedBulkProductType[] = isUpdate
      ? ['rw-general-merchandise', 'rw-perishable', 'rw-gift-card', 'rw-shop']
      : ['rw-general-merchandise', 'rw-perishable', 'rw-gift-card'];
    const productType: SupportedBulkProductType = (supportedTypes as readonly string[]).includes(ptRaw)
      ? (ptRaw as SupportedBulkProductType)
      : 'rw-general-merchandise';
    if (!(supportedTypes as readonly string[]).includes(ptRaw)) {
      errors.push(`Unsupported productType "${raw.productType.trim()}" (use rw-general-merchandise, rw-perishable, or rw-gift-card).`);
    }

    const productKey = rawKeyInput || (isUpdate && matchedExisting?.key ? matchedExisting.key : '');
    if (!isUpdate || productKey) {
      if (!/^[a-z0-9][a-z0-9_-]{2,127}$/.test(productKey)) {
        errors.push('productKey must be 3–128 lowercase letters, digits, hyphens or underscores.');
      } else if (seenKeys.has(productKey) && !isUpdate) {
        errors.push(`Duplicate productKey "${productKey}" within spreadsheet.`);
      } else if (!allowUpsert && options.existingProductKeys.has(productKey)) {
        errors.push(`productKey "${productKey}" already exists in the project.`);
      }
    }
    if (productKey) seenKeys.add(productKey);

    const sku = rawSkuInput;
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/.test(sku)) {
      errors.push('sku must be 3–128 alphanumeric, hyphen or underscore characters.');
    } else if (seenSkus.has(sku)) {
      errors.push(`Duplicate SKU "${sku}" within spreadsheet.`);
    } else if (!allowUpsert && options.existingSkus.has(sku)) {
      errors.push(`SKU "${sku}" already exists in the project.`);
    }
    if (sku) seenSkus.add(sku);

    const rawStoreKey = (raw.storeKey || '').trim() || (options.defaultStoreKey || '').trim();
    if (rawStoreKey && !/^rosewood-[a-z0-9_-]{1,64}$/.test(rawStoreKey)) {
      errors.push(`Invalid storeKey "${rawStoreKey}" (expected rosewood-hk, rosewood-munich, or rosewood-global).`);
    }
    const tailorStoreKey =
      rawStoreKey && /^rosewood-[a-z0-9_-]{1,64}$/.test(rawStoreKey)
        ? rawStoreKey
        : isUpdate && options.operatorStoreKey && matchedExisting?.productOrigin !== 'property'
          ? options.operatorStoreKey
          : null;

    if (options.operatorStoreKey) {
      if (tailorStoreKey && tailorStoreKey !== options.operatorStoreKey) {
        errors.push(`Property Admin for ${options.operatorStoreKey} cannot modify Store "${tailorStoreKey}".`);
      }
      if (!isUpdate) {
        if (!allowedPrefixes.some(p => sku.startsWith(p))) {
          errors.push(`Property Admin for ${options.operatorStoreKey} must use SKU prefix ${allowedPrefixes[0]}.`);
        }
      } else if (matchedExisting?.productOrigin === 'property' && matchedExisting.ownerStoreKey && matchedExisting.ownerStoreKey !== options.operatorStoreKey) {
        errors.push(`SKU "${sku}" belongs to ${matchedExisting.ownerStoreKey} and cannot be modified by ${options.operatorStoreKey}.`);
      }
    } else if (options.isGlobalAdmin) {
      if (!isUpdate && /^PROP-/i.test(sku)) {
        errors.push('Global Admin bulk upload creates shared global products; PROP-* SKUs belong to property admins.');
      } else if (isUpdate && matchedExisting?.productOrigin === 'property') {
        errors.push(`Property-exclusive SKU "${sku}" is maintained by ${matchedExisting.ownerStoreKey || 'its owning property admin'}.`);
      }
    } else {
      errors.push('Current operator role is not authorized to bulk-create or update products.');
    }

    const nameEn = raw.nameEn.trim();
    if (!isUpdate && !nameEn) errors.push('nameEn (English Product Name) is required.');
    const name: Record<string, string> = {...(nameEn && {en: nameEn})};
    if (raw.nameZhCn.trim()) name['zh-CN'] = raw.nameZhCn.trim();
    if (raw.nameZhTw.trim()) name['zh-TW'] = raw.nameZhTw.trim();

    const description: Record<string, string> = {};
    if (raw.descriptionEn.trim()) description.en = raw.descriptionEn.trim();
    if (raw.descriptionZhCn.trim()) description['zh-CN'] = raw.descriptionZhCn.trim();
    if (raw.descriptionZhTw.trim()) description['zh-TW'] = raw.descriptionZhTw.trim();

    const slugCandidate = (raw.slugEn.trim() || productKey || sku.toLowerCase()).toLowerCase().replace(/_/g, '-');
    if (!isUpdate && !/^[a-z0-9][a-z0-9-]{1,127}$/.test(slugCandidate)) {
      errors.push('slugEn must contain only lowercase letters, digits and hyphens.');
    }

    const currencyRaw = raw.currency.trim().toUpperCase();
    const priceRaw = raw.price.trim();
    const hasPriceUpdate = Boolean(currencyRaw || priceRaw);
    let currency = currencyRaw || 'USD';
    let centAmount = 0;
    if (!isUpdate || hasPriceUpdate) {
      if (!['USD', 'HKD', 'EUR', 'GBP'].includes(currencyRaw)) {
        errors.push(`Unsupported currency "${currencyRaw}" (use USD, HKD, EUR, or GBP).`);
      }
      if (!/^\d+(?:\.\d{1,2})?$/.test(priceRaw)) {
        errors.push(`Invalid price "${raw.price}" (use non-negative decimal such as 680.00).`);
      } else {
        const [whole, frac = ''] = priceRaw.split('.');
        centAmount = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
      }
      if (isUpdate && options.operatorStoreKey && matchedExisting?.productOrigin !== 'property') {
        errors.push(
          `Property Admin cannot alter commercial pricing on shared global SKU "${sku}"; leave currency/price blank to update ${options.operatorStoreKey} Store Tailoring only, or run as Global Admin.`
        );
      }
    }

    if (isUpdate && !hasPriceUpdate && Object.keys(name).length === 0 && Object.keys(description).length === 0 && !raw.stockOrQuota.trim()) {
      errors.push('Update row must specify at least one localized name, description, price, or stock/quota value.');
    }

    const giftFormatRaw = raw.giftCardFormat.trim().toLowerCase();
    let giftCardFormat: 'digital' | 'physical' | null = null;
    if (productType === 'rw-gift-card') {
      if (giftFormatRaw === 'physical') giftCardFormat = 'physical';
      else if (!giftFormatRaw || giftFormatRaw === 'digital') giftCardFormat = 'digital';
      else errors.push(`Invalid giftCardFormat "${raw.giftCardFormat}" (use digital or physical).`);
    }

    const defaultMethods: FulfilmentMethodKey[] =
      productType === 'rw-perishable'
        ? ['ClickAndCollect']
        : productType === 'rw-gift-card'
          ? giftCardFormat === 'physical'
            ? ['HomeDelivery']
            : ['DigitalDelivery']
          : options.operatorStoreKey
            ? ['HomeDelivery', 'ClickAndCollect']
            : ['HomeDelivery'];

    const rawMethods = raw.fulfilmentMethods
      .split(/[;,|]/)
      .map(s => s.trim())
      .filter(Boolean);
    const fulfilmentMethods: FulfilmentMethodKey[] = rawMethods.length
      ? (rawMethods.filter((m): m is FulfilmentMethodKey =>
          (ELIGIBLE_FULFILMENT_METHODS as readonly string[]).includes(m)
        ) as FulfilmentMethodKey[])
      : defaultMethods;
    if (rawMethods.length && fulfilmentMethods.length !== rawMethods.length) {
      errors.push('fulfilmentMethods contains unsupported values (allowed: HomeDelivery, ClickAndCollect, DigitalDelivery).');
    }

    const hasStockOrQuotaInput = raw.stockOrQuota.trim().length > 0;
    const stockStr = raw.stockOrQuota.trim() || '0';
    let stockOrQuota = 0;
    if (!/^\d+$/.test(stockStr) || Number(stockStr) > 100000) {
      errors.push('stockOrQuota must be an integer between 0 and 100000.');
    } else {
      stockOrQuota = Number(stockStr);
    }

    const categoryKey = raw.categoryKey.trim() || undefined;
    if (categoryKey && options.validCategoryKeys && options.validCategoryKeys.size > 0 && !options.validCategoryKeys.has(categoryKey)) {
      errors.push(`Unknown categoryKey "${categoryKey}".`);
    }

    const imageUrl = raw.imageUrl.trim() || undefined;
    if (imageUrl && !/^https:\/\/\S+$/i.test(imageUrl)) {
      errors.push('imageUrl must be a valid https:// URL.');
    }

    const productOrigin: 'global' | 'property' =
      isUpdate && matchedExisting?.productOrigin
        ? matchedExisting.productOrigin
        : options.operatorStoreKey
          ? 'property'
          : 'global';
    const ownerStoreKey =
      isUpdate && matchedExisting?.productOrigin === 'property'
        ? matchedExisting.ownerStoreKey || options.operatorStoreKey
        : isUpdate
          ? null
          : options.operatorStoreKey;
    const targetSelectionKey = isUpdate
      ? tailorStoreKey && productOrigin !== 'property'
        ? `${tailorStoreKey}-curated`
        : ownerStoreKey
          ? `${ownerStoreKey}-local`
          : 'rosewood-global-catalog'
      : options.operatorStoreKey
        ? `${options.operatorStoreKey}-local`
        : 'rosewood-global-catalog';
    const taxCategoryKey = productType === 'rw-gift-card' ? 'rw-zero-tax' : 'rw-standard-tax';

    return {
      id: `row-${raw.rowNumber}`,
      rowNumber: raw.rowNumber,
      valid: errors.length === 0,
      errors,
      operation: isUpdate ? 'update' : 'create',
      ...(matchedExisting?.id ? {existingProductId: matchedExisting.id} : {}),
      ...(matchedExisting?.variantId ? {existingVariantId: matchedExisting.variantId} : {}),
      tailorStoreKey,
      hasPriceUpdate: !isUpdate || hasPriceUpdate,
      productType,
      productKey,
      sku,
      name,
      slugEn: slugCandidate,
      ...(Object.keys(description).length > 0 && {description}),
      ...(categoryKey && {categoryKey}),
      currency,
      centAmount,
      fulfilmentMethods,
      stockOrQuota,
      hasStockOrQuotaInput,
      giftCardFormat,
      ...(imageUrl && {imageUrl}),
      productOrigin,
      ownerStoreKey,
      targetSelectionKey,
      taxCategoryKey,
    };
  });
}
