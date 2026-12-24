<script lang="ts">
  import { page } from '$app/state';
  import { ConvexError } from 'convex/values';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { getConvexClient } from '$lib/convex/client';
  import { api } from '../../../../convex/_generated/api';
  import type { FunctionReturnType } from 'convex/server';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import type { ReceiptSummary } from '$lib/types';
  import { formatUSD } from '$lib/finance/currency';
  import {
    ACCEPTED_RECEIPT_INPUT,
    inspectReceiptFile,
    uploadReceiptToStorage
  } from '$lib/receipts/client';
  import {
    PageHeader,
    SegmentedList,
    SegmentedRow,
    SegmentedToggle,
    StatusPill,
    Banner
  } from '@frc2064/ui';
  import { Upload } from 'lucide-svelte';
  import ReceiptReview from '$lib/components/expenses/ReceiptReview.svelte';

  let status = $state<ReceiptSummary['status']>('pending');
  let cursors = $state<(string | null)[]>([null]);
  let result = $state<FunctionReturnType<typeof api.receipts.list>>();
  let sync = $state<FunctionReturnType<typeof api.receiptSync.status>>();
  let selected = $state<ReceiptSummary>();
  let error = $state('');
  let uploading = $state(false);
  let dragOver = $state(false);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  const expense = $derived(page.url.searchParams.get('expense') || undefined);
  const deposit = $derived(page.url.searchParams.get('deposit') || undefined);
  const bank = $derived(page.url.searchParams.get('bank') || undefined);
  const isFiltered = $derived(Boolean(expense || deposit || bank));
  const mentor = $derived(cacao.authReady && cacao.currentUser.role === 'admin');

  $effect(() => {
    if (!mentor) return;
    const client = getConvexClient();
    result = undefined;
    error = '';
    return client?.onUpdate(
      api.receipts.list,
      {
        status,
        expense,
        deposit,
        bank,
        paginationOpts: { cursor: cursors[cursors.length - 1], numItems: 20 }
      },
      (rows) => {
        result = rows;
      },
      () => {
        error = 'Could not load receipts.';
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
        error = 'Could not check the mailbox connection.';
      }
    );
  });

  async function handleUploadFile(chosen: File | null | undefined) {
    if (!chosen || uploading) return;
    const client = getConvexClient();
    if (!client) {
      error = 'Connect to Cacao before uploading receipts.';
      return;
    }
    uploading = true;
    error = '';
    try {
      const inspected = await inspectReceiptFile(chosen);
      const upload = await uploadReceiptToStorage(chosen, inspected);
      const created = await client.mutation(api.receipts.uploadToInbox, {
        upload: {
          ...upload,
          storageId: upload.storageId as Id<'_storage'>
        }
      });
      status = 'pending';
      cursors = [null];
      selected = created;
      cacao.showToast('Receipt uploaded — review details to link or create an expense');
    } catch (e) {
      error =
        e instanceof ConvexError
          ? String(e.data)
          : e instanceof Error
            ? e.message
            : 'Could not upload the receipt.';
    } finally {
      uploading = false;
      if (fileInputEl) fileInputEl.value = '';
    }
  }
</script>

<svelte:head><title>Receipt inbox · Cacao</title></svelte:head>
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

  <PageHeader title={isFiltered ? 'Linked receipts' : 'Receipt inbox'}>
    {#snippet actions()}
      <a class="btn btn-text" href="/money">Back to expenses</a>
      <button
        type="button"
        class="btn btn-filled"
        disabled={uploading}
        onclick={() => fileInputEl?.click()}
      >
        <Upload size={18} />
        <span>{uploading ? 'Uploading…' : 'Upload receipt'}</span>
      </button>
    {/snippet}
  </PageHeader>

  <div class="space-y-4">
    {#if isFiltered}
      <a href="/money/receipts" class="btn btn-tonal">All receipts</a>
    {:else}
      <div
        role="button"
        tabindex="0"
        aria-label="Drop a PDF or image receipt to upload to the inbox"
        class="flex cursor-pointer flex-col items-start justify-between gap-3 rounded-[20px] p-4 transition-colors sm:flex-row sm:items-center"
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
              {uploading ? 'Reading and uploading receipt…' : dragOver ? 'Drop receipt to upload' : 'Upload a receipt PDF or photo'}
            </p>
            <p
              class="type-body-sm"
              style={dragOver ? 'color: inherit; opacity: 0.85' : 'color: var(--color-on-surface-variant)'}
            >
              Stored privately in Cacao and compressed automatically before upload. PDFs extract vendor, total, date, and order number.
            </p>
          </div>
        </div>
        <span class="btn btn-tonal btn-sm shrink-0">Choose file</span>
      </div>

      {#if sync?.error}
        <Banner tone="warning" title="Mailbox needs attention">{sync.error}</Banner>
      {:else if sync && !sync.connected}
        <Banner tone="info" title="Email sync not connected">
          Upload PDF or photo receipts directly above, or connect the team Gmail mailbox using the receipt setup instructions in the repository.
        </Banner>
      {:else if sync}
        <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
          {sync.lastSuccess ? 'Mailbox last synced ' + new Date(sync.lastSuccess).toLocaleString() : 'Waiting for the first mailbox sync'}
        </p>
      {/if}

      <SegmentedToggle
        ariaLabel="Receipt status"
        options={[
          { value: 'pending', label: 'Needs review' },
          { value: 'linked', label: 'Linked' },
          { value: 'dismissed', label: 'Dismissed' }
        ]}
        bind:value={status}
        onchange={() => {
          cursors = [null];
        }}
      />
    {/if}

    {#if error}
      <Banner tone="error" title={error} />
    {:else if !result}
      <p class="type-body" role="status">Loading receipts…</p>
    {:else if result.page.length}
      <SegmentedList ariaLabel="Receipts">
        {#each result.page as r (r._id)}
          <SegmentedRow
            title={r.subject}
            subtitle={r.vendor || r.originalName || 'Uploaded receipt'}
            interactive
            onclick={() => {
              selected = r;
            }}
            class="type-num"
          >
            {#snippet trailing()}
              <div class="flex flex-wrap items-center justify-end gap-2">
                <StatusPill tone={r.source === 'upload' ? 'teal' : 'neutral'} size="sm">
                  {r.source === 'upload' ? 'Uploaded' : 'Gmail'}
                </StatusPill>
                <span class="type-label type-num">
                  {r.date}{r.total !== undefined ? ' · ' + formatUSD(r.total) : ''}
                </span>
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    {:else}
      <p class="type-body" style="color: var(--color-on-surface-variant)">No receipts in this view.</p>
    {/if}

    <div class="flex gap-2">
      {#if cursors.length > 1}
        <button class="btn btn-text" onclick={() => { cursors = cursors.slice(0, -1); }}>Previous</button>
      {/if}
      {#if result && !result.isDone}
        <button class="btn btn-tonal" onclick={() => { if (result) cursors = [...cursors, result.continueCursor]; }}>Next</button>
      {/if}
    </div>
  </div>

  {#if selected}
    {#key selected._id}
      <ReceiptReview receipt={selected} onclose={() => { selected = undefined; }} />
    {/key}
  {/if}
{:else if cacao.authReady}
  <Banner tone="info" title="Mentor access required">
    <a href="/money" class="btn btn-text">Back to expenses</a>
  </Banner>
{/if}
