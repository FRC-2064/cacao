# Purchasing in Cacao

Draft for Team 2064. Cacao owns the path from a request for team funds to a reconciled expense. A student should be able to see whether someone is buying a part and how many have arrived. A mentor should be able to place one vendor order for several students and account for each charge once.

## Agreed scope

**Money → Purchasing** covers manual requests, grouping by vendor, combining requests into orders and checking in partial deliveries. Mentors approve spending and record orders. Students can request items and check them in.

On the dashboard, **Team** remains the default financial view. Approved team members can switch to **My tasks** for assigned grant requirements, sponsor follow-ups with an assignee and date set in the sponsor editor, and their own purchase requests and deliveries. Mentors also see their buyer claims, outstanding payments and missing receipts on orders they recorded.

Approval reserves the estimate against projected available funds. Payment replaces the reservation with the actual cost. Plan for one charge per vendor checkout, with occasional personal purchases reimbursed by the team.

CAD, manual tasks and inventory stay outside Cacao entirely. Receiving ends when someone confirms the requested quantity arrived. The first release has no BOM import, product lookup, vendor checkout automation or external app dependency.

## Proposed integration

Keep Expenses as the financial history and the place for reimbursements, donations and purchases already made. Let the existing New request entry point route a team purchase into the same purchasing workflow. Keep Wishlist for potential future purchases and grant applications. A later shortcut could prefill a request without committing funds.

## One order from start to finish

Intake requests eight bearings at $4 each. Drivetrain requests four of the same bearing. Both need them next Friday.

1. Each student submits a quantity, part or link, vendor, estimated unit price, purpose and needed-by date. Allow a subsystem and part number. Warn about matching open requests by vendor and part number or product link. The second student can confirm that the four are additional.
2. A mentor reviews both requests, chooses the funding account and confirms the $48 estimate. The account's projected availability falls by $48. No bank charge exists yet.
3. A buyer claims the requests in the vendor queue. Show one line for twelve bearings with the original eight and four still attributable to their requesters. Other buyers can see who is handling the order. A claim can be released.
4. The buyer orders on the vendor site and records the order number, expected arrival and $54 total including shipping. Mentors can record ordered items without proof of purchase. Confirm the $6 increase explicitly and record who accepted it. For a card charged immediately, replace the $48 reservation with one $54 expense. From **Orders**, use **Add receipt** to upload a PDF or photo or explicitly review and attach a suggested confirmation from the private Gmail receipt inbox, and match the bank charge through Cacao's existing flow.
5. Ten arrive. The receiver allocates eight to Intake and two to Drivetrain. Intake is complete. Drivetrain still expects two. Those two stay out of the buy queue unless the vendor cancels them. When they arrive, close the order. Neither delivery changes spending.

**Pilot success** means a student can find the two outstanding bearings, a second mentor can see they are already ordered, and the finance lead can trace a single $54 expense back to both requests.

## Who does what

| Action | Proposed access |
| --- | --- |
| See public finance totals and safe order summaries | Everyone, read-only for viewers |
| Request an item, edit or withdraw one's own pending request | Students and mentors |
| Approve, decline, assign funding, claim and record an order | Mentors |
| Confirm received quantities | Students and mentors |
| Open receipts or carrier tracking, correct financial details and reverse mistakes | Mentors |

Enforce each action in Convex, including edits through Expenses and the receipt inbox. Existing expense mutations such as `approve` and `recordPurchase` currently use `requireWriter`. Protect linked purchases across all write paths. Preserve unrelated expense permissions. Keep person IDs, adult contacts and private notes out of public results. Use role-appropriate display names and generic notification text. Notify each affected requester once per change, even when several lines belong to them.

## Financial rules

- Pending and declined requests have no financial effect. Approval reserves the estimate against a real account. Show outstanding commitments separately from actual spending. A cancellation releases only the unspent portion.
- Placing an unpaid order keeps the approved reservation in place. A vendor order number is required, while a receipt stays optional until reconciliation. Show a changed quote separately until paid. Receiving and payment are independent and can happen in either order. An order reaches **Reconciled** only when paid and documented with a receipt, staying open as **Missing receipt** until linked. Shipping confirmation alone does not qualify, and linking a receipt alone does not pay an order or alter reservations. If only part of a request is bought, release only that portion of its estimate.
- For the first release, group compatible requests by vendor, currency, season, account, category and optional grant. Flag conflicts before checkout. Support one charge per checkout. For unusual split charges, use manual expense reconciliation and flag the order for mentor review. Prevent automatic posting while the order is under review.
- At payment, create or link one expense in a single operation that releases the corresponding commitment. Preserve original estimates and the final amount including tax, shipping and discounts. Reuse an existing matching expense when a receipt was reviewed first. Bank matching stays in the ledger. An import or a retry must never post a second charge.
- For a personal purchase, link the reimbursement request and private receipt to the order. Once a mentor verifies the receipt, replace the estimate with the actual amount owed. Keep that amount reserved until the team pays the person. Settle the same expense on reimbursement using the repayment date and account. Exclude the personal card purchase from team bank matching. Leave unrelated reimbursements in Expenses.
- Leave existing expense history alone. Today [balances](../src/lib/finance/balances.ts) treats approved expenses as pending outflows, while the [ledger](../src/lib/finance/ledger.ts) includes them in spending and matching. Feed new purchasing commitments into projected availability only. Never create one approved expense per part and another expense for the checkout. Keep live HCB balances authoritative.
- Handle a vendor cancellation after payment separately from any refund. Reopen only the quantity still needed after mentor review. Preserve what was paid and reconcile the refund through finance.

## Implementation sequence

### 1. Establish the accounting and access rules

- Add purchase requests for individual needs, vendor orders for checkouts, and order lines linking each ordered quantity to its request. Keep the buyer, approval, price and receiving history auditable. Store new money amounts in integer cents and convert at the existing expense boundary.
- Track review, payment and receipt independently. Calculate quantities still to buy from approved demand less active allocations, and quantities still to receive from ordered units less cancellations and receipts. Derive partial and complete states from those quantities.
- Define role-specific Convex queries and mutations, with indexes for season, open requests, vendor and order lines. Update the [schema](../convex/schema.ts), [validators](../convex/validators.ts), [wire types](../src/lib/types.ts) and [contract tests](../src/lib/types.contract.test.ts) together.
- Test the accounting example and role matrix before rolling out any new entry point.

### 2. Add requests and approval under Money

- Provide views for requests awaiting review, approved items to buy by vendor, and placed orders with outstanding quantities. Show due dates, estimates, buyer and next action. Let students find their own requests.
- Offer one manual request flow from Purchasing and Expenses. Keep reimbursements on their existing path. Return material changes to an approved request for review. Record a reason for rejection or cancellation.
- Reuse the existing notification preferences, audit log and season selection. Keep a direct path from a notification to the affected list.

### 3. Combine orders and reconcile payment

- Let a mentor claim compatible lines, adjust quantities and record the vendor checkout. Recheck availability in the same Convex mutation that allocates quantities. Reject stale submissions and make repeat confirmations safe.
- Connect the order to [expenses](../convex/expenses.ts), the [receipt inbox](../convex/receipts.ts) and the finance store. Offer a link in both directions. Use the same payment operation whether the mentor starts from the order or the receipt.
- Test two mentors claiming the same line, a changed checkout price, an order paid later, a receipt arriving first and a matching HCB transaction. Repeat the $48 example with a personal purchase. Verify a $54 obligation before repayment, one $54 expense after repayment and no remaining reservation. Check that season, account and grant reporting agree.

### 4. Receive items and pilot the workflow

- Allow students and mentors to check in quantities by request, including several deliveries against one line. Record who checked in what and when. Reject negative or excess quantities. Allow an audited correction without changing the expense.
- Keep old open requests in Expenses until they finish there, with a pointer from Purchasing. Route new team purchases through Purchasing after a pilot. Do not bulk-convert old expenses or require anyone to re-enter an existing request.
- Pilot one combined order, one partial shipment and one cancelled request. Compare projected funds, ledger totals and receipts before and after. Verify that viewers cannot write, students cannot approve or record orders, and receiving cannot expose receipt or tracking details.
- Run `npm run check`, `npm run check:convex`, `npm test` and `npm run build` before release. Keep the old expense history readable if the new request entry point needs to be disabled.
