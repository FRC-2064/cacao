import { describe, expect, it } from 'vitest';
import type { Expense } from '../types';
import { isOwed, needsApproval, owedByPerson, paidBackOn, recordsRepayment } from './owed';

const expense = (fields: Partial<Expense> = {}): Expense => ({
  _id: 'e1',
  title: 'Charger',
  vendor: 'Harbor Freight',
  amount: 45,
  finalPaidAmount: 40.4,
  currency: 'USD',
  category: 'tools_shop',
  status: 'approved',
  seasonId: 's1',
  season: '2026-2027',
  paymentMethod: 'personal_reimbursement',
  date: '2027-01-01',
  requesterName: 'Levi',
  mine: false,
  updatedAt: 1,
  createdAt: 1,
  ...fields
});

describe('isOwed', () => {
  it.each<[string, Partial<Expense>, boolean]>([
    ['approved claim', {}, true],
    ['order awaiting repayment', { status: 'pending_approval', purchaseOrderId: 'o1' }, true],
    ['marked bought on a personal card', { status: 'purchased' }, true],
    ['marked bought, account explicitly none', { status: 'purchased', account: 'none' }, true],
    ['repaid from an account', { status: 'purchased', account: 'hcb_bank' }, false],
    ['claim without approval', { status: 'pending_approval' }, false],
    ['already repaid', { status: 'reimbursed' }, false],
    ['rejected', { status: 'rejected' }, false],
    ['waived as a gift', { status: 'donated' }, false],
    ['team purchase', { status: 'purchased', paymentMethod: 'hcb_card' }, false]
  ])('%s', (_, fields, owed) => expect(isOwed(expense(fields))).toBe(owed));
});

it('separates claims that still need approval', () => {
  expect(needsApproval(expense({ status: 'pending_approval' }))).toBe(true);
  expect(needsApproval(expense({ status: 'pending_approval', purchaseOrderId: 'o1' }))).toBe(false);
  expect(needsApproval(expense({ status: 'pending_approval', paymentMethod: 'hcb_card' }))).toBe(false);
});

it('totals by the person who paid, in cents, without counting unapproved claims', () => {
  const groups = owedByPerson([
    expense({ _id: 'a', finalPaidAmount: 0.1 }),
    expense({ _id: 'b', finalPaidAmount: 0.2, requesterName: 'Sam', purchaserName: 'Levi', status: 'purchased' }),
    expense({ _id: 'c', finalPaidAmount: 9, requesterName: 'Sam' }),
    expense({ _id: 'd', finalPaidAmount: 50, status: 'pending_approval' }),
    expense({ _id: 'e', status: 'reimbursed' })
  ]);
  expect(groups.map((g) => [g.name, g.cents, g.items.map((e) => e._id)])).toEqual([
    ['Sam', 900, ['c']],
    ['Levi', 30, ['a', 'b', 'd']]
  ]);
});

it('keeps amounts when names are hidden', () => {
  const groups = owedByPerson([expense({ requesterName: undefined })]);
  expect(groups).toMatchObject([{ name: undefined, cents: 4040 }]);
});

it('dates an order by its recorded repayment day and a claim by when it was marked', () => {
  const reimbursedAt = new Date(2027, 0, 5, 12).getTime();
  const repaid = { status: 'reimbursed', reimbursedAt } as const;
  expect(paidBackOn(expense({ ...repaid, purchaseOrderId: 'o1', date: '2027-01-03' }))).toBe('2027-01-03');
  expect(paidBackOn(expense(repaid))).toBe('2027-01-05');
});

describe('recordsRepayment', () => {
  it.each<[string, Partial<Expense> | null, Partial<Expense>, boolean]>([
    ['approved claim marked reimbursed', {}, { status: 'reimbursed' }, true],
    ['new expense filed as reimbursed', null, { status: 'reimbursed' }, true],
    ['still approved', {}, { status: 'approved', account: 'hcb_bank' }, false],
    ['repaid claim edited', { status: 'reimbursed', account: 'hcb_bank' }, { status: 'reimbursed', account: 'hcb_bank' }, false],
    ['old repayment left without an account', { status: 'reimbursed' }, { status: 'reimbursed', account: 'none' }, false],
    ['old repayment given its account', { status: 'reimbursed' }, { status: 'reimbursed', account: 'hcb_bank' }, true]
  ])('%s', (_, before, next, expected) =>
    expect(recordsRepayment(before && expense(before), expense(next))).toBe(expected)
  );
});
