<script lang="ts">
  import type { Expense, PaymentMethod, CarrierType, DeliveryStatus, ExpenseAccount } from '$lib/types';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { M3Modal, M3Input, M3Select, Card, StatusPill, Avatar } from '@frc2064/ui';
  import { ShoppingCart, Check, TrendingDown, AlertCircle } from 'lucide-svelte';
  import {
    ACCOUNT_META,
    EXPENSE_CATEGORY_META,
    expenseCategoryTracksDelivery,
    suggestAccountForPaymentMethod
  } from '$lib/finance/categories';
  import { formatUSD, parseMoneyInput } from '$lib/finance/currency';
  import { todayISO } from '$lib/finance/dates';
  import { uploadReceiptToStorage, type ParsedReceiptFile } from '$lib/receipts/client';
  import ReceiptUploadField from './ReceiptUploadField.svelte';

  interface Props {
    expense: Expense | null;
    open: boolean;
    onclose: () => void;
  }

  let { expense, open = $bindable(false), onclose }: Props = $props();

  let finalPaidAmount = $state<string | number>(0);
  let paymentMethod = $state<PaymentMethod>('personal_reimbursement');
  let orderNumber = $state('');
  let carrier = $state<CarrierType>('UPS');
  let trackingNumber = $state('');
  let expectedDeliveryDate = $state('');
  let deliveryStatus = $state<DeliveryStatus>('ordered');
  let receiptUrl = $state('');
  let account = $state<ExpenseAccount>('none');
  let accountTouched = $state(false);
  let purchaseDate = $state('');
  let receiptFile = $state<File | null>(null);
  let parsedReceipt = $state<ParsedReceiptFile | null>(null);
  let parsingReceipt = $state(false);
  let saving = $state(false);
  let formError = $state('');

  let touched = $state({
    finalPaidAmount: false,
    purchaseDate: false,
    orderNumber: false,
    expectedDeliveryDate: false
  });

  $effect(() => {
    if (expense) {
      finalPaidAmount = (expense.finalPaidAmount ?? expense.amount).toFixed(2);
      paymentMethod = expense.paymentMethod || 'personal_reimbursement';
      orderNumber = expense.orderNumber || '';
      carrier = expense.carrier || 'UPS';
      trackingNumber = expense.trackingNumber || '';
      expectedDeliveryDate = expense.expectedDeliveryDate || '';
      deliveryStatus = expense.deliveryStatus || 'ordered';
      receiptUrl = expense.receiptUrl || '';
      account = expense.account ?? suggestAccountForPaymentMethod(expense.paymentMethod);
      accountTouched = false;
      // Today is the right default here -- this form is normally filled in as
      // the order is placed -- but the order may have gone in days ago, so it
      // stays editable and an already-set date wins.
      purchaseDate = expense.date || todayISO();
      receiptFile = null;
      parsedReceipt = null;
      parsingReceipt = false;
      formError = '';
      touched = {
        finalPaidAmount: false,
        purchaseDate: false,
        orderNumber: false,
        expectedDeliveryDate: false
      };
    }
  });

  // The account follows the payment method until someone deliberately changes
  // it -- the two usually agree, but not for vouchers or reimbursements. Once
  // an account is actually on record, a reopen (e.g. after the status is
  // flipped back to approved) must not let this silently overwrite it.
  $effect(() => {
    if (accountTouched) return;
    if (expense?.account) return; // a deliberately-set account must survive a reopen
    account = suggestAccountForPaymentMethod(paymentMethod);
  });

  const paymentMethodOptions = $derived([
    ...(expense?.paymentMethod === 'hcb_card'
      ? [{ value: 'hcb_card', label: 'Hack Club Bank debit card' }]
      : []),
    { value: 'personal_reimbursement', label: 'Personal card (reimbursement needed)' },
    { value: 'school_po', label: 'Region 15 school PO or check' },
    { value: 'grant_voucher', label: 'Grant voucher or vendor credit' },
    { value: 'cash', label: 'Cash' }
  ]);

  const accountOptions = [
    ...Object.entries(ACCOUNT_META).map(([value, meta]) => ({ value, label: meta.label })),
    { value: 'none', label: 'No team account (voucher or unrepaid personal purchase)' }
  ];

  const carrierOptions = [
    { value: 'UPS', label: 'UPS' },
    { value: 'FedEx', label: 'FedEx' },
    { value: 'USPS', label: 'USPS' },
    { value: 'Amazon', label: 'Amazon Delivery' },
    { value: 'DHL', label: 'DHL' },
    { value: 'Local Pickup', label: 'Local Store Pickup' },
    { value: 'Other', label: 'Other Carrier' }
  ];

  const deliveryStatusOptions = [
    { value: 'ordered', label: 'Order placed' },
    { value: 'shipped', label: 'Shipped' },
    { value: 'delivered', label: 'Delivered' }
  ];

  const parsedPaidAmount = $derived(parseMoneyInput(finalPaidAmount) ?? 0);
  const savings = $derived(expense ? expense.amount - parsedPaidAmount : 0);
  const tracksDelivery = $derived(expense ? expenseCategoryTracksDelivery(expense.category) : true);

  function applyParsedReceipt(data: ParsedReceiptFile, force = false) {
    if (data.total !== undefined && (force || !touched.finalPaidAmount)) {
      finalPaidAmount = data.total.toFixed(2);
    }
    if (data.purchaseDate && (force || !touched.purchaseDate)) {
      purchaseDate = data.purchaseDate;
    }
    if (data.orderNumber && (force || (!touched.orderNumber && !orderNumber.trim()))) {
      orderNumber = data.orderNumber;
    }
    if (
      data.expectedDeliveryDate &&
      (force || (!touched.expectedDeliveryDate && !expectedDeliveryDate))
    ) {
      expectedDeliveryDate = data.expectedDeliveryDate;
    }
  }

  const hasUnappliedSuggestions = $derived.by(() => {
    if (!parsedReceipt) return false;
    const p = parsedReceipt;
    if (p.total !== undefined && parseMoneyInput(finalPaidAmount) !== p.total) return true;
    if (p.purchaseDate && purchaseDate !== p.purchaseDate) return true;
    if (p.orderNumber && orderNumber.trim() !== p.orderNumber) return true;
    if (p.expectedDeliveryDate && expectedDeliveryDate !== p.expectedDeliveryDate) return true;
    return false;
  });

  async function handleSubmit() {
    if (!expense || saving || parsingReceipt) return;
    const paid = parseMoneyInput(finalPaidAmount);
    if (paid === undefined || paid < 0) {
      formError = 'Enter a valid USD amount paid.';
      return;
    }
    formError = '';
    saving = true;

    try {
      const receiptUpload = receiptFile
        ? await uploadReceiptToStorage(receiptFile, parsedReceipt)
        : undefined;

      const ok = await cacao.recordPurchase(
        expense._id,
        {
          finalPaidAmount: paid,
          paymentMethod,
          account,
          date: purchaseDate || undefined,
          orderNumber: orderNumber.trim() || undefined,
          carrier: tracksDelivery ? carrier : undefined,
          trackingNumber: tracksDelivery ? trackingNumber.trim() || undefined : undefined,
          expectedDeliveryDate: tracksDelivery ? expectedDeliveryDate || undefined : undefined,
          deliveryStatus: tracksDelivery ? deliveryStatus : undefined,
          receiptUrl: receiptUrl.trim() || undefined
        },
        receiptUpload
      );

      if (ok) onclose();
    } catch (e) {
      formError = e instanceof Error ? e.message : 'Could not upload receipt or record order.';
    } finally {
      saving = false;
    }
  }
</script>

{#if expense && cacao.currentUser.role !== 'viewer'}
  <M3Modal
    bind:open
    {onclose}
    title={`Mark Purchased: ${expense.vendor}`}
    description={`Record payment details, markdowns, and tracking for "${expense.title}"`}
  >
    <form onsubmit={(e) => { e.preventDefault(); void handleSubmit(); }} class="space-y-4">
      <ReceiptUploadField
        bind:file={receiptFile}
        bind:parsed={parsedReceipt}
        bind:parsing={parsingReceipt}
        bind:legacyUrl={receiptUrl}
        expenseId={expense._id}
        disabled={saving}
        label="Order confirmation or receipt (optional)"
        helper="Upload a PDF, photo or saved email right here. PDFs and emails auto-fill amount paid, purchase date, order #, and delivery date."
        {hasUnappliedSuggestions}
        onparsed={(data) => applyParsedReceipt(data, false)}
        onapplyall={(data) => applyParsedReceipt(data, true)}
      />

      <!-- Item Summary & Price Markdown Comparison -->
      <Card variant="recessed" padding="md" class="space-y-2.5">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h3 class="type-title">{expense.title}</h3>
            <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
              {expense.vendor} · {EXPENSE_CATEGORY_META[expense.category]?.label ?? expense.category}
            </p>
          </div>
          <div class="shrink-0 text-right">
            <span class="type-label-sm block" style="color: var(--color-on-surface-variant)">Estimate</span>
            <span class="type-title type-num">{formatUSD(expense.amount)}</span>
          </div>
        </div>

        <div class="mt-3 grid gap-3 sm:grid-cols-2 sm:items-start">
          <M3Input
            label="Actual Amount Paid ($ USD)"
            type="number"
            min="0"
            step="0.01"
            inputClass="type-num"
            bind:value={finalPaidAmount}
            oninput={() => (touched.finalPaidAmount = true)}
            required
            helper="Adjust if discounted or tax-exempt"
          />

          <div class="flex items-center sm:min-h-[44px] sm:mt-[22px]">
            {#if savings > 0.004}
              <StatusPill tone="success" icon={TrendingDown} class="type-num">
                Saved {formatUSD(savings)}
              </StatusPill>
            {:else if savings < -0.004}
              <StatusPill tone="warning" icon={AlertCircle} class="type-num">
                +{formatUSD(Math.abs(savings))} over estimate
              </StatusPill>
            {:else}
              <StatusPill tone="neutral-canvas" icon={Check}>
                Matches estimate
              </StatusPill>
            {/if}
          </div>
        </div>
      </Card>

      <!-- Payment Method & Purchaser -->
      <div class="grid gap-3 sm:grid-cols-2">
        <M3Select
          label="Payment Method"
          bind:value={paymentMethod as any}
          options={paymentMethodOptions}
        />

        <M3Select
          label="Which account paid"
          bind:value={account}
          options={accountOptions}
          helper="Choose 'no team account' for vouchers, or for a personal purchase not yet repaid"
          onchange={() => (accountTouched = true)}
        />
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div class="field">
          <span class="field-label">Purchaser / cardholder</span>
          <!-- Whoever presses this button is the purchaser. `expenses.
               recordPurchase` stamps `purchaserId` from the session and takes
               no argument for it, so this is a statement of what is about to
               be recorded, not a field. -->
          <div
            class="flex h-11 items-center gap-2.5 rounded-xl px-3.5"
            style="background: var(--color-surface-container-low)"
          >
            <Avatar name={cacao.currentUser.displayName} size="sm" tone="primary" />
            <span class="type-body truncate" style="color: var(--color-on-surface)">
              {cacao.currentUser.displayName}
            </span>
          </div>
        </div>

        <M3Input
          label="Purchase Date"
          type="date"
          inputClass="type-num"
          bind:value={purchaseDate}
          oninput={() => (touched.purchaseDate = true)}
          helper="The day the order was actually placed"
        />
      </div>

      <!-- Order # -->
      <M3Input
        label="Order / Confirmation #"
        placeholder="e.g. AM-2026-8812"
        inputClass="type-num"
        bind:value={orderNumber}
        oninput={() => (touched.orderNumber = true)}
      />

      <!-- Shipping Carrier, Tracking # & Delivery Status -->
      {#if tracksDelivery}
        <Card variant="recessed" padding="md" class="space-y-3">
          <span class="field-label block">
            Fulfillment &amp; shipping tracking
          </span>

          <div class="grid gap-3 sm:grid-cols-2">
            <M3Select label="Carrier" bind:value={carrier as any} options={carrierOptions} />
            <M3Input label="Tracking Number" placeholder="1Z999999..." inputClass="type-num" bind:value={trackingNumber} />
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <M3Input
              label="Expected Delivery Date"
              type="date"
              inputClass="type-num"
              bind:value={expectedDeliveryDate}
              oninput={() => (touched.expectedDeliveryDate = true)}
            />
            <M3Select label="Delivery Status" bind:value={deliveryStatus as any} options={deliveryStatusOptions} />
          </div>
        </Card>
      {/if}

      {#if formError}
        <p class="field-error" role="alert">{formError}</p>
      {/if}

      <!-- Footer Buttons -->
      <div class="flex items-center justify-end gap-2 pt-2">
        <button type="button" class="btn btn-text" disabled={saving} onclick={onclose}>
          Cancel
        </button>
        <button type="submit" class="btn btn-filled" disabled={saving || parsingReceipt}>
          <ShoppingCart size={14} />
          <span>{saving ? (receiptFile ? 'Uploading receipt…' : 'Saving…') : 'Record Order'}</span>
        </button>
      </div>
    </form>
  </M3Modal>
{/if}
