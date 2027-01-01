<script lang="ts">
  import type {
    Expense,
    ExpenseAccount,
    ExpenseCategory,
    ExpenseStatus,
    PaymentMethod,
    CarrierType,
    DeliveryStatus
  } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, M3Textarea, Card } from '@frc2064/ui';
  import { Plus } from 'lucide-svelte';
  import DonorNameInput from '$lib/components/donors/DonorNameInput.svelte';
  import ReceiptUploadField from './ReceiptUploadField.svelte';
  import {
    ACCOUNT_META,
    EXPENSE_FORM_CATEGORIES,
    EXPENSE_CATEGORY_META,
    expenseCategoryTracksDelivery,
    suggestAccountForPaymentMethod
  } from '$lib/finance/categories';
  import { formatUSD, parseMoneyInput } from '$lib/finance/currency';
  import { defaultSeasonId, seasonLabelFor, seasonIdOptions } from '$lib/components/finance/seasons';
  import { todayISO } from '$lib/finance/dates';
  import { paidBackOn, recordsRepayment } from '$lib/finance/owed';
  import { uploadReceiptToStorage, type ParsedReceiptFile } from '$lib/receipts/client';

  interface Props {
    expense?: Expense | null;
    open: boolean;
    onclose: () => void;
  }

  let { expense = null, open = $bindable(false), onclose }: Props = $props();

  let title = $state('');
  let vendor = $state('');
  let amount = $state<string | number>('');
  let finalPaidAmount = $state<string | number>('');
  let category = $state<ExpenseCategory>(EXPENSE_FORM_CATEGORIES[0]);
  let itemLink = $state('');
  let receiptUrl = $state('');
  let linkedGrantId = $state('');
  let notes = $state('');
  let formError = $state('');
  let saving = $state(false);
  let status = $state<ExpenseStatus>('pending_approval');
  let paymentMethod = $state<PaymentMethod>('personal_reimbursement');
  let account = $state<ExpenseAccount>('none');
  let accountTouched = $state(false);
  let orderNumber = $state('');
  let trackingNumber = $state('');
  let carrier = $state<CarrierType>('UPS');
  let expectedDeliveryDate = $state('');
  let deliveryStatus = $state<DeliveryStatus>('ordered');
  let donorName = $state('');
  let taxYear = $state<number>(new Date().getFullYear());
  let purchaseDate = $state('');
  let repaymentDate = $state('');
  let seasonId = $state('');

  let receiptFile = $state<File | null>(null);
  let parsedReceipt = $state<ParsedReceiptFile | null>(null);
  let parsingReceipt = $state(false);

  $effect(() => {
    if (expense) {
      title = expense.title;
      vendor = expense.vendor;
      amount = expense.amount.toFixed(2);
      finalPaidAmount = (expense.finalPaidAmount ?? expense.amount).toFixed(2);
      category = expense.category;
      itemLink = expense.itemLink || '';
      receiptUrl = expense.receiptUrl || '';
      linkedGrantId = expense.linkedGrantId || '';
      notes = expense.notes || '';
      status = expense.status;
      paymentMethod = expense.paymentMethod || 'personal_reimbursement';
      account = expense.account ?? 'none';
      accountTouched = false;
      orderNumber = expense.orderNumber || '';
      trackingNumber = expense.trackingNumber || '';
      carrier = expense.carrier || 'UPS';
      expectedDeliveryDate = expense.expectedDeliveryDate || '';
      deliveryStatus = expense.deliveryStatus || 'ordered';
      donorName = expense.donorName || '';
      taxYear = expense.taxYear ?? new Date().getFullYear();
      seasonId = expense.seasonId;
      // Left blank rather than back-filled from the timestamps: an empty field
      // means "still inferred", which is exactly what the record says.
      purchaseDate = expense.date || '';
      repaymentDate = (expense.status === 'reimbursed' && paidBackOn(expense)) || todayISO();
    } else {
      title = '';
      vendor = '';
      amount = '';
      finalPaidAmount = '';
      category = EXPENSE_FORM_CATEGORIES[0];
      itemLink = '';
      receiptUrl = '';
      linkedGrantId = '';
      notes = '';
      status = 'pending_approval';
      paymentMethod = 'personal_reimbursement';
      account = 'none';
      accountTouched = false;
      orderNumber = '';
      trackingNumber = '';
      carrier = 'UPS';
      expectedDeliveryDate = '';
      deliveryStatus = 'ordered';
      donorName = '';
      taxYear = new Date().getFullYear();
      seasonId = defaultSeasonId(cacao.seasons, cacao.selectedSeason);
      purchaseDate = todayISO();
      repaymentDate = todayISO();
    }
    receiptFile = null;
    parsedReceipt = null;
    parsingReceipt = false;
    formError = '';
  });

  $effect(() => {
    if (accountTouched) return;
    if (expense?.account) return;
    // An old repayment with no account on record: leave it blank rather than guess.
    if (expense?.status === 'reimbursed') return;
    account = suggestAccountForPaymentMethod(paymentMethod);
  });

  const accountOptions = [
    ...Object.entries(ACCOUNT_META).map(([value, meta]) => ({ value, label: meta.label })),
    { value: 'none', label: 'No team account (voucher or unrepaid personal purchase)' }
  ];

  const seasonOptions = $derived(seasonIdOptions(cacao.seasons));

  const categoryOptions = EXPENSE_FORM_CATEGORIES.map((id) => ({
    value: id,
    label: EXPENSE_CATEGORY_META[id].label
  }));

  const ALL_STATUS_OPTIONS = [
    { value: 'pending_approval', label: 'Pending Approval' },
    { value: 'approved', label: 'Approved' },
    { value: 'purchased', label: 'Purchased' },
    { value: 'reimbursed', label: 'Reimbursed' },
    { value: 'donated', label: 'Donated (not reimbursed)' },
    { value: 'rejected', label: 'Rejected' }
  ];

  // Mirrors the server guard in `convex/expenses.ts`: non-admins cannot
  // approve, reject, reimburse, or jump an unapproved request to purchased,
  // while still seeing the current status when editing non-status fields.
  const statusOptions = $derived.by(() => {
    if (cacao.currentUser.role === 'admin') return ALL_STATUS_OPTIONS;
    const current = expense?.status;
    return ALL_STATUS_OPTIONS.filter((opt) => {
      if (opt.value === current) return true;
      if (opt.value === 'pending_approval' || opt.value === 'donated') return true;
      if (opt.value === 'purchased' && current === 'approved') return true;
      return false;
    });
  });

  const paymentMethodOptions = $derived([
    ...(expense?.paymentMethod === 'hcb_card' ? [{ value: 'hcb_card', label: 'Hack Club Bank Card' }] : []),
    { value: 'personal_reimbursement', label: 'Personal Card (Reimbursement)' },
    { value: 'school_po', label: 'Region 15 School PO / Check' },
    { value: 'grant_voucher', label: 'Grant Voucher / Credit' },
    { value: 'cash', label: 'Cash / Other' }
  ]);

  const carrierOptions = [
    { value: 'UPS', label: 'UPS' },
    { value: 'FedEx', label: 'FedEx' },
    { value: 'USPS', label: 'USPS' },
    { value: 'Amazon', label: 'Amazon Delivery' },
    { value: 'DHL', label: 'DHL' },
    { value: 'Local Pickup', label: 'Local Store Pickup' },
    { value: 'Other', label: 'Other' }
  ];

  const deliveryStatusOptions = [
    { value: 'ordered', label: 'Order Placed' },
    { value: 'shipped', label: 'In Transit' },
    { value: 'delivered', label: 'Delivered / In Shop' }
  ];

  const repaying = $derived(recordsRepayment(expense, { status, account }));
  const wasRepaidFrom = $derived(
    expense?.status === 'reimbursed' && expense.account && expense.account !== 'none'
  );
  const savedDate = $derived(repaying ? repaymentDate : purchaseDate);
  const parsedEstimate = $derived(parseMoneyInput(amount) ?? 0);
  const parsedFinalPaid = $derived(parseMoneyInput(finalPaidAmount));
  const tracksDelivery = $derived(expenseCategoryTracksDelivery(category));

  function applyParsedReceipt(data: ParsedReceiptFile, force = false) {
    if (data.suggestedTitle && (force || !title.trim())) title = data.suggestedTitle;
    if (data.vendor && (force || !vendor.trim())) vendor = data.vendor;
    if (data.total !== undefined) {
      if (force || String(finalPaidAmount).trim() === '') {
        finalPaidAmount = data.total.toFixed(2);
      }
      if (!expense && (force || String(amount).trim() === '')) {
        amount = data.total.toFixed(2);
      }
    }
    if (data.purchaseDate && (force || !purchaseDate)) purchaseDate = data.purchaseDate;
    if (data.orderNumber && (force || !orderNumber.trim())) orderNumber = data.orderNumber;
    if (data.expectedDeliveryDate && (force || !expectedDeliveryDate)) {
      expectedDeliveryDate = data.expectedDeliveryDate;
    }
  }

  const hasUnappliedSuggestions = $derived.by(() => {
    if (!parsedReceipt) return false;
    const p = parsedReceipt;
    if (p.suggestedTitle && title.trim() !== p.suggestedTitle) return true;
    if (p.vendor && vendor.trim() !== p.vendor) return true;
    if (p.total !== undefined && parseMoneyInput(finalPaidAmount) !== p.total) return true;
    if (p.purchaseDate && purchaseDate !== p.purchaseDate) return true;
    if (p.orderNumber && orderNumber.trim() !== p.orderNumber) return true;
    if (p.expectedDeliveryDate && expectedDeliveryDate !== p.expectedDeliveryDate) return true;
    return false;
  });

  async function handleSubmit() {
    if (saving || parsingReceipt) return;
    const parsedAmount = parseMoneyInput(amount);
    if (!title.trim() || !vendor.trim() || parsedAmount === undefined || parsedAmount <= 0) {
      formError = 'An item description, vendor, and amount greater than $0.00 are required.';
      return;
    }
    if (!seasonId) {
      formError = 'No season is available to book this expense against yet.';
      return;
    }
    if (status === 'reimbursed' && account === 'none' && (repaying || wasRepaidFrom)) {
      formError = 'Choose the team account that paid this back.';
      return;
    }
    if (repaying && !repaymentDate) {
      formError = 'Enter the day it was paid back.';
      return;
    }
    formError = '';
    saving = true;

    try {
      const receiptUpload = receiptFile
        ? await uploadReceiptToStorage(receiptFile, parsedReceipt)
        : undefined;
      const season = seasonLabelFor(cacao.seasons, seasonId);
      const finalPaid = parseMoneyInput(finalPaidAmount);

      const ok = expense
        ? await cacao.updateExpense(
            {
              ...expense,
              title: title.trim(),
              vendor: vendor.trim(),
              amount: parsedAmount,
              finalPaidAmount: finalPaid,
              category,
              itemLink: itemLink.trim() || undefined,
              receiptUrl: receiptUrl.trim() || undefined,
              // The key stays present even when the picker is on "General Team
              // Funds": `expenseLinkedGrantField` reads a present-and-empty key as a
              // deliberate unlink and sends `null`, and an absent one as "this form
              // has no grant picker, leave the link alone". Drop the key here and
              // unlinking a grant silently reverts on the next snapshot.
              linkedGrantId: linkedGrantId || undefined,
              notes: notes.trim() || undefined,
              status,
              seasonId,
              season,
              paymentMethod:
                status === 'purchased' || status === 'reimbursed' || status === 'approved'
                  ? paymentMethod
                  : expense.paymentMethod,
              account,
              orderNumber: orderNumber.trim() || undefined,
              trackingNumber: tracksDelivery ? trackingNumber.trim() || undefined : undefined,
              carrier: tracksDelivery && trackingNumber.trim() ? carrier : undefined,
              expectedDeliveryDate: tracksDelivery ? expectedDeliveryDate || undefined : undefined,
              date: savedDate || undefined,
              deliveryStatus: tracksDelivery ? deliveryStatus : undefined,
              donorName: status === 'donated' ? donorName.trim() || undefined : undefined,
              taxYear: status === 'donated' ? Number(taxYear) || undefined : undefined
            },
            receiptUpload
          )
        : await cacao.addExpense(
            {
              title: title.trim(),
              vendor: vendor.trim(),
              amount: parsedAmount,
              finalPaidAmount: finalPaid,
              currency: 'USD',
              category,
              status,
              seasonId,
              season,
              paymentMethod: paymentMethod || undefined,
              account,
              orderNumber: orderNumber.trim() || undefined,
              trackingNumber: tracksDelivery ? trackingNumber.trim() || undefined : undefined,
              carrier: tracksDelivery && trackingNumber.trim() ? carrier : undefined,
              expectedDeliveryDate: tracksDelivery ? expectedDeliveryDate || undefined : undefined,
              date: savedDate || undefined,
              deliveryStatus: tracksDelivery ? 'ordered' : undefined,
              itemLink: itemLink.trim() || undefined,
              receiptUrl: receiptUrl.trim() || undefined,
              linkedGrantId: linkedGrantId || undefined,
              notes: notes.trim() || undefined,
              donorName: status === 'donated' ? donorName.trim() || undefined : undefined,
              taxYear: status === 'donated' ? Number(taxYear) || undefined : undefined
            },
            receiptUpload
          );

      if (ok) onclose();
    } catch (e) {
      formError = e instanceof Error ? e.message : 'Could not upload receipt or save changes.';
    } finally {
      saving = false;
    }
  }

  function handleDelete() {
    if (expense && confirm(`Delete expense request "${expense.title}"?`)) {
      cacao.deleteExpense(expense._id);
      onclose();
    }
  }
</script>

{#if cacao.currentUser.role !== 'viewer'}
<M3Modal
  bind:open
  {onclose}
  title={expense ? 'Edit Expense / Purchase Record' : 'New Purchase Request'}
  description="Request robot parts, tools, materials, or log receipts and payment details"
  maxWidth="xl"
>
  <form onsubmit={(e) => { e.preventDefault(); void handleSubmit(); }} class="space-y-4">
    <!-- Description & Vendor -->
    <M3Input
      label="Item Description / Purpose"
      placeholder="e.g. Swerve Drive Wheel Modules & Bearings"
      bind:value={title}
      required
    />

    <div class="grid sm:grid-cols-2 gap-3">
      <M3Input
        label="Vendor / Supplier"
        placeholder="e.g. AndyMark, WCP, McMaster"
        bind:value={vendor}
        required
      />
      <M3Input
        label="Requested Estimate ($ USD)"
        type="number"
        min="0.01"
        step="0.01"
        placeholder="0.00"
        inputClass="type-num"
        bind:value={amount}
        required
      />
    </div>

    <!-- Category -->
    <div>
      <M3Select label="Expense Category" bind:value={category as any} options={categoryOptions} />
    </div>

    <!-- Linked Grant & Status -->
    <div class="grid sm:grid-cols-2 gap-3">
      <div class="field">
        <label for="exp_grant_select" class="field-label">
          Funded By Grant (Optional)
        </label>
        <select
          id="exp_grant_select"
          bind:value={linkedGrantId}
          class="select-input"
        >
          <option value="">General Team Funds</option>
          {#each cacao.grants as g}
            <option value={g._id}>{g.title} ({formatUSD(g.amount)})</option>
          {/each}
        </select>
      </div>

      {#if expense || cacao.currentUser.role === 'admin'}
        <M3Select label="Approval Status" bind:value={status as any} options={statusOptions} />
      {/if}
    </div>

    <div class="grid sm:grid-cols-2 gap-3">
      <M3Select label="Season" bind:value={seasonId} options={seasonOptions} />
    </div>

    <!-- Order, Payment & Fulfillment Section -->
    <Card variant="recessed" padding="md" class="space-y-3">
      <div class="flex items-center justify-between">
        <span class="field-label block">
          Payment method &amp; order fulfillment
        </span>
        {#if parsedFinalPaid !== undefined && parsedFinalPaid < parsedEstimate}
          <span class="type-label-sm type-num" style="color: var(--color-success)">
            Saved {formatUSD(parsedEstimate - parsedFinalPaid)} on this purchase
          </span>
        {/if}
      </div>

      <div class="grid sm:grid-cols-2 gap-3">
        <M3Select label="Payment Method" bind:value={paymentMethod as any} options={paymentMethodOptions} />
        <M3Select
          label="Which account"
          bind:value={account}
          options={accountOptions}
          helper={status === 'reimbursed'
            ? 'The account that paid them back'
            : 'Approved expenses assigned to an account appear under Still processing until purchased'}
          onchange={() => (accountTouched = true)}
        />
      </div>

      <div class="grid sm:grid-cols-2 gap-3">
        {#if repaying}
          <M3Input
            label="Repayment Date"
            type="date"
            inputClass="type-num"
            bind:value={repaymentDate}
            helper="The day the money left the account. Replaces the purchase date."
          />
        {:else}
          <M3Input
            label="Transaction Date"
            type="date"
            inputClass="type-num"
            bind:value={purchaseDate}
            helper="The day the money moved"
          />
        {/if}
        <M3Input
          label="Actual Amount Paid ($ USD)"
          type="number"
          min="0"
          step="0.01"
          placeholder={parsedEstimate ? parsedEstimate.toFixed(2) : '0.00'}
          inputClass="type-num"
          bind:value={finalPaidAmount}
          helper="Final price with discounts, tax-exempt or shipping"
        />
      </div>

      {#if status === 'donated'}
        <div class="grid sm:grid-cols-2 gap-3">
          <DonorNameInput
            id="exp_donor_name"
            label="Donor name"
            placeholder="Who waived reimbursement"
            bind:value={donorName}
            helper="Credited on the donor totals view. Pick an existing name where there is one."
          />
          <M3Input label="Tax year" type="number" inputClass="type-num" bind:value={taxYear} />
        </div>
      {/if}

      <div class={`grid gap-3 ${tracksDelivery ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <!-- Who bought it is stamped from the session, not typed. It reads
             back here so the record is legible, but there is no argument on
             `expenses.update` that would let this form set it. -->
        <div class="field">
          <span class="field-label">Purchaser</span>
          <p class="type-body pt-2" style="color: var(--color-on-surface-variant)">
            {expense?.purchaserName ?? 'Recorded when the purchase is marked'}
          </p>
        </div>
        <M3Input label="Order / Confirmation #" placeholder="e.g. AM-2026-8812" inputClass="type-num" bind:value={orderNumber} />
        {#if tracksDelivery}
          <M3Select label="Delivery Status" bind:value={deliveryStatus as any} options={deliveryStatusOptions} />
        {/if}
      </div>

      {#if tracksDelivery}
        <div class="grid sm:grid-cols-3 gap-3 pt-1">
          <M3Select label="Carrier" bind:value={carrier as any} options={carrierOptions} />
          <M3Input label="Tracking Number" placeholder="1Z999999..." inputClass="type-num" bind:value={trackingNumber} />
          <M3Input label="Expected Delivery Date" type="date" inputClass="type-num" bind:value={expectedDeliveryDate} />
        </div>
      {/if}
    </Card>

    <!-- Receipts & Product Link -->
    <Card variant="recessed" padding="md" class="space-y-4">
      <ReceiptUploadField
        bind:file={receiptFile}
        bind:parsed={parsedReceipt}
        bind:parsing={parsingReceipt}
        bind:legacyUrl={receiptUrl}
        expenseId={expense?._id}
        disabled={saving}
        label="Receipts & invoices"
        {hasUnappliedSuggestions}
        onparsed={(data) => applyParsedReceipt(data, false)}
        onapplyall={(data) => applyParsedReceipt(data, true)}
      />

      <M3Input
        label="Product / Cart Link"
        type="url"
        placeholder="https://www.andymark.com/products/..."
        bind:value={itemLink}
      />
    </Card>

    <!-- Notes -->
    <M3Textarea
      id="exp_notes_text"
      label="Notes & justification"
      bind:value={notes}
      rows={2}
      placeholder="Why is this purchase required? (e.g. Critical for practice robot intake testing)..."
    />

    {#if formError}
      <p class="field-error" role="alert">{formError}</p>
    {/if}

    <div class="form-actions pt-2">
      {#if expense}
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
              {receiptFile ? 'Uploading receipt…' : 'Saving…'}
            {:else}
              {expense ? 'Save changes' : 'Submit request'}
            {/if}
          </span>
        </button>
      </div>
    </div>
  </form>
</M3Modal>
{/if}
