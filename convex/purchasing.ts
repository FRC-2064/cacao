import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { getActor, requireAdmin, requireWriter, resolveNames } from "./auth";
import { assertRef, logAudit } from "./lib";
import { accountKeyValidator, purchaseFields } from "./validators";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ConvexError(message);
}

function text(s: string, limit = 160) {
  const value = s.trim();
  check(value && value.length <= limit, `Enter between 1 and ${limit} characters.`);
  return value;
}

function day(value: string) {
  const date = new Date(value);
  check(Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value, "Enter a valid date.");
  return value;
}

const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
export const vendorReference = (vendor: string, reference: string) =>
  JSON.stringify([key(vendor), key(reference)]);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const requestRef = { id: v.id("purchaseRequests"), version: v.number() };

async function current(ctx: MutationCtx, ref: { id: Id<"purchaseRequests">; version: number }) {
  const r = await ctx.db.get("purchaseRequests", ref.id);
  check(r && r.version === ref.version, "This request has changed. Reopen it and try again.");
  return r;
}

async function remaining(ctx: MutationCtx, r: Doc<"purchaseRequests">) {
  const lines = await ctx.db
    .query("purchaseLines")
    .withIndex("by_request", (q) => q.eq("requestId", r._id))
    .collect();
  return r.quantity - lines.reduce((n, line) => n + line.quantity, 0);
}

async function audit(
  ctx: MutationCtx,
  userId: Id<"users">,
  entityId: string,
  field: string,
  from: string,
  to: string,
) {
  await logAudit(
    ctx,
    { userId },
    {
      entityType: "system",
      entityId,
      action: from ? "update" : "create",
      change: { field, from, to },
    },
  );
}

async function notify(ctx: MutationCtx, actorId: Id<"users">, ids: Id<"users">[], review = false) {
  if (!(await ctx.db.query("pushKeys").first())) return;
  await ctx.scheduler.runAfter(0, internal.webPush.send, {
    event: { type: "purchasing", actorId, requesterIds: [...new Set(ids)], review },
  });
}

// Keep the all-season reservations together with their allocations. Filtering by the
// season picker here would make the projected balance depend on the current page.
export const list = query({
  args: {},
  handler: async (ctx) => {
    const [actor, requests, orders, lines, accounts] = await Promise.all([
      getActor(ctx),
      ctx.db.query("purchaseRequests").order("desc").collect(),
      ctx.db.query("purchaseOrders").order("desc").collect(),
      ctx.db.query("purchaseLines").collect(),
      ctx.db.query("accounts").collect(),
    ]);
    const member = actor && actor.role !== "viewer";
    const names = member
      ? await resolveNames(ctx, [
          ...requests.flatMap((r) => [r.requesterId, r.buyerId]),
          ...orders.map((o) => o.buyerId),
        ])
      : undefined;
    // Recompute from the actual documents so deleting an upload reopens the
    // paperwork. A carrier notice alone never proves a purchase. Only mentors
    // see whether a receipt exists, just as in expenses.list.
    const documentedOrders = new Set<Id<"purchaseOrders">>();
    const documentedExpenses = new Set<Id<"expenses">>();
    if (actor?.role === "admin") {
      const linked = ctx.db.query("receipts").withIndex("by_status", q => q.eq("status", "linked"));
      for await (const receipt of linked) {
        if (receipt.shipping) continue;
        if (receipt.purchaseOrderId) documentedOrders.add(receipt.purchaseOrderId);
        if (receipt.expenseId) documentedExpenses.add(receipt.expenseId);
      }
    }
    function documentation(o: Doc<"purchaseOrders">) {
      if (actor?.role !== "admin" || o.payment === "void") return undefined;
      if (!documentedOrders.has(o._id) && !(o.expenseId && documentedExpenses.has(o.expenseId))) {
        return "missing" as const;
      }
      return o.payment === "paid" ? "reconciled" as const : "linked" as const;
    }
    const keys = new Map(accounts.map((a) => [a._id, a.key]));
    const totals = new Map<Id<"purchaseRequests">, { ordered: number; received: number }>();
    const grouped = new Map<Id<"purchaseOrders">, typeof lines>();
    for (const l of lines) {
      const t = totals.get(l.requestId) ?? { ordered: 0, received: 0 };
      t.ordered += l.quantity;
      t.received += l.received;
      totals.set(l.requestId, t);
      const group = grouped.get(l.orderId) ?? [];
      group.push(l);
      grouped.set(l.orderId, group);
    }
    return {
      requests: requests.map((r) => ({
        _id: r._id,
        version: r.version,
        title: r.title,
        vendor: r.vendor,
        quantity: r.quantity,
        unitCents: r.unitCents,
        category: r.category,
        seasonId: r.seasonId,
        status: r.status,
        neededBy: r.neededBy,
        subsystem: r.subsystem,
        partNumber: r.partNumber,
        purpose: member ? r.purpose : undefined,
        itemLink: member ? r.itemLink : undefined,
        reason: member ? r.reason : undefined,
        mine: actor?._id === r.requesterId,
        requesterName: names?.get(r.requesterId),
        claimed: !!r.buyerId,
        claimedByMe: !!actor && actor._id === r.buyerId,
        buyerName: r.buyerId && names?.get(r.buyerId),
        account: r.accountId && keys.get(r.accountId),
        grantId: r.grantId,
        ordered: totals.get(r._id)?.ordered ?? 0,
        received: totals.get(r._id)?.received ?? 0,
      })),
      orders: orders.map((o) => ({
        _id: o._id,
        seasonId: o.seasonId,
        vendor: o.vendor,
        account: keys.get(o.accountId)!,
        reference: actor?.role === "admin" ? o.reference : undefined,
        expected: o.expected,
        estimateCents: o.estimateCents,
        totalCents: o.totalCents,
        cancelledCents: o.cancelledCents ?? 0,
        payment: o.payment,
        documentation: documentation(o),
        expenseId: o.expenseId,
        boughtByMe: actor?.role === "admin" && actor._id === o.buyerId,
        buyerName: names?.get(o.buyerId),
        lines: (grouped.get(o._id) ?? []).map((l) => ({
          cancelled: l.cancelled ?? 0,
          _id: l._id,
          requestId: l.requestId,
          quantity: l.quantity,
          received: l.received,
        })),
      })),
    };
  },
});

export const submit = mutation({
  args: { ...purchaseFields, edit: v.optional(v.object(requestRef)) },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    await assertRef(ctx, "seasons", a.seasonId);
    check(
      positive(a.quantity) && positive(a.unitCents) && positive(a.quantity * a.unitCents),
      "Enter a whole quantity and a positive unit price.",
    );
    if (a.itemLink) {
      let url;
      try {
        url = new URL(a.itemLink);
      } catch {
        throw new ConvexError("Enter a valid product URL.");
      }
      check(
        url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password,
        "Enter a public product URL.",
      );
    }
    const fields = {
      seasonId: a.seasonId,
      category: a.category,
      title: text(a.title),
      vendor: text(a.vendor),
      purpose: text(a.purpose, 600),
      neededBy: day(a.neededBy),
      quantity: a.quantity,
      unitCents: a.unitCents,
      partNumber: a.partNumber ? text(a.partNumber) : undefined,
      subsystem: a.subsystem ? text(a.subsystem) : undefined,
      itemLink: a.itemLink ? text(a.itemLink, 2048) : undefined,
    };
    if (a.edit) {
      const r = await current(ctx, a.edit);
      check(
        r.requesterId === actor._id && r.status === "pending",
        "Only your pending requests can be edited.",
      );
      await ctx.db.patch("purchaseRequests", r._id, { ...fields, version: r.version + 1 });
      await audit(
        ctx,
        actor._id,
        r._id,
        "request estimate",
        String(r.quantity * r.unitCents),
        String(a.quantity * a.unitCents),
      );
      return r._id;
    }
    const id = await ctx.db.insert("purchaseRequests", {
      ...fields,
      requesterId: actor._id,
      version: 1,
      status: "pending",
    });
    await audit(ctx, actor._id, id, "request", "", "pending");
    await notify(ctx, actor._id, [], true);
    return id;
  },
});

export const review = mutation({
  args: {
    ...requestRef,
    decision: v.union(
      v.object({
        kind: v.literal("approve"),
        account: accountKeyValidator,
        grantId: v.optional(v.id("grants")),
      }),
      v.object({ kind: v.literal("decline"), reason: v.string() }),
      v.object({ kind: v.literal("cancel"), reason: v.string() }),
    ),
  },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    const r = await current(ctx, a);
    const d = a.decision;
    check(
      actor.role === "admin" ||
        (d.kind === "cancel" && r.status === "pending" && r.requesterId === actor._id),
      "Only mentors can review requests.",
    );
    check(
      r.status === "pending" ||
        (r.status === "approved" && d.kind === "cancel" && (await remaining(ctx, r)) > 0),
      "This request has already been reviewed.",
    );
    const version = r.version + 1;
    if (d.kind === "approve") {
      const account = await ctx.db
        .query("accounts")
        .withIndex("by_key", (q) => q.eq("key", d.account))
        .unique();
      check(account, "Verify the paying account in Admin first.");
      await assertRef(ctx, "grants", d.grantId);
      await ctx.db.patch("purchaseRequests", r._id, {
        version,
        status: "approved",
        accountId: account._id,
        grantId: d.grantId,
        approvedById: actor._id,
        approvedAt: Date.now(),
      });
    } else {
      await ctx.db.patch("purchaseRequests", r._id, {
        version,
        status: d.kind === "decline" ? "declined" : "cancelled",
        reason: text(d.reason, 500),
        buyerId: undefined,
      });
    }
    await audit(ctx, actor._id, r._id, "purchase review", r.status, d.kind);
    await notify(ctx, actor._id, [r.requesterId]);
  },
});

export const claim = mutation({
  args: { ...requestRef, release: v.boolean() },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const r = await current(ctx, a);
    check(r.status === "approved" && (await remaining(ctx, r)) > 0, "Nothing left to order.");
    check(a.release ? !!r.buyerId : !r.buyerId, "The buyer has changed.");
    await ctx.db.patch("purchaseRequests", r._id, {
      buyerId: a.release ? undefined : actor._id,
      version: r.version + 1,
    });
    await audit(
      ctx,
      actor._id,
      r._id,
      "buyer",
      a.release ? "claimed" : "open",
      a.release ? "open" : "claimed",
    );
  },
});

const paymentFields = {
  cents: v.number(),
  date: v.string(),
  existingId: v.optional(v.id("expenses")),
};

// Called by both the order form and receipt inbox, in the same transaction as
// any allocations and receipt link. Only a settled order contributes to spend.
export async function settleOrder(
  ctx: MutationCtx,
  actor: Doc<"users">,
  id: Id<"purchaseOrders">,
  payment: { cents: number; date: string; existingId?: Id<"expenses"> },
) {
  const o = await ctx.db.get("purchaseOrders", id);
  check(
    actor.role === "admin" && o && (o.payment === "personal" || o.payment === "unpaid"),
    "This order cannot be paid again.",
  );
  const personal = o.payment === "personal";
  check(
    positive(payment.cents) && (!personal || payment.cents === o.totalCents),
    "Check the payment amount.",
  );
  const date = day(payment.date);
  const lines = await ctx.db
    .query("purchaseLines")
    .withIndex("by_order", (q) => q.eq("orderId", id))
    .collect();
  const received = lines.every((l) => l.received === l.quantity);
  const now = Date.now();
  const amount = payment.cents / 100;
  const fields = {
    purchaseOrderId: id,
    finalPaidAmount: amount,
    date,
    accountId: o.accountId,
    status: personal ? ("reimbursed" as const) : ("purchased" as const),
    deliveryStatus: received ? ("delivered" as const) : ("ordered" as const),
    expectedDeliveryDate: o.expected,
    updatedAt: now,
    linkedGrantId: o.grantId,
  };
  await assertRef(ctx, "accounts", o.accountId);
  await assertRef(ctx, "grants", o.grantId);
  let expenseId = o.expenseId ?? payment.existingId;
  if (expenseId) {
    const e = await ctx.db.get("expenses", expenseId);
    check(
      e &&
        e.seasonId === o.seasonId &&
        e.currency === "USD" &&
        key(e.vendor) === key(o.vendor) &&
        e.category === o.category &&
        (!e.linkedGrantId || e.linkedGrantId === o.grantId) &&
        (e.finalPaidAmount ?? e.amount) === amount,
      "Choose an expense matching this vendor, season, category and amount.",
    );
    if (personal) {
      check(e.purchaseOrderId === id && e.status === "pending_approval", "Check the reimbursement request.");
      await ctx.db.patch("expenses", expenseId, { ...fields, reimbursedAt: now });
      await notify(ctx, actor._id, [e.requesterId]);
    } else {
      check(
        !e.purchaseOrderId &&
          e.status === "purchased" &&
          e.accountId === o.accountId &&
          e.paymentMethod !== "personal_reimbursement" &&
          (!e.date || e.date === date),
        "Choose an unlinked purchase with the same paying account and date.",
      );
      await ctx.db.patch("expenses", expenseId, fields);
    }
  } else {
    check(!personal, "Link a reimbursement first.");
    const existing = await ctx.db
      .query("expenses")
      .withIndex("by_order_number", (q) => q.eq("orderNumber", o.reference))
      .collect();
    check(
      !existing.some(
        (e) => key(e.vendor) === key(o.vendor) && ["purchased", "reimbursed"].includes(e.status),
      ),
      "This vendor order already has an expense. Link it in Purchasing instead.",
    );
    const account = await ctx.db.get("accounts", o.accountId);
    const first = await ctx.db.get("purchaseRequests", lines[0].requestId);
    expenseId = await ctx.db.insert("expenses", {
      ...fields,
      vendor: o.vendor,
      title: lines.length === 1 && first ? first.title : `${o.vendor} order · ${lines.length} requests`,
      amount: o.estimateCents / 100,
      currency: "USD",
      seasonId: o.seasonId,
      category: o.category,
      requesterId: first?.requesterId ?? actor._id,
      purchaserId: o.buyerId,
      purchasedAt: now,
      paymentMethod:
        account?.key === "hcb_bank" ? "hcb_card" : account?.key === "cash_box" ? "cash" : "other",
      orderNumber: o.reference,
    });
  }
  // An order confirmation may have arrived before payment, or a receipt may have
  // been attached to the expense first. Keep both links aligned on every receipt.
  const documents = ctx.db.query("receipts").withIndex("by_purchase_order", q => q.eq("purchaseOrderId", id));
  for await (const receipt of documents) {
    if (receipt.expenseId !== expenseId) await ctx.db.patch("receipts", receipt._id, { expenseId });
  }
  const expenseDocs = ctx.db.query("receipts").withIndex("by_expense", q => q.eq("expenseId", expenseId));
  for await (const receipt of expenseDocs) {
    if (receipt.purchaseOrderId !== id) await ctx.db.patch("receipts", receipt._id, { purchaseOrderId: id });
  }
  await ctx.db.patch("purchaseOrders", id, { payment: "paid", expenseId, totalCents: payment.cents });
  await audit(ctx, actor._id, id, "payment in cents", String(o.estimateCents), String(payment.cents));
  return expenseId;
}

export const pay = mutation({
  args: { id: v.id("purchaseOrders"), ...paymentFields },
  handler: async (ctx, a) => settleOrder(ctx, await requireAdmin(ctx), a.id, a),
});

export const place = mutation({
  args: {
    items: v.array(v.object({ ...requestRef, quantity: v.number() })),
    reference: v.string(),
    expected: v.optional(v.string()),
    cents: v.number(),
    paidOn: v.optional(v.string()),
    existingId: v.optional(v.id("expenses")),
    reimbursementId: v.optional(v.id("expenses")),
  },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    check(
      a.items.length && new Set(a.items.map((i) => i.id)).size === a.items.length,
      "Select distinct requests.",
    );
    check(positive(a.cents), "Enter a valid total.");
    check(!(a.existingId && !a.paidOn) && !(a.reimbursementId && a.paidOn), "Choose one payment method.");
    const requests = await Promise.all(a.items.map((i) => current(ctx, i)));
    const first = requests[0];
    check(first.accountId, "Approve these requests first.");
    await assertRef(ctx, "accounts", first.accountId);
    await assertRef(ctx, "grants", first.grantId);
    let estimateCents = 0;
    for (const [i, r] of requests.entries()) {
      const qty = a.items[i].quantity;
      check(r.status === "approved" && r.buyerId === actor._id, "Claim every selected request first.");
      check(
        key(r.vendor) === key(first.vendor) &&
          r.accountId === first.accountId &&
          r.seasonId === first.seasonId &&
          r.category === first.category &&
          r.grantId === first.grantId,
        "Combine only matching vendors, seasons, accounts, categories and grants.",
      );
      check(positive(qty) && qty <= (await remaining(ctx, r)), "Check the remaining quantity.");
      estimateCents += qty * r.unitCents;
    }
    check(positive(estimateCents), "Invalid order estimate.");
    const reference = text(a.reference);
    const referenceKey = vendorReference(first.vendor, reference);
    const prior = await ctx.db
      .query("purchaseOrders")
      .withIndex("by_reference", (q) => q.eq("referenceKey", referenceKey))
      .first();
    check(!prior, "This vendor order is already recorded.");
    const id = await ctx.db.insert("purchaseOrders", {
      reference,
      referenceKey,
      vendor: first.vendor,
      buyerId: actor._id,
      seasonId: first.seasonId,
      category: first.category,
      accountId: first.accountId,
      grantId: first.grantId,
      estimateCents,
      expected: a.expected ? day(a.expected) : undefined,
      totalCents: a.cents,
      payment: a.reimbursementId ? "personal" : "unpaid",
      expenseId: a.reimbursementId,
    });
    for (const [i, r] of requests.entries()) {
      await ctx.db.insert("purchaseLines", {
        requestId: r._id,
        orderId: id,
        quantity: a.items[i].quantity,
        received: 0,
      });
      await ctx.db.patch("purchaseRequests", r._id, { buyerId: undefined, version: r.version + 1 });
    }
    if (a.reimbursementId) {
      const e = await ctx.db.get("expenses", a.reimbursementId);
      check(
        e &&
          !e.purchaseOrderId &&
          e.paymentMethod === "personal_reimbursement" &&
          ["pending_approval", "approved"].includes(e.status) &&
          e.currency === "USD" &&
          key(e.vendor) === key(first.vendor) &&
          e.seasonId === first.seasonId &&
          e.category === first.category &&
          (!e.linkedGrantId || e.linkedGrantId === first.grantId) &&
          (e.finalPaidAmount ?? e.amount) === a.cents / 100,
        "Choose a matching open reimbursement.",
      );
      // Held outside ledger matching until repayment. The order now reserves the verified total.
      await ctx.db.patch("expenses", e._id, {
        purchaseOrderId: id,
        status: "pending_approval",
        accountId: undefined,
        approvedById: actor._id,
        approvedAt: Date.now(),
        updatedAt: Date.now(),
      });
      const expenseDocs = ctx.db.query("receipts").withIndex("by_expense", q => q.eq("expenseId", e._id));
      for await (const receipt of expenseDocs) {
        if (receipt.purchaseOrderId !== id) await ctx.db.patch("receipts", receipt._id, { purchaseOrderId: id });
      }
    }
    if (a.paidOn !== undefined) await settleOrder(ctx, actor, id, { ...a, date: a.paidOn });
    await audit(ctx, actor._id, id, "order in cents", String(estimateCents), String(a.cents));
    await notify(
      ctx,
      actor._id,
      requests.map((r) => r.requesterId),
    );
    return id;
  },
});

async function syncDelivery(ctx: MutationCtx, order: Doc<"purchaseOrders">) {
  if (!order.expenseId) return;
  const lines = await ctx.db
    .query("purchaseLines")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .collect();
  const done = lines.every((l) => l.received === l.quantity);
  await ctx.db.patch("expenses", order.expenseId, {
    deliveryStatus: done ? "delivered" : "ordered",
    receivedAt: done ? Date.now() : undefined,
    updatedAt: Date.now(),
  });
}

// A vendor cancellation is independent of a refund. Shorten the active
// allocation, retaining the original quantity as quantity + cancelled.
export const cancelRemainder = mutation({
  args: { id: v.id("purchaseLines"), previous: v.number(), reason: v.string() },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const l = await ctx.db.get("purchaseLines", a.id);
    check(l && l.received === a.previous && l.quantity > l.received, "Check the remaining units again.");
    const order = await ctx.db.get("purchaseOrders", l.orderId);
    const request = await ctx.db.get("purchaseRequests", l.requestId);
    check(order && request, "Missing order or request.");
    const cancelled = l.quantity - l.received;
    const cancelledCents = (order.cancelledCents ?? 0) + request.unitCents * cancelled;
    await ctx.db.patch("purchaseLines", l._id, {
      quantity: l.received,
      cancelled: (l.cancelled ?? 0) + cancelled,
      cancellationReason: text(a.reason, 500),
    });
    await ctx.db.patch("purchaseOrders", order._id, {
      cancelledCents,
      payment: order.payment === "unpaid" && cancelledCents === order.estimateCents ? "void" : order.payment,
    });
    await ctx.db.patch("purchaseRequests", request._id, { version: request.version + 1 });
    await syncDelivery(ctx, order);
    await audit(ctx, actor._id, l._id, "vendor cancellation", String(l.quantity), String(l.received));
    await notify(ctx, actor._id, [request.requesterId]);
  },
});

export const receive = mutation({
  args: { id: v.id("purchaseLines"), previous: v.number(), received: v.number() },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    const line = await ctx.db.get("purchaseLines", a.id);
    check(line && line.received === a.previous, "The received quantity changed. Check again.");
    check(
      Number.isSafeInteger(a.received) &&
        a.received >= 0 &&
        a.received <= line.quantity &&
        a.received !== line.received,
      "Check the received quantity.",
    );
    check(a.received > line.received || actor.role === "admin", "Only mentors can reverse deliveries.");
    await ctx.db.patch("purchaseLines", a.id, { received: a.received });
    const order = await ctx.db.get("purchaseOrders", line.orderId);
    if (order) await syncDelivery(ctx, order);
    await audit(ctx, actor._id, a.id, "received units", String(line.received), String(a.received));
    const r = await ctx.db.get("purchaseRequests", line.requestId);
    if (r) await notify(ctx, actor._id, [r.requesterId]);
  },
});

// Fix a transcription mistake without detaching receipts or creating a second
// payment. The old values are also the optimistic concurrency check.
export const correctPayment = mutation({
  args: {
    id: v.id("purchaseOrders"),
    previousCents: v.number(),
    previousDate: v.string(),
    cents: v.number(),
    date: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const o = await ctx.db.get("purchaseOrders", a.id);
    check(o?.payment === "paid" && o.expenseId, "Choose a settled order.");
    const e = await ctx.db.get("expenses", o.expenseId);
    check(
      e?.purchaseOrderId === a.id && e.date === a.previousDate && o.totalCents === a.previousCents,
      "Payment has changed. Reopen the order.",
    );
    check(positive(a.cents), "Enter a valid payment.");
    const date = day(a.date);
    await ctx.db.patch("expenses", e._id, { date, finalPaidAmount: a.cents / 100, updatedAt: Date.now() });
    await ctx.db.patch("purchaseOrders", a.id, { totalCents: a.cents });
    await audit(
      ctx,
      actor._id,
      a.id,
      "payment date and cents",
      `${e.date} · ${o.totalCents}`,
      `${date} · ${a.cents}`,
    );
  },
});
