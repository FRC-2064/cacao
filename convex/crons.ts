import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Reap sessions past their expiry so a dead refresh token doesn't sit in the
// table indefinitely. Runs hourly; a busier-than-expected sweep just catches
// up on the next run rather than blocking anything.
crons.interval("reap expired sessions", { hours: 1 }, internal.sessions.reapExpired, {});

crons.interval("sync team receipts", { minutes: 10 }, internal.gmail.sync, {});

for (const days of [1, 7] as const) {
  crons.daily(`grant deadlines in ${days} days`, { hourUTC: 14, minuteUTC: 0 }, internal.webPush.send, {
    event: { type: "deadline", days },
  });
}

export default crons;
