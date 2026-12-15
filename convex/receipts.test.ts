import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { extractReceipt } from "./receiptParsing";

const sample = {
  mailbox: "frc@2064.team",
  messageId: "abc",
  subject: "Order #2064",
  vendor: "Robot Shop",
  date: "2026-09-10",
  excerpt: "Private billing information",
  total: 25.25,
  shipping: false,
  attachments: [],
};
async function setup() {
  const t = convexTest(schema);
  const mentor = t.withIdentity({ tokenIdentifier: "mentor" });
  const reviewer = await mentor.mutation(api.auth.ensureUser, {});
  const { seasonId, accountId } = await t.run(async (ctx) => {
    await ctx.db.patch("users", reviewer, { role: "admin" });
    const seasonId = await ctx.db.insert("seasons", {
      label: "2026-2027",
      startDate: "2026-09-01",
      endDate: "2027-08-31",
      isCurrent: true,
    });
    const accountId = await ctx.db.insert("accounts", {
      key: "school_account",
      openingBalance: 100,
      asOfDate: "2026-09-01",
      updatedAt: 1,
      updatedById: reviewer,
    });
    return { seasonId, accountId };
  });
  const id = await t.mutation(internal.receipts.ingest, sample);
  return { t, mentor, reviewer, seasonId, accountId, id };
}

test("one receipt per Gmail message even after review; linking a charge never creates spending", async () => {
  const { t, mentor, id } = await setup();
  await mentor.mutation(api.receipts.review, {
    id,
    decision: { kind: "bank", transactionId: "txn_123" },
  });
  expect(await t.mutation(internal.receipts.ingest, sample)).toBe(id);
  expect(
    await t.query(internal.receipts.unseen, { mailbox: sample.mailbox, ids: ["abc", "new"] }),
  ).toEqual(["new"]);
  expect(await t.query(api.expenses.list, {})).toEqual([]);
  expect(
    (
      await mentor.query(api.receipts.list, {
        status: "linked",
        bank: "txn_123",
        paginationOpts: { cursor: null, numItems: 20 },
      })
    ).page,
  ).toHaveLength(1);
  await expect(
    mentor.mutation(api.receipts.review, { id, decision: { kind: "dismiss" } }),
  ).rejects.toThrow("already been reviewed");
});

test("recording an approved purchase confirms the account and preserves legacy receipt and purchaser attribution", async () => {
  const { t, mentor, id, seasonId, reviewer, accountId } = await setup();
  const expenseId = await mentor.mutation(api.expenses.add, {
    title: "Wheel",
    vendor: sample.vendor,
    amount: 30,
    currency: "USD",
    status: "approved",
    category: "robot_parts",
    seasonId,
    receiptUrl: "https://example.com/private",
  });
  const decision = {
    kind: "purchase" as const,
    expenseId,
    date: sample.date,
    total: sample.total,
    account: "school_account" as const,
  };
  await expect(
    mentor.mutation(api.receipts.review, { id, decision: { ...decision, date: "2026-02-30" } }),
  ).rejects.toThrow();
  await mentor.mutation(api.receipts.review, { id, decision });
  const expense = await t.run((ctx) => ctx.db.get("expenses", expenseId));
  expect(expense).toMatchObject({
    status: "purchased",
    finalPaidAmount: sample.total,
    accountId,
    receiptUrl: "https://example.com/private",
  });
  expect(expense?.purchaserId).toBeUndefined();
  expect((await t.run((ctx) => ctx.db.get("receipts", id)))?.reviewedById).toBe(reviewer);
  const [publicRow] = await t.query(api.expenses.list, {});
  expect(publicRow.receiptUrl).toBeUndefined();
  expect(JSON.stringify(publicRow)).not.toContain(sample.excerpt);
});

test("private original requires a mentor even when its receipt ID is known", async () => {
  const { t, mentor } = await setup();
  const file = await t.run((ctx) => ctx.storage.store(new Blob(["original"])));
  const id = await t.mutation(internal.receipts.ingest, {
    ...sample,
    messageId: "file",
    original: file,
  });
  const student = t.withIdentity({ tokenIdentifier: "student" });
  const actor = await student.mutation(api.auth.ensureUser, {});
  await t.run((ctx) => ctx.db.patch("users", actor, { role: "student" }));
  for (const runner of [t, student]) {
    expect(await runner.query(internal.receipts.downloadFile, { id })).toBeNull();
    expect((await runner.fetch("/receipts/original?id=" + id)).status).toBe(404);
  }
  const downloaded = await mentor.fetch("/receipts/original?id=" + id);
  expect(downloaded.status).toBe(200);
  expect(await downloaded.text()).toBe("original");
  expect(downloaded.headers.get("Cache-Control")).toContain("no-store");
});

test("a shipping notice attaches without another purchase; a retried create records one expense", async () => {
  const { t, mentor, id, seasonId } = await setup();
  const create = {
    kind: "create" as const,
    title: "Wheel",
    vendor: sample.vendor,
    total: sample.total,
    date: sample.date,
    account: "school_account" as const,
    seasonId,
    category: "robot_parts" as const,
  };
  await mentor.mutation(api.receipts.review, { id, decision: create });
  await expect(mentor.mutation(api.receipts.review, { id, decision: create })).rejects.toThrow();
  const [e] = await t.query(api.expenses.list, {});
  const shipping = await t.mutation(internal.receipts.ingest, {
    ...sample,
    shipping: true,
    messageId: "delivery",
  });
  await expect(mentor.mutation(api.receipts.review, { id: shipping, decision: create })).rejects.toThrow(
    "shipping",
  );
  await mentor.mutation(api.receipts.review, {
    id: shipping,
    decision: { kind: "attach", expenseId: e._id },
  });
  expect(await t.query(api.expenses.list, {})).toHaveLength(1);
});

test("extracts conservative suggestions from text", () => {
  expect(
    extractReceipt("Order #R123", "Subtotal $15.00\nTotal paid USD 16.02\nOrder date: 9/3/2026"),
  ).toEqual({ orderNumber: "R123", total: 16.02, shipping: false, purchaseDate: "2026-09-03" });
  expect(extractReceipt("Order shipped", "Total $10.00\nGrand total $20.00")).toMatchObject({
    total: undefined,
    shipping: true,
  });
  expect(extractReceipt("Receipt", "Total $10.00 CAD").total).toBeUndefined();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("Gmail backfill, duplicate history events, label removal and cursor recovery", async () => {
  vi.useFakeTimers();
  const { t, mentor } = await setup();
  vi.stubEnv(
    "RECEIPT_GMAIL_CREDENTIALS",
    JSON.stringify({
      mailbox: sample.mailbox,
      client_id: "id",
      client_secret: "secret",
      refresh_token: "refresh",
    }),
  );
  // A one-page, text-based invoice. The email itself never mentions the paid amount.
  const content = "BT /F1 12 Tf 30 700 Td (Total paid: $16.02) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, obj] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const start = pdf.length;
  pdf += `xref\n0 6\n${offsets.join("\n")}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const mime = [
    "From: Robot Shop <orders@example.com>",
    "Subject: Receipt",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="invoice"',
    "",
    "--invoice",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Order #R123",
    "--invoice",
    "Content-Type: application/pdf",
    'Content-Disposition: attachment; filename="invoice.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    btoa(pdf),
    "--invoice--",
    "",
  ].join("\r\n");
  const raw = btoa(mime).replaceAll("+", "-").replaceAll("/", "_");
  let stale = false,
    failOnce = true,
    rawReads = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url);
      if (path.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "test" });
      const route = path.pathname.split("/me/")[1];
      if (route === "profile") return Response.json({ emailAddress: sample.mailbox, historyId: "100" });
      if (route === "labels")
        return Response.json({ labels: [{ name: "Cacao Receipts", id: "label" }] });
      if (route === "messages") {
        expect(path.searchParams.get("labelIds")).toBe("label");
        return Response.json({ messages: [{ id: "gmail1" }, { id: "removed" }] });
      }
      if (route === "history") {
        if (stale) {
          stale = false;
          return new Response(null, { status: 404 });
        }
        return Response.json({
          historyId: "110",
          history: [{ labelsAdded: [{ message: { id: "gmail1" }, labelIds: ["label"] }] }],
        });
      }
      if (route === "messages/removed") return Response.json({ labelIds: ["INBOX"] });
      if (route === "messages/gmail1" && path.searchParams.get("format") === "metadata") {
        return Response.json({ labelIds: ["label"], internalDate: "1796900000000", sizeEstimate: 1000 });
      }
      if (route === "messages/gmail1" && path.searchParams.get("format") === "raw") {
        if (failOnce) {
          failOnce = false;
          return new Response(null, { status: 503 });
        }
        rawReads++;
        return Response.json({ raw, labelIds: ["label"] });
      }
      throw new Error("Unexpected request");
    }),
  );
  await t.action(internal.gmail.sync, {});
  expect((await mentor.query(api.receiptSync.status, {})).error).toContain("503");
  await t.action(internal.gmail.sync, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  stale = true;
  await t.action(internal.gmail.sync, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const rows = await t.run((ctx) => ctx.db.query("receipts").collect());
  expect(rows.map((r) => r.messageId).sort()).toEqual(["abc", "gmail1"]);
  expect(rows.find((r) => r.messageId === "gmail1")).toMatchObject({
    total: 16.02,
    orderNumber: "R123",
    vendor: "Robot Shop",
    attachments: [{ index: 0, name: "invoice.pdf" }],
  });
  expect(rawReads).toBe(1);
  expect((await mentor.query(api.receiptSync.status, {})).lastSuccess).toBeTruthy();
});
