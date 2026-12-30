<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { LandscapeBand } from '@frc2064/ui';
  import { phone } from '$lib/components/shared/viewport';
  import SeasonSummary from './SeasonSummary.svelte';
  import SankeyFlow from './SankeyFlow.svelte';
  import CategoryBreakdown from './CategoryBreakdown.svelte';
  import AccountBalances from './AccountBalances.svelte';
  import { INCOME_CATEGORY_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import type { SankeyCategory } from '$lib/finance/sankey';
  import { Calendar } from 'lucide-svelte';

  /**
   * Which season the charts below cover, as the `YYYY-YYYY` label
   * `getFinancialsForSeason` filters on, or the sentinel `'all'`.
   *
   * Empty until `api.seasons.list` lands. There is deliberately no literal
   * year here: the list used to be four hardcoded options defaulting to
   * `'2026-2027'`, which was already a year out of date and would have gone
   * on silently showing an empty dashboard every September.
   */
  let selectedYearSeason = $state<string>('');

  const availableSeasons = $derived([
    ...cacao.seasons.map((s) => ({ value: s.label, label: s.label })),
    { value: 'all', label: 'All time' }
  ]);

  // The season flagged current, once the query answers -- not a guess, and not
  // sticky against a choice the reader has already made.
  $effect(() => {
    if (selectedYearSeason) return;
    const current = cacao.currentSeason?.label ?? cacao.seasons[0]?.label;
    if (current) selectedYearSeason = current;
  });

  /** What the Sankey titles itself. `'all'` is a sentinel, not a season. */
  const seasonLabel = $derived(
    selectedYearSeason === 'all' ? 'All time' : selectedYearSeason || '—'
  );

  const dashboardDescription = $derived.by(() => {
    if (!selectedYearSeason) return 'Income and expenses';
    if (selectedYearSeason === 'all') return 'Income and expenses across every season';
    return `Income and expenses in ${selectedYearSeason}`;
  });

  const fin = $derived(cacao.getFinancialsForSeason(selectedYearSeason));

  function toCategories(
    totals: Record<string, number>,
    meta: Record<string, { label: string; flow: string }>
  ): SankeyCategory[] {
    return Object.entries(totals)
      .filter(([, value]) => value > 0)
      .map(([id, value]) => ({ id, label: meta[id].label, value, color: meta[id].flow }))
      .sort((a, b) => b.value - a.value);
  }

  const incoming = $derived(toCategories(fin.incomeByCategory, INCOME_CATEGORY_META));
  const outgoing = $derived(toCategories(fin.expensesByCategory, EXPENSE_CATEGORY_META));
</script>

{#snippet seasonPicker()}
  <div class="relative flex items-center">
    <Calendar
      size={16}
      class="pointer-events-none absolute left-3.5"
      style="color: var(--color-primary)"
      aria-hidden="true"
    />
    <select
      bind:value={selectedYearSeason}
      class="select-input select-inline type-label cursor-pointer pl-10 pr-10"
      aria-label="Filter finances by season"
    >
      {#each availableSeasons as opt (opt.value)}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
  </div>
{/snippet}

<div class="space-y-4 md:space-y-6">
  {#if phone.current}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="type-headline">Overview</h1>
      {@render seasonPicker()}
    </div>
    <SeasonSummary income={fin.totalIn} spending={fin.totalOut} />
  {:else}
    <LandscapeBand variant="cacao" title="Dashboard" description={dashboardDescription} />
  {/if}

  <AccountBalances balances={cacao.accountBalances} />

  {#if !phone.current}
    <div class="flex justify-center">{@render seasonPicker()}</div>
    <SankeyFlow {incoming} {outgoing} {seasonLabel} />
  {:else}
    <h2 class="type-headline type-num">Breakdown · {seasonLabel}</h2>
  {/if}

  <CategoryBreakdown
    entries={fin.entries}
    incomeByCategory={fin.incomeByCategory}
    expensesByCategory={fin.expensesByCategory}
    totalIn={fin.totalIn}
    totalOut={fin.totalOut}
  />
</div>
