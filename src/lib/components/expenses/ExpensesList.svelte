<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { toneToStatusTone, type Expense, type PaymentMethod, type Tone } from '$lib/types';
  import { buildLedger, nonSpendExpenseEntry, type LedgerEntry } from '$lib/finance/ledger';
  import {
    EXPENSE_FORM_CATEGORIES,
    EXPENSE_CATEGORY_META,
    expenseCategoryTracksDelivery,
    isHcbFeeTransaction
  } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import CategorizeTransactionModal from '$lib/components/finance/CategorizeTransactionModal.svelte';
  import DateRangeFilter from '$lib/components/finance/DateRangeFilter.svelte';
  import {
    dateRangeFor,
    formatDay,
    todayISO,
    withinDateRange,
    type DateRangePreset
  } from '$lib/finance/dates';
  import ExpenseModal from './ExpenseModal.svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import RequestModal from '../purchasing/RequestModal.svelte';
  import AddExpenseModal from './AddExpenseModal.svelte';
  import MarkPurchasedModal from './MarkPurchasedModal.svelte';
  import {
    PageHeader,
    FilterBar,
    FilterPopover,
    DataGrid,
    StatusPill,
    EmptyState,
    Switch,
    type DataGridColumn,
    type FilterOption
  } from '@frc2064/ui';
  import {
    Plus,
    Download,
    ExternalLink,
    Receipt,
    ShoppingCart,
    Truck,
    PackageCheck,
    CreditCard,
    User,
    School,
    Ticket,
    Banknote,
    HandCoins,
    Landmark,
    RefreshCw,
    Tag,
    CircleAlert
  } from 'lucide-svelte';

  let selectedExpenseForEdit = $state<Expense | null>(null);
  let selectedExpenseForPurchase = $state<Expense | null>(null);
  const focusedExpense = $derived(page.url.searchParams.get('expense'));
  let requesting = $state(false);
  let isAddExpenseModalOpen = $state(false);
  let entryToCategorize = $state<LedgerEntry | null>(null);

  let statusFilter = $state<string>('all');
  let searchQuery = $state('');
  let categoryFilter = $state<string>('all');
  let sourceFilter = $state<'all' | 'logged' | 'hcb'>('all');
  let showHcbFees = $state(false);
  let datePreset = $state<DateRangePreset>('all');
  let customStart = $state('');
  let customEnd = $state('');

  let sortBy = $state<string | undefined>('date');
  let sortDir = $state<'asc' | 'desc'>('desc');

  const dateRange = $derived(dateRangeFor(datePreset, { start: customStart, end: customEnd }, todayISO()));

  /**
   * How many of the collapsed filters are narrowing the list. Shown on the
   * trigger so a hidden filter can never silently remove rows.
   */
  const secondaryFilterCount = $derived(
    (categoryFilter !== 'all' ? 1 : 0) + (sourceFilter !== 'all' ? 1 : 0) + (datePreset !== 'all' ? 1 : 0)
  );

  function clearSecondaryFilters() {
    categoryFilter = 'all';
    sourceFilter = 'all';
    datePreset = 'all';
    customStart = '';
    customEnd = '';
  }

  const isViewer = $derived(cacao.currentUser.role === 'viewer');

  // The Expenses tab has never filtered by season -- every logged record and
  // bank charge stays visible here regardless of the dashboard's selected
  // season. Season scoping is a Finances-dashboard concept, not a list-tab one.
  const ledger = $derived(
    buildLedger({
      expenses: cacao.expenses,
      deposits: [],
      hcbTransactions: cacao.hcbTransactions,
      season: 'all',
      hcbCategoryOverrides: cacao.hcbCategoryOverrides
    })
  );

  // buildLedger excludes rejected/pending requests from spend entirely (they
  // never left an account, so they must not count toward a total or absorb a
  // bank match) -- but this tab is a record of every request ever filed, so
  // they are added back here as plain read-only rows that were never in the
  // running to match anything.
  const nonSpendEntries = $derived(
    cacao.expenses
      .filter((e) => e.status === 'rejected' || e.status === 'pending_approval')
      .map(nonSpendExpenseEntry)
  );

  const outEntries = $derived(
    [...ledger.entries.filter((e) => e.direction === 'out'), ...nonSpendEntries].sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : 0
    )
  );

  // Hack Club Bank's weekly fiscal sponsorship fees stay in `buildLedger` so
  // balances and category totals remain exact, but they are hidden from the
  // Expenses list by default so routine fee lines don't drown out purchases.
  const hcbFeeCount = $derived(
    outEntries.filter((e) => isHcbFeeTransaction(e.hcbTransaction)).length
  );

  const visibleBaseEntries = $derived(
    showHcbFees
      ? outEntries
      : outEntries.filter((e) => !isHcbFeeTransaction(e.hcbTransaction))
  );

  const expensesById = $derived(new Map(cacao.expenses.map((e) => [e._id, e])));

  function findExpense(row: LedgerEntry): Expense | undefined {
    if (row.source !== 'logged' || !row.expense?._id) return undefined;
    return expensesById.get(row.expense._id);
  }

  function displayAmountFor(row: LedgerEntry): number {
    const exp = findExpense(row);
    return exp ? (exp.finalPaidAmount ?? exp.amount) : row.amount;
  }

  const rows = $derived.by(() => {
    let list = focusedExpense ? visibleBaseEntries.filter(e => e.expense?._id === focusedExpense) : visibleBaseEntries;
    if (sourceFilter !== 'all') list = list.filter((e) => e.source === sourceFilter);
    if (statusFilter !== 'all') {
      // Bank-sourced rows have no status at all, so a status filter can only
      // ever match a logged row -- this naturally drops bank rows instead of
      // crashing on a missing `.status`.
      list = list.filter((e) => e.source === 'logged' && e.expense?.status === statusFilter);
    }
    if (categoryFilter !== 'all') list = list.filter((e) => e.category === categoryFilter);
    if (dateRange) list = list.filter((e) => withinDateRange(e.date, dateRange));
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((e) => {
        const exp = findExpense(e);
        return [e.title, exp?.vendor, exp?.orderNumber, exp?.requesterName, exp?.purchaserName]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
    }
    return list;
  });

  const sortedRows = $derived.by(() => {
    const list = [...rows];
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortBy === 'title') return dir * a.title.localeCompare(b.title);
      if (sortBy === 'amount') return dir * (displayAmountFor(a) - displayAmountFor(b));
      return dir * a.date.localeCompare(b.date);
    });
    return list;
  });

  // The date shown, filtered, and exported is the ledger's, not the raw
  // record's: it already resolves a set date against the purchase/created
  // fallback, so the column, the filter, and the CSV can never disagree about
  // which day a row is on. Built from every row rather than the filtered set,
  // so an export can never hit a missing date because the filters were narrower.
  const rowDates = $derived(new Map(outEntries.map((r) => [r.id, r.date])));

  // Export stays scoped to logged records: the CSV's columns (vendor, PO
  // number, requester, etc.) describe data this app owns, not a bank feed.
  const exportRows = $derived.by(() => {
    if (sourceFilter === 'hcb') return [];
    let list = [...cacao.expenses];
    if (statusFilter !== 'all') list = list.filter((e) => e.status === statusFilter);
    if (categoryFilter !== 'all') list = list.filter((e) => e.category === categoryFilter);
    if (dateRange) {
      const kept = new Set(rows.map((r) => r.expense?._id).filter(Boolean));
      list = list.filter((e) => kept.has(e._id));
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  });

  /**
   * Bank rows the memo rules could not classify. `EXPENSE_FORM_CATEGORIES` is
   * the list a human can pick from when logging an expense, so it has no
   * `uncategorized` entry -- which left these rows with no chip anywhere and
   * no way to filter to them.
   */
  const uncategorizedCount = $derived(
    visibleBaseEntries.filter((e) => e.category === 'uncategorized').length
  );

  const expenseCategories = EXPENSE_FORM_CATEGORIES.map((id) => ({
    id,
    label: EXPENSE_CATEGORY_META[id].label
  }));

  const statusFilterOptions: FilterOption[] = $derived(
    [
      { value: 'all', label: 'All', count: visibleBaseEntries.length },
      {
        value: 'pending_approval',
        label: 'Pending',
        count: cacao.expenses.filter((e) => e.status === 'pending_approval').length
      },
      {
        value: 'approved',
        label: 'Approved',
        count: cacao.expenses.filter((e) => e.status === 'approved').length
      },
      {
        value: 'purchased',
        label: 'Purchased',
        count: cacao.expenses.filter((e) => e.status === 'purchased').length
      },
      {
        value: 'reimbursed',
        label: 'Reimbursed',
        count: cacao.expenses.filter((e) => e.status === 'reimbursed').length
      },
      {
        value: 'donated',
        label: 'Donated',
        count: cacao.expenses.filter((e) => e.status === 'donated').length
      }
    ].filter((opt) => opt.value === 'all' || opt.value === statusFilter || (opt.count ?? 0) > 0)
  );

  const columns: DataGridColumn[] = [
    { key: 'date', label: 'Date', sortable: true },
    { key: 'title', label: 'Item & supplier', sortable: true },
    { key: 'amount', label: 'Paid / estimate', align: 'right', sortable: true },
    { key: 'category', label: 'Category', hideBelowMd: true },
    { key: 'status', label: 'Status' },
    { key: 'actions', label: 'Actions', align: 'right' }
  ];

  // Narrowed to exactly what this reads. A ledger entry's `expense` is a
  // `LedgerExpense` -- a structural subset of `Expense` -- so a call site
  // holding one of those needs no cast to call this.
  function statusMeta(exp: Pick<Expense, 'status' | 'paymentMethod' | 'purchaseOrderId'>): { label: string; tone: Tone } {
    switch (exp.status) {
      case 'pending_approval':
        if (exp.purchaseOrderId) return { label: 'Reimbursement due', tone: 'warning' };
        return { label: 'Pending review', tone: 'warning' };
      case 'approved':
        return exp.paymentMethod === 'personal_reimbursement'
          ? { label: 'Approved (to repay)', tone: 'primary' }
          : { label: 'Approved to buy', tone: 'primary' };
      case 'purchased':
        return { label: 'Purchased', tone: 'info' };
      case 'reimbursed':
        return { label: 'Reimbursed', tone: 'success' };
      case 'donated':
        return { label: 'Donated', tone: 'success' };
      case 'rejected':
        return { label: 'Rejected', tone: 'error' };
    }
  }

  function paymentMeta(method?: PaymentMethod) {
    switch (method) {
      case 'hcb_card':
        return { label: 'HCB card', icon: CreditCard };
      case 'personal_reimbursement':
        return { label: 'Out of pocket', icon: User };
      case 'school_po':
        return { label: 'School PO', icon: School };
      case 'grant_voucher':
        return { label: 'Voucher', icon: Ticket };
      case 'cash':
        return { label: 'Cash', icon: Banknote };
      default:
        return null;
    }
  }

  function getTrackingUrl(carrier?: string, trackingNumber?: string): string | null {
    if (!trackingNumber) return null;
    const n = trackingNumber.trim();
    if (carrier === 'UPS') return `https://www.ups.com/track?tracknum=${n}`;
    if (carrier === 'FedEx') return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    if (carrier === 'USPS') return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`;
    if (carrier === 'DHL') return `https://www.dhl.com/en/express/tracking.html?AWB=${n}`;
    if (carrier === 'Amazon')
      return `https://www.amazon.com/progress-tracker/package/ref=ppx_yo_dt_b_track_package?itemId=${n}`;
    return null;
  }

  /**
   * The title of the grant an expense was funded by.
   *
   * Resolved here rather than read off the row: `expenses.linkedGrantTitle`
   * was a denormalised copy and is gone, because a stored title goes stale the
   * moment the grant is renamed. An id that names no grant we hold reads as
   * blank -- the grant may simply be one this caller cannot see.
   */
  function grantTitleFor(linkedGrantId?: string): string {
    if (!linkedGrantId) return '';
    return (cacao.grants.find((g) => g._id === linkedGrantId)?.title ?? '').replace(/"/g, '""');
  }

  function downloadCSV(headers: string[], csvRows: (string | number)[][], filename: string) {
    const csv =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...csvRows.map((r) => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csv));
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function exportExpensesCSV() {
    downloadCSV(
      [
        'Date',
        'Description',
        'Vendor',
        'Requested Amount ($)',
        'Final Amount Paid ($)',
        'Payment Method',
        'Purchaser / Cardholder',
        'Order Number',
        'Carrier',
        'Tracking Number',
        'Delivery Status',
        'Category',
        'Requester',
        'Status',
        'Season',
        'Linked Grant',
        'Receipt Link'
      ],
      exportRows.map((e) => [
        rowDates.get(e._id) ?? '',
        `"${e.title.replace(/"/g, '""')}"`,
        `"${e.vendor.replace(/"/g, '""')}"`,
        e.amount,
        e.finalPaidAmount ?? e.amount,
        e.paymentMethod || '',
        `"${e.purchaserName || ''}"`,
        `"${e.orderNumber || ''}"`,
        e.carrier || '',
        `"${e.trackingNumber || ''}"`,
        expenseCategoryTracksDelivery(e.category) ? (e.deliveryStatus || '') : '',
        e.category,
        `"${e.requesterName ?? ''}"`,
        e.status,
        e.season,
        `"${grantTitleFor(e.linkedGrantId)}"`,
        `"${e.receiptUrl || ''}"`
      ]),
      `2064_Expenses_${cacao.selectedSeason}.csv`
    );
    cacao.showToast('Expenses exported to CSV');
  }
</script>

<PageHeader
  title="Expenses"
  stat={`${sortedRows.length} ${sortedRows.length === 1 ? 'entry' : 'entries'}`}
>
  {#snippet actions()}
    {#if cacao.currentUser.role === 'admin'}
      <a href="/money/receipts" class="btn btn-secondary">
        <Receipt size={17} />
        <span>Receipts</span>
      </a>
    {/if}
    <button
      type="button"
      class="btn btn-tonal"
      disabled={isViewer}
      onclick={() => (isAddExpenseModalOpen = true)}
    >
      <HandCoins size={17} />
      <span>Reimbursement</span>
    </button>
    <button
      type="button"
      class="btn btn-filled"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={() => (requesting = true)}
    >
      <Plus size={18} />
      <span>New request</span>
    </button>
  {/snippet}
</PageHeader>
{#if focusedExpense}<a href="/money" class="btn btn-tonal mb-3">All expenses</a>{/if}
{#if requesting && !isViewer}
  <RequestModal onclose={() => requesting = false} onsaved={() => { requesting = false; void goto('/money?view=purchasing'); }} />
{/if}

<div class="space-y-5">
  <!-- Status and search stay directly accessible; secondary filters and bank/CSV
       utilities live neatly inside FilterPopover to keep the top bar calm. -->
  <FilterBar
    options={statusFilterOptions}
    bind:value={statusFilter}
    showSearch
    bind:search={searchQuery}
    searchPlaceholder="Find expense or vendor"
  >
    {#snippet trailing()}
      {#if uncategorizedCount > 0}
        {@const activeUncat = categoryFilter === 'uncategorized'}
        <button
          type="button"
          aria-pressed={activeUncat}
          onclick={() => (categoryFilter = activeUncat ? 'all' : 'uncategorized')}
          class="filter-chip"
          style={activeUncat
            ? 'background: var(--color-warning-container); color: var(--color-on-warning-container);'
            : undefined}
          title="Bank charges with no category yet"
        >
          <CircleAlert size={15} aria-hidden="true" />
          <span>Needs category</span>
          <span
            class="type-num inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] leading-[18px] font-semibold"
            style={activeUncat
              ? 'background: color-mix(in srgb, var(--color-on-warning-container) 14%, transparent); color: inherit;'
              : 'background: var(--color-warning-container); color: var(--color-on-warning-container);'}
          >
            {uncategorizedCount}
          </span>
        </button>
      {/if}

      <FilterPopover activeCount={secondaryFilterCount} onclear={clearSecondaryFilters}>
        <div>
          <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Category</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={categoryFilter === 'all'}
              onclick={() => (categoryFilter = 'all')}
              class="filter-chip"
            >
              All
            </button>
            {#each expenseCategories as cat (cat.id)}
              {@const count = visibleBaseEntries.filter((e) => e.category === cat.id).length}
              {#if count > 0}
                <button
                  type="button"
                  aria-pressed={categoryFilter === cat.id}
                  onclick={() => (categoryFilter = cat.id)}
                  class="filter-chip"
                >
                  <span>{cat.label}</span>
                  <span class="type-num opacity-70">{count}</span>
                </button>
              {/if}
            {/each}
          </div>
        </div>

        <div>
          <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Source</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={sourceFilter === 'all'}
              onclick={() => (sourceFilter = 'all')}
              class="filter-chip"
            >
              All
            </button>
            <button
              type="button"
              aria-pressed={sourceFilter === 'logged'}
              onclick={() => (sourceFilter = 'logged')}
              class="filter-chip"
            >
              <span>Logged</span>
              <span class="type-num opacity-70">
                {visibleBaseEntries.filter((e) => e.source === 'logged').length}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={sourceFilter === 'hcb'}
              onclick={() => (sourceFilter = 'hcb')}
              class="filter-chip"
            >
              <span>Bank only</span>
              <span class="type-num opacity-70">
                {visibleBaseEntries.filter((e) => e.source === 'hcb').length}
              </span>
            </button>
          </div>
        </div>

        {#if hcbFeeCount > 0}
          <div>
            <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Bank fees</p>
            <Switch
              bind:checked={showHcbFees}
              size="sm"
              class="w-full type-num"
              label="Show HCB fiscal sponsorship fees"
              description={`${hcbFeeCount} ${hcbFeeCount === 1 ? 'fee' : 'fees'} · still counted in totals`}
            />
          </div>
        {/if}

        <div>
          <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Date</p>
          <DateRangeFilter
            bind:preset={datePreset}
            bind:customStart
            bind:customEnd
            matchCount={rows.length}
            ariaLabel="Filter expenses by date"
          />
        </div>

        <div>
          <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Tools</p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              disabled={cacao.isHcbSyncing}
              onclick={() => cacao.syncHackClubBank(true)}
            >
              <RefreshCw size={14} class={cacao.isHcbSyncing ? 'animate-spin' : ''} />
              <span>Sync bank</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" onclick={exportExpensesCSV}>
              <Download size={14} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>
      </FilterPopover>
    {/snippet}
  </FilterBar>

  <DataGrid
    {columns}
    rows={sortedRows}
    rowKey={(r) => r.id}
    gridTemplate="104px minmax(0, 2fr) 128px minmax(0, 0.95fr) 168px 172px"
    bind:sortBy
    bind:sortDir
    interactive={(r) => r.source === 'logged' && !isViewer && Boolean(findExpense(r)) && !findExpense(r)?.purchaseOrderId}
    onrowclick={(r) => {
      const exp = findExpense(r);
      if (r.source === 'logged' && !isViewer && exp && !exp.purchaseOrderId) selectedExpenseForEdit = exp;
    }}
    ariaLabel="Expense requests and bank charges"
  >
    {#snippet row(entry)}
      {@const exp = findExpense(entry)}
      {@const meta = exp ? statusMeta(exp) : null}
      {@const pay = exp ? paymentMeta(exp.paymentMethod) : null}
      {@const tracksDelivery = exp ? expenseCategoryTracksDelivery(exp.category) : false}
      {@const trackingUrl = exp ? getTrackingUrl(exp.carrier, exp.trackingNumber) : null}
      {@const displayAmount = displayAmountFor(entry)}
      {@const hasDiscount = exp ? exp.finalPaidAmount != null && exp.finalPaidAmount < exp.amount : false}
      {@const categoryLabel =
        EXPENSE_CATEGORY_META[entry.category as keyof typeof EXPENSE_CATEGORY_META]?.label ??
        entry.category}

      <div class="flex items-center justify-between gap-2 md:block">
        <span class="type-body-sm type-num whitespace-nowrap" style="color: var(--color-on-surface-variant)">
          {formatDay(entry.date)}
        </span>
        <span
          class="type-body-sm truncate md:hidden"
          style="color: var(--color-on-surface-subtle)"
        >
          {categoryLabel}
        </span>
      </div>

      <div class="min-w-0">
        <p class="type-title truncate">{entry.title}</p>
        <p
          class="type-body-sm mt-0.5 flex items-center gap-1.5 truncate"
          style="color: var(--color-on-surface-variant)"
        >
          {#if exp}
            {#if pay}
              <span class="flex shrink-0" title={`Paid by ${pay.label}`}>
                <pay.icon size={13} aria-hidden="true" />
              </span>
            {/if}
            <span class="truncate">
              {exp.vendor}{exp.orderNumber ? ` · ${exp.orderNumber}` : ''}{exp.purchaserName
                ? ` · ${exp.purchaserName.split(' ')[0]}`
                : ''}
            </span>
          {:else}
            <span class="flex shrink-0" title="Bank charge">
              <Landmark size={13} aria-hidden="true" />
            </span>
            <span class="truncate">Hack Club Bank</span>
          {/if}
        </p>
      </div>

      <div class="md:text-right">
        <span class="type-title type-num">{formatUSD(displayAmount)}</span>
        {#if hasDiscount && exp}
          <span class="type-body-sm type-num ml-1.5 line-through opacity-60">
            {formatUSD(exp.amount)}
          </span>
          <span class="type-label-sm type-num block" style="color: var(--color-success)">
            Saved {formatUSD(exp.amount - displayAmount)}
          </span>
        {/if}
      </div>

      <span class="hidden truncate md:block type-body-sm" style="color: var(--color-on-surface-variant)">
        {categoryLabel}
      </span>

      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-1.5">
          {#if entry.source === 'hcb'}
            <StatusPill tone="neutral" size="sm" icon={Landmark} title="On the bank feed, never logged here">
              Bank only
            </StatusPill>
          {:else if meta}
            <StatusPill tone={toneToStatusTone(meta.tone)} size="sm">
              {meta.label}
            </StatusPill>
          {/if}
        </div>

        {#if entry.hcbTransactionId || (exp?.status === 'purchased' && (tracksDelivery || trackingUrl))}
          <div class="type-label-sm flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {#if entry.source === 'logged' && entry.hcbTransactionId}
              <span style="color: var(--color-success)" title="Confirmed against the bank">Cleared</span>
            {/if}
            {#if exp?.status === 'purchased' && tracksDelivery}
              {#if exp.deliveryStatus === 'delivered'}
                <span class="inline-flex items-center gap-1" style="color: var(--color-success)">
                  <PackageCheck size={12} aria-hidden="true" /> In shop
                </span>
              {:else if exp.deliveryStatus === 'shipped'}
                <span class="inline-flex items-center gap-1" style="color: var(--color-on-surface-variant)">
                  <Truck size={12} aria-hidden="true" /> In transit
                </span>
              {:else}
                <span style="color: var(--color-on-surface-subtle)">Processing</span>
              {/if}
            {/if}

            {#if trackingUrl}
              <a
                href={trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="underline"
                style="color: var(--color-primary)"
                title={`Track via ${exp?.carrier || 'carrier'}`}
              >
                Track
              </a>
            {/if}
          </div>
        {/if}
      </div>

      <div class="flex flex-wrap items-center justify-end gap-1.5">
        {#if exp}
          {#if exp.purchaseOrderId}
            <a class="btn btn-tonal btn-sm" href={'/money?view=purchasing&order=' + exp.purchaseOrderId}>
              View order
            </a>
          {:else if exp.status === 'pending_approval' && cacao.currentUser.role === 'admin'}
            <button
              type="button"
              class="btn btn-filled btn-sm"
              onclick={() => cacao.approveExpense(exp._id)}
            >
              Approve
            </button>
          {:else if exp.status === 'approved'}
            {#if exp.paymentMethod === 'personal_reimbursement' && cacao.currentUser.role === 'admin'}
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                onclick={() => cacao.reimburseExpense(exp._id)}
                title="Mark student/mentor as reimbursed and paid back"
              >
                <HandCoins size={15} />
                <span>Pay back</span>
              </button>
            {:else if exp.paymentMethod !== 'personal_reimbursement'}
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                onclick={() => (selectedExpenseForPurchase = exp)}
              >
                <ShoppingCart size={15} />
                <span>Mark bought</span>
              </button>
            {/if}
          {:else if exp.status === 'purchased' && exp.deliveryStatus !== 'delivered' && tracksDelivery}
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              onclick={() => cacao.markExpenseDelivered(exp._id)}
              title="Mark as received in the pit/shop"
            >
              <PackageCheck size={15} />
              <span>Arrived</span>
            </button>
          {/if}

          {#if cacao.currentUser.role === 'admin' && exp.receiptCount && exp.receiptCount > 0}
            <a
              href={`/money/receipts?expense=${encodeURIComponent(exp._id)}`}
              class="btn btn-text btn-sm type-num"
              onclick={(e) => e.stopPropagation()}
              title={`View ${exp.receiptCount} attached ${exp.receiptCount === 1 ? 'receipt' : 'receipts'}`}
            >
              <Receipt size={14} />
              <span>{exp.receiptCount}</span>
            </a>
          {:else if exp.receiptUrl}
            <a
              href={exp.receiptUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="icon-btn icon-btn-sm"
              onclick={(e) => e.stopPropagation()}
              aria-label={`View external receipt link for ${exp.title}`}
              title="External receipt link"
            >
              <Receipt size={15} />
            </a>
          {/if}

          {#if exp.itemLink && !exp.purchaseOrderId}
            <a
              href={exp.itemLink}
              target="_blank"
              rel="noopener noreferrer"
              class="icon-btn icon-btn-sm"
              onclick={(e) => e.stopPropagation()}
              aria-label={`Open product page for ${exp.title}`}
              title="Product page"
            >
              <ExternalLink size={15} />
            </a>
          {/if}
        {:else}
          {#if cacao.currentUser.role === 'admin' && entry.hcbTransaction}
            <a
              href={`/money/receipts?bank=${encodeURIComponent(entry.hcbTransaction.id)}`}
              class="btn btn-text btn-sm"
            >
              Receipts
            </a>
          {/if}
          {#if !isViewer}
            <button
              type="button"
              class={`btn btn-sm ${entry.category === 'uncategorized' ? 'btn-filled' : 'btn-text'}`}
              onclick={() => (entryToCategorize = entry)}
              title="File this bank charge under a category"
            >
              <Tag size={14} />
              <span>{entry.category === 'uncategorized' ? 'Categorize' : 'Category'}</span>
            </button>
          {:else}
            <span class="type-body-sm" style="color: var(--color-on-surface-subtle)">—</span>
          {/if}
        {/if}
      </div>
    {/snippet}

    {#snippet empty()}
      <EmptyState
        icon={Receipt}
        title="No expense requests match this filter"
        description="Try adjusting your filters or submit a new purchase request."
      />
    {/snippet}

    {#snippet footerAction()}
      {#if !isViewer}
        <button
          type="button"
          class="btn btn-surface w-full"
          onclick={() => requesting = true}
        >
          <Plus size={18} />
          <span>New request</span>
        </button>
      {/if}
    {/snippet}
  </DataGrid>
</div>

{#if selectedExpenseForEdit}
  <ExpenseModal
    expense={selectedExpenseForEdit}
    open={true}
    onclose={() => (selectedExpenseForEdit = null)}
  />
{/if}

{#if isAddExpenseModalOpen}
  <AddExpenseModal open onclose={() => isAddExpenseModalOpen = false} />
{/if}

{#if selectedExpenseForPurchase}
  <MarkPurchasedModal
    expense={selectedExpenseForPurchase}
    open={true}
    onclose={() => (selectedExpenseForPurchase = null)}
  />
{/if}

<CategorizeTransactionModal
  entry={entryToCategorize}
  open={entryToCategorize !== null}
  onclose={() => (entryToCategorize = null)}
/>
