import { getFunctionName } from 'convex/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sponsor, User } from '$lib/types';

vi.mock('@frc2064/ui', () => ({ toasts: { show: vi.fn() } }));

const harness = vi.hoisted(() => {
  const calls: Array<{ fn: unknown; args: Record<string, unknown> }> = [];
  const client = {
    onUpdate() {
      return () => {};
    },
    mutation(fn: unknown, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return Promise.resolve(undefined);
    },
    query() {
      return Promise.resolve(null);
    },
    setAuth() {}
  };
  return { calls, client };
});

vi.mock('$lib/convex/client', () => ({
  convexUrl: 'https://test-deployment.convex.cloud',
  isConvexEnabled: true,
  getConvexClient: () => harness.client
}));

const cells = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => cells.get(key) ?? null,
  setItem: (key: string, value: string) => {
    cells.set(key, value);
  },
  removeItem: (key: string) => {
    cells.delete(key);
  },
  clear: () => cells.clear()
};

let cacao: (typeof import('./cacaoStore.svelte'))['cacao'];
let api: (typeof import('../../../convex/_generated/api'))['api'];

const EDITOR: User = {
  _id: 'user_editor',
  displayName: 'Grace H',
  role: 'student',
  requested: false
};

const VIEWER: User = {
  _id: 'user_viewer',
  displayName: 'Pat V',
  role: 'viewer',
  requested: false
};

beforeAll(async () => {
  vi.stubGlobal('localStorage', localStorageStub);
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 503 })));
  ({ cacao } = await import('./cacaoStore.svelte'));
  ({ api } = await import('../../../convex/_generated/api'));
});

beforeEach(() => {
  harness.calls.length = 0;
  cacao.currentUser = EDITOR;
  cacao.sponsors = [];
});

function nameOf(reference: unknown): string {
  return getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
}

function argsOf(fn: unknown): Record<string, unknown> {
  const wanted = nameOf(fn);
  const call = [...harness.calls].reverse().find((c) => nameOf(c.fn) === wanted);
  if (!call) throw new Error(`${wanted} was never called`);
  return call.args;
}

const SPONSOR: Sponsor = {
  _id: 'sponsor_1',
  name: 'Bantam Wesson',
  category: 'local_business',
  tier: 'bronze',
  status: 'pledged',
  totalDonated: 0,
  annualHistory: [],
  updatedAt: 0
};

describe('sponsor follow-up serialization in cacaoStore', () => {
  it('forwards followUpAssigneeId and nextFollowUpDate on create and update', () => {
    const { _id, updatedAt, ...input } = SPONSOR;
    cacao.addSponsor({
      ...input,
      followUpAssigneeId: 'user_editor',
      nextFollowUpDate: '2026-05-15'
    });
    expect(argsOf(api.sponsors.create).followUpAssigneeId).toBe('user_editor');
    expect(argsOf(api.sponsors.create).nextFollowUpDate).toBe('2026-05-15');

    cacao.sponsors = [SPONSOR];
    cacao.updateSponsor({
      ...SPONSOR,
      followUpAssigneeId: 'user_admin',
      nextFollowUpDate: '2026-06-01'
    });
    expect(argsOf(api.sponsors.update).followUpAssigneeId).toBe('user_admin');
    expect(argsOf(api.sponsors.update).nextFollowUpDate).toBe('2026-06-01');
  });

  it('sends null when followUpAssigneeId or nextFollowUpDate is explicitly cleared', () => {
    cacao.sponsors = [
      {
        ...SPONSOR,
        followUpAssigneeId: 'user_editor',
        nextFollowUpDate: '2026-05-15'
      }
    ];

    cacao.updateSponsor({
      ...SPONSOR,
      followUpAssigneeId: undefined,
      nextFollowUpDate: undefined
    });
    const args = argsOf(api.sponsors.update);
    expect(args.followUpAssigneeId).toBeNull();
    expect(args.nextFollowUpDate).toBeNull();
  });

  it('omits followUpAssigneeId and nextFollowUpDate when keys are absent', () => {
    cacao.sponsors = [
      {
        ...SPONSOR,
        followUpAssigneeId: 'user_editor',
        nextFollowUpDate: '2026-05-15'
      }
    ];
    const { followUpAssigneeId, nextFollowUpDate, ...withoutFollowUp } = SPONSOR;
    cacao.updateSponsor(withoutFollowUp);

    const args = argsOf(api.sponsors.update);
    expect('followUpAssigneeId' in args).toBe(false);
    expect('nextFollowUpDate' in args).toBe(false);
  });

  it('blocks sponsor follow-up edits in viewer mode', () => {
    cacao.currentUser = VIEWER;
    cacao.sponsors = [SPONSOR];

    cacao.updateSponsor({
      ...SPONSOR,
      followUpAssigneeId: 'user_editor',
      nextFollowUpDate: '2026-05-15'
    });
    expect(harness.calls).toHaveLength(0);
  });
});

describe('adding a contact from the sponsor form', () => {
  const person = {
    name: 'Ann Example',
    title: 'Owner',
    email: 'ann@example.org',
    isPrimary: true,
    preferredMethod: 'email' as const
  };

  it("returns the server's id, so the sponsor never points at the optimistic one", async () => {
    cacao.currentUser = EDITOR;
    const mutation = vi.spyOn(harness.client, 'mutation').mockResolvedValueOnce('contact_1' as never);
    expect(await cacao.addContact(person)).toBe('contact_1');
    mutation.mockRestore();
  });

  it('returns nothing when the contact was not saved', async () => {
    cacao.currentUser = EDITOR;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mutation = vi.spyOn(harness.client, 'mutation').mockRejectedValueOnce(new Error('offline'));
    expect(await cacao.addContact(person)).toBeUndefined();
    mutation.mockRestore();
    logged.mockRestore();
  });
});
