<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { SegmentedToggle, type SegmentedOption } from '@frc2064/ui';
  import { BarChart3, ListTodo } from 'lucide-svelte';
  import FinancialsView from '$lib/components/analytics/FinancialsView.svelte';
  import MyTasksView from '$lib/components/dashboard/MyTasksView.svelte';
  import { deriveMentorQueue, derivePersonalDashboard, resolveDashboardView } from '$lib/dashboard/tasks';
  import { cacao } from '$lib/stores/cacaoStore.svelte';

  const isApproved = $derived(cacao.currentUser.role !== 'viewer');

  const personalSummary = $derived(
    derivePersonalDashboard({
      user: cacao.currentUser,
      grants: cacao.grants,
      sponsors: cacao.sponsors,
      contacts: cacao.contacts,
      purchasing: cacao.purchasing,
      expenses: cacao.expenses,
      seasons: cacao.seasons
    })
  );

  const mentorQueue = $derived(
    deriveMentorQueue({
      user: cacao.currentUser,
      grants: cacao.grants,
      purchasing: cacao.purchasing,
      expenses: cacao.expenses,
      accessRequests: cacao.editRequests,
      pendingReceipts: cacao.pendingReceipts
    })
  );

  const view = $derived(
    resolveDashboardView(page.url.searchParams.get('view'), cacao.currentUser.role)
  );

  const viewOptions = $derived<SegmentedOption[]>([
    { value: 'team', label: 'Overview', icon: BarChart3 },
    {
      value: 'tasks',
      label: 'My tasks',
      icon: ListTodo,
      badge: mentorQueue.reduce((n, row) => n + row.count, personalSummary.actionable.length)
    }
  ]);
</script>

{#if isApproved}
  <div class="mb-3 md:mb-4">
    <SegmentedToggle
      responsive
      options={viewOptions}
      value={view}
      onchange={(v) =>
        goto(v === 'team' ? '/dashboard' : '/dashboard?view=tasks', { noScroll: true })}
      ariaLabel="Dashboard view"
    />
  </div>
{/if}

{#if view === 'tasks'}
  <MyTasksView summary={personalSummary} {mentorQueue} />
{:else}
  <FinancialsView />
{/if}
