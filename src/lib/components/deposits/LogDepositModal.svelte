<script lang="ts">
  import type { IncomeDeposit, IncomeCategory, DepositAccount, DepositStatus } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, M3Textarea } from '@frc2064/ui';
  import DonorNameInput from '$lib/components/donors/DonorNameInput.svelte';
  import ReceiptUploadField from '$lib/components/expenses/ReceiptUploadField.svelte';
  import { defaultSeasonId, seasonLabelFor, seasonIdOptions } from '$lib/components/finance/seasons';
  import { Plus } from 'lucide-svelte';
  import {
    DEPOSIT_FORM_CATEGORIES,
    INCOME_CATEGORY_META,
    ACCOUNT_META,
    MAJOR_DONOR_THRESHOLD
  } from '$lib/finance/categories';
  import { parseMoneyInput } from '$lib/finance/currency';
  import { uploadReceiptToStorage, type ParsedReceiptFile } from '$lib/receipts/client';

  interface Props {
    deposit?: IncomeDeposit | null;
    open: boolean;
    onclose: () => void;
  }

  let { deposit = null, open = $bindable(false), onclose }: Props = $props();

  let title = $state('');
  let amount = $state<string | number>('');
  let category = $state<IncomeCategory>('fundraising');
  let depositAccount = $state<DepositAccount>('school_account');
  let date = $state(new Date().toISOString().split('T')[0]);
  let status = $state<DepositStatus>('cleared');
  let receiptUrl = $state('');
  let notes = $state('');
  let donorName = $state('');
  let taxYear = $state<number>(new Date().getFullYear());
  let seasonId = $state('');
  let formError = $state('');
  let saving = $state(false);

  let receiptFile = $state<File | null>(null);
  let parsedReceipt = $state<ParsedReceiptFile | null>(null);
  let parsingReceipt = $state(false);
  let dateTouched = $state(false);

  $effect(() => {
    if (deposit) {
      title = deposit.title;
      amount = deposit.amount.toFixed(2);
      category = deposit.category;
      depositAccount = deposit.depositAccount;
      date = deposit.date;
      status = deposit.status ?? 'cleared';
      receiptUrl = deposit.receiptUrl || '';
      notes = deposit.notes || '';
      donorName = deposit.donorName || '';
      taxYear = deposit.taxYear ?? new Date().getFullYear();
      seasonId = deposit.seasonId;
    } else {
      title = '';
      amount = '';
      category = 'fundraising';
      depositAccount = 'school_account';
      date = new Date().toISOString().split('T')[0];
      status = 'cleared';
      receiptUrl = '';
      notes = '';
      donorName = '';
      taxYear = new Date().getFullYear();
      seasonId = defaultSeasonId(cacao.seasons, cacao.selectedSeason);
    }
    receiptFile = null;
    parsedReceipt = null;
    parsingReceipt = false;
    dateTouched = false;
    formError = '';
  });

  const categoryOptions = DEPOSIT_FORM_CATEGORIES.map((id) => ({
    value: id,
    label: INCOME_CATEGORY_META[id].label
  }));

  const accountOptions = Object.entries(ACCOUNT_META).map(([value, meta]) => ({
    value,
    label: meta.label
  }));

  const statusOptions = [
    { value: 'cleared', label: 'Cleared (in account)' },
    { value: 'pending', label: 'Still processing (pending)' }
  ];

  const seasonOptions = $derived(seasonIdOptions(cacao.seasons));

  function applyParsedReceipt(data: ParsedReceiptFile, force = false) {
    if (data.total !== undefined && (force || String(amount).trim() === '')) {
      amount = data.total.toFixed(2);
    }
    if (data.purchaseDate && (force || !dateTouched)) {
      date = data.purchaseDate;
    }
    if (!title.trim() && (data.suggestedTitle || data.vendor)) {
      title = data.suggestedTitle || data.vendor || '';
    }
  }

  async function handleSubmit() {
    if (saving || parsingReceipt) return;
    const parsedAmount = parseMoneyInput(amount);
    if (!title.trim() || parsedAmount === undefined || parsedAmount <= 0) {
      formError = 'A description and deposit amount greater than $0.00 are required.';
      return;
    }
    if (!seasonId) {
      formError = 'No season is available to file this deposit under yet.';
      return;
    }
    formError = '';
    saving = true;

    try {
      const receiptUpload = receiptFile
        ? await uploadReceiptToStorage(receiptFile, parsedReceipt)
        : undefined;

      // A deposit's season is authoritative, not inferred from its date: grant
      // money routinely arrives a season after the one it was applied for.
      const season = seasonLabelFor(cacao.seasons, seasonId);

      const ok = deposit
        ? await cacao.updateIncomeDeposit(
            {
              ...deposit,
              title: title.trim(),
              amount: parsedAmount,
              category,
              depositAccount,
              date,
              status,
              seasonId,
              season,
              receiptUrl: receiptUrl.trim() || undefined,
              notes: notes.trim() || undefined,
              donorName: donorName.trim() || undefined,
              taxYear: Number(taxYear) || undefined
            },
            receiptUpload
          )
        : await cacao.addIncomeDeposit(
            {
              title: title.trim(),
              amount: parsedAmount,
              category,
              depositAccount,
              date,
              status,
              seasonId,
              season,
              receiptUrl: receiptUrl.trim() || undefined,
              notes: notes.trim() || undefined,
              donorName: donorName.trim() || undefined,
              taxYear: Number(taxYear) || undefined
            },
            receiptUpload
          );

      if (ok) onclose();
    } catch (e) {
      formError = e instanceof Error ? e.message : 'Could not upload deposit slip or save deposit.';
    } finally {
      saving = false;
    }
  }

  function handleDelete() {
    if (deposit && confirm(`Delete deposit entry "${deposit.title}"?`)) {
      cacao.deleteIncomeDeposit(deposit._id);
      onclose();
    }
  }
</script>

{#if cacao.currentUser.role !== 'viewer'}
  <M3Modal
    bind:open
    {onclose}
    title={deposit ? 'Edit Bank Deposit' : 'Log Bank Deposit / Fundraiser'}
    description="Record money gained from fundraisers, merchandise, can drives, camps, and direct donations"
    hideDescriptionOnMobile
  >
    <form onsubmit={(e) => { e.preventDefault(); void handleSubmit(); }} class="space-y-4">
      <!-- Title & Amount -->
      <M3Input
        label="Fundraiser / Deposit Title"
        placeholder="e.g. Panera Bread Community Fundraiser Night"
        bind:value={title}
        required
      />

      <div class="grid sm:grid-cols-2 gap-3">
        <M3Input
          label="Amount Deposited ($ USD)"
          type="number"
          min="0.01"
          step="0.01"
          placeholder="0.00"
          inputClass="type-num"
          bind:value={amount}
          required
        />
        <M3Input
          label="Deposit Date"
          type="date"
          inputClass="type-num"
          bind:value={date}
          oninput={() => (dateTouched = true)}
          required
        />
      </div>

      <!-- Donor attribution. The name is resolved or created server-side in
           the same transaction as the deposit, so a gift can never commit with
           its donor lost; the suggestions exist to stop one person becoming
           two donors under two spellings. -->
      <div class="grid sm:grid-cols-2 gap-3">
        <DonorNameInput
          id="deposit_donor_name"
          label="Donor name (optional)"
          bind:value={donorName}
          helper="Who this gift is from, for donor totals"
        />
        <M3Input
          label="Tax Year"
          type="number"
          inputClass="type-num"
          bind:value={taxYear}
          helper="Calendar year this gift counts toward"
        />
      </div>

      <!-- Category & Destination Account -->
      <div class="grid sm:grid-cols-2 gap-3">
        <M3Select
          label="Revenue Category"
          bind:value={category as any}
          options={categoryOptions}
          helper={`Sponsor cheques and grant awards belong on the Sponsors and Grants tabs, not here. A single gift of $${MAJOR_DONOR_THRESHOLD.toFixed(2)} or more counts as a major donor.`}
        />
        <M3Select label="Deposited Into Account" bind:value={depositAccount as any} options={accountOptions} />
      </div>

      <div class="grid sm:grid-cols-2 gap-3">
        <M3Select
          label="Season"
          bind:value={seasonId}
          options={seasonOptions}
          helper="Which season this money belongs to, which is not always the year it landed in"
        />
        <M3Select
          label="Status"
          bind:value={status as any}
          options={statusOptions}
          helper="Pending deposits show under Still processing until they clear the account"
        />
      </div>

      <!-- Deposit Slip / Receipt Upload -->
      <ReceiptUploadField
        bind:file={receiptFile}
        bind:parsed={parsedReceipt}
        bind:parsing={parsingReceipt}
        bind:legacyUrl={receiptUrl}
        depositId={deposit?._id}
        disabled={saving}
        label="Deposit slip or receipt (optional)"
        helper="Upload a scan, PDF, or photo — stored privately in Cacao, never Google Drive."
        onparsed={(data) => applyParsedReceipt(data, false)}
      />

      <!-- Notes -->
      <M3Textarea
        id="deposit_notes"
        label="Notes & event details"
        bind:value={notes}
        rows={2}
        placeholder="e.g. 20% proceeds from dinner rush, 14,000 cans redeemed..."
      />

      <!-- Footer Actions -->
      {#if formError}
        <p class="field-error" role="alert">{formError}</p>
      {/if}

      <div class="form-actions pt-2">
        {#if deposit}
          <button
            type="button"
            onclick={handleDelete}
            disabled={saving}
            class="btn btn-text"
            style="color: var(--color-error)"
          >
            Delete
          </button>
        {:else}
          <div></div>
        {/if}

        <div class="form-actions-end">
          <button type="button" class="btn btn-text form-actions-cancel" disabled={saving} onclick={onclose}>
            Cancel
          </button>
          <button type="submit" class="btn btn-filled" disabled={saving || parsingReceipt}>
            <Plus size={14} />
            <span>
              {#if saving}
                {receiptFile ? 'Uploading file…' : 'Saving…'}
              {:else}
                {deposit ? 'Save changes' : 'Record deposit'}
              {/if}
            </span>
          </button>
        </div>
      </div>
    </form>
  </M3Modal>
{/if}
