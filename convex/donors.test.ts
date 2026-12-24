import { convexTest } from 'convex-test';
import { beforeEach, describe, expect, test } from 'vitest';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { normalizeDonorName } from './donorNames';

/**
 * Donors: the surface that did not exist.
 *
 * `income.add`/`update` and `expenses.add`/`update` took
 * `donorId: v.optional(v.id("donors"))`, and there was no donors query and no
 * create mutation anywhere in `convex/` -- so the two client forms that
 * collect a donor name had no way to send it, and the only donor rows on the
 * deployment were the ones the seed import wrote.
 *
 * The property under test is the one that matters: a member filling in a
 * deposit form can attribute it to a donor, existing or new, without the
 * client inventing an id and without a second round-trip that could leave the
 * deposit saved and its donor lost.
 */

const GOOGLE = 'https://accounts.google.com';

describe('attributing money to a donor', () => {
  let t: ReturnType<typeof convexTest>;
  let as: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let seasonId: Id<'seasons'>;
  let accountId: Id<'accounts'>;

  beforeEach(async () => {
    t = convexTest(schema);
    as = t.withIdentity({ tokenIdentifier: `${GOOGLE}|writer` });
    const userId = await as.mutation(api.auth.ensureUser, {});
    await t.run(async (ctx) => {
      await ctx.db.patch('users', userId, { role: 'student' });
      seasonId = await ctx.db.insert('seasons', {
        label: '2026-2027',
        startDate: '2026-09-01',
        endDate: '2027-08-31',
        isCurrent: true
      });
      accountId = await ctx.db.insert('accounts', {
        key: 'school_account',
        openingBalance: 0,
        asOfDate: '2026-09-01',
        updatedAt: Date.now(),
        updatedById: userId
      });
    });
  });

  const deposit = (donorName?: string) => ({
    title: 'Cheque',
    amount: 500,
    category: 'community_donations' as const,
    date: '2026-10-01',
    seasonId,
    accountId,
    ...(donorName === undefined ? {} : { donorName })
  });

  test('a new donor is created by the deposit that names them', async () => {
    await as.mutation(api.income.add, deposit('Heather Jensen'));

    const donors = await as.query(api.donors.list, {});
    expect(donors.map((d) => d.displayName)).toEqual(['Heather Jensen']);
    expect((await t.query(api.income.list, {}))[0].donorName).toBe('Heather Jensen');
  });

  /**
   * One transaction, not two. A `donors.findOrCreate` the client called
   * before `income.add` could commit while the deposit failed, leaving an
   * orphan donor and an unattributed gift.
   */
  test('a failed deposit creates no donor', async () => {
    await expect(
      as.mutation(api.income.add, {
        ...deposit('Ephemeral Giver'),
        seasonId: 'nope' as unknown as Id<'seasons'>
      })
    ).rejects.toThrow();

    expect(await as.query(api.donors.list, {})).toEqual([]);
  });

  test('an existing donor is reused, not duplicated', async () => {
    await as.mutation(api.income.add, deposit('Heather Jensen'));
    await as.mutation(api.income.add, deposit('Heather Jensen'));

    expect(await as.query(api.donors.list, {})).toHaveLength(1);
  });

  /**
   * The reason the matching rule is shared rather than reimplemented. Two
   * spellings drifting apart do not raise an error -- they split one
   * household's giving across two rows and halve their total in the report.
   */
  test('two spellings of one donor do not produce two rows', async () => {
    await as.mutation(api.income.add, deposit('Ruth & Paul Harrison'));
    await as.mutation(api.income.add, deposit('  ruth and paul   harrison '));
    await as.mutation(api.income.add, deposit('Dr. Ruth and Paul Harrison,'));

    const donors = await as.query(api.donors.list, {});
    expect(donors).toHaveLength(1);
    // The first spelling seen is the one that gets displayed.
    expect(donors[0].displayName).toBe('Ruth & Paul Harrison');
    expect(donors[0].normalizedKey).toBe(normalizeDonorName('Ruth and Paul Harrison'));
  });

  test('an expense and a deposit naming one donor share the row', async () => {
    await as.mutation(api.income.add, deposit('Heather Jensen'));
    await as.mutation(api.expenses.add, {
      title: 'Donated laptop',
      vendor: 'n/a',
      amount: 400,
      currency: 'USD',
      category: 'robot_parts',
      status: 'donated',
      seasonId,
      donorName: 'HEATHER JENSEN'
    });

    expect(await as.query(api.donors.list, {})).toHaveLength(1);
    expect((await t.query(api.expenses.list, {}))[0].donorName).toBe('Heather Jensen');
  });

  test('an anonymous gift is flagged as one', async () => {
    await as.mutation(api.income.add, deposit('Anonymous Donor'));
    const donors = await as.query(api.donors.list, {});
    expect(donors[0].isAnonymous).toBe(true);
  });

  test('a blank donor name attributes to nobody and creates no row', async () => {
    await as.mutation(api.income.add, deposit('   '));
    expect(await as.query(api.donors.list, {})).toEqual([]);
    expect((await t.query(api.income.list, {}))[0].donorName).toBeUndefined();
  });

  /**
   * The distinction 12c's store had to work around by omitting the key: an
   * update from a form with no donor input must not wipe the donor.
   */
  test('an update that omits the donor leaves it alone, and a blank one clears it', async () => {
    const id = await as.mutation(api.income.add, deposit('Heather Jensen'));

    await as.mutation(api.income.update, { id, ...deposit(), amount: 600 });
    expect((await t.query(api.income.list, {}))[0].donorName).toBe('Heather Jensen');

    await as.mutation(api.income.update, { id, ...deposit(''), amount: 600 });
    expect((await t.query(api.income.list, {}))[0].donorName).toBeUndefined();
    // Clearing an attribution does not delete the donor -- other gifts and
    // past tax years still point at them.
    expect(await as.query(api.donors.list, {})).toHaveLength(1);
  });

  test('a signed-in member sees the donor list; a stranger does not', async () => {
    await as.mutation(api.income.add, deposit('Heather Jensen'));
    expect((await as.query(api.donors.list, {})).map((d) => d.displayName)).toEqual([
      'Heather Jensen'
    ]);
    // `donors.list` was public until this endpoint was gated -- its own
    // docstring justified that by donor names already being public on the
    // money queries. It feeds a writer-only typeahead, so nothing needed it
    // open. Asserted here as well as in `gates.test.ts` because the old title
    // of this test said the opposite, which is the reading that left it public.
    await expect(t.query(api.donors.list, {})).rejects.toThrow('Not signed in.');
  });

  test('a viewer cannot create a donor by naming one', async () => {
    const viewer = t.withIdentity({ tokenIdentifier: `${GOOGLE}|viewer` });
    await viewer.mutation(api.auth.ensureUser, {});

    await expect(viewer.mutation(api.income.add, deposit('Sneaky'))).rejects.toThrow(/Viewer/);
    expect(await as.query(api.donors.list, {})).toEqual([]);
  });
});

/**
 * The write side of a rule that only existed on the read side.
 *
 * `donorNames.ts` builds `isEmailShapedDonorName` and the finance module
 * applies it -- but only when rendering. A member typing an address into a
 * deposit's donor box wrote it straight to `donors.displayName`, which
 * `donors.list` emits to any member and `income.list`'s `donorName` emits to
 * anyone at all, both unredacted. Read-side redaction with no write-side
 * guard, on a branch about not publishing addresses.
 */
describe('an address typed into the donor box', () => {
  let t: ReturnType<typeof convexTest>;
  let as: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let seasonId: Id<'seasons'>;
  let accountId: Id<'accounts'>;

  beforeEach(async () => {
    t = convexTest(schema);
    as = t.withIdentity({ tokenIdentifier: `${GOOGLE}|writer-email` });
    const userId = await as.mutation(api.auth.ensureUser, {});
    await t.run(async (ctx) => {
      await ctx.db.patch('users', userId, { role: 'student' });
      seasonId = await ctx.db.insert('seasons', {
        label: '2026-2027',
        startDate: '2026-09-01',
        endDate: '2027-08-31',
        isCurrent: true
      });
      accountId = await ctx.db.insert('accounts', {
        key: 'school_account',
        openingBalance: 0,
        asOfDate: '2026-09-01',
        updatedAt: Date.now(),
        updatedById: userId
      });
    });
  });

  const deposit = (donorName: string) => ({
    title: 'Cheque',
    amount: 500,
    category: 'community_donations' as const,
    date: '2026-10-01',
    seasonId,
    accountId,
    donorName
  });

  test('never reaches the public donor list', async () => {
    await as.mutation(api.income.add, deposit('A.Rivera0106@example.com'));

    const donors = await as.query(api.donors.list, {});
    expect(donors.map((d) => d.displayName)).toEqual(['Anonymous Donor']);
    expect(donors[0].isAnonymous).toBe(true);
    // The address is not on the wire anywhere, under any field.
    expect(JSON.stringify(await t.query(api.income.list, {}))).not.toContain('@example.com');
  });

  test('is caught inside a name, not only as the whole of one', async () => {
    // "John Smith (john@example.com)" is the same disclosure as the bare
    // address, which is why the test is containment rather than a full match.
    await as.mutation(api.income.add, deposit('John Smith (john@example.com)'));

    const donors = await as.query(api.donors.list, {});
    expect(donors.map((d) => d.displayName)).toEqual(['Anonymous Donor']);
  });

  test('and the money is still recorded, because the deposit is not refused', async () => {
    await as.mutation(api.income.add, deposit('A.Rivera0106@example.com'));

    const deposits = await t.query(api.income.list, {});
    expect(deposits).toHaveLength(1);
    expect(deposits[0].amount).toBe(500);
    expect(deposits[0].donorName).toBe('Anonymous Donor');
  });

  test('a real name is left exactly as typed', async () => {
    await as.mutation(api.income.add, deposit('Ruth & Paul Harrison'));

    const donors = await as.query(api.donors.list, {});
    expect(donors.map((d) => d.displayName)).toEqual(['Ruth & Paul Harrison']);
    expect(donors[0].isAnonymous).toBe(false);
  });
});

describe('linking donors into families', () => {
  let t: ReturnType<typeof convexTest>;
  let student: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let viewer: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;

  beforeEach(async () => {
    t = convexTest(schema);
    student = t.withIdentity({ tokenIdentifier: `${GOOGLE}|family-student` });
    viewer = t.withIdentity({ tokenIdentifier: `${GOOGLE}|family-viewer` });
    const studentId = await student.mutation(api.auth.ensureUser, {});
    await viewer.mutation(api.auth.ensureUser, {});
    await t.run(async (ctx) => {
      await ctx.db.patch('users', studentId, { role: 'student' });
    });
  });

  test('links two or more names into one public family group without leaking updatedById', async () => {
    const groupId = await student.mutation(api.donors.linkGroup, {
      displayName: 'Ruth & Paul Harrison',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Paul Harrison' }]
    });

    // Public query: strangers see the merged family definition without person IDs.
    const publicGroups = await t.query(api.donors.listGroups, {});
    expect(publicGroups).toHaveLength(1);
    expect(publicGroups[0]._id).toBe(groupId);
    expect(publicGroups[0].displayName).toBe('Ruth & Paul Harrison');
    expect(publicGroups[0].members).toEqual([
      { normalizedKey: 'paul harrison', displayName: 'Paul Harrison' },
      { normalizedKey: 'ruth harrison', displayName: 'Ruth Harrison' }
    ]);
    expect((publicGroups[0] as Record<string, unknown>).updatedById).toBeUndefined();
  });

  test('adding a member to an existing group keeps existing members and updates the display name', async () => {
    const groupId = await student.mutation(api.donors.linkGroup, {
      displayName: 'Ruth & Paul Harrison',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Paul Harrison' }]
    });

    await student.mutation(api.donors.linkGroup, {
      groupId,
      displayName: 'Harrison Family',
      members: [{ displayName: 'The Harrison Family' }]
    });

    const groups = await t.query(api.donors.listGroups, {});
    expect(groups).toHaveLength(1);
    expect(groups[0].displayName).toBe('Harrison Family');
    expect(groups[0].members.map((m) => m.normalizedKey)).toEqual([
      'paul harrison',
      'ruth harrison',
      'the harrison family'
    ]);
  });

  test('linking members from two existing groups merges them cleanly without orphans', async () => {
    await student.mutation(api.donors.linkGroup, {
      displayName: 'Ruth & Paul Harrison',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Paul Harrison' }]
    });
    await student.mutation(api.donors.linkGroup, {
      displayName: 'Sam & Alex Harrison',
      members: [{ displayName: 'Sam Harrison' }, { displayName: 'Alex Harrison' }]
    });

    await student.mutation(api.donors.linkGroup, {
      displayName: 'Harrison Family',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Sam Harrison' }]
    });

    const groups = await t.query(api.donors.listGroups, {});
    expect(groups).toHaveLength(1);
    expect(groups[0].displayName).toBe('Harrison Family');
    expect(groups[0].members.map((m) => m.normalizedKey).sort()).toEqual([
      'alex harrison',
      'paul harrison',
      'ruth harrison',
      'sam harrison'
    ]);
  });

  test('rejects fewer than two distinct names, emails, and anonymous entries', async () => {
    await expect(
      student.mutation(api.donors.linkGroup, {
        displayName: 'Just Ruth',
        members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Dr. Ruth Harrison' }]
      })
    ).rejects.toThrow(/at least two/i);

    await expect(
      student.mutation(api.donors.linkGroup, {
        displayName: 'Harrison Family',
        members: [{ displayName: 'Ruth Harrison' }, { displayName: 'paul@example.com' }]
      })
    ).rejects.toThrow(/email/i);

    await expect(
      student.mutation(api.donors.linkGroup, {
        displayName: 'Harrison Family',
        members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Anonymous Donor' }]
      })
    ).rejects.toThrow(/anonymous/i);
  });

  test('renaming, unlinking a single member, and auto-dissolving a 2-member group', async () => {
    const groupId = await student.mutation(api.donors.linkGroup, {
      displayName: 'Harrison Family',
      members: [
        { displayName: 'Ruth Harrison' },
        { displayName: 'Paul Harrison' },
        { displayName: 'Sam Harrison' }
      ]
    });

    await student.mutation(api.donors.renameGroup, {
      groupId,
      displayName: 'The Harrison Household'
    });
    expect((await t.query(api.donors.listGroups, {}))[0].displayName).toBe(
      'The Harrison Household'
    );

    // Unlink 1 of 3 -> group survives with 2 members.
    await student.mutation(api.donors.unlinkMember, {
      groupId,
      normalizedKey: 'sam harrison'
    });
    let groups = await t.query(api.donors.listGroups, {});
    expect(groups).toHaveLength(1);
    expect(groups[0].members).toHaveLength(2);

    // Unlink 1 of 2 -> group dissolves completely so no 1-member wrapper lingers.
    await student.mutation(api.donors.unlinkMember, {
      groupId,
      normalizedKey: 'paul harrison'
    });
    groups = await t.query(api.donors.listGroups, {});
    expect(groups).toEqual([]);
  });

  test('deleteGroup dissolves the entire family and leaves no member rows behind', async () => {
    const groupId = await student.mutation(api.donors.linkGroup, {
      displayName: 'Harrison Family',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Paul Harrison' }]
    });

    await student.mutation(api.donors.deleteGroup, { groupId });
    expect(await t.query(api.donors.listGroups, {})).toEqual([]);
    const leftoverMembers = await t.run((ctx) => ctx.db.query('donorGroupMembers').collect());
    expect(leftoverMembers).toEqual([]);
  });

  test('dismissPair persists unrelated pairs and linking clears prior dismissals between them', async () => {
    await student.mutation(api.donors.dismissPair, {
      keys: ['Paul Harrison', 'Ruth Harrison', 'paul harrison']
    });
    // Idempotent second call creates no duplicate.
    await student.mutation(api.donors.dismissPair, {
      keys: ['ruth harrison', 'paul harrison']
    });

    const dismissed = await student.query(api.donors.listDismissedPairs, {});
    expect(dismissed.map((d) => d.pairKey)).toEqual(['paul harrison|ruth harrison']);

    // Stranger cannot read dismissed pairs; signed-in viewer can read but not write.
    await expect(t.query(api.donors.listDismissedPairs, {})).rejects.toThrow('Not signed in.');
    expect(await viewer.query(api.donors.listDismissedPairs, {})).toHaveLength(1);
    await expect(
      viewer.mutation(api.donors.dismissPair, { keys: ['a b', 'c d'] })
    ).rejects.toThrow(/Viewer/);

    // Later linking those members cleans up the stale dismissal.
    await student.mutation(api.donors.linkGroup, {
      displayName: 'Ruth & Paul Harrison',
      members: [{ displayName: 'Ruth Harrison' }, { displayName: 'Paul Harrison' }]
    });
    expect(await student.query(api.donors.listDismissedPairs, {})).toEqual([]);
  });
});
