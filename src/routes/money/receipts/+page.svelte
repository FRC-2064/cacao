<script lang="ts">
  import { page } from '$app/state';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { getConvexClient } from '$lib/convex/client';
  import { api } from '../../../../convex/_generated/api';
  import type { FunctionReturnType } from 'convex/server';
  import type { ReceiptSummary } from '$lib/types';
  import { PageHeader, SegmentedList, SegmentedRow, SegmentedToggle, Banner } from '@frc2064/ui';
  import ReceiptReview from '$lib/components/expenses/ReceiptReview.svelte';

  let status = $state<ReceiptSummary['status']>('pending');
  let cursors = $state<(string | null)[]>([null]);
  let result = $state<FunctionReturnType<typeof api.receipts.list>>();
  let sync = $state<FunctionReturnType<typeof api.receiptSync.status>>();
  let selected = $state<ReceiptSummary>();
  let error = $state('');
  const expense = $derived(page.url.searchParams.get('expense') || undefined);
  const bank = $derived(page.url.searchParams.get('bank') || undefined);
  const mentor = $derived(cacao.authReady && cacao.currentUser.role === 'admin');

  $effect(() => {
    if (!mentor) return;
    const client = getConvexClient();
    result = undefined;
    error = '';
    return client?.onUpdate(api.receipts.list, { status, expense, bank,
      paginationOpts: { cursor: cursors[cursors.length - 1], numItems: 20 } },
      rows => { result = rows; }, () => { error = 'Could not load receipts.'; });
  });
  $effect(() => {
    if (!mentor) return;
    return getConvexClient()?.onUpdate(api.receiptSync.status, {}, value => { sync = value; },
      () => { error = 'Could not check the mailbox connection.'; });
  });
</script>

<svelte:head><title>Receipt inbox · Cacao</title></svelte:head>
{#if mentor}
  <PageHeader title={expense || bank ? 'Linked receipts' : 'Receipt inbox'}>
    {#snippet actions()}<a class="btn btn-text" href="/money">Back to expenses</a>{/snippet}
  </PageHeader>
  <div class="space-y-4">
    {#if expense || bank}
      <a href="/money/receipts" class="btn btn-tonal">All receipts</a>
    {:else}
      {#if sync?.error}<Banner tone="warning" title="Mailbox needs attention">{sync.error}</Banner>
      {:else if sync && !sync.connected}<Banner tone="info" title="Mailbox setup required">Connect the team mailbox using the receipt setup instructions in the repository.</Banner>
      {:else if sync}<p class="type-body-sm type-num">{sync.lastSuccess ? 'Last synced ' + new Date(sync.lastSuccess).toLocaleString() : 'Waiting for the first sync'}</p>{/if}
      <SegmentedToggle ariaLabel="Receipt status" options={[
        { value: 'pending', label: 'Needs review' }, { value: 'linked', label: 'Linked' },
        { value: 'dismissed', label: 'Dismissed' }]} bind:value={status} onchange={() => { cursors = [null]; }} />
    {/if}
    {#if error}<Banner tone="error" title={error} />
    {:else if !result}<p class="type-body" role="status">Loading receipts…</p>
    {:else if result.page.length}
      <SegmentedList ariaLabel="Receipts">
        {#each result.page as r (r._id)}
          <SegmentedRow title={r.subject} subtitle={r.vendor} interactive onclick={() => { selected = r; }} class="type-num">
            {#snippet trailing()}<span class="type-label type-num">{r.date}{r.total !== undefined ? ' · $' + r.total.toFixed(2) : ''}</span>{/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    {:else}<p class="type-body">No receipts in this view.</p>{/if}
    <div class="flex gap-2">
      {#if cursors.length > 1}<button class="btn btn-text" onclick={() => { cursors = cursors.slice(0, -1); }}>Previous</button>{/if}
      {#if result && !result.isDone}<button class="btn btn-tonal" onclick={() => { if (result) cursors = [...cursors, result.continueCursor]; }}>Next</button>{/if}
    </div>
  </div>
  {#if selected}{#key selected._id}<ReceiptReview receipt={selected} onclose={() => { selected = undefined; }} />{/key}{/if}
{:else if cacao.authReady}
  <Banner tone="info" title="Mentor access required"><a href="/money" class="btn btn-text">Back to expenses</a></Banner>
{/if}
