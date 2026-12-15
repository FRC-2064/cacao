import { describe, it, expect } from 'vitest';
import {
  computeBalances,
  expenseDebitsAccount,
  expenseEffectiveDate,
  expenseIsPendingOutflow,
  type BalanceExpense,
  type BalanceDeposit,
  type BalanceTransfer,
  type AccountConfig
} from './balances';

const config = (over: Partial<AccountConfig> = {}): AccountConfig => ({
  account: 'school_account',
  openingBalance: 1000,
  asOfDate: '2026-01-01',
  ...over
});

const expense = (over: Partial<BalanceExpense> = {}): BalanceExpense => ({
  amount: 100,
  finalPaidAmount: undefined,
  status: 'purchased',
  account: 'school_account',
  purchasedAt: Date.parse('2026-06-01T12:00:00Z'),
  reimbursedAt: undefined,
  createdAt: Date.parse('2026-05-01T12:00:00Z'),
  ...over
});

const deposit = (over: Partial<BalanceDeposit> = {}): BalanceDeposit => ({
  amount: 500,
  depositAccount: 'school_account',
  date: '2026-06-01',
  ...over
});

const balanceOf = (result: ReturnType<typeof computeBalances>, account: string) =>
  result.find((b) => b.account === account)!;

describe('expenseDebitsAccount', () => {
  it('is true for a purchased expense on a real account', () => {
    expect(expenseDebitsAccount(expense({ status: 'purchased' }))).toBe(true);
  });

  it('is true for a reimbursed expense on a real account', () => {
    expect(expenseDebitsAccount(expense({ status: 'reimbursed' }))).toBe(true);
  });

  it('is false for an approved but unpurchased expense', () => {
    expect(expenseDebitsAccount(expense({ status: 'approved' }))).toBe(false);
  });

  it('is false for a pending or rejected expense', () => {
    expect(expenseDebitsAccount(expense({ status: 'pending_approval' }))).toBe(false);
    expect(expenseDebitsAccount(expense({ status: 'rejected' }))).toBe(false);
  });

  it('is false when the account is none', () => {
    expect(expenseDebitsAccount(expense({ account: 'none' }))).toBe(false);
  });

  it('is false for a donated expense, which never moved team money', () => {
    expect(expenseDebitsAccount(expense({ status: 'donated', account: 'none' }))).toBe(false);
  });

  it('is false for a donated expense even with a stale account left on it', () => {
    // Choosing a status rather than a boolean flag is what makes this safe:
    // the status gate runs before the account is ever consulted.
    expect(expenseDebitsAccount(expense({ status: 'donated', account: 'hcb_bank' }))).toBe(false);
  });

  it('is false when the account is undefined', () => {
    expect(expenseDebitsAccount(expense({ account: undefined }))).toBe(false);
  });
});

describe('expenseEffectiveDate', () => {
  it('prefers the human-asserted calendar date over audit timestamps', () => {
    const e = expense({
      status: 'purchased',
      date: '2026-06-15',
      purchasedAt: Date.parse('2026-12-15T12:00:00Z'),
      createdAt: Date.parse('2026-12-15T12:00:00Z')
    });
    expect(expenseEffectiveDate(e)).toBe('2026-06-15');
  });

  it('prefers the reimbursement date when reimbursed and date is absent', () => {
    const e = expense({
      status: 'reimbursed',
      reimbursedAt: Date.parse('2026-07-15T00:00:00Z'),
      purchasedAt: Date.parse('2026-06-01T00:00:00Z')
    });
    expect(expenseEffectiveDate(e)).toBe('2026-07-15');
  });

  it('uses the purchase date otherwise', () => {
    expect(expenseEffectiveDate(expense())).toBe('2026-06-01');
  });

  it('falls back to the created date when never purchased', () => {
    expect(expenseEffectiveDate(expense({ purchasedAt: undefined }))).toBe('2026-05-01');
  });
});

describe('expenseIsPendingOutflow', () => {
  it('is true for an approved expense assigned to a real account', () => {
    expect(expenseIsPendingOutflow(expense({ status: 'approved', account: 'school_account' }))).toBe(true);
  });

  it('is false for approved expenses with no account, or non-approved statuses', () => {
    expect(expenseIsPendingOutflow(expense({ status: 'approved', account: 'none' }))).toBe(false);
    expect(expenseIsPendingOutflow(expense({ status: 'approved', account: undefined }))).toBe(false);
    expect(expenseIsPendingOutflow(expense({ status: 'purchased', account: 'school_account' }))).toBe(false);
    expect(expenseIsPendingOutflow(expense({ status: 'pending_approval', account: 'school_account' }))).toBe(false);
  });
});

describe('computeBalances', () => {
  it('returns the opening balance when nothing has happened', () => {
    const result = computeBalances({ configs: [config()], deposits: [], expenses: [] });
    expect(balanceOf(result, 'school_account').computed).toBe(1000);
  });

  it('adds deposits and subtracts purchased expenses', () => {
    const result = computeBalances({
      configs: [config()],
      deposits: [deposit({ amount: 500 })],
      expenses: [expense({ amount: 200 })]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(1300);
  });

  it('excludes activity dated before the as-of date', () => {
    const result = computeBalances({
      configs: [config({ asOfDate: '2026-06-01' })],
      deposits: [deposit({ date: '2026-05-31', amount: 500 })],
      expenses: []
    });
    expect(balanceOf(result, 'school_account').computed).toBe(1000);
  });

  it('excludes activity dated on the as-of date itself (already inside the verified statement)', () => {
    const result = computeBalances({
      configs: [config({ asOfDate: '2026-06-01' })],
      deposits: [deposit({ date: '2026-06-01', amount: 500 })],
      expenses: [expense({ date: '2026-06-01', amount: 200 })]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(1000);
  });

  it('does not double-subtract a historical expense logged after the verification date', () => {
    const result = computeBalances({
      configs: [config({ openingBalance: 29523.35, asOfDate: '2026-12-08' })],
      deposits: [],
      expenses: [
        expense({
          amount: 300,
          date: '2026-06-15',
          purchasedAt: Date.parse('2026-12-15T12:00:00Z'),
          createdAt: Date.parse('2026-12-15T12:00:00Z')
        })
      ]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(29523.35);
  });

  it('debits finalPaidAmount when present, not the estimate', () => {
    const result = computeBalances({
      configs: [config()],
      deposits: [],
      expenses: [expense({ amount: 200, finalPaidAmount: 150 })]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(850);
  });

  it('ignores expenses charged to a different account', () => {
    const result = computeBalances({
      configs: [config()],
      deposits: [],
      expenses: [expense({ account: 'hcb_bank', amount: 200 })]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(1000);
  });

  it('never lets a grant voucher touch a balance', () => {
    const result = computeBalances({
      configs: [config()],
      deposits: [],
      expenses: [expense({ account: 'none', amount: 999 })]
    });
    expect(balanceOf(result, 'school_account').computed).toBe(1000);
  });

  it('treats an unconfigured account as opening zero', () => {
    const result = computeBalances({
      configs: [],
      deposits: [deposit({ depositAccount: 'school_account', amount: 75, date: '2026-06-01' })],
      expenses: []
    });
    expect(balanceOf(result, 'school_account').computed).toBe(75);
    expect(balanceOf(result, 'school_account').openingBalance).toBe(0);
  });

  it('returns a row for every account every time', () => {
    const result = computeBalances({ configs: [], deposits: [], expenses: [] });
    expect(result.map((b) => b.account).sort()).toEqual([
      'cash_box',
      'first_dashboard',
      'hcb_bank',
      'school_account'
    ]);
  });

  it('computes the FIRST Dashboard balance from its baseline, deposits, and expenses', () => {
    const result = computeBalances({
      configs: [config({ account: 'first_dashboard', openingBalance: 2500, asOfDate: '2026-09-01' })],
      deposits: [deposit({ depositAccount: 'first_dashboard', amount: 3000, date: '2026-10-01' })],
      expenses: [
        expense({
          account: 'first_dashboard',
          amount: 6000,
          finalPaidAmount: 5000,
          purchasedAt: Date.parse('2026-11-01T12:00:00Z')
        })
      ]
    });
    const first = balanceOf(result, 'first_dashboard');
    expect(first.source).toBe('computed');
    expect(first.computed).toBe(500);
    expect(first.balance).toBe(500);
  });

  /**
   * Hack Club Bank is read directly from the HCB API on every load, and its
   * transactions are never logged as deposits or expenses. So there are no
   * books of ours to disagree with the bank -- the balance is whatever HCB
   * says it is, or it is unknown. Reconciling the two would only ever be
   * comparing HCB against nothing.
   */
  it('takes the HCB balance from the bank, ignoring any computed figure', () => {
    const result = computeBalances({
      configs: [config({ account: 'hcb_bank', openingBalance: 1000 })],
      deposits: [],
      expenses: [],
      hcbMeasuredBalance: 214.81
    });
    const hcb = balanceOf(result, 'hcb_bank');
    expect(hcb.source).toBe('measured');
    expect(hcb.balance).toBe(214.81);
  });

  /**
   * The alternative -- falling back to a computed figure -- reports $0.00 as
   * though the account were empty, because nothing in the tables draws on
   * hcb_bank. An unknown balance has to read as unknown.
   */
  it('reports the HCB balance as unavailable when the bank cannot be reached', () => {
    const result = computeBalances({
      configs: [config({ account: 'hcb_bank', openingBalance: 1000 })],
      deposits: [],
      expenses: []
    });
    const hcb = balanceOf(result, 'hcb_bank');
    expect(hcb.source).toBe('unavailable');
    expect(hcb.measured).toBeUndefined();
  });

  it('reports unavailable when the cached HCB balance is too old to trust (Finding 7)', () => {
    const result = computeBalances({
      configs: [config({ account: 'hcb_bank', openingBalance: 1000 })],
      deposits: [],
      expenses: [],
      // Still present -- e.g. restored from localStorage after a sync that
      // later stopped succeeding -- but too old to call "live".
      hcbMeasuredBalance: 214.81,
      hcbBalanceIsStale: true
    });
    const hcb = balanceOf(result, 'hcb_bank');
    expect(hcb.source).toBe('unavailable');
    expect(hcb.measured).toBeUndefined();
  });

  it('still prefers measured when it is present and not stale', () => {
    const result = computeBalances({
      configs: [config({ account: 'hcb_bank', openingBalance: 1000 })],
      deposits: [],
      expenses: [],
      hcbMeasuredBalance: 214.81,
      hcbBalanceIsStale: false
    });
    const hcb = balanceOf(result, 'hcb_bank');
    expect(hcb.source).toBe('measured');
    expect(hcb.balance).toBe(214.81);
  });

  it('never marks a non-HCB account unavailable -- its books are the answer', () => {
    const result = computeBalances({
      configs: [config(), config({ account: 'first_dashboard' })],
      deposits: [],
      expenses: [],
      hcbMeasuredBalance: 214.81
    });
    expect(balanceOf(result, 'school_account').source).toBe('computed');
    expect(balanceOf(result, 'first_dashboard').source).toBe('computed');
  });

  it('is unaffected by season: the same input always gives the same answer', () => {
    // The deposit and the expense sit in different FRC seasons, and both are
    // after the as-of date, so both must count regardless of any season notion.
    const input = {
      configs: [config({ asOfDate: '2024-01-01' })],
      deposits: [deposit({ date: '2024-10-01', amount: 500 })],
      expenses: [expense({ amount: 200, purchasedAt: Date.parse('2027-03-01T00:00:00Z') })]
    };
    // No season parameter exists on this function by design. Two identical
    // calls must agree, and the 2024 deposit and 2027 expense both count.
    expect(balanceOf(computeBalances(input), 'school_account').computed).toBe(1300);
    expect(balanceOf(computeBalances(input), 'school_account').computed).toBe(1300);
  });

  it('tracks pending deposits and approved outflows without distorting settled balances', () => {
    // Mirrors the Dec 2026 Team 2064 reconciliation.
    const result = computeBalances({
      configs: [
        config({ account: 'school_account', openingBalance: 29523.35, asOfDate: '2026-12-08' }),
        config({
          account: 'first_dashboard',
          openingBalance: 850,
          asOfDate: '2026-12-07',
          expiresOn: '2027-06-30'
        }),
        config({ account: 'cash_box', openingBalance: 1888.37, asOfDate: '2026-12-14' })
      ],
      deposits: [
        deposit({
          depositAccount: 'school_account',
          amount: 2100,
          date: '2026-12-01',
          status: 'pending'
        }),
        deposit({
          depositAccount: 'school_account',
          amount: 500,
          date: '2026-12-05',
          status: 'pending'
        })
      ],
      expenses: [
        expense({
          account: 'school_account',
          amount: 3500,
          status: 'approved',
          date: '2026-12-08'
        })
      ],
      hcbMeasuredBalance: 296.01,
      hcbBalanceIsStale: false
    });

    const school = balanceOf(result, 'school_account');
    expect(school.balance).toBeCloseTo(29523.35, 2);
    expect(school.pendingIn).toBe(2600);
    expect(school.pendingOut).toBe(3500);
    expect(school.projected).toBeCloseTo(28623.35, 2);

    const first = balanceOf(result, 'first_dashboard');
    expect(first.balance).toBe(850);
    expect(first.expiresOn).toBe('2027-06-30');

    const cash = balanceOf(result, 'cash_box');
    expect(cash.balance).toBeCloseTo(1888.37, 2);

    const onHandTotal = result.reduce((s, b) => s + b.balance, 0);
    const availableTotal = result.reduce((s, b) => s + b.projected, 0);
    expect(onHandTotal).toBeCloseTo(32557.73, 2);
    expect(availableTotal).toBeCloseTo(31657.73, 2);
  });

  it('applies inter-account transfers after asOfDate without changing the combined total', () => {
    const transfers: BalanceTransfer[] = [
      {
        fromAccount: 'first_dashboard',
        toAccount: 'school_account',
        amount: 850,
        date: '2027-06-15'
      },
      // Already included inside the Dec 8 / Dec 14 verified baselines:
      {
        fromAccount: 'cash_box',
        toAccount: 'school_account',
        amount: 200,
        date: '2026-12-01'
      }
    ];

    const result = computeBalances({
      configs: [
        config({ account: 'school_account', openingBalance: 29523.35, asOfDate: '2026-12-08' }),
        config({ account: 'first_dashboard', openingBalance: 850, asOfDate: '2026-12-07' }),
        config({ account: 'cash_box', openingBalance: 1888.37, asOfDate: '2026-12-14' })
      ],
      deposits: [],
      expenses: [],
      transfers
    });

    expect(balanceOf(result, 'first_dashboard').balance).toBe(0);
    expect(balanceOf(result, 'school_account').balance).toBeCloseTo(30373.35, 2);
    expect(balanceOf(result, 'cash_box').balance).toBeCloseTo(1888.37, 2);
  });
});
