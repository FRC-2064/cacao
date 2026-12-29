<script lang="ts">
  import { cacao } from '$lib/stores/cacaoStore.svelte';
  import { toneToStatusTone, type Sponsor, type SponsorTier, type Tone } from '$lib/types';
  import SponsorModal from './SponsorModal.svelte';
  import LogOutreachModal from './LogOutreachModal.svelte';
  import { formatUSD } from '$lib/finance/currency';
  import { formatDay } from '$lib/finance/dates';
  import { PageHeader, Banner, Card, StatusPill, EmptyState } from '@frc2064/ui';
  import { Plus, Send, Mail, Clock, Handshake, Calendar } from 'lucide-svelte';
  import { fly, scale } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { listItem } from '@frc2064/ui/motion';

  let activeTierFilter = $state<string>('all');
  let selectedSponsorForEdit = $state<Sponsor | null>(null);
  let selectedSponsorForOutreach = $state<Sponsor | null>(null);
  let isAddModalOpen = $state(false);

  const filteredSponsors = $derived.by(() => {
    return cacao.sponsors.filter((s) => {
      if (activeTierFilter !== 'all' && s.tier !== activeTierFilter) return false;
      return true;
    });
  });

  /** Top tiers get the primary role; the rest stay neutral so the board reads calmly. */
  function tierTone(tier: SponsorTier): Tone {
    if (tier === 'platinum' || tier === 'gold') return 'primary';
    if (tier === 'panther_partner') return 'violet';
    if (tier === 'in_kind') return 'teal';
    return 'neutral';
  }

  /** A year cell reflects how far that year's outreach got. */
  function yearTone(status?: string): Tone {
    if (status === 'received') return 'success';
    if (status === 'pledged') return 'primary';
    if (status === 'contacted' || status === 'report_sent') return 'info';
    if (status === 'declined') return 'error';
    return 'neutral';
  }

  /**
   * The contact a sponsor points at, or undefined.
   *
   * Undefined covers three cases that are not distinguishable from here and do
   * not need to be: no contact attached, a caller who is not signed in (both
   * `primaryContactId` and `api.contacts.list` are gated), and a contact this
   * caller cannot see. All three render as no contact line.
   */
  function contactFor(primaryContactId?: string) {
    if (!primaryContactId) return undefined;
    return cacao.contacts.find((c) => c._id === primaryContactId);
  }

  function assigneeFor(followUpAssigneeId?: string) {
    if (isViewer || !followUpAssigneeId) return undefined;
    return cacao.users.find((u) => u._id === followUpAssigneeId);
  }

  function titleCase(value: string) {
    return value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }

  const NINE_MONTHS_MS = 1000 * 60 * 60 * 24 * 270;

  function isStale(sponsor: Sponsor): boolean {
    if (!sponsor.lastContactDate) return true;
    return new Date(sponsor.lastContactDate).getTime() < Date.now() - NINE_MONTHS_MS;
  }

  const isViewer = $derived(cacao.currentUser.role === 'viewer');
</script>

<PageHeader title="Sponsors">
  {#snippet actions()}
    <button
      type="button"
      class="btn btn-filled"
      disabled={isViewer}
      title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
      onclick={() => (isAddModalOpen = true)}
    >
      <Plus size={18} />
      <span>Add sponsor</span>
    </button>
  {/snippet}
</PageHeader>

<div class="space-y-4">
  {#if cacao.metrics.staleSponsorsCount > 0}
    <Banner tone="warning">
      <strong class="type-num">{cacao.metrics.staleSponsorsCount}</strong>
      {cacao.metrics.staleSponsorsCount === 1 ? 'sponsor is' : 'sponsors are'} due for an annual
      outreach report.
    </Banner>
  {/if}

  {#if filteredSponsors.length === 0}
    <EmptyState
      icon={Handshake}
      title="No sponsors yet"
      description="Add corporate partners, local businesses, or foundations to track annual renewals."
    />
  {:else}
    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {#each filteredSponsors as sponsor (sponsor._id)}
        {@const stale = isStale(sponsor)}
        {@const primaryContact = contactFor(sponsor.primaryContactId)}
        {@const followUpAssignee = assigneeFor(sponsor.followUpAssigneeId)}
        <div animate:flip={listItem.flip} in:fly={listItem.in} out:scale={listItem.out}>
          <Card tag="article" padding="md" class="flex h-full flex-col gap-3">
            <div class="flex items-start justify-between gap-2">
              <StatusPill tone={toneToStatusTone(tierTone(sponsor.tier))} size="sm">
                {titleCase(sponsor.tier)}
              </StatusPill>

              {#if stale}
                <StatusPill tone="warning" size="sm" icon={Clock}>
                  Renewal due
                </StatusPill>
              {/if}
            </div>

            <div>
              <h2 class="type-title-lg leading-snug">{sponsor.name}</h2>
              <p class="type-body-sm mt-0.5" style="color: var(--color-on-surface-variant)">
                {titleCase(sponsor.category)}
              </p>
            </div>

            <Card variant="recessed" padding="sm" class="grid grid-cols-2 gap-3">
              <div>
                <span class="type-label-sm" style="color: var(--color-on-surface-variant)">
                  Lifetime
                </span>
                <p class="type-title type-num">{formatUSD(sponsor.totalDonated)}</p>
              </div>
              <div>
                <span class="type-label-sm" style="color: var(--color-on-surface-variant)">
                  This year
                </span>
                <p class="type-title type-num">
                  {formatUSD(sponsor.currentYearPledge || 0)}
                </p>
              </div>
            </Card>

            <!-- Resolved through the gated `contacts` list rather than read off
                 the sponsor. `primaryContactId` reaches signed-in members only and
                 the contacts themselves are gated too, so a stranger sees nothing
                 here -- which is the point: the sponsor row is public and this
                 adult's details are not. -->
            {#if primaryContact}
              <p
                class="type-body-sm flex items-center gap-1.5"
                style="color: var(--color-on-surface-variant)"
              >
                <Mail size={15} class="shrink-0" aria-hidden="true" />
                <span class="truncate">{primaryContact.name}</span>
              </p>
            {/if}

            {#if sponsor.nextFollowUpDate || followUpAssignee}
              <p
                class="type-body-sm flex items-center gap-1.5"
                style="color: var(--color-on-surface-variant)"
              >
                <Calendar size={15} class="shrink-0" aria-hidden="true" />
                <span class="truncate">
                  Follow-up
                  {#if sponsor.nextFollowUpDate}
                    <span class="type-num">{formatDay(sponsor.nextFollowUpDate)}</span>
                  {/if}
                  {#if followUpAssignee}
                    {#if sponsor.nextFollowUpDate} · {/if}{followUpAssignee.displayName}
                  {/if}
                </span>
              </p>
            {/if}

            <div class="flex items-center gap-1.5">
              {#each [2024, 2025, 2026] as yr (yr)}
                {@const record = sponsor.annualHistory.find((h) => h.year === yr)}
                <StatusPill
                  tone={toneToStatusTone(yearTone(record?.status))}
                  size="sm"
                  class="type-num flex-1 justify-center"
                  title={`${yr}: ${record?.status ? titleCase(record.status) : 'No record'}`}
                >
                  {yr}
                </StatusPill>
              {/each}
            </div>

            <div class="mt-auto flex items-center gap-2 pt-1">
              <button
                type="button"
                class="btn btn-tonal btn-sm flex-1"
                disabled={isViewer}
                title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
                onclick={() => (selectedSponsorForOutreach = sponsor)}
              >
                <Send size={15} />
                <span>Log touchpoint</span>
              </button>

              <button
                type="button"
                class="btn btn-text btn-sm"
                disabled={isViewer}
                title={isViewer ? 'Viewer mode: editing is disabled' : undefined}
                onclick={() => (selectedSponsorForEdit = sponsor)}
              >
                Edit
              </button>
            </div>
          </Card>
        </div>
      {/each}
    </div>
  {/if}
</div>

{#if selectedSponsorForEdit || isAddModalOpen}
  <SponsorModal
    sponsor={selectedSponsorForEdit}
    open={true}
    onclose={() => {
      selectedSponsorForEdit = null;
      isAddModalOpen = false;
    }}
  />
{/if}

{#if selectedSponsorForOutreach}
  <LogOutreachModal
    sponsor={selectedSponsorForOutreach}
    open={true}
    onclose={() => (selectedSponsorForOutreach = null)}
  />
{/if}
