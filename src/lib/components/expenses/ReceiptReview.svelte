<script lang="ts">
  import { untrack } from 'svelte';
  import { ConvexError } from 'convex/values';
  import type { FunctionArgs, FunctionReturnType } from 'convex/server';
  import { api } from '../../../../convex/_generated/api';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import { getConvexClient } from '$lib/convex/client';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { ReceiptSummary, ExpenseCategory, ExpenseAccount } from '$lib/types';
  import { buildLedger } from '$lib/finance/ledger';
  import { ACCOUNT_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD, parseMoneyInput } from '$lib/finance/currency';
  import { seasonForDate } from '$lib/finance/dates';
  import {
    downloadReceiptOriginal,
    fetchReceiptOriginal,
    openReceiptPreview
  } from '$lib/receipts/client';
  import { M3Modal, M3Select, M3Input, Banner, Card, StatusPill } from '@frc2064/ui';
  import { Download, Eye, Trash2 } from 'lucide-svelte';

  let { receipt, onclose }: { receipt: ReceiptSummary; onclose: () => void } = $props();
  const r = untrack(() => receipt);
  const id = r._id as Id<'receipts'>;
  const isUpload = r.source === 'upload';

  let open = $state(true);
  let detail = $state<FunctionReturnType<typeof api.receipts.detail>>();
  let target = $state('');
  let mode = $state('attach');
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
  const ledger = $derived(
    buildLedger({
      expenses: cacao.expenses,
      deposits: [],
      hcbTransactions: cacao.hcbTransactions,
      season: 'all'
    })
  );
  const expenses = $derived(cacao.expenses.filter((e) => e.status !== 'rejected'));
  const bank = $derived(ledger.entries.filter((e) => e.direction === 'out' && e.hcbTransaction));
  const reconciled = $derived(
    new Map(
      ledger.entries
        .filter((e) => e.expense && e.hcbTransactionId)
        .map((e) => [e.expense!._id, e.hcbTransactionId!])
    )
  );
  const selectedExpense = $derived(expenses.find((e) => 'expense/' + e._id === target));
  const canPurchase = $derived(
    selectedExpense?.status === 'approved' &&
      selectedExpense.currency === 'USD' &&
      selectedExpense.paymentMethod !== 'personal_reimbursement' &&
      !r.shipping
  );
  const purchase = $derived(target === 'create' || (canPurchase && mode === 'purchase'));
  const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  function rank(name: string, total: number, day: string, orderNumber?: string) {
    const a = normalized(name);
    const b = normalized(r.vendor);
    const vendorMatch = a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
    if (vendorMatch && orderNumber && orderNumber.toLowerCase() === r.orderNumber?.toLowerCase()) return 2;
    return vendorMatch && total === r.total && Math.abs(Date.parse(day) - Date.parse(r.date)) <= 7 * 86400000
      ? 1
      : 0;
  }

  const options = $derived.by(() => {
    const previous = detail?.matches ?? [];
    const choices = [
      ...expenses.map((e) => ({
        value: 'expense/' + e._id,
        label: `${e.vendor} · ${e.title} · ${formatUSD(e.finalPaidAmount ?? e.amount)}`,
        score: previous.some(
          (p) => p.expenseId === e._id || (p.bankId && p.bankId === reconciled.get(e._id))
        )
          ? 3
          : rank(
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
          ? 3
          : rank(e.title, e.amount, e.date)
      }))
    ];
    choices.sort((a, b) => b.score - a.score);
    return [
      { value: '', label: 'Choose a match' },
      ...choices.map((c) => ({ value: c.value, label: (c.score ? 'Suggested · ' : '') + c.label })),
      ...(r.shipping ? [] : [{ value: 'create', label: 'Create a new expense' }])
    ];
  });

  $effect(() =>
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

  async function submit(dismiss = false) {
    if (!client || busy) return;
    error = '';
    let decision: FunctionArgs<typeof api.receipts.review>['decision'];
    if (dismiss) decision = { kind: 'dismiss' };
    else if (purchase) {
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
      decision = { kind: 'attach', expenseId: selectedExpense._id as Id<'expenses'> };
    } else if (target.startsWith('bank/')) {
      decision = { kind: 'bank', transactionId: target.slice(5) };
    } else return;
    busy = true;
    try {
      await client.mutation(api.receipts.review, { id, decision });
      cacao.showToast(dismiss ? 'Receipt dismissed' : 'Receipt linked');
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

    {#if r.status === 'pending'}
      <form
        class="space-y-4"
        onsubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <M3Select
          label="Expense or bank charge"
          bind:value={target}
          {options}
          required
          class="type-num"
          onchange={() => {
            mode = 'attach';
            account = '';
          }}
        />
        {#if canPurchase}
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
            <button class="btn btn-filled" type="submit" disabled={busy || !target || !detail}>
              {target === 'create' ? 'Create expense' : purchase ? 'Record purchase' : 'Attach receipt'}
            </button>
          </div>
        </div>
      </form>
    {:else if r.status === 'linked'}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="type-body type-num">
          Linked to {r.depositId
            ? (cacao.incomeDeposits.find((d) => d._id === r.depositId)?.title ?? 'a deposit')
            : (cacao.expenses.find((e) => e._id === r.expenseId)?.title ??
              cacao.hcbTransactions.find((t) => t.id === r.hcbTransactionId)?.memo ??
              (r.expenseId ? 'an expense' : 'a bank charge'))}.
        </p>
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
