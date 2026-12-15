// Run on the mailbox owner's computer. Google redirects only to the local loopback listener.
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const [credentialsPath, deployment, mailbox = "frc@2064.team"] = process.argv.slice(2);
if (
  !credentialsPath ||
  !deployment ||
  deployment.startsWith("-") ||
  !/^[^\s@]+@2064\.team$/i.test(mailbox)
) {
  console.error(
    "Usage: node scripts/connect-receipts.mjs <desktop-client.json> <dev|prod|deployment-name> [primary-mailbox@2064.team]",
  );
  process.exit(2);
}
const { installed } = JSON.parse(await readFile(credentialsPath, "utf8"));
if (!installed?.client_id || !installed.client_secret)
  throw new Error("Choose a Google Desktop app OAuth client JSON.");
const scope = "https://www.googleapis.com/auth/gmail.readonly";
const verifier = randomBytes(32).toString("base64url");
const state = randomBytes(32).toString("base64url");
const server = createServer();
await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const redirect = `http://127.0.0.1:${server.address().port}/callback`;
try {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: installed.client_id,
    redirect_uri: redirect,
    scope,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    login_hint: mailbox,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  const code = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Authorization timed out.")), 300000);
    server.on("request", (req, res) => {
      const callback = new URL(req.url, redirect);
      if (
        req.method !== "GET" ||
        callback.pathname !== "/callback" ||
        callback.searchParams.get("state") !== state
      ) {
        res.writeHead(400).end("Invalid callback.");
        return;
      }
      clearTimeout(timeout);
      res
        .writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" })
        .end("Return to your terminal to see the result.");
      const code = callback.searchParams.get("code");
      if (code) resolve(code);
      else reject(new Error("Mailbox consent was declined."));
    });
    console.log(
      `Connect ${mailbox} to the ${deployment} deployment by opening this URL in your browser:\n${url}`,
    );
  });
  const { client_id, client_secret } = installed;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      client_secret,
      code,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  if (!response.ok) throw new Error("Google could not complete authorization.");
  const tokens = await response.json();
  if (!tokens.refresh_token || tokens.scope !== scope)
    throw new Error("A dedicated read-only Gmail offline grant is required.");
  const profile = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
    headers: { Authorization: "Bearer " + tokens.access_token },
  });
  if (!profile.ok || (await profile.json()).emailAddress?.toLowerCase() !== mailbox.toLowerCase()) {
    throw new Error("Google returned a different primary mailbox or Gmail API access is disabled.");
  }
  const saved = spawnSync(
    "npx",
    ["convex", "env", "set", "RECEIPT_GMAIL_CREDENTIALS", "--deployment", deployment],
    {
      input: JSON.stringify({
        mailbox: mailbox.toLowerCase(),
        client_id,
        client_secret,
        refresh_token: tokens.refresh_token,
      }),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  if (saved.status !== 0)
    throw new Error("Could not save the grant. Check Convex CLI login and deployment selection.");
  console.log(
    `Mailbox connected to ${deployment}. Check Money → Expenses → Receipt inbox after the next ten-minute sync.`,
  );
} finally {
  server.close();
}
