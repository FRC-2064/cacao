<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, Checkbox, M3Input, M3Modal, M3Select, M3Textarea } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { PurchaseRequest, ExpenseCategory } from '$lib/types';
  import { EXPENSE_FORM_CATEGORIES, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import { vendorKey } from '$lib/finance/purchasing';
  import { defaultSeasonId, seasonIdOptions } from '../finance/seasons';
  import { api, ref, save, type Id } from './actions';

  let {
    request,
    onclose,
    onsaved
  }: {
    request?: PurchaseRequest;
    onclose: () => void;
    onsaved: () => void;
  } = $props();
  const initial = untrack(() => request);
  let title = $state(initial?.title ?? '');
  let vendor = $state(initial?.vendor ?? '');
  let quantity = $state<string | number>(initial?.quantity ?? 1);
  let price = $state<string | number>(initial ? initial.unitCents / 100 : '');
  let partNumber = $state(initial?.partNumber ?? '');
  let itemLink = $state(initial?.itemLink ?? '');
  let subsystem = $state(initial?.subsystem ?? '');
  let purpose = $state(initial?.purpose ?? '');
  let neededBy = $state(initial?.neededBy ?? '');
  let category = $state<ExpenseCategory>(initial?.category ?? 'robot_parts');
  let seasonId = $state(
    initial?.seasonId ?? untrack(() => defaultSeasonId(cacao.seasons, cacao.selectedSeason))
  );
  let busy = $state(false);
  let error = $state('');
  let confirmed = $state(false);
  const unitCents = $derived(Math.round(Number(price) * 100));
  const duplicate = $derived(
    cacao.purchasing.requests.find(
      (r) =>
        r._id !== initial?._id &&
        r.seasonId === seasonId &&
        (r.status === 'pending' || (r.status === 'approved' && r.received < r.quantity)) &&
        vendorKey(r.vendor) === vendorKey(vendor) &&
        ((partNumber.trim() && vendorKey(partNumber) === vendorKey(r.partNumber ?? '')) ||
          (itemLink.trim() && itemLink.trim() === r.itemLink) ||
          (title.trim() && vendorKey(title) === vendorKey(r.title)))
    )
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || (duplicate && !confirmed)) return;
    busy = true;
    error = await save(
      (c) =>
        c.mutation(api.purchasing.submit, {
          title,
          vendor,
          quantity: Number(quantity),
          unitCents,
          category,
          purpose,
          neededBy,
          partNumber: partNumber.trim() || undefined,
          itemLink: itemLink.trim() || undefined,
          subsystem: subsystem.trim() || undefined,
          seasonId: seasonId as Id<'seasons'>,
          edit: initial && ref(initial)
        }),
      initial ? 'Request updated' : 'Request sent for review'
    );
    busy = false;
    if (!error) {
      const label = cacao.seasons.find((s) => s._id === seasonId)?.label;
      if (label && cacao.selectedSeason !== 'all') cacao.selectedSeason = label;
      onsaved();
    }
  }
</script>

<M3Modal
  open
  {onclose}
  title={initial ? 'Edit request' : 'New purchase request'}
  maxWidth="lg"
  description="Item and vendor are public. Keep personal details out of these fields."
>
  <form class="space-y-4 type-num" onsubmit={submit}>
    <div class="grid gap-3 sm:grid-cols-2">
      <M3Input label="Item" bind:value={title} required />
      <M3Input label="Vendor" bind:value={vendor} required />
      <M3Input label="Quantity" type="number" min={1} step={1} bind:value={quantity} required />
      <M3Input
        label="Estimated unit price ($)"
        type="number"
        min={0.01}
        step={0.01}
        bind:value={price}
        required
      />
      <M3Input label="Part number (optional)" bind:value={partNumber} />
      <M3Input label="Product link (optional)" type="url" bind:value={itemLink} />
      <M3Input label="Subsystem (optional)" bind:value={subsystem} />
      <M3Input label="Needed by" type="date" bind:value={neededBy} required />
      <M3Select
        label="Category"
        bind:value={category}
        options={EXPENSE_FORM_CATEGORIES.map((value) => ({
          value,
          label: EXPENSE_CATEGORY_META[value].label
        }))}
      />
      <M3Select label="Season" bind:value={seasonId} options={seasonIdOptions(cacao.seasons)} required />
    </div>
    <M3Textarea label="What do you need it for?" bind:value={purpose} rows={2} required />
    {#if duplicate}
      <Banner tone="warning">
        {duplicate.title} already has an open request for {duplicate.quantity} from {duplicate.vendor}.
        <Checkbox label="These are additional units" bind:checked={confirmed} />
      </Banner>
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap items-center justify-end gap-2">
      <span class="type-title mr-auto">Estimate {formatUSD((unitCents * Number(quantity)) / 100)}</span>
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button class="btn btn-filled" disabled={busy || !seasonId || (!!duplicate && !confirmed)}>
        {initial ? 'Save changes' : 'Submit request'}
      </button>
    </div>
  </form>
</M3Modal>
