<script lang="ts">
  import type { ExpenseCategory } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, M3Textarea } from '@frc2064/ui';
  import { Plus } from 'lucide-svelte';
  import {
    EXPENSE_FORM_CATEGORIES,
    EXPENSE_CATEGORY_META,
    expenseCategoryTracksDelivery
  } from '$lib/finance/categories';
  import { formatUSD, parseMoneyInput } from '$lib/finance/currency';
  import { defaultSeasonId, seasonLabelFor } from '$lib/components/finance/seasons';
  import { todayISO } from '$lib/finance/dates';
  import { uploadReceiptToStorage, type ParsedReceiptFile } from '$lib/receipts/client';
  import ReceiptUploadField from './ReceiptUploadField.svelte';

  interface Props {
    open: boolean;
    onclose: () => void;
    onsaved?: () => void;
  }

  let { open = $bindable(false), onclose, onsaved }: Props = $props();

  let title = $state('');
  let vendor = $state('');
  let amount = $state<string | number>('');
  let category = $state<ExpenseCategory>(EXPENSE_FORM_CATEGORIES[0]);
  let receiptUrl = $state('');
  let orderNumber = $state('');
  let expectedDeliveryDate = $state('');
  // Only a reimbursement has a purchase date to assert here -- a forward-looking
  // request has not spent anything yet, so it gets its date at "mark bought".
  let purchaseDate = $state(todayISO());
  let linkedGrantId = $state('');
  let notes = $state('');
  let formError = $state('');
  let saving = $state(false);

  let receiptFile = $state<File | null>(null);
  let parsedReceipt = $state<ParsedReceiptFile | null>(null);
  let parsingReceipt = $state(false);

  // Tracks which fields the user manually edited so auto-fill never clobbers
  // deliberate typing while still filling untouched defaults.
  let touched = $state({
    title: false,
    vendor: false,
    amount: false,
    purchaseDate: false,
    orderNumber: false,
    expectedDeliveryDate: false
  });

  // Which season this request is booked against. Both spellings travel: the
  // mutation takes `seasonId`, the ledger filters on the `YYYY-YYYY` label.
  const seasonId = $derived(defaultSeasonId(cacao.seasons, cacao.selectedSeason));

  const categoryOptions = EXPENSE_FORM_CATEGORIES.map((id) => ({
    value: id,
    label: EXPENSE_CATEGORY_META[id].label
  }));
  const tracksDelivery = $derived(expenseCategoryTracksDelivery(category));

  function applyParsedReceipt(data: ParsedReceiptFile, force = false) {
    if (data.suggestedTitle && (force || (!touched.title && !title.trim()))) {
      title = data.suggestedTitle;
    }
    if (data.vendor && (force || (!touched.vendor && !vendor.trim()))) {
      vendor = data.vendor;
    }
    if (data.total !== undefined && (force || (!touched.amount && String(amount).trim() === ''))) {
      amount = data.total.toFixed(2);
    }
    if (data.purchaseDate && (force || !touched.purchaseDate)) {
      purchaseDate = data.purchaseDate;
    }
    if (data.orderNumber && (force || (!touched.orderNumber && !orderNumber.trim()))) {
      orderNumber = data.orderNumber;
    }
    if (data.expectedDeliveryDate && (force || (!touched.expectedDeliveryDate && !expectedDeliveryDate))) {
      expectedDeliveryDate = data.expectedDeliveryDate;
    }
  }

  const hasUnappliedSuggestions = $derived.by(() => {
    if (!parsedReceipt) return false;
    const p = parsedReceipt;
    if (p.suggestedTitle && title.trim() !== p.suggestedTitle) return true;
    if (p.vendor && vendor.trim() !== p.vendor) return true;
    if (p.total !== undefined && parseMoneyInput(amount) !== p.total) return true;
    if (p.purchaseDate && purchaseDate !== p.purchaseDate) return true;
    if (p.orderNumber && orderNumber.trim() !== p.orderNumber) return true;
    if (p.expectedDeliveryDate && expectedDeliveryDate !== p.expectedDeliveryDate) {
      return true;
    }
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
      formError = 'No season is available to book this request against yet.';
      return;
    }
    formError = '';
    saving = true;

    try {
      const receiptUpload = receiptFile
        ? await uploadReceiptToStorage(receiptFile, parsedReceipt)
        : undefined;

      // `requesterId`, `purchaserId` and the approver are all stamped from the
      // session server-side. There is no argument for any of them, and the names
      // that come back are resolved projections -- so this form sends none.
      const season = seasonLabelFor(cacao.seasons, seasonId);

      const ok = await cacao.addExpense(
        {
          title: title.trim(),
          vendor: vendor.trim(),
          amount: parsedAmount,
          finalPaidAmount: parsedAmount,
          currency: 'USD',
          category,
          status: cacao.currentUser.role === 'admin' ? 'approved' : 'pending_approval',
          seasonId,
          season,
          paymentMethod: 'personal_reimbursement',
          date: purchaseDate || undefined,
          orderNumber: orderNumber.trim() || undefined,
          expectedDeliveryDate: tracksDelivery ? expectedDeliveryDate || undefined : undefined,
          deliveryStatus: tracksDelivery
            ? expectedDeliveryDate && expectedDeliveryDate > todayISO()
              ? 'ordered'
              : 'delivered'
            : undefined,
          receiptUrl: receiptUrl.trim() || undefined,
          linkedGrantId: linkedGrantId || undefined,
          notes: notes.trim() || undefined,
          approvedAt: cacao.currentUser.role === 'admin' ? Date.now() : undefined
        },
        receiptUpload
      );

      if (ok) {
        onclose();
        onsaved?.();
      }
    } catch (e) {
      formError = e instanceof Error ? e.message : 'Could not upload receipt or save request.';
    } finally {
      saving = false;
    }
  }
</script>

{#if cacao.currentUser.role !== 'viewer'}
  <M3Modal
    bind:open
    {onclose}
    title="Request reimbursement"
    description="For items you already purchased with your own money"
    maxWidth="lg"
  >
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
      class="space-y-4"
    >
      <ReceiptUploadField
        bind:file={receiptFile}
        bind:parsed={parsedReceipt}
        bind:parsing={parsingReceipt}
        bind:legacyUrl={receiptUrl}
        disabled={saving}
        label="Receipt or order confirmation (optional)"
        helper="Upload a PDF, photo or saved email. PDFs and emails can fill in the vendor and total."
        {hasUnappliedSuggestions}
        onparsed={(data) => applyParsedReceipt(data, false)}
        onapplyall={(data) => applyParsedReceipt(data, true)}
      />

      <M3Input
        label="Item description"
        placeholder="e.g. Swerve Drive Wheel Modules & Bearings"
        bind:value={title}
        oninput={() => (touched.title = true)}
        required
      />

      <div class="grid gap-3 sm:grid-cols-2">
        <M3Input
          label="Vendor or store"
          placeholder="e.g. Staples, Home Depot, McMaster, AndyMark"
          bind:value={vendor}
          oninput={() => (touched.vendor = true)}
          required
        />
        <M3Input
          label="Amount paid out of pocket ($)"
          type="number"
          min="0.01"
          step="0.01"
          placeholder="0.00"
          inputClass="type-num"
          bind:value={amount}
          oninput={() => (touched.amount = true)}
          required
        />
      </div>

      <div>
        <M3Select label="Category" bind:value={category} options={categoryOptions} />
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <M3Input
          label="Purchase date"
          type="date"
          inputClass="type-num"
          bind:value={purchaseDate}
          oninput={() => (touched.purchaseDate = true)}
          helper="The day you actually paid, not today's date"
        />
        <M3Input
          label="Order number (optional)"
          placeholder="e.g. 9942131969"
          inputClass="type-num"
          bind:value={orderNumber}
          oninput={() => (touched.orderNumber = true)}
        />
      </div>

      {#if tracksDelivery && expectedDeliveryDate}
        <M3Input
          label="Expected delivery date (optional)"
          type="date"
          inputClass="type-num"
          bind:value={expectedDeliveryDate}
          oninput={() => (touched.expectedDeliveryDate = true)}
        />
      {/if}

      <M3Select
        label="Grant (optional)"
        bind:value={linkedGrantId}
        class="type-num"
        options={[
          { value: '', label: 'General team funds' },
          ...cacao.grants.map((g) => ({ value: g._id, label: g.title + ' (' + formatUSD(g.amount) + ')' }))
        ]}
      />

      <M3Textarea
        id="new_exp_notes_text"
        label="Reason for purchase"
        bind:value={notes}
        rows={2}
        placeholder="e.g. Emergency hardware for an intake repair"
      />

      {#if formError}
        <p class="field-error" role="alert">{formError}</p>
      {/if}

      <div class="flex items-center justify-end gap-2 pt-2">
        <button type="button" class="btn btn-text" disabled={saving} onclick={onclose}> Cancel </button>
        <button type="submit" class="btn btn-filled" disabled={saving || parsingReceipt}>
          <Plus size={16} />
          <span>
            {#if saving}
              {receiptFile ? 'Uploading receipt…' : 'Saving…'}
            {:else}
              Submit reimbursement request
            {/if}
          </span>
        </button>
      </div>
    </form>
  </M3Modal>
{/if}
