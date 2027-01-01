<script lang="ts">
  import { HandCoins, Plus, Receipt } from 'lucide-svelte';
  import { EmptyState, PageHeader, SectionHeader, SegmentedList, SegmentedRow, StatusText } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { formatDay } from '$lib/finance/dates';
  import { expenseCents, isOwed, owedByPerson, paidBackOn, payerName } from '$lib/finance/owed';
  import type { Expense, PurchaseOrder } from '$lib/types';
  import AddExpenseModal from '../expenses/AddExpenseModal.svelte';
  import CheckoutModal from '../purchasing/CheckoutModal.svelte';
  import PayBackModal from './PayBackModal.svelte';

  const admin = $derived(cacao.currentUser.role === 'admin');
  const viewer = $derived(cacao.currentUser.role === 'viewer');
  // Like the Expenses tab, never narrowed by season: a debt outlives the season it was made in.
  const groups = $derived(owedByPerson(cacao.expenses));
  const total = $derived(groups.reduce((n, g) => n + g.cents, 0));
  const orders = $derived(new Map(cacao.purchasing.orders.map((o) => [o._id, o])));
  const requests = $derived(new Map(cacao.purchasing.requests.map((r) => [r._id, r])));
  const paidBack = $derived(
    cacao.expenses
      .filter((e) => e.paymentMethod === 'personal_reimbursement' && e.status === 'reimbursed')
      .sort((a, b) => (paidBackOn(b) ?? '').localeCompare(paidBackOn(a) ?? ''))
  );

  let adding = $state(false);
  let repaying = $state<PurchaseOrder>();
  let repayingClaim = $state<Expense>();

  const orderHref = (e: Expense) => '/money?view=purchasing&order=' + e.purchaseOrderId;
  const hiddenName = 'Team member';

  function markPaidBack(e: Expense, order?: PurchaseOrder) {
    if (order) repaying = order;
    else repayingClaim = e;
  }
</script>

{#snippet amount(e: Expense)}
  <span class="type-title type-num">{formatUSD(expenseCents(e) / 100)}</span>
{/snippet}

{#snippet receipts(e: Expense)}
  {#if admin}
    {@const order = e.purchaseOrderId ? orders.get(e.purchaseOrderId) : undefined}
    {#if e.receiptCount || order?.documentation === 'linked' || order?.documentation === 'reconciled'}
      {@const filter = e.receiptCount ? 'expense=' + encodeURIComponent(e._id) : 'order=' + encodeURIComponent(order!._id)}
      <a class="btn btn-text btn-sm" href={`/money/receipts?${filter}&from=owed`}>
        <Receipt size={15} />
        {e.receiptCount === 1 ? 'View receipt' : e.receiptCount ? `Receipts (${e.receiptCount})` : 'View receipts'}
        <span class="sr-only"> for {e.title}</span>
      </a>
    {/if}
    {#if e.receiptUrl && /^https:\/\//i.test(e.receiptUrl)}
      <a class="btn btn-text btn-sm" href={e.receiptUrl} target="_blank" rel="noopener noreferrer">
        <Receipt size={15} /> External receipt<span class="sr-only"> for {e.title}</span>
      </a>
    {/if}
  {/if}
{/snippet}

<PageHeader
  title="Owed"
  stat={total ? `${formatUSD(total / 100)} to pay back` : 'Nothing to pay back'}
  compactMobile
>
  {#snippet actions()}
    {#if !viewer}
      <button type="button" class="btn btn-filled max-sm:!px-3" onclick={() => (adding = true)}>
        <Plus size={18} />
        <span>Reimbursement</span>
      </button>
    {/if}
  {/snippet}
</PageHeader>

<div class="space-y-6 type-num">
  {#each groups as group (group.name ?? '')}
    <section class="space-y-2.5">
      <SectionHeader
        title={group.name ?? hiddenName}
        subtitle={group.cents ? `${formatUSD(group.cents / 100)} owed` : 'Nothing approved yet'}
      />
      <SegmentedList ariaLabel={`Owed to ${group.name ?? hiddenName}`}>
        {#each group.items as e (e._id)}
          {@const order = e.purchaseOrderId ? orders.get(e.purchaseOrderId) : undefined}
          <SegmentedRow>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div class="min-w-0 flex-[1_1_14rem]">
                <p class="type-title break-words">{e.title}</p>
                <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                  {[e.vendor, e.date && formatDay(e.date)].filter(Boolean).join(' · ')}
                </p>
                {#if !isOwed(e)}
                  <StatusText tone="warning" label="Needs approval" />
                {:else if order?.payerChange}
                  <StatusText tone="warning" label="Payer change needs approval" />
                {/if}
              </div>
              <div class="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
                {@render amount(e)}
                {@render receipts(e)}
                {#if e.purchaseOrderId}
                  <a class="btn btn-text btn-sm" href={orderHref(e)}>View order</a>
                {/if}
                {#if admin && !isOwed(e)}
                  <button type="button" class="btn btn-tonal btn-sm" onclick={() => cacao.approveExpense(e._id)}>
                    Approve
                  </button>
                {:else if admin && !order?.payerChange && (order || !e.purchaseOrderId)}
                  <button type="button" class="btn btn-tonal btn-sm" onclick={() => markPaidBack(e, order)}>
                    <HandCoins size={15} />
                    <span>Mark paid back</span>
                  </button>
                {/if}
              </div>
            </div>
          </SegmentedRow>
        {/each}
      </SegmentedList>
    </section>
  {:else}
    <EmptyState
      icon={HandCoins}
      title="Nobody is owed money"
      description="Purchases made on a personal card appear here until they are paid back."
    />
  {/each}

  {#if paidBack.length}
    <section class="space-y-2.5">
      <SectionHeader title="Paid back" />
      <SegmentedList ariaLabel="Paid back">
        {#each paidBack as e (e._id)}
          <SegmentedRow
            title={e.title}
            subtitle={[payerName(e), e.vendor, `Paid back ${formatDay(paidBackOn(e))}`].filter(Boolean).join(' · ')}
          >
            {#snippet trailing()}
              <div class="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                {@render amount(e)}
                {@render receipts(e)}
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    </section>
  {/if}
</div>

{#if adding && !viewer}
  <AddExpenseModal open onclose={() => (adding = false)} />
{/if}
{#if repaying && admin}
  <CheckoutModal
    order={repaying}
    items={repaying.lines.map((l) => requests.get(l.requestId)!)}
    onclose={() => (repaying = undefined)}
    onsaved={() => (repaying = undefined)}
  />
{/if}
{#if repayingClaim && admin}
  <PayBackModal expense={repayingClaim} onclose={() => (repayingClaim = undefined)} />
{/if}
