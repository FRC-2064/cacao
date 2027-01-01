import type {
  Account,
  Expense,
  PurchaseProject,
  PurchaseRequest,
  PurchaseVendor,
  Purchasing,
  VendorAccountStatus,
  VendorQuickOrderFormat,
  VendorTaxExemptStatus
} from '../types';

export function toBuy(r: PurchaseRequest) {
  return r.status === 'approved' ? r.quantity - r.ordered : 0;
}

// Unallocated units and placed orders are disjoint. Partial receipts never
// enter this calculation. The amount moves into expenses only at settlement.
export function reservations({ requests, orders }: Pick<Purchasing, 'requests' | 'orders'>) {
  const totals: Partial<Record<Account, number>> = {};
  function add(account: Account, cents: number) {
    totals[account] = (totals[account] ?? 0) + cents;
  }
  for (const r of requests) {
    if (r.account) add(r.account, toBuy(r) * r.unitCents);
  }
  for (const o of orders) {
    if (o.payment === 'personal') add(o.account, o.totalCents);
    if (o.payment === 'unpaid') add(o.account, o.estimateCents - o.cancelledCents);
  }
  return totals;
}

export const vendorKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function findVendorProfile(
  vendorName: string,
  vendors: PurchaseVendor[] = []
): PurchaseVendor | undefined {
  const k = vendorKey(vendorName);
  if (!k) return undefined;
  return vendors.find(
    (v) => vendorKey(v.name) === k || v.aliases.some((alias) => vendorKey(alias) === k)
  );
}

export function canonicalVendorName(vendorName: string, vendors: PurchaseVendor[] = []): string {
  return findVendorProfile(vendorName, vendors)?.name ?? vendorName.trim();
}

/** Unlinked expenses that may already cover an order, by what a mentor should do about them. */
export function checkoutMatches(
  expenses: Expense[],
  {
    request,
    account,
    cents,
    vendors
  }: {
    request: Pick<PurchaseRequest, 'vendor' | 'seasonId' | 'category' | 'grantId'>;
    account: Account;
    cents: number;
    vendors: PurchaseVendor[];
  }
) {
  const vendor = (name: string) => vendorKey(canonicalVendorName(name, vendors));
  const same = expenses.filter(
    (e) =>
      !e.purchaseOrderId &&
      vendor(e.vendor) === vendor(request.vendor) &&
      e.seasonId === request.seasonId &&
      e.currency === 'USD' &&
      e.category === request.category &&
      (!e.linkedGrantId || e.linkedGrantId === request.grantId) &&
      (e.finalPaidAmount ?? e.amount) === cents / 100
  );
  const personal = (e: Expense) => e.paymentMethod === 'personal_reimbursement';
  return {
    /** Open reimbursement requests: link one rather than filing another. */
    claims: same.filter((e) => personal(e) && ['pending_approval', 'approved'].includes(e.status)),
    /** Money already recorded as spent: possibly this purchase, possibly a repeat of it. */
    recorded: same.filter((e) => ['purchased', 'reimbursed'].includes(e.status)),
    /** Team payments that can be linked to this order. */
    payments: same.filter((e) => e.status === 'purchased' && e.account === account && !personal(e))
  };
}

export function buyingGroups(requests: PurchaseRequest[], vendors: PurchaseVendor[] = []) {
  const groups = new Map<string, PurchaseRequest[]>();
  for (const r of requests) {
    if (!toBuy(r)) continue;
    const vName = canonicalVendorName(r.vendor, vendors);
    const key = JSON.stringify([vendorKey(vName), r.account, r.category, r.seasonId, r.grantId]);
    const group = groups.get(key) ?? [];
    group.push(r);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    canonicalVendorName(a[0].vendor, vendors).localeCompare(
      canonicalVendorName(b[0].vendor, vendors)
    )
  );
}

export const QUICK_ORDER_FORMAT_META: Record<
  VendorQuickOrderFormat,
  { label: string; shortLabel: string; mode: 'csv' | 'paste'; description: string }
> = {
  wcp_csv: {
    label: 'WCP Quick Order CSV (SKU,QTY)',
    shortLabel: 'WCP CSV',
    mode: 'csv',
    description: 'Upload directly on WestCoast Products Quick Order.'
  },
  sku_qty_csv: {
    label: 'SKU + Quantity CSV (SKU,QTY)',
    shortLabel: 'SKU CSV',
    mode: 'csv',
    description: 'Standard two-column CSV for vendor quick-order upload.'
  },
  mcmaster_paste: {
    label: 'McMaster-Carr Quick Order paste',
    shortLabel: 'McMaster paste',
    mode: 'paste',
    description: 'Tab-separated Part Number + Quantity for McMaster Quick Order.'
  },
  generic_csv: {
    label: 'Detailed CSV (Part #, Qty, Item, Link)',
    shortLabel: 'Detailed CSV',
    mode: 'csv',
    description: 'Full line-item export including items without part numbers.'
  }
};

export const VENDOR_TAX_EXEMPT_META: Record<
  VendorTaxExemptStatus,
  { label: string; tone: 'success' | 'warning' | 'neutral' | 'info' }
> = {
  approved: { label: 'Tax exempt', tone: 'success' },
  pending: { label: 'Tax exempt pending', tone: 'info' },
  not_started: { label: 'Tax setup needed', tone: 'warning' },
  not_applicable: { label: 'Tax N/A', tone: 'neutral' }
};

export const VENDOR_ACCOUNT_META: Record<
  VendorAccountStatus,
  { label: string; tone: 'success' | 'info' | 'neutral' }
> = {
  active: { label: 'Team account', tone: 'success' },
  pending: { label: 'Account pending', tone: 'info' },
  none: { label: 'No team account', tone: 'neutral' }
};

function csvCell(value: string | number, guardFormula = false): string {
  const raw = String(value);
  const safe = guardFormula && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export interface QuickBuyExport {
  format: VendorQuickOrderFormat;
  mode: 'csv' | 'paste';
  filename: string;
  content: string;
  rowCount: number;
  totalUnits: number;
  missingPartItems: PurchaseRequest[];
}

/**
 * Build a vendor Quick-Buy CSV or paste payload from approved purchase requests.
 * Duplicate part numbers across projects are combined and summed automatically.
 */
export function buildQuickBuyExport(
  requests: PurchaseRequest[],
  options: {
    vendorName: string;
    format?: VendorQuickOrderFormat;
    projects?: PurchaseProject[];
  }
): QuickBuyExport {
  const format = options.format ?? 'generic_csv';
  const slug =
    options.vendorName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'vendor';
  const projectById = new Map((options.projects ?? []).map((p) => [p._id, p.name]));

  const active = requests.filter((r) => toBuy(r) > 0);

  if (format === 'generic_csv') {
    const rows = active.map((r) => [
      csvCell(r.partNumber?.trim() ?? ''),
      csvCell(toBuy(r)),
      csvCell(r.title, true),
      csvCell(r.projectId ? (projectById.get(r.projectId) ?? '') : (r.subsystem ?? ''), true),
      csvCell((r.unitCents / 100).toFixed(2)),
      csvCell(r.itemLink ?? '')
    ]);
    return {
      format,
      mode: 'csv',
      filename: `${slug}-quick-buy.csv`,
      content: ['Part Number,Quantity,Item,Project,Unit Estimate ($),Link', ...rows.map((r) => r.join(','))].join('\n'),
      rowCount: rows.length,
      totalUnits: active.reduce((sum, r) => sum + toBuy(r), 0),
      missingPartItems: []
    };
  }

  const missingPartItems: PurchaseRequest[] = [];
  const combined = new Map<string, { sku: string; qty: number }>();
  for (const r of active) {
    const sku = r.partNumber?.trim();
    if (!sku) {
      missingPartItems.push(r);
      continue;
    }
    const k = vendorKey(sku);
    const existing = combined.get(k);
    if (existing) {
      existing.qty += toBuy(r);
    } else {
      combined.set(k, { sku, qty: toBuy(r) });
    }
  }

  const entries = [...combined.values()];
  const totalUnits = entries.reduce((sum, e) => sum + e.qty, 0);

  if (format === 'mcmaster_paste') {
    return {
      format,
      mode: 'paste',
      filename: `${slug}-quick-order.txt`,
      content: entries.map((e) => `${e.sku}\t${e.qty}`).join('\n'),
      rowCount: entries.length,
      totalUnits,
      missingPartItems
    };
  }

  if (format === 'wcp_csv') {
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    return {
      format,
      mode: 'csv',
      filename: `${slug}-quick-buy.csv`,
      content: ['"SKU","QTY"', ...entries.map((e) => `${q(e.sku)},${q(e.qty)}`)].join('\n'),
      rowCount: entries.length,
      totalUnits,
      missingPartItems
    };
  }

  return {
    format,
    mode: 'csv',
    filename: `${slug}-quick-order.csv`,
    content: ['SKU,QTY', ...entries.map((e) => `${csvCell(e.sku)},${e.qty}`)].join('\n'),
    rowCount: entries.length,
    totalUnits,
    missingPartItems
  };
}

export interface ParsedBatchRow {
  title: string;
  vendor: string;
  partNumber: string;
  quantity: number;
  unitPrice: string;
  itemLink: string;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function extractMarkdownLink(cell: string): { text: string; url: string } {
  const match = cell.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
  if (match) return { text: match[1].trim(), url: match[2].trim() };
  const urlMatch = cell.match(/https?:\/\/[^\s)]+/);
  if (urlMatch) return { text: cell.replace(urlMatch[0], '').trim(), url: urlMatch[0] };
  return { text: cell.trim(), url: '' };
}

function parsePriceCell(cell: string): string {
  const cleaned = cell.replace(/[$,*\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n.toFixed(2) : '';
}

function parseQtyCell(cell: string): number {
  const n = Number(cell.replace(/[^0-9.]/g, ''));
  return Number.isInteger(n) && n > 0 ? n : 1;
}

export function inferVendorFromSkuOrUrl(sku?: string, url?: string): string {
  const s = (sku ?? '').trim().toUpperCase();
  if (/^(WCP|BND)-\d{3,6}$/.test(s)) return 'West Coast Products';
  if (/^REV-\d{2}-\d{4}/.test(s)) return 'REV Robotics';
  if (/^AM-\d{3,5}/.test(s)) return 'AndyMark';
  if (/^TTB-\d{3,5}/.test(s)) return 'The Thrifty Bot';
  if (/^SDS-[A-Z0-9-]+/.test(s)) return 'Swerve Drive Specialties';
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host.endsWith('wcproducts.com')) return 'West Coast Products';
      if (host.endsWith('revrobotics.com')) return 'REV Robotics';
      if (host.endsWith('andymark.com')) return 'AndyMark';
      if (host.endsWith('thethriftybot.com')) return 'The Thrifty Bot';
      if (host.endsWith('swervedrivespecialties.com')) return 'Swerve Drive Specialties';
    } catch {
      // ignore invalid URL
    }
  }
  return '';
}

/**
 * Parse a pasted markdown table, tab-separated spreadsheet rows, or CSV lines
 * (including 2-column WCP Quick Buy `"SKU","QTY"` CSVs) into multi-item request rows.
 */
export function parseBatchItems(input: string): ParsedBatchRow[] {
  const rawLines = input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!rawLines.length) return [];

  const isMarkdown = rawLines.some((l) => l.includes('|'));
  const isTab = !isMarkdown && rawLines.some((l) => l.includes('\t'));

  const splitRow = (line: string): string[] => {
    if (isMarkdown) {
      const stripped = line.replace(/^\|/, '').replace(/\|$/, '');
      return stripped.split('|').map((c) => c.trim());
    }
    if (isTab) return line.split('\t').map((c) => c.trim());
    return splitCsvLine(line);
  };

  const rows = rawLines
    .map(splitRow)
    .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
  if (!rows.length) return [];

  const firstLower = rows[0].map((c) => c.toLowerCase());
  const looksLikeHeader = firstLower.some((c) =>
    /^(item|part|name|title|description|vendor|supplier|sku|part\s*#|qty|quantity|price|unit|cost|link|url)/.test(
      c
    )
  );

  // Detect headerless 1- or 2-column SKU + QTY lists (e.g. `WCP-0914,4` or `WCP-0914\t4`).
  const firstSku = rows[0][0]?.replace(/^`|`$/g, '').trim() ?? '';
  const looksLikeBareSkuList =
    !looksLikeHeader &&
    rows[0].length <= 2 &&
    Boolean(inferVendorFromSkuOrUrl(firstSku));

  let idxTitle = looksLikeBareSkuList ? -1 : 0;
  let idxVendor = looksLikeBareSkuList ? -1 : 1;
  let idxPart = looksLikeBareSkuList ? 0 : 2;
  let idxQty = looksLikeBareSkuList ? 1 : 3;
  let idxPrice = looksLikeBareSkuList ? -1 : 4;
  let idxLink = looksLikeBareSkuList ? -1 : 5;

  const dataRows = looksLikeHeader ? rows.slice(1) : rows;
  if (looksLikeHeader) {
    idxTitle = firstLower.findIndex((c) => /^(item|name|title|description|part\s*name)/.test(c));
    idxVendor = firstLower.findIndex((c) => /^(vendor|supplier|store|source)/.test(c));
    idxPart = firstLower.findIndex((c) => /^(part\s*#|part\s*no|part\s*number|sku|mpn)/.test(c));
    idxQty = firstLower.findIndex((c) => /^(qty|quantity|count)/.test(c));
    idxPrice = firstLower.findIndex((c) => /(price|est|cost|\$)/.test(c));
    idxLink = firstLower.findIndex((c) => /^(link|url|product)/.test(c));
  }

  const parsed: ParsedBatchRow[] = [];
  for (const cells of dataRows) {
    if (!cells.some(Boolean)) continue;
    const rawTitleCell = idxTitle >= 0 ? (cells[idxTitle] ?? '') : '';
    const titleLink = extractMarkdownLink(rawTitleCell);
    const title = titleLink.text.replace(/^\*\*|\*\*$/g, '').replace(/^__|__$/g, '').trim();
    if (title && /^(subtotal|total)\b/i.test(title)) continue;

    const rawVendorCell = idxVendor >= 0 ? (cells[idxVendor] ?? '') : '';
    const vendorLink = extractMarkdownLink(rawVendorCell);
    const rawPartCell = idxPart >= 0 ? (cells[idxPart] ?? '') : '';
    const partNumber = rawPartCell.replace(/^`|`$/g, '').replace(/^[-—]$/, '').trim();
    const qty = idxQty >= 0 && cells[idxQty] ? parseQtyCell(cells[idxQty]) : 1;
    const price = idxPrice >= 0 && cells[idxPrice] ? parsePriceCell(cells[idxPrice]) : '';
    const rawLinkCell = idxLink >= 0 ? (cells[idxLink] ?? '') : '';
    const explicitLink = extractMarkdownLink(rawLinkCell);
    const itemLink = explicitLink.url || titleLink.url || vendorLink.url;

    if (!title && !partNumber && !itemLink) continue;

    const vendor =
      vendorLink.text ||
      (explicitLink.url ? explicitLink.text : '') ||
      inferVendorFromSkuOrUrl(partNumber, itemLink);

    parsed.push({
      title,
      vendor,
      partNumber,
      quantity: qty,
      unitPrice: price,
      itemLink
    });
  }

  return parsed;
}
