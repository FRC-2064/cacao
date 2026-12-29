<script lang="ts">
  import { untrack } from 'svelte';
  import { Banner, M3Input, M3Modal, M3Select, M3Textarea, Switch } from '@frc2064/ui';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import type { ExpenseCategory, PurchaseProject } from '$lib/types';
  import { EXPENSE_CATEGORY_META, EXPENSE_FORM_CATEGORIES } from '$lib/finance/categories';
  import { defaultSeasonId, seasonIdOptions } from '../finance/seasons';
  import { api, save, type Id } from './actions';

  let {
    project,
    onclose
  }: {
    project?: PurchaseProject;
    onclose: () => void;
  } = $props();

  const initial = untrack(() => project);
  let name = $state(initial?.name ?? '');
  let seasonId = $state(
    initial?.seasonId ?? untrack(() => defaultSeasonId(cacao.seasons, cacao.selectedSeason))
  );
  let category = $state<ExpenseCategory>(initial?.category ?? 'robot_parts');
  let neededBy = $state(initial?.neededBy ?? '');
  let description = $state(initial?.description ?? '');
  let archived = $state(initial?.archived ?? false);
  let busy = $state(false);
  let error = $state('');

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = await save(
      (c) =>
        c.mutation(api.purchasing.saveProject, {
          id: initial?._id as Id<'purchaseProjects'> | undefined,
          name,
          seasonId: seasonId as Id<'seasons'>,
          category,
          neededBy: neededBy.trim() || undefined,
          description: description.trim() || undefined,
          archived
        }),
      initial ? 'Project updated' : 'Project created'
    );
    busy = false;
    if (!error) onclose();
  }
</script>

<M3Modal
  open
  {onclose}
  title={initial ? `Edit ${initial.name}` : 'New purchasing project'}
  description="Group multi-vendor part requests under one reusable project."
>
  <form class="space-y-4 type-num" onsubmit={submit}>
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="sm:col-span-2">
        <M3Input
          label="Project name"
          placeholder="e.g. Pit / Battery Cart"
          bind:value={name}
          required
        />
      </div>
      <M3Select
        label="Season"
        bind:value={seasonId}
        options={seasonIdOptions(cacao.seasons)}
        required
      />
      <M3Select
        label="Default category"
        bind:value={category}
        options={EXPENSE_FORM_CATEGORIES.map((value) => ({
          value,
          label: EXPENSE_CATEGORY_META[value].label
        }))}
      />
      <div class="sm:col-span-2">
        <M3Input label="Target date (optional)" type="date" bind:value={neededBy} />
      </div>
    </div>
    <M3Textarea
      label="Scope / notes (optional)"
      placeholder="Default purpose filled when adding parts to this project"
      bind:value={description}
      rows={2}
    />
    {#if initial}
      <Switch
        bind:checked={archived}
        label="Archive project"
        description="Hides this project from the default picker on new requests"
      />
    {/if}
    {#if error}<Banner tone="error">{error}</Banner>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-text" onclick={onclose}>Cancel</button>
      <button class="btn btn-filled" disabled={busy || !name.trim() || !seasonId}>
        {initial ? 'Save project' : 'Create project'}
      </button>
    </div>
  </form>
</M3Modal>
