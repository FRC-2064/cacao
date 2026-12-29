<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import Purchasing from '$lib/components/purchasing/Purchasing.svelte';
  import ExpensesList from '$lib/components/expenses/ExpensesList.svelte';
  import DepositsList from '$lib/components/deposits/DepositsList.svelte';
  import DonorsList from '$lib/components/donors/DonorsList.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { Receipt, Landmark, HeartHandshake, ShoppingCart } from 'lucide-svelte';

  const viewOptions = [
    { value: 'expenses', label: 'Expenses', icon: Receipt },
    { value: 'purchasing', label: 'Purchasing', icon: ShoppingCart },
    { value: 'deposits', label: 'Deposits', icon: Landmark },
    { value: 'donors', label: 'Donors', icon: HeartHandshake }
  ];
  const view = $derived(
    viewOptions.find((o) => o.value === page.url.searchParams.get('view'))?.value ?? 'expenses'
  );
</script>

<div class="money-tabs mb-4">
  <SegmentedToggle
    options={viewOptions}
    value={view}
    onchange={(v) => goto(v === 'expenses' ? '/money' : '/money?view=' + v, { noScroll: true })}
    ariaLabel="Money view"
  />
</div>

{#if view === 'expenses'}
  <ExpensesList />
{:else if view === 'purchasing'}
  <Purchasing />
{:else if view === 'deposits'}
  <DepositsList />
{:else}
  <DonorsList />
{/if}

<style>
  @media (max-width: 34rem) {
    .money-tabs :global(.segmented) {
      display: flex;
    }
    .money-tabs :global(.segmented-item) {
      flex: 1 0 auto;
      padding-inline: 0.25rem;
      justify-content: center;
    }
    .money-tabs :global(svg) {
      display: none;
    }
  }
</style>
