<script lang="ts">
  import ViewHeader from '$lib/components/shared/ViewHeader.svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { IncomeDeposit } from '$lib/types';
  import { buildLedger, type LedgerEntry } from '$lib/finance/ledger';
  import {
    DEPOSIT_FORM_CATEGORIES,
    INCOME_CATEGORY_META,
    isIncomeCategory,
    ACCOUNT_META,
    migrateAccount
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
  import MobileFilters from '$lib/components/shared/MobileFilters.svelte';
  import { phone } from '$lib/components/shared/viewport';
  import MoneyActions from '$lib/components/finance/MoneyActions.svelte';
  import LedgerCategory from '$lib/components/finance/LedgerCategory.svelte';
  import LogDepositModal from './LogDepositModal.svelte';
  import {
    FilterBar,
    FilterPopover,
    DataGrid,
    StatusPill,
    EmptyState,
    type DataGridColumn,
    type FilterOption
  } from '@frc2064/ui';
  import {
    Plus,
    Receipt,
    Landmark,
    Check,
    CircleAlert
  } from 'lucide-svelte';

  let selectedDepositForEdit = $state<IncomeDeposit | null>(null);
  let isAddDepositModalOpen = $state(false);
  let entryToCategorize = $state<LedgerEntry | null>(null);
  let search = $state('');
  let depositCategoryFilter = $state<string>('all');
  let sourceFilter = $state<'all' | 'logged' | 'hcb'>('all');
  let datePreset = $state<DateRangePreset>('all');
  let customStart = $state('');
  let customEnd = $state('');

  let sortBy = $state<string | undefined>('date');
  let sortDir = $state<'asc' | 'desc'>('desc');

  const dateRange = $derived(dateRangeFor(datePreset, { start: customStart, end: customEnd }, todayISO()));

  const specificCategory = $derived(depositCategoryFilter !== 'all' && depositCategoryFilter !== 'uncategorized');

  /** Collapsed filters that are narrowing the list, shown on the trigger. */
  const secondaryFilterCount = $derived(
    Number(specificCategory) + (sourceFilter !== 'all' ? 1 : 0) + (datePreset !== 'all' ? 1 : 0)
  );

  function clearSecondaryFilters() {
    if (specificCategory) depositCategoryFilter = 'all';
    sourceFilter = 'all';
    datePreset = 'all';
    customStart = '';
    customEnd = '';
  }

  const isViewer = $derived(cacao.currentUser.role === 'viewer');

  // The Deposits tab has never filtered by season -- every logged deposit and
  // bank credit stays visible here regardless of the dashboard's selected
  // season. Season scoping is a Finances-dashboard concept, not a list-tab one.
  const ledger = $derived(
    buildLedger({
      expenses: [],
      deposits: cacao.incomeDeposits,
      hcbTransactions: cacao.hcbTransactions,
      season: 'all',
      hcbCategoryOverrides: cacao.hcbCategoryOverrides
    })
  );

  const inEntries = $derived(ledger.entries.filter((e) => e.direction === 'in'));

  const depositsById = $derived(new Map(cacao.incomeDeposits.map((d) => [d._id, d])));

  function findDeposit(row: LedgerEntry): IncomeDeposit | undefined {
    if (row.source !== 'logged' || !row.deposit?._id) return undefined;
    return depositsById.get(row.deposit._id);
  }

  const rows = $derived.by(() => {
    let list = inEntries;
    if (sourceFilter !== 'all') list = list.filter((e) => e.source === sourceFilter);
    if (depositCategoryFilter !== 'all') list = list.filter((e) => e.category === depositCategoryFilter);
    if (dateRange) list = list.filter((e) => withinDateRange(e.date, dateRange));
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((entry) => {
        const deposit = findDeposit(entry);
        return [entry.title, deposit?.donorName, deposit?.notes].some((text) => text?.toLowerCase().includes(q));
      });
    }
    return list;
  });

  const sortedRows = $derived.by(() => {
    const list = [...rows];
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortBy === 'title') return dir * a.title.localeCompare(b.title);
      if (sortBy === 'amount') return dir * (a.amount - b.amount);
      return dir * a.date.localeCompare(b.date);
    });
    return list;
  });

  /** Bank credits the memo rules could not classify. */
  const uncategorizedCount = $derived(
    inEntries.filter((e) => e.category === 'uncategorized').length
  );

  const depositCategories = $derived.by(() => {
    const seen = new Set(inEntries.map((e) => e.category));
    const ordered = [...DEPOSIT_FORM_CATEGORIES, 'sponsorships', 'grants'] as const;
    return ordered.filter((c) => seen.has(c));
  });

  const categoryFilterOptions: FilterOption[] = $derived([
    { value: 'all', label: 'All deposits', count: inEntries.length },
    ...(specificCategory && isIncomeCategory(depositCategoryFilter)
      ? [{ value: depositCategoryFilter, label: INCOME_CATEGORY_META[depositCategoryFilter].label }]
      : []),
    ...(uncategorizedCount > 0 || depositCategoryFilter === 'uncategorized'
      ? [
          {
            value: 'uncategorized',
            label: 'Needs category',
            count: uncategorizedCount,
            icon: CircleAlert,
            tone: 'warning' as const
          }
        ]
      : [])
  ]);

  const columns: DataGridColumn[] = [
    { key: 'title', label: 'Fundraiser / source', sortable: true },
    { key: 'amount', label: 'Deposited', align: 'right', sortable: true },
    { key: 'category', label: 'Category' },
    { key: 'date', label: 'Date', sortable: true, align: 'right' }
  ];

  function editEntry(entry: LedgerEntry) {
    if (isViewer) return;
    if (entry.source === 'hcb') entryToCategorize = entry;
    else selectedDepositForEdit = findDeposit(entry) ?? null;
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

  // Export stays scoped to logged records: the CSV's columns (logged-by,
  // notes, receipt link) describe data this app owns, not a bank feed.
  const exportRows = $derived(rows.flatMap((row) => findDeposit(row) ?? []));

  function exportDepositsCSV() {
    downloadCSV(
      ['Event / Source', 'Amount ($)', 'Category', 'Account', 'Status', 'Date', 'Logged By', 'Notes', 'Receipt Link'],
      exportRows.map((d) => [
        `"${d.title.replace(/"/g, '""')}"`,
        d.amount,
        d.category,
        d.depositAccount,
        d.status ?? 'cleared',
        d.date,
        // Absent for a stranger -- the money is public, the person who logged
        // it is not -- and an unguarded template literal writes "undefined".
        `"${d.loggedByName ?? ''}"`,
        `"${d.notes || ''}"`,
        `"${d.receiptUrl || ''}"`
      ]),
      `2064_Fundraiser_Deposits_${cacao.selectedSeason}.csv`
    );
    cacao.showToast('Deposits exported to CSV');
  }
</script>

<ViewHeader title="Deposits">
  {#snippet actions()}
    <button
      type="button"
      class="btn btn-filled max-md:!px-3"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={() => (isAddDepositModalOpen = true)}
    >
      <Plus size={18} />
      <span>Log deposit</span>
    </button>
    <MoneyActions onexport={exportDepositsCSV} disabled={!exportRows.length} />
  {/snippet}
</ViewHeader>

{#snippet filterFields()}
  <div>
    <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Category</p>
    <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Deposit category">
      <button
        type="button"
        class="filter-chip"
        aria-pressed={depositCategoryFilter === 'all'}
        onclick={() => depositCategoryFilter = 'all'}
      >All</button>
      {#if phone.current && (uncategorizedCount > 0 || depositCategoryFilter === 'uncategorized')}
        <button
          type="button"
          class="filter-chip"
          aria-pressed={depositCategoryFilter === 'uncategorized'}
          onclick={() => depositCategoryFilter = 'uncategorized'}
        >
          Needs category <span class="type-num">{uncategorizedCount}</span>
        </button>
      {/if}
      {#each depositCategories as category (category)}
        <button
          type="button"
          class="filter-chip"
          aria-pressed={depositCategoryFilter === category}
          onclick={() => depositCategoryFilter = category}
        >
          {INCOME_CATEGORY_META[category].label}
          <span class="type-num opacity-70">{inEntries.filter((e) => e.category === category).length}</span>
        </button>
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
          {inEntries.filter((e) => e.source === 'logged').length}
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
          {inEntries.filter((e) => e.source === 'hcb').length}
        </span>
      </button>
    </div>
  </div>

  <div>
    <p class="type-label-sm mb-1.5" style="color: var(--color-on-surface-variant)">Date</p>
    <DateRangeFilter
      bind:preset={datePreset}
      bind:customStart
      bind:customEnd
      matchCount={rows.length}
      ariaLabel="Filter deposits by date"
    />
  </div>
{/snippet}

<div class="space-y-3 md:space-y-5">
  <FilterBar
    class="money-search"
    options={phone.current ? [] : categoryFilterOptions}
    bind:value={depositCategoryFilter}
    bind:search
    searchPlaceholder={phone.current ? 'Find deposits' : 'Find deposit or donor'}
  >
    {#snippet trailing()}
      {#if phone.current}
        <MobileFilters
          defaultSort="date"
          {columns}
          bind:sortBy
          bind:sortDir
          count={rows.length}
          activeCount={secondaryFilterCount + Number(depositCategoryFilter === 'uncategorized')}
          onclear={() => {
            depositCategoryFilter = 'all';
            clearSecondaryFilters();
          }}
        >
          {@render filterFields()}
        </MobileFilters>
      {:else}
        <FilterPopover activeCount={secondaryFilterCount} onclear={clearSecondaryFilters}>
          {@render filterFields()}
        </FilterPopover>
      {/if}
    {/snippet}
  </FilterBar>

  <DataGrid
    columns={phone.current ? [] : columns}
    rows={sortedRows}
    rowKey={(r) => r.id}
    gridTemplate="minmax(0, 2fr) 120px minmax(0, 1.5fr) 104px"
    bind:sortBy
    bind:sortDir
    interactive={!isViewer}
    onrowclick={isViewer ? undefined : editEntry}
    ariaLabel="Deposits and incoming bank credits"
  >
    {#snippet row(entry)}
      {@const dep = findDeposit(entry)}
      {@const account = dep ? migrateAccount(dep.depositAccount) : 'hcb_bank'}

      <div class="type-num grid grid-cols-[minmax(0,1fr)_max-content] items-center gap-x-2 md:contents">
        <div class="min-w-0 max-md:contents">
          <p class={['type-title min-w-0 break-words md:truncate', { 'line-clamp-2': phone.current && !isViewer }]}>{entry.title}</p>
          <p class="type-body-sm mt-0.5 max-md:col-span-2 max-md:row-start-2 md:truncate" style="color: var(--color-on-surface-variant)">
            {#if phone.current}
              {formatDay(entry.date)} · {isIncomeCategory(entry.category) && entry.category !== 'uncategorized'
                ? INCOME_CATEGORY_META[entry.category].label
                : ACCOUNT_META[account].label}
              {#if isViewer && entry.category !== 'uncategorized'}
                <span class="block">{dep?.notes || ACCOUNT_META[account].label}</span>
              {/if}
            {:else}
              {dep?.notes || ACCOUNT_META[account].label}
            {/if}
          </p>
        </div>

        <span class="type-title type-num text-right max-md:col-start-2 max-md:row-start-1" style="color: var(--color-success)">
          +{formatUSD(entry.amount)}
        </span>

        <div class="flex min-w-0 flex-wrap items-center gap-1.5 max-md:col-span-2 max-md:justify-end max-md:[&:has(>*)]:mt-1">
          {#if !phone.current || entry.category === 'uncategorized'}
            <LedgerCategory {entry} onclick={isViewer ? undefined : () => editEntry(entry)} />
          {/if}
          {#if dep?.status === 'pending'}
            <StatusPill
              tone="warning"
              size="sm"
              title="Still processing — counted in projected total, not settled balance yet"
            >
              Pending
            </StatusPill>
          {:else if entry.source === 'logged' && entry.hcbTransactionId}
            <StatusPill
              tone="success"
              size="sm"
              title="Logged here and confirmed against the bank"
            >
              Cleared
            </StatusPill>
          {/if}
          {#if dep}
            {#if dep.status === 'pending' && !isViewer}
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                title="Mark this deposit as cleared today"
                onclick={(e) => {
                  e.stopPropagation();
                  cacao.markDepositCleared(dep._id, todayISO());
                }}
              >
                <Check size={14} />
                <span>Clear</span>
              </button>
            {/if}
            {#if cacao.currentUser.role === 'admin' && dep.receiptCount && dep.receiptCount > 0}
              <a
                href={`/money/receipts?deposit=${encodeURIComponent(dep._id)}`}
                class="btn btn-text btn-sm type-num"
                onclick={(e) => e.stopPropagation()}
                title={`View ${dep.receiptCount} attached ${dep.receiptCount === 1 ? 'file' : 'files'}`}
              >
                <Receipt size={15} />
                <span>{dep.receiptCount}</span>
              </a>
            {/if}
            {#if dep.receiptUrl}
              <a
                href={dep.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="icon-btn icon-btn-sm"
                onclick={(e) => e.stopPropagation()}
                aria-label={`View deposit slip for ${dep.title}`}
                title="Deposit slip"
              >
                <Receipt size={16} />
              </a>
            {/if}
          {/if}
        </div>

        <span class="type-body-sm type-num hidden whitespace-nowrap text-right md:block" style="color: var(--color-on-surface-variant)">
          {formatDay(entry.date)}
        </span>
      </div>
    {/snippet}

    {#snippet empty()}
      <EmptyState
        icon={Landmark}
        title="No deposits match this filter"
        description="Log a fundraiser or donation deposit, or sync Hack Club Bank."
      />
    {/snippet}

    {#snippet footerAction()}
      {#if !isViewer}
        <button
          type="button"
          class="btn btn-surface w-full"
          onclick={() => (isAddDepositModalOpen = true)}
        >
          <Plus size={18} />
          <span>Log deposit</span>
        </button>
      {/if}
    {/snippet}
  </DataGrid>
</div>

{#if selectedDepositForEdit || isAddDepositModalOpen}
  <LogDepositModal
    deposit={selectedDepositForEdit}
    open={true}
    onclose={() => {
      selectedDepositForEdit = null;
      isAddDepositModalOpen = false;
    }}
  />
{/if}

<CategorizeTransactionModal
  entry={entryToCategorize}
  open={entryToCategorize !== null}
  onclose={() => (entryToCategorize = null)}
/>
