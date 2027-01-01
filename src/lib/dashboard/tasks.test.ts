import { describe, expect, it } from 'vitest';
import type { Contact, Expense, Grant, PurchaseOrder, PurchaseRequest, Season, Sponsor, User } from '$lib/types';
import {
  deriveMentorQueue,
  derivePersonalDashboard,
  describeDueDate,
  resolveDashboardView
} from './tasks';

const TODAY = '2026-12-29';

const studentUser: Pick<User, '_id' | 'role'> = { _id: 'user_student', role: 'student' };
const mentorUser: Pick<User, '_id' | 'role'> = { _id: 'user_mentor', role: 'admin' };
const viewerUser: Pick<User, '_id' | 'role'> = { _id: 'guest_viewer', role: 'viewer' };

const seasons: Season[] = [
  { _id: 's_2627', label: '2026-2027', startDate: '2026-09-01', endDate: '2027-08-31', isCurrent: true },
  { _id: 's_2526', label: '2025-2026', startDate: '2025-09-01', endDate: '2026-08-31', isCurrent: false }
];

function makeGrant(over: Partial<Grant> = {}): Grant {
  return {
    _id: 'g_1',
    title: 'Thomaston Savings Bank Grant',
    funder: 'Thomaston Savings Bank',
    amount: 5000,
    currency: 'USD',
    status: 'drafting',
    deadline: '2027-01-10',
    deadlineType: 'fixed',
    priority: 'high',
    seasonId: 's_2627',
    season: '2026-2027',
    requirements: [
      { id: 'r1', title: 'Collect EIN letter', done: true },
      { id: 'r2', title: 'Write project narrative', done: false },
      { id: 'r3', title: 'Attach season budget', done: false }
    ],
    order: 1000,
    updatedAt: 0,
    assigneeId: studentUser._id,
    assigneeName: 'Alex M',
    ...over
  };
}

function makeSponsor(over: Partial<Sponsor> = {}): Sponsor {
  return {
    _id: 'sp_1',
    name: 'Acme Precision',
    category: 'corporate',
    tier: 'gold',
    status: 'in_discussion',
    totalDonated: 2500,
    currentYearPledge: 2500,
    nextFollowUpDate: '2027-01-03',
    followUpAssigneeId: studentUser._id,
    updatedAt: 0,
    annualHistory: [],
    ...over
  };
}

function makeRequest(over: Partial<PurchaseRequest> = {}): PurchaseRequest {
  return {
    _id: 'req_1',
    version: 1,
    title: 'Kraken X60 Motors',
    vendor: 'West Coast Products',
    quantity: 4,
    unitCents: 21799,
    category: 'robot_parts',
    seasonId: 's_2627',
    status: 'pending',
    neededBy: '2027-01-05',
    mine: true,
    requesterName: 'Alex M',
    claimed: false,
    claimedByMe: false,
    ordered: 0,
    received: 0,
    ...over
  };
}

function makeOrder(over: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    _id: 'ord_1',
    seasonId: 's_2627',
    vendor: 'West Coast Products',
    account: 'hcb_bank',
    reference: 'WCP-4491',
    expected: '2027-01-04',
    estimateCents: 87196,
    totalCents: 89000,
    cancelledCents: 0,
    payment: 'paid',
    documentation: 'reconciled',
    boughtByMe: false,
    lines: [],
    ...over
  };
}

function makeExpense(over: Partial<Expense> = {}): Expense {
  return {
    _id: 'exp_1',
    title: 'Bearings',
    vendor: 'Example Supply',
    amount: 40,
    currency: 'USD',
    category: 'robot_parts',
    status: 'pending_approval',
    paymentMethod: 'personal_reimbursement',
    seasonId: 's_2627',
    season: '2026-2027',
    mine: false,
    createdAt: 0,
    updatedAt: 0,
    ...over
  };
}

describe('deriveMentorQueue', () => {
  const input = {
    user: mentorUser,
    grants: [
      makeGrant({ _id: 'g_team', title: 'Team grant', status: 'awaiting_approval' }),
      makeGrant({ _id: 'g_mine', status: 'awaiting_approval', assigneeId: mentorUser._id }),
      makeGrant({ _id: 'g_draft' })
    ],
    purchasing: {
      requests: [
        makeRequest({ _id: 'a', quantity: 2, unitCents: 1000, neededBy: '2027-01-09' }),
        makeRequest({ _id: 'b', quantity: 1, unitCents: 500, neededBy: '2027-01-05' }),
        makeRequest({ _id: 'c', status: 'approved' })
      ]
    },
    expenses: [
      makeExpense(),
      makeExpense({ _id: 'old', paymentMethod: 'hcb_card' }),
      // Already decided in Purchasing: a debt, not a claim.
      makeExpense({ _id: 'order', purchaseOrderId: 'ord_1' }),
      makeExpense({ _id: 'approved', status: 'approved' })
    ],
    accessRequests: [{}, {}],
    pendingReceipts: 3
  };

  it('counts each queue once and leaves out grants already in My tasks', () => {
    expect(deriveMentorQueue(input)).toEqual([
      {
        id: 'requests',
        title: '2 purchase requests to review',
        subtitle: '$25.00 · First needed Jan 5, 2027',
        count: 2,
        href: '/money?view=purchasing'
      },
      {
        id: 'claims',
        title: '1 reimbursement to approve',
        subtitle: '$40.00',
        count: 1,
        href: '/money?view=owed'
      },
      {
        id: 'older',
        title: '1 older request to review',
        subtitle: '$40.00 · Filed in Expenses',
        count: 1,
        href: '/money?status=pending_approval'
      },
      {
        id: 'receipts',
        title: '3 receipts to review',
        subtitle: 'In the receipt inbox',
        count: 3,
        href: '/money/receipts'
      },
      { id: 'grants', title: '1 grant to sign off', subtitle: 'Team grant', count: 1, href: '/grants' },
      {
        id: 'access',
        title: '2 access requests',
        subtitle: 'People asking to edit Cacao',
        count: 2,
        href: '/admin'
      }
    ]);
  });

  it('shows a capped receipt count and no row for an empty inbox', () => {
    const receipts = (pendingReceipts: number) =>
      deriveMentorQueue({ ...input, pendingReceipts }).find((row) => row.id === 'receipts');
    expect(receipts(1)?.title).toBe('1 receipt to review');
    expect(receipts(50)?.title).toBe('50 receipts to review');
    expect(receipts(51)).toMatchObject({ title: '50+ receipts to review', count: 50 });
    expect(receipts(0)).toBeUndefined();
  });

  it('is empty for anyone who is not a mentor', () => {
    expect(deriveMentorQueue({ ...input, user: studentUser })).toEqual([]);
    expect(deriveMentorQueue({ ...input, user: viewerUser })).toEqual([]);
  });
});

describe('own reimbursements', () => {
  const derive = (user: Pick<User, '_id' | 'role'>, expenses: Expense[], orders: PurchaseOrder[] = []) =>
    derivePersonalDashboard({
      user,
      grants: [],
      sponsors: [],
      purchasing: { requests: [], orders },
      expenses,
      today: TODAY
    });

  it('lists only unpaid money owed to this person', () => {
    const { actionable, waiting } = derive(studentUser, [
      makeExpense({ _id: 'claim', title: 'A', mine: true }),
      makeExpense({ _id: 'owed', title: 'B', mine: true, status: 'approved' }),
      makeExpense({ _id: 'paid', mine: true, status: 'reimbursed' }),
      makeExpense({ _id: 'other', status: 'approved' })
    ]);
    expect(actionable).toEqual([]);
    expect(waiting.map((t) => [t.id, t.statusLabel])).toEqual([
      ['reimbursement:claim', 'Needs approval'],
      ['reimbursement:owed', 'Owed to you']
    ]);
  });

  it("does not repeat a mentor's own personal order", () => {
    const expense = makeExpense({ mine: true, purchaseOrderId: 'ord_1' });
    const order = makeOrder({ payment: 'personal', boughtByMe: true, expenseId: expense._id });
    const { actionable, waiting } = derive(mentorUser, [expense], [order]);
    expect(actionable.map((t) => t.id)).toEqual(['order:ord_1']);
    expect(waiting).toEqual([]);
  });
});

describe('describeDueDate', () => {
  it('classifies overdue, today, soon, upcoming, and unscheduled dates using local calendar days', () => {
    expect(describeDueDate('2026-12-26', TODAY)).toEqual({
      label: '3d overdue',
      urgency: 'overdue',
      tone: 'error'
    });
    expect(describeDueDate('2026-12-29', TODAY)).toEqual({
      label: 'Due today',
      urgency: 'today',
      tone: 'warning'
    });
    expect(describeDueDate('2026-12-30', TODAY)).toEqual({
      label: 'Due tomorrow',
      urgency: 'soon',
      tone: 'warning'
    });
    expect(describeDueDate('2027-01-05', TODAY)).toEqual({
      label: 'Due in 7d',
      urgency: 'soon',
      tone: 'warning'
    });
    expect(describeDueDate('2027-01-15', TODAY)).toEqual({
      label: 'Jan 15, 2027',
      urgency: 'upcoming',
      tone: 'neutral'
    });
    expect(describeDueDate(undefined, TODAY, 'Rolling')).toEqual({
      label: 'Rolling',
      urgency: 'unscheduled',
      tone: 'neutral'
    });
  });
});

describe('derivePersonalDashboard', () => {
  it('returns empty results for viewers even when records exist', () => {
    const result = derivePersonalDashboard({
      user: viewerUser,
      grants: [makeGrant({ assigneeId: viewerUser._id })],
      sponsors: [makeSponsor({ followUpAssigneeId: viewerUser._id })],
      purchasing: {
        requests: [makeRequest({ mine: true })],
        orders: [makeOrder({ boughtByMe: true, payment: 'unpaid', documentation: 'missing' })]
      },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toEqual([]);
    expect(result.waiting).toEqual([]);
    expect(result.overdueCount).toBe(0);
    expect(result.upcomingSoonCount).toBe(0);
  });

  it('includes active grants assigned to the user across seasons, shows next incomplete requirement, and excludes closed or unassigned grants', () => {
    const drafting = makeGrant({
      _id: 'g_draft',
      seasonId: 's_2526',
      season: '2025-2026',
      status: 'drafting',
      deadline: '2027-01-02'
    });
    const reviewStudent = makeGrant({
      _id: 'g_review',
      title: 'NASA Grant',
      status: 'awaiting_approval',
      deadline: '2027-01-08',
      requirements: [{ id: 'r1', title: 'Draft', done: true }]
    });
    const submitted = makeGrant({
      _id: 'g_submitted',
      title: 'Gene Haas Grant',
      status: 'submitted',
      deadline: '2026-12-15', // already submitted; should not read as overdue
      requirements: [{ id: 'r1', title: 'Submit form', done: true }]
    });
    const awarded = makeGrant({ _id: 'g_awarded', status: 'awarded' });
    const declined = makeGrant({ _id: 'g_declined', status: 'declined' });
    const dropped = makeGrant({ _id: 'g_dropped', status: 'dropped' });
    const unassigned = makeGrant({ _id: 'g_unassigned', assigneeId: undefined });
    const someoneElse = makeGrant({ _id: 'g_other', assigneeId: 'user_other' });

    const result = derivePersonalDashboard({
      user: studentUser,
      grants: [drafting, reviewStudent, submitted, awarded, declined, dropped, unassigned, someoneElse],
      sponsors: [],
      purchasing: { requests: [], orders: [] },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toHaveLength(1);
    expect(result.actionable[0].id).toBe('grant:g_draft');
    expect(result.actionable[0].subtitle).toBe('Next: Write project narrative (1/3)');
    expect(result.actionable[0].season).toBe('2025-2026');
    expect(result.actionable[0].target).toEqual({ type: 'grant', grant: drafting });

    expect(result.waiting.map((t) => t.id)).toEqual(['grant:g_submitted', 'grant:g_review']);
    expect(result.waiting[0].dueTone).toBe('neutral');
    expect(result.waiting[0].dueUrgency).toBe('upcoming');
    expect(result.waiting[1].subtitle).toBe('Pending mentor sign-off');
  });

  it('treats awaiting_approval grants assigned to a mentor as actionable', () => {
    const reviewMentor = makeGrant({
      _id: 'g_review_mentor',
      status: 'awaiting_approval',
      assigneeId: mentorUser._id,
      requirements: [{ id: 'r1', title: 'Sign off budget', done: false }]
    });

    const result = derivePersonalDashboard({
      user: mentorUser,
      grants: [reviewMentor],
      sponsors: [],
      purchasing: { requests: [], orders: [] },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toHaveLength(1);
    expect(result.actionable[0].id).toBe('grant:g_review_mentor');
    expect(result.actionable[0].subtitle).toBe('Next: Sign off budget (0/1)');
    expect(result.waiting).toHaveLength(0);
  });

  it('includes sponsor follow-ups assigned to the user with a nextFollowUpDate and excludes cleared, declined, or other assignees', () => {
    const contacts: Contact[] = [
      {
        _id: 'c_1',
        sponsorId: 'sp_mine',
        name: 'Jordan Lee',
        title: 'Community Relations',
        email: 'jordan@acme.example',
        isPrimary: true,
        preferredMethod: 'email',
        updatedAt: 0
      }
    ];

    const mine = makeSponsor({
      _id: 'sp_mine',
      primaryContactId: 'c_1',
      followUpAssigneeId: studentUser._id,
      nextFollowUpDate: '2026-12-27'
    });
    const cleared = makeSponsor({
      _id: 'sp_cleared',
      followUpAssigneeId: studentUser._id,
      nextFollowUpDate: undefined
    });
    const declined = makeSponsor({
      _id: 'sp_declined',
      status: 'declined',
      followUpAssigneeId: studentUser._id,
      nextFollowUpDate: '2027-01-10'
    });
    const otherUser = makeSponsor({
      _id: 'sp_other',
      followUpAssigneeId: 'user_other',
      nextFollowUpDate: '2027-01-01'
    });
    const teamwideUnassigned = makeSponsor({
      _id: 'sp_unassigned',
      status: 'stale_renewal_due',
      followUpAssigneeId: undefined,
      nextFollowUpDate: '2026-12-01'
    });

    const result = derivePersonalDashboard({
      user: studentUser,
      grants: [],
      sponsors: [mine, cleared, declined, otherUser, teamwideUnassigned],
      contacts,
      purchasing: { requests: [], orders: [] },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toHaveLength(1);
    expect(result.actionable[0]).toMatchObject({
      id: 'sponsor:sp_mine',
      domain: 'sponsor',
      meta: 'Sponsor · In discussion',
      dueDate: '2026-12-27',
      dueUrgency: 'overdue',
      dueLabel: '2d overdue',
      target: { type: 'sponsor', sponsor: mine }
    });
    expect(result.actionable[0].subtitle).toContain('Contact Jordan Lee');
    expect(result.waiting).toHaveLength(0);
  });

  it('derives purchasing requests and deep links without teamwide queues, closed items, or self-claim duplicates', () => {
    const myPending = makeRequest({
      _id: 'req_pending',
      status: 'pending',
      mine: true,
      neededBy: '2027-01-06'
    });
    const myApprovedWaiting = makeRequest({
      _id: 'req_approved',
      status: 'approved',
      mine: true,
      claimed: true,
      buyerName: 'Mentor Pat',
      claimedByMe: false,
      quantity: 3,
      ordered: 0,
      neededBy: '2027-01-04'
    });
    const selfClaimed = makeRequest({
      _id: 'req_self_claimed',
      title: 'CANcoders',
      status: 'approved',
      mine: true,
      claimed: true,
      claimedByMe: true,
      quantity: 2,
      ordered: 0,
      neededBy: '2027-01-02'
    });
    const claimedForSomeoneElse = makeRequest({
      _id: 'req_claimed_other',
      title: 'Polycarb Sheet',
      status: 'approved',
      mine: false,
      requesterName: 'Sam R',
      claimed: true,
      claimedByMe: true,
      quantity: 5,
      ordered: 2,
      neededBy: '2027-01-03'
    });
    const teamPending = makeRequest({
      _id: 'req_team_pending',
      status: 'pending',
      mine: false,
      claimedByMe: false
    });
    const teamUnclaimedApproved = makeRequest({
      _id: 'req_team_buy',
      status: 'approved',
      mine: false,
      claimed: false,
      claimedByMe: false
    });
    const myDeclined = makeRequest({ _id: 'req_declined', status: 'declined', mine: true });
    const myCancelled = makeRequest({ _id: 'req_cancelled', status: 'cancelled', mine: true });
    const myCompleted = makeRequest({
      _id: 'req_done',
      status: 'approved',
      mine: true,
      quantity: 2,
      ordered: 2,
      received: 2
    });

    const result = derivePersonalDashboard({
      user: mentorUser,
      grants: [],
      sponsors: [],
      purchasing: {
        requests: [
          myPending,
          myApprovedWaiting,
          selfClaimed,
          claimedForSomeoneElse,
          teamPending,
          teamUnclaimedApproved,
          myDeclined,
          myCancelled,
          myCompleted
        ],
        orders: []
      },
      seasons,
      today: TODAY
    });

    expect(result.actionable.map((t) => ({ id: t.id, target: t.target }))).toEqual([
      {
        id: 'buy:req_self_claimed',
        target: { type: 'link', href: '/money?view=purchasing&buy=req_self_claimed' }
      },
      {
        id: 'buy:req_claimed_other',
        target: { type: 'link', href: '/money?view=purchasing&buy=req_claimed_other' }
      }
    ]);
    // Self-claimed request must not also appear in waiting.
    expect(result.waiting.map((t) => ({ id: t.id, target: t.target }))).toEqual([
      {
        id: 'request:req_approved',
        target: { type: 'link', href: '/money?view=purchasing&request=req_approved' }
      },
      {
        id: 'request:req_pending',
        target: { type: 'link', href: '/money?view=purchasing&request=req_pending' }
      }
    ]);
    expect(result.actionable[1].title).toBe('3 × Polycarb Sheet');
  });

  it('gates claimedByMe buying actions on mentor role so demoted mentors do not see ready-to-buy actions', () => {
    const staleClaimOther = makeRequest({
      _id: 'req_stale_other',
      title: 'Pneumatics Kit',
      status: 'approved',
      mine: false,
      claimed: true,
      claimedByMe: true,
      quantity: 1,
      ordered: 0,
      neededBy: '2027-01-02'
    });
    const staleClaimMine = makeRequest({
      _id: 'req_stale_mine',
      title: 'Limelight 4',
      status: 'approved',
      mine: true,
      claimed: true,
      claimedByMe: true,
      quantity: 1,
      ordered: 0,
      neededBy: '2027-01-03'
    });

    const result = derivePersonalDashboard({
      user: studentUser,
      grants: [],
      sponsors: [],
      purchasing: { requests: [staleClaimOther, staleClaimMine], orders: [] },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toHaveLength(0);
    // Their own request still stays tracked under waiting, linking to &request=ID.
    expect(result.waiting.map((t) => ({ id: t.id, target: t.target }))).toEqual([
      {
        id: 'request:req_stale_mine',
        target: { type: 'link', href: '/money?view=purchasing&request=req_stale_mine' }
      }
    ]);
  });

  it('combines missing documentation and payment due into one actionable order task for mentors only, omitting dates unless delivery is outstanding', () => {
    const reqForOrder = makeRequest({
      _id: 'req_o1',
      title: 'Aluminum Tubing',
      status: 'approved',
      mine: true,
      quantity: 2,
      ordered: 2,
      received: 0,
      neededBy: '2027-01-03'
    });
    const reqOther = makeRequest({
      _id: 'req_o2',
      title: 'Rivets',
      status: 'approved',
      mine: false,
      quantity: 1,
      ordered: 1,
      received: 1,
      neededBy: '2026-12-20'
    });

    const myUnpaidMissingDocWithDelivery = makeOrder({
      _id: 'ord_both',
      boughtByMe: true,
      payment: 'unpaid',
      documentation: 'missing',
      expected: '2027-01-02',
      lines: [{ _id: 'l1', requestId: 'req_o1', quantity: 2, received: 0, cancelled: 0 }]
    });
    const myPersonalRepaymentNoDelivery = makeOrder({
      _id: 'ord_personal',
      boughtByMe: true,
      payment: 'personal',
      documentation: 'linked',
      expected: '2026-12-22',
      lines: [{ _id: 'l2', requestId: 'req_o2', quantity: 1, received: 1, cancelled: 0 }]
    });
    const myFullyClosed = makeOrder({
      _id: 'ord_closed',
      boughtByMe: true,
      payment: 'paid',
      documentation: 'reconciled',
      lines: [{ _id: 'l3', requestId: 'req_o2', quantity: 1, received: 1, cancelled: 0 }]
    });
    const myVoided = makeOrder({
      _id: 'ord_void',
      boughtByMe: true,
      payment: 'void',
      documentation: undefined,
      lines: [{ _id: 'l4', requestId: 'req_o2', quantity: 0, received: 0, cancelled: 1 }]
    });
    const otherMentorsOrder = makeOrder({
      _id: 'ord_other_mentor',
      boughtByMe: false,
      payment: 'unpaid',
      documentation: 'missing',
      lines: [{ _id: 'l5', requestId: 'req_o2', quantity: 1, received: 1, cancelled: 0 }]
    });

    const mentorResult = derivePersonalDashboard({
      user: mentorUser,
      grants: [],
      sponsors: [],
      purchasing: {
        requests: [reqForOrder, reqOther],
        orders: [
          myUnpaidMissingDocWithDelivery,
          myPersonalRepaymentNoDelivery,
          myFullyClosed,
          myVoided,
          otherMentorsOrder
        ]
      },
      seasons,
      today: TODAY
    });

    expect(mentorResult.actionable).toHaveLength(2);
    // Order with outstanding delivery requested by me carries explicit delivery date.
    expect(mentorResult.actionable[0]).toMatchObject({
      id: 'order:ord_both',
      statusLabel: 'Payment due',
      secondaryBadge: { label: 'Missing receipt', tone: 'error' },
      dueDate: '2027-01-02',
      dueLabel: 'Expected Jan 2, 2027',
      target: { type: 'link', href: '/money?view=purchasing&order=ord_both' }
    });
    expect(mentorResult.actionable[0].subtitle).toContain('Aluminum Tubing');
    expect(mentorResult.actionable[0].subtitle).toContain('2 units undelivered');

    // Delivered order needing repayment only omits misleading parts-needed/delivery dates.
    expect(mentorResult.actionable[1]).toMatchObject({
      id: 'order:ord_personal',
      statusLabel: 'Owed',
      secondaryBadge: undefined,
      dueDate: undefined,
      dueLabel: undefined,
      dueUrgency: 'unscheduled',
      target: { type: 'link', href: '/money?view=purchasing&order=ord_personal' }
    });
    expect(mentorResult.waiting).toHaveLength(0);

    // Non-mentors must never receive buyer-only tasks even if boughtByMe were true.
    const studentResult = derivePersonalDashboard({
      user: studentUser,
      grants: [],
      sponsors: [],
      purchasing: {
        requests: [reqOther],
        orders: [myPersonalRepaymentNoDelivery]
      },
      seasons,
      today: TODAY
    });
    expect(studentResult.actionable).toHaveLength(0);
    expect(studentResult.waiting).toHaveLength(0);
  });

  it('asks every mentor except the one who proposed it to review a payer change', () => {
    const order = (mine: boolean) =>
      makeOrder({
        _id: 'ord_payer',
        boughtByMe: false,
        payment: 'personal',
        documentation: 'linked',
        lines: [],
        payerChange: { requestedAt: 1, payerName: 'Sam T', requestedByName: 'Mentor A', mine }
      });
    const derive = (user: Pick<User, '_id' | 'role'>, mine: boolean) =>
      derivePersonalDashboard({
        user,
        grants: [],
        sponsors: [],
        purchasing: { requests: [], orders: [order(mine)] },
        today: TODAY
      });
    expect(derive(mentorUser, false).actionable).toMatchObject([
      {
        id: 'order:ord_payer',
        statusLabel: 'Review payer change',
        statusTone: 'warning',
        target: { type: 'link', href: '/money?view=purchasing&order=ord_payer' }
      }
    ]);
    expect(derive(mentorUser, true).actionable).toHaveLength(0);
    expect(derive(studentUser, false).actionable).toHaveLength(0);
  });

  it('shows the buyer who proposed a payer change that repayment is waiting, keeping receipt work', () => {
    const derive = (documentation: PurchaseOrder['documentation']) =>
      derivePersonalDashboard({
        user: mentorUser,
        grants: [],
        sponsors: [],
        purchasing: {
          requests: [],
          orders: [
            makeOrder({
              boughtByMe: true,
              payment: 'personal',
              documentation,
              payerChange: { requestedAt: 1, payerName: 'Sam T', requestedByName: 'Mentor A', mine: true }
            })
          ]
        },
        today: TODAY
      });
    const waiting = derive('linked');
    expect(waiting.actionable).toHaveLength(0);
    expect(waiting.waiting).toMatchObject([{ statusLabel: 'Payer change waiting', statusTone: 'warning' }]);
    const receipt = derive('missing');
    expect(receipt.actionable).toMatchObject([{ statusLabel: 'Missing receipt', statusTone: 'error' }]);
    expect(receipt.waiting).toHaveLength(0);
  });

  it('tracks outstanding deliveries of items requested by me and separates due check-ins from in-transit shipments', () => {
    const reqArrived = makeRequest({
      _id: 'req_arrived',
      title: 'NEO Vortex',
      status: 'approved',
      mine: true,
      quantity: 2,
      ordered: 2,
      received: 0,
      neededBy: '2027-01-10'
    });
    const reqInTransit = makeRequest({
      _id: 'req_transit',
      title: 'Belts & Pulleys',
      status: 'approved',
      mine: true,
      quantity: 4,
      ordered: 4,
      received: 1,
      neededBy: '2027-01-12'
    });
    const reqSomeoneElse = makeRequest({
      _id: 'req_else',
      title: 'Sensor Kit',
      status: 'approved',
      mine: false,
      quantity: 1,
      ordered: 1,
      received: 0,
      neededBy: '2026-12-20'
    });

    const arrivedOrder = makeOrder({
      _id: 'ord_arrived',
      vendor: 'REV Robotics',
      expected: '2026-12-28',
      lines: [{ _id: 'la', requestId: 'req_arrived', quantity: 2, received: 0, cancelled: 0 }]
    });
    const transitOrder = makeOrder({
      _id: 'ord_transit',
      vendor: 'WCP',
      expected: '2027-01-08',
      lines: [{ _id: 'lt', requestId: 'req_transit', quantity: 4, received: 1, cancelled: 0 }]
    });
    const otherPersonsOrder = makeOrder({
      _id: 'ord_other',
      vendor: 'AndyMark',
      expected: '2026-12-20',
      lines: [{ _id: 'lo', requestId: 'req_else', quantity: 1, received: 0, cancelled: 0 }]
    });

    const result = derivePersonalDashboard({
      user: studentUser,
      grants: [],
      sponsors: [],
      purchasing: {
        requests: [reqArrived, reqInTransit, reqSomeoneElse],
        orders: [arrivedOrder, transitOrder, otherPersonsOrder]
      },
      seasons,
      today: TODAY
    });

    expect(result.actionable).toHaveLength(1);
    expect(result.actionable[0]).toMatchObject({
      id: 'order:ord_arrived',
      title: '2 × NEO Vortex',
      statusLabel: 'Confirm arrival',
      dueUrgency: 'overdue',
      target: { type: 'link', href: '/money?view=purchasing&order=ord_arrived' }
    });

    expect(result.waiting).toHaveLength(1);
    expect(result.waiting[0]).toMatchObject({
      id: 'order:ord_transit',
      title: '3 × Belts & Pulleys',
      statusLabel: 'In transit',
      dueLabel: 'Expected Jan 8, 2027',
      target: { type: 'link', href: '/money?view=purchasing&order=ord_transit' }
    });
  });

  it('sorts actionable items by deadline ascending with undated items last and keeps overdue distinct from upcomingSoonCount', () => {
    const rollingGrant = makeGrant({
      _id: 'g_rolling',
      title: 'Rolling Community Grant',
      deadlineType: 'rolling',
      deadline: undefined,
      assigneeId: mentorUser._id
    });
    const overdueSponsor = makeSponsor({
      _id: 'sp_late',
      name: 'Late Sponsor',
      followUpAssigneeId: mentorUser._id,
      nextFollowUpDate: '2026-12-25'
    });
    const dueTomorrowBuy = makeRequest({
      _id: 'req_soon',
      title: 'Urgent Bolts',
      status: 'approved',
      claimed: true,
      claimedByMe: true,
      quantity: 1,
      ordered: 0,
      neededBy: '2026-12-30'
    });
    const laterGrant = makeGrant({
      _id: 'g_later',
      title: 'Spring STEM Grant',
      deadlineType: 'fixed',
      deadline: '2027-02-15',
      assigneeId: mentorUser._id
    });

    const result = derivePersonalDashboard({
      user: mentorUser,
      grants: [rollingGrant, laterGrant],
      sponsors: [overdueSponsor],
      purchasing: { requests: [dueTomorrowBuy], orders: [] },
      seasons,
      today: TODAY
    });

    expect(result.actionable.map((t) => t.id)).toEqual([
      'sponsor:sp_late',
      'buy:req_soon',
      'grant:g_later',
      'grant:g_rolling'
    ]);
    expect(result.overdueCount).toBe(1);
    expect(result.upcomingSoonCount).toBe(1);
    expect(result.countsByDomain).toEqual({ grant: 2, sponsor: 1, purchasing: 1 });
  });

  it('handles partial orders, partial cancellations, undated deliveries, paid missing-doc orders without misleading dates, and active paid sponsor follow-ups', () => {
    const partialReq = makeRequest({
      _id: 'req_partial',
      title: 'Swerve Modules',
      status: 'approved',
      mine: true,
      quantity: 4,
      ordered: 2,
      received: 0,
      neededBy: '2027-01-15'
    });
    const cancelledRemainderReq = makeRequest({
      _id: 'req_part_cancel',
      title: 'Gearboxes',
      status: 'cancelled',
      mine: true,
      quantity: 4,
      ordered: 1,
      received: 0,
      neededBy: '2026-12-29'
    });
    const deliveredReq = makeRequest({
      _id: 'req_delivered',
      title: 'Fasteners',
      status: 'approved',
      mine: false,
      quantity: 1,
      ordered: 1,
      received: 1,
      neededBy: '2026-12-20'
    });

    const partialOrderNoEta = makeOrder({
      _id: 'ord_partial',
      vendor: 'SDS',
      expected: undefined,
      lines: [{ _id: 'lp', requestId: 'req_partial', quantity: 2, received: 0, cancelled: 0 }]
    });
    const dueNoEtaOrder = makeOrder({
      _id: 'ord_due_no_eta',
      vendor: 'WCP',
      expected: undefined,
      lines: [{ _id: 'lc', requestId: 'req_part_cancel', quantity: 1, received: 0, cancelled: 0 }]
    });
    const paidMissingReceipt = makeOrder({
      _id: 'ord_missing_doc',
      vendor: 'McMaster-Carr',
      boughtByMe: true,
      payment: 'paid',
      documentation: 'missing',
      expected: undefined,
      lines: [{ _id: 'ld', requestId: 'req_delivered', quantity: 1, received: 1, cancelled: 0 }]
    });
    const paidActiveSponsor = makeSponsor({
      _id: 'sp_active',
      name: 'Active Partner Inc',
      status: 'paid_active',
      followUpAssigneeId: mentorUser._id,
      nextFollowUpDate: '2027-01-20'
    });

    const result = derivePersonalDashboard({
      user: mentorUser,
      grants: [],
      sponsors: [paidActiveSponsor],
      purchasing: {
        requests: [partialReq, cancelledRemainderReq, deliveredReq],
        orders: [partialOrderNoEta, dueNoEtaOrder, paidMissingReceipt]
      },
      seasons,
      today: TODAY
    });

    expect(result.actionable.map((t) => ({ id: t.id, status: t.statusLabel, dueLabel: t.dueLabel }))).toEqual([
      { id: 'order:ord_due_no_eta', status: 'Confirm arrival', dueLabel: 'Due today' },
      { id: 'sponsor:sp_active', status: 'Follow up', dueLabel: 'Jan 20, 2027' },
      { id: 'order:ord_missing_doc', status: 'Missing receipt', dueLabel: undefined }
    ]);
    expect(result.overdueCount).toBe(0);
    expect(result.upcomingSoonCount).toBe(1);

    expect(result.waiting.map((t) => ({ id: t.id, title: t.title, status: t.statusLabel, dueLabel: t.dueLabel }))).toEqual([
      {
        id: 'order:ord_partial',
        title: '2 × Swerve Modules',
        status: 'In transit',
        dueLabel: 'Needed Jan 15, 2027'
      },
      {
        id: 'request:req_partial',
        title: '2 × Swerve Modules',
        status: 'Waiting to order',
        dueLabel: 'Jan 15, 2027'
      }
    ]);
  });
});

describe('resolveDashboardView', () => {
  it('defaults to team and keeps viewers locked to team even when tasks is requested', () => {
    expect(resolveDashboardView(null, 'viewer')).toBe('team');
    expect(resolveDashboardView('tasks', 'viewer')).toBe('team');
    expect(resolveDashboardView(null, 'student')).toBe('team');
    expect(resolveDashboardView('team', 'student')).toBe('team');
    expect(resolveDashboardView('unknown', 'admin')).toBe('team');
    expect(resolveDashboardView('tasks', 'student')).toBe('tasks');
    expect(resolveDashboardView('tasks', 'admin')).toBe('tasks');
  });
});
