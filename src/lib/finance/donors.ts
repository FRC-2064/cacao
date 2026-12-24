/**
 * Donor aggregation: who gave us what, in a given calendar year.
 *
 * Gifts reach the team by three unrelated routes -- an online donation through
 * Hack Club Bank, a physical check logged as a deposit, and an in-kind gift
 * where someone bought something and waived reimbursement. Nothing links them
 * but the donor's name, so name is the join key and consolidating spellings is
 * most of the work here.
 *
 * Everything is derived from `buildLedger` output rather than from the raw
 * tables. That is deliberate: the ledger has already collapsed the overlap
 * between a hand-logged record and the bank transaction that paid it, so a
 * check entered by hand *and* synced from HCB is one gift here, not two.
 */

import type { LedgerEntry } from './ledger';

/** The single bucket every anonymous gift rolls into. */
export const ANONYMOUS_KEY = 'anonymous';

/**
 * Re-exported, not reimplemented. `convex/donors.ts` resolves a donor name to
 * a row at write time and this module groups gifts by the same rule at read
 * time; two copies of a matching rule that drift do not raise an error, they
 * split one person's giving across two rows and halve their total in the
 * report. The single implementation lives in `convex/donorNames.ts`, which is
 * a dependency-free leaf precisely so both sides can reach it.
 */
import {
  ANONYMOUS_DONOR_NAME,
  isAnonymousDonor,
  isEmailShapedDonorName,
  normalizeDonorName,
  redactEmails
} from '../../../convex/donorNames';
export {
  ANONYMOUS_DONOR_NAME,
  isAnonymousDonor,
  isEmailShapedDonorName,
  normalizeDonorName,
  redactEmails
};

/**
 * The name a gift is attributed under, or `null` when there is none.
 *
 * An email address is not a name. `parseDonationMemo` takes everything after
 * "Donation from " as one, and the live HCB feed contains `"Donation from
 * A.Rivera0106@example.com"` -- so an address was rendered as a donor name in
 * the donor report and written into the CSV export, with the whole feed
 * cached in `localStorage` under `cacao_hcb_txns_v2`. Section 5's "donors are
 * public on HCB anyway" is a ruling about donor *names*; it does not reach an
 * address.
 *
 * Such a gift falls into the anonymous bucket rather than being dropped.
 * Dropping it would quietly take real money out of the donor totals, and the
 * bucket is already this app's answer to "a gift nobody can be named for".
 * Two of them merging there is not a mis-attribution: it is a bucket, not a
 * person, `suggestDuplicates` excludes it on both sides, and nothing is
 * produced per donor from it.
 *
 * Applied to every source, not just the memo. The deposit and in-kind paths
 * carry a name a human typed into a form, and a human can type an address
 * into a name box just as readily as a donor can.
 */
function attributableName(raw: string | null | undefined): string | null {
  const name = raw?.trim();
  if (!name) return null;
  return isEmailShapedDonorName(name) ? ANONYMOUS_DONOR_NAME : name;
}

/**
 * The donations endpoint is the reliable source for a donor name, but it can
 * be missing a row (a failed sync, a very recent gift). The memo carries the
 * same name in a fixed shape, so it serves as the fallback.
 */
export function parseDonationMemo(memo: string): string | null {
  const match = memo.match(/^\s*donation from\s+(.+?)\s*$/i);
  return match ? match[1] : null;
}

/** A donation as the HCB `/donations` endpoint reports it. */
export interface HcbDonationRef {
  transactionId: string;
  donorName: string;
  /** YYYY-MM-DD, the date the donor gave -- not the settlement date. */
  date: string;
}

export type GiftSource = 'hcb' | 'check' | 'in_kind';

export interface DonorGift {
  id: string;
  /** The raw spelling this gift carried, before normalization. */
  donorName: string;
  source: GiftSource;
  amount: number;
  date: string;
  taxYear: number;
  /**
   * The ledger entry's title, with any email address taken out. For an HCB
   * donation the title *is* the memo, and the donor report renders this line
   * directly under the donor name -- so sanitizing the name alone still put
   * "Donation from someone@example.com" on the screen and into the CSV.
   */
  description: string;
}

export interface DonorGroupMember {
  normalizedKey: string;
  displayName: string;
}

export interface DonorGroup {
  _id: string;
  displayName: string;
  members: DonorGroupMember[];
  updatedAt: number;
}

export interface DonorTotals {
  /** Group key (`group:<id>`), normalized name, or ANONYMOUS_KEY. */
  key: string;
  displayName: string;
  /** Set when this row comes from a linked donor group. */
  groupId?: string;
  /** Linked member names for a grouped household; empty for ungrouped donors. */
  linkedMembers?: DonorGroupMember[];
  gifts: DonorGift[];
  cashTotal: number;
  inKindTotal: number;
  total: number;
  isAnonymous: boolean;
}

export function canonicalDonorPairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/**
 * Pull every attributable gift out of the ledger.
 *
 * The synthetic `in_kind_gifts` income entry that `buildLedger` emits for each
 * donated expense is skipped here: the spend-side entry is the one carrying
 * the donor name, and counting both would double every in-kind gift.
 */
export function collectGifts(input: {
  entries: LedgerEntry[];
  hcbDonations: HcbDonationRef[];
  taxYear: number | 'all';
}): DonorGift[] {
  const donationByTxn = new Map(input.hcbDonations.map((d) => [d.transactionId, d]));
  const gifts: DonorGift[] = [];

  for (const entry of input.entries) {
    let gift: DonorGift | null = null;

    if (
      entry.direction === 'in' &&
      entry.source === 'hcb' &&
      entry.hcbTransaction?.type === 'donation'
    ) {
      const ref = donationByTxn.get(entry.hcbTransaction.id);
      // Both sources are sanitized: the `/donations` endpoint reports
      // whatever the donor typed into the name box, exactly as the memo does.
      const name = attributableName(ref?.donorName ?? parseDonationMemo(entry.hcbTransaction.memo));
      if (name) {
        const date = ref?.date ?? entry.date;
        gift = {
          id: entry.id,
          donorName: name,
          source: 'hcb',
          amount: entry.amount,
          date,
          taxYear: yearOf(date),
          description: redactEmails(entry.title)
        };
      }
    } else if (entry.direction === 'in' && attributableName(entry.deposit?.donorName)) {
      const d = entry.deposit!;
      gift = {
        id: entry.id,
        donorName: attributableName(d.donorName)!,
        source: 'check',
        amount: entry.amount,
        date: entry.date,
        taxYear: d.taxYear ?? yearOf(entry.date),
        description: redactEmails(entry.title)
      };
    } else if (
      entry.direction === 'out' &&
      entry.expense?.status === 'donated' &&
      attributableName(entry.expense.donorName)
    ) {
      const e = entry.expense;
      gift = {
        id: entry.id,
        donorName: attributableName(e.donorName)!,
        source: 'in_kind',
        amount: entry.amount,
        date: entry.date,
        taxYear: e.taxYear ?? yearOf(entry.date),
        description: redactEmails(entry.title)
      };
    }

    if (!gift) continue;
    if (input.taxYear !== 'all' && gift.taxYear !== input.taxYear) continue;
    gifts.push(gift);
  }

  return gifts;
}

/** The spelling used most often wins; ties break toward the first seen. */
function pickDisplayName(gifts: DonorGift[]): string {
  const counts = new Map<string, number>();
  for (const g of gifts) counts.set(g.donorName, (counts.get(g.donorName) ?? 0) + 1);

  let best = gifts[0].donorName;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

export function groupDonors(gifts: DonorGift[], groups: DonorGroup[] = []): DonorTotals[] {
  const groupByKey = new Map<string, DonorGroup>();
  for (const group of groups) {
    for (const member of group.members) {
      groupByKey.set(member.normalizedKey, group);
    }
  }

  const buckets = new Map<string, { gifts: DonorGift[]; group?: DonorGroup }>();

  for (const gift of gifts) {
    const anonymous = isAnonymousDonor(gift.donorName);
    const rawKey = anonymous
      ? ANONYMOUS_KEY
      : normalizeDonorName(gift.donorName) || gift.donorName.trim().toLowerCase();
    if (!rawKey) continue;

    const group = anonymous ? undefined : groupByKey.get(rawKey);
    const bucketKey = group ? `group:${group._id}` : rawKey;

    const existing = buckets.get(bucketKey);
    if (existing) existing.gifts.push(gift);
    else buckets.set(bucketKey, { gifts: [gift], group });
  }

  const donors: DonorTotals[] = [];
  for (const [key, { gifts: bucket, group }] of buckets) {
    const isAnonymous = key === ANONYMOUS_KEY;
    const cashTotal = bucket
      .filter((g) => g.source !== 'in_kind')
      .reduce((sum, g) => sum + g.amount, 0);
    const inKindTotal = bucket
      .filter((g) => g.source === 'in_kind')
      .reduce((sum, g) => sum + g.amount, 0);

    donors.push({
      key,
      displayName: isAnonymous ? 'Anonymous' : group ? group.displayName : pickDisplayName(bucket),
      groupId: group?._id,
      linkedMembers: group ? group.members : [],
      gifts: [...bucket].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
      cashTotal,
      inKindTotal,
      total: cashTotal + inKindTotal,
      isAnonymous
    });
  }

  return donors.sort((a, b) => b.total - a.total);
}

/**
 * Above this, two names are offered as a possible duplicate. Tuned to catch a
 * single-character typo in a typical name while leaving two different people
 * alone. It only ever produces a suggestion for a human to accept, so erring
 * slightly loose is cheap and erring tight loses real merges.
 */
export const DEFAULT_SIMILARITY_THRESHOLD = 0.85;

export interface DuplicateSuggestion {
  keys: [string, string];
  displayNames: [string, string];
  similarity: number;
}

export type MatchReason = 'same_person' | 'joint_gift' | 'typo' | 'shared_surname';

export interface DonorMatchCandidate {
  /** DonorTotals.key (`group:<id>` or normalized name). */
  key: string;
  displayName: string;
  groupId?: string;
  members: DonorGroupMember[];
  total: number;
  giftCount: number;
}

export interface DonorMatchSuggestion {
  /** Stable id derived from the sorted candidate keys. */
  id: string;
  reason: MatchReason;
  reasonLabel: string;
  suggestedName: string;
  candidates: DonorMatchCandidate[];
  /** Every underlying normalized member key covered by this suggestion. */
  memberKeys: string[];
  /** Every cross-candidate pair key covered, for dismissal checks. */
  pairKeys: string[];
}

/** Standard iterative Levenshtein, two rows rather than a full matrix. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }

  return prev[b.length];
}

/** 1 for identical, 0 for nothing in common. */
export function nameSimilarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return 1 - levenshtein(a, b) / longest;
}

/**
 * Near-identical donor names, offered for a human to accept. Never applied
 * automatically: a wrong merge silently combines two people's giving onto one
 * line, and the whole point of this view is that someone reads it before it
 * goes anywhere.
 *
 * The anonymous bucket is excluded on both sides -- it is a bucket, not a
 * person, and merging it into a named donor would be a real error.
 */
export function suggestDuplicates(
  donors: DonorTotals[],
  threshold: number = DEFAULT_SIMILARITY_THRESHOLD
): DuplicateSuggestion[] {
  const named = donors.filter((d) => !d.isAnonymous && d.key !== ANONYMOUS_KEY);
  const suggestions: DuplicateSuggestion[] = [];

  for (let i = 0; i < named.length; i++) {
    for (let j = i + 1; j < named.length; j++) {
      const similarity = nameSimilarity(named[i].key, named[j].key);
      if (similarity < threshold) continue;
      suggestions.push({
        keys: [named[i].key, named[j].key],
        displayNames: [named[i].displayName, named[j].displayName],
        similarity
      });
    }
  }

  return suggestions.sort((a, b) => b.similarity - a.similarity);
}

// ── Family & Household Matching ──────────────────────────────────────────────

const SUFFIX_WORDS = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
const FAMILY_WORDS = new Set(['family', 'families', 'household']);
const NON_SURNAME_WORDS = new Set([
  'the',
  'and',
  'of',
  'in',
  'for',
  'to',
  'at',
  'by',
  'donor',
  'anonymous',
  ...SUFFIX_WORDS,
  ...FAMILY_WORDS
]);

/**
 * Words that strongly indicate an organization or intermediary rather than a
 * person/household. Organisations still match on typos, but never trigger
 * surname-based family suggestions ("Acme Robotics" vs "Panther Robotics").
 */
const ORG_TOKENS = new Set([
  'llc',
  'inc',
  'incorporated',
  'corp',
  'corporation',
  'co',
  'company',
  'ltd',
  'limited',
  'lp',
  'llp',
  'pllc',
  'pc',
  'foundation',
  'fund',
  'trust',
  'bank',
  'credit',
  'union',
  'robotics',
  'school',
  'district',
  'ptso',
  'pta',
  'pto',
  'club',
  'booster',
  'boosters',
  'association',
  'assoc',
  'society',
  'church',
  'parish',
  'rotary',
  'lions',
  'kiwanis',
  'optimist',
  'chapter',
  'group',
  'partners',
  'services',
  'solutions',
  'systems',
  'tech',
  'technologies',
  'manufacturing',
  'machining',
  'engineering',
  'auto',
  'automotive',
  'motors',
  'dental',
  'medical',
  'health',
  'clinic',
  'pharmacy',
  'restaurant',
  'pizza',
  'bakery',
  'cafe',
  'coffee',
  'market',
  'markets',
  'hardware',
  'supply',
  'supplies',
  'store',
  'shop',
  'salon',
  'studio',
  'realty',
  'insurance',
  'financial',
  'investments',
  'consulting',
  'construction',
  'electric',
  'plumbing',
  'heating',
  'landscaping',
  'farms',
  'farm',
  'center',
  'centre',
  'council',
  'committee',
  'benevity',
  'cybergrants',
  'yourcause',
  'charitable',
  'giving',
  'paychex',
  'stripe',
  'paypal'
]);

interface ParsedPerson {
  first: string;
  last: string;
  canonical: string;
}

interface AnalyzedVariant {
  raw: string;
  isOrg: boolean;
  isFamilyLabel: boolean;
  isCouple: boolean;
  surnames: string[];
  /** Proper-cased surname spellings observed in this variant, keyed by lowercase surname. */
  surnameCasing: Map<string, string>;
  /** Proper-cased given names observed in this variant, keyed by lowercase given name. */
  givenCasing: Map<string, string>;
  individuals: ParsedPerson[];
  /** Sorted canonical individual names when this variant is a couple/joint name. */
  coupleKey: string | null;
}

function titleCaseWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Extract surname(s), individuals, and couple structure from one raw spelling
 * without altering `normalizeDonorName` (which existing Convex rows are indexed by).
 */
function analyzeVariant(rawName: string): AnalyzedVariant {
  const trimmed = rawName.trim().replace(/\s+/g, ' ');
  const baseNormalized = normalizeDonorName(trimmed);
  const allBaseWords = baseNormalized.split(' ').filter(Boolean);
  const isOrg = allBaseWords.some((w) => ORG_TOKENS.has(w));

  const surnameCasing = new Map<string, string>();
  const givenCasing = new Map<string, string>();

  if (isOrg || allBaseWords.length === 0) {
    return {
      raw: trimmed,
      isOrg,
      isFamilyLabel: false,
      isCouple: false,
      surnames: [],
      surnameCasing,
      givenCasing,
      individuals: [],
      coupleKey: null
    };
  }

  // Handle "Last, First" and "Last, First & First2" when there's a single comma
  // and the right side isn't a generational suffix ("John Smith, Jr.").
  let working = trimmed;
  const commaParts = trimmed.split(',');
  if (commaParts.length === 2) {
    const leftRaw = commaParts[0].trim();
    const rightRaw = commaParts[1].trim();
    const leftWords = normalizeDonorName(leftRaw).split(' ').filter(Boolean);
    const rightWords = normalizeDonorName(rightRaw).split(' ').filter(Boolean);
    if (
      leftWords.length === 1 &&
      rightWords.length >= 1 &&
      rightWords.length <= 4 &&
      !SUFFIX_WORDS.has(leftWords[0]) &&
      !FAMILY_WORDS.has(leftWords[0]) &&
      !SUFFIX_WORDS.has(rightWords[0])
    ) {
      working = `${rightRaw} ${leftRaw}`;
    }
  }

  // Capture raw casing and hyphenated surnames before punctuation stripping.
  const rawWords = working
    .replace(/&/g, ' and ')
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  const honorifics = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'rev']);
  const filteredRaw = rawWords.filter((w) => !honorifics.has(w.toLowerCase()));

  // Strip leading "The" and trailing "Family" / "Families" / "Household".
  if (filteredRaw.length > 1 && filteredRaw[0].toLowerCase() === 'the') {
    filteredRaw.shift();
  }
  let isFamilyLabel = false;
  while (
    filteredRaw.length > 1 &&
    FAMILY_WORDS.has(filteredRaw[filteredRaw.length - 1].toLowerCase())
  ) {
    filteredRaw.pop();
    isFamilyLabel = true;
  }

  // Split into clauses around "and".
  const rawClauses: string[][] = [];
  let currentClause: string[] = [];
  for (const token of filteredRaw) {
    if (token.toLowerCase() === 'and') {
      if (currentClause.length > 0) {
        rawClauses.push(currentClause);
        currentClause = [];
      }
    } else {
      currentClause.push(token);
    }
  }
  if (currentClause.length > 0) rawClauses.push(currentClause);

  // Strip trailing generational suffixes per clause when other words exist.
  const cleanClauses = rawClauses.map((clause) => {
    const copy = [...clause];
    while (copy.length > 1 && SUFFIX_WORDS.has(copy[copy.length - 1].toLowerCase())) {
      copy.pop();
    }
    return copy;
  });

  const surnames = new Set<string>();
  const individuals: ParsedPerson[] = [];

  const recordSurname = (rawToken: string) => {
    const lower = rawToken.toLowerCase();
    const parts = lower.split('-').filter((p) => p.length >= 2 && !NON_SURNAME_WORDS.has(p));
    const joined = lower.replace(/-/g, ' ').trim();
    if (joined.length >= 2 && !NON_SURNAME_WORDS.has(joined) && !joined.includes(' ')) {
      surnames.add(joined);
      if (!surnameCasing.has(joined)) {
        surnameCasing.set(joined, rawToken);
      }
    }
    if (rawToken.includes('-')) {
      const rawParts = rawToken.split('-');
      if (lower.length >= 3) {
        surnames.add(lower);
        if (!surnameCasing.has(lower)) surnameCasing.set(lower, rawToken);
      }
      for (let i = 0; i < rawParts.length; i++) {
        const partLower = rawParts[i].toLowerCase();
        if (partLower.length >= 2 && !NON_SURNAME_WORDS.has(partLower)) {
          surnames.add(partLower);
          if (!surnameCasing.has(partLower)) surnameCasing.set(partLower, rawParts[i]);
        }
      }
    } else if (parts.length === 1) {
      surnames.add(parts[0]);
      if (!surnameCasing.has(parts[0])) surnameCasing.set(parts[0], rawToken);
    }
  };

  const recordGiven = (rawToken: string) => {
    const lower = rawToken.toLowerCase().replace(/-/g, '');
    if (lower.length > 0 && !NON_SURNAME_WORDS.has(lower)) {
      if (!givenCasing.has(lower)) givenCasing.set(lower, rawToken);
    }
  };

  const isCouple = cleanClauses.length >= 2;

  if (cleanClauses.length === 1) {
    const clause = cleanClauses[0];
    if (isFamilyLabel && clause.length === 1) {
      recordSurname(clause[0]);
    } else if (clause.length >= 2) {
      const firstRaw = clause[0];
      const lastRaw = clause[clause.length - 1];
      const first = firstRaw.toLowerCase();
      const last = lastRaw.toLowerCase();
      recordGiven(firstRaw);
      recordSurname(lastRaw);
      if (last.length >= 2 && !NON_SURNAME_WORDS.has(last)) {
        individuals.push({ first, last, canonical: `${first} ${last}` });
      }
    }
  } else if (cleanClauses.length >= 2) {
    const lastClause = cleanClauses[cleanClauses.length - 1];
    const sharedLastRaw = lastClause.length >= 2 ? lastClause[lastClause.length - 1] : null;
    const sharedLast = sharedLastRaw ? sharedLastRaw.toLowerCase() : null;

    for (const clause of cleanClauses) {
      if (isFamilyLabel && clause.length === 1) {
        recordSurname(clause[0]);
        continue;
      }
      // "Ruth & Paul Harrison" or "Ruth M. & Paul Harrison": earlier clause has
      // only a given name (optionally plus a 1-letter middle initial) and shares
      // the trailing clause's surname.
      const sharesSurname =
        sharedLastRaw !== null &&
        sharedLast !== null &&
        (clause.length === 1 || (clause.length === 2 && clause[1].length === 1));

      if (sharesSurname) {
        const firstRaw = clause[0];
        const first = firstRaw.toLowerCase();
        recordGiven(firstRaw);
        recordSurname(sharedLastRaw);
        if (sharedLast.length >= 2 && !NON_SURNAME_WORDS.has(sharedLast)) {
          individuals.push({ first, last: sharedLast, canonical: `${first} ${sharedLast}` });
        }
      } else if (clause.length >= 2) {
        const firstRaw = clause[0];
        const lastRaw = clause[clause.length - 1];
        const first = firstRaw.toLowerCase();
        const last = lastRaw.toLowerCase();
        recordGiven(firstRaw);
        recordSurname(lastRaw);
        if (last.length >= 2 && !NON_SURNAME_WORDS.has(last)) {
          individuals.push({ first, last, canonical: `${first} ${last}` });
        }
      }
    }
  }

  const coupleKey =
    isCouple && individuals.length >= 2
      ? [...new Set(individuals.map((p) => p.canonical))].sort().join('|')
      : null;

  return {
    raw: trimmed,
    isOrg: false,
    isFamilyLabel,
    isCouple,
    surnames: [...surnames],
    surnameCasing,
    givenCasing,
    individuals,
    coupleKey
  };
}

interface AnalyzedDonor {
  candidate: DonorMatchCandidate;
  memberKeys: string[];
  variants: AnalyzedVariant[];
  isOrg: boolean;
}

interface PairMatch {
  reason: MatchReason;
  reasonLabel: string;
  sharedSurname?: string;
  priority: number;
}

function samePersonMatch(va: AnalyzedVariant, vb: AnalyzedVariant): PairMatch | null {
  if (va.isOrg || vb.isOrg) return null;

  if (va.coupleKey && vb.coupleKey && va.coupleKey === vb.coupleKey) {
    return { reason: 'same_person', reasonLabel: 'Same couple', priority: 4 };
  }

  if (
    !va.isCouple &&
    !vb.isCouple &&
    !va.isFamilyLabel &&
    !vb.isFamilyLabel &&
    va.individuals.length === 1 &&
    vb.individuals.length === 1
  ) {
    const pa = va.individuals[0];
    const pb = vb.individuals[0];
    if (pa.canonical === pb.canonical) {
      return { reason: 'same_person', reasonLabel: 'Same name format', priority: 4 };
    }
    if (
      pa.last === pb.last &&
      ((pa.first.length === 1 && pb.first.length > 1 && pb.first.startsWith(pa.first)) ||
        (pb.first.length === 1 && pa.first.length > 1 && pa.first.startsWith(pb.first)))
    ) {
      return { reason: 'same_person', reasonLabel: 'Initial matches name', priority: 3 };
    }
  }

  return null;
}

function jointGiftMatch(va: AnalyzedVariant, vb: AnalyzedVariant): PairMatch | null {
  if (va.isOrg || vb.isOrg) return null;

  const checkOneWay = (single: AnalyzedVariant, compound: AnalyzedVariant): boolean => {
    if (single.isCouple || single.individuals.length !== 1) return false;
    if (!compound.isCouple || compound.individuals.length < 2) return false;
    const person = single.individuals[0];
    return compound.individuals.some((p) => p.canonical === person.canonical);
  };

  if (checkOneWay(va, vb) || checkOneWay(vb, va)) {
    return { reason: 'joint_gift', reasonLabel: 'Joint donation match', priority: 3 };
  }
  return null;
}

function compareAnalyzedDonors(
  a: AnalyzedDonor,
  b: AnalyzedDonor,
  dismissed: Set<string>,
  threshold: number
): PairMatch | null {
  // If every cross-member pair between these two entries has been dismissed, skip.
  const crossPairs: string[] = [];
  for (const ka of a.memberKeys) {
    for (const kb of b.memberKeys) {
      if (ka !== kb) crossPairs.push(canonicalDonorPairKey(ka, kb));
    }
  }
  if (crossPairs.length > 0 && crossPairs.every((pk) => dismissed.has(pk))) {
    return null;
  }

  // 1. Structural same-person / reversed-couple match.
  for (const va of a.variants) {
    for (const vb of b.variants) {
      const m = samePersonMatch(va, vb);
      if (m) return m;
    }
  }

  // 2. Joint gift / couple subset match (catches different-surname spouses).
  for (const va of a.variants) {
    for (const vb of b.variants) {
      const m = jointGiftMatch(va, vb);
      if (m) return m;
    }
  }

  // 3. Near-identical spelling / typo (works for people and organisations alike).
  for (const ka of a.memberKeys) {
    for (const kb of b.memberKeys) {
      if (nameSimilarity(ka, kb) >= threshold) {
        return { reason: 'typo', reasonLabel: 'Similar spelling', priority: 2 };
      }
    }
  }

  // 4. Shared surname across people / family labels (never organisations).
  if (!a.isOrg && !b.isOrg) {
    const surnamesA = new Map<string, string>();
    for (const va of a.variants) {
      for (const s of va.surnames) {
        if (!surnamesA.has(s)) surnamesA.set(s, va.surnameCasing.get(s) ?? titleCaseWord(s));
      }
    }
    for (const vb of b.variants) {
      for (const s of vb.surnames) {
        if (surnamesA.has(s)) {
          const pretty = surnamesA.get(s) ?? vb.surnameCasing.get(s) ?? titleCaseWord(s);
          return {
            reason: 'shared_surname',
            reasonLabel: `Shared last name “${pretty}”`,
            sharedSurname: s,
            priority: 1
          };
        }
      }
    }
  }

  return null;
}

/**
 * Pick a sensible default household/merged display name for a set of donors
 * being linked together. Used both for suggestions and live inside the manual
 * link modal (until the user edits the name themselves).
 */
export function suggestGroupDisplayName(
  candidates: Array<{
    displayName: string;
    groupId?: string;
    total?: number;
    giftCount?: number;
  }>
): string {
  if (candidates.length === 0) return '';
  if (candidates.length === 1) return candidates[0].displayName;

  // Preserve an existing linked group's chosen name when adding someone to it.
  const existingGroups = candidates.filter((c) => c.groupId);
  if (existingGroups.length === 1) return existingGroups[0].displayName;

  const analyzed = candidates.map((c) => ({
    candidate: c,
    variant: analyzeVariant(c.displayName)
  }));

  // If one candidate is already a couple name ("Ruth & Paul Harrison" or
  // "Jane Doe & John Smith"), prefer it over single names.
  const coupleCandidate = analyzed.find((a) => a.variant.isCouple);
  if (coupleCandidate) return coupleCandidate.candidate.displayName;

  // If one candidate is already a family label ("The Harrison Family"), prefer it.
  const familyCandidate = analyzed.find((a) => a.variant.isFamilyLabel);
  if (familyCandidate) return familyCandidate.candidate.displayName;

  // Check if all non-org candidates share a single surname.
  const nonOrg = analyzed.filter((a) => !a.variant.isOrg && a.variant.surnames.length > 0);
  if (nonOrg.length === analyzed.length) {
    const commonSurnames = nonOrg[0].variant.surnames.filter((s) =>
      nonOrg.every((item) => item.variant.surnames.includes(s))
    );
    if (commonSurnames.length > 0) {
      const surname = commonSurnames[0];
      const prettySurname =
        nonOrg[0].variant.surnameCasing.get(surname) ?? titleCaseWord(surname);

      // Collect unique full given names (ignoring single-letter initials if a
      // full name with the same starting letter is present).
      const givenMap = new Map<string, string>();
      for (const item of nonOrg) {
        for (const [k, pretty] of item.variant.givenCasing) {
          if (!givenMap.has(k)) givenMap.set(k, pretty);
        }
      }
      const distinctGiven = [...givenMap.entries()].filter(([k]) => {
        if (k.length > 1) return true;
        return ![...givenMap.keys()].some((other) => other.length > 1 && other.startsWith(k));
      });

      if (distinctGiven.length === 2) {
        return `${distinctGiven[0][1]} & ${distinctGiven[1][1]} ${prettySurname}`;
      }
      if (distinctGiven.length >= 3) {
        return `${prettySurname} Family`;
      }
    }
  }

  // Two distinct people with different last names -> "Jane Doe & John Smith".
  if (
    analyzed.length === 2 &&
    !analyzed[0].variant.isOrg &&
    !analyzed[1].variant.isOrg &&
    nameSimilarity(
      normalizeDonorName(analyzed[0].candidate.displayName),
      normalizeDonorName(analyzed[1].candidate.displayName)
    ) < DEFAULT_SIMILARITY_THRESHOLD
  ) {
    const p0 = analyzed[0].variant.individuals[0];
    const p1 = analyzed[1].variant.individuals[0];
    if (!p0 || !p1 || p0.canonical !== p1.canonical) {
      return `${analyzed[0].candidate.displayName} & ${analyzed[1].candidate.displayName}`;
    }
  }

  // Otherwise (typo, same-person variant, or 3+ unrelated surnames), pick the
  // candidate with the most gifts / highest total (preferring non-comma spelling).
  const ranked = [...candidates].sort((a, b) => {
    const aComma = a.displayName.includes(',') ? 1 : 0;
    const bComma = b.displayName.includes(',') ? 1 : 0;
    if (aComma !== bComma) return aComma - bComma;
    const giftDiff = (b.giftCount ?? 0) - (a.giftCount ?? 0);
    if (giftDiff !== 0) return giftDiff;
    return (b.total ?? 0) - (a.total ?? 0);
  });
  return ranked[0].displayName;
}

/**
 * Family, couple, format-variant, and typo suggestions grouped into connected
 * clusters so one household appears as a single actionable suggestion instead
 * of N*(N-1)/2 pairwise alerts. Never auto-merges; a human reviews and links.
 */
export function suggestDonorMatches(
  donors: DonorTotals[],
  options?: {
    dismissedPairKeys?: Iterable<string>;
    similarityThreshold?: number;
  }
): DonorMatchSuggestion[] {
  const dismissed = new Set(options?.dismissedPairKeys ?? []);
  const threshold = options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;

  const named = donors.filter((d) => !d.isAnonymous && d.key !== ANONYMOUS_KEY);

  const analyzed: AnalyzedDonor[] = named.map((d) => {
    const members: DonorGroupMember[] =
      d.groupId && d.linkedMembers && d.linkedMembers.length > 0
        ? d.linkedMembers
        : [{ normalizedKey: d.key, displayName: d.displayName }];
    const memberKeys = [...new Set(members.map((m) => m.normalizedKey))];
    const namesToAnalyze = [...new Set([d.displayName, ...members.map((m) => m.displayName)])];
    const variants = namesToAnalyze.map(analyzeVariant);
    const isOrg = variants.every((v) => v.isOrg);

    return {
      candidate: {
        key: d.key,
        displayName: d.displayName,
        groupId: d.groupId,
        members,
        total: d.total,
        giftCount: d.gifts.length
      },
      memberKeys,
      variants,
      isOrg
    };
  });

  // Build adjacency graph of matched donor rows.
  const edges = new Map<number, Array<{ to: number; match: PairMatch }>>();
  for (let i = 0; i < analyzed.length; i++) {
    for (let j = i + 1; j < analyzed.length; j++) {
      const match = compareAnalyzedDonors(analyzed[i], analyzed[j], dismissed, threshold);
      if (!match) continue;
      const listI = edges.get(i) ?? [];
      listI.push({ to: j, match });
      edges.set(i, listI);
      const listJ = edges.get(j) ?? [];
      listJ.push({ to: i, match });
      edges.set(j, listJ);
    }
  }

  // Group connected components into single cluster suggestions.
  const visited = new Set<number>();
  const suggestions: DonorMatchSuggestion[] = [];

  for (let start = 0; start < analyzed.length; start++) {
    if (visited.has(start) || !edges.has(start)) continue;

    const component: number[] = [];
    const componentMatches: PairMatch[] = [];
    const queue = [start];
    visited.add(start);

    while (queue.length > 0) {
      const idx = queue.shift()!;
      component.push(idx);
      for (const edge of edges.get(idx) ?? []) {
        if (idx < edge.to) componentMatches.push(edge.match);
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }

    if (component.length < 2) continue;

    const candidates = component
      .map((i) => analyzed[i].candidate)
      .sort((a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName));

    // Pick the most informative label for the cluster.
    const bestMatch = [...componentMatches].sort((a, b) => b.priority - a.priority)[0];
    const sharedSurnameMatch = componentMatches.find((m) => m.reason === 'shared_surname');
    const chosenMatch =
      component.length > 2 && sharedSurnameMatch && bestMatch.reason !== 'joint_gift'
        ? sharedSurnameMatch
        : bestMatch;

    const memberKeys = [...new Set(component.flatMap((i) => analyzed[i].memberKeys))].sort();
    const pairKeys: string[] = [];
    for (let i = 0; i < component.length; i++) {
      for (let j = i + 1; j < component.length; j++) {
        for (const ka of analyzed[component[i]].memberKeys) {
          for (const kb of analyzed[component[j]].memberKeys) {
            if (ka !== kb) pairKeys.push(canonicalDonorPairKey(ka, kb));
          }
        }
      }
    }

    suggestions.push({
      id: candidates
        .map((c) => c.key)
        .sort()
        .join('|'),
      reason: chosenMatch.reason,
      reasonLabel: chosenMatch.reasonLabel,
      suggestedName: suggestGroupDisplayName(candidates),
      candidates,
      memberKeys,
      pairKeys: [...new Set(pairKeys)].sort()
    });
  }

  const reasonOrder: Record<MatchReason, number> = {
    joint_gift: 4,
    same_person: 3,
    shared_surname: 2,
    typo: 1
  };

  return suggestions.sort(
    (a, b) =>
      reasonOrder[b.reason] - reasonOrder[a.reason] ||
      b.candidates.length - a.candidates.length ||
      a.suggestedName.localeCompare(b.suggestedName)
  );
}

/**
 * Carried at the top of every export. The team hands this to a donor as a
 * reference for their own records, not as a receipt: HCB reports only what
 * landed in the account, so a processing fee can make this less than what the
 * donor was actually charged, and there is no gross figure in the API to use
 * instead.
 */
export const CSV_CAVEAT =
  'Amounts are what the team received. Processing fees may make this less than what you were charged - please check your own records.';

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

const SOURCE_LABELS: Record<GiftSource, string> = {
  hcb: 'Hack Club Bank',
  check: 'Check',
  in_kind: 'In-kind'
};

const money = (n: number) => n.toFixed(2);

export function donorsToCsv(donors: DonorTotals[], period: string): string {
  const rows = [
    csvEscape(`Donor giving - ${period}. ${CSV_CAVEAT}`),
    'Donor,Gifts,Cash,In-kind,Total',
    ...donors.map((d) =>
      [
        csvEscape(d.displayName),
        String(d.gifts.length),
        money(d.cashTotal),
        money(d.inKindTotal),
        money(d.total)
      ].join(',')
    )
  ];
  return rows.join('\n') + '\n';
}

export function giftsToCsv(donor: DonorTotals, period: string): string {
  const distinctRawNames = new Set(donor.gifts.map((g) => g.donorName));
  const showGivenBy = Boolean(donor.groupId) || distinctRawNames.size > 1;

  if (showGivenBy) {
    const rows = [
      csvEscape(`${donor.displayName} - giving for ${period}. ${CSV_CAVEAT}`),
      'Date,Given by,Source,Description,Amount',
      ...donor.gifts.map((g) =>
        [
          g.date,
          csvEscape(g.donorName),
          csvEscape(SOURCE_LABELS[g.source]),
          csvEscape(g.description),
          money(g.amount)
        ].join(',')
      ),
      `Total,,,,${money(donor.total)}`
    ];
    return rows.join('\n') + '\n';
  }

  const rows = [
    csvEscape(`${donor.displayName} - giving for ${period}. ${CSV_CAVEAT}`),
    'Date,Source,Description,Amount',
    ...donor.gifts.map((g) =>
      [g.date, csvEscape(SOURCE_LABELS[g.source]), csvEscape(g.description), money(g.amount)].join(
        ','
      )
    ),
    `Total,,,${money(donor.total)}`
  ];
  return rows.join('\n') + '\n';
}
