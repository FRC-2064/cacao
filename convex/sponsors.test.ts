import { convexTest } from 'convex-test';
import { beforeEach, describe, expect, test } from 'vitest';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';

const GOOGLE = 'https://accounts.google.com';

describe('sponsor follow-up ownership', () => {
  let t: ReturnType<typeof convexTest>;
  let asAdmin: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let asStudent: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let asViewer: ReturnType<ReturnType<typeof convexTest>['withIdentity']>;
  let adminId: Id<'users'>;
  let studentId: Id<'users'>;
  let viewerId: Id<'users'>;
  let deletedUserId: Id<'users'>;
  let contactId: Id<'contacts'>;

  beforeEach(async () => {
    t = convexTest(schema);

    asAdmin = t.withIdentity({ tokenIdentifier: `${GOOGLE}|admin` });
    adminId = await asAdmin.mutation(api.auth.ensureUser, {});

    asStudent = t.withIdentity({ tokenIdentifier: `${GOOGLE}|student` });
    studentId = await asStudent.mutation(api.auth.ensureUser, {});

    asViewer = t.withIdentity({ tokenIdentifier: `${GOOGLE}|viewer` });
    viewerId = await asViewer.mutation(api.auth.ensureUser, {});

    await t.run(async (ctx) => {
      await ctx.db.patch('users', adminId, {
        role: 'admin',
        firstName: 'Ada',
        lastInitial: 'L'
      });
      await ctx.db.patch('users', studentId, {
        role: 'student',
        firstName: 'Grace',
        lastInitial: 'H'
      });
      await ctx.db.patch('users', viewerId, {
        role: 'viewer',
        firstName: 'Pat',
        lastInitial: 'V'
      });

      deletedUserId = await ctx.db.insert('users', {
        tokenIdentifier: `${GOOGLE}|deleted`,
        firstName: 'Gone',
        lastInitial: 'U',
        role: 'student',
        requested: false
      });
      await ctx.db.delete('users', deletedUserId);

      contactId = await ctx.db.insert('contacts', {
        name: 'Jordan Reyes',
        title: 'Sponsor Liaison',
        email: 'jordan@example.com',
        isPrimary: true,
        preferredMethod: 'email',
        updatedAt: Date.now()
      });
    });
  });

  const baseSponsor = () => ({
    name: 'Example Machining',
    category: 'local_business' as const,
    tier: 'gold' as const,
    status: 'in_discussion' as const,
    totalDonated: 2500
  });

  test('exposes followUpAssigneeId only to approved editors, never public or viewers', async () => {
    await asAdmin.mutation(api.sponsors.create, {
      ...baseSponsor(),
      primaryContactId: contactId,
      followUpAssigneeId: studentId,
      nextFollowUpDate: '2026-05-15'
    });

    const [publicRow] = await t.query(api.sponsors.list, {});
    expect(publicRow.followUpAssigneeId).toBeUndefined();
    expect(publicRow.primaryContactId).toBeUndefined();
    expect(publicRow.nextFollowUpDate).toBe('2026-05-15');
    expect(publicRow.totalDonated).toBe(2500);

    const [viewerRow] = await asViewer.query(api.sponsors.list, {});
    expect(viewerRow.followUpAssigneeId).toBeUndefined();
    expect(viewerRow.primaryContactId).toBe(contactId);
    expect(viewerRow.nextFollowUpDate).toBe('2026-05-15');

    const [studentRow] = await asStudent.query(api.sponsors.list, {});
    expect(studentRow.followUpAssigneeId).toBe(studentId);
    expect(studentRow.nextFollowUpDate).toBe('2026-05-15');

    const [adminRow] = await asAdmin.query(api.sponsors.list, {});
    expect(adminRow.followUpAssigneeId).toBe(studentId);
    expect(adminRow.nextFollowUpDate).toBe('2026-05-15');
  });

  test('does not auto-assign on create when followUpAssigneeId is omitted or null', async () => {
    const firstId = await asStudent.mutation(api.sponsors.create, baseSponsor());
    const secondId = await asAdmin.mutation(api.sponsors.create, {
      ...baseSponsor(),
      name: 'Second Sponsor',
      followUpAssigneeId: null,
      nextFollowUpDate: null
    });

    const rows = await asAdmin.query(api.sponsors.list, {});
    const first = rows.find((r) => r._id === firstId)!;
    const second = rows.find((r) => r._id === secondId)!;

    expect(first.followUpAssigneeId).toBeUndefined();
    expect(first.nextFollowUpDate).toBeUndefined();
    expect(second.followUpAssigneeId).toBeUndefined();
    expect(second.nextFollowUpDate).toBeUndefined();
  });

  test('supports assigning, rescheduling, preserving when omitted, and clearing with null', async () => {
    const id = await asStudent.mutation(api.sponsors.create, {
      ...baseSponsor(),
      followUpAssigneeId: studentId,
      nextFollowUpDate: '2026-05-15'
    });

    // Omitting both preserves both existing follow-up fields.
    await asStudent.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      notes: 'Updated notes only'
    });
    let [row] = await asStudent.query(api.sponsors.list, {});
    expect(row.notes).toBe('Updated notes only');
    expect(row.followUpAssigneeId).toBe(studentId);
    expect(row.nextFollowUpDate).toBe('2026-05-15');

    // Reassign to admin and reschedule to a valid leap day.
    await asStudent.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      followUpAssigneeId: adminId,
      nextFollowUpDate: '2028-02-29'
    });
    [row] = await asStudent.query(api.sponsors.list, {});
    expect(row.followUpAssigneeId).toBe(adminId);
    expect(row.nextFollowUpDate).toBe('2028-02-29');

    // Clear assignee with null while preserving nextFollowUpDate when omitted.
    await asAdmin.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      followUpAssigneeId: null
    });
    [row] = await asAdmin.query(api.sponsors.list, {});
    expect(row.followUpAssigneeId).toBeUndefined();
    expect(row.nextFollowUpDate).toBe('2028-02-29');

    // Re-assign, then clear date with null while preserving assignee when omitted.
    await asAdmin.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      followUpAssigneeId: studentId
    });
    await asAdmin.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      nextFollowUpDate: null
    });
    [row] = await asAdmin.query(api.sponsors.list, {});
    expect(row.followUpAssigneeId).toBe(studentId);
    expect(row.nextFollowUpDate).toBeUndefined();

    // Clear both with null.
    await asAdmin.mutation(api.sponsors.update, {
      id,
      ...baseSponsor(),
      followUpAssigneeId: null,
      nextFollowUpDate: null
    });
    [row] = await asAdmin.query(api.sponsors.list, {});
    expect(row.followUpAssigneeId).toBeUndefined();
    expect(row.nextFollowUpDate).toBeUndefined();
  });

  test('validates followUpAssigneeId role and existence on create and update', async () => {
    await expect(
      asAdmin.mutation(api.sponsors.create, {
        ...baseSponsor(),
        followUpAssigneeId: viewerId
      })
    ).rejects.toThrow(/approved editor/i);

    await expect(
      asAdmin.mutation(api.sponsors.create, {
        ...baseSponsor(),
        followUpAssigneeId: deletedUserId
      })
    ).rejects.toThrow(/users/i);

    const id = await asAdmin.mutation(api.sponsors.create, baseSponsor());

    await expect(
      asStudent.mutation(api.sponsors.update, {
        id,
        ...baseSponsor(),
        followUpAssigneeId: viewerId
      })
    ).rejects.toThrow(/approved editor/i);

    await expect(
      asStudent.mutation(api.sponsors.update, {
        id,
        ...baseSponsor(),
        followUpAssigneeId: deletedUserId
      })
    ).rejects.toThrow(/users/i);
  });

  test('validates nextFollowUpDate calendar days on create and update', async () => {
    const badDates = [
      '',
      'not-a-date',
      '2026-02-29',
      '2026-02-30',
      '2026-13-01',
      '2026-5-1',
      '2026-05-15T00:00:00Z'
    ];

    for (const bad of badDates) {
      await expect(
        asAdmin.mutation(api.sponsors.create, {
          ...baseSponsor(),
          nextFollowUpDate: bad
        })
      ).rejects.toThrow(/valid follow-up date/i);
    }

    const id = await asAdmin.mutation(api.sponsors.create, {
      ...baseSponsor(),
      nextFollowUpDate: '2026-06-01'
    });

    for (const bad of badDates) {
      await expect(
        asAdmin.mutation(api.sponsors.update, {
          id,
          ...baseSponsor(),
          nextFollowUpDate: bad
        })
      ).rejects.toThrow(/valid follow-up date/i);
    }

    const [row] = await asAdmin.query(api.sponsors.list, {});
    expect(row.nextFollowUpDate).toBe('2026-06-01');
  });

  test('viewers and anonymous visitors cannot create or update sponsor follow-ups', async () => {
    const id = await asAdmin.mutation(api.sponsors.create, baseSponsor());

    await expect(
      asViewer.mutation(api.sponsors.create, {
        ...baseSponsor(),
        followUpAssigneeId: studentId
      })
    ).rejects.toThrow();

    await expect(
      asViewer.mutation(api.sponsors.update, {
        id,
        ...baseSponsor(),
        followUpAssigneeId: studentId
      })
    ).rejects.toThrow();

    await expect(
      t.mutation(api.sponsors.update, {
        id,
        ...baseSponsor(),
        followUpAssigneeId: studentId
      })
    ).rejects.toThrow();
  });
});
