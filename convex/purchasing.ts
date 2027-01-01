import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { displayName, getActor, requireAdmin, requireWriter, resolveNames } from "./auth";
import { assertRef, logAudit } from "./lib";
import { insertUploadedReceipt } from "./receipts";
import {
  accountKeyValidator,
  expenseCategoryValidator,
  purchaseFields,
  receiptUploadValidator,
  vendorAccountStatusValidator,
  vendorQuickOrderFormatValidator,
  vendorTaxExemptStatusValidator,
} from "./validators";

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

function publicUrl(raw: string | undefined, message = "Enter a valid URL.") {
  if (!raw?.trim()) return undefined;
  const value = text(raw, 2048);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConvexError(message);
  }
  check(["http:", "https:"].includes(url.protocol) && !url.username && !url.password, message);
  return value;
}

async function vendorLookupMap(ctx: MutationCtx) {
  const vendors = await ctx.db.query("purchaseVendors").collect();
  const byAlias = new Map<string, string>();
  for (const v of vendors) {
    byAlias.set(v.normalizedKey, v.name);
    for (const alias of v.aliases) {
      const k = key(alias);
      if (k && !byAlias.has(k)) byAlias.set(k, v.name);
    }
  }
  return byAlias;
}

function canonicalVendor(raw: string, byAlias: Map<string, string>) {
  const clean = text(raw);
  return byAlias.get(key(clean)) ?? clean;
}

// For comparing stored names: never throws on an old or blank one.
const vendorKey = (raw: string, byAlias: Map<string, string>) => key(byAlias.get(key(raw)) ?? raw);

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

async function payingAccount(ctx: MutationCtx, accountKey: Infer<typeof accountKeyValidator>) {
  const account = await ctx.db
    .query("accounts")
    .withIndex("by_key", (q) => q.eq("key", accountKey))
    .unique();
  check(account, "Verify the paying account in Admin first.");
  return account;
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
    const [actor, requests, orders, lines, accounts, projects, vendors] = await Promise.all([
      getActor(ctx),
      ctx.db.query("purchaseRequests").order("desc").collect(),
      ctx.db.query("purchaseOrders").order("desc").collect(),
      ctx.db.query("purchaseLines").collect(),
      ctx.db.query("accounts").collect(),
      ctx.db.query("purchaseProjects").order("desc").collect(),
      ctx.db.query("purchaseVendors").collect(),
    ]);
    const member = actor && actor.role !== "viewer";
    const names = member
      ? await resolveNames(ctx, [
          ...requests.flatMap((r) => [r.requesterId, r.buyerId]),
          ...orders.flatMap((o) => [o.buyerId, o.payerChange?.payerId, o.payerChange?.requestedById]),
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
        projectId: r.projectId,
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
        payerChange: actor?.role === "admin" && o.payerChange
          ? {
              requestedAt: o.payerChange.requestedAt,
              payerName: names?.get(o.payerChange.payerId),
              requestedByName: names?.get(o.payerChange.requestedById),
              mine: o.payerChange.requestedById === actor._id,
            }
          : undefined,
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
      projects: projects.map((p) => ({
        _id: p._id,
        name: p.name,
        seasonId: p.seasonId,
        category: p.category,
        description: member ? p.description : undefined,
        neededBy: p.neededBy,
        archived: p.archived,
        updatedAt: p.updatedAt,
      })),
      vendors: vendors
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((v) => ({
          _id: v._id,
          name: v.name,
          aliases: v.aliases,
          website: v.website,
          quickOrderUrl: v.quickOrderUrl,
          quickOrderFormat: v.quickOrderFormat,
          accountStatus: v.accountStatus,
          accountEmail: member ? v.accountEmail : undefined,
          accountNumber: member ? v.accountNumber : undefined,
          taxExemptStatus: v.taxExemptStatus,
          taxExemptExpires: v.taxExemptExpires,
          taxExemptNotes: member ? v.taxExemptNotes : undefined,
          notes: member ? v.notes : undefined,
          updatedAt: v.updatedAt,
        })),
    };
  },
});

export const submit = mutation({
  args: { ...purchaseFields, edit: v.optional(v.object(requestRef)) },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    await assertRef(ctx, "seasons", a.seasonId);
    if (a.projectId) {
      const project = await ctx.db.get("purchaseProjects", a.projectId);
      check(project && project.seasonId === a.seasonId, "Choose a project in the same season.");
    }
    check(
      positive(a.quantity) && positive(a.unitCents) && positive(a.quantity * a.unitCents),
      "Enter a whole quantity and a positive unit price.",
    );
    const byAlias = await vendorLookupMap(ctx);
    const fields = {
      seasonId: a.seasonId,
      category: a.category,
      title: text(a.title),
      vendor: canonicalVendor(a.vendor, byAlias),
      purpose: text(a.purpose, 600),
      neededBy: day(a.neededBy),
      quantity: a.quantity,
      unitCents: a.unitCents,
      partNumber: a.partNumber ? text(a.partNumber) : undefined,
      subsystem: a.subsystem ? text(a.subsystem) : undefined,
      itemLink: publicUrl(a.itemLink, "Enter a valid public product URL."),
      projectId: a.projectId,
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

export const saveProject = mutation({
  args: {
    id: v.optional(v.id("purchaseProjects")),
    name: v.string(),
    seasonId: v.id("seasons"),
    category: expenseCategoryValidator,
    description: v.optional(v.string()),
    neededBy: v.optional(v.string()),
    archived: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    await assertRef(ctx, "seasons", a.seasonId);
    const name = text(a.name, 120);
    const normalizedKey = key(name);
    const description = a.description?.trim() ? text(a.description, 600) : undefined;
    const neededBy = a.neededBy?.trim() ? day(a.neededBy.trim()) : undefined;
    const conflict = await ctx.db
      .query("purchaseProjects")
      .withIndex("by_season_key", (q) => q.eq("seasonId", a.seasonId).eq("normalizedKey", normalizedKey))
      .first();
    check(!conflict || conflict._id === a.id, "A project with this name already exists in this season.");
    const now = Date.now();
    if (a.id) {
      const existing = await ctx.db.get("purchaseProjects", a.id);
      check(existing, "Project not found.");
      await ctx.db.patch("purchaseProjects", a.id, {
        name,
        normalizedKey,
        seasonId: a.seasonId,
        category: a.category,
        description,
        neededBy,
        archived: a.archived ?? existing.archived,
        updatedAt: now,
      });
      await audit(ctx, actor._id, a.id, "purchase project", existing.name, name);
      return a.id;
    }
    const id = await ctx.db.insert("purchaseProjects", {
      name,
      normalizedKey,
      seasonId: a.seasonId,
      category: a.category,
      description,
      neededBy,
      archived: a.archived ?? false,
      createdById: actor._id,
      updatedAt: now,
    });
    await audit(ctx, actor._id, id, "purchase project", "", name);
    return id;
  },
});

export const submitBatch = mutation({
  args: {
    seasonId: v.id("seasons"),
    category: expenseCategoryValidator,
    purpose: v.string(),
    neededBy: v.string(),
    subsystem: v.optional(v.string()),
    projectId: v.optional(v.id("purchaseProjects")),
    newProjectName: v.optional(v.string()),
    items: v.array(
      v.object({
        title: v.string(),
        vendor: v.string(),
        quantity: v.number(),
        unitCents: v.number(),
        partNumber: v.optional(v.string()),
        itemLink: v.optional(v.string()),
        subsystem: v.optional(v.string()),
        purpose: v.optional(v.string()),
        neededBy: v.optional(v.string()),
        category: v.optional(expenseCategoryValidator),
      }),
    ),
  },
  handler: async (ctx, a) => {
    const actor = await requireWriter(ctx);
    await assertRef(ctx, "seasons", a.seasonId);
    check(a.items.length >= 1 && a.items.length <= 50, "Add between 1 and 50 items per request.");
    const sharedPurpose = text(a.purpose, 600);
    const sharedNeededBy = day(a.neededBy);
    const sharedSubsystem = a.subsystem?.trim() ? text(a.subsystem) : undefined;
    let projectId = a.projectId;
    if (projectId) {
      const project = await ctx.db.get("purchaseProjects", projectId);
      check(project && project.seasonId === a.seasonId, "Choose a project in the same season.");
    } else if (a.newProjectName?.trim()) {
      const name = text(a.newProjectName, 120);
      const normalizedKey = key(name);
      const existing = await ctx.db
        .query("purchaseProjects")
        .withIndex("by_season_key", (q) => q.eq("seasonId", a.seasonId).eq("normalizedKey", normalizedKey))
        .first();
      if (existing) {
        projectId = existing._id;
        if (existing.archived) {
          await ctx.db.patch("purchaseProjects", existing._id, { archived: false, updatedAt: Date.now() });
        }
      } else {
        projectId = await ctx.db.insert("purchaseProjects", {
          name,
          normalizedKey,
          seasonId: a.seasonId,
          category: a.category,
          description: sharedPurpose,
          neededBy: sharedNeededBy,
          archived: false,
          createdById: actor._id,
          updatedAt: Date.now(),
        });
        await audit(ctx, actor._id, projectId, "purchase project", "", name);
      }
    }
    const byAlias = await vendorLookupMap(ctx);
    const ids: Id<"purchaseRequests">[] = [];
    for (const item of a.items) {
      check(
        positive(item.quantity) && positive(item.unitCents) && positive(item.quantity * item.unitCents),
        "Enter a whole quantity and a positive unit price for every item.",
      );
      const id = await ctx.db.insert("purchaseRequests", {
        seasonId: a.seasonId,
        category: item.category ?? a.category,
        title: text(item.title),
        vendor: canonicalVendor(item.vendor, byAlias),
        purpose: item.purpose?.trim() ? text(item.purpose, 600) : sharedPurpose,
        neededBy: item.neededBy?.trim() ? day(item.neededBy.trim()) : sharedNeededBy,
        quantity: item.quantity,
        unitCents: item.unitCents,
        partNumber: item.partNumber?.trim() ? text(item.partNumber) : undefined,
        subsystem: item.subsystem?.trim() ? text(item.subsystem) : sharedSubsystem,
        itemLink: publicUrl(item.itemLink, "Enter a valid public product URL."),
        projectId,
        requesterId: actor._id,
        version: 1,
        status: "pending",
      });
      ids.push(id);
    }
    await audit(ctx, actor._id, projectId ?? ids[0], "request batch", "", `${ids.length} items`);
    await notify(ctx, actor._id, [], true);
    return { projectId, requestIds: ids };
  },
});

export const approveBatch = mutation({
  args: {
    items: v.array(v.object(requestRef)),
    account: accountKeyValidator,
    grantId: v.optional(v.id("grants")),
  },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    check(a.items.length >= 1 && a.items.length <= 50, "Select between 1 and 50 requests to approve.");
    check(new Set(a.items.map((i) => i.id)).size === a.items.length, "Select distinct requests.");
    const account = await payingAccount(ctx, a.account);
    await assertRef(ctx, "grants", a.grantId);
    const requests = await Promise.all(a.items.map((i) => current(ctx, i)));
    const now = Date.now();
    for (const r of requests) {
      check(r.status === "pending", "Only pending requests can be approved.");
    }
    for (const r of requests) {
      await ctx.db.patch("purchaseRequests", r._id, {
        version: r.version + 1,
        status: "approved",
        accountId: account._id,
        grantId: a.grantId,
        approvedById: actor._id,
        approvedAt: now,
      });
      await audit(ctx, actor._id, r._id, "purchase review", "pending", "approve");
    }
    await notify(
      ctx,
      actor._id,
      requests.map((r) => r.requesterId),
    );
  },
});

export const claimBatch = mutation({
  args: {
    items: v.array(v.object(requestRef)),
    release: v.boolean(),
  },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    check(a.items.length >= 1 && a.items.length <= 50, "Select between 1 and 50 requests.");
    check(new Set(a.items.map((i) => i.id)).size === a.items.length, "Select distinct requests.");
    const requests = await Promise.all(a.items.map((i) => current(ctx, i)));
    for (const r of requests) {
      check(r.status === "approved" && (await remaining(ctx, r)) > 0, "Nothing left to order.");
      check(a.release ? !!r.buyerId : !r.buyerId, "A buyer has changed. Refresh and try again.");
    }
    for (const r of requests) {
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
    }
  },
});

export const saveVendor = mutation({
  args: {
    id: v.optional(v.id("purchaseVendors")),
    name: v.string(),
    aliases: v.array(v.string()),
    website: v.optional(v.string()),
    quickOrderUrl: v.optional(v.string()),
    quickOrderFormat: vendorQuickOrderFormatValidator,
    accountStatus: vendorAccountStatusValidator,
    accountEmail: v.optional(v.string()),
    accountNumber: v.optional(v.string()),
    taxExemptStatus: vendorTaxExemptStatusValidator,
    taxExemptExpires: v.optional(v.string()),
    taxExemptNotes: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const name = text(a.name, 120);
    const normalizedKey = key(name);
    const aliasSeen = new Set<string>([normalizedKey]);
    const aliases: string[] = [];
    for (const raw of a.aliases) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      check(cleaned.length <= 120, "Alias is too long.");
      const k = key(cleaned);
      if (aliasSeen.has(k)) continue;
      aliasSeen.add(k);
      aliases.push(cleaned);
    }
    const existingVendors = await ctx.db.query("purchaseVendors").collect();
    for (const other of existingVendors) {
      if (other._id === a.id) continue;
      check(other.normalizedKey !== normalizedKey, "A vendor with this name already exists.");
      for (const alias of aliases) {
        const k = key(alias);
        check(
          other.normalizedKey !== k && !other.aliases.some((oa) => key(oa) === k),
          `Alias "${alias}" is already used by ${other.name}.`,
        );
      }
      check(
        !other.aliases.some((oa) => key(oa) === normalizedKey),
        `"${name}" is already an alias on ${other.name}.`,
      );
    }
    const fields = {
      name,
      normalizedKey,
      aliases,
      website: publicUrl(a.website, "Enter a valid vendor website URL."),
      quickOrderUrl: publicUrl(a.quickOrderUrl, "Enter a valid quick-order URL."),
      quickOrderFormat: a.quickOrderFormat,
      accountStatus: a.accountStatus,
      accountEmail: a.accountEmail?.trim() ? text(a.accountEmail, 160) : undefined,
      accountNumber: a.accountNumber?.trim() ? text(a.accountNumber, 120) : undefined,
      taxExemptStatus: a.taxExemptStatus,
      taxExemptExpires: a.taxExemptExpires?.trim() ? day(a.taxExemptExpires.trim()) : undefined,
      taxExemptNotes: a.taxExemptNotes?.trim() ? text(a.taxExemptNotes, 800) : undefined,
      notes: a.notes?.trim() ? text(a.notes, 800) : undefined,
      updatedAt: Date.now(),
      updatedById: actor._id,
    };
    if (a.id) {
      const existing = await ctx.db.get("purchaseVendors", a.id);
      check(existing, "Vendor not found.");
      await ctx.db.patch("purchaseVendors", a.id, fields);
      await audit(ctx, actor._id, a.id, "vendor", existing.name, name);
      return a.id;
    }
    const id = await ctx.db.insert("purchaseVendors", fields);
    await audit(ctx, actor._id, id, "vendor", "", name);
    return id;
  },
});

export const removeVendor = mutation({
  args: { id: v.id("purchaseVendors") },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const existing = await ctx.db.get("purchaseVendors", a.id);
    if (!existing) return;
    await ctx.db.delete("purchaseVendors", a.id);
    await audit(ctx, actor._id, a.id, "vendor", existing.name, "removed");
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
      const account = await payingAccount(ctx, d.account);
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

async function approvedPayer(ctx: MutationCtx, id: Id<"users">) {
  const payer = await ctx.db.get("users", id);
  check(payer && payer.role !== "viewer", "Choose an approved team member who paid.");
  return payer;
}

// Owed to someone, or recorded as paid by the team. An order that has already
// been repaid is neither, so it can never become owed a second time.
async function payerOrder(ctx: MutationCtx, id: Id<"purchaseOrders">) {
  const o = await ctx.db.get("purchaseOrders", id);
  const expense = o?.expenseId && (await ctx.db.get("expenses", o.expenseId));
  check(
    o && expense && (o.payment === "personal" || (o.payment === "paid" && expense.status === "purchased")),
    "Only orders awaiting repayment or paid by the team can change who paid.",
  );
  if (o.payment === "paid") return { o, expense, payerName: "Team account" };
  const payer = await ctx.db.get("users", expense.requesterId);
  return { o, expense, payerName: payer ? displayName(payer) : "Removed member" };
}

async function assertNotSpent(
  ctx: MutationCtx,
  vendor: string,
  reference: string,
  byAlias: Map<string, string>,
) {
  // Typed by hand, so the exact-match index would miss "r-1" against "R-1".
  const existing = await ctx.db.query("expenses").collect();
  check(
    !existing.some(
      (e) =>
        e.orderNumber &&
        key(e.orderNumber) === key(reference) &&
        vendorKey(e.vendor, byAlias) === vendorKey(vendor, byAlias) &&
        ["purchased", "reimbursed"].includes(e.status),
    ),
    "This vendor order already has an expense. Link it in Purchasing instead.",
  );
}

const orderTitle = (vendor: string, count: number, first: Doc<"purchaseRequests"> | null) =>
  count === 1 && first ? first.title : `${vendor} order · ${count} requests`;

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
  check(!o.payerChange, "Review the payer change before recording the repayment.");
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
  const byAlias = await vendorLookupMap(ctx);
  let expenseId = o.expenseId ?? payment.existingId;
  if (expenseId) {
    const e = await ctx.db.get("expenses", expenseId);
    check(
      e &&
        e.seasonId === o.seasonId &&
        e.currency === "USD" &&
        // An expense already on this order was verified when it was linked.
        (e.purchaseOrderId === id || vendorKey(e.vendor, byAlias) === vendorKey(o.vendor, byAlias)) &&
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
    await assertNotSpent(ctx, o.vendor, o.reference, byAlias);
    const account = await ctx.db.get("accounts", o.accountId);
    const first = await ctx.db.get("purchaseRequests", lines[0].requestId);
    expenseId = await ctx.db.insert("expenses", {
      ...fields,
      vendor: o.vendor,
      title: orderTitle(o.vendor, lines.length, first),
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
    personal: v.optional(v.object({ payerId: v.id("users"), date: v.string() })),
    receiptUploads: v.optional(v.array(receiptUploadValidator)),
  },
  handler: async (ctx, { receiptUploads = [], ...a }) => {
    const actor = await requireAdmin(ctx);
    check(receiptUploads.length <= 10, "Attach up to 10 receipts at once.");
    check(
      !receiptUploads.some((u) => u.shipping),
      "Attach a receipt or order confirmation, not a shipping notice.",
    );
    check(
      a.items.length && new Set(a.items.map((i) => i.id)).size === a.items.length,
      "Select distinct requests.",
    );
    check(positive(a.cents), "Enter a valid total.");
    check(
      [a.personal, a.paidOn, a.reimbursementId].filter((m) => m !== undefined).length <= 1 &&
        !(a.existingId && !a.paidOn),
      "Choose one payment method.",
    );
    if (a.personal) {
      await approvedPayer(ctx, a.personal.payerId);
      day(a.personal.date);
    }
    const requests = await Promise.all(a.items.map((i) => current(ctx, i)));
    const first = requests[0];
    check(first.accountId, "Approve these requests first.");
    await assertRef(ctx, "accounts", first.accountId);
    await assertRef(ctx, "grants", first.grantId);
    const byAlias = await vendorLookupMap(ctx);
    const firstVendor = canonicalVendor(first.vendor, byAlias);
    let estimateCents = 0;
    for (const [i, r] of requests.entries()) {
      const qty = a.items[i].quantity;
      check(r.status === "approved" && r.buyerId === actor._id, "Claim every selected request first.");
      check(
        key(canonicalVendor(r.vendor, byAlias)) === key(firstVendor) &&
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
    const referenceKey = vendorReference(firstVendor, reference);
    const prior = await ctx.db
      .query("purchaseOrders")
      .withIndex("by_reference", (q) => q.eq("referenceKey", referenceKey))
      .first();
    check(!prior, "This vendor order is already recorded.");
    if (a.personal) {
      await assertNotSpent(ctx, firstVendor, reference, byAlias);
      const season = await ctx.db
        .query("expenses")
        .withIndex("by_season_id", (q) => q.eq("seasonId", first.seasonId))
        .collect();
      const open = season.filter(
        (e) =>
          !e.purchaseOrderId &&
          ["pending_approval", "approved"].includes(e.status) &&
          vendorKey(e.vendor, byAlias) === key(firstVendor),
      );
      const claims = open.filter(
        (e) =>
          e.paymentMethod === "personal_reimbursement" &&
          e.currency === "USD" &&
          e.category === first.category &&
          (e.finalPaidAmount ?? e.amount) === a.cents / 100,
      );
      check(
        !claims.some((e) => !e.linkedGrantId || e.linkedGrantId === first.grantId),
        "A matching reimbursement already exists. Link it instead.",
      );
      check(
        !claims.length,
        "A matching reimbursement uses a different grant. Correct its grant in Expenses, then link it.",
      );
      check(
        !open.some((e) => e.orderNumber && key(e.orderNumber) === key(reference)),
        "An open expense already has the same order or receipt number. Correct it in Expenses, then link it.",
      );
    }
    const id = await ctx.db.insert("purchaseOrders", {
      reference,
      referenceKey,
      vendor: firstVendor,
      buyerId: actor._id,
      seasonId: first.seasonId,
      category: first.category,
      accountId: first.accountId,
      grantId: first.grantId,
      estimateCents,
      expected: a.expected ? day(a.expected) : undefined,
      totalCents: a.cents,
      payment: a.reimbursementId || a.personal ? "personal" : "unpaid",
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
          key(canonicalVendor(e.vendor, byAlias)) === key(firstVendor) &&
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
    if (a.personal) {
      const now = Date.now();
      // No account until repayment, for the same reason as a linked reimbursement.
      const expenseId = await ctx.db.insert("expenses", {
        purchaseOrderId: id,
        vendor: firstVendor,
        title: orderTitle(firstVendor, requests.length, first),
        amount: a.cents / 100,
        finalPaidAmount: a.cents / 100,
        currency: "USD",
        seasonId: first.seasonId,
        category: first.category,
        linkedGrantId: first.grantId,
        requesterId: a.personal.payerId,
        purchaserId: a.personal.payerId,
        status: "pending_approval",
        paymentMethod: "personal_reimbursement",
        orderNumber: reference,
        date: a.personal.date,
        approvedById: actor._id,
        approvedAt: now,
        updatedAt: now,
      });
      await ctx.db.patch("purchaseOrders", id, { expenseId });
    }
    if (a.paidOn !== undefined) await settleOrder(ctx, actor, id, { ...a, date: a.paidOn });
    const placed = await ctx.db.get("purchaseOrders", id);
    for (const upload of receiptUploads) {
      await insertUploadedReceipt(ctx, actor, upload, {
        status: "linked",
        purchaseOrderId: id,
        expenseId: placed?.expenseId,
        fallbackSubject: orderTitle(firstVendor, requests.length, first),
        fallbackVendor: firstVendor,
        fallbackDate: a.personal?.date ?? a.paidOn,
        // One of several receipts covers only part of the order.
        fallbackTotal: receiptUploads.length === 1 ? a.cents / 100 : undefined,
        fallbackOrderNumber: reference,
      });
    }
    await audit(ctx, actor._id, id, "order in cents", String(estimateCents), String(a.cents));
    await notify(
      ctx,
      actor._id,
      requests.map((r) => r.requesterId),
    );
    return id;
  },
});

// Move the units still to buy. Units already ordered follow their order's account.
export const setRequestAccount = mutation({
  args: { ...requestRef, account: accountKeyValidator },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const r = await current(ctx, a);
    check(r.status === "approved" && (await remaining(ctx, r)) > 0, "Nothing left to order.");
    const account = await payingAccount(ctx, a.account);
    const from = r.accountId && (await ctx.db.get("accounts", r.accountId));
    await ctx.db.patch("purchaseRequests", r._id, { accountId: account._id, version: r.version + 1 });
    await audit(ctx, actor._id, r._id, "account", from ? from.key : "none", account.key);
  },
});

// An order debits its account only once money is recorded as paid, so until then
// moving it moves the reservation. `previous` is the optimistic concurrency check.
export const setOrderAccount = mutation({
  args: { id: v.id("purchaseOrders"), previous: accountKeyValidator, account: accountKeyValidator },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const o = await ctx.db.get("purchaseOrders", a.id);
    check(
      o && (o.payment === "unpaid" || o.payment === "personal"),
      "Only orders that are unpaid or awaiting repayment can change account.",
    );
    const from = await ctx.db.get("accounts", o.accountId);
    check(from?.key === a.previous, "This order has changed. Reopen it and try again.");
    const account = await payingAccount(ctx, a.account);
    const lines = await ctx.db
      .query("purchaseLines")
      .withIndex("by_order", (q) => q.eq("orderId", o._id))
      .collect();
    for (const line of lines) {
      const r = await ctx.db.get("purchaseRequests", line.requestId);
      // A request split across orders, or with units still to buy, keeps its own account.
      if (!r || line.quantity !== r.quantity) continue;
      await ctx.db.patch("purchaseRequests", r._id, { accountId: account._id, version: r.version + 1 });
      await audit(ctx, actor._id, r._id, "account", a.previous, account.key);
    }
    await ctx.db.patch("purchaseOrders", o._id, { accountId: account._id });
    await audit(ctx, actor._id, o._id, "account", a.previous, account.key);
  },
});

// Who gets repaid is money leaving the team, so correcting it takes two mentors:
// one proposes, a different one approves. Repayment waits until it is settled.
// The same review moves an order wrongly recorded as team-paid to owed.
export const proposePayer = mutation({
  args: { id: v.id("purchaseOrders"), payerId: v.id("users") },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const { o, expense, payerName } = await payerOrder(ctx, a.id);
    check(!o.payerChange, "A payer change is already waiting for review.");
    const payer = await approvedPayer(ctx, a.payerId);
    check(o.payment === "paid" || expense.requesterId !== a.payerId, "This person is already listed as the payer.");
    await ctx.db.patch("purchaseOrders", o._id, {
      payerChange: { payerId: a.payerId, requestedById: actor._id, requestedAt: Date.now() },
    });
    await audit(ctx, actor._id, o._id, "payer", payerName, `${displayName(payer)} (proposed)`);
    await notify(ctx, actor._id, [], true);
  },
});

export const reviewPayer = mutation({
  args: { id: v.id("purchaseOrders"), requestedAt: v.number(), approve: v.boolean() },
  handler: async (ctx, a) => {
    const actor = await requireAdmin(ctx);
    const { o, expense, payerName } = await payerOrder(ctx, a.id);
    const change = o.payerChange;
    check(change?.requestedAt === a.requestedAt, "This payer change has changed. Reopen it and try again.");
    if (a.approve) {
      check(change.requestedById !== actor._id, "Another mentor has to approve this change.");
      const payer = await approvedPayer(ctx, change.payerId);
      await ctx.db.patch("expenses", expense._id, {
        requesterId: payer._id,
        purchaserId: payer._id,
        updatedAt: Date.now(),
        // No account until repayment, as when a personal purchase is first recorded.
        ...(o.payment === "paid"
          ? {
              status: "pending_approval" as const,
              paymentMethod: "personal_reimbursement" as const,
              accountId: undefined,
              approvedById: actor._id,
              approvedAt: Date.now(),
            }
          : {}),
      });
      if (o.payment === "paid") await ctx.db.patch("purchaseOrders", o._id, { payment: "personal" });
      await audit(ctx, actor._id, o._id, "payer", payerName, displayName(payer));
    } else {
      // Withdrawing your own proposal needs no second person: nothing has changed yet.
      const proposed = await ctx.db.get("users", change.payerId);
      const name = proposed ? displayName(proposed) : "Removed member";
      await audit(ctx, actor._id, o._id, "payer", `${name} (proposed)`, payerName);
    }
    await ctx.db.patch("purchaseOrders", o._id, { payerChange: undefined });
    await notify(ctx, actor._id, [change.requestedById]);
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
    check(!o.payerChange, "Review the payer change before correcting the payment.");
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
