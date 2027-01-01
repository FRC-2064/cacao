import { expect, test } from 'vitest';
import { convexTest } from 'convex-test';
import schema from './schema';
import { api, internal } from './_generated/api';
import { reservations, buyingGroups } from '../src/lib/finance/purchasing';
import { buildLedger } from '../src/lib/finance/ledger';
import { computeBalances } from '../src/lib/finance/balances';

const p = api.purchasing;
const account = 'school_account' as const;
const date = '2026-12-10';

async function setup() {
  const t = convexTest(schema);
  async function user(name: string, role: 'admin' | 'student' | 'viewer') {
    const client = t.withIdentity({ tokenIdentifier: 'https://accounts.google.com|' + name });
    const id = await client.mutation(api.auth.ensureUser, {});
    await t.run((ctx) => ctx.db.patch('users', id, { role, firstName: name }));
    return { client, id };
  }
  const { client: mentor, id: mentorId } = await user('Mentor', 'admin');
  const { client: other, id: otherId } = await user('Other', 'admin');
  const { client: student, id: studentId } = await user('Sam', 'student');
  const { client: viewer } = await user('Viewer', 'viewer');
  const config = { openingBalance: 1000, asOfDate: '2026-09-01' };
  const seasonId = await t.run(async (ctx) => {
    await ctx.db.insert('accounts', { ...config, key: account, updatedById: mentorId, updatedAt: 1 });
    return ctx.db.insert('seasons', {
      label: '2026-2027',
      startDate: '2026-09-01',
      endDate: '2027-08-31',
      isCurrent: true
    });
  });
  const base = {
    seasonId,
    category: 'robot_parts' as const,
    vendor: 'WCP',
    title: 'Bearing',
    quantity: 8,
    unitCents: 400,
    neededBy: date,
    purpose: 'Private notes',
    itemLink: 'https://example.com/item'
  };
  async function claimed(quantity: number, vendor = 'WCP', funding: 'school_account' | 'hcb_bank' = account) {
    const id = await student.mutation(p.submit, { ...base, vendor, quantity });
    await mentor.mutation(p.review, { id, version: 1, decision: { kind: 'approve', account: funding } });
    await mentor.mutation(p.claim, { id, version: 2, release: false });
    return { id, version: 3, quantity };
  }
  async function balance() {
    const reservedCents = reservations(await t.query(p.list, {}));
    const expenses = await t.query(api.expenses.list, {});
    return computeBalances({ configs: [{ ...config, account }], deposits: [], expenses, reservedCents }).find(
      (b) => b.account === account
    )!;
  }
  async function ingestReceipt(
    messageId: string,
    overrides: Partial<{ vendor: string; subject: string; total: number; shipping: boolean; orderNumber: string }> = {}
  ) {
    return t.mutation(internal.receipts.ingest, {
      mailbox: 'team',
      messageId,
      vendor: 'WCP',
      subject: 'Order confirmation',
      date,
      total: 54,
      shipping: false,
      attachments: [],
      excerpt: '',
      ...overrides
    });
  }
  async function storePdf(content = '%PDF-1.4\nOrder confirmation') {
    return t.run((ctx) => ctx.storage.store(new Blob([content], { type: 'application/pdf' })));
  }
  return { t, mentor, mentorId, student, viewer, other, otherId, studentId, claimed, base, balance, ingestReceipt, storePdf };
}

test('combined checkout spends once, deliveries are independent and stale retries fail', async () => {
  const { t, mentor, student, other, claimed, balance } = await setup();
  const items = [await claimed(8), await claimed(4, 'wcp')];
  expect(buyingGroups((await t.query(p.list, {})).requests)).toHaveLength(1);
  expect(await balance()).toMatchObject({ balance: 1000, projected: 952, pendingOut: 48 });
  const args = { items, reference: '123', cents: 5400, paidOn: date };
  await expect(student.mutation(p.place, args)).rejects.toThrow();
  await expect(other.mutation(p.place, args)).rejects.toThrow();
  const id = await mentor.mutation(p.place, args);
  await expect(mentor.mutation(p.place, args)).rejects.toThrow();
  await expect(mentor.mutation(p.pay, { id, cents: 5400, date })).rejects.toThrow();
  const [order] = (await student.query(p.list, {})).orders;
  expect(order.reference).toBeUndefined();
  const [first, second] = order.lines;
  await student.mutation(p.receive, { id: first._id, received: first.quantity, previous: 0 });
  const change = { id: second._id, previous: 0, received: second.quantity - 2 };
  await student.mutation(p.receive, change);
  await expect(student.mutation(p.receive, change)).rejects.toThrow();
  await expect(
    student.mutation(p.receive, { ...change, previous: change.received, received: 0 })
  ).rejects.toThrow();
  await expect(
    student.mutation(p.receive, { ...change, previous: change.received, received: 20 })
  ).rejects.toThrow();
  expect((await t.query(p.list, {})).requests.reduce((n, r) => n + r.received, 0)).toBe(10);
  const expenses = await t.query(api.expenses.list, {});
  expect(expenses).toHaveLength(1);
  expect(expenses[0]).toMatchObject({
    amount: 48,
    finalPaidAmount: 54,
    deliveryStatus: 'ordered',
    purchaseOrderId: id
  });
  await expect(student.mutation(api.expenses.markDelivered, { id: expenses[0]._id })).rejects.toThrow();
  await expect(student.mutation(api.expenses.remove, { id: expenses[0]._id })).rejects.toThrow();
  await student.mutation(p.receive, { ...change, previous: change.received, received: second.quantity });
  expect((await t.query(api.expenses.list, {}))[0].deliveryStatus).toBe('delivered');
  expect(await balance()).toMatchObject({ balance: 946, projected: 946, pendingOut: 0 });
});

test('private fields, edits, versioned reviews and cancellation', async () => {
  const { t, mentor, student, studentId, viewer, base, balance } = await setup();
  await expect(viewer.mutation(p.submit, base)).rejects.toThrow();
  await expect(student.mutation(p.submit, { ...base, quantity: -1 })).rejects.toThrow();
  await expect(student.mutation(p.submit, { ...base, itemLink: 'javascript:alert(1)' })).rejects.toThrow();
  const id = await student.mutation(p.submit, base);
  for (const client of [t, viewer]) {
    const data = JSON.stringify(await client.query(p.list, {}));
    for (const field of [studentId, base.purpose, base.itemLink, 'requesterName'])
      expect(data).not.toContain(field);
  }
  const edit = { id, version: 1 };
  const approve = { ...edit, decision: { kind: 'approve' as const, account } };
  await expect(student.mutation(p.review, approve)).rejects.toThrow();
  await expect(mentor.mutation(p.submit, { ...base, edit })).rejects.toThrow();
  await student.mutation(p.submit, { ...base, edit, quantity: 10 });
  await expect(mentor.mutation(p.review, approve)).rejects.toThrow();
  expect((await balance()).projected).toBe(1000);
  await mentor.mutation(p.review, { ...approve, version: 2 });
  expect((await balance()).projected).toBe(960);
  await mentor.mutation(p.review, {
    id,
    version: 3,
    decision: { kind: 'cancel', reason: 'No longer needed' }
  });
  expect((await balance()).projected).toBe(1000);
});

test('unpaid partial order reserves its share until payment even if delivered first', async () => {
  const { mentor, claimed, balance, student } = await setup();
  const item = await claimed(8);
  const other = await claimed(2, 'REV');
  const args = { reference: 'PO 10', cents: 2200 };
  await expect(mentor.mutation(p.place, { ...args, items: [item, other] })).rejects.toThrow();
  const id = await mentor.mutation(p.place, { ...args, items: [{ ...item, quantity: 4 }] });
  const [o] = (await mentor.query(p.list, {})).orders;
  await student.mutation(p.receive, { id: o.lines[0]._id, previous: 0, received: 4 });
  expect((await balance()).pendingOut).toBe(40);
  await mentor.mutation(p.review, {
    id: item.id,
    version: 4,
    decision: { kind: 'cancel', reason: 'Found four' }
  });
  expect((await balance()).pendingOut).toBe(24);
  await mentor.mutation(p.pay, { id, cents: 2200, date });
  expect(await balance()).toMatchObject({ balance: 978, pendingOut: 8, projected: 970 });
  expect((await mentor.query(api.expenses.list, {}))[0].deliveryStatus).toBe('delivered');
});

test('a verified personal purchase reserves the actual cost and settles the original reimbursement', async () => {
  const { mentor, student, claimed, base, balance } = await setup();
  const item = await claimed(12);
  const reimbursementId = await student.mutation(api.expenses.add, {
    vendor: base.vendor,
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'pending_approval',
    amount: 54,
    currency: 'USD',
    paymentMethod: 'personal_reimbursement'
  });
  const id = await mentor.mutation(p.place, {
    items: [item],
    reference: 'Order 42',
    cents: 5400,
    reimbursementId
  });
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 54 });
  await expect(student.mutation(api.expenses.approve, { id: reimbursementId })).rejects.toThrow();
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { _id: reimbursementId, status: 'reimbursed' }
  ]);
});

test('a personal card order creates one reimbursement and settles it on repayment', async () => {
  const { mentor, student, studentId, viewer, claimed, balance } = await setup();
  const item = await claimed(12);
  const args = { items: [item], reference: 'R-1', cents: 5400, personal: { payerId: studentId, date } };
  await expect(student.mutation(p.place, args)).rejects.toThrow('admin');
  await expect(mentor.mutation(p.place, { ...args, paidOn: date })).rejects.toThrow('Choose one payment method');
  const viewerId = (await viewer.query(api.users.me, {}))!._id;
  await expect(
    mentor.mutation(p.place, { ...args, personal: { payerId: viewerId, date } })
  ).rejects.toThrow('approved team member');
  await expect(
    mentor.mutation(p.place, { ...args, personal: { payerId: studentId, date: '2026-02-30' } })
  ).rejects.toThrow('valid date');
  const id = await mentor.mutation(p.place, args);
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 54 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    {
      title: 'Bearing',
      requesterName: expect.stringContaining('Sam'),
      purchaserName: expect.stringContaining('Sam'),
      paymentMethod: 'personal_reimbursement',
      status: 'pending_approval',
      amount: 54,
      finalPaidAmount: 54,
      date,
      orderNumber: 'R-1',
      purchaseOrderId: id
    }
  ]);
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([{ status: 'reimbursed', account }]);
});

test.each(['pending_approval', 'approved'] as const)(
  'a personal card order refuses to duplicate a filed reimbursement that is %s',
  async (status) => {
    const { mentor, studentId, claimed, base } = await setup();
    const item = await claimed(12);
    const reimbursementId = await mentor.mutation(api.expenses.add, {
      vendor: ' wcp ',
      seasonId: base.seasonId,
      title: base.title,
      category: base.category,
      status,
      amount: 54,
      currency: 'USD',
      paymentMethod: 'personal_reimbursement'
    });
    const args = { items: [item], reference: 'R-2', cents: 5400 };
    await expect(
      mentor.mutation(p.place, { ...args, personal: { payerId: studentId, date } })
    ).rejects.toThrow('A matching reimbursement already exists. Link it instead.');
    await mentor.mutation(p.place, { ...args, reimbursementId });
    expect(await mentor.query(api.expenses.list, {})).toHaveLength(1);
  }
);

test('a personal card order refuses a receipt number already recorded as spent', async () => {
  const { mentor, studentId, claimed, base } = await setup();
  const item = await claimed(12);
  const [paidFrom] = await mentor.query(api.accounts.list, {});
  await mentor.mutation(api.expenses.add, {
    vendor: base.vendor,
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'reimbursed',
    accountId: paidFrom._id,
    date,
    amount: 54,
    currency: 'USD',
    orderNumber: 'R-3',
    paymentMethod: 'personal_reimbursement'
  });
  await expect(
    mentor.mutation(p.place, {
      items: [item],
      reference: 'R-3',
      cents: 5400,
      personal: { payerId: studentId, date }
    })
  ).rejects.toThrow('already has an expense');
  expect((await mentor.query(p.list, {})).orders).toHaveLength(0);
});

const alias = {
  name: 'West Coast Products',
  aliases: ['WCP'],
  quickOrderFormat: 'generic_csv',
  accountStatus: 'none',
  taxExemptStatus: 'not_started'
} as const;

test('a reimbursement filed under a vendor alias can be linked and then repaid', async () => {
  const { mentor, student, claimed, base, balance } = await setup();
  const vendorId = await mentor.mutation(p.saveVendor, { ...alias, aliases: [...alias.aliases] });
  const reimbursementId = await student.mutation(api.expenses.add, {
    vendor: 'WCP',
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'pending_approval',
    amount: 54,
    currency: 'USD',
    paymentMethod: 'personal_reimbursement'
  });
  const args = { items: [await claimed(12)], reference: 'A-1', cents: 5400, reimbursementId };
  const id = await mentor.mutation(p.place, args);
  // The link was verified when it was made, so editing the directory cannot strand the repayment.
  await mentor.mutation(p.removeVendor, { id: vendorId });
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
});

test.each([
  ['reimbursed', 'personal_reimbursement', 54, 'R-9', 'already has an expense'],
  ['reimbursed', 'personal_reimbursement', 54, ' r-9', 'already has an expense'],
  ['approved', 'personal_reimbursement', 53.5, 'r-9', 'same order or receipt number'],
  ['pending_approval', 'other', 53.5, 'R-9', 'same order or receipt number']
] as const)(
  'a personal card order refuses a number already on a %s %s expense of $%s under an alias',
  async (status, paymentMethod, amount, orderNumber, message) => {
    const { mentor, studentId, claimed, base } = await setup();
    await mentor.mutation(p.saveVendor, { ...alias, aliases: [...alias.aliases] });
    const [paidFrom] = await mentor.query(api.accounts.list, {});
    await mentor.mutation(api.expenses.add, {
      vendor: 'WCP',
      seasonId: base.seasonId,
      title: base.title,
      category: base.category,
      status,
      ...(status === 'reimbursed' ? { accountId: paidFrom._id, date } : {}),
      amount,
      currency: 'USD',
      orderNumber,
      paymentMethod
    });
    const items = [await claimed(12)];
    await expect(
      mentor.mutation(p.place, {
        items,
        reference: 'R-9',
        cents: 5400,
        personal: { payerId: studentId, date }
      })
    ).rejects.toThrow(message);
  }
);

test('a matching claim on another grant says to correct the grant, which then lets it be linked', async () => {
  const { t, mentor, studentId, claimed, base } = await setup();
  const linkedGrantId = await t.run((ctx) =>
    ctx.db.insert('grants', {
      title: 'Innovation in FIRST',
      funder: 'Region 15',
      amount: 5000,
      currency: 'USD',
      status: 'submitted',
      deadlineType: 'fixed',
      priority: 'high',
      seasonId: base.seasonId,
      requirements: [],
      order: 0,
      updatedAt: Date.now()
    })
  );
  const fields = {
    vendor: base.vendor,
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'pending_approval',
    amount: 54,
    currency: 'USD',
    paymentMethod: 'personal_reimbursement'
  } as const;
  const reimbursementId = await mentor.mutation(api.expenses.add, { ...fields, linkedGrantId });
  const args = { items: [await claimed(12)], reference: 'G-1', cents: 5400 };
  await expect(
    mentor.mutation(p.place, { ...args, personal: { payerId: studentId, date } })
  ).rejects.toThrow('uses a different grant');
  await mentor.mutation(api.expenses.update, { id: reimbursementId, ...fields, linkedGrantId: null });
  await mentor.mutation(p.place, { ...args, reimbursementId });
  expect(await mentor.query(api.expenses.list, {})).toHaveLength(1);
});

test('a team purchase recorded under a vendor alias is linked instead of duplicated', async () => {
  const { t, mentor, claimed, base, balance } = await setup();
  await mentor.mutation(p.saveVendor, { ...alias, aliases: [...alias.aliases] });
  const accountId = (await t.run((ctx) => ctx.db.query('accounts').first()))!._id;
  const existingId = await mentor.mutation(api.expenses.add, {
    vendor: 'WCP',
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'purchased',
    amount: 54,
    currency: 'USD',
    orderNumber: 'T-1',
    date,
    accountId
  });
  const args = { items: [await claimed(12)], reference: 'T-1', cents: 5400, paidOn: date };
  await expect(mentor.mutation(p.place, args)).rejects.toThrow('already has an expense');
  await mentor.mutation(p.place, { ...args, existingId });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
});

test('mentors can move a commitment until money is recorded as paid', async () => {
  const { t, mentor, mentorId, student, claimed, balance } = await setup();
  await t.run((ctx) =>
    ctx.db.insert('accounts', {
      key: 'cash_box',
      openingBalance: 500,
      asOfDate: '2026-09-01',
      updatedById: mentorId,
      updatedAt: 1
    })
  );
  const item = await claimed(8);
  const move = { id: item.id, version: item.version, account: 'cash_box' as const };
  await expect(student.mutation(p.setRequestAccount, move)).rejects.toThrow('admin');
  await expect(mentor.mutation(p.setRequestAccount, { ...move, account: 'hcb_bank' })).rejects.toThrow(
    'Verify the paying account'
  );
  await mentor.mutation(p.setRequestAccount, move);
  await expect(mentor.mutation(p.setRequestAccount, move)).rejects.toThrow('has changed');
  expect((await balance()).pendingOut).toBe(0);
  const id = await mentor.mutation(p.place, {
    items: [{ ...item, version: 4 }],
    reference: 'M-1',
    cents: 3200
  });
  const back = { id, previous: 'cash_box' as const, account };
  await expect(student.mutation(p.setOrderAccount, back)).rejects.toThrow('admin');
  await mentor.mutation(p.setOrderAccount, back);
  await expect(mentor.mutation(p.setOrderAccount, back)).rejects.toThrow('has changed');
  const [request] = (await mentor.query(p.list, {})).requests;
  expect(request).toMatchObject({ account, version: 6 });
  expect((await balance()).pendingOut).toBe(32);
  const entries = await t.run((ctx) => ctx.db.query('auditLogs').collect());
  expect(entries.filter((e) => e.change?.field === 'account').map((e) => [e.entityId, e.change])).toEqual([
    [item.id, { field: 'account', from: account, to: 'cash_box' }],
    [item.id, { field: 'account', from: 'cash_box', to: account }],
    [id, { field: 'account', from: 'cash_box', to: account }]
  ]);
  await mentor.mutation(p.pay, { id, cents: 3200, date });
  expect((await balance()).balance).toBe(968);
  await expect(
    mentor.mutation(p.setOrderAccount, { id, previous: account, account: 'cash_box' })
  ).rejects.toThrow('unpaid or awaiting repayment');
  await expect(
    mentor.mutation(p.setRequestAccount, { id: item.id, version: 6, account: 'cash_box' })
  ).rejects.toThrow('Nothing left to order');
});

test('repaying a personal order after an account change debits only the new account', async () => {
  const { t, mentor, mentorId, studentId, claimed, balance } = await setup();
  await t.run((ctx) =>
    ctx.db.insert('accounts', {
      key: 'cash_box',
      openingBalance: 500,
      asOfDate: '2026-09-01',
      updatedById: mentorId,
      updatedAt: 1
    })
  );
  const id = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'P-1',
    cents: 5400,
    personal: { payerId: studentId, date }
  });
  await mentor.mutation(p.setOrderAccount, { id, previous: account, account: 'cash_box' });
  expect(reservations(await t.query(p.list, {}))).toEqual({ cash_box: 5400 });
  await mentor.mutation(p.pay, { id, cents: 5400, date });
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 0 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { account: 'cash_box', status: 'reimbursed', finalPaidAmount: 54 }
  ]);
});

test('a payer change takes effect only when a different mentor approves it', async () => {
  const { t, mentor, mentorId, other, student, studentId, viewer, claimed, balance } = await setup();
  const id = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'P-2',
    cents: 5400,
    personal: { payerId: mentorId, date }
  });
  const viewerId = (await viewer.query(api.users.me, {}))!._id;
  const propose = { id, payerId: studentId };
  const payer = async () => (await mentor.query(api.expenses.list, {}))[0].requesterName;
  const pending = async (client: typeof mentor) => (await client.query(p.list, {})).orders[0].payerChange;
  await expect(student.mutation(p.proposePayer, propose)).rejects.toThrow('admin');
  await expect(mentor.mutation(p.proposePayer, { id, payerId: viewerId })).rejects.toThrow('approved team member');
  await expect(mentor.mutation(p.proposePayer, { id, payerId: mentorId })).rejects.toThrow('already');

  await mentor.mutation(p.proposePayer, propose);
  await expect(other.mutation(p.proposePayer, propose)).rejects.toThrow('waiting for review');
  expect(await payer()).toBe('Mentor');
  expect(await pending(mentor)).toMatchObject({ payerName: 'Sam', requestedByName: 'Mentor', mine: true });
  expect(await pending(other)).toMatchObject({ mine: false });
  for (const client of [t, viewer, student]) {
    expect((await client.query(p.list, {})).orders[0].payerChange).toBeUndefined();
  }

  const { requestedAt } = (await pending(mentor))!;
  const approve = { id, requestedAt, approve: true };
  await expect(student.mutation(p.reviewPayer, approve)).rejects.toThrow('admin');
  await expect(mentor.mutation(p.reviewPayer, approve)).rejects.toThrow('Another mentor');
  await expect(other.mutation(p.reviewPayer, { ...approve, requestedAt: requestedAt - 1 })).rejects.toThrow(
    'has changed'
  );
  await expect(mentor.mutation(p.pay, { id, date, cents: 5400 })).rejects.toThrow('payer change');

  await other.mutation(p.reviewPayer, approve);
  await expect(other.mutation(p.reviewPayer, approve)).rejects.toThrow('has changed');
  expect(await pending(mentor)).toBeUndefined();
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { requesterName: 'Sam', purchaserName: 'Sam', amount: 54 }
  ]);
  const log = (await t.run((ctx) => ctx.db.query('auditLogs').collect())).filter((e) => e.change?.field === 'payer');
  expect(log.map((e) => e.change)).toEqual([
    { field: 'payer', from: 'Mentor', to: 'Sam (proposed)' },
    { field: 'payer', from: 'Mentor', to: 'Sam' }
  ]);
  expect(log[0].userId).not.toBe(log[1].userId);
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
  await expect(mentor.mutation(p.proposePayer, { id, payerId: mentorId })).rejects.toThrow('awaiting repayment');
});

test('a team-paid order moves to owed only when a different mentor approves it', async () => {
  const { t, mentor, mentorId, other, student, studentId, claimed, balance } = await setup();
  const id = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'P-9',
    cents: 5400,
    paidOn: date
  });
  const order = async () => (await mentor.query(p.list, {})).orders[0];
  const expense = async () => (await mentor.query(api.expenses.list, {}))[0];
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });

  // Sam requested the part, and can still be the one who paid for it.
  await expect(student.mutation(p.proposePayer, { id, payerId: studentId })).rejects.toThrow('admin');
  await mentor.mutation(p.proposePayer, { id, payerId: studentId });
  expect(await order()).toMatchObject({ payment: 'paid', payerChange: { payerName: 'Sam' } });
  const correction = { id, previousCents: 5400, previousDate: date, cents: 5000, date };
  await expect(mentor.mutation(p.correctPayment, correction)).rejects.toThrow('payer change');

  const approve = { id, requestedAt: (await order()).payerChange!.requestedAt, approve: true };
  await expect(mentor.mutation(p.reviewPayer, approve)).rejects.toThrow('Another mentor');
  await other.mutation(p.reviewPayer, { ...approve, approve: false });
  expect((await order()).payment).toBe('paid');
  expect(await expense()).toMatchObject({ status: 'purchased', account });

  await mentor.mutation(p.proposePayer, { id, payerId: mentorId });
  await other.mutation(p.reviewPayer, { ...approve, requestedAt: (await order()).payerChange!.requestedAt });
  expect((await order()).payment).toBe('personal');
  const owed = await expense();
  expect(owed).toMatchObject({
    status: 'pending_approval',
    paymentMethod: 'personal_reimbursement',
    requesterName: 'Mentor',
    purchaserName: 'Mentor'
  });
  expect(owed.account).toBeUndefined();
  expect(await balance()).toMatchObject({ balance: 1000, projected: 946, pendingOut: 54 });
  const log = (await t.run((ctx) => ctx.db.query('auditLogs').collect())).filter((e) => e.change?.field === 'payer');
  expect(log.at(-1)?.change).toEqual({ field: 'payer', from: 'Team account', to: 'Mentor' });

  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await expense()).toMatchObject({ status: 'reimbursed', account });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
  // Already repaid: it cannot be owed a second time.
  await expect(mentor.mutation(p.proposePayer, { id, payerId: studentId })).rejects.toThrow('awaiting repayment');
});

test('a payer change can be withdrawn or declined, and lapses if the payer loses access', async () => {
  const { t, mentor, mentorId, other, studentId, claimed } = await setup();
  const id = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'P-3',
    cents: 5400,
    personal: { payerId: mentorId, date }
  });
  const pending = async () => (await mentor.query(p.list, {})).orders[0].payerChange;
  for (const reviewer of [mentor, other]) {
    await mentor.mutation(p.proposePayer, { id, payerId: studentId });
    await reviewer.mutation(p.reviewPayer, { id, requestedAt: (await pending())!.requestedAt, approve: false });
    expect(await pending()).toBeUndefined();
  }
  await mentor.mutation(p.proposePayer, { id, payerId: studentId });
  await t.run((ctx) => ctx.db.patch('users', studentId, { role: 'viewer' }));
  await expect(
    other.mutation(p.reviewPayer, { id, requestedAt: (await pending())!.requestedAt, approve: true })
  ).rejects.toThrow('approved team member');
  await other.mutation(p.reviewPayer, { id, requestedAt: (await pending())!.requestedAt, approve: false });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([{ requesterName: 'Mentor' }]);
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
});

test('moving a split order leaves the units still to buy on their own account, and void orders stay put', async () => {
  const { t, mentor, mentorId, claimed } = await setup();
  await t.run((ctx) =>
    ctx.db.insert('accounts', {
      key: 'cash_box',
      openingBalance: 500,
      asOfDate: '2026-09-01',
      updatedById: mentorId,
      updatedAt: 1
    })
  );
  const item = await claimed(8);
  const id = await mentor.mutation(p.place, {
    items: [{ ...item, quantity: 3 }],
    reference: 'S-1',
    cents: 1200
  });
  const move = { id, previous: account, account: 'cash_box' as const };
  await mentor.mutation(p.setOrderAccount, move);
  const data = await mentor.query(p.list, {});
  expect(data.requests[0]).toMatchObject({ account, version: 4 });
  expect(reservations(data)).toEqual({ school_account: 2000, cash_box: 1200 });
  await mentor.mutation(p.setRequestAccount, { id: item.id, version: 4, account: 'cash_box' });
  await mentor.mutation(p.setOrderAccount, { id, previous: 'cash_box', account });
  expect(reservations(await t.query(p.list, {}))).toEqual({ cash_box: 2000, school_account: 1200 });
  await mentor.mutation(p.cancelRemainder, {
    id: data.orders[0].lines[0]._id,
    previous: 0,
    reason: 'Out of stock'
  });
  await expect(mentor.mutation(p.setOrderAccount, move)).rejects.toThrow('unpaid or awaiting repayment');
});

test('a receipt settles an unpaid checkout only once and the HCB charge matches the single expense', async () => {
  const { t, mentor, mentorId, claimed, base } = await setup();
  await t.run((ctx) =>
    ctx.db.insert('accounts', {
      key: 'hcb_bank',
      openingBalance: 0,
      asOfDate: date,
      updatedById: mentorId,
      updatedAt: 1
    })
  );
  const item = await claimed(12, 'WCP', 'hcb_bank');
  const orderId = await mentor.mutation(p.place, { items: [item], reference: 'ABC', cents: 5400 });
  const sample = {
    mailbox: 'team',
    messageId: 'a',
    vendor: 'WCP',
    subject: 'Order',
    date,
    total: 54,
    shipping: false,
    attachments: [],
    excerpt: ''
  };
  const id = await t.mutation(internal.receipts.ingest, sample);
  await expect(
    mentor.mutation(api.receipts.review, {
      id,
      decision: {
        kind: 'create',
        vendor: 'WCP',
        title: 'Bearing',
        category: base.category,
        seasonId: base.seasonId,
        total: 54,
        date,
        account: 'hcb_bank',
        orderNumber: 'abc'
      }
    })
  ).rejects.toThrow('already in Purchasing');
  const decision = { kind: 'order' as const, orderId, cents: 5400, date };
  await mentor.mutation(api.receipts.review, { id, decision });
  const second = await t.mutation(internal.receipts.ingest, { ...sample, messageId: 'b' });
  await expect(mentor.mutation(api.receipts.review, { id: second, decision })).rejects.toThrow();
  const expenses = await mentor.query(api.expenses.list, {});
  expect(expenses).toMatchObject([{ receiptCount: 1, purchaseOrderId: orderId, finalPaidAmount: 54 }]);
  expect((await t.query(api.expenses.list, {}))[0].orderNumber).toBeUndefined();
  const { entries } = buildLedger({
    expenses,
    season: 'all',
    deposits: [],
    hcbTransactions: [
      { id: 'charge', amount_cents: -5400, date, memo: 'WCP', pending: false, type: 'card_charge' }
    ]
  });
  expect(entries).toMatchObject([{ amount: 54, hcbTransactionId: 'charge' }]);
});

test('receipt-first checkout reuses the existing expense without posting another charge', async () => {
  const { t, mentor, claimed, base, balance } = await setup();
  const id = await t.mutation(internal.receipts.ingest, {
    mailbox: 'team',
    messageId: 'one',
    vendor: 'WCP',
    subject: 'Order',
    date,
    total: 54,
    shipping: false,
    attachments: [],
    excerpt: ''
  });
  await mentor.mutation(api.receipts.review, {
    id,
    decision: {
      kind: 'create',
      vendor: 'WCP',
      title: 'Bearing',
      category: base.category,
      seasonId: base.seasonId,
      total: 54,
      date,
      account,
      orderNumber: 'ABC'
    }
  });
  const [e] = await mentor.query(api.expenses.list, {});
  const args = { items: [await claimed(12)], reference: 'ABC', cents: 5400, paidOn: date };
  await expect(mentor.mutation(p.place, args)).rejects.toThrow('already has an expense');
  const orderId = await mentor.mutation(p.place, { ...args, existingId: e._id });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { _id: e._id, receiptCount: 1, purchaseOrderId: orderId }
  ]);
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
});

test('a vendor cancellation reopens only the missing units and never refunds a payment', async () => {
  const { mentor, student, claimed, balance } = await setup();
  const items = [await claimed(8)];
  await mentor.mutation(p.place, { items, reference: 'A', cents: 3500, paidOn: date });
  const line = (await student.query(p.list, {})).orders[0].lines[0];
  await student.mutation(p.receive, { id: line._id, previous: 0, received: 6 });
  const cancel = { id: line._id, previous: 6, reason: 'Vendor out of stock' };
  await expect(student.mutation(p.cancelRemainder, cancel)).rejects.toThrow();
  await mentor.mutation(p.cancelRemainder, cancel);
  await expect(mentor.mutation(p.cancelRemainder, cancel)).rejects.toThrow();
  const data = await student.query(p.list, {});
  expect(data.requests[0]).toMatchObject({ quantity: 8, ordered: 6, received: 6 });
  expect(data.orders[0].lines[0]).toMatchObject({ quantity: 6, cancelled: 2, received: 6 });
  expect(await balance()).toMatchObject({ balance: 965, pendingOut: 8, projected: 957 });
});

test('only a mentor can correct the linked payment and stale corrections cannot overwrite a newer one', async () => {
  const { mentor, student, claimed, balance } = await setup();
  const id = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'Order A',
    cents: 5400,
    paidOn: date
  });
  const correction = { id, previousCents: 5400, previousDate: date, cents: 5200, date: '2026-12-11' };
  await expect(student.mutation(p.correctPayment, correction)).rejects.toThrow();
  await mentor.mutation(p.correctPayment, correction);
  await expect(mentor.mutation(p.correctPayment, correction)).rejects.toThrow();
  expect(await balance()).toMatchObject({ balance: 948, pendingOut: 0 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { date: correction.date, purchaseOrderId: id, amount: 48, finalPaidAmount: 52 }
  ]);
});

test('linking a pending Gmail confirmation to unpaid or personal orders leaves payment and reservations untouched until settled', async () => {
  const { mentor, student, claimed, base, balance, ingestReceipt } = await setup();

  // 1. Unpaid order: confirmation links without settling or creating an expense.
  const unpaidOrderId = await mentor.mutation(p.place, {
    items: [await claimed(12)],
    reference: 'WCP-100',
    cents: 5400
  });
  const [initialUnpaid] = (await mentor.query(p.list, {})).orders;
  expect(initialUnpaid).toMatchObject({ _id: unpaidOrderId, payment: 'unpaid', documentation: 'missing' });
  expect(initialUnpaid.expenseId).toBeUndefined();
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 48, projected: 952 });

  const unpaidConfId = await ingestReceipt('unpaid-conf', { orderNumber: 'WCP-100', total: 54 });
  await mentor.mutation(api.receipts.review, {
    id: unpaidConfId,
    decision: { kind: 'document', orderId: unpaidOrderId }
  });

  const [linkedUnpaid] = (await mentor.query(p.list, {})).orders;
  expect(linkedUnpaid).toMatchObject({ _id: unpaidOrderId, payment: 'unpaid', documentation: 'linked' });
  expect(linkedUnpaid.expenseId).toBeUndefined();
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 48, projected: 952 });
  expect(await mentor.query(api.expenses.list, {})).toEqual([]);
  const linkedOrderReceipts = (
    await mentor.query(api.receipts.list, {
      status: 'linked',
      order: unpaidOrderId,
      paginationOpts: { cursor: null, numItems: 20 }
    })
  ).page;
  expect(linkedOrderReceipts).toMatchObject([{ _id: unpaidConfId, purchaseOrderId: unpaidOrderId }]);
  expect(linkedOrderReceipts[0].expenseId).toBeUndefined();
  await expect(
    mentor.mutation(api.receipts.review, {
      id: unpaidConfId,
      decision: { kind: 'document', orderId: unpaidOrderId }
    })
  ).rejects.toThrow('already been reviewed');

  // Settling separately attaches the existing confirmation to the new expense and marks reconciled.
  const unpaidExpenseId = await mentor.mutation(p.pay, { id: unpaidOrderId, cents: 5400, date });
  expect((await mentor.query(p.list, {})).orders).toMatchObject([
    { _id: unpaidOrderId, payment: 'paid', documentation: 'reconciled', expenseId: unpaidExpenseId }
  ]);
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { _id: unpaidExpenseId, purchaseOrderId: unpaidOrderId, receiptCount: 1, finalPaidAmount: 54 }
  ]);
  expect(
    (
      await mentor.query(api.receipts.list, {
        status: 'linked',
        expense: unpaidExpenseId,
        paginationOpts: { cursor: null, numItems: 20 }
      })
    ).page
  ).toMatchObject([{ _id: unpaidConfId, purchaseOrderId: unpaidOrderId, expenseId: unpaidExpenseId }]);
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0, projected: 946 });

  // 2. Personal order: confirmation links to order + reimbursement without reimbursing or releasing reservation.
  const personalItem = await claimed(8);
  const reimbursementId = await student.mutation(api.expenses.add, {
    vendor: base.vendor,
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'pending_approval',
    amount: 32,
    currency: 'USD',
    paymentMethod: 'personal_reimbursement'
  });
  const personalOrderId = await mentor.mutation(p.place, {
    items: [personalItem],
    reference: 'WCP-200',
    cents: 3200,
    reimbursementId
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === personalOrderId)).toMatchObject({
    payment: 'personal',
    documentation: 'missing',
    expenseId: reimbursementId
  });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 32, projected: 914 });

  const personalConfId = await ingestReceipt('personal-conf', { orderNumber: 'WCP-200', total: 32 });
  await mentor.mutation(api.receipts.review, {
    id: personalConfId,
    decision: { kind: 'document', orderId: personalOrderId }
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === personalOrderId)).toMatchObject({
    payment: 'personal',
    documentation: 'linked',
    expenseId: reimbursementId
  });
  expect((await mentor.query(api.expenses.list, {})).find((e) => e._id === reimbursementId)).toMatchObject({
    status: 'pending_approval',
    receiptCount: 1
  });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 32, projected: 914 });

  // Repaying separately settles the reimbursement and marks documentation reconciled.
  await mentor.mutation(p.pay, { id: personalOrderId, cents: 3200, date });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === personalOrderId)).toMatchObject({
    payment: 'paid',
    documentation: 'reconciled',
    expenseId: reimbursementId
  });
  expect((await mentor.query(api.expenses.list, {})).find((e) => e._id === reimbursementId)).toMatchObject({
    status: 'reimbursed',
    receiptCount: 1
  });
  expect(await balance()).toMatchObject({ balance: 914, pendingOut: 0, projected: 914 });
});

test('orders stay missing after delivery and payment without proof, while void orders omit documentation', async () => {
  const { mentor, student, claimed, ingestReceipt, storePdf } = await setup();

  const paidOrderId = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'NO-PROOF',
    cents: 1600,
    paidOn: date
  });
  const [line] = (await mentor.query(p.list, {})).orders[0].lines;
  await student.mutation(p.receive, { id: line._id, previous: 0, received: 4 });

  expect((await mentor.query(api.expenses.list, {}))[0]).toMatchObject({
    purchaseOrderId: paidOrderId,
    deliveryStatus: 'delivered',
    receiptCount: 0
  });
  expect((await mentor.query(p.list, {})).orders[0]).toMatchObject({
    _id: paidOrderId,
    payment: 'paid',
    documentation: 'missing'
  });

  // Voided unpaid order needs no documentation and refuses new attachments.
  const voidOrderId = await mentor.mutation(p.place, {
    items: [await claimed(2)],
    reference: 'VOID-1',
    cents: 800
  });
  const voidLine = (await mentor.query(p.list, {})).orders.find((o) => o._id === voidOrderId)!.lines[0];
  await mentor.mutation(p.cancelRemainder, { id: voidLine._id, previous: 0, reason: 'Cancelled' });
  const voidOrder = (await mentor.query(p.list, {})).orders.find((o) => o._id === voidOrderId)!;
  expect(voidOrder.payment).toBe('void');
  expect(voidOrder.documentation).toBeUndefined();

  const gmailId = await ingestReceipt('void-conf');
  await expect(
    mentor.mutation(api.receipts.review, { id: gmailId, decision: { kind: 'document', orderId: voidOrderId } })
  ).rejects.toThrow('active order');
  const storageId = await storePdf();
  await expect(
    mentor.mutation(api.receipts.uploadToInbox, {
      orderId: voidOrderId,
      upload: { storageId, filename: 'conf.pdf', mimeType: 'application/pdf' }
    })
  ).rejects.toThrow('active order');
});

test('direct uploads document orders and deleting the last proof reopens missing status', async () => {
  const { mentor, student, claimed, base, storePdf } = await setup();

  const orderId = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'UP-1',
    cents: 1800
  });
  const firstUpload = await mentor.mutation(api.receipts.uploadToInbox, {
    orderId,
    upload: {
      storageId: await storePdf('%PDF-1.4\nfirst'),
      filename: 'confirmation.pdf',
      mimeType: 'application/pdf',
      vendor: 'WCP',
      total: 18
    }
  });
  expect(firstUpload).toMatchObject({
    status: 'linked',
    purchaseOrderId: orderId,
    shipping: false
  });
  expect(firstUpload.expenseId).toBeUndefined();
  expect((await mentor.query(p.list, {})).orders[0]).toMatchObject({
    _id: orderId,
    payment: 'unpaid',
    documentation: 'linked'
  });

  const expenseId = await mentor.mutation(p.pay, { id: orderId, cents: 1800, date });
  expect((await mentor.query(p.list, {})).orders[0]).toMatchObject({
    _id: orderId,
    payment: 'paid',
    documentation: 'reconciled'
  });

  // Upload a second proof directly to the paid order.
  const secondUpload = await mentor.mutation(api.receipts.uploadToInbox, {
    orderId,
    upload: {
      storageId: await storePdf('%PDF-1.4\nsecond'),
      filename: 'invoice.pdf',
      mimeType: 'application/pdf',
      vendor: 'WCP',
      total: 18
    }
  });
  expect(secondUpload).toMatchObject({ status: 'linked', purchaseOrderId: orderId, expenseId });
  expect((await mentor.query(api.expenses.list, {}))[0].receiptCount).toBe(2);

  // Deleting one of two proofs keeps the order reconciled.
  await mentor.mutation(api.receipts.remove, { id: firstUpload._id });
  expect((await mentor.query(p.list, {})).orders[0].documentation).toBe('reconciled');
  expect((await mentor.query(api.expenses.list, {}))[0].receiptCount).toBe(1);

  // Deleting the last proof immediately reopens missing status.
  await mentor.mutation(api.receipts.remove, { id: secondUpload._id });
  expect((await mentor.query(p.list, {})).orders[0].documentation).toBe('missing');
  expect((await mentor.query(api.expenses.list, {}))[0].receiptCount).toBe(0);
  expect(
    (
      await mentor.query(api.receipts.list, {
        status: 'linked',
        order: orderId,
        paginationOpts: { cursor: null, numItems: 20 }
      })
    ).page
  ).toEqual([]);

  // A receipt already uploaded on a personal reimbursement carries over to the order index.
  const personalItem = await claimed(4);
  const reimbursementId = await student.mutation(api.expenses.add, {
    vendor: base.vendor,
    seasonId: base.seasonId,
    title: base.title,
    category: base.category,
    status: 'pending_approval',
    amount: 16,
    currency: 'USD',
    paymentMethod: 'personal_reimbursement',
    receiptUpload: {
      storageId: await storePdf('%PDF-1.4\nreimb'),
      filename: 'reimb-receipt.pdf',
      mimeType: 'application/pdf'
    }
  });
  const personalOrderId = await mentor.mutation(p.place, {
    items: [personalItem],
    reference: 'REIMB-1',
    cents: 1600,
    reimbursementId
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === personalOrderId)?.documentation).toBe(
    'linked'
  );
  expect(
    (
      await mentor.query(api.receipts.list, {
        status: 'linked',
        order: personalOrderId,
        paginationOpts: { cursor: null, numItems: 20 }
      })
    ).page
  ).toMatchObject([{ purchaseOrderId: personalOrderId, expenseId: reimbursementId }]);
});

test('checkout saves its receipts with the order, whichever way it was paid', async () => {
  const { t, mentor, student, studentId, claimed, storePdf } = await setup();
  const pdf = async (filename: string, total?: number) => ({
    storageId: await storePdf('%PDF-1.4\n' + filename),
    filename,
    mimeType: 'application/pdf' as const,
    total
  });
  const linked = async (order: typeof cardOrder) =>
    (
      await mentor.query(api.receipts.list, {
        status: 'linked',
        order,
        paginationOpts: { cursor: null, numItems: 20 }
      })
    ).page;

  const cardOrder = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'SPLIT-1',
    cents: 3598,
    personal: { payerId: studentId, date },
    receiptUploads: [await pdf('first.pdf', 15.93), await pdf('second.pdf', 20.05)]
  });
  const [expense] = await mentor.query(api.expenses.list, {});
  expect(expense).toMatchObject({ purchaseOrderId: cardOrder, receiptCount: 2 });
  const receipts = await linked(cardOrder);
  expect(receipts.map((r) => r.total).sort()).toEqual([15.93, 20.05]);
  expect(receipts.every((r) => r.expenseId === expense._id && r.orderNumber === 'SPLIT-1')).toBe(true);
  expect(JSON.stringify(await student.query(p.list, {}))).not.toContain('first.pdf');

  // No expense exists until an unpaid order is paid; its receipt follows along.
  const unpaid = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'LATER-1',
    cents: 1600,
    receiptUploads: [await pdf('confirmation.pdf')]
  });
  expect(await linked(unpaid)).toMatchObject([{ total: 16, purchaseOrderId: unpaid }]);
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === unpaid)?.documentation).toBe('linked');
  const expenseId = await mentor.mutation(p.pay, { id: unpaid, cents: 1600, date });
  expect(await linked(unpaid)).toMatchObject([{ expenseId }]);

  const paid = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'PAID-1',
    cents: 1700,
    paidOn: date,
    receiptUploads: [await pdf('paid.pdf')]
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === paid)?.documentation).toBe('reconciled');

  // A rejected receipt leaves no order behind.
  const args = { items: [await claimed(4)], reference: 'BAD-1', cents: 1600 };
  await expect(
    mentor.mutation(p.place, { ...args, receiptUploads: [{ ...(await pdf('ship.pdf')), shipping: true }] })
  ).rejects.toThrow('shipping notice');
  const many = await Promise.all([...'abcdefghijk'].map((n) => pdf(n + '.pdf')));
  await expect(mentor.mutation(p.place, { ...args, receiptUploads: many })).rejects.toThrow('up to 10');
  expect((await t.query(p.list, {})).orders.some((o) => o.reference === 'BAD-1')).toBe(false);
});

test('shipping notices alone never qualify as proof whether from Gmail or uploads', async () => {
  const { mentor, claimed, ingestReceipt, storePdf } = await setup();

  const unpaidOrderId = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'SHIP-U',
    cents: 1600
  });
  const paidOrderId = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'SHIP-P',
    cents: 1600,
    paidOn: date
  });
  const paidExpenseId = (await mentor.query(p.list, {})).orders.find((o) => o._id === paidOrderId)!.expenseId!;

  // Gmail shipping notice cannot document or settle an order, and attaching it to the expense still leaves missing.
  const gmailShippingId = await ingestReceipt('gmail-ship', {
    subject: 'Your order has shipped',
    shipping: true
  });
  await expect(
    mentor.mutation(api.receipts.review, {
      id: gmailShippingId,
      decision: { kind: 'document', orderId: unpaidOrderId }
    })
  ).rejects.toThrow('shipping notice');
  await expect(
    mentor.mutation(api.receipts.review, {
      id: gmailShippingId,
      decision: { kind: 'order', orderId: unpaidOrderId, cents: 1600, date }
    })
  ).rejects.toThrow('Shipping notices');
  await mentor.mutation(api.receipts.review, {
    id: gmailShippingId,
    decision: { kind: 'attach', expenseId: paidExpenseId }
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === paidOrderId)?.documentation).toBe(
    'missing'
  );
  expect(
    (
      await mentor.query(api.receipts.list, {
        status: 'linked',
        order: paidOrderId,
        paginationOpts: { cursor: null, numItems: 20 }
      })
    ).page
  ).toMatchObject([{ _id: gmailShippingId, shipping: true, purchaseOrderId: paidOrderId }]);

  // Uploaded shipping notice cannot document an order directly or through inbox review.
  await expect(
    mentor.mutation(api.receipts.uploadToInbox, {
      orderId: unpaidOrderId,
      upload: {
        storageId: await storePdf('%PDF-1.4\nshipped'),
        filename: 'order-shipped.pdf',
        mimeType: 'application/pdf',
        shipping: true
      }
    })
  ).rejects.toThrow('shipping notice');
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === unpaidOrderId)?.documentation).toBe(
    'missing'
  );

  const inboxShipping = await mentor.mutation(api.receipts.uploadToInbox, {
    upload: {
      storageId: await storePdf('%PDF-1.4\ninbox-shipped'),
      filename: 'carrier-update.pdf',
      mimeType: 'application/pdf',
      shipping: true
    }
  });
  expect(inboxShipping).toMatchObject({ status: 'pending', shipping: true });
  await expect(
    mentor.mutation(api.receipts.review, {
      id: inboxShipping._id,
      decision: { kind: 'document', orderId: unpaidOrderId }
    })
  ).rejects.toThrow('shipping notice');
  await expect(
    mentor.mutation(api.receipts.review, {
      id: inboxShipping._id,
      decision: { kind: 'order', orderId: unpaidOrderId, cents: 1600, date }
    })
  ).rejects.toThrow('Shipping notices');

  // Attaching an uploaded shipping notice directly to the paid order's expense still never qualifies as proof.
  await mentor.mutation(api.receipts.attachUpload, {
    expenseId: paidExpenseId,
    upload: {
      storageId: await storePdf('%PDF-1.4\nattach-shipped'),
      filename: 'out-for-delivery.pdf',
      mimeType: 'application/pdf',
      shipping: true
    }
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === paidOrderId)?.documentation).toBe(
    'missing'
  );

  // Adding a real proof flips the paid order to reconciled.
  await mentor.mutation(api.receipts.uploadToInbox, {
    orderId: paidOrderId,
    upload: {
      storageId: await storePdf('%PDF-1.4\nreal-invoice'),
      filename: 'invoice.pdf',
      mimeType: 'application/pdf',
      shipping: false
    }
  });
  expect((await mentor.query(p.list, {})).orders.find((o) => o._id === paidOrderId)?.documentation).toBe(
    'reconciled'
  );
});

test('auth, role privacy, and buyer identity protect receipt status and user IDs', async () => {
  const { t, mentor, mentorId, other, otherId, student, studentId, viewer, claimed, base, ingestReceipt, storePdf } =
    await setup();

  const mentorOrderId = await mentor.mutation(p.place, {
    items: [await claimed(4)],
    reference: 'PRIV-A',
    cents: 1600,
    paidOn: date
  });
  const otherReqId = await student.mutation(p.submit, { ...base, quantity: 2 });
  await other.mutation(p.review, { id: otherReqId, version: 1, decision: { kind: 'approve', account } });
  await other.mutation(p.claim, { id: otherReqId, version: 2, release: false });
  const otherOrderId = await other.mutation(p.place, {
    items: [{ id: otherReqId, version: 3, quantity: 2 }],
    reference: 'PRIV-B',
    cents: 800
  });

  // Public and viewer views omit documentation, references, names, and all user IDs, with boughtByMe: false.
  for (const client of [t, viewer]) {
    const data = await client.query(p.list, {});
    const serialized = JSON.stringify(data);
    for (const secret of [mentorId, otherId, studentId, 'PRIV-A', 'PRIV-B', 'buyerId']) {
      expect(serialized).not.toContain(secret);
    }
    expect(data.orders).toHaveLength(2);
    for (const order of data.orders) {
      expect(order.boughtByMe).toBe(false);
      expect(order.documentation).toBeUndefined();
      expect(order.reference).toBeUndefined();
      expect(order.buyerName).toBeUndefined();
    }
  }

  // Students see display names but never documentation, references, boughtByMe: true, or raw user IDs.
  const studentData = await student.query(p.list, {});
  const studentJson = JSON.stringify(studentData);
  for (const secret of [mentorId, otherId, studentId, 'PRIV-A', 'PRIV-B', 'buyerId']) {
    expect(studentJson).not.toContain(secret);
  }
  expect(studentData.orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ _id: mentorOrderId, boughtByMe: false, buyerName: 'Mentor' }),
      expect.objectContaining({ _id: otherOrderId, boughtByMe: false, buyerName: 'Other' })
    ])
  );
  for (const order of studentData.orders) {
    expect(order.documentation).toBeUndefined();
    expect(order.reference).toBeUndefined();
  }

  // Each admin gets boughtByMe only on their own orders, sees documentation/reference, and still receives no user IDs.
  const mentorData = await mentor.query(p.list, {});
  for (const id of [mentorId, otherId, studentId, 'buyerId']) {
    expect(JSON.stringify(mentorData)).not.toContain(id);
  }
  expect(mentorData.orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        _id: mentorOrderId,
        boughtByMe: true,
        buyerName: 'Mentor',
        documentation: 'missing',
        reference: 'PRIV-A'
      }),
      expect.objectContaining({
        _id: otherOrderId,
        boughtByMe: false,
        buyerName: 'Other',
        documentation: 'missing',
        reference: 'PRIV-B'
      })
    ])
  );

  const otherData = await other.query(p.list, {});
  expect(otherData.orders).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ _id: mentorOrderId, boughtByMe: false, documentation: 'missing' }),
      expect.objectContaining({ _id: otherOrderId, boughtByMe: true, documentation: 'missing' })
    ])
  );

  // Non-admins cannot document, upload to, attach to, or delete receipts for orders.
  const pendingReceiptId = await ingestReceipt('priv-receipt');
  const paidExpenseId = mentorData.orders.find((o) => o._id === mentorOrderId)!.expenseId!;
  const uploaded = await mentor.mutation(api.receipts.uploadToInbox, {
    orderId: mentorOrderId,
    upload: { storageId: await storePdf(), filename: 'proof.pdf', mimeType: 'application/pdf' }
  });
  for (const nonAdmin of [student, viewer]) {
    await expect(
      nonAdmin.mutation(api.receipts.review, {
        id: pendingReceiptId,
        decision: { kind: 'document', orderId: otherOrderId }
      })
    ).rejects.toThrow('Only admins can do that.');
    await expect(
      nonAdmin.mutation(api.receipts.uploadToInbox, {
        orderId: otherOrderId,
        upload: { storageId: await storePdf(), filename: 'nope.pdf', mimeType: 'application/pdf' }
      })
    ).rejects.toThrow('Only admins can do that.');
    await expect(nonAdmin.mutation(api.receipts.remove, { id: uploaded._id })).rejects.toThrow(
      'Only admins can do that.'
    );
  }
  await expect(
    student.mutation(api.receipts.attachUpload, {
      expenseId: paidExpenseId,
      upload: { storageId: await storePdf(), filename: 'student-order.pdf', mimeType: 'application/pdf' }
    })
  ).rejects.toThrow('Only mentors can attach order receipts.');

  // Demoting a buyer admin revokes boughtByMe, documentation, and reference immediately.
  await t.run((ctx) => ctx.db.patch('users', otherId, { role: 'student' }));
  const demotedStudentOrder = (await other.query(p.list, {})).orders.find((o) => o._id === otherOrderId)!;
  expect(demotedStudentOrder.boughtByMe).toBe(false);
  expect(demotedStudentOrder.documentation).toBeUndefined();
  expect(demotedStudentOrder.reference).toBeUndefined();
  await t.run((ctx) => ctx.db.patch('users', otherId, { role: 'viewer' }));
  const demotedViewerOrder = (await other.query(p.list, {})).orders.find((o) => o._id === otherOrderId)!;
  expect(demotedViewerOrder.boughtByMe).toBe(false);
  expect(demotedViewerOrder.documentation).toBeUndefined();
  expect(demotedViewerOrder.reference).toBeUndefined();
  expect(demotedViewerOrder.buyerName).toBeUndefined();
});

test('editing one pending item leaves its project and sibling request unchanged', async () => {
  const { student, base } = await setup();
  const { projectId, requestIds } = await student.mutation(p.submitBatch, {
    seasonId: base.seasonId,
    category: base.category,
    purpose: base.purpose,
    neededBy: base.neededBy,
    newProjectName: 'Battery cart',
    items: [
      { title: base.title, vendor: base.vendor, quantity: base.quantity, unitCents: base.unitCents },
      { title: 'Axle', vendor: 'Zoro', quantity: 2, unitCents: 900 }
    ]
  });
  const before = await student.query(p.list, {});
  const [id, siblingId] = requestIds;
  await student.mutation(p.submit, {
    ...base,
    edit: { id, version: 1 },
    projectId,
    quantity: 4,
    neededBy: '2027-01-08',
    purpose: 'Test fit'
  });
  const after = await student.query(p.list, {});
  expect(after.projects).toEqual(before.projects);
  expect(after.requests.find((r) => r._id === siblingId)).toEqual(before.requests.find((r) => r._id === siblingId));
  expect(after.requests.find((r) => r._id === id)).toMatchObject({
    projectId, quantity: 4, neededBy: '2027-01-08', purpose: 'Test fit', version: 2
  });
});

test('reusable projects, batch submit, batch approve, and batch claim work end-to-end', async () => {
  const { mentor, student, base, balance } = await setup();

  // Submit a multi-item batch creating a reusable project inline.
  const firstBatch = await student.mutation(p.submitBatch, {
    seasonId: base.seasonId,
    category: 'tools_shop',
    purpose: 'Measure first test parts before cutting panels',
    neededBy: base.neededBy,
    newProjectName: 'Pit / Battery Cart',
    items: [
      { title: 'Drawer slides', vendor: 'Zoro', quantity: 1, unitCents: 1624, partNumber: 'G8672716' },
      { title: 'Shock cord', vendor: 'Zoro', quantity: 1, unitCents: 999, partNumber: 'G913173393' },
      { title: 'Viking 4 A charger', vendor: 'Harbor Freight', quantity: 1, unitCents: 3800, partNumber: '63350' }
    ]
  });
  expect(firstBatch.projectId).toBeDefined();
  expect(firstBatch.requestIds).toHaveLength(3);

  // Add another item later to the same reusable project.
  const secondBatch = await student.mutation(p.submitBatch, {
    seasonId: base.seasonId,
    category: 'tools_shop',
    purpose: 'Plug test wire',
    neededBy: base.neededBy,
    projectId: firstBatch.projectId,
    items: [{ title: 'Blue SB120 kit', vendor: 'Powerwerx', quantity: 1, unitCents: 1811 }]
  });
  expect(secondBatch.projectId).toBe(firstBatch.projectId);

  const beforeApprove = await mentor.query(p.list, {});
  expect(beforeApprove.projects).toMatchObject([{ _id: firstBatch.projectId, name: 'Pit / Battery Cart', archived: false }]);
  expect(beforeApprove.requests).toHaveLength(4);
  expect(beforeApprove.requests.every((r) => r.projectId === firstBatch.projectId)).toBe(true);

  // Students cannot batch-approve; mentors can approve the whole project batch in one call.
  const refs = beforeApprove.requests.map((r) => ({ id: r._id, version: r.version }));
  await expect(student.mutation(p.approveBatch, { items: refs, account })).rejects.toThrow('Only admins');
  await mentor.mutation(p.approveBatch, { items: refs, account });
  // Stale versions are rejected.
  await expect(mentor.mutation(p.approveBatch, { items: refs, account })).rejects.toThrow('changed');

  // Reservations reflect all 4 items ($16.24 + $9.99 + $38.00 + $18.11 = $82.34).
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 82.34, projected: 917.66 });

  // Mentor can batch-claim the Zoro items in one call.
  const zoroItems = (await mentor.query(p.list, {})).requests
    .filter((r) => r.vendor === 'Zoro')
    .map((r) => ({ id: r._id, version: r.version }));
  await mentor.mutation(p.claimBatch, { items: zoroItems, release: false });
  const afterClaim = (await mentor.query(p.list, {})).requests.filter((r) => r.vendor === 'Zoro');
  expect(afterClaim.every((r) => r.claimedByMe)).toBe(true);
});

test('vendor directory canonicalizes aliases and keeps account/tax notes private to members', async () => {
  const { t, mentor, mentorId, student, viewer, base } = await setup();

  await expect(
    student.mutation(p.saveVendor, {
      name: 'West Coast Products',
      aliases: ['WCP'],
      quickOrderFormat: 'wcp_csv',
      accountStatus: 'active',
      taxExemptStatus: 'approved'
    })
  ).rejects.toThrow('Only admins');

  const vendorId = await mentor.mutation(p.saveVendor, {
    name: 'West Coast Products',
    aliases: ['WCP', 'WCProducts'],
    website: 'https://wcproducts.com',
    quickOrderUrl: 'https://wcproducts.com/pages/quick-order',
    quickOrderFormat: 'wcp_csv',
    accountStatus: 'active',
    accountEmail: 'finance@2064.team',
    accountNumber: 'CUST-2064',
    taxExemptStatus: 'approved',
    taxExemptExpires: '2027-06-30',
    taxExemptNotes: 'Upload CT CERT-119 in portal',
    notes: 'Free shipping over $250'
  });

  // Alias submitted by student is canonicalized to "West Coast Products".
  await student.mutation(p.submit, { ...base, vendor: 'wcp', quantity: 2 });
  const memberView = await student.query(p.list, {});
  expect(memberView.requests[0].vendor).toBe('West Coast Products');
  expect(memberView.vendors).toMatchObject([
    {
      _id: vendorId,
      name: 'West Coast Products',
      aliases: ['WCP', 'WCProducts'],
      accountEmail: 'finance@2064.team',
      accountNumber: 'CUST-2064',
      taxExemptStatus: 'approved',
      taxExemptNotes: 'Upload CT CERT-119 in portal',
      notes: 'Free shipping over $250'
    }
  ]);

  // Public and viewer views omit accountEmail, accountNumber, taxExemptNotes, notes, and user IDs.
  for (const client of [t, viewer]) {
    const data = await client.query(p.list, {});
    const raw = JSON.stringify(data);
    for (const secret of [mentorId, 'finance@2064.team', 'CUST-2064', 'CERT-119', 'Free shipping', 'updatedById']) {
      expect(raw).not.toContain(secret);
    }
    expect(data.vendors).toMatchObject([
      { _id: vendorId, name: 'West Coast Products', taxExemptStatus: 'approved', accountStatus: 'active' }
    ]);
  }
});
