import { describe, expect, it } from 'vitest';
import { combineReceipts } from './combine';

describe('combineReceipts', () => {
  it('adds receipts for a split shipment', () => {
    expect(combineReceipts([{ total: 15.93 }, { total: 20.05 }]).total).toBe(35.98);
  });
  it('counts a confirmation once alongside the receipts it covers', () => {
    expect(combineReceipts([{ total: 35.98 }, { total: 15.93 }, { total: 20.05 }]).total).toBe(35.98);
    expect(combineReceipts([{ total: 12.5 }, { total: 12.5 }]).total).toBe(12.5);
  });
  it('ignores files without a readable total', () => {
    expect(combineReceipts([{}, { total: 9 }]).total).toBe(9);
    expect(combineReceipts([{}]).total).toBeUndefined();
  });
  it('uses the earliest purchase date and only an order number every file agrees on', () => {
    expect(
      combineReceipts([
        { purchaseDate: '2026-11-04', orderNumber: 'ab100200' },
        { purchaseDate: '2026-11-03', orderNumber: 'AB100200', expectedDeliveryDate: '2026-11-09' },
        {}
      ])
    ).toEqual({
      total: undefined,
      purchaseDate: '2026-11-03',
      orderNumber: 'ab100200',
      expectedDeliveryDate: '2026-11-09'
    });
    expect(combineReceipts([{ orderNumber: 'A1' }, { orderNumber: 'B2' }]).orderNumber).toBeUndefined();
  });
});
