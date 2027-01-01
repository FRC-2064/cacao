<script lang="ts">
  import { page } from '$app/state';
  import { ConvexError } from 'convex/values';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { getConvexClient } from '$lib/convex/client';
  import { api } from '../../../../convex/_generated/api';
  import type { FunctionReturnType } from 'convex/server';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import type { PurchaseOrder, ReceiptSummary } from '$lib/types';
  import { ACCOUNT_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import {
    ACCEPTED_RECEIPT_INPUT,
    type ParsedReceiptFile,
    uploadReceiptToStorage
  } from '$lib/receipts/client';
  import { rankReceiptsForOrder, type OrderReceiptMatch } from '$lib/receipts/orderMatch';
  import {
    PageHeader,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    StatusText,
    Banner,
    Card,
    type StatusTone
  } from '@frc2064/ui';
  import { Upload, ArrowLeft } from 'lucide-svelte';
  import ReceiptPrivacy from '$lib/components/expenses/ReceiptPrivacy.svelte';
  import ReceiptReview from '$lib/components/expenses/ReceiptReview.svelte';

  let status = $state<ReceiptSummary['status']>('pending');
  let cursorState = $state<{ key: string; list: (string | null)[] }>({ key: '', list: [null] });
  let result = $state<FunctionReturnType<typeof api.receipts.list>>();
  let sync = $state<FunctionReturnType<typeof api.receiptSync.status>>();
  let selectedState = $state<{ key: string; receipt?: ReceiptSummary }>({ key: '' });
  let listError = $state('');
  let uploadErrorState = $state<{ key: string; text: string }>({ key: '', text: '' });
  let attachedNoticeState = $state<{ key: string; text: string }>({ key: '', text: '' });
  let uploading = $state(false);
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  const forOrder = $derived(page.url.searchParams.get('forOrder') || undefined);
  const order = $derived(page.url.searchParams.get('order') || undefined);
  const expense = $derived(page.url.searchParams.get('expense') || undefined);
  const deposit = $derived(page.url.searchParams.get('deposit') || undefined);
  const bank = $derived(page.url.searchParams.get('bank') || undefined);

  const isForOrder = $derived(Boolean(forOrder));
  const isFiltered = $derived(Boolean(!forOrder && (order || expense || deposit || bank)));
  const mentor = $derived(cacao.authReady && cacao.currentUser.role === 'admin');

  const queryKey = $derived(
    [forOrder ?? '', order ?? '', expense ?? '', deposit ?? '', bank ?? ''].join('|')
  );
  const activeCursors = $derived(cursorState.key === queryKey ? cursorState.list : [null]);
  const selected = $derived(selectedState.key === queryKey ? selectedState.receipt : undefined);
  const uploadError = $derived(uploadErrorState.key === queryKey ? uploadErrorState.text : '');
  const attachedNotice = $derived(
    attachedNoticeState.key === queryKey ? attachedNoticeState.text : ''
  );

  const targetOrder = $derived(
    forOrder ? cacao.purchasing.orders.find((o) => o._id === forOrder) : undefined
  );
  const filteredOrder = $derived(
    !forOrder && order ? cacao.purchasing.orders.find((o) => o._id === order) : undefined
  );
  const contextOrder = $derived(targetOrder ?? filteredOrder);
  const targetOrderValid = $derived(Boolean(targetOrder && targetOrder.payment !== 'void'));
  const showOrderMode = $derived(Boolean(isForOrder && targetOrderValid));
  const showUploadDropzone = $derived(showOrderMode || (!isForOrder && !isFiltered));
  const showReceiptFeed = $derived(!isForOrder || targetOrderValid);

  const requestsById = $derived(new Map(cacao.purchasing.requests.map((r) => [r._id, r])));
  const contextOrderItems = $derived.by(() => {
    if (!contextOrder) return '';
    return contextOrder.lines
      .map((line) => {
        const req = requestsById.get(line.requestId);
        return req ? `${line.quantity} × ${req.title}` : undefined;
      })
      .filter(Boolean)
      .join(', ');
  });

  const visibleReceipts = $derived.by(
    (): { receipt: ReceiptSummary; match?: OrderReceiptMatch }[] => {
      if (!result) return [];
      if (showOrderMode && targetOrder) return rankReceiptsForOrder(targetOrder, result.page);
      return result.page.map((receipt) => ({ receipt }));
    }
  );
  const hiddenShippingCount = $derived(
    showOrderMode && result ? result.page.filter((r) => r.shipping).length : 0
  );

  const pageTitle = $derived(
    isForOrder
      ? 'Add receipt'
      : order
        ? 'Order receipts'
        : isFiltered
          ? 'Linked receipts'
          : 'Receipt inbox'
  );
  const fromOwed = $derived(isFiltered && page.url.searchParams.get('from') === 'owed');
  const backHref = $derived(
    fromOwed ? '/money?view=owed' :
    forOrder
      ? `/money?view=purchasing&order=${encodeURIComponent(forOrder)}`
      : order
        ? `/money?view=purchasing&order=${encodeURIComponent(order)}`
        : '/money'
  );
  const backLabel = $derived(
    fromOwed ? 'Back to owed' : forOrder || order ? 'Back to order' : 'Back to expenses'
  );

  function paymentPill(o: PurchaseOrder): { tone: StatusTone; label: string } {
    if (o.payment === 'paid') return { tone: 'success', label: 'Paid' };
    if (o.payment === 'personal') return { tone: 'warning', label: 'Owed' };
    if (o.payment === 'void') return { tone: 'neutral', label: 'Voided' };
    return { tone: 'warning', label: 'Unpaid' };
  }

  function documentationPill(o: PurchaseOrder): { tone: StatusTone; label: string } | undefined {
    if (o.documentation === 'reconciled') return { tone: 'success', label: 'Reconciled' };
    if (o.documentation === 'linked') return { tone: 'info', label: 'Receipt linked' };
    if (o.documentation === 'missing') return { tone: 'warning', label: 'Missing receipt' };
    return undefined;
  }

  function matchTone(match: OrderReceiptMatch): StatusTone {
    if (match.score >= 90) return 'success';
    if (match.score >= 60) return 'primary';
    return 'info';
  }

  $effect(() => {
    if (!mentor) return;
    if (forOrder && !targetOrderValid) {
      result = undefined;
      listError = '';
      return;
    }
    const client = getConvexClient();
    result = undefined;
    listError = '';
    return client?.onUpdate(
      api.receipts.list,
      {
        status: forOrder ? 'pending' : status,
        order: forOrder ? undefined : order,
        expense: forOrder ? undefined : expense,
        deposit: forOrder ? undefined : deposit,
        bank: forOrder ? undefined : bank,
        paginationOpts: { cursor: activeCursors[activeCursors.length - 1], numItems: 20 }
      },
      (rows) => {
        result = rows;
      },
      (err) => {
        listError =
          err instanceof ConvexError
            ? String(err.data)
            : order && !forOrder
              ? 'Could not load receipts for this order.'
              : 'Could not load receipts.';
      }
    );
  });

  $effect(() => {
    if (!mentor) return;
    return getConvexClient()?.onUpdate(
      api.receiptSync.status,
      {},
      (value) => {
        sync = value;
      },
      () => {
        listError = 'Could not check the mailbox connection.';
      }
    );
  });

  let pending = $state<{ file: File; key: string }>();
  $effect(() => {
    if (pending && (!mentor || pending.key !== queryKey)) pending = undefined;
  });

  function handleUploadFile(chosen: File | null | undefined) {
    if (!chosen || uploading || pending?.key === queryKey) return;
    pending = { file: chosen, key: queryKey };
    if (fileInputEl) fileInputEl.value = '';
  }

  async function uploadReviewed(chosen: File, inspected: ParsedReceiptFile) {
    if (pending?.key !== queryKey || uploading || !mentor) return;
    pending = undefined;
    const capturedQueryKey = queryKey;
    if (forOrder && !targetOrderValid) {
      uploadErrorState = {
        key: capturedQueryKey,
        text: 'Receipts can only be attached to an active order.'
      };
      return;
    }
    const capturedOrderId =
      forOrder && targetOrder && targetOrder.payment !== 'void'
        ? (targetOrder._id as Id<'purchaseOrders'>)
        : undefined;
    const client = getConvexClient();
    if (!client) {
      uploadErrorState = {
        key: capturedQueryKey,
        text: 'Connect to Cacao before uploading receipts.'
      };
      return;
    }
    uploading = true;
    uploadErrorState = { key: capturedQueryKey, text: '' };
    try {
      if (capturedOrderId && inspected.shipping) {
        uploadErrorState = {
          key: capturedQueryKey,
          text: 'This file looks like a shipping notice. Upload a receipt or order confirmation instead.'
        };
        return;
      }
      const upload = await uploadReceiptToStorage(chosen, inspected);
      const created = await client.mutation(api.receipts.uploadToInbox, {
        orderId: capturedOrderId,
        upload: {
          ...upload,
          storageId: upload.storageId as Id<'_storage'>
        }
      });
      if (capturedOrderId) {
        attachedNoticeState = {
          key: capturedQueryKey,
          text: `Attached "${created.originalName ?? created.subject}" to this order.`
        };
        cacao.showToast('Receipt uploaded and attached to order');
      } else {
        status = 'pending';
        cursorState = { key: capturedQueryKey, list: [null] };
        selectedState = { key: capturedQueryKey, receipt: created };
        cacao.showToast('Receipt uploaded — review details to link or create an expense');
      }
    } catch (e) {
      uploadErrorState = {
        key: capturedQueryKey,
        text:
          e instanceof ConvexError
            ? String(e.data)
            : e instanceof Error
              ? e.message
              : 'Could not upload the receipt.'
      };
    } finally {
      uploading = false;
      if (fileInputEl) fileInputEl.value = '';
    }
  }
</script>

<svelte:head><title>{pageTitle} · Cacao</title></svelte:head>
{#if mentor}
  <input
    bind:this={fileInputEl}
    type="file"
    accept={ACCEPTED_RECEIPT_INPUT}
    class="sr-only"
    tabindex="-1"
    aria-hidden="true"
    onchange={(e) => void handleUploadFile(e.currentTarget.files?.[0])}
  />

  <PageHeader title={pageTitle} compactMobile>
    {#snippet actions()}
      <a class="btn btn-text max-md:!px-2" href={backHref} aria-label={backLabel} title={backLabel}>
        <ArrowLeft size={18} class="md:hidden" /><span class="hidden md:inline">{backLabel}</span>
      </a>
      {#if isForOrder}
        {#if targetOrderValid}
          <button
            type="button"
            class="btn btn-filled max-md:!px-3"
            disabled={uploading || pending?.key === queryKey}
            onclick={() => fileInputEl?.click()}
          >
            <Upload size={18} />
            <span>{uploading ? 'Uploading…' : 'Upload to order'}</span>
          </button>
        {/if}
      {:else if order}
        {#if filteredOrder && filteredOrder.payment !== 'void'}
          <a class="btn btn-filled max-md:!px-3" href={`/money/receipts?forOrder=${encodeURIComponent(order)}`}>
            <Upload size={18} />
            <span>Add receipt</span>
          </a>
        {/if}
      {:else}
        <button
          type="button"
          class="btn btn-filled max-md:!px-3"
          disabled={uploading || pending?.key === queryKey}
          onclick={() => fileInputEl?.click()}
        >
          <Upload size={18} />
          <span>{uploading ? 'Uploading…' : 'Upload'}{#if !uploading}<span class="hidden md:inline"> receipt</span>{/if}</span>
        </button>
      {/if}
    {/snippet}
  </PageHeader>

  <div class="space-y-4">
    {#if isFiltered}
      <div class="flex flex-wrap items-center gap-2">
        <a href="/money/receipts" class="btn btn-tonal">All receipts</a>
      </div>
    {/if}

    {#if isForOrder && !targetOrder && cacao.isLoading}
      <p class="type-body" role="status">Loading order…</p>
    {:else if isForOrder && !targetOrder}
      <Banner tone="error" title="Order not found">
        <p class="type-body-sm">
          This order could not be found. Check Purchasing for the active order before attaching a
          receipt.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <a class="btn btn-tonal btn-sm" href="/money?view=purchasing">Back to purchasing</a>
          <a class="btn btn-text btn-sm" href="/money/receipts">All receipts</a>
        </div>
      </Banner>
    {:else if contextOrder}
      {@const pay = paymentPill(contextOrder)}
      {@const doc = documentationPill(contextOrder)}
      <Card class="space-y-2">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 space-y-1 [overflow-wrap:anywhere]">
            {#if isForOrder}
              <p class="type-label" style="color: var(--color-on-surface-variant)">Order</p>
            {/if}
            <p class="type-title type-num">
              {[contextOrder.vendor, contextOrder.reference, formatUSD(contextOrder.totalCents / 100)]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
              {[
                ACCOUNT_META[contextOrder.account].label,
                contextOrder.buyerName,
                isForOrder && contextOrder.expected ? 'Expected ' + contextOrder.expected : ''
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {#if isForOrder && contextOrderItems}
              <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
                {contextOrderItems}
              </p>
            {/if}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <StatusPill tone={pay.tone} size="sm">{pay.label}</StatusPill>
            {#if doc}
              <StatusPill tone={doc.tone} size="sm">{doc.label}</StatusPill>
            {/if}
            {#if showOrderMode && (contextOrder.documentation === 'linked' || contextOrder.documentation === 'reconciled')}
              <a
                class="btn btn-tonal btn-sm"
                href={`/money/receipts?order=${encodeURIComponent(contextOrder._id)}`}
              >
                Linked receipts
              </a>
            {/if}
          </div>
        </div>
      </Card>
    {/if}

    {#if isForOrder && targetOrder?.payment === 'void'}
      <Banner tone="warning" title="This order is voided">
        <p class="type-body-sm">
          Receipts cannot be attached to a voided order. Return to Purchasing or open the general
          receipt inbox.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <a
            class="btn btn-tonal btn-sm"
            href={`/money?view=purchasing&order=${encodeURIComponent(targetOrder._id)}`}
          >
            Back to order
          </a>
          <a class="btn btn-text btn-sm" href="/money/receipts">All receipts</a>
        </div>
      </Banner>
    {/if}

    {#if showOrderMode && targetOrder && attachedNotice}
      <Banner
        tone="success"
        title="Receipt attached to order"
        dismissible
        ondismiss={() => {
          attachedNoticeState = { key: '', text: '' };
        }}
      >
        <p class="type-body-sm">{attachedNotice}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <a
            class="btn btn-tonal btn-sm"
            href={`/money?view=purchasing&order=${encodeURIComponent(targetOrder._id)}`}
          >
            Back to order
          </a>
          <a
            class="btn btn-text btn-sm"
            href={`/money/receipts?order=${encodeURIComponent(targetOrder._id)}`}
          >
            View linked receipts
          </a>
        </div>
      </Banner>
    {/if}

    {#if uploadError}
      <Banner
        tone="error"
        title={uploadError}
        dismissible
        ondismiss={() => {
          uploadErrorState = { key: '', text: '' };
        }}
      />
    {/if}

    {#if pending && pending.key === queryKey}
      <div class="mx-auto max-w-2xl">
        <ReceiptPrivacy source={pending.file} upload oncancel={() => pending = undefined} onready={uploadReviewed} />
      </div>
    {:else if showUploadDropzone}
      <div
        role="button"
        tabindex="0"
        aria-label={showOrderMode
          ? 'Drop a PDF, photo or saved email to upload and attach to this order'
          : 'Drop a PDF, photo or saved email to upload to the inbox'}
        class="hidden cursor-pointer flex-col md:flex items-start justify-between gap-3 rounded-[20px] p-4 transition-colors sm:flex-row sm:items-center"
        style={dragOver
          ? 'background: var(--color-primary-container); color: var(--color-on-primary-container)'
          : 'background: var(--color-surface-container); color: var(--color-on-surface)'}
        onclick={() => {
          if (!uploading) fileInputEl?.click();
        }}
        onkeydown={(e) => {
          if (!uploading && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            fileInputEl?.click();
          }
        }}
        ondragover={(e) => {
          e.preventDefault();
          dragOver = true;
        }}
        ondragleave={() => (dragOver = false)}
        ondrop={(e) => {
          e.preventDefault();
          dragOver = false;
          void handleUploadFile(e.dataTransfer?.files?.[0]);
        }}
      >
        <div class="flex min-w-0 items-center gap-3">
          <div
            class="grid h-10 w-10 shrink-0 place-items-center rounded-full"
            style={dragOver
              ? 'background: color-mix(in srgb, var(--color-on-primary-container) 14%, transparent)'
              : 'background: var(--color-primary-container); color: var(--color-on-primary-container)'}
          >
            <Upload size={18} aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <p class="type-title">
              {#if uploading}
                {showOrderMode
                  ? 'Uploading and attaching receipt…'
                  : 'Reading and uploading receipt…'}
              {:else if dragOver}
                {showOrderMode ? 'Drop receipt to attach to this order' : 'Drop receipt to upload'}
              {:else}
                {showOrderMode
                  ? 'Upload a receipt PDF, photo or email directly to this order'
                  : 'Upload a receipt PDF, photo or email'}
              {/if}
            </p>
            <p
              class="type-body-sm"
              style={dragOver
                ? 'color: inherit; opacity: 0.85'
                : 'color: var(--color-on-surface-variant)'}
            >
              {showOrderMode
                ? 'Stored privately in Cacao and attached as order documentation without recording a payment.'
                : 'Review and hide personal details on this device before uploading a copy for mentors.'}
            </p>
          </div>
        </div>
        <span class="btn btn-tonal btn-sm shrink-0">Choose file</span>
      </div>

      {#if sync?.error}
        <Banner tone="warning" title="Mailbox needs attention">{sync.error}</Banner>
      {:else if sync && !sync.connected}
        <Banner tone="info" title="Email sync not connected">
          {showOrderMode
            ? 'Upload a PDF, photo or saved email above, or connect the team Gmail mailbox to match confirmation emails here.'
            : 'Upload PDF, photo or saved email receipts directly above, or connect the team Gmail mailbox using the receipt setup instructions in the repository.'}
        </Banner>
      {:else if sync}
        <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
          {sync.lastSuccess
            ? 'Mailbox last synced ' + new Date(sync.lastSuccess).toLocaleString()
            : 'Waiting for the first mailbox sync'}
        </p>
      {/if}

      {#if showOrderMode}
        <SectionHeader
          title="Match from pending inbox"
          subtitle={hiddenShippingCount
            ? `Best matches appear first on this page. Open a receipt to review and attach it (${hiddenShippingCount} shipping ${hiddenShippingCount === 1 ? 'notice' : 'notices'} hidden).`
            : 'Best matches appear first on this page. Open a receipt to review and attach it.'}
        />
      {:else}
        <SegmentedToggle
          responsive
          ariaLabel="Receipt status"
          options={[
            { value: 'pending', label: 'Needs review' },
            { value: 'linked', label: 'Linked' },
            { value: 'dismissed', label: 'Dismissed' }
          ]}
          bind:value={status}
          onchange={() => {
            cursorState = { key: queryKey, list: [null] };
          }}
        />
      {/if}
    {/if}

    {#if showReceiptFeed}
      {#if listError}
        <Banner tone="error" title={listError} />
      {:else if !result}
        <p class="type-body" role="status">Loading receipts…</p>
      {:else if visibleReceipts.length}
        <SegmentedList ariaLabel={showOrderMode ? 'Pending receipts' : 'Receipts'}>
          {#each visibleReceipts as { receipt: r, match } (r._id)}
            <SegmentedRow
              interactive
              onclick={() => {
                selectedState = { key: queryKey, receipt: r };
              }}
              class="type-num"
            >
              <div
                class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <div class="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
                  <p class="type-title max-md:line-clamp-2">{r.subject}</p>
                  <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
                    {[
                      r.vendor || r.originalName || 'Uploaded receipt',
                      r.orderNumber ? 'Order ' + r.orderNumber : '',
                      r.source === 'upload' ? 'Uploaded' : 'Gmail'
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 sm:shrink-0 sm:justify-end">
                  {#if match && match.score > 0 && match.label}
                    <StatusText mode="inline" tone={matchTone(match)} label={match.label} />
                  {/if}
                  <span class="type-label type-num">
                    {r.date}{r.total !== undefined ? ' · ' + formatUSD(r.total) : ''}
                  </span>
                </div>
              </div>
            </SegmentedRow>
          {/each}
        </SegmentedList>
      {:else}
        <p class="type-body" style="color: var(--color-on-surface-variant)">
          {#if showOrderMode}
            {hiddenShippingCount
              ? `Only shipping notices are on this page. Upload a receipt above${!result.isDone ? ' or check the next page' : ''}.`
              : 'No pending receipts waiting for review. Upload a receipt or order confirmation above.'}
          {:else}
            No receipts in this view.
          {/if}
        </p>
      {/if}

      <div class="flex gap-2">
        {#if activeCursors.length > 1}
          <button
            type="button"
            class="btn btn-text"
            onclick={() => {
              cursorState = { key: queryKey, list: activeCursors.slice(0, -1) };
            }}
          >
            Previous
          </button>
        {/if}
        {#if result && !result.isDone}
          <button
            type="button"
            class="btn btn-tonal"
            onclick={() => {
              if (result) {
                cursorState = { key: queryKey, list: [...activeCursors, result.continueCursor] };
              }
            }}
          >
            Next
          </button>
        {/if}
      </div>
    {/if}
  </div>

  {#if selected}
    {#key selected._id}
      <ReceiptReview
        receipt={selected}
        forOrder={targetOrderValid ? targetOrder : undefined}
        onclose={() => {
          selectedState = { key: '' };
        }}
        onattached={(rec) => {
          if (targetOrderValid) {
            attachedNoticeState = {
              key: queryKey,
              text: `Attached "${rec.subject}" to this order.`
            };
          }
        }}
      />
    {/key}
  {/if}
{:else if cacao.authReady}
  <Banner tone="info" title="Mentor access required">
    <a href="/money" class="btn btn-text">Back to expenses</a>
  </Banner>
{/if}
