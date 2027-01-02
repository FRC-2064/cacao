import { v } from "convex/values";

/**
 * Shared validators. These mirror the unions in `schema.ts` and the string
 * literal types in `src/lib/types.ts`; keep all three in step.
 */

export const roleValidator = v.union(
  v.literal("admin"),
  v.literal("student"),
  v.literal("viewer")
);

/** Mirrors `AuditAction` in src/lib/types.ts. */
export const auditActionValidator = v.union(
  v.literal("create"),
  v.literal("update"),
  v.literal("delete"),
  v.literal("status_change"),
  v.literal("assign"),
  v.literal("requirement_toggle"),
  v.literal("approve_user"),
  v.literal("reject_user"),
  v.literal("graduate_batch"),
  v.literal("outreach_logged"),
  // Nothing writes this any more -- the cutover import that did was retired
  // with its scaffold. It stays because the rows it wrote are still in
  // `auditLogs`, and a value dropped from this union stops those rows
  // validating.
  v.literal("import_seed")
);

/**
 * The first four are board columns; the last three are outcomes a grant
 * reaches by being finished. `rejected` was the old name for `declined`, and
 * carried no way to say "we stopped pursuing it" -- which is a different
 * thing from a funder saying no.
 */
export const grantStatusValidator = v.union(
  v.literal("backlog"),
  v.literal("drafting"),
  v.literal("awaiting_approval"),
  v.literal("submitted"),
  v.literal("awarded"),
  v.literal("declined"),
  v.literal("dropped")
);

export const deadlineTypeValidator = v.union(
  v.literal("fixed"),
  v.literal("rolling"),
  v.literal("tbd")
);

export const priorityValidator = v.union(
  v.literal("urgent"),
  v.literal("high"),
  v.literal("medium"),
  v.literal("low")
);

export const requirementValidator = v.object({
  id: v.string(),
  title: v.string(),
  done: v.boolean(),
});

export const sponsorCategoryValidator = v.union(
  v.literal("corporate"),
  v.literal("local_business"),
  v.literal("foundation"),
  v.literal("community_partner"),
  v.literal("in_kind_supplier")
);

export const sponsorTierValidator = v.union(
  v.literal("platinum"),
  v.literal("gold"),
  v.literal("silver"),
  v.literal("bronze"),
  v.literal("panther_partner"),
  v.literal("in_kind"),
  v.literal("none")
);

export const sponsorStatusValidator = v.union(
  v.literal("lead"),
  v.literal("contacted"),
  v.literal("in_discussion"),
  v.literal("packet_sent"),
  v.literal("pledged"),
  v.literal("paid_active"),
  v.literal("declined"),
  v.literal("stale_renewal_due")
);

export const outreachStatusValidator = v.union(
  v.literal("contacted"),
  v.literal("report_sent"),
  v.literal("pledged"),
  v.literal("received"),
  v.literal("declined"),
  v.literal("pending")
);

export const preferredMethodValidator = v.union(
  v.literal("email"),
  v.literal("phone"),
  v.literal("in_person")
);

export const expenseCategoryValidator = v.union(
  v.literal("robot_parts"),
  v.literal("tools_shop"),
  v.literal("registration_fees"),
  v.literal("competition_travel"),
  v.literal("outreach_events"),
  v.literal("team_operations"),
  v.literal("uncategorized")
);

export const expenseStatusValidator = v.union(
  v.literal("pending_approval"),
  v.literal("approved"),
  v.literal("purchased"),
  v.literal("reimbursed"),
  v.literal("donated"),
  v.literal("rejected")
);

export const paymentMethodValidator = v.union(
  v.literal("hcb_card"),
  v.literal("personal_reimbursement"),
  v.literal("school_po"),
  v.literal("grant_voucher"),
  v.literal("cash"),
  v.literal("other")
);

export const carrierValidator = v.union(
  v.literal("UPS"),
  v.literal("FedEx"),
  v.literal("USPS"),
  v.literal("Amazon"),
  v.literal("DHL"),
  v.literal("Local Pickup"),
  v.literal("Other")
);

export const deliveryStatusValidator = v.union(
  v.literal("ordered"),
  v.literal("shipped"),
  v.literal("delivered")
);

export const incomeCategoryValidator = v.union(
  v.literal("grants"),
  v.literal("sponsorships"),
  v.literal("major_donors"),
  v.literal("community_donations"),
  v.literal("fundraising"),
  v.literal("student_dues"),
  v.literal("in_kind_gifts"),
  v.literal("uncategorized")
);

export const depositStatusValidator = v.union(
  v.literal("cleared"),
  v.literal("pending")
);

/**
 * Any category a ledger entry can carry, income or spend. Spelled out flat
 * rather than as `v.union(incomeCategoryValidator, expenseCategoryValidator)`
 * because both of those contain `uncategorized`, and a union with a duplicate
 * member is a trap for the next person reading it. Which side of the taxonomy
 * a value belongs to is checked where it is used, not here.
 */
export const ledgerCategoryValidator = v.union(
  v.literal("grants"),
  v.literal("sponsorships"),
  v.literal("major_donors"),
  v.literal("community_donations"),
  v.literal("fundraising"),
  v.literal("student_dues"),
  v.literal("in_kind_gifts"),
  v.literal("robot_parts"),
  v.literal("tools_shop"),
  v.literal("registration_fees"),
  v.literal("competition_travel"),
  v.literal("outreach_events"),
  v.literal("team_operations"),
  v.literal("uncategorized")
);

/**
 * How the team expects to fund a wishlist item. Mirrors the "Source" column of
 * the team's wishlist sheet, which only ever holds these two answers.
 */
export const wishlistSourceValidator = v.union(
  v.literal("grant"),
  v.literal("purchase")
);

/**
 * The four places team money sits: Hack Club Bank, Region 15 school account,
 * FIRST Dashboard, and the physical Cashbox in the shop. Mirrors `Account` in
 * `src/lib/finance/categories.ts`.
 */
export const accountKeyValidator = v.union(
  v.literal("hcb_bank"),
  v.literal("school_account"),
  v.literal("first_dashboard"),
  v.literal("cash_box")
);

/** Mirrors the inline union on `auditLogs.entityType` in `schema.ts`. */
export const entityTypeValidator = v.union(
  v.literal("grant"),
  v.literal("sponsor"),
  v.literal("contact"),
  v.literal("user"),
  v.literal("team_info"),
  v.literal("wishlist"),
  v.literal("system")
);

export const receiptStatus = v.union(v.literal("pending"), v.literal("linked"), v.literal("dismissed"));
export const receiptSourceValidator = v.union(v.literal("gmail"), v.literal("upload"));
export const receiptEncodingValidator = v.literal("gzip");
export const receiptMimeTypeValidator = v.union(
  v.literal("application/pdf"),
  v.literal("image/png"),
  v.literal("image/jpeg"),
  v.literal("image/webp"),
  v.literal("message/rfc822"),
);
export const receiptUploadValidator = v.object({
  storageId: v.id("_storage"),
  filename: v.string(),
  mimeType: receiptMimeTypeValidator,
  encoding: v.optional(receiptEncodingValidator),
  vendor: v.optional(v.string()),
  date: v.optional(v.string()),
  total: v.optional(v.number()),
  orderNumber: v.optional(v.string()),
  expectedDeliveryDate: v.optional(v.string()),
  suggestedTitle: v.optional(v.string()),
  shipping: v.optional(v.boolean()),
  excerpt: v.optional(v.string()),
  notice: v.optional(v.string()),
});
export const receiptFields = {
  mailbox: v.string(),
  messageId: v.string(),
  threadId: v.optional(v.string()),
  subject: v.string(),
  vendor: v.string(),
  date: v.string(),
  excerpt: v.optional(v.string()),
  total: v.optional(v.number()),
  orderNumber: v.optional(v.string()),
  shipping: v.boolean(),
  original: v.optional(v.id("_storage")),
  originalEncoding: v.optional(receiptEncodingValidator),
  attachments: v.array(v.object({ index: v.number(), name: v.string() })),
  notice: v.optional(v.string()),
};

export const pushSubscription = v.object({
  endpoint: v.string(),
  keys: v.object({ p256dh: v.string(), auth: v.string() }),
});

export const pushEvent = v.union(
  v.object({
    type: v.literal("purchasing"),
    actorId: v.id("users"),
    requesterIds: v.array(v.id("users")),
    review: v.boolean(),
  }),
  v.object({
    type: v.literal("expense"),
    expenseId: v.id("expenses"),
    actorId: v.id("users"),
    status: expenseStatusValidator,
  }),
  v.object({ type: v.literal("deadline"), days: v.union(v.literal(1), v.literal(7)) }),
);

export const purchaseFields = {
  title: v.string(),
  vendor: v.string(),
  quantity: v.number(),
  unitCents: v.number(),
  category: expenseCategoryValidator,
  seasonId: v.id("seasons"),
  purpose: v.string(),
  neededBy: v.string(),
  partNumber: v.optional(v.string()),
  itemLink: v.optional(v.string()),
  subsystem: v.optional(v.string()),
  projectId: v.optional(v.id("purchaseProjects")),
};

export const purchaseStatus = v.union(
  v.literal("pending"), v.literal("approved"), v.literal("declined"), v.literal("cancelled")
);

export const vendorQuickOrderFormatValidator = v.union(
  v.literal("wcp_csv"),
  v.literal("mcmaster_paste"),
  v.literal("sku_qty_csv"),
  v.literal("generic_csv")
);

export const vendorAccountStatusValidator = v.union(
  v.literal("none"),
  v.literal("pending"),
  v.literal("active")
);

export const vendorTaxExemptStatusValidator = v.union(
  v.literal("not_started"),
  v.literal("pending"),
  v.literal("approved"),
  v.literal("not_applicable")
);
