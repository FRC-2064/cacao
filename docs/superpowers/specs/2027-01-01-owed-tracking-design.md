# Owed tracking and simple check-in (approved 2027-01-01)

## Intent
Two orders bought by the same person read "Reimbursement due" and "In shop", because one was recorded as paid from a team account. People need to see who is owed money and when they were paid back.

## Goals
- An Owed tab in Money: totals by person, items to pay back, claims that need approval (not in the total), and a dated paid-back history.
- One wording everywhere: "Owed", then "Paid back". Delivery is shown separately.
- A paid order recorded against a team account by mistake can be moved to Owed from "Correct payment". A second mentor approves it.
- Recording an order requires choosing how it was paid. No default.
- Check-in is one "Got it" per item, with a mentor-only undo.

## Non-goals
- No partial-delivery entry: leave an item unconfirmed until everything arrives. Vendor cancellations stay, for mentors.
- No accounting change: an owed order stays reserved until it is repaid. No person IDs on the wire and no names for signed-out visitors.

## Approaches
1. An Expenses filter only: cannot total by person or keep history.
2. **Picked:** a tab derived from existing expense records, plus an "Owed" filter in Expenses. No new table.
3. A separate debts table: duplicates expenses and can drift from them.

## What counts as owed
A `personal_reimbursement` expense that is: on a vendor order awaiting repayment; or approved; or purchased with no team account recorded. A claim awaiting approval is listed but not totalled.

## Added 2027-01-01
"New request" leaves the Expenses page: requests belong to Purchasing, where they were already being filed. Reimbursement becomes the main action on Expenses. Requests filed the old way keep their row actions until they are closed.
