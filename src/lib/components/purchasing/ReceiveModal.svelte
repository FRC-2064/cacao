<script lang="ts">
  import { untrack } from 'svelte';
  import { M3Modal, M3Input, Banner } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { PurchaseLine, PurchaseRequest } from '$lib/types';
  import { api, save, type Id } from './actions';

  let { line, request, onclose }: { line: PurchaseLine; request: PurchaseRequest; onclose: () => void } =
    $props();
  const original = untrack(() => line);
  let count = $state<string | number>('');
  let error = $state('');
  let cancel = $state(false);
  let reason = $state('');
  let busy = $state(false);
  const admin = $derived(cacao.currentUser.role === 'admin');
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = cancel
      ? await save(
          (c) =>
            c.mutation(api.purchasing.cancelRemainder, {
              id: original._id as Id<'purchaseLines'>,
              previous: original.received,
              reason
            }),
          'Vendor cancellation recorded'
        )
      : await save(
          (c) =>
            c.mutation(api.purchasing.receive, {
              id: original._id as Id<'purchaseLines'>,
              previous: original.received,
              received: original.received + Number(count)
            }),
          'Delivery updated'
        );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal open {onclose} title="Check in parts">
  <form class="space-y-4 type-num" onsubmit={submit}>
    <p class="type-title">{request.title} · {original.received} of {original.quantity} received</p>
    {#if admin && original.received < original.quantity}
      <button class="btn btn-text" type="button" onclick={() => (cancel = !cancel)}>
        {cancel ? 'Back to delivery' : 'Vendor cancelled remaining units'}
      </button>
    {/if}
    {#if cancel}
      <Banner tone="warning">
        This closes the remaining {original.quantity - original.received} units on this order.
        {request.status === 'approved'
          ? 'They will return to To buy and reserve funds.'
          : 'The request stays cancelled.'}
        Reconcile any refund separately.
      </Banner>
      <M3Input label="Cancellation reason" bind:value={reason} required />
    {:else}
      <M3Input
        type="number"
        label="Units arriving now"
        min={admin ? -original.received : 1}
        max={original.quantity - original.received}
        step={1}
        required
        bind:value={count}
        helper={admin && original.received ? 'Enter a negative number to reverse a mistake.' : undefined}
      />
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button class="btn btn-filled" disabled={busy || (!cancel && !Number(count))}
        >{cancel ? 'Confirm cancellation' : 'Save delivery'}</button
      >
    </div>
  </form>
</M3Modal>
