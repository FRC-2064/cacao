<script lang="ts">
  import type { Snippet } from 'svelte';
  import { phone } from '@frc2064/ui/viewport';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import {
    GRANT_COLUMNS,
    toneToStatusTone,
    type Grant,
    type BoardGrantStatus
  } from '$lib/types';
  import GrantCard from './GrantCard.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { PageHeader, StatusPill } from '@frc2064/ui';
  import { Plus } from 'lucide-svelte';
  import { fly, scale } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { listItem } from '@frc2064/ui/motion';

  interface Props {
    layoutSwitch: Snippet;
    onselectgrant: (grant: Grant) => void;
    onaddgrantforstatus: (status: BoardGrantStatus) => void;
  }

  let { layoutSwitch, onselectgrant, onaddgrantforstatus }: Props = $props();

  let stage = $state<BoardGrantStatus | 'all'>('all');
  const visibleColumns = $derived(GRANT_COLUMNS.filter(col => !phone.current || stage === 'all' || col.id === stage));

  let dragOverColumn = $state<BoardGrantStatus | null>(null);

  const filteredGrants = $derived.by(() => {
    return cacao.boardGrants.filter((g) => {
      if (cacao.selectedAssignee !== 'all') {
        if (g.assigneeId !== cacao.selectedAssignee) return false;
      }
      return true;
    });
  });

  function getGrantsForColumn(status: BoardGrantStatus): Grant[] {
    return filteredGrants.filter((g) => g.status === status).sort((a, b) => a.order - b.order);
  }

  function getColumnTotal(status: BoardGrantStatus): number {
    return getGrantsForColumn(status).reduce((sum, g) => sum + (g.amount || 0), 0);
  }

  const isViewer = $derived(cacao.currentUser.role === 'viewer');

  function handleDragOver(e: DragEvent, status: BoardGrantStatus) {
    if (isViewer) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    dragOverColumn = status;
  }

  function handleDragLeave(status: BoardGrantStatus) {
    if (dragOverColumn === status) dragOverColumn = null;
  }

  function handleDrop(e: DragEvent, targetStatus: BoardGrantStatus) {
    if (isViewer) return;
    e.preventDefault();
    dragOverColumn = null;
    const grantId = e.dataTransfer?.getData('text/plain');
    if (!grantId) return;
    cacao.updateGrantOrderAndStatus(grantId, targetStatus, getGrantsForColumn(targetStatus).length);
  }
</script>

{#snippet assignees()}
  <select
    bind:value={cacao.selectedAssignee}
    aria-label="Filter by assignee"
    class="select-input select-inline min-w-0 max-md:!w-full max-md:!pr-7 max-md:!pl-2.5"
  >
    <option value="all">All assignees</option>
    {#each cacao.users as u (u._id)}
      <option value={u._id}>{u.displayName}</option>
    {/each}
  </select>
{/snippet}

<PageHeader title="Grants" compactMobile>
  {#snippet actions()}
    {#if !phone.current}{@render assignees()}{/if}
    {@render layoutSwitch()}
    <button
      type="button"
      class="btn btn-filled"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={() => onaddgrantforstatus('drafting')}
    >
      <Plus size={18} />
      <span>New grant</span>
    </button>
  {/snippet}
</PageHeader>

{#if phone.current}
  <div class="mb-3 grid grid-cols-2 gap-2">
    <select class="select-input select-inline min-w-0 !w-full type-num !pl-2.5 !pr-7" aria-label="Grant stage" bind:value={stage}>
      <option value="all">All stages</option>
      {#each GRANT_COLUMNS as col (col.id)}
        <option value={col.id}>{col.title} ({getGrantsForColumn(col.id).length})</option>
      {/each}
    </select>
    {@render assignees()}
  </div>
{/if}

<!-- Stack on phones, swipe on tablets, then use four columns. -->
<div class="grid gap-3 pb-8 md:flex md:snap-x md:overflow-x-auto lg:grid lg:grid-cols-4 lg:overflow-x-visible">
  {#each visibleColumns as col (col.id)}
    {@const columnGrants = getGrantsForColumn(col.id)}
    {@const columnTotal = getColumnTotal(col.id)}
    {@const isDragActive = dragOverColumn === col.id}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="flex min-w-0 flex-shrink-0 snap-start flex-col p-2 md:w-[19rem] md:p-3 lg:w-auto lg:max-w-none"
      style={`border-radius: var(--shape-card); background: ${
        isDragActive ? 'var(--color-surface-container-high)' : 'var(--color-surface-container-low)'
      }; transition: background-color var(--dur-fast-effects) var(--ease-fast-effects);`}
      ondragover={(e) => handleDragOver(e, col.id)}
      ondragleave={() => handleDragLeave(col.id)}
      ondrop={(e) => handleDrop(e, col.id)}
    >
      <div class="mb-2 flex items-center justify-between gap-2 px-1 select-none md:mb-3">
        <div class="min-w-0 max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-x-2">
          <h2 class="type-title truncate" title={col.description}>{col.title}</h2>
          {#if columnTotal > 0}
            <p class="type-body-sm type-num" style="color: var(--color-on-surface-subtle)">
              {formatUSD(columnTotal)}
            </p>
          {/if}
        </div>
        <StatusPill tone={toneToStatusTone(col.tone)} size="sm" class="type-num shrink-0">
          {columnGrants.length}
        </StatusPill>
      </div>

      <div class="flex-1 space-y-2.5 p-0.5 md:min-h-24 md:overflow-y-auto">
        {#each columnGrants as grant (grant._id)}
          <div animate:flip={listItem.flip} in:fly={listItem.in} out:scale={listItem.out}>
            <GrantCard {grant} onclick={() => onselectgrant(grant)} />
          </div>
        {/each}

        {#if columnGrants.length === 0}
          <p class="type-body-sm px-4 py-1 md:py-8 text-center" style="color: var(--color-on-surface-subtle)">
            Nothing here yet
          </p>
        {/if}
      </div>

      <button
        type="button"
        disabled={isViewer}
        title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
        onclick={() => onaddgrantforstatus(col.id)}
        class="btn btn-text btn-sm mt-2 w-full"
      >
        <Plus size={16} />
        <span>{phone.current ? `Add to ${col.title}` : 'Add'}</span>
      </button>
    </div>
  {/each}
</div>
