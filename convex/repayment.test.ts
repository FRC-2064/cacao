import { convexTest } from 'convex-test';
import { beforeEach, expect, test } from 'vitest';
import { computeBalances } from '../src/lib/finance/balances';
import { buildLedger } from '../src/lib/finance/ledger';
import { paidBackOn } from '../src/lib/finance/owed';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

/**
 * Paying back a claim that has no vendor order.
 *
 * A claim's `date` starts out as the day the person bought the item. Balances
 * skip anything dated before the last verified statement and the bank matcher
 * only looks a week either side, so a repayment has to record its own day as
 * well as its account or the money never leaves.
 */

const BOUGHT = '2026-10-01';
const VERIFIED = '2026-11-01';
const REPAID = '2026-11-20';

let t: ReturnType<typeof convexTest>;
let mentor: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
let student: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
let seasonId: Id<'seasons'>;
let hcb: Id<'accounts'>;
let school: Id<'accounts'>;

beforeEach(async () => {
  t = convexTest(schema);
  mentor = t.withIdentity({ tokenIdentifier: 'mentor' });
  student = t.withIdentity({ tokenIdentifier: 'student' });
  const mentorId = await mentor.mutation(api.auth.ensureUser, {});
  const studentId = await student.mutation(api.auth.ensureUser, {});
  await t.run(async (ctx) => {
    await ctx.db.patch('users', mentorId, { role: 'admin' });
    await ctx.db.patch('users', studentId, { role: 'student' });
    seasonId = await ctx.db.insert('seasons', {
      label: '2026-2027', startDate: '2026-09-01', endDate: '2027-08-31', isCurrent: true
    });
    const account = { openingBalance: 500, asOfDate: VERIFIED, updatedAt: 1, updatedById: mentorId };
    hcb = await ctx.db.insert('accounts', { key: 'hcb_bank', ...account });
    school = await ctx.db.insert('accounts', { key: 'school_account', ...account });
  });
});

const fields = () => ({
  title: 'Charger', vendor: 'Harbor Freight', amount: 40, currency: 'USD',
  category: 'tools_shop' as const, seasonId, date: BOUGHT,
  paymentMethod: 'personal_reimbursement' as const
});

async function approvedClaim() {
  const id = await student.mutation(api.expenses.add, { ...fields(), status: 'pending_approval' });
  await mentor.mutation(api.expenses.approve, { id });
  return id;
}

/** A claim marked paid back before anything asked for an account. */
async function legacyClaim() {
  const id = await approvedClaim();
  await t.run((ctx) =>
    ctx.db.patch('expenses', id, { status: 'reimbursed', reimbursedAt: Date.parse('2026-10-20T15:00:00Z') })
  );
  return id;
}

const stored = (id: Id<'expenses'>) => t.run((ctx) => ctx.db.get('expenses', id));

async function schoolBalance() {
  const expenses = await t.query(api.expenses.list, {});
  return computeBalances({
    configs: [{ account: 'school_account', openingBalance: 500, asOfDate: VERIFIED }],
    deposits: [],
    expenses
  }).find((b) => b.account === 'school_account')!.balance;
}

test('paying back a claim lowers the chosen account, even when it was bought before the last statement', async () => {
  const id = await approvedClaim();
  expect(await schoolBalance()).toBe(500);

  await mentor.mutation(api.expenses.reimburse, { id, accountId: school, date: REPAID });

  expect(await stored(id)).toMatchObject({ status: 'reimbursed', accountId: school, date: REPAID });
  expect(await schoolBalance()).toBe(460);
  const [row] = await t.query(api.expenses.list, {});
  expect(paidBackOn(row)).toBe(REPAID);
});

test('an HCB repayment and its bank transaction count as one expense', async () => {
  const id = await approvedClaim();
  await mentor.mutation(api.expenses.reimburse, { id, accountId: hcb, date: REPAID });
  const { entries, unmatchedHcb } = buildLedger({
    expenses: await t.query(api.expenses.list, {}),
    deposits: [],
    hcbTransactions: [
      { id: 'txn_1', amount_cents: -4000, memo: 'Transfer', date: '2026-11-22', type: 'ach_transfer', pending: false }
    ],
    season: '2026-2027'
  });
  expect(entries).toMatchObject([{ id, hcbTransactionId: 'txn_1' }]);
  expect(unmatchedHcb).toEqual([]);
});

test('the purchase day stays in the audit log', async () => {
  const id = await approvedClaim();
  await mentor.mutation(api.expenses.reimburse, { id, accountId: school, date: REPAID });
  const logs = await t.run((ctx) => ctx.db.query('auditLogs').collect());
  expect(logs.filter((l) => l.entityId === id).map((l) => l.change)).toContainEqual({
    field: 'date', from: BOUGHT, to: REPAID
  });
});

test('only a mentor can pay back a claim', async () => {
  const id = await approvedClaim();
  await expect(
    student.mutation(api.expenses.reimburse, { id, accountId: school, date: REPAID })
  ).rejects.toThrow(/admin/i);
  expect((await stored(id))?.status).toBe('approved');
});

test('a claim cannot be paid back twice, or on a day that does not exist', async () => {
  const id = await approvedClaim();
  await expect(
    mentor.mutation(api.expenses.reimburse, { id, accountId: school, date: '2026-02-30' })
  ).rejects.toThrow(/valid/i);
  await mentor.mutation(api.expenses.reimburse, { id, accountId: school, date: REPAID });
  await expect(
    mentor.mutation(api.expenses.reimburse, { id, accountId: hcb, date: REPAID })
  ).rejects.toThrow(/already/i);
  expect((await stored(id))?.accountId).toBe(school);
});

test('editing a claim to reimbursed needs an account and a day', async () => {
  const id = await approvedClaim();
  const edit = { id, ...fields(), status: 'reimbursed' as const };
  await expect(mentor.mutation(api.expenses.update, edit)).rejects.toThrow(/account/i);
  await expect(mentor.mutation(api.expenses.update, { ...edit, accountId: null })).rejects.toThrow(/account/i);
  await expect(
    mentor.mutation(api.expenses.update, { ...edit, accountId: school, date: undefined })
  ).rejects.toThrow(/valid/i);

  await mentor.mutation(api.expenses.update, { ...edit, accountId: school, date: REPAID });
  expect(await schoolBalance()).toBe(460);
  expect(paidBackOn((await t.query(api.expenses.list, {}))[0])).toBe(REPAID);

  // Correcting the day later moves the "Paid back" day with it.
  await mentor.mutation(api.expenses.update, { ...edit, date: '2026-11-18' });
  expect(paidBackOn((await t.query(api.expenses.list, {}))[0])).toBe('2026-11-18');
  // The account cannot be taken away again.
  await expect(mentor.mutation(api.expenses.update, { ...edit, accountId: null })).rejects.toThrow(/account/i);
});

test('a new expense cannot be filed as reimbursed without an account', async () => {
  await expect(
    mentor.mutation(api.expenses.add, { ...fields(), status: 'reimbursed' })
  ).rejects.toThrow(/account/i);
  const id = await mentor.mutation(api.expenses.add, {
    ...fields(), status: 'reimbursed', accountId: school, date: REPAID
  });
  expect(paidBackOn((await t.query(api.expenses.list, {})).find((e) => e._id === id)!)).toBe(REPAID);
});

test('a claim repaid before accounts were asked for can still be edited, unchanged', async () => {
  const id = await legacyClaim();
  const before = await stored(id);
  await mentor.mutation(api.expenses.update, {
    id, ...fields(), status: 'reimbursed', accountId: null, notes: 'Receipt found'
  });
  const after = await stored(id);
  expect(after?.accountId).toBeUndefined();
  expect(after).toMatchObject({ date: BOUGHT, reimbursedAt: before!.reimbursedAt, notes: 'Receipt found' });
  expect(await schoolBalance()).toBe(500);
});
