# Personal Card Purchases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a personal card purchase in one step, make the approval account's meaning clear, and let mentors change it before money is recorded as paid.

**Architecture:** Same data model, no schema change. `purchasing.place` gains a `personal` argument that creates the reimbursement expense and then follows the existing `payment: "personal"` path. Two new mentor mutations change the account.

**Tech Stack:** Convex, convex-test, Vitest, Svelte 5, `@frc2064/ui`.

**Spec:** `docs/superpowers/specs/2027-01-01-personal-card-purchases-design.md`

## Global Constraints
- Read `node_modules/@frc2064/ui/AGENTS.md` and `DESIGN.md` before any UI edit.
- Approval label: `Which account covers this?`. Note: `Personal card purchases are paid back from this account.`
- Every new write uses `requireAdmin`. No person IDs on public queries.
- No "undecided" account. Never count a purchase twice.

## Review Focus
- A reimbursement was already filed (even already approved): the one-step path must refuse and point to linking it (Task 1).
- The chosen payer is a viewer: refused (Task 1).
- Stale screen or second mentor changes the account: refused (Task 2).
- Account change on a paid or voided order: refused (Task 2).
- Repayment after an account change debits the new account, not the old (Task 2).

### Task 1: One-step personal card order

**Files:** Modify `convex/purchasing.ts` (`place`); test `convex/purchasing.test.ts`.

**Produces:** `place` accepts `personal?: { payerId: Id<"users">; date: string }`, returns the order id as before.

- [ ] Write the failing test (uses the file's `setup()`):

```ts
test('a personal card order creates one reimbursement and settles it on repayment', async () => {
  const { mentor, student, studentId, viewer, claimed, base, balance } = await setup();
  const item = await claimed(12);
  const args = { items: [item], reference: 'R-1', cents: 5400, personal: { payerId: studentId, date } };
  await expect(student.mutation(p.place, args)).rejects.toThrow();
  await expect(mentor.mutation(p.place, { ...args, paidOn: date })).rejects.toThrow();
  const viewerId = (await viewer.query(api.users.me, {}))!._id;
  await expect(
    mentor.mutation(p.place, { ...args, personal: { payerId: viewerId, date } })
  ).rejects.toThrow();
  const id = await mentor.mutation(p.place, args);
  expect(await balance()).toMatchObject({ balance: 1000, pendingOut: 54 });
  expect(await mentor.query(api.expenses.list, {})).toMatchObject([
    { requesterName: expect.stringContaining('Sam'), paymentMethod: 'personal_reimbursement', purchaseOrderId: id }
  ]);
  await mentor.mutation(p.pay, { id, date, cents: 5400 });
  expect(await balance()).toMatchObject({ balance: 946, pendingOut: 0 });
});

test('a personal card order refuses to duplicate a filed reimbursement', async () => {
  const { mentor, student, studentId, claimed, base } = await setup();
  const item = await claimed(12);
  await student.mutation(api.expenses.add, {
    vendor: base.vendor, seasonId: base.seasonId, title: base.title, category: base.category,
    status: 'pending_approval', amount: 54, currency: 'USD', paymentMethod: 'personal_reimbursement'
  });
  await expect(
    mentor.mutation(p.place, { items: [item], reference: 'R-2', cents: 5400, personal: { payerId: studentId, date } })
  ).rejects.toThrow(/already/);
});
```

- [ ] Run `npx vitest run convex/purchasing.test.ts`; expect the new tests to FAIL on the unknown `personal` argument.
- [ ] Implement in `place`:
  - At most one of `personal`, `paidOn`, `reimbursementId`; `personal` also excludes `existingId`.
  - Payer must exist with role `admin` or `student`. Validate `date` with `day()`.
  - Refuse with `A matching reimbursement already exists. Link it instead.` when an unlinked `personal_reimbursement` expense in `pending_approval` or `approved` matches canonical vendor, season, category and amount.
  - Refuse when a `purchased` or `reimbursed` expense already has this order number and vendor (same rule as `settleOrder`).
  - Order gets `payment: "personal"`. Insert the expense with `purchaseOrderId`, `requesterId` and `purchaserId` = payer, `amount` and `finalPaidAmount` = `cents / 100`, `status: "pending_approval"`, no `accountId`, `paymentMethod: "personal_reimbursement"`, `orderNumber`, `date`, `linkedGrantId`, `currency: "USD"`, approver fields, and the same title rule as `settleOrder`. Patch its id onto the order.
- [ ] Run the file; expect PASS. Run `npm run check:convex`.
- [ ] Commit `feat: record personal card orders in one step`.

### Task 2: Change the covering account

**Files:** Modify `convex/purchasing.ts`; test `convex/purchasing.test.ts`.

**Produces:**
- `setRequestAccount({ id: Id<"purchaseRequests">, version: number, account: AccountKey })`: `approved` requests with units still to order; affects only those units.
- `setOrderAccount({ id: Id<"purchaseOrders">, previous: AccountKey, account: AccountKey })`: orders with payment `unpaid` or `personal`. Also moves each line's request (and bumps its version) when all its units are on this order.

- [ ] Write the failing test:

```ts
test('mentors can move a commitment until money is recorded as paid', async () => {
  const { t, mentor, mentorId, student, claimed, balance } = await setup();
  await t.run((ctx) => ctx.db.insert('accounts', {
    key: 'cash_box', openingBalance: 500, asOfDate: '2026-09-01', updatedById: mentorId, updatedAt: 1
  }));
  const item = await claimed(8);
  const move = { id: item.id, version: item.version, account: 'cash_box' as const };
  await expect(student.mutation(p.setRequestAccount, move)).rejects.toThrow();
  await mentor.mutation(p.setRequestAccount, move);
  await expect(mentor.mutation(p.setRequestAccount, move)).rejects.toThrow();
  expect((await balance()).pendingOut).toBe(0);
  const id = await mentor.mutation(p.place, { items: [{ ...item, version: 4 }], reference: 'M-1', cents: 3200 });
  const back = { id, previous: 'cash_box' as const, account };
  await expect(student.mutation(p.setOrderAccount, back)).rejects.toThrow();
  await mentor.mutation(p.setOrderAccount, back);
  await expect(mentor.mutation(p.setOrderAccount, back)).rejects.toThrow();
  expect((await mentor.query(p.list, {})).requests[0].account).toBe(account);
  expect((await balance()).pendingOut).toBe(32);
  await mentor.mutation(p.pay, { id, cents: 3200, date });
  expect((await balance()).balance).toBe(968);
  await expect(
    mentor.mutation(p.setOrderAccount, { id, previous: account, account: 'cash_box' })
  ).rejects.toThrow();
});
```

A voided order is covered by the same payment-state check.

- [ ] Run; expect FAIL (functions missing).
- [ ] Implement both with `requireAdmin`, the existing "Verify the paying account in Admin first." check, and an `audit` entry with field `account`.
- [ ] Run the file and `npm run check:convex`; expect PASS.
- [ ] Commit `feat: let mentors change the covering account`.

### Task 3: Screens

**Files:** Modify `src/lib/components/purchasing/ReviewModal.svelte`, `CheckoutModal.svelte`, `Purchasing.svelte`; create `purchasing/AccountModal.svelte`.

**Consumes:** the Task 1 and 2 signatures.

- [ ] `ReviewModal`: replace the `Reserve funds from` label and add the note from Global Constraints.
- [ ] `CheckoutModal`: add payment method `{ value: 'card', label: 'Paid with a personal card' }` with a `Who paid` select (`cacao.users` without viewers, default the signed-in mentor) and a `Purchase date` input. Send `personal`; send neither `paidOn` nor an existing expense. If a reimbursement matches, show a warning and let them link it instead. Relabel the order number `Order or receipt number`.
- [ ] `AccountModal`: props `{ request?: PurchaseRequest; order?: PurchaseOrder; onclose: () => void }`; account select defaulting to the current one; saves through `save()` from `./actions`.
- [ ] `Purchasing.svelte`: mentor-only `Change account` on each to-buy row and on each unpaid or repayment-due order.
- [ ] Run `npm run check`, `npm run check:convex`, `npm test`, `npm run build`; all pass.
- [ ] Commit `feat: personal card checkout and account changes`.
