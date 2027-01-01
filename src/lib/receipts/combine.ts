export interface ReceiptSuggestion {
  total?: number;
  purchaseDate?: string;
  orderNumber?: string;
  expectedDeliveryDate?: string;
}

/**
 * One set of order details from every file attached to it. Vendors send a
 * receipt per shipment, so totals add up, except when one file (usually the
 * order confirmation) already covers all the others.
 */
export function combineReceipts(files: ReceiptSuggestion[]): ReceiptSuggestion {
  const cents = files.flatMap((f) => (f.total === undefined ? [] : [Math.round(f.total * 100)]));
  const sum = cents.reduce((a, b) => a + b, 0);
  const largest = Math.max(0, ...cents);
  const covered = largest === sum - largest || cents.every((c) => c === largest);
  const numbers = files.flatMap((f) => (f.orderNumber ? [f.orderNumber] : []));
  const days = (key: 'purchaseDate' | 'expectedDeliveryDate') =>
    files.flatMap((f) => f[key] ?? []).sort();
  return {
    total: cents.length ? (covered ? largest : sum) / 100 : undefined,
    purchaseDate: days('purchaseDate')[0],
    orderNumber: new Set(numbers.map((n) => n.toUpperCase())).size === 1 ? numbers[0] : undefined,
    expectedDeliveryDate: days('expectedDeliveryDate').at(-1)
  };
}
