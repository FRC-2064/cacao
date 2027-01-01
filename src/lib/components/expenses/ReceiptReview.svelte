<script lang="ts">
  import { untrack, onMount } from 'svelte';
  import { ConvexError } from 'convex/values';
  import type { FunctionArgs, FunctionReturnType } from 'convex/server';
  import { api } from '../../../../convex/_generated/api';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import { getConvexClient } from '$lib/convex/client';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type {
    ReceiptSummary,
    ExpenseCategory,
    ExpenseAccount,
    PurchaseOrder
  } from '$lib/types';
  import { buildLedger } from '$lib/finance/ledger';
  import { ACCOUNT_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD, parseMoneyInput } from '$lib/finance/currency';
  import { seasonForDate } from '$lib/finance/dates';
  import {
    uploadReceiptToStorage,
    downloadReceiptOriginal,
    fetchReceiptOriginal,
    openReceiptPreview
  } from '$lib/receipts/client';
  import {
    findMatchingCheckoutOrder,
    hasConflictingReference,
    matchOrderReceipt,
    normalizeReference,
    rankOrdersForReceipt,
    vendorsMatch
  } from '$lib/receipts/orderMatch';
  import ReceiptPrivacy from './ReceiptPrivacy.svelte';
  import { M3Modal, M3Select, M3Input, Banner, Card, StatusPill } from '@frc2064/ui';
  import { Download, Eye, Trash2 } from 'lucide-svelte';

  let {
    receipt,
    onclose,
    forOrder,
    onattached
  }: {
    receipt: ReceiptSummary;
    onclose: () => void;
    forOrder?: PurchaseOrder;
    onattached?: (receipt: ReceiptSummary) => void;
  } = $props();

  const r = untrack(() => receipt);
  const id = r._id as Id<'receipts'>;
  const isUpload = r.source === 'upload';

  let open = $state(true);
  let detail = $state<FunctionReturnType<typeof api.receipts.detail>>();
  let target = $state('');
  let mode = $state<'attach' | 'purchase' | 'order'>('attach');
  let account = $state<ExpenseAccount | ''>('');
  let date = $state(r.date);
  let amount = $state<string | number>(r.total !== undefined ? r.total.toFixed(2) : '');
  let order = $state(r.orderNumber ?? '');
  let expectedDeliveryDate = $state(r.expectedDeliveryDate ?? '');
  let title = $state(r.suggestedTitle ?? '');
  let vendor = $state(r.vendor);
  let category = $state<ExpenseCategory>('uncategorized');
  let season = $state(
    untrack(() => cacao.seasons.find((s) => s.label === seasonForDate(r.date))?._id ?? '')
  );
  let busy = $state(false);
  let error = $state('');

  const client = getConvexClient();

  const targetOrder = $derived(
    forOrder
      ? (cacao.purchasing.orders.find((o) => o._id === forOrder._id) ?? forOrder)
      : undefined
  );
  const targetOrderMatch = $derived(
    targetOrder ? matchOrderReceipt(targetOrder, r) : undefined
  );

  const ledger = $derived(
    buildLedger({
      expenses: cacao.expenses,
      deposits: [],
      hcbTransactions: cacao.hcbTransactions,
      season: 'all'
    })
  );
  const openOrders = $derived(
    r.shipping
      ? []
      : cacao.purchasing.orders.filter((o) => o.payment === 'unpaid' || o.payment === 'personal')
  );
  const openOrderIds = $derived(new Set(openOrders.map((o) => o._id)));
  const expenses = $derived(
    cacao.expenses.filter(
      (e) => e.status !== 'rejected' && (!e.purchaseOrderId || !openOrderIds.has(e.purchaseOrderId))
    )
  );
  const bank = $derived(ledger.entries.filter((e) => e.direction === 'out' && e.hcbTransaction));
  const reconciled = $derived(
    new Map(
      ledger.entries
        .filter((e) => e.expense && e.hcbTransactionId)
        .map((e) => [e.expense!._id, e.hcbTransactionId!])
    )
  );
  const selectedExpense = $derived(expenses.find((e) => 'expense/' + e._id === target));
  const selectedExpenseOrder = $derived(
    selectedExpense?.purchaseOrderId
      ? cacao.purchasing.orders.find(
          (o) => o._id === selectedExpense.purchaseOrderId && o.payment !== 'void'
        )
      : undefined
  );
  const canPurchase = $derived(
    selectedExpense?.status === 'approved' &&
      !selectedExpense.purchaseOrderId &&
      selectedExpense.currency === 'USD' &&
      selectedExpense.paymentMethod !== 'personal_reimbursement' &&
      !r.shipping
  );
  const selectedOrder = $derived(openOrders.find((o) => 'order/' + o._id === target));
  const canSettleOrder = $derived(selectedOrder?.payment === 'unpaid' && !r.shipping);
  const isSettlingOrder = $derived(Boolean(canSettleOrder && mode === 'order'));
  const purchase = $derived(
    isSettlingOrder || target === 'create' || (canPurchase && mode === 'purchase')
  );

  const duplicateCheckoutOrder = $derived(
    target === 'create'
      ? findMatchingCheckoutOrder(cacao.purchasing.orders, { vendor, orderNumber: order })
      : undefined
  );
  const suggestedCheckoutOrder = $derived.by(() => {
    if (target !== 'create' || duplicateCheckoutOrder || r.shipping) return undefined;
    const top = rankOrdersForReceipt(r, cacao.purchasing.orders)[0];
    return top && top.match.score >= 60 ? top : undefined;
  });
  const existingPaidExpenseForOrder = $derived.by(() => {
    if (!isSettlingOrder || !selectedOrder?.reference) return undefined;
    const orderRef = normalizeReference(selectedOrder.reference);
    if (!orderRef) return undefined;
    return cacao.expenses.find(
      (e) =>
        ['purchased', 'reimbursed'].includes(e.status) &&
        vendorsMatch(e.vendor, selectedOrder.vendor) &&
        normalizeReference(e.orderNumber) === orderRef
    );
  });

  const linkedOrder = $derived(
    r.purchaseOrderId
      ? cacao.purchasing.orders.find((o) => o._id === r.purchaseOrderId)
      : undefined
  );
  const linkedExpense = $derived(
    r.expenseId ? cacao.expenses.find((e) => e._id === r.expenseId) : undefined
  );
  const linkedDeposit = $derived(
    r.depositId ? cacao.incomeDeposits.find((d) => d._id === r.depositId) : undefined
  );
  const linkedBank = $derived(
    r.hcbTransactionId
      ? cacao.hcbTransactions.find((t) => t.id === r.hcbTransactionId)
      : undefined
  );

  function orderLabel(o: PurchaseOrder) {
    const prefix =
      o.payment === 'personal'
        ? 'Personal order'
        : o.payment === 'paid'
          ? 'Paid order'
          : 'Unpaid order';
    return [prefix, o.vendor, o.reference, formatUSD(o.totalCents / 100)]
      .filter(Boolean)
      .join(' · ');
  }

  function targetValueForOrder(o: PurchaseOrder): string | undefined {
    if (o.payment === 'unpaid' || o.payment === 'personal') return 'order/' + o._id;
    if (o.expenseId && expenses.some((e) => e._id === o.expenseId)) return 'expense/' + o.expenseId;
    return undefined;
  }

  function rankRecord(name: string, total: number, day: string, orderNumber?: string) {
    if (hasConflictingReference(orderNumber, r.orderNumber)) return 0;
    const vendorMatch = vendorsMatch(name, r.vendor);
    if (!vendorMatch) return 0;
    const refA = normalizeReference(orderNumber);
    const refB = normalizeReference(r.orderNumber);
    if (refA && refB && refA === refB) return 90;
    return r.total !== undefined &&
      total === r.total &&
      Math.abs(Date.parse(day) - Date.parse(r.date)) <= 7 * 86400000
      ? 70
      : 0;
  }

  const options = $derived.by(() => {
    const previous = detail?.matches ?? [];
    const choices = [
      ...openOrders.map((o) => {
        const match = matchOrderReceipt(o, r);
        const prevHit = Boolean(o.expenseId && previous.some((p) => p.expenseId === o.expenseId));
        return {
          value: 'order/' + o._id,
          label: orderLabel(o),
          score: prevHit ? 120 : match.score
        };
      }),
      ...expenses.map((e) => ({
        value: 'expense/' + e._id,
        label: `${e.vendor} · ${e.title} · ${formatUSD(e.finalPaidAmount ?? e.amount)}`,
        score: previous.some(
          (p) => p.expenseId === e._id || (p.bankId && p.bankId === reconciled.get(e._id))
        )
          ? 120
          : rankRecord(
              e.vendor,
              e.finalPaidAmount ?? e.amount,
              e.date || new Date(e.createdAt).toISOString().slice(0, 10),
              e.orderNumber
            )
      })),
      ...bank.map((e) => ({
        value: 'bank/' + e.hcbTransaction!.id,
        label: `Bank charge · ${e.title} · ${formatUSD(e.amount)} · ${e.date}`,
        score: previous.some((p) => p.bankId === e.hcbTransaction!.id)
          ? 120
          : rankRecord(e.title, e.amount, e.date)
      }))
    ];
    choices.sort((a, b) => b.score - a.score);
    return [
      { value: '', label: 'Choose a match' },
      ...choices.map((c) => ({
        value: c.value,
        label: (c.score >= 50 ? 'Suggested · ' : '') + c.label
      })),
      ...(r.shipping ? [] : [{ value: 'create', label: 'Create a new expense' }])
    ];
  });

  onMount(() =>
    client?.onUpdate(
      api.receipts.detail,
      { id },
      (d) => {
        detail = d;
      },
      () => {
        error = 'Could not load the receipt.';
      }
    )
  );

  let reviewing = $state<File>();

  async function prepareTeamCopy() {
    busy = true;
    error = '';
    try {
      const { blob } = await fetchReceiptOriginal(id);
      reviewing = new File([blob], detail?.originalName ?? 'receipt', { type: blob.type });
    } catch {
      error = 'Could not prepare the receipt for review.';
    } finally {
      busy = false;
    }
  }

  async function setTeamCopy(file: File | null) {
    reviewing = undefined;
    if (!client || !confirm(file
      ? 'Share this reviewed copy with all approved students and mentors? They can save a copy.'
      : 'Stop sharing this receipt? Previously saved copies cannot be recalled.')) return;
    busy = true;
    error = '';
    try {
      const copy = file ? (await uploadReceiptToStorage(file)).storageId as Id<'_storage'> : null;
      await client.mutation(api.receipts.setTeamCopy, { id, copy });
      cacao.showToast(copy ? 'Team copy shared' : 'Team copy removed');
    } catch {
      error = 'Could not change sharing. Check your connection and try again.';
    } finally {
      busy = false;
    }
  }

  async function viewOriginal() {
    busy = true;
    error = '';
    try {
      await openReceiptPreview(id, detail?.originalName ?? r.originalName ?? 'receipt.pdf');
    } catch {
      error = 'Could not open the receipt file. Check your connection and mentor access.';
    } finally {
      busy = false;
    }
  }

  async function download(index?: number) {
    busy = true;
    error = '';
    try {
      if (index === undefined) {
        await downloadReceiptOriginal(id, detail?.originalName ?? r.originalName ?? 'receipt.eml');
      } else {
        const { blob } = await fetchReceiptOriginal(id);
        const { default: PostalMime } = await import('postal-mime');
        const part = (await PostalMime.parse(await blob.arrayBuffer())).attachments[index];
        if (!part || typeof part.content === 'string') throw new Error();
        const file = new Blob([Uint8Array.from(new Uint8Array(part.content))], {
          type: 'application/octet-stream'
        });
        const name = part.filename || 'attachment';
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      error = 'Download failed. Check your connection and mentor access.';
    } finally {
      busy = false;
    }
  }

  async function removeUpload() {
    if (!client || busy || !isUpload) return;
    if (!confirm(`Delete uploaded receipt "${r.originalName ?? r.subject}"?`)) return;
    busy = true;
    error = '';
    try {
      await client.mutation(api.receipts.remove, { id });
      cacao.showToast('Uploaded receipt deleted', 'info');
      onclose();
    } catch (e) {
      error = e instanceof ConvexError ? String(e.data) : 'Could not delete this receipt.';
    } finally {
      busy = false;
    }
  }

  function selectExistingOrder(o: PurchaseOrder) {
    const nextTarget = targetValueForOrder(o);
    if (!nextTarget) return;
    target = nextTarget;
    mode = 'attach';
    account = '';
    error = '';
  }

  async function attachToTargetOrder() {
    if (!client || busy || !targetOrder) return;
    if (targetOrder.payment === 'void') {
      error = 'Receipts cannot be attached to a voided order.';
      return;
    }
    if (r.shipping) {
      error = 'Shipping notices cannot be attached as order proof.';
      return;
    }
    busy = true;
    error = '';
    try {
      await client.mutation(api.receipts.review, {
        id,
        decision: { kind: 'document', orderId: targetOrder._id as Id<'purchaseOrders'> }
      });
      cacao.showToast('Receipt attached to order');
      onattached?.(r);
      onclose();
    } catch (e) {
      error =
        e instanceof ConvexError ? String(e.data) : 'Could not attach this receipt to the order.';
    } finally {
      busy = false;
    }
  }

  async function submit(dismiss = false) {
    if (!client || busy) return;
    error = '';
    let decision: FunctionArgs<typeof api.receipts.review>['decision'];
    if (dismiss) {
      decision = { kind: 'dismiss' };
    } else if (selectedOrder) {
      if (isSettlingOrder) {
        if (existingPaidExpenseForOrder) {
          error = 'This vendor order already has an expense. Link it in Purchasing instead.';
          return;
        }
        const parsedAmount = parseMoneyInput(amount);
        if (parsedAmount === undefined || parsedAmount <= 0 || !date) {
          error = 'Enter a valid USD amount and purchase date.';
          return;
        }
        decision = {
          kind: 'order',
          orderId: selectedOrder._id as Id<'purchaseOrders'>,
          cents: Math.round(parsedAmount * 100),
          date
        };
      } else {
        decision = {
          kind: 'document',
          orderId: selectedOrder._id as Id<'purchaseOrders'>
        };
      }
    } else if (purchase) {
      if (target === 'create' && duplicateCheckoutOrder) {
        error =
          'This checkout is already in Purchasing. Select its order or linked expense instead.';
        return;
      }
      const parsedAmount = parseMoneyInput(amount);
      if (!account || parsedAmount === undefined || parsedAmount <= 0) {
        error = 'Choose a paying account and enter a valid USD amount.';
        return;
      }
      const paid = {
        account,
        total: parsedAmount,
        date,
        orderNumber: order.trim() || undefined,
        expectedDeliveryDate: expectedDeliveryDate || undefined
      };
      if (target === 'create') {
        decision = {
          ...paid,
          kind: 'create',
          title,
          vendor,
          category,
          seasonId: season as Id<'seasons'>
        };
      } else if (selectedExpense) {
        decision = { ...paid, kind: 'purchase', expenseId: selectedExpense._id as Id<'expenses'> };
      } else return;
    } else if (selectedExpense) {
      if (selectedExpenseOrder && !r.shipping) {
        decision = {
          kind: 'document',
          orderId: selectedExpenseOrder._id as Id<'purchaseOrders'>
        };
      } else {
        decision = { kind: 'attach', expenseId: selectedExpense._id as Id<'expenses'> };
      }
    } else if (target.startsWith('bank/')) {
      decision = { kind: 'bank', transactionId: target.slice(5) };
    } else return;

    busy = true;
    try {
      await client.mutation(api.receipts.review, { id, decision });
      cacao.showToast(
        dismiss
          ? 'Receipt dismissed'
          : decision.kind === 'document'
            ? 'Receipt attached to order'
            : 'Receipt linked'
      );
      if (decision.kind === 'document') onattached?.(r);
      onclose();
    } catch (e) {
      error =
        e instanceof ConvexError ? String(e.data) : 'Could not save the review. Please try again.';
    } finally {
      busy = false;
    }
  }
</script>

<M3Modal bind:open {onclose} title={r.subject} description={r.vendor || r.originalName || 'Uploaded receipt'}>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <StatusPill tone={isUpload ? 'teal' : 'neutral'} size="sm">
        {isUpload ? 'Uploaded file' : 'Gmail import'}
      </StatusPill>
      {#if r.shipping}
        <StatusPill tone="warning" size="sm">Shipping notice</StatusPill>
      {/if}
      <p class="type-body type-num">
        {r.date} · {r.total === undefined ? 'Total needs review' : formatUSD(r.total)}
        {r.orderNumber ? ' · Order ' + r.orderNumber : ''}
      </p>
    </div>

    {#if detail?.uploadedByName}
      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Uploaded by {detail.uploadedByName}{detail.originalName ? ` · ${detail.originalName}` : ''}
      </p>
    {/if}

    {#if error}<Banner tone="error" title={error} />{/if}

    {#if detail}
      {#if detail.notice}<Banner tone="warning" title={detail.notice} />{/if}
      {#if detail.excerpt}
        <Card variant="recessed">
          <p class="type-body type-num max-h-48 overflow-auto whitespace-pre-wrap break-words">
            {detail.excerpt}
          </p>
        </Card>
      {/if}
      <div class="flex flex-wrap gap-2">
        {#if isUpload && detail.archived}
          <button type="button" class="btn btn-tonal" disabled={busy} onclick={() => void viewOriginal()}>
            <Eye size={16} />
            <span>View receipt</span>
          </button>
          <button type="button" class="btn btn-secondary" disabled={busy} onclick={() => void download()}>
            <Download size={16} />
            <span>Download{detail.originalName ? ` (${detail.originalName})` : ''}</span>
          </button>
        {:else}
          {#each detail.attachments as file (file.index)}
            <button
              type="button"
              class="btn btn-tonal max-w-full"
              disabled={busy}
              onclick={() => void download(file.index)}
            >
              <span class="truncate">{file.name}</span>
            </button>
          {/each}
          {#if detail.archived}
            <button type="button" class="btn btn-text" disabled={busy} onclick={() => void download()}>
              Download original email
            </button>
          {/if}
          {#if detail.gmailUrl}
            <a class="btn btn-text" target="_blank" rel="noreferrer" href={detail.gmailUrl}>
              Open in Gmail
            </a>
          {/if}
        {/if}
      </div>
    {/if}

    {#if r.status === 'linked' && isUpload && detail?.archived}
      {#if reviewing}
        <ReceiptPrivacy team source={reviewing} oncancel={() => reviewing = undefined} onready={setTeamCopy} />
      {:else}
        <div class="flex flex-wrap gap-2">
          {#if detail.shared}
            <button type="button" class="btn btn-tonal btn-sm" disabled={busy}
              onclick={() => openReceiptPreview(id, 'receipt', true).catch(() => error = 'Could not open the team copy.')}>
              View team copy
            </button>
            <button type="button" class="btn btn-text btn-sm" disabled={busy} onclick={() => setTeamCopy(null)}>
              Stop sharing
            </button>
          {:else}
            <button type="button" class="btn btn-tonal btn-sm" disabled={busy} onclick={prepareTeamCopy}>
              Review a copy for the team
            </button>
          {/if}
        </div>
      {/if}
    {/if}

    {#if r.status === 'pending' && targetOrder}
      {#if targetOrder.payment === 'void'}
        <Banner tone="warning" title="This order is voided">
          Receipts cannot be attached to a voided order.
        </Banner>
        <div class="flex justify-end">
          <button class="btn btn-text" type="button" onclick={onclose}>Close</button>
        </div>
      {:else if r.shipping}
        <Banner tone="warning" title="Shipping notices cannot be attached as order proof">
          Choose a receipt or order confirmation instead.
        </Banner>
        <div class="flex justify-end">
          <button class="btn btn-text" type="button" onclick={onclose}>Close</button>
        </div>
      {:else}
        <Card variant="recessed" class="space-y-1">
          <p class="type-label" style="color: var(--color-on-surface-variant)">Target order</p>
          <p class="type-title type-num">
            {[targetOrder.vendor, targetOrder.reference, formatUSD(targetOrder.totalCents / 100)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            {ACCOUNT_META[targetOrder.account].label} · Attaches as order documentation only without
            recording payment or creating an expense.
          </p>
        </Card>

        {#if targetOrderMatch?.conflictingReference}
          <Banner tone="warning" title="Order number does not match">
            This receipt lists order {r.orderNumber}, while the selected order reference is
            {targetOrder.reference}. Confirm it belongs to this checkout before attaching.
          </Banner>
        {/if}

        <div class="flex flex-wrap justify-end gap-2">
          <button class="btn btn-text" type="button" disabled={busy} onclick={onclose}>
            Cancel
          </button>
          <button
            class="btn btn-filled"
            type="button"
            disabled={busy || !detail}
            onclick={() => void attachToTargetOrder()}
          >
            {busy ? 'Attaching…' : 'Attach to order'}
          </button>
        </div>
      {/if}
    {:else if r.status === 'pending'}
      <form
        class="space-y-4"
        onsubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <M3Select
          label="Order, expense or bank charge"
          bind:value={target}
          {options}
          required
          class="type-num"
          onchange={() => {
            mode = 'attach';
            account = '';
          }}
        />
        {#if canSettleOrder}
          <M3Select
            label="Review action"
            bind:value={mode}
            onchange={() => {
              if (mode === 'order' && !amount && selectedOrder) {
                amount = (selectedOrder.totalCents / 100).toFixed(2);
              }
            }}
            options={[
              { value: 'attach', label: 'Attach receipt only' },
              { value: 'order', label: 'Record payment and attach receipt' }
            ]}
          />
          {#if mode === 'attach'}
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              Attaches this receipt as order documentation without recording a payment or creating an
              expense.
            </p>
          {/if}
        {:else if selectedOrder?.payment === 'personal'}
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            Attaches this receipt to the order and its reimbursement without recording repayment.
          </p>
        {:else if canPurchase}
          <M3Select
            label="Review action"
            bind:value={mode}
            onchange={() => {
              account = selectedExpense?.account ?? '';
            }}
            options={[
              { value: 'attach', label: 'Attach receipt only' },
              { value: 'purchase', label: 'Record purchase and attach receipt' }
            ]}
          />
        {/if}

        {#if duplicateCheckoutOrder}
          {@const switchTarget = targetValueForOrder(duplicateCheckoutOrder)}
          <Banner tone="warning" title="This checkout is already in Purchasing">
            <p class="type-body-sm type-num">
              Matches {orderLabel(duplicateCheckoutOrder)}. Attach this receipt to that order instead
              of creating a duplicate expense.
            </p>
            {#if switchTarget}
              <div class="mt-2">
                <button
                  type="button"
                  class="btn btn-tonal btn-sm"
                  onclick={() => selectExistingOrder(duplicateCheckoutOrder)}
                >
                  Select existing order
                </button>
              </div>
            {/if}
          </Banner>
        {:else if suggestedCheckoutOrder}
          {@const switchTarget = targetValueForOrder(suggestedCheckoutOrder.order)}
          <Banner tone="warning" title="Possible matching order in Purchasing">
            <p class="type-body-sm type-num">
              {orderLabel(suggestedCheckoutOrder.order)}{suggestedCheckoutOrder.match.label
                ? ` (${suggestedCheckoutOrder.match.label})`
                : ''}. Check whether this receipt belongs to that checkout before creating a new
              expense.
            </p>
            {#if switchTarget}
              <div class="mt-2">
                <button
                  type="button"
                  class="btn btn-tonal btn-sm"
                  onclick={() => selectExistingOrder(suggestedCheckoutOrder.order)}
                >
                  Select matching order
                </button>
              </div>
            {/if}
          </Banner>
        {/if}

        {#if existingPaidExpenseForOrder}
          <Banner tone="warning" title="This order already has a paid expense">
            <p class="type-body-sm type-num">
              {existingPaidExpenseForOrder.vendor} · {existingPaidExpenseForOrder.title} already
              records this order number. Attach the receipt only, or link the existing expense in
              Purchasing instead of posting a duplicate payment.
            </p>
          </Banner>
        {/if}

        {#if target === 'create'}
          <M3Input label="Public expense title" bind:value={title} required />
          <M3Input label="Public vendor name" bind:value={vendor} required />
          <M3Select
            label="Category"
            bind:value={category}
            options={Object.entries(EXPENSE_CATEGORY_META).map(([value, m]) => ({
              value,
              label: m.label
            }))}
          />
          <M3Select
            label="Season"
            bind:value={season}
            required
            class="type-num"
            options={[
              { value: '', label: 'Choose season' },
              ...cacao.seasons.map((s) => ({ value: s._id, label: s.label }))
            ]}
          />
        {/if}
        {#if purchase}
          <div class="grid gap-3 sm:grid-cols-2">
            <M3Input
              label="Amount paid in USD"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              bind:value={amount}
              required
              inputClass="type-num"
            />
            <M3Input
              label="Purchase date"
              type="date"
              bind:value={date}
              required
              inputClass="type-num"
            />
            {#if isSettlingOrder && selectedOrder}
              <p class="type-body type-num sm:col-span-2">
                Pay from {ACCOUNT_META[selectedOrder.account].label} ·
                {formatUSD((selectedOrder.estimateCents - selectedOrder.cancelledCents) / 100)}
                reserved
              </p>
            {:else}
              <M3Select
                label="Paying account"
                bind:value={account}
                required
                options={[
                  { value: '', label: 'Choose account' },
                  ...cacao.accountConfigs.map((a) => ({
                    value: a.account,
                    label: ACCOUNT_META[a.account].label
                  })),
                  { value: 'none', label: 'No team account' }
                ]}
              />
              <M3Input label="Public order number" bind:value={order} inputClass="type-num" />
              <M3Input
                label="Expected delivery date (optional)"
                type="date"
                bind:value={expectedDeliveryDate}
                inputClass="type-num"
              />
            {/if}
          </div>
        {/if}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            {#if isUpload}
              <button
                type="button"
                class="btn btn-text"
                style="color: var(--color-error)"
                disabled={busy}
                onclick={() => void removeUpload()}
              >
                <Trash2 size={15} />
                <span>Delete file</span>
              </button>
            {/if}
          </div>
          <div class="flex flex-wrap justify-end gap-2">
            <button class="btn btn-text" type="button" disabled={busy} onclick={() => void submit(true)}>
              Dismiss
            </button>
            <button
              class="btn btn-filled"
              type="submit"
              disabled={busy ||
                !target ||
                !detail ||
                Boolean(duplicateCheckoutOrder) ||
                Boolean(existingPaidExpenseForOrder)}
            >
              {target === 'create'
                ? 'Create expense'
                : isSettlingOrder
                  ? 'Record payment'
                  : purchase
                    ? 'Record purchase'
                    : 'Attach receipt'}
            </button>
          </div>
        </div>
      </form>
    {:else if r.status === 'linked'}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0 space-y-1">
          <p class="type-body type-num">
            {#if r.purchaseOrderId}
              Linked to order
              {linkedOrder
                ? [linkedOrder.vendor, linkedOrder.reference].filter(Boolean).join(' · ')
                : 'in Purchasing'}{#if linkedExpense}
                · {linkedExpense.title}{/if}.
            {:else if r.depositId}
              Linked to {linkedDeposit?.title ?? 'a deposit'}.
            {:else if r.expenseId}
              Linked to {linkedExpense?.title ?? 'an expense'}.
            {:else if r.hcbTransactionId}
              Linked to {linkedBank?.memo ?? 'a bank charge'}.
            {:else}
              Linked.
            {/if}
          </p>
          {#if r.purchaseOrderId}
            <a
              class="btn btn-text btn-sm"
              href={`/money?view=purchasing&order=${encodeURIComponent(r.purchaseOrderId)}`}
            >
              View order
            </a>
          {:else if linkedExpense?.purchaseOrderId}
            <a
              class="btn btn-text btn-sm"
              href={`/money?view=purchasing&order=${encodeURIComponent(linkedExpense.purchaseOrderId)}`}
            >
              View order
            </a>
          {/if}
        </div>
        {#if isUpload}
          <button
            type="button"
            class="btn btn-text"
            style="color: var(--color-error)"
            disabled={busy}
            onclick={() => void removeUpload()}
          >
            <Trash2 size={15} />
            <span>Delete file</span>
          </button>
        {/if}
      </div>
    {:else if isUpload}
      <div class="flex justify-end">
        <button
          type="button"
          class="btn btn-text"
          style="color: var(--color-error)"
          disabled={busy}
          onclick={() => void removeUpload()}
        >
          <Trash2 size={15} />
          <span>Delete file</span>
        </button>
      </div>
    {/if}
  </div>
</M3Modal>
