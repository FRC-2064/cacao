<script lang="ts">
  import { phone } from '$lib/components/shared/viewport';
  import MobileFilters from '$lib/components/shared/MobileFilters.svelte';
  import ViewHeader from '$lib/components/shared/ViewHeader.svelte';
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { GRANT_STATUS_META, toneToStatusTone, type Grant } from '$lib/types';
  import {
    DataGrid,
    StatusPill,
    Avatar,
    EmptyState,
    type DataGridColumn
  } from '@frc2064/ui';
  import { Download, ExternalLink, FileText, Plus, Award } from 'lucide-svelte';
  import { formatUSD } from '$lib/finance/currency';

  interface Props {
    onselectgrant: (grant: Grant) => void;
    onaddgrant: () => void;
  }

  let { onselectgrant, onaddgrant }: Props = $props();

  let sortBy = $state<string | undefined>('amount');
  let sortDir = $state<'asc' | 'desc'>('desc');

  const columns: DataGridColumn[] = [
    { key: 'title', label: 'Name', sortable: true },
    { key: 'funder', label: 'Funder', sortable: true },
    { key: 'amount', label: 'Amount', align: 'right', sortable: true },
    { key: 'status', label: 'Status', sortable: true },
    { key: 'deadline', label: 'Deadline', sortable: true },
    { key: 'assigneeName', label: 'Assignee', sortable: true },
    { key: 'reqs', label: 'Reqs', align: 'center' },
    { key: 'links', label: 'Links', align: 'right' }
  ];

  const sortedGrants = $derived.by(() => {
    // Finished grants live in the Archive view; mixing them in here would put
    // closed work alongside live work by default.
    let list = [...cacao.boardGrants];

    if (cacao.selectedAssignee !== 'all') {
      list = list.filter((g) => g.assigneeId === cacao.selectedAssignee);
    }

    const field = (sortBy ?? 'amount') as keyof Grant;
    const asc = sortDir === 'asc';

    list.sort((a, b) => {
      const aVal = a[field] ?? '';
      const bVal = b[field] ?? '';
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return asc ? aVal - bVal : bVal - aVal;
      }
      return asc
        ? String(aVal).localeCompare(String(bVal))
        : String(bVal).localeCompare(String(aVal));
    });

    return list;
  });

  function exportCSV() {
    const headers = [
      'Title',
      'Funder',
      'Amount',
      'Status',
      'Deadline',
      'Assignee',
      'Season',
      'Doc URL',
      'Portal URL'
    ];
    const rows = sortedGrants.map((g) => [
      `"${g.title.replace(/"/g, '""')}"`,
      `"${g.funder.replace(/"/g, '""')}"`,
      g.amount,
      g.status,
      `"${g.deadline || g.deadlineNote || ''}"`,
      `"${g.assigneeName || ''}"`,
      g.season,
      `"${g.docUrl || ''}"`,
      `"${g.portalUrl || ''}"`
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `2064_Grants_${cacao.selectedSeason}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    cacao.showToast('Grants exported to CSV');
  }

  const isViewer = $derived(cacao.currentUser.role === 'viewer');
</script>

<ViewHeader title="Grants list">
  {#snippet actions()}
    <button type="button" class="btn btn-tonal max-md:!px-3" aria-label="Export CSV" title="Export CSV" onclick={exportCSV}>
      <Download size={18} />
      <span class="hidden md:inline">Export CSV</span>
    </button>
    <button
      type="button"
      class="btn btn-filled max-md:!px-3"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={onaddgrant}
    >
      <Plus size={18} />
      <span>New grant</span>
    </button>
  {/snippet}
</ViewHeader>

{#if phone.current}
  <div class="mb-3 flex items-center justify-between gap-2">
    <span class="type-label type-num">{sortedGrants.length} active</span>
    <MobileFilters
      {columns}
      defaultSort="amount"
      bind:sortBy
      bind:sortDir
      count={sortedGrants.length}
      activeCount={Number(cacao.selectedAssignee !== 'all')}
      onclear={() => cacao.selectedAssignee = 'all'}
    >
      <label class="type-label block">
        Assignee
        <select class="select-input mt-2" bind:value={cacao.selectedAssignee}>
          <option value="all">All assignees</option>
          {#each cacao.users as u (u._id)}
            <option value={u._id}>{u.displayName}</option>
          {/each}
        </select>
      </label>
    </MobileFilters>
  </div>
{/if}

<DataGrid
  columns={phone.current ? [] : columns}
  rows={sortedGrants}
  rowKey={(g) => g._id}
  gridTemplate="minmax(0, 1.8fr) minmax(0, 1.2fr) 105px 115px 110px minmax(0, 1fr) 64px 76px"
  bind:sortBy
  bind:sortDir
  interactive={!isViewer}
  onrowclick={(grant) => {
    if (!isViewer) onselectgrant(grant);
  }}
  ariaLabel="Grants list"
>
  {#snippet row(grant)}
    {@const completedReqs = grant.requirements.filter((r) => r.done).length}
    {@const totalReqs = grant.requirements.length}
    {@const meta = GRANT_STATUS_META[grant.status]}

    <div class="grid grid-cols-[minmax(0,1fr)_max-content] items-center gap-x-2 gap-y-1 md:contents">
      <div class="min-w-0 max-md:contents">
        <p class="type-title break-words md:truncate">{grant.title}</p>
        <p class="type-body-sm col-span-2 row-start-2 break-words md:hidden" style="color: var(--color-on-surface-variant)">
          {grant.funder}
        </p>
      </div>

      <span class="hidden truncate md:block type-body-sm" style="color: var(--color-on-surface-variant)">
        {grant.funder}
      </span>

      <span class="type-title type-num text-right max-md:col-start-2 max-md:row-start-1">{formatUSD(grant.amount)}</span>

      <div>
        <StatusPill tone={toneToStatusTone(meta.tone)} size="sm">
          {meta.label}
        </StatusPill>
      </div>

      <div class="flex flex-wrap justify-end gap-x-1 md:block">
        <span class="type-body-sm md:hidden" style="color: var(--color-on-surface-variant)">Due</span>
        <span class="type-body-sm type-num truncate" style="color: var(--color-on-surface-variant)">
          {#if grant.deadlineType === 'rolling'}
            Rolling
          {:else if grant.deadlineType === 'tbd'}
            TBD
          {:else}
            {grant.deadline || '—'}
          {/if}
        </span>
      </div>

      <div class="flex min-w-0 items-center gap-2 md:justify-start">
        <span class="sr-only">Assignee</span>
        {#if grant.assigneeName}
          <span class="inline-flex min-w-0 items-center gap-2">
            <Avatar name={grant.assigneeName} size="sm" tone="primary" />
            <span class="type-body-sm truncate" style="color: var(--color-on-surface-variant)">
              {grant.assigneeName}
            </span>
          </span>
        {:else}
          <span class="type-body-sm" style="color: var(--color-on-surface-subtle)">—</span>
        {/if}
      </div>

      <div class="flex flex-wrap items-center justify-end gap-x-1 md:justify-center">
        <span class="type-body-sm md:hidden" style="color: var(--color-on-surface-variant)">Tasks</span>
        <span class="type-body-sm type-num" style="color: var(--color-on-surface-variant)">
          {totalReqs > 0 ? `${completedReqs}/${totalReqs}` : '—'}
        </span>
      </div>

      <div class="flex items-center justify-end gap-0.5 max-md:col-span-2 max-md:empty:hidden">
        {#if grant.docUrl}
          <a
            href={grant.docUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="icon-btn icon-btn-sm"
            aria-label={`Open draft doc for ${grant.title}`}
            title="Draft doc"
          >
            <FileText size={16} />
          </a>
        {/if}
        {#if grant.portalUrl}
          <a
            href={grant.portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="icon-btn icon-btn-sm"
            aria-label={`Open application portal for ${grant.title}`}
            title="Application portal"
          >
            <ExternalLink size={16} />
          </a>
        {/if}
      </div>
    </div>
  {/snippet}

  {#snippet empty()}
    <EmptyState
      icon={Award}
      title="No grants match the current filter"
      description="Add a new grant opportunity or clear the assignee filter."
    />
  {/snippet}

  {#snippet footerAction()}
    {#if !isViewer}
      <button type="button" class="btn btn-surface w-full" onclick={onaddgrant}>
        <Plus size={18} />
        <span>New grant</span>
      </button>
    {/if}
  {/snippet}
</DataGrid>
