# Cacao

We use [Cacao](https://finance.2064.team) to keep track of Team 2064's money, grants and sponsors.

Say we need to order bearings for the robot. There's the amount we think they're going to cost when we ask for them, and then there's what we actually paid once we included shipping. A week later we might have a purchase request, a charge on the team card and two emails from the vendor. We still only bought the bearings once. Cacao lets us keep all of that information together.

## Requesting parts

Anyone can choose **Browse without signing in** to look at the team's finances. To make changes, sign in with Google, open your profile and select **Request edit access**. A mentor has to approve the request. If you're signed in and **New request** is grayed out, check whether your profile still says **Viewer**.

Go to **Money → Expenses → New request**. If the team is ordering the bearings, put in the vendor, what they're for and an estimate. If you already bought them with your own money, choose **Reimbursement Request**, upload your PDF receipt or photo directly in Cacao (PDFs auto-fill vendor, amount, date and order number) and confirm the details. Receipts are compressed in the browser before upload (photos resized to WebP/JPEG, large scanned PDFs compacted, and PDFs losslessly gzipped) and stored privately in Convex storage — only mentors can open or download them.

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

Cacao archives the original message and attachments privately up to 12 MiB per message. Mentors can download the email or individual PDFs and images. Larger messages keep a link to Gmail. Only mentors can read the message contents and files in Cacao.

To stop production imports, run `npx convex env remove RECEIPT_GMAIL_CREDENTIALS --deployment prod` and revoke the app in the mailbox's Google account. Mentors can still read archived receipts. Repeat the consent step to reconnect.

## Releasing a version

The [release workflow](.github/workflows/release.yml) runs tests and both type checks. You can run it manually on a branch to check your changes. Pushing a version tag triggers a production deployment to [finance.2064.team](https://finance.2064.team).

From `trunk`, choose `patch`, `minor` or `major` for the release. For example, to publish a minor version, run

```sh
npm version minor
git push origin trunk --follow-tags
```

GitHub needs `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` as secrets. Set `CONVEX_DEPLOY_KEY` and the public `PUBLIC_CONVEX_URL` on Vercel. With the deploy key set, `npm run build:vercel` deploys Convex and builds the SvelteKit app against that deployment. Without the key it only builds the frontend.
