import { settleOrder, vendorReference } from "./purchasing";
import { notifyExpense } from "./notifications";
import { v, ConvexError, type Infer } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { actorFields, getActor, requireAdmin, requireWriter, resolveNames } from "./auth";
import { assertRef, logAudit } from "./lib";
import {
  accountKeyValidator,
  expenseCategoryValidator,
  receiptFields,
  receiptStatus,
  receiptUploadValidator,
} from "./validators";

export const MAX_RECEIPT_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const ALLOWED_GZIP_MIMES = new Set([
  "application/gzip",
  "application/x-gzip",
  "application/octet-stream",
]);
const EXTENSION_FOR_MIME: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "message/rfc822": ".eml",
};

export type ReceiptUploadInput = Infer<typeof receiptUploadValidator>;

export function isValidIsoDay(day: string | undefined): day is string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day + "T12:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

function todayNyIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function sanitizeFilename(raw: string, mimeType: string): string {
  const leaf = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = leaf
    .replace(/[\x00-\x1f\x7f"\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (cleaned) return cleaned;
  return `receipt${EXTENSION_FOR_MIME[mimeType] ?? ".bin"}`;
}

function summarizeReceipt(r: Doc<"receipts">) {
  return {
    _id: r._id,
    subject: r.subject,
    purchaseOrderId: r.purchaseOrderId,
    vendor: r.vendor,
    date: r.date,
    total: r.total,
    orderNumber: r.orderNumber,
    shipping: r.shipping,
    status: r.status,
    source: (r.source ?? "gmail") as "gmail" | "upload",
    originalName: r.originalName,
    originalMimeType: r.originalMimeType,
    expectedDeliveryDate: r.expectedDeliveryDate,
    suggestedTitle: r.suggestedTitle,
    expenseId: r.expenseId,
    depositId: r.depositId,
    hcbTransactionId: r.hcbTransactionId,
  };
}

type UploadTarget =
  | { status: "pending" }
  | {
      status: "linked";
      expenseId: Id<"expenses">;
      purchaseOrderId?: Id<"purchaseOrders">;
      fallbackSubject?: string;
      fallbackVendor?: string;
      fallbackDate?: string;
      fallbackTotal?: number;
      fallbackOrderNumber?: string;
    }
  | {
      // An order that is not paid yet has no expense to point at.
      status: "linked";
      purchaseOrderId: Id<"purchaseOrders">;
      expenseId?: Id<"expenses">;
      fallbackSubject?: string;
      fallbackVendor?: string;
      fallbackDate?: string;
      fallbackTotal?: number;
      fallbackOrderNumber?: string;
    }
  | {
      status: "linked";
      depositId: Id<"incomeDeposits">;
      fallbackSubject?: string;
      fallbackDate?: string;
      fallbackTotal?: number;
    };

/**
 * Validate a file already posted to Convex storage and insert its private
 * `receipts` record. Shared by standalone inbox uploads, direct attachments,
 * and atomic expense/deposit creation.
 */
export async function insertUploadedReceipt(
  ctx: MutationCtx,
  actor: Doc<"users">,
  upload: ReceiptUploadInput,
  target: UploadTarget,
): Promise<Id<"receipts">> {
  if (upload.mimeType === "message/rfc822") throw new ConvexError("Upload a reviewed PDF of the email.");
  const alreadyUsed = await ctx.db
    .query("receipts")
    .withIndex("by_original", (q) => q.eq("original", upload.storageId))
    .first();
  if (alreadyUsed || await ctx.db.query("receipts").withIndex("by_team_copy", q => q.eq("teamCopy", upload.storageId)).first()) {
    throw new ConvexError("This file is already attached to a receipt.");
  }

  const meta = await ctx.db.system.get("_storage", upload.storageId);
  if (!meta) {
    throw new ConvexError("Uploaded receipt file was not found. Please try again.");
  }
  if (meta.size <= 0 || meta.size > MAX_RECEIPT_UPLOAD_BYTES) {
    await ctx.storage.delete(upload.storageId);
    throw new ConvexError("Compressed receipt files must be non-empty and 5 MB or smaller.");
  }
  if (meta.contentType) {
    const storedMime = meta.contentType.split(";")[0].trim().toLowerCase();
    const allowed = upload.encoding === "gzip" ? ALLOWED_GZIP_MIMES : ALLOWED_UPLOAD_MIMES;
    if (!allowed.has(storedMime)) {
      await ctx.storage.delete(upload.storageId);
      throw new ConvexError("Upload a reviewed PDF or photo.");
    }
  }

  const safeFilename = sanitizeFilename(upload.filename, upload.mimeType);
  const rawTotal =
    upload.total !== undefined && Number.isFinite(upload.total) && upload.total > 0
      ? Math.round(upload.total * 100) / 100
      : undefined;
  const fallbackTotal =
    "fallbackTotal" in target &&
    target.fallbackTotal !== undefined &&
    Number.isFinite(target.fallbackTotal) &&
    target.fallbackTotal > 0
      ? Math.round(target.fallbackTotal * 100) / 100
      : undefined;
  const date = isValidIsoDay(upload.date)
    ? upload.date
    : "fallbackDate" in target && isValidIsoDay(target.fallbackDate)
      ? target.fallbackDate
      : todayNyIso();
  const expectedDeliveryDate = isValidIsoDay(upload.expectedDeliveryDate)
    ? upload.expectedDeliveryDate
    : undefined;
  const vendor = (
    upload.vendor?.trim() ||
    ("fallbackVendor" in target ? target.fallbackVendor?.trim() : "") ||
    ""
  ).slice(0, 200);
  const suggestedTitle = upload.suggestedTitle?.trim().slice(0, 200) || undefined;
  const fallbackSubject =
    "fallbackSubject" in target ? target.fallbackSubject?.trim() : undefined;
  const subject = (suggestedTitle || fallbackSubject || safeFilename).slice(0, 400);
  const orderNumber = (
    upload.orderNumber?.trim() ||
    ("fallbackOrderNumber" in target ? target.fallbackOrderNumber?.trim() : "") ||
    ""
  ).slice(0, 120) || undefined;
  // Older clients may still send raw receipt text, including addresses. Discard it.
  const notice = upload.notice?.trim().slice(0, 300) || undefined;

  const receiptId = await ctx.db.insert("receipts", {
    mailbox: "upload",
    messageId: String(upload.storageId),
    source: "upload",
    originalName: safeFilename,
    originalMimeType: upload.mimeType,
    originalEncoding: upload.encoding,
    uploadedById: actor._id,
    subject,
    vendor,
    date,
    total: rawTotal ?? fallbackTotal,
    orderNumber,
    expectedDeliveryDate,
    suggestedTitle,
    shipping: Boolean(upload.shipping),
    original: upload.storageId,
    attachments: [],
    notice,
    status: target.status,
    purchaseOrderId: "purchaseOrderId" in target ? target.purchaseOrderId : undefined,
    expenseId: "expenseId" in target ? target.expenseId : undefined,
    depositId: "depositId" in target ? target.depositId : undefined,
  });

  await logAudit(ctx, actorFields(actor), {
    action: "create",
    entityType: "system",
    entityId: receiptId,
    change: {
      field: "receipt upload",
      from: "",
      to:
        target.status === "pending"
          ? "inbox"
          : "expenseId" in target
            ? "expense"
            : "deposit",
    },
  });

  return receiptId;
}

// Run inside the parent deletion so the inbox never points at a missing record.
export async function detachReceipts(
  ctx: MutationCtx,
  parent: { expenseId: Id<"expenses"> } | { depositId: Id<"incomeDeposits"> },
) {
  const receipts = ctx.db.query("receipts");
  const linked = "expenseId" in parent
    ? receipts.withIndex("by_expense", (q) => q.eq("expenseId", parent.expenseId))
    : receipts.withIndex("by_deposit", (q) => q.eq("depositId", parent.depositId));
  for (const receipt of await linked.collect()) {
    if (receipt.teamCopy && receipt.original) await ctx.storage.delete(receipt.original);
    await ctx.db.patch("receipts", receipt._id, {
      original: receipt.teamCopy ?? receipt.original,
      teamCopy: undefined,
      status: "pending",
      expenseId: undefined,
      depositId: undefined,
      reviewedById: undefined,
      reviewedAt: undefined,
    });
  }
}

export const generateUploadUrl = mutation({
  // Older clients may upload raw input. Require the reviewed-file workflow.
  args: { reviewed: v.literal(true) },
  handler: async (ctx) => {
    await requireWriter(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const attachUpload = mutation({
  args: {
    expenseId: v.optional(v.id("expenses")),
    depositId: v.optional(v.id("incomeDeposits")),
    upload: receiptUploadValidator,
  },
  handler: async (ctx, { expenseId, depositId, upload }) => {
    const actor = await requireWriter(ctx);
    if (Boolean(expenseId) === Boolean(depositId)) {
      throw new ConvexError("Choose either an expense or a deposit to attach this receipt to.");
    }
    if (expenseId) {
      const expense = await ctx.db.get("expenses", expenseId);
      if (!expense) throw new ConvexError("Expense not found.");
      if (expense.purchaseOrderId && actor.role !== "admin") throw new ConvexError("Only mentors can attach order receipts.");
      return await insertUploadedReceipt(ctx, actor, upload, {
        status: "linked",
        expenseId,
        purchaseOrderId: expense.purchaseOrderId,
        fallbackSubject: expense.title,
        fallbackVendor: expense.vendor,
        fallbackDate: expense.date,
        fallbackTotal: expense.finalPaidAmount ?? expense.amount,
        fallbackOrderNumber: expense.orderNumber,
      });
    }
    const deposit = await ctx.db.get("incomeDeposits", depositId!);
    if (!deposit) throw new ConvexError("Deposit not found.");
    return await insertUploadedReceipt(ctx, actor, upload, {
      status: "linked",
      depositId: depositId!,
      fallbackSubject: deposit.title,
      fallbackDate: deposit.date,
      fallbackTotal: deposit.amount,
    });
  },
});

// Only mentors can attach order documentation. Linking proof alone must not
// create an expense, release funds, or change delivery counts.
async function documentOrder(
  ctx: MutationCtx, actor: Doc<"users">, receipt: Doc<"receipts">, orderId: Id<"purchaseOrders">,
) {
  const order = await ctx.db.get("purchaseOrders", orderId);
  if (!order || order.payment === "void") throw new ConvexError("Choose an active order.");
  if (receipt.status !== "pending" || receipt.shipping)
    throw new ConvexError("Choose a pending receipt or order confirmation, not a shipping notice.");
  await ctx.db.patch("receipts", receipt._id, {
    status: "linked", purchaseOrderId: orderId, expenseId: order.expenseId,
    reviewedById: actor._id, reviewedAt: Date.now(),
  });
  await logAudit(ctx, actorFields(actor), {
    action: "update", entityType: "system", entityId: orderId,
    change: { field: "order documentation", from: "pending", to: "linked" },
  });
}

export const uploadToInbox = mutation({
  args: {
    upload: receiptUploadValidator,
    orderId: v.optional(v.id("purchaseOrders")),
  },
  handler: async (ctx, { upload, orderId }) => {
    const actor = await requireAdmin(ctx);
    const id = await insertUploadedReceipt(ctx, actor, upload, { status: "pending" });
    const row = await ctx.db.get("receipts", id);
    if (!row) throw new ConvexError("Receipt could not be loaded after upload.");
    if (orderId) {
      await documentOrder(ctx, actor, row, orderId);
      return summarizeReceipt((await ctx.db.get("receipts", id))!);
    }
    return summarizeReceipt(row);
  },
});

export const remove = mutation({
  args: { id: v.id("receipts") },
  handler: async (ctx, { id }) => {
    const actor = await requireAdmin(ctx);
    const r = await ctx.db.get("receipts", id);
    if (!r) return;
    if ((r.source ?? "gmail") !== "upload") {
      throw new ConvexError("Gmail receipts cannot be deleted; dismiss them instead.");
    }
    if (r.original) {
      await ctx.storage.delete(r.original);
    }
    if (r.teamCopy) await ctx.storage.delete(r.teamCopy);
    await ctx.db.delete("receipts", id);
    await logAudit(ctx, actorFields(actor), {
      action: "delete",
      entityType: "system",
      entityId: id,
    });
  },
});

export const unseen = internalQuery({
  args: { mailbox: v.string(), ids: v.array(v.string()) },
  handler: async (ctx, { mailbox, ids }) => {
    const fresh = [];
    for (const id of new Set(ids)) {
      const seen = await ctx.db
        .query("receipts")
        .withIndex("by_message", (q) => q.eq("mailbox", mailbox).eq("messageId", id))
        .unique();
      if (!seen) fresh.push(id);
    }
    return fresh;
  },
});

export const ingest = internalMutation({
  args: receiptFields,
  handler: async (ctx, receipt) => {
    const existing = await ctx.db
      .query("receipts")
      .withIndex("by_message", (q) =>
        q.eq("mailbox", receipt.mailbox).eq("messageId", receipt.messageId),
      )
      .unique();
    if (existing) return existing._id;
    const { mailbox, messageId, threadId, subject, vendor, date, total, orderNumber, shipping, notice } = receipt;
    return await ctx.db.insert("receipts", {
      mailbox, messageId, threadId, subject, vendor, date, total, orderNumber, shipping, notice,
      source: "gmail", status: "pending", attachments: [],
    });
  },
});

export const list = query({
  args: {
    status: receiptStatus,
    paginationOpts: paginationOptsValidator,
    order: v.optional(v.string()),
    expense: v.optional(v.string()),
    deposit: v.optional(v.string()),
    bank: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const rows = ctx.db.query("receipts");
    const expenseId = args.expense && ctx.db.normalizeId("expenses", args.expense);
    if (args.expense && !expenseId) throw new ConvexError("Invalid expense.");
    const depositId = args.deposit && ctx.db.normalizeId("incomeDeposits", args.deposit);
    if (args.deposit && !depositId) throw new ConvexError("Invalid deposit.");
    const orderId = args.order && ctx.db.normalizeId("purchaseOrders", args.order);
    if (args.order && !orderId) throw new ConvexError("Invalid order.");
    const filtered = orderId
      ? rows.withIndex("by_purchase_order", q => q.eq("purchaseOrderId", orderId))
      : expenseId
      ? rows.withIndex("by_expense", (q) => q.eq("expenseId", expenseId))
      : depositId
        ? rows.withIndex("by_deposit", (q) => q.eq("depositId", depositId))
        : args.bank
          ? rows.withIndex("by_charge", (q) => q.eq("hcbTransactionId", args.bank))
          : rows.withIndex("by_status", (q) => q.eq("status", args.status));
    const result = await filtered.order("desc").paginate(args.paginationOpts);
    return {
      ...result,
      page: result.page.map(summarizeReceipt),
    };
  },
});

/** One past the most the dashboard shows, so it can tell "50" from "50+". */
const PENDING_COUNT_LIMIT = 51;

/** How many receipts wait for review, read up to a bound: each row carries its email text. */
export const pendingCount = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db
      .query("receipts")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(PENDING_COUNT_LIMIT);
    return rows.length;
  },
});

export const detail = query({
  args: { id: v.id("receipts") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const r = await ctx.db.get("receipts", id);
    if (!r) throw new ConvexError("Receipt no longer exists.");
    const relatedMailboxes = r.mailbox === "upload" ? ["upload"] : [r.mailbox, "upload"];
    const related = r.orderNumber
      ? (
          await Promise.all(
            relatedMailboxes.map((mailbox) =>
              ctx.db
                .query("receipts")
                .withIndex("by_order", (q) =>
                  q.eq("mailbox", mailbox).eq("orderNumber", r.orderNumber).eq("status", "linked"),
                )
                .collect(),
            ),
          )
        ).flat()
      : [];
    const thread = r.threadId
      ? await ctx.db
          .query("receipts")
          .withIndex("by_thread", (q) =>
            q.eq("mailbox", r.mailbox).eq("threadId", r.threadId).eq("status", "linked"),
          )
          .collect()
      : [];
    const sameOrder = related.filter(
      (p) => p._id !== r._id && p.vendor && p.vendor.toLowerCase() === r.vendor.toLowerCase(),
    );
    const matches = [
      ...sameOrder,
      ...thread.filter(
        (p) => p._id !== r._id && (!p.orderNumber || !r.orderNumber || r.orderNumber === p.orderNumber),
      ),
    ];
    const source = (r.source ?? "gmail") as "gmail" | "upload";
    const names = r.uploadedById ? await resolveNames(ctx, [r.uploadedById]) : null;
    return {
      matches: matches.map((p) => ({ expenseId: p.expenseId, bankId: p.hcbTransactionId })),
      archived: !!(r.original || r.teamCopy),
      shared: !!r.teamCopy,
      notice: r.notice,
      source,
      originalName: r.originalName,
      originalMimeType: r.originalMimeType,
      uploadedByName: r.uploadedById ? names?.get(r.uploadedById) : undefined,
      expectedDeliveryDate: r.expectedDeliveryDate,
      suggestedTitle: r.suggestedTitle,
      gmailUrl:
        source === "gmail"
          ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(r.mailbox)}#all/${encodeURIComponent(r.threadId ?? r.messageId)}`
          : undefined,
    };
  },
});

// Keep one reviewed file. A team approval replaces the private file.
// Revocation moves the reviewed file back to mentor-only access.
export const setTeamCopy = mutation({
  args: { id: v.id("receipts"), copy: v.union(v.id("_storage"), v.null()) },
  handler: async (ctx, { id, copy }) => {
    const actor = await requireAdmin(ctx);
    const r = await ctx.db.get("receipts", id);
    if (!r || r.status !== "linked" || !(r.original || r.teamCopy) || r.source !== "upload")
      throw new ConvexError("Choose a linked upload.");
    if (copy) {
      const meta = await ctx.db.system.get("_storage", copy);
      if (!meta || !meta.size || meta.size > MAX_RECEIPT_UPLOAD_BYTES ||
          !["image/jpeg", "application/pdf"].includes(meta.contentType ?? ""))
        throw new ConvexError("Choose a reviewed JPEG or PDF.");
      if (await ctx.db.query("receipts").withIndex("by_original", q => q.eq("original", copy)).first() ||
          await ctx.db.query("receipts").withIndex("by_team_copy", q => q.eq("teamCopy", copy)).first())
        throw new ConvexError("Use a new, separately reviewed copy.");
    }
    const retained = copy ?? r.teamCopy ?? r.original!;
    const mime = (await ctx.db.system.get("_storage", retained))?.contentType;
    if (mime !== "application/pdf" && mime !== "image/jpeg") throw new ConvexError("Review the file first.");
    for (const old of [r.original, r.teamCopy]) {
      if (old && old !== retained) await ctx.storage.delete(old);
    }
    await ctx.db.patch("receipts", id, {
      original: copy ? undefined : retained, teamCopy: copy ?? undefined,
      originalName: "receipt" + EXTENSION_FOR_MIME[mime], originalMimeType: mime,
      originalEncoding: undefined, excerpt: undefined, messageId: String(retained),
    });
    await logAudit(ctx, actorFields(actor), {
      action: "update", entityType: "system", entityId: id,
      change: { field: "team receipt", from: r.teamCopy ? "shared" : "private", to: copy ? "shared" : "private" },
    });
  },
});

export const teamCopies = query({
  args: {},
  handler: async (ctx) => {
    await requireWriter(ctx);
    const copies = await ctx.db.query("receipts")
      .withIndex("by_team_copy", q => q.gt("teamCopy", undefined)).collect();
    return copies.filter(r => r.status === "linked" && r.source === "upload" && r.teamCopy)
      .map(r => ({ _id: r._id, date: r.date, total: r.total, expenseId: r.expenseId, depositId: r.depositId }))
      .sort((a, b) => b.date.localeCompare(a.date));
  },
});

// The HTTP download checks the current role on every request. Never mint a public storage URL.
export const downloadFile = internalQuery({
  args: { id: v.string(), team: v.optional(v.boolean()) },
  handler: async (ctx, { id, team }) => {
    const role = (await getActor(ctx))?.role;
    if (role !== "admin" && !(team && role === "student")) return null;
    const key = ctx.db.normalizeId("receipts", id);
    if (!key) return null;
    const r = await ctx.db.get("receipts", key);
    if (!r) return null;
    if (team || r.teamCopy) {
      if (!r.teamCopy || r.teamCopy === r.original || r.status !== "linked" || r.source !== "upload") return null;
      const mimeType = (await ctx.db.system.get("_storage", r.teamCopy))?.contentType;
      if (mimeType !== "application/pdf" && mimeType !== "image/jpeg") return null;
      return { storageId: r.teamCopy, filename: "receipt" + EXTENSION_FOR_MIME[mimeType],
        mimeType, encoding: undefined, isUpload: true };
    }
    if (!r.original) return null;
    const isUpload = (r.source ?? "gmail") === "upload";
    return {
      storageId: r.original,
      filename: isUpload ? (r.originalName ?? "receipt") : "receipt.eml",
      mimeType: isUpload ? (r.originalMimeType ?? "application/octet-stream") : "application/octet-stream",
      encoding: r.originalEncoding,
      isUpload,
    };
  },
});

const payment = {
  total: v.number(),
  date: v.string(),
  account: v.union(accountKeyValidator, v.literal("none")),
  orderNumber: v.optional(v.string()),
  expectedDeliveryDate: v.optional(v.string()),
};
const decision = v.union(
  v.object({ kind: v.literal("document"), orderId: v.id("purchaseOrders") }),
  v.object({ kind: v.literal("order"), orderId: v.id("purchaseOrders"), cents: v.number(), date: v.string() }),
  v.object({ kind: v.literal("dismiss") }),
  v.object({ kind: v.literal("bank"), transactionId: v.string() }),
  v.object({ kind: v.literal("attach"), expenseId: v.id("expenses") }),
  v.object({ kind: v.literal("purchase"), expenseId: v.id("expenses"), ...payment }),
  v.object({
    kind: v.literal("create"),
    title: v.string(),
    vendor: v.string(),
    seasonId: v.id("seasons"),
    category: expenseCategoryValidator,
    ...payment,
  }),
);

export const review = mutation({
  args: { id: v.id("receipts"), decision },
  handler: async (ctx, { id, decision: d }) => {
    const actor = await requireAdmin(ctx);
    const r = await ctx.db.get("receipts", id);
    if (r?.status !== "pending")
      throw new ConvexError("This receipt has already been reviewed or removed.");
    const now = Date.now();
    let expenseId = "expenseId" in d ? d.expenseId : undefined;
    let purchaseOrderId = d.kind === "order" ? d.orderId : undefined;
    if (d.kind === "document") return await documentOrder(ctx, actor, r, d.orderId);
    if (d.kind === "order") {
      if (r.shipping) throw new ConvexError("Shipping notices cannot record payments.");
      expenseId = await settleOrder(ctx, actor, d.orderId, d);
    }
    if (d.kind === "bank" && !d.transactionId.trim()) throw new ConvexError("Choose a bank charge.");
    if (d.kind === "attach") {
      await assertRef(ctx, "expenses", d.expenseId);
      purchaseOrderId = (await ctx.db.get("expenses", d.expenseId))?.purchaseOrderId;
    }
    if (d.kind === "purchase" || d.kind === "create") {
      if (r.shipping) throw new ConvexError("Attach shipping updates to an existing purchase.");
      const day = Date.parse(d.date + "T12:00:00Z");
      if (
        !isValidIsoDay(d.date) ||
        !Number.isFinite(d.total) ||
        d.total <= 0 ||
        !Number.isSafeInteger(Math.round(d.total * 100)) ||
        Math.round(d.total * 100) / 100 !== d.total
      )
        throw new ConvexError("Enter a valid date and USD amount.");
      if (d.expectedDeliveryDate && !isValidIsoDay(d.expectedDeliveryDate)) {
        throw new ConvexError("Enter a valid expected delivery date.");
      }
      const key = d.account;
      const account =
        key === "none"
          ? null
          : await ctx.db
              .query("accounts")
              .withIndex("by_key", (q) => q.eq("key", key))
              .unique();
      if (key !== "none" && !account) throw new ConvexError("Verify the paying account in Admin first.");
      const paid = {
        status: "purchased" as const,
        finalPaidAmount: d.total,
        date: d.date,
        accountId: account?._id,
        purchasedAt: day,
        updatedAt: now,
      };
      if (d.kind === "purchase") {
        const e = await ctx.db.get("expenses", d.expenseId);
        if (
          e?.status !== "approved" || e.purchaseOrderId ||
          e.currency !== "USD" ||
          e.paymentMethod === "personal_reimbursement"
        )
          throw new ConvexError("Choose an approved USD purchase request.");
        await ctx.db.patch("expenses", e._id, {
          ...paid,
          orderNumber: d.orderNumber || e.orderNumber,
          expectedDeliveryDate: d.expectedDeliveryDate || e.expectedDeliveryDate,
          paymentMethod:
            e.paymentMethod === "hcb_card" && key !== "hcb_bank" ? undefined : e.paymentMethod,
          deliveryStatus: e.deliveryStatus ?? "ordered",
        });
        await notifyExpense(ctx, actor._id, e._id, "purchased", e.status);
      } else {
        await assertRef(ctx, "seasons", d.seasonId);
        if (!d.title.trim() || !d.vendor.trim())
          throw new ConvexError("Enter a public item title and vendor.");
        if (d.orderNumber) {
          const order = await ctx.db.query("purchaseOrders").withIndex("by_reference", q =>
            q.eq("referenceKey", vendorReference(d.vendor, d.orderNumber!))).first();
          if (order) throw new ConvexError("This checkout is already in Purchasing. Choose its order or expense.");
        }
        expenseId = await ctx.db.insert("expenses", {
          ...paid,
          title: d.title.trim(),
          vendor: d.vendor.trim(),
          amount: d.total,
          currency: "USD",
          category: d.category,
          requesterId: actor._id,
          seasonId: d.seasonId,
          orderNumber: d.orderNumber,
          expectedDeliveryDate: d.expectedDeliveryDate,
          deliveryStatus: "ordered",
        });
      }
    }
    await ctx.db.patch("receipts", id, {
      status: d.kind === "dismiss" ? "dismissed" : "linked",
      purchaseOrderId,
      expenseId,
      hcbTransactionId: d.kind === "bank" ? d.transactionId : undefined,
      reviewedById: actor._id,
      reviewedAt: now,
    });
    await logAudit(ctx, actorFields(actor), {
      action: d.kind === "create" ? "create" : "update",
      entityType: "system",
      entityId: expenseId ?? id,
      change: { field: "receipt review", from: "pending", to: d.kind },
    });
  },
});
