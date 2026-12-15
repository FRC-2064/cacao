import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
import { logAudit } from "./lib";
import { accountKeyValidator } from "./validators";
import { actorFields, getActor, requireAdmin, resolveNames } from "./auth";

/**
 * Public by design -- see PUBLIC_DATA in convex/auth.ts -- but the balance is
 * the public fact, not who last verified it. Rebuilt from an explicit
 * allowlist rather than returned as-is, so `updatedById` stays server-side and
 * a column added to the schema later has to be opted in here before it can
 * leave the server.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("accounts").collect();
    return rows.map((a) => ({
      _id: a._id,
      // `src/lib/finance/balances.ts` matches an AccountConfig on `account`,
      // a slug. Keep the key under the name the finance modules read.
      account: a.key,
      openingBalance: a.openingBalance,
      asOfDate: a.asOfDate,
      expiresOn: a.expiresOn,
      note: a.note,
      updatedAt: a.updatedAt,
    }));
  },
});

const optionalClearableText = v.optional(v.union(v.string(), v.null()));

function normalizeOptionalText(val: string | null | undefined): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Set or re-baseline an account's verified balance. Upserts, because there is
 * exactly one row per account and the team edits it repeatedly after audits.
 * `expiresOn` and `note` follow the three-state convention: omitted leaves
 * the stored value alone, `null` or empty clears it, and a value sets it.
 */
export const setBalance = mutation({
  args: {
    key: accountKeyValidator,
    openingBalance: v.number(),
    asOfDate: v.string(),
    expiresOn: optionalClearableText,
    note: optionalClearableText,
  },
  handler: async (ctx, args) => {
    const actor = await requireAdmin(ctx);
    const { key, openingBalance, asOfDate, expiresOn, note } = args;

    const existing = await ctx.db
      .query("accounts")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();

    const expiresPatch =
      expiresOn === undefined ? {} : { expiresOn: normalizeOptionalText(expiresOn) };
    const notePatch =
      note === undefined ? {} : { note: normalizeOptionalText(note) };

    const fields = {
      key,
      openingBalance,
      asOfDate,
      updatedAt: Date.now(),
      updatedById: actor._id,
    };

    if (existing) {
      await ctx.db.patch("accounts", existing._id, {
        ...fields,
        ...expiresPatch,
        ...notePatch,
      });
    } else {
      await ctx.db.insert("accounts", {
        ...fields,
        expiresOn: normalizeOptionalText(expiresOn),
        note: normalizeOptionalText(note),
      });
    }

    await logAudit(ctx, actorFields(actor), {
      action: "update",
      entityType: "system",
      entityId: key,
    });
  },
});

/**
 * Inter-account transfers, newest first. Public by design so computed account
 * balances match for every visitor; `loggedById` is stripped and resolved to
 * `loggedByName` only for signed-in team members.
 */
export const listTransfers = query({
  args: {},
  handler: async (ctx) => {
    const transfers = await ctx.db.query("accountTransfers").collect();
    transfers.sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : b._creationTime - a._creationTime
    );

    const actor = await getActor(ctx);
    const names = actor ? await resolveNames(ctx, transfers.map((t) => t.loggedById)) : null;

    const accounts = await ctx.db.query("accounts").take(50);
    const slugById = new Map(accounts.map((a) => [a._id, a.key]));

    return transfers.map((t) => {
      const fromAccount = slugById.get(t.fromAccountId);
      const toAccount = slugById.get(t.toAccountId);
      if (!fromAccount || !toAccount) {
        throw new Error(`transfer ${t._id} references missing account`);
      }
      return {
        _id: t._id,
        fromAccount,
        toAccount,
        amount: t.amount,
        date: t.date,
        notes: t.notes,
        updatedAt: t.updatedAt,
        loggedByName: names?.get(t.loggedById),
      };
    });
  },
});

/**
 * Record a movement of money between two team accounts (e.g. sweeping leftover
 * FIRST funds to the school account, or banking cashbox funds). Moves balances
 * without affecting income or spend totals.
 */
export const addTransfer = mutation({
  args: {
    fromAccount: accountKeyValidator,
    toAccount: accountKeyValidator,
    amount: v.number(),
    date: v.string(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireAdmin(ctx);
    const { fromAccount, toAccount, amount, date, notes } = args;

    if (fromAccount === toAccount) {
      throw new Error("Source and destination accounts must be different.");
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Transfer amount must be greater than zero.");
    }

    const fromRow = await ctx.db
      .query("accounts")
      .withIndex("by_key", (q) => q.eq("key", fromAccount))
      .unique();
    if (!fromRow) {
      throw new Error(`Account "${fromAccount}" is not configured yet. Verify its balance first.`);
    }

    const toRow = await ctx.db
      .query("accounts")
      .withIndex("by_key", (q) => q.eq("key", toAccount))
      .unique();
    if (!toRow) {
      throw new Error(`Account "${toAccount}" is not configured yet. Verify its balance first.`);
    }

    const id = await ctx.db.insert("accountTransfers", {
      fromAccountId: fromRow._id,
      toAccountId: toRow._id,
      amount,
      date,
      notes: normalizeOptionalText(notes),
      loggedById: actor._id,
      updatedAt: Date.now(),
    });

    await logAudit(ctx, actorFields(actor), {
      action: "create",
      entityType: "system",
      entityId: id,
    });

    return id;
  },
});

export const removeTransfer = mutation({
  args: {
    id: v.id("accountTransfers"),
  },
  handler: async (ctx, args) => {
    const actor = await requireAdmin(ctx);
    const existing = await ctx.db.get("accountTransfers", args.id);
    if (!existing) throw new Error("Transfer not found");

    await ctx.db.delete("accountTransfers", args.id);

    await logAudit(ctx, actorFields(actor), {
      action: "delete",
      entityType: "system",
      entityId: args.id,
    });
  },
});
