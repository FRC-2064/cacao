export interface MatchableOrder {
  _id: string;
  vendor: string;
  reference?: string;
  totalCents: number;
  estimateCents: number;
  cancelledCents: number;
  payment: 'unpaid' | 'personal' | 'paid' | 'void';
}

export interface MatchableReceipt {
  _id: string;
  vendor: string;
  subject?: string;
  orderNumber?: string;
  total?: number;
  shipping: boolean;
  status?: 'pending' | 'linked' | 'dismissed';
}

export interface OrderReceiptMatch {
  score: number;
  matchedVendor: boolean;
  matchedReference: boolean;
  matchedAmount: boolean;
  conflictingReference: boolean;
  excludedReason?: 'void' | 'shipping' | 'conflicting_reference';
  label?: string;
}

export interface RankedReceipt<T extends MatchableReceipt> {
  receipt: T;
  match: OrderReceiptMatch;
}

export interface RankedOrder<T extends MatchableOrder> {
  order: T;
  match: OrderReceiptMatch;
}

export function normalizeVendor(value?: string): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeReference(value?: string): string {
  if (!value) return '';
  const trimmed = value.trim();
  const stripped = trimmed
    .replace(/^order\s*(?:number|no\.?|id|#)?[\s:#-]*/i, '')
    .replace(/^#+/, '');
  const compact = stripped.toLowerCase().replace(/[^a-z0-9]/g, '');
  return compact || trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function vendorsMatch(a?: string, b?: string): boolean {
  const na = normalizeVendor(a);
  const nb = normalizeVendor(b);
  if (!na || !nb) return false;
  if (na === nb) return na.length >= 2;
  return na.length >= 3 && nb.length >= 3 && (na.includes(nb) || nb.includes(na));
}

export function hasConflictingReference(orderRef?: string, receiptRef?: string): boolean {
  const a = normalizeReference(orderRef);
  const b = normalizeReference(receiptRef);
  return Boolean(a && b && a !== b);
}

/**
 * Pure suggestion scorer shared by the order-targeted receipt inbox and normal
 * receipt review. Ranks vendor, order reference, and amount while excluding
 * void orders, shipping notices, and conflicting order references.
 */
export function matchOrderReceipt(
  order: MatchableOrder,
  receipt: MatchableReceipt
): OrderReceiptMatch {
  if (order.payment === 'void') {
    return {
      score: 0,
      matchedVendor: false,
      matchedReference: false,
      matchedAmount: false,
      conflictingReference: false,
      excludedReason: 'void'
    };
  }
  if (receipt.shipping) {
    return {
      score: 0,
      matchedVendor: false,
      matchedReference: false,
      matchedAmount: false,
      conflictingReference: false,
      excludedReason: 'shipping'
    };
  }

  const orderRef = normalizeReference(order.reference);
  const receiptRef = normalizeReference(receipt.orderNumber);
  if (orderRef && receiptRef && orderRef !== receiptRef) {
    return {
      score: 0,
      matchedVendor: false,
      matchedReference: false,
      matchedAmount: false,
      conflictingReference: true,
      excludedReason: 'conflicting_reference'
    };
  }

  const matchedVendor = vendorsMatch(order.vendor, receipt.vendor);
  const matchedReference = Boolean(orderRef && receiptRef && orderRef === receiptRef);
  const receiptCents =
    receipt.total !== undefined && Number.isFinite(receipt.total) && receipt.total > 0
      ? Math.round(receipt.total * 100)
      : undefined;
  const activeEstimateCents = Math.max(0, order.estimateCents - order.cancelledCents);
  const matchedTotal = receiptCents !== undefined && receiptCents === order.totalCents;
  const matchedEstimate =
    !matchedTotal &&
    receiptCents !== undefined &&
    activeEstimateCents > 0 &&
    receiptCents === activeEstimateCents;
  const matchedAmount = matchedTotal || matchedEstimate;

  let score = 0;
  let label: string | undefined;

  if (matchedVendor && matchedReference && matchedTotal) {
    score = 100;
    label = 'Exact match';
  } else if (matchedVendor && matchedReference && matchedEstimate) {
    score = 95;
    label = 'Order # & estimate';
  } else if (matchedVendor && matchedReference) {
    score = 90;
    label = 'Vendor & order #';
  } else if (matchedReference && matchedTotal) {
    score = 80;
    label = 'Order # & amount';
  } else if (matchedReference && matchedEstimate) {
    score = 75;
    label = 'Order # & estimate';
  } else if (matchedVendor && matchedTotal) {
    score = 70;
    label = 'Vendor & amount';
  } else if (matchedVendor && matchedEstimate) {
    score = 60;
    label = 'Vendor & estimate';
  } else if (matchedReference && orderRef.length >= 4) {
    score = 50;
    label = 'Order # match';
  } else if (matchedVendor) {
    score = 30;
    label = 'Vendor match';
  }

  return {
    score,
    matchedVendor,
    matchedReference,
    matchedAmount,
    conflictingReference: false,
    label
  };
}

/**
 * Filter out shipping notices and rank candidate receipts for a target order,
 * highest match score first while preserving original order for ties.
 */
export function rankReceiptsForOrder<T extends MatchableReceipt>(
  order: MatchableOrder,
  receipts: readonly T[]
): RankedReceipt<T>[] {
  if (order.payment === 'void') return [];
  return receipts
    .filter((receipt) => !receipt.shipping)
    .map((receipt) => ({
      receipt,
      match: matchOrderReceipt(order, receipt)
    }))
    .sort((a, b) => b.match.score - a.match.score);
}

/**
 * Rank active orders for a receipt, excluding void orders and shipping notices.
 */
export function rankOrdersForReceipt<T extends MatchableOrder>(
  receipt: MatchableReceipt,
  orders: readonly T[]
): RankedOrder<T>[] {
  if (receipt.shipping) return [];
  return orders
    .filter((order) => order.payment !== 'void')
    .map((order) => ({
      order,
      match: matchOrderReceipt(order, receipt)
    }))
    .sort((a, b) => b.match.score - a.match.score);
}

/**
 * Find an active Purchasing order that already represents the given vendor and
 * order reference, to prevent creating a duplicate expense during receipt review.
 */
export function findMatchingCheckoutOrder<T extends MatchableOrder>(
  orders: readonly T[],
  checkout: { vendor?: string; orderNumber?: string }
): T | undefined {
  const ref = normalizeReference(checkout.orderNumber);
  if (!ref) return undefined;
  return orders.find(
    (order) =>
      order.payment !== 'void' &&
      vendorsMatch(order.vendor, checkout.vendor) &&
      normalizeReference(order.reference) === ref
  );
}
