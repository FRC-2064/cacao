<script lang="ts">
  import { phone } from '@frc2064/ui/viewport';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { UserRole } from '$lib/types';
  import { ACCOUNT_META, type Account } from '$lib/finance/categories';
  import { formatUSD, roundCents } from '$lib/finance/currency';
  import { computeBalances, EPOCH_DATE, type AccountBalance } from '$lib/finance/balances';
  import {
    ActionMenu,
    PageHeader,
    SectionHeader,
    SegmentedToggle,
    SegmentedList,
    SegmentedRow,
    FilterBar,
    Card,
    Banner,
    Avatar,
    StatusText,
    EmptyState,
    M3Input,
    M3Select,
    M3Modal,
    type FilterOption,
    type StatusTone
  } from '@frc2064/ui';
  import { localDay, formatDay, todayISO } from '$lib/finance/dates';
  import {
    ArrowLeftRight,
    Banknote,
    History,
    Download,
    Landmark,
    School,
    Trophy,
    ShieldCheck,
    Trash2,
    Users
  } from 'lucide-svelte';
  import { flip } from 'svelte/animate';
  import { listRow } from '@frc2064/ui/motion';

  let view = $state<'verification' | 'users' | 'log'>('verification');

  // Per-account in-progress edits for the balance verification form below.
  // Keyed so editing one account's fields never touches another's, and absent
  // until the admin actually types -- `draftFor` then seeds the fields from the
  // current server values, so an untouched row never counts as edited.
  type BalanceDraft = { openingBalance: string; asOfDate: string; expiresOn: string };
  let verifying = $state<Account | null>(null);
  let transferOpen = $state(false);
  let drafts = $state<Record<string, BalanceDraft>>({});

  // Account transfer form state (e.g. FIRST -> Region 15 end-of-season sweep, Cashbox -> Region 15).
  let transferFrom = $state<Account>('first_dashboard');
  let transferTo = $state<Account>('school_account');
  let transferAmount = $state<string>('');
  let transferDate = $state<string>(todayISO());
  let transferNotes = $state<string>('');
  let transferError = $state<string>('');
  let recordingTransfer = $state(false);

  const accountSelectOptions = Object.entries(ACCOUNT_META).map(([value, meta]) => ({
    value,
    label: meta.label
  }));

  async function submitTransfer() {
    if (recordingTransfer) return;
    const parsed = Number(transferAmount);
    if (transferFrom === transferTo) {
      transferError = 'Choose two different accounts for a transfer.';
      return;
    }
    if (!Number.isFinite(parsed) || parsed <= 0) {
      transferError = 'Enter a transfer amount greater than zero.';
      return;
    }
    if (!transferDate) {
      transferError = 'Select the transfer date.';
      return;
    }
    transferError = '';
    recordingTransfer = true;
    try {
      const ok = await cacao.addAccountTransfer({
        fromAccount: transferFrom,
        toAccount: transferTo,
        amount: roundCents(parsed),
        date: transferDate,
        notes: transferNotes.trim() || undefined
      });
      if (ok) {
        transferAmount = '';
        transferNotes = '';
        transferOpen = false;
      }
    } finally {
      recordingTransfer = false;
    }
  }

  let rosterFilter = $state<string>('all');
  let deleteUserId = $state<string | null>(null);
  let deleting = $state(false);
  const deleteTarget = $derived(cacao.users.find((user) => user._id === deleteUserId));

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    deleting = true;
    try {
      if (await cacao.deleteUser(deleteTarget._id)) deleteUserId = null;
    } finally {
      deleting = false;
    }
  }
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

  const ACCOUNT_ICONS: Record<Account, typeof Landmark> = {
    hcb_bank: Landmark,
    school_account: School,
    first_dashboard: Trophy,
    cash_box: Banknote
  };

  const money = formatUSD;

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

  function expiryWarning(bal: AccountBalance) {
    if (!bal.expiresOn || bal.balance <= 0) return;
    const days = Math.round((localDay(bal.expiresOn).getTime() - localDay(todayISO()).getTime()) / 86_400_000);
    if (days < 0) return { label: `Expired ${formatDay(bal.expiresOn)}`, tone: 'error' as const };
    if (days <= 60) return { label: `Expires ${formatDay(bal.expiresOn)}`, tone: 'warning' as const };
  }

  function draftFor(bal: AccountBalance): BalanceDraft {
    const existing = drafts[bal.account];
    if (existing) return existing;
    const never = bal.asOfDate === EPOCH_DATE;
    return {
      openingBalance: never ? '' : bal.openingBalance.toFixed(2),
      asOfDate: never ? todayISO() : bal.asOfDate,
      expiresOn: bal.expiresOn ?? ''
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
      expenses: cacao.expenses,
      transfers: cacao.accountTransfers
    });
    return rows.find((r) => r.account === bal.account)?.computed ?? openingBalance;
  }

  function saveBalance(
    bal: AccountBalance,
    openingBalance: number,
    asOfDate: string,
    expiresOn: string
  ) {
    cacao.setAccountBalance(bal.account, roundCents(openingBalance), asOfDate, {
      expiresOn: expiresOn.trim() || null
    });
    delete drafts[bal.account];
    verifying = null;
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

<PageHeader title="Admin" compactMobile>
  {#snippet actions()}
    <ActionMenu
      label="More admin actions"
      items={[{ label: 'Backup JSON', icon: Download, onclick: exportFullBackup }]}
    />
  {/snippet}
</PageHeader>

<SegmentedToggle
  options={viewOptions}
  bind:value={view}
  responsive
  class="mb-3 md:mb-6"
  ariaLabel="Admin view"
/>

<div class="space-y-4 md:space-y-6">
  <!-- Only the failure state earns space here. A banner announcing that
       things are working is noise on every visit; a banner saying the backend
       is unreachable explains why nothing you do is saving. -->
  {#if cacao.connectionError}
    <Banner tone="error" title="Convex is unreachable">
      {cacao.connectionError}
    </Banner>
  {/if}

  {#if view === 'verification'}
    <section class="space-y-3 type-num">
      <SectionHeader title="Account balances" />
      <SegmentedList ariaLabel="Verify account balances">
        {#each verifiableBalances as bal (bal.account)}
          {@const meta = ACCOUNT_META[bal.account]}
          {@const Icon = ACCOUNT_ICONS[bal.account]}
          {@const fresh = freshness(bal.asOfDate)}
          {@const expiry = expiryWarning(bal)}
          <SegmentedRow
            expandable
            showChevron
            bind:expanded={
              () => verifying === bal.account,
              (expanded) => verifying = expanded ? bal.account : null
            }
          >
            <div class="grid grid-cols-[minmax(0,1fr)_max-content] items-center gap-2 md:grid-cols-[minmax(0,1fr)_140px_272px] md:gap-x-4">
              <div class="flex min-w-0 items-center gap-2">
                <Icon size={18} class="shrink-0" aria-hidden="true" />
                <span class="type-title">{meta.label}</span>
              </div>
              <span class="type-title text-right">{money(bal.balance)}</span>
              <div class="flex flex-wrap gap-x-3 gap-y-1 max-md:col-span-2 md:justify-end">
                <StatusText mode="inline" tone={fresh.tone} label={fresh.label} />
                {#if expiry}
                  <StatusText mode="inline" tone={expiry.tone} label={expiry.label} />
                {/if}
                {#if drafts[bal.account] && verifying !== bal.account}
                  <StatusText mode="inline" tone="info" label="Unsaved" />
                {/if}
              </div>
            </div>
            {#snippet trailing()}
              <span class="type-label hidden md:inline-block md:w-10 text-right" style="color: var(--color-primary)">
                {verifying === bal.account ? 'Close' : 'Verify'}
              </span>
            {/snippet}
            {#snippet detail()}
              {@const draft = draftFor(bal)}
              {@const typed = Number(draft.openingBalance)}
              {@const valid =
                draft.openingBalance.trim() !== '' && Number.isFinite(typed) && draft.asOfDate !== ''}
              {@const pending =
                valid &&
                (typed !== bal.openingBalance ||
                  draft.asOfDate !== bal.asOfDate ||
                  draft.expiresOn.trim() !== (bal.expiresOn ?? ''))}
              {@const never = bal.asOfDate === EPOCH_DATE && !pending}
              {@const baseline = pending ? typed : bal.openingBalance}
              {@const today = pending ? previewBalance(bal, typed, draft.asOfDate) : bal.computed}
              {@const activity = today - baseline}
              {@const accent = pending ? 'color: var(--color-primary)' : ''}
              <div class="space-y-4">
                <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                  Enter the balance and date you verified for this account.
                  Cacao adds deposits and spending after that date.
                </p>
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

                <div class="grid gap-3 pt-2 sm:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] lg:items-end">
                  <M3Input
                    id="verified-balance-{bal.account}"
                    label="Balance on the statement ($)"
                    type="number"
                    step="0.01"
                    inputClass="type-num"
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
                  <M3Input
                    id="expires-on-{bal.account}"
                    label="Funds expire on (optional)"
                    type="date"
                    value={draft.expiresOn}
                    oninput={(e) => editDraft(bal, { expiresOn: e.currentTarget.value })}
                  />
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="btn btn-text btn-sm"
                      onclick={() => {
                        delete drafts[bal.account];
                        verifying = null;
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      class="btn btn-filled btn-sm flex-1 sm:flex-none"
                      disabled={!pending}
                      onclick={() => saveBalance(bal, typed, draft.asOfDate, draft.expiresOn)}
                    >
                      Save
                    </button>
                  </div>
                </div>
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Hack Club Bank syncs automatically.
      </p>
    </section>

    <section class="space-y-3">
      <SectionHeader
        title="Account transfers"
        actionLabel={transferOpen ? 'Close' : 'New transfer'}
        actionVariant="tonal"
        onaction={() => transferOpen = !transferOpen}
      />
      {#if transferOpen}
        <Card padding="md" class="space-y-3">
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            Transfers move money between team accounts without counting it as income or spending.
          </p>
          <form
            class="space-y-3"
            onsubmit={(e) => {
              e.preventDefault();
              void submitTransfer();
            }}
          >
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <M3Select disabled={recordingTransfer}
                label="From account"
                bind:value={transferFrom as any}
                options={accountSelectOptions}
              />
              <M3Select disabled={recordingTransfer}
                label="To account"
                bind:value={transferTo as any}
                options={accountSelectOptions}
              />
              <M3Input disabled={recordingTransfer}
                id="transfer-amount"
                label="Amount ($)"
                type="number"
                min="0.01"
                step="0.01"
                inputClass="type-num"
                placeholder="0.00"
                bind:value={transferAmount}
              />
              <M3Input disabled={recordingTransfer}
                id="transfer-date"
                label="Transfer date"
                type="date"
                bind:value={transferDate}
              />
            </div>

            <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <M3Input disabled={recordingTransfer}
                id="transfer-notes"
                label="Notes (optional)"
                placeholder="e.g. End-of-season FIRST sweep to school account"
                bind:value={transferNotes}
              />
              <button disabled={recordingTransfer} type="submit" class="btn btn-filled btn-sm">
                <ArrowLeftRight size={16} />
                <span>{recordingTransfer ? 'Recording…' : 'Record transfer'}</span>
              </button>
            </div>

            {#if transferError}
              <p class="field-error" role="alert">{transferError}</p>
            {/if}
          </form>
        </Card>
      {/if}

      {#if cacao.accountTransfers.length > 0}
        <SegmentedList ariaLabel="Recorded account transfers">
          {#each cacao.accountTransfers as xfer (xfer._id)}
            <div animate:flip={listRow.flip} role="listitem">
              <SegmentedRow
                title={`${ACCOUNT_META[xfer.fromAccount].label} → ${ACCOUNT_META[xfer.toAccount].label}`}
                subtitle={[formatDay(xfer.date), xfer.notes].filter(Boolean).join(' · ')}
              >
                {#snippet leading()}
                  <ArrowLeftRight size={18} style="color: var(--color-on-surface-variant)" aria-hidden="true" />
                {/snippet}
                {#snippet trailing()}
                  <div class="flex items-center gap-2">
                    <span class="type-title type-num">{money(xfer.amount)}</span>
                    <button
                      type="button"
                      class="icon-btn icon-btn-sm"
                      title="Delete transfer"
                      aria-label="Delete transfer"
                      onclick={() => {
                        if (confirm('Delete this account transfer?')) {
                          cacao.deleteAccountTransfer(xfer._id);
                        }
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" style="color: var(--color-error)" />
                    </button>
                  </div>
                {/snippet}
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {:else if !transferOpen}
        <p class="type-body-sm" style="color: var(--color-on-surface-variant)">No transfers recorded.</p>
      {/if}
    </section>
  {/if}

  {#if view === 'users'}
    <section class="space-y-3">
      <SectionHeader
        title="Access requests"
        subtitle={phone.current ? 'Approval grants student access.' : 'Approving makes the member a student. Declining clears the request and they can ask again.'}
      >
        {#snippet action()}
          {#if cacao.editRequests.length > 0}
            <StatusText tone="warning" label={`${cacao.editRequests.length} waiting`} class="type-num" />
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
              <SegmentedRow>
                {#snippet leading()}
                  <Avatar name={request.displayName} tone="warning" />
                {/snippet}
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="min-w-0">
                    <p class="type-title break-words">{request.displayName}</p>
                    <p class="type-body-sm">Wants edit access</p>
                  </div>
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
                </div>
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {/if}
    </section>

    <section class="space-y-3">
      <SectionHeader
        title="Team roster"
        subtitle={phone.current ? undefined : "Change a member’s role or delete them from the roster."}
      />

      <FilterBar
        options={rosterFilterOptions}
        bind:value={rosterFilter}
        mobileOptions="select"
        optionsLabel="Filter members"
      />

      {#if filteredUsers.length === 0}
        <EmptyState
          icon={Users}
          title="No members match this filter"
          description="Try switching back to All members."
        />
      {:else}
        <SegmentedList ariaLabel="Team roster">
          {#each filteredUsers as user (user._id)}
            {@const editable = user._id !== cacao.currentUser._id}
            <div animate:flip={listRow.flip} role="listitem">
              {#snippet controls()}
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
                {#if cacao.currentUser.role === 'admin'}
                  <button
                    type="button"
                    class="icon-btn icon-btn-sm"
                    title={`Delete ${user.displayName} from the roster`}
                    aria-label={`Delete ${user.displayName} from the roster`}
                    onclick={() => (deleteUserId = user._id)}
                  >
                    <Trash2 size={16} aria-hidden="true" style="color: var(--color-error)" />
                  </button>
                {/if}
              {/snippet}
              <SegmentedRow expandable={phone.current && editable} showChevron={phone.current && editable}>
                {#snippet leading()}
                  <Avatar
                    name={user.displayName}
                    tone={user.role === 'admin' ? 'primary' : 'neutral'}
                  />
                {/snippet}

                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span class="type-title break-words">{user.displayName}</span>
                    {#if user.requested}
                      <StatusText tone="warning" label="Asked for edit access" />
                    {/if}
                  </div>
                  {#if phone.current || !editable}
                    <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                      {user.role === 'admin' ? 'Mentor' : user.role === 'student' ? 'Student' : 'Viewer'}
                    </p>
                  {/if}
                </div>

                {#snippet trailing()}
                  {#if !editable}
                    <span
                      class="type-body-sm"
                      style="color: var(--color-on-surface-variant)"
                      title="You can't change your own role"
                    >
                      You
                    </span>
                  {:else if !phone.current}
                    {@render controls()}
                  {/if}
                {/snippet}
                {#snippet detail()}
                  {#if phone.current && editable}
                    <div class="flex flex-wrap items-center justify-between gap-2">{@render controls()}</div>
                  {/if}
                {/snippet}
              </SegmentedRow>
            </div>
          {/each}
        </SegmentedList>
      {/if}
    </section>
    <M3Modal
      open={!!deleteTarget && cacao.currentUser.role === 'admin'}
      title={`Delete ${deleteTarget?.displayName ?? 'member'} from the roster?`}
      description="Their grant assignments will be cleared. Past financial records will stay, but their name will no longer appear on them. If they sign in again, they’ll start as a viewer."
      maxWidth="sm"
      onclose={() => { if (!deleting) deleteUserId = null; }}
    >
      <div class="flex justify-end gap-2">
        <button type="button" class="btn btn-text" disabled={deleting} onclick={() => (deleteUserId = null)}>
          Cancel
        </button>
        <button type="button" class="btn btn-danger" disabled={deleting} onclick={confirmDelete}>
          {deleting ? 'Deleting…' : 'Delete member'}
        </button>
      </div>
    </M3Modal>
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
            <option value="team_info">Team info</option>
            <option value="wishlist">Wishlist</option>
            <option value="system">Finances &amp; system</option>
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
              <SegmentedRow>
                <p class="type-title break-words">{log.actorName}</p>
                <p class="type-body-sm type-num break-words" style="color: var(--color-on-surface-variant)">{auditSummary(log)}</p>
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
