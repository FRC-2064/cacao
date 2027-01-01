<script lang="ts">
  import { phone } from '@frc2064/ui/viewport';
  import { goto } from '$app/navigation';
  import {
    Banner,
    EmptyState,
    FilterBar,
    PageHeader,
    SectionHeader,
    SegmentedList,
    SegmentedRow,
    StatusPill,
    type FilterOption
  } from '@frc2064/ui';
  import {
    AlertCircle,
    Award,
    Calendar,
    CheckCircle2,
    ChevronRight,
    HandCoins,
    Handshake,
    Receipt,
    ShoppingCart,
    UserPlus
  } from 'lucide-svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import SponsorModal from '$lib/components/sponsors/SponsorModal.svelte';
  import TaskRow from './TaskRow.svelte';
  import type { Sponsor } from '$lib/types';
  import type {
    MentorQueueRow,
    PersonalDashboardSummary,
    PersonalTask,
    PersonalTaskDomain
  } from '$lib/dashboard/tasks';

  interface Props {
    summary: PersonalDashboardSummary;
    /** Empty for anyone who is not a mentor. */
    mentorQueue?: MentorQueueRow[];
  }

  let { summary, mentorQueue = [] }: Props = $props();

  const queueIcons = {
    requests: ShoppingCart,
    claims: HandCoins,
    older: ShoppingCart,
    receipts: Receipt,
    grants: Award,
    access: UserPlus
  };

  let selectedDomain = $state<'all' | PersonalTaskDomain>('all');
  let editingSponsor = $state<Sponsor | null>(null);

  const totalCount = $derived(summary.actionable.length + summary.waiting.length);

  const domainFilter = $derived<'all' | PersonalTaskDomain>(
    selectedDomain !== 'all' && summary.countsByDomain[selectedDomain] > 0 ? selectedDomain : 'all'
  );

  const filterOptions = $derived<FilterOption[]>([
    { value: 'all', label: 'All', count: totalCount },
    { value: 'grant', label: 'Grants', icon: Award, count: summary.countsByDomain.grant },
    { value: 'sponsor', label: 'Sponsors', icon: Handshake, count: summary.countsByDomain.sponsor },
    {
      value: 'purchasing',
      label: 'Purchasing',
      icon: ShoppingCart,
      count: summary.countsByDomain.purchasing
    }
  ]);

  const activeDomainsCount = $derived(
    (['grant', 'sponsor', 'purchasing'] as const).filter((d) => summary.countsByDomain[d] > 0)
      .length
  );

  const filteredActionable = $derived(
    domainFilter === 'all'
      ? summary.actionable
      : summary.actionable.filter((t) => t.domain === domainFilter)
  );

  const filteredWaiting = $derived(
    domainFilter === 'all'
      ? summary.waiting
      : summary.waiting.filter((t) => t.domain === domainFilter)
  );

  const headerDescription = $derived.by(() => {
    const a = summary.actionable.length;
    const w = summary.waiting.length;
    const q = mentorQueue.reduce((n, row) => n + row.count, 0);
    if (a === 0 && w === 0 && q === 0) {
      return 'Assigned grants, sponsor follow-ups, and purchasing across all seasons';
    }
    const parts: string[] = [];
    if (a > 0) parts.push(`${a} ${a === 1 ? 'action' : 'actions'}`);
    if (q > 0) parts.push(`${q} for any mentor`);
    if (w > 0) parts.push(`${w} waiting`);
    return `${parts.join(' · ')} across all seasons`;
  });

  async function handleOpenTask(task: PersonalTask) {
    if (task.target.type === 'grant') {
      ui.openGrant(task.target.grant);
      await goto('/grants');
      return;
    }
    if (task.target.type === 'sponsor') {
      editingSponsor = task.target.sponsor;
    }
  }
</script>

<div class="space-y-3 md:space-y-5">
  {#snippet urgency()}
    {#if summary.overdueCount > 0 || summary.upcomingSoonCount > 0}
      <div class="flex flex-wrap items-center gap-1.5">
        {#if summary.overdueCount > 0}
          <StatusPill tone="error" size="sm" icon={AlertCircle} class="type-num">
            {summary.overdueCount} overdue
          </StatusPill>
        {/if}
        {#if summary.upcomingSoonCount > 0}
          <StatusPill tone="warning" size="sm" icon={Calendar} class="type-num">
            {summary.upcomingSoonCount} due in 7d
          </StatusPill>
        {/if}
      </div>
    {/if}
  {/snippet}
  {#if phone.current}
    <div class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="type-headline">My tasks</h1>
        {#if activeDomainsCount > 1}
          <select aria-label="Task type" class="select-input select-inline type-num" value={domainFilter}
            onchange={(e) => selectedDomain = e.currentTarget.value as typeof selectedDomain}>
            {#each filterOptions as opt (opt.value)}
              <option value={opt.value}>{opt.label} ({opt.count})</option>
            {/each}
          </select>
        {/if}
      </div>
      <p class="type-body-sm type-num">{headerDescription}</p>
      {@render urgency()}
    </div>
  {:else}
    <PageHeader title="My tasks" stat={headerDescription} actions={urgency} />
  {/if}

  {#if mentorQueue.length > 0}
    <section class="space-y-3" aria-label="Needs a mentor">
      <SectionHeader title="Needs a mentor" subtitle="Any mentor can handle these" />
      <SegmentedList ariaLabel="Waiting for any mentor">
        {#each mentorQueue as row (row.id)}
          {@const Icon = queueIcons[row.id]}
          <SegmentedRow href={row.href}>
            {#snippet leading()}
              <div
                class="grid h-8 w-8 place-items-center rounded-full md:h-10 md:w-10"
                style="background: var(--color-primary-container); color: var(--color-on-primary-container)"
                aria-hidden="true"
              >
                <Icon size={18} />
              </div>
            {/snippet}
            <p class="type-title type-num">{row.title}</p>
            <p class="type-body-sm type-num mt-0.5" style="color: var(--color-on-surface-variant)">
              {row.subtitle}
            </p>
            {#snippet trailing()}
              <ChevronRight size={18} aria-hidden="true" style="color: var(--color-on-surface-subtle)" />
            {/snippet}
          </SegmentedRow>
        {/each}
      </SegmentedList>
    </section>
  {/if}

  {#if totalCount === 0 && mentorQueue.length === 0}
    <EmptyState
      icon={CheckCircle2}
      title="You’re all caught up"
      description="Active grants assigned to you, sponsor follow-ups with a scheduled date, and your purchase requests, claimed buys, or orders appear here automatically."
    >
      {#snippet action()}
        <a href="/grants" class="btn btn-tonal">
          <Award size={16} aria-hidden="true" />
          <span>Browse grants</span>
        </a>
        <a href="/sponsors" class="btn btn-secondary">
          <Handshake size={16} aria-hidden="true" />
          <span>Sponsors</span>
        </a>
        <a href="/money?view=purchasing" class="btn btn-secondary">
          <ShoppingCart size={16} aria-hidden="true" />
          <span>Purchasing</span>
        </a>
      {/snippet}
    </EmptyState>
  {:else if totalCount > 0}
    {#if !phone.current && activeDomainsCount > 1}
      <FilterBar
        options={filterOptions}
        value={domainFilter}
        onchange={(v) => (selectedDomain = v as 'all' | PersonalTaskDomain)}
      />
    {/if}

    {#if filteredActionable.length > 0}
      <section class="space-y-3" aria-label="Needs action">
        <SectionHeader title="Needs action" subtitle="Sorted by deadline" />
        <SegmentedList ariaLabel="Tasks needing your action">
          {#each filteredActionable as task (task.id)}
            <TaskRow {task} onopen={handleOpenTask} />
          {/each}
        </SegmentedList>
      </section>
    {:else if filteredWaiting.length > 0 && mentorQueue.length === 0}
      <Banner tone="success">
        Nothing needs your action right now — open items below are waiting on others.
      </Banner>
    {/if}

    {#if filteredWaiting.length > 0}
      <section class="space-y-3" aria-label="Waiting on others">
        <SectionHeader
          title="Waiting on others"
          subtitle="In review, awaiting purchase, in transit, or owed to you"
        />
        <SegmentedList ariaLabel="Items waiting on others">
          {#each filteredWaiting as task (task.id)}
            <TaskRow {task} onopen={handleOpenTask} />
          {/each}
        </SegmentedList>
      </section>
    {/if}
  {/if}
</div>

{#if editingSponsor}
  <SponsorModal
    sponsor={editingSponsor}
    open={true}
    onclose={() => (editingSponsor = null)}
  />
{/if}
