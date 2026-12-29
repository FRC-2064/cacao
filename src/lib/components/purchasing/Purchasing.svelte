<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    Banner,
    EmptyState,
    FilterBar,
    M3Select,
    PageHeader,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    StatusPill,
    Switch
  } from '@frc2064/ui';
  import { PackageCheck, Plus, ShoppingCart } from 'lucide-svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ACCOUNT_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { todayISO } from '$lib/finance/dates';
  import { buyingGroups, reservations, toBuy } from '$lib/finance/purchasing';
  import type { PurchaseRequest, PurchaseOrder, PurchaseLine } from '$lib/types';
  import RequestModal from './RequestModal.svelte';
  import ReviewModal from './ReviewModal.svelte';
  import CheckoutModal from './CheckoutModal.svelte';
  import ReceiveModal from './ReceiveModal.svelte';
  import { api, ref, save } from './actions';

  const admin = $derived(cacao.currentUser.role === 'admin');
  const viewer = $derived(cacao.currentUser.role === 'viewer');
  const data = $derived(cacao.purchasing);
  const requests = $derived(new Map(data.requests.map((r) => [r._id, r])));
  const requestOrders = $derived.by(() => {
    const byRequest = new Map<string, PurchaseOrder[]>();
    for (const order of data.orders) {
      for (const line of order.lines) {
        const group = byRequest.get(line.requestId) ?? [];
        group.push(order);
        byRequest.set(line.requestId, group);
      }
    }
    return byRequest;
  });
  const focusedOrder = $derived(page.url.searchParams.get('order'));
  const focusedRequest = $derived(focusedOrder ? null : page.url.searchParams.get('request'));
  const focusedBuy = $derived(focusedOrder || focusedRequest ? null : page.url.searchParams.get('buy'));
  const focus = $derived(focusedOrder || focusedRequest || focusedBuy);
  let tab = $derived(
    focusedOrder ? 'orders' : focusedBuy ? 'buy' : focusedRequest ? 'requests' : 'requests'
  );
  let search = $state('');
  let mine = $state(false);
  let history = $state(false);
  let missingReceipts = $state(false);
  let edit = $state<PurchaseRequest | 'new'>();
  let review = $state<PurchaseRequest>();
  let checkout = $state<{ items: PurchaseRequest[]; order?: PurchaseOrder }>();
  let receiving = $state<{ request: PurchaseRequest; line: PurchaseLine }>();
  let error = $state('');
  let busy = $state(false);

  const query = $derived(search.toLowerCase().trim());
  const selected = $derived(cacao.seasons.find((s) => s.label === cacao.selectedSeason)?._id);
  const seasonRequests = $derived(data.requests.filter((r) => !selected || selected === r.seasonId));
  const seasonOrders = $derived(data.orders.filter((o) => !selected || selected === o.seasonId));
  const reserved = $derived(
    Object.values(reservations({ requests: seasonRequests, orders: seasonOrders })).reduce(
      (sum, n) => sum + n,
      0
    )
  );
  const open = (r: PurchaseRequest) => r.status === 'pending' || toBuy(r) > 0 || r.received < r.ordered;
  const outstanding = (o: PurchaseOrder) => o.lines.reduce((n, l) => n + l.quantity - l.received, 0);
  const needsPayment = (o: PurchaseOrder) => o.payment === 'personal' || o.payment === 'unpaid';
  const missingReceipt = (o: PurchaseOrder) => admin && o.documentation === 'missing';
  const orderOpen = (o: PurchaseOrder) =>
    outstanding(o) > 0 || needsPayment(o) || missingReceipt(o);
  const matching = $derived(
    seasonRequests
      .filter(
        (r) =>
          (!mine || r.mine) &&
          [r.vendor, r.title, r.partNumber, r.subsystem, r.requesterName]
            .join(' ')
            .toLowerCase()
            .includes(query)
      )
      .sort((a, b) => a.neededBy.localeCompare(b.neededBy))
  );
  const shown = $derived(
    focusedRequest
      ? data.requests.filter((r) => r._id === focusedRequest)
      : matching.filter((r) => history || open(r))
  );
  const groups = $derived.by(() => {
    if (focusedBuy) {
      const all = [...data.requests].sort((a, b) => a.neededBy.localeCompare(b.neededBy));
      return buyingGroups(all).filter((g) => g.some((r) => r._id === focusedBuy));
    }
    return buyingGroups(matching);
  });
  const matchingIds = $derived(new Set(matching.map((r) => r._id)));
  const orders = $derived(
    (focusedOrder ? data.orders : seasonOrders).filter((o) =>
      focusedOrder
        ? focusedOrder === o._id
        : (!(admin && missingReceipts) || missingReceipt(o)) &&
          (history || orderOpen(o)) &&
          (o.lines.some((l) => matchingIds.has(l.requestId)) ||
            (!mine && !!query && o.reference?.toLowerCase().includes(query)))
    )
  );
  const filters = $derived([
    { value: 'requests', label: 'Requests', count: seasonRequests.filter(open).length },
    { value: 'buy', label: 'To buy', count: seasonRequests.filter((r) => toBuy(r)).length },
    {
      value: 'orders',
      label: 'Orders',
      count: seasonOrders.filter(orderOpen).length
    }
  ]);

  async function claim(r: PurchaseRequest) {
    if (busy) return;
    if (
      r.claimed &&
      !r.claimedByMe &&
      !confirm('Release this buyer’s claim? Check with them first to prevent duplicate orders.')
    )
      return;
    busy = true;
    error = await save(
      (c) => c.mutation(api.purchasing.claim, { ...ref(r), release: r.claimed }),
      r.claimed ? 'Claim released' : 'Assigned to you'
    );
    busy = false;
  }
</script>

<PageHeader
  title="Purchasing"
  stat={formatUSD(reserved / 100) + ' reserved · ' + (selected ? cacao.selectedSeason : 'All seasons')}
>
  {#snippet actions()}
    {#if cacao.expenses.some((e) => !e.purchaseOrderId && ['pending_approval', 'approved'].includes(e.status))}
      <a class="btn btn-text" href="/money">Older requests</a>
    {/if}
    {#if !focus}
      <button class="btn btn-filled" disabled={viewer} onclick={() => (edit = 'new')}>
        <Plus size={18} /> New request
      </button>
    {/if}
  {/snippet}
</PageHeader>

<div class="space-y-5 type-num">
  {#if focus}
    <a class="btn btn-tonal" href="/money?view=purchasing">All purchases</a>
  {:else}
    <FilterBar
      options={filters}
      bind:value={tab}
      showSearch
      bind:search
      searchPlaceholder="Find a part or vendor"
    />
    <div class="flex flex-wrap items-center gap-4">
      <M3Select
        label="Season"
        compact
        bind:value={cacao.selectedSeason}
        options={[
          { value: 'all', label: 'All seasons' },
          ...cacao.seasons.map((s) => ({ value: s.label, label: s.label }))
        ]}
      />
      {#if !viewer}<Switch label="My requests" bind:checked={mine} />{/if}
      {#if tab !== 'buy'}<Switch label="Include closed" bind:checked={history} />{/if}
      {#if admin && tab === 'orders'}
        <Switch label="Missing receipts" bind:checked={missingReceipts} />
      {/if}
    </div>
  {/if}
  {#if error}<Banner tone="error" dismissible ondismiss={() => (error = '')}>{error}</Banner>{/if}

  {#if tab === 'requests'}
    {#if shown.length}
      <SegmentedList ariaLabel="Purchase requests">
        {#each shown as r (r._id)}
          <SegmentedRow>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                {#if r.status === 'pending'}<StatusPill tone="warning" size="sm">Needs review</StatusPill>
                {:else if r.status === 'declined'}<StatusPill tone="error" size="sm">Declined</StatusPill>
                {:else if r.status === 'cancelled'}<StatusPill tone="neutral" size="sm"
                    >{r.ordered ? 'Remainder cancelled' : 'Cancelled'}</StatusPill
                  >
                {:else if toBuy(r)}<StatusPill tone="primary" size="sm">{toBuy(r)} to buy</StatusPill>
                {:else if r.received === r.quantity}<StatusPill tone="success" size="sm">Received</StatusPill>
                {:else}<StatusPill tone="info" size="sm">Ordered</StatusPill>{/if}
                <p class="type-title">
                  {r.quantity} × {r.title} · {formatUSD((r.quantity * r.unitCents) / 100)}
                </p>
                <p class="type-body">
                  {[r.vendor, r.partNumber, r.subsystem, r.requesterName].filter(Boolean).join(' · ')}
                </p>
                <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                  Needed by {r.neededBy}{open(r) && r.neededBy < todayISO() ? ' · Overdue' : ''}
                  {#if r.ordered}
                    · {r.received} of {r.ordered} ordered units received{/if}
                </p>
                {#if r.purpose}<p class="type-body">{r.purpose}</p>{/if}
                {#if r.reason}<p class="type-body">{r.reason}</p>{/if}
              </div>
              <div class="flex flex-wrap items-center gap-2">
                {#if focusedRequest && toBuy(r)}
                  <a class="btn btn-tonal btn-sm" href={'/money?view=purchasing&buy=' + r._id}>To buy</a>
                {/if}
                {#each requestOrders.get(r._id) ?? [] as order, i (order._id)}
                  <a class="btn btn-tonal btn-sm" href={'/money?view=purchasing&order=' + order._id}>
                    {order.reference || 'View order' + (i ? ' ' + (i + 1) : '')}
                  </a>
                {/each}
                {#if r.itemLink}<a
                    class="btn btn-text btn-sm"
                    href={r.itemLink}
                    target="_blank"
                    rel="noopener noreferrer">Product</a
                  >{/if}
                {#if r.mine && r.status === 'pending' && !viewer}
                  <button class="btn btn-secondary btn-sm" onclick={() => (edit = r)}>Edit</button>
                  {#if !admin}<button class="btn btn-text btn-sm" onclick={() => (review = r)}
                      >Withdraw</button
                    >{/if}
                {/if}
                {#if admin && r.status === 'pending'}
                  <button class="btn btn-tonal" onclick={() => (review = r)}>Review</button>
                {:else if admin && toBuy(r)}
                  <button class="btn btn-text btn-sm" onclick={() => (review = r)}>Cancel remaining</button>
                {/if}
              </div>
            </div>
          </SegmentedRow>
        {/each}
      </SegmentedList>
    {:else}
      <EmptyState
        icon={ShoppingCart}
        title={focusedRequest ? 'Request not found' : 'No matching requests'}
        description={focusedRequest
          ? 'This purchase request may have been removed or is no longer available.'
          : 'New team purchases start here. Older requests and reimbursements stay in Expenses.'}
      />
    {/if}
  {:else if tab === 'buy'}
    {#each groups as group (group[0]._id)}
      {@const first = group[0]}
      {@const claimed = group.filter((r) => r.claimedByMe)}
      <section class="space-y-3">
        <SectionHeader
          title={first.vendor}
          subtitle={[
            ACCOUNT_META[first.account!].label,
            EXPENSE_CATEGORY_META[first.category].label,
            cacao.grants.find((g) => g._id === first.grantId)?.title,
            cacao.seasons.find((s) => s._id === first.seasonId)?.label,
            formatUSD(group.reduce((n, r) => n + toBuy(r) * r.unitCents, 0) / 100)
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <SegmentedList ariaLabel={first.vendor}>
          {#each group as r (r._id)}
            <SegmentedRow>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="min-w-0 [overflow-wrap:anywhere]">
                  {#if focusedBuy === r._id && group.length > 1}
                    <div class="mb-1">
                      <StatusPill tone="primary" size="sm">Selected item</StatusPill>
                    </div>
                  {/if}
                  <p class="type-title">
                    {toBuy(r)} × {r.title} · {formatUSD((toBuy(r) * r.unitCents) / 100)}
                  </p>
                  <p class="type-body-sm">
                    {[r.partNumber, r.subsystem, r.requesterName, 'Due ' + r.neededBy]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {#if r.claimed}<p class="type-label">
                      Buyer · {r.claimedByMe ? 'You' : (r.buyerName ?? 'Assigned')}
                    </p>{/if}
                </div>
                <div class="flex flex-wrap gap-2">
                  {#if r.itemLink}<a
                      href={r.itemLink}
                      class="btn btn-text"
                      target="_blank"
                      rel="noopener noreferrer">Product</a
                    >{/if}
                  {#if admin}
                    <button class="btn btn-secondary" disabled={busy} onclick={() => claim(r)}
                      >{r.claimed ? (r.claimedByMe ? 'Release' : 'Release buyer') : 'Claim'}</button
                    >
                  {/if}
                </div>
              </div>
            </SegmentedRow>
          {/each}
          {#snippet footerAction()}
            {#if admin && claimed.length}
              <button class="btn btn-surface w-full" onclick={() => (checkout = { items: claimed })}>
                <ShoppingCart size={16} /> Record order for my claims ({claimed.length})
              </button>
            {/if}
          {/snippet}
        </SegmentedList>
      </section>
    {:else}
      <EmptyState
        icon={ShoppingCart}
        title={focusedBuy ? 'Nothing left to buy for this request' : 'Nothing to buy'}
        description={focusedBuy
          ? 'This item may already be ordered, cancelled, or awaiting review.'
          : 'Approved requests appear here, grouped by vendor and funding.'}
      />
    {/each}
  {:else}
    {#each orders as o (o._id)}
      <section class="space-y-3">
        <SectionHeader
          title={[o.vendor, o.reference, formatUSD(o.totalCents / 100)].filter(Boolean).join(' · ')}
          subtitle={[o.buyerName, o.expected && 'Expected ' + o.expected, ACCOUNT_META[o.account].label]
            .filter(Boolean)
            .join(' · ')}
        />
        <div class="flex flex-wrap items-center gap-2">
          <StatusPill tone={outstanding(o) ? 'info' : 'success'}
            >{outstanding(o)
              ? outstanding(o) + ' outstanding'
              : o.cancelledCents
                ? 'Closed with cancellations'
                : 'Received'}</StatusPill
          >
          <StatusPill tone={o.payment === 'paid' ? 'success' : 'warning'}
            >{o.payment === 'paid'
              ? 'Paid'
              : o.payment === 'personal'
                ? 'Reimbursement due'
                : o.payment === 'void'
                  ? 'Voided'
                  : 'Unpaid'}</StatusPill
          >
          {#if admin && o.documentation}
            <StatusPill
              tone={o.documentation === 'reconciled'
                ? 'success'
                : o.documentation === 'linked'
                  ? 'info'
                  : 'warning'}
              >{o.documentation === 'reconciled'
                ? 'Reconciled'
                : o.documentation === 'linked'
                  ? 'Receipt linked'
                  : 'Missing receipt'}</StatusPill
            >
          {/if}
          {#if admin && o.payment !== 'void'}
            <button
              type="button"
              class={o.payment === 'paid' ? 'btn btn-secondary' : 'btn btn-tonal'}
              onclick={() => (checkout = { order: o, items: o.lines.map((l) => requests.get(l.requestId)!) })}
            >
              {o.payment === 'paid'
                ? 'Correct payment'
                : o.payment === 'personal'
                  ? 'Record repayment'
                  : 'Record payment'}
            </button>
          {/if}
          {#if admin && o.documentation === 'missing'}
            <a class="btn btn-tonal" href={'/money/receipts?forOrder=' + o._id}>Add receipt</a>
          {:else if admin && (o.documentation === 'linked' || o.documentation === 'reconciled')}
            <a
              class="btn btn-text"
              href={o.payment === 'paid' && o.expenseId
                ? '/money/receipts?expense=' + o.expenseId
                : '/money/receipts?order=' + o._id}>Receipts</a
            >
          {/if}
          {#if o.expenseId}
            <a class="btn btn-text" href={'/money?expense=' + o.expenseId}>Expense</a>
          {/if}
        </div>
        <SegmentedList ariaLabel={'Items from ' + o.vendor}>
          {#each o.lines as l (l._id)}
            {@const r = requests.get(l.requestId)!}
            <SegmentedRow>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="min-w-0 [overflow-wrap:anywhere]">
                  <p class="type-title">
                    {r.title} · {l.received} of {l.quantity} received{l.cancelled
                      ? ' · ' + l.cancelled + ' cancelled'
                      : ''}
                  </p>
                  <p class="type-body-sm">
                    {[r.partNumber, r.subsystem, r.requesterName, 'Due ' + r.neededBy]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {#if !viewer && l.quantity && (admin || l.received < l.quantity)}
                  <button class="btn btn-tonal" onclick={() => (receiving = { request: r, line: l })}>
                    <PackageCheck size={16} />
                    {l.received === l.quantity ? 'Correct' : 'Check in'}
                  </button>
                {/if}
              </div>
            </SegmentedRow>
          {/each}
        </SegmentedList>
      </section>
    {:else}
      <EmptyState
        icon={PackageCheck}
        title={focusedOrder
          ? 'Order not found'
          : admin && missingReceipts
            ? 'No orders missing receipts'
            : 'No matching orders'}
        description={focusedOrder
          ? 'This purchase order may have been removed or is no longer available.'
          : admin && missingReceipts
            ? 'Every matching order in this view has a linked receipt or confirmation.'
            : 'Include closed orders to find completed deliveries.'}
      />
    {/each}
  {/if}
</div>

{#if edit && !viewer}
  <RequestModal
    request={edit === 'new' ? undefined : edit}
    onclose={() => (edit = undefined)}
    onsaved={() => {
      edit = undefined;
      tab = 'requests';
      search = '';
    }}
  />
{/if}
{#if review && !viewer}<ReviewModal request={review} onclose={() => (review = undefined)} />{/if}
{#if checkout && admin}
  <CheckoutModal
    {...checkout}
    onclose={() => (checkout = undefined)}
    onsaved={(orderId) => {
      checkout = undefined;
      if (focusedOrder) return;
      if (focusedBuy && orderId) {
        void goto('/money?view=purchasing&order=' + orderId, {
          replaceState: true,
          noScroll: true
        });
        return;
      }
      tab = 'orders';
      search = '';
      mine = false;
      missingReceipts = false;
      history = true;
    }}
  />
{/if}
{#if receiving && !viewer}<ReceiveModal {...receiving} onclose={() => (receiving = undefined)} />{/if}
