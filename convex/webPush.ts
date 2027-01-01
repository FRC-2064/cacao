"use node";

import { generateVAPIDKeys, sendNotification } from "web-push";
import { internal } from "./_generated/api";
import { action, internalAction } from "./_generated/server";
import { pushEvent } from "./validators";

export const publicKey = action({
  args: {},
  handler: async (ctx): Promise<string> =>
    ctx.runMutation(internal.notifications.ensureKeys, generateVAPIDKeys()),
});

const messages = {
  pending_approval: "A purchase request is ready for review.",
  approved: "Your purchase request was approved.",
  rejected: "Your purchase request was declined.",
  purchased: "Your requested purchase was recorded.",
  reimbursed: "Your reimbursement was recorded.",
  donated: "Your expense was updated.",
};

const reimbursementMessages = {
  ...messages,
  pending_approval: "A reimbursement is ready for review.",
  approved: "Your reimbursement was approved.",
  rejected: "Your reimbursement was declined.",
  purchased: "Your reimbursement has an update.",
};

export const send = internalAction({
  args: { event: pushEvent },
  handler: async (ctx, { event }): Promise<void> => {
    const delivery = await ctx.runQuery(internal.notifications.delivery, { event });
    if (!delivery) return;
    const { devices, reimbursement, publicKey, privateKey } = delivery;
    const payload = JSON.stringify(
      event.type === "purchasing"
        ? { path: "/money?view=purchasing", body: event.review
          ? "A purchase request is ready for review." : "Your purchase request has an update." }
        : event.type === "expense"
        ? reimbursement
          // Owed lists every claim except a declined one.
          ? { path: event.status === "rejected" ? "/money" : "/money?view=owed", body: reimbursementMessages[event.status] }
          : { path: "/money", body: messages[event.status] }
        : {
            path: "/grants",
            body: event.days === 1 ? "A grant is due tomorrow." : "A grant is due in a week.",
          },
    );
    await Promise.all(
      devices.map(async ({ id, subscription }) => {
        try {
          await sendNotification(subscription, payload, {
            vapidDetails: { subject: "https://finance.2064.team", publicKey, privateKey },
            TTL: 3600,
            timeout: 10000,
          });
        } catch (error) {
          // WebPushError contains the endpoint and potentially private response data.
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await ctx.runMutation(internal.notifications.forgetExpired, {
              id,
              endpoint: subscription.endpoint,
            });
          } else {
            console.warn("Push delivery failed", status ?? "network or encryption error");
          }
        }
      }),
    );
  },
});
