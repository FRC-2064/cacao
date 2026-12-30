<script lang="ts">
  import type { LedgerEntry } from '$lib/finance/ledger';
  import { INCOME_CATEGORY_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import {
    Card,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    StatusPill,
    inView
  } from '@frc2064/ui';
  import { Landmark } from 'lucide-svelte';

  interface Props {
    entries: LedgerEntry[];
    incomeByCategory: Record<string, number>;
    expensesByCategory: Record<string, number>;
    totalIn: number;
    totalOut: number;
  }

  let { entries, incomeByCategory, expensesByCategory, totalIn, totalOut }: Props = $props();

  let expanded = $state<string | null>(null);
  let revealed = $state(false);

  const money = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

  interface Row {
    id: string;
    label: string;
    note: string;
    color: string;
    value: number;
    pct: number;
  }

  function rowsFrom(
    totals: Record<string, number>,
    meta: Record<string, { label: string; note: string; flow: string }>,
    total: number
  ): Row[] {
    return Object.entries(totals)
      .filter(([, value]) => value > 0)
      .map(([id, value]) => ({
        id,
        label: meta[id].label,
        note: meta[id].note,
        color: meta[id].flow,
        value,
        pct: total > 0 ? Math.round((value / total) * 100) : 0
      }))
      .sort((a, b) => b.value - a.value);
  }

  const incomeRows = $derived(rowsFrom(incomeByCategory, INCOME_CATEGORY_META, totalIn));
  const expenseRows = $derived(rowsFrom(expensesByCategory, EXPENSE_CATEGORY_META, totalOut));

  function entriesFor(direction: 'in' | 'out', category: string) {
    return entries.filter((e) => e.direction === direction && e.category === category);
  }
</script>

{#snippet column(title: string, rows: Row[], direction: 'in' | 'out', total: number)}
  <Card variant="well" tag="section" padding="md" class="space-y-3.5 max-md:!p-2.5">
    <SectionHeader {title}>
      {#snippet action()}
        <span class="type-title type-num" style="color: var(--color-on-surface)">
          {money(total)}
        </span>
      {/snippet}
    </SectionHeader>

    {#if rows.length === 0}
      <Card padding="md" class="py-8 text-center">
        <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
          Nothing recorded yet.
        </p>
      </Card>
    {:else}
      <SegmentedList ariaLabel={title}>
        {#each rows as row, idx (row.id)}
          {@const key = `${direction}:${row.id}`}
          <SegmentedRow
            expandable
            showChevron
            bind:expanded={
              () => expanded === key,
              (next) => {
                expanded = next ? key : expanded === key ? null : expanded;
              }
            }
          >
            <div class="space-y-2">
              <div class="flex items-center gap-2">
                <span class="type-label flex-1 max-md:break-words md:truncate">{row.label}</span>
                <span class="type-num type-label-sm" style="color: var(--color-on-surface-variant)">
                  {row.pct}%
                </span>
                <span class="type-label type-num text-right md:min-w-[5.5rem]">
                  {money(row.value)}
                </span>
              </div>
              <div class="progress-track">
                <span
                  class="progress-bar breakdown-bar"
                  class:is-shown={revealed}
                  style={`width: ${row.pct}%; background: ${row.color}; transition-delay: ${Math.min(idx * 45, 270)}ms;`}
                ></span>
              </div>
            </div>

            {#snippet detail()}
              {@const items = entriesFor(direction, row.id)}
              <ul class="space-y-2">
                {#each items as entry (entry.id)}
                  <li class="flex flex-wrap items-center gap-2.5">
                    <span
                      class="type-body-sm min-w-0 flex-1 break-words max-md:basis-full md:truncate"
                      style="color: var(--color-on-surface)"
                    >
                      {entry.title}
                    </span>
                    {#if entry.source === 'hcb'}
                      <StatusPill
                        tone="neutral-canvas"
                        size="sm"
                        icon={Landmark}
                        title="From Hack Club Bank, never logged here"
                      >
                        HCB
                      </StatusPill>
                    {:else if entry.hcbTransactionId}
                      <StatusPill
                        tone="success"
                        size="sm"
                        title="Logged here and confirmed against the bank"
                      >
                        Cleared
                      </StatusPill>
                    {/if}
                    <span
                      class="type-label-sm type-num shrink-0"
                      style="color: var(--color-on-surface-variant)"
                    >
                      {money(entry.amount)}
                    </span>
                  </li>
                {:else}
                  <li class="type-body-sm" style="color: var(--color-on-surface-variant)">
                    Nothing itemised — this total comes from the Grants or Sponsors tab.
                  </li>
                {/each}
              </ul>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    {/if}
  </Card>
{/snippet}

<div
  class="grid gap-4 lg:grid-cols-2"
  use:inView={{ onEnter: () => (revealed = true) }}
>
  {@render column('Money in', incomeRows, 'in', totalIn)}
  {@render column('Money out', expenseRows, 'out', totalOut)}
</div>

<style>
  .breakdown-bar {
    transform-origin: left center;
    transform: scaleX(0);
    transition:
      transform var(--dur-viz-bar) var(--ease-viz-enter),
      width var(--dur-default-spatial) var(--ease-default-spatial);
  }
  .breakdown-bar.is-shown {
    transform: scaleX(1);
  }
  @media (prefers-reduced-motion: reduce) {
    .breakdown-bar {
      transition: none;
      transform: none;
    }
  }
</style>
