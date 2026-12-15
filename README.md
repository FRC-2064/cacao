# Cacao

Finance and operations app for FRC Team 2064, deployed at [finance.2064.team](https://finance.2064.team).

## Deployment & Releasing

Production releases are automated via GitHub Actions on version tags:

```bash
npm version minor # or patch / major
git push origin trunk --follow-tags
```

The [Release workflow](.github/workflows/release.yml) runs tests and typechecks before triggering the deployment on Vercel.

### Build & Environments

- **Build Command**: `npm run build:vercel` (deploys Convex backend then builds SvelteKit frontend)
- **Vercel Environment Variables**:
  - `CONVEX_DEPLOY_KEY`
  - `PUBLIC_CONVEX_URL` (plain config variable)
- **GitHub Secrets** (for release action):
  - `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`

## Install Cacao on a phone

Open [Cacao](https://finance.2064.team) in Chrome on Android. Tap the profile avatar and choose **Install Cacao** when offered, or use the browser menu and choose **Install**. Replace any old bookmark with the newly installed icon. On iPhone, use **Share → Add to Home Screen** in Safari.

The app opens the dashboard and restores the browser session. A service worker saves the offline page, styles and Panther icon. If a page won’t load, reconnect and tap **Try again**. Live team data and edits require a connection.

### Push notifications

Signed-in students and mentors can turn on **Profile → This device → Push notifications**. On iPhone, open the installed home screen app first. Turn the switch off or sign out to stop alerts. Signing in again after logout or session expiry requires opting in again.

- Mentors get new purchase requests. Requesters get approvals, declines, recorded purchases and reimbursements. People don’t receive alerts for their own actions.
- Mentors and assignees get reminders seven days and one day before fixed deadlines for unsubmitted grants. The daily check runs at 14:00 UTC. Multiple grants due on the same day produce one alert per device.
- Notifications open Money or Grants. They omit names, amounts, purchase details and record IDs.

Convex generates a VAPID signing key pair on the first opt-in. Keep the private `pushKeys` table and browser sessions out of shared exports. Each deployment has its own key pair. Web Push delivery uses the browser’s push service and requires HTTPS or localhost. To verify delivery on a test deployment, opt in as a mentor and a student on separate devices. Submit a pending request as the student, then approve it as the mentor with the student’s app closed.

## Team receipt inbox

Mentors open **Money → Expenses → Receipt inbox** to review email receipts. Linking an email to a recorded expense or a bank-only HCB charge preserves the existing ledger entry. An approved purchase can be marked purchased after confirming the paid amount, purchase date, and account. A mentor can also file a new expense or dismiss the email. Shipping updates can be attached to existing records. Linked receipts remain accessible from the expense or bank row. The mentor who reviews a receipt is recorded in the audit trail.

### Connect the team mailbox

1. In the team's Google Cloud organization, enable the Gmail API, set the OAuth audience to **Internal**, and create a dedicated **Desktop app** OAuth client with the Gmail read-only scope. Download its JSON outside the repository. If Workspace restricts Gmail access, have the Workspace administrator allow this client. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/native-app)
2. In the Gmail mailbox for `frc@2064.team`, create the label **Cacao Receipts**. Add incoming-mail filters for the team's ordering vendors, for example a vendor sender combined with receipt, order confirmation, or shipping subjects. Apply the label manually to any missed or historical receipt. Label individual receipt messages, including subsequent shipping messages you want in Cacao.
3. Deploy the Cacao changes through the normal release process. From a checkout on the mailbox owner's computer with Node and the Convex CLI signed in, run the command below, open its consent URL, and sign in to that mailbox. Use `dev` to test on a development deployment. If the address is an alias or group, supply the receiving Workspace user's primary mailbox as the third argument and configure the filters there.

   ```bash
   node scripts/connect-receipts.mjs /path/to/desktop-client.json prod
   ```

4. Apply the label to a test receipt. Check the last sync and open the imported receipt after ten minutes. Confirm the vendor, USD total and order number before recording spending. Check the actual purchase date, which defaults to the email date when the order date cannot be read. Keep personal details out of public expense fields.

The grant is saved in the selected Convex deployment's private `RECEIPT_GMAIL_CREDENTIALS` environment variable. Cacao reads labeled messages whether they have been opened or not. It backfills the label once, then follows Gmail changes. An expired history cursor triggers a fresh label scan. Imports are deduplicated by mailbox and Gmail message ID. [Gmail synchronization](https://developers.google.com/workspace/gmail/api/guides/sync)

Original messages up to 12 MiB, including their attachments, are archived privately. Mentors can download the original email or individual receipt PDFs and images. Larger messages retain a link to Gmail. Email text and text-based PDFs provide suggestions. Scanned images and ambiguous totals require manual entry. The receipt files and message contents are available only through mentor-authorized reads.

To stop imports, remove the deployment variable with `npx convex env remove RECEIPT_GMAIL_CREDENTIALS --deployment prod` and revoke the app in the mailbox's Google account. Existing archived receipts remain available to mentors. To reconnect, repeat the consent step.
