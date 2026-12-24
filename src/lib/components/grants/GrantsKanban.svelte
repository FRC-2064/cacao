<script lang="ts">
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
    onselectgrant: (grant: Grant) => void;
    onaddgrantforstatus: (status: BoardGrantStatus) => void;
  }

  let { onselectgrant, onaddgrantforstatus }: Props = $props();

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

<PageHeader title="Grants">
  {#snippet actions()}
    <select
      bind:value={cacao.selectedAssignee}
      aria-label="Filter by assignee"
      class="select-input select-inline"
    >
      <option value="all">All assignees</option>
      {#each cacao.users as u (u._id)}
        <option value={u._id}>{u.displayName}</option>
      {/each}
    </select>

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

<!--
  A swipeable carousel while the columns cannot all fit, a plain grid once they
  can. Four columns at a fixed 19rem plus gaps need 1264px, but `max-w-7xl`
  caps the page at 1232px of content -- so the flex row overflowed by 32px at
  every window size, and no monitor was ever wide enough to clear it.
-->
<div class="flex snap-x gap-3 overflow-x-auto pb-8 lg:grid lg:grid-cols-4 lg:overflow-x-visible">
  {#each GRANT_COLUMNS as col (col.id)}
    {@const columnGrants = getGrantsForColumn(col.id)}
    {@const columnTotal = getColumnTotal(col.id)}
    {@const isDragActive = dragOverColumn === col.id}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="flex w-[85vw] max-w-[19rem] flex-shrink-0 snap-start flex-col p-3 sm:w-[19rem] lg:w-auto lg:max-w-none"
      style={`border-radius: var(--shape-card); background: ${
        isDragActive ? 'var(--color-surface-container-high)' : 'var(--color-surface-container-low)'
      }; transition: background-color var(--dur-fast-effects) var(--ease-fast-effects);`}
      ondragover={(e) => handleDragOver(e, col.id)}
      ondragleave={() => handleDragLeave(col.id)}
      ondrop={(e) => handleDrop(e, col.id)}
    >
      <div class="mb-3 flex items-center justify-between gap-2 px-1 select-none">
        <div class="min-w-0">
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

      <div class="min-h-24 flex-1 space-y-2.5 p-0.5 md:overflow-y-auto">
        {#each columnGrants as grant (grant._id)}
          <div animate:flip={listItem.flip} in:fly={listItem.in} out:scale={listItem.out}>
            <GrantCard {grant} onclick={() => onselectgrant(grant)} />
          </div>
        {/each}

        {#if columnGrants.length === 0}
          <p class="type-body-sm px-4 py-8 text-center" style="color: var(--color-on-surface-subtle)">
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
        <span>Add</span>
      </button>
    </div>
  {/each}
</div>
