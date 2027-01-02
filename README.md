# Cacao

We use [Cacao](https://finance.2064.team) to keep track of Team 2064's money, grants and sponsors.

Say we need to order bearings for the robot. There's the amount we think they're going to cost when we ask for them, and then there's what we actually paid once we included shipping. A week later we might have a purchase request, a charge on the team card and two emails from the vendor. We still only bought the bearings once. Cacao lets us keep all of that information together.

## Dashboard

**Team** remains the default financial view. Approved team members can switch to **My tasks** to see their assigned grant requirements, sponsor follow-ups set with an assignee and date in the sponsor editor, and their own purchase requests and deliveries. Mentors also see their buyer claims, outstanding payments and missing receipts on orders they recorded. Cacao does not include manual tasks or inventory.

## Requesting parts

Anyone can choose **Browse without signing in** to look at the team's finances. To make changes, sign in with Google, open your profile and select **Request edit access**. A mentor has to approve the request. If you're signed in and **New request** is grayed out, check whether your profile still says **Viewer**.

Go to **Money → Purchasing → New request**. Pick or create a reusable **Project** (or leave standalone), add one or more parts across any vendors (or paste a CSV/Markdown table), and fill in the purpose and needed-by date. Add part numbers/SKUs so Quick-Buy CSV exports combine quantities automatically and other students can spot duplicates. Use the **Filters** popover to narrow by season, project, **My requests**, or **Include closed**. Earlier requests stay in **Expenses**.

Mentors review requests individually or approve a whole project batch at once and choose the funding account and optional grant. Approval reserves the estimate against projected funds. In **To buy**, Cacao groups compatible items by vendor, season, account, category and grant; check off the projects you want in this vendor order, export a **Quick-Buy CSV** (e.g. `SKU,QTY` for WestCoast Products) or copy a McMaster-Carr paste list, claim the checked items, and record the vendor order number and total including shipping and tax. Use the **Vendors** tab to track team account emails, aliases, Quick-Buy formats, and tax-exempt status (with EIN/certificate details in **Team**). Mentors can record ordered items without proof of purchase. For a checkout with one charge, link an existing expense if one already covers it. Otherwise record payment now or later in **Orders** or the receipt inbox. Payment replaces the reservation with the actual cost.

Payment and check-in are independent. An order reaches **Reconciled** only when it is both paid and documented with a receipt. Mentors can attach up to ten receipts while recording the order, and Cacao fills in the total, date and order number it can read from them. Until a receipt is linked, the order stays open with **Missing receipt**. From **Orders**, mentors can use **Add receipt** to upload a PDF, photo or saved email (`.eml`) or explicitly review and attach a suggested confirmation from the private Gmail receipt inbox. A shipping confirmation alone does not qualify as receipt documentation, and linking a receipt alone does not record payment or alter reservations.

Anyone with edit access can use **Orders → Check in** to enter the number that arrived in this delivery. Leave backordered units outstanding. Mentors can correct counts and return vendor-cancelled items to the buying queue. Reconcile refunds separately.

If you bought something with personal funds, choose **Money → Expenses → Reimbursement**, upload a PDF receipt or photo and confirm the details. A mentor can link that reimbursement when recording the order and mark it repaid in **Orders**. Only mentors can open the private upload in Cacao.

### Team receipts

A mentor can open a linked upload, choose **Review a copy for the team**, verify each page, then confirm sharing. Keep the merchant, date, items, taxes, total and payment evidence visible. Remove names, personal contact details, card digits and transaction codes. If a date or merchant is missing, get a clearer receipt before relying on it for reimbursement.

Approved students and mentors can open the separate copy from **Money → Team receipts**. Sharing permanently replaces the private file with the reviewed version. **Stop sharing** keeps that same version for mentors only. It cannot recall downloads. Sharing applies to linked uploads only and is off by default.

### Before uploading a receipt

Review every page. Cacao uses a locally hosted English OCR model for photos and PDFs. It covers likely personal details, but it can miss names, addresses, handwriting, barcodes and payment details. Zoom in and use **Hide an area** to cover anything missed. Verify that the vendor, items and total remain readable. Check autofilled fields, especially public expense information, before saving.

The browser uploads a new JPEG or image-only PDF with the covered pixels replaced. The original filename, photo metadata, PDF text layer and raw OCR text are omitted. Saved emails become plain-text pages without headers or attachments. Choose any needed attachment separately. Inputs are limited to 15 MB and 12 pages, with a 5 MB limit on the reviewed copy.

This review applies to new browser uploads. Existing files, automatic Gmail imports and external links are outside this process. The server checks mentor access on each download. Client-side review cannot guarantee that every sensitive detail was covered.

## Using Cacao on your phone

- On Android, open Cacao in Chrome and tap your profile picture. Choose **Install Cacao** if it's available, or install it from the browser menu.
- On an iPhone, open Cacao in Safari and choose **Share → Add to Home Screen**. Open it from that icon to use notifications.

Replace any old bookmark with the installed app. It'll open the dashboard and use your browser session. The service worker saves the offline page, styles and Panther icon. You still need a connection to load team data or make changes. Once you're connected again, tap **Try again**.

### Notifications

Students and mentors can turn on **Profile → This device → Push notifications**. Turn it off or sign out to stop alerts. If you sign out or your session expires, opt in again when you come back.

- Mentors hear about new purchase requests. Whoever submitted a request gets updates when it's approved, declined, purchased or reimbursed. You won't get an alert for something you did yourself.
- At 14:00 UTC each day, Cacao checks for unsubmitted grants with a fixed deadline in seven days or one day. Mentors and the people assigned to those grants get one reminder per device for each due date.

Tapping an alert opens Money or Grants. Names, amounts, purchase details and record IDs stay out of the notification.

## Reviewing receipts as a mentor

Open **Money → Expenses → Receipt inbox**. Mentors can upload PDF or image receipts directly into the inbox, or review emails imported from the team mailbox. For the bearings, look for an existing expense or a charge that only shows up in Hack Club Bank (HCB). Linking the receipt keeps that entry in the ledger. You can attach the shipping confirmation to the same record.

If the request was approved and the order went through, confirm the amount paid, purchase date and account before marking it purchased. Check the vendor, USD total and order number against the original. Cacao suggests values from the email and text in PDFs. It uses the email date if it can't find an order date. For scanned receipts or unclear totals, enter the details yourself.

If there's no matching record, you can create a new expense or dismiss the email. Keep personal details out of public expense fields. Mentors can reopen linked receipts from the expense or bank row. The audit log records who reviewed each receipt.

## Running Cacao locally

Use Node.js 22 to match [the release workflow](.github/workflows/release.yml). From the root of the repo, start the Convex backend on a development deployment.

```sh
npm ci
npm run dev:convex
```

Leave that running. Check `.env.local` against [.env.example](.env.example). The CLI uses `CONVEX_DEPLOYMENT` and the browser uses `PUBLIC_CONVEX_URL`. Both should point to the same test deployment. In a second terminal run `npm run dev` and open <http://localhost:5173>.

For Google sign-in, the development deployment needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_URL`. Set `APP_URL` to the origin you opened in your browser. The [callback](convex/http.ts) is at `https://<deployment>.convex.site/auth/google/callback`. The browser connects to `.convex.cloud` for data, which is easy to mix up with the callback address.

Run both type checks. The first one covers SvelteKit and the second covers the Convex functions.

```sh
npm run check
npm run check:convex
npm test
npm run build
```

To test Web Push, use HTTPS or localhost and opt in as a student and a mentor on separate devices on a test deployment. Submit a request as the student, close the student's app and approve it as the mentor. Check that each device got the right alert. Convex generates a VAPID key pair for each deployment on the first opt-in. Keep the private `pushKeys` table and browser sessions out of shared exports.

## Connecting the receipt inbox

This is a one-time setup for whoever manages the team mailbox. The [connection script](scripts/connect-receipts.mjs) uses a separate OAuth client from the one people use to sign in to Cacao.

1. In the team's Google Cloud organization, enable the Gmail API. Set the OAuth audience to **Internal** and create a dedicated [Desktop app client](https://developers.google.com/identity/protocols/oauth2/native-app) with read-only Gmail access. Download the JSON outside this repo. If Workspace restricts Gmail access, have the administrator allow the client.
2. In the mailbox for `frc@2064.team`, create the label **Cacao Receipts**. Set up filters for vendor emails with receipt, order confirmation or shipping subjects. You can label older messages by hand. Label each message you want to import, including any shipping updates.
3. Once the receipt code is deployed, run the command below from a checkout on the mailbox owner's computer with the Convex CLI signed in. Use `dev` for a test deployment. If the team address is an alias or group, set up the filters in the receiving mailbox and pass its primary address as the third argument. Open the consent URL and sign in to that mailbox.

   ```sh
   node scripts/connect-receipts.mjs /path/to/desktop-client.json prod
   ```

4. Label a test receipt. After the next ten-minute sync, check the last sync time in the inbox and open the receipt.

The script stores the grant in the selected deployment's private `RECEIPT_GMAIL_CREDENTIALS` variable. Cacao imports the existing label once, including read messages, then follows [Gmail changes](https://developers.google.com/workspace/gmail/api/guides/sync). If the history cursor expires it'll scan the label again. The mailbox and Gmail message ID keep the same email from being imported twice.

Cacao parses the message and supported PDF attachments in memory for form suggestions. It keeps structured fields and a mentor-only Gmail link. The message, attachments and extracted text stay out of Cacao storage.

To stop production imports, run `npx convex env remove RECEIPT_GMAIL_CREDENTIALS --deployment prod` and revoke the app in the mailbox's Google account. The original messages stay in Gmail. Repeat the consent step to reconnect.

## Releasing a version

The [release workflow](.github/workflows/release.yml) runs unit tests, both type checks, and a production build on `trunk`, version tags, and manual workflow dispatches. Vercel's GitHub integration automatically deploys pushes on `trunk` to [finance.2064.team](https://finance.2064.team).

From `trunk`, choose `patch`, `minor` or `major` for the release. For example, to publish a minor version, run

```sh
npm version minor
git push origin trunk --follow-tags
```

Set `CONVEX_DEPLOY_KEY` and the public `PUBLIC_CONVEX_URL` on Vercel. With the deploy key set, `npm run build:vercel` deploys Convex and builds the SvelteKit app against that deployment. Without the key it only builds the frontend.
