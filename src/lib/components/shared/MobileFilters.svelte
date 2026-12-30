<script lang="ts">
  import type { Snippet } from 'svelte';
  import { M3Drawer, M3Select, type DataGridColumn } from '@frc2064/ui';
  import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-svelte';

  let {
    columns = [],
    defaultSort,
    sortBy = $bindable(),
    sortDir = $bindable('desc'),
    activeCount,
    count,
    onclear,
    children
  }: {
    columns?: DataGridColumn[];
    defaultSort?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    activeCount: number;
    count: number;
    onclear: () => void;
    children: Snippet;
  } = $props();

  let open = $state(false);
  const sortableColumns = $derived(columns.filter((c) => c.sortable));
  const hasSort = $derived(sortableColumns.length > 0 && defaultSort !== undefined);
  const drawerTitle = $derived(hasSort ? 'Sort and filter' : 'Filters');
  const changes = $derived(
    activeCount + (hasSort ? Number(sortBy !== defaultSort || sortDir !== 'desc') : 0)
  );

  function reset() {
    if (hasSort) {
      sortBy = defaultSort;
      sortDir = 'desc';
    }
    onclear();
  }
</script>

<button
  type="button"
  class="filter-chip"
  aria-haspopup="dialog"
  aria-expanded={open}
  title={drawerTitle}
  style:background={changes ? 'var(--color-primary-container)' : undefined}
  style:color={changes ? 'var(--color-on-primary-container)' : undefined}
  onclick={() => open = true}
>
  <SlidersHorizontal size={16} aria-hidden="true" />
  <span>Filters</span>
  {#if changes}<span class="type-num">{changes}</span>{/if}
</button>

<M3Drawer {open} title={drawerTitle} onclose={() => open = false}>
  {#if hasSort}
    <div class="flex items-end gap-2 max-[390px]:flex-col max-[390px]:items-stretch">
      <M3Select
        label="Sort by"
        class="min-w-0 flex-1"
        options={sortableColumns.map((c) => ({ value: c.key, label: c.label }))}
        bind:value={sortBy}
      />
      <button
        type="button"
        class="btn btn-secondary"
        onclick={() => sortDir = sortDir === 'asc' ? 'desc' : 'asc'}
      >
        {#if sortDir === 'asc'}<ArrowUp size={16} />{:else}<ArrowDown size={16} />{/if}
        {sortDir === 'asc' ? 'Ascending' : 'Descending'}
      </button>
    </div>
  {/if}
  {@render children()}
  {#snippet footer()}
    <button type="button" class="btn btn-text" onclick={reset}>Reset</button>
    <button type="button" class="btn btn-filled type-num" onclick={() => open = false}>
      Show {count} {count === 1 ? 'result' : 'results'}
    </button>
  {/snippet}
</M3Drawer>
