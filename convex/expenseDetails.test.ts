import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

test('expense details survive omitted edits and stay cleared after reload', async () => {
  const t = convexTest(schema);
  const admin = t.withIdentity({ tokenIdentifier: 'https://accounts.google.com|admin' });
  const userId = await admin.mutation(api.auth.ensureUser, {});
  const seasonId = await t.run(async (ctx) => {
    await ctx.db.patch('users', userId, { role: 'admin' });
    return ctx.db.insert('seasons', {
      label: '2026-2027', startDate: '2026-09-01', endDate: '2027-08-31', isCurrent: true
    });
  });
  const expense = {
    title: 'Gearbox', vendor: 'WCP', amount: 600, currency: 'USD',
    category: 'robot_parts' as const, status: 'purchased' as const, seasonId
  };
  const id = await admin.mutation(api.expenses.add, expense);
  const details = {
    notes: 'For practice', orderNumber: 'WCP-42', trackingNumber: '123',
    carrier: 'UPS' as const, expectedDeliveryDate: '2026-10-12', deliveryStatus: 'shipped' as const
  };
  const reload = async () => (await admin.query(api.expenses.list, {}))[0];
  await admin.mutation(api.expenses.update, { id, ...expense, ...details });
  expect(await reload()).toMatchObject(details);

  await admin.mutation(api.expenses.update, { id, ...expense, notes: null });
  const partial = await reload();
  expect(partial.notes).toBeUndefined();
  expect(partial.orderNumber).toBe(details.orderNumber);
  expect(partial.trackingNumber).toBe(details.trackingNumber);

  await admin.mutation(api.expenses.update, {
    id, ...expense, orderNumber: null, trackingNumber: null, carrier: null,
    expectedDeliveryDate: null, deliveryStatus: null
  });
  const cleared = await reload();
  expect(cleared._id).toBe(id);
  for (const key of Object.keys(details)) expect(cleared).not.toHaveProperty(key);
});
