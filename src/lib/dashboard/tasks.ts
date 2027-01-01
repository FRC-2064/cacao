import type { StatusTone } from '@frc2064/ui';
import { formatUSD } from '$lib/finance/currency';
import { formatDay, localDay, todayISO } from '$lib/finance/dates';
import { expenseCents, isOwed, needsApproval } from '$lib/finance/owed';
import { toBuy } from '$lib/finance/purchasing';
import {
  GRANT_STATUS_META,
  isGrantOutcome,
  toneToStatusTone,
  type Contact,
  type Expense,
  type Grant,
  type PurchaseOrder,
  type PurchaseRequest,
  type Season,
  type Sponsor,
  type SponsorStatus,
  type User,
  type UserRole
} from '$lib/types';

export type DashboardView = 'team' | 'tasks';
export type PersonalTaskDomain = 'grant' | 'sponsor' | 'purchasing';
export type PersonalTaskBucket = 'actionable' | 'waiting';
export type DueUrgency = 'overdue' | 'today' | 'soon' | 'upcoming' | 'unscheduled';

export type PersonalTaskKind =
  | 'grant_work'
  | 'grant_review'
  | 'grant_submitted'
  | 'sponsor_followup'
  | 'purchase_buy'
  | 'purchase_request_pending'
  | 'purchase_request_approved'
  | 'purchase_order_buyer'
  | 'purchase_order_delivery'
  | 'reimbursement';

export type PersonalTaskTarget =
  | { type: 'grant'; grant: Grant }
  | { type: 'sponsor'; sponsor: Sponsor }
  | { type: 'link'; href: string };

export interface PersonalTaskBadge {
  label: string;
  tone: StatusTone;
}

export interface PersonalTask {
  id: string;
  domain: PersonalTaskDomain;
  bucket: PersonalTaskBucket;
  kind: PersonalTaskKind;
  title: string;
  meta: string;
  subtitle: string;
  statusLabel: string;
  statusTone: StatusTone;
  secondaryBadge?: PersonalTaskBadge;
  dueDate?: string;
  /** Omitted when a task has no real deadline (e.g. receipt/payment paperwork). */
  dueLabel?: string;
  dueUrgency: DueUrgency;
  dueTone: StatusTone;
  season?: string;
  target: PersonalTaskTarget;
}

export interface PersonalDashboardInput {
  user: Pick<User, '_id' | 'role'>;
  grants: readonly Grant[];
  sponsors: readonly Sponsor[];
  contacts?: readonly Contact[];
  purchasing: {
    requests: readonly PurchaseRequest[];
    orders: readonly PurchaseOrder[];
  };
  expenses?: readonly Expense[];
  seasons?: readonly Season[];
  /** Calendar day (`YYYY-MM-DD`) used for relative deadline badges and delivery readiness. */
  today?: string;
}

export interface PersonalDashboardSummary {
  actionable: PersonalTask[];
  waiting: PersonalTask[];
  /** Count of actionable items strictly past their deadline (`dueDate < today`). */
  overdueCount: number;
  /** Count of actionable items due today or within the next 7 days (disjoint from `overdueCount`). */
  upcomingSoonCount: number;
  countsByDomain: Record<PersonalTaskDomain, number>;
}

export interface DueDescription {
  label: string;
  urgency: DueUrgency;
  tone: StatusTone;
}

const MS_PER_DAY = 86_400_000;

const SPONSOR_STATUS_LABELS: Record<SponsorStatus, string> = {
  lead: 'Lead',
  contacted: 'Contacted',
  in_discussion: 'In discussion',
  packet_sent: 'Packet sent',
  pledged: 'Pledged',
  paid_active: 'Paid & active',
  declined: 'Declined',
  stale_renewal_due: 'Renewal due'
};

/**
 * Keep viewers locked to the default Team dashboard even if a URL asks for
 * `?view=tasks`, while defaulting everyone to Team when no view is requested.
 */
export function resolveDashboardView(
  requestedView: string | null | undefined,
  role: UserRole
): DashboardView {
  if (role === 'viewer') return 'team';
  return requestedView === 'tasks' ? 'tasks' : 'team';
}

export function calendarDayDiff(dueDate: string, today: string): number {
  return Math.round((localDay(dueDate).getTime() - localDay(today).getTime()) / MS_PER_DAY);
}

export function describeDueDate(
  dueDate: string | undefined,
  today: string,
  fallbackLabel = 'No deadline'
): DueDescription {
  if (!dueDate) {
    return { label: fallbackLabel, urgency: 'unscheduled', tone: 'neutral' };
  }

  const diffDays = calendarDayDiff(dueDate, today);
  if (diffDays < 0) {
    return {
      label: `${Math.abs(diffDays)}d overdue`,
      urgency: 'overdue',
      tone: 'error'
    };
  }
  if (diffDays === 0) {
    return { label: 'Due today', urgency: 'today', tone: 'warning' };
  }
  if (diffDays === 1) {
    return { label: 'Due tomorrow', urgency: 'soon', tone: 'warning' };
  }
  if (diffDays <= 7) {
    return { label: `Due in ${diffDays}d`, urgency: 'soon', tone: 'warning' };
  }
  return { label: formatDay(dueDate), urgency: 'upcoming', tone: 'neutral' };
}

function earliestDate(dates: Iterable<string | undefined>): string | undefined {
  let earliest: string | undefined;
  for (const date of dates) {
    const trimmed = date?.trim();
    if (!trimmed) continue;
    if (!earliest || trimmed < earliest) earliest = trimmed;
  }
  return earliest;
}

function comparePersonalTasks(a: PersonalTask, b: PersonalTask): number {
  if (a.dueDate && b.dueDate) {
    const cmp = a.dueDate.localeCompare(b.dueDate);
    if (cmp !== 0) return cmp;
  } else if (a.dueDate) {
    return -1;
  } else if (b.dueDate) {
    return 1;
  }

  const titleCmp = a.title.localeCompare(b.title);
  if (titleCmp !== 0) return titleCmp;
  return a.id.localeCompare(b.id);
}

function formatUnits(count: number): string {
  return count === 1 ? '1 unit' : `${count} units`;
}

function summarizeTitles(titles: readonly string[]): string | undefined {
  if (titles.length === 0) return undefined;
  if (titles.length <= 2) return titles.join(', ');
  return `${titles[0]}, ${titles[1]} +${titles.length - 2} more`;
}

function grantFallbackDueLabel(grant: Grant): string {
  const note = grant.deadlineNote?.trim();
  if (grant.deadlineType === 'rolling') return note || 'Rolling';
  if (grant.deadlineType === 'tbd') return note || 'Date TBD';
  return 'No deadline';
}

function buildGrantTask(grant: Grant, isMentor: boolean, today: string): PersonalTask {
  const metaInfo = GRANT_STATUS_META[grant.status];
  const totalReqs = grant.requirements.length;
  const doneReqs = grant.requirements.filter((r) => r.done).length;
  const nextReq = grant.requirements.find((r) => !r.done);

  const dueDate = grant.deadlineType === 'fixed' ? grant.deadline?.trim() || undefined : undefined;
  const fallbackLabel = grantFallbackDueLabel(grant);

  let bucket: PersonalTaskBucket;
  let kind: PersonalTaskKind;
  let subtitle: string;
  let due: DueDescription;

  if (grant.status === 'submitted') {
    bucket = 'waiting';
    kind = 'grant_submitted';
    subtitle = nextReq ? `Next: ${nextReq.title} (${doneReqs}/${totalReqs})` : 'Awaiting funder decision';
    due = dueDate
      ? { label: formatDay(dueDate), urgency: 'upcoming', tone: 'neutral' }
      : { label: fallbackLabel, urgency: 'unscheduled', tone: 'neutral' };
  } else if (grant.status === 'awaiting_approval') {
    kind = 'grant_review';
    bucket = isMentor ? 'actionable' : 'waiting';
    if (nextReq) {
      subtitle = `Next: ${nextReq.title} (${doneReqs}/${totalReqs})`;
    } else {
      subtitle = isMentor ? 'Ready for sign-off' : 'Pending mentor sign-off';
    }
    due = describeDueDate(dueDate, today, fallbackLabel);
  } else {
    bucket = 'actionable';
    kind = 'grant_work';
    if (nextReq) {
      subtitle = `Next: ${nextReq.title} (${doneReqs}/${totalReqs})`;
    } else if (totalReqs > 0) {
      subtitle = `All ${totalReqs} requirements done`;
    } else {
      subtitle =
        grant.status === 'backlog'
          ? 'Check eligibility and add requirements'
          : 'Continue draft and add requirements';
    }
    due = describeDueDate(dueDate, today, fallbackLabel);
  }

  return {
    id: `grant:${grant._id}`,
    domain: 'grant',
    bucket,
    kind,
    title: grant.title,
    meta: ['Grant', grant.funder, formatUSD(grant.amount), grant.season || undefined]
      .filter(Boolean)
      .join(' · '),
    subtitle,
    statusLabel: metaInfo.label,
    statusTone: toneToStatusTone(metaInfo.tone),
    dueDate,
    dueLabel: due.label,
    dueUrgency: due.urgency,
    dueTone: due.tone,
    season: grant.season || undefined,
    target: { type: 'grant', grant }
  };
}

function buildSponsorTask(
  sponsor: Sponsor,
  contactById: ReadonlyMap<string, Contact>,
  today: string
): PersonalTask {
  const dueDate = sponsor.nextFollowUpDate!.trim();
  const due = describeDueDate(dueDate, today);
  const contact = sponsor.primaryContactId ? contactById.get(sponsor.primaryContactId) : undefined;

  const subtitleParts = [
    contact ? `Contact ${contact.name}` : undefined,
    sponsor.currentYearPledge ? `${formatUSD(sponsor.currentYearPledge)} pledge` : undefined
  ].filter(Boolean);

  return {
    id: `sponsor:${sponsor._id}`,
    domain: 'sponsor',
    bucket: 'actionable',
    kind: 'sponsor_followup',
    title: sponsor.name,
    meta: ['Sponsor', SPONSOR_STATUS_LABELS[sponsor.status]].join(' · '),
    subtitle: subtitleParts.join(' · ') || 'Reschedule or clear in sponsor details',
    statusLabel: 'Follow up',
    statusTone: 'teal',
    dueDate,
    dueLabel: due.label,
    dueUrgency: due.urgency,
    dueTone: due.tone,
    target: { type: 'sponsor', sponsor }
  };
}

/**
 * Derive all personal work items for the signed-in approved member across all
 * seasons, separating actionable items from waiting items and excluding closed
 * records, duplicates, and teamwide queues.
 */
export function derivePersonalDashboard(input: PersonalDashboardInput): PersonalDashboardSummary {
  const countsByDomain: Record<PersonalTaskDomain, number> = {
    grant: 0,
    sponsor: 0,
    purchasing: 0
  };

  if (input.user.role === 'viewer' || !input.user._id) {
    return {
      actionable: [],
      waiting: [],
      overdueCount: 0,
      upcomingSoonCount: 0,
      countsByDomain
    };
  }

  const today = input.today ?? todayISO();
  const isMentor = input.user.role === 'admin';
  const contactById = new Map((input.contacts ?? []).map((c) => [c._id, c]));
  const seasonById = new Map((input.seasons ?? []).map((s) => [s._id, s.label]));
  const requestById = new Map(input.purchasing.requests.map((r) => [r._id, r]));

  const actionable: PersonalTask[] = [];
  const waiting: PersonalTask[] = [];

  const pushTask = (task: PersonalTask) => {
    if (task.bucket === 'actionable') actionable.push(task);
    else waiting.push(task);
  };

  // 1. Active grants assigned directly to this user across all seasons.
  for (const grant of input.grants) {
    if (isGrantOutcome(grant.status)) continue;
    if (grant.assigneeId !== input.user._id) continue;
    pushTask(buildGrantTask(grant, isMentor, today));
  }

  // 2. Sponsor follow-ups assigned directly to this user with a follow-up date.
  for (const sponsor of input.sponsors) {
    if (sponsor.status === 'declined') continue;
    if (sponsor.followUpAssigneeId !== input.user._id) continue;
    if (!sponsor.nextFollowUpDate?.trim()) continue;
    pushTask(buildSponsorTask(sponsor, contactById, today));
  }

  // 3. Purchase requests: mentor claimed ready-to-buy items take precedence over
  //    requester waiting status so self-claimed requests are never duplicated.
  //    Gated on `isMentor` so a demoted mentor with a stale claim cannot buy.
  for (const request of input.purchasing.requests) {
    const remainingToBuy = Math.max(0, toBuy(request));
    const season = seasonById.get(request.seasonId);
    const dueDate = request.neededBy?.trim() || undefined;
    const due = describeDueDate(dueDate, today);

    if (isMentor && request.claimedByMe && remainingToBuy > 0) {
      const estTotal = (remainingToBuy * request.unitCents) / 100;
      pushTask({
        id: `buy:${request._id}`,
        domain: 'purchasing',
        bucket: 'actionable',
        kind: 'purchase_buy',
        title: `${remainingToBuy} × ${request.title}`,
        meta: ['Purchasing', request.vendor, season].filter(Boolean).join(' · '),
        subtitle: [
          formatUSD(estTotal),
          request.requesterName && !request.mine ? `For ${request.requesterName}` : undefined
        ]
          .filter(Boolean)
          .join(' · '),
        statusLabel: 'Ready to buy',
        statusTone: 'primary',
        dueDate,
        dueLabel: due.label,
        dueUrgency: due.urgency,
        dueTone: due.tone,
        season,
        target: { type: 'link', href: `/money?view=purchasing&buy=${request._id}` }
      });
      continue;
    }

    if (!request.mine) continue;

    if (request.status === 'pending') {
      const estTotal = (request.quantity * request.unitCents) / 100;
      pushTask({
        id: `request:${request._id}`,
        domain: 'purchasing',
        bucket: 'waiting',
        kind: 'purchase_request_pending',
        title: `${request.quantity} × ${request.title}`,
        meta: ['Request', request.vendor, season].filter(Boolean).join(' · '),
        subtitle: [formatUSD(estTotal), request.subsystem].filter(Boolean).join(' · '),
        statusLabel: 'Pending review',
        statusTone: 'warning',
        dueDate,
        dueLabel: due.label,
        dueUrgency: due.urgency,
        dueTone: due.tone,
        season,
        target: { type: 'link', href: `/money?view=purchasing&request=${request._id}` }
      });
      continue;
    }

    if (remainingToBuy > 0) {
      const estTotal = (remainingToBuy * request.unitCents) / 100;
      pushTask({
        id: `request:${request._id}`,
        domain: 'purchasing',
        bucket: 'waiting',
        kind: 'purchase_request_approved',
        title: `${remainingToBuy} × ${request.title}`,
        meta: ['Request', request.vendor, season].filter(Boolean).join(' · '),
        subtitle: [
          request.claimed ? `Buyer: ${request.buyerName ?? 'Assigned'}` : 'Needs a buyer',
          formatUSD(estTotal)
        ].join(' · '),
        statusLabel: 'Waiting to order',
        statusTone: 'info',
        dueDate,
        dueLabel: due.label,
        dueUrgency: due.urgency,
        dueTone: due.tone,
        season,
        target: { type: 'link', href: `/money?view=purchasing&request=${request._id}` }
      });
    }
  }

  // 4. Purchase orders: combine buyer paperwork/payment (mentors only via
  //    boughtByMe) and outstanding deliveries for items requested by me into
  //    at most one task per order so an order never duplicates.
  for (const order of input.purchasing.orders) {
    if (order.payment === 'void') continue;

    const boughtByMe = isMentor && order.boughtByMe;
    const needsReceipt = boughtByMe && order.documentation === 'missing';
    // Repayment is blocked until another mentor reviews the change this buyer proposed.
    const awaitingPayerReview = boughtByMe && !!order.payerChange?.mine;
    const needsPayment =
      boughtByMe && !awaitingPayerReview && (order.payment === 'unpaid' || order.payment === 'personal');

    const needsPayerReview = isMentor && !!order.payerChange && !order.payerChange.mine;

    const myOutstandingLines = order.lines.filter(
      (line) => line.quantity > line.received && requestById.get(line.requestId)?.mine
    );
    const myOutstandingUnits = myOutstandingLines.reduce(
      (sum, line) => sum + (line.quantity - line.received),
      0
    );

    const onlyAwaiting = awaitingPayerReview && !needsReceipt && myOutstandingUnits === 0;

    if (!needsReceipt && !needsPayment && !needsPayerReview && !onlyAwaiting && myOutstandingUnits === 0) {
      continue;
    }

    const season = seasonById.get(order.seasonId);
    const href = `/money?view=purchasing&order=${order._id}`;
    const expectedDate = order.expected?.trim() || undefined;
    const myNeededBy = earliestDate(
      myOutstandingLines.map((line) => requestById.get(line.requestId)?.neededBy)
    );

    if (needsReceipt || needsPayment || needsPayerReview || onlyAwaiting) {
      const orderTitles = [
        ...new Set(
          order.lines
            .map((line) => requestById.get(line.requestId)?.title)
            .filter((t): t is string => Boolean(t))
        )
      ];

      const paymentLabel =
        order.payment === 'personal' ? 'Owed' : 'Payment due';
      const statusLabel = needsPayerReview
        ? 'Review payer change'
        : needsPayment
          ? paymentLabel
          : onlyAwaiting
            ? 'Payer change waiting'
            : 'Missing receipt';
      const statusTone: StatusTone = needsPayerReview || needsPayment || onlyAwaiting ? 'warning' : 'error';
      const secondaryBadge: PersonalTaskBadge | undefined =
        (needsPayerReview || needsPayment) && needsReceipt ? { label: 'Missing receipt', tone: 'error' } : undefined;

      const title = order.reference
        ? `${order.vendor} · ${order.reference}`
        : orderTitles.length === 1
          ? `${order.vendor} · ${orderTitles[0]}`
          : `${order.vendor} order`;

      // Do not attach parts-needed dates as financial deadlines for paperwork
      // or payment. Only show an explicit delivery date when this order also
      // has outstanding units requested by the user.
      let dueDate: string | undefined;
      let dueLabel: string | undefined;
      let dueUrgency: DueUrgency = 'unscheduled';
      let dueTone: StatusTone = 'neutral';

      if (myOutstandingUnits > 0) {
        dueDate = expectedDate ?? myNeededBy;
        if (dueDate) {
          const due = describeDueDate(dueDate, today);
          dueUrgency = due.urgency;
          dueTone = due.tone;
          dueLabel = expectedDate
            ? `Expected ${formatDay(expectedDate)}`
            : `Needed ${formatDay(myNeededBy)}`;
        }
      }

      const subtitle = [
        summarizeTitles(orderTitles),
        myOutstandingUnits > 0 ? `${formatUnits(myOutstandingUnits)} undelivered` : undefined
      ]
        .filter(Boolean)
        .join(' · ');

      pushTask({
        id: `order:${order._id}`,
        domain: 'purchasing',
        bucket: onlyAwaiting ? 'waiting' : 'actionable',
        kind: 'purchase_order_buyer',
        title,
        meta: ['Order', formatUSD(order.totalCents / 100), season].filter(Boolean).join(' · '),
        subtitle: subtitle || 'Open order in Purchasing',
        statusLabel,
        statusTone,
        secondaryBadge,
        dueDate,
        dueLabel,
        dueUrgency,
        dueTone,
        season,
        target: { type: 'link', href }
      });
      continue;
    }

    // Outstanding delivery for items requested by me.
    const dueDate = expectedDate ?? myNeededBy;
    const deliveryDueNow = expectedDate
      ? expectedDate <= today
      : Boolean(myNeededBy && myNeededBy <= today);
    const myItemTitles = [
      ...new Set(
        myOutstandingLines
          .map((line) => requestById.get(line.requestId)?.title)
          .filter((t): t is string => Boolean(t))
      )
    ];

    const title =
      myItemTitles.length === 1
        ? `${myOutstandingUnits} × ${myItemTitles[0]}`
        : `${order.vendor} · ${formatUnits(myOutstandingUnits)} awaiting delivery`;

    const due = describeDueDate(dueDate, today, 'Ordered');
    const dueLabel =
      !deliveryDueNow && expectedDate
        ? `Expected ${formatDay(expectedDate)}`
        : !deliveryDueNow && myNeededBy
          ? `Needed ${formatDay(myNeededBy)}`
          : due.label;

    const subtitle = deliveryDueNow
      ? expectedDate
        ? `Expected ${formatDay(expectedDate)} · Confirm receipt`
        : `Needed ${formatDay(myNeededBy)} · Confirm receipt`
      : [order.buyerName ? `Ordered by ${order.buyerName}` : undefined, 'Confirm when it arrives']
          .filter(Boolean)
          .join(' · ');

    pushTask({
      id: `order:${order._id}`,
      domain: 'purchasing',
      bucket: deliveryDueNow ? 'actionable' : 'waiting',
      kind: 'purchase_order_delivery',
      title,
      meta: ['Delivery', order.vendor, order.reference, season].filter(Boolean).join(' · '),
      subtitle,
      statusLabel: deliveryDueNow ? 'Confirm arrival' : 'In transit',
      statusTone: deliveryDueNow ? 'primary' : 'info',
      dueDate,
      dueLabel,
      dueUrgency: due.urgency,
      dueTone: deliveryDueNow ? due.tone : 'neutral',
      season,
      target: { type: 'link', href }
    });
  }

  // 5. Money this person is waiting to get back. A mentor's own order already
  //    shows as their payment task above.
  const orderById = new Map(input.purchasing.orders.map((o) => [o._id, o]));
  for (const expense of input.expenses ?? []) {
    if (!expense.mine) continue;
    const owed = isOwed(expense);
    if (!owed && !needsApproval(expense)) continue;
    if (isMentor && expense.purchaseOrderId && orderById.get(expense.purchaseOrderId)?.boughtByMe) continue;
    pushTask({
      id: `reimbursement:${expense._id}`,
      domain: 'purchasing',
      bucket: 'waiting',
      kind: 'reimbursement',
      title: expense.title,
      meta: ['Reimbursement', expense.vendor, expense.season].filter(Boolean).join(' · '),
      subtitle: `${formatUSD(expenseCents(expense) / 100)} to pay you back`,
      statusLabel: owed ? 'Owed to you' : 'Needs approval',
      statusTone: 'warning',
      dueUrgency: 'unscheduled',
      dueTone: 'neutral',
      season: expense.season || undefined,
      target: { type: 'link', href: '/money?view=owed' }
    });
  }

  actionable.sort(comparePersonalTasks);
  waiting.sort(comparePersonalTasks);

  let overdueCount = 0;
  let upcomingSoonCount = 0;
  for (const task of actionable) {
    if (task.dueUrgency === 'overdue') {
      overdueCount++;
    } else if (task.dueUrgency === 'today' || task.dueUrgency === 'soon') {
      upcomingSoonCount++;
    }
    countsByDomain[task.domain]++;
  }
  for (const task of waiting) {
    countsByDomain[task.domain]++;
  }

  return {
    actionable,
    waiting,
    overdueCount,
    upcomingSoonCount,
    countsByDomain
  };
}

export interface MentorQueueRow {
  id: 'requests' | 'claims' | 'older' | 'receipts' | 'grants' | 'access';
  title: string;
  subtitle: string;
  count: number;
  href: string;
}

export interface MentorQueueInput {
  user: Pick<User, '_id' | 'role'>;
  grants: readonly Grant[];
  purchasing: { requests: readonly PurchaseRequest[] };
  expenses: readonly Expense[];
  accessRequests: readonly unknown[];
  /** Receipts waiting in the inbox. The server stops counting just past `MAX_RECEIPTS_SHOWN`. */
  pendingReceipts: number;
}

const MAX_RECEIPTS_SHOWN = 50;

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Work any mentor can pick up, one row per queue. Separate from
 * `derivePersonalDashboard`, which only lists what belongs to one person: a
 * grant assigned to this mentor is there, so it is left out here.
 */
export function deriveMentorQueue(input: MentorQueueInput): MentorQueueRow[] {
  if (input.user.role !== 'admin') return [];

  const requests = input.purchasing.requests.filter((r) => r.status === 'pending');
  const claims = input.expenses.filter(needsApproval);
  // Requests filed in Expenses before Purchasing existed.
  const older = input.expenses.filter(
    (e) => e.status === 'pending_approval' && !e.purchaseOrderId && !needsApproval(e)
  );
  const grants = input.grants.filter(
    (g) => g.status === 'awaiting_approval' && g.assigneeId !== input.user._id
  );

  const receipts = Math.min(input.pendingReceipts, MAX_RECEIPTS_SHOWN);

  const soonest = earliestDate(requests.map((r) => r.neededBy));
  const total = (rows: readonly Expense[]) =>
    formatUSD(rows.reduce((cents, e) => cents + expenseCents(e), 0) / 100);

  const rows: MentorQueueRow[] = [
    {
      id: 'requests',
      title: `${counted(requests.length, 'purchase request')} to review`,
      subtitle: [
        formatUSD(requests.reduce((cents, r) => cents + r.quantity * r.unitCents, 0) / 100),
        soonest && `First needed ${formatDay(soonest)}`
      ]
        .filter(Boolean)
        .join(' · '),
      count: requests.length,
      href: '/money?view=purchasing'
    },
    {
      id: 'claims',
      title: `${counted(claims.length, 'reimbursement')} to approve`,
      subtitle: total(claims),
      count: claims.length,
      href: '/money?view=owed'
    },
    {
      id: 'older',
      title: `${counted(older.length, 'older request')} to review`,
      subtitle: `${total(older)} · Filed in Expenses`,
      count: older.length,
      href: '/money?status=pending_approval'
    },
    {
      id: 'receipts',
      title:
        input.pendingReceipts > MAX_RECEIPTS_SHOWN
          ? `${MAX_RECEIPTS_SHOWN}+ receipts to review`
          : `${counted(receipts, 'receipt')} to review`,
      subtitle: 'In the receipt inbox',
      count: receipts,
      href: '/money/receipts'
    },
    {
      id: 'grants',
      title: `${counted(grants.length, 'grant')} to sign off`,
      subtitle: summarizeTitles(grants.map((g) => g.title)) ?? '',
      count: grants.length,
      href: '/grants'
    },
    {
      id: 'access',
      title: `${counted(input.accessRequests.length, 'access request')}`,
      subtitle: 'People asking to edit Cacao',
      count: input.accessRequests.length,
      href: '/admin'
    }
  ];
  return rows.filter((row) => row.count > 0);
}
