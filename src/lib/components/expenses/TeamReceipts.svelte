<script lang="ts">
  import { onMount } from 'svelte';
  import { Banner, PageHeader, SegmentedList, SegmentedRow } from '@frc2064/ui';
  import { api } from '../../../../convex/_generated/api';
  import { getConvexClient } from '$lib/convex/client';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { openReceiptPreview } from '$lib/receipts/client';
  import type { TeamReceipt } from '$lib/types';

  let copies = $state<TeamReceipt[]>();
  let error = $state(false);
  onMount(() => getConvexClient()?.onUpdate(api.receipts.teamCopies, {}, rows => {
    copies = rows;
    error = false;
  }, () => {
    copies = undefined;
    error = true;
  }));

  function view(id: string) {
    void openReceiptPreview(id, 'receipt', true).catch(() => {
      cacao.showToast('This copy is no longer available.', 'error');
    });
  }
</script>

<PageHeader title="Team receipts" compactMobile />
{#if error}
  <Banner tone="error" title="Could not load team receipts" />
{:else if !copies}
  <p role="status">Loading receipts…</p>
{:else if !copies.length}
  <p class="type-body">A mentor hasn’t shared any reviewed receipts yet.</p>
{:else}
  <SegmentedList ariaLabel="Receipts reviewed by mentors">
    {#each copies as copy (copy._id)}
      {@const expense = cacao.expenses.find(e => e._id === copy.expenseId)}
      {@const deposit = cacao.incomeDeposits.find(d => d._id === copy.depositId)}
      <SegmentedRow
        class="type-num"
        title={expense?.title ?? deposit?.title ?? 'Reviewed receipt'}
        subtitle={[expense?.vendor, copy.date, copy.total !== undefined ? formatUSD(copy.total) : ''].filter(Boolean).join(' · ')}
        interactive
        onclick={() => view(copy._id)}
      >
        {#snippet trailing()}<span class="type-label" style="color: var(--color-primary)">View copy</span>{/snippet}
      </SegmentedRow>
    {/each}
  </SegmentedList>
{/if}
