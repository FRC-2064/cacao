<script lang="ts">
  import GrantsKanban from '$lib/components/grants/GrantsKanban.svelte';
  import GrantsTable from '$lib/components/grants/GrantsTable.svelte';
  import GrantsArchive from '$lib/components/grants/GrantsArchive.svelte';
  import { SegmentedToggle } from '@frc2064/ui';
  import { currentTab, openTab } from '$lib/tabs';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { LayoutGrid, Table2, Archive } from 'lucide-svelte';

  // Board and table are two layouts of the same active grants, so they share a tab.
  const view = $derived(currentTab(['board', 'table', 'archive']));

  const viewOptions = $derived([
    { value: 'active', label: 'Active', icon: LayoutGrid },
    { value: 'archive', label: 'Archive', icon: Archive, badge: cacao.archivedGrants.length }
  ]);
</script>

<SegmentedToggle
  options={viewOptions}
  value={view === 'archive' ? 'archive' : 'active'}
  onchange={(v) => openTab(v === 'archive' ? 'archive' : 'board', 'board')}
  responsive
  class="mb-3 md:mb-4"
  ariaLabel="Grants view"
/>

{#snippet layoutSwitch()}
  {@const next = view === 'table' ? 'board' : 'table'}
  <button
    type="button"
    class="icon-btn"
    aria-label={`Show as ${next}`}
    title={`Show as ${next}`}
    onclick={() => openTab(next, 'board')}
  >
    {#if next === 'table'}<Table2 size={18} />{:else}<LayoutGrid size={18} />{/if}
  </button>
{/snippet}

{#if view === 'board'}
  <GrantsKanban
    {layoutSwitch}
    onselectgrant={(grant) => ui.openGrant(grant)}
    onaddgrantforstatus={(status) => ui.openAddGrant(status)}
  />
{:else if view === 'table'}
  <GrantsTable
    {layoutSwitch}
    onselectgrant={(grant) => ui.openGrant(grant)}
    onaddgrant={() => ui.openAddGrant('drafting')}
  />
{:else}
  <GrantsArchive onselectgrant={(grant) => ui.openGrant(grant)} />
{/if}
