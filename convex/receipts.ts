import { notifyExpense } from "./notifications";
import { v, ConvexError } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { actorFields, getActor, requireAdmin } from "./auth";
import { assertRef, logAudit } from "./lib";
import {
  accountKeyValidator,
  expenseCategoryValidator,
  receiptFields,
  receiptStatus,
} from "./validators";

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
    if (existing) {
      if (receipt.original && receipt.original !== existing.original)
        await ctx.storage.delete(receipt.original);
      return existing._id;
    }
    return await ctx.db.insert("receipts", { ...receipt, status: "pending" });
  },
});

export const list = query({
  args: {
    status: receiptStatus,
    paginationOpts: paginationOptsValidator,
    expense: v.optional(v.string()),
    bank: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const rows = ctx.db.query("receipts");
    const expenseId = args.expense && ctx.db.normalizeId("expenses", args.expense);
    if (args.expense && !expenseId) throw new ConvexError("Invalid expense.");
    const filtered = expenseId
      ? rows.withIndex("by_expense", (q) => q.eq("expenseId", expenseId))
      : args.bank
        ? rows.withIndex("by_charge", (q) => q.eq("hcbTransactionId", args.bank))
        : rows.withIndex("by_status", (q) => q.eq("status", args.status));
    const result = await filtered.order("desc").paginate(args.paginationOpts);
    return {
      ...result,
      page: result.page.map((r) => ({
        _id: r._id,
        subject: r.subject,
        vendor: r.vendor,
        date: r.date,
        total: r.total,
        orderNumber: r.orderNumber,
        shipping: r.shipping,
        status: r.status,
        expenseId: r.expenseId,
        hcbTransactionId: r.hcbTransactionId,
      })),
    };
  },
});

export const detail = query({
  args: { id: v.id("receipts") },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const r = await ctx.db.get("receipts", id);
    if (!r) throw new ConvexError("Receipt no longer exists.");
    const related = r.orderNumber
      ? await ctx.db
          .query("receipts")
          .withIndex("by_order", (q) =>
            q.eq("mailbox", r.mailbox).eq("orderNumber", r.orderNumber).eq("status", "linked"),
          )
          .collect()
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
      (p) => p.vendor && p.vendor.toLowerCase() === r.vendor.toLowerCase(),
    );
    const matches = [
      ...sameOrder,
      ...thread.filter((p) => !p.orderNumber || !r.orderNumber || r.orderNumber === p.orderNumber),
    ];
    return {
      matches: matches.map((p) => ({ expenseId: p.expenseId, bankId: p.hcbTransactionId })),
      excerpt: r.excerpt,
      attachments: r.attachments,
      archived: !!r.original,
      notice: r.notice,
      gmailUrl: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(r.mailbox)}#all/${encodeURIComponent(r.threadId ?? r.messageId)}`,
    };
  },
});

// The HTTP download checks the current role on every request. Never mint a public storage URL.
export const downloadFile = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    if ((await getActor(ctx))?.role !== "admin") return null;
    const key = ctx.db.normalizeId("receipts", id);
    return key ? ((await ctx.db.get("receipts", key))?.original ?? null) : null;
  },
});

const payment = {
  total: v.number(),
  date: v.string(),
  account: v.union(accountKeyValidator, v.literal("none")),
  orderNumber: v.optional(v.string()),
};
const decision = v.union(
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
    if (d.kind === "bank" && !d.transactionId.trim()) throw new ConvexError("Choose a bank charge.");
    if (d.kind === "attach") await assertRef(ctx, "expenses", d.expenseId);
    if (d.kind === "purchase" || d.kind === "create") {
      if (r.shipping) throw new ConvexError("Attach shipping updates to an existing purchase.");
      const day = Date.parse(d.date + "T12:00:00Z");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
        !Number.isFinite(day) ||
        new Date(day).toISOString().slice(0, 10) !== d.date ||
        !Number.isFinite(d.total) ||
        d.total <= 0 ||
        !Number.isSafeInteger(Math.round(d.total * 100)) ||
        Math.round(d.total * 100) / 100 !== d.total
      )
        throw new ConvexError("Enter a valid date and USD amount.");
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
          e?.status !== "approved" ||
          e.currency !== "USD" ||
          e.paymentMethod === "personal_reimbursement"
        )
          throw new ConvexError("Choose an approved USD purchase request.");
        await ctx.db.patch("expenses", e._id, {
          ...paid,
          orderNumber: d.orderNumber || e.orderNumber,
          paymentMethod:
            e.paymentMethod === "hcb_card" && key !== "hcb_bank" ? undefined : e.paymentMethod,
          deliveryStatus: e.deliveryStatus ?? "ordered",
        });
        await notifyExpense(ctx, actor._id, e._id, "purchased", e.status);
      } else {
        await assertRef(ctx, "seasons", d.seasonId);
        if (!d.title.trim() || !d.vendor.trim())
          throw new ConvexError("Enter a public item title and vendor.");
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
          deliveryStatus: "ordered",
        });
      }
    }
    await ctx.db.patch("receipts", id, {
      status: d.kind === "dismiss" ? "dismissed" : "linked",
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
