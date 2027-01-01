import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireWriter } from "./auth";
import { pushEvent, pushSubscription } from "./validators";

// Session removal (including sign-out and expiry) removes the subscription too.
// A hash only identifies the browser. Convex auth must prove the same identity.
async function currentSession(ctx: QueryCtx, secretHash: string) {
  const actor = await requireWriter(ctx);
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_secret_hash", (q) => q.eq("secretHash", secretHash))
    .unique();
  if (!session || session.tokenIdentifier !== actor.tokenIdentifier || session.expiresAt <= Date.now()) {
    throw new Error("Sign in again to change notifications.");
  }
  return session;
}

export const enabled = query({
  args: { secretHash: v.string(), endpoint: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { secretHash, endpoint }) =>
    (await currentSession(ctx, secretHash)).push?.endpoint === endpoint,
});

// Never let a client pick an arbitrary outbound request destination.
function validateSubscription({ endpoint, keys }: Infer<typeof pushSubscription>) {
  const url = new URL(endpoint);
  const providers = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
  if (
    endpoint.length > 2048 ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname === "/" ||
    !providers.includes(url.hostname) ||
    !/^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh) ||
    !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)
  ) {
    throw new Error("Unsupported push subscription.");
  }
}

export const setSubscription = mutation({
  args: { secretHash: v.string(), subscription: v.union(pushSubscription, v.null()) },
  handler: async (ctx, { secretHash, subscription }) => {
    const session = await currentSession(ctx, secretHash);
    if (subscription) {
      validateSubscription(subscription);
      // A browser has a single subscription per origin, even across account changes.
      const old = await ctx.db
        .query("sessions")
        .withIndex("by_endpoint", (q) => q.eq("push.endpoint", subscription.endpoint))
        .unique();
      if (old && old._id !== session._id) {
        if (old.push?.keys.auth !== subscription.keys.auth) throw new Error("Invalid subscription.");
        await ctx.db.patch("sessions", old._id, { push: undefined });
      }
    }
    await ctx.db.patch("sessions", session._id, { push: subscription ?? undefined });
  },
});

// Concurrent first installs must agree on the same key. No private key is
// returned from this mutation, even to the writer who initiated setup.
export const ensureKeys = internalMutation({
  args: { publicKey: v.string(), privateKey: v.string() },
  handler: async (ctx, keys) => {
    await requireWriter(ctx);
    const existing = await ctx.db.query("pushKeys").unique();
    if (existing) return existing.publicKey;
    await ctx.db.insert("pushKeys", keys);
    return keys.publicKey;
  },
});

export const forgetExpired = internalMutation({
  args: { id: v.id("sessions"), endpoint: v.string() },
  handler: async (ctx, { id, endpoint }) => {
    const session = await ctx.db.get("sessions", id);
    if (session?.push?.endpoint === endpoint) {
      await ctx.db.patch("sessions", id, { push: undefined });
    }
  },
});

type Status = Doc<"expenses">["status"];

export async function notifyExpense(
  ctx: MutationCtx,
  actorId: Id<"users">,
  expenseId: Id<"expenses">,
  status: Status,
  previous?: Status,
) {
  if (status === previous || status === "donated" || (!previous && status !== "pending_approval"))
    return;
  if (!(await ctx.db.query("pushKeys").first())) return;
  await ctx.scheduler.runAfter(0, internal.webPush.send, {
    event: { type: "expense", expenseId, status, actorId },
  });
}

async function recipients(ctx: QueryCtx, event: Infer<typeof pushEvent>) {
  const mentors = () =>
    ctx.db
      .query("users")
      .withIndex("by_role", (q) => q.eq("role", "admin"))
      .collect();
  if (event.type === "purchasing") {
    const people = event.review ? await mentors() :
      await Promise.all(event.requesterIds.map((id) => ctx.db.get("users", id)));
    return people.filter((u): u is Doc<"users"> => !!u && u.role !== "viewer" && u._id !== event.actorId);
  }
  if (event.type === "expense") {
    const expense = await ctx.db.get("expenses", event.expenseId);
    if (!expense || expense.status !== event.status) return [];
    if (event.status === "pending_approval") {
      return (await mentors()).filter((user) => user._id !== event.actorId);
    }
    const requester = await ctx.db.get("users", expense.requesterId);
    return requester && requester._id !== event.actorId && requester.role !== "viewer"
      ? [requester]
      : [];
  }

  // The daily job runs at 14 UTC, the same calendar day in Connecticut.
  const date = new Date(Date.now() + event.days * 86_400_000).toISOString().slice(0, 10);
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_deadline", (q) => q.eq("deadline", date))
    .collect();
  const due = grants.filter(
    (g) => g.deadlineType === "fixed" && ["backlog", "drafting", "awaiting_approval"].includes(g.status),
  );
  if (!due.length) return [];
  const users = new Map((await mentors()).map((user) => [user._id, user]));
  for (const id of new Set(due.map((g) => g.assigneeId))) {
    if (!id || users.has(id)) continue;
    const user = await ctx.db.get("users", id);
    if (user && user.role !== "viewer") users.set(id, user);
  }
  return [...users.values()];
}

// Resolve current roles and live devices at delivery time. Never copy browser
// secrets, refresh tokens or personal information into a scheduled job.
export const delivery = internalQuery({
  args: { event: pushEvent },
  handler: async (ctx, { event }) => {
    const keys = await ctx.db.query("pushKeys").unique();
    if (!keys) return null;
    const expense = event.type === "expense" ? await ctx.db.get("expenses", event.expenseId) : null;
    const devices = [];
    for (const user of await recipients(ctx, event)) {
      const sessions = ctx.db
        .query("sessions")
        .withIndex("by_token_identifier", (q) => q.eq("tokenIdentifier", user.tokenIdentifier));
      for await (const session of sessions) {
        if (session.push && session.expiresAt > Date.now()) {
          devices.push({ id: session._id, subscription: session.push });
        }
      }
    }
    return {
      devices,
      reimbursement: expense?.paymentMethod === "personal_reimbursement",
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
    };
  },
});
