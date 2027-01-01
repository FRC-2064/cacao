<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, M3Modal, M3Select } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import type { PurchaseOrder } from '$lib/types';
  import { api, save, type Id } from './actions';

  let { order, onclose }: { order: PurchaseOrder; onclose: () => void } = $props();

  // Keep what the mentor opened, so a change made meanwhile is refused rather than approved unseen.
  const o = untrack(() => order);
  const id = o._id as Id<'purchaseOrders'>;
  const change = o.payerChange;
  const currentName = $derived(
    cacao.expenses.find((e) => e._id === o.expenseId)?.requesterName ?? 'the current payer'
  );
  const payers = $derived([
    { value: '', label: 'Choose a person' },
    ...cacao.users
      .filter((u) => u.role !== 'viewer')
      .map((u) => ({ value: u._id, label: u.displayName }))
  ]);
  let payerId = $state('');
  let busy = $state(false);
  let error = $state('');

  async function run(work: Parameters<typeof save>[0], message: string) {
    if (busy) return;
    busy = true;
    error = await save(work, message);
    busy = false;
    if (!error) onclose();
  }

  const review = (approve: boolean) =>
    run(
      (c) => c.mutation(api.purchasing.reviewPayer, { id, requestedAt: change!.requestedAt, approve }),
      approve ? 'Payer changed' : change!.mine ? 'Payer change withdrawn' : 'Payer change declined'
    );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (change) {
      if (!change.mine) void review(true);
    } else if (payerId) {
      void run(
        (c) => c.mutation(api.purchasing.proposePayer, { id, payerId: payerId as Id<'users'> }),
        'Sent to another mentor for approval'
      );
    }
  }
</script>

<M3Modal open {onclose} title={change ? 'Payer change' : 'Change who paid'}>
  <form class="space-y-4 type-num" onsubmit={submit}>
    <p class="type-title">
      {[o.vendor, o.reference, formatUSD(o.totalCents / 100)].filter(Boolean).join(' · ')}
    </p>
    {#if change}
      <p class="type-body">
        {change.mine ? 'You' : (change.requestedByName ?? 'A mentor')} asked to repay
        <strong>{change.payerName ?? 'a removed member'}</strong> instead of <strong>{currentName}</strong>.
        {#if change.mine}
          Another mentor has to approve it. Repayment waits until then.
        {:else}
          Check the receipt or ask them before you approve.
        {/if}
      </p>
    {:else}
      <p class="type-body">
        {formatUSD(o.totalCents / 100)} is due to <strong>{currentName}</strong>. Another mentor has to approve a
        change, and repayment waits until they do.
      </p>
      <M3Select label="Who paid" bind:value={payerId} options={payers} required />
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>{change ? 'Close' : 'Cancel'}</button>
      {#if change}
        <button class="btn btn-secondary" type="button" disabled={busy} onclick={() => review(false)}>
          {change.mine ? 'Withdraw' : 'Decline'}
        </button>
      {/if}
      {#if !change?.mine}
        <button class="btn btn-filled" disabled={busy || (!change && !payerId)}>
          {change ? 'Approve change' : 'Send for approval'}
        </button>
      {/if}
    </div>
  </form>
</M3Modal>
