<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, Card, M3Input, M3Modal, M3Select, M3Textarea } from '@frc2064/ui';
  import { Trash2 } from 'lucide-svelte';
  import type {
    PurchaseVendor,
    VendorAccountStatus,
    VendorQuickOrderFormat,
    VendorTaxExemptStatus
  } from '$lib/types';
  import {
    QUICK_ORDER_FORMAT_META,
    VENDOR_ACCOUNT_META,
    VENDOR_TAX_EXEMPT_META
  } from '$lib/finance/purchasing';
  import { api, save, type Id } from './actions';

  let {
    vendor,
    initialName,
    onclose
  }: {
    vendor?: PurchaseVendor;
    initialName?: string;
    onclose: () => void;
  } = $props();

  const initial = untrack(() => vendor);
  const defaultName = untrack(() => initial?.name ?? initialName ?? '');

  function guessFormat(name: string): VendorQuickOrderFormat {
    const lower = name.toLowerCase();
    if (lower.includes('west coast') || lower === 'wcp' || lower.includes('wcproducts')) return 'wcp_csv';
    if (lower.includes('mcmaster')) return 'mcmaster_paste';
    if (lower.includes('rev') || lower.includes('andymark')) return 'sku_qty_csv';
    return 'generic_csv';
  }

  let name = $state(defaultName);
  let aliasesText = $state((initial?.aliases ?? []).join(', '));
  let website = $state(initial?.website ?? '');
  let quickOrderUrl = $state(initial?.quickOrderUrl ?? '');
  let quickOrderFormat = $state<VendorQuickOrderFormat>(
    initial?.quickOrderFormat ?? guessFormat(defaultName)
  );
  let accountStatus = $state<VendorAccountStatus>(initial?.accountStatus ?? 'none');
  let accountEmail = $state(initial?.accountEmail ?? '');
  let accountNumber = $state(initial?.accountNumber ?? '');
  let taxExemptStatus = $state<VendorTaxExemptStatus>(initial?.taxExemptStatus ?? 'not_started');
  let taxExemptExpires = $state(initial?.taxExemptExpires ?? '');
  let taxExemptNotes = $state(initial?.taxExemptNotes ?? '');
  let notes = $state(initial?.notes ?? '');
  let busy = $state(false);
  let error = $state('');

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const aliases = aliasesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    error = await save(
      (c) =>
        c.mutation(api.purchasing.saveVendor, {
          id: initial?._id as Id<'purchaseVendors'> | undefined,
          name,
          aliases,
          website: website.trim() || undefined,
          quickOrderUrl: quickOrderUrl.trim() || undefined,
          quickOrderFormat,
          accountStatus,
          accountEmail: accountEmail.trim() || undefined,
          accountNumber: accountNumber.trim() || undefined,
          taxExemptStatus,
          taxExemptExpires: taxExemptExpires.trim() || undefined,
          taxExemptNotes: taxExemptNotes.trim() || undefined,
          notes: notes.trim() || undefined
        }),
      initial ? 'Vendor updated' : 'Vendor saved'
    );
    busy = false;
    if (!error) onclose();
  }

  async function remove() {
    if (!initial || busy) return;
    if (!confirm(`Remove vendor profile for ${initial.name}? Existing requests and orders stay intact.`)) {
      return;
    }
    busy = true;
    error = await save(
      (c) => c.mutation(api.purchasing.removeVendor, { id: initial._id as Id<'purchaseVendors'> }),
      'Vendor removed'
    );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal
  open
  {onclose}
  title={initial ? `Edit ${initial.name}` : 'Set up vendor'}
  description="Track team accounts, tax exemption, and Quick-Buy export format. Account emails and notes are hidden from public view."
  maxWidth="lg"
>
  <form class="space-y-4 type-num" onsubmit={submit}>
    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input label="Vendor name" placeholder="e.g. West Coast Products" bind:value={name} required />
      <M3Input
        label="Aliases (comma-separated)"
        placeholder="e.g. WCP, WCProducts"
        bind:value={aliasesText}
      />
      <M3Input label="Website (optional)" type="url" placeholder="https://…" bind:value={website} />
      <M3Input
        label="Quick Order URL (optional)"
        type="url"
        placeholder="https://wcproducts.com/pages/quick-order"
        bind:value={quickOrderUrl}
      />
      <div class="sm:col-span-2">
        <M3Select
          label="Quick-Buy export format"
          bind:value={quickOrderFormat}
          options={Object.entries(QUICK_ORDER_FORMAT_META).map(([value, meta]) => ({
            value,
            label: meta.label
          }))}
        />
      </div>
    </div>

    <Card variant="recessed" padding="md" class="space-y-3">
      <p class="type-label" style="color: var(--color-on-surface-variant)">Team account</p>
      <div class="grid gap-3 sm:grid-cols-3">
        <M3Select
          label="Account status"
          bind:value={accountStatus}
          options={Object.entries(VENDOR_ACCOUNT_META).map(([value, meta]) => ({
            value,
            label: meta.label
          }))}
        />
        <M3Input
          label="Team login email"
          placeholder="finance@2064.team"
          bind:value={accountEmail}
        />
        <M3Input
          label="Customer / account #"
          placeholder="Optional"
          bind:value={accountNumber}
        />
      </div>
      <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
        Record which team email or alias owns the account — never store passwords in Cacao.
      </p>
    </Card>

    <Card variant="recessed" padding="md" class="space-y-3">
      <p class="type-label" style="color: var(--color-on-surface-variant)">Tax exemption & notes</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <M3Select
          label="Tax-exempt status"
          bind:value={taxExemptStatus}
          options={Object.entries(VENDOR_TAX_EXEMPT_META).map(([value, meta]) => ({
            value,
            label: meta.label
          }))}
        />
        <M3Input
          label="Tax-exempt renewal date (optional)"
          type="date"
          bind:value={taxExemptExpires}
        />
      </div>
      <M3Textarea
        label="Tax-exempt setup instructions"
        placeholder="e.g. Email CT CERT-119 + W-9 to support@…, or upload under Account → Tax Exemption"
        bind:value={taxExemptNotes}
        rows={2}
      />
      <M3Textarea
        label="General purchasing notes (optional)"
        placeholder="e.g. Free shipping over $250, lead times, team discount code"
        bind:value={notes}
        rows={2}
      />
    </Card>

    {#if error}<Banner tone="error">{error}</Banner>{/if}

    <div class="form-actions flex flex-wrap items-center justify-between gap-2">
      <div>
        {#if initial}
          <button
            type="button"
            class="btn btn-text"
            style="color: var(--color-error)"
            disabled={busy}
            onclick={remove}
          >
            <Trash2 size={15} />
            <span>Remove</span>
          </button>
        {/if}
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn btn-text" onclick={onclose}>Cancel</button>
        <button class="btn btn-filled" disabled={busy || !name.trim()}>
          {initial ? 'Save vendor' : 'Add vendor'}
        </button>
      </div>
    </div>
  </form>
</M3Modal>
