<script lang="ts">
  import { untrack } from 'svelte';
  import { M3Modal, M3Input, Banner } from '@frc2064/ui';
  import type { PurchaseLine, PurchaseRequest } from '$lib/types';
  import { api, save, type Id } from './actions';

  let { line, request, onclose }: { line: PurchaseLine; request: PurchaseRequest; onclose: () => void } =
    $props();
  const original = untrack(() => line);
  let error = $state('');
  let reason = $state('');
  let busy = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = await save(
      (c) =>
        c.mutation(api.purchasing.cancelRemainder, {
          id: original._id as Id<'purchaseLines'>,
          previous: original.received,
          reason
        }),
      'Vendor cancellation recorded'
    );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal open {onclose} title="Vendor cancelled item">
  <form class="space-y-4 type-num" onsubmit={submit}>
    <p class="type-title">{original.quantity - original.received} × {request.title}</p>
    <Banner tone="warning">
      {request.status === 'approved'
        ? 'This returns to To buy and reserves funds again.'
        : 'The request stays cancelled.'}
      Reconcile any refund separately.
    </Banner>
    <M3Input label="Cancellation reason" bind:value={reason} required />
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>Back</button>
      <button class="btn btn-filled" disabled={busy}>Confirm cancellation</button>
    </div>
  </form>
</M3Modal>
