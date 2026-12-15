<script lang="ts">
  import { untrack } from 'svelte';
  import { ConvexError } from 'convex/values';
  import type { FunctionArgs, FunctionReturnType } from 'convex/server';
  import { api } from '../../../../convex/_generated/api';
  import type { Id } from '../../../../convex/_generated/dataModel';
  import { getConvexClient, convexUrl } from '$lib/convex/client';
  import { fetchConvexToken } from '$lib/auth/google.svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { ReceiptSummary, ExpenseCategory, ExpenseAccount } from '$lib/types';
  import { buildLedger } from '$lib/finance/ledger';
  import { ACCOUNT_META, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { seasonForDate } from '$lib/finance/dates';
  import { M3Modal, M3Select, M3Input, Banner, Card } from '@frc2064/ui';

  let { receipt, onclose }: { receipt: ReceiptSummary; onclose: () => void } = $props();
  const r = untrack(() => receipt);
  const id = r._id as Id<'receipts'>;
  let open = $state(true);
  let detail = $state<FunctionReturnType<typeof api.receipts.detail>>();
  let target = $state('');
  let mode = $state('attach');
  let account = $state<ExpenseAccount | ''>('');
  let date = $state(r.date);
  let amount = $state<number | undefined>(r.total);
  let order = $state(r.orderNumber ?? '');
  let title = $state('');
  let vendor = $state(r.vendor);
  let category = $state<ExpenseCategory>('uncategorized');
  let season = $state(untrack(() => cacao.seasons.find(s => s.label === seasonForDate(r.date))?._id ?? ''));
  let busy = $state(false);
  let error = $state('');
  const client = getConvexClient();
  const ledger = $derived(buildLedger({ expenses: cacao.expenses, deposits: [], hcbTransactions: cacao.hcbTransactions, season: 'all' }));
  const expenses = $derived(cacao.expenses.filter(e => e.status !== 'rejected'));
  const bank = $derived(ledger.entries.filter(e => e.direction === 'out' && e.hcbTransaction));
  const reconciled = $derived(new Map(ledger.entries.filter(e => e.expense && e.hcbTransactionId)
    .map(e => [e.expense!._id, e.hcbTransactionId!])));
  const selectedExpense = $derived(expenses.find(e => 'expense/' + e._id === target));
  const canPurchase = $derived(selectedExpense?.status === 'approved' && selectedExpense.currency === 'USD' &&
    selectedExpense.paymentMethod !== 'personal_reimbursement' && !r.shipping);
  const purchase = $derived(target === 'create' || (canPurchase && mode === 'purchase'));
  const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  function rank(name: string, total: number, day: string, orderNumber?: string) {
    const a = normalized(name), b = normalized(r.vendor);
    const vendorMatch = a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a));
    if (vendorMatch && orderNumber && orderNumber.toLowerCase() === r.orderNumber?.toLowerCase()) return 2;
    return vendorMatch && total === r.total && Math.abs(Date.parse(day) - Date.parse(r.date)) <= 7 * 86400000 ? 1 : 0;
  }
  const options = $derived.by(() => {
    const previous = detail?.matches ?? [];
    const choices = [
      ...expenses.map(e => ({ value: 'expense/' + e._id, label: `${e.vendor} · ${e.title} · $${(e.finalPaidAmount ?? e.amount).toFixed(2)}`,
        score: previous.some(p => p.expenseId === e._id || (p.bankId && p.bankId === reconciled.get(e._id))) ? 3 : rank(e.vendor, e.finalPaidAmount ?? e.amount,
          e.date || new Date(e.createdAt).toISOString().slice(0,10), e.orderNumber) })),
      ...bank.map(e => ({ value: 'bank/' + e.hcbTransaction!.id,
        label: `Bank charge · ${e.title} · $${e.amount.toFixed(2)} · ${e.date}`,
        score: previous.some(p => p.bankId === e.hcbTransaction!.id) ? 3 : rank(e.title, e.amount, e.date) }))
    ];
    choices.sort((a,b) => b.score - a.score);
    return [{ value: '', label: 'Choose a match' }, ...choices.map(c => ({ value: c.value, label: (c.score ? 'Suggested · ' : '') + c.label })),
      ...(r.shipping ? [] : [{ value: 'create', label: 'Create a new expense' }])];
  });

  $effect(() => client?.onUpdate(api.receipts.detail, { id }, d => { detail = d; },
    () => { error = 'Could not load the receipt.'; }));

  async function download(index?: number) {
    busy = true;
    error = '';
    try {
      const token = await fetchConvexToken();
      if (!token) throw new Error();
      const res = await fetch(convexUrl.replace('.convex.cloud', '.convex.site') + '/receipts/original?id=' + encodeURIComponent(id),
        { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
      if (!res.ok) throw new Error();
      let file = await res.blob(), name = 'receipt.eml';
      if (index !== undefined) {
        const { default: PostalMime } = await import('postal-mime');
        const part = (await PostalMime.parse(await file.arrayBuffer())).attachments[index];
        if (!part || typeof part.content === 'string') throw new Error();
        file = new Blob([Uint8Array.from(new Uint8Array(part.content))], { type: 'application/octet-stream' });
        name = part.filename || 'attachment';
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { error = 'Download failed. Check your connection and mentor access.'; }
    finally { busy = false; }
  }

  async function submit(dismiss = false) {
    if (!client || busy) return;
    error = '';
    let decision: FunctionArgs<typeof api.receipts.review>['decision'];
    if (dismiss) decision = { kind: 'dismiss' };
    else if (purchase) {
      if (!account || amount === undefined) return;
      const paid = { account, total: Number(amount), date, orderNumber: order.trim() || undefined };
      if (target === 'create') decision = { ...paid, kind: 'create', title, vendor, category, seasonId: season as Id<'seasons'> };
      else if (selectedExpense) decision = { ...paid, kind: 'purchase', expenseId: selectedExpense._id as Id<'expenses'> };
      else return;
    } else if (selectedExpense) decision = { kind: 'attach', expenseId: selectedExpense._id as Id<'expenses'> };
    else if (target.startsWith('bank/')) decision = { kind: 'bank', transactionId: target.slice(5) };
    else return;
    busy = true;
    try {
      await client.mutation(api.receipts.review, { id, decision });
      cacao.showToast(dismiss ? 'Receipt dismissed' : 'Receipt linked');
      onclose();
    } catch (e) { error = e instanceof ConvexError ? String(e.data) : 'Could not save the review. Please try again.'; }
    finally { busy = false; }
  }
</script>

<M3Modal bind:open {onclose} title={r.subject} description={r.vendor}>
  <div class="space-y-4">
    <p class="type-body type-num">{r.date} · {r.total === undefined ? 'Total needs review' : '$' + r.total.toFixed(2)}
      {r.orderNumber ? ' · Order ' + r.orderNumber : ''}</p>
    {#if error}<Banner tone="error" title={error} />{/if}
    {#if detail}
      {#if detail.notice}<Banner tone="warning" title={detail.notice} />{/if}
      {#if detail.excerpt}<Card variant="recessed"><p class="type-body type-num max-h-48 overflow-auto whitespace-pre-wrap break-words">{detail.excerpt}</p></Card>{/if}
      <div class="flex flex-wrap gap-2">
        {#each detail.attachments as file (file.index)}
          <button type="button" class="btn btn-tonal max-w-full" disabled={busy} onclick={() => download(file.index)}><span class="truncate">{file.name}</span></button>
        {/each}
        {#if detail.archived}<button class="btn btn-text" disabled={busy} onclick={() => download()}>Download original email</button>{/if}
        <a class="btn btn-text" target="_blank" rel="noreferrer" href={detail.gmailUrl}>Open in Gmail</a>
      </div>
    {/if}
    {#if r.status === 'pending'}
      <form class="space-y-4" onsubmit={e => { e.preventDefault(); submit(); }}>
        <M3Select label="Expense or bank charge" bind:value={target} {options} required class="type-num" onchange={() => { mode = 'attach'; account = ''; }} />
        {#if canPurchase}
          <M3Select label="Review action" bind:value={mode} onchange={() => { account = selectedExpense?.account ?? ''; }} options={[{ value: 'attach', label: 'Attach receipt only' },
            { value: 'purchase', label: 'Record purchase and attach receipt' }]} />
        {/if}
        {#if target === 'create'}
          <M3Input label="Public expense title" bind:value={title} required />
          <M3Input label="Public vendor name" bind:value={vendor} required />
          <M3Select label="Category" bind:value={category} options={Object.entries(EXPENSE_CATEGORY_META).map(([value,m]) => ({ value, label: m.label }))} />
          <M3Select label="Season" bind:value={season} required class="type-num" options={[{value:'',label:'Choose season'}, ...cacao.seasons.map(s => ({value:s._id,label:s.label}))]} />
        {/if}
        {#if purchase}
          <div class="grid gap-3 sm:grid-cols-2">
            <M3Input label="Amount paid in USD" type="number" min="0.01" step="0.01" bind:value={amount} required inputClass="type-num" />
            <M3Input label="Purchase date" type="date" bind:value={date} required inputClass="type-num" />
            <M3Select label="Paying account" bind:value={account} required options={[{value:'',label:'Choose account'},
              ...cacao.accountConfigs.map(a => ({value:a.account,label:ACCOUNT_META[a.account].label})), {value:'none',label:'No team account'}]} />
            <M3Input label="Public order number" bind:value={order} inputClass="type-num" />
          </div>
        {/if}
        <div class="flex flex-wrap justify-end gap-2">
          <button class="btn btn-text" type="button" disabled={busy} onclick={() => submit(true)}>Dismiss</button>
          <button class="btn btn-filled" type="submit" disabled={busy || !target || !detail}>{target === 'create' ? 'Create expense' : purchase ? 'Record purchase' : 'Attach receipt'}</button>
        </div>
      </form>
    {:else if r.status === 'linked'}
      <p class="type-body type-num">Linked to {cacao.expenses.find(e => e._id === r.expenseId)?.title ??
        cacao.hcbTransactions.find(t => t.id === r.hcbTransactionId)?.memo ?? (r.expenseId ? 'an expense' : 'a bank charge')}.</p>
    {/if}
  </div>
</M3Modal>
