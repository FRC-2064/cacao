<script lang="ts">
  import type { LedgerEntry } from '$lib/finance/ledger';
  import { INCOME_CATEGORY_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import {
    Card,
    ProportionBar,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    StatusText
  } from '@frc2064/ui';

  interface Props {
    entries: LedgerEntry[];
    incomeByCategory: Record<string, number>;
    expensesByCategory: Record<string, number>;
    totalIn: number;
    totalOut: number;
  }

  let { entries, incomeByCategory, expensesByCategory, totalIn, totalOut }: Props = $props();

  let expanded = $state<string | null>(null);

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
  <section class="min-w-0 space-y-3">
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
      <ProportionBar segments={rows} />
      <SegmentedList ariaLabel={title}>
        {#each rows as row (row.id)}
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
            {#snippet leading()}
              <span class="block size-2.5 rounded-full" style:background={row.color} aria-hidden="true"></span>
            {/snippet}
            <span class="type-title wrap-anywhere">{row.label}</span>
            {#snippet trailing()}
              <div class="text-right">
                <p class="type-title type-num">{money(row.value)}</p>
                <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
                  {row.pct === 0 && total > 0 ? '<1%' : `${row.pct}%`}
                </p>
              </div>
            {/snippet}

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
                      <StatusText
                        tone="neutral"
                        label="From Hack Club Bank"
                        fallback="HCB"
                        title="From Hack Club Bank, never logged here"
                      />
                    {:else if entry.hcbTransactionId}
                      <StatusText
                        tone="success"
                        label="Cleared"
                        title="Logged here and confirmed against the bank"
                      />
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
  </section>
{/snippet}

<div class="grid gap-6 lg:grid-cols-2 lg:gap-3">
  {@render column('Money in', incomeRows, 'in', totalIn)}
  {@render column('Money out', expenseRows, 'out', totalOut)}
</div>
