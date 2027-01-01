<script lang="ts">
  import { ConvexError } from 'convex/values';
  import type { FunctionReturnType } from 'convex/server';
  import { api } from '../../../../convex/_generated/api';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import { getConvexClient } from '$lib/convex/client';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { formatDay } from '$lib/finance/dates';
  import {
    ACCEPTED_RECEIPT_INPUT,
    downloadReceiptOriginal,
    formatFileSize,
    inspectReceiptFile,
    openReceiptPreview,
    type ParsedReceiptFile
  } from '$lib/receipts/client';
  import { M3Input, SegmentedList, SegmentedRow, StatusPill } from '@frc2064/ui';
  import {
    Download,
    Eye,
    FileText,
    Image,
    Link2,
    Mail,
    Sparkles,
    Trash2,
    Upload,
    X
  } from 'lucide-svelte';

  interface Props {
    file?: File | null;
    parsed?: ParsedReceiptFile | null;
    parsing?: boolean;
    legacyUrl?: string;
    showLegacyUrlOption?: boolean;
    expenseId?: string;
    depositId?: string;
    label?: string;
    helper?: string;
    disabled?: boolean;
    hasUnappliedSuggestions?: boolean;
    onparsed?: (data: ParsedReceiptFile) => void;
    onapplyall?: (data: ParsedReceiptFile) => void;
  }

  let {
    file = $bindable<File | null>(null),
    parsed = $bindable<ParsedReceiptFile | null>(null),
    parsing = $bindable(false),
    legacyUrl = $bindable(''),
    showLegacyUrlOption = true,
    expenseId,
    depositId,
    label = 'Receipt or invoice (PDF, photo or email)',
    helper = 'Stored privately in Cacao — only mentors can open uploaded receipts. PDFs and saved emails auto-fill order details.',
    disabled = false,
    hasUnappliedSuggestions = false,
    onparsed,
    onapplyall
  }: Props = $props();

  let inputEl = $state<HTMLInputElement | null>(null);
  let dragOver = $state(false);
  let localError = $state('');
  let showLinkInput = $state(false);
  let linkedResult = $state<FunctionReturnType<typeof api.receipts.list>>();
  let busyReceiptId = $state<string | null>(null);

  const readFrom = $derived(
    parsed?.mimeType === 'application/pdf' ? 'PDF' : parsed?.mimeType === 'message/rfc822' ? 'email' : ''
  );
  const isAdmin = $derived(cacao.currentUser.role === 'admin');
  const linkedReceipts = $derived(linkedResult?.page ?? []);
  const shouldShowLinkField = $derived(showLinkInput || Boolean(legacyUrl.trim()));

  $effect(() => {
    if (!isAdmin || (!expenseId && !depositId)) {
      linkedResult = undefined;
      return;
    }
    const client = getConvexClient();
    if (!client) return;
    return client.onUpdate(
      api.receipts.list,
      {
        status: 'linked',
        expense: expenseId,
        deposit: depositId,
        paginationOpts: { cursor: null, numItems: 20 }
      },
      (rows) => {
        linkedResult = rows;
      },
      () => {
        linkedResult = undefined;
      }
    );
  });

  const sizeSummary = $derived.by(() => {
    if (!file) return '';
    if (parsed && parsed.compacted && parsed.storedSizeBytes < file.size) {
      const savedPct = Math.round(((file.size - parsed.storedSizeBytes) / file.size) * 100);
      return `${formatFileSize(file.size)} → ${formatFileSize(parsed.storedSizeBytes)} (−${savedPct}%)`;
    }
    return formatFileSize(file.size);
  });

  const extractedSummary = $derived.by(() => {
    if (!parsed) return '';
    const parts: string[] = [];
    if (parsed.vendor) parts.push(parsed.vendor);
    if (parsed.total !== undefined) parts.push(formatUSD(parsed.total));
    if (parsed.purchaseDate) parts.push(formatDay(parsed.purchaseDate));
    if (parsed.orderNumber) parts.push(`Order ${parsed.orderNumber}`);
    if (parsed.expectedDeliveryDate) parts.push(`Est. delivery ${formatDay(parsed.expectedDeliveryDate)}`);
    return parts.join(' · ');
  });

  async function handleFile(chosen: File | null | undefined) {
    if (!chosen || disabled) return;
    localError = '';
    parsing = true;
    try {
      const inspected = await inspectReceiptFile(chosen);
      file = chosen;
      parsed = inspected;
      onparsed?.(inspected);
    } catch (e) {
      file = null;
      parsed = null;
      localError = e instanceof Error ? e.message : 'Could not read that file.';
    } finally {
      parsing = false;
      if (inputEl) inputEl.value = '';
    }
  }

  function clearFile() {
    file = null;
    parsed = null;
    localError = '';
    if (inputEl) inputEl.value = '';
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    if (disabled) return;
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) void handleFile(dropped);
  }

  async function viewExisting(id: string, name?: string) {
    busyReceiptId = id;
    localError = '';
    try {
      await openReceiptPreview(id, name ?? 'receipt.pdf');
    } catch (e) {
      localError = e instanceof Error ? e.message : 'Could not open receipt.';
    } finally {
      busyReceiptId = null;
    }
  }

  async function downloadExisting(id: string, name?: string) {
    busyReceiptId = id;
    localError = '';
    try {
      await downloadReceiptOriginal(id, name ?? 'receipt');
    } catch (e) {
      localError = e instanceof Error ? e.message : 'Could not download receipt.';
    } finally {
      busyReceiptId = null;
    }
  }

  async function removeExisting(id: string, title: string) {
    const client = getConvexClient();
    if (!client) return;
    if (!confirm(`Delete uploaded receipt "${title}"?`)) return;
    busyReceiptId = id;
    localError = '';
    try {
      await client.mutation(api.receipts.remove, { id: id as Id<'receipts'> });
      cacao.showToast('Receipt removed', 'info');
    } catch (e) {
      localError = e instanceof ConvexError ? String(e.data) : 'Could not delete receipt.';
    } finally {
      busyReceiptId = null;
    }
  }
</script>

<div class="field space-y-2.5">
  <div class="flex items-center justify-between gap-2">
    <span class="field-label">{label}</span>
    {#if showLegacyUrlOption && !shouldShowLinkField}
      <button
        type="button"
        class="btn btn-text btn-sm"
        disabled={disabled}
        onclick={() => (showLinkInput = true)}
      >
        <Link2 size={14} aria-hidden="true" />
        <span>Or paste external link</span>
      </button>
    {/if}
  </div>

  <input
    bind:this={inputEl}
    type="file"
    accept={ACCEPTED_RECEIPT_INPUT}
    class="sr-only"
    tabindex="-1"
    aria-hidden="true"
    onchange={(e) => void handleFile(e.currentTarget.files?.[0])}
  />

  {#if file}
    <div
      class="rounded-2xl p-3.5 transition-colors"
      style="background: var(--color-surface-container-high)"
    >
      <div class="flex items-start gap-3">
        <div
          class="grid h-10 w-10 shrink-0 place-items-center rounded-full"
          style="background: var(--color-primary-container); color: var(--color-on-primary-container)"
        >
          {#if parsed?.mimeType === 'application/pdf'}
            <FileText size={18} aria-hidden="true" />
          {:else if parsed?.mimeType === 'message/rfc822'}
            <Mail size={18} aria-hidden="true" />
          {:else}
            <Image size={18} aria-hidden="true" />
          {/if}
        </div>

        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <p class="type-title truncate">{file.name}</p>
            <span class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
              {sizeSummary}
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            {#if parsing}
              <StatusPill tone="info" size="sm">Reading file…</StatusPill>
            {:else if readFrom && extractedSummary}
              <StatusPill tone="success" size="sm" icon={Sparkles}>Read from {readFrom}</StatusPill>
            {:else if parsed?.notice}
              <StatusPill tone="warning" size="sm">Manual entry needed</StatusPill>
            {:else}
              <StatusPill tone="info" size="sm">Ready to upload</StatusPill>
            {/if}
          </div>

          {#if extractedSummary}
            <p class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
              {extractedSummary}
            </p>
          {:else if parsed?.notice}
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              {parsed.notice}
            </p>
          {/if}

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            {#if hasUnappliedSuggestions && readFrom && parsed && onapplyall}
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                disabled={disabled || parsing}
                onclick={() => parsed && onapplyall(parsed)}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>Fill form from {readFrom}</span>
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-text btn-sm"
              disabled={disabled || parsing}
              onclick={() => inputEl?.click()}
            >
              Replace file
            </button>
          </div>
        </div>

        <button
          type="button"
          class="icon-btn icon-btn-sm shrink-0"
          disabled={disabled || parsing}
          onclick={clearFile}
          aria-label="Remove selected receipt file"
          title="Remove file"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  {:else}
    <div
      role="button"
      tabindex={disabled ? -1 : 0}
      aria-label="Upload receipt PDF, photo or email"
      aria-disabled={disabled}
      class="flex cursor-pointer flex-col items-start justify-between gap-3 rounded-2xl p-4 transition-colors sm:flex-row sm:items-center"
      style={dragOver
        ? 'background: var(--color-primary-container); color: var(--color-on-primary-container)'
        : 'background: var(--color-surface); color: var(--color-on-surface)'}
      onclick={() => {
        if (!disabled) inputEl?.click();
      }}
      onkeydown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          inputEl?.click();
        }
      }}
      ondragover={(e) => {
        e.preventDefault();
        if (!disabled) dragOver = true;
      }}
      ondragleave={() => (dragOver = false)}
      ondrop={onDrop}
    >
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="grid h-10 w-10 shrink-0 place-items-center rounded-full"
          style={dragOver
            ? 'background: color-mix(in srgb, var(--color-on-primary-container) 14%, transparent)'
            : 'background: var(--color-surface-container-highest); color: var(--color-primary)'}
        >
          <Upload size={18} aria-hidden="true" />
        </div>
        <div class="min-w-0">
          <p class="type-title">
            {parsing ? 'Reading file…' : dragOver ? 'Drop receipt here' : 'Drop a PDF, photo or email here'}
          </p>
          <p
            class="type-body-sm"
            style={dragOver ? 'color: inherit; opacity: 0.85' : 'color: var(--color-on-surface-variant)'}
          >
            PDF, PNG, JPG, WebP or a saved email (.eml) · PDFs and emails auto-fill details
          </p>
        </div>
      </div>

      <span class="btn btn-tonal btn-sm shrink-0">
        Choose file
      </span>
    </div>
  {/if}

  {#if helper && !localError}
    <p class="field-helper">{helper}</p>
  {/if}

  {#if localError}
    <p class="field-error" role="alert">{localError}</p>
  {/if}

  {#if isAdmin && linkedReceipts.length > 0}
    <div class="space-y-1.5 pt-1">
      <p class="type-label-sm" style="color: var(--color-on-surface-variant)">
        Attached receipts ({linkedReceipts.length})
      </p>
      <SegmentedList ariaLabel="Attached receipts">
        {#each linkedReceipts as item (item._id)}
          <SegmentedRow
            title={item.originalName || item.subject}
            subtitle={`${item.source === 'upload' ? 'Uploaded' : 'Gmail'} · ${formatDay(item.date)}${item.total !== undefined ? ' · ' + formatUSD(item.total) : ''}`}
            class="type-num"
          >
            {#snippet trailing()}
              <div class="flex items-center gap-1">
                {#if item.source === 'upload'}
                  <button
                    type="button"
                    class="icon-btn icon-btn-sm"
                    disabled={busyReceiptId === item._id}
                    onclick={() => void viewExisting(item._id, item.originalName)}
                    aria-label={`View ${item.originalName || item.subject}`}
                    title="View in new tab"
                  >
                    <Eye size={16} />
                  </button>
                  <button
                    type="button"
                    class="icon-btn icon-btn-sm"
                    disabled={busyReceiptId === item._id}
                    onclick={() => void downloadExisting(item._id, item.originalName)}
                    aria-label={`Download ${item.originalName || item.subject}`}
                    title="Download"
                  >
                    <Download size={16} />
                  </button>
                  <button
                    type="button"
                    class="icon-btn icon-btn-sm"
                    disabled={busyReceiptId === item._id}
                    onclick={() => void removeExisting(item._id, item.originalName || item.subject)}
                    aria-label={`Delete ${item.originalName || item.subject}`}
                    title="Delete receipt"
                  >
                    <Trash2 size={16} />
                  </button>
                {:else}
                  <a
                    href={expenseId
                      ? `/money/receipts?expense=${encodeURIComponent(expenseId)}`
                      : depositId
                        ? `/money/receipts?deposit=${encodeURIComponent(depositId)}`
                        : '/money/receipts'}
                    class="btn btn-text btn-sm"
                  >
                    Open
                  </a>
                {/if}
              </div>
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    </div>
  {/if}

  {#if shouldShowLinkField}
    <M3Input
      label="External receipt link (optional)"
      type="url"
      placeholder="https://hcb.hackclub.com/..."
      bind:value={legacyUrl}
      disabled={disabled}
      helper="Optional external link (e.g. an HCB transaction URL) if you prefer not to upload a file"
    />
  {/if}
</div>
