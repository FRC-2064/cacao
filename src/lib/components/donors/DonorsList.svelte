<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import {
    donorsToCsv,
    giftsToCsv,
    CSV_CAVEAT,
    type DonorMatchSuggestion,
    type DonorTotals,
    type GiftSource,
    type MatchReason
  } from '$lib/finance/donors';
  import {
    PageHeader,
    FilterBar,
    Banner,
    Card,
    DataGrid,
    StatusPill,
    Avatar,
    EmptyState,
    type DataGridColumn,
    type FilterOption,
    type StatusTone
  } from '@frc2064/ui';
  import {
    Download,
    RefreshCw,
    ChevronDown,
    HeartHandshake,
    Link2,
    Users,
    X
  } from 'lucide-svelte';
  import LinkDonorsModal from './LinkDonorsModal.svelte';

  const ALL = 'all' as const;

  let selectedYear = $state<number | typeof ALL>(new Date().getFullYear());
  let query = $state('');
  let expandedKey = $state<string | null>(null);
  let sortBy = $state<string | undefined>('total');
  let sortDir = $state<'asc' | 'desc'>('desc');

  let linkModalOpen = $state(false);
  let linkSuggestion = $state<DonorMatchSuggestion | null>(null);
  let linkDonor = $state<DonorTotals | null>(null);

  const canEdit = $derived(cacao.currentUser.role !== 'viewer');
  const years = $derived(cacao.donorTaxYears());
  const data = $derived(cacao.donorData(selectedYear));

  const yearOptions: FilterOption[] = $derived([
    ...years.map((year) => ({ value: String(year), label: String(year) })),
    { value: ALL, label: 'All time' }
  ]);

  const filteredDonors = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.donors;
    return data.donors.filter(
      (d) =>
        d.displayName.toLowerCase().includes(q) ||
        (d.linkedMembers ?? []).some((m) => m.displayName.toLowerCase().includes(q)) ||
        d.gifts.some((g) => g.donorName.toLowerCase().includes(q))
    );
  });

  const donors = $derived.by(() => {
    const list = [...filteredDonors];
    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortBy === 'displayName') return dir * a.displayName.localeCompare(b.displayName);
      if (sortBy === 'gifts') return dir * (a.gifts.length - b.gifts.length);
      if (sortBy === 'cashTotal') return dir * (a.cashTotal - b.cashTotal);
      if (sortBy === 'inKindTotal') return dir * (a.inKindTotal - b.inKindTotal);
      return dir * (a.total - b.total);
    });
    return list;
  });

  const suggestions = $derived(data.suggestions);

  const periodLabel = $derived(selectedYear === ALL ? 'all time' : String(selectedYear));

  const grandTotal = $derived(donors.reduce((sum, d) => sum + d.total, 0));

  const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  const SOURCE_LABELS: Record<GiftSource, string> = {
    hcb: 'Hack Club Bank',
    check: 'Check',
    in_kind: 'In-kind'
  };

  const SOURCE_TONES: Record<GiftSource, StatusTone> = {
    hcb: 'info',
    check: 'teal',
    in_kind: 'violet'
  };

  const REASON_TONES: Record<MatchReason, StatusTone> = {
    shared_surname: 'teal',
    joint_gift: 'violet',
    same_person: 'info',
    typo: 'warning'
  };

  const columns: DataGridColumn[] = [
    { key: 'displayName', label: 'Donor', sortable: true },
    { key: 'gifts', label: 'Gifts', align: 'right', sortable: true },
    { key: 'cashTotal', label: 'Cash', align: 'right', sortable: true },
    { key: 'inKindTotal', label: 'In-kind', align: 'right', sortable: true },
    { key: 'total', label: 'Total', align: 'right', sortable: true },
    { key: 'actions', label: 'Export', align: 'right' }
  ];

  function openLinkModal(opts?: {
    suggestion?: DonorMatchSuggestion | null;
    donor?: DonorTotals | null;
  }) {
    linkSuggestion = opts?.suggestion ?? null;
    linkDonor = opts?.donor ?? null;
    linkModalOpen = true;
  }

  function closeLinkModal() {
    linkModalOpen = false;
    linkSuggestion = null;
    linkDonor = null;
  }

  function hasMultipleGivers(donor: DonorTotals): boolean {
    if (donor.groupId) return true;
    const names = new Set(donor.gifts.map((g) => g.donorName));
    return names.size > 1;
  }

  /**
   * The two list tabs each hand-roll a `downloadCSV(headers, rows, name)`
   * helper. This one takes an already-rendered document instead, because the
   * donor exports carry a caveat line above the header row that a
   * headers-plus-rows signature has nowhere to put.
   */
  function downloadCsvText(filename: string, text: string) {
    const link = document.createElement('a');
    link.setAttribute('href', 'data:text/csv;charset=utf-8,' + encodeURIComponent(text));
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  function exportAll() {
    downloadCsvText(`2064_Donors_${periodLabel}.csv`, donorsToCsv(donors, periodLabel));
    cacao.showToast('Donor totals exported to CSV');
  }

  function exportOne(donor: DonorTotals) {
    downloadCsvText(`${slugify(donor.displayName)}_${periodLabel}.csv`, giftsToCsv(donor, periodLabel));
    cacao.showToast(`Exported giving for ${donor.displayName}`);
  }
</script>

<PageHeader
  title="Donors"
  stat={`${donors.length} ${donors.length === 1 ? 'donor' : 'donors'} · ${money(grandTotal)} for ${periodLabel}`}
>
  {#snippet actions()}
    <button
      type="button"
      class="btn btn-tonal"
      disabled={cacao.isHcbSyncing}
      onclick={() => cacao.syncHackClubBank(true)}
    >
      <RefreshCw size={18} class={cacao.isHcbSyncing ? 'animate-spin' : ''} />
      <span>Sync bank</span>
    </button>
    <button type="button" class="btn btn-tonal" disabled={donors.length === 0} onclick={exportAll}>
      <Download size={18} />
      <span>Export CSV</span>
    </button>
    {#if canEdit}
      <button type="button" class="btn btn-filled" onclick={() => openLinkModal()}>
        <Link2 size={18} />
        <span>Link family</span>
      </button>
    {/if}
  {/snippet}
</PageHeader>

<div class="space-y-5">
  <FilterBar
    options={yearOptions}
    value={selectedYear === ALL ? ALL : String(selectedYear)}
    onchange={(v) => (selectedYear = v === ALL ? ALL : Number(v))}
    bind:search={query}
    showSearch
    searchPlaceholder="Search donors or family members…"
  />

  <Banner tone="info">
    {CSV_CAVEAT}
  </Banner>

  {#if canEdit && suggestions.length > 0}
    <Banner tone="warning" title="Possible families & duplicates">
      <div class="mt-2 space-y-2.5">
        {#each suggestions as suggestion (suggestion.id)}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <StatusPill tone={REASON_TONES[suggestion.reason]} size="sm">
                {suggestion.reasonLabel}
              </StatusPill>
              <span class="type-body-sm">
                {suggestion.candidates.map((c) => `“${c.displayName}”`).join(' · ')}
              </span>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <button
                type="button"
                class="btn btn-tonal btn-sm"
                onclick={() => openLinkModal({ suggestion })}
              >
                <Link2 size={14} />
                <span>Link…</span>
              </button>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                onclick={() => void cacao.dismissDonorSuggestion(suggestion.memberKeys)}
              >
                Not related
              </button>
            </div>
          </div>
        {/each}
        <p class="type-body-sm opacity-85">
          Linking combines totals across Hack Club Bank, checks, and in-kind gifts without changing
          the underlying records, and can be unlinked anytime.
        </p>
      </div>
    </Banner>
  {/if}

  <DataGrid
    {columns}
    rows={donors}
    rowKey={(d) => d.key}
    gridTemplate="minmax(0, 2fr) 68px 110px 110px 120px 104px"
    bind:sortBy
    bind:sortDir
    bind:expandedKey
    interactive
    ariaLabel="Donor giving totals"
  >
    {#snippet row(donor, { expanded })}
      <div class="flex min-w-0 items-center gap-3">
        <ChevronDown
          size={16}
          aria-hidden="true"
          class={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
          style="color: var(--color-on-surface-variant)"
        />
        <Avatar
          name={donor.displayName}
          size="sm"
          tone={donor.isAnonymous ? 'neutral' : 'teal'}
        />
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="type-title truncate">{donor.displayName}</span>
            {#if donor.isAnonymous}
              <StatusPill size="sm" title="Every anonymous gift, added together">
                Anonymous
              </StatusPill>
            {:else if donor.groupId && (donor.linkedMembers?.length ?? 0) > 0}
              <StatusPill
                tone="teal"
                size="sm"
                title="Combined family or linked donor names"
              >
                {donor.linkedMembers!.length} linked
              </StatusPill>
            {/if}
          </div>
          <span class="type-body-sm type-num md:hidden" style="color: var(--color-on-surface-variant)">
            {donor.gifts.length} {donor.gifts.length === 1 ? 'gift' : 'gifts'} ·
            {expanded ? 'Tap to collapse' : 'Tap for gifts'}
          </span>
        </div>
      </div>

      <span class="hidden type-body type-num md:block md:text-right" style="color: var(--color-on-surface-variant)">
        {donor.gifts.length}
      </span>

      <div class="flex items-center justify-between gap-2 md:block md:text-right">
        <span class="type-body-sm md:hidden" style="color: var(--color-on-surface-variant)">Cash</span>
        <span class="type-body type-num">{money(donor.cashTotal)}</span>
      </div>

      <div class="flex items-center justify-between gap-2 md:block md:text-right">
        <span class="type-body-sm md:hidden" style="color: var(--color-on-surface-variant)">In-kind</span>
        <span class="type-body type-num">{money(donor.inKindTotal)}</span>
      </div>

      <div class="flex items-center justify-between gap-2 md:block md:text-right">
        <span class="type-body-sm md:hidden" style="color: var(--color-on-surface-variant)">Total</span>
        <span class="type-title type-num">{money(donor.total)}</span>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          class="btn btn-tonal btn-sm"
          onclick={(e) => {
            e.stopPropagation();
            exportOne(donor);
          }}
        >
          <Download size={15} />
          <span>Export</span>
        </button>
      </div>
    {/snippet}

    {#snippet detail(donor)}
      {@const showGiver = hasMultipleGivers(donor)}
      <div class="space-y-3">
        {#if donor.groupId && (donor.linkedMembers?.length ?? 0) > 0}
          <Card variant="recessed" padding="sm" class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span
                class="type-label-sm type-num inline-flex items-center gap-1.5"
                style="color: var(--color-on-surface-variant)"
              >
                <Users size={14} aria-hidden="true" />
                <span>Linked names ({donor.linkedMembers!.length})</span>
              </span>
              {#if canEdit}
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  onclick={() => openLinkModal({ donor })}
                >
                  <Link2 size={14} />
                  <span>Manage family</span>
                </button>
              {/if}
            </div>
            <div class="flex flex-wrap gap-1.5">
              {#each donor.linkedMembers! as member (member.normalizedKey)}
                <span
                  class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 type-label-sm"
                  style="background: var(--color-surface-container-high); color: var(--color-on-surface)"
                >
                  <span>{member.displayName}</span>
                  {#if canEdit}
                    <button
                      type="button"
                      class="inline-flex items-center justify-center rounded-full p-0.5 transition-opacity hover:opacity-75"
                      style="color: var(--color-on-surface-variant)"
                      title={`Unlink ${member.displayName}`}
                      aria-label={`Unlink ${member.displayName}`}
                      onclick={() =>
                        void cacao.unlinkDonorMember(
                          donor.groupId!,
                          member.normalizedKey,
                          member.displayName
                        )}
                    >
                      <X size={12} />
                    </button>
                  {/if}
                </span>
              {/each}
            </div>
          </Card>
        {/if}

        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="type-label-sm" style="color: var(--color-on-surface-variant)">
              Itemized gifts ({donor.gifts.length})
            </span>
            {#if canEdit && !donor.groupId && !donor.isAnonymous}
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                onclick={() => openLinkModal({ donor })}
              >
                <Link2 size={14} />
                <span>Link with another donor</span>
              </button>
            {/if}
          </div>
          <ul class="space-y-2">
            {#each donor.gifts as gift (gift.id)}
              <li class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span class="type-body-sm type-num shrink-0" style="color: var(--color-on-surface-variant)">
                  {gift.date}
                </span>
                <StatusPill tone={SOURCE_TONES[gift.source]} size="sm">
                  {SOURCE_LABELS[gift.source]}
                </StatusPill>
                {#if showGiver}
                  <span class="type-label-sm shrink-0" style="color: var(--color-on-surface)">
                    {gift.donorName}
                  </span>
                {/if}
                <span class="type-body-sm min-w-0 flex-1 truncate">{gift.description}</span>
                <span class="type-label type-num shrink-0">{money(gift.amount)}</span>
              </li>
            {/each}
          </ul>
        </div>
      </div>
    {/snippet}

    {#snippet empty()}
      <EmptyState
        icon={HeartHandshake}
        title={query.trim()
          ? `No donor matches “${query.trim()}”`
          : `No donations recorded for ${periodLabel}`}
        description={query.trim()
          ? 'Try searching for a different spelling or switch to All time.'
          : 'Donations sync from Hack Club Bank — add a donor name to a deposit, or mark an expense as donated, to include it here.'}
      />
    {/snippet}
  </DataGrid>
</div>

<LinkDonorsModal
  bind:open={linkModalOpen}
  onclose={closeLinkModal}
  initialSuggestion={linkSuggestion}
  initialDonor={linkDonor}
/>
