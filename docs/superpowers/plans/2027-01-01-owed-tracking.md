# Owed Tracking Implementation Plan

**Goal:** Show who is owed money, fix orders recorded against the wrong payer, and make check-in one tap.

**Architecture:** Pure helpers in `src/lib/finance/owed.ts` classify existing expenses; every screen uses them. `proposePayer`/`reviewPayer` extend to team-paid orders, reusing `payerChange`.

**Spec:** `docs/superpowers/specs/2027-01-01-owed-tracking-design.md`

**Execution:** inline, test first. Constraints: `@frc2064/ui` rules, no person IDs on the wire, server-side admin guards.

## Review Focus
- A reimbursed order must not become owed a second time.
- The payment cannot be corrected while a payer change waits for review.
- The requester of a team-paid order can also be named as its payer.
- An optimistic `account: 'none'` still counts as no account.
- Signed-out visitors see amounts without names.

## Tasks
- [x] 1. `convex/purchasing.ts`: payer change on paid orders; on approval the order becomes `personal`, the expense `pending_approval`/`personal_reimbursement` with no account. Tests in `convex/purchasing.test.ts`.
- [x] 2. `src/lib/finance/owed.ts`: `isOwed(e)`, `needsApproval(e)`, `paidBackOn(e)`, `owedByPerson(expenses)`. Tests alongside.
- [x] 3. `OwedList.svelte` and the Money tab; "Owed"/"Paid back" wording and filter in Expenses, Purchasing, receipts and tasks.
- [x] 4. `CheckoutModal`/`PayerModal`: required payment choice, "Someone paid personally".
- [x] 5. `Purchasing.svelte`: "Got it", "Undo", and `CancelItemModal` replacing `ReceiveModal`.
- [x] 6. Full checks and a visual pass in both themes at 320, 390 and 1280px.
