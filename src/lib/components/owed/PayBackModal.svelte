<script lang="ts">
  import { untrack } from 'svelte';
  import { M3Input, M3Modal, M3Select } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { todayISO } from '$lib/finance/dates';
  import { expenseCents, payerName } from '$lib/finance/owed';
  import type { Account, Expense } from '$lib/types';

  let { expense, onclose }: { expense: Expense; onclose: () => void } = $props();

  const claim = untrack(() => expense);
  // Only an account someone already picked is filled in. Otherwise the mentor says which one paid.
  let account = $state(claim.account && claim.account !== 'none' ? claim.account : '');
  let date = $state(todayISO());
  let busy = $state(false);

  const accounts = [
    { value: '', label: 'Choose an account' },
    ...Object.entries(ACCOUNT_META).map(([value, meta]) => ({ value, label: meta.label }))
  ];

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !account || !date) return;
    busy = true;
    const ok = await cacao.reimburseExpense(claim._id, account as Account, date);
    busy = false;
    if (ok) onclose();
  }
</script>

<M3Modal
  open
  {onclose}
  title={`Pay back ${payerName(claim) ?? 'this purchase'}`}
  description={[claim.title, claim.vendor].filter(Boolean).join(' · ')}
  maxWidth="md"
>
  <form onsubmit={submit} class="space-y-4 type-num">
    <M3Select label="Paid from" options={accounts} bind:value={account} required />
    <M3Input
      label="Repayment date"
      type="date"
      max={todayISO()}
      bind:value={date}
      helper="The day the money left the account. Replaces the purchase date."
      required
    />
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button class="btn btn-filled" disabled={busy || !account || !date}>
        Mark paid back {formatUSD(expenseCents(claim) / 100)}
      </button>
    </div>
  </form>
</M3Modal>
