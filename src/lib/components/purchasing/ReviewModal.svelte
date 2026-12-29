<script lang="ts">
  import { untrack } from 'svelte';
  import { M3Modal, M3Select, M3Input, Banner } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { toBuy } from '$lib/finance/purchasing';
  import type { Account, PurchaseRequest } from '$lib/types';
  import { api, save, ref, type Id } from './actions';

  let { request, onclose }: { request: PurchaseRequest; onclose: () => void } = $props();
  const r = untrack(() => request);
  const canApprove = r.status === 'pending' && untrack(() => cacao.currentUser.role === 'admin');
  let account = $state<Account | ''>('');
  let grantId = $state('');
  let reason = $state('');
  let decline = $state(!canApprove);
  let busy = $state(false);
  let error = $state('');
  async function review(event: SubmitEvent) {
    event.preventDefault();
    if (busy || (!decline && !account)) return;
    busy = true;
    error = await save(
      (c) =>
        c.mutation(api.purchasing.review, {
          ...ref(r),
          decision: decline
            ? { kind: canApprove ? 'decline' : 'cancel', reason }
            : {
                kind: 'approve',
                account: account as Account,
                grantId: grantId ? (grantId as Id<'grants'>) : undefined
              }
        }),
      decline ? (canApprove ? 'Request declined' : 'Request cancelled') : 'Request approved'
    );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal open {onclose} title={canApprove ? 'Review request' : 'Cancel request'}>
  <form class="space-y-4 type-num" onsubmit={review}>
    <p class="type-title">
      {r.title} · {r.vendor} · {formatUSD(((toBuy(r) || r.quantity) * r.unitCents) / 100)}
    </p>
    <p class="type-body">{r.purpose}</p>
    {#if decline}
      {#if r.ordered}<p class="type-body">Only the {toBuy(r)} units still to buy will be cancelled.</p>{/if}
      <M3Input label="Reason" bind:value={reason} required />
    {:else}
      <M3Select
        label="Reserve funds from"
        bind:value={account}
        required
        options={[
          { value: '', label: 'Choose account' },
          ...cacao.accountConfigs.map((a) => ({
            value: a.account,
            label: ACCOUNT_META[a.account].label
          }))
        ]}
      />
      <M3Select
        label="Grant (optional)"
        bind:value={grantId}
        options={[
          { value: '', label: 'General team funds' },
          ...cacao.grants.map((g) => ({ value: g._id, label: g.title }))
        ]}
      />
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-text" onclick={onclose}>Close</button>
      {#if canApprove}
        <button type="button" class="btn btn-secondary" onclick={() => (decline = !decline)}
          >{decline ? 'Back' : 'Decline'}</button
        >
      {/if}
      <button class={decline ? 'btn btn-danger' : 'btn btn-filled'} disabled={busy || (!decline && !account)}>
        {decline ? (canApprove ? 'Confirm decline' : 'Cancel request') : 'Approve and reserve'}
      </button>
    </div>
  </form>
</M3Modal>
