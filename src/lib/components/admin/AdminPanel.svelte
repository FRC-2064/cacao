<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { UserRole } from '$lib/types';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { computeBalances, EPOCH_DATE, type AccountBalance } from '$lib/finance/balances';
  import {
    PageHeader,
    SectionHeader,
    SegmentedToggle,
    SegmentedList,
    SegmentedRow,
    FilterBar,
    Card,
    Banner,
    Avatar,
    StatusPill,
    EmptyState,
    M3Input,
    type FilterOption,
    type StatusTone
  } from '@frc2064/ui';
  import { localDay, formatDay, todayISO } from '$lib/finance/dates';
  import {
    History,
    Download,
    Landmark,
    School,
    ShieldCheck,
    Users
  } from 'lucide-svelte';
  import { flip } from 'svelte/animate';
  import { listRow } from '@frc2064/ui/motion';

  let view = $state<'verification' | 'users' | 'log'>('verification');

  // Per-account in-progress edits for the balance verification form below.
  // Keyed so editing one account's fields never touches another's, and absent
  // until the admin actually types -- `draftFor` then seeds the fields from the
  // current server values, so an untouched row never counts as edited.
  type BalanceDraft = { openingBalance: string; asOfDate: string };
  let drafts = $state<Record<string, BalanceDraft>>({});

  let rosterFilter = $state<string>('all');
  let auditFilter = $state<string>('all');

  const viewOptions = $derived([
    { value: 'verification', label: 'Verification', icon: ShieldCheck },
    {
      value: 'users',
      label: 'Users',
      icon: Users,
      badge: cacao.editRequests.length || undefined
    },
    { value: 'log', label: 'Log', icon: History }
  ]);

  const verifiableBalances = $derived(
    cacao.accountBalances.filter((b) => b.account !== 'hcb_bank')
  );

  const ACCOUNT_ICONS = { hcb_bank: Landmark, school_account: School };

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

  /**
   * How long ago an account was last checked. Colour is spent only on the rows
   * that need work, so a recently verified account gets a neutral pill.
   */
  function freshness(asOfDate: string): { label: string; tone: StatusTone } {
    if (asOfDate === EPOCH_DATE) return { label: 'Never checked', tone: 'warning' };
    const days = Math.round((localDay(todayISO()).getTime() - localDay(asOfDate).getTime()) / 86_400_000);
    if (days < 0) return { label: 'Dated in the future', tone: 'warning' };
    if (days === 0) return { label: 'Checked today', tone: 'success' };
    if (days === 1) return { label: 'Checked yesterday', tone: 'neutral-canvas' };
    if (days < 45) return { label: `Checked ${days} days ago`, tone: 'neutral-canvas' };
    return { label: `Checked ${Math.round(days / 30)} months ago`, tone: 'warning' };
  }

  function draftFor(bal: AccountBalance): BalanceDraft {
    const existing = drafts[bal.account];
    if (existing) return existing;
    const never = bal.asOfDate === EPOCH_DATE;
    return {
      openingBalance: never ? '' : String(bal.openingBalance),
      asOfDate: never ? todayISO() : bal.asOfDate
    };
  }

  function editDraft(bal: AccountBalance, patch: Partial<BalanceDraft>) {
    drafts[bal.account] = { ...draftFor(bal), ...patch };
  }

  /**
   * What the account would read today if this baseline were saved. Recomputed
   * from scratch rather than added on top of the old figure, because moving
   * `asOfDate` also moves which activity still counts.
   */
  function previewBalance(bal: AccountBalance, openingBalance: number, asOfDate: string): number {
    const rows = computeBalances({
      configs: [{ account: bal.account, openingBalance, asOfDate }],
      deposits: cacao.incomeDeposits,
      expenses: cacao.expenses
    });
    return rows.find((r) => r.account === bal.account)?.computed ?? openingBalance;
  }

  function saveBalance(bal: AccountBalance, openingBalance: number, asOfDate: string) {
    cacao.setAccountBalance(bal.account, openingBalance, asOfDate);
    delete drafts[bal.account];
  }

  const rosterFilterOptions: FilterOption[] = $derived([
    { value: 'all', label: 'All members', count: cacao.users.length },
    { value: 'mentors', label: 'Mentors', count: cacao.users.filter((u) => u.role === 'admin').length },
    {
      value: 'requests',
      label: 'Awaiting approval',
      count: cacao.users.filter((u) => u.requested).length
    }
  ]);

  const filteredUsers = $derived.by(() => {
    if (rosterFilter === 'mentors') return cacao.users.filter((u) => u.role === 'admin');
    if (rosterFilter === 'requests') return cacao.users.filter((u) => u.requested);
    return cacao.users;
  });

  const AUDIT_ACTION_LABEL: Record<string, string> = {
    create: 'Created',
    update: 'Updated',
    delete: 'Deleted',
    status_change: 'Moved',
    assign: 'Assigned',
    requirement_toggle: 'Ticked a requirement on',
    approve_user: 'Approved',
    reject_user: 'Declined',
    graduate_batch: 'Graduated',
    outreach_logged: 'Logged outreach on',
    import_seed: 'Replaced the database from'
  };

  function auditSummary(log: {
    action: string;
    entityType: string;
    change?: { field: string; from: string; to: string };
  }) {
    const verb = AUDIT_ACTION_LABEL[log.action] ?? log.action;
    const subject = log.entityType.replace(/_/g, ' ');
    if (!log.change) return `${verb} a ${subject}`;
    const { field, from, to } = log.change;
    return from
      ? `${verb} a ${subject} — ${field}: ${from} → ${to}`
      : `${verb} a ${subject} — ${field}: ${to}`;
  }

  const filteredAuditLogs = $derived.by(() => {
    if (auditFilter === 'all') return cacao.auditLogs;
    return cacao.auditLogs.filter((log) => log.entityType === auditFilter);
  });

  const roleOptions: { value: UserRole; label: string }[] = [
    { value: 'viewer', label: 'Viewer' },
    { value: 'student', label: 'Student' },
    { value: 'admin', label: 'Mentor' }
  ];

  function exportFullBackup() {
    const data = {
      grants: cacao.grants,
      sponsors: cacao.sponsors,
      contacts: cacao.contacts,
      users: cacao.users,
      auditLogs: cacao.auditLogs,
      exportedAt: new Date().toISOString()
    };
    const jsonStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2));
    const link = document.createElement('a');
    link.setAttribute('href', jsonStr);
    link.setAttribute('download', `2064_Panther_Project_Backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    cacao.showToast('Backup downloaded');
  }
</script>

<PageHeader
  title="Admin"
  description="Approve access requests, set what each member can do, and audit every change"
>
  {#snippet actions()}
    <button type="button" class="btn btn-tonal" onclick={exportFullBackup}>
      <Download size={18} />
      <span>Backup JSON</span>
    </button>
  {/snippet}
</PageHeader>

<SegmentedToggle
  options={viewOptions}
  bind:value={view}
  class="mb-6"
  ariaLabel="Admin view"
/>

<div class="space-y-6">
  <!-- Only the failure state earns space here. A banner announcing that
       things are working is noise on every visit; a banner saying the backend
       is unreachable explains why nothing you do is saving. -->
  {#if cacao.connectionError}
    <Banner tone="error" title="Convex is unreachable">
      {cacao.connectionError}
    </Banner>
  {/if}

  {#if view === 'verification'}
    <Card tag="section" padding="md" class="space-y-4">
      <SectionHeader
        title="Verify account balances"
        subtitle="Check an account against its real statement, then record what it actually held and the day you checked it. Everything logged after that day is added on top."
      />

      <div class="space-y-3">
        {#each verifiableBalances as bal (bal.account)}
          {@const meta = ACCOUNT_META[bal.account]}
          {@const Icon = ACCOUNT_ICONS[bal.account]}
          {@const fresh = freshness(bal.asOfDate)}
          {@const draft = draftFor(bal)}
          {@const typed = Number(draft.openingBalance)}
          {@const valid =
            draft.openingBalance.trim() !== '' && Number.isFinite(typed) && draft.asOfDate !== ''}
          {@const pending =
            valid && (typed !== bal.openingBalance || draft.asOfDate !== bal.asOfDate)}
          {@const never = bal.asOfDate === EPOCH_DATE && !pending}
          {@const baseline = pending ? typed : bal.openingBalance}
          {@const today = pending ? previewBalance(bal, typed, draft.asOfDate) : bal.computed}
          {@const activity = today - baseline}
          {@const accent = pending ? 'color: var(--color-primary)' : ''}

          <Card variant="recessed" padding="md" class="space-y-4">
            <div class="flex items-center gap-3">
              <Icon size={18} style="color: var(--color-on-surface-variant)" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="type-title truncate">{meta.label}</p>
                <p class="type-body-sm truncate" style="color: var(--color-on-surface-variant)">
                  {meta.note}
                </p>
              </div>
              <StatusPill tone={fresh.tone} size="sm" class="shrink-0">
                {fresh.label}
              </StatusPill>
            </div>

            <!-- The arithmetic the app is actually doing, so the two fields below
                 read as an edit to a running total rather than as raw settings.
                 While an edit is pending every figure is the previewed one. -->
            <div class="grid gap-3 sm:grid-cols-3">
              <div class="min-w-0">
                <p class="type-label-sm" style="color: var(--color-on-surface-variant)">
                  Verified
                </p>
                <p class="type-title type-num mt-0.5" style={accent}>{money(baseline)}</p>
                <p class="type-body-sm mt-0.5" style="color: var(--color-on-surface-variant)">
                  {never ? 'Never — assumed $0' : formatDay(pending ? draft.asOfDate : bal.asOfDate)}
                </p>
              </div>
              <div class="min-w-0">
                <p class="type-label-sm" style="color: var(--color-on-surface-variant)">
                  Since then
                </p>
                <p class="type-title type-num mt-0.5" style={accent}>
                  {activity < 0 ? '−' : '+'}{money(Math.abs(activity))}
                </p>
                <p class="type-body-sm mt-0.5" style="color: var(--color-on-surface-variant)">
                  Deposits and spending
                </p>
              </div>
              <div class="min-w-0">
                <p class="type-label-sm" style="color: var(--color-on-surface-variant)">
                  Today
                </p>
                <p class="type-title type-num mt-0.5" style={accent}>{money(today)}</p>
                <p class="type-body-sm mt-0.5" style="color: var(--color-on-surface-variant)">
                  {pending ? 'After you save' : 'What the app shows'}
                </p>
              </div>
            </div>

            <div class="grid gap-3 pt-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <M3Input
                id="verified-balance-{bal.account}"
                label="Balance on the statement ($)"
                type="number"
                placeholder="0.00"
                value={draft.openingBalance}
                oninput={(e) => editDraft(bal, { openingBalance: e.currentTarget.value })}
              />
              <M3Input
                id="verified-on-{bal.account}"
                label="Date you checked"
                type="date"
                value={draft.asOfDate}
                oninput={(e) => editDraft(bal, { asOfDate: e.currentTarget.value })}
              />
              <div class="flex items-center gap-2">
                {#if pending}
                  <button
                    type="button"
                    class="btn btn-text btn-sm"
                    onclick={() => delete drafts[bal.account]}
                  >
                    Cancel
                  </button>
                {/if}
                <button
                  type="button"
                  class="btn btn-filled btn-sm flex-1 sm:flex-none"
                  disabled={!pending}
                  onclick={() => saveBalance(bal, typed, draft.asOfDate)}
                >
                  Save
                </button>
              </div>
            </div>
          </Card>
        {/each}
      </div>

      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Hack Club Bank is not listed. Its balance comes straight from the bank, so there is nothing to
        verify by hand.
      </p>
    </Card>
  {/if}

  {#if view === 'users'}
    <section class="space-y-3">
      <SectionHeader
        title="Access requests"
        subtitle="Someone who signed in and asked to be able to edit. Approving makes them a student; declining only clears the request, so they can ask again."
      >
        {#snippet action()}
          {#if cacao.editRequests.length > 0}
            <StatusPill tone="warning" size="sm" class="type-num">
              {cacao.editRequests.length} waiting
            </StatusPill>
          {/if}
        {/snippet}
      </SectionHeader>

      {#if cacao.editRequests.length === 0}
        <Card padding="md">
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            Nobody is waiting for approval.
          </p>
        </Card>
      {:else}
        <SegmentedList ariaLabel="Access requests">
          {#each cacao.editRequests as request (request._id)}
            <div animate:flip={listRow.flip} role="listitem">
              <SegmentedRow title={request.displayName} subtitle="Wants edit access">
                {#snippet leading()}
                  <Avatar name={request.displayName} tone="warning" />
                {/snippet}
                {#snippet trailing()}
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="btn btn-text btn-sm"
                      onclick={() => cacao.declineRequest(request._id)}
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      class="btn btn-filled btn-sm"
                      onclick={() => cacao.approveRequest(request._id)}
                    >
                      Approve
                    </button>
                  </div>
                {/snippet}
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {/if}
    </section>

    <section class="space-y-3">
      <SectionHeader
        title="Team roster"
        subtitle="Change what someone can do. Dropping a member to viewer is how both graduating and revoking access are recorded."
      />

      <FilterBar options={rosterFilterOptions} bind:value={rosterFilter} />

      {#if filteredUsers.length === 0}
        <EmptyState
          icon={Users}
          title="No members match this filter"
          description="Try switching back to All members."
        />
      {:else}
        <SegmentedList ariaLabel="Team roster">
          {#each filteredUsers as user (user._id)}
            <div animate:flip={listRow.flip} role="listitem">
              <SegmentedRow>
                {#snippet leading()}
                  <Avatar
                    name={user.displayName}
                    tone={user.role === 'admin' ? 'primary' : 'neutral'}
                  />
                {/snippet}

                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="type-title truncate">{user.displayName}</span>
                    {#if user.role === 'admin'}
                      <StatusPill tone="primary" size="sm">Mentor</StatusPill>
                    {/if}
                    {#if user.requested}
                      <StatusPill tone="warning" size="sm">Asked for edit access</StatusPill>
                    {/if}
                  </div>
                </div>

                {#snippet trailing()}
                  {#if user._id === cacao.currentUser._id}
                    <StatusPill size="sm" title="You can't change your own role">
                      You
                    </StatusPill>
                  {:else}
                    <select
                      class="select-input select-inline shrink-0"
                      style="background-color: var(--color-surface-container-high)"
                      aria-label={`Role for ${user.displayName}`}
                      value={user.role}
                      onchange={(e) =>
                        cacao.setUserRole(
                          user._id,
                          e.currentTarget.value as 'admin' | 'student' | 'viewer'
                        )}
                    >
                      {#each roleOptions as opt (opt.value)}
                        <option value={opt.value}>{opt.label}</option>
                      {/each}
                    </select>
                  {/if}
                {/snippet}
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {/if}
    </section>
  {/if}

  {#if view === 'log'}
    <section class="space-y-3">
      <SectionHeader
        title="Audit trail"
        subtitle={`${filteredAuditLogs.length} timestamped ${filteredAuditLogs.length === 1 ? 'event' : 'events'}`}
      >
        {#snippet action()}
          <select
            bind:value={auditFilter}
            aria-label="Filter audit log"
            class="select-input select-inline"
          >
            <option value="all">All entities</option>
            <option value="grant">Grants</option>
            <option value="sponsor">Sponsors</option>
            <option value="contact">Contacts</option>
            <option value="user">Users</option>
          </select>
        {/snippet}
      </SectionHeader>

      {#if filteredAuditLogs.length === 0}
        <EmptyState
          icon={History}
          title="No audit events for this filter"
          description="Try switching back to All entities."
        />
      {:else}
        <SegmentedList ariaLabel="Audit trail">
          {#each filteredAuditLogs as log (log._id)}
            <div animate:flip={listRow.flip} role="listitem">
              <SegmentedRow title={log.actorName} subtitle={auditSummary(log)}>
                {#snippet leading()}
                  <Avatar name={log.actorName} size="sm" tone="neutral" />
                {/snippet}
                {#snippet trailing()}
                  <span
                    class="type-label-sm type-num shrink-0"
                    style="color: var(--color-on-surface-variant)"
                  >
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                {/snippet}
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {/if}
    </section>
  {/if}
</div>
