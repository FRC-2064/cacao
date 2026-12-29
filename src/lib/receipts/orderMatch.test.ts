import { describe, expect, it } from 'vitest';
import {
  findMatchingCheckoutOrder,
  hasConflictingReference,
  matchOrderReceipt,
  normalizeReference,
  normalizeVendor,
  rankOrdersForReceipt,
  rankReceiptsForOrder,
  vendorsMatch,
  type MatchableOrder,
  type MatchableReceipt
} from './orderMatch';

const baseOrder: MatchableOrder = {
  _id: 'order_1',
  vendor: 'REV Robotics',
  reference: 'REV-1042',
  totalCents: 5400,
  estimateCents: 4800,
  cancelledCents: 0,
  payment: 'unpaid'
};

const baseReceipt: MatchableReceipt = {
  _id: 'rec_1',
  vendor: 'REV Robotics',
  subject: 'Order confirmation',
  orderNumber: 'REV-1042',
  total: 54,
  shipping: false,
  status: 'pending'
};

describe('orderMatch normalization', () => {
  it('normalizes vendors and supports exact or substring matching', () => {
    expect(normalizeVendor('REV Robotics, Inc.')).toBe('revroboticsinc');
    expect(vendorsMatch('WCP', 'wcp')).toBe(true);
    expect(vendorsMatch('REV Robotics', 'REV')).toBe(true);
    expect(vendorsMatch('The Home Depot', 'Home Depot')).toBe(true);
    expect(vendorsMatch('AndyMark', 'REV Robotics')).toBe(false);
    expect(vendorsMatch('A', 'Amazon')).toBe(false);
  });

  it('normalizes order references across common prefixes and punctuation', () => {
    expect(normalizeReference('Order #42')).toBe('42');
    expect(normalizeReference('Order 42')).toBe('42');
    expect(normalizeReference('#42')).toBe('42');
    expect(normalizeReference('Order No. REV-1042')).toBe('rev1042');
    expect(normalizeReference('PO 10')).toBe('po10');
    expect(normalizeReference('PO-10')).toBe('po10');
    expect(hasConflictingReference('REV-1042', 'REV-1043')).toBe(true);
    expect(hasConflictingReference('Order #REV-1042', 'rev1042')).toBe(false);
    expect(hasConflictingReference('REV-1042', undefined)).toBe(false);
  });
});

describe('matchOrderReceipt', () => {
  it('ranks vendor + order number + exact total highest, followed by weaker signals', () => {
    const exact = matchOrderReceipt(baseOrder, baseReceipt);
    const vendorRefOnly = matchOrderReceipt(baseOrder, { ...baseReceipt, total: 60 });
    const refAndTotal = matchOrderReceipt(baseOrder, { ...baseReceipt, vendor: 'PayPal Merchant' });
    const vendorAndTotal = matchOrderReceipt(baseOrder, { ...baseReceipt, orderNumber: undefined });
    const vendorAndEstimate = matchOrderReceipt(baseOrder, {
      ...baseReceipt,
      orderNumber: undefined,
      total: 48
    });
    const refOnly = matchOrderReceipt(baseOrder, {
      ...baseReceipt,
      vendor: 'Unknown Store',
      total: 99
    });
    const vendorOnly = matchOrderReceipt(baseOrder, {
      ...baseReceipt,
      orderNumber: undefined,
      total: 99
    });
    const amountOnly = matchOrderReceipt(baseOrder, {
      ...baseReceipt,
      vendor: 'AndyMark',
      orderNumber: undefined,
      total: 54
    });

    expect(exact).toMatchObject({
      score: 100,
      matchedVendor: true,
      matchedReference: true,
      matchedAmount: true,
      conflictingReference: false
    });
    expect(vendorRefOnly.score).toBeGreaterThan(refAndTotal.score);
    expect(refAndTotal.score).toBeGreaterThan(vendorAndTotal.score);
    expect(vendorAndTotal.score).toBeGreaterThan(vendorAndEstimate.score);
    expect(vendorAndEstimate.score).toBeGreaterThan(refOnly.score);
    expect(refOnly.score).toBeGreaterThan(vendorOnly.score);
    expect(vendorOnly.score).toBeGreaterThan(0);
    expect(amountOnly.score).toBe(0);
  });

  it('excludes shipping notices even when vendor, reference, and total match', () => {
    const match = matchOrderReceipt(baseOrder, { ...baseReceipt, shipping: true });
    expect(match.score).toBe(0);
    expect(match.excludedReason).toBe('shipping');
  });

  it('excludes conflicting order references even when vendor and amount match', () => {
    const match = matchOrderReceipt(baseOrder, {
      ...baseReceipt,
      orderNumber: 'REV-9999'
    });
    expect(match.score).toBe(0);
    expect(match.conflictingReference).toBe(true);
    expect(match.excludedReason).toBe('conflicting_reference');
  });

  it('excludes voided orders', () => {
    const match = matchOrderReceipt({ ...baseOrder, payment: 'void' }, baseReceipt);
    expect(match.score).toBe(0);
    expect(match.excludedReason).toBe('void');
  });

  it('accounts for cancelled cents when matching against active estimate', () => {
    const partialCancelledOrder: MatchableOrder = {
      ...baseOrder,
      totalCents: 3500,
      estimateCents: 4800,
      cancelledCents: 1600 // active estimate = 3200 ($32.00)
    };
    const match = matchOrderReceipt(partialCancelledOrder, {
      ...baseReceipt,
      orderNumber: undefined,
      total: 32
    });
    expect(match.matchedAmount).toBe(true);
    expect(match.score).toBe(60);
  });

  it('does not match very short references alone without vendor or amount', () => {
    const shortRefOrder: MatchableOrder = { ...baseOrder, reference: '12' };
    const match = matchOrderReceipt(shortRefOrder, {
      ...baseReceipt,
      vendor: 'Different Vendor',
      orderNumber: '12',
      total: 99
    });
    expect(match.score).toBe(0);
  });

  it('matches short references when vendor also matches', () => {
    const shortRefOrder: MatchableOrder = { ...baseOrder, vendor: 'WCP', reference: 'Order 42' };
    const match = matchOrderReceipt(shortRefOrder, {
      ...baseReceipt,
      vendor: 'wcp',
      orderNumber: '42',
      total: 54
    });
    expect(match.score).toBe(100);
    expect(match.matchedReference).toBe(true);
  });
});

describe('rankReceiptsForOrder', () => {
  it('excludes shipping notices and sorts best matches first while preserving ties', () => {
    const receipts: MatchableReceipt[] = [
      { ...baseReceipt, _id: 'unrelated_1', vendor: 'McMaster-Carr', orderNumber: undefined, total: 12 },
      { ...baseReceipt, _id: 'shipping', shipping: true },
      { ...baseReceipt, _id: 'conflict', orderNumber: 'REV-8888' },
      { ...baseReceipt, _id: 'vendor_only', orderNumber: undefined, total: 75 },
      { ...baseReceipt, _id: 'vendor_amount', orderNumber: undefined, total: 54 },
      { ...baseReceipt, _id: 'exact' },
      { ...baseReceipt, _id: 'unrelated_2', vendor: 'AndyMark', orderNumber: undefined, total: 18 }
    ];

    const ranked = rankReceiptsForOrder(baseOrder, receipts);
    expect(ranked.map((r) => r.receipt._id)).toEqual([
      'exact',
      'vendor_amount',
      'vendor_only',
      'unrelated_1',
      'conflict',
      'unrelated_2'
    ]);
    expect(ranked.find((r) => r.receipt._id === 'conflict')?.match.score).toBe(0);
    expect(ranked.find((r) => r.receipt._id === 'conflict')?.match.conflictingReference).toBe(true);
  });

  it('returns empty for a void order', () => {
    expect(rankReceiptsForOrder({ ...baseOrder, payment: 'void' }, [baseReceipt])).toEqual([]);
  });
});

describe('rankOrdersForReceipt & findMatchingCheckoutOrder', () => {
  it('ranks unpaid and personal orders cleanly and excludes void orders', () => {
    const orders: MatchableOrder[] = [
      { ...baseOrder, _id: 'void_order', payment: 'void' },
      { ...baseOrder, _id: 'other_vendor', vendor: 'AndyMark', reference: 'AM-1', payment: 'unpaid' },
      { ...baseOrder, _id: 'personal_match', payment: 'personal', totalCents: 5400 },
      { ...baseOrder, _id: 'conflict_order', reference: 'REV-7777', payment: 'unpaid' }
    ];

    const ranked = rankOrdersForReceipt(baseReceipt, orders);
    expect(ranked.map((o) => o.order._id)).toEqual([
      'personal_match',
      'other_vendor',
      'conflict_order'
    ]);
    expect(ranked[0].match.score).toBe(100);
    expect(ranked[2].match.score).toBe(0);
    expect(ranked[2].match.conflictingReference).toBe(true);
  });

  it('detects existing checkout order by vendor and reference to prevent duplicate expenses', () => {
    const orders: MatchableOrder[] = [
      { ...baseOrder, _id: 'void_order', payment: 'void' },
      { ...baseOrder, _id: 'active_order', payment: 'paid' }
    ];

    expect(
      findMatchingCheckoutOrder(orders, { vendor: 'rev robotics', orderNumber: '#rev-1042' })?._id
    ).toBe('active_order');
    expect(
      findMatchingCheckoutOrder(orders, { vendor: 'rev robotics', orderNumber: 'REV-9999' })
    ).toBeUndefined();
    expect(findMatchingCheckoutOrder(orders, { vendor: 'rev robotics' })).toBeUndefined();
  });
});
