import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { extractReceipt, extractUploadedReceipt } from "./receiptParsing";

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
  const id = await t.run(ctx => ctx.db.insert("receipts", {
    ...sample, source: "upload", status: "linked", messageId: "file", original: file
  }));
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
    attachments: [],
  });
  const imported = rows.find(r => r.messageId === "gmail1");
  expect(imported).not.toHaveProperty("original");
  expect(imported).not.toHaveProperty("excerpt");
  expect(await t.run(ctx => ctx.db.system.query("_storage").collect())).toHaveLength(0);
  expect(rawReads).toBe(1);
  expect((await mentor.query(api.receiptSync.status, {})).lastSuccess).toBeTruthy();
});

test("extracts vendor, amount, named-month date, order #, delivery date, and item title from Staples PDF text without PII", () => {
  const staplesText = [
    "Thank you for your order, alex!",
    "A confirmation email has been sent to",
    "Order Number: 1234567890",
    "Order Date: December 24, 2026",
    "Shipping & Billing address",
    "alex example",
    "123 Sample Rd",
    "Testville, CT 00000-0000",
    "(203) 555-0123",
    "Payment method(s)",
    "Master•••• 4321",
    "$37.39 charged",
    "Order summary",
    "Items (4) $35.16",
    "Coupons $0.00",
    "Shipping FREE",
    "Estimated Tax $2.23",
    "Total $37.39",
    "Ordered (4 items)",
    "Delivery by Friday, January 01 (4 items)",
    "Address: 123 Sample Rd, Testville, CT",
    '24" x 48" Corrugated Corrugated Pad, Kraft, 5/Bundle (SP2448)',
    "Item #: 946708 | Model #: SP2448",
    "4 @ $8.79 $35.16",
    "Order Confirmation Page https://www.staples.com/cc/sparq/ocp?cartId=demo",
  ].join("\n");

  const parsed = extractUploadedReceipt("corrigated-cardboard-reciept.pdf", staplesText);
  expect(parsed).toEqual({
    vendor: "Staples",
    suggestedTitle: '24" x 48" Corrugated Corrugated Pad, Kraft, 5/Bundle (SP2448)',
    total: 37.39,
    purchaseDate: "2026-12-24",
    orderNumber: "1234567890",
    expectedDeliveryDate: "2027-01-01",
    shipping: false,
  });
  expect(JSON.stringify(parsed)).not.toMatch(/example|123 Sample|555-0123|4321/i);
});

test("extracts FRC vendors and multi-item summaries and handles empty scanned PDFs cleanly", () => {
  const multiItem = [
    "https://www.andymark.com/orders/AM-2026-4412",
    "Order #: AM-2026-4412",
    "Order Placed: October 5, 2026",
    "HiGrip 4 in. Wheel",
    "SKU: am-0940a",
    "Hex Hub 1/2 in.",
    "SKU: am-2568",
    "Order Total: $142.50",
  ].join("\n");

  expect(extractUploadedReceipt("andymark.pdf", multiItem)).toEqual({
    vendor: "AndyMark",
    suggestedTitle: "HiGrip 4 in. Wheel (+1 more)",
    total: 142.5,
    purchaseDate: "2026-10-05",
    orderNumber: "AM-2026-4412",
    expectedDeliveryDate: undefined,
    shipping: false,
  });

  expect(extractUploadedReceipt("scan.pdf", "")).toEqual({
    vendor: undefined,
    suggestedTitle: undefined,
    total: undefined,
    purchaseDate: undefined,
    orderNumber: undefined,
    expectedDeliveryDate: undefined,
    shipping: false,
  });
});

test("reads split-shipment receipts that only label columns, without inventing a title", () => {
  const text = [
    "Receipt",
    "Sales Receipt #: 55500064",
    "Date: 11/05/2026",
    "Amount Paid: $15.93",
    "PO# Payment Order # Customer Shipping Method",
    "#AB5550001112 CUST55501 Standard Ground 11/04/2026",
    "Zoro # Item Qty Unit Price Total",
    "1 $8.99 $8.99",
    "Subtotal $8.99",
    "Total Amount $15.93",
    "Amount Paid $15.93",
    "Total $15.93",
    "Terms at www.zoro.com/legal and https://www.zoro.com/shipping.",
  ].join("\n");
  expect(extractUploadedReceipt("sales_receipt.pdf", text)).toEqual({
    vendor: "Zoro",
    suggestedTitle: undefined,
    total: 15.93,
    purchaseDate: "2026-11-05",
    orderNumber: "AB5550001112",
    expectedDeliveryDate: undefined,
    shipping: false,
  });
  expect(extractReceipt("Order acknowledgement for salesorder #555242085", "").orderNumber).toBe("555242085");
});

test("student uploads receipt atomically on reimbursement request; mentor can preview, download, and delete it while student cannot read it", async () => {
  const { t, mentor, seasonId } = await setup();
  const student = t.withIdentity({ tokenIdentifier: "student-uploader" });
  const studentId = await student.mutation(api.auth.ensureUser, {});
  await t.run((ctx) =>
    ctx.db.patch("users", studentId, { role: "student", firstName: "Levi", lastInitial: "F" }),
  );

  // Writer can mint an upload URL.
  const uploadUrl = await student.mutation(api.receipts.generateUploadUrl, { reviewed: true });
  expect(uploadUrl).toContain("http");

  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["%PDF-1.4\nStaples order"], { type: "application/pdf" })),
  );

  const expenseId = await student.mutation(api.expenses.add, {
    title: "Corrugated cardboard",
    vendor: "Staples",
    amount: 37.39,
    finalPaidAmount: 37.39,
    currency: "USD",
    category: "outreach_events",
    status: "pending_approval",
    seasonId,
    paymentMethod: "personal_reimbursement",
    date: "2026-12-24",
    orderNumber: "1234567890",
    receiptUpload: {
      storageId,
      filename: "corrigated-cardboard-reciept.pdf",
      mimeType: "application/pdf",
      vendor: "Staples",
      date: "2026-12-24",
      total: 37.39,
      orderNumber: "1234567890",
      expectedDeliveryDate: "2027-01-01",
      suggestedTitle: '24" x 48" Corrugated Pad',
      excerpt: "Private billing address line",
    },
  });

  // Keep receipt details private even on standalone reimbursements.
  const [publicExpense] = await t.query(api.expenses.list, {});
  expect(publicExpense.orderNumber).toBeUndefined();
  expect(publicExpense.receiptCount).toBeUndefined();
  expect(JSON.stringify(publicExpense)).not.toContain("Private billing address");

  const [studentExpense] = await student.query(api.expenses.list, {});
  expect(studentExpense.orderNumber).toBeUndefined();
  expect(studentExpense.receiptCount).toBeUndefined();

  // Mentor sees the linked count and full detail without raw uploadedById.
  const [adminExpense] = await mentor.query(api.expenses.list, {});
  expect(adminExpense.orderNumber).toBe("1234567890");
  expect(adminExpense.receiptCount).toBe(1);

  const linked = await mentor.query(api.receipts.list, {
    status: "linked",
    expense: expenseId,
    paginationOpts: { cursor: null, numItems: 20 },
  });
  expect(linked.page).toHaveLength(1);
  expect(linked.page[0]).toMatchObject({
    source: "upload",
    originalName: "corrigated-cardboard-reciept.pdf",
    originalMimeType: "application/pdf",
    vendor: "Staples",
    total: 37.39,
    orderNumber: "1234567890",
    expectedDeliveryDate: "2027-01-01",
  });

  const detail = await mentor.query(api.receipts.detail, { id: linked.page[0]._id });
  expect(detail.source).toBe("upload");
  expect(detail).not.toHaveProperty("excerpt");
  expect(await t.run(ctx => ctx.db.get("receipts", linked.page[0]._id))).not.toHaveProperty("excerpt");
  expect(detail.gmailUrl).toBeUndefined();
  expect(detail.uploadedByName).toBe("Levi F");
  expect((detail as Record<string, unknown>).uploadedById).toBeUndefined();

  // Reuse of the same storageId is rejected.
  await expect(
    student.mutation(api.receipts.attachUpload, {
      expenseId,
      upload: { storageId, filename: "dup.pdf", mimeType: "application/pdf" },
    }),
  ).rejects.toThrow("already attached");

  // HTTP download stays admin-only, serves PDF Content-Type, and supports inline preview.
  expect((await t.fetch(`/receipts/original?id=${linked.page[0]._id}`)).status).toBe(404);
  expect((await student.fetch(`/receipts/original?id=${linked.page[0]._id}`)).status).toBe(404);

  const downloadRes = await mentor.fetch(`/receipts/original?id=${linked.page[0]._id}`);
  expect(downloadRes.status).toBe(200);
  expect(downloadRes.headers.get("Content-Type")).toBe("application/pdf");
  expect(downloadRes.headers.get("Content-Disposition")).toBe(
    'attachment; filename="corrigated-cardboard-reciept.pdf"',
  );
  expect(downloadRes.headers.get("Cache-Control")).toContain("no-store");

  const inlineRes = await mentor.fetch(
    `/receipts/original?id=${linked.page[0]._id}&disposition=inline`,
  );
  expect(inlineRes.status).toBe(200);
  expect(inlineRes.headers.get("Content-Disposition")).toBe(
    'inline; filename="corrigated-cardboard-reciept.pdf"',
  );

  // Mentor can delete uploaded receipts, cleaning up storage, while Gmail receipts cannot be deleted.
  await mentor.mutation(api.receipts.remove, { id: linked.page[0]._id });
  expect((await mentor.fetch(`/receipts/original?id=${linked.page[0]._id}`)).status).toBe(404);
});

test("mentor inbox upload creates expense with expected delivery date; deposit uploads link cleanly; empty files are rejected", async () => {
  const { t, mentor, seasonId, accountId, id: gmailReceiptId } = await setup();

  // Gmail receipt cannot be deleted.
  await expect(mentor.mutation(api.receipts.remove, { id: gmailReceiptId })).rejects.toThrow(
    "Gmail receipts cannot be deleted",
  );

  // Empty file is rejected and deleted from storage.
  const emptyStorageId = await t.run((ctx) => ctx.storage.store(new Blob([])));
  await expect(
    mentor.mutation(api.receipts.uploadToInbox, {
      upload: { storageId: emptyStorageId, filename: "empty.pdf", mimeType: "application/pdf" },
    }),
  ).rejects.toThrow("non-empty");

  // Mentor uploads a Staples PDF to the inbox and creates an expense from it.
  const inboxFile = await t.run((ctx) =>
    ctx.storage.store(new Blob(["%PDF-1.4\nStaples"], { type: "application/pdf" })),
  );
  const createdReceipt = await mentor.mutation(api.receipts.uploadToInbox, {
    upload: {
      storageId: inboxFile,
      filename: "staples.pdf",
      mimeType: "application/pdf",
      vendor: "Staples",
      date: "2026-12-24",
      total: 37.39,
      orderNumber: "1234567890",
      expectedDeliveryDate: "2027-01-01",
      suggestedTitle: "Corrugated cardboard",
    },
  });
  expect(createdReceipt.status).toBe("pending");
  expect(createdReceipt.source).toBe("upload");

  await mentor.mutation(api.receipts.review, {
    id: createdReceipt._id,
    decision: {
      kind: "create",
      title: "Corrugated cardboard",
      vendor: "Staples",
      seasonId,
      category: "outreach_events",
      account: "school_account",
      total: 37.39,
      date: "2026-12-24",
      orderNumber: "1234567890",
      expectedDeliveryDate: "2027-01-01",
    },
  });

  const expenses = await mentor.query(api.expenses.list, {});
  expect(expenses).toHaveLength(1);
  expect(expenses[0]).toMatchObject({
    title: "Corrugated cardboard",
    vendor: "Staples",
    finalPaidAmount: 37.39,
    orderNumber: "1234567890",
    expectedDeliveryDate: "2027-01-01",
    receiptCount: 1,
  });

  // Deposit upload links atomically and is filterable by deposit id.
  const slipFile = await t.run((ctx) =>
    ctx.storage.store(new Blob(["fake-png-bytes"], { type: "image/png" })),
  );
  const depositId = await mentor.mutation(api.income.add, {
    title: "Bake Sale",
    amount: 125.5,
    category: "fundraising",
    accountId,
    date: "2026-12-20",
    seasonId,
    receiptUpload: {
      storageId: slipFile,
      filename: "deposit-slip.png",
      mimeType: "image/png",
    },
  });

  const [adminDeposit] = await mentor.query(api.income.list, {});
  expect(adminDeposit.receiptCount).toBe(1);
  const [publicDeposit] = await t.query(api.income.list, {});
  expect(publicDeposit.receiptCount).toBeUndefined();

  const depositReceipts = await mentor.query(api.receipts.list, {
    status: "linked",
    deposit: depositId,
    paginationOpts: { cursor: null, numItems: 20 },
  });
  expect(depositReceipts.page).toHaveLength(1);
  expect(depositReceipts.page[0].originalName).toBe("deposit-slip.png");
  const id = depositReceipts.page[0]._id;
  const preview = `/receipts/original?id=${id}&disposition=inline`;
  const viewer = t.withIdentity({ tokenIdentifier: "viewer" });
  await viewer.mutation(api.auth.ensureUser, {});
  for (const runner of [t, viewer]) {
    await expect(runner.query(api.receipts.detail, { id })).rejects.toThrow();
    expect((await runner.fetch(preview)).status).toBe(404);
  }
  const photo = await mentor.fetch(preview);
  expect(photo.headers.get("Content-Type")).toBe("image/png");
  expect(photo.headers.get("Cache-Control")).toContain("no-store");
  expect(await photo.text()).toBe("fake-png-bytes");
});

test("gzipped uploads stream compressed to gzip-capable browsers, decompress for plain clients, and enforce the 5 MB cap", async () => {
  const { t, mentor } = await setup();

  // Over-limit file (> 5 MB) is rejected and deleted from storage.
  const hugeId = await t.run((ctx) =>
    ctx.storage.store(new Blob([new Uint8Array(5 * 1024 * 1024 + 1024)])),
  );
  await expect(
    mentor.mutation(api.receipts.uploadToInbox, {
      upload: { storageId: hugeId, filename: "huge.pdf", mimeType: "application/pdf" },
    }),
  ).rejects.toThrow("5 MB");

  // Store a gzipped PDF payload and verify both Accept-Encoding: gzip and fallback decompression.
  const originalText = "%PDF-1.4\nStaples order confirmation 1234567890\n".repeat(40);
  const originalBytes = new TextEncoder().encode(originalText);
  const gzStream = new Blob([originalBytes]).stream().pipeThrough(new CompressionStream("gzip"));
  const gzBytes = new Uint8Array(await new Response(gzStream).arrayBuffer());
  expect(gzBytes.byteLength).toBeLessThan(originalBytes.byteLength);

  const gzStorageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([gzBytes], { type: "application/gzip" })),
  );
  const uploaded = await mentor.mutation(api.receipts.uploadToInbox, {
    upload: {
      storageId: gzStorageId,
      filename: "compressed-order.pdf",
      mimeType: "application/pdf",
      encoding: "gzip",
      vendor: "Staples",
      total: 37.39,
    },
  });

  // Browser client advertising Accept-Encoding: gzip receives compressed bytes directly (saves Convex bandwidth).
  const gzRes = await mentor.fetch(`/receipts/original?id=${uploaded._id}`, {
    headers: { "Accept-Encoding": "gzip, deflate, br" },
  });
  expect(gzRes.status).toBe(200);
  expect(gzRes.headers.get("Content-Type")).toBe("application/pdf");
  expect(gzRes.headers.get("Content-Encoding")).toBe("gzip");
  expect(gzRes.headers.get("Vary")).toContain("Accept-Encoding");
  expect(new Uint8Array(await gzRes.arrayBuffer())).toEqual(gzBytes);

  // Plain client without Accept-Encoding: gzip receives transparently decompressed original PDF bytes.
  const plainRes = await mentor.fetch(`/receipts/original?id=${uploaded._id}`);
  expect(plainRes.status).toBe(200);
  expect(plainRes.headers.get("Content-Type")).toBe("application/pdf");
  expect(plainRes.headers.get("Content-Encoding")).toBeNull();
  expect(await plainRes.text()).toBe(originalText);
});

test("cannot attach a raw saved message to the inbox", async () => {
  const { t, mentor } = await setup();
  const storageId = await t.run(ctx => ctx.storage.store(new Blob(["private email"])));
  await expect(mentor.mutation(api.receipts.uploadToInbox, {
    upload: { storageId, filename: "order.eml", mimeType: "message/rfc822" },
  })).rejects.toThrow(/reviewed/);
});

test("removing an expense returns every linked receipt to review", async () => {
  const { t, mentor, id, seasonId } = await setup();
  const expenseId = await mentor.mutation(api.expenses.add, {
    title: "Wheel",
    vendor: sample.vendor,
    amount: 30,
    currency: "USD",
    status: "approved",
    category: "robot_parts",
    seasonId,
  });
  const second = await t.mutation(internal.receipts.ingest, { ...sample, messageId: "second" });
  for (const receiptId of [id, second]) {
    await mentor.mutation(api.receipts.review, {
      id: receiptId,
      decision: { kind: "attach", expenseId },
    });
  }

  await mentor.mutation(api.expenses.remove, { id: expenseId });
  expect(await t.run((ctx) => ctx.db.get("expenses", expenseId))).toBeNull();
  for (const receiptId of [id, second]) {
    const receipt = await t.run((ctx) => ctx.db.get("receipts", receiptId));
    expect(receipt?.status).toBe("pending");
    expect(receipt?.expenseId).toBeUndefined();
    expect(receipt?.reviewedById).toBeUndefined();
    expect(receipt?.reviewedAt).toBeUndefined();
    await mentor.mutation(api.receipts.review, { id: receiptId, decision: { kind: "dismiss" } });
  }
});

test("removing an award deposit clears the grant link and keeps its upload reviewable", async () => {
  const { t, mentor, seasonId } = await setup();
  const grantId = await t.run((ctx) => ctx.db.insert("grants", {
    title: "Robotics grant",
    funder: "Foundation",
    amount: 500,
    currency: "USD",
    status: "submitted",
    deadlineType: "rolling",
    priority: "high",
    seasonId,
    requirements: [],
    order: 0,
    updatedAt: 1,
  }));
  const depositId = await mentor.mutation(api.grants.finish, {
    id: grantId,
    outcome: "awarded",
    awardedAmount: 500,
    awardedDate: sample.date,
  });
  if (!depositId) throw new Error("Expected an award deposit");
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["slip"], { type: "image/png" })),
  );
  const id = await mentor.mutation(api.receipts.attachUpload, {
    depositId,
    upload: { storageId, filename: "slip.png", mimeType: "image/png" },
  });

  await mentor.mutation(api.income.remove, { id: depositId });
  expect(await t.run((ctx) => ctx.db.get("incomeDeposits", depositId))).toBeNull();
  const grant = await t.run((ctx) => ctx.db.get("grants", grantId));
  expect(grant).toMatchObject({ status: "awarded", awardedAmount: 500 });
  expect(grant?.linkedDepositId).toBeUndefined();
  const receipt = await t.run((ctx) => ctx.db.get("receipts", id));
  expect(receipt?.status).toBe("pending");
  expect(receipt?.depositId).toBeUndefined();
  expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).toBeTruthy();
  await mentor.mutation(api.receipts.review, { id, decision: { kind: "dismiss" } });
});

test("only mentors can count the receipt inbox, and the count is bounded", async () => {
  const { t, mentor, id } = await setup();
  const student = t.withIdentity({ tokenIdentifier: "student" });
  const studentId = await student.mutation(api.auth.ensureUser, {});
  expect(await mentor.query(api.receipts.pendingCount, {})).toBe(1);
  await expect(t.query(api.receipts.pendingCount, {})).rejects.toThrow("Not signed in");
  for (const role of ["viewer", "student"] as const) {
    await t.run((ctx) => ctx.db.patch("users", studentId, { role }));
    await expect(student.query(api.receipts.pendingCount, {})).rejects.toThrow("Only admins");
  }
  await mentor.mutation(api.receipts.review, { id, decision: { kind: "dismiss" } });
  expect(await mentor.query(api.receipts.pendingCount, {})).toBe(0);
  for (let i = 0; i < 60; i++)
    await t.mutation(internal.receipts.ingest, { ...sample, messageId: `m${i}` });
  expect(await mentor.query(api.receipts.pendingCount, {})).toBe(51);
});

test("team copies are separately approved, role checked on each request and revocable", async () => {
  const { t, mentor } = await setup();
  const student = t.withIdentity({ tokenIdentifier: "student-copy" });
  const viewer = t.withIdentity({ tokenIdentifier: "viewer-copy" });
  const user = await student.mutation(api.auth.ensureUser, {});
  await viewer.mutation(api.auth.ensureUser, {});
  const { id, original, copy } = await t.run(async ctx => {
    await ctx.db.patch("users", user, { role: "student" });
    const original = await ctx.storage.store(new Blob(["private"], { type: "application/pdf" }));
    const copy = await ctx.storage.store(new Blob(["reviewed"], { type: "application/pdf" }));
    // convex-test omits contentType from _storage even for typed blobs.
    for (const file of [original, copy]) {
      await (ctx.db as unknown as { patch(id: string, fields: { contentType: string }): Promise<void> })
        .patch(file, { contentType: "application/pdf" });
    }
    const id = await ctx.db.insert("receipts", {
      ...sample, messageId: "test-copy", original, source: "upload", originalMimeType: "application/pdf",
      originalName: "personal.pdf", status: "linked", hcbTransactionId: "txn_test"
    });
    return { id, original, copy };
  });
  const url = "/receipts/original?id=" + id;
  const shared = url + "&team=1&disposition=inline";
  expect((await student.fetch(shared)).status).toBe(404);
  await expect(student.mutation(api.receipts.setTeamCopy, { id, copy })).rejects.toThrow();
  await expect(mentor.mutation(api.receipts.setTeamCopy, { id, copy: original })).rejects.toThrow();
  await mentor.mutation(api.receipts.setTeamCopy, { id, copy });
  for (const runner of [t, viewer]) {
    await expect(runner.query(api.receipts.teamCopies, {})).rejects.toThrow();
    expect((await runner.fetch(shared)).status).toBe(404);
  }
  expect(await student.query(api.receipts.teamCopies, {})).toEqual([{ _id: id, date: sample.date, total: sample.total }]);
  expect(await (await mentor.fetch(url)).text()).toBe("reviewed");
  expect(await t.run(ctx => ctx.db.system.get("_storage", original))).toBeNull();
  const response = await student.fetch(shared);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(await response.text()).toBe("reviewed");
  expect((await student.fetch(url)).status).toBe(404);
  await t.run(ctx => ctx.db.patch("users", user, { role: "viewer" }));
  expect((await student.fetch(shared)).status).toBe(404);
  await mentor.mutation(api.receipts.setTeamCopy, { id, copy: null });
  expect((await mentor.fetch(shared)).status).toBe(404);
  expect(await (await mentor.fetch(url)).text()).toBe("reviewed");
  expect(await t.run(ctx => ctx.db.system.get("_storage", original))).toBeNull();
  expect(await t.run(ctx => ctx.db.get("receipts", id))).not.toHaveProperty("excerpt");
  expect(await t.run(ctx => ctx.db.system.get("_storage", copy))).not.toBeNull();
});
