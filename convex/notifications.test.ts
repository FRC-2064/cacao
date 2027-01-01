import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { generateRequestDetails, generateVAPIDKeys, sendNotification } from "web-push";
import { api, internal } from "./_generated/api";
import schema from "./schema";

vi.mock("web-push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("web-push")>()),
  sendNotification: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T14:00:00Z"));
  const t = convexTest(schema);
  const seasonId = await t.run((ctx) =>
    ctx.db.insert("seasons", {
      label: "2026-2027",
      startDate: "2026-09-01",
      endDate: "2027-08-31",
      isCurrent: true,
    }),
  );
  async function member(name: string, role: "admin" | "student" | "viewer") {
    const user = t.withIdentity({ tokenIdentifier: name });
    const id = await user.mutation(api.auth.ensureUser, {});
    await t.run((ctx) => ctx.db.patch("users", id, { role }));
    const secretHash = "hash-" + name;
    const session = await t.mutation(internal.sessions.create, {
      tokenIdentifier: name,
      refreshToken: "private",
      secretHash,
      expiresAt: Date.now() + 60000,
    });
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/" + name,
      keys: { p256dh: generateVAPIDKeys().publicKey, auth: "a".repeat(22) },
    };
    const args = { secretHash, subscription };
    if (role !== "viewer") await user.mutation(api.notifications.setSubscription, args);
    return { user, id, session, args, subscription };
  }
  const mentor = await member("mentor", "admin");
  const student = await member("student", "student");
  const other = await member("other", "student");
  const viewer = await member("viewer", "viewer");
  const key = await mentor.user.action(api.webPush.publicKey, {});
  const expense = {
    title: "Part name",
    vendor: "Shop",
    amount: 150,
    category: "robot_parts" as const,
    currency: "USD",
    status: "pending_approval" as const,
    seasonId,
  };
  const flush = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, mentor, student, other, viewer, key, expense, flush };
}

test("a single deployment key and a private, session-bound opt-in", async () => {
  const { t, mentor, student, viewer, key } = await setup();
  expect(await student.user.action(api.webPush.publicKey, {})).toBe(key);
  await expect(viewer.user.action(api.webPush.publicKey, {})).rejects.toThrow("Viewer");
  const check = { secretHash: student.args.secretHash, endpoint: student.subscription.endpoint };
  expect(await student.user.query(api.notifications.enabled, check)).toBe(true);
  await expect(t.query(api.notifications.enabled, check)).rejects.toThrow("Not signed in");
  await expect(mentor.user.mutation(api.notifications.setSubscription, student.args)).rejects.toThrow(
    "Sign in again",
  );
  await expect(
    student.user.mutation(api.notifications.setSubscription, {
      ...student.args,
      subscription: { ...student.subscription, endpoint: "https://example.org/send" },
    }),
  ).rejects.toThrow("Unsupported");
  await student.user.mutation(api.notifications.setSubscription, {
    secretHash: check.secretHash,
    subscription: null,
  });
  expect(await student.user.query(api.notifications.enabled, check)).toBe(false);
});

test("request creation and status transitions deliver once, without expense details", async () => {
  const { t, student, mentor, expense, flush, key } = await setup();
  const id = await student.user.mutation(api.expenses.add, expense);
  await flush();
  expect(sendNotification).toHaveBeenCalledTimes(1);
  const [device, payload, options] = vi.mocked(sendNotification).mock.calls[0];
  expect(device).toEqual(mentor.subscription);
  expect(JSON.parse(String(payload))).toEqual({
    path: "/money",
    body: "A purchase request is ready for review.",
  });
  expect(options?.vapidDetails?.publicKey).toBe(key);
  // Exercise encryption and signing without sending anything to a push provider.
  expect(generateRequestDetails(device, String(payload), options).headers.Authorization).toMatch(
    /^vapid /,
  );
  await mentor.user.mutation(api.expenses.approve, { id });
  await mentor.user.mutation(api.expenses.approve, { id });
  await flush();
  expect(sendNotification).toHaveBeenCalledTimes(2);
  expect(sendNotification).toHaveBeenLastCalledWith(
    student.subscription,
    expect.stringContaining("approved"),
    expect.anything(),
  );
  await mentor.user.mutation(api.expenses.purchase, { id });
  await flush();
  expect(sendNotification).toHaveBeenLastCalledWith(
    student.subscription,
    expect.stringContaining("purchase was recorded"),
    expect.anything(),
  );
  const accountId = await t.run((ctx) =>
    ctx.db.insert("accounts", {
      key: "school_account", openingBalance: 0, asOfDate: "2026-09-01", updatedAt: 1, updatedById: mentor.id,
    }),
  );
  await mentor.user.mutation(api.expenses.reimburse, { id, accountId, date: "2026-12-24" });
  await flush();
  expect(sendNotification).toHaveBeenCalledTimes(4);
  expect(sendNotification).toHaveBeenLastCalledWith(
    student.subscription,
    expect.stringContaining("reimbursement"),
    expect.anything(),
  );
  // Acting on your own request never sends a self-notification.
  const ownId = await student.user.mutation(api.expenses.add, expense);
  await flush();
  await mentor.user.mutation(api.expenses.approve, { id: ownId });
  await flush();
  const countBeforeSelfPurchase = vi.mocked(sendNotification).mock.calls.length;
  await student.user.mutation(api.expenses.purchase, { id: ownId });
  await flush();
  expect(sendNotification).toHaveBeenCalledTimes(countBeforeSelfPurchase);
});

test("reimbursement alerts open the Owed tab, except a declined one", async () => {
  const { student, mentor, expense, flush } = await setup();
  const last = () => JSON.parse(String(vi.mocked(sendNotification).mock.lastCall?.[1]));
  const claim = { ...expense, paymentMethod: "personal_reimbursement" as const };
  const id = await student.user.mutation(api.expenses.add, claim);
  await flush();
  expect(last()).toEqual({ path: "/money?view=owed", body: "A reimbursement is ready for review." });
  await mentor.user.mutation(api.expenses.approve, { id });
  await flush();
  expect(last()).toEqual({ path: "/money?view=owed", body: "Your reimbursement was approved." });
  await mentor.user.mutation(api.expenses.update, { ...claim, id, status: "rejected" });
  await flush();
  expect(last()).toEqual({ path: "/money", body: "Your reimbursement was declined." });
});

test("grant alerts group active fixed deadlines by device and respect live roles and sessions", async () => {
  const { t, student, mentor, other, expense } = await setup();
  const grant = {
    title: "Grant",
    funder: "Funder",
    amount: 100,
    currency: "USD",
    status: "drafting" as const,
    deadline: "2026-12-16",
    deadlineType: "fixed" as const,
    priority: "high" as const,
    seasonId: expense.seasonId,
    order: 0,
    updatedAt: Date.now(),
    requirements: [],
  };
  await t.run(async (ctx) => {
    await ctx.db.insert("grants", { ...grant, assigneeId: student.id });
    await ctx.db.insert("grants", { ...grant, assigneeId: student.id });
    await ctx.db.insert("grants", { ...grant, assigneeId: other.id, status: "submitted" });
    await ctx.db.insert("grants", { ...grant, assigneeId: other.id, deadlineType: "rolling" });
    await ctx.db.insert("grants", { ...grant, assigneeId: mentor.id, deadline: "2026-12-22" });
  });
  const remind = (days: 1 | 7) => t.action(internal.webPush.send, { event: { type: "deadline", days } });
  await remind(1);
  expect(sendNotification).toHaveBeenCalledTimes(2);
  expect(sendNotification).toHaveBeenCalledWith(
    student.subscription,
    expect.stringContaining("tomorrow"),
    expect.anything(),
  );
  await remind(7);
  expect(sendNotification).toHaveBeenCalledTimes(3);
  expect(sendNotification).toHaveBeenLastCalledWith(
    mentor.subscription,
    expect.stringContaining("week"),
    expect.anything(),
  );
  await t.run((ctx) => ctx.db.patch("users", student.id, { role: "viewer" }));
  await t.mutation(internal.sessions.remove, { id: mentor.session });
  await remind(1);
  expect(sendNotification).toHaveBeenCalledTimes(3);
});

test("expired subscriptions are removed without touching other devices or revoking sign-in", async () => {
  const { t, mentor, student, expense, flush } = await setup();
  vi.mocked(sendNotification).mockRejectedValueOnce({ statusCode: 410 });
  const id = await student.user.mutation(api.expenses.add, expense);
  await flush();
  const row = await t.run((ctx) => ctx.db.get("sessions", mentor.session));
  expect(row?.refreshToken).toBe("private");
  expect(row?.push).toBeUndefined();
  await t.run((ctx) => ctx.db.patch("sessions", student.session, { expiresAt: Date.now() - 1 }));
  await mentor.user.mutation(api.expenses.approve, { id });
  await flush();
  expect(sendNotification).toHaveBeenCalledTimes(1);
});

test("the expense list marks the caller's own rows and nobody else's", async () => {
  const { t, student, other, expense } = await setup();
  await student.user.mutation(api.expenses.add, expense);
  const mine = async (caller: Pick<typeof t, "query">) => (await caller.query(api.expenses.list, {})).map((e) => e.mine);
  expect(await mine(student.user)).toEqual([true]);
  expect(await mine(other.user)).toEqual([false]);
  expect(await mine(t)).toEqual([false]);
});
