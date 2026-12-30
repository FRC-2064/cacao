<script lang="ts">
  import { phone } from '$lib/components/shared/viewport';
  import { untrack } from 'svelte';
  import { Banner, Card, Checkbox, M3Input, M3Modal, M3Select, M3Textarea } from '@frc2064/ui';
  import { ClipboardPaste, Plus, Search, Sparkles, Trash2 } from 'lucide-svelte';
  import { getConvexClient } from '$lib/convex/client';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { PurchaseRequest, ExpenseCategory } from '$lib/types';
  import { EXPENSE_FORM_CATEGORIES, EXPENSE_CATEGORY_META } from '$lib/finance/categories';
  import { formatUSD } from '$lib/finance/currency';
  import {
    canonicalVendorName,
    inferVendorFromSkuOrUrl,
    parseBatchItems,
    vendorKey
  } from '$lib/finance/purchasing';
  import { defaultSeasonId, seasonIdOptions } from '../finance/seasons';
  import { api, ref, save, type Id } from './actions';

  interface DraftItem {
    key: number;
    title: string;
    vendor: string;
    quantity: string | number;
    price: string | number;
    partNumber: string;
    itemLink: string;
  }

  let {
    request,
    initialProjectId,
    onclose,
    onsaved
  }: {
    request?: PurchaseRequest;
    initialProjectId?: string;
    onclose: () => void;
    onsaved: () => void;
  } = $props();

  const initial = untrack(() => request);
  const startProjectId = untrack(() => initial?.projectId ?? initialProjectId ?? '');
  const startProject = untrack(() =>
    startProjectId ? cacao.purchasing.projects.find((p) => p._id === startProjectId) : undefined
  );

  let nextKey = 1;
  const blankItem = (): DraftItem => ({
    key: nextKey++,
    title: '',
    vendor: '',
    quantity: 1,
    price: '',
    partNumber: '',
    itemLink: ''
  });

  let seasonId = $state(
    initial?.seasonId ??
      startProject?.seasonId ??
      untrack(() => defaultSeasonId(cacao.seasons, cacao.selectedSeason))
  );
  let projectChoice = $state(startProjectId);
  let newProjectName = $state('');
  let category = $state<ExpenseCategory>(initial?.category ?? startProject?.category ?? 'robot_parts');
  let neededBy = $state(initial?.neededBy ?? startProject?.neededBy ?? '');
  let purpose = $state(initial?.purpose ?? startProject?.description ?? '');
  let subsystem = $state(initial?.subsystem ?? '');

  let items = $state<DraftItem[]>(
    initial
      ? [
          {
            key: nextKey++,
            title: initial.title,
            vendor: initial.vendor,
            quantity: initial.quantity,
            price: initial.unitCents / 100,
            partNumber: initial.partNumber ?? '',
            itemLink: initial.itemLink ?? ''
          }
        ]
      : [blankItem()]
  );

  let showItemOptions = $state(false);
  let showPaste = $state(false);
  let pasteText = $state('');
  let pasteNotice = $state('');
  let lookingUp = $state(false);
  let lookupStatus = $state('');
  let busy = $state(false);
  let error = $state('');
  let confirmed = $state(false);

  const seasonProjects = $derived(
    cacao.purchasing.projects.filter(
      (p) => p.seasonId === seasonId && (!p.archived || p._id === projectChoice)
    )
  );

  const projectOptions = $derived([
    { value: '', label: 'Standalone (no project)' },
    ...(!initial ? [{ value: '__new__', label: '+ Create new project…' }] : []),
    ...seasonProjects.map((p) => ({ value: p._id, label: p.name }))
  ]);

  const totalCents = $derived(
    items.reduce((sum, item) => {
      const unit = Math.round(Number(item.price) * 100);
      const qty = Number(item.quantity);
      return Number.isFinite(unit) && unit > 0 && Number.isFinite(qty) && qty > 0
        ? sum + unit * qty
        : sum;
    }, 0)
  );

  const duplicates = $derived.by(() => {
    const found: { draft: DraftItem; existing: PurchaseRequest }[] = [];
    for (const item of items) {
      if (!item.vendor.trim() || (!item.title.trim() && !item.partNumber.trim() && !item.itemLink.trim())) {
        continue;
      }
      const itemVendorKey = vendorKey(canonicalVendorName(item.vendor, cacao.purchasing.vendors));
      const match = cacao.purchasing.requests.find(
        (r) =>
          r._id !== initial?._id &&
          r.seasonId === seasonId &&
          (r.status === 'pending' || (r.status === 'approved' && r.received < r.quantity)) &&
          vendorKey(canonicalVendorName(r.vendor, cacao.purchasing.vendors)) === itemVendorKey &&
          ((item.partNumber.trim() &&
            vendorKey(item.partNumber) === vendorKey(r.partNumber ?? '')) ||
            (item.itemLink.trim() && item.itemLink.trim() === r.itemLink) ||
            (item.title.trim() && vendorKey(item.title) === vendorKey(r.title)))
      );
      if (match) found.push({ draft: item, existing: match });
    }
    return found;
  });

  function handleProjectChange() {
    if (projectChoice === '__new__' || !projectChoice) return;
    const proj = seasonProjects.find((p) => p._id === projectChoice);
    if (!proj || initial) return;
    category = proj.category;
    if (!neededBy && proj.neededBy) neededBy = proj.neededBy;
    if (!purpose.trim() && proj.description) purpose = proj.description;
  }

  function handleSeasonChange() {
    if (
      projectChoice &&
      projectChoice !== '__new__' &&
      !cacao.purchasing.projects.some((p) => p._id === projectChoice && p.seasonId === seasonId)
    ) {
      projectChoice = '';
    }
  }

  function addRow() {
    const lastVendor = items[items.length - 1]?.vendor ?? '';
    items = [...items, { ...blankItem(), vendor: lastVendor }];
  }

  function removeRow(key: number) {
    if (items.length <= 1) return;
    items = items.filter((item) => item.key !== key);
  }

  function canLookupRow(item: DraftItem): boolean {
    return Boolean(
      inferVendorFromSkuOrUrl(item.partNumber, item.itemLink) ||
        (item.partNumber.trim() &&
          /(west coast|wcp|rev|andymark|thrifty|swerve drive specialties)/i.test(item.vendor))
    );
  }

  const lookupableMissingKeys = $derived(
    items
      .filter((item) => canLookupRow(item) && (!item.title.trim() || !String(item.price).trim()))
      .map((item) => item.key)
  );

  async function lookupRows(targetKeys: number[]) {
    if (lookingUp || !targetKeys.length) return;
    const client = getConvexClient();
    if (!client) {
      lookupStatus = 'Connect to Cacao to look up parts.';
      return;
    }
    const keySet = new Set(targetKeys);
    const targets = items.filter((i) => keySet.has(i.key) && canLookupRow(i));
    if (!targets.length) {
      lookupStatus = 'Enter a WCP, REV, AndyMark, Thrifty Bot, or SDS SKU or product link to look up.';
      return;
    }
    lookingUp = true;
    lookupStatus = `Looking up ${targets.length} ${targets.length === 1 ? 'part' : 'parts'}…`;
    let resolved = 0;
    let failed = 0;
    try {
      for (let offset = 0; offset < targets.length; offset += 25) {
        const chunk = targets.slice(offset, offset + 25);
        const results = await client.action(api.partLookup.lookupParts, {
          queries: chunk.map((i) => ({
            sku: i.partNumber.trim() || undefined,
            url: i.itemLink.trim() || undefined,
            vendor: i.vendor.trim() || undefined
          }))
        });
        const byKey = new Map(chunk.map((item, idx) => [item.key, results[idx]]));
        items = items.map((item) => {
          const hit = byKey.get(item.key);
          if (!hit) return item;
          if (!hit.ok) {
            failed++;
            return item;
          }
          resolved++;
          return {
            ...item,
            title: hit.title || item.title,
            vendor: hit.vendor ? canonicalVendorName(hit.vendor, cacao.purchasing.vendors) : item.vendor,
            partNumber: hit.partNumber || item.partNumber,
            price: hit.unitCents ? (hit.unitCents / 100).toFixed(2) : item.price,
            itemLink: hit.itemLink || item.itemLink
          };
        });
      }
      if (resolved > 0 && failed === 0) {
        lookupStatus = `Filled ${resolved} ${resolved === 1 ? 'part' : 'parts'} automatically.`;
      } else if (resolved > 0) {
        lookupStatus = `Filled ${resolved} of ${targets.length} parts — review the remaining ${failed} manually.`;
      } else {
        lookupStatus = 'No matching catalog items found. Enter details manually.';
      }
    } catch {
      lookupStatus = 'Part lookup failed. You can still enter details manually.';
    } finally {
      lookingUp = false;
    }
  }

  function applyPaste() {
    const parsed = parseBatchItems(pasteText);
    if (!parsed.length) {
      pasteNotice =
        'Could not find any rows. Paste a WCP Quick Buy CSV ("SKU","QTY"), spreadsheet rows, or a Markdown table.';
      return;
    }
    const existingFilled = items.filter((i) => i.title.trim() || i.vendor.trim() || i.partNumber.trim());
    const added: DraftItem[] = parsed.map((row) => ({
      key: nextKey++,
      title: row.title,
      vendor: row.vendor ? canonicalVendorName(row.vendor, cacao.purchasing.vendors) : '',
      quantity: row.quantity,
      price: row.unitPrice,
      partNumber: row.partNumber,
      itemLink: row.itemLink
    }));
    items = [...existingFilled, ...added];
    pasteText = '';
    pasteNotice = '';
    showPaste = false;
    const autoKeys = added
      .filter((row) => canLookupRow(row) && (!row.title.trim() || !String(row.price).trim()))
      .map((row) => row.key);
    if (autoKeys.length > 0) {
      void lookupRows(autoKeys);
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || (duplicates.length > 0 && !confirmed)) return;
    if (initial && (!purpose.trim() || !neededBy)) {
      showItemOptions = true;
      error = 'Enter a deadline and purpose for this item.';
      return;
    }
    if (projectChoice === '__new__' && !newProjectName.trim()) {
      error = 'Enter a name for the new project.';
      return;
    }
    error = '';
    busy = true;

    if (initial) {
      const first = items[0];
      const unitCents = Math.round(Number(first.price) * 100);
      error = await save(
        (c) =>
          c.mutation(api.purchasing.submit, {
            title: first.title,
            vendor: first.vendor,
            quantity: Number(first.quantity),
            unitCents,
            category,
            purpose,
            neededBy,
            partNumber: first.partNumber.trim() || undefined,
            itemLink: first.itemLink.trim() || undefined,
            subsystem: subsystem.trim() || undefined,
            projectId: initial.projectId as Id<'purchaseProjects'> | undefined,
            seasonId: initial.seasonId as Id<'seasons'>,
            edit: ref(initial)
          }),
        'Item updated'
      );
    } else {
      const payload = items.map((item) => ({
        title: item.title,
        vendor: item.vendor,
        quantity: Number(item.quantity),
        unitCents: Math.round(Number(item.price) * 100),
        partNumber: item.partNumber.trim() || undefined,
        itemLink: item.itemLink.trim() || undefined
      }));
      error = await save(
        (c) =>
          c.mutation(api.purchasing.submitBatch, {
            seasonId: seasonId as Id<'seasons'>,
            category,
            purpose,
            neededBy,
            subsystem: subsystem.trim() || undefined,
            projectId:
              projectChoice && projectChoice !== '__new__'
                ? (projectChoice as Id<'purchaseProjects'>)
                : undefined,
            newProjectName: projectChoice === '__new__' ? newProjectName.trim() : undefined,
            items: payload
          }),
        payload.length === 1 ? 'Request sent for review' : `${payload.length} requests sent for review`
      );
    }

    busy = false;
    if (!error) {
      const label = cacao.seasons.find((s) => s._id === seasonId)?.label;
      if (!initial && label && cacao.selectedSeason !== 'all') cacao.selectedSeason = label;
      onsaved();
    }
  }
</script>

<M3Modal
  open
  {onclose}
  title={initial ? 'Edit item' : 'New purchase request'}
  maxWidth={initial ? 'lg' : 'xl'}
  description={initial || phone.current ? undefined : 'Group items under a project so mentors can review the batch together while ordering by vendor.'}
>
  <form class="space-y-4 type-num" onsubmit={submit}>
    {#snippet requestFields()}
      <Card variant="recessed" padding="md" class="space-y-3">
        <div class="grid gap-3 sm:grid-cols-2">
          {#if !initial}
            <M3Select
              label="Project"
              bind:value={projectChoice}
              options={projectOptions}
              onchange={handleProjectChange}
            />
          {/if}
          {#if projectChoice === '__new__'}
            <M3Input
              label="New project name"
              placeholder="e.g. Pit / Battery Cart"
              bind:value={newProjectName}
              required
            />
          {:else}
            <M3Input
              label="Subsystem / tag (optional)"
              placeholder="e.g. Intake, Electrical"
              bind:value={subsystem}
            />
          {/if}
          <M3Input label="Needed by" type="date" bind:value={neededBy} required />
          <M3Select
            label="Category"
            bind:value={category}
            options={EXPENSE_FORM_CATEGORIES.map((value) => ({
              value,
              label: EXPENSE_CATEGORY_META[value].label
            }))}
          />
          {#if !initial}
            <M3Select
              label="Season"
              bind:value={seasonId}
              options={seasonIdOptions(cacao.seasons)}
              onchange={handleSeasonChange}
              required
            />
          {/if}
          {#if projectChoice === '__new__'}
            <M3Input
              label="Subsystem / tag (optional)"
              placeholder="e.g. Intake, Electrical"
              bind:value={subsystem}
            />
          {/if}
        </div>
        <M3Textarea
          label={initial ? 'Item purpose' : 'What is this for?'}
          placeholder="Brief note for mentors reviewing this request"
          bind:value={purpose}
          rows={2}
          required
        />
      </Card>
    {/snippet}

    {#if !initial}
      {@render requestFields()}
    {/if}

    <div class="space-y-2.5">
      {#if !initial}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="type-title">Items ({items.length})</p>
          <div class="flex flex-wrap items-center gap-1.5">
            {#if lookupableMissingKeys.length > 0}
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                disabled={lookingUp}
                onclick={() => void lookupRows(lookupableMissingKeys)}
              >
                <Sparkles size={15} />
                <span>{lookingUp ? 'Looking up…' : `Look up (${lookupableMissingKeys.length})`}</span>
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-text btn-sm"
              onclick={() => (showPaste = !showPaste)}
            >
              <ClipboardPaste size={15} />
              <span>{showPaste ? 'Hide paste' : 'Paste WCP CSV / table'}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" onclick={addRow}>
              <Plus size={15} />
              <span>Add item</span>
            </button>
          </div>
        </div>
      {/if}

      {#if lookupStatus}
        <Banner tone="info" dismissible ondismiss={() => (lookupStatus = '')}>
          {lookupStatus}
        </Banner>
      {/if}

      {#if showPaste && !initial}
        <Card variant="recessed" padding="md" class="space-y-2.5">
          <M3Textarea
            label="Paste WCP Quick Buy CSV, spreadsheet rows, or Markdown table"
            placeholder='"SKU","QTY"&#10;"WCP-0914","4"&#10;"WCP-1023","4"'
            bind:value={pasteText}
            rows={4}
          />
          <p class="type-body-sm" style="color: var(--color-on-surface-variant)">
            WCP, REV, AndyMark, Thrifty Bot, and SDS SKUs or links auto-fill names, prices, and links on import.
          </p>
          {#if pasteNotice}<Banner tone="warning">{pasteNotice}</Banner>{/if}
          <div class="flex justify-end gap-2">
            <button type="button" class="btn btn-text btn-sm" onclick={() => (showPaste = false)}>
              Cancel
            </button>
            <button
              type="button"
              class="btn btn-tonal btn-sm"
              disabled={!pasteText.trim() || lookingUp}
              onclick={applyPaste}
            >
              Import rows
            </button>
          </div>
        </Card>
      {/if}

      <div class="space-y-2.5">
        {#each items as item, idx (item.key)}
          <Card variant="recessed" padding="md" class="space-y-3">
            {#if (!initial && items.length > 1) || canLookupRow(item)}
              <div class="flex items-center justify-between gap-2">
                <span class="type-label" style="color: var(--color-on-surface-variant)">
                  {items.length > 1 ? `Item ${idx + 1}` : 'Catalog lookup'}
                </span>
                <div class="flex items-center gap-1">
                  {#if canLookupRow(item)}
                    <button
                      type="button"
                      class="btn btn-text btn-sm"
                      disabled={lookingUp}
                      onclick={() => void lookupRows([item.key])}
                    >
                      <Search size={14} />
                      <span>{lookingUp ? 'Looking up…' : 'Look up'}</span>
                    </button>
                  {/if}
                  {#if !initial && items.length > 1}
                    <button
                      type="button"
                      class="icon-btn icon-btn-sm"
                      aria-label={`Remove item ${idx + 1}`}
                      title="Remove item"
                      onclick={() => removeRow(item.key)}
                    >
                      <Trash2 size={15} />
                    </button>
                  {/if}
                </div>
              </div>
            {/if}
            <div class="grid grid-cols-2 gap-3 lg:grid-cols-6">
              <div class="col-span-2 lg:col-span-3">
                <M3Input
                  id={`req-title-${item.key}`}
                  label="Item"
                  placeholder="e.g. Hex bearings"
                  bind:value={item.title}
                  required
                />
              </div>
              <div class="col-span-2 lg:col-span-3">
                <M3Input
                  id={`req-vendor-${item.key}`}
                  label="Vendor"
                  placeholder="e.g. West Coast Products"
                  bind:value={item.vendor}
                  required
                />
              </div>
              <div class="col-span-2">
                <M3Input
                  id={`req-part-${item.key}`}
                  label="Part # / SKU"
                  placeholder="For Quick Buy CSV"
                  bind:value={item.partNumber}
                />
              </div>
              <div>
                <M3Input
                  id={`req-qty-${item.key}`}
                  label="Qty"
                  type="number"
                  min={1}
                  step={1}
                  bind:value={item.quantity}
                  required
                />
              </div>
              <div class="lg:col-span-1">
                <M3Input
                  id={`req-price-${item.key}`}
                  label="Unit ($)"
                  type="number"
                  min={0.01}
                  step={0.01}
                  bind:value={item.price}
                  required
                />
              </div>
              <div class="col-span-2">
                <M3Input
                  id={`req-link-${item.key}`}
                  label="Product link"
                  type="url"
                  placeholder="https://…"
                  bind:value={item.itemLink}
                />
              </div>
            </div>
          </Card>
        {/each}
      </div>

      {#if !initial}
        <button type="button" class="btn btn-surface w-full" onclick={addRow}>
          <Plus size={16} />
          <span>Add another item</span>
        </button>
      {/if}
    </div>

    {#if initial}
      <button
        type="button"
        class="btn btn-text btn-sm"
        aria-expanded={showItemOptions}
        onclick={() => showItemOptions = !showItemOptions}
      >
        {showItemOptions ? 'Hide item settings' : 'Item deadline, category and notes'}
      </button>
      {#if showItemOptions}
        {@render requestFields()}
      {/if}
    {/if}

    {#if duplicates.length > 0}
      <Banner tone="warning">
        <div class="space-y-2">
          <p>
            {duplicates.length === 1
              ? `${duplicates[0].existing.title} already has an open request for ${duplicates[0].existing.quantity} from ${duplicates[0].existing.vendor}.`
              : `${duplicates.length} items match open requests already in Purchasing.`}
          </p>
          <Checkbox label="These are additional units" bind:checked={confirmed} />
        </div>
      </Banner>
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}

    <div class="flex flex-wrap items-center justify-end gap-2">
      <span class="type-title mr-auto max-sm:w-full">
        Estimate {formatUSD(totalCents / 100)}
      </span>
      <button class="btn btn-text" type="button" onclick={onclose}>Cancel</button>
      <button
        class="btn btn-filled"
        disabled={busy || !seasonId || (duplicates.length > 0 && !confirmed)}
      >
        {initial
          ? 'Save item'
          : items.length === 1
            ? 'Submit request'
            : `Submit ${items.length} items`}
      </button>
    </div>
  </form>
</M3Modal>
