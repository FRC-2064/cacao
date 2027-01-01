# Personal card purchases in Purchasing (approved 2027-01-01)

## Intent
Mentors and others sometimes buy on their own card. At approval it is unclear which account to pick, and recording an already-bought order takes a separately filed reimbursement. Approvals are stuck on this.

## Goals
- Make clear that the approval account is the account that ultimately pays, including by repaying a person.
- Record a personal card purchase in one step from Purchasing.
- Let mentors correct the account while no money has been recorded as paid.

## Non-goals and anti-goals
- No "expected refund" section and no "undecided" account: projected balances must include every approved commitment.
- No change to the accounting: an unrepaid personal purchase stays reserved and becomes one expense, settled on repayment.
- Never count the same purchase twice.

## Approaches
1. Wording only: no code risk, but the two-screen reimbursement entry remains.
2. **Picked:** wording, one-step personal card recording, changeable account. Same data model, less work per purchase.
3. A separate reimbursement or expected-refund section: duplicates what reservations already do.

## Design
- **Wording:** "Reserve funds from" becomes "Which account covers this?", with a note that personal card purchases are repaid from it.
- **Checkout:** a "Paid with a personal card" payment choice asks who paid (an approved team member, default the signed-in mentor) and creates the linked reimbursement in the same mutation as the order. Amount is the order total; vendor, season, category and grant come from the order. Linking an existing reimbursement stays available, and a matching one should be flagged so a second is not created.
- **Change account:** mentors only, for approved requests not yet ordered and for orders that are unpaid or awaiting repayment. Audited. Requests and order stay consistent. Paid orders are not changeable.
- **Change who paid** (added after review): one mentor proposes a new payer on an order awaiting repayment and a different mentor approves or declines it. The proposer can withdraw. Repayment is blocked while a change is waiting. Audited.
- Server-side admin guards on all of it; no person IDs on public queries; student-facing privacy unchanged.

## Left to the builder
Control placement, purchase date and receipt fields on the personal card path, how the vendor order number requirement reads for store purchases, and whether changing an order's account applies to its request lines together (it must stay consistent either way).
