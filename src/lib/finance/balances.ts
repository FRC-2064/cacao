import type { Account, ExpenseAccount } from './categories';

/**
 * Current account balances. Deliberately season-agnostic: "how much do we have
 * right now" is a single present-tense number, so this function takes no season
 * and callers must not filter its inputs by one.
 */

export const ALL_ACCOUNTS: Account[] = ['hcb_bank', 'school_account', 'first_dashboard', 'cash_box'];

export interface AccountConfig {
  account: Account;
  openingBalance: number;
  /** YYYY-MM-DD. Cleared activity on or before this date is already inside openingBalance. */
  asOfDate: string;
  /** Optional YYYY-MM-DD expiration date (e.g. FIRST Dashboard funds expiring June 30). */
  expiresOn?: string;
  /** Optional admin note surfaced alongside verification details. */
  note?: string;
}

/** The subset of an Expense this module needs, so tests need not build whole records. */
export interface BalanceExpense {
  amount: number;
  finalPaidAmount?: number;
  status: string;
  account?: ExpenseAccount;
  /** Human-asserted calendar day (YYYY-MM-DD) the money moved; takes priority over audit timestamps. */
  date?: string;
  purchasedAt?: number;
  reimbursedAt?: number;
  createdAt: number;
}

export interface BalanceDeposit {
  amount: number;
  depositAccount: Account;
  date: string;
  /** Cleared deposits roll into the settled balance after asOfDate; pending deposits track in-transit inflows. */
  status?: 'cleared' | 'pending';
}

export interface BalanceTransfer {
  fromAccount: Account;
  toAccount: Account;
  amount: number;
  date: string;
}

export interface AccountBalance {
  account: Account;
  openingBalance: number;
  asOfDate: string;
  expiresOn?: string;
  note?: string;
  /**
   * What our arithmetic says for settled activity. Meaningful for accounts
   * whose activity is logged (Region 15, FIRST Dashboard, Cashbox). Not
   * meaningful for HCB -- see `source`.
   */
  computed: number;
  /** What the bank says, when we can ask. HCB only. */
  measured?: number;
  /** Settled / on-hand figure to display. Zero and meaningless when source is 'unavailable'. */
  balance: number;
  /** Pending deposits still processing into this account (not yet in the verified statement). */
  pendingIn: number;
  /** Approved-but-not-yet-purchased expenses assigned to this account. */
  pendingOut: number;
  /** Projected available balance after pending inflows and outflows clear (`balance + pendingIn - pendingOut`). */
  projected: number;
  /**
   * Where `balance` came from.
   *
   * - `computed` -- our own books, for accounts whose activity we log.
   * - `measured` -- read from Hack Club Bank just now.
   * - `unavailable` -- HCB could not be reached, so the balance is unknown.
   *
   * There is deliberately no reconciliation between `computed` and `measured`.
   * HCB transactions are fetched live and never written to the deposits or
   * expenses tables, so `computed` for hcb_bank is not a rival claim about the
   * balance -- it is the sum of an empty set. Comparing the two produced a
   * standing "off by $214.81" warning that only ever meant "we do not keep
   * books for this account", which is by design.
   */
  source: 'measured' | 'computed' | 'unavailable';
}

/** Sentinel `asOfDate` for an account with no configured baseline. */
export const EPOCH_DATE = '1970-01-01';

/**
 * How long a successful HCB sync is trusted as "live" before the UI must
 * fall back to the computed balance. The app syncs on load and offers a
 * manual "Sync bank" button, so a healthy session re-syncs at least once a
 * day; a cache older than that means recent syncs are failing, and showing
 * it under the words "Live balance" would be dishonest.
 */
export const HCB_STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24 hours

function toDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The date the money actually moved, which is not always the timestamp someone
 * clicked a button in the app. Prefer the human-asserted calendar day `date`
 * so logging historical expenses after an audit does not double-subtract them.
 */
export function expenseEffectiveDate(e: BalanceExpense): string {
  if (e.date) return e.date;
  if (e.status === 'reimbursed' && e.reimbursedAt) return toDateString(e.reimbursedAt);
  if (e.purchasedAt) return toDateString(e.purchasedAt);
  return toDateString(e.createdAt);
}

/**
 * Money is only gone once it is actually gone. An approved-but-unpurchased
 * expense is a pending commitment, not a settled withdrawal.
 */
export function expenseDebitsAccount(e: BalanceExpense): boolean {
  if (e.status !== 'purchased' && e.status !== 'reimbursed') return false;
  if (!e.account || e.account === 'none') return false;
  return true;
}

/**
 * An approved expense assigned to a real account is a known pending outflow
 * (e.g. a laser cutter PO still processing) that reduces projected available
 * funds without altering the verified bank statement balance yet.
 */
export function expenseIsPendingOutflow(e: BalanceExpense): boolean {
  if (e.status !== 'approved') return false;
  if (!e.account || e.account === 'none') return false;
  return true;
}

export function computeBalances(input: {
  configs: AccountConfig[];
  deposits: BalanceDeposit[];
  expenses: BalanceExpense[];
  transfers?: BalanceTransfer[];
  reservedCents?: Partial<Record<Account, number>>;
  /** Live HCB balance in dollars, when the sync has succeeded. */
  hcbMeasuredBalance?: number;
  /**
   * True when the last successful HCB sync is too old to trust as "live"
   * (see `HCB_STALE_AFTER_MS`). This module never reads the clock itself --
   * the caller computes this from `hcbLastSyncedAt` and today's date. When
   * true, the hcb_bank row reports unavailable rather than a stale number.
   */
  hcbBalanceIsStale?: boolean;
}): AccountBalance[] {
  const { configs, deposits, expenses, transfers = [], hcbMeasuredBalance, hcbBalanceIsStale } = input;

  return ALL_ACCOUNTS.map((account) => {
    const cfg = configs.find((c) => c.account === account);
    const openingBalance = cfg?.openingBalance ?? 0;
    const asOfDate = cfg?.asOfDate ?? EPOCH_DATE;

    // Strictly after `asOfDate`: activity on or before the day the statement
    // was checked is already reflected inside `openingBalance`.
    const credits = deposits
      .filter((d) => d.depositAccount === account && d.status !== 'pending' && d.date > asOfDate)
      .reduce((sum, d) => sum + d.amount, 0);

    const debits = expenses
      .filter((e) => expenseDebitsAccount(e) && e.account === account)
      .filter((e) => expenseEffectiveDate(e) > asOfDate)
      .reduce((sum, e) => sum + (e.finalPaidAmount ?? e.amount), 0);

    const transfersIn = transfers
      .filter((t) => t.toAccount === account && t.date > asOfDate)
      .reduce((sum, t) => sum + t.amount, 0);

    const transfersOut = transfers
      .filter((t) => t.fromAccount === account && t.date > asOfDate)
      .reduce((sum, t) => sum + t.amount, 0);

    const computed = openingBalance + credits + transfersIn - debits - transfersOut;

    const pendingIn = deposits
      .filter((d) => d.depositAccount === account && d.status === 'pending')
      .reduce((sum, d) => sum + d.amount, 0);

    const pendingOut = (input.reservedCents?.[account] ?? 0) / 100 + expenses
      .filter((e) => expenseIsPendingOutflow(e) && e.account === account)
      .reduce((sum, e) => sum + (e.finalPaidAmount ?? e.amount), 0);

    const measured = account === 'hcb_bank' && !hcbBalanceIsStale ? hcbMeasuredBalance : undefined;
    const hasMeasured = typeof measured === 'number';

    // For HCB the bank is the only source there is. Falling back to `computed`
    // would assert $0.00 -- which reads as "the account is empty" rather than
    // "we could not reach the bank", and those are very different claims to
    // put in front of someone deciding whether the team can afford something.
    const source: AccountBalance['source'] =
      account === 'hcb_bank' ? (hasMeasured ? 'measured' : 'unavailable') : 'computed';

    const balance = hasMeasured ? measured : source === 'unavailable' ? 0 : computed;
    const projected = source === 'unavailable' ? 0 : balance + pendingIn - pendingOut;

    return {
      account,
      openingBalance,
      asOfDate,
      expiresOn: cfg?.expiresOn,
      note: cfg?.note,
      computed,
      measured,
      balance,
      pendingIn,
      pendingOut,
      projected,
      source
    };
  });
}
