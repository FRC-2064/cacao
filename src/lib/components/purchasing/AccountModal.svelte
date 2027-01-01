<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, M3Modal, M3Select } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { toBuy } from '$lib/finance/purchasing';
  import type { Account, PurchaseOrder, PurchaseRequest } from '$lib/types';
  import { api, ref, save, type Id } from './actions';

  let {
    request,
    order,
    onclose
  }: { request?: PurchaseRequest; order?: PurchaseOrder; onclose: () => void } = $props();

  // Keep what the mentor opened, so a change made meanwhile is refused rather than overwritten.
  const r = untrack(() => request);
  const o = untrack(() => order);
  const previous = (o?.account ?? r?.account) as Account;
  let account = $state<Account>(previous);
  let busy = $state(false);
  let error = $state('');

  const summary = o
    ? [o.vendor, o.reference, formatUSD(o.totalCents / 100)].filter(Boolean).join(' · ')
    : r
      ? `${toBuy(r)} × ${r.title} · ${formatUSD((toBuy(r) * r.unitCents) / 100)}`
      : '';
  const scope =
    o?.payment === 'personal'
      ? 'The repayment will come from this account.'
      : o
        ? 'The payment will come from this account.'
        : r?.ordered
          ? 'Only the units still to buy will move.'
          : 'Personal card purchases are paid back from this account.';

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || account === previous) return;
    busy = true;
    error = await save(
      (c) =>
        o
          ? c.mutation(api.purchasing.setOrderAccount, {
              id: o._id as Id<'purchaseOrders'>,
              previous,
              account
            })
          : c.mutation(api.purchasing.setRequestAccount, { ...ref(r!), account }),
      'Account changed to ' + ACCOUNT_META[account].label
    );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal open {onclose} title="Change account">
  <form class="space-y-4 type-num" onsubmit={submit}>
    <p class="type-title">{summary}</p>
    <M3Select
      label="Which account covers this?"
      helper={scope}
      bind:value={account}
      required
      options={cacao.accountConfigs.map((a) => ({
        value: a.account,
        label: ACCOUNT_META[a.account].label
      }))}
    />
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button class="btn btn-filled" disabled={busy || account === previous}>Save account</button>
    </div>
  </form>
</M3Modal>
