<script lang="ts">
  import { StatusPill } from '@frc2064/ui';
  import { ChevronDown, Tag } from 'lucide-svelte';
  import type { LedgerEntry } from '$lib/finance/ledger';
  import { EXPENSE_CATEGORY_META, INCOME_CATEGORY_META, isIncomeCategory } from '$lib/finance/categories';

  let { entry, onclick }: { entry: LedgerEntry; onclick?: () => void } = $props();
  const label = $derived(
    isIncomeCategory(entry.category)
      ? INCOME_CATEGORY_META[entry.category].label
      : EXPENSE_CATEGORY_META[entry.category].label
  );
  const missing = $derived(entry.category === 'uncategorized');
</script>

{#if onclick}
  <button
    type="button"
    class={missing ? 'btn btn-filled btn-sm md:max-lg:!px-2' : 'category max-w-full rounded-full'}
    aria-label={missing ? `Categorize ${entry.title}` : `Change category for ${entry.title}, currently ${label}`}
    title={missing ? 'Categorize' : `Change category · ${label}`}
    aria-haspopup="dialog"
    {onclick}
  >
    {#if missing}
      <Tag size={14} class="md:max-lg:hidden" aria-hidden="true" />
      Categorize
    {:else}
      <StatusPill size="sm" class="max-w-full">
        <span class="truncate">{label}</span>
        <ChevronDown size={13} class="shrink-0" aria-hidden="true" />
      </StatusPill>
    {/if}
  </button>
{:else}
  <StatusPill size="sm" tone={missing ? 'warning' : 'neutral'} class="max-w-full" title={label}>
    <span class="truncate">{label}</span>
  </StatusPill>
{/if}

<style>
  .category {
    cursor: pointer;
    display: inline-flex;
    align-items: center;
  }
  .category:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .category:hover :global(.chip) {
    background: var(--color-primary-container);
    color: var(--color-on-primary-container);
  }
  @media (pointer: coarse) {
    .category { min-height: 40px; }
  }
</style>
