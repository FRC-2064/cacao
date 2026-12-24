import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { actorFields, requireActor, requireWriter } from "./auth";
import { assertRef, logAudit } from "./lib";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import {
  ANONYMOUS_DONOR_NAME,
  isAnonymousDonor,
  isEmailShapedDonorName,
  normalizeDonorName,
} from "./donorNames";

/**
 * People and organisations who gave money or goods.
 *
 * Spec section 5 rules that donor *names* stay public because they are already
 * public on HCB, and they still are: `expenses.list` and `income.list` emit
 * each gift's `donorName` to a stranger, unchanged.
 *
 * This query is a different artifact from those -- the whole table, enumerated
 * on request, `normalizedKey` included -- and it has exactly one caller,
 * `DonorNameInput.svelte`, which is mounted only inside `ExpenseModal` and
 * `LogDepositModal`. Both are writer-only forms, so `requireActor` costs the
 * typeahead nothing and takes a listing endpoint off the unauthenticated
 * surface of a branch whose subject is exactly that. Deleting it, the other
 * option, would break both forms' duplicate-spelling defence.
 *
 * Contrast `contacts`, which is gated harder still: an adult at a sponsor
 * organisation gave the team their email and phone number, not their name to
 * publish.
 */

/**
 * Rebuilt from an explicit allowlist like every other list here, even though
 * this table has only three columns -- a column added later has to be opted
 * in before it can leave the server.
 *
 * `.collect()` rather than `.take(n)`, matching the other public lists. A
 * bound would be the wrong instinct on this table specifically: donors are
 * the one thing here that grows by a row per new name the bank hands us, so
 * any ceiling picked today can be outgrown -- and a truncated donor is not a
 * missing list entry, it is a gift that silently stops being attributable.
 * `.collect()` past the transaction limit fails loudly instead, which is the
 * behaviour to want if it ever gets there.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireActor(ctx);
    const rows = await ctx.db.query("donors").collect();
    return rows
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((d) => ({
        _id: d._id,
        displayName: d.displayName,
        normalizedKey: d.normalizedKey,
        isAnonymous: d.isAnonymous,
      }));
  },
});

/**
 * Resolve a typed donor name to a row, creating one if this is a name we have
 * not seen. Returns `undefined` for a blank or absent name.
 *
 * **Why this is a helper and not a mutation.** The property that matters is
 * that a member filling in a deposit form can attribute it to a donor,
 * existing or new, without the client inventing an id -- and without a second
 * round-trip that could leave the deposit saved and its donor lost. A
 * `donors.findOrCreate` mutation the client calls before `income.add` is two
 * transactions: the first can commit and the second fail, and now there is an
 * orphan donor row and a deposit attributed to nobody. Called from inside the
 * deposit mutation it is one transaction, so the donor and the gift commit
 * together or not at all. This is also what spec section 5 asks for --
 * "ingestion-time find-or-create ... when HCB hands us a name, resolve or
 * create the donor row once" -- rather than a join-time heuristic.
 *
 * The client therefore never sends a `v.id("donors")`. It sends the string
 * the form collected, which is what it has; `donors.list` above exists so a
 * form can offer the existing names and avoid inventing a near-duplicate
 * spelling in the first place.
 *
 * Matching is `normalizeDonorName`, the same rule `src/lib/finance/donors.ts`
 * groups the donor report by, imported rather than reimplemented -- see
 * `convex/donorNames.ts`. Without that, "Ruth & Paul Harrison" typed today
 * and "Ruth and Paul Harrison" typed next month become two rows and one
 * household's giving is split in half in the report, with no error anywhere.
 */
export async function resolveDonorByName(
  ctx: MutationCtx,
  rawName: string | undefined
): Promise<Id<"donors"> | undefined> {
  if (rawName === undefined) return undefined;

  // Collapsed, not just trimmed: "Ruth   Harrison" and "Ruth Harrison" are
  // one donor, and the display name is what every report renders.
  const displayName = rawName.trim().replace(/\s+/g, " ");
  // A blank is a deliberate value, not a missing one: it is what a user
  // leaves behind when they clear the donor field. The callers distinguish
  // "field absent" (leave the existing donor alone) from "field blank" (clear
  // it), and both arrive here as `undefined` out.
  if (displayName === "") return undefined;

  /**
   * An email address is not a name, and this is the write side of a rule that
   * only existed on the read side.
   *
   * `src/lib/finance/donors.ts` routes an email-shaped name into the anonymous
   * bucket when it *renders* a gift, and says why: HCB's donation form takes
   * whatever is typed into its name box, and "a human can type an address into
   * a name box just as readily as a donor can". But redaction at read time with
   * no guard at write time means the address is already in `donors.displayName`
   * -- which `donors.list` emits to any member, and which `income.list` and
   * `expenses.list` emit as `donorName` to anyone at all. On a branch about
   * not publishing addresses,
   * that is the wrong place to be relying on every reader remembering.
   *
   * Routed to the bucket rather than refused: throwing here would reject the
   * whole deposit over its donor field, losing money the member is trying to
   * record. Two such gifts merging is not a mis-attribution -- it is a bucket,
   * not a person, and `isAnonymousDonor` below then marks the row as one.
   */
  const attributable = isEmailShapedDonorName(displayName)
    ? ANONYMOUS_DONOR_NAME
    : displayName;

  // The fallback matters for a name that normalizes to nothing at all -- a
  // donor written only in non-Latin script, say. Without it every such donor
  // would collapse onto the empty key and become one row.
  const normalizedKey = normalizeDonorName(attributable) || attributable.toLowerCase();

  // `.first()`, not `.unique()`. Two rows sharing a key would be a bug, but
  // it is a bug about one person recorded twice -- attributing this gift to
  // either is right, while throwing would refuse to save a deposit over a
  // duplicate the member cannot see or fix.
  const existing = await ctx.db
    .query("donors")
    .withIndex("by_normalized_key", (q) => q.eq("normalizedKey", normalizedKey))
    .first();
  if (existing) return existing._id;

  return await ctx.db.insert("donors", {
    displayName: attributable,
    normalizedKey,
    isAnonymous: isAnonymousDonor(attributable),
  });
}

// ── Donor family / household groups ──────────────────────────────────────────

const MAX_DISMISS_KEYS = 20;

function cleanLinkableName(raw: string, label: string): { displayName: string; normalizedKey: string } {
  const displayName = raw.trim().replace(/\s+/g, " ");
  if (!displayName) throw new Error(`${label} cannot be empty.`);
  if (isEmailShapedDonorName(displayName)) {
    throw new Error("Email addresses cannot be used in a donor link.");
  }
  if (isAnonymousDonor(displayName)) {
    throw new Error("Anonymous donations cannot be linked into a donor group.");
  }
  const normalizedKey = normalizeDonorName(displayName) || displayName.toLowerCase();
  if (!normalizedKey) throw new Error(`${label} cannot be empty.`);
  return { displayName, normalizedKey };
}

function canonicalPairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Public by design -- like `hcbCategories.list`, the Donors tab is public
 * and donor names are already public on HCB. Rebuilt from an explicit
 * allowlist with no person IDs (`updatedById` never crosses the wire).
 */
export const listGroups = query({
  args: {},
  handler: async (ctx) => {
    const [groups, members] = await Promise.all([
      ctx.db.query("donorGroups").collect(),
      ctx.db.query("donorGroupMembers").collect(),
    ]);

    const membersByGroup = new Map<
      Id<"donorGroups">,
      Array<{ normalizedKey: string; displayName: string }>
    >();
    for (const m of members) {
      const entry = { normalizedKey: m.normalizedKey, displayName: m.displayName };
      const existing = membersByGroup.get(m.groupId);
      if (existing) existing.push(entry);
      else membersByGroup.set(m.groupId, [entry]);
    }

    return groups
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((g) => ({
        _id: g._id,
        displayName: g.displayName,
        members: (membersByGroup.get(g._id) ?? []).sort((a, b) =>
          a.displayName.localeCompare(b.displayName)
        ),
        updatedAt: g.updatedAt,
      }));
  },
});

/**
 * Pairs a writer marked as unrelated so suggestions stop reappearing.
 * Gated to signed-in members: the suggestions banner is only shown to writers.
 */
export const listDismissedPairs = query({
  args: {},
  handler: async (ctx) => {
    await requireActor(ctx);
    const rows = await ctx.db.query("dismissedDonorPairs").collect();
    return rows.map((r) => ({
      _id: r._id,
      pairKey: r.pairKey,
      dismissedAt: r.dismissedAt,
    }));
  },
});

/**
 * Link two or more donor names (or add names into an existing family group)
 * under one shared display name. If any incoming name already belongs to a
 * different group, those groups are cleanly merged into the target group so
 * no member is orphaned or double-assigned.
 */
export const linkGroup = mutation({
  args: {
    displayName: v.string(),
    members: v.array(v.object({ displayName: v.string() })),
    groupId: v.optional(v.id("donorGroups")),
  },
  handler: async (ctx, args) => {
    const actor = await requireWriter(ctx);
    const { displayName: groupName } = cleanLinkableName(args.displayName, "Family display name");

    if (args.groupId) {
      await assertRef(ctx, "donorGroups", args.groupId);
    }

    // Validate and deduplicate incoming member names by normalizedKey.
    const incomingByKey = new Map<string, string>();
    for (const raw of args.members) {
      const cleaned = cleanLinkableName(raw.displayName, "Member name");
      if (!incomingByKey.has(cleaned.normalizedKey)) {
        incomingByKey.set(cleaned.normalizedKey, cleaned.displayName);
      }
    }

    // Discover any existing group memberships for these keys.
    const existingMemberRows = await Promise.all(
      [...incomingByKey.keys()].map((key) =>
        ctx.db
          .query("donorGroupMembers")
          .withIndex("by_normalized_key", (q) => q.eq("normalizedKey", key))
          .first()
      )
    );

    const touchedGroupIds = new Set<Id<"donorGroups">>();
    if (args.groupId) touchedGroupIds.add(args.groupId);
    for (const row of existingMemberRows) {
      if (row) touchedGroupIds.add(row.groupId);
    }

    const now = Date.now();
    let targetGroupId: Id<"donorGroups">;
    let created = false;

    if (args.groupId) {
      targetGroupId = args.groupId;
      await ctx.db.patch("donorGroups", targetGroupId, {
        displayName: groupName,
        updatedAt: now,
        updatedById: actor._id,
      });
    } else if (touchedGroupIds.size > 0) {
      targetGroupId = [...touchedGroupIds][0];
      await ctx.db.patch("donorGroups", targetGroupId, {
        displayName: groupName,
        updatedAt: now,
        updatedById: actor._id,
      });
    } else {
      created = true;
      targetGroupId = await ctx.db.insert("donorGroups", {
        displayName: groupName,
        updatedAt: now,
        updatedById: actor._id,
      });
    }

    // Track keys already belonging to the target group.
    const targetMembers = await ctx.db
      .query("donorGroupMembers")
      .withIndex("by_group_id", (q) => q.eq("groupId", targetGroupId))
      .collect();
    const targetKeys = new Set(targetMembers.map((m) => m.normalizedKey));

    // Absorb any other touched groups into the target group.
    for (const otherId of touchedGroupIds) {
      if (otherId === targetGroupId) continue;
      const otherMembers = await ctx.db
        .query("donorGroupMembers")
        .withIndex("by_group_id", (q) => q.eq("groupId", otherId))
        .collect();
      for (const m of otherMembers) {
        if (targetKeys.has(m.normalizedKey)) {
          await ctx.db.delete("donorGroupMembers", m._id);
        } else {
          await ctx.db.patch("donorGroupMembers", m._id, { groupId: targetGroupId });
          targetKeys.add(m.normalizedKey);
        }
      }
      await ctx.db.delete("donorGroups", otherId);
    }

    // Insert any remaining new members.
    for (const [normalizedKey, memberDisplayName] of incomingByKey) {
      if (targetKeys.has(normalizedKey)) continue;
      await ctx.db.insert("donorGroupMembers", {
        groupId: targetGroupId,
        normalizedKey,
        displayName: memberDisplayName,
      });
      targetKeys.add(normalizedKey);
    }

    if (targetKeys.size < 2) {
      throw new Error("Link at least two different donor names together.");
    }

    // Clean up any prior dismissals between members that are now linked.
    const allKeys = [...targetKeys];
    if (allKeys.length <= MAX_DISMISS_KEYS) {
      for (let i = 0; i < allKeys.length; i++) {
        for (let j = i + 1; j < allKeys.length; j++) {
          const pk = canonicalPairKey(allKeys[i], allKeys[j]);
          const dismissed = await ctx.db
            .query("dismissedDonorPairs")
            .withIndex("by_pair_key", (q) => q.eq("pairKey", pk))
            .first();
          if (dismissed) {
            await ctx.db.delete("dismissedDonorPairs", dismissed._id);
          }
        }
      }
    }

    await logAudit(ctx, actorFields(actor), {
      action: created ? "create" : "update",
      entityType: "system",
      entityId: targetGroupId,
    });

    return targetGroupId;
  },
});

export const renameGroup = mutation({
  args: {
    groupId: v.id("donorGroups"),
    displayName: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireWriter(ctx);
    const existing = await ctx.db.get("donorGroups", args.groupId);
    if (!existing) throw new Error("Donor group not found.");

    const { displayName } = cleanLinkableName(args.displayName, "Family display name");
    await ctx.db.patch("donorGroups", args.groupId, {
      displayName,
      updatedAt: Date.now(),
      updatedById: actor._id,
    });

    await logAudit(ctx, actorFields(actor), {
      action: "update",
      entityType: "system",
      entityId: args.groupId,
      change: { field: "displayName", from: existing.displayName, to: displayName },
    });
  },
});

/**
 * Remove one member name from a linked donor group. If only one member would
 * remain, the group automatically dissolves so no 1-member wrapper lingers.
 */
export const unlinkMember = mutation({
  args: {
    groupId: v.id("donorGroups"),
    normalizedKey: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireWriter(ctx);
    const group = await ctx.db.get("donorGroups", args.groupId);
    if (!group) return;

    const members = await ctx.db
      .query("donorGroupMembers")
      .withIndex("by_group_id", (q) => q.eq("groupId", args.groupId))
      .collect();

    const target = members.find((m) => m.normalizedKey === args.normalizedKey);
    if (!target) return;

    await ctx.db.delete("donorGroupMembers", target._id);
    const remaining = members.filter((m) => m._id !== target._id);

    if (remaining.length <= 1) {
      for (const m of remaining) {
        await ctx.db.delete("donorGroupMembers", m._id);
      }
      await ctx.db.delete("donorGroups", args.groupId);
    } else {
      await ctx.db.patch("donorGroups", args.groupId, {
        updatedAt: Date.now(),
        updatedById: actor._id,
      });
    }

    await logAudit(ctx, actorFields(actor), {
      action: remaining.length <= 1 ? "delete" : "update",
      entityType: "system",
      entityId: args.groupId,
    });
  },
});

/** Dissolve a linked donor group completely, restoring every member individually. */
export const deleteGroup = mutation({
  args: {
    groupId: v.id("donorGroups"),
  },
  handler: async (ctx, args) => {
    const actor = await requireWriter(ctx);
    const group = await ctx.db.get("donorGroups", args.groupId);
    if (!group) return;

    const members = await ctx.db
      .query("donorGroupMembers")
      .withIndex("by_group_id", (q) => q.eq("groupId", args.groupId))
      .collect();
    for (const m of members) {
      await ctx.db.delete("donorGroupMembers", m._id);
    }
    await ctx.db.delete("donorGroups", args.groupId);

    await logAudit(ctx, actorFields(actor), {
      action: "delete",
      entityType: "system",
      entityId: args.groupId,
    });
  },
});

/**
 * Record that a suggested set of donor names are unrelated, so the banner
 * stops offering to link them. Stores sorted pairwise keys idempotently.
 */
export const dismissPair = mutation({
  args: {
    keys: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireWriter(ctx);
    const uniqueKeys = [
      ...new Set(
        args.keys
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k.length > 0 && !isEmailShapedDonorName(k) && !isAnonymousDonor(k))
      ),
    ];

    if (uniqueKeys.length < 2) {
      throw new Error("At least two donor keys are required to dismiss a suggestion.");
    }
    if (uniqueKeys.length > MAX_DISMISS_KEYS) {
      throw new Error("Too many donor keys in a single dismissal.");
    }

    const now = Date.now();
    for (let i = 0; i < uniqueKeys.length; i++) {
      for (let j = i + 1; j < uniqueKeys.length; j++) {
        const pairKey = canonicalPairKey(uniqueKeys[i], uniqueKeys[j]);
        const existing = await ctx.db
          .query("dismissedDonorPairs")
          .withIndex("by_pair_key", (q) => q.eq("pairKey", pairKey))
          .first();
        if (!existing) {
          await ctx.db.insert("dismissedDonorPairs", {
            pairKey,
            dismissedAt: now,
            dismissedById: actor._id,
          });
        }
      }
    }

    await logAudit(ctx, actorFields(actor), {
      action: "update",
      entityType: "system",
      entityId: uniqueKeys.slice(0, 2).sort().join("|"),
    });
  },
});
