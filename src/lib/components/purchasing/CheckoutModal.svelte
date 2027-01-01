<script lang="ts">
  import { untrack } from 'svelte';
  import type { FunctionArgs } from 'convex/server';
  import { Banner, M3Modal, M3Input, M3Select, SegmentedList, SegmentedRow } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { todayISO } from '$lib/finance/dates';
  import { checkoutMatches, toBuy, vendorKey } from '$lib/finance/purchasing';
  import type { PurchaseOrder, PurchaseRequest } from '$lib/types';
  import { combineReceipts } from '$lib/receipts/combine';
  import { uploadReceiptToStorage, type ParsedReceiptFile } from '$lib/receipts/client';
  import ReceiptUploadField from '$lib/components/expenses/ReceiptUploadField.svelte';
  import { api, ref, save, type Id } from './actions';

  let {
    items,
    order,
    onclose,
    onsaved,
    onpersonal
  }: {
    items: PurchaseRequest[];
    order?: PurchaseOrder;
    onclose: () => void;
    onsaved: (orderId?: string) => void;
    /** Correcting an order that was really paid on someone's own card. */
    onpersonal?: (order: PurchaseOrder) => void;
  } = $props();
  const rows = untrack(() => items);
  const placed = untrack(() => order);
  const first = rows[0];
  const correcting = placed?.payment === 'paid';
  const recorded = untrack(() => cacao.expenses.find((e) => e._id === placed?.expenseId));
  const previousDate = recorded?.date;
  const repaying = placed?.payment === 'personal';
  let quantities = $state<(string | number)[]>(rows.map(toBuy));
  let reference = $state('');
  let expected = $state('');
  let date = $state(correcting ? (previousDate ?? '') : todayISO());
  let total = $state<string | number>(placed ? placed.totalCents / 100 : '');
  // Who paid decides who is owed, so a new order never assumes an answer.
  let mode = $state(placed ? 'paid' : '');
  let selected = $state('');
  let payerId = $state(untrack(() => cacao.currentUser._id));
  let busy = $state(false);
  let error = $state('');
  type Attachment = { id: number; file: File | null; parsed: ParsedReceiptFile | null; parsing: boolean };
  let nextAttachment = 1;
  const blank = (): Attachment => ({ id: nextAttachment++, file: null, parsed: null, parsing: false });
  let attachments = $state<Attachment[]>([blank()]);
  const attached = $derived(attachments.filter((a) => a.file));
  const reading = $derived(attachments.some((a) => a.parsing));
  const shippingNotice = $derived(attached.find((a) => a.parsed?.shipping)?.file?.name);
  const read = $derived(combineReceipts(attached.flatMap((a) => a.parsed ?? [])));
  // What the files last filled in. Anything typed over it is left alone.
  let filled = { total: '', date: untrack(() => date), reference: '', expected: '' };
  // A failed save can be retried without uploading the same file twice.
  const uploads = new Map<File, Awaited<ReturnType<typeof uploadReceiptToStorage>>>();

  function fillFromReceipts(force = false) {
    const next = {
      total: read.total?.toFixed(2) ?? filled.total,
      date: read.purchaseDate ?? filled.date,
      reference: read.orderNumber ?? filled.reference,
      expected: read.expectedDeliveryDate ?? filled.expected
    };
    if ((force && read.total !== undefined) || String(total ?? '') === '' || Number(total) === Number(filled.total)) total = next.total;
    if ((force && read.purchaseDate) || date === filled.date) date = next.date;
    if ((force && read.orderNumber) || reference === filled.reference) reference = next.reference;
    if ((force && read.expectedDeliveryDate) || expected === filled.expected) expected = next.expected;
    filled = next;
  }
  $effect(() => {
    void read;
    untrack(() => fillFromReceipts());
  });
  const unapplied = $derived(
    (read.total !== undefined && Number(total) !== read.total) ||
      (read.purchaseDate !== undefined && date !== read.purchaseDate) ||
      (read.orderNumber !== undefined && reference.trim() !== read.orderNumber)
  );
  const cents = $derived(Math.round(Number(total) * 100));
  const estimate = $derived(
    placed
      ? placed.estimateCents - placed.cancelledCents
      : rows.reduce((n, r, i) => n + Number(quantities[i]) * r.unitCents, 0)
  );
  // Keep allocations editable by requester, but show one total for each identical part.
  const combined = $derived.by(() => {
    const parts = new Map<string, { title: string; units: number; count: number }>();
    rows.forEach((r, i) => {
      const key = r.partNumber
        ? 'part/' + vendorKey(r.partNumber)
        : r.itemLink || 'title/' + vendorKey(r.title);
      const part = parts.get(key) ?? { title: r.partNumber || r.title, units: 0, count: 0 };
      part.units += Number(quantities[i] || 0);
      part.count++;
      parts.set(key, part);
    });
    return [...parts.values()]
      .filter((p) => p.count > 1)
      .map((p) => p.units + ' × ' + p.title)
      .join(' · ');
  });
  const card = $derived(mode === 'card');
  // A placed order can sit on a different account from the request it came from.
  const account = placed?.account ?? first.account!;
  const found = $derived(
    checkoutMatches(cacao.expenses, { request: first, account, cents, vendors: cacao.purchasing.vendors })
  );
  const matches = $derived(card || mode === 'personal' ? found.claims : found.payments);
  const match = $derived(matches.find((e) => e._id === selected));
  const paid = $derived(mode === 'paid');
  const payers = $derived(
    cacao.users
      .filter((u) => u.role !== 'viewer')
      .map((u) => ({ value: u._id, label: u.displayName }))
  );
  const methods = [
    { value: '', label: 'Choose who paid' },
    { value: 'paid', label: 'Paid from a team account' },
    { value: 'card', label: 'Paid with a personal card' },
    { value: 'later', label: 'Payment still due' },
    { value: 'personal', label: 'Link a reimbursement request' }
  ];

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || reading || shippingNotice) return;
    const existingId = match?._id as Id<'expenses'> | undefined;
    if (!correcting && (mode === 'personal' || (paid && matches.length && selected)) && !existingId) {
      error = 'Choose a matching expense.';
      return;
    }
    let orderId = placed?._id;
    busy = true;
    error = '';
    const receiptUploads: NonNullable<FunctionArgs<typeof api.purchasing.place>['receiptUploads']> = [];
    try {
      for (const { file, parsed } of attached) {
        if (!file) continue;
        const upload = uploads.get(file) ?? (await uploadReceiptToStorage(file, parsed));
        uploads.set(file, upload);
        receiptUploads.push({ ...upload, storageId: upload.storageId as Id<'_storage'> });
      }
    } catch (e) {
      error = e instanceof Error ? e.message : 'Could not upload the receipt. Try again.';
      busy = false;
      return;
    }
    error = await save(
      async (c) => {
        if (placed && correcting)
          return c.mutation(api.purchasing.correctPayment, {
            id: placed._id as Id<'purchaseOrders'>,
            previousCents: placed.totalCents,
            previousDate: previousDate ?? '',
            cents,
            date
          });
        if (placed)
          return c.mutation(api.purchasing.pay, {
            id: placed._id as Id<'purchaseOrders'>,
            date,
            cents,
            existingId
          });
        orderId = await c.mutation(api.purchasing.place, {
          items: rows
            .map((r, i) => ({ ...ref(r), quantity: Number(quantities[i]) }))
            .filter((i) => i.quantity > 0),
          reference,
          expected: expected || undefined,
          cents,
          paidOn: paid ? date : undefined,
          existingId: paid ? existingId : undefined,
          reimbursementId: mode === 'personal' ? existingId : undefined,
          personal: card ? { payerId: payerId as Id<'users'>, date } : undefined,
          receiptUploads: receiptUploads.length ? receiptUploads : undefined
        });
      },
      correcting ? 'Payment corrected' : placed ? 'Payment recorded' : 'Vendor order recorded'
    );
    busy = false;
    if (!error) onsaved(orderId);
  }
</script>

<M3Modal
  open
  {onclose}
  title={correcting
    ? 'Correct payment'
    : repaying
      ? `Pay back ${recorded?.requesterName ?? 'this purchase'}`
      : placed
        ? 'Record payment'
        : 'Record vendor order'}
  description={first.vendor + ' · ' + ACCOUNT_META[account].label}
  maxWidth="lg"
>
  <form onsubmit={submit} class="space-y-4 type-num">
    {#if correcting}
      <Banner tone="warning"
        >Only correct a recording error here. This changes the linked expense and can change bank matching.
        Record refunds separately.</Banner
      >
      {#if placed && onpersonal && recorded?.status === 'purchased'}
        <button type="button" class="btn btn-tonal btn-sm" onclick={() => onpersonal(placed)}>
          Someone paid personally
        </button>
      {/if}
    {/if}
    {#if !placed}
      <p class="type-body">
        Record a checkout made with the vendor. Set a quantity to zero to leave it for later.
      </p>
      {#if combined}<Banner tone="info">Combined quantities · {combined}</Banner>{/if}
      <SegmentedList ariaLabel="Items to order">
        {#each rows as r, i (r._id)}
          <SegmentedRow
            title={r.title}
            subtitle={[r.partNumber, r.requesterName, formatUSD(r.unitCents / 100) + ' each']
              .filter(Boolean)
              .join(' · ')}
          >
            {#snippet trailing()}
              <div class="w-24">
                <M3Input
                  id={'quantity-' + r._id}
                  label={'Of ' + toBuy(r)}
                  type="number"
                  compact
                  min={0}
                  max={toBuy(r)}
                  step={1}
                  bind:value={quantities[i]}
                  required
                />
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
      <div class="space-y-3">
        {#each attachments as item, i (item.id)}
          <ReceiptUploadField
            bind:file={item.file}
            bind:parsed={item.parsed}
            bind:parsing={item.parsing}
            showLegacyUrlOption={false}
            disabled={busy}
            label={i ? 'Another receipt' : 'Receipt or order confirmation (optional)'}
            helper={i
              ? ''
              : 'Only mentors can open it. For an email, choose Download message in Gmail on a computer and add that file, or add a screenshot.'}
            hasUnappliedSuggestions={unapplied}
            onapplyall={() => fillFromReceipts(true)}
          />
        {/each}
        {#if attached.length === attachments.length && attachments.length < 10}
          <button
            type="button"
            class="btn btn-text btn-sm"
            disabled={busy}
            onclick={() => attachments.push(blank())}>Add another receipt</button
          >
        {/if}
        {#if shippingNotice}
          <Banner tone="warning">
            {shippingNotice} looks like a shipping notice. Use the receipt or order confirmation instead.
          </Banner>
        {:else if attached.length > 1 && read.total !== undefined}
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            These {attached.length} files come to {formatUSD(read.total)} together. Check it against what was charged.
          </p>
        {/if}
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <M3Input label="Order or receipt number" bind:value={reference} required />
        <M3Input label="Expected arrival (optional)" type="date" bind:value={expected} />
      </div>
      <M3Select label="Who paid" options={methods} bind:value={mode} required onchange={() => (selected = '')} />
    {/if}
    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input
        label="Total with shipping and tax ($)"
        type="number"
        min={0.01}
        step={0.01}
        required
        bind:value={total}
        disabled={repaying}
      />
      {#if paid || card}
        <M3Input
          label={card ? 'Purchase date' : repaying ? 'Repayment date' : 'Payment date'}
          type="date"
          bind:value={date}
          required
        />
      {/if}
    </div>
    {#if card}
      <M3Select label="Whose card" bind:value={payerId} options={payers} required />
      {#if matches.length}
        <Banner tone="warning">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="type-body-sm">
              A reimbursement request already matches this purchase. Link it so the cost is counted once.
            </p>
            <button
              type="button"
              class="btn btn-tonal btn-sm"
              onclick={() => {
                selected = matches.length === 1 ? matches[0]._id : '';
                mode = 'personal';
              }}>Link it instead</button
            >
          </div>
        </Banner>
      {:else}
        <p class="type-body">
          This files {formatUSD(cents / 100)} to be repaid to
          <strong>{payers.find((p) => p.value === payerId)?.label ?? 'them'}</strong>. Check the name:
          changing it later needs another mentor’s approval. The total stays reserved until you record the repayment.
        </p>
        {#if found.recorded.length}
          <Banner tone="warning">
            The same amount from this vendor is already recorded as spent: {found.recorded
              .map((e) => [e.title, e.date, e.requesterName].filter(Boolean).join(' · '))
              .join('; ')}. Continue only if this is a separate purchase.
          </Banner>
        {/if}
      {/if}
    {/if}
    {#if !correcting && !repaying && (mode === 'personal' || (paid && matches.length))}
      <M3Select
        label={paid ? 'Existing expense' : 'Verified reimbursement'}
        bind:value={selected}
        onchange={(event) => {
          const chosen = matches.find((e) => e._id === (event.target as HTMLSelectElement).value);
          if (paid && chosen?.date) date = chosen.date;
        }}
        options={[
          { value: '', label: paid ? 'Create a new expense' : 'Choose a reimbursement' },
          ...matches.map((e) => ({
            value: e._id,
            label: [e.title, e.date, e.requesterName].filter(Boolean).join(' · ')
          }))
        ]}
      />
      {#if mode === 'personal'}
        <p class="type-body">
          Verify the receipt in Expenses first. Match the vendor, amount, season, category and grant.
        </p>
      {:else if !match}
        <Banner tone="warning"
          >A purchase already matches this amount. Link it above if it covers this order.</Banner
        >
      {/if}
    {/if}
    <p class="type-title">Approved estimate {formatUSD(estimate / 100)}</p>
    {#if cents > estimate && !repaying}
      <Banner tone="warning">Recording this confirms an extra {formatUSD((cents - estimate) / 100)}.</Banner>
    {/if}
    {#if placed ? !correcting && placed.documentation === 'missing' : !attached.length}
      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        You can add the receipt or order confirmation later from Orders or Receipts. Documentation is required
        for reconciliation, not to record this step.
      </p>
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button
        class="btn btn-filled"
        disabled={busy || reading || !!shippingNotice || !cents || (!placed && (!estimate || !mode)) || (mode === 'personal' && !match) ||
          (card && (!payerId || matches.length > 0))}
      >
        {correcting ? 'Save correction' : repaying ? 'Mark paid back' : placed ? 'Record payment' : 'Record order'}
        {formatUSD(cents / 100)}
      </button>
    </div>
  </form>
</M3Modal>
