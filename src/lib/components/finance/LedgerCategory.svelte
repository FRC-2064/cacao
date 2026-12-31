<script lang="ts">
  import { StatusText } from '@frc2064/ui';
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
    class={missing ? 'btn btn-filled btn-sm md:max-lg:!px-2' : 'category type-body-sm max-w-full rounded-full'}
    aria-label={missing ? `Categorize ${entry.title}` : `Change category for ${entry.title}, currently ${label}`}
    title={missing ? 'Categorize' : `Change category · ${label}`}
    aria-haspopup="dialog"
    {onclick}
  >
    {#if missing}
      <Tag size={14} class="md:max-lg:hidden" aria-hidden="true" />
      Categorize
    {:else}
      <span class="truncate">{label}</span>
      <ChevronDown size={13} class="shrink-0 opacity-70" aria-hidden="true" />
    {/if}
  </button>
{:else if missing}
  <StatusText label="Needs category" tone="warning" title={label} />
{:else}
  <span class="type-body-sm block max-w-full truncate" style="color: var(--color-on-surface-variant)" title={label}>
    {label}
  </span>
{/if}

<style>
  .category {
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    margin-inline: -8px;
    border: 0;
    background: transparent;
    color: var(--color-on-surface-variant);
    transition:
      background-color var(--dur-fast-effects) var(--ease-fast-effects),
      color var(--dur-fast-effects) var(--ease-fast-effects);
  }
  .category:hover {
    background: var(--color-primary-container);
    color: var(--color-on-primary-container);
  }
  .category:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  @media (pointer: coarse) {
    .category { min-height: 40px; }
  }
</style>
