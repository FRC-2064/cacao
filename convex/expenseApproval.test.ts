import { convexTest } from 'convex-test';
import { beforeEach, describe, expect, test } from 'vitest';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';

const GOOGLE = 'https://accounts.google.com';

describe('mentor/admin-only expense approval', () => {
  let t: ReturnType<typeof convexTest>;
  let asStudent: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let asAdmin: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let seasonId: Id<'seasons'>;
  let adminId: Id<'users'>;

  beforeEach(async () => {
    t = convexTest(schema);
    asStudent = t.withIdentity({ tokenIdentifier: `${GOOGLE}|student-1` });
    asAdmin = t.withIdentity({ tokenIdentifier: `${GOOGLE}|mentor-1` });

    const studentId = await asStudent.mutation(api.auth.ensureUser, {});
    adminId = await asAdmin.mutation(api.auth.ensureUser, {});

    await t.run(async (ctx) => {
      await ctx.db.patch('users', studentId, { role: 'student', firstName: 'Sam', lastInitial: 'T' });
      await ctx.db.patch('users', adminId, { role: 'admin', firstName: 'Ada', lastInitial: 'L' });
      seasonId = await ctx.db.insert('seasons', {
        label: '2026-2027',
        startDate: '2026-09-01',
        endDate: '2027-08-31',
        isCurrent: true
      });
    });
  });

  const baseExpense = () => ({
    title: 'Kraken X60 motor',
    vendor: 'WCP',
    amount: 220,
    currency: 'USD',
    category: 'robot_parts' as const,
    seasonId
  });

  test.each(['pending_approval', 'donated', 'approved'] as const)(
    'admin creation preserves %s and only records an explicit approval',
    async (status) => {
      const id = await asAdmin.mutation(api.expenses.add, { ...baseExpense(), status });
      const row = await t.run((ctx) => ctx.db.get('expenses', id));
      expect(row?.status).toBe(status);
      if (status === 'approved') {
        expect(row?.approvedById).toBe(adminId);
        expect(row?.approvedAt).toBeTypeOf('number');
      } else {
        expect(row?.approvedById).toBeUndefined();
        expect(row?.approvedAt).toBeUndefined();
      }
    }
  );

  test('student cannot call expenses.approve or expenses.reimburse', async () => {
    const id = await asStudent.mutation(api.expenses.add, {
      ...baseExpense(),
      status: 'pending_approval'
    });

    await expect(asStudent.mutation(api.expenses.approve, { id })).rejects.toThrow(/admin/i);
    const accountId = await t.run((ctx) =>
      ctx.db.insert('accounts', {
        key: 'school_account', openingBalance: 0, asOfDate: '2026-09-01', updatedAt: 1, updatedById: adminId
      })
    );
    await expect(
      asStudent.mutation(api.expenses.reimburse, { id, accountId, date: '2026-12-24' })
    ).rejects.toThrow(/admin/i);
  });

  test('student cannot self-approve via expenses.add or expenses.update', async () => {
    await expect(
      asStudent.mutation(api.expenses.add, { ...baseExpense(), status: 'approved' })
    ).rejects.toThrow(/admin/i);

    const id = await asStudent.mutation(api.expenses.add, {
      ...baseExpense(),
      status: 'pending_approval'
    });

    for (const forbidden of ['approved', 'reimbursed', 'rejected', 'purchased'] as const) {
      await expect(
        asStudent.mutation(api.expenses.update, { id, ...baseExpense(), status: forbidden })
      ).rejects.toThrow(/admin/i);
    }
  });

  test.each(['pending_approval', 'donated'] as const)('student cannot purchase a %s expense', async (status) => {
    const id = await asStudent.mutation(api.expenses.add, {
      ...baseExpense(),
      status
    });

    await expect(
      asStudent.mutation(api.expenses.update, { id, ...baseExpense(), status: 'purchased' })
    ).rejects.toThrow(/admin/i);
    await expect(asStudent.mutation(api.expenses.purchase, { id })).rejects.toThrow(/admin/i);
    await expect(
      asStudent.mutation(api.expenses.recordPurchase, {
        id,
        finalPaidAmount: 220,
        paymentMethod: 'hcb_card',
        deliveryStatus: 'ordered'
      })
    ).rejects.toThrow(/admin/i);
  });

  test('one admin approval unlocks purchase and records approver', async () => {
    const id = await asStudent.mutation(api.expenses.add, {
      ...baseExpense(),
      status: 'pending_approval'
    });

    await asAdmin.mutation(api.expenses.approve, { id });

    await t.run(async (ctx) => {
      const row = await ctx.db.get('expenses', id);
      expect(row?.status).toBe('approved');
      expect(row?.approvedById).toBe(adminId);
      expect(row?.approvedAt).toBeTypeOf('number');
    });

    // Once approved by one mentor/admin, a student writer can still edit non-status
    // details or record the purchase.
    await asStudent.mutation(api.expenses.update, {
      id,
      ...baseExpense(),
      status: 'approved',
      notes: 'Updated SKU'
    });
    await asStudent.mutation(api.expenses.purchase, { id });

    await t.run(async (ctx) => {
      const row = await ctx.db.get('expenses', id);
      expect(row?.status).toBe('purchased');
    });
  });
});
