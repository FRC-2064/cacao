import type { Expense } from '../types';
import { isoOf } from './dates';

/**
 * Money the team still owes a person who paid on their own card.
 *
 * A personal purchase is booked against a team account only once it is repaid,
 * so "marked bought, no account" is a debt even though its status is purchased.
 */
export function isOwed(
  e: Pick<Expense, 'status' | 'paymentMethod' | 'purchaseOrderId' | 'account'>
): boolean {
  if (e.paymentMethod !== 'personal_reimbursement') return false;
  if (e.status === 'pending_approval') return !!e.purchaseOrderId;
  if (e.status === 'purchased') return !e.account || e.account === 'none';
  return e.status === 'approved';
}

/** A claim no mentor has verified yet. Listed beside debts, never added to them. */
export function needsApproval(e: Pick<Expense, 'status' | 'paymentMethod' | 'purchaseOrderId'>): boolean {
  return e.paymentMethod === 'personal_reimbursement' && e.status === 'pending_approval' && !e.purchaseOrderId;
}

/** Who fronted the money. Undefined for a signed-out visitor. */
export const payerName = (e: Expense) => e.purchaserName ?? e.requesterName;

export const expenseCents = (e: Expense) => Math.round((e.finalPaidAmount ?? e.amount) * 100);

/** An order records the repayment day itself; a claim only has the moment it was marked. */
export function paidBackOn(e: Expense): string | undefined {
  if (e.purchaseOrderId && e.date) return e.date;
  return e.reimbursedAt ? isoOf(new Date(e.reimbursedAt)) : e.date;
}

/**
 * Whether saving this edit records a repayment, and so needs an account and the
 * day it paid. Claims repaid before the app asked for an account may stay without one.
 */
export function recordsRepayment(
  before: Pick<Expense, 'status' | 'account'> | null | undefined,
  next: Pick<Expense, 'status' | 'account'>
): boolean {
  if (next.status !== 'reimbursed') return false;
  if (before?.status !== 'reimbursed') return true;
  const named = (account: Expense['account']) => !!account && account !== 'none';
  return !named(before.account) && named(next.account);
}

export interface OwedGroup {
  name?: string;
  /** Approved debt only. */
  cents: number;
  items: Expense[];
}

export function owedByPerson(expenses: readonly Expense[]): OwedGroup[] {
  const groups = new Map<string | undefined, OwedGroup>();
  for (const e of expenses) {
    const owed = isOwed(e);
    if (!owed && !needsApproval(e)) continue;
    const name = payerName(e);
    const group = groups.get(name) ?? { name, cents: 0, items: [] };
    group.items.push(e);
    if (owed) group.cents += expenseCents(e);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.cents - a.cents || (a.name ?? '').localeCompare(b.name ?? ''));
}
