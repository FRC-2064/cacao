<script lang="ts">
  import { untrack } from 'svelte';
  import { M3Modal, M3Select, M3Input, Banner, Card } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { toBuy } from '$lib/finance/purchasing';
  import type { Account, PurchaseRequest } from '$lib/types';
  import { api, save, ref, type Id } from './actions';

  let {
    request,
    batch,
    onclose
  }: {
    request?: PurchaseRequest;
    batch?: { title: string; requests: PurchaseRequest[] };
    onclose: () => void;
  } = $props();

  const r = untrack(() => request);
  const group = untrack(() => batch);
  const isBatch = Boolean(group && group.requests.length > 0);
  const canApprove =
    untrack(() => cacao.currentUser.role === 'admin') &&
    (isBatch || r?.status === 'pending');

  let account = $state<Account | ''>('');
  let grantId = $state('');
  let reason = $state('');
  let decline = $state(!canApprove);
  let busy = $state(false);
  let error = $state('');

  const batchTotalCents = $derived(
    (group?.requests ?? []).reduce((sum, item) => sum + item.quantity * item.unitCents, 0)
  );

  async function review(event: SubmitEvent) {
    event.preventDefault();
    if (busy || (!decline && !account)) return;
    busy = true;
    if (isBatch && group) {
      error = await save(
        (c) =>
          c.mutation(api.purchasing.approveBatch, {
            items: group.requests.map(ref),
            account: account as Account,
            grantId: grantId ? (grantId as Id<'grants'>) : undefined
          }),
        `Approved ${group.requests.length} requests`
      );
    } else if (r) {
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
    }
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal
  open
  {onclose}
  title={isBatch
    ? `Approve ${group?.requests.length} requests`
    : canApprove
      ? 'Review request'
      : 'Cancel request'}
>
  <form class="space-y-4 type-num" onsubmit={review}>
    {#if isBatch && group}
      <div class="space-y-1">
        <p class="type-title">
          {group.title} · {formatUSD(batchTotalCents / 100)}
        </p>
        <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
          Approves all {group.requests.length} pending items together and reserves their estimates.
        </p>
      </div>
      <Card variant="recessed" padding="md" class="max-h-48 space-y-1.5 overflow-auto">
        {#each group.requests as item (item._id)}
          <div class="flex items-center justify-between gap-2">
            <span class="type-body-sm truncate">
              {item.quantity} × {item.title} · {item.vendor}
            </span>
            <span class="type-label shrink-0">
              {formatUSD((item.quantity * item.unitCents) / 100)}
            </span>
          </div>
        {/each}
      </Card>
    {:else if r}
      <p class="type-title">
        {r.title} · {r.vendor} · {formatUSD(((toBuy(r) || r.quantity) * r.unitCents) / 100)}
      </p>
      {#if r.purpose}<p class="type-body">{r.purpose}</p>{/if}
    {/if}

    {#if decline && !isBatch && r}
      {#if r.ordered}<p class="type-body">Only the {toBuy(r)} units still to buy will be cancelled.</p>{/if}
      <M3Input label="Reason" bind:value={reason} required />
    {:else}
      <M3Select
        label="Which account covers this?"
        helper="Personal card purchases are paid back from this account."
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
      {#if canApprove && !isBatch}
        <button type="button" class="btn btn-secondary" onclick={() => (decline = !decline)}
          >{decline ? 'Back' : 'Decline'}</button
        >
      {/if}
      <button
        class={decline && !isBatch ? 'btn btn-danger' : 'btn btn-filled'}
        disabled={busy || ((!decline || isBatch) && !account)}
      >
        {#if isBatch && group}
          Approve all ({formatUSD(batchTotalCents / 100)})
        {:else if decline}
          {canApprove ? 'Confirm decline' : 'Cancel request'}
        {:else}
          Approve and reserve
        {/if}
      </button>
    </div>
  </form>
</M3Modal>
