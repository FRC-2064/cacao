import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { requireAdmin } from "./auth";
import { internal } from "./_generated/api";

export const checkpoint = internalQuery({
  args: { mailbox: v.string() },
  handler: (ctx, { mailbox }) =>
    ctx.db
      .query("receiptSync")
      .withIndex("by_mailbox", (q) => q.eq("mailbox", mailbox))
      .unique(),
});

export const advance = internalMutation({
  args: {
    mailbox: v.string(),
    revision: v.number(),
    labelId: v.string(),
    historyId: v.string(),
    pageToken: v.optional(v.string()),
    backfill: v.boolean(),
    more: v.boolean(),
  },
  handler: async (ctx, { revision, more, ...next }) => {
    const old = await ctx.db
      .query("receiptSync")
      .withIndex("by_mailbox", (q) => q.eq("mailbox", next.mailbox))
      .unique();
    if ((old?.revision ?? 0) !== revision) return;
    const fields = {
      ...next,
      pageToken: next.pageToken,
      revision: revision + 1,
      error: undefined,
      lastSuccess: more ? old?.lastSuccess : Date.now(),
    };
    if (old) await ctx.db.patch("receiptSync", old._id, fields);
    else await ctx.db.insert("receiptSync", fields);
    if (more) await ctx.scheduler.runAfter(0, internal.gmail.sync, {});
  },
});

export const failure = internalMutation({
  args: { mailbox: v.string(), error: v.string(), revision: v.number() },
  handler: async (ctx, { mailbox, error, revision }) => {
    const old = await ctx.db
      .query("receiptSync")
      .withIndex("by_mailbox", (q) => q.eq("mailbox", mailbox))
      .unique();
    if ((old?.revision ?? 0) !== revision) return;
    if (old) await ctx.db.patch("receiptSync", old._id, { error });
    else await ctx.db.insert("receiptSync", { mailbox, error, revision: 0, backfill: true });
  },
});

export const status = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const config = process.env.RECEIPT_GMAIL_CREDENTIALS;
    if (!config) return { connected: false };
    let mailbox: string;
    try {
      mailbox = JSON.parse(config).mailbox;
    } catch {
      return { connected: false, error: "Invalid mailbox configuration." };
    }
    if (!mailbox)
      return { connected: false, error: "Set the mailbox address in the deployment configuration." };
    const row = await ctx.db
      .query("receiptSync")
      .withIndex("by_mailbox", (q) => q.eq("mailbox", mailbox))
      .unique();
    return { connected: true, lastSuccess: row?.lastSuccess, error: row?.error };
  },
});
