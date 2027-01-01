<script lang="ts">
  import TeamReceipts from '$lib/components/expenses/TeamReceipts.svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import Purchasing from '$lib/components/purchasing/Purchasing.svelte';
  import ExpensesList from '$lib/components/expenses/ExpensesList.svelte';
  import DepositsList from '$lib/components/deposits/DepositsList.svelte';
  import OwedList from '$lib/components/owed/OwedList.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { HandCoins, Receipt, Landmark, ShoppingCart } from 'lucide-svelte';
  import { currentTab, openTab } from '$lib/tabs';

  const viewOptions = [
    { value: 'expenses', label: 'Expenses', icon: Receipt },
    { value: 'owed', label: 'Owed', icon: HandCoins },
    { value: 'purchasing', label: 'Purchasing', icon: ShoppingCart },
    { value: 'deposits', label: 'Deposits', icon: Landmark }
  ];
  const view = $derived(currentTab(['expenses', 'owed', 'purchasing', 'deposits', 'receipts']));
</script>

<div class="mb-3 flex flex-wrap items-center gap-2 md:mb-4">
  <SegmentedToggle
    responsive
    class="money-tabs"
    options={viewOptions}
    value={view}
    onchange={(v) => openTab(v, 'expenses')}
    ariaLabel="Money view"
  />
  {#if cacao.currentUser.role !== 'viewer' && view !== 'receipts'}
    <a class="btn btn-text btn-sm" href="/money?view=receipts">Team receipts</a>
  {/if}
</div>

{#if view === 'receipts' && cacao.currentUser.role !== 'viewer'}
  <TeamReceipts />
{:else if view === 'expenses' || view === 'receipts'}
  <ExpensesList />
{:else if view === 'owed'}
  <OwedList />
{:else if view === 'purchasing'}
  <Purchasing />
{:else}
  <DepositsList />
{/if}
